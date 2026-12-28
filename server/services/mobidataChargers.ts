import { matchNetworkId } from '../../shared/networks.js';
import { haversineDistanceM } from '../../shared/physics.js';
import type { ChargerStation } from '../../shared/types.js';
import { providerFetch } from '../lib/http.js';
import { errorName, logEvent } from '../lib/log.js';
import { getCachedJson, setCachedJson } from './kvCache.js';
import type { TelemetryKVLike } from './liveSoc.js';
import { OCPDB_URL } from './liveStatus.js';
import { projectOntoRoute } from './routeGeometry.js';
import type { RawRoutePoint } from './routing.js';

/**
 * Fast chargers along the route from MobiData BW (OCPDB), covering Germany.
 * No key needed, licence dl-de/by-2-0 (source must be named).
 *
 * The service cannot filter by power, so whole boxes along the route are loaded page by page.
 */
const SEGMENT_KM = 50;
/** Same distance from the route as the OpenStreetMap search. */
const MAX_FROM_ROUTE_KM = 6.5;
/** Box edges snap to this grid, so a slightly dragged route hits the cache. */
const GRID_DEG = 0.05;
const PAGE_SIZE = 1000;
const CONCURRENCY = 3;
/** At most five request starts per second, the service answers 429 when asked too fast. */
const START_GAP_MS = 200;
const MAX_ATTEMPTS = 3;
const MAX_PAUSE_MS = 4_000;
const REQUEST_TIMEOUT_MS = 15_000;
/** The planner waits for this search, so it returns what it has after this time. */
const BUDGET_MS = 30_000;
/** Without a single answer, this many failures mean the service is down. */
const GIVE_UP_AFTER = 3;
const CACHE_TTL_S = 24 * 60 * 60;
const CACHE_MAX_ENTRIES = 200;
const SAME_SITE_M = 250;

interface OcpdbEvse {
  uid?: string;
  evse_id?: string;
  status?: string;
  presence?: string;
  connectors?: Array<{ standard?: string; power_type?: string; max_electric_power?: number }>;
}
interface OcpdbEntry {
  id: string;
  source?: string;
  publish?: boolean;
  operator?: { name?: string };
  name?: string;
  address?: string;
  postal_code?: string;
  city?: string;
  coordinates?: { lat?: number | string; lon?: number | string };
  evses?: OcpdbEvse[];
}
interface Page {
  items?: OcpdbEntry[];
  total_count?: number;
}
/** What is cached of one page. */
interface CachedPage {
  total: number;
  sites: FastSite[];
}

/** A location with fast chargers, reduced to what is needed, so it is cheap to cache. */
interface FastSite {
  id: string;
  source: string;
  operator: string;
  lat: number;
  lng: number;
  address?: string;
  city?: string;
  points: number;
  maxKw: number;
}

const pageCache = new Map<string, { expiresAt: number; page: CachedPage }>();

export function resetMobidataCache(): void {
  pageCache.clear();
}

/** Register and feeds spell some operators differently from the brand on the charger. */
const BRANDS: Array<[RegExp, string]> = [
  [/^enbw( mobility\+)?(?= (ag|gmbh)\b|$)/i, 'EnBW'],
  [/^bp europa\b/i, 'Aral pulse'],
  [/^de\*ewe$/i, 'EWE Go'],
  [/^tesla\b/i, 'Tesla Supercharger'],
];

function brandName(operator: string): string {
  const name = operator.trim();
  const brand = BRANDS.find(([pattern]) => pattern.test(name));
  if (brand) return brand[1];
  const short = name.replace(
    /\s*(,|\b(GmbH|mbH|AG|SE|KG|OHG|oHG|e\.\s?K\.|e\.\s?V\.|Inc\.?)(?![\p{L}])).*$/u,
    '',
  );
  return short.trim() || name || 'CCS Schnelllader';
}

function toFastSite(entry: OcpdbEntry): FastSite | null {
  const lat = Number(entry.coordinates?.lat);
  const lng = Number(entry.coordinates?.lon);
  if (entry.publish === false || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let points = 0;
  let maxW = 0;
  for (const evse of entry.evses ?? []) {
    if (['PLANNED', 'REMOVED'].includes(evse.status ?? '')) continue;
    if (['PLANNED', 'REMOVED'].includes(evse.presence ?? '')) continue;
    const power = Math.max(
      0,
      ...(evse.connectors ?? [])
        .filter((c) => c.power_type === 'DC' && c.standard !== 'CHADEMO')
        .map((c) => c.max_electric_power ?? 0),
    );
    if (power < 50_000) continue;
    points += 1;
    maxW = Math.max(maxW, power);
  }
  if (!points) return null;
  const town = [entry.postal_code, entry.city].filter(Boolean).join(' ');
  return {
    id: String(entry.id),
    source: entry.source ?? '',
    operator: brandName(entry.operator?.name || entry.name || ''),
    lat,
    lng,
    address: [entry.address, town].filter(Boolean).join(', ') || undefined,
    city: entry.city,
    points,
    maxKw: Math.round(maxW / 1000),
  };
}

/** Boxes (lat_min, lat_max, lon_min, lon_max) covering the corridor, in driving order. */
function corridorBoxes(routePoints: RawRoutePoint[]): string[] {
  const boxes = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < routePoints.length - 1; i++) {
    const a = routePoints[i];
    const b = routePoints[i + 1];
    // Long straight pieces are split, so no box gets much longer than a segment.
    const steps = Math.max(1, Math.ceil((b.distanceKm - a.distanceKm) / 10));
    for (let s = 0; s < steps; s++) {
      const at = (f: number) => [a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f];
      const key = Math.floor(
        (a.distanceKm + ((b.distanceKm - a.distanceKm) * s) / steps) / SEGMENT_KM,
      );
      for (const [lat, lng] of [at(s / steps), at((s + 1) / steps)]) {
        const box = boxes.get(key) ?? [lat, lat, lng, lng];
        boxes.set(key, [
          Math.min(box[0], lat),
          Math.max(box[1], lat),
          Math.min(box[2], lng),
          Math.max(box[3], lng),
        ]);
      }
    }
  }
  const padLat = MAX_FROM_ROUTE_KM / 111;
  const down = (v: number) => (Math.floor(v / GRID_DEG) * GRID_DEG).toFixed(2);
  const up = (v: number) => (Math.ceil(v / GRID_DEG) * GRID_DEG).toFixed(2);
  return [...boxes.values()].map(([minLat, maxLat, minLng, maxLng]) => {
    const padLng = padLat / Math.cos((maxLat * Math.PI) / 180);
    return [
      down(minLat - padLat),
      up(maxLat + padLat),
      down(minLng - padLng),
      up(maxLng + padLng),
    ].join(',');
  });
}

async function getCached(key: string, kv?: TelemetryKVLike): Promise<CachedPage | null> {
  const entry = pageCache.get(key);
  if (entry && entry.expiresAt > Date.now()) return entry.page;
  pageCache.delete(key);
  if (!kv) return null;
  const hit = await getCachedJson<CachedPage>(`mobicell:v1:${key}`, kv);
  if (hit) remember(key, hit);
  return hit;
}

function remember(key: string, page: CachedPage): void {
  if (pageCache.size >= CACHE_MAX_ENTRIES) {
    const oldest = pageCache.keys().next().value;
    if (oldest) pageCache.delete(oldest);
  }
  pageCache.set(key, { expiresAt: Date.now() + CACHE_TTL_S * 1000, page });
}

interface PageTask {
  box: string;
  offset: number;
  attempts: number;
}

/**
 * Loads all pages of all boxes, paced and within the time budget. Pages are cached one by one,
 * so planning again after a slow answer only asks for what is still missing.
 */
async function loadBoxes(boxes: string[], kv?: TelemetryKVLike) {
  const sites: FastSite[] = [];
  const queue: PageTask[] = [];
  let missing = 0;

  const use = async (box: string, offset: number, page: CachedPage): Promise<void> => {
    sites.push(...page.sites);
    if (offset > 0) return;
    for (let next = PAGE_SIZE; next < page.total; next += PAGE_SIZE) await want(box, next);
  };
  const want = async (box: string, offset: number): Promise<void> => {
    const cached = await getCached(`${box},${offset}`, kv);
    if (cached) return use(box, offset, cached);
    missing += 1;
    queue.push({ box, offset, attempts: 0 });
  };
  for (const box of boxes) await want(box, 0);

  const budget = new AbortController();
  const timer = setTimeout(() => budget.abort(), BUDGET_MS);
  let nextStart = 0;
  let pausedUntil = 0;
  let answers = 0;
  let failures = 0;

  const load = async (task: PageTask) => {
    const [latMin, latMax, lonMin, lonMax] = task.box.split(',');
    const query = new URLSearchParams({
      lat_min: latMin,
      lat_max: latMax,
      lon_min: lonMin,
      lon_max: lonMax,
      limit: String(PAGE_SIZE),
      offset: String(task.offset),
    });
    try {
      const res = await providerFetch(`${OCPDB_URL}/public/v1/locations?${query}`, {
        provider: 'mobidata-bw',
        timeoutMs: REQUEST_TIMEOUT_MS,
        retries: 0,
        signal: budget.signal,
        headers: { 'User-Agent': 'Zwischenstrom/1.0' },
      });
      if ([429, 502, 503, 504].includes(res.status) && task.attempts + 1 < MAX_ATTEMPTS) {
        const retryAfter = Number(res.headers.get('retry-after')) * 1000;
        const pause = retryAfter > 0 ? retryAfter : 2000 * (task.attempts + 1);
        pausedUntil = Date.now() + Math.min(pause, MAX_PAUSE_MS);
        queue.unshift({ ...task, attempts: task.attempts + 1 });
        return;
      }
      if (!res.ok) throw new Error(`MobiData BW HTTP ${res.status}`);
      const body = (await res.json()) as Page;
      if (!Array.isArray(body.items)) throw new Error('MobiData BW: unexpected answer');
      answers += 1;
      const page = {
        total: body.total_count ?? 0,
        sites: body.items.flatMap((item) => toFastSite(item) ?? []),
      };
      const key = `${task.box},${task.offset}`;
      remember(key, page);
      if (kv) await setCachedJson(`mobicell:v1:${key}`, page, CACHE_TTL_S, kv);
      await use(task.box, task.offset, page);
      missing -= 1;
    } catch (err) {
      failures += 1;
      logEvent('warn', 'mobidata_chargers_failed', { error: errorName(err) });
    }
  };

  const active = new Set<Promise<void>>();
  const isDown = () => answers === 0 && failures >= GIVE_UP_AFTER;
  while ((queue.length || active.size) && !budget.signal.aborted && !isDown()) {
    while (queue.length && active.size < CONCURRENCY) {
      const wait = Math.max(nextStart, pausedUntil) - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      if (budget.signal.aborted || isDown()) break;
      nextStart = Date.now() + START_GAP_MS;
      const running: Promise<void> = load(queue.shift()!).finally(() => active.delete(running));
      active.add(running);
    }
    if (active.size) await Promise.race(active);
  }
  // Requests still running when giving up end with the abort.
  budget.abort();
  await Promise.all(active);
  clearTimeout(timer);

  return { sites, partial: missing > 0 };
}

function sameOperator(a: string, b: string): boolean {
  const networkA = matchNetworkId(a);
  const networkB = matchNetworkId(b);
  if (networkA || networkB) return networkA === networkB;
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const x = plain(a);
  const y = plain(b);
  return x === y || (x.length > 3 && y.length > 3 && (x.includes(y) || y.includes(x)));
}

const sameSite = (a: FastSite, b: FastSite) =>
  haversineDistanceM(a, b) <= SAME_SITE_M && sameOperator(a.operator, b.operator);

const byRichness = (a: FastSite, b: FastSite) => b.points - a.points || b.maxKw - a.maxKw;

/**
 * One entry per site. Within one source the entries of a site are parts of it (the register
 * lists single charging columns), across sources they describe the same chargers again.
 */
function mergeSites(sites: FastSite[]): FastSite[] {
  // Neighbouring boxes overlap, so the same location can arrive twice.
  const unique = [...new Map(sites.map((s) => [s.id, s])).values()].sort(byRichness);

  const perSource: FastSite[] = [];
  for (const site of unique) {
    const part = perSource.find((p) => p.source === site.source && sameSite(p, site));
    if (part) {
      part.points += site.points;
      part.maxKw = Math.max(part.maxKw, site.maxKw);
    } else perSource.push({ ...site });
  }

  const kept: FastSite[] = [];
  for (const site of perSource.sort(byRichness)) {
    if (!kept.some((k) => sameSite(k, site))) kept.push(site);
  }
  return kept;
}

function toStation(s: FastSite, routePoints: RawRoutePoint[]): ChargerStation {
  return {
    id: `mobi-${s.id}`,
    name: [s.operator, s.city].filter(Boolean).join(' '),
    operator: s.operator,
    networkId: matchNetworkId(s.operator),
    lat: s.lat,
    lng: s.lng,
    address: s.address,
    maxPowerKw: s.maxKw,
    connectorTypes: ['CCS'],
    stallCount: s.points,
    ...projectOntoRoute(s.lat, s.lng, routePoints),
    source: 'mobidata',
  };
}

/** All fast chargers right around the given places, none left out for its power. */
export async function searchMobidataAtPlaces(
  places: Array<{ lat: number; lng: number }>,
  routePoints: RawRoutePoint[],
  kv?: TelemetryKVLike,
  /** Half the height of the box around each place (degrees of latitude). */
  reach = 0.004,
): Promise<{ stations: ChargerStation[]; partial: boolean }> {
  const boxes = places.map((p) =>
    [p.lat - reach, p.lat + reach, p.lng - reach * 1.5, p.lng + reach * 1.5]
      .map((v) => v.toFixed(3))
      .join(','),
  );
  const { sites, partial } = await loadBoxes([...new Set(boxes)], kv);
  return { stations: mergeSites(sites).map((s) => toStation(s, routePoints)), partial };
}

/** Whether two chargers from different searches are the same site. */
export const sameStation = (a: ChargerStation, b: ChargerStation) =>
  haversineDistanceM(a, b) <= SAME_SITE_M && sameOperator(a.operator, b.operator);

export async function searchMobidataAlongRoute(
  routePoints: RawRoutePoint[],
  kv?: TelemetryKVLike,
): Promise<{ stations: ChargerStation[]; partial: boolean }> {
  if (routePoints.length < 2) return { stations: [], partial: false };

  const { sites, partial } = await loadBoxes(corridorBoxes(routePoints), kv);
  const near = sites.filter(
    (s) => projectOntoRoute(s.lat, s.lng, routePoints).distanceFromRouteKm <= MAX_FROM_ROUTE_KM,
  );

  const stations = mergeSites(near).map((s) => toStation(s, routePoints));

  // Same cut as the TomTom search, so the optimizer gets no more input than before.
  const score = (s: ChargerStation) => s.maxPowerKw - s.distanceFromRouteKm * 20;
  return {
    stations: stations
      .sort((a, b) => score(b) - score(a))
      .slice(0, 110)
      .sort((a, b) => a.routeKm - b.routeKm),
    partial,
  };
}
