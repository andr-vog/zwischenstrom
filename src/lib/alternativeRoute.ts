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

/** Points at equal distances along a line, so that long straight stretches count as much as towns. */
function evenlySpaced(line: Geometry, count: number): Geometry {
  const lengths = line.map(([lng, lat], i) =>
    i === 0 ? 0 : haversineDistanceM({ lat, lng }, { lat: line[i - 1][1], lng: line[i - 1][0] }),
  );
  const total = lengths.reduce((sum, m) => sum + m, 0);
  const points: Geometry = [];
  let travelled = 0;
  for (let i = 1; i < line.length && points.length < count; i++) {
    const [fromLng, fromLat] = line[i - 1];
    const [toLng, toLat] = line[i];
    while (points.length < count) {
      const at = (total * (points.length + 0.5)) / count - travelled;
      if (at > lengths[i]) break;
      const t = lengths[i] > 0 ? at / lengths[i] : 0;
      points.push([fromLng + t * (toLng - fromLng), fromLat + t * (toLat - fromLat)]);
    }
    travelled += lengths[i];
  }
  return points;
}

/** Distance from a point to the nearest segment of a line, on a flat projection around the point. */
function distanceToLineKm([lng, lat]: [number, number], line: Geometry): number {
  const kmPerLat = 111.2;
  const kmPerLng = kmPerLat * Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  let ax = 0;
  let ay = 0;
  for (let i = 0; i < line.length; i++) {
    const bx = (line[i][0] - lng) * kmPerLng;
    const by = (line[i][1] - lat) * kmPerLat;
    if (i > 0) {
      const dx = bx - ax;
      const dy = by - ay;
      const squared = dx * dx + dy * dy;
      const t = squared > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / squared)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
    ax = bx;
    ay = by;
  }
  return best;
}

/** Mean distance of each candidate from the roads of a reference line, in km. */
export function deviationsKm(reference: Geometry, candidates: Geometry[]): number[] {
  const points = evenlySpaced(reference, 40);
  return candidates.map((line) =>
    points.length > 0
      ? points.reduce((sum, point) => sum + distanceToLineKm(point, line), 0) / points.length
      : Infinity,
  );
}
