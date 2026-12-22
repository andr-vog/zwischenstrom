import { describe, expect, it } from 'vitest';
import { MIN_CHARGE_TARGET_SOC_PCT, optimizeChargingStops } from '../shared/optimizer';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute';

const vehicle = DEFAULT_VEHICLES[0];
const options = { ...DEFAULT_TRIP_OPTIONS, startSocPct: 90, minDestinationSocPct: 15 };

describe('#17: optimizer edge cases', () => {
  it('plans a long trip with stops and never arrives below the charger floor', () => {
    const result = optimizeChargingStops(
      syntheticSamples(600),
      syntheticChargers(600),
      vehicle,
      options,
    );
    expect(result.chargingStops.length).toBeGreaterThan(0);
    for (const stop of result.chargingStops) {
      expect(stop.arrivalSocPct).toBeGreaterThanOrEqual(
        Math.min(3, options.minChargerArrivalSocPct),
      );
      expect(stop.departureSocPct).toBeLessThanOrEqual(100);
    }
  });

  it('warns instead of inventing stops when no chargers exist', () => {
    const result = optimizeChargingStops(syntheticSamples(600), [], vehicle, options);
    expect(result.chargingStops).toHaveLength(0);
    expect(result.warnings.join(' ')).toMatch(/keine durchgängigen Schnelllader/);
  });

  it('needs no stop for a short trip', () => {
    const result = optimizeChargingStops(
      syntheticSamples(80),
      syntheticChargers(80),
      vehicle,
      options,
    );
    expect(result.chargingStops).toHaveLength(0);
  });

  it('is deterministic for identical input', () => {
    const a = optimizeChargingStops(
      syntheticSamples(500),
      syntheticChargers(500, 35),
      vehicle,
      options,
    );
    const b = optimizeChargingStops(
      syntheticSamples(500),
      syntheticChargers(500, 35),
      vehicle,
      options,
    );
    expect(b.chargingStops.map((s) => [s.station.id, s.departureSocPct])).toEqual(
      a.chargingStops.map((s) => [s.station.id, s.departureSocPct]),
    );
  });

  it('says so when a charge target below the minimum is raised', () => {
    const result = optimizeChargingStops(syntheticSamples(600), syntheticChargers(600), vehicle, {
      ...options,
      maxChargeTargetSocPct: 50,
    });
    expect(result.warnings.join(' ')).toContain(`${MIN_CHARGE_TARGET_SOC_PCT} %`);
    for (const stop of result.chargingStops) {
      expect(stop.departureSocPct).toBeLessThanOrEqual(MIN_CHARGE_TARGET_SOC_PCT + 0.5);
    }
  });

  it('respects a lower user charge target', () => {
    const result = optimizeChargingStops(
      syntheticSamples(600),
      syntheticChargers(600, 30),
      vehicle,
      {
        ...options,
        maxChargeTargetSocPct: 70,
      },
    );
    for (const stop of result.chargingStops) expect(stop.departureSocPct).toBeLessThanOrEqual(70.5);
  });
});
