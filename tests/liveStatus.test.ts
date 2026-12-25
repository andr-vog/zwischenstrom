import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChargerStation } from '../shared/types';
import { resetProviderBreakers } from '../server/lib/http';
import { loadLiveStatus, resetLiveStatusCache, summarizeSite } from '../server/services/liveStatus';

const NOW = Date.parse('2026-12-25T15:40:00Z');
const FRESH = Date.parse('2026-12-25T15:35:00Z');

const evse = (id: string, status: string, kw = 300) => ({
  evse_id: id,
  status,
  connectors: [{ power_type: 'DC', max_electric_power: kw * 1000 }],
});
const location = (
  operator: string,
  lat: number,
  lng: number,
  evses: Array<ReturnType<typeof evse>>,
  source = 'datex2_ecomovement',
) => ({
  source,
  operator: { name: operator },
  coordinates: { latitude: lat, longitude: lng },
  charging_pool: [{ evses }],
});
const station = (over: Partial<ChargerStation> = {}): ChargerStation => ({
  id: 'osm-1',
  name: 'IONITY',
  operator: 'IONITY',
  networkId: 'ionity',
  lat: 49.045,
  lng: 9.266,
  maxPowerKw: 350,
  connectorTypes: ['CCS'],
  distanceFromRouteKm: 0.1,
  routeKm: 50,
  source: 'overpass',
  ...over,
});
const updated = new Map([['datex2_ecomovement', FRESH]]);

describe('live status of a charging site', () => {
  it('counts free, occupied and defective fast chargers', () => {
    const site = location('IONITY', 49.0451, 9.2661, [
      evse('A', 'AVAILABLE'),
      evse('B', 'CHARGING'),
      evse('C', 'BLOCKED'),
      evse('D', 'OUTOFORDER'),
      evse('E', 'INOPERATIVE'),
      evse('F', 'UNKNOWN'),
      evse('G', 'PLANNED'),
      evse('AC', 'AVAILABLE', 22),
    ]);
    expect(summarizeSite(station(), [site], updated, NOW)).toEqual({
      total: 6,
      available: 1,
      occupied: 2,
      outOfService: 2,
      unknown: 1,
      updatedAt: '2026-12-25T15:35:00.000Z',
      stale: false,
      source: 'mobidata-bw',
    });
  });

  it('counts a charge point once when two sources report it', () => {
    const sites = [
      location('IONITY', 49.0451, 9.2661, [evse('DE*IOY*E1', 'AVAILABLE')]),
      location('IONITY', 49.0451, 9.2661, [evse('DEIOYE1', 'AVAILABLE')], 'other'),
    ];
    expect(summarizeSite(station(), sites, updated, NOW)?.total).toBe(1);
  });

  it('does not mix up operators or both sides of a motorway', () => {
    const other = location('Aral pulse', 49.0451, 9.2661, [evse('X', 'AVAILABLE')]);
    expect(summarizeSite(station(), [other], updated, NOW)).toBeUndefined();
    const east = location('IONITY', 49.045, 9.2662, [evse('E', 'AVAILABLE')]);
    const west = location('IONITY', 49.045, 9.2642, [evse('W', 'OUTOFORDER')]);
    expect(summarizeSite(station(), [west, east], updated, NOW)).toMatchObject({
      total: 1,
      available: 1,
    });
    // Halfway between both sides nobody can tell which one is meant.
    expect(summarizeSite(station({ lng: 9.2652 }), [west, east], updated, NOW)).toBeUndefined();
  });

  it('marks delayed data as stale', () => {
    const old = new Map([['datex2_enbw', Date.parse('2026-12-25T12:13:00Z')]]);
    const site = location('EnBW', 49.045, 9.266, [evse('A', 'AVAILABLE')], 'datex2_enbw');
    const result = summarizeSite(station({ networkId: 'smatrics' }), [site], old, NOW);
    expect(result).toMatchObject({ stale: true, updatedAt: '2026-12-25T12:13:00.000Z' });
  });
});

describe('loadLiveStatus', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetLiveStatusCache();
    resetProviderBreakers();
  });

  it('asks once per site and survives an outage', async () => {
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(
        Response.json({
          items: url.includes('/sources')
            ? [
                {
                  uid: 'datex2_ecomovement',
                  realtime_data_updated_at: new Date().toISOString(),
                },
              ]
            : [location('IONITY', 49.045, 9.266, [evse('A', 'CHARGING')])],
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect(await loadLiveStatus(station())).toMatchObject({ occupied: 1, stale: false });
    await loadLiveStatus(station());
    expect(fetchMock).toHaveBeenCalledTimes(2);

    resetLiveStatusCache();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await loadLiveStatus(station())).toBeUndefined();
  });
});
