import { parsePinnedChargerId } from '../../shared/pinnedCharger.js';
import {
  optimizeChargingStops,
  replanStopsOnRoute,
  type OptimizationOutput,
  type StayVisit,
} from '../../shared/optimizer.js';
import { visitDistances, roundTripCandidates } from '../../shared/journey.js';
import { evaluateSubscriptionSavings } from '../../shared/pricing.js';
import { detectTollAdvisories } from '../../shared/tolls.js';
import type { LatLng, RoutePlanResponse } from '../../shared/types.js';
import { buildCorridorCacheKey } from '../services/kvCache.js';
import { type RawRoutePoint } from '../services/routing.js';
import type { PlanningContext } from './providers.js';
import type { RawRouteResult } from '../services/routing.js';
import { loadCorridor } from './corridor.js';
import { chargersAlongRoute } from './shownChargers.js';
import { routeWithBreaks } from './sections.js';
import { avoidUnusableStops, dropDefectiveBackups } from './liveStops.js';
import { errorName, logEvent } from '../lib/log.js';
import { dropOppositeSerways } from '../services/serways.js';
import { chargeAtWaypoints } from './waypointCharging.js';
/**
 * Merges user waypoints and chosen charging stops in true driving order along the base route.
 */
function buildOrderedReroutePoints(
  basePoints: LatLng[],
  sampledPoints: RawRoutePoint[],
  stops: Array<{ lat: number; lng: number; routeKm: number }>,
) {
  const start = basePoints[0];
  const end = basePoints[basePoints.length - 1];
  const middleUserPts = basePoints.slice(1, -1);

  const distances = visitDistances(middleUserPts, sampledPoints);
  const combined: Array<{ pt: LatLng; km: number; charger?: boolean; pointIndex?: number }> = [
    ...middleUserPts.map((pt, i) => ({ pt, km: distances[i], pointIndex: i + 1 })),
    ...stops.map((s) => ({ pt: { lat: s.lat, lng: s.lng }, km: s.routeKm, charger: true })),
  ].sort((a, b) => a.km - b.km);

  return { points: [start, ...combined.map((c) => c.pt), end], combined };
}

export async function evaluateRoute(rawRoute: RawRouteResult, context: PlanningContext) {
  const { req, env, providers, tomtomApiKey, baseRoutePoints, departureMs } = context;
  const isRoundTrip = Boolean(req.options.roundTrip);
  const userWaypoints = (req.waypoints ?? []).map((w, idx) => ({
    lat: w.lat,
    lng: w.lng,
    label: w.label || `Zwischenstopp ${idx + 1}`,
    ...(w.stay ? { stay: w.stay } : {}),
    ...(w.fastCharge ? { fastCharge: w.fastCharge } : {}),
  }));
  const visitKms = visitDistances(baseRoutePoints.slice(1, -1), rawRoute.sampledPoints);
  const stays = context.stays.map(
    ({ pointIndex, ...stay }): StayVisit & { pointIndex: number } => ({
      ...stay,
      pointIndex,
      lat: baseRoutePoints[pointIndex].lat,
      lng: baseRoutePoints[pointIndex].lng,
      routeKm: visitKms[pointIndex - 1],
    }),
  );
  const breaksOf = (visits: StayVisit[]) =>
    visits.map((s) => ({ km: s.routeKm, minutes: s.minutes }));

  const { baseEnriched, chargerRes, econtrolWarnings, loadWeather, weatherKeyExtra } =
    await loadCorridor(rawRoute, context, breaksOf(stays));
  let lockedIds = req.lockedChargerIds ?? [];
  // A picked charger that is excluded again must not come back under its search id.
  let excludedIds = (req.excludedChargerIds ?? []).flatMap((id) => {
    const pin = parsePinnedChargerId(id);
    return pin ? [id, pin.stationId] : [id];
  });
  const favoriteIds = req.favoriteChargerIds ?? [];

  let candidates = isRoundTrip
    ? roundTripCandidates(
        chargerRes.chargers,
        rawRoute.sampledPoints,
        visitKms[userWaypoints.length],
        lockedIds,
      )
    : chargerRes.chargers;
  // Without a single Serways charger there is nothing to filter by.
  const serwaysOnly = Boolean(req.options.serwaysOnly) && candidates.some((c) => c.serways);
  if (serwaysOnly) {
    candidates = dropOppositeSerways(
      candidates,
      rawRoute.geometry,
      rawRoute.totalDistanceKm,
      lockedIds,
    );
  }
  const atWaypoints = chargeAtWaypoints(
    candidates,
    userWaypoints.flatMap((w, i) =>
      w.fastCharge ? [{ ...w, wish: w.fastCharge, routeKm: visitKms[i] }] : [],
    ),
    { ...req.options, serwaysOnly },
    lockedIds,
    excludedIds,
  );
  candidates = atWaypoints.chargers;
  lockedIds = atWaypoints.lockedIds;
  const { options, waypointIds } = atWaypoints;

  // 3. Initial EV Physics & Charging Stop Optimization
  let enriched = baseEnriched;
  const optimize = (chargers: typeof candidates, excluded: string[]) =>
    optimizeChargingStops(
      baseEnriched.samples,
      chargers,
      req.vehicle,
      options,
      lockedIds,
      excluded,
      favoriteIds,
      stays,
      false,
      waypointIds,
    );
  // Every plan that may be shown goes through this: the first choice and a later replacement.
  const checkLiveStatus = async (initial: OptimizationOutput, excluded: string[]) => {
    const { loadLiveStatus } = providers;
    if (!loadLiveStatus || initial.chargingStops.length === 0)
      return { opt: initial, chargers: candidates, excludedIds: excluded, warnings: [] };
    return avoidUnusableStops({
      initial,
      chargers: candidates,
      options,
      lockedIds,
      excludedIds: excluded,
      loadStatus: loadLiveStatus,
      optimize,
    });
  };
  const first = await checkLiveStatus(optimize(candidates, excludedIds), excludedIds);
  let opt = first.opt;
  candidates = first.chargers;
  excludedIds = first.excludedIds;
  const liveWarnings: string[] = [...atWaypoints.warnings, ...first.warnings];

  let provider = rawRoute.provider;
  let finalGeometry = rawRoute.geometry;
  let finalTrafficDelayMin = rawRoute.trafficDelayMin;
  let finalDistanceKm = opt.totalDistanceKm;
  let finalDrivingTimeMin = opt.drivingTimeMin;
  let reroutedThroughChargers = false;
  const rerouteWarnings: string[] = [];

  // 4. Real Re-Routing through chosen charging stops (+ opposite-carriageway detection!)
  if (opt.chargingStops.length > 0) {
    const tryReroute = async (stops: typeof opt.chargingStops) => {
      const orderedPts = buildOrderedReroutePoints(
        baseRoutePoints,
        rawRoute.sampledPoints,
        stops.map((s) => ({
          lat: s.station.lat,
          lng: s.station.lng,
          routeKm: s.distanceFromStartKm,
        })),
      );
      const indexOf = (stay: { pointIndex: number }) =>
        orderedPts.combined.findIndex((c) => c.pointIndex === stay.pointIndex);
      const chargingMin = [...stays, null].map((stay, i) =>
        stops
          .filter(
            (s) =>
              s.distanceFromStartKm >= (stays[i - 1]?.routeKm ?? 0) &&
              s.distanceFromStartKm < (stay?.routeKm ?? Infinity),
          )
          .reduce((sum, s) => sum + s.chargeTimeMin + s.overheadTimeMin, 0),
      );
      const road = await routeWithBreaks(
        orderedPts.points,
        stays.map((s) => ({ pointIndex: indexOf(s) + 1, minutes: s.minutes })),
        context,
        chargingMin,
      );
      const positions = visitDistances(orderedPts.points.slice(1, -1), road.sampledPoints);
      const stopKms = positions.filter((_, i) => orderedPts.combined[i].charger);
      const staysOnRoad = stays.map((s) => ({ ...s, routeKm: positions[indexOf(s)] }));
      return { ...road, stopKms, stays: staysOnRoad };
    };

    try {
      let rerouted = await tryReroute(opt.chargingStops);
      const expectedDetourKm = opt.chargingStops.reduce((sum, s) => sum + s.detourKm, 0);
      const realExtraKm = rerouted.totalDistanceKm - rawRoute.totalDistanceKm;

      // Detect highway opposite-carriageway trap (tiny straight-line distance, huge road detour!)
      if (realExtraKm > Math.max(12, expectedDetourKm + 11)) {
        const lockedSet = new Set(lockedIds);
        const suspect = [...opt.chargingStops]
          .filter((s) => !lockedSet.has(s.station.id))
          .sort((a, b) => a.station.distanceFromRouteKm - b.station.distanceFromRouteKm)[0];

        if (suspect && !lockedIds.includes(suspect.station.id)) {
          // The suspect stays excluded while the live check plans again, so it cannot return.
          const altExcluded = [...excludedIds, suspect.station.id];
          const altOpt = optimize(candidates, altExcluded);

          if (altOpt.chargingStops.length > 0) {
            try {
              const alt = await checkLiveStatus(altOpt, altExcluded);
              const altRerouted = await tryReroute(alt.opt.chargingStops);
              if (altRerouted.totalDistanceKm < rerouted.totalDistanceKm - 5) {
                rerouteWarnings.push(
                  `Gegenfahrbahn-Schutz: „${suspect.station.name}“ hätte +${Math.round(realExtraKm)} km realen Umweg verursacht und wurde automatisch ersetzt.`,
                );
                opt = alt.opt;
                candidates = alt.chargers;
                excludedIds = alt.excludedIds;
                // A fixed stop is part of both plans and would be reported twice.
                liveWarnings.push(...alt.warnings.filter((w) => !liveWarnings.includes(w)));
                rerouted = altRerouted;
              }
            } catch (err) {
              // Keep first reroute
              logEvent('warn', 'reroute_alternative_failed', { error: errorName(err) });
            }
          }
        }
      }

      // Re-evaluate the chosen stops on the real geometry (detours included), so arrival SoC
      // at every charger reflects the actual road distance, elevation and weather.
      const reroutedWeather = await loadWeather(
        rerouted.sampledPoints,
        buildCorridorCacheKey('wx', rerouted.sampledPoints, `${weatherKeyExtra}:via`),
        breaksOf(rerouted.stays),
      );
      const replanned = replanStopsOnRoute(
        reroutedWeather.samples,
        opt.chargingStops,
        req.vehicle,
        options,
        rerouted.stopKms,
        rerouted.stays,
      );

      opt = { ...replanned, warnings: [...opt.warnings, ...replanned.warnings] };
      enriched = reroutedWeather;
      provider = rerouted.provider;
      finalGeometry = rerouted.geometry;
      finalTrafficDelayMin = rerouted.trafficDelayMin;
      finalDistanceKm = Number(rerouted.totalDistanceKm.toFixed(1));
      finalDrivingTimeMin = opt.drivingTimeMin;
      reroutedThroughChargers = true;
      // This route is the one shown, so a fallback to OSRM here must not stay silent.
      rerouteWarnings.push(...rerouted.warnings.filter((w) => !rawRoute.warnings.includes(w)));
    } catch (err) {
      logEvent('warn', 'reroute_through_chargers_failed', { error: errorName(err) });
      rerouteWarnings.push(
        'Zufahrten zu Ladestationen konnten nicht geprüft werden. Bitte neu planen.',
      );
    }
  }

  // 4b. Enrich chosen charging stops with live availability + real nearby amenities.
  // TomTom fills in where the operators' own data is missing or delayed.
  if (opt.chargingStops.length > 0) {
    const { loadLiveStatus } = providers;
    if (loadLiveStatus) {
      opt.chargingStops = await Promise.all(
        opt.chargingStops.map(async (stop) => {
          const availability = await loadLiveStatus(stop.station);
          if (!availability) return stop;
          return {
            ...stop,
            station: { ...stop.station, availability, stallCount: availability.total },
          };
        }),
      );
      await dropDefectiveBackups(opt.chargingStops, loadLiveStatus);
    }
    await Promise.all([
      providers
        .enrichStopsWithTomTomAvailability?.(opt.chargingStops, tomtomApiKey)
        .catch(() => {}),
      providers.enrichStopsWithNearbyAmenities(opt.chargingStops, env.TELEMETRY_KV).catch((err) => {
        logEvent('warn', 'amenities_failed', { error: errorName(err) });
        rerouteWarnings.push('Ausstattung der Ladestationen konnte nicht geladen werden.');
      }),
    ]);
  }

  // The speeds along the route already contain the delay by traffic.
  const totalDrivingTimeMin = Number(finalDrivingTimeMin.toFixed(1));
  const stayTimeMin = opt.stays.reduce((sum, s) => sum + s.minutes, 0);
  const totalTripTimeMin = Number(
    (totalDrivingTimeMin + opt.chargingTimeMin + stayTimeMin).toFixed(1),
  );
  const avgConsumptionKwh100 =
    finalDistanceKm > 0.5
      ? Number(((opt.totalEnergyConsumedKwh / finalDistanceKm) * 100).toFixed(1))
      : req.vehicle.referenceConsumption110Kwh100;

  const tollAdvisories = detectTollAdvisories(finalGeometry, req.options.avoid?.tolls);
  const subscriptionAdvice = evaluateSubscriptionSavings(opt.chargingStops);

  if (req.options.serwaysOnly) {
    const elsewhere = opt.chargingStops.filter((s) => !s.station.serways);
    if (elsewhere.length > 0) {
      liveWarnings.push(
        `Nicht überall ist ein Serways-Lader erreichbar. Außerhalb von Serways eingeplant: ${elsewhere.map((s) => `„${s.station.name}“`).join(', ')}.`,
      );
    }
  }

  const response: RoutePlanResponse = {
    routingProvider: provider,
    chargerProvider: chargerRes.provider,
    origin: {
      lat: req.origin.lat,
      lng: req.origin.lng,
      label: req.origin.label || 'Start',
    },
    destination: {
      lat: req.destination.lat,
      lng: req.destination.lng,
      label: req.destination.label || 'Ziel',
      ...(isRoundTrip && req.destination.stay ? { stay: req.destination.stay } : {}),
    },
    waypoints: userWaypoints,
    roundTrip: isRoundTrip,
    departureTimeIso: new Date(departureMs).toISOString(),
    reroutedThroughChargers,
    serwaysFilter: serwaysOnly || undefined,
    geometry: finalGeometry,
    profile: opt.profile,
    chargingStops: opt.chargingStops,
    stays: opt.stays.length > 0 ? opt.stays : undefined,
    corridorChargers: chargersAlongRoute(
      chargerRes.chargers,
      finalDistanceKm,
      req.options.networkPreferences,
    ),
    tollAdvisories: tollAdvisories.length > 0 ? tollAdvisories : undefined,
    subscriptionAdvice: subscriptionAdvice.length > 0 ? subscriptionAdvice : undefined,
    summary: {
      totalDistanceKm: finalDistanceKm,
      drivingTimeMin: totalDrivingTimeMin,
      trafficDelayMin: Number(finalTrafficDelayMin.toFixed(1)),
      chargingTimeMin: opt.chargingTimeMin,
      stayTimeMin: stayTimeMin || undefined,
      totalTripTimeMin,
      startSocPct: req.options.startSocPct,
      arrivalSocPct: opt.arrivalSocPct,
      avgConsumptionKwh100,
      totalEnergyConsumedKwh: opt.totalEnergyConsumedKwh,
      totalEnergyChargedKwh: opt.totalEnergyChargedKwh,
      estimatedChargingCostEur: opt.estimatedChargingCostEur,
      reachableWithoutCharging: opt.reachableWithoutCharging,
    },
    energyBreakdown: opt.energyBreakdown,
    weather: enriched.weather,
    warnings: [
      ...rawRoute.warnings,
      ...enriched.warnings,
      ...chargerRes.warnings,
      ...econtrolWarnings,
      ...liveWarnings,
      ...rerouteWarnings,
      ...opt.warnings,
    ],
    computedAt: new Date().toISOString(),
  };

  return response;
}
