import { haversineDistanceM } from './physics.js';
import type { LatLng, LiveSocReading, RoutePlanResponse } from './types.js';

export function freshReading(reading: LiveSocReading | null, now: number) {
  if (!reading) return null;
  const age = now - Date.parse(reading.updatedAt);
  return age >= -30_000 &&
    age <= 180_000 &&
    Number.isFinite(reading.socPct) &&
    reading.socPct >= 0 &&
    reading.socPct <= 100
    ? reading
    : null;
}

type RoadPoint = LatLng & { km: number };
export function roadPoints(plan: Pick<RoutePlanResponse, 'geometry' | 'summary'>): RoadPoint[] {
  let length = 0;
  const road: RoadPoint[] = [];
  for (const [lng, lat] of plan.geometry) {
    const prev = road.at(-1);
    if (prev) length += haversineDistanceM(prev, { lat, lng }) / 1000;
    road.push({ lat, lng, km: length });
  }
  if (!length) return [];
  for (const p of road) p.km *= plan.summary.totalDistanceKm / length;
  return road;
}

// At a charger, the first point is arrival and the second one departure.
// Never interpolate the battery increase into the previous driving leg.
export function expectedSoc(profile: RoutePlanResponse['profile'], km: number) {
  if (!profile.length) return undefined;
  let a = profile[0];
  for (const b of profile.slice(1)) {
    if (b.distanceKm >= km && b.distanceKm > a.distanceKm) {
      const t = Math.max(0, (km - a.distanceKm) / (b.distanceKm - a.distanceKm));
      return a.socPct + (b.socPct - a.socPct) * t;
    }
    a = b;
  }
  return a.socPct;
}

export type Fix = LatLng & { accuracy: number; time: number; speedKmh: number | null };
export type Track = {
  km: number;
  time: number;
  misses: number;
  since: number;
  offRoute: boolean;
  offsetM: number;
};

// Project onto the route polyline. Weather/energy samples can be several km apart.
export function advanceTrack(road: RoadPoint[], fix: Fix, last?: Track): Track | undefined {
  if (
    !Number.isFinite(fix.accuracy) ||
    fix.accuracy > 80 ||
    fix.accuracy < 0 ||
    !Number.isFinite(fix.lat + fix.lng + fix.time) ||
    (last && last.time >= fix.time)
  )
    return last;
  const start = last?.km ?? 0;
  const limit = last
    ? start + 0.25 + ((fix.time - (last.misses ? last.since : last.time)) / 1000) * 0.065
    : Infinity;
  const scale = Math.cos((fix.lat * Math.PI) / 180);
  let cost = Infinity;
  let km = start;
  let offsetM = Infinity;
  for (let i = 1; i < road.length; i++) {
    const a = road[i - 1],
      b = road[i];
    if (b.km < start - 0.1 || a.km > limit) continue;
    const dx = (b.lng - a.lng) * scale,
      dy = b.lat - a.lat;
    const x = (fix.lng - a.lng) * scale,
      y = fix.lat - a.lat;
    const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
    const at = a.km + (b.km - a.km) * t;
    if (at < start - 0.1 || at > limit) continue;
    const distance = Math.hypot(x - dx * t, y - dy * t) * 111195;
    const score = distance + Math.min(40, Math.abs(at - start) * 5);
    if (score < cost) {
      cost = score;
      offsetM = distance;
      km = Math.max(start, at);
    }
  }
  const missed = offsetM > Math.max(100, fix.accuracy * 2);
  const misses = missed ? (last?.misses ?? 0) + 1 : 0;
  const since = missed && last?.misses ? last.since : fix.time;
  return {
    km: missed ? start : km,
    time: fix.time,
    misses,
    since,
    offsetM,
    offRoute: missed && (Boolean(last?.offRoute) || (misses >= 3 && fix.time - since >= 10000)),
  };
}
