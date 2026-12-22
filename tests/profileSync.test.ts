import { describe, expect, it } from 'vitest';
import { createApiApp } from '../server/app.js';
import type { TelemetryKVLike } from '../server/services/liveSoc.js';
import { mergeProfiles } from '../server/services/profileSync.js';
import type { ActiveCarRoute, SyncedUserProfile } from '../shared/types.js';
import { DEFAULT_VEHICLES } from '../shared/vehicles.js';
import {
  fetchSyncedProfile,
  saveSyncedProfileApi,
  sendActiveRouteApi,
} from '../src/lib/apiClient.js';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage.js';

function createFakeKv(options?: { failPut?: boolean; failGet?: boolean }): TelemetryKVLike & {
  store: Map<string, string>;
  failPut: boolean;
  failGet: boolean;
} {
  const store = new Map<string, string>();
  const kv = {
    store,
    failPut: Boolean(options?.failPut),
    failGet: Boolean(options?.failGet),
    async get(key: string) {
      if (kv.failGet) {
        throw new Error('Simulated KV read outage');
      }
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      if (kv.failPut) {
        throw new Error('Simulated KV write outage');
      }
      store.set(key, value);
    },
  };
  return kv;
}

function makeProfile(overrides: Partial<SyncedUserProfile> = {}): SyncedUserProfile {
  return {
    vehicles: DEFAULT_VEHICLES,
    activeVehicleId: DEFAULT_VEHICLES[0].id,
    options: DEFAULT_TRIP_OPTIONS,
    homePlace: {
      id: 'home-1',
      label: 'Zuhause',
      address: 'Graz',
      lat: 47.0707,
      lng: 15.4395,
      tag: 'home',
      updatedAt: '2026-12-21T10:00:00.000Z',
    },
    workPlace: null,
    favorites: [],
    recentPlaces: [],
    savedPlans: [],
    calibrationHistory: [],
    stationNotes: [],
    updatedAt: '2026-12-21T10:00:00.000Z',
    ...overrides,
  };
}

function makeActiveRoute(): ActiveCarRoute {
  return {
    originLabel: 'Graz',
    destinationLabel: 'Salzburg',
    totalDistanceKm: 281,
    etaMinutes: 175,
    startSocPct: 90,
    arrivalSocPct: 22,
    nextChargerName: 'IONITY Liezen',
    nextChargerPowerKw: 350,
    nextChargerDistanceKm: 98,
    nextChargerArrivalSocPct: 18,
    nextChargerChargeMin: 19,
    preconditionAtKm: 43,
    currentRoad: 'Richtung Salzburg',
    sentAt: '2026-12-21T10:00:00.000Z',
  };
}

describe('P1 #3: KV Profile Sync tombstones & cross-device deletions', () => {
  it('keeps deleted recentPlaces and stationNotes removed across KV reload (both explicit and legacy empty updates)', async () => {
    const kv = createFakeKv();
    const app = createApiApp(() => ({ TELEMETRY_KV: kv }));

    const initial = makeProfile({
      updatedAt: '2026-12-21T10:00:00.000Z',
      recentPlaces: [
        {
          id: 'rec-1',
          label: 'Wien',
          lat: 48.2082,
          lng: 16.3738,
          usedAt: '2026-12-21T09:50:00.000Z',
        },
      ],
      stationNotes: [
        {
          stationId: 'st-liezen',
          name: 'IONITY Liezen',
          rating: 'favorite',
          note: 'Top Bäckerei',
          updatedAt: '2026-12-21T09:55:00.000Z',
        },
      ],
    });

    const put1 = await app.request('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(initial),
    });
    expect(put1.status).toBe(200);

    // Newer version with both lists cleared (without explicit deleted map — review repro case)
    const cleared = makeProfile({
      updatedAt: '2026-12-21T10:05:00.000Z',
      recentPlaces: [],
      stationNotes: [],
    });
    const put2 = await app.request('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cleared),
    });
    expect(put2.status).toBe(200);

    const getRes = await app.request('/api/profile');
    const body = (await getRes.json()) as { profile: SyncedUserProfile | null };
    expect(body.profile?.recentPlaces).toEqual([]);
    expect(body.profile?.stationNotes).toEqual([]);
  });

  it('prevents a delayed upload from an older device from resurrecting deleted items while keeping independent new items', () => {
    const serverAfterDeviceADelete = mergeProfiles(
      makeProfile({
        updatedAt: '2026-12-21T10:10:00.000Z',
        favorites: [],
        recentPlaces: [],
        stationNotes: [],
        deleted: {
          favorites: { 'fav-1': '2026-12-21T10:10:00.000Z' },
          recentPlaces: { 'rec-1': '2026-12-21T10:10:00.000Z' },
          stationNotes: { 'st-1': '2026-12-21T10:10:00.000Z' },
        },
      }),
      makeProfile({
        updatedAt: '2026-12-21T10:00:00.000Z',
        favorites: [
          {
            id: 'fav-1',
            label: 'Alt-Favorit',
            lat: 47.1,
            lng: 15.4,
            tag: 'favorite',
            updatedAt: '2026-12-21T09:00:00.000Z',
          },
        ],
        recentPlaces: [
          { id: 'rec-1', label: 'Linz', lat: 48.3, lng: 14.28, usedAt: '2026-12-21T09:30:00.000Z' },
        ],
        stationNotes: [
          {
            stationId: 'st-1',
            name: 'Alter Lader',
            rating: 'avoid',
            note: 'Defekt',
            updatedAt: '2026-12-21T09:40:00.000Z',
          },
        ],
      }),
    );

    // Device B was offline since 10:00, still holds deleted items, but independently added a new favorite & note at 10:12
    const delayedDeviceB = makeProfile({
      updatedAt: '2026-12-21T10:12:00.000Z',
      favorites: [
        {
          id: 'fav-1',
          label: 'Alt-Favorit',
          lat: 47.1,
          lng: 15.4,
          tag: 'favorite',
          updatedAt: '2026-12-21T09:00:00.000Z',
        },
        {
          id: 'fav-2',
          label: 'Neuer Favorit',
          lat: 47.8,
          lng: 13.0,
          tag: 'favorite',
          updatedAt: '2026-12-21T10:12:00.000Z',
        },
      ],
      recentPlaces: [
        { id: 'rec-1', label: 'Linz', lat: 48.3, lng: 14.28, usedAt: '2026-12-21T09:30:00.000Z' },
        {
          id: 'rec-2',
          label: 'Villach',
          lat: 46.61,
          lng: 13.85,
          usedAt: '2026-12-21T10:11:00.000Z',
        },
      ],
      stationNotes: [
        {
          stationId: 'st-1',
          name: 'Alter Lader',
          rating: 'avoid',
          note: 'Defekt',
          updatedAt: '2026-12-21T09:40:00.000Z',
        },
        {
          stationId: 'st-2',
          name: 'Neuer Super-Lader',
          rating: 'favorite',
          note: 'Überdacht',
          updatedAt: '2026-12-21T10:12:00.000Z',
        },
      ],
      deleted: {},
    });

    const finalProfile = mergeProfiles(delayedDeviceB, serverAfterDeviceADelete);
    expect(finalProfile.favorites.map((f) => f.id)).toEqual(['fav-2']);
    expect(finalProfile.recentPlaces.map((r) => r.id)).toEqual(['rec-2']);
    expect(finalProfile.stationNotes?.map((n) => n.stationId)).toEqual(['st-2']);
  });

  it('respects recentClearedAt ("Verlauf leeren") against stale devices while allowing newer destinations', () => {
    const clearedServer = mergeProfiles(
      makeProfile({
        updatedAt: '2026-12-21T11:00:00.000Z',
        recentPlaces: [],
        deleted: { recentClearedAt: '2026-12-21T11:00:00.000Z' },
      }),
      null,
    );

    const staleAndNew = makeProfile({
      updatedAt: '2026-12-21T11:05:00.000Z',
      recentPlaces: [
        { id: 'old-rec', label: 'Alt', lat: 47.2, lng: 15.2, usedAt: '2026-12-21T10:30:00.000Z' },
        { id: 'new-rec', label: 'Neu', lat: 47.9, lng: 13.1, usedAt: '2026-12-21T11:04:00.000Z' },
      ],
      deleted: {},
    });

    const merged = mergeProfiles(staleAndNew, clearedServer);
    expect(merged.recentPlaces.map((r) => r.id)).toEqual(['new-rec']);
  });
});

describe('P1 #4: Honest KV persistence & typed API client for profile and car handoff', () => {
  it('returns HTTP 503 and error status when kv.put fails, then succeeds on retry', async () => {
    const kv = createFakeKv({ failPut: true });
    const app = createApiApp(() => ({ TELEMETRY_KV: kv }));
    const appFetch: typeof fetch = (input, init) =>
      Promise.resolve(app.request(typeof input === 'string' ? input : input.toString(), init));

    const failedProfile = await saveSyncedProfileApi(makeProfile(), { fetchFn: appFetch });
    expect(failedProfile.status).toBe('error');

    const failedHandoff = await sendActiveRouteApi(makeActiveRoute(), { fetchFn: appFetch });
    expect(failedHandoff.status).toBe('error');

    // Recover KV and retry
    kv.failPut = false;
    const syncedProfile = await saveSyncedProfileApi(makeProfile(), { fetchFn: appFetch });
    expect(syncedProfile.status).toBe('synced');

    const syncedHandoff = await sendActiveRouteApi(makeActiveRoute(), { fetchFn: appFetch });
    expect(syncedHandoff.status).toBe('stored_in_kv');

    const loaded = await fetchSyncedProfile({ fetchFn: appFetch });
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.kvEnabled).toBe(true);
      expect(loaded.profile?.homePlace?.address).toBe('Graz');
    }
  });

  it('reports local_only / stored_in_memory when KV is disabled instead of claiming Cloud Sync', async () => {
    const app = createApiApp(() => ({}));
    const appFetch: typeof fetch = (input, init) =>
      Promise.resolve(app.request(typeof input === 'string' ? input : input.toString(), init));

    const profileRes = await saveSyncedProfileApi(makeProfile(), { fetchFn: appFetch });
    expect(profileRes.status).toBe('local_only');

    const handoffRes = await sendActiveRouteApi(makeActiveRoute(), { fetchFn: appFetch });
    expect(handoffRes.status).toBe('stored_in_memory');
  });

  it('never reports synced if a server responds HTTP 200 with persistedToKv: false while kvEnabled is true', async () => {
    const misleadingFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ ok: true, kvEnabled: true, persistedToKv: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const profileRes = await saveSyncedProfileApi(makeProfile(), { fetchFn: misleadingFetch });
    expect(profileRes.status).toBe('error');

    const handoffRes = await sendActiveRouteApi(makeActiveRoute(), { fetchFn: misleadingFetch });
    expect(handoffRes.status).toBe('error');
  });
});

describe('#12: KV read failures never overwrite the stored profile', () => {
  function appFetchFor(kv: TelemetryKVLike): typeof fetch {
    const app = createApiApp(() => ({ TELEMETRY_KV: kv }));
    return (input, init) =>
      Promise.resolve(app.request(typeof input === 'string' ? input : input.toString(), init));
  }

  it('refuses to save with 503 when the existing profile cannot be read', async () => {
    const kv = createFakeKv();
    const appFetch = appFetchFor(kv);
    const stored = makeProfile({
      favorites: [
        {
          id: 'fav-1',
          label: 'Lieblingsort',
          address: 'Wien',
          lat: 48.2,
          lng: 16.37,
          updatedAt: '2026-12-21T09:00:00.000Z',
        },
      ],
    });
    expect((await saveSyncedProfileApi(stored, { fetchFn: appFetch })).status).toBe('synced');
    const before = kv.store.get('user_profile_sync_v1');

    kv.failGet = true;
    const res = await saveSyncedProfileApi(makeProfile({ updatedAt: '2026-12-21T12:00:00.000Z' }), {
      fetchFn: appFetch,
    });
    expect(res.status).toBe('error');
    expect(kv.store.get('user_profile_sync_v1')).toBe(before);

    const loaded = await fetchSyncedProfile({ fetchFn: appFetch });
    expect(loaded.status).toBe('error');
  });

  it('refuses to save when the stored JSON is corrupt', async () => {
    const kv = createFakeKv();
    kv.store.set('user_profile_sync_v1', '{not json');
    const res = await saveSyncedProfileApi(makeProfile(), { fetchFn: appFetchFor(kv) });
    expect(res.status).toBe('error');
    expect(kv.store.get('user_profile_sync_v1')).toBe('{not json');
  });
});

describe('#13: profile sync does not depend on client clocks', () => {
  const now = Date.parse('2026-12-21T12:00:00.000Z');
  const vehicleNamed = (name: string) => [{ ...DEFAULT_VEHICLES[0], name }];

  it('clamps future client timestamps so a fast clock cannot block other devices', () => {
    const fromFastClock = mergeProfiles(
      makeProfile({ vehicles: vehicleNamed('fast'), updatedAt: '2027-06-01T00:00:00.000Z' }),
      null,
      now,
    );
    expect(Date.parse(fromFastClock.updatedAt)).toBeLessThanOrEqual(now + 2 * 60_000);

    const later = now + 10 * 60_000;
    const fromCorrectClock = mergeProfiles(
      makeProfile({ vehicles: vehicleNamed('correct'), updatedAt: new Date(later).toISOString() }),
      fromFastClock,
      later,
    );
    expect(fromCorrectClock.vehicles[0].name).toBe('correct');
  });

  it('heals profiles that were stored with a future timestamp', () => {
    const poisoned = {
      ...makeProfile({ vehicles: vehicleNamed('old') }),
      updatedAt: '2030-01-01T00:00:00.000Z',
      revision: 3,
    };
    const merged = mergeProfiles(
      makeProfile({ vehicles: vehicleNamed('new'), updatedAt: new Date(now).toISOString() }),
      poisoned,
      now,
    );
    expect(merged.vehicles[0].name).toBe('new');
  });

  it('lets an edit based on the latest revision win even if its clock is behind', () => {
    const stored = {
      ...makeProfile({ vehicles: vehicleNamed('stored') }),
      updatedAt: '2026-12-21T11:59:00.000Z',
      revision: 5,
    };
    const merged = mergeProfiles(
      makeProfile({
        vehicles: vehicleNamed('edited'),
        updatedAt: '2026-12-21T11:00:00.000Z',
        baseRevision: 5,
      }),
      stored,
      now,
    );
    expect(merged.vehicles[0].name).toBe('edited');
    expect(merged.revision).toBe(6);
    expect(merged.baseRevision).toBeUndefined();
  });

  it('keeps the newer state when a stale device uploads against an old revision', () => {
    const stored = {
      ...makeProfile({ vehicles: vehicleNamed('newer') }),
      updatedAt: '2026-12-21T11:59:00.000Z',
      revision: 5,
    };
    const merged = mergeProfiles(
      makeProfile({
        vehicles: vehicleNamed('stale'),
        updatedAt: '2026-12-21T11:00:00.000Z',
        baseRevision: 2,
      }),
      stored,
      now,
    );
    expect(merged.vehicles[0].name).toBe('newer');
  });
});
