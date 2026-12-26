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

export function thinPolyline(
  coords: Array<[number, number]>,
  maxPoints: number,
): Array<[number, number]> {
  if (coords.length <= maxPoints) return coords;
  const stride = Math.ceil(coords.length / maxPoints);
  const out: Array<[number, number]> = [];
  for (let i = 0; i < coords.length; i += stride) {
    out.push(coords[i]);
  }
  const last = coords[coords.length - 1];
  const outLast = out[out.length - 1];
  if (outLast[0] !== last[0] || outLast[1] !== last[1]) {
    out.push(last);
  }
  return out;
}
