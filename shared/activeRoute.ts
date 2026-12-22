import type { ActiveCarRoute, RoutePlanResponse, TripOptions } from './types.js';

/**
 * Downsamples a route's SoC profile into ~12 evenly spaced `(km, socPct)` checkpoints
 * so Android Auto can compute live SoC drift offline without transferring hundreds of points.
 */
export function compactExpectedSocProfile(
  profile: RoutePlanResponse['profile'],
  maxPoints = 12,
): Array<{ km: number; socPct: number }> {
  const drivingPoints = profile.filter((p) => !p.isChargingStop);
  if (drivingPoints.length === 0) return [];
  if (drivingPoints.length <= maxPoints) {
    return drivingPoints.map((p) => ({
      km: Number(p.distanceKm.toFixed(1)),
      socPct: Math.round(p.socPct),
    }));
  }
  const out: Array<{ km: number; socPct: number }> = [];
  const lastIdx = drivingPoints.length - 1;
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.round((i / (maxPoints - 1)) * lastIdx);
    const pt = drivingPoints[idx];
    out.push({
      km: Number(pt.distanceKm.toFixed(1)),
      socPct: Math.round(pt.socPct),
    });
  }
  return out;
}

/**
 * Converts a full `RoutePlanResponse` into the compact `ActiveCarRoute` synced via Cloudflare KV
 * between the web planner and the native Ortinga Drive Android Auto app.
 */
export function buildActiveCarRoute(
  plan: RoutePlanResponse,
  options?: Pick<TripOptions, 'minChargerArrivalSocPct' | 'minDestinationSocPct'>,
): ActiveCarRoute {
  const target = plan.roundTrip ? plan.origin : plan.destination;
  const firstStop = plan.chargingStops[0] ?? null;
  return {
    originLabel: plan.origin.label.split(',')[0].trim(),
    destinationLabel: target.label.split(',')[0].trim(),
    destinationLat: Number(target.lat.toFixed(6)),
    destinationLng: Number(target.lng.toFixed(6)),
    totalDistanceKm: plan.summary.totalDistanceKm,
    etaMinutes: Math.round(plan.summary.totalTripTimeMin),
    startSocPct: Math.round(plan.summary.startSocPct),
    arrivalSocPct: Math.round(plan.summary.arrivalSocPct),
    minChargerArrivalSocPct: options?.minChargerArrivalSocPct ?? 12,
    minDestinationSocPct: options?.minDestinationSocPct ?? 15,
    nextChargerName: firstStop ? firstStop.station.name : null,
    nextChargerPowerKw: firstStop ? firstStop.station.maxPowerKw : null,
    nextChargerDistanceKm: firstStop ? firstStop.distanceFromStartKm : null,
    nextChargerArrivalSocPct: firstStop ? Math.round(firstStop.arrivalSocPct) : null,
    nextChargerDepartureSocPct: firstStop ? Math.round(firstStop.departureSocPct) : null,
    nextChargerChargeMin: firstStop ? Math.round(firstStop.chargeTimeMin) : null,
    nextChargerLat: firstStop ? Number(firstStop.station.lat.toFixed(6)) : null,
    nextChargerLng: firstStop ? Number(firstStop.station.lng.toFixed(6)) : null,
    preconditionAtKm:
      firstStop && (firstStop.preconditioningRecommendedMinBefore ?? 0) > 0
        ? Math.max(0, Math.round(firstStop.distanceFromStartKm - 55))
        : null,
    currentRoad: `Richtung ${target.label.split(',')[0].trim()}`,
    expectedSocProfile: compactExpectedSocProfile(plan.profile),
    sentAt: new Date().toISOString(),
  };
}
