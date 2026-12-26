import { matchNetworkId } from '../../shared/networks.js';
import { haversineDistanceM } from '../../shared/physics.js';
import type { ChargerAvailability, ChargerStation } from '../../shared/types.js';
import { errorName, logEvent } from '../lib/log.js';
import { providerFetch } from '../lib/http.js';

/**
 * Live status of German charging sites from MobiData BW (OCPDB), which bundles the feeds the
 * operators have to publish. No key needed, licence dl-de/by-2-0 (source must be named).
 */
export const OCPDB_URL = 'https://api.mobidata-bw.de/ocpdb/api';
const SEARCH_RADIUS_M = 300;
/** Locations of one operator this close together are one site. */
const SAME_SITE_M = 60;
const STALE_AFTER_MS = 30 * 60_000;
const CACHE_MS = 2 * 60_000;
const SOURCES_CACHE_MS = 60_000;
const TIMEOUT_MS = 6_000;

interface OcpdbEvse {
  evse_id?: string;
  uid?: string;
  status?: string;
  connectors?: Array<{ power_type?: string; max_electric_power?: number }>;
}
export interface OcpdbLocation {
  source?: string;
  name?: string;
  operator?: { name?: string };
  coordinates?: { latitude?: number; longitude?: number };
  charging_pool?: Array<{ evses?: OcpdbEvse[] }>;
}
export type LiveStation = Pick<
  ChargerStation,
  'id' | 'name' | 'operator' | 'networkId' | 'lat' | 'lng'
>;

type StatusKind = 'available' | 'occupied' | 'outOfService' | 'unknown';
const STATUS: Record<string, StatusKind | undefined> = {
  AVAILABLE: 'available',
  CHARGING: 'occupied',
  BLOCKED: 'occupied',
  RESERVED: 'occupied',
  OUTOFORDER: 'outOfService',
  INOPERATIVE: 'outOfService',
  UNKNOWN: 'unknown',
};

function isFast(evse: OcpdbEvse): boolean {
  return (evse.connectors ?? []).some(
    (c) => c.power_type === 'DC' && (c.max_electric_power ?? 0) >= 50_000,
  );
}

function sameOperator(station: LiveStation, location: OcpdbLocation): boolean {
  const label = `${location.operator?.name ?? ''} ${location.name ?? ''}`;
  const network = matchNetworkId(label);
  if (station.networkId || network) return station.networkId === network;
  const a = station.operator.trim().toLowerCase();
  const b = (location.operator?.name ?? '').trim().toLowerCase();
  return a.length > 2 && b.length > 2 && (a.includes(b) || b.includes(a));
}

/** Finds the site of a planned charger and counts its fast charge points by status. */
export function summarizeSite(
  station: LiveStation,
  locations: OcpdbLocation[],
  sourceUpdatedMs: Map<string, number>,
  now = Date.now(),
): ChargerAvailability | undefined {
  const near = locations
    .flatMap((location) => {
      const { latitude: lat, longitude: lng } = location.coordinates ?? {};
      if (typeof lat !== 'number' || typeof lng !== 'number') return [];
      const evses = (location.charging_pool ?? [])
        .flatMap((p) => p.evses ?? [])
        .filter((e) => isFast(e) && STATUS[e.status ?? '']);
      if (!evses.length || !sameOperator(station, location)) return [];
      const point = { lat, lng };
      return [{ location, evses, point, distance: haversineDistanceM(station, point) }];
    })
    .filter((l) => l.distance <= SEARCH_RADIUS_M)
    .sort((a, b) => a.distance - b.distance);
  if (!near.length) return undefined;

  const [nearest] = near;
  const isSite = (l: (typeof near)[number]) =>
    haversineDistanceM(nearest.point, l.point) <= SAME_SITE_M;
  // Service areas often have a site on each side of the motorway. Better none than the wrong one.
  const rival = near.find((l) => !isSite(l));
  if (rival && nearest.distance > 30 && rival.distance < nearest.distance * 1.5) return undefined;

  const seen = new Set<string>();
  const counts = { available: 0, occupied: 0, outOfService: 0, unknown: 0 };
  let updatedMs = Infinity;
  // The best supplied source comes first and wins when two report the same charge point.
  const site = near
    .filter(isSite)
    .map((l) => ({ ...l, updatedMs: sourceUpdatedMs.get(l.location.source ?? '') ?? 0 }))
    .sort((a, b) => b.updatedMs - a.updatedMs);
  for (const part of site) {
    for (const evse of part.evses) {
      const id = (evse.evse_id ?? evse.uid ?? '').replace(/[*\s-]/g, '').toUpperCase();
      if (id && seen.has(id)) continue;
      seen.add(id);
      counts[STATUS[evse.status!]!]++;
      updatedMs = Math.min(updatedMs, part.updatedMs);
    }
  }
  return {
    total: counts.available + counts.occupied + counts.outOfService + counts.unknown,
    ...counts,
    ...(updatedMs > 0 ? { updatedAt: new Date(updatedMs).toISOString() } : {}),
    stale: now - updatedMs > STALE_AFTER_MS,
    source: 'mobidata-bw',
  };
}

const siteCache = new Map<
  string,
  { until: number; value: Promise<ChargerAvailability | undefined> }
>();
let sourcesCache: { until: number; value: Promise<Map<string, number>> } | null = null;

export function resetLiveStatusCache(): void {
  siteCache.clear();
  sourcesCache = null;
}

async function getItems<T>(path: string): Promise<T[]> {
  const res = await providerFetch(`${OCPDB_URL}${path}`, {
    provider: 'mobidata-bw',
    timeoutMs: TIMEOUT_MS,
    retries: 0,
    headers: { 'User-Agent': 'Zwischenstrom/1.0' },
  });
  if (!res.ok) throw new Error(`MobiData BW HTTP ${res.status}`);
  return ((await res.json()) as { items?: T[] }).items ?? [];
}

function loadSourceTimes(): Promise<Map<string, number>> {
  const now = Date.now();
  if (!sourcesCache || sourcesCache.until <= now) {
    const value = getItems<{ uid?: string; realtime_data_updated_at?: string | null }>(
      '/public/v1/sources',
    ).then(
      (sources) =>
        new Map(
          sources.flatMap((s) => {
            const at = Date.parse(s.realtime_data_updated_at ?? '');
            return s.uid && Number.isFinite(at) ? [[s.uid, at] as const] : [];
          }),
        ),
    );
    sourcesCache = { until: now + SOURCES_CACHE_MS, value };
    value.catch(() => {
      sourcesCache = null;
    });
  }
  return sourcesCache.value;
}

/** Live status of one site, or undefined when it is unknown or the service does not answer. */
export async function loadLiveStatus(
  station: LiveStation,
): Promise<ChargerAvailability | undefined> {
  const now = Date.now();
  const key = [station.id, station.lat.toFixed(5), station.lng.toFixed(5)].join(':');
  const cached = siteCache.get(key);
  if (cached && cached.until > now) return cached.value;
  for (const [k, entry] of siteCache) if (entry.until <= now) siteCache.delete(k);

  const query = new URLSearchParams({
    exclude_source_uids: 'bnetza_api',
    lat: station.lat.toFixed(5),
    lon: station.lng.toFixed(5),
    radius: String(SEARCH_RADIUS_M),
    limit: '100',
  });
  const value = Promise.all([
    getItems<OcpdbLocation>(`/ocpi/3.0/locations?${query}`),
    loadSourceTimes().catch(() => new Map<string, number>()),
  ])
    .then(([locations, times]) => summarizeSite(station, locations, times))
    .catch((err) => {
      siteCache.delete(key);
      logEvent('warn', 'live_status_failed', { error: errorName(err) });
      return undefined;
    });
  siteCache.set(key, { until: now + CACHE_MS, value });
  return value;
}
