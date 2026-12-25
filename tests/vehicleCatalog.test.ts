import { describe, expect, it } from 'vitest';
import { simulateChargingSession } from '../shared/physics.js';
import {
  filterVehicleCatalog,
  toVehicleProfile,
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
