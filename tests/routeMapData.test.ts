import { describe, expect, it } from 'vitest';
import { chargersAlongRoute } from '../server/planning/shownChargers';
import type { ChargerStation } from '../shared/types';
import { detourText, labelPoint } from '../src/lib/alternativeRoute';

const charger = (id: string, routeKm: number, extra: Partial<ChargerStation> = {}) =>
  ({
    id,
    name: id,
    operator: id,
    lat: 49,
    lng: 9,
    routeKm,
    distanceFromRouteKm: 1,
    maxPowerKw: 150,
    ...extra,
  }) as ChargerStation;

describe('chargers shown on the map', () => {
  it('covers the whole route although the start has more chargers than fit', () => {
    const dense = Array.from({ length: 200 }, (_, i) => charger(`a${i}`, i / 4));
    const rest = Array.from({ length: 40 }, (_, i) => charger(`b${i}`, 52 + i * 10));
    const shown = chargersAlongRoute([...dense, ...rest], 450, {});
    expect(shown).toHaveLength(80);
    const kms = [0, ...shown.map((c) => c.routeKm), 450];
    expect(Math.max(...kms.slice(1).map((km, i) => km - kms[i]))).toBeLessThanOrEqual(25);
    expect(shown.map((c) => c.routeKm)).toEqual(shown.map((c) => c.routeKm).sort((a, b) => a - b));
  });
  it('shows preferred networks first and avoided ones last', () => {
    const list = [
      charger('avoided', 10, { networkId: 'x', maxPowerKw: 400 }),
      charger('other', 10, { maxPowerKw: 300 }),
      charger('preferred', 10, { networkId: 'ionity' }),
    ];
    const shown = chargersAlongRoute(list, 100, { x: 'avoid', ionity: 'prefer' }, 2);
    expect(shown.map((c) => c.id).sort()).toEqual(['other', 'preferred']);
  });
  it('keeps short lists as they are', () => {
    const list = [charger('a', 5), charger('b', 1)];
    expect(chargersAlongRoute(list, 100, {})).toBe(list);
  });
});

describe('alternative route on the map', () => {
  const active = { totalTripTimeMin: 255, totalDistanceKm: 443 };
  it('states the extra time and distance', () => {
    expect(detourText(active, { totalTripTimeMin: 258.2, totalDistanceKm: 441 })).toBe(
      '+3 min · −2 km',
    );
    expect(detourText(active, active)).toBe('±0 min · ±0 km');
  });
  it('puts the label where the routes are farthest apart', () => {
    const main: [number, number][] = [
      [9, 48],
      [9, 49],
      [9, 50],
    ];
    const other: [number, number][] = [
      [9, 48],
      [10, 49],
      [9, 50],
    ];
    expect(labelPoint(main, other)).toEqual([10, 49]);
    expect(labelPoint(main, [])).toBeNull();
  });
});
