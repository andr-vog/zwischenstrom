import { haversineDistanceM } from '../../shared/physics.js';
import type { LatLng, RouteAvoidOptions } from '../../shared/types.js';
import { providerFetch } from '../lib/http.js';
import { NoRouteError, RoutingUnavailableError } from '../lib/routingErrors.js';
import { fetchGoogleRoutes, type GoogleRouting } from './googleRouting.js';
import {
  MAX_ABOVE_AVERAGE,
  OSRM_FAST_ROAD_KMH,
  OSRM_SPEED_FACTOR,
  resampleRoutePoints,
  thinPolyline,
  UNLIMITED_KMH,
  type RawRoutePoint,
  type RawRouteResult,
} from './routeShape.js';

export type { RawRoutePoint, RawRouteResult } from './routeShape.js';

const FETCH_TIMEOUT_MS = 14000;

function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  return providerFetch(url, { ...init, provider: 'routing', timeoutMs: FETCH_TIMEOUT_MS });
}

interface RouteProgress {
  pointIndex: number;
  /** Both count from the start of the route. */
  distanceInMeters?: number;
  travelTimeInSeconds?: number;
}

/** Average speed on the way to each point, from the distances and times TomTom reports. */
function averageSpeeds(progress: RouteProgress[] | undefined, points: number): number[] {
  const speeds: number[] = [];
  const known = (progress ?? []).filter(
    (p) => p.distanceInMeters !== undefined && p.travelTimeInSeconds !== undefined,
  );
  let from = 0;
  for (let k = 1; k < known.length; k++) {
    const seconds = known[k].travelTimeInSeconds! - known[from].travelTimeInSeconds!;
    const metres = known[k].distanceInMeters! - known[from].distanceInMeters!;
    // Times are whole seconds, so very short stretches are taken together.
    if ((seconds < 20 || metres <= 0) && k < known.length - 1) continue;
    if (seconds > 0 && metres > 0) {
      const kmh = (metres / seconds) * 3.6;
      for (let i = known[from].pointIndex + 1; i <= known[k].pointIndex && i < points; i++) {
        speeds[i] = kmh;
      }
    }
    from = k;
  }
  return speeds;
}

async function fetchTomTomRoutes(
  points: LatLng[],
  apiKey: string,
  avoid?: RouteAvoidOptions,
  useLiveTraffic = true,
  maxAlternatives = 0,
  scenic = false,
  departAt?: string,
): Promise<RawRouteResult[]> {
  const locations = points.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join(':');
  const buildParams = (useThrilling: boolean) => {
    const params = new URLSearchParams({
      key: apiKey,
      traffic: useLiveTraffic ? 'true' : 'false',
      travelMode: 'car',
      routeType: useThrilling ? 'thrilling' : 'fastest',
      sectionType: 'motorway',
      computeTravelTimeFor: 'all',
    });
    params.append('sectionType', 'speedLimit');
    // Distance and time along the route: the speeds that are really reached, with traffic.
    params.append('extendedRouteRepresentation', 'distance');
    params.append('extendedRouteRepresentation', 'travelTime');
    // Typical traffic of that weekday and hour; without it TomTom calculates for right now.
    if (departAt) params.set('departAt', departAt);
    if (useThrilling) {
      params.set('hilliness', 'normal');
      params.set('windingness', 'normal');
    } else if (maxAlternatives > 0 && points.length === 2) {
      params.set('maxAlternatives', String(Math.min(2, maxAlternatives)));
    }
    if (avoid?.tolls) params.append('avoid', 'tollRoads');
    if (avoid?.highways || scenic) params.append('avoid', 'motorways');
    if (avoid?.ferriesAndCarTrains) {
      params.append('avoid', 'ferries');
      params.append('avoid', 'carTrains');
    }
    if (avoid?.borders) params.append('avoid', 'borderCrossings');
    return params;
  };

  let res = await fetchWithTimeout(
    `https://api.tomtom.com/routing/1/calculateRoute/${locations}/json?${buildParams(scenic).toString()}`,
  );
  // TomTom rejects `routeType=thrilling` on very long trips (> ~900 km); fall back gracefully to
  // motorway-avoiding scenic routing before dropping to OSRM.
  if (!res.ok && scenic) {
    res = await fetchWithTimeout(
      `https://api.tomtom.com/routing/1/calculateRoute/${locations}/json?${buildParams(false).toString()}`,
    );
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`TomTom Routing HTTP ${res.status}: ${txt.slice(0, 140)}`);
  }

  const data = (await res.json()) as {
    routes?: Array<{
      summary: {
        lengthInMeters: number;
        travelTimeInSeconds: number;
        trafficDelayInSeconds?: number;
      };
      legs: Array<{
        points: Array<{ latitude: number; longitude: number }>;
      }>;
      sections?: Array<{
        startPointIndex: number;
        endPointIndex: number;
        sectionType: string;
        maxSpeedLimitInKmh?: number;
      }>;
      progress?: RouteProgress[];
    }>;
  };

  const routes = data.routes ?? [];
  if (routes.length === 0) throw new Error('TomTom lieferte keine Route.');

  return routes.map((route) => {
    const allPts: Array<{ lat: number; lng: number }> = [];
    for (const leg of route.legs) {
      for (const pt of leg.points) {
        allPts.push({ lat: pt.latitude, lng: pt.longitude });
      }
    }

    const motorwaySet = new Set<number>();
    const limits = new Map<number, number>();
    for (const sec of route.sections ?? []) {
      if (sec.sectionType === 'MOTORWAY') {
        for (let idx = sec.startPointIndex; idx <= sec.endPointIndex; idx++) {
          motorwaySet.add(idx);
        }
      }
      if (sec.sectionType === 'SPEED_LIMIT' && sec.maxSpeedLimitInKmh) {
        for (let idx = sec.startPointIndex; idx <= sec.endPointIndex; idx++) {
          // A shared point belongs to the section that ends there.
          if (!limits.has(idx)) limits.set(idx, sec.maxSpeedLimitInKmh);
        }
      }
    }

    const avgRouteSpeedKmh =
      route.summary.travelTimeInSeconds > 0
        ? route.summary.lengthInMeters / 1000 / (route.summary.travelTimeInSeconds / 3600)
        : 85;

    const reached = averageSpeeds(route.progress, allPts.length);

    const geometry: Array<[number, number]> = [];
    const dense: RawRoutePoint[] = [];
    let cumKm = 0;

    for (let i = 0; i < allPts.length; i++) {
      const p = allPts[i];
      if (i > 0) {
        cumKm += haversineDistanceM(allPts[i - 1], p) / 1000;
      }
      geometry.push([p.lng, p.lat]);
      const avgSpeedKmh = reached[i] ?? avgRouteSpeedKmh;
      const speedKmh = Math.min(
        motorwaySet.has(i) ? (limits.get(i) ?? UNLIMITED_KMH) : Math.min(100, limits.get(i) ?? 100),
        UNLIMITED_KMH,
        avgSpeedKmh * MAX_ABOVE_AVERAGE,
      );

      dense.push({
        lat: p.lat,
        lng: p.lng,
        distanceKm: cumKm,
        speedKmh,
        avgSpeedKmh,
      });
    }

    const thinGeometry = thinPolyline(geometry, 1200);
    const sampledPoints = resampleRoutePoints(dense, Math.max(2.5, cumKm / 78));

    return {
      provider: 'tomtom' as const,
      geometry: thinGeometry,
      sampledPoints,
      totalDistanceKm: route.summary.lengthInMeters / 1000,
      travelTimeMin: route.summary.travelTimeInSeconds / 60,
      trafficDelayMin: (route.summary.trafficDelayInSeconds ?? 0) / 60,
      warnings: [],
    };
  });
}

interface OsrmResponse {
  code: string;
  routes?: Array<{
    distance: number;
    duration: number;
    geometry: { coordinates: Array<[number, number]> };
    legs: Array<{
      annotation?: {
        distance?: number[];
        duration?: number[];
        speed?: number[];
      };
    }>;
  }>;
}

async function requestOsrm(url: string): Promise<Response> {
  try {
    return await fetchWithTimeout(url, { headers: { 'User-Agent': 'Zwischenstrom/1.0' } });
  } catch (err) {
    throw new RoutingUnavailableError(err);
  }
}

/** What OSRM had to leave out, as a sentence for the driver. */
function unsupportedOptionsWarning(avoid?: RouteAvoidOptions, scenic = false): string {
  const names = [
    avoid?.tolls && 'Mautstraßen',
    avoid?.highways && 'Autobahnen',
    avoid?.ferriesAndCarTrains && 'Fähren',
  ].filter((name): name is string => Boolean(name));
  const list = names.join(', ').replace(/, ([^,]*)$/, ' und $1');
  const scenicText = '„Landschaft“ nicht möglich';
  const limit = !list
    ? `ist die Route ${scenicText}`
    : `kann die Route ${list} nicht vermeiden${scenic ? ` und ist ${scenicText}` : ''}`;
  return `Hinweis: Ohne TomTom ${limit}. Geplant ist die schnellste Route.`;
}

async function fetchOsrmRoutes(
  points: LatLng[],
  avoid?: RouteAvoidOptions,
  includeAlternatives = false,
  scenic = false,
): Promise<RawRouteResult[]> {
  const coords = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const excludes: string[] = [];
  if (avoid?.tolls) excludes.push('toll');
  if (avoid?.highways || scenic) excludes.push('motorway');
  if (avoid?.ferriesAndCarTrains) excludes.push('ferry');
  const altParam = includeAlternatives && points.length === 2 ? '&alternatives=true' : '';
  const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&annotations=distance,duration,speed${altParam}`;

  const warnings: string[] = [];
  let res = await requestOsrm(excludes.length > 0 ? `${url}&exclude=${excludes.join(',')}` : url);
  // The public OSRM server answers 400 to `exclude`. A route with a note beats no route.
  if (res.status === 400 && excludes.length > 0) {
    res = await requestOsrm(url);
    warnings.push(unsupportedOptionsWarning(avoid, scenic));
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { code?: string } | null;
    // The service answered; the points just cannot be connected by road.
    if (body?.code === 'NoRoute' || body?.code === 'NoSegment') {
      throw new NoRouteError('Keine befahrbare Route gefunden.');
    }
    throw new RoutingUnavailableError(new Error(`OSRM Routing HTTP ${res.status}`));
  }

  let data: OsrmResponse;
  try {
    data = (await res.json()) as OsrmResponse;
  } catch (err) {
    throw new RoutingUnavailableError(err);
  }

  const routes = (data.routes ?? []).filter((r) => r.geometry?.coordinates?.length);
  if (routes.length === 0) {
    throw new NoRouteError('Keine befahrbare Route gefunden.');
  }

  return routes.slice(0, 3).map((route, index) => {
    const coordsList = route.geometry.coordinates;
    const segSpeedsKmh: number[] = [];
    for (const leg of route.legs) {
      const speeds = leg.annotation?.speed;
      if (speeds) {
        for (const s of speeds) {
          const kmh = s * 3.6;
          const driven = kmh >= OSRM_FAST_ROAD_KMH ? kmh / OSRM_SPEED_FACTOR : kmh;
          segSpeedsKmh.push(Math.max(20, Math.min(UNLIMITED_KMH, driven)));
        }
      }
    }

    const avgSpeedKmh = route.duration > 0 ? route.distance / 1000 / (route.duration / 3600) : 80;

    const dense: RawRoutePoint[] = [];
    let cumKm = 0;

    for (let i = 0; i < coordsList.length; i++) {
      const [lng, lat] = coordsList[i];
      if (i > 0) {
        const [pLng, pLat] = coordsList[i - 1];
        cumKm += haversineDistanceM({ lat: pLat, lng: pLng }, { lat, lng }) / 1000;
      }
      const speedKmh = i > 0 && segSpeedsKmh[i - 1] ? segSpeedsKmh[i - 1] : avgSpeedKmh;

      dense.push({
        lat,
        lng,
        distanceKm: cumKm,
        speedKmh,
      });
    }

    const thinGeometry = thinPolyline(coordsList, 1200);
    const sampledPoints = resampleRoutePoints(dense, Math.max(2.5, cumKm / 78));

    return {
      provider: 'osrm' as const,
      geometry: thinGeometry,
      sampledPoints,
      totalDistanceKm: route.distance / 1000,
      travelTimeMin: route.duration / 60,
      trafficDelayMin: 0,
      warnings: index === 0 ? warnings : [],
    };
  });
}

export async function calculateRawRoute(
  points: LatLng[],
  tomtomApiKey?: string,
  avoid?: RouteAvoidOptions,
  useLiveTraffic = true,
  scenic = false,
  departAt?: string,
  google?: GoogleRouting,
): Promise<RawRouteResult> {
  const routes = await calculateRouteAlternatives(
    points,
    tomtomApiKey,
    avoid,
    useLiveTraffic,
    0,
    scenic,
    departAt,
    google,
  );
  return routes[0];
}

export async function calculateRouteAlternatives(
  points: LatLng[],
  tomtomApiKey?: string,
  avoid?: RouteAvoidOptions,
  useLiveTraffic = true,
  maxAlternatives = 2,
  scenic = false,
  departAt?: string,
  google?: GoogleRouting,
): Promise<RawRouteResult[]> {
  const warnings: string[] = [];

  if (google) {
    const next = tomtomApiKey ? 'TomTom' : 'OSRM';
    if (!(await google.takeRequest())) {
      warnings.push(
        `Das Tageslimit für Google Maps ist erreicht. Die Route kommt heute von ${next}.`,
      );
    } else {
      try {
        return await fetchGoogleRoutes(points, google.apiKey, {
          avoid,
          useLiveTraffic,
          maxAlternatives,
          scenic,
          departAt,
        });
      } catch (err) {
        warnings.push(
          `Google-Routing fehlgeschlagen (${err instanceof Error ? err.message : 'Unbekannter Fehler'}). Die Route kommt von ${next}.`,
        );
      }
    }
  }

  if (tomtomApiKey) {
    try {
      const routes = await fetchTomTomRoutes(
        points,
        tomtomApiKey,
        avoid,
        useLiveTraffic,
        maxAlternatives,
        scenic,
        departAt,
      );
      routes[0].warnings.push(...warnings);
      return routes;
    } catch (err) {
      warnings.push(
        `TomTom-Routing fehlgeschlagen (${err instanceof Error ? err.message : 'Unbekannter Fehler'}) — Fallback auf OSRM aktiv.`,
      );
    }
  }

  if (avoid?.borders) {
    warnings.push(
      'Hinweis: „Grenzen vermeiden“ wird nur mit aktivem TomTom-Key exakt unterstützt (OSRM ignoriert Grenzfilter).',
    );
  }
  const osrmRoutes = await fetchOsrmRoutes(points, avoid, maxAlternatives > 0, scenic);
  if (osrmRoutes[0]) {
    osrmRoutes[0].warnings.push(...warnings);
  }
  return osrmRoutes;
}
