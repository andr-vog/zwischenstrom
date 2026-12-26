import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearTomTomCellCache, findCorridorChargers } from '../server/services/chargers';
import { resetMobidataCache, searchMobidataAlongRoute } from '../server/services/mobidataChargers';
import { resetProviderBreakers } from '../server/lib/http';

/** Invented road heading east, about 76 km. */
const road = Array.from({ length: 11 }, (_, i) => ({
  lat: 50,
  lng: 9 + i * 0.106,
  distanceKm: i * 7.6,
})) as Parameters<typeof findCorridorChargers>[0];

const evse = (uid: string, kw = 300, type = 'DC', standard = 'IEC_62196_T2_COMBO') => ({
  uid,
  status: 'STATIC',
  connectors: [{ standard, power_type: type, max_electric_power: kw * 1000 }],
});
const location = (
  operator: string,
  evses: Array<ReturnType<typeof evse>>,
  over: { lat?: number; lon?: number; source?: string; city?: string } = {},
) => ({
  // Stable like on the real service, where overlapping boxes report a location twice.
  id: [operator, over.source, over.lat, over.lon, ...evses.map((e) => e.uid)].join(':'),
  source: over.source ?? 'bnetza_api',
  operator: { name: operator },
  address: 'Beispielweg 1',
  postal_code: '00000',
  city: over.city ?? 'Musterstadt',
  coordinates: { lat: over.lat ?? 50.001, lon: over.lon ?? 9.3 },
  evses,
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
const page = (items: unknown[], total = items.length) => json({ items, total_count: total });
const osmCharger = {
  id: 7,
  lat: 50,
  lon: 9.5,
  tags: { 'socket:type2_combo': '4', 'socket:type2_combo:output': '150 kW' },
};

/** Stubs fetch; MobiData and Overpass answer separately. */
function stub(
  mobidata: (url: URL, signal: AbortSignal) => Response | Promise<Response>,
  overpass: () => Response = () => json({ elements: [osmCharger] }),
  tomtom: () => Response = () => json({}, 500),
) {
  const calls = { mobidata: [] as URL[], overpass: 0 };
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (url.host.includes('mobidata')) {
      calls.mobidata.push(url);
      return mobidata(url, init.signal!);
    }
    if (url.host.includes('tomtom')) return tomtom();
    calls.overpass += 1;
    return overpass();
  });
  return calls;
}
/** A request that only ends when it is aborted. */
const hang = (signal: AbortSignal) =>
  new Promise<Response>((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason)),
  );

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetProviderBreakers();
  resetMobidataCache();
  clearTomTomCellCache();
});

describe('reading MobiData BW locations', () => {
  it('keeps only fast DC sites close to the route', async () => {
    stub(() =>
      page([
        location('EnBW mobility+ AG und Co.KG', [
          evse('a', 150),
          evse('b', 300),
          evse('ac', 22, 'AC_3_PHASE'),
        ]),
        location('Slow GmbH', [evse('c', 49)], { lon: 9.4 }),
        location('Chademo GmbH', [evse('d', 100, 'DC', 'CHADEMO')], { lon: 9.5 }),
        location('Far GmbH', [evse('e')], { lat: 50.09 }),
        location('Planned GmbH', [{ ...evse('f'), status: 'PLANNED' }], { lon: 9.6 }),
      ]),
    );
    const { stations, partial } = await searchMobidataAlongRoute(road);
    expect(partial).toBe(false);
    expect(stations).toEqual([
      expect.objectContaining({
        name: 'EnBW Musterstadt',
        operator: 'EnBW',
        networkId: 'smatrics',
        address: 'Beispielweg 1, 00000 Musterstadt',
        maxPowerKw: 300,
        stallCount: 2,
        connectorTypes: ['CCS'],
        source: 'mobidata',
      }),
    ]);
    expect(stations[0].routeKm).toBeGreaterThan(15);
    expect(stations[0].distanceFromRouteKm).toBeLessThan(0.2);
  });

  it('shows one entry per site, however many sources and columns report it', async () => {
    stub(() =>
      page([
        // The register lists two charging columns of one site separately.
        location('BP Europa SE', [evse('1'), evse('2')]),
        location('BP Europa SE', [evse('3'), evse('4')], { lat: 50.0012 }),
        location('Aral pulse', [evse('5'), evse('6'), evse('7')], { source: 'feed' }),
        location('Stadtwerke Beispiel GmbH', [evse('8')]),
        location('Stadtwerke Beispiel', [evse('9'), evse('10')], { source: 'feed' }),
        location('Other Energy', [evse('11')]),
      ]),
    );
    const { stations } = await searchMobidataAlongRoute(road);
    expect(stations.map((s) => [s.operator, s.stallCount]).sort()).toEqual([
      ['Aral pulse', 4],
      ['Other Energy', 1],
      ['Stadtwerke Beispiel', 2],
    ]);
  });

  it('loads further pages of a crowded box', async () => {
    const calls = stub((url) =>
      url.searchParams.get('offset') === '0'
        ? page([location('IONITY', [evse('1')])], 1500)
        : page([location('Fastned', [evse('2')], { lon: 9.6 })], 1500),
    );
    const { stations } = await searchMobidataAlongRoute(road);
    expect(stations.map((s) => s.operator)).toEqual(['IONITY', 'Fastned']);
    expect(calls.mobidata.map((u) => u.searchParams.get('offset'))).toContain('1000');
  });

  it('keeps the best 110 sites', async () => {
    stub(() =>
      page(
        Array.from({ length: 130 }, (_, i) =>
          location(`Operator ${i}x`, [evse(String(i), 100 + i)], { lon: 9 + i * 0.008 }),
        ),
      ),
    );
    const { stations } = await searchMobidataAlongRoute(road);
    expect(stations).toHaveLength(110);
    expect(Math.min(...stations.map((s) => s.maxPowerKw))).toBe(120);
  });

  it('answers the same route from the cache', async () => {
    const calls = stub(() => page([location('IONITY', [evse('1')])]));
    const first = await searchMobidataAlongRoute(road);
    const requests = calls.mobidata.length;
    expect(await searchMobidataAlongRoute(road)).toEqual(first);
    expect(calls.mobidata).toHaveLength(requests);
  });

  it('shares loaded boxes through KV', async () => {
    const store = new Map<string, string>();
    const kv = {
      get: async (key: string) => store.get(key) ?? null,
      put: async (key: string, value: string) => void store.set(key, value),
    };
    const calls = stub(() => page([location('IONITY', [evse('1')])]));
    await searchMobidataAlongRoute(road, kv);
    const requests = calls.mobidata.length;
    resetMobidataCache();
    expect((await searchMobidataAlongRoute(road, kv)).stations).toHaveLength(1);
    expect(calls.mobidata).toHaveLength(requests);
  });
});

describe('rate limit and time budget', () => {
  it('asks again after a 429', async () => {
    vi.useFakeTimers();
    let limited = true;
    stub(() => {
      if (!limited) return page([location('IONITY', [evse('1')])]);
      limited = false;
      return json({}, 429, { 'retry-after': '2' });
    });
    const result = searchMobidataAlongRoute(road);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toMatchObject({ partial: false, stations: [{ operator: 'IONITY' }] });
  });

  it('returns what it has when a page stays limited, and asks only for that page again', async () => {
    vi.useFakeTimers();
    const calls = stub((url) =>
      url.searchParams.get('offset') === '0'
        ? page([location('IONITY', [evse('1')])], 1500)
        : json({}, 429),
    );
    const result = findCorridorChargers(road, 50);
    await vi.advanceTimersByTimeAsync(20_000);
    const found = await result;
    expect(found.provider).toBe('mobidata');
    expect(found.partial).toBe(true);
    expect(found.warnings).toEqual([
      'Die Ladesuche konnte nicht die ganze Strecke abdecken. Bitte erneut versuchen.',
    ]);
    expect(calls.overpass).toBe(0);
    const before = calls.mobidata.length;
    const again = searchMobidataAlongRoute(road);
    await vi.advanceTimersByTimeAsync(20_000);
    await again;
    const offsets = calls.mobidata.slice(before).map((u) => u.searchParams.get('offset'));
    expect(offsets.length).toBeGreaterThan(0);
    expect(new Set(offsets)).toEqual(new Set(['1000']));
  });

  it('stops after 30 seconds with the pages loaded so far', async () => {
    vi.useFakeTimers();
    stub((url, signal) =>
      url.searchParams.get('offset') === '0'
        ? page([location('IONITY', [evse('1')])], 1500)
        : hang(signal),
    );
    let result: Awaited<ReturnType<typeof searchMobidataAlongRoute>> | undefined;
    void searchMobidataAlongRoute(road).then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(result).toMatchObject({ partial: true, stations: [{ operator: 'IONITY' }] });
  });
});

describe('fallback order of the corridor search', () => {
  const tomtomStation = {
    id: 'x',
    poi: { name: 'IONITY' },
    position: { lat: 50, lon: 9.5 },
    chargingPark: { connectors: [{ connectorType: 'IEC62196Type2CCS', ratedPowerKW: 350 }] },
  };
  const answer = () => page([location('IONITY', [evse('1')])]);

  it('does not ask MobiData when TomTom answers', async () => {
    const calls = stub(answer, undefined, () => json({ results: [tomtomStation] }));
    const result = await findCorridorChargers(road, 50, 'demo-key');
    expect(result.provider).toBe('tomtom');
    expect(calls.mobidata).toHaveLength(0);
  });

  it('asks MobiData when TomTom fails, and leaves Overpass alone', async () => {
    const calls = stub(answer);
    const result = await findCorridorChargers(road, 50, 'demo-key');
    expect(result.provider).toBe('mobidata');
    expect(result.chargers.map((s) => s.source)).toEqual(['mobidata']);
    expect(result.warnings).toEqual([
      'TomTom lieferte keine Stationen. Andere Ladedaten wurden verwendet.',
    ]);
    expect(calls.overpass).toBe(0);
  });

  it.each([
    ['finds nothing', () => page([])],
    ['fails', () => json({}, 500)],
    ['is unreachable', () => Promise.reject(new TypeError('fetch failed'))],
  ])('uses Overpass when MobiData %s', async (_name, mobidata) => {
    stub(mobidata);
    const result = await findCorridorChargers(road, 50);
    expect(result.provider).toBe('overpass');
    expect(result.chargers.map((s) => s.id)).toEqual(['osm-7']);
  });

  it('fills a long stretch outside Germany from Overpass', async () => {
    const long = Array.from({ length: 31 }, (_, i) => ({
      lat: 50,
      lng: 9 + i * 0.1,
      distanceKm: i * 7.16,
    })) as typeof road;
    stub(answer, () => json({ elements: [{ ...osmCharger, lon: 11 }] }));
    const result = await findCorridorChargers(long, 50);
    expect(result.provider).toBe('mixed');
    expect(result.chargers.map((s) => s.source)).toEqual(['mobidata', 'overpass']);
  });
});
