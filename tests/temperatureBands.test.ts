import { describe, expect, it } from 'vitest';
import {
  adjustmentsByBand,
  assessTrip,
  bandCalibration,
  calibratedVehicle,
  planMultiplier,
} from '../shared/calibration';
import { calculateSegmentEnergy, temperatureBand } from '../shared/physics';
import type { CalibrationEntry, RoutePlanResponse, VehicleProfile } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';

const vehicle: VehicleProfile = { ...DEFAULT_VEHICLES[0], consumptionAdjustmentPct: 2 };
const options = {
  bikeRackMounted: false,
  extraWeightKg: 0,
  maxHighwaySpeedKmh: 130,
  speedAdjustmentPct: 100,
};
const segment = (tempC: number) => ({
  distanceM: 10_000,
  elevationDeltaM: 0,
  avgElevationM: 300,
  speedKmh: 100,
  tempC,
  headwindKmh: 0,
  precipitationMm: 0,
});
const entry = (id: string, date: string, avgTempC: number, applied: number): CalibrationEntry => ({
  id,
  date,
  routeLabel: id,
  distanceKm: 200,
  predictedArrivalSocPct: 30,
  actualArrivalSocPct: 30,
  deltaSocPct: 0,
  bikeRackMounted: false,
  avgTempC,
  appliedAdjustmentPct: applied,
  impliedAdjustmentPct: applied,
  vehicleId: vehicle.id,
  capacityKwh: vehicle.batteryUsableKwh,
  baseAdjustmentPct: vehicle.consumptionAdjustmentPct,
});
/** Plan with a cold first half and a mild second half, 10 kWh each before calibration. */
const plan = (avgTempC: number, multiplier: (t: number) => number) =>
  ({
    weather: { avgTempC },
    summary: {
      totalDistanceKm: 200,
      totalEnergyConsumedKwh: 10 * (multiplier(0) + multiplier(12)),
    },
    chargingStops: [],
    profile: [
      { distanceKm: 0, tempC: 0, consumptionKwhPer100: 0 },
      { distanceKm: 100, tempC: 0, consumptionKwhPer100: 10 * multiplier(0) },
      { distanceKm: 200, tempC: 12, consumptionKwhPer100: 10 * multiplier(12) },
    ],
  }) as unknown as RoutePlanResponse;

describe('learned correction per temperature band', () => {
  it('sorts temperatures into cold, mild and warm', () => {
    expect(temperatureBand(4.9)).toBe('cold');
    expect(temperatureBand(5)).toBe('mild');
    expect(temperatureBand(20)).toBe('mild');
    expect(temperatureBand(20.1)).toBe('warm');
  });

  it('applies the band of each segment and falls back to the overall correction', () => {
    const banded = { ...vehicle, consumptionAdjustmentByBandPct: { cold: 12 } };
    const plain = { ...vehicle, consumptionAdjustmentPct: 0 };
    const cold = calculateSegmentEnergy(segment(0), banded, options).totalKwh;
    const coldRaw = calculateSegmentEnergy(segment(0), plain, options).totalKwh;
    expect(cold / coldRaw).toBeCloseTo(1.12, 6);
    const mild = calculateSegmentEnergy(segment(12), banded, options).totalKwh;
    const mildRaw = calculateSegmentEnergy(segment(12), plain, options).totalKwh;
    expect(mild / mildRaw).toBeCloseTo(1.02, 6);
  });

  it('takes the latest matching trip in each band', () => {
    const history = [
      entry('old-cold', '2026-01-01T00:00:00Z', -2, 5),
      entry('new-cold', '2026-02-01T00:00:00Z', 1, 9),
      entry('mild', '2026-01-15T00:00:00Z', 14, -3),
      { ...entry('rack', '2026-03-01T00:00:00Z', 25, 20), bikeRackMounted: true },
    ];
    expect(adjustmentsByBand(history, vehicle, false)).toEqual({ cold: 9, mild: -3 });
    const effective = calibratedVehicle(history, vehicle, false);
    // Overall fallback stays the latest matching trip, whatever its band.
    expect(effective.consumptionAdjustmentPct).toBe(9);
    expect(effective.consumptionAdjustmentByBandPct).toEqual({ cold: 9, mild: -3 });
    expect(calibratedVehicle([], vehicle, false)).not.toHaveProperty(
      'consumptionAdjustmentByBandPct',
    );
  });

  it('knows the average multiplier a plan was made with', () => {
    const banded = { ...vehicle, consumptionAdjustmentByBandPct: { cold: 10 } };
    // 10 kWh cold ×1.10 and 10 kWh mild ×1.02 (overall 2 %).
    const m = (t: number) => (t < 5 ? 1.1 : 1.02);
    expect(planMultiplier(plan(6, m), banded)).toBeCloseTo((11 + 10.2) / 20, 6);
  });

  it('learns a cold trip only from cold trips and against the plan multiplier', () => {
    const history = [
      entry('mild', '2026-02-01T00:00:00Z', 14, -6),
      entry('cold', '2026-01-01T00:00:00Z', 0, 10),
    ];
    const cold = plan(2, (t) => (t < 5 ? 1.1 : 0.94));
    const band = bandCalibration(cold, history, vehicle, false);
    expect(band.band).toBe('cold');
    expect(band.adjustment).toBe(10);
    expect(band.history.map((e) => e.id)).toEqual(['cold']);
    // Measured exactly the uncalibrated model × 1.10 on both halves: 21 kWh at 50 kWh.
    const raw = 20;
    const measuredPct = ((raw * 1.1) / 50) * 100;
    const result = assessTrip(
      cold,
      50,
      band.adjustment,
      { start: 90, arrival: 90 - measuredPct, charged: 0 },
      band.history,
      band.basePct,
      band.multiplier,
    );
    if ('error' in result) throw Error(result.error);
    expect(result.implied).toBeCloseTo(10, 6);
  });
});
