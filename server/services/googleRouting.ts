/**
 * Route, travel time and traffic from the Google Routes API.
 *
 * The EEA terms of Google Maps Platform allow this data on our own map, except the route
 * description and the turn-by-turn steps. So neither of the two is requested here.
 */
import { haversineDistanceM } from '../../shared/physics.js';
import type { LatLng, RouteAvoidOptions } from '../../shared/types.js';
import { providerFetch } from '../lib/http.js';
import {
  MAX_ABOVE_AVERAGE,
  resampleRoutePoints,
  simplifyPolyline,
  UNLIMITED_KMH,
  type RawRoutePoint,
  type RawRouteResult,
} from './routeShape.js';
import { roadSpeeds } from './roadSpeeds.js';

const COMPUTE_ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const MAX_INTERMEDIATES = 25;
const FIELDS = [
  'routes.distanceMeters',
  'routes.duration',
  'routes.staticDuration',
  'routes.polyline.geoJsonLinestring',
  'routes.travelAdvisory.speedReadingIntervals',
].join(',');

/** How much longer a metre takes in slow or jammed traffic than on a free road. */
const TRAFFIC_WEIGHT: Record<string, number> = { SLOW: 1.8, TRAFFIC_JAM: 4 };

export interface GoogleRouting {
  apiKey: string;
  /** Counts one request against the daily limit. False: the limit is used up. */
  takeRequest: () => Promise<boolean>;
}

interface GoogleRoute {
  distanceMeters?: number;
  duration?: string;
  staticDuration?: string;
  polyline?: { geoJsonLinestring?: { coordinates?: Array<[number, number]> } };
  travelAdvisory?: {
    speedReadingIntervals?: Array<{
      startPolylinePointIndex?: number;
      endPolylinePointIndex?: number;
      speed?: string;
    }>;
  };
}

const seconds = (duration: string | undefined) => Number.parseFloat(duration ?? '') || 0;

function waypoint(p: LatLng) {
  return { location: { latLng: { latitude: p.lat, longitude: p.lng } } };
}

async function toRawRoute(route: GoogleRoute, warnings: string[]): Promise<RawRouteResult> {
  const coords = route.polyline?.geoJsonLinestring?.coordinates ?? [];
  const totalKm = (route.distanceMeters ?? 0) / 1000;
  const totalSec = seconds(route.duration);
  if (coords.length < 2 || totalKm <= 0 || totalSec <= 0) {
    throw new Error('Google lieferte keine vollständige Route.');
  }

  // Google gives no speed limits, so the roads behind the line are looked up separately.
  const road = await roadSpeeds(coords);
  const averageKmh = totalKm / (totalSec / 3600);

  const traffic: number[] = [];
  for (const interval of route.travelAdvisory?.speedReadingIntervals ?? []) {
    const weight = TRAFFIC_WEIGHT[interval.speed ?? ''];
    if (!weight) continue;
    // The end index names the last point of the stretch.
    const end = interval.endPolylinePointIndex ?? 0;
    for (let i = (interval.startPolylinePointIndex ?? 0) + 1; i <= end; i++) traffic[i] = weight;
  }

  // Share the travel time of the whole route over its parts: by road speed and traffic.
  const lengths = coords.map(([lng, lat], i) =>
    i === 0
      ? 0
      : haversineDistanceM({ lat: coords[i - 1][1], lng: coords[i - 1][0] }, { lat, lng }) / 1000,
  );
  const hours = lengths.map((km, i) => (km / (road?.[i] ?? averageKmh)) * (traffic[i] ?? 1));
  const scale = totalSec / 3600 / hours.reduce((sum, h) => sum + h, 0);

  let cumKm = 0;
  const dense: RawRoutePoint[] = coords.map(([lng, lat], i) => {
    cumKm += lengths[i];
    const avgSpeedKmh = hours[i] > 0 ? lengths[i] / (hours[i] * scale) : averageKmh;
    return {
      lat,
      lng,
      distanceKm: cumKm,
      speedKmh: Math.min(
        road?.[i] ?? avgSpeedKmh * 1.1,
        UNLIMITED_KMH,
        avgSpeedKmh * MAX_ABOVE_AVERAGE,
      ),
      avgSpeedKmh,
    };
  });

  return {
    provider: 'google',
    geometry: simplifyPolyline(coords),
    sampledPoints: resampleRoutePoints(dense, Math.max(2.5, cumKm / 78)),
    totalDistanceKm: totalKm,
    travelTimeMin: totalSec / 60,
    trafficDelayMin: Math.max(0, totalSec - (seconds(route.staticDuration) || totalSec)) / 60,
    warnings: road
      ? warnings
      : [...warnings, 'Tempolimits nicht abrufbar. Der Verbrauch ist nur grob geschätzt.'],
  };
}

export async function fetchGoogleRoutes(
  points: LatLng[],
  apiKey: string,
  options: {
    avoid?: RouteAvoidOptions;
    useLiveTraffic: boolean;
    maxAlternatives: number;
    scenic: boolean;
    departAt?: string;
  },
): Promise<RawRouteResult[]> {
  const { avoid, useLiveTraffic, maxAlternatives, scenic, departAt } = options;
  const intermediates = points.slice(1, -1);
  if (intermediates.length > MAX_INTERMEDIATES) {
    throw new Error(`Mehr als ${MAX_INTERMEDIATES} Zwischenpunkte.`);
  }

  const res = await providerFetch(COMPUTE_ROUTES_URL, {
    provider: 'google',
    timeoutMs: 14000,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': FIELDS,
    },
    body: JSON.stringify({
      origin: waypoint(points[0]),
      destination: waypoint(points[points.length - 1]),
      intermediates: intermediates.map(waypoint),
      travelMode: 'DRIVE',
      // TRAFFIC_AWARE_OPTIMAL is what the Google Maps app itself uses.
      routingPreference: useLiveTraffic ? 'TRAFFIC_AWARE_OPTIMAL' : 'TRAFFIC_UNAWARE',
      ...(useLiveTraffic ? { extraComputations: ['TRAFFIC_ON_POLYLINE'] } : {}),
      ...(departAt && useLiveTraffic ? { departureTime: departAt } : {}),
      computeAlternativeRoutes: maxAlternatives > 0 && intermediates.length === 0,
      routeModifiers: {
        avoidTolls: Boolean(avoid?.tolls),
        avoidHighways: Boolean(avoid?.highways || scenic),
        avoidFerries: Boolean(avoid?.ferriesAndCarTrains),
      },
      polylineQuality: 'HIGH_QUALITY',
      polylineEncoding: 'GEO_JSON_LINESTRING',
    }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { status?: string } } | null;
    const reason = body?.error?.status ? ` ${body.error.status}` : '';
    throw new Error(`Google Routes HTTP ${res.status}${reason}`);
  }

  const data = (await res.json()) as { routes?: GoogleRoute[] };
  const routes = (data.routes ?? []).slice(0, maxAlternatives + 1);
  if (routes.length === 0) throw new Error('Google lieferte keine Route.');

  const warnings = avoid?.borders
    ? ['Hinweis: „Grenzen vermeiden“ kennt Google Maps nicht und wurde nicht beachtet.']
    : [];
  const result: RawRouteResult[] = [];
  // One after the other: the public road-speed server takes one request at a time.
  for (const [i, route] of routes.entries()) {
    result.push(await toRawRoute(route, i === 0 ? warnings : []));
  }
  return result;
}
