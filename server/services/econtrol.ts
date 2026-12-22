import { haversineDistanceM } from '../../shared/physics.js';
import type { AdHocPriceInfo, ChargerAvailability, ChargerStation } from '../../shared/types.js';
import { providerFetch } from '../lib/http.js';

const ECONTROL_BASE = 'https://api.e-control.at/charge/1.0';
const FETCH_TIMEOUT_MS = 9000;

function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  return providerFetch(url, { ...init, provider: 'econtrol', timeoutMs: FETCH_TIMEOUT_MS });
}

function isInAustria(lat: number, lng: number): boolean {
  return lat >= 46.3 && lat <= 49.1 && lng >= 9.4 && lng <= 17.3;
}

/**
 * Schema-resilient extractor for E-Control station price structures (kWh / minute / session fee / text).
 */
function extractAdHocPrice(raw: Record<string, unknown>): AdHocPriceInfo | undefined {
  const toNum = (v: unknown): number | undefined => {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 10) return v;
    if (typeof v === 'string') {
      const m = v.replace(',', '.').match(/(\d+(?:\.\d+)?)/);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > 0 && n < 10) return n;
      }
    }
    return undefined;
  };

  // Search nested chargingPoints / evses / tariffs / pricing objects
  const candidates: Array<Record<string, unknown>> = [raw];
  const nestedArrays = ['chargingPoints', 'evses', 'connectors', 'tariffs', 'prices'];
  for (const key of nestedArrays) {
    const val = raw[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item === 'object') {
          candidates.push(item as Record<string, unknown>);
        }
      }
    }
  }
  for (const key of ['price', 'pricing', 'tariff', 'adHocPrice', 'adHocPricing']) {
    const val = raw[key];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      candidates.push(val as Record<string, unknown>);
    }
  }

  let pricePerKwhEur: number | undefined;
  let pricePerMinEur: number | undefined;
  let sessionFeeEur: number | undefined;
  let rawText: string | undefined;

  for (const obj of candidates) {
    // Check explicit numeric keys
    for (const k of [
      'pricePerKwh',
      'kwhPrice',
      'energyPrice',
      'priceKwh',
      'adHocPricePerKwh',
      'amountPerKwh',
    ]) {
      if (pricePerKwhEur === undefined) pricePerKwhEur = toNum(obj[k]);
    }
    for (const k of [
      'pricePerMinute',
      'minutePrice',
      'timePrice',
      'priceMin',
      'adHocPricePerMinute',
    ]) {
      if (pricePerMinEur === undefined) pricePerMinEur = toNum(obj[k]);
    }
    for (const k of ['sessionFee', 'startFee', 'flatFee', 'basePrice']) {
      if (sessionFeeEur === undefined) sessionFeeEur = toNum(obj[k]);
    }

    // Check generic price + unit pairs (e.g. { price: 0.59, unit: "kWh" } or { value: 0.49, priceType: "ENERGY" })
    const unitRaw = String(
      obj.unit ?? obj.priceUnit ?? obj.type ?? obj.priceType ?? '',
    ).toLowerCase();
    const valNum = toNum(obj.price ?? obj.value ?? obj.amount ?? obj.rate);
    if (valNum !== undefined) {
      if (unitRaw.includes('kwh') || unitRaw.includes('energy')) {
        if (pricePerKwhEur === undefined) pricePerKwhEur = valNum;
      } else if (unitRaw.includes('min') || unitRaw.includes('time')) {
        if (pricePerMinEur === undefined) pricePerMinEur = valNum;
      }
    }

    // Check free-text price descriptions (e.g. "0,59 EUR/kWh" or "0,45 €/min")
    for (const k of [
      'priceInfo',
      'pricingInfo',
      'tariffInfo',
      'adHocPriceText',
      'priceDescription',
      'description',
    ]) {
      const txt = obj[k];
      if (typeof txt === 'string' && txt.trim()) {
        if (
          !rawText &&
          (txt.includes('€') ||
            txt.toLowerCase().includes('eur') ||
            txt.toLowerCase().includes('kwh'))
        ) {
          rawText = txt.trim().slice(0, 120);
        }
        const kwhMatch = txt.replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(?:€|eur)\s*\/\s*kwh/i);
        if (kwhMatch && pricePerKwhEur === undefined) {
          pricePerKwhEur = toNum(kwhMatch[1]);
        }
        const minMatch = txt.replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(?:€|eur)\s*\/\s*min/i);
        if (minMatch && pricePerMinEur === undefined) {
          pricePerMinEur = toNum(minMatch[1]);
        }
      }
    }
  }

  if (pricePerKwhEur === undefined && pricePerMinEur === undefined && !rawText) {
    return undefined;
  }

  return {
    pricePerKwhEur,
    pricePerMinEur,
    sessionFeeEur,
    rawText,
    source: 'e-control',
  };
}

function extractAvailability(raw: Record<string, unknown>): ChargerAvailability | undefined {
  const list =
    (Array.isArray(raw.chargingPoints) ? raw.chargingPoints : null) ??
    (Array.isArray(raw.evses) ? raw.evses : null) ??
    (Array.isArray(raw.connectors) ? raw.connectors : null);
  if (!list || list.length === 0) return undefined;

  let total = 0;
  let available = 0;
  let occupied = 0;
  let outOfService = 0;
  let unknown = 0;

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const power = Number(obj.power ?? obj.maxPower ?? obj.ratedPower ?? 0);
    // Focus on DC fast points if power is reported
    if (power > 0 && power < 40) continue;
    total++;
    const st = String(obj.status ?? obj.availability ?? obj.state ?? '').toUpperCase();
    if (st.includes('AVAIL') || st === 'FREE') available++;
    else if (st.includes('OCCUP') || st.includes('CHARG') || st.includes('BUSY')) occupied++;
    else if (st.includes('OUT') || st.includes('FAULT') || st.includes('INOPERATIVE'))
      outOfService++;
    else unknown++;
  }

  if (total === 0) return undefined;
  return {
    total,
    available,
    occupied,
    outOfService,
    unknown,
    updatedAt: new Date().toISOString(),
  };
}

function extractCoords(raw: Record<string, unknown>): { lat: number; lng: number } | null {
  const lat = Number(
    raw.latitude ??
      raw.lat ??
      (raw.location as Record<string, unknown> | undefined)?.latitude ??
      (raw.coordinates as Record<string, unknown> | undefined)?.latitude,
  );
  const lng = Number(
    raw.longitude ??
      raw.lng ??
      raw.lon ??
      (raw.location as Record<string, unknown> | undefined)?.longitude ??
      (raw.coordinates as Record<string, unknown> | undefined)?.longitude,
  );
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) > 1 && Math.abs(lng) > 1) {
    return { lat, lng };
  }
  return null;
}

function unpackStationArray(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) {
    return payload.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const k of ['stations', 'chargingStations', 'results', 'content', 'items', 'data']) {
      if (Array.isArray(obj[k])) {
        return (obj[k] as unknown[]).filter((x): x is Record<string, unknown> =>
          Boolean(x && typeof x === 'object'),
        );
      }
    }
  }
  return [];
}

/**
 * Tests an E-Control Austria API key against Vienna coordinates.
 */
export async function testEControlKey(
  apiKey: string,
  referer?: string,
): Promise<{ ok: boolean; message: string; sampleCount?: number }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return { ok: false, message: 'Kein E-Control API-Key angegeben.' };
  }

  try {
    const url = `${ECONTROL_BASE}/search?latitude=48.2082&longitude=16.3738`;
    const headers: Record<string, string> = {
      Apikey: cleanKey,
      Accept: 'application/json',
    };
    if (referer) headers.Referer = referer;
    const res = await fetchWithTimeout(url, { headers });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        message: `E-Control lehnte den Request ab (HTTP ${res.status}). Prüfe API-Key & registrierte Domain (${(referer || 'ECONTROL_REFERER').replace(/^https?:\/\//, '')}). ${txt.slice(0, 80)}`,
      };
    }
    const data = await res.json();
    const stations = unpackStationArray(data);
    return {
      ok: true,
      sampleCount: stations.length,
      message: `E-Control Österreich API verbunden! (${stations.length} Stationen im Testabruf erhalten — Ad-hoc-Livepreise & AT-Belegung aktiv.)`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Verbindungsfehler zu E-Control: ${err instanceof Error ? err.message : 'Unbekannt'}`,
    };
  }
}

/**
 * Enriches Austrian charging stations with official E-Control Live Ad-hoc Prices & Availability.
 */
export async function enrichChargersWithEControl(
  stations: ChargerStation[],
  apiKey?: string,
  referer?: string,
): Promise<{ enrichedCount: number; warning?: string }> {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey || stations.length === 0) return { enrichedCount: 0 };

  const austrianStations = stations.filter((s) => isInAustria(s.lat, s.lng));
  if (austrianStations.length === 0) return { enrichedCount: 0 };

  // Query E-Control at up to 3 representative cluster centers along the Austrian corridor
  const anchorCount = Math.min(3, Math.max(1, Math.ceil(austrianStations.length / 15)));
  const anchors: ChargerStation[] = [];
  for (let i = 0; i < anchorCount; i++) {
    const idx = Math.min(
      austrianStations.length - 1,
      Math.round((i / Math.max(1, anchorCount - 1)) * (austrianStations.length - 1)),
    );
    anchors.push(austrianStations[idx]);
  }

  const ecRecords: Array<{
    lat: number;
    lng: number;
    adHocPrice?: AdHocPriceInfo;
    availability?: ChargerAvailability;
  }> = [];
  let failedOnce = false;

  await Promise.all(
    anchors.map(async (anchor) => {
      try {
        const url = `${ECONTROL_BASE}/search?latitude=${anchor.lat.toFixed(4)}&longitude=${anchor.lng.toFixed(4)}`;
        const headers: Record<string, string> = {
          Apikey: cleanKey,
          Accept: 'application/json',
        };
        if (referer) headers.Referer = referer;
        const res = await fetchWithTimeout(url, { headers });
        if (!res.ok) {
          failedOnce = true;
          return;
        }
        const payload = await res.json();
        const items = unpackStationArray(payload);
        for (const item of items) {
          const coords = extractCoords(item);
          if (!coords) continue;
          const adHocPrice = extractAdHocPrice(item);
          const availability = extractAvailability(item);
          if (adHocPrice || availability) {
            ecRecords.push({ ...coords, adHocPrice, availability });
          }
        }
      } catch {
        failedOnce = true;
      }
    }),
  );

  let enrichedCount = 0;
  for (const st of austrianStations) {
    let bestMatch: (typeof ecRecords)[number] | null = null;
    let bestDistM = 450; // match within 450m
    for (const rec of ecRecords) {
      const d = haversineDistanceM(st, rec);
      if (d < bestDistM) {
        bestDistM = d;
        bestMatch = rec;
      }
    }
    if (bestMatch) {
      if (bestMatch.adHocPrice) {
        st.adHocPrice = bestMatch.adHocPrice;
        enrichedCount++;
      }
      if (!st.availability && bestMatch.availability) {
        st.availability = bestMatch.availability;
      }
    }
  }

  return {
    enrichedCount,
    warning:
      failedOnce && ecRecords.length === 0
        ? 'E-Control API war kurzzeitig nicht erreichbar — Ladekarten-Tarife wurden zur Preisberechnung genutzt.'
        : undefined,
  };
}
