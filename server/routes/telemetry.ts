import { Hono } from 'hono';
import type { LiveSocConfig } from '../../shared/types.js';
import {
  fetchEvccSoc,
  fetchHomeAssistantSoc,
  getLatestWebhookTelemetry,
  LiveSocError,
  saveWebhookTelemetry,
} from '../services/liveSoc.js';
import type { AppEnv } from '../environment.js';
import { hasValidApiToken, safeEqual } from '../middleware/security.js';
import { errorName, logEvent } from '../lib/log.js';
function normalizeBaseUrl(url: string | undefined): string {
  return (url ?? '').trim().replace(/\/+$/, '');
}

/**
 * Picks Home Assistant URL + token for a live-SoC request.
 * The server-side HA_TOKEN is only ever sent to the server-side HA_URL; a client-supplied
 * URL must come with a client-supplied token, otherwise the server token could be exfiltrated.
 * Returns null when a foreign URL is requested without its own token.
 */
export function resolveHomeAssistantCredentials(
  cfg: Pick<LiveSocConfig, 'haUrl' | 'haToken'>,
  env: Pick<AppEnv, 'HA_URL' | 'HA_TOKEN'>,
): { url: string; token: string } | null {
  const clientUrl = normalizeBaseUrl(cfg.haUrl);
  const clientToken = (cfg.haToken ?? '').trim();
  const serverUrl = normalizeBaseUrl(env.HA_URL);
  const serverToken = (env.HA_TOKEN ?? '').trim();

  if (clientToken) {
    return { url: clientUrl || serverUrl, token: clientToken };
  }
  if (!clientUrl || clientUrl === serverUrl) {
    return { url: serverUrl, token: serverToken };
  }
  return null;
}
function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * The server fetches live-SoC sources on the caller's behalf, so a free-form URL would let
 * anyone probe the server's network (SSRF). Client URLs are only used when they match the
 * server-configured target or the operator opted in; the API token alone is not enough.
 */
export function clientTelemetryUrlAllowed(
  clientUrl: string,
  serverUrl: string | undefined,
  opts: { allowClientUrls: boolean },
): boolean {
  const target = normalizeBaseUrl(clientUrl);
  if (!target) return true;
  if (!isHttpUrl(target)) return false;
  if (target === normalizeBaseUrl(serverUrl)) return true;
  return opts.allowClientUrls;
}

/** Time given by the sender; the time of receipt if it is missing, invalid or in the future. */
function readingTime(sent: unknown): string {
  const now = Date.now();
  const time = typeof sent === 'string' ? Date.parse(sent) : NaN;
  return new Date(time <= now ? time : now).toISOString();
}

const CLIENT_URL_REJECTED =
  'Diese URL ist auf dem Server nicht freigegeben. HA_URL/EVCC_URL setzen oder ALLOW_CLIENT_TELEMETRY_URLS=true.';

export function registerTelemetry(app: Hono, getEnv: () => AppEnv) {
  app.post('/api/live-soc/fetch', async (c) => {
    try {
      const cfg = (await c.req.json()) as LiveSocConfig;
      const env = getEnv();
      const urlPolicy = {
        allowClientUrls: env.ALLOW_CLIENT_TELEMETRY_URLS === 'true',
      };

      if (cfg.provider === 'homeassistant') {
        const ha = resolveHomeAssistantCredentials(cfg, env);
        if (!ha) {
          return c.json(
            {
              ok: false,
              error:
                'Für eine eigene Home-Assistant-URL muss auch ein eigener Token angegeben werden.',
            },
            400,
          );
        }
        if (!clientTelemetryUrlAllowed(ha.url, env.HA_URL, urlPolicy)) {
          return c.json({ ok: false, error: CLIENT_URL_REJECTED }, 403);
        }
        const reading = await fetchHomeAssistantSoc({
          haUrl: ha.url,
          haToken: ha.token,
          haSocEntity: cfg.haSocEntity || env.HA_SOC_ENTITY || '',
          haChargingEntity: cfg.haChargingEntity,
          haLocationEntity: cfg.haLocationEntity,
        });
        return c.json({ ok: true, reading });
      }

      if (cfg.provider === 'evcc') {
        const evccUrl = normalizeBaseUrl(cfg.evccUrl) || normalizeBaseUrl(env.EVCC_URL);
        if (!clientTelemetryUrlAllowed(evccUrl, env.EVCC_URL, urlPolicy)) {
          return c.json({ ok: false, error: CLIENT_URL_REJECTED }, 403);
        }
        const reading = await fetchEvccSoc(evccUrl, cfg.evccVehicleName);
        return c.json({ ok: true, reading });
      }

      if (cfg.provider === 'webhook') {
        const latest = await getLatestWebhookTelemetry(env.TELEMETRY_KV);
        if (!latest) {
          return c.json({
            ok: false,
            error: 'Noch keine Webhook-/OBD2-Daten empfangen.',
          });
        }
        return c.json({ ok: true, reading: latest });
      }

      return c.json({ ok: false, error: 'Kein Live-SoC Anbieter konfiguriert.' }, 400);
    } catch (err) {
      // Network errors (ECONNREFUSED, DNS, TLS) would reveal internal topology: keep them generic.
      const known = err instanceof LiveSocError;
      logEvent('warn', 'live_soc_failed', { error: errorName(err) });
      return c.json(
        {
          ok: false,
          error: known ? err.message : 'Live-SoC-Quelle nicht erreichbar.',
        },
        502,
      );
    }
  });

  // Generic telemetry push endpoint for iOS Shortcuts, Tasker, Android Auto, or OBD2
  app.post('/api/telemetry/push', async (c) => {
    const env = getEnv();
    const expectedSecret = (env.WEBHOOK_SECRET ?? '').trim();
    if (expectedSecret || env.API_TOKEN) {
      // Header only: query strings end up in access logs and browser history.
      const provided = c.req.header('x-webhook-secret') ?? '';
      const secretOk = Boolean(expectedSecret) && safeEqual(provided, expectedSecret);
      if (!secretOk && !hasValidApiToken(c, env)) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      soc?: number;
      socPct?: number;
      SOC?: number;
      isCharging?: unknown;
      charging?: unknown;
      batteryTempC?: number;
      batt_temp?: number;
      hv_temp?: number;
      HV_BATT_TEMP?: number;
      chargingPowerKw?: number;
      power_kw?: number;
      ambientTempC?: number;
      odometerKm?: number;
      speedKmh?: number;
      lat?: number;
      lng?: number;
      lon?: number;
      rangeKm?: unknown;
      source?: unknown;
      updatedAt?: string;
    };

    const rawSoc = body.socPct ?? body.soc ?? body.SOC;
    if (typeof rawSoc !== 'number' || !Number.isFinite(rawSoc)) {
      return c.json({ error: 'Feld "soc" oder "socPct" (0-100) erforderlich.' }, 400);
    }

    const rawBattTemp = body.batteryTempC ?? body.batt_temp ?? body.hv_temp ?? body.HV_BATT_TEMP;
    const rawPowerKw = body.chargingPowerKw ?? body.power_kw;
    const rawCharging = body.isCharging ?? body.charging;

    const reading = {
      socPct: Math.max(0, Math.min(100, Math.round(rawSoc))),
      isCharging: typeof rawCharging === 'boolean' ? rawCharging : undefined,
      rangeKm:
        typeof body.rangeKm === 'number' && Number.isFinite(body.rangeKm)
          ? body.rangeKm
          : undefined,
      batteryTempC:
        typeof rawBattTemp === 'number' && Number.isFinite(rawBattTemp)
          ? Number(rawBattTemp.toFixed(1))
          : undefined,
      chargingPowerKw:
        typeof rawPowerKw === 'number' && Number.isFinite(rawPowerKw)
          ? Number(rawPowerKw.toFixed(1))
          : undefined,
      ambientTempC:
        typeof body.ambientTempC === 'number' && Number.isFinite(body.ambientTempC)
          ? Number(body.ambientTempC.toFixed(1))
          : undefined,
      odometerKm:
        typeof body.odometerKm === 'number' && Number.isFinite(body.odometerKm)
          ? Math.round(body.odometerKm)
          : undefined,
      speedKmh:
        typeof body.speedKmh === 'number' && Number.isFinite(body.speedKmh)
          ? Math.round(body.speedKmh)
          : undefined,
      lat: typeof body.lat === 'number' ? body.lat : undefined,
      lng:
        typeof body.lng === 'number'
          ? body.lng
          : typeof body.lon === 'number'
            ? body.lon
            : undefined,
      updatedAt: readingTime(body.updatedAt),
      source:
        (typeof body.source === 'string' && body.source.slice(0, 60)) || 'Webhook / WiCAN OBD2',
    };

    await saveWebhookTelemetry(reading, env.TELEMETRY_KV);
    return c.json({ ok: true, reading, persistedToKv: Boolean(env.TELEMETRY_KV) });
  });

  app.get('/api/telemetry/latest', async (c) => {
    const env = getEnv();
    return c.json({ reading: await getLatestWebhookTelemetry(env.TELEMETRY_KV) });
  });
}
