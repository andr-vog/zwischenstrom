import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app';
import { findNearbyDestinationChargers } from '../server/services/chargers';
import { calculateRouteAlternatives } from '../server/services/routing';
import { resetProviderBreakers } from '../server/lib/http';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { DEFAULT_VEHICLES } from '../shared/vehicles';

const originalFetch = globalThis.fetch;
const points = [
  { lat: 47, lng: 15 },
  { lat: 47, lng: 16 },
];
const noAvoid = { tolls: false, highways: false, ferriesAndCarTrains: false, borders: false };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const osrmOk = () =>
  json({
    code: 'Ok',
    routes: [
      {
        distance: 76000,
        duration: 3600,
        geometry: {
          coordinates: [
            [15, 47],
            [16, 47],
          ],
        },
        legs: [{ annotation: { speed: [21] } }],
      },
    ],
  });

function stubFetch(answer: (url: string) => Response | Promise<Response>) {
  const urls: string[] = [];
  globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    urls.push(url);
    return answer(url);
  }) as typeof fetch;
  return urls;
}

const offline = () => Promise.reject(new TypeError('fetch failed'));
const rejectExclude = (url: string) =>
  url.includes('exclude=')
    ? json({ code: 'InvalidValue', message: 'Exclude flag combination is not supported.' }, 400)
    : osrmOk();

beforeEach(() => {
  resetProviderBreakers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('OSRM server without exclude support', () => {
  it('plans without the option and says what it could not avoid', async () => {
    const urls = stubFetch(rejectExclude);
    const [route] = await calculateRouteAlternatives(points, undefined, {
      ...noAvoid,
      tolls: true,
      highways: true,
      ferriesAndCarTrains: true,
    });
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain('exclude=toll,motorway,ferry');
    expect(urls[1]).not.toContain('exclude=');
    expect(route.warnings).toContain(
      'Hinweis: Ohne TomTom kann die Route Mautstraßen, Autobahnen und Fähren nicht vermeiden. Geplant ist die schnellste Route.',
    );
  });

  it('says that the scenic route is not available', async () => {
    stubFetch(rejectExclude);
    const [route] = await calculateRouteAlternatives(points, undefined, noAvoid, true, 0, true);
    expect(route.warnings).toContain(
      'Hinweis: Ohne TomTom ist die Route „Landschaft“ nicht möglich. Geplant ist die schnellste Route.',
    );
  });

  it('names both when a scenic route should also avoid tolls', async () => {
    stubFetch(rejectExclude);
    const [route] = await calculateRouteAlternatives(
      points,
      undefined,
      { ...noAvoid, tolls: true },
      true,
      0,
      true,
    );
    expect(route.warnings).toContain(
      'Hinweis: Ohne TomTom kann die Route Mautstraßen nicht vermeiden und ist „Landschaft“ nicht möglich. Geplant ist die schnellste Route.',
    );
  });
});

const planRequest = {
  origin: points[0],
  destination: points[1],
  vehicle: DEFAULT_VEHICLES[0],
  options: DEFAULT_TRIP_OPTIONS,
};
const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const ROUTING_DOWN =
  'Der Routing-Dienst antwortet gerade nicht. Bitte in ein paar Minuten erneut versuchen.';

describe('routing does not answer', () => {
  it.each([
    ['is unreachable', offline],
    ['times out', () => Promise.reject(new DOMException('slow', 'TimeoutError'))],
    ['answers with a server error', () => new Response('oops', { status: 500 })],
    ['answers with something unreadable', () => new Response('<html>', { status: 200 })],
  ])('tells the planner when the service %s', async (_name, answer) => {
    stubFetch(answer);
    const res = await createApiApp(() => ({})).request('/api/route/plan', post(planRequest));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: ROUTING_DOWN });
  });

  it('tells Android Auto when replanning', async () => {
    stubFetch(offline);
    const res = await createApiApp(() => ({})).request(
      '/api/active-route/replan',
      post({ ...points[0], currentSocPct: 60, destinationLat: 47, destinationLng: 16 }),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: ROUTING_DOWN });
  });

  it('keeps "no route" apart from a service that is down', async () => {
    stubFetch(() => json({ code: 'NoRoute', message: 'Impossible route between points' }, 400));
    const res = await createApiApp(() => ({})).request('/api/route/plan', post(planRequest));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'Keine befahrbare Route gefunden.' });
  });
});

describe('destination charger search', () => {
  const nearby = () =>
    createApiApp(() => ({})).request('/api/chargers/nearby', post({ lat: 47, lng: 15 }));

  it('reports a failed search instead of "none found"', async () => {
    stubFetch(offline);
    const res = await nearby();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      ok: false,
      chargers: [],
      error: 'Die Ladesäulen-Suche antwortet gerade nicht. Bitte später erneut versuchen.',
    });
  });

  it('answers "none found" when Overpass finds nothing', async () => {
    stubFetch(() => json({ elements: [] }));
    const res = await nearby();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, chargers: [] });
  });

  it('treats an Overpass runtime error without elements as failed', async () => {
    stubFetch(() => json({ elements: [], remark: 'runtime error: Query timed out' }));
    expect(await findNearbyDestinationChargers(47, 15)).toEqual({ chargers: [], failed: true });
  });

  it('trusts an empty TomTom answer when Overpass fails', async () => {
    stubFetch((url) => (url.includes('tomtom') ? json({ results: [] }) : offline()));
    expect(await findNearbyDestinationChargers(47, 15, 1600, 'demo-key')).toEqual({
      chargers: [],
      failed: false,
    });
  });
});
