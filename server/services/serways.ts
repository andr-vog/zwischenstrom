import { haversineDistanceM } from '../../shared/physics.js';
import type { ChargerStation } from '../../shared/types.js';
import { providerFetch } from '../lib/http.js';
import { errorName, logEvent } from '../lib/log.js';
import { getCachedJson, setCachedJson } from './kvCache.js';
import type { TelemetryKVLike } from './liveSoc.js';

/**
 * Serways service areas (Tank & Rast, on the motorway), from OpenStreetMap. The chargers there
 * belong to various operators, so they are recognised by where they stand, not by their name.
 */
export interface SerwaysSite {
  name: string;
  lat: number;
  lng: number;
}

/** A charger this close to the Serways house stands on the same service area. */
const SAME_AREA_M = 400;
const CACHE_KEY = 'serways:v1';
const CACHE_TTL_S = 30 * 24 * 60 * 60;
const TIMEOUT_MS = 45_000;
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];
/** Germany. */
const BBOX = '47.2,5.8,55.1,15.1';
const QUERY = `[out:json][timeout:40];
(
  nwr["brand"~"serways",i](${BBOX});
  nwr["name"~"serways",i](${BBOX});
  nwr["operator"~"serways",i](${BBOX});
);
out center;`;

interface Element {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

/** The sites, or null when OpenStreetMap cannot be asked right now. */
export async function loadSerwaysSites(kv?: TelemetryKVLike): Promise<SerwaysSite[] | null> {
  const cached = await getCachedJson<SerwaysSite[]>(CACHE_KEY, kv);
  if (cached) return cached;
  for (const url of ENDPOINTS) {
    try {
      const res = await providerFetch(url, {
        provider: 'overpass',
        timeoutMs: TIMEOUT_MS,
        retries: 0,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Zwischenstrom/1.0',
        },
        body: `data=${encodeURIComponent(QUERY)}`,
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { elements?: Element[]; remark?: string };
      // Overpass can report a timeout with HTTP 200 and only a part of the answer.
      if (data.remark || !data.elements?.length) continue;
      const sites = data.elements.flatMap((el): SerwaysSite[] => {
        const lat = el.lat ?? el.center?.lat;
        const lng = el.lon ?? el.center?.lon;
        if (typeof lat !== 'number' || typeof lng !== 'number') return [];
        return [{ name: el.tags?.name ?? 'Serways', lat, lng }];
      });
      await setCachedJson(CACHE_KEY, sites, CACHE_TTL_S, kv);
      return sites;
    } catch (err) {
      logEvent('warn', 'serways_sites_failed', { error: errorName(err) });
    }
  }
  return null;
}

/** Marks the chargers that stand on a Serways service area. */
export function markSerways(chargers: ChargerStation[], sites: SerwaysSite[]): ChargerStation[] {
  return chargers.map((c) => {
    const site = sites.find((s) => haversineDistanceM(c, s) <= SAME_AREA_M);
    return site ? { ...c, serways: site.name } : c;
  });
}

/** Cumulative length of the route line, to find the piece at a route kilometre. */
function measure(geometry: Array<[number, number]>): number[] {
  const km = [0];
  for (let i = 1; i < geometry.length; i++) {
    const [lng, lat] = geometry[i];
    const [prevLng, prevLat] = geometry[i - 1];
    km.push(km[i - 1] + haversineDistanceM({ lat: prevLat, lng: prevLng }, { lat, lng }) / 1000);
  }
  return km;
}

/** Whether a place lies right of the driving direction at its route kilometre. */
function isRightOfRoute(
  charger: ChargerStation,
  geometry: Array<[number, number]>,
  km: number[],
  scale: number,
): boolean {
  const cosLat = Math.cos((charger.lat * Math.PI) / 180);
  let best = Infinity;
  let cross = 0;
  for (let i = 0; i < geometry.length - 1; i++) {
    // The way back of a round trip runs beside the way there, so only look nearby.
    if (km[i + 1] * scale < charger.routeKm - 5 || km[i] * scale > charger.routeKm + 5) continue;
    const ax = (geometry[i][0] - charger.lng) * cosLat;
    const ay = geometry[i][1] - charger.lat;
    const dx = (geometry[i + 1][0] - geometry[i][0]) * cosLat;
    const dy = geometry[i + 1][1] - geometry[i][1];
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) continue;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    const dist = Math.hypot(ax + t * dx, ay + t * dy);
    if (dist < best) {
      best = dist;
      // Sign of direction × (charger − start of piece); negative is to the right.
      cross = dy * ax - dx * ay;
    }
  }
  return cross < 0;
}

/**
 * Service areas come in pairs, one per direction. Where both have chargers, the one across the
 * motorway is left out.
 */
export function dropOppositeSerways(
  chargers: ChargerStation[],
  geometry: Array<[number, number]>,
  totalDistanceKm: number,
  keep: string[] = [],
): ChargerStation[] {
  const km = measure(geometry);
  const length = km[km.length - 1];
  if (!length) return chargers;
  const scale = totalDistanceKm / length;
  const atSerways = chargers.filter((c) => c.serways);
  const right = new Set(atSerways.filter((c) => isRightOfRoute(c, geometry, km, scale)));
  return chargers.filter(
    (c) =>
      !c.serways ||
      keep.includes(c.id) ||
      right.has(c) ||
      ![...right].some((r) => Math.abs(r.routeKm - c.routeKm) < 1),
  );
}
