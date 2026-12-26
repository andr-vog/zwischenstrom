import { minutesToDestination, routeStatus } from '../../shared/journey.js';
import { haversineDistanceM } from '../../shared/physics.js';
import type { LatLng, RoutePlanRequest, RoutePlanResponse } from '../../shared/types.js';
import type { AppEnv } from '../environment.js';
import type { RawRouteResult } from '../services/routing.js';
import { evaluateRoute } from './evaluate.js';
import { providerConfig, type PlanningProviders } from './providers.js';
import { departAtParam, routeWithBreaks } from './sections.js';
import { NoRouteError } from '../lib/routingErrors.js';

export { NoRouteError };

const MINUTE_MS = 60_000;
/** Departures are given in steps of five minutes. */
const DEPARTURE_STEP_MS = 5 * MINUTE_MS;
/** A plan stands when its departure is this close to the one it leads to. */
const DEPARTURE_TOLERANCE_MS = 10 * MINUTE_MS;

/** Rough travel time for the first guess of the departure. */
function guessMinutes(req: RoutePlanRequest): number {
  const points = [req.origin, ...(req.waypoints ?? []), req.destination];
  const km = points
    .slice(1)
    .reduce((sum, p, i) => sum + haversineDistanceM(points[i], p) / 1000, 0);
  const stays = (req.waypoints ?? []).reduce((sum, w) => sum + (w.stay?.minutes ?? 0), 0);
  return ((km * 1.25) / 95) * 60 + Math.max(0, km - 250) * 0.12 + stays;
}

/**
 * Plans a trip. With a wanted arrival, the departure follows from the plan itself: travel time
 * depends on the traffic at the time of departure, so plan and departure are adjusted in turns.
 */
export async function planTrip(
  req: RoutePlanRequest,
  env: AppEnv,
  providers: PlanningProviders,
  now = Date.now(),
): Promise<RoutePlanResponse> {
  const arrivalMs = Date.parse(req.options.arrivalTimeIso ?? '');
  if (!Number.isFinite(arrivalMs)) return planForDeparture(req, env, providers);

  const departureFor = (minutes: number) =>
    Math.floor((arrivalMs - minutes * MINUTE_MS) / DEPARTURE_STEP_MS) * DEPARTURE_STEP_MS;
  const planAt = (departureMs: number, includeAlternatives: boolean) =>
    planForDeparture(
      {
        ...req,
        includeAlternatives: includeAlternatives && req.includeAlternatives !== false,
        options: { ...req.options, departureTimeIso: new Date(departureMs).toISOString() },
      },
      env,
      providers,
    );
  const shown = <T extends Omit<RoutePlanResponse, 'alternatives'>>(plan: T): T => {
    const departureMs = departureFor(minutesToDestination(plan));
    if (departureMs >= now) {
      return { ...plan, departureTimeIso: new Date(departureMs).toISOString() };
    }
    return {
      ...plan,
      departureTimeIso: new Date(now).toISOString(),
      warnings: [
        'Die gewünschte Ankunftszeit ist nicht mehr zu schaffen. Geplant ist die Abfahrt jetzt.',
        ...plan.warnings,
      ],
    };
  };

  // The first round only finds the travel time, so it does without alternatives.
  let departureMs = Math.max(now, departureFor(guessMinutes(req)));
  let plan = await planAt(departureMs, false);
  for (let round = 0; round < 2; round++) {
    const next = Math.max(now, departureFor(minutesToDestination(plan)));
    if (round > 0 && Math.abs(next - departureMs) <= DEPARTURE_TOLERANCE_MS) break;
    departureMs = next;
    plan = await planAt(departureMs, true);
  }
  return { ...shown(plan), alternatives: plan.alternatives?.map(shown) };
}

/** Whether a route that keeps every reserve should be shown instead of the provider's first one. */
function isBetter(
  candidate: RoutePlanResponse,
  first: RoutePlanResponse,
  { options, lockedChargerIds }: RoutePlanRequest,
): boolean {
  if (routeStatus(first, options, lockedChargerIds) !== 'ready') return true;
  if (options.serwaysOnly) {
    const elsewhere = (plan: RoutePlanResponse) =>
      plan.chargingStops.filter((s) => !s.station.serways).length;
    const difference = elsewhere(candidate) - elsewhere(first);
    if (difference !== 0) return difference < 0;
  }
  const wantsFewerStops = (options.chargeStopStrategy ?? 'optimal') !== 'optimal';
  const moreStops = candidate.chargingStops.length > first.chargingStops.length;
  if (wantsFewerStops && moreStops) return false;
  // Same rounding as in the comparison: "same duration" is no reason to swap.
  return Math.round(candidate.summary.totalTripTimeMin - first.summary.totalTripTimeMin) < 0;
}

async function planForDeparture(
  req: RoutePlanRequest,
  env: AppEnv,
  providers: PlanningProviders,
): Promise<RoutePlanResponse> {
  const config = providerConfig(req, env);
  const { tomtomApiKey } = config;
  const userWaypoints = (req.waypoints ?? []).map((w, idx) => ({
    lat: w.lat,
    lng: w.lng,
    label: w.label || `Zwischenstopp ${idx + 1}`,
    stay: w.stay,
  }));

  const isRoundTrip = Boolean(req.options.roundTrip);
  const baseRoutePoints: LatLng[] = isRoundTrip
    ? [req.origin, ...userWaypoints, req.destination, ...[...userWaypoints].reverse(), req.origin]
    : [req.origin, ...userWaypoints, req.destination];

  const visits = isRoundTrip
    ? [...userWaypoints, { ...req.destination, label: req.destination.label || 'Ziel' }]
    : userWaypoints;
  const stays = visits.flatMap(({ label, stay }, i) =>
    stay && stay.minutes > 0 ? [{ ...stay, label, pointIndex: i + 1 }] : [],
  );
  const planned = Date.parse(req.options.departureTimeIso ?? '');
  const departureMs = Math.max(Date.now(), Number.isFinite(planned) ? planned : 0);

  const useLiveTraffic = req.options.useLiveTraffic ?? true;
  const scenic = req.options.routeOptimizationGoal === 'scenic';
  const wantAlternatives = req.includeAlternatives !== false && baseRoutePoints.length === 2;

  // 1. Base route + up to 1 alternative (Google or TomTom with live traffic, OSRM as fallback)
  // Keeping at most 1 alternative evaluated after the primary route prevents QPS bursts
  // and keeps total Cloudflare Workers fetch subrequests well under the 50-request cap.
  const context = {
    ...config,
    req,
    env,
    providers,
    baseRoutePoints,
    useLiveTraffic,
    departureMs,
    stays,
  };
  const rawRoutes: RawRouteResult[] = stays.length
    ? [await routeWithBreaks(baseRoutePoints, stays, context)]
    : await providers.calculateRouteAlternatives(
        baseRoutePoints,
        tomtomApiKey,
        req.options.avoid,
        useLiveTraffic,
        wantAlternatives ? 1 : 0,
        scenic,
        departAtParam(departureMs),
        config.google,
      );

  if (!rawRoutes.length) throw new NoRouteError('Keine befahrbare Route gefunden.');
  const evaluate = (route: (typeof rawRoutes)[number]) => evaluateRoute(route, context);
  const first = await evaluate(rawRoutes[0]);
  const routes = [first];
  for (const altRoute of rawRoutes.slice(1, 2)) {
    const candidate = await evaluate(altRoute).catch(() => null);
    if (!candidate) continue;
    const status = routeStatus(candidate, req.options, req.lockedChargerIds);
    if (status === 'incomplete' || status === 'unreachable') continue;
    // The provider ranks by driving time alone. Charging can turn that order around.
    if (!scenic && status === 'ready' && isBetter(candidate, first, req)) routes.unshift(candidate);
    else routes.push(candidate);
  }
  const [response, ...others] = routes;
  if (!others.length) return response;
  return {
    ...response,
    alternatives: others.map((route, i) => ({
      ...route,
      id: `alt-${i + 1}`,
      label: `Alternative ${i + 1}`,
    })),
  };
}
