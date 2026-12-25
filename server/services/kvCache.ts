import type { TelemetryKVLike } from './liveSoc.js';
import { errorName, logEvent } from '../lib/log.js';

interface MemoryCacheEntry {
  value: string;
  expiresAt: number;
}

const memoryCache = new Map<string, MemoryCacheEntry>();
const MAX_MEMORY_ENTRIES = 120;

export async function getCachedJson<T>(key: string, kv?: TelemetryKVLike): Promise<T | null> {
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem) {
    if (mem.expiresAt > now) {
      try {
        const parsed = JSON.parse(mem.value) as T;
        // Re-insert so eviction drops the least recently used entry, not the oldest one.
        memoryCache.delete(key);
        memoryCache.set(key, mem);
        return parsed;
      } catch {
        memoryCache.delete(key);
      }
    } else {
      memoryCache.delete(key);
    }
  }

  if (kv) {
    try {
      const raw = await kv.get(`cache:${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as T;
        memoryCache.set(key, { value: raw, expiresAt: now + 60_000 });
        return parsed;
      }
    } catch (err) {
      // A cache miss is fine, but a failing KV should be visible.
      logEvent('warn', 'kv_cache_read_failed', { error: errorName(err) });
    }
  }
  return null;
}

export async function setCachedJson<T>(
  key: string,
  value: T,
  ttlSeconds: number,
  kv?: TelemetryKVLike,
): Promise<void> {
  const serialized = JSON.stringify(value);
  memoryCache.delete(key);
  if (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey) memoryCache.delete(firstKey);
  }
  memoryCache.set(key, {
    value: serialized,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });

  if (kv) {
    try {
      await kv.put(`cache:${key}`, serialized, {
        expirationTtl: Math.max(60, ttlSeconds),
      });
    } catch (err) {
      logEvent('warn', 'kv_cache_write_failed', { error: errorName(err) });
    }
  }
}

export function buildCorridorCacheKey(
  prefix: string,
  points: Array<{
    lat: number;
    lng: number;
    speedKmh?: number;
    avgSpeedKmh?: number;
    distanceKm?: number;
  }>,
  extra = '',
): string {
  // The cache stores projected distances and weather samples, not just endpoint data.
  let hash = 2166136261;
  for (const p of points) {
    const value = [p.lat, p.lng, p.distanceKm, p.speedKmh, p.avgSpeedKmh].join(',') + '|';
    for (let i = 0; i < value.length; i++) {
      hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
    }
  }
  return prefix + ':v3:' + points.length + ':' + (hash >>> 0).toString(36) + ':' + extra;
}
