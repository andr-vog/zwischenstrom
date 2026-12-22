import { describe, expect, it } from 'vitest';
import { createApiApp } from '../server/app.js';
import {
  appendSample,
  chargingEvents,
  isTripLog,
  measurementFromLog,
  type TripLog,
  type TripSample,
} from '../shared/tripLog';

const log = (samples: TripSample[] = []): TripLog => ({
  id: 'trip-test-1',
  vehicleId: 'id3',
  capacityKwh: 50,
  bikeRackMounted: false,
  startedAt: '2026-12-01T08:00:00Z',
  samples,
});
const at = (t: number, extra: Partial<TripSample> = {}): TripSample => ({
  t,
  lat: 47,
  lng: 15,
  planId: 'p1',
  km: t / 1000,
  speedKmh: 100,
  socPct: null,
  tempC: null,
  ...extra,
});
const soc = (t: number, socPct: number, extra: Partial<TripSample> = {}) =>
  at(t, { socPct, ...extra });

describe('drive recording', () => {
  it('thins out positions but keeps every battery reading', () => {
    let l = log();
    l = appendSample(l, at(0, { km: 0 }));
    l = appendSample(l, at(10_000, { km: 0.2 })); // too soon, too close
    l = appendSample(l, at(12_000, { km: 0.7 })); // 0.7 km further
    l = appendSample(l, at(20_000, { km: 0.8 })); // too soon again
    l = appendSample(l, soc(21_000, 80, { km: 0.8 })); // reading: always kept
    l = appendSample(l, soc(21_000, 80, { km: 0.8 })); // same reading again: once
    l = appendSample(l, at(51_000, { km: 0.9 })); // 30 s later
    expect(l.samples.map((s) => s.t)).toEqual([0, 12_000, 21_000, 51_000]);
  });

  it('keeps samples in time order when a reading arrives late', () => {
    const l = appendSample(log([at(0), at(60_000)]), soc(30_000, 70));
    expect(l.samples.map((s) => s.t)).toEqual([0, 30_000, 60_000]);
  });

  it('rejects impossible readings', () => {
    expect(appendSample(log(), soc(0, 130)).samples).toHaveLength(0);
    expect(appendSample(log(), at(NaN)).samples).toHaveLength(0);
  });

  it('finds charging stops but treats small rises as regeneration', () => {
    const samples = [
      soc(0, 80),
      soc(1, 60),
      soc(2, 61), // regeneration downhill
      soc(3, 30),
      soc(4, 45), // charging, two readings during one stop
      soc(5, 70),
      soc(6, 50),
      soc(7, 51, { charging: true }), // car says it charges: counts despite the small rise
      soc(8, 40),
    ];
    expect(chargingEvents(samples).map(({ before, after }) => [before, after])).toEqual([
      [30, 70],
      [50, 51],
    ]);
  });

  it('measures only the part driven with the plan under review', () => {
    const l = log([
      soc(0, 90, { planId: 'old' }),
      soc(1, 70, { planId: 'p1' }),
      soc(2, 20, { planId: 'p1' }),
      soc(3, 75, { planId: 'p1' }),
      soc(4, 40, { planId: 'p1' }),
    ]);
    expect(measurementFromLog(l, 'p1')).toEqual({
      start: 70,
      arrival: 40,
      charges: [[20, 75]],
      readings: 4,
    });
    expect(measurementFromLog(l, 'old')).toBeNull();
  });

  it('accepts only well-formed logs', () => {
    expect(isTripLog(log([soc(0, 80), at(1)]))).toBe(true);
    expect(isTripLog({ ...log(), id: '../x' })).toBe(false);
    expect(isTripLog(log([{ ...at(0), lat: 'x' } as unknown as TripSample]))).toBe(false);
    expect(isTripLog(log([{ ...at(0), e: [1, 2] } as unknown as TripSample]))).toBe(false);
  });
});

describe('trip log API', () => {
  it('stores a recording and returns it', async () => {
    const store = new Map<string, string>();
    const ttl: number[] = [];
    const kv = {
      get: async (k: string) => store.get(k) ?? null,
      put: async (k: string, v: string, o?: { expirationTtl?: number }) => {
        store.set(k, v);
        ttl.push(o?.expirationTtl ?? 0);
      },
    };
    const app = createApiApp(() => ({ TELEMETRY_KV: kv }));
    const body = log([soc(0, 80), at(30_000)]);
    const put = await app.request('/api/trips/log', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(await put.json()).toEqual({ ok: true, persistedToKv: true });
    expect(ttl[0]).toBeGreaterThan(365 * 24 * 3600);
    const get = await app.request('/api/trips/log/trip-test-1');
    expect((await get.json()).log).toEqual(body);
    expect((await app.request('/api/trips/log/unknown-id')).status).toBe(404);
  });

  it('refuses malformed recordings', async () => {
    const app = createApiApp(() => ({}));
    const res = await app.request('/api/trips/log', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'x' }),
    });
    expect(res.status).toBe(400);
  });
});
