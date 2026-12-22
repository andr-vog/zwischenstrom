import { describe, expect, it } from 'vitest';
import { advanceTrack, expectedSoc, freshReading, roadPoints, type Fix } from '../shared/tracking';
import { adjustmentFor, assessTrip } from '../shared/calibration';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import type { RoutePlanResponse, CalibrationEntry } from '../shared/types';

const road = [
  { lat: 47, lng: 15, km: 0 },
  { lat: 47, lng: 15.1, km: 8 },
  { lat: 47, lng: 15, km: 16 },
];
const fix = (lng: number, time: number, lat = 47): Fix => ({
  lat,
  lng,
  time,
  accuracy: 10,
  speedKmh: null,
});

describe('Route matching and battery freshness', () => {
  it('projects onto a leg between weather samples', () => {
    expect(advanceTrack(road, fix(15.05, 100))?.km).toBeCloseTo(4);
  });
  it('does not jump back onto the outbound leg', () => {
    const turn = advanceTrack(road, fix(15.1, 100));
    expect(advanceTrack(road, fix(15.05, 100000), turn)?.km).toBeCloseTo(12);
  });
  it('ignores uncertain, duplicate and out-of-order fixes', () => {
    const first = advanceTrack(road, fix(15.01, 1000));
    expect(advanceTrack(road, { ...fix(15.03, 2000), accuracy: 200 }, first)).toBe(first);
    expect(advanceTrack(road, fix(15.03, 500), first)).toBe(first);
    expect(advanceTrack(road, fix(15.03, 1000), first)).toBe(first);
  });
  it('rejects implausible jumps', () => {
    const start = advanceTrack(road, fix(15, 1000));
    expect(advanceTrack(road, fix(15.1, 2000), start)?.km).toBe(0);
  });
  it('requires sustained deviation and resumes after rejoining', () => {
    const start = advanceTrack(road, fix(15, 500));
    const a = advanceTrack(road, fix(15, 1000, 47.005), start);
    const b = advanceTrack(road, fix(15, 6000, 47.005), a);
    expect(b?.offRoute).toBe(false);
    const c = advanceTrack(road, fix(15, 11000, 47.005), b);
    expect(c?.offRoute).toBe(true);
    expect(advanceTrack(road, fix(15.005, 12000), c)?.offRoute).toBe(false);
  });
  it('scales geometry to road distance', () => {
    const points = roadPoints({
      geometry: [
        [15, 47],
        [15.1, 47],
        [15.2, 47],
      ],
      summary: { totalDistanceKm: 30 } as RoutePlanResponse['summary'],
    });
    expect(points[1].km).toBeCloseTo(15);
  });
  it('keeps charging discontinuities instead of inventing charge on the approach', () => {
    const p = [
      { distanceKm: 0, socPct: 90 },
      { distanceKm: 100, socPct: 20 },
      { distanceKm: 100, socPct: 80 },
      { distanceKm: 200, socPct: 30 },
    ] as RoutePlanResponse['profile'];
    expect(expectedSoc(p, 50)).toBe(55);
    expect(expectedSoc(p, 100)).toBe(20);
    expect(expectedSoc(p, 150)).toBe(55);
  });
  it('rejects stale, invalid or future data', () => {
    const r = { updatedAt: new Date(100000).toISOString(), source: 'test', socPct: 42 };
    expect(freshReading(r, 101000)).toBe(r);
    expect(freshReading(r, 300000)).toBeNull();
    expect(freshReading(r, 1000)).toBeNull();
    expect(freshReading({ ...r, socPct: 110 }, 101000)).toBeNull();
    expect(freshReading({ ...r, updatedAt: '?' }, 101000)).toBeNull();
  });
});

describe('Calibration', () => {
  const plan = {
    summary: { totalDistanceKm: 200, totalEnergyConsumedKwh: 40 },
    chargingStops: [{}],
  } as RoutePlanResponse;
  it('accounts for actual charge rather than planned charge', () => {
    expect(assessTrip(plan, 50, 0, { start: 90, arrival: 40, charged: 30 })).toMatchObject({
      measured: 40,
      next: 0,
    });
  });
  it('limits the influence of a single trip', () => {
    expect(assessTrip(plan, 50, 0, { start: 90, arrival: 20, charged: 30 })).toMatchObject({
      next: 4,
    });
    expect(assessTrip(plan, 50, 0, { start: 90, arrival: 50, charged: 20 })).toMatchObject({
      next: -4,
    });
  });
  it('rejects outliers, incomplete data and short trips', () => {
    const m = { start: 90, arrival: 40, charged: 30 };
    expect(assessTrip(plan, 50, 0, { ...m, charged: NaN })).toHaveProperty('error');
    expect(assessTrip(plan, 50, 0, { ...m, arrival: 90 })).toHaveProperty('error');
    expect(
      assessTrip({ ...plan, summary: { ...plan.summary, totalDistanceKm: 4 } }, 50, 0, m),
    ).toHaveProperty('error');
  });
  it('isolates vehicles, rack state and manual changes', () => {
    const v = DEFAULT_VEHICLES[0];
    const history = [
      {
        vehicleId: v.id,
        capacityKwh: v.batteryUsableKwh,
        baseAdjustmentPct: v.consumptionAdjustmentPct,
        bikeRackMounted: true,
        appliedAdjustmentPct: 4,
      },
    ] as CalibrationEntry[];
    expect(adjustmentFor(history, v, true)).toBe(4);
    expect(adjustmentFor(history, v, false)).toBe(v.consumptionAdjustmentPct);
    expect(adjustmentFor(history, { ...v, consumptionAdjustmentPct: 2 }, true)).toBe(2);
    expect(adjustmentFor(history, { ...v, id: 'other' }, true)).toBe(v.consumptionAdjustmentPct);
  });
});
