import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app';
import { calculateRouteAlternatives } from '../server/services/routing';
import { planTrip } from '../server/planning/plan';
import type { PlanningProviders } from '../server/planning/providers';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('GET /api/reverse-geocode', () => {
  it('rejects missing or out-of-range coordinates with 400', async () => {
    const app = createApiApp(() => ({}));
    const bad1 = await app.request('/api/reverse-geocode?lat=abc&lng=15.4');
    expect(bad1.status).toBe(400);
    const bad2 = await app.request('/api/reverse-geocode?lat=95&lng=15.4');
    expect(bad2.status).toBe(400);
  });

  it('resolves coordinates via Photon and falls back cleanly when providers fail', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes('photon.komoot.io/reverse')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                properties: {
                  name: 'Schlossberg',
                  city: 'Graz',
                  country: 'Österreich',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('err', { status: 502 });
    }) as typeof fetch;

    const app = createApiApp(() => ({}));
    const res = await app.request('/api/reverse-geocode?lat=47.0766&lng=15.4376');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      place: { label: string; source: string; lat: number; lng: number };
    };
    expect(body.ok).toBe(true);
    expect(body.place.label).toBe('Schlossberg, Graz');
    expect(body.place.source).toBe('photon');

    // Coordinate fallback when all reverse geocoders fail
    globalThis.fetch = vi.fn(async () => new Response('down', { status: 503 })) as typeof fetch;
    const fallbackRes = await app.request('/api/reverse-geocode?lat=47.0766&lng=15.4376');
    expect(fallbackRes.status).toBe(200);
    const fallbackBody = (await fallbackRes.json()) as {
      ok: boolean;
      place: { label: string; source: string };
    };
    expect(fallbackBody.ok).toBe(true);
    expect(fallbackBody.place.source).toBe('coords');
    expect(fallbackBody.place.label).toBe('47.0766, 15.4376');
  });
});

describe('Scenic routing mode', () => {
  it('requests TomTom thrilling + avoid=motorways when scenic=true, with graceful fallback', async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      return new Response(
        JSON.stringify({
          routes: [
            {
              summary: {
                lengthInMeters: 42000,
                travelTimeInSeconds: 2700,
                trafficDelayInSeconds: 0,
              },
              legs: [
                {
                  points: [
                    { latitude: 47.07, longitude: 15.43 },
                    { latitude: 47.25, longitude: 15.2 },
                  ],
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const routes = await calculateRouteAlternatives(
      [
        { lat: 47.07, lng: 15.43 },
        { lat: 47.25, lng: 15.2 },
      ],
      'demo-tomtom-key',
      { tolls: false, highways: false, ferriesAndCarTrains: false, borders: false },
      true,
      1,
      true,
    );

    expect(routes).toHaveLength(1);
    expect(requestedUrls[0]).toContain('routeType=thrilling');
    expect(requestedUrls[0]).toContain('hilliness=normal');
    expect(requestedUrls[0]).toContain('windingness=normal');
    expect(requestedUrls[0]).toContain('avoid=motorways');
  });

  it('adds exclude=motorway on OSRM fallback when scenic=true', async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      return new Response(
        JSON.stringify({
          code: 'Ok',
          routes: [
            {
              distance: 45000,
              duration: 3000,
              geometry: {
                coordinates: [
                  [15.43, 47.07],
                  [15.2, 47.25],
                ],
              },
              legs: [{ annotation: { speed: [16] } }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const routes = await calculateRouteAlternatives(
      [
        { lat: 47.07, lng: 15.43 },
        { lat: 47.25, lng: 15.2 },
      ],
      undefined,
      { tolls: false, highways: false, ferriesAndCarTrains: false, borders: false },
      true,
      0,
      true,
    );

    expect(routes).toHaveLength(1);
    expect(requestedUrls[0]).toContain('exclude=motorway');
  });

  it('passes scenic=true from planTrip when routeOptimizationGoal is scenic', async () => {
    const calcAlt = vi.fn<PlanningProviders['calculateRouteAlternatives']>(async () => [
      {
        provider: 'osrm' as const,
        warnings: [] as string[],
        trafficDelayMin: 0,
        totalDistanceKm: 40,
        travelTimeMin: 45,
        geometry: [
          [15.43, 47.07],
          [15.2, 47.25],
        ] as [number, number][],
        sampledPoints: [
          { distanceKm: 0, speedKmh: 70, lat: 47.07, lng: 15.43 },
          { distanceKm: 40, speedKmh: 70, lat: 47.25, lng: 15.2 },
        ],
      },
    ]);

    const providers: PlanningProviders = {
      calculateRouteAlternatives: calcAlt,
      calculateRawRoute: vi.fn(),
      findCorridorChargers: vi.fn(async () => ({
        provider: 'overpass' as const,
        warnings: [],
        chargers: [],
      })),
      enrichStopsWithTomTomAvailability: vi.fn(async () => {}),
      enrichChargersWithEControl: vi.fn(async () => ({ enrichedCount: 0 })),
      enrichRouteWithElevationAndWeather: vi.fn<
        PlanningProviders['enrichRouteWithElevationAndWeather']
      >(async (pts) => ({
        samples: pts.map((p) => ({
          ...p,
          elevationM: 400,
          tempC: 18,
          headwindKmh: 0,
          precipitationMm: 0,
        })),
        warnings: [],
        weather: {
          source: 'manual' as const,
          avgTempC: 18,
          minTempC: 18,
          maxTempC: 18,
          avgHeadwindKmh: 0,
          maxWindKmh: 0,
          precipitationMm: 0,
        },
      })),
      enrichStopsWithNearbyAmenities: vi.fn(async () => {}),
    };

    await planTrip(
      {
        origin: { lat: 47.07, lng: 15.43, label: 'Graz' },
        destination: { lat: 47.25, lng: 15.2, label: 'Voitsberg' },
        vehicle: DEFAULT_VEHICLES[0],
        options: { ...DEFAULT_TRIP_OPTIONS, routeOptimizationGoal: 'scenic' },
      },
      {},
      providers,
    );

    expect(calcAlt).toHaveBeenCalledTimes(1);
    expect(calcAlt.mock.calls[0][5]).toBe(true);
  });
});
