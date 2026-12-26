/**
 * Daily limit for Google requests. Google bills beyond 5,000 route requests a month, and
 * 150 a day stay below that even in a month of 31 days.
 */
import type { TelemetryKVLike } from './liveSoc.js';

export const DEFAULT_DAILY_LIMIT = 150;

const memory = new Map<string, number>();
let chain: Promise<unknown> = Promise.resolve();

export function takeGoogleRequest(
  kv: TelemetryKVLike | undefined,
  limit: number,
  now = new Date(),
): Promise<boolean> {
  const key = `google-routes:${now.toISOString().slice(0, 10)}`;
  const next = chain.then(async () => {
    const stored = Number(await kv?.get(key).catch(() => null)) || 0;
    const used = Math.max(stored, memory.get(key) ?? 0);
    if (used >= limit) return false;
    memory.set(key, used + 1);
    await kv?.put(key, String(used + 1), { expirationTtl: 3 * 86_400 }).catch(() => undefined);
    return true;
  });
  chain = next.catch(() => undefined);
  return next;
}
