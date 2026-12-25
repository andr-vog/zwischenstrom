import { describe, expect, it } from 'vitest';
import {
  MIN_CHARGE_TARGET_SOC_PCT,
  optimizeChargingStops,
  replanStopsOnRoute,
} from '../shared/optimizer';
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

  describe('charge target per stop', () => {
    const plan = (
      km: number,
      targets: Record<string, number>,
      extra = {},
      locked = Object.keys(targets),
    ) =>
      optimizeChargingStops(
        syntheticSamples(km, { speedKmh: 110 }),
        syntheticChargers(km, 50, 300),
        vehicle,
        { ...options, ...extra, chargeTargets: targets },
        locked,
      );
    const stopAt = (result: ReturnType<typeof plan>, id: string) =>
      result.chargingStops.find((s) => s.station.id === id);

    it('charges to exactly the chosen level, also above the general limit', () => {
      const result = plan(500, { 'chg-200': 90 }, { maxChargeTargetSocPct: 80 });
      expect(stopAt(result, 'chg-200')?.departureSocPct).toBe(90);
    });

    it('takes longer per kWh near full, following the charging curve', () => {
      const at80 = stopAt(plan(500, { 'chg-200': 80 }), 'chg-200')!;
      const at95 = stopAt(plan(500, { 'chg-200': 95 }), 'chg-200')!;
      expect(at95.chargeTimeMin / at95.energyAddedKwh).toBeGreaterThan(
        at80.chargeTimeMin / at80.energyAddedKwh,
      );
    });

    it('plans another stop when the chosen level does not reach the destination', () => {
      const result = plan(600, { 'chg-200': 60 });
      expect(stopAt(result, 'chg-200')?.departureSocPct).toBe(60);
      expect(result.chargingStops.length).toBeGreaterThan(1);
      expect(result.arrivalSocPct).toBeGreaterThanOrEqual(options.minDestinationSocPct - 0.5);
    });

    it('raises a level that cannot work and says so', () => {
      const result = optimizeChargingStops(
        syntheticSamples(400, { speedKmh: 110 }),
        syntheticChargers(400, 200, 300).slice(0, 1),
        vehicle,
        { ...options, maxChargeTargetSocPct: 100, chargeTargets: { 'chg-200': 40 } },
        ['chg-200'],
      );
      expect(stopAt(result, 'chg-200')!.departureSocPct).toBeGreaterThan(40);
      expect(result.warnings.join(' ')).toMatch(/Ladeziel 40 %.*Lader km 200/);
    });

    it('ignores targets of chargers that are not fixed', () => {
      const without = plan(500, {}, {}, []);
      const ignored = plan(500, { 'chg-200': 95 }, {}, []);
      expect(ignored.chargingStops).toEqual(without.chargingStops);
    });

    it('keeps the level when the route runs through the charger', () => {
      const samples = syntheticSamples(500, { speedKmh: 110 });
      const opts = { ...options, maxChargeTargetSocPct: 80, chargeTargets: { 'chg-200': 90 } };
      const first = plan(500, { 'chg-200': 90 }, { maxChargeTargetSocPct: 80 });
      const replanned = replanStopsOnRoute(samples, first.chargingStops, vehicle, opts);
      expect(stopAt(replanned, 'chg-200')?.departureSocPct).toBe(90);
    });
  });
});
