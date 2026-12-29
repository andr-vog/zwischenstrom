import { describe, expect, it } from 'vitest';
import { simulateChargingSession } from '../shared/physics.js';
import {
  filterVehicleCatalog,
  toVehicleProfile,
  withCorrectedChargingData,
  VEHICLE_CATALOG,
  VEHICLE_CATALOG_BRANDS,
} from '../shared/vehicleCatalog.js';

describe('Open-source EV vehicle catalog', () => {
  it('contains unique IDs and realistic physics + monotonic charging curves for every model', () => {
    expect(VEHICLE_CATALOG.length).toBeGreaterThanOrEqual(20);
    expect(VEHICLE_CATALOG_BRANDS.length).toBeGreaterThanOrEqual(10);

    const seen = new Set<string>();
    for (const v of VEHICLE_CATALOG) {
      expect(seen.has(v.id), `duplicate vehicle id ${v.id}`).toBe(false);
      seen.add(v.id);

      expect(v.brand.trim().length).toBeGreaterThan(1);
      expect(v.name.trim().length).toBeGreaterThan(2);
      expect(v.batteryUsableKwh).toBeGreaterThanOrEqual(20);
      expect(v.batteryUsableKwh).toBeLessThanOrEqual(125);
      expect(v.maxDcPowerKw).toBeGreaterThanOrEqual(25);
      expect(v.maxDcPowerKw).toBeLessThanOrEqual(350);
      expect(v.curbWeightKg).toBeGreaterThanOrEqual(900);
      expect(v.curbWeightKg).toBeLessThanOrEqual(3200);
      expect(v.cd).toBeGreaterThanOrEqual(0.19);
      expect(v.cd).toBeLessThanOrEqual(0.4);
      expect(v.frontalAreaM2).toBeGreaterThanOrEqual(1.9);
      expect(v.frontalAreaM2).toBeLessThanOrEqual(3.2);
      expect(v.referenceConsumption110Kwh100).toBeGreaterThanOrEqual(11);
      expect(v.referenceConsumption110Kwh100).toBeLessThanOrEqual(26);

      // Monotonically ascending SoC points covering at least 0..100
      expect(v.chargingCurve.length).toBeGreaterThanOrEqual(5);
      expect(v.chargingCurve[0].soc).toBe(0);
      expect(v.chargingCurve[v.chargingCurve.length - 1].soc).toBe(100);
      for (let i = 1; i < v.chargingCurve.length; i++) {
        expect(v.chargingCurve[i].soc).toBeGreaterThan(v.chargingCurve[i - 1].soc);
        expect(v.chargingCurve[i].powerKw).toBeGreaterThan(0);
        expect(v.chargingCurve[i].powerKw).toBeLessThanOrEqual(v.maxDcPowerKw + 1);
      }

      // 10 -> 80% DC charge simulation stays in a realistic EV window (12..60 min)
      const sim = simulateChargingSession(v, 10, 80, v.maxDcPowerKw, 20, true);
      expect(sim.chargeTimeMin, `${v.name} 10-80% time`).toBeGreaterThanOrEqual(12);
      expect(sim.chargeTimeMin, `${v.name} 10-80% time`).toBeLessThanOrEqual(60);
    }
  });

  const minutes = (id: string, from: number, to: number) =>
    simulateChargingSession(
      VEHICLE_CATALOG.find((v) => v.id === id)!,
      from,
      to,
      400,
      20,
      true,
    ).chargeTimeMin;

  it('charges the Elroq 85 with 175 kW like the ADAC measured it', () => {
    const id = 'skoda-elroq-85-175kw-nmc';
    expect(Math.abs(minutes(id, 10, 37) - 10)).toBeLessThan(1);
    expect(Math.abs(minutes(id, 10, 57) - 20)).toBeLessThan(1);
    expect(Math.abs(minutes(id, 10, 76) - 30)).toBeLessThan(1);
    expect(Math.abs(minutes(id, 10, 80) - 32.7)).toBeLessThan(1);
  });

  it('corrects the old charging data in a saved Elroq 85 and nothing else', () => {
    const current = toVehicleProfile(
      VEHICLE_CATALOG.find((v) => v.id === 'skoda-elroq-85-77-nmc')!,
    );
    const powers = [160, 175, 165, 132, 90, 68, 40, 14];
    const saved = {
      ...current,
      name: 'Mein Auto',
      hasHeatPump: false,
      consumptionAdjustmentPct: 10,
      maxDcPowerKw: 175,
      chargingCurve: [0, 10, 30, 50, 70, 80, 90, 100].map((soc, i) => ({
        soc,
        powerKw: powers[i],
      })),
    };
    expect(withCorrectedChargingData([saved])[0]).toEqual({
      ...saved,
      maxDcPowerKw: 135,
      chargingCurve: current.chargingCurve,
    });
    const own = { ...saved, chargingCurve: saved.chargingCurve.slice(1) };
    expect(withCorrectedChargingData([own])[0]).toBe(own);
  });

  it('charges the Elroq 85 above 80 % as measured in the car', () => {
    const id = 'skoda-elroq-85-77-nmc';
    // 29.12.2026: 13 to 80 % took about 27 min and 13 to 92 % took 42 min.
    expect(Math.abs(minutes(id, 13, 80) - 27)).toBeLessThan(2);
    expect(Math.abs(minutes(id, 13, 92) - 42)).toBeLessThan(2);
  });

  it('corrects the faster curve above 80 % in a saved Elroq 85', () => {
    const current = toVehicleProfile(
      VEHICLE_CATALOG.find((v) => v.id === 'skoda-elroq-85-77-nmc')!,
    );
    const powers = [115, 134, 132, 121, 113, 104, 80, 42, 14];
    const saved = {
      ...current,
      chargingCurve: [0, 10, 40, 50, 60, 70, 80, 90, 100].map((soc, i) => ({
        soc,
        powerKw: powers[i],
      })),
    };
    expect(withCorrectedChargingData([saved])[0]).toEqual(current);
  });

  it('matches the published 28 min for 10-80 % on the Škoda Elroq 85', () => {
    const elroq = VEHICLE_CATALOG.find((v) => v.id === 'skoda-elroq-85-77-nmc');
    expect(elroq?.batteryUsableKwh).toBe(77);
    const sim = simulateChargingSession(elroq!, 10, 80, 350, 20, true);
    expect(sim.chargeTimeMin).toBeGreaterThan(25);
    expect(sim.chargeTimeMin).toBeLessThan(31);
  });

  it('filters by brand and search query and strips catalog metadata in toVehicleProfile', () => {
    const teslas = filterVehicleCatalog('', 'Tesla');
    expect(teslas.length).toBeGreaterThanOrEqual(2);
    expect(teslas.every((v) => v.brand === 'Tesla')).toBe(true);

    const lfpMatches = filterVehicleCatalog('lfp');
    expect(lfpMatches.length).toBeGreaterThanOrEqual(4);
    expect(lfpMatches.every((v) => v.chemistry === 'LFP')).toBe(true);

    const profile = toVehicleProfile(teslas[0]);
    expect('brand' in profile).toBe(false);
    expect('segment' in profile).toBe(false);
    expect(profile.chargingCurve).not.toBe(teslas[0].chargingCurve);
  });
});
