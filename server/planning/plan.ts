import { routeStatus } from '../../shared/journey.js';
import type {
  LatLng,
  RouteAlternativeOption,
  RoutePlanRequest,
  RoutePlanResponse,
} from '../../shared/types.js';
import type { AppEnv } from '../environment.js';
import { evaluateRoute } from './evaluate.js';
import { providerConfig, type PlanningProviders } from './providers.js';
export class NoRouteError extends Error {}
export async function planTrip(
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
  }));

  const isRoundTrip = Boolean(req.options.roundTrip);
  const baseRoutePoints: LatLng[] = isRoundTrip
    ? [req.origin, ...userWaypoints, req.destination, ...[...userWaypoints].reverse(), req.origin]
    : [req.origin, ...userWaypoints, req.destination];

  const useLiveTraffic = req.options.useLiveTraffic ?? true;
  const scenic = req.options.routeOptimizationGoal === 'scenic';
  const wantAlternatives = req.includeAlternatives !== false && baseRoutePoints.length === 2;

  // 1. Base route + up to 1 alternative (TomTom with Live Traffic or OSRM fallback)
  // Keeping at most 1 alternative evaluated after the primary route prevents QPS bursts
  // and keeps total Cloudflare Workers fetch subrequests well under the 50-request cap.
  const rawRoutes = await providers.calculateRouteAlternatives(
    baseRoutePoints,
    tomtomApiKey,
    req.options.avoid,
    useLiveTraffic,
    wantAlternatives ? 1 : 0,
    scenic,
  );

  if (!rawRoutes.length) throw new NoRouteError('Keine befahrbare Route gefunden.');
  const context = { ...config, req, env, providers, baseRoutePoints, useLiveTraffic };
  const evaluate = (route: (typeof rawRoutes)[number]) => evaluateRoute(route, context);
  const response = await evaluate(rawRoutes[0]);
  const others: Array<RoutePlanResponse | null> = [];
  for (const altRoute of rawRoutes.slice(1, 2)) {
    others.push(await evaluate(altRoute).catch(() => null));
  }
  const alternatives: RouteAlternativeOption[] = [];
  for (const candidate of others) {
    if (!candidate) continue;
    const status = routeStatus(candidate, req.options, req.lockedChargerIds);
    if (status === 'incomplete' || status === 'unreachable') continue;
    const number = alternatives.length + 1;
    alternatives.push({ ...candidate, id: 'alt-' + number, label: 'Alternative ' + number });
  }
  if (alternatives.length) response.alternatives = alternatives;

  return response;
}
