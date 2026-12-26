import { afterEach, expect, it, vi } from 'vitest';
import { clearTomTomCellCache, findCorridorChargers } from '../server/services/chargers';
import { resetProviderBreakers } from '../server/lib/http';
import { syntheticSamples } from './support/syntheticRoute';
import { routeStatus } from '../shared/journey';

afterEach(() => {
  vi.unstubAllGlobals();
  resetProviderBreakers();
  clearTomTomCellCache();
});
const road = syntheticSamples(556);
const tags = { 'socket:type2_combo': '4', 'socket:type2_combo:output': '150 kW' };
it('keeps stations late on a 556 km corridor including OSM areas', async () => {
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    // MobiData BW is asked first and has nothing outside Germany.
    if (url.includes('mobidata')) return Response.json({ items: [], total_count: 0 });
    const query = new URLSearchParams(String(init.body)).get('data')!;
    const noise = Array.from({ length: 250 }, (_, id) => ({ id, lat: 47.2, lon: 15, tags }));
    const elements = [
      ...noise,
      { id: 333, lat: 47, lon: 16, tags },
      { type: 'way', id: 333, center: { lat: 47, lon: 22 }, tags },
    ];
    return Response.json({
      elements: query.includes('out body 250') ? elements.slice(0, 250) : elements,
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  const result = await findCorridorChargers(road, 50);
  expect(result.chargers.map((s) => s.id)).toEqual(['osm-333', 'osm-way-333']);
  expect(result.chargers[1].routeKm).toBeGreaterThan(500);
  const overpass = fetchMock.mock.calls.find(([url]) => url.includes('overpass'))!;
  expect(decodeURIComponent(String(overpass[1].body))).toContain('out body center;');
});
it('distinguishes provider timeouts from a valid empty result', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({ remark: 'runtime error: timeout', elements: [] }),
  );
  const failure = await findCorridorChargers(road, 50);
  expect(failure.provider).toBe('none');
  expect(failure.warnings.join(' ')).toContain('erneut versuchen');
  vi.stubGlobal('fetch', async () => Response.json({ elements: [] }));
  const empty = await findCorridorChargers(road, 50);
  expect(empty.warnings.join(' ')).toContain('keine passenden CCS');
});
it('blocks navigation for the negative arrival shown on mobile', () => {
  const summary = { arrivalSocPct: -89 } as Parameters<typeof routeStatus>[0]['summary'];
  const profile = [{ socPct: 78 }, { socPct: -89 }] as Parameters<typeof routeStatus>[0]['profile'];
  expect(
    routeStatus(
      {
        summary,
        chargingStops: [],
        profile,
        geometry: [
          [15, 47],
          [22, 47],
        ],
        reroutedThroughChargers: false,
      },
      { minDestinationSocPct: 10, minChargerArrivalSocPct: 10 },
    ),
  ).toBe('unreachable');
});

it('keeps TomTom corridor search within Cloudflare Workers subrequest budget (no speculative availability flood)', async () => {
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(url);
      return Response.json({
        results: [
          {
            id: 'tt-1',
            poi: { name: 'IONITY Liezen', brands: [{ name: 'IONITY' }] },
            position: { lat: 47.0, lon: 16.0 },
            chargingPark: {
              connectors: [
                { connectorType: 'IEC62196Type2CCS', ratedPowerKW: 350, currentType: 'DC' },
              ],
            },
            dataSources: { chargingAvailability: { id: 'avail-1' } },
          },
        ],
      });
    }),
  );
  const res = await findCorridorChargers(road, 100, 'test-key');
  expect(res.provider).toBe('tomtom');
  expect(res.chargers.length).toBeGreaterThan(0);
  expect(urls.length).toBeLessThanOrEqual(6);
  expect(urls.some((u) => u.includes('chargingAvailability'))).toBe(false);

  // Re-running on a slightly dragged route reuses quantized TomTom cells with zero extra API calls
  const countBefore = urls.length;
  const draggedRoad = road.map((p) => ({ ...p, lat: p.lat + 0.01 }));
  const res2 = await findCorridorChargers(draggedRoad, 100, 'test-key');
  expect(res2.chargers.length).toBeGreaterThan(0);
  expect(urls.length).toBe(countBefore);
});

it('supplements missing corridor stretches with Overpass when some TomTom anchors hit 429', async () => {
  let tomtomCalls = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('api.tomtom.com')) {
        tomtomCalls += 1;
        if (tomtomCalls === 1) {
          return Response.json({
            results: [
              {
                id: 'tt-early',
                poi: { name: 'IONITY Early', brands: [{ name: 'IONITY' }] },
                position: { lat: 47.0, lon: 16.0 },
                chargingPark: {
                  connectors: [
                    { connectorType: 'IEC62196Type2CCS', ratedPowerKW: 350, currentType: 'DC' },
                  ],
                },
              },
            ],
          });
        }
        return new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '0' } });
      }
      // Overpass fallback fills the late corridor stretch
      return Response.json({
        elements: [{ id: 999, lat: 47.0, lon: 21.5, tags }],
      });
    }),
  );

  const res = await findCorridorChargers(road, 100, 'test-key-429');
  expect(res.provider).toBe('mixed');
  expect(res.chargers.some((c) => c.id === 'tt-tt-early')).toBe(true);
  expect(res.chargers.some((c) => c.id === 'osm-999')).toBe(true);
});
