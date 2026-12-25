import { describe, expect, it } from 'vitest';
import { optimizeChargingStops, replanStopsOnRoute, type StayVisit } from '../shared/optimizer';
import { VEHICLE_CATALOG } from '../shared/vehicleCatalog';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute';

const car = VEHICLE_CATALOG.find((v) => v.id.includes('elroq-85'))!;
const options = { ...DEFAULT_TRIP_OPTIONS, startSocPct: 90 };
const stay = (routeKm: number, extra: Partial<StayVisit> = {}): StayVisit => ({
  label: 'Hotel',
  lat: 47,
  lng: 15 + routeKm / 76,
  routeKm,
  minutes: 600,
  chargePowerKw: 11,
  chargeToSocPct: 80,
  ...extra,
});
const plan = (km: number, stays: StayVisit[], chargers = syntheticChargers(km), opts = options) =>
  optimizeChargingStops(syntheticSamples(km), chargers, car, opts, [], [], [], stays);

describe('stays', () => {
  it('charging overnight replaces the fast charger on the way back', () => {
    const without = plan(340, []);
    const withStay = plan(340, [stay(170)]);
    expect(without.chargingStops.length).toBeGreaterThan(0);
    expect(withStay.chargingStops).toHaveLength(0);
    expect(withStay.reachableWithoutCharging).toBe(true);
    const [hotel] = withStay.stays;
    expect(hotel.arrivalSocPct).toBeGreaterThanOrEqual(options.minDestinationSocPct);
    expect(hotel.departureSocPct).toBe(80);
    expect(withStay.arrivalSocPct).toBeGreaterThanOrEqual(options.minDestinationSocPct);
  });

  it('gains only what the socket delivers in the time', () => {
    const [short] = plan(300, [stay(150, { minutes: 60, chargeToSocPct: 100 })]).stays;
    // 11 kW for one hour with 90 % efficiency
    expect(short.energyAddedKwh).toBeCloseTo(9.9, 1);
    const [none] = plan(300, [stay(150, { chargePowerKw: 0 })]).stays;
    expect(none.energyAddedKwh).toBe(0);
    expect(none.departureSocPct).toBe(none.arrivalSocPct);
  });

  it('never discharges to the chosen level', () => {
    const [first] = plan(100, [stay(10)]).stays;
    expect(first.departureSocPct).toBe(first.arrivalSocPct);
    expect(first.arrivalSocPct).toBeGreaterThan(80);
  });

  it('charges only what the way to the wallbox needs at the stop before it', () => {
    const result = plan(600, [stay(400)]);
    const before = result.chargingStops.filter((s) => s.distanceFromStartKm < 400);
    expect(before.length).toBeGreaterThan(0);
    expect(before.at(-1)!.departureSocPct).toBeLessThan(80);
    expect(result.stays[0].arrivalSocPct).toBeGreaterThanOrEqual(20);
  });

  it('shows the stay even if no fast charger is found', () => {
    const result = plan(900, [stay(150)], []);
    expect(result.warnings.join()).toContain('Schnelllader');
    expect(result.stays[0].departureSocPct).toBe(80);
  });

  it('keeps every limit for many combinations of distance and stay', () => {
    for (const km of [250, 420, 610, 800]) {
      for (const at of [0.3, 0.5, 0.8]) {
        for (const kw of [0, 2.3, 11]) {
          for (const minutes of [45, 480]) {
            const visit = stay(km * at, { chargePowerKw: kw, minutes });
            const result = plan(km, [visit]);
            const road = replanStopsOnRoute(
              syntheticSamples(km),
              result.chargingStops,
              car,
              options,
              result.chargingStops.map((s) => s.distanceFromStartKm),
              [visit],
            );
            for (const r of [result, road]) {
              const name = `${km} km, stay at ${at}, ${kw} kW, ${minutes} min`;
              expect(r.stays, name).toHaveLength(1);
              expect(r.arrivalSocPct, name).toBeGreaterThanOrEqual(19);
              expect(Math.min(...r.profile.map((p) => p.socPct)), name).toBeGreaterThanOrEqual(10);
              if (kw > 0) expect(r.stays[0].arrivalSocPct, name).toBeGreaterThanOrEqual(19);
            }
            expect(road.warnings.join(), `${km}/${at}/${kw}/${minutes}`).not.toContain('nur');
          }
        }
      }
    }
  });
});

describe('backup chargers', () => {
  it('lists only chargers that can be reached, those further on first', () => {
    const result = plan(500, []);
    expect(result.chargingStops.length).toBeGreaterThan(0);
    for (const stop of result.chargingStops) {
      expect(stop.alternatives.every((b) => b.arrivalSocPct >= 5)).toBe(true);
      const directions = stop.alternatives.map((b) => b.offsetKm < 0);
      expect(directions).toEqual([...directions].sort((a, b) => Number(a) - Number(b)));
      for (const b of stop.alternatives.filter((x) => x.offsetKm > 0))
        expect(b.arrivalSocPct).toBeLessThan(stop.arrivalSocPct);
    }
  });

  it('leaves out chargers beyond the range of a nearly empty battery', () => {
    const base = syntheticChargers(500, 1000);
    const at = (km: number, id: string) => ({ ...syntheticChargers(km + 1, km)[0], id });
    const opts = { ...options, startSocPct: 40 };
    const near = [at(80, 'stop'), at(89, 'near'), at(125, 'far')];
    const result = plan(200, [], [...base, ...near], { ...opts, minChargerArrivalSocPct: 12 });
    const stop = result.chargingStops[0];
    for (const b of stop.alternatives)
      if (b.offsetKm > 0) expect(stop.arrivalSocPct - b.arrivalSocPct).toBeGreaterThan(0);
    const reachKm = (stop.arrivalSocPct - 5) * 4;
    expect(stop.alternatives.some((b) => b.offsetKm > reachKm)).toBe(false);
  });

  it('prefers the favoured network over another one at a similar distance', () => {
    const [stop, other, favoured] = [100, 110, 111].map((km) => syntheticChargers(km + 1, km)[0]);
    const chargers = [
      stop,
      { ...other, id: 'other', operator: 'Irgendwer', networkId: null, maxPowerKw: 300 },
      { ...favoured, id: 'favoured' },
    ];
    const result = optimizeChargingStops(
      syntheticSamples(300),
      chargers,
      car,
      { ...options, startSocPct: 60 },
      [stop.id],
    );
    expect(result.chargingStops[0].station.id).toBe(stop.id);
    expect(result.chargingStops[0].alternatives[0].id).toBe('favoured');
  });
});
