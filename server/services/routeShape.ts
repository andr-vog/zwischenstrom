export interface RawRoutePoint {
  lat: number;
  lng: number;
  distanceKm: number;
  /** Speed driven when the road is clear; it decides the consumption. */
  speedKmh: number;
  /** Distance per time on the way here, with traffic, bends and roadworks; decides the arrival. */
  avgSpeedKmh?: number;
}

/**
 * Speed on a motorway without a limit. The consumption model lowers it to the speed the
 * driver prefers, so routing must not hand over a lower one.
 */
export const UNLIMITED_KMH = 140;
/**
 * The driving speed on a stretch is at most this much above the average reached there. In a
 * traffic jam nobody drives at the speed limit.
 */
export const MAX_ABOVE_AVERAGE = 1.25;
/** OSRM's public car profile lowers every tagged speed limit to 80 %. */
export const OSRM_SPEED_FACTOR = 0.8;
/** From here on an OSRM speed belongs to a motorway or a road with a limit of 110 or more. */
export const OSRM_FAST_ROAD_KMH = 88;

export interface RawRouteResult {
  provider: 'google' | 'tomtom' | 'osrm';
  geometry: Array<[number, number]>; // [lng, lat]
  sampledPoints: RawRoutePoint[];
  totalDistanceKm: number;
  travelTimeMin: number;
  trafficDelayMin: number;
  warnings: string[];
}

/**
 * Resamples a dense polyline with per-vertex distances & speeds into ~45..110 well-spaced sample points
 * for Open-Meteo elevation/weather lookup and physics integration.
 */
export function resampleRoutePoints(dense: RawRoutePoint[], targetStepKm: number): RawRoutePoint[] {
  if (dense.length <= 2) return dense;
  const totalKm = dense[dense.length - 1].distanceKm;
  const stepKm = Math.max(2.0, Math.min(8.0, targetStepKm || totalKm / 75));

  const out: RawRoutePoint[] = [dense[0]];
  let nextMarkKm = stepKm;
  let speedAcc = 0;
  let hours = 0;
  let speedWeight = 0;

  for (let i = 1; i < dense.length; i++) {
    const prev = dense[i - 1];
    const curr = dense[i];
    const dKm = Math.max(0.0001, curr.distanceKm - prev.distanceKm);
    speedAcc += curr.speedKmh * dKm;
    hours += dKm / Math.max(3, curr.avgSpeedKmh ?? curr.speedKmh);
    speedWeight += dKm;

    if (curr.distanceKm >= nextMarkKm || i === dense.length - 1) {
      const avgSpeed = speedWeight > 0 ? speedAcc / speedWeight : curr.speedKmh;
      out.push({
        lat: curr.lat,
        lng: curr.lng,
        distanceKm: curr.distanceKm,
        speedKmh: Math.max(20, Math.min(150, avgSpeed)),
        ...(curr.avgSpeedKmh === undefined ? {} : { avgSpeedKmh: speedWeight / hours }),
      });
      nextMarkKm = curr.distanceKm + stepKm;
      speedAcc = 0;
      hours = 0;
      speedWeight = 0;
    }
  }

  return out;
}

/** How far the line drawn on the map may leave the line of the routing service. */
const LINE_TOLERANCE_M = 3;

/**
 * Drops points of a route line that the map does not need (Douglas-Peucker): straight stretches
 * keep few points, bends and junctions keep theirs, however long the route is.
 */
export function simplifyPolyline(
  coords: Array<[number, number]>,
  toleranceM = LINE_TOLERANCE_M,
): Array<[number, number]> {
  if (coords.length <= 2) return coords;
  const mPerLat = 111_320;
  const keep = new Uint8Array(coords.length);
  keep[0] = keep[coords.length - 1] = 1;
  // A list of open stretches instead of recursion: long routes have very many points.
  const open: Array<[number, number]> = [[0, coords.length - 1]];
  while (open.length > 0) {
    const [from, to] = open.pop()!;
    const [fromLng, fromLat] = coords[from];
    const mPerLng = mPerLat * Math.cos((fromLat * Math.PI) / 180);
    const dx = (coords[to][0] - fromLng) * mPerLng;
    const dy = (coords[to][1] - fromLat) * mPerLat;
    const squared = dx * dx + dy * dy;
    let farthest = toleranceM;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const x = (coords[i][0] - fromLng) * mPerLng;
      const y = (coords[i][1] - fromLat) * mPerLat;
      const t = squared > 0 ? Math.max(0, Math.min(1, (x * dx + y * dy) / squared)) : 0;
      const distance = Math.hypot(x - t * dx, y - t * dy);
      if (distance > farthest) {
        farthest = distance;
        at = i;
      }
    }
    if (at >= 0) {
      keep[at] = 1;
      open.push([from, at], [at, to]);
    }
  }
  return coords.filter((_, i) => keep[i]);
}
