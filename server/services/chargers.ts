import { matchNetworkId } from '../../shared/networks.js';
import { haversineDistanceM } from '../../shared/physics.js';
import type {
  ChargerAvailability,
  ChargerStation,
  PlannedChargingStop,
} from '../../shared/types.js';
import { searchMobidataAlongRoute } from './mobidataChargers.js';
import { mergeOcmStations, searchOcmAlongRoute } from './ocm.js';
import type { RawRoutePoint } from './routing.js';
import type { TelemetryKVLike } from './liveSoc.js';
import { getCachedJson, setCachedJson } from './kvCache.js';
import { providerFetch } from '../lib/http.js';
import { errorName, logEvent } from '../lib/log.js';
import { projectOntoRoute } from './routeGeometry.js';

const FETCH_TIMEOUT_MS = 10000;
const CELL_CACHE_TTL_MS = 15 * 60 * 1000;
const CELL_CACHE_MAX_ENTRIES = 200;

const tomtomCellCache = new Map<string, { expiresAt: number; results: TomTomSearchResult[] }>();

export function clearTomTomCellCache(): void {
  tomtomCellCache.clear();
}

function getMemoryCell(key: string): TomTomSearchResult[] | null {
  const entry = tomtomCellCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    tomtomCellCache.delete(key);
    return null;
  }
  return entry.results;
}

function setMemoryCell(key: string, results: TomTomSearchResult[]): void {
  if (tomtomCellCache.size >= CELL_CACHE_MAX_ENTRIES) {
    const oldest = tomtomCellCache.keys().next().value;
    if (oldest) tomtomCellCache.delete(oldest);
  }
  tomtomCellCache.set(key, { expiresAt: Date.now() + CELL_CACHE_TTL_MS, results });
}

function fetchWithTimeout(
  url: string,
  init?: RequestInit & { retries?: number },
): Promise<Response> {
  return providerFetch(url, { ...init, provider: 'chargers', timeoutMs: FETCH_TIMEOUT_MS });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function inferPowerFromOperator(nameOrOp: string): number {
  const lower = nameOrOp.toLowerCase();
  if (lower.includes('ionity')) return 350;
  if (lower.includes('fastned')) return 300;
  if (lower.includes('tesla') || lower.includes('supercharger')) return 250;
  if (lower.includes('aral') || lower.includes('bp pulse')) return 300;
  if (lower.includes('smatrics') || lower.includes('enbw')) return 150;
  if (lower.includes('öamtc') || lower.includes('oeamtc')) return 150;
  if (lower.includes('omv')) return 150;
  if (lower.includes('shell')) return 150;
  if (lower.includes('ewe go')) return 150;
  if (lower.includes('da emobil') || lower.includes('moon')) return 150;
  return 50;
}

function parseOsmPowerKw(raw?: string): number | null {
  if (!raw) return null;
  const matches = raw.match(/(\d+(?:[.,]\d+)?)/g);
  if (!matches) return null;
  let maxVal = 0;
  for (const m of matches) {
    const num = Number(m.replace(',', '.'));
    if (Number.isFinite(num) && num > maxVal) maxVal = num;
  }
  return maxVal > 0 ? maxVal : null;
}

interface TomTomSearchResult {
  id: string;
  poi?: {
    name?: string;
    brands?: Array<{ name?: string }>;
  };
  address?: {
    freeformAddress?: string;
  };
  position: { lat: number; lon: number };
  chargingPark?: {
    connectors?: Array<{
      connectorType?: string;
      ratedPowerKW?: number;
      currentType?: string;
    }>;
  };
  dataSources?: {
    chargingAvailability?: { id?: string };
  };
}

export async function fetchTomTomAvailability(
  availabilityId: string,
  apiKey: string,
): Promise<ChargerAvailability | undefined> {
  try {
    const url = `https://api.tomtom.com/search/2/chargingAvailability.json?chargingAvailability=${encodeURIComponent(availabilityId)}&key=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithTimeout(url, { retries: 0 });
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      connectors?: Array<{
        type?: string;
        total?: number;
        availability?: {
          current?: {
            available?: number;
            occupied?: number;
            outOfService?: number;
            unknown?: number;
          };
        };
      }>;
    };

    const ccs = (data.connectors ?? []).filter((c) => {
      const t = (c.type ?? '').toLowerCase();
      return t.includes('ccs') || t.includes('combo');
    });
    const list = ccs.length > 0 ? ccs : (data.connectors ?? []);
    if (list.length === 0) return undefined;

    let total = 0;
    let available = 0;
    let occupied = 0;
    let outOfService = 0;
    let unknown = 0;

    for (const c of list) {
      total += c.total ?? 0;
      available += c.availability?.current?.available ?? 0;
      occupied += c.availability?.current?.occupied ?? 0;
      outOfService += c.availability?.current?.outOfService ?? 0;
      unknown += c.availability?.current?.unknown ?? 0;
    }

    if (total === 0) return undefined;
    return {
      total,
      available,
      occupied,
      outOfService,
      unknown,
      updatedAt: new Date().toISOString(),
      source: 'tomtom',
    };
  } catch {
    return undefined;
  }
}

/**
 * Enriches only the chosen planned charging stops (typically 1-4 stations) with live TomTom
 * stall availability, keeping subrequest count and TomTom QPS well within free-tier limits.
 */
export async function enrichStopsWithTomTomAvailability(
  stops: PlannedChargingStop[],
  apiKey?: string,
): Promise<void> {
  if (!apiKey || stops.length === 0) return;
  const targets = stops
    .filter(
      (s) => s.station.availabilityId && (!s.station.availability || s.station.availability.stale),
    )
    .slice(0, 4);
  if (targets.length === 0) return;

  // Pace availability lookups (max 2 per ~350ms) so they never collide with TomTom's 5 QPS bucket.
  for (let i = 0; i < targets.length; i += 2) {
    if (i > 0) await sleep(350);
    await Promise.all(
      targets.slice(i, i + 2).map(async (stop) => {
        const availId = stop.station.availabilityId;
        if (!availId) return;
        const avail = await fetchTomTomAvailability(availId, apiKey);
        if (avail) {
          stop.station.availability = avail;
          if (avail.total > 0) stop.station.stallCount = avail.total;
        }
      }),
    );
  }
}

/**
 * Queries TomTom Nearby Search (`nearbySearch/.json?categorySet=7309&minPowerKW=50`)
 * along evenly spaced anchor points across the route corridor.
 * Uses quantized geographic cell caching (memory + optional KV) so route drags and
 * alternatives reuse 70–85% of corridor cells without hitting TomTom again, and paces
 * uncached calls in 2-wide batches (~460 ms apart, <= 4.3 QPS) to stay safely under
 * TomTom's 5 QPS free-tier ceiling.
 */
async function searchTomTomAlongRoute(
  routePoints: RawRoutePoint[],
  apiKey: string,
  kv?: TelemetryKVLike,
): Promise<{ stations: ChargerStation[]; debugError?: string; partialFailure: boolean }> {
  if (routePoints.length < 2) return { stations: [], partialFailure: false };

  const totalKm = routePoints[routePoints.length - 1].distanceKm;
  // 50 km radius = 100 km diameter -> ~95 km spacing guarantees overlap while capping <= 6 calls
  const anchorCount = Math.max(2, Math.min(6, Math.ceil(totalKm / 95)));
  const radiusM = Math.min(50000, Math.max(30000, Math.round((totalKm / anchorCount) * 750)));
  const quantizedRadiusM = Math.min(50000, Math.ceil(radiusM / 5000) * 5000);

  const uniqueCells = new Map<
    string,
    { lat: number; lng: number; kvKey: string; memKey: string }
  >();

  for (let i = 0; i < anchorCount; i++) {
    const targetKm = anchorCount === 1 ? totalKm / 2 : (i + 0.5) * (totalKm / anchorCount);
    let closest = routePoints[0];
    let bestDiff = Infinity;
    for (const pt of routePoints) {
      const diff = Math.abs(pt.distanceKm - targetKm);
      if (diff < bestDiff) {
        bestDiff = diff;
        closest = pt;
      }
    }
    // Quantize to ~22 km grid cell so slight route drags hit the exact same cached TomTom circle
    const qLat = Math.round(closest.lat * 5) / 5;
    const qLng = Math.round(closest.lng * 5) / 5;
    const cellId = `${qLat.toFixed(1)},${qLng.toFixed(1)}:${quantizedRadiusM}`;
    if (!uniqueCells.has(cellId)) {
      uniqueCells.set(cellId, {
        lat: qLat,
        lng: qLng,
        kvKey: `ttcell:v1:${cellId}`,
        memKey: `${apiKey.slice(0, 6)}:${cellId}`,
      });
    }
  }

  const rawStations = new Map<string, { station: ChargerStation; availabilityId?: string }>();
  let lastHttpError: string | undefined;
  let failedAnchors = 0;

  const ingestResults = (results: TomTomSearchResult[]) => {
    for (const r of results) {
      const connectors = r.chargingPark?.connectors ?? [];
      const dcConnectors = connectors.filter((cn) => {
        const ct = (cn.connectorType ?? '').toLowerCase();
        const cur = (cn.currentType ?? '').toUpperCase();
        if (ct.includes('chademo')) return false;
        return (
          ct.includes('ccs') ||
          ct.includes('combo') ||
          ct.includes('tesla') ||
          cur.includes('DC') ||
          (cn.ratedPowerKW ?? 0) >= 45
        );
      });

      if (connectors.length > 0 && dcConnectors.length === 0) continue;

      const relevant = dcConnectors.length > 0 ? dcConnectors : connectors;
      const maxKw = relevant.reduce((acc, cn) => Math.max(acc, cn.ratedPowerKW ?? 0), 0);
      const brand = r.poi?.brands?.[0]?.name || r.poi?.name || 'Schnelllader';
      const name = r.poi?.name || brand;
      const effectivePowerKw =
        maxKw >= 40 ? Math.round(maxKw) : inferPowerFromOperator(`${brand} ${name}`);

      const proj = projectOntoRoute(r.position.lat, r.position.lon, routePoints);
      if (proj.distanceFromRouteKm > 7.5) continue;

      const availId = r.dataSources?.chargingAvailability?.id;
      const station: ChargerStation = {
        id: `tt-${r.id}`,
        name,
        operator: brand,
        networkId: matchNetworkId(`${brand} ${name}`),
        lat: r.position.lat,
        lng: r.position.lon,
        address: r.address?.freeformAddress,
        maxPowerKw: effectivePowerKw,
        connectorTypes: ['CCS'],
        stallCount: relevant.length > 0 ? relevant.length : undefined,
        distanceFromRouteKm: proj.distanceFromRouteKm,
        routeKm: proj.routeKm,
        source: 'tomtom',
        availabilityId: availId,
      };

      rawStations.set(station.id, {
        station,
        availabilityId: availId,
      });
    }
  };

  // 1. Resolve cached cells first (in-memory, then optional KV)
  const uncachedCells: Array<{ lat: number; lng: number; kvKey: string; memKey: string }> = [];
  for (const cell of uniqueCells.values()) {
    const memHit = getMemoryCell(cell.memKey);
    if (memHit) {
      ingestResults(memHit);
      continue;
    }
    if (kv) {
      const kvHit = await getCachedJson<TomTomSearchResult[]>(cell.kvKey, kv);
      if (kvHit) {
        setMemoryCell(cell.memKey, kvHit);
        ingestResults(kvHit);
        continue;
      }
    }
    uncachedCells.push(cell);
  }

  // 2. Fetch remaining uncached cells in polite batches of 2 (~460 ms apart -> <= 4.3 QPS)
  const BATCH_SIZE = 2;
  for (let b = 0; b < uncachedCells.length; b += BATCH_SIZE) {
    if (b > 0) await sleep(460);
    const batch = uncachedCells.slice(b, b + BATCH_SIZE);
    await Promise.all(
      batch.map(async (cell) => {
        try {
          const params = new URLSearchParams({
            key: apiKey,
            lat: cell.lat.toFixed(4),
            lon: cell.lng.toFixed(4),
            radius: String(quantizedRadiusM),
            limit: '50',
            categorySet: '7309',
            minPowerKW: '50',
          });
          const url = `https://api.tomtom.com/search/2/nearbySearch/.json?${params.toString()}`;
          const res = await fetchWithTimeout(url);
          if (!res.ok) {
            failedAnchors += 1;
            const txt = await res.text().catch(() => '');
            lastHttpError = `HTTP ${res.status} ${txt.slice(0, 120)}`;
            return;
          }
          const data = (await res.json()) as { results?: TomTomSearchResult[] };
          const results = data.results ?? [];
          setMemoryCell(cell.memKey, results);
          if (kv) {
            await setCachedJson(cell.kvKey, results, 1800, kv);
          }
          ingestResults(results);
        } catch (err) {
          failedAnchors += 1;
          lastHttpError = err instanceof Error ? err.message : 'Fetch error';
        }
      }),
    );
  }

  // Deduplicate & keep top highway stations; live availability is fetched after optimization
  // only for the actually planned charging stops (saves 13-45 subrequests per trip!).
  const entries = Array.from(rawStations.values())
    .sort((a, b) => {
      const aScore = a.station.maxPowerKw - a.station.distanceFromRouteKm * 20;
      const bScore = b.station.maxPowerKw - b.station.distanceFromRouteKm * 20;
      return bScore - aScore;
    })
    .slice(0, 110);

  return {
    stations: deduplicateChargers(entries.map((e) => e.station)),
    debugError: rawStations.size === 0 ? lastHttpError : undefined,
    partialFailure: failedAnchors > 0,
  };
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];

/**
 * Free, zero-API-key fallback: races multiple OpenStreetMap Overpass mirrors in parallel
 * using fast bounding-box slices along the route corridor.
 */
async function searchOverpassAlongRoute(routePoints: RawRoutePoint[]) {
  if (routePoints.length < 2) return { stations: [], unavailable: false };

  const totalKm = routePoints[routePoints.length - 1].distanceKm;
  const sliceCount = Math.max(1, Math.min(32, Math.ceil(totalKm / 45)));
  const sliceLen = Math.ceil(routePoints.length / sliceCount);
  const padDeg = 0.065;

  const bboxClauses: string[] = [];
  for (let s = 0; s < sliceCount; s++) {
    const part = routePoints.slice(
      Math.max(0, s * sliceLen - 1),
      Math.min(routePoints.length, (s + 1) * sliceLen + 1),
    );
    if (part.length === 0) continue;
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of part) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    // Account for shorter degrees of longitude at higher latitudes.
    const padLng =
      padDeg /
      Math.max(0.1, Math.cos((Math.max(Math.abs(minLat), Math.abs(maxLat)) * Math.PI) / 180));
    const bbox = `${(minLat - padDeg).toFixed(3)},${(minLng - padLng).toFixed(3)},${(maxLat + padDeg).toFixed(3)},${(maxLng + padLng).toFixed(3)}`;
    bboxClauses.push(`nw["amenity"="charging_station"]["socket:type2_combo"](${bbox});`);
  }

  const query = `[out:json][timeout:9];
(
  ${bboxClauses.join('\n  ')}
);
out body center;`;

  type OsmElement = {
    type?: string;
    center?: { lat: number; lon: number };
    id: number;
    lat: number;
    lon: number;
    tags?: Record<string, string>;
  };

  let elements: OsmElement[] = [];
  let receivedCompleteResponse = false;

  try {
    elements = await Promise.any(
      OVERPASS_ENDPOINTS.map(async (endpoint) => {
        const res = await fetchWithTimeout(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'Zwischenstrom/1.0',
          },
          body: `data=${encodeURIComponent(query)}`,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { elements?: OsmElement[]; remark?: string };
        // Overpass can return a timeout with HTTP 200 and partial elements.
        if (data.remark || !Array.isArray(data.elements))
          throw new Error('Incomplete Overpass response');
        receivedCompleteResponse = true;
        if (!data.elements.length) {
          throw new Error('Empty');
        }
        return data.elements;
      }),
    );
  } catch (err) {
    if (!receivedCompleteResponse)
      logEvent('warn', 'overpass_chargers_failed', { error: errorName(err) });
    elements = [];
  }

  const stations: ChargerStation[] = [];
  for (const el of elements) {
    const { lat, lon } = el.center ?? el;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const tags = el.tags ?? {};
    if (['no', '0'].includes(tags['socket:type2_combo'] ?? '')) continue;
    const operator = tags.operator || tags.brand || tags.network || tags.name || 'CCS Schnelllader';
    const name = tags.name || `${operator} Schnelllader`;

    const parsedKw =
      parseOsmPowerKw(tags['socket:type2_combo:output']) ??
      parseOsmPowerKw(tags.output) ??
      parseOsmPowerKw(tags['charging_station:output']) ??
      inferPowerFromOperator(`${operator} ${name}`);

    if (parsedKw < 40) continue;

    const proj = projectOntoRoute(lat, lon, routePoints);
    if (proj.distanceFromRouteKm > 6.5) continue;

    const stallRaw = Number(tags['socket:type2_combo']) || Number(tags.capacity) || undefined;
    const addressParts = [
      [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' '),
      [tags['addr:postcode'], tags['addr:city']].filter(Boolean).join(' '),
    ].filter(Boolean);

    stations.push({
      id: el.type === 'way' ? `osm-way-${el.id}` : `osm-${el.id}`,
      name,
      operator,
      networkId: matchNetworkId(`${operator} ${tags.brand ?? ''} ${tags.network ?? ''} ${name}`),
      lat: lat,
      lng: lon,
      address: addressParts.join(', ') || undefined,
      maxPowerKw: Math.round(parsedKw),
      connectorTypes: ['CCS'],
      stallCount: stallRaw && Number.isFinite(stallRaw) ? stallRaw : undefined,
      distanceFromRouteKm: proj.distanceFromRouteKm,
      routeKm: proj.routeKm,
      source: 'overpass',
    });
  }

  return { stations: deduplicateChargers(stations), unavailable: !receivedCompleteResponse };
}

/**
 * Deduplicates nearby charging stations within ~250m, keeping the richer entry
 * (preferring TomTom availability or higher reported kW).
 */
function deduplicateChargers(stations: ChargerStation[]): ChargerStation[] {
  const sorted = [...stations].sort((a, b) => {
    const aScore = (a.availability ? 1000 : 0) + a.maxPowerKw;
    const bScore = (b.availability ? 1000 : 0) + b.maxPowerKw;
    return bScore - aScore;
  });

  const kept: ChargerStation[] = [];
  for (const s of sorted) {
    const duplicate = kept.some(
      (k) =>
        haversineDistanceM(k, s) < 250 &&
        (k.networkId === s.networkId || !k.networkId || !s.networkId),
    );
    if (!duplicate) {
      kept.push(s);
    }
  }

  return kept.sort((a, b) => a.routeKm - b.routeKm);
}

/** A stretch this long without any charger means the search so far does not cover it. */
const UNCOVERED_KM = 80;

function hasUncoveredStretch(stations: ChargerStation[], totalKm: number): boolean {
  const kms = [0, ...stations.map((s) => s.routeKm).sort((a, b) => a - b), totalKm];
  return kms.some((km, i) => i > 0 && km - kms[i - 1] > UNCOVERED_KM);
}

/**
 * Sources that need no key: MobiData BW first, OpenStreetMap when that returns nothing.
 * MobiData only knows Germany, so OpenStreetMap also fills long stretches it leaves empty.
 */
async function searchKeylessAlongRoute(
  routePoints: RawRoutePoint[],
  found: ChargerStation[],
  kv?: TelemetryKVLike,
) {
  const mobidata = await searchMobidataAlongRoute(routePoints, kv);
  const totalKm = routePoints[routePoints.length - 1]?.distanceKm ?? 0;
  const needsOsm =
    !mobidata.stations.length ||
    (!mobidata.partial && hasUncoveredStretch([...found, ...mobidata.stations], totalKm));
  const osm = needsOsm
    ? await searchOverpassAlongRoute(routePoints)
    : { stations: [] as ChargerStation[], unavailable: false };
  const added = osm.stations.filter(
    (o) => !mobidata.stations.some((m) => haversineDistanceM(m, o) < 250),
  );
  return {
    stations: [...mobidata.stations, ...added].sort((a, b) => a.routeKm - b.routeKm),
    mobidata: mobidata.stations.length > 0,
    osm: added.length > 0,
    partial: mobidata.stations.length > 0 && (mobidata.partial || osm.unavailable),
    unavailable: osm.unavailable,
  };
}

export async function findCorridorChargers(
  routePoints: RawRoutePoint[],
  _minPowerKw: number,
  tomtomApiKey?: string,
  ocmApiKey?: string,
  kv?: TelemetryKVLike,
): Promise<{
  chargers: ChargerStation[];
  provider: 'tomtom' | 'mobidata' | 'overpass' | 'ocm' | 'mixed' | 'none';
  warnings: string[];
  /** Parts of the route are missing, so the result should not be cached. */
  partial?: boolean;
}> {
  const warnings: string[] = [];

  const ocmPromise = ocmApiKey
    ? searchOcmAlongRoute(routePoints, ocmApiKey)
    : Promise.resolve({ stations: [] as ChargerStation[], warning: undefined });

  const tomtom = tomtomApiKey
    ? await searchTomTomAlongRoute(routePoints, tomtomApiKey, kv)
    : undefined;
  if (tomtom?.stations.length && !tomtom.partialFailure) {
    const ocm = await ocmPromise;
    return {
      chargers: mergeOcmStations(tomtom.stations, ocm.stations),
      provider: ocm.stations.length ? 'mixed' : 'tomtom',
      warnings,
    };
  }
  const [keyless, ocm] = await Promise.all([
    searchKeylessAlongRoute(routePoints, tomtom?.stations ?? [], kv),
    ocmPromise,
  ]);
  if (keyless.partial) {
    warnings.push('Die Ladesuche konnte nicht die ganze Strecke abdecken. Bitte erneut versuchen.');
  }
  const { partial } = keyless;
  if (tomtom?.stations.length) {
    // Some TomTom anchors hit 429/error: fill any corridor gaps with the other sources!
    const merged = deduplicateChargers(
      mergeOcmStations([...tomtom.stations, ...keyless.stations], ocm.stations),
    );
    return {
      chargers: merged,
      provider: keyless.stations.length || ocm.stations.length ? 'mixed' : 'tomtom',
      warnings,
      partial,
    };
  }
  const chargers = mergeOcmStations(keyless.stations, ocm.stations);
  if (chargers.length) {
    if (tomtom)
      warnings.push('TomTom lieferte keine Stationen. Andere Ladedaten wurden verwendet.');
    const used = [
      keyless.mobidata && ('mobidata' as const),
      keyless.osm && ('overpass' as const),
      ocm.stations.length > 0 && ('ocm' as const),
    ].filter((s) => s !== false);
    return { chargers, provider: used.length === 1 ? used[0] : 'mixed', warnings, partial };
  }
  warnings.push(
    keyless.unavailable
      ? 'Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.'
      : 'Entlang der Strecke wurden keine passenden CCS-Schnelllader gefunden.',
  );
  return { chargers: [], provider: 'none', warnings };
}

/**
 * Searches for AC (11/22 kW) and DC chargers within `radiusM` around a destination point
 * ("Lader am Ziel suchen": hotels, ski areas, city parking, shopping centers).
 */
export async function findNearbyDestinationChargers(
  lat: number,
  lng: number,
  radiusM = 1600,
  tomtomApiKey?: string,
): Promise<{ chargers: ChargerStation[]; failed: boolean }> {
  const results: ChargerStation[] = [];
  // Whether any source answered, so an empty list means "none there".
  let answered = false;

  if (tomtomApiKey) {
    try {
      const params = new URLSearchParams({
        key: tomtomApiKey,
        lat: lat.toFixed(5),
        lon: lng.toFixed(5),
        radius: String(Math.min(5000, Math.max(400, radiusM))),
        limit: '20',
        categorySet: '7309',
      });
      const res = await fetchWithTimeout(
        `https://api.tomtom.com/search/2/nearbySearch/.json?${params.toString()}`,
      );
      if (res.ok) {
        const data = (await res.json()) as { results?: TomTomSearchResult[] };
        answered = true;
        for (const r of data.results ?? []) {
          const connectors = r.chargingPark?.connectors ?? [];
          const maxKw = connectors.reduce((acc, cn) => Math.max(acc, cn.ratedPowerKW ?? 0), 0);
          const brand = r.poi?.brands?.[0]?.name || r.poi?.name || 'Ladestation';
          const name = r.poi?.name || brand;
          const distKm = Number(
            (
              haversineDistanceM({ lat, lng }, { lat: r.position.lat, lng: r.position.lon }) / 1000
            ).toFixed(2),
          );
          const hasDc = connectors.some(
            (cn) =>
              (cn.currentType ?? '').toUpperCase().includes('DC') || (cn.ratedPowerKW ?? 0) >= 45,
          );
          results.push({
            id: `dest-tt-${r.id}`,
            name,
            operator: brand,
            networkId: matchNetworkId(`${brand} ${name}`),
            lat: r.position.lat,
            lng: r.position.lon,
            address: r.address?.freeformAddress,
            maxPowerKw: maxKw > 0 ? Math.round(maxKw) : 11,
            connectorTypes: hasDc ? ['CCS', 'Typ 2'] : ['Typ 2 AC'],
            stallCount: connectors.length > 0 ? connectors.length : undefined,
            distanceFromRouteKm: distKm,
            routeKm: distKm,
            source: 'tomtom',
            availabilityId: r.dataSources?.chargingAvailability?.id,
          });
        }
      }
    } catch {
      // Fallback to Overpass below
    }
  }

  if (results.length === 0) {
    const query = `[out:json][timeout:6];
node(around:${Math.min(3000, radiusM)},${lat.toFixed(5)},${lng.toFixed(5)})["amenity"="charging_station"];
out body 25;`;
    try {
      const elements = await Promise.any(
        OVERPASS_ENDPOINTS.map(async (endpoint) => {
          const res = await fetchWithTimeout(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': 'Zwischenstrom/1.0',
            },
            body: `data=${encodeURIComponent(query)}`,
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const d = (await res.json()) as {
            elements?: Array<{
              id: number;
              lat: number;
              lon: number;
              tags?: Record<string, string>;
            }>;
            remark?: string;
          };
          // Overpass can report a timeout with HTTP 200 and nothing in it.
          if (!Array.isArray(d.elements) || (d.remark && !d.elements.length))
            throw new Error('Incomplete Overpass response');
          return d.elements;
        }),
      );
      answered = true;
      for (const el of elements) {
        const tags = el.tags ?? {};
        const op = tags.operator || tags.brand || tags.network || tags.name || 'Ladestation';
        const kw =
          parseOsmPowerKw(tags['socket:type2_combo:output']) ??
          parseOsmPowerKw(tags['socket:type2:output']) ??
          parseOsmPowerKw(tags.output) ??
          11;
        const distKm = Number(
          (haversineDistanceM({ lat, lng }, { lat: el.lat, lng: el.lon }) / 1000).toFixed(2),
        );
        results.push({
          id: `dest-osm-${el.id}`,
          name: tags.name || `${op} Lader`,
          operator: op,
          networkId: matchNetworkId(`${op} ${tags.name ?? ''}`),
          lat: el.lat,
          lng: el.lon,
          maxPowerKw: Math.round(kw),
          connectorTypes: tags['socket:type2_combo'] ? ['CCS', 'Typ 2'] : ['Typ 2 AC'],
          stallCount: Number(tags.capacity) || undefined,
          distanceFromRouteKm: distKm,
          routeKm: distKm,
          source: 'overpass',
        });
      }
    } catch (err) {
      logEvent('warn', 'destination_chargers_failed', { error: errorName(err) });
    }
  }

  return {
    chargers: results.sort((a, b) => a.distanceFromRouteKm - b.distanceFromRouteKm).slice(0, 12),
    failed: !answered,
  };
}
