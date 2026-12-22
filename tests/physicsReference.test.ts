import { describe, expect, it } from 'vitest';
import { calculateSegmentEnergy, simulateChargingSession } from '../shared/physics';
import { WIND_HEIGHT_FACTOR } from '../shared/physicsConstants';
import { DEFAULT_VEHICLES } from '../shared/vehicles';

const neo = DEFAULT_VEHICLES[0];
const DRIVER_KG = 75; // EU unladen weight includes the driver

function whPerKm(speedKmh: number, tempC: number, headwindKmh = 0) {
  const r = calculateSegmentEnergy(
    {
      distanceM: 100_000,
      elevationDeltaM: 0,
      avgElevationM: 300,
      speedKmh,
      tempC,
      headwindKmh,
      precipitationMm: 0,
    },
    neo,
    {
      bikeRackMounted: false,
      extraWeightKg: DRIVER_KG,
      maxHighwaySpeedKmh: 200,
      speedAdjustmentPct: 100,
    },
  );
  return r.totalKwh * 10;
}

/**
 * Reference: ev-database.org/car/3520 (VW ID.3 Neo 125 kW, 50 kWh LFP, MY27), "Real Energy
 * Consumption Estimation": highway = constant 110 km/h; mild = 23 °C without A/C;
 * cold = −10 °C with heating. Battery-side consumption, flat road, no wind.
 */
describe('#22: consumption matches the published ID.3 Neo reference', () => {
  it.each([
    { label: 'Highway - Mild Weather', tempC: 23, wh: 172 },
    { label: 'Highway - Cold Weather', tempC: -10, wh: 222 },
  ])('$label: $wh Wh/km ±8 %', ({ tempC, wh }) => {
    const model = whPerKm(110, tempC);
    expect(Math.abs(model / wh - 1)).toBeLessThan(0.08);
  });

  // No published values at 90 and 130 km/h: the model's own table, so that changes to the
  // physics show up in review. Tolerance ±3 %.
  it.each([
    [90, 23, 131],
    [90, 0, 157],
    [90, -10, 180],
    [110, 0, 194],
    [130, 23, 208],
    [130, 0, 239],
    [130, -10, 264],
  ])('model table %i km/h at %i °C ≈ %i Wh/km', (speed, tempC, wh) => {
    expect(Math.abs(whPerKm(speed, tempC) / wh - 1)).toBeLessThan(0.03);
  });

  it('rises with speed and cold', () => {
    for (const t of [23, 0, -10]) {
      expect(whPerKm(90, t)).toBeLessThan(whPerKm(110, t));
      expect(whPerKm(110, t)).toBeLessThan(whPerKm(130, t));
    }
    expect(whPerKm(110, -10)).toBeGreaterThan(whPerKm(110, 0));
    expect(whPerKm(110, 0)).toBeGreaterThan(whPerKm(110, 23));
  });

  it('charges 10-80 % in about the published 24-25 min', () => {
    const s = simulateChargingSession(neo, 10, 80, 150, 20, true);
    expect(s.chargeTimeMin).toBeGreaterThan(22);
    expect(s.chargeTimeMin).toBeLessThan(27);
  });
});

describe('#22: wind is scaled from 10 m to car height', () => {
  it('uses the power-law factor (1/10)^(1/7)', () => {
    expect(WIND_HEIGHT_FACTOR).toBeCloseTo(0.7197, 3);
  });
  it('a 20 km/h forecast headwind acts like 14.4 km/h at the car', () => {
    const atCar = whPerKm(110, 23, 20);
    const noWind = whPerKm(110, 23);
    expect(atCar).toBeGreaterThan(noWind);
    // Aero share at 110 km/h is ~60 %; full 10 m wind would add far more.
    const fullWindRatio = Math.pow((110 + 20) / 110, 2);
    const carWindRatio = Math.pow((110 + 20 * WIND_HEIGHT_FACTOR) / 110, 2);
    expect(atCar / noWind).toBeLessThan(1 + 0.7 * (fullWindRatio - 1));
    expect(atCar / noWind).toBeGreaterThan(1 + 0.4 * (carWindRatio - 1));
  });
});
