import { describe, expect, it } from 'vitest';
import { assessTrip, calibratedAdjustment } from '../shared/calibration';
import type { CalibrationEntry, RoutePlanResponse } from '../shared/types';
import { arrivalSocBand } from '../shared/uncertainty';

describe('#22: P10/P90 band for the arrival SoC', () => {
  const plan = (start: number, arrival: number, stops: number[] = []) =>
    ({
      summary: { startSocPct: start, arrivalSocPct: arrival },
      chargingStops: stops.map((departureSocPct) => ({ departureSocPct })),
    }) as unknown as RoutePlanResponse;

  it('spreads with the energy of the last leg', () => {
    const band = arrivalSocBand(plan(90, 30))!;
    // 60 % used: ±1.2816 · 8 % · 60 ≈ ±6.2 points
    expect(band.p10).toBeCloseTo(23.8, 1);
    expect(band.p90).toBeCloseTo(36.2, 1);
  });
  it('only counts the leg after the last charging stop', () => {
    const band = arrivalSocBand(plan(90, 40, [80]))!;
    expect(band.p90 - band.p10).toBeCloseTo(2 * 1.2816 * 0.08 * 40, 1);
  });
  it('stays within 0-100 % and handles impossible input', () => {
    expect(arrivalSocBand(plan(20, 2))!.p10).toBeGreaterThanOrEqual(0);
    expect(arrivalSocBand(plan(50, 60))).toBeNull();
    expect(arrivalSocBand(plan(NaN, 10))).toBeNull();
  });
});

describe('#22: calibration learns from several trips', () => {
  it('pulls towards the trips but keeps weight on the current setting', () => {
    const one = calibratedAdjustment([{ impliedPct: 10, distanceKm: 300 }], 0);
    expect(one).toBeGreaterThan(3);
    expect(one).toBeLessThan(5);
    const many = calibratedAdjustment(
      Array.from({ length: 8 }, () => ({ impliedPct: 10, distanceKm: 300 })),
      0,
    );
    expect(many).toBeGreaterThan(7);
  });
  it('ignores an outlier trip', () => {
    const trips = [
      { impliedPct: 24, distanceKm: 300 },
      ...Array.from({ length: 6 }, () => ({ impliedPct: 5, distanceKm: 300 })),
    ];
    const withOutlier = calibratedAdjustment(trips, 5);
    expect(withOutlier).toBeCloseTo(5, 5);
  });
  it('weighs short trips less than long ones', () => {
    const short = calibratedAdjustment([{ impliedPct: 10, distanceKm: 30 }], 0);
    const long = calibratedAdjustment([{ impliedPct: 10, distanceKm: 300 }], 0);
    expect(short).toBeLessThan(long);
  });
  it('uses earlier trips when assessing a new one', () => {
    const plan = {
      summary: { totalDistanceKm: 300, totalEnergyConsumedKwh: 40 },
      chargingStops: [{}],
    } as RoutePlanResponse;
    const earlier = Array.from(
      { length: 5 },
      (_, i) =>
        ({
          id: `c${i}`,
          distanceKm: 300,
          appliedAdjustmentPct: 6,
          impliedAdjustmentPct: 8,
        }) as CalibrationEntry,
    );
    // This trip alone matches the plan (implied = current 4 %), earlier trips say +8 %.
    const m = { start: 90, arrival: 40, charged: 30 };
    const alone = assessTrip(plan, 50, 4, m, [], 0);
    const withHistory = assessTrip(plan, 50, 4, m, earlier, 0);
    if ('error' in alone || 'error' in withHistory) throw new Error('unexpected');
    expect(alone.implied).toBeCloseTo(4, 5);
    expect(withHistory.next).toBeGreaterThan(alone.next);
  });
});
