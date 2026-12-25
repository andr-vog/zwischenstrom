import { calculateBearingDeg, calculateHeadwindKmh } from '../../shared/physics.js';
import type { RouteSample } from '../../shared/optimizer.js';
import type { TripOptions, WeatherSummary } from '../../shared/types.js';
import type { RawRoutePoint } from './routing.js';
import { providerFetch } from '../lib/http.js';
import { errorName, logEvent } from '../lib/log.js';

const FETCH_TIMEOUT_MS = 10000;

function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  return providerFetch(url, { ...init, provider: 'open-meteo', timeoutMs: FETCH_TIMEOUT_MS });
}

/**
 * Fetches real terrain elevations (m) from Open-Meteo Elevation API (100% free, no key).
 */
/** Value used when no elevation at all is available: a flat profile, i.e. no grade. */
const FLAT_FALLBACK_ELEVATION_M = 300;

/**
 * Fills missing elevations by linear interpolation over route distance; ends take the
 * nearest known value. A missing batch used to become a constant 300 m, which on an
 * alpine route created fake cliffs worth several kWh of climb or regeneration.
 */
export function fillElevationGaps(
  points: Array<Pick<RawRoutePoint, 'distanceKm'>>,
  raw: Array<number | null>,
): { elevations: number[]; missing: number } {
  const known = raw
    .map((e, i) => (e !== null && Number.isFinite(e) ? i : -1))
    .filter((i) => i >= 0);
  const missing = raw.length - known.length;
  if (known.length === 0) {
    return { elevations: raw.map(() => FLAT_FALLBACK_ELEVATION_M), missing };
  }
  const elevations = raw.map((e, i) => {
    if (e !== null && Number.isFinite(e)) return e;
    let prev = -1;
    let next = -1;
    for (const k of known) {
      if (k < i) prev = k;
      else if (k > i) {
        next = k;
        break;
      }
    }
    if (prev < 0) return raw[next] as number;
    if (next < 0) return raw[prev] as number;
    const span = points[next].distanceKm - points[prev].distanceKm;
    const t = span > 0 ? (points[i].distanceKm - points[prev].distanceKm) / span : 0.5;
    return (raw[prev] as number) + t * ((raw[next] as number) - (raw[prev] as number));
  });
  return { elevations, missing };
}

async function fetchElevations(points: RawRoutePoint[]): Promise<Array<number | null>> {
  if (points.length === 0) return [];
  const elevations: Array<number | null> = [];
  const batchSize = 85;

  for (let i = 0; i < points.length; i += batchSize) {
    const chunk = points.slice(i, i + batchSize);
    const lats = chunk.map((p) => p.lat.toFixed(5)).join(',');
    const lngs = chunk.map((p) => p.lng.toFixed(5)).join(',');
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`;
    try {
      const res = await fetchWithTimeout(url);
      if (!res.ok) throw new Error(`Elevation HTTP ${res.status}`);
      const data = (await res.json()) as { elevation?: number[] };
      if (data.elevation && data.elevation.length === chunk.length) {
        elevations.push(...data.elevation.map((e) => (Number.isFinite(e) ? e : null)));
      } else {
        elevations.push(...chunk.map(() => null));
      }
    } catch (err) {
      logEvent('warn', 'elevation_batch_failed', { error: errorName(err), points: chunk.length });
      elevations.push(...chunk.map(() => null));
    }
  }

  return elevations;
}

interface WeatherAnchor {
  distanceKm: number;
  tempC: number;
  windSpeedKmh: number;
  windFromDeg: number;
  precipitationMm: number;
}

interface HourlyForecastPayload {
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    wind_speed_10m?: number[];
    wind_direction_10m?: number[];
    precipitation?: number[];
  };
  current?: {
    temperature_2m?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    precipitation?: number;
  };
}

function findClosestHourIndex(times: string[], targetEpochMs: number): number {
  if (times.length === 0) return 0;
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < times.length; i++) {
    // Open-Meteo UTC timestamps look like "2026-12-20T18:00"
    const tMs = Date.parse(times[i].endsWith('Z') ? times[i] : `${times[i]}Z`);
    if (!Number.isFinite(tMs)) continue;
    const diff = Math.abs(tMs - targetEpochMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/** A stay on the way; the forecast for everything behind it is taken from later on. */
export interface RouteBreak {
  km: number;
  minutes: number;
}

/**
 * Fetches hourly weather (temp, wind speed, wind direction, precipitation) along 2..7 anchors
 * on the route via Open-Meteo Forecast API (100% free, no key) and picks the exact forecast hour
 * corresponding to `departureTime + estimated drive time` at each anchor!
 */
async function fetchWeatherAnchors(
  points: RawRoutePoint[],
  departureTimeMs: number,
  breaks: RouteBreak[],
): Promise<WeatherAnchor[] | null> {
  if (points.length === 0) return null;

  // Estimate cumulative drive time (ms) at each point so anchor forecasts match real arrival hour
  const cumMs: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const dKm = Math.max(0, points[i].distanceKm - points[i - 1].distanceKm);
    const spd = Math.max(30, points[i].avgSpeedKmh ?? points[i].speedKmh);
    cumMs.push(cumMs[i - 1] + (dKm / spd) * 3_600_000);
  }

  const anchorCount = Math.min(7, Math.max(2, Math.ceil(points.length / 14)));
  const anchorMeta: Array<{ pt: RawRoutePoint; arrivalMs: number }> = [];
  for (let i = 0; i < anchorCount; i++) {
    const idx = Math.min(
      points.length - 1,
      Math.round((i / Math.max(1, anchorCount - 1)) * (points.length - 1)),
    );
    anchorMeta.push({
      pt: points[idx],
      arrivalMs:
        departureTimeMs +
        (cumMs[idx] ?? 0) +
        breaks
          .filter((b) => b.km < points[idx].distanceKm)
          .reduce((sum, b) => sum + b.minutes * 60_000, 0),
    });
  }

  const lats = anchorMeta.map((a) => a.pt.lat.toFixed(4)).join(',');
  const lngs = anchorMeta.map((a) => a.pt.lng.toFixed(4)).join(',');
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lngs}&hourly=temperature_2m,wind_speed_10m,wind_direction_10m,precipitation&current=temperature_2m,wind_speed_10m,wind_direction_10m,precipitation&wind_speed_unit=kmh&forecast_days=7&timezone=UTC`;

  try {
    const res = await fetchWithTimeout(url);
    if (!res.ok) return null;
    const raw = (await res.json()) as HourlyForecastPayload | HourlyForecastPayload[];
    const arr = Array.isArray(raw) ? raw : [raw];

    return anchorMeta.map((meta, i) => {
      const entry = arr[i] ?? arr[0];
      const hourly = entry?.hourly;
      if (hourly?.time && hourly.time.length > 0) {
        const idx = findClosestHourIndex(hourly.time, meta.arrivalMs);
        return {
          distanceKm: meta.pt.distanceKm,
          tempC: hourly.temperature_2m?.[idx] ?? entry?.current?.temperature_2m ?? 15,
          windSpeedKmh: hourly.wind_speed_10m?.[idx] ?? entry?.current?.wind_speed_10m ?? 0,
          windFromDeg: hourly.wind_direction_10m?.[idx] ?? entry?.current?.wind_direction_10m ?? 0,
          precipitationMm: hourly.precipitation?.[idx] ?? entry?.current?.precipitation ?? 0,
        };
      }
      const c = entry?.current ?? {};
      return {
        distanceKm: meta.pt.distanceKm,
        tempC: typeof c.temperature_2m === 'number' ? c.temperature_2m : 15,
        windSpeedKmh: typeof c.wind_speed_10m === 'number' ? c.wind_speed_10m : 0,
        windFromDeg: typeof c.wind_direction_10m === 'number' ? c.wind_direction_10m : 0,
        precipitationMm: typeof c.precipitation === 'number' ? c.precipitation : 0,
      };
    });
  } catch (err) {
    logEvent('warn', 'weather_forecast_failed', { error: errorName(err) });
    return null;
  }
}

function interpolateAnchor(anchors: WeatherAnchor[], distanceKm: number): WeatherAnchor {
  if (anchors.length === 1 || distanceKm <= anchors[0].distanceKm) return anchors[0];
  const last = anchors[anchors.length - 1];
  if (distanceKm >= last.distanceKm) return last;

  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (distanceKm >= a.distanceKm && distanceKm <= b.distanceKm) {
      const t = (distanceKm - a.distanceKm) / Math.max(0.001, b.distanceKm - a.distanceKm);
      const diff = ((b.windFromDeg - a.windFromDeg + 540) % 360) - 180;
      const windFromDeg = (a.windFromDeg + t * diff + 360) % 360;
      return {
        distanceKm,
        tempC: a.tempC + t * (b.tempC - a.tempC),
        windSpeedKmh: a.windSpeedKmh + t * (b.windSpeedKmh - a.windSpeedKmh),
        windFromDeg,
        precipitationMm: a.precipitationMm + t * (b.precipitationMm - a.precipitationMm),
      };
    }
  }
  return last;
}

export async function enrichRouteWithElevationAndWeather(
  points: RawRoutePoint[],
  options: TripOptions,
  breaks: RouteBreak[] = [],
): Promise<{
  samples: RouteSample[];
  weather: WeatherSummary;
  warnings: string[];
  /** Fallback data was used; such results must not be cached. */
  degraded?: boolean;
}> {
  const warnings: string[] = [];

  let departureMs = Date.now();
  if (options.departureTimeIso) {
    const parsed = Date.parse(options.departureTimeIso);
    if (Number.isFinite(parsed)) {
      // Clamp to Open-Meteo 7-day forecast horizon
      const maxHorizon = Date.now() + 6.5 * 24 * 3600 * 1000;
      departureMs = Math.max(Date.now() - 3600 * 1000, Math.min(maxHorizon, parsed));
    }
  }

  const weatherMode = options.weatherMode ?? (options.useLiveWeather ? 'realtime' : 'manual');

  // Austrian / Central European monthly seasonal averages (°C, light wind)
  const SEASONAL_TEMP_BY_MONTH = [0, 2, 7, 12, 16, 20, 22, 22, 17, 11, 5, 1];
  const refMonth = new Date(departureMs).getMonth();
  const seasonalTempC = SEASONAL_TEMP_BY_MONTH[refMonth] ?? 12;

  const [rawElevations, weatherAnchors] = await Promise.all([
    fetchElevations(points),
    weatherMode === 'realtime'
      ? fetchWeatherAnchors(points, departureMs, breaks)
      : Promise.resolve(null),
  ]);

  const { elevations, missing: missingElevations } = fillElevationGaps(points, rawElevations);
  let degraded = false;
  if (missingElevations === points.length && points.length > 0) {
    degraded = true;
    warnings.push(
      'Höhenprofil nicht verfügbar — Verbrauch ohne Steigungen berechnet. Bitte später neu planen.',
    );
  } else if (missingElevations > 0) {
    degraded = true;
    warnings.push(
      `Höhendaten für ${missingElevations} von ${points.length} Punkten fehlten und wurden interpoliert.`,
    );
  }

  const useLive = weatherMode === 'realtime' && weatherAnchors && weatherAnchors.length > 0;
  if (weatherMode === 'realtime' && !useLive) {
    degraded = true;
    warnings.push(
      'Open-Meteo Live-Wetter war kurzzeitig nicht erreichbar — manuelle Wetterwerte wurden genutzt.',
    );
  }

  let tempSum = 0;
  let minTempC = Infinity;
  let maxTempC = -Infinity;
  let headwindSum = 0;
  let maxWindKmh = 0;
  let maxPrecipMm = 0;

  const samples: RouteSample[] = points.map((pt, i) => {
    const nextPt = points[Math.min(points.length - 1, i + 1)];
    const prevPt = points[Math.max(0, i - 1)];
    const bearingDeg =
      i < points.length - 1 ? calculateBearingDeg(pt, nextPt) : calculateBearingDeg(prevPt, pt);

    let tempC = weatherMode === 'seasonal' ? seasonalTempC : options.manualTempC;
    let headwindKmh =
      weatherMode === 'seasonal'
        ? 4
        : options.manualHeadwindMode === 'headwind'
          ? options.manualWindKmh
          : options.manualHeadwindMode === 'tailwind'
            ? -options.manualWindKmh
            : 0;
    let windSpeedKmh =
      weatherMode === 'seasonal'
        ? 8
        : options.manualHeadwindMode === 'calm'
          ? 0
          : options.manualWindKmh;
    let precipitationMm = 0;

    if (useLive && weatherAnchors) {
      const w = interpolateAnchor(weatherAnchors, pt.distanceKm);
      tempC = w.tempC;
      windSpeedKmh = w.windSpeedKmh;
      headwindKmh = calculateHeadwindKmh(bearingDeg, w.windSpeedKmh, w.windFromDeg);
      precipitationMm = w.precipitationMm;
    }

    tempSum += tempC;
    if (tempC < minTempC) minTempC = tempC;
    if (tempC > maxTempC) maxTempC = tempC;
    headwindSum += headwindKmh;
    if (windSpeedKmh > maxWindKmh) maxWindKmh = windSpeedKmh;
    if (precipitationMm > maxPrecipMm) maxPrecipMm = precipitationMm;

    return {
      lat: pt.lat,
      lng: pt.lng,
      distanceKm: pt.distanceKm,
      elevationM: elevations[i] ?? 300,
      speedKmh: pt.speedKmh,
      avgSpeedKmh: pt.avgSpeedKmh,
      tempC,
      headwindKmh,
      precipitationMm,
    };
  });

  const n = Math.max(1, samples.length);
  return {
    samples,
    weather: {
      source: useLive ? 'open-meteo' : 'manual',
      avgTempC: Number((tempSum / n).toFixed(1)),
      minTempC: Number((Number.isFinite(minTempC) ? minTempC : options.manualTempC).toFixed(1)),
      maxTempC: Number((Number.isFinite(maxTempC) ? maxTempC : options.manualTempC).toFixed(1)),
      avgHeadwindKmh: Number((headwindSum / n).toFixed(1)),
      maxWindKmh: Number(maxWindKmh.toFixed(1)),
      precipitationMm: Number(maxPrecipMm.toFixed(1)),
    },
    warnings,
    degraded,
  };
}
