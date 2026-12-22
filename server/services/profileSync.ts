import { mergeSegments } from '../../shared/segmentModel.js';
import type {
  CalibrationEntry,
  ProfileDeletions,
  RecentPlace,
  SavedPlace,
  SavedRoutePlan,
  StationNote,
  SyncedUserProfile,
} from '../../shared/types.js';
import type { TelemetryKVLike } from './liveSoc.js';

const PROFILE_KV_KEY = 'user_profile_sync_v1';
const MAX_TOMBSTONES_PER_COLLECTION = 200;
/** Client clocks may run ahead by this much before their timestamps are clamped to server time. */
export const MAX_CLIENT_CLOCK_SKEW_MS = 2 * 60_000;

// In-memory fallback for Node/Docker local dev & unit tests without KV binding
let memoryProfile: SyncedUserProfile | null = null;

function parseMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function maxIso(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return parseMs(a) >= parseMs(b) ? a : b;
}

function mergeDeletionMap(
  a?: Record<string, string>,
  b?: Record<string, string>,
): Record<string, string> | undefined {
  const merged = new Map<string, string>();
  for (const map of [a, b]) {
    if (!map) continue;
    for (const [id, ts] of Object.entries(map)) {
      if (!id || typeof ts !== 'string' || parseMs(ts) <= 0) continue;
      const prev = merged.get(id);
      if (!prev || parseMs(ts) > parseMs(prev)) {
        merged.set(id, ts);
      }
    }
  }
  if (merged.size === 0) return undefined;
  const sorted = Array.from(merged.entries())
    .sort((x, y) => parseMs(y[1]) - parseMs(x[1]))
    .slice(0, MAX_TOMBSTONES_PER_COLLECTION);
  return Object.fromEntries(sorted);
}

export function mergeProfileDeletions(
  a?: ProfileDeletions,
  b?: ProfileDeletions,
): ProfileDeletions | undefined {
  const favorites = mergeDeletionMap(a?.favorites, b?.favorites);
  const recentPlaces = mergeDeletionMap(a?.recentPlaces, b?.recentPlaces);
  const recentClearedAt = maxIso(a?.recentClearedAt, b?.recentClearedAt);
  const savedPlans = mergeDeletionMap(a?.savedPlans, b?.savedPlans);
  const stationNotes = mergeDeletionMap(a?.stationNotes, b?.stationNotes);
  const calibrationHistory = mergeDeletionMap(a?.calibrationHistory, b?.calibrationHistory);

  if (
    !favorites &&
    !recentPlaces &&
    !recentClearedAt &&
    !savedPlans &&
    !stationNotes &&
    !calibrationHistory
  ) {
    return undefined;
  }

  return {
    ...(favorites ? { favorites } : {}),
    ...(recentPlaces ? { recentPlaces } : {}),
    ...(recentClearedAt ? { recentClearedAt } : {}),
    ...(savedPlans ? { savedPlans } : {}),
    ...(stationNotes ? { stationNotes } : {}),
    ...(calibrationHistory ? { calibrationHistory } : {}),
  };
}

function isDeleted(itemTsMs: number, tombstoneIso?: string, clearedAtIso?: string): boolean {
  const tombMs = Math.max(parseMs(tombstoneIso), parseMs(clearedAtIso));
  return tombMs > 0 && tombMs >= itemTsMs;
}

function mergeCollectionWithTombstones<T>(params: {
  incoming: T[];
  existing: T[];
  getKey: (item: T) => string;
  getTimestampMs: (item: T) => number;
  incomingIsNewer: boolean;
  tombstones?: Record<string, string>;
  clearedAtIso?: string;
  sortDesc?: boolean;
  limit: number;
}): T[] {
  const {
    incoming,
    existing,
    getKey,
    getTimestampMs,
    incomingIsNewer,
    tombstones,
    clearedAtIso,
    sortDesc = false,
    limit,
  } = params;

  const byKey = new Map<string, { item: T; ts: number; order: number }>();
  let order = 0;

  // Seed order with newer device first so ties preserve expected display order
  const first = incomingIsNewer ? incoming : existing;
  const second = incomingIsNewer ? existing : incoming;

  for (const item of first) {
    const key = getKey(item);
    if (!key) continue;
    const ts = getTimestampMs(item);
    if (isDeleted(ts, tombstones?.[key], clearedAtIso)) continue;
    if (!byKey.has(key)) {
      byKey.set(key, { item, ts, order: order++ });
    }
  }

  for (const item of second) {
    const key = getKey(item);
    if (!key) continue;
    const ts = getTimestampMs(item);
    if (isDeleted(ts, tombstones?.[key], clearedAtIso)) continue;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { item, ts, order: order++ });
    } else if (ts > prev.ts) {
      byKey.set(key, { item, ts, order: prev.order });
    }
  }

  const values = Array.from(byKey.values());
  if (sortDesc) {
    values.sort((a, b) => b.ts - a.ts || a.order - b.order);
  } else {
    values.sort((a, b) => a.order - b.order);
  }

  return values.slice(0, limit).map((v) => v.item);
}

/**
 * Infers tombstones when a strictly newer legacy client (without an explicit `deleted` map)
 * omits entries that existed in an older stored profile.
 */
function inferLegacyDeletions(
  incoming: SyncedUserProfile,
  existing: SyncedUserProfile,
  incomingMs: number,
  deletedAtIso: string,
): ProfileDeletions {
  const inferred: ProfileDeletions = {};

  const inferFor = <T>(
    existingItems: T[],
    incomingItems: T[],
    getKey: (item: T) => string,
    getTs: (item: T) => number,
  ): Record<string, string> | undefined => {
    const incomingKeys = new Set(incomingItems.map(getKey).filter(Boolean));
    const map: Record<string, string> = {};
    for (const item of existingItems) {
      const key = getKey(item);
      if (!key || incomingKeys.has(key)) continue;
      if (getTs(item) <= incomingMs) {
        map[key] = deletedAtIso;
      }
    }
    return Object.keys(map).length > 0 ? map : undefined;
  };

  inferred.favorites = inferFor(
    existing.favorites ?? [],
    incoming.favorites ?? [],
    (x) => x.id,
    (x) => parseMs(x.updatedAt),
  );
  inferred.recentPlaces = inferFor(
    existing.recentPlaces ?? [],
    incoming.recentPlaces ?? [],
    (x) => x.id,
    (x) => parseMs(x.usedAt),
  );
  if ((existing.recentPlaces?.length ?? 0) > 0 && (incoming.recentPlaces?.length ?? 0) === 0) {
    inferred.recentClearedAt = deletedAtIso;
  }
  inferred.savedPlans = inferFor(
    existing.savedPlans ?? [],
    incoming.savedPlans ?? [],
    (x) => x.id,
    (x) => parseMs(x.savedAt),
  );
  inferred.stationNotes = inferFor(
    existing.stationNotes ?? [],
    incoming.stationNotes ?? [],
    (x) => x.stationId,
    (x) => parseMs(x.updatedAt),
  );
  inferred.calibrationHistory = inferFor(
    existing.calibrationHistory ?? [],
    incoming.calibrationHistory ?? [],
    (x) => x.id,
    (x) => parseMs(x.date),
  );

  return inferred;
}

/**
 * Conflict-safe profile merge when two devices (PC + mobile) sync concurrently.
 * Uses per-item timestamps and explicit deletion tombstones so deletions stay deleted
 * across reloads and delayed uploads from older devices while preserving independent additions.
 */
export function mergeProfiles(
  incomingRaw: SyncedUserProfile,
  existing: SyncedUserProfile | null,
  nowMs: number = Date.now(),
): SyncedUserProfile {
  // Timestamps come from client clocks. One device running ahead must not make its
  // profile "newer" than every later upload, so anything in the future is clamped.
  const latestAllowedMs = nowMs + MAX_CLIENT_CLOCK_SKEW_MS;
  const clampedIncomingMs = Math.min(parseMs(incomingRaw.updatedAt) || nowMs, latestAllowedMs);
  const { baseRevision, ...incomingRest } = incomingRaw;
  const incoming: SyncedUserProfile = {
    ...incomingRest,
    updatedAt: new Date(clampedIncomingMs).toISOString(),
  };
  const revision = (existing?.revision ?? 0) + 1;
  const merged = mergeProfilesByTime(incoming, existing, baseRevision, nowMs, latestAllowedMs);
  return { ...merged, revision };
}

function mergeProfilesByTime(
  incoming: SyncedUserProfile,
  existing: SyncedUserProfile | null,
  baseRevision: number | undefined,
  nowMs: number,
  latestAllowedMs: number,
): SyncedUserProfile {
  const incomingMs = parseMs(incoming.updatedAt);
  const incomingIso = incoming.updatedAt;

  if (!existing) {
    const cleanDeleted = mergeProfileDeletions(incoming.deleted, undefined);
    return {
      ...incoming,
      favorites: mergeCollectionWithTombstones<SavedPlace>({
        incoming: incoming.favorites ?? [],
        existing: [],
        getKey: (x) => x.id,
        getTimestampMs: (x) => parseMs(x.updatedAt),
        incomingIsNewer: true,
        tombstones: cleanDeleted?.favorites,
        limit: 50,
      }),
      recentPlaces: mergeCollectionWithTombstones<RecentPlace>({
        incoming: incoming.recentPlaces ?? [],
        existing: [],
        getKey: (x) => x.id,
        getTimestampMs: (x) => parseMs(x.usedAt),
        incomingIsNewer: true,
        tombstones: cleanDeleted?.recentPlaces,
        clearedAtIso: cleanDeleted?.recentClearedAt,
        sortDesc: true,
        limit: 12,
      }),
      savedPlans: mergeCollectionWithTombstones<SavedRoutePlan>({
        incoming: incoming.savedPlans ?? [],
        existing: [],
        getKey: (x) => x.id,
        getTimestampMs: (x) => parseMs(x.savedAt),
        incomingIsNewer: true,
        tombstones: cleanDeleted?.savedPlans,
        sortDesc: true,
        limit: 40,
      }),
      calibrationHistory: mergeCollectionWithTombstones<CalibrationEntry>({
        incoming: incoming.calibrationHistory ?? [],
        existing: [],
        getKey: (x) => x.id,
        getTimestampMs: (x) => parseMs(x.date),
        incomingIsNewer: true,
        tombstones: cleanDeleted?.calibrationHistory,
        sortDesc: true,
        limit: 30,
      }),
      drivenSegments: mergeSegments([], incoming.drivenSegments ?? []),
      stationNotes: mergeCollectionWithTombstones<StationNote>({
        incoming: incoming.stationNotes ?? [],
        existing: [],
        getKey: (x) => x.stationId,
        getTimestampMs: (x) => parseMs(x.updatedAt),
        incomingIsNewer: true,
        tombstones: cleanDeleted?.stationNotes,
        limit: 100,
      }),
      ...(cleanDeleted ? { deleted: cleanDeleted } : { deleted: undefined }),
      updatedAt: incomingIso,
    };
  }

  // Heals profiles stored before clamping existed: a future timestamp counts as "now",
  // so current uploads win again while genuinely stale uploads still lose.
  const storedMs = parseMs(existing.updatedAt);
  const existingMs = storedMs > latestAllowedMs ? nowMs : storedMs;
  // An edit made on top of the latest stored revision wins regardless of clocks.
  // Without a matching revision (concurrent edits, legacy clients) the newer timestamp wins.
  const basedOnLatest =
    typeof baseRevision === 'number' &&
    typeof existing.revision === 'number' &&
    baseRevision >= existing.revision;
  const incomingIsNewer = basedOnLatest || incomingMs >= existingMs;

  let mergedDeleted = mergeProfileDeletions(incoming.deleted, existing.deleted);
  if (incomingMs > existingMs && incoming.deleted === undefined) {
    const inferred = inferLegacyDeletions(incoming, existing, incomingMs, incomingIso);
    mergedDeleted = mergeProfileDeletions(mergedDeleted, inferred);
  }

  return {
    vehicles: incomingIsNewer ? incoming.vehicles : existing.vehicles,
    activeVehicleId: incomingIsNewer ? incoming.activeVehicleId : existing.activeVehicleId,
    options: incomingIsNewer ? incoming.options : existing.options,
    homePlace: incomingIsNewer ? incoming.homePlace : existing.homePlace,
    workPlace: incomingIsNewer ? incoming.workPlace : existing.workPlace,
    favorites: mergeCollectionWithTombstones<SavedPlace>({
      incoming: incoming.favorites ?? [],
      existing: existing.favorites ?? [],
      getKey: (x) => x.id,
      getTimestampMs: (x) => parseMs(x.updatedAt),
      incomingIsNewer,
      tombstones: mergedDeleted?.favorites,
      limit: 50,
    }),
    recentPlaces: mergeCollectionWithTombstones<RecentPlace>({
      incoming: incoming.recentPlaces ?? [],
      existing: existing.recentPlaces ?? [],
      getKey: (x) => x.id,
      getTimestampMs: (x) => parseMs(x.usedAt),
      incomingIsNewer,
      tombstones: mergedDeleted?.recentPlaces,
      clearedAtIso: mergedDeleted?.recentClearedAt,
      sortDesc: true,
      limit: 12,
    }),
    savedPlans: mergeCollectionWithTombstones<SavedRoutePlan>({
      incoming: incoming.savedPlans ?? [],
      existing: existing.savedPlans ?? [],
      getKey: (x) => x.id,
      getTimestampMs: (x) => parseMs(x.savedAt),
      incomingIsNewer,
      tombstones: mergedDeleted?.savedPlans,
      sortDesc: true,
      limit: 40,
    }),
    calibrationHistory: mergeCollectionWithTombstones<CalibrationEntry>({
      incoming: incoming.calibrationHistory ?? [],
      existing: existing.calibrationHistory ?? [],
      getKey: (x) => x.id,
      getTimestampMs: (x) => parseMs(x.date),
      incomingIsNewer,
      tombstones: mergedDeleted?.calibrationHistory,
      sortDesc: true,
      limit: 30,
    }),
    // Learning data is append-only: every device's segments are kept (union by id).
    drivenSegments: mergeSegments(existing.drivenSegments ?? [], incoming.drivenSegments ?? []),
    stationNotes: mergeCollectionWithTombstones<StationNote>({
      incoming: incoming.stationNotes ?? [],
      existing: existing.stationNotes ?? [],
      getKey: (x) => x.stationId,
      getTimestampMs: (x) => parseMs(x.updatedAt),
      incomingIsNewer,
      tombstones: mergedDeleted?.stationNotes,
      limit: 100,
    }),
    ...(mergedDeleted ? { deleted: mergedDeleted } : {}),
    updatedAt: new Date(Math.max(incomingMs, existingMs)).toISOString(),
  };
}

/**
 * Raised when the stored profile cannot be read or parsed. Callers must not
 * treat this as "no profile yet": merging against an empty profile and writing
 * the result back would wipe stored items and their tombstones.
 */
export class ProfileReadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ProfileReadError';
  }
}

export async function getSyncedProfile(kv?: TelemetryKVLike): Promise<SyncedUserProfile | null> {
  if (!kv) return memoryProfile;
  let raw: string | null;
  try {
    raw = await kv.get(PROFILE_KV_KEY);
  } catch (err) {
    throw new ProfileReadError('KV read failed', { cause: err });
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SyncedUserProfile;
  } catch (err) {
    throw new ProfileReadError('Stored profile is not valid JSON', { cause: err });
  }
}

export interface SaveProfileResult {
  savedAt: string;
  kvEnabled: boolean;
  persistedToKv: boolean;
  kvError?: string;
  profile: SyncedUserProfile;
}

export async function saveSyncedProfile(
  profile: SyncedUserProfile,
  kv?: TelemetryKVLike,
): Promise<SaveProfileResult> {
  const kvEnabled = Boolean(kv);
  // Throws ProfileReadError: never merge against a profile we failed to read.
  const existing = await getSyncedProfile(kv);
  const merged = mergeProfiles(profile, existing);
  if (!kvEnabled) {
    memoryProfile = merged;
    return { savedAt: merged.updatedAt, kvEnabled: false, persistedToKv: false, profile: merged };
  }

  try {
    await kv!.put(PROFILE_KV_KEY, JSON.stringify(merged));
    return { savedAt: merged.updatedAt, kvEnabled: true, persistedToKv: true, profile: merged };
  } catch (err) {
    return {
      savedAt: merged.updatedAt,
      kvEnabled: true,
      persistedToKv: false,
      kvError: err instanceof Error ? err.message : 'KV write failed',
      profile: merged,
    };
  }
}
