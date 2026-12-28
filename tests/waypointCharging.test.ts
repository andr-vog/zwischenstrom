import { describe, expect, it } from 'vitest';
import { chargeAtWaypoints, type WaypointCharge } from '../server/planning/waypointCharging';
import { validateRoutePlanRequest } from '../server/validation';
import { optimizeChargingStops } from '../shared/optimizer';
import type { ChargerStation } from '../shared/types';
import { VEHICLE_CATALOG } from '../shared/vehicleCatalog';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute';

const car = VEHICLE_CATALOG.find((v) => v.id.includes('elroq-85'))!;
const options = { ...DEFAULT_TRIP_OPTIONS, startSocPct: 90 };

const charger = (id: string, operator: string, extra: Partial<ChargerStation> = {}) => ({
  id,
  name: operator,
  operator,
  networkId: null,
  lat: 47,
  lng: 15 + 300 / 76,
  maxPowerKw: 300,
  connectorTypes: ['CCS'],
  distanceFromRouteKm: 0.2,
  routeKm: 300,
  source: 'mobidata' as const,
  ...extra,
});
const visit = (network = '', toSocPct = 90): WaypointCharge => ({
  label: 'Autohof',
  lat: 47,
  lng: 15 + 300 / 76,
  routeKm: 300,
  wish: { network, toSocPct },
});
const atAutohof = [
  charger('aral', 'Aral pulse', { stallCount: 8 }),
  charger('enbw', 'EnBW', { stallCount: 4 }),
  charger('tesla', 'Tesla Supercharger', { stallCount: 12 }),
  charger('far', 'EnBW', { lat: 47.05 }),
];

describe('fast charge at a waypoint', () => {
  it('fixes a charger of the wanted network with the chosen level', () => {
    const result = chargeAtWaypoints(atAutohof, [visit('smatrics')], options, [], []);
    expect(result.waypointIds).toEqual(['enbw']);
    expect(result.lockedIds).toEqual(['enbw']);
    expect(result.options.chargeTargets).toEqual({ enbw: 90 });
    expect(result.chargers.find((c) => c.id === 'enbw')?.atWaypoint).toBe('Autohof');
    expect(result.warnings).toEqual([]);
  });

  it('keeps the charger and level the driver fixed, and skips excluded ones', () => {
    const own = { ...options, chargeTargets: { aral: 60 } };
    const fixed = chargeAtWaypoints(atAutohof, [visit('smatrics')], own, ['aral'], []);
    expect(fixed.waypointIds).toEqual(['aral']);
    expect(fixed.options.chargeTargets).toEqual({ aral: 60 });
    const without = chargeAtWaypoints(atAutohof, [visit('smatrics')], options, [], ['enbw']);
    expect(without.waypointIds).not.toContain('enbw');
    expect(without.warnings.join()).toContain('Kein Lader');
  });

  it('says so when there is no fast charger', () => {
    const result = chargeAtWaypoints([atAutohof[3]], [visit()], options, [], []);
    expect(result.waypointIds).toEqual([]);
    expect(result.warnings.join()).toContain('kein Schnelllader');
  });

  it('charges only briefly before the waypoint', () => {
    // Too far to reach km 300 in one go from 90 % at this level.
    const start = { ...options, startSocPct: 70 };
    const chargers = [...syntheticChargers(600).filter((c) => Math.abs(c.routeKm - 300) > 20)];
    const wished = chargeAtWaypoints(
      [...chargers, charger('enbw', 'EnBW')],
      [visit('smatrics', 80)],
      start,
      [],
      [],
    );
    const plan = optimizeChargingStops(
      syntheticSamples(600),
      wished.chargers,
      car,
      wished.options,
      wished.lockedIds,
      [],
      [],
      [],
      false,
      wished.waypointIds,
    );
    const stops = plan.chargingStops;
    const at = stops.findIndex((s) => s.station.id === 'enbw');
    expect(at).toBeGreaterThan(0);
    expect(stops[at].departureSocPct).toBe(80);
    expect(stops[at].arrivalSocPct).toBeGreaterThanOrEqual(start.minChargerArrivalSocPct);
    expect(stops[at].arrivalSocPct).toBeLessThan(start.minChargerArrivalSocPct + 6);
    expect(stops[at - 1].departureSocPct).toBeLessThan(80);
  });

  it('rejects a level that makes no sense', () => {
    const request = (toSocPct: number) =>
      validateRoutePlanRequest({
        origin: { lat: 47, lng: 15 },
        destination: { lat: 48, lng: 16 },
        waypoints: [{ lat: 47.5, lng: 15.5, fastCharge: { network: '', toSocPct } }],
        vehicle: car,
        options,
      });
    expect(request(500)).toBe('Ungültiges Laden am Zwischenziel.');
    expect(request(80)).toBeNull();
  });
});
