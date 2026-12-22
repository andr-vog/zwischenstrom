import type { RawRoutePoint } from './routing.js';

const EARTH_RADIUS_M = 6_371_000;

/**
 * Projects a coordinate onto the route polyline (segments, not just sample points).
 * Sample points are 2.5-8 km apart, so snapping to the nearest point overstated the
 * distance of an on-route charger by up to ~4 km and shifted its route kilometre.
 * Uses a local equirectangular approximation per segment, accurate to metres at this scale.
 */
export function projectOntoRoute(
  lat: number,
  lng: number,
  routePoints: Array<Pick<RawRoutePoint, 'lat' | 'lng' | 'distanceKm'>>,
): { routeKm: number; distanceFromRouteKm: number } {
  if (routePoints.length === 0) return { routeKm: 0, distanceFromRouteKm: Infinity };
  const toRad = Math.PI / 180;
  const cosLat = Math.cos(lat * toRad);
  const toXY = (p: { lat: number; lng: number }) => ({
    x: (p.lng - lng) * toRad * cosLat * EARTH_RADIUS_M,
    y: (p.lat - lat) * toRad * EARTH_RADIUS_M,
  });

  let bestDistM = Infinity;
  let bestKm = routePoints[0].distanceKm;
  const consider = (distM: number, km: number) => {
    if (distM < bestDistM) {
      bestDistM = distM;
      bestKm = km;
    }
  };

  if (routePoints.length === 1) {
    const a = toXY(routePoints[0]);
    consider(Math.hypot(a.x, a.y), routePoints[0].distanceKm);
  }
  for (let i = 0; i < routePoints.length - 1; i++) {
    const pa = routePoints[i];
    const pb = routePoints[i + 1];
    const a = toXY(pa);
    const b = toXY(pb);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    // The query point is the origin of the local frame.
    const t = lenSq > 0 ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lenSq)) : 0;
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    consider(Math.hypot(px, py), pa.distanceKm + t * (pb.distanceKm - pa.distanceKm));
  }

  return {
    routeKm: Number(bestKm.toFixed(2)),
    distanceFromRouteKm: Number((bestDistM / 1000).toFixed(2)),
  };
}
