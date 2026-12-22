import { describe, expect, it } from 'vitest';
import { calculateSegmentEnergy } from '../shared/physics';
import {
  fitSegmentModel,
  intervalModel,
  matchingSegments,
  mergeSegments,
  segmentsFromLog,
} from '../shared/segmentModel';
import type { TripLog, TripSample } from '../shared/tripLog';
import type { DrivenSegment, RouteProfilePoint, VehicleProfile } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';

const vehicle: VehicleProfile = { ...DEFAULT_VEHICLES[0], consumptionAdjustmentPct: 8 };
const options = { bikeRackMounted: false, extraWeightKg: 0 };
const flat = (tempC: number): RouteProfilePoint[] =>
  [0, 500].map((distanceKm) => ({
    lat: 0,
    lng: 0,
    distanceKm,
    elevationM: 300,
    socPct: 50,
    speedKmh: 100,
    tempC,
    headwindKmh: 0,
    consumptionKwhPer100: 15,
  }));
const plan = (tempC = 10) => ({ computedAt: 'p1', profile: flat(tempC) });
const sample = (t: number, km: number | null, extra: Partial<TripSample> = {}): TripSample => ({
  t,
  lat: 47,
  lng: 15,
  planId: 'p1',
  km,
  speedKmh: null,
  socPct: null,
  tempC: null,
  ...extra,
});

/** Deterministic pseudo-random numbers for repeatable synthetic drives. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

describe('model energy per recorded stretch', () => {
  it('adds up to the uncalibrated physics model and ignores any correction', () => {
    const e = intervalModel(sample(0, 10), sample(600_000, 30), plan(), vehicle, options)!;
    const [aero, rolling, hvac, rest, km] = e;
    expect(km).toBe(20);
    const direct = calculateSegmentEnergy(
      {
        distanceM: 20_000,
        elevationDeltaM: 0,
        avgElevationM: 300,
        speedKmh: 120,
        tempC: 10,
        headwindKmh: 0,
        precipitationMm: 0,
      },
      { ...vehicle, consumptionAdjustmentPct: 0 },
      { ...options, maxHighwaySpeedKmh: 200, speedAdjustmentPct: 100 },
    );
    expect(aero + rolling + hvac + rest).toBeCloseTo(direct.totalKwh, 6);
    expect(aero).toBeGreaterThan(rolling);
  });

  it('counts only heating and electronics while standing', () => {
    const [aero, rolling, hvac, rest] = intervalModel(
      sample(0, 10),
      sample(300_000, 10.01),
      plan(-5),
      vehicle,
      options,
    )!;
    expect([aero, rolling, rest]).toEqual([0, 0, 0]);
    expect(hvac).toBeGreaterThan(0.1);
  });

  it('refuses stretches it cannot model', () => {
    const p = plan();
    expect(intervalModel(sample(0, 10), sample(60_000, null), p, vehicle, options)).toBeUndefined();
    expect(
      intervalModel(sample(0, 10), sample(60_000, 11, { planId: 'p2' }), p, vehicle, options),
    ).toBeUndefined();
    // 20 km in one minute
    expect(intervalModel(sample(0, 10), sample(60_000, 30), p, vehicle, options)).toBeUndefined();
    // gap of half an hour
    expect(
      intervalModel(sample(0, 10), sample(1_800_000, 40), p, vehicle, options),
    ).toBeUndefined();
  });
});

describe('segments from a recording', () => {
  const log = (samples: TripSample[]): TripLog => ({
    id: 'trip-a',
    vehicleId: vehicle.id,
    capacityKwh: 50,
    bikeRackMounted: false,
    startedAt: '2026-12-01T08:00:00Z',
    samples,
  });
  const e = (km: number): TripSample['e'] => [km * 0.08, km * 0.05, km * 0.02, 0, km];

  it('cuts at battery readings once enough energy was used', () => {
    const samples = [
      sample(0, 0, { socPct: 80, tempC: 4 }),
      sample(1, 10, { e: e(10) }),
      sample(2, 15, { e: e(5), socPct: 77 }), // only 3 %: keep going
      sample(3, 30, { e: e(15), socPct: 72, tempC: 6 }),
      sample(4, 40, { e: e(10), socPct: 70 }),
      sample(5, 40, { e: e(0), socPct: 95, charging: true }), // charging: restart
      sample(6, 60, { e: e(20), socPct: 88 }),
    ];
    const segs = segmentsFromLog(log(samples));
    expect(segs.map((s) => [s.km, s.measuredKwh])).toEqual([
      [30, 4],
      [20, 3.5],
    ]);
    expect(segs[0]).toMatchObject({ aeroKwh: 2.4, rollingKwh: 1.5, hvacKwh: 0.6, tempC: 6 });
  });

  it('uses late battery readings filed between two positions', () => {
    const samples = [
      sample(0, 0, { socPct: 80 }),
      sample(30_000, 10, { e: e(10) }),
      sample(45_000, 12, { socPct: 79 }), // live reading, arrived after the next position
      sample(60_000, 20, { e: e(10) }),
      sample(90_000, 30, { e: e(10), socPct: 73 }),
    ];
    expect(segmentsFromLog(log(samples)).map((s) => s.km)).toEqual([30]);
  });

  it('drops the energy of stretches that could not be modelled', () => {
    const samples = [
      sample(0, 0, { socPct: 80 }),
      sample(1, 20, { e: e(20) }),
      sample(2, 25), // GPS gap: no model energy
      sample(3, 45, { e: e(20), socPct: 70 }),
      sample(4, 75, { e: e(30), socPct: 64 }),
    ];
    expect(segmentsFromLog(log(samples)).map((s) => s.km)).toEqual([30]);
  });
});

describe('fitting the factors', () => {
  type Truth = { aero: number; rolling: number; hvac: number };
  /** Synthetic segments from drives with known true factors and 1 % battery rounding. */
  function drives(
    truth: Truth,
    count: number,
    seed = 42,
    temps: [number, number] = [-5, 25],
    speeds: [number, number] = [50, 135],
  ) {
    const rand = rng(seed);
    const segs: Array<DrivenSegment & { exactKwh: number }> = [];
    for (let i = 0; i < count; i++) {
      const km = 15 + rand() * 40;
      const speed = speeds[0] + rand() * (speeds[1] - speeds[0]);
      const tempC = temps[0] + rand() * (temps[1] - temps[0]);
      const aero = km * 0.0000165 * speed * speed;
      const rolling = km * 0.055;
      const hvac = (km / speed) * (tempC < 17 ? 0.4 + (17 - tempC) * 0.09 : 0.5);
      const rest = (rand() - 0.5) * 0.6;
      const exact = truth.aero * aero + truth.rolling * rolling + truth.hvac * hvac + rest;
      const pct = Math.round((exact / 50) * 100); // what a 1 % battery display shows
      segs.push({
        id: `s${i}`,
        tripId: `t${i % 7}`,
        date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
        vehicleId: vehicle.id,
        capacityKwh: 50,
        bikeRackMounted: false,
        km,
        measuredKwh: (pct * 50) / 100,
        aeroKwh: aero,
        rollingKwh: rolling,
        hvacKwh: hvac,
        restKwh: rest,
        tempC,
        exactKwh: exact,
      });
    }
    return segs;
  }

  it('predicts other conditions better than one flat correction', () => {
    // Heating draws more than modelled: a flat factor learned in mild weather misses summer
    // city driving and winter motorway driving in opposite directions. Averaged over several
    // synthetic histories of 30 segments each, as single histories vary.
    const truth = { aero: 1, rolling: 1.15, hvac: 1.6 };
    for (const [temps, speeds] of [
      [
        [20, 30],
        [40, 60],
      ],
      [
        [-8, 2],
        [110, 135],
      ],
    ] as Array<[[number, number], [number, number]]>) {
      let flatError = 0;
      let fitError = 0;
      for (const seed of [1, 7, 42, 99, 5]) {
        const train = drives(truth, 30, seed, [3, 22]);
        const fit = fitSegmentModel(train).factors!;
        const flat =
          train.reduce((sum, s) => sum + s.measuredKwh - s.restKwh, 0) /
          train.reduce((sum, s) => sum + s.aeroKwh + s.rollingKwh + s.hvacKwh, 0);
        for (const s of drives(truth, 200, seed + 1000, temps, speeds)) {
          const flatKwh = flat * (s.aeroKwh + s.rollingKwh + s.hvacKwh) + s.restKwh;
          const fitKwh =
            fit.aero * s.aeroKwh + fit.rolling * s.rollingKwh + fit.hvac * s.hvacKwh + s.restKwh;
          flatError += Math.abs(flatKwh - s.exactKwh) / s.exactKwh;
          fitError += Math.abs(fitKwh - s.exactKwh) / s.exactKwh;
        }
      }
      expect(fitError).toBeLessThan(flatError);
    }
  });

  it('acts like a flat correction while the causes cannot be told apart', () => {
    const fit = fitSegmentModel(drives({ aero: 1.08, rolling: 1.08, hvac: 1.08 }, 10)).factors!;
    for (const f of Object.values(fit)) expect(f).toBeCloseTo(1.08, 1);
  });

  it('finds the dominant cause and cuts the error per segment', () => {
    // With 1 % battery steps, air drag (largest share) is found; smaller shares stay close to
    // the common factor unless the data clearly separates them.
    const truth = { aero: 1.12, rolling: 0.93, hvac: 1.3 };
    const fit = fitSegmentModel(drives(truth, 60));
    expect(Math.abs(fit.factors!.aero - truth.aero)).toBeLessThan(0.06);
    expect(fit.factors!.hvac).toBeGreaterThan(1.05);
    expect(fit.errorAfterPct).toBeLessThan(fit.errorBeforePct / 2);
  });

  it('stays at the physical model when the data agrees with it', () => {
    const fit = fitSegmentModel(drives({ aero: 1, rolling: 1, hvac: 1 }, 30));
    for (const f of Object.values(fit.factors!)) expect(Math.abs(f - 1)).toBeLessThan(0.08);
  });

  it('waits for enough data from more than one drive', () => {
    const all = drives({ aero: 1.2, rolling: 1, hvac: 1 }, 30);
    expect(fitSegmentModel(all.slice(0, 5)).factors).toBeNull();
    expect(fitSegmentModel(all.map((s) => ({ ...s, tripId: 'one' }))).factors).toBeNull();
    const short = all.map((s) => ({ ...s, km: 2 }));
    expect(fitSegmentModel(short).factors).toBeNull();
  });

  it('keeps factors within physical limits', () => {
    const fit = fitSegmentModel(drives({ aero: 3, rolling: 3, hvac: 3 }, 40));
    for (const f of Object.values(fit.factors!)) expect(f).toBeLessThanOrEqual(1.6);
  });

  it('uses only segments of this car, capacity and rack setting, newest first', () => {
    const segs = drives({ aero: 1, rolling: 1, hvac: 1 }, 4);
    segs[1] = { ...segs[1], vehicleId: 'other' };
    segs[2] = { ...segs[2], bikeRackMounted: true };
    expect(matchingSegments(segs, vehicle, false).map((s) => s.id)).toEqual(['s3', 's0']);
    expect(mergeSegments(segs.slice(0, 2), segs.slice(1), 3).map((s) => s.id)).toEqual([
      's3',
      's2',
      's1',
    ]);
  });
});

describe('learned factors in planning and sync', () => {
  const seg = (i: number, extra: Partial<DrivenSegment> = {}): DrivenSegment => ({
    id: `seg-${i}`,
    tripId: `trip-${i % 3}`,
    date: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
    vehicleId: DEFAULT_VEHICLES[0].id,
    capacityKwh: DEFAULT_VEHICLES[0].batteryUsableKwh,
    bikeRackMounted: false,
    km: 30,
    // Every segment used 10 % more than the model said.
    measuredKwh: 5.5,
    aeroKwh: 2.5,
    rollingKwh: 1.8,
    hvacKwh: 0.7,
    restKwh: 0,
    tempC: 8,
    ...extra,
  });
  const segments = Array.from({ length: 8 }, (_, i) => seg(i));

  it('replaces the percentage correction once enough driving is recorded', async () => {
    const { buildEffectivePlanRequest } = await import('../src/lib/planning.js');
    const { DEFAULT_TRIP_OPTIONS } = await import('../src/lib/storage.js');
    const input = {
      origin: { label: 'A', lat: 47, lng: 15 },
      destination: { label: 'B', lat: 48, lng: 14 },
      waypoints: [],
      vehicle: { ...DEFAULT_VEHICLES[0], consumptionAdjustmentPct: 5 },
      options: DEFAULT_TRIP_OPTIONS,
      calibrationHistory: [],
      stationNotes: [],
      lockedChargerIds: [],
      excludedChargerIds: [],
    };
    const without = buildEffectivePlanRequest(input);
    expect(without.payload!.vehicle.learnedFactors).toBeUndefined();
    expect(without.payload!.vehicle.consumptionAdjustmentPct).toBe(5);
    const learned = buildEffectivePlanRequest({ ...input, drivenSegments: segments });
    const v = learned.payload!.vehicle;
    expect(v.consumptionAdjustmentPct).toBe(0);
    for (const f of Object.values(v.learnedFactors!)) expect(f).toBeCloseTo(1.1, 1);
    // A new plan is needed once the model changes.
    expect(learned.fingerprint).not.toBe(without.fingerprint);
    // Too little data or another rack setting: back to the percentage correction.
    const few = buildEffectivePlanRequest({ ...input, drivenSegments: segments.slice(0, 3) });
    expect(few.payload!.vehicle.learnedFactors).toBeUndefined();
  });

  it('applies the factors to drag, rolling resistance and heating', () => {
    const seg2 = {
      distanceM: 20_000,
      elevationDeltaM: 0,
      avgElevationM: 300,
      speedKmh: 110,
      tempC: 0,
      headwindKmh: 0,
      precipitationMm: 0,
    };
    const opts = {
      bikeRackMounted: false,
      extraWeightKg: 0,
      maxHighwaySpeedKmh: 130,
      speedAdjustmentPct: 100,
    };
    const plain = { ...DEFAULT_VEHICLES[0], consumptionAdjustmentPct: 0 };
    const base = calculateSegmentEnergy(seg2, plain, opts);
    const learned = calculateSegmentEnergy(
      seg2,
      {
        ...plain,
        consumptionAdjustmentPct: 20,
        learnedFactors: { aero: 1.2, rolling: 1, hvac: 1.5 },
      },
      opts,
    );
    expect(learned.aerodynamicKwh / base.aerodynamicKwh).toBeCloseTo(1.2, 6);
    expect(learned.rollingKwh).toBeCloseTo(base.rollingKwh, 6);
    expect(learned.hvacAndAuxKwh / base.hvacAndAuxKwh).toBeCloseTo(1.5, 6);
  });

  it('keeps the segments of every device when profiles merge', async () => {
    const { mergeProfiles } = await import('../server/services/profileSync.js');
    const profile = (drivenSegments: DrivenSegment[], updatedAt: string) => ({
      vehicles: DEFAULT_VEHICLES,
      activeVehicleId: DEFAULT_VEHICLES[0].id,
      options: {} as never,
      homePlace: null,
      workPlace: null,
      favorites: [],
      recentPlaces: [],
      savedPlans: [],
      calibrationHistory: [],
      drivenSegments,
      updatedAt,
    });
    const stored = mergeProfiles(profile([seg(1), seg(2)], '2026-12-01T10:00:00Z'), null);
    // An older device without seg-2 but with a new seg-3 must not drop seg-2.
    const merged = mergeProfiles(profile([seg(1), seg(3)], '2026-11-01T10:00:00Z'), stored);
    expect(merged.drivenSegments!.map((s) => s.id)).toEqual(['seg-3', 'seg-2', 'seg-1']);
  });
});
