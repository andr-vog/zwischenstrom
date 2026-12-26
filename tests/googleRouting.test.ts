import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetProviderBreakers } from '../server/lib/http';
import { departAtParam } from '../server/planning/sections';
import { providerConfig } from '../server/planning/providers';
import { takeGoogleRequest } from '../server/services/googleBudget';
import { calculateRouteAlternatives } from '../server/services/routing';
import type { RoutePlanRequest } from '../shared/types';

const points = [
  { lat: 50, lng: 8 },
  { lat: 50.5, lng: 8 },
];
/** A straight line north, a point every 0.01 degrees. */
const line: Array<[number, number]> = Array.from({ length: 51 }, (_, i) => [8, 50 + i * 0.01]);

const googleRoute = {
  distanceMeters: 55_600,
  duration: '2400s',
  staticDuration: '1800s',
  polyline: { geoJsonLinestring: { coordinates: line } },
  travelAdvisory: {
    speedReadingIntervals: [
      { endPolylinePointIndex: 25, speed: 'NORMAL' },
      { startPolylinePointIndex: 25, endPolylinePointIndex: 50, speed: 'TRAFFIC_JAM' },
    ],
  },
};

/** OSRM along the same line at 104 km/h on every segment, which stands for a limit of 130. */
const osrmRoute = {
  code: 'Ok',
  routes: [
    {
      distance: 55_600,
      duration: 1900,
      geometry: { coordinates: line },
      legs: [{ annotation: { speed: line.slice(1).map(() => 104 / 3.6), distance: [] } }],
    },
  ],
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let calls: Array<{ url: string; init?: RequestInit }> = [];
function stubFetch(answer: (url: string) => Response) {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return answer(url);
  });
}

const google = { apiKey: 'test-key', takeRequest: async () => true };
const plan = (departAt?: string, budget = google) =>
  calculateRouteAlternatives(points, undefined, undefined, true, 1, false, departAt, budget);

beforeEach(() => {
  calls = [];
  resetProviderBreakers();
});
afterEach(() => vi.unstubAllGlobals());

describe('Google routing', () => {
  const answer = (url: string) =>
    url.includes('googleapis') ? json({ routes: [googleRoute] }) : json(osrmRoute);

  it('takes distance, time and traffic delay from Google', async () => {
    stubFetch(answer);
    const [route] = await plan();
    expect(route.provider).toBe('google');
    expect(route.totalDistanceKm).toBeCloseTo(55.6);
    expect(route.travelTimeMin).toBe(40);
    expect(route.trafficDelayMin).toBe(10);
    expect(route.warnings).toEqual([]);
  });

  it('drives at road speed where free and slowly in a jam', async () => {
    stubFetch(answer);
    const [route] = await plan();
    const free = route.sampledPoints.filter((p) => p.distanceKm > 3 && p.distanceKm < 25);
    const jam = route.sampledPoints.filter((p) => p.distanceKm > 33);
    for (const p of free) expect(p.speedKmh).toBeCloseTo(130, 0);
    for (const p of jam) expect(p.speedKmh).toBeLessThan(70);
  });

  it('asks for alternatives and a departure, never for description or steps', async () => {
    stubFetch(answer);
    const later = departAtParam(Date.now() + 3_600_000);
    await plan(later);
    const request = calls.find((c) => c.url.includes('googleapis'))!;
    const headers = request.init?.headers as Record<string, string>;
    expect(headers['X-Goog-Api-Key']).toBe('test-key');
    expect(headers['X-Goog-FieldMask']).not.toMatch(/steps|description|\*/);
    expect(request.url).not.toContain('test-key');
    expect(JSON.parse(request.init?.body as string)).toMatchObject({
      departureTime: later,
      computeAlternativeRoutes: true,
      routingPreference: 'TRAFFIC_AWARE_OPTIMAL',
    });
  });

  it('says so when the road speeds are missing', async () => {
    stubFetch((url) =>
      url.includes('googleapis') ? json({ routes: [googleRoute] }) : json({}, 500),
    );
    const [route] = await plan();
    expect(route.provider).toBe('google');
    expect(route.travelTimeMin).toBe(40);
    expect(route.warnings.join()).toContain('Tempolimits');
  });

  it('falls back and says why when Google refuses', async () => {
    stubFetch((url) =>
      url.includes('googleapis')
        ? json({ error: { status: 'PERMISSION_DENIED' } }, 403)
        : json(osrmRoute),
    );
    const [route] = await plan();
    expect(route.provider).toBe('osrm');
    expect(route.warnings.join()).toContain('Google-Routing fehlgeschlagen');
    expect(route.warnings.join()).toContain('PERMISSION_DENIED');
  });

  it('leaves Google alone once the daily limit is used up', async () => {
    stubFetch(answer);
    const [route] = await plan(undefined, { apiKey: 'test-key', takeRequest: async () => false });
    expect(route.provider).toBe('osrm');
    expect(route.warnings.join()).toContain('Tageslimit');
    expect(calls.some((c) => c.url.includes('googleapis'))).toBe(false);
  });
});

describe('daily limit', () => {
  it('counts per day and remembers across restarts', async () => {
    const store = new Map<string, string>([['google-routes:2030-01-01', '1']]);
    const kv = {
      get: async (k: string) => store.get(k) ?? null,
      put: async (k: string, v: string) => void store.set(k, v),
    };
    const day = new Date('2030-01-01T10:00:00Z');
    expect(await takeGoogleRequest(kv, 2, day)).toBe(true);
    expect(await takeGoogleRequest(kv, 2, day)).toBe(false);
    expect(await takeGoogleRequest(kv, 2, new Date('2030-01-02T00:00:00Z'))).toBe(true);
  });

  it('uses only the key of the server', () => {
    const req = {} as RoutePlanRequest;
    expect(providerConfig(req, {}).google).toBeUndefined();
    expect(providerConfig(req, { GOOGLE_MAPS_API_KEY: ' k ' }).google?.apiKey).toBe('k');
  });
});
