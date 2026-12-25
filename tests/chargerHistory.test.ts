import { describe, expect, it } from 'vitest';
import { addHistorySample, berlinSlot, emptyHistory, typicalLoad } from '../shared/chargerHistory';
import { CHARGER_HISTORY_KEY, collectChargerHistory } from '../server/services/chargerHistory';
import type { ChargerAvailability, ChargerHistory } from '../shared/types';

const status = (available: number, occupied: number, at: string): ChargerAvailability => ({
  total: available + occupied,
  available,
  occupied,
  outOfService: 0,
  unknown: 0,
  updatedAt: at,
});
const site = { stationId: 'osm-1', name: 'IONITY', lat: 49, lng: 9 };

describe('charger history', () => {
  it('uses German local time in summer and winter', () => {
    expect(berlinSlot(Date.parse('2026-12-25T16:10:00Z'))).toEqual({ day: 5, hour: 17 });
    expect(berlinSlot(Date.parse('2026-07-03T15:10:00Z'))).toEqual({ day: 5, hour: 17 });
    expect(berlinSlot(Date.parse('2026-12-26T23:30:00Z'))).toEqual({ day: 0, hour: 0 });
  });

  it('averages the load and ignores a report it already knows', () => {
    let h = emptyHistory(site, '2026-12-25T16:00:00Z');
    for (const [minute, occupied] of [
      ['00', 8],
      ['15', 4],
      ['30', 8],
      ['45', 4],
      ['45', 0],
    ] as const) {
      h = addHistorySample(h, status(8 - occupied, occupied, `2026-12-25T16:${minute}:00Z`));
    }
    expect(h.samples).toBe(4);
    expect(typicalLoad(h, 5, 17)).toEqual({
      occupiedPct: 75,
      fullPct: 50,
      samples: 4,
      exact: true,
    });
    expect(typicalLoad(h, 5, 18)).toBeNull();
  });

  it('falls back to similar days until the weekday has enough samples', () => {
    let h = emptyHistory(site, '2026-12-21T16:00:00Z');
    for (const day of ['21', '22', '23', '24'])
      for (const minute of ['00', '30'])
        h = addHistorySample(h, status(6, 2, `2026-12-${day}T16:${minute}:00Z`));
    expect(typicalLoad(h, 5, 17)).toMatchObject({ occupiedPct: 25, exact: false, samples: 8 });
    expect(typicalLoad(h, 6, 17)).toBeNull();
  });

  it('lets recent weeks outweigh old ones and stays small', () => {
    let h = emptyHistory(site, '2026-01-01T00:00:00Z');
    const start = Date.parse('2026-01-02T16:00:00Z');
    for (let week = 0; week < 40; week++)
      for (let q = 0; q < 4; q++) {
        const at = new Date(start + week * 7 * 86_400_000 + q * 900_000).toISOString();
        h = addHistorySample(h, status(week < 20 ? 8 : 0, week < 20 ? 0 : 8, at));
      }
    // Summer time shifts the later weeks into the next hour, so look at both.
    const loads = [17, 18].map((hour) => typicalLoad(h, 5, hour)?.occupiedPct ?? 0);
    expect(Math.max(...loads)).toBeGreaterThan(75);
    expect(JSON.stringify(h).length).toBeLessThan(500);
  });

  it('records favourites only and keeps the past when a source is silent', async () => {
    const store = new Map<string, string>();
    const kv = {
      get: async (k: string) => store.get(k) ?? null,
      put: async (k: string, v: string) => void store.set(k, v),
    };
    const favourites = [
      { ...site, rating: 'favorite' as const },
      { ...site, stationId: 'osm-2', rating: 'avoid' as const },
      { ...site, stationId: 'osm-3', lat: undefined, rating: 'favorite' as const },
    ];
    const asked: string[] = [];
    const run = (at: string, answer: ChargerAvailability | undefined) =>
      collectChargerHistory({
        kv,
        loadFavourites: async () => favourites,
        loadStatus: async (s) => (asked.push(s.id), answer),
        now: Date.parse(at),
      });
    await run('2026-12-25T16:05:00Z', status(2, 6, '2026-12-25T16:00:00Z'));
    await run('2026-12-25T16:20:00Z', undefined);
    expect(asked).toEqual(['osm-1', 'osm-1']);
    const saved = JSON.parse(store.get(CHARGER_HISTORY_KEY) ?? '{}') as Record<
      string,
      ChargerHistory
    >;
    expect(Object.keys(saved)).toEqual(['osm-1']);
    expect(saved['osm-1'].samples).toBe(1);
    // Reports older than a day say nothing about the hour they are stored under.
    await run('2026-12-28T16:20:00Z', status(2, 6, '2026-12-26T16:00:00Z'));
    expect(JSON.parse(store.get(CHARGER_HISTORY_KEY)!)['osm-1'].samples).toBe(1);
  });
});
