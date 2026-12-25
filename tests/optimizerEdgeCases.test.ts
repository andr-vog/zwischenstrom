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
const options = {
  ...DEFAULT_TRIP_OPTIONS,
  startSocPct: 90,
  minDestinationSocPct: 15,
  standardChargeTargetSocPct: 0,
};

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

  it('leaves prices out of the choice of chargers when costs are hidden', () => {
    const chargers = syntheticChargers(500, 50, 300);
    const priced = (eur: number) =>
      chargers.map((c, i) => ({
        ...c,
        adHocPrice: { pricePerKwhEur: i % 2 ? eur : 0.3, source: 'e-control' as const },
      }));
    const ids = (list: typeof chargers) =>
      optimizeChargingStops(syntheticSamples(500), list, vehicle, {
        ...options,
        chargingCards: [],
        showCosts: false,
      }).chargingStops.map((s) => s.station.id);
    expect(ids(priced(9))).toEqual(ids(priced(0.3)));
    expect(ids(priced(9)).length).toBeGreaterThan(0);
  });

  it('prefers operators the driver added by name', () => {
    const chargers = syntheticChargers(500, 25, 300).map((c, i) => ({
      ...c,
      operator: i % 2 ? 'Stadtwerke Musterstadt' : 'Other',
      networkId: null,
    }));
    const operators = (preferredOperators: string[]) =>
      optimizeChargingStops(syntheticSamples(500), chargers, vehicle, {
        ...options,
        preferredOperators,
      }).chargingStops.map((s) => s.station.operator);
    const count = (preferred: string[]) =>
      operators(preferred).filter((o) => o === 'Stadtwerke Musterstadt').length;
    expect(count(['stadtwerke'])).toBeGreaterThan(count(['other']));
  });

  describe('standard charge level', () => {
    const plan = (km: number, extra = {}, locked: string[] = [], everyKm = 50) =>
      optimizeChargingStops(
        syntheticSamples(km, { speedKmh: 110 }),
        syntheticChargers(km, everyKm, 300),
        vehicle,
        { ...options, standardChargeTargetSocPct: 80, ...extra },
        locked,
      );

    it('charges to the standard level, but only as much as needed at the last stop', () => {
      const result = plan(700, { minDestinationSocPct: 20 });
      const levels = result.chargingStops.map((s) => s.departureSocPct);
      expect(levels.length).toBeGreaterThan(1);
      expect(levels.slice(0, -1)).toEqual(levels.slice(0, -1).map(() => 80));
      expect(levels.at(-1)).toBeLessThan(80);
      expect(result.arrivalSocPct).toBeGreaterThanOrEqual(19.5);
      expect(result.arrivalSocPct).toBeLessThan(30);
      expect(result.warnings).toEqual([]);
    });

    it('charges more at the last stop for a higher arrival level', () => {
      const low = plan(700, { minDestinationSocPct: 20 });
      const high = plan(700, { minDestinationSocPct: 40 });
      expect(high.arrivalSocPct).toBeGreaterThanOrEqual(39.5);
      expect(high.arrivalSocPct).toBeGreaterThan(low.arrivalSocPct);
    });

    it('lets a level chosen for one stop win over the standard', () => {
      const result = plan(700, { chargeTargets: { 'chg-200': 90 } }, ['chg-200']);
      expect(result.chargingStops.find((s) => s.station.id === 'chg-200')?.departureSocPct).toBe(
        90,
      );
    });

    it('charges as much as needed with 0', () => {
      const result = plan(500, { standardChargeTargetSocPct: 0 });
      expect(result.chargingStops.at(-1)!.departureSocPct).not.toBe(80);
      expect(result.arrivalSocPct).toBeLessThan(25);
    });

    it('charges more and says so when the next charger is too far away', () => {
      const result = plan(520, { standardChargeTargetSocPct: 60 }, [], 230);
      expect(Math.max(...result.chargingStops.map((s) => s.departureSocPct))).toBeGreaterThan(60);
      expect(result.warnings.join(' ')).toMatch(/Ladeziel 60 %.*angehoben/);
    });
  });

  describe('fewer stops', () => {
    const plan = (km: number, extra = {}, locked: string[] = []) =>
      optimizeChargingStops(
        syntheticSamples(km, { speedKmh: 110 }),
        syntheticChargers(km, 50, 300),
        vehicle,
        { ...options, minDestinationSocPct: 20, standardChargeTargetSocPct: 80, ...extra },
        locked,
      );
    const minutes = (r: ReturnType<typeof plan>) => r.drivingTimeMin + r.chargingTimeMin;
    const distances = Array.from({ length: 14 }, (_, i) => 350 + i * 50);

    it('charges above the standard level only where that saves a stop', () => {
      let saved = 0;
      for (const km of distances) {
        const usual = plan(km);
        const fewer = plan(km, { chargeStopStrategy: 'fewer' });
        const highest = Math.max(...fewer.chargingStops.map((s) => s.departureSocPct));
        expect(fewer.arrivalSocPct).toBeGreaterThanOrEqual(19.5);
        expect(fewer.chargingStops.length).toBeLessThanOrEqual(usual.chargingStops.length);
        if (fewer.chargingStops.length === usual.chargingStops.length) {
          expect(highest).toBeLessThanOrEqual(80.5);
          continue;
        }
        saved++;
        expect(highest).toBeGreaterThan(80);
        expect(minutes(fewer) - minutes(usual)).toBeLessThanOrEqual(15.5);
        expect(fewer.warnings.join(' ')).toMatch(
          /statt auf 80 %. Das spart (einen Ladestopp|\d Ladestopps)/,
        );
        for (const stop of fewer.chargingStops) {
          expect(stop.arrivalSocPct).toBeGreaterThanOrEqual(options.minChargerArrivalSocPct - 0.5);
        }
      }
      expect(saved).toBeGreaterThan(0);
    });

    it('keeps the maximum charge limit and a level chosen for one stop', () => {
      for (const km of distances) {
        const limited = plan(km, { chargeStopStrategy: 'fewest', maxChargeTargetSocPct: 80 });
        expect(
          Math.max(...limited.chargingStops.map((s) => s.departureSocPct)),
        ).toBeLessThanOrEqual(80.5);
        const chosen = plan(
          km,
          { chargeStopStrategy: 'fewest', chargeTargets: { 'chg-200': 70 } },
          ['chg-200'],
        );
        const stop = chosen.chargingStops.find((s) => s.station.id === 'chg-200');
        if (km > 450) expect(stop?.departureSocPct).toBe(70);
      }
    });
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
