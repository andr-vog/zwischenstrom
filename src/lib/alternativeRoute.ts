import { haversineDistanceM } from '../../shared/physics';
import type { RoutePlanResponse } from '../../shared/types';

type Summary = Pick<RoutePlanResponse['summary'], 'totalTripTimeMin' | 'totalDistanceKm'>;
type Geometry = RoutePlanResponse['geometry'];

/** Extra time and distance of another route, for example "+3 min · −2 km". */
export function detourText(active: Summary, other: Summary): string {
  const signed = (value: number, unit: string) => {
    const n = Math.round(value);
    return `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n)} ${unit}`;
  };
  return [
    signed(other.totalTripTimeMin - active.totalTripTimeMin, 'min'),
    signed(other.totalDistanceKm - active.totalDistanceKm, 'km'),
  ].join(' · ');
}

const sample = (line: Geometry, count: number) => {
  const step = Math.max(1, Math.floor(line.length / count));
  return line.filter((_, i) => i % step === 0);
};

/** Point of the other route that lies farthest from the active one, where its label fits best. */
export function labelPoint(active: Geometry, other: Geometry): [number, number] | null {
  const road = sample(active, 300);
  let best: [number, number] | null = null;
  let bestDistance = -1;
  for (const [lng, lat] of sample(other, 120)) {
    let nearest = Infinity;
    for (const [roadLng, roadLat] of road) {
      nearest = Math.min(nearest, haversineDistanceM({ lat, lng }, { lat: roadLat, lng: roadLng }));
    }
    if (nearest > bestDistance) {
      bestDistance = nearest;
      best = [lng, lat];
    }
  }
  return best;
}
