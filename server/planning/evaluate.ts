import { optimizeChargingStops, replanStopsOnRoute } from '../../shared/optimizer.js';
import { visitDistances, roundTripCandidates } from '../../shared/journey.js';
import { evaluateSubscriptionSavings } from '../../shared/pricing.js';
import { detectTollAdvisories } from '../../shared/tolls.js';
import type { LatLng, RoutePlanResponse } from '../../shared/types.js';
import { buildCorridorCacheKey } from '../services/kvCache.js';
import { type RawRoutePoint } from '../services/routing.js';
import type { PlanningContext } from './providers.js';
import type { RawRouteResult } from '../services/routing.js';
import { loadCorridor } from './corridor.js';
import { avoidUnusableStops } from './liveStops.js';
import { errorName, logEvent } from '../lib/log.js';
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
  const combined: Array<{ pt: LatLng; km: number; charger?: boolean }> = [
    ...middleUserPts.map((pt, i) => ({ pt, km: distances[i] })),
    ...stops.map((s) => ({ pt: { lat: s.lat, lng: s.lng }, km: s.routeKm, charger: true })),
  ].sort((a, b) => a.km - b.km);

  return { points: [start, ...combined.map((c) => c.pt), end], combined };
}

export async function evaluateRoute(rawRoute: RawRouteResult, context: PlanningContext) {
  const { req, env, providers, tomtomApiKey, baseRoutePoints, useLiveTraffic } = context;
  const isRoundTrip = Boolean(req.options.roundTrip);
  const userWaypoints = (req.waypoints ?? []).map((w, idx) => ({
    lat: w.lat,
    lng: w.lng,
    label: w.label || `Zwischenstopp ${idx + 1}`,
  }));

  const { baseEnriched, chargerRes, econtrolWarnings, loadWeather, weatherKeyExtra } =
    await loadCorridor(rawRoute, context);
  const lockedIds = req.lockedChargerIds ?? [];
  let excludedIds = [...(req.excludedChargerIds ?? [])];
  const favoriteIds = req.favoriteChargerIds ?? [];

  let candidates = isRoundTrip
    ? roundTripCandidates(
        chargerRes.chargers,
        rawRoute.sampledPoints,
        visitDistances(baseRoutePoints.slice(1, -1), rawRoute.sampledPoints)[userWaypoints.length],
        lockedIds,
      )
    : chargerRes.chargers;

  // 3. Initial EV Physics & Charging Stop Optimization
  let enriched = baseEnriched;
  const optimize = (chargers: typeof candidates, excluded: string[]) =>
    optimizeChargingStops(
      baseEnriched.samples,
      chargers,
      req.vehicle,
      req.options,
      lockedIds,
      excluded,
      favoriteIds,
    );
  let opt = optimize(candidates, excludedIds);
  const liveWarnings: string[] = [];
  if (providers.loadLiveStatus && opt.chargingStops.length > 0) {
    const checked = await avoidUnusableStops({
      initial: opt,
      chargers: candidates,
      options: req.options,
      lockedIds,
      excludedIds,
      loadStatus: providers.loadLiveStatus,
      optimize,
    });
    opt = checked.opt;
    candidates = checked.chargers;
    excludedIds = checked.excludedIds;
    liveWarnings.push(...checked.warnings);
  }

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
      const road = await providers.calculateRawRoute(
        orderedPts.points,
        tomtomApiKey,
        req.options.avoid,
        useLiveTraffic,
        req.options.routeOptimizationGoal === 'scenic',
      );
      const positions = visitDistances(orderedPts.points.slice(1, -1), road.sampledPoints);
      const stopKms = positions.filter((_, i) => orderedPts.combined[i].charger);
      return { ...road, stopKms };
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
          const altOpt = optimize(candidates, [...excludedIds, suspect.station.id]);

          if (altOpt.chargingStops.length > 0) {
            try {
              const altRerouted = await tryReroute(altOpt.chargingStops);
              if (altRerouted.totalDistanceKm < rerouted.totalDistanceKm - 5) {
                rerouteWarnings.push(
                  `Gegenfahrbahn-Schutz: „${suspect.station.name}“ hätte +${Math.round(realExtraKm)} km realen Umweg verursacht und wurde automatisch ersetzt.`,
                );
                opt = altOpt;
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
      );
      const replanned = replanStopsOnRoute(
        reroutedWeather.samples,
        opt.chargingStops,
        req.vehicle,
        req.options,
        rerouted.stopKms,
      );

      opt = { ...replanned, warnings: [...opt.warnings, ...replanned.warnings] };
      enriched = reroutedWeather;
      provider = rerouted.provider;
      finalGeometry = rerouted.geometry;
      finalTrafficDelayMin = rerouted.trafficDelayMin;
      finalDistanceKm = Number(rerouted.totalDistanceKm.toFixed(1));
      finalDrivingTimeMin = opt.drivingTimeMin;
      reroutedThroughChargers = true;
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

  const totalDrivingTimeMin = Number((finalDrivingTimeMin + finalTrafficDelayMin).toFixed(1));
  const totalTripTimeMin = Number((totalDrivingTimeMin + opt.chargingTimeMin).toFixed(1));
  const avgConsumptionKwh100 =
    finalDistanceKm > 0.5
      ? Number(((opt.totalEnergyConsumedKwh / finalDistanceKm) * 100).toFixed(1))
      : req.vehicle.referenceConsumption110Kwh100;

  const tollAdvisories = detectTollAdvisories(finalGeometry, req.options.avoid?.tolls);
  const subscriptionAdvice = evaluateSubscriptionSavings(opt.chargingStops);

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
    },
    waypoints: userWaypoints,
    roundTrip: isRoundTrip,
    reroutedThroughChargers,
    geometry: finalGeometry,
    profile: opt.profile,
    chargingStops: opt.chargingStops,
    corridorChargers: chargerRes.chargers.slice(0, 80),
    tollAdvisories: tollAdvisories.length > 0 ? tollAdvisories : undefined,
    subscriptionAdvice: subscriptionAdvice.length > 0 ? subscriptionAdvice : undefined,
    summary: {
      totalDistanceKm: finalDistanceKm,
      drivingTimeMin: totalDrivingTimeMin,
      trafficDelayMin: Number(finalTrafficDelayMin.toFixed(1)),
      chargingTimeMin: opt.chargingTimeMin,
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
