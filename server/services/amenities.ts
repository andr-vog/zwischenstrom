import { haversineDistanceM } from '../../shared/physics.js';
import type { NearbyAmenities, PlannedChargingStop } from '../../shared/types.js';
import { getCachedJson, setCachedJson } from './kvCache.js';
import type { TelemetryKVLike } from './liveSoc.js';
import { providerFetch } from '../lib/http.js';

const OVERPASS_URLS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

interface OsmPoiElement {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

/**
 * Fetches real nearby amenities (WC, restaurant, cafe, fast food, supermarket, shelter/canopy)
 * within 250 m around the planned charging stops in a single batched Overpass query,
 * cached 24h in Cloudflare KV so repeat queries are instant.
 */
export async function enrichStopsWithNearbyAmenities(
  stops: PlannedChargingStop[],
  kv?: TelemetryKVLike,
): Promise<void> {
  if (stops.length === 0) return;

  const missing: PlannedChargingStop[] = [];
  for (const stop of stops.slice(0, 6)) {
    const key = `amen:${stop.station.lat.toFixed(3)},${stop.station.lng.toFixed(3)}`;
    const cached = await getCachedJson<NearbyAmenities>(key, kv);
    if (cached) {
      stop.nearbyAmenities = cached;
    } else {
      missing.push(stop);
    }
  }

  if (missing.length === 0) return;

  const clauses = missing
    .map((s) => {
      const lat = s.station.lat.toFixed(5);
      const lng = s.station.lng.toFixed(5);
      return `nwr(around:250,${lat},${lng})["amenity"~"toilets|restaurant|cafe|fast_food|fuel"];
  nwr(around:250,${lat},${lng})["shop"~"supermarket|bakery|convenience"];
  node(around:60,${lat},${lng})["covered"="yes"];`;
    })
    .join('\n  ');

  const query = `[out:json][timeout:6];
(
  ${clauses}
);
out center 120;`;

  let elements: OsmPoiElement[] = [];
  for (const url of OVERPASS_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await providerFetch(url, {
        provider: 'overpass',
        timeoutMs: 4500,
        retries: 0,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'OrtingaDrive/1.0',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { elements?: OsmPoiElement[]; remark?: string };
      if (data.remark || !Array.isArray(data.elements)) continue;
      elements = data.elements;
      break;
    } catch {
      // Try next mirror
    } finally {
      clearTimeout(timer);
    }
  }
  if (elements.length === 0) return;

  for (const stop of missing) {
    const result: NearbyAmenities = {
      restroom: false,
      restaurant: false,
      cafe: false,
      fastFood: false,
      supermarket: false,
      shelter: false,
      highlights: [],
    };
    const names = new Set<string>();

    for (const el of elements) {
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (typeof lat !== 'number' || typeof lng !== 'number') continue;
      const dist = haversineDistanceM(stop.station, { lat, lng });
      if (dist > 260) continue;

      const tags = el.tags ?? {};
      const am = tags.amenity ?? '';
      const shop = tags.shop ?? '';

      if (am === 'toilets' || tags.toilets === 'yes' || am === 'fuel') result.restroom = true;
      if (am === 'restaurant') result.restaurant = true;
      if (am === 'cafe' || shop === 'bakery') result.cafe = true;
      if (am === 'fast_food') result.fastFood = true;
      if (shop === 'supermarket' || shop === 'convenience') result.supermarket = true;
      if (tags.covered === 'yes' || tags.roof === 'yes') result.shelter = true;

      if (tags.name && (am === 'restaurant' || am === 'cafe' || am === 'fast_food' || shop)) {
        names.add(tags.name);
      }
    }

    result.highlights = Array.from(names).slice(0, 3);
    stop.nearbyAmenities = result;

    const key = `amen:${stop.station.lat.toFixed(3)},${stop.station.lng.toFixed(3)}`;
    await setCachedJson(key, result, 60 * 60 * 24, kv);
  }
}
