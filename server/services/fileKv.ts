import fs from 'node:fs/promises';
import path from 'node:path';
import type { TelemetryKVLike } from './liveSoc.js';

interface StoredEntry {
  value: string;
  expiresAtMs?: number;
}

type StoreShape = Record<string, StoredEntry>;

/**
 * Lightweight, zero-dependency file-backed KV store for Node/Docker/Synology self-hosting.
 * Implements the exact same `TelemetryKVLike` interface as Cloudflare Workers KV so profiles,
 * calibration history, trip logs, active routes, and telemetry survive container restarts.
 */
export function createFileKv(dataDir: string): TelemetryKVLike {
  const filePath = path.join(dataDir, 'ortinga-kv.json');
  let cache: StoreShape | null = null;
  let writeChain: Promise<void> = Promise.resolve();

  async function load(): Promise<StoreShape> {
    if (cache) return cache;
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as unknown;
      cache = parsed && typeof parsed === 'object' ? (parsed as StoreShape) : {};
    } catch {
      cache = {};
    }
    return cache;
  }

  async function flush(store: StoreShape): Promise<void> {
    await fs.mkdir(dataDir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(store, null, 2), 'utf-8');
    await fs.rename(tmpPath, filePath);
  }

  return {
    async get(key: string): Promise<string | null> {
      const store = await load();
      const entry = store[key];
      if (!entry) return null;
      if (typeof entry.expiresAtMs === 'number' && Date.now() >= entry.expiresAtMs) {
        delete store[key];
        return null;
      }
      return entry.value;
    },

    async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
      const run = async () => {
        const store = await load();
        const ttlSec = options?.expirationTtl;
        store[key] = {
          value,
          ...(typeof ttlSec === 'number' && Number.isFinite(ttlSec) && ttlSec > 0
            ? { expiresAtMs: Date.now() + ttlSec * 1000 }
            : {}),
        };
        await flush(store);
      };
      writeChain = writeChain.then(run, run);
      return writeChain;
    },
  };
}
