import { describe, expect, it } from 'vitest';
import type { CalibrationEntry, StationNote } from '../shared/types.js';
import { DEFAULT_VEHICLES } from '../shared/vehicles.js';
import { buildEffectivePlanRequest, type PlanRequestInput } from '../src/lib/planning.js';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage.js';

const baseInput: PlanRequestInput = {
  origin: { label: 'Graz', lat: 47.0707, lng: 15.4395 },
  destination: { label: 'Salzburg', lat: 47.8095, lng: 13.055 },
  waypoints: [],
  vehicle: DEFAULT_VEHICLES[0],
  options: DEFAULT_TRIP_OPTIONS,
  calibrationHistory: [],
  stationNotes: [],
  lockedChargerIds: [],
  excludedChargerIds: [],
  tomtomKey: 'key-a',
  econtrolKey: 'ec-a',
  ocmKey: 'ocm-a',
};

describe('P1 #5: Effective plan request & route validity fingerprint', () => {
  it('excludes API credentials from the validity fingerprint', () => {
    const a = buildEffectivePlanRequest(baseInput);
    const b = buildEffectivePlanRequest({
      ...baseInput,
      tomtomKey: 'different-key',
      econtrolKey: '',
      ocmKey: 'other-ocm',
    });

    expect(a.payload).not.toBeNull();
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.fingerprint).not.toContain('key-a');
    expect(b.payload?.tomtomApiKey).toBe('different-key');
  });

  it('sends charge levels only for fixed chargers and replans when one changes', () => {
    const withLevels = (chargeTargets: Record<string, number>, lockedChargerIds: string[]) =>
      buildEffectivePlanRequest({
        ...baseInput,
        lockedChargerIds,
        options: { ...DEFAULT_TRIP_OPTIONS, chargeTargets },
      });
    const at80 = withLevels({ a: 80, old: 95 }, ['a']);
    expect(at80.payload?.options.chargeTargets).toEqual({ a: 80 });
    expect(at80.fingerprint).not.toBe(withLevels({ a: 90 }, ['a']).fingerprint);
    expect(withLevels({ old: 95 }, []).fingerprint).toBe(
      buildEffectivePlanRequest(baseInput).fingerprint,
    );
  });

  it('marks the route stale when late-arriving profile calibration history shifts effective consumption', () => {
    const before = buildEffectivePlanRequest(baseInput);
    const lateCalibration: CalibrationEntry[] = [
      {
        id: 'cal-1',
        date: '2026-12-20T12:00:00.000Z',
        routeLabel: 'Graz → Wien',
        distanceKm: 200,
        predictedArrivalSocPct: 28,
        actualArrivalSocPct: 20,
        deltaSocPct: -8,
        bikeRackMounted: false,
        avgTempC: 10,
        appliedAdjustmentPct: 6,
        baseAdjustmentPct: 0,
        capacityKwh: DEFAULT_VEHICLES[0].batteryUsableKwh,
        vehicleId: DEFAULT_VEHICLES[0].id,
      },
    ];
    const after = buildEffectivePlanRequest({
      ...baseInput,
      calibrationHistory: lateCalibration,
    });

    expect(after.payload?.vehicle.consumptionAdjustmentPct).toBe(6);
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });

  it('marks the route stale on favorite/avoid station rule changes, but NOT on pure note text edits', () => {
    const base = buildEffectivePlanRequest(baseInput);

    const pureNote: StationNote = {
      stationId: 'st-1',
      name: 'IONITY Liezen',
      rating: 'note',
      note: 'Guter Kaffee',
      updatedAt: '2026-12-21T10:00:00.000Z',
    };
    const withPureNote = buildEffectivePlanRequest({
      ...baseInput,
      stationNotes: [pureNote],
    });
    expect(withPureNote.fingerprint).toBe(base.fingerprint);

    const asFavorite = buildEffectivePlanRequest({
      ...baseInput,
      stationNotes: [{ ...pureNote, rating: 'favorite' }],
    });
    expect(asFavorite.fingerprint).not.toBe(base.fingerprint);
    expect(asFavorite.payload?.favoriteChargerIds).toEqual(['st-1']);

    const favoriteNoteTextEdited = buildEffectivePlanRequest({
      ...baseInput,
      stationNotes: [{ ...pureNote, rating: 'favorite', note: 'Noch besserer Kaffee!' }],
    });
    expect(favoriteNoteTextEdited.fingerprint).toBe(asFavorite.fingerprint);

    const asAvoid = buildEffectivePlanRequest({
      ...baseInput,
      stationNotes: [{ ...pureNote, rating: 'avoid' }],
    });
    expect(asAvoid.fingerprint).not.toBe(asFavorite.fingerprint);
    expect(asAvoid.payload?.excludedChargerIds).toEqual(['st-1']);
  });

  it('returns null payload when origin, destination, or a waypoint is incomplete', () => {
    const incomplete = buildEffectivePlanRequest({
      ...baseInput,
      waypoints: [null],
    });
    expect(incomplete.payload).toBeNull();
  });
});
