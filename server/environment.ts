import { type TelemetryKVLike } from './services/liveSoc.js';
import { type Updater } from './services/updater.js';
export interface AppEnv {
  TOMTOM_API_KEY?: string;
  /** Google Routes API: route, travel time and traffic. TomTom and OSRM stand in without it. */
  GOOGLE_MAPS_API_KEY?: string;
  /** Most Google requests per day, so that the free monthly amount is not exceeded. */
  GOOGLE_ROUTES_DAILY_LIMIT?: string;
  ECONTROL_API_KEY?: string;
  ECONTROL_REFERER?: string;
  OCM_API_KEY?: string;
  HA_URL?: string;
  HA_TOKEN?: string;
  HA_SOC_ENTITY?: string;
  EVCC_URL?: string;
  WEBHOOK_SECRET?: string;
  /** When set, every /api route except health and the webhook requires `Authorization: Bearer`. */
  API_TOKEN?: string;
  /** Comma-separated origins that may call the API cross-origin. Empty = same origin only. */
  ALLOWED_ORIGINS?: string;
  /** Allow live-SoC requests to client-supplied EVCC/Home Assistant URLs (SSRF risk). */
  ALLOW_CLIENT_TELEMETRY_URLS?: string;
  TELEMETRY_KV?: TelemetryKVLike;
  /** Commit this server was built from. */
  APP_VERSION?: string;
  /** Only on a server with a data folder. */
  UPDATER?: Updater;
}
