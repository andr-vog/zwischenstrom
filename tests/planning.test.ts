import { describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import type { RoutePlanResponse } from '../shared/types';
import { routeStatus } from '../shared/journey';
import { calculateRawRoute } from '../server/services/routing';

const road = (lat: number) => ({
  provider: 'osrm' as const,
  warnings: [] as string[],
  trafficDelayMin: 0,
  totalDistanceKm: 330,
  travelTimeMin: 180,
  geometry: [
    [15, lat],
    [19, lat],
  ] as [number, number][],
  sampledPoints: Array.from({ length: 67 }, (_, i) => ({
    distanceKm: i * 5,
    speedKmh: 110,
    lat,
    lng: 15 + i / 15,
    elevationM: 300,
    tempC: 20,
    headwindKmh: 0,
    precipitationMm: 0,
  })),
});
vi.mock('../server/services/routing', () => ({
  calculateRouteAlternatives: async () => [road(47), road(48)],
  calculateRawRoute: vi.fn(async (points: { lat: number }[]) => road(points[1].lat)),
}));
vi.mock('../server/services/weatherElevation', () => ({
  enrichRouteWithElevationAndWeather: async (samples: unknown[]) => ({
    samples,
    warnings: [],
    weather: { source: 'manual', avgTempC: 20, avgHeadwindKmh: 0 },
  }),
}));
// Without this the test would ask the real service.
vi.mock('../server/services/liveStatus', () => ({ loadLiveStatus: async () => undefined }));
vi.mock('../server/services/amenities', () => ({ enrichStopsWithNearbyAmenities: async () => {} }));
vi.mock('../server/services/chargers', () => ({
  enrichStopsWithTomTomAvailability: async () => {},
  findCorridorChargers: async ([point]: { lat: number }[]) => ({
    provider: 'tomtom',
    warnings: [],
    chargers: ['excluded', 'chosen'].map((id, i) => ({
      id,
      name: id,
      lat: point.lat,
      lng: 17 + i / 15,
      routeKm: 150 + 5 * i,
      distanceFromRouteKm: 0,
      operator: 'IONITY',
      networkId: 'ionity',
      maxPowerKw: 350,
      stallCount: 8,
      connectorTypes: ['CCS'],
      source: 'tomtom',
    })),
  }),
}));

const app = createApiApp(() => ({}));
async function plan(lockedChargerIds: string[]) {
  const res = await app.request('/api/route/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin: { lat: 47, lng: 15 },
      destination: { lat: 47, lng: 19 },
      vehicle: DEFAULT_VEHICLES[0],
      options: DEFAULT_TRIP_OPTIONS,
      excludedChargerIds: ['excluded'],
      lockedChargerIds,
      includeAlternatives: true,
    }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as RoutePlanResponse;
}

describe('Route planning API with simulated providers', () => {
  it('reroutes every candidate and obeys the same charger rules', async () => {
    const result = await plan(['chosen']);
    expect(result.alternatives).toHaveLength(1);
    expect(calculateRawRoute).toHaveBeenCalledTimes(2);
    for (const [i, r] of [result, ...result.alternatives!].entries()) {
      expect(r.chargingStops.map((s) => s.station.id)).toEqual(['chosen']);
      expect(r.corridorChargers[0].lat).toBe(47 + i);
      expect(r.reroutedThroughChargers).toBe(true);
      expect(routeStatus(r, DEFAULT_TRIP_OPTIONS, ['chosen'])).toBe('ready');
    }
  });
  it('shows the faster route first once charging is included', async () => {
    const slowFirst = async (points: { lat: number }[]) => {
      const { sampledPoints, ...rest } = road(points[1].lat);
      const speedKmh = points[1].lat === 47 ? 105 : 110;
      return { ...rest, sampledPoints: sampledPoints.map((p) => ({ ...p, speedKmh })) };
    };
    vi.mocked(calculateRawRoute)
      .mockImplementationOnce(slowFirst)
      .mockImplementationOnce(slowFirst);
    const result = await plan(['chosen']);
    expect(result.corridorChargers[0].lat).toBe(48);
    expect(result.alternatives).toHaveLength(1);
    const [other] = result.alternatives!;
    expect(other).toMatchObject({ id: 'alt-1', label: 'Alternative 1' });
    expect(other.corridorChargers[0].lat).toBe(47);
    expect(other.summary.totalTripTimeMin).toBeGreaterThan(result.summary.totalTripTimeMin);
  });
  it('says when only the route through the chargers fell back to OSRM', async () => {
    const fallback = 'TomTom-Routing fehlgeschlagen';
    vi.mocked(calculateRawRoute).mockImplementationOnce(async (points) => ({
      ...road(points[1].lat),
      warnings: [fallback],
    }));
    expect((await plan(['chosen'])).warnings).toContain(fallback);
  });
  it('keeps an unverified route out of navigation when the detour service fails', async () => {
    vi.mocked(calculateRawRoute).mockRejectedValue(new Error('offline'));
    const result = await plan([]);
    expect(result.chargingStops.map((s) => s.station.id)).toEqual(['chosen']);
    expect(routeStatus(result, DEFAULT_TRIP_OPTIONS)).toBe('incomplete');
    expect(result.alternatives).toBeUndefined();
  });
});

const request = () =>
  new Request('http://localhost/api/route/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin: { lat: 47, lng: 15 },
      destination: { lat: 47, lng: 19 },
      vehicle: DEFAULT_VEHICLES[0],
      options: DEFAULT_TRIP_OPTIONS,
    }),
  });

it('distinguishes no route from unexpected provider failures', async () => {
  const missing = createApiApp(() => ({}), { calculateRouteAlternatives: async () => [] });
  expect((await missing.request(request())).status).toBe(422);
  const failure = createApiApp(() => ({}), {
    calculateRouteAlternatives: async () => {
      throw new Error('simulated internal error');
    },
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await failure.request(request());
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('simulated internal error');
    expect(log).toHaveBeenCalledOnce();
  } finally {
    log.mockRestore();
  }
});

it('isolates custom providers from warmed caches and tolerates missing amenities', async () => {
  const weather = vi.fn(async () => {
    throw new Error('weather unavailable');
  });
  const offline = createApiApp(() => ({}), { enrichRouteWithElevationAndWeather: weather });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect((await offline.request(request())).status).toBe(500);
    expect(weather).toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
  const partial = createApiApp(() => ({}), {
    enrichStopsWithNearbyAmenities: async () => {
      throw new Error('offline');
    },
  });
  const response = await partial.request(request());
  expect(response.status).toBe(200);
  expect(((await response.json()) as RoutePlanResponse).warnings).toContain(
    'Ausstattung der Ladestationen konnte nicht geladen werden.',
  );
});

describe('POST /api/active-route/replan for Android Auto', () => {
  it('validates input and replans from live GPS + SoC using stored KV destination', async () => {
    vi.mocked(calculateRawRoute).mockImplementation(async (points: { lat: number }[]) =>
      road(points[1].lat),
    );
    const kvStore = new Map<string, string>();
    const kv = {
      get: async (key: string) => kvStore.get(key) ?? null,
      put: async (key: string, value: string) => {
        kvStore.set(key, value);
      },
      delete: async (key: string) => {
        kvStore.delete(key);
      },
    };
    const kvApp = createApiApp(() => ({ TELEMETRY_KV: kv }));

    // Rejects invalid coordinates / missing destination
    const bad = await kvApp.request('/api/active-route/replan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 999, lng: 15, currentSocPct: 50 }),
    });
    expect(bad.status).toBe(400);

    // Seed an active route in KV with destination coordinates
    const seedRes = await kvApp.request('/api/active-route', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        originLabel: 'Graz',
        destinationLabel: 'Wien',
        destinationLat: 47,
        destinationLng: 19,
        totalDistanceKm: 330,
        etaMinutes: 200,
        startSocPct: 80,
        arrivalSocPct: 20,
        currentRoad: 'A2',
      }),
    });
    expect(seedRes.status).toBe(200);

    // Replan from current live GPS + lower SoC without repeating destination in body
    const res = await kvApp.request('/api/active-route/replan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: 47,
        lng: 15,
        currentSocPct: 55,
        batteryTempC: 12,
      }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      persistedToKv: boolean;
      route: {
        destinationLabel: string;
        destinationLat?: number;
        destinationLng?: number;
        startSocPct: number;
        nextChargerName: string | null;
        nextChargerDepartureSocPct?: number | null;
        expectedSocProfile?: Array<{ km: number; socPct: number }>;
      };
    };
    expect(data.ok).toBe(true);
    expect(data.persistedToKv).toBe(true);
    expect(data.route.destinationLabel).toBe('Wien');
    expect(data.route.destinationLat).toBe(47);
    expect(data.route.destinationLng).toBe(19);
    expect(data.route.startSocPct).toBe(55);
    expect(data.route.nextChargerName).toBeTruthy();
    expect(data.route.nextChargerDepartureSocPct).toBeGreaterThan(20);
    expect(data.route.expectedSocProfile?.length).toBeGreaterThan(1);

    // Persisted back to KV so GET /api/active-route sees the replanned route
    const getRes = await kvApp.request('/api/active-route');
    expect(getRes.status).toBe(200);
    const stored = (await getRes.json()) as { route: { startSocPct: number } };
    expect(stored.route.startSocPct).toBe(55);
  });
});
