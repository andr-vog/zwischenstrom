import { addHistorySample, emptyHistory } from '../../shared/chargerHistory.js';
import type { ChargerAvailability, ChargerHistory, StationNote } from '../../shared/types.js';
import { errorName, logEvent } from '../lib/log.js';
import type { TelemetryKVLike } from './liveSoc.js';
import { loadLiveStatus, type LiveStation } from './liveStatus.js';
import { getSyncedProfile } from './profileSync.js';

export const CHARGER_HISTORY_KEY = 'charger_history_v1';
const INTERVAL_MS = 15 * 60_000;
const MAX_FAVOURITES = 30;
const MAX_REPORT_AGE_MS = 24 * 3_600_000;
/** A charger that is no longer a favourite keeps its history this long. */
const KEEP_REMOVED_MS = 30 * 24 * 3_600_000;

type Favourite = Pick<
  StationNote,
  'stationId' | 'name' | 'rating' | 'lat' | 'lng' | 'networkId' | 'operator'
>;

export async function readChargerHistory(
  kv?: TelemetryKVLike,
): Promise<Record<string, ChargerHistory>> {
  const raw = await kv?.get(CHARGER_HISTORY_KEY);
  return raw ? (JSON.parse(raw) as Record<string, ChargerHistory>) : {};
}

/** Stores one status report for every favourite charger. */
export async function collectChargerHistory({
  kv,
  loadFavourites = async () => (await getSyncedProfile(kv))?.stationNotes ?? [],
  loadStatus = loadLiveStatus,
  now = Date.now(),
}: {
  kv: TelemetryKVLike;
  loadFavourites?: () => Promise<Favourite[]>;
  loadStatus?: (station: LiveStation) => Promise<ChargerAvailability | undefined>;
  now?: number;
}): Promise<void> {
  const favourites = (await loadFavourites())
    .filter((f) => f.rating === 'favorite')
    .slice(0, MAX_FAVOURITES);
  const history = await readChargerHistory(kv);
  let changed = false;

  for (const f of favourites) {
    if (typeof f.lat !== 'number' || typeof f.lng !== 'number') continue;
    const status = await loadStatus({
      id: f.stationId,
      name: f.name,
      operator: f.operator ?? f.name,
      networkId: f.networkId ?? null,
      lat: f.lat,
      lng: f.lng,
    });
    const at = Date.parse(status?.updatedAt ?? '');
    if (!status || !(now - at <= MAX_REPORT_AGE_MS)) continue;
    const before =
      history[f.stationId] ??
      emptyHistory(
        { stationId: f.stationId, name: f.name, lat: f.lat, lng: f.lng },
        new Date(now).toISOString(),
      );
    const after = addHistorySample(before, status);
    if (after !== before) {
      history[f.stationId] = after;
      changed = true;
    }
  }

  const current = new Set(favourites.map((f) => f.stationId));
  for (const [id, entry] of Object.entries(history)) {
    if (!current.has(id) && now - Date.parse(entry.lastDataAt ?? entry.since) > KEEP_REMOVED_MS) {
      delete history[id];
      changed = true;
    }
  }
  if (changed) await kv.put(CHARGER_HISTORY_KEY, JSON.stringify(history));
}

/** Runs in the self-hosted server only; Cloudflare Workers have no background timer. */
export function startChargerHistory(kv: TelemetryKVLike): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await collectChargerHistory({ kv });
    } catch (err) {
      logEvent('warn', 'charger_history_failed', { error: errorName(err) });
    } finally {
      running = false;
    }
  };
  setTimeout(run, 30_000).unref();
  setInterval(run, INTERVAL_MS).unref();
}
