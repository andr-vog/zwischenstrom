import { haversineDistanceM } from './physics.js';
import type { LatLng, RoutePlanResponse, TripOptions } from './types.js';

type Sample = LatLng & { distanceKm: number };

// Match all visits together. The same location may occur on both legs of a trip.
export function visitDistances(visits: LatLng[], samples: Sample[]): number[] {
  if (!visits.length || !samples.length) return visits.map(() => 0);
  const strict = samples.length >= visits.length + 2;
  const first = strict ? 1 : 0;
  const last = samples.length - 1 - first;
  let costs = samples.map(() => 0);
  const parents: number[][] = [];
  for (const [i, visit] of visits.entries()) {
    const next = samples.map(() => Infinity);
    const prev: number[] = [];
    let best = first;
    const step = strict && i > 0 ? 1 : 0;
    for (let j = first + step; j <= last; j++) {
      if (costs[j - step] < costs[best]) best = j - step;
      next[j] = costs[best] + haversineDistanceM(visit, samples[j]);
      prev[j] = best;
    }
    parents.push(prev);
    costs = next;
  }
  let cursor = costs.indexOf(Math.min(...costs));
  const result: number[] = [];
  for (let i = visits.length - 1; i >= 0; i--) {
    result[i] = samples[cursor].distanceKm;
    cursor = parents[i][cursor];
  }
  return result;
}

export function itinerary(plan: RoutePlanResponse) {
  const waypoints = plan.waypoints ?? [];
  const visits = plan.roundTrip
    ? [...waypoints, plan.destination, ...[...waypoints].reverse()]
    : waypoints;
  const km = visitDistances(
    visits,
    plan.profile.filter((p) => !p.isChargingStop),
  );
  return [
    ...visits.map((place, i) => ({ place, km: km[i], stopIndex: -1 })),
    ...plan.chargingStops.map((s, stopIndex) => ({
      place: { ...s.station, label: s.station.name },
      km: s.distanceFromStartKm,
      stopIndex,
    })),
  ].sort((a, b) => a.km - b.km);
}

export function routeStatus(
  plan: Pick<
    RoutePlanResponse,
    'summary' | 'chargingStops' | 'profile' | 'geometry' | 'reroutedThroughChargers'
  >,
  limits: Pick<TripOptions, 'minDestinationSocPct' | 'minChargerArrivalSocPct'>,
  locked: string[] = [],
) {
  const { summary, chargingStops, profile } = plan;
  const levels = [
    summary.arrivalSocPct,
    ...profile.map((p) => p.socPct),
    ...chargingStops.map((s) => s.arrivalSocPct),
  ];
  if (levels.some((s) => s < 0)) return 'unreachable';
  if (
    profile.length < 2 ||
    plan.geometry.length < 2 ||
    !levels.every(Number.isFinite) ||
    locked.some((id) => !chargingStops.some((s) => s.station.id === id)) ||
    (chargingStops.length > 0 && !plan.reroutedThroughChargers)
  )
    return 'incomplete';
  if (
    summary.arrivalSocPct < limits.minDestinationSocPct ||
    chargingStops.some((s) => s.arrivalSocPct < limits.minChargerArrivalSocPct) ||
    levels.some((s) => s < Math.min(limits.minDestinationSocPct, limits.minChargerArrivalSocPct))
  )
    return 'reserve';
  return 'ready';
}

// A corridor search returns each physical station once. Keep its original ID
// for cards, notes and exclusions, but allow a second visit on the other leg.
export function roundTripCandidates<
  T extends LatLng & { id: string; routeKm: number; distanceFromRouteKm: number },
>(stations: T[], samples: Sample[], turnaroundKm: number, locked: string[]): T[] {
  return stations.flatMap((station) => {
    // A pin refers to one particular visit, never require two charges.
    if (locked.includes(station.id)) return [station];
    const outbound = station.routeKm < turnaroundKm;
    let best = Infinity;
    let km = 0;
    for (const point of samples) {
      if (
        point.distanceKm < turnaroundKm === outbound ||
        Math.abs(point.distanceKm - station.routeKm) < 10
      )
        continue;
      const distance = haversineDistanceM(point, station) / 1000;
      if (distance < best) {
        best = distance;
        km = point.distanceKm;
      }
    }
    if (best > Math.min(5, station.distanceFromRouteKm + 1)) return [station];
    return [station, { ...station, routeKm: km, distanceFromRouteKm: best }];
  });
}

/** Expected arrival at a charging stop: driving time by distance plus earlier charging breaks. */
export function stopArrivalMs(
  plan: Pick<RoutePlanResponse, 'chargingStops' | 'summary'>,
  index: number,
  departureMs: number,
): number {
  const { totalDistanceKm, drivingTimeMin } = plan.summary;
  const driving =
    (drivingTimeMin * plan.chargingStops[index].distanceFromStartKm) / Math.max(1, totalDistanceKm);
  const charging = plan.chargingStops
    .slice(0, index)
    .reduce((sum, s) => sum + s.chargeTimeMin + s.overheadTimeMin, 0);
  return departureMs + (driving + charging) * 60_000;
}
