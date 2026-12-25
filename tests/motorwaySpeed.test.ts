import { afterEach, describe, expect, it, vi } from 'vitest';
import { calculateRawRoute } from '../server/services/routing';
import { optimizeChargingStops } from '../shared/optimizer';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { syntheticSamples } from './support/syntheticRoute';

afterEach(() => vi.unstubAllGlobals());

const A = { lat: 49, lng: 9 };
const B = { lat: 49, lng: 9.4 };
/** Points about 7.3 km apart, so every one of them stays a sample point. */
const LNG = [9, 9.1, 9.2, 9.3, 9.4];

function respondWith(body: unknown) {
  const fetchMock = vi.fn(async (_url: string | URL | Request) => Response.json(body));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const speeds = (route: { sampledPoints: Array<{ speedKmh: number }> }) =>
  route.sampledPoints.slice(1).map((p) => Math.round(p.speedKmh));

describe('speed on motorways', () => {
  it('OSRM: takes back the 20 % reduction, so that the preferred speed counts', async () => {
    respondWith({
      code: 'Ok',
      routes: [
        {
          distance: 29_200,
          duration: 1100,
          geometry: { coordinates: LNG.map((lng) => [lng, 49]) },
          // no limit (140), limit 120, untagged motorway, country road
          legs: [{ annotation: { speed: [112, 96, 90, 80].map((kmh) => kmh / 3.6) } }],
        },
      ],
    });
    expect(speeds(await calculateRawRoute([A, B]))).toEqual([140, 120, 113, 80]);
  });

  /** `seconds` per stretch of 7.3 km; the first one is a country road, the second has a limit. */
  const tomtom = (seconds: number[]) => ({
    routes: [
      {
        summary: {
          lengthInMeters: 29_200,
          travelTimeInSeconds: seconds.reduce((a, b) => a + b, 0),
          trafficDelayInSeconds: 0,
        },
        legs: [{ points: LNG.map((longitude) => ({ latitude: 49, longitude })) }],
        sections: [
          { startPointIndex: 1, endPointIndex: 4, sectionType: 'MOTORWAY' },
          {
            startPointIndex: 1,
            endPointIndex: 2,
            sectionType: 'SPEED_LIMIT',
            maxSpeedLimitInKmh: 120,
          },
        ],
        progress: LNG.map((_, i) => ({
          pointIndex: i,
          distanceInMeters: i * 7300,
          travelTimeInSeconds: seconds.slice(0, i).reduce((a, b) => a + b, 0),
        })),
      },
    ],
  });
  const averages = (route: { sampledPoints: Array<{ avgSpeedKmh?: number }> }) =>
    route.sampledPoints.slice(1).map((p) => Math.round(p.avgSpeedKmh ?? 0));

  it('TomTom: asks for limits and for the times along the route', async () => {
    const fetchMock = respondWith(tomtom([300, 250, 225, 225]));
    const route = await calculateRawRoute([A, B], 'key');
    const params = new URL(String(fetchMock.mock.calls[0][0])).searchParams;
    expect(params.getAll('sectionType')).toEqual(['motorway', 'speedLimit']);
    expect(params.getAll('extendedRouteRepresentation')).toEqual(['distance', 'travelTime']);
    expect(route.provider).toBe('tomtom');
    // Driven where the road is clear: up to the limit, 140 without one.
    expect(speeds(route)[1]).toBe(120);
    expect(speeds(route).slice(2)).toEqual([140, 140]);
    expect(averages(route)).toEqual([88, 105, 117, 117]);
  });

  it('TomTom: is slow only where the traffic jam is', async () => {
    respondWith(tomtom([300, 250, 900, 225]));
    const route = await calculateRawRoute([A, B], 'key');
    expect(averages(route)).toEqual([88, 105, 29, 117]);
    expect(speeds(route)[2]).toBeLessThan(40);
    expect(speeds(route)[3]).toBe(140);
  });

  it('takes the time from the average and the consumption from the driving speed', () => {
    const samples = (avgSpeedKmh?: number, speedKmh = 130) =>
      syntheticSamples(200, { speedKmh }).map((s) => ({ ...s, avgSpeedKmh }));
    const plan = (s: ReturnType<typeof samples>) =>
      optimizeChargingStops(s, [], DEFAULT_VEHICLES[0], DEFAULT_TRIP_OPTIONS);
    const clear = plan(samples());
    const real = plan(samples(105));
    expect(clear.drivingTimeMin).toBeCloseTo((200 / 130) * 60, 0);
    expect(real.drivingTimeMin).toBeCloseTo((200 / 105) * 60, 0);
    // Heating runs longer, air drag stays that of 130 km/h.
    expect(real.totalEnergyConsumedKwh).toBeGreaterThan(clear.totalEnergyConsumedKwh);
    expect(real.energyBreakdown.aerodynamicKwh).toBeCloseTo(
      clear.energyBreakdown.aerodynamicKwh,
      1,
    );
    // A driver slower than the average needs longer than TomTom says.
    expect(plan(samples(105, 90)).drivingTimeMin).toBeCloseTo((200 / 90) * 60, 0);
  });
});
