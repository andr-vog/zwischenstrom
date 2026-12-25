import { describe, expect, it, vi } from 'vitest';
import { optimizeChargingStops } from '../shared/optimizer';
import { stopArrivalMs } from '../shared/journey';
import { toVehicleProfile, VEHICLE_CATALOG } from '../shared/vehicleCatalog';
import type { ChargerAvailability, RoutePlanResponse, TripOptions } from '../shared/types';
import { createApiApp } from '../server/app';
import { avoidUnusableStops } from '../server/planning/liveStops';
import { CHARGER_HISTORY_KEY } from '../server/services/chargerHistory';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute';

const NOW = Date.parse('2026-12-25T15:40:00Z');
const vehicle = toVehicleProfile(VEHICLE_CATALOG.find((v) => v.id === 'skoda-elroq-85-77-nmc')!);
const options: TripOptions = { ...DEFAULT_TRIP_OPTIONS, weatherMode: 'manual' };
const chargers = syntheticChargers(500, 25, 300);
const samples = syntheticSamples(500);

const status = (over: Partial<ChargerAvailability>): ChargerAvailability => ({
  total: 4,
  available: 0,
  occupied: 0,
  outOfService: 0,
  unknown: 0,
  updatedAt: new Date(NOW - 5 * 60_000).toISOString(),
  stale: false,
  ...over,
});

async function check(
  statusOf: (id: string) => ChargerAvailability | undefined,
  {
    locked = [] as string[],
    startSocPct = 90,
    departureTimeIso = undefined as string | undefined,
  } = {},
) {
  const opts = { ...options, startSocPct, departureTimeIso };
  const optimize = (pool: typeof chargers, excluded: string[]) =>
    optimizeChargingStops(samples, pool, vehicle, opts, locked, excluded);
  const initial = optimize(chargers, []);
  const first = initial.chargingStops[0].station;
  const loadStatus = vi.fn(async (s: { id: string }) => statusOf(s.id));
  const result = await avoidUnusableStops({
    initial,
    chargers,
    options: opts,
    lockedIds: locked,
    excludedIds: [],
    loadStatus,
    optimize,
    now: NOW,
  });
  return { first, result, ids: result.opt.chargingStops.map((s) => s.station.id), loadStatus };
}
const firstStop = (startSocPct: number, locked: string[] = []) =>
  optimizeChargingStops(samples, chargers, vehicle, { ...options, startSocPct }, locked)
    .chargingStops[0].station.id;

describe('stops that cannot be used', () => {
  it('replaces a site that is out of order', async () => {
    const id = firstStop(90);
    const { ids, result, first } = await check((s) =>
      s === id ? status({ outOfService: 4 }) : status({ available: 4 }),
    );
    expect(first.id).toBe(id);
    expect(ids).not.toContain(id);
    expect(ids.length).toBeGreaterThan(0);
    expect(result.excludedIds).toEqual([id]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('wurde ersetzt');
  });

  it('keeps a stop the driver fixed, with a warning', async () => {
    const id = firstStop(90);
    const { ids, result } = await check(
      (s) => (s === id ? status({ outOfService: 4 }) : undefined),
      {
        locked: [id],
      },
    );
    expect(ids).toContain(id);
    expect(result.warnings[0]).toContain('fixiert');
  });

  it('keeps the plan when every site is out of order', async () => {
    const { ids, result, loadStatus } = await check(() => status({ outOfService: 4 }));
    expect(ids.length).toBeGreaterThan(0);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(loadStatus.mock.calls.length).toBeLessThan(20);
  });

  it('avoids a full site only when it comes up soon and the data is current', async () => {
    const id = firstStop(32);
    const full =
      (over = {}) =>
      (s: string) =>
        s === id ? status({ occupied: 4, ...over }) : status({ available: 4 });
    expect((await check(full(), { startSocPct: 32 })).ids).not.toContain(id);
    expect((await check(full({ stale: true }), { startSocPct: 32 })).ids).toContain(id);
    expect(
      (await check(full(), { startSocPct: 32, departureTimeIso: '2026-12-26T08:00:00Z' })).ids,
    ).toContain(id);
  });

  it('changes nothing without live data', async () => {
    const { result } = await check(() => undefined);
    expect(result.warnings).toEqual([]);
    expect(result.excludedIds).toEqual([]);
  });
});

it('estimates the arrival at each stop including earlier charging', () => {
  const plan = {
    summary: { totalDistanceKm: 400, drivingTimeMin: 240 },
    chargingStops: [
      { distanceFromStartKm: 100, chargeTimeMin: 20, overheadTimeMin: 5 },
      { distanceFromStartKm: 300, chargeTimeMin: 10, overheadTimeMin: 5 },
    ],
  } as unknown as RoutePlanResponse;
  expect(stopArrivalMs(plan, 0, NOW) - NOW).toBe(60 * 60_000);
  expect(stopArrivalMs(plan, 1, NOW) - NOW).toBe(205 * 60_000);
});

it('serves the recorded history only with the token', async () => {
  const kv = {
    get: async (key: string) =>
      key === CHARGER_HISTORY_KEY ? JSON.stringify({ a: { stationId: 'a' } }) : null,
    put: async () => {},
  };
  const app = createApiApp(() => ({ TELEMETRY_KV: kv, API_TOKEN: 'secret' }), {});
  expect((await app.request('/api/chargers/history')).status).toBe(401);
  const res = await app.request('/api/chargers/history', {
    headers: { Authorization: 'Bearer secret' },
  });
  expect(await res.json()).toEqual({ stations: [{ stationId: 'a' }] });
});
