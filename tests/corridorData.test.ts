import { describe, expect, it } from 'vitest';
import { fillElevationGaps } from '../server/services/weatherElevation.js';
import { projectOntoRoute } from '../server/services/routeGeometry.js';

describe('#16: elevation gaps are interpolated, never set to a constant', () => {
  const points = [0, 10, 20, 30, 40].map((distanceKm) => ({ distanceKm }));

  it('interpolates over distance between known values', () => {
    const { elevations, missing } = fillElevationGaps(points, [400, null, null, 1000, 1200]);
    expect(missing).toBe(2);
    expect(elevations[1]).toBeCloseTo(600);
    expect(elevations[2]).toBeCloseTo(800);
  });

  it('extends the nearest known value at the ends', () => {
    expect(fillElevationGaps(points, [null, 500, 600, null, null]).elevations).toEqual([
      500, 500, 600, 600, 600,
    ]);
  });

  it('falls back to a flat profile without fake grades when nothing is known', () => {
    const { elevations, missing } = fillElevationGaps(points, [null, null, null, null, null]);
    expect(missing).toBe(5);
    expect(new Set(elevations).size).toBe(1);
  });
});

describe('#16: chargers are projected onto route segments', () => {
  // Straight line east along 47°N, sample points ~7.6 km apart.
  const route = [
    { lat: 47, lng: 15.0, distanceKm: 0 },
    { lat: 47, lng: 15.1, distanceKm: 7.58 },
    { lat: 47, lng: 15.2, distanceKm: 15.16 },
  ];

  it('treats a charger on the road between two sample points as on-route', () => {
    const proj = projectOntoRoute(47, 15.05, route);
    expect(proj.distanceFromRouteKm).toBeLessThan(0.05);
    expect(proj.routeKm).toBeCloseTo(3.79, 1);
  });

  it('measures the perpendicular distance for an off-route charger', () => {
    const proj = projectOntoRoute(47.009, 15.15, route); // ~1 km north of the road
    expect(proj.distanceFromRouteKm).toBeGreaterThan(0.9);
    expect(proj.distanceFromRouteKm).toBeLessThan(1.1);
    expect(proj.routeKm).toBeCloseTo(11.37, 0);
  });

  it('clamps beyond the route end', () => {
    expect(projectOntoRoute(47, 15.3, route).routeKm).toBeCloseTo(15.16, 1);
  });
});
