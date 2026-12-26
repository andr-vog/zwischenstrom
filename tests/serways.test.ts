import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropOppositeSerways, loadSerwaysSites, markSerways } from '../server/services/serways';
import { optimizeChargingStops } from '../shared/optimizer';
import { VEHICLE_CATALOG } from '../shared/vehicleCatalog';
import { resetProviderBreakers } from '../server/lib/http';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import type { ChargerStation } from '../shared/types';

const charger = (id: string, routeKm: number, over: Partial<ChargerStation> = {}) =>
  ({
    id,
    name: id,
    operator: id,
    networkId: null,
    lat: 50,
    lng: 9,
    maxPowerKw: 300,
    connectorTypes: ['CCS'],
    distanceFromRouteKm: 0.1,
    routeKm,
    source: 'mobidata',
    ...over,
  }) as ChargerStation;

afterEach(() => {
  vi.unstubAllGlobals();
  resetProviderBreakers();
});

describe('Serways service areas', () => {
  it('marks chargers by where they stand, whoever runs them', () => {
    const [near, far] = markSerways(
      [charger('EnBW', 1, { lat: 50.002 }), charger('IONITY', 1, { lat: 50.01 })],
      [{ name: 'Serways Beispiel', lat: 50, lng: 9 }],
    );
    expect(near.serways).toBe('Serways Beispiel');
    expect(far.serways).toBeUndefined();
  });

  it('leaves out the service area across the motorway', () => {
    // Heading east: south is on the right.
    const road: Array<[number, number]> = [
      [9, 50],
      [10, 50],
    ];
    const at = { serways: 'Serways', routeKm: 36, lng: 9.5 };
    const south = charger('south', 36, { ...at, lat: 49.999 });
    const north = charger('north', 36, { ...at, lat: 50.001 });
    const alone = charger('alone', 60, { serways: 'Serways', lat: 50.001, lng: 9.84 });
    const kept = dropOppositeSerways([north, south, alone], road, 71.5);
    expect(kept.map((c) => c.id)).toEqual(['south', 'alone']);
    expect(dropOppositeSerways([north, south], road, 71.5, ['north'])).toHaveLength(2);
  });

  const samples = Array.from({ length: 101 }, (_, i) => ({
    lat: 50,
    lng: 9 + i * 0.05,
    distanceKm: i * 3.5,
    speedKmh: 120,
    elevationM: 100,
    tempC: 15,
    windSpeedKmh: 0,
    windDirectionDeg: 0,
    headwindKmh: 0,
  })) as unknown as Parameters<typeof optimizeChargingStops>[0];
  const vehicle = VEHICLE_CATALOG[0];
  const options = { ...DEFAULT_TRIP_OPTIONS, startSocPct: 60, serwaysOnly: true };
  const ids = (chargers: ChargerStation[], serwaysOnly = true) =>
    optimizeChargingStops(samples, chargers, vehicle, {
      ...options,
      serwaysOnly,
    }).chargingStops.map((s) => s.station.id);

  it('takes the Serways charger over a faster one elsewhere', () => {
    const chargers = [50, 100, 150, 200, 250, 300].flatMap((km) => [
      charger(`other-${km}`, km, { maxPowerKw: 350 }),
      charger(`serways-${km}`, km + 2, { maxPowerKw: 150, serways: 'Serways' }),
    ]);
    const stops = ids(chargers);
    expect(stops.length).toBeGreaterThan(0);
    expect(stops.every((id) => id.startsWith('serways'))).toBe(true);
    expect(ids(chargers, false).some((id) => id.startsWith('other'))).toBe(true);
  });

  it('charges elsewhere where no Serways charger can be reached', () => {
    const chargers = [
      charger('other-100', 100),
      charger('serways-320', 320, { serways: 'Serways' }),
    ];
    expect(ids(chargers)[0]).toBe('other-100');
  });

  it('keeps nothing from a failed or partial OpenStreetMap answer', async () => {
    let body: unknown = { elements: [], remark: 'timeout' };
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body)));
    expect(await loadSerwaysSites()).toBeNull();
    body = { elements: [{ center: { lat: 51, lon: 10 }, tags: { name: 'Serways Beispiel' } }] };
    expect(await loadSerwaysSites()).toEqual([{ name: 'Serways Beispiel', lat: 51, lng: 10 }]);
  });
});
