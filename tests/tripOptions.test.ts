import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_TRIP_OPTIONS,
  loadActiveVehicleId,
  loadTripOptions,
  loadVehicles,
  saveTripOptions,
} from '../src/lib/storage.js';
import {
  futureDepartureOrUndefined,
  preferencesOf,
  withPreferences,
  withoutHiddenOptions,
} from '../src/lib/tripOptions.js';

describe('#19: trip draft is kept apart from preferences', () => {
  const memory = new Map<string, string>();
  beforeEach(() => {
    memory.clear();
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => void memory.set(k, v),
      removeItem: (k: string) => void memory.delete(k),
      clear: () => memory.clear(),
      key: () => null,
      length: 0,
    } as Storage;
  });
  afterEach(() => {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  });

  const draft = {
    ...DEFAULT_TRIP_OPTIONS,
    startSocPct: 42,
    roundTrip: true,
    departureTimeIso: '2030-01-01T08:00:00.000Z',
    liveBatteryTempC: 12,
    minDestinationSocPct: 25,
    chargeTargets: { 'chg-1': 90 },
  };

  it('starts with 80 % per stop and without assumed charging cards', () => {
    const fresh = loadTripOptions();
    expect(fresh.standardChargeTargetSocPct).toBe(80);
    expect(fresh.chargingCards.filter((c) => c.enabled)).toEqual([]);
    expect(fresh.showCosts).toBe(false);
    expect(fresh.minDestinationSocPct).toBe(20);
    expect(
      Object.keys(fresh.networkPreferences).filter((n) => fresh.networkPreferences[n] === 'prefer'),
    ).toEqual(['ionity', 'smatrics', 'aral-pulse']);
    const active = loadVehicles().find((v) => v.id === loadActiveVehicleId());
    expect(active?.name).toContain('Elroq 85');
  });

  it('plans without prices even if an older profile asks for them', () => {
    const old = { ...draft, showCosts: true, routeOptimizationGoal: 'cheapest' as const };
    for (const options of [withPreferences(draft, old), withoutHiddenOptions(old)]) {
      expect(options.showCosts).toBe(false);
      expect(options.routeOptimizationGoal).toBe('fastest');
    }
    const scenic = { ...old, routeOptimizationGoal: 'scenic' as const };
    expect(withPreferences(draft, scenic).routeOptimizationGoal).toBe('scenic');
  });

  it('switches off avoiding borders, which has no switch any more', () => {
    const old = { ...draft, avoid: { ...draft.avoid, borders: true, tolls: true } };
    saveTripOptions(old);
    for (const options of [withPreferences(draft, old), loadTripOptions()]) {
      expect(options.avoid.borders).toBe(false);
      expect(options.avoid.tolls).toBe(true);
    }
  });

  it('syncs preferences without trip fields', () => {
    const prefs = preferencesOf(draft);
    expect(prefs).not.toHaveProperty('startSocPct');
    expect(prefs).not.toHaveProperty('roundTrip');
    expect(prefs).not.toHaveProperty('departureTimeIso');
    expect(prefs).not.toHaveProperty('liveBatteryTempC');
    expect(prefs).not.toHaveProperty('chargeTargets');
    expect(prefs.minDestinationSocPct).toBe(25);
  });

  it('applies preferences from another device but keeps this trip', () => {
    const remote = {
      ...DEFAULT_TRIP_OPTIONS,
      startSocPct: 90,
      roundTrip: false,
      minDestinationSocPct: 15,
    };
    const next = withPreferences(draft, remote);
    expect(next.minDestinationSocPct).toBe(15);
    expect(next.startSocPct).toBe(42);
    expect(next.roundTrip).toBe(true);
    expect(next.departureTimeIso).toBe(draft.departureTimeIso);
  });

  it('remembers the battery level but starts departure time and round trip fresh', () => {
    saveTripOptions(draft);
    const loaded = loadTripOptions();
    expect(loaded.chargeTargets).toBeUndefined();
    expect(loaded.startSocPct).toBe(42);
    expect(loaded.minDestinationSocPct).toBe(25);
    expect(loaded.departureTimeIso).toBeUndefined();
    expect(loaded.roundTrip).toBe(DEFAULT_TRIP_OPTIONS.roundTrip);
    expect(loaded.liveBatteryTempC).toBeUndefined();
  });

  it('drops a departure time that already passed', () => {
    const now = Date.parse('2026-12-21T12:00:00Z');
    expect(futureDepartureOrUndefined('2026-12-21T11:00:00Z', now)).toBeUndefined();
    expect(futureDepartureOrUndefined('2026-12-21T13:00:00Z', now)).toBe('2026-12-21T13:00:00Z');
    expect(futureDepartureOrUndefined(undefined, now)).toBeUndefined();
  });
});
