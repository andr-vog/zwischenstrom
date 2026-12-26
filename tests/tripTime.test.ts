import { afterEach, describe, expect, it, vi } from 'vitest';
import { minutesToDestination } from '../shared/journey';
import { haversineDistanceM } from '../shared/physics';
import type { LatLng, RoutePlanRequest, StayOptions } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { planTrip } from '../server/planning/plan';
import type { PlanningProviders } from '../server/planning/providers';
import { dropDefectiveBackups } from '../server/planning/liveStops';
import { calculateRawRoute } from '../server/services/routing';
import { enrichRouteWithElevationAndWeather } from '../server/services/weatherElevation';
import { validateRoutePlanRequest } from '../server/validation';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { buildEffectivePlanRequest } from '../src/lib/planning';
import { syntheticChargers } from './support/syntheticRoute';

afterEach(() => vi.unstubAllGlobals());

const HOUR = 3_600_000;
const A = { lat: 49, lng: 9, label: 'A' };
const B = { lat: 49, lng: 11, label: 'B' };

/** Straight roads. `kmh` depends on the departure, like traffic does. */
function fakeProviders(kmh: (departMs: number) => number = () => 110) {
  const departures: Array<string | undefined> = [];
  const breaks: unknown[] = [];
  const road = (points: LatLng[], departAt?: string) => {
    departures.push(departAt);
    const speedKmh = kmh(departAt ? Date.parse(departAt) : Date.now());
    let km = 0;
    const sampledPoints = [{ ...points[0], distanceKm: 0, speedKmh }];
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const leg = haversineDistanceM(a, b) / 1000;
      const steps = Math.max(1, Math.round(leg / 3));
      for (let s = 1; s <= steps; s++)
        sampledPoints.push({
          lat: a.lat + ((b.lat - a.lat) * s) / steps,
          lng: a.lng + ((b.lng - a.lng) * s) / steps,
          distanceKm: km + (leg * s) / steps,
          speedKmh,
        });
      km += leg;
    }
    return {
      provider: 'tomtom' as const,
      geometry: sampledPoints.map((p) => [p.lng, p.lat] as [number, number]),
      sampledPoints,
      totalDistanceKm: km,
      travelTimeMin: (km / speedKmh) * 60,
      trafficDelayMin: 10,
      warnings: [],
    };
  };
  const providers = {
    calculateRawRoute: async (points: LatLng[], ...rest: unknown[]) =>
      road(points, rest[4] as string | undefined),
    calculateRouteAlternatives: async (points: LatLng[], ...rest: unknown[]) => [
      road(points, rest[5] as string | undefined),
    ],
    findCorridorChargers: async () => ({ provider: 'tomtom', warnings: [], chargers: [] }),
    enrichRouteWithElevationAndWeather: async (
      points: object[],
      _options: unknown,
      onRoute: unknown,
    ) => {
      breaks.push(onRoute);
      return {
        samples: points.map((p) => ({
          ...p,
          elevationM: 300,
          tempC: 15,
          headwindKmh: 0,
          precipitationMm: 0,
        })),
        warnings: [],
        weather: {},
      };
    },
    enrichStopsWithNearbyAmenities: async () => {},
    enrichChargersWithEControl: async () => ({}),
    enrichStopsWithTomTomAvailability: async () => {},
  } as unknown as PlanningProviders;
  return { providers, departures, breaks };
}

const request = (
  options: Partial<RoutePlanRequest['options']> = {},
  stay?: StayOptions,
): RoutePlanRequest => ({
  origin: A,
  destination: { ...B, stay },
  vehicle: DEFAULT_VEHICLES[0],
  options: { ...DEFAULT_TRIP_OPTIONS, ...options },
});
const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();

describe('departure time', () => {
  it('asks TomTom for the traffic at the departure, and for none in the past', async () => {
    const { providers, departures } = fakeProviders();
    const later = inHours(20);
    const plan = await planTrip(request({ departureTimeIso: later }), {}, providers);
    expect(departures).toEqual([later.replace(/\.\d+Z$/, 'Z')]);
    expect(plan.departureTimeIso).toBe(later);
    departures.length = 0;
    await planTrip(request({ departureTimeIso: inHours(-3) }), {}, providers);
    expect(departures).toEqual([undefined]);
  });

  it('puts the departure into the TomTom request', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request) =>
      Response.json({
        routes: [
          {
            summary: { lengthInMeters: 1000, travelTimeInSeconds: 60 },
            legs: [
              {
                points: [
                  { latitude: 49, longitude: 9 },
                  { latitude: 49, longitude: 9.01 },
                ],
              },
            ],
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const at = '2027-01-08T14:00:00.000Z';
    await calculateRawRoute([A, B], 'key', undefined, true, false, at);
    await calculateRawRoute([A, B], 'key');
    const sent = fetchMock.mock.calls.map(([url]) =>
      new URL(String(url)).searchParams.get('departAt'),
    );
    expect(sent).toEqual([at, null]);
  });

  it('does not count the delay by traffic twice', async () => {
    const plan = await planTrip(request(), {}, fakeProviders().providers);
    expect(plan.summary.trafficDelayMin).toBe(10);
    expect(plan.summary.drivingTimeMin).toBeCloseTo((plan.summary.totalDistanceKm / 110) * 60, 0);
  });
});

describe('wanted arrival', () => {
  it('departs early enough for the traffic at that time', async () => {
    const arrival = Date.parse(inHours(24));
    // Slow in the last two hours before the wanted arrival, free before.
    const { providers } = fakeProviders((at) => (at > arrival - 2 * HOUR ? 60 : 100));
    const plan = await planTrip(
      request({ arrivalTimeIso: new Date(arrival).toISOString() }),
      {},
      providers,
    );
    const reached = Date.parse(plan.departureTimeIso!) + minutesToDestination(plan) * 60_000;
    expect(reached).toBeLessThanOrEqual(arrival);
    expect(reached).toBeGreaterThan(arrival - 16 * 60_000);
  });

  it('means the turning point on a round trip', async () => {
    const arrival = Date.parse(inHours(24));
    const plan = await planTrip(
      request(
        { arrivalTimeIso: new Date(arrival).toISOString(), roundTrip: true },
        { minutes: 240, chargePowerKw: 11, chargeToSocPct: 80 },
      ),
      {},
      fakeProviders().providers,
    );
    expect(plan.summary.stayTimeMin).toBe(240);
    const driveOneWay = plan.summary.drivingTimeMin / 2;
    expect(minutesToDestination(plan)).toBeCloseTo(driveOneWay, 0);
    const gap = arrival - Date.parse(plan.departureTimeIso!) - driveOneWay * 60_000;
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(6 * 60_000);
  });

  it('says so when the time has become too short', async () => {
    const plan = await planTrip(
      request({ arrivalTimeIso: inHours(0.2) }),
      {},
      fakeProviders().providers,
    );
    expect(plan.warnings[0]).toContain('nicht mehr zu schaffen');
    expect(Date.parse(plan.departureTimeIso!)).toBeGreaterThan(Date.now() - 60_000);
  });
});

describe('stays on the route', () => {
  it('drives on after the stay: later traffic, later weather, one joined route', async () => {
    const { providers, departures, breaks } = fakeProviders();
    const start = inHours(10);
    const plan = await planTrip(
      request(
        { departureTimeIso: start, roundTrip: true },
        { minutes: 600, chargePowerKw: 11, chargeToSocPct: 80 },
      ),
      {},
      providers,
    );
    const oneWayMin = plan.summary.drivingTimeMin / 2;
    expect(departures).toHaveLength(2);
    expect((Date.parse(departures[1]!) - Date.parse(start)) / 60_000).toBeCloseTo(
      oneWayMin + 600,
      0,
    );
    const halfway = plan.summary.totalDistanceKm / 2;
    expect(breaks[0]).toEqual([{ km: expect.closeTo(halfway, 0), minutes: 600 }]);
    expect(plan.stays).toHaveLength(1);
    expect(plan.stays![0].distanceFromStartKm).toBeCloseTo(halfway, 0);
    expect(plan.destination.stay?.minutes).toBe(600);
    const kms = plan.profile.map((p) => p.distanceKm);
    expect(kms).toEqual([...kms].sort((a, b) => a - b));
  });

  it('takes the forecast behind a stay from later on', async () => {
    const base = Date.UTC(2027, 0, 8, 6);
    vi.useFakeTimers({ now: base });
    const time = Array.from({ length: 48 }, (_, h) =>
      new Date(base + h * HOUR).toISOString().slice(0, 16),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ hourly: { time, temperature_2m: time.map((_, h) => h) } })),
    );
    const points = [0, 50, 100].map((km) => ({
      lat: 49,
      lng: 9 + km / 73,
      distanceKm: km,
      speedKmh: 100,
    }));
    const last = async (breaks?: Array<{ km: number; minutes: number }>) =>
      (await enrichRouteWithElevationAndWeather(points, DEFAULT_TRIP_OPTIONS, breaks)).samples.at(
        -1,
      )!.tempC;
    expect(await last()).toBe(1);
    expect(await last([{ km: 50, minutes: 600 }])).toBe(11);
    vi.useRealTimers();
  });

  it('checks the values of a stay', () => {
    const ok = { minutes: 60, chargePowerKw: 11, chargeToSocPct: 80 };
    expect(validateRoutePlanRequest(request({}, ok))).toBeNull();
    for (const bad of [{ minutes: NaN }, { minutes: 1e9 }, { chargePowerKw: -1 }])
      expect(validateRoutePlanRequest(request({}, { ...ok, ...bad }))).toContain('Aufenthalt');
    expect(validateRoutePlanRequest(request({ arrivalTimeIso: 'bald' }))).toContain('Ankunft');
  });

  it('ignores a stay at the destination of a one-way trip', () => {
    const stay = { minutes: 60, chargePowerKw: 11, chargeToSocPct: 80 };
    const build = (roundTrip: boolean) =>
      buildEffectivePlanRequest({
        origin: A,
        destination: { ...B, stay },
        waypoints: [],
        vehicle: DEFAULT_VEHICLES[0],
        options: { ...DEFAULT_TRIP_OPTIONS, roundTrip },
        calibrationHistory: [],
        stationNotes: [],
        lockedChargerIds: [],
        excludedChargerIds: [],
      }).payload!.destination.stay;
    expect(build(false)).toBeUndefined();
    expect(build(true)).toEqual(stay);
  });
});

it('drops a backup charger that is out of order', async () => {
  const backup = (id: string) => ({ id, offsetKm: 3, arrivalSocPct: 9 });
  const stop = { alternatives: [backup('broken'), backup('fine'), backup('third')] };
  await dropDefectiveBackups(
    [stop] as never,
    async (s) =>
      ({
        total: 4,
        available: s.id === 'broken' ? 0 : 3,
        occupied: 0,
        outOfService: s.id === 'broken' ? 4 : 1,
        unknown: 0,
        updatedAt: new Date().toISOString(),
      }) as never,
  );
  expect(stop.alternatives.map((b) => b.id)).toEqual(['fine', 'third']);
});

describe('stops that replace a carriageway detour', () => {
  const chargers = syntheticChargers(140, 10).map((c) => ({
    ...c,
    lat: 49,
    lng: A.lng + c.routeKm / 73,
  }));

  /** Every route through one of the `trapped` chargers is 40 km longer than it looks. */
  async function plan(trapped: string[], broken: string[] = [], locked: string[] = []) {
    const { providers } = fakeProviders();
    const road = providers.calculateRawRoute;
    providers.calculateRawRoute = async (...args) => {
      const route = await road(...args);
      const caught = chargers.some(
        (c) => trapped.includes(c.id) && args[0].some((p) => p.lng === c.lng),
      );
      return { ...route, totalDistanceKm: route.totalDistanceKm + (caught ? 40 : 0) };
    };
    providers.findCorridorChargers = async () => ({
      provider: 'tomtom',
      warnings: [],
      chargers,
    });
    providers.loadLiveStatus = async (station) => ({
      total: 4,
      available: broken.includes(station.id) ? 0 : 4,
      occupied: 0,
      outOfService: broken.includes(station.id) ? 4 : 0,
      unknown: 0,
      updatedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      stale: false,
    });
    const result = await planTrip(
      { ...request({ startSocPct: 25 }), lockedChargerIds: locked },
      {},
      providers,
    );
    return { ids: result.chargingStops.map((s) => s.station.id), warnings: result.warnings };
  }
  const outOfOrder = (warnings: string[]) => warnings.filter((w) => w.includes('außer Betrieb'));

  it('checks their live status like that of the first choice', async () => {
    const [suspect] = (await plan([])).ids;
    const [replacement] = (await plan([suspect])).ids;
    expect(replacement).not.toBe(suspect);

    const checked = await plan([suspect], [replacement]);
    expect(checked.ids.length).toBeGreaterThan(0);
    expect(checked.ids).not.toContain(replacement);
    expect(checked.ids).not.toContain(suspect);
    expect(outOfOrder(checked.warnings)).toEqual([
      expect.stringContaining('außer Betrieb und wurde ersetzt.'),
    ]);
  });

  it('keeps quiet about the check of an alternative that is not taken', async () => {
    const [suspect] = (await plan([])).ids;
    const [replacement] = (await plan([suspect])).ids;
    const all = chargers.map((c) => c.id);

    const kept = await plan(all, [replacement]);
    expect(kept.ids).toContain(suspect);
    expect(outOfOrder(kept.warnings)).toEqual([]);
  });

  it('warns only once about a fixed stop that is out of order', async () => {
    const [suspect] = (await plan([])).ids;
    const fixed = chargers.at(-2)!.id;
    const checked = await plan([suspect], [fixed], [fixed]);
    expect(checked.ids).toContain(fixed);
    expect(checked.ids).not.toContain(suspect);
    expect(outOfOrder(checked.warnings)).toHaveLength(1);
  });
});
