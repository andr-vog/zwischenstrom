import type { TripLog } from '../../shared/tripLog.js';
import type { TelemetryKVLike } from './liveSoc.js';

const KEY_PREFIX = 'trip_log_v1:';
/** Raw recordings are kept two years; the learned segments live in the profile. */
const TTL_SECONDS = 2 * 365 * 24 * 3600;
const MEMORY_LIMIT = 20;

const memory = new Map<string, TripLog>();

export async function saveTripLog(
  log: TripLog,
  kv?: TelemetryKVLike,
): Promise<{ persistedToKv: boolean }> {
  if (kv) {
    await kv.put(KEY_PREFIX + log.id, JSON.stringify(log), { expirationTtl: TTL_SECONDS });
    return { persistedToKv: true };
  }
  memory.delete(log.id);
  memory.set(log.id, log);
  while (memory.size > MEMORY_LIMIT) memory.delete(memory.keys().next().value!);
  return { persistedToKv: false };
}

export async function getTripLog(id: string, kv?: TelemetryKVLike): Promise<TripLog | null> {
  if (!kv) return memory.get(id) ?? null;
  const raw = await kv.get(KEY_PREFIX + id);
  return raw ? (JSON.parse(raw) as TripLog) : null;
}
