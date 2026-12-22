import type { Context, MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import type { AppEnv } from '../environment.js';

/** Constant-time string comparison that works in Workers and Node without node:crypto. */
export function safeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function bearerToken(c: Context): string {
  const header = c.req.header('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : '';
}

export function hasValidApiToken(c: Context, env: AppEnv): boolean {
  const expected = (env.API_TOKEN ?? '').trim();
  return Boolean(expected) && safeEqual(bearerToken(c), expected);
}

/** Paths reachable without the API token. The webhook has its own secret check. */
const PUBLIC_PATHS = new Set(['/api/health', '/api/auth/login', '/api/telemetry/push']);

/**
 * Requires `Authorization: Bearer <API_TOKEN>` on every API route once API_TOKEN is set.
 * Without API_TOKEN the API stays open (LAN / behind Cloudflare Access), as before.
 */
export function requireApiToken(getEnv: () => AppEnv): MiddlewareHandler {
  return async (c, next) => {
    const env = getEnv();
    if (!env.API_TOKEN || c.req.method === 'OPTIONS' || PUBLIC_PATHS.has(c.req.path)) {
      return next();
    }
    if (!hasValidApiToken(c, env)) {
      return c.json({ ok: false, error: 'Zugangstoken fehlt oder ist ungültig.' }, 401);
    }
    return next();
  };
}

export function parseAllowedOrigins(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/**
 * CORS only for explicitly allowed origins. The web app is served from the same origin
 * and the Android client is not a browser, so neither needs CORS headers.
 */
export function corsForAllowedOrigins(getEnv: () => AppEnv): MiddlewareHandler {
  return (c, next) => {
    const allowed = parseAllowedOrigins(getEnv().ALLOWED_ORIGINS);
    if (allowed.length === 0) return next();
    return cors({
      origin: (origin) => (allowed.includes('*') || allowed.includes(origin) ? origin : null),
      allowHeaders: ['Content-Type', 'Authorization', 'X-Webhook-Secret'],
      allowMethods: ['GET', 'POST', 'PUT', 'OPTIONS'],
      maxAge: 600,
    })(c, next);
  };
}
