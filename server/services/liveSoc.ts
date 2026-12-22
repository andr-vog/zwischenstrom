import type { LiveSocConfig, LiveSocReading } from '../../shared/types.js';
import { providerFetch } from '../lib/http.js';

export interface TelemetryKVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

const TELEMETRY_KV_KEY = 'latest_vehicle_telemetry_v1';

// In-memory fallback for Node/Portainer and unit tests; Cloudflare Workers uses TELEMETRY_KV
let latestWebhookTelemetry: LiveSocReading | null = null;

export async function saveWebhookTelemetry(
  reading: LiveSocReading,
  kv?: TelemetryKVLike,
): Promise<void> {
  latestWebhookTelemetry = reading;
  if (kv) {
    try {
      await kv.put(TELEMETRY_KV_KEY, JSON.stringify(reading), {
        expirationTtl: 60 * 60 * 24 * 7, // keep for 7 days
      });
    } catch {
      // Fall back to in-memory copy if KV temporarily fails
    }
  }
}

export async function getLatestWebhookTelemetry(
  kv?: TelemetryKVLike,
): Promise<LiveSocReading | null> {
  if (kv) {
    try {
      const raw = await kv.get(TELEMETRY_KV_KEY);
      if (raw) {
        return JSON.parse(raw) as LiveSocReading;
      }
    } catch {
      // Ignore KV parse/network error and fall back
    }
  }
  return latestWebhookTelemetry;
}

/** Error whose message is meant for the user (no internal network details). */
export class LiveSocError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LiveSocError';
  }
}

function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  // No redirects: a redirect could bounce the request to a host that was never allowed.
  // No retries: these are LAN targets, a second attempt rarely helps.
  return providerFetch(url, {
    ...init,
    provider: 'live-soc',
    timeoutMs: 8000,
    retries: 0,
    redirect: 'manual',
  });
}

export async function fetchHomeAssistantSoc(
  config: Pick<
    LiveSocConfig,
    'haUrl' | 'haToken' | 'haSocEntity' | 'haChargingEntity' | 'haLocationEntity'
  >,
): Promise<LiveSocReading> {
  const baseUrl = config.haUrl.replace(/\/+$/, '');
  if (!baseUrl || !config.haToken || !config.haSocEntity) {
    throw new LiveSocError('Home Assistant URL, Token und SoC-Entity-ID sind erforderlich.');
  }

  const headers = {
    Authorization: `Bearer ${config.haToken}`,
    'Content-Type': 'application/json',
  };

  const socRes = await fetchWithTimeout(
    `${baseUrl}/api/states/${encodeURIComponent(config.haSocEntity)}`,
    { headers },
  );
  if (!socRes.ok) {
    throw new LiveSocError(`Home Assistant HTTP ${socRes.status} für ${config.haSocEntity}`);
  }
  const socData = (await socRes.json()) as {
    state: string;
    last_updated?: string;
    attributes?: Record<string, unknown>;
  };
  const socPct = Number(socData.state);
  if (!Number.isFinite(socPct)) {
    throw new LiveSocError(`Ungültiger SoC-Wert von Home Assistant: "${socData.state}"`);
  }

  let isCharging: boolean | undefined;
  let lat: number | undefined;
  let lng: number | undefined;

  if (config.haChargingEntity) {
    try {
      const chRes = await fetchWithTimeout(
        `${baseUrl}/api/states/${encodeURIComponent(config.haChargingEntity)}`,
        { headers },
      );
      if (chRes.ok) {
        const chData = (await chRes.json()) as { state: string };
        const s = chData.state.toLowerCase();
        isCharging = s === 'on' || s === 'charging' || s === 'true';
      }
    } catch {
      // Optional
    }
  }

  if (config.haLocationEntity) {
    try {
      const locRes = await fetchWithTimeout(
        `${baseUrl}/api/states/${encodeURIComponent(config.haLocationEntity)}`,
        { headers },
      );
      if (locRes.ok) {
        const locData = (await locRes.json()) as {
          attributes?: { latitude?: number; longitude?: number };
        };
        if (
          typeof locData.attributes?.latitude === 'number' &&
          typeof locData.attributes?.longitude === 'number'
        ) {
          lat = locData.attributes.latitude;
          lng = locData.attributes.longitude;
        }
      }
    } catch {
      // Optional
    }
  }

  return {
    socPct: Math.max(0, Math.min(100, Math.round(socPct))),
    isCharging,
    lat,
    lng,
    updatedAt: socData.last_updated || new Date().toISOString(),
    source: 'Home Assistant',
  };
}

export async function fetchEvccSoc(evccUrl: string, vehicleName?: string): Promise<LiveSocReading> {
  const baseUrl = evccUrl.replace(/\/+$/, '');
  if (!baseUrl) {
    throw new LiveSocError('EVCC URL ist erforderlich.');
  }

  const res = await fetchWithTimeout(`${baseUrl}/api/state`);
  if (!res.ok) {
    throw new LiveSocError(`EVCC HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    result?: {
      loadpoints?: Array<{
        vehicleName?: string;
        vehicleSoc?: number;
        vehicleRange?: number;
        charging?: boolean;
      }>;
    };
    loadpoints?: Array<{
      vehicleName?: string;
      vehicleSoc?: number;
      vehicleRange?: number;
      charging?: boolean;
    }>;
  };

  const loadpoints = data.result?.loadpoints ?? data.loadpoints ?? [];
  const target =
    (vehicleName
      ? loadpoints.find(
          (lp) =>
            lp.vehicleName?.toLowerCase().includes(vehicleName.toLowerCase()) &&
            typeof lp.vehicleSoc === 'number',
        )
      : undefined) ||
    loadpoints.find((lp) => typeof lp.vehicleSoc === 'number' && lp.vehicleSoc > 0);

  if (!target || typeof target.vehicleSoc !== 'number') {
    throw new LiveSocError('Kein Fahrzeug mit SoC in EVCC gefunden.');
  }

  return {
    socPct: Math.max(0, Math.min(100, Math.round(target.vehicleSoc))),
    rangeKm: target.vehicleRange,
    isCharging: Boolean(target.charging),
    updatedAt: new Date().toISOString(),
    source: `EVCC (${target.vehicleName || 'Fahrzeug'})`,
  };
}
