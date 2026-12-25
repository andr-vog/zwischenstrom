import type { ChargerAvailability, ChargerHistory } from './types.js';

/** Four samples an hour: about 15 weeks until older ones start to count less. */
const MAX_BUCKET_SAMPLES = 60;
const MIN_EXACT_SAMPLES = 4;
const MIN_SIMILAR_SAMPLES = 8;

const BERLIN = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Berlin',
  weekday: 'short',
  hour: '2-digit',
  hourCycle: 'h23',
});
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Weekday (0 = Sunday) and hour in Germany. */
export function berlinSlot(epochMs: number): { day: number; hour: number } {
  const parts = BERLIN.formatToParts(epochMs);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { day: DAYS.indexOf(part('weekday')), hour: Number(part('hour')) };
}

export function emptyHistory(
  station: Pick<ChargerHistory, 'stationId' | 'name' | 'lat' | 'lng'>,
  since: string,
): ChargerHistory {
  const { stationId, name, lat, lng } = station;
  return { stationId, name, lat, lng, since, samples: 0, buckets: {} };
}

/** Adds one report under the hour it describes. Known or empty reports change nothing. */
export function addHistorySample(
  history: ChargerHistory,
  status: ChargerAvailability,
): ChargerHistory {
  const working = status.available + status.occupied;
  const at = Date.parse(status.updatedAt ?? '');
  if (working === 0 || !Number.isFinite(at) || status.updatedAt === history.lastDataAt) {
    return history;
  }
  const { day, hour } = berlinSlot(at);
  const key = `${day}-${hour}`;
  let [n, load, full] = history.buckets[key] ?? [0, 0, 0];
  if (n >= MAX_BUCKET_SAMPLES) [n, load, full] = [n / 2, load / 2, full / 2];
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    ...history,
    lastDataAt: status.updatedAt,
    samples: history.samples + 1,
    buckets: {
      ...history.buckets,
      [key]: [
        n + 1,
        round(load + status.occupied / working),
        round(full + (status.available === 0 ? 1 : 0)),
      ],
    },
  };
}

export interface TypicalLoad {
  /** Average share of working charge points in use. */
  occupiedPct: number;
  /** Share of samples without a free charge point. */
  fullPct: number;
  samples: number;
  /** False when similar days had to stand in for this weekday. */
  exact: boolean;
}

/** Typical load for a weekday and hour, or null while there are too few samples. */
export function typicalLoad(
  history: ChargerHistory,
  day: number,
  hour: number,
): TypicalLoad | null {
  const sum = (days: number[]) =>
    days.reduce(
      (acc, d) => {
        const [n, load, full] = history.buckets[`${d}-${hour}`] ?? [0, 0, 0];
        return { n: acc.n + n, load: acc.load + load, full: acc.full + full };
      },
      { n: 0, load: 0, full: 0 },
    );
  const result = (s: ReturnType<typeof sum>, exact: boolean): TypicalLoad => ({
    occupiedPct: Math.round((s.load / s.n) * 100),
    fullPct: Math.round((s.full / s.n) * 100),
    samples: Math.round(s.n),
    exact,
  });
  const own = sum([day]);
  if (own.n >= MIN_EXACT_SAMPLES) return result(own, true);
  const similar = sum(day === 0 || day === 6 ? [0, 6] : [1, 2, 3, 4, 5]);
  return similar.n >= MIN_SIMILAR_SAMPLES ? result(similar, false) : null;
}
