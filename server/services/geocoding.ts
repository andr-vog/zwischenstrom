import type { PlaceSuggestion } from '../../shared/types.js';
import { providerFetch } from '../lib/http.js';

const FETCH_TIMEOUT_MS = 8000;

function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  return providerFetch(url, { ...init, provider: 'geocoding', timeoutMs: FETCH_TIMEOUT_MS });
}

async function searchTomTom(query: string, apiKey: string): Promise<PlaceSuggestion[]> {
  const params = new URLSearchParams({
    key: apiKey,
    limit: '6',
    language: 'de-DE',
    lat: '50.1109',
    lon: '8.6821',
    countrySet: 'DE,AT,CH,IT,SI,CZ,SK,HU,HR,FR,NL,BE,LU',
  });
  const url = `https://api.tomtom.com/search/2/search/${encodeURIComponent(query)}.json?${params.toString()}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) {
    throw new Error(`TomTom Search HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    results?: Array<{
      id?: string;
      poi?: { name?: string };
      address?: {
        freeformAddress?: string;
        municipality?: string;
        country?: string;
      };
      position?: { lat: number; lon: number };
    }>;
  };

  return (data.results ?? [])
    .filter((r) => r.position)
    .map((r, idx) => {
      const label = r.poi?.name || r.address?.freeformAddress || r.address?.municipality || query;
      const sublabel = r.poi?.name ? r.address?.freeformAddress : r.address?.country;
      return {
        id: r.id || `tt-${idx}`,
        label,
        sublabel,
        lat: r.position!.lat,
        lng: r.position!.lon,
        source: 'tomtom' as const,
      };
    });
}

async function searchPhoton(query: string): Promise<PlaceSuggestion[]> {
  const params = new URLSearchParams({
    q: query,
    limit: '6',
    lang: 'de',
    lat: '50.1109',
    lon: '8.6821',
  });
  const url = `https://photon.komoot.io/api/?${params.toString()}`;
  const res = await fetchWithTimeout(url, {
    headers: { 'User-Agent': 'Zwischenstrom/1.0' },
  });
  if (!res.ok) {
    throw new Error(`Photon HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    features?: Array<{
      geometry?: { coordinates?: [number, number] };
      properties?: {
        osm_id?: number;
        name?: string;
        street?: string;
        housenumber?: string;
        city?: string;
        postcode?: string;
        state?: string;
        country?: string;
      };
    }>;
  };

  return (data.features ?? [])
    .filter((f) => f.geometry?.coordinates && f.geometry.coordinates.length >= 2)
    .map((f, idx) => {
      const p = f.properties ?? {};
      const streetPart = [p.street, p.housenumber].filter(Boolean).join(' ');
      const label = p.name || streetPart || p.city || query;
      const subParts = [
        p.name && streetPart ? streetPart : null,
        [p.postcode, p.city].filter(Boolean).join(' '),
        p.state,
        p.country,
      ].filter((v) => v && v !== label);

      return {
        id: `ph-${p.osm_id ?? idx}-${idx}`,
        label,
        sublabel: subParts.join(', '),
        lat: f.geometry!.coordinates![1],
        lng: f.geometry!.coordinates![0],
        source: 'photon' as const,
      };
    });
}

async function searchNominatim(query: string): Promise<PlaceSuggestion[]> {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    limit: '6',
    'accept-language': 'de',
  });
  const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
  const res = await fetchWithTimeout(url, {
    headers: { 'User-Agent': 'Zwischenstrom/1.0 (open-source-ev-planner)' },
  });
  if (!res.ok) {
    throw new Error(`Nominatim HTTP ${res.status}`);
  }
  const data = (await res.json()) as Array<{
    place_id: number;
    display_name: string;
    lat: string;
    lon: string;
  }>;

  return data.map((item) => {
    const parts = item.display_name.split(',').map((s) => s.trim());
    return {
      id: `nom-${item.place_id}`,
      label: parts[0] || item.display_name,
      sublabel: parts.slice(1, 4).join(', '),
      lat: Number(item.lat),
      lng: Number(item.lon),
      source: 'nominatim' as const,
    };
  });
}

export async function geocodePlaces(
  query: string,
  tomtomApiKey?: string,
): Promise<PlaceSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  if (tomtomApiKey) {
    try {
      const results = await searchTomTom(trimmed, tomtomApiKey);
      if (results.length > 0) return results;
    } catch {
      // Fall through to Photon
    }
  }

  try {
    const results = await searchPhoton(trimmed);
    if (results.length > 0) return results;
  } catch {
    // Fall through to Nominatim
  }

  try {
    return await searchNominatim(trimmed);
  } catch {
    return [];
  }
}

export interface ReverseGeocodeResult {
  label: string;
  address?: string;
  lat: number;
  lng: number;
  source: 'tomtom' | 'photon' | 'nominatim' | 'coords';
}

async function reverseTomTom(
  lat: number,
  lng: number,
  apiKey: string,
): Promise<ReverseGeocodeResult | null> {
  const params = new URLSearchParams({
    key: apiKey,
    language: 'de-DE',
    returnSpeedLimit: 'false',
  });
  const url = `https://api.tomtom.com/search/2/reverseGeocode/${lat.toFixed(6)},${lng.toFixed(6)}.json?${params.toString()}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`TomTom Reverse HTTP ${res.status}`);
  const data = (await res.json()) as {
    addresses?: Array<{
      address?: {
        freeformAddress?: string;
        streetNameAndNumber?: string;
        streetName?: string;
        municipality?: string;
        municipalitySubdivision?: string;
        countryCode?: string;
      };
    }>;
  };
  const addr = data.addresses?.[0]?.address;
  if (!addr) return null;
  const primary =
    addr.streetNameAndNumber ||
    addr.streetName ||
    addr.municipalitySubdivision ||
    addr.municipality;
  const label =
    primary && addr.municipality && primary !== addr.municipality
      ? `${primary}, ${addr.municipality}`
      : addr.freeformAddress || primary || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  return {
    label,
    address: addr.freeformAddress || label,
    lat,
    lng,
    source: 'tomtom',
  };
}

async function reversePhoton(lat: number, lng: number): Promise<ReverseGeocodeResult | null> {
  const url = `https://photon.komoot.io/reverse?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`;
  const res = await fetchWithTimeout(url, {
    headers: { 'User-Agent': 'Zwischenstrom/1.0' },
  });
  if (!res.ok) throw new Error(`Photon Reverse HTTP ${res.status}`);
  const data = (await res.json()) as {
    features?: Array<{
      properties?: {
        name?: string;
        street?: string;
        housenumber?: string;
        city?: string;
        town?: string;
        village?: string;
        state?: string;
        country?: string;
      };
    }>;
  };
  const p = data.features?.[0]?.properties;
  if (!p) return null;
  const streetPart = [p.street, p.housenumber].filter(Boolean).join(' ');
  const place = p.city || p.town || p.village || p.state;
  const primary = p.name || streetPart || place;
  if (!primary) return null;
  const label = place && primary !== place ? `${primary}, ${place}` : primary;
  const address = [primary, place, p.country]
    .filter((v, i, a) => v && a.indexOf(v) === i)
    .join(', ');
  return { label, address, lat, lng, source: 'photon' };
}

async function reverseNominatim(lat: number, lng: number): Promise<ReverseGeocodeResult | null> {
  const params = new URLSearchParams({
    lat: lat.toFixed(6),
    lon: lng.toFixed(6),
    format: 'jsonv2',
    zoom: '16',
    'accept-language': 'de',
  });
  const url = `https://nominatim.openstreetmap.org/reverse?${params.toString()}`;
  const res = await fetchWithTimeout(url, {
    headers: { 'User-Agent': 'Zwischenstrom/1.0 (open-source-ev-planner)' },
  });
  if (!res.ok) throw new Error(`Nominatim Reverse HTTP ${res.status}`);
  const data = (await res.json()) as {
    name?: string;
    display_name?: string;
    address?: {
      road?: string;
      house_number?: string;
      city?: string;
      town?: string;
      village?: string;
      municipality?: string;
    };
  };
  const a = data.address;
  const streetPart = [a?.road, a?.house_number].filter(Boolean).join(' ');
  const city = a?.city || a?.town || a?.village || a?.municipality;
  const primary = data.name || streetPart || city || data.display_name?.split(',')[0]?.trim();
  if (!primary) return null;
  const label = city && primary !== city ? `${primary}, ${city}` : primary;
  return {
    label,
    address: data.display_name || label,
    lat,
    lng,
    source: 'nominatim',
  };
}

export async function reverseGeocode(
  lat: number,
  lng: number,
  tomtomApiKey?: string,
): Promise<ReverseGeocodeResult> {
  // Prefer free OSM reverse-geocoders (Photon -> Nominatim) first so interactive map clicks
  // and route-drag waypoints never burn TomTom's 5 QPS / daily routing & charger quota.
  try {
    const hit = await reversePhoton(lat, lng);
    if (hit) return hit;
  } catch {
    // Fall through to Nominatim
  }

  try {
    const hit = await reverseNominatim(lat, lng);
    if (hit) return hit;
  } catch {
    // Fall through to TomTom (optional last resort)
  }

  if (tomtomApiKey) {
    try {
      const hit = await reverseTomTom(lat, lng, tomtomApiKey);
      if (hit) return hit;
    } catch {
      // Fall through to coordinate string
    }
  }

  const coords = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  return { label: coords, address: coords, lat, lng, source: 'coords' };
}
