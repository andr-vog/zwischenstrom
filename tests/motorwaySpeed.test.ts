import { afterEach, describe, expect, it, vi } from 'vitest';
import { calculateRawRoute } from '../server/services/routing';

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

  const tomtom = (trafficDelayInSeconds: number) => ({
    routes: [
      {
        summary: { lengthInMeters: 29_200, travelTimeInSeconds: 1000, trafficDelayInSeconds },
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
      },
    ],
  });

  it('TomTom: uses the speed limit and no limit where none is given', async () => {
    const fetchMock = respondWith(tomtom(0));
    const route = await calculateRawRoute([A, B], 'key');
    expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.getAll('sectionType')).toEqual([
      'motorway',
      'speedLimit',
    ]);
    expect(route.provider).toBe('tomtom');
    expect(speeds(route)).toEqual([120, 120, 140, 140]);
  });

  it('TomTom: is slower in a traffic jam', async () => {
    respondWith(tomtom(250));
    expect(speeds(await calculateRawRoute([A, B], 'key'))).toEqual([90, 90, 105, 105]);
  });
});
