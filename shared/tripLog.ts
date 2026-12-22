/**
 * Recording of a drive: thinned GPS and battery samples, kept on the device during the drive
 * and stored on the server afterwards. The trip review reads its battery values from here,
 * and the segment model (segmentModel.ts) learns from the samples.
 */

export interface TripSample {
  /** Epoch ms. */
  t: number;
  lat: number;
  lng: number;
  /** Plan the sample belongs to (RoutePlanResponse.computedAt); changes after a replan. */
  planId: string;
  /** Position along that plan's route, km; null when off the route. */
  km: number | null;
  speedKmh: number | null;
  /** Battery level, only on samples taken from a live reading or a typed-in value. */
  socPct: number | null;
  /** The car reported charging at this moment. */
  charging?: boolean;
  /** Outside temperature from the car, if it reports one. */
  tempC: number | null;
  /**
   * Model energy (kWh at the battery, uncalibrated) for the stretch since the previous sample:
   * aerodynamic, rolling, heating/cooling and auxiliaries, rest (elevation, regen), followed by
   * the distance in km. Missing when the stretch could not be modelled (gap, off route, plan
   * change); see segmentModel.ts.
   */
  e?: [number, number, number, number, number];
}

export interface TripLog {
  id: string;
  vehicleId: string;
  capacityKwh: number;
  bikeRackMounted: boolean;
  startedAt: string;
  endedAt?: string;
  uploadedAt?: string;
  /** Its segments were added to the learning data (segmentModel.ts). */
  segmentsTaken?: boolean;
  samples: TripSample[];
}

/** A new position is stored at most this often, or after this distance. */
export const SAMPLE_INTERVAL_MS = 30_000;
export const SAMPLE_DISTANCE_KM = 0.5;
/** About 25 h at one sample per 30 s; older samples are dropped beyond that. */
export const MAX_SAMPLES = 3000;
/** A battery increase of at least this many points between two readings counts as charging. */
export const CHARGING_STEP_PCT = 3;
/** A drive continues the previous recording if it was interrupted for less than this. */
export const RESUME_WITHIN_MS = 2 * 3600_000;

function insertSorted(samples: TripSample[], sample: TripSample): TripSample[] {
  let i = samples.length;
  while (i > 0 && samples[i - 1].t > sample.t) i--;
  const next = [...samples.slice(0, i), sample, ...samples.slice(i)];
  return next.length > MAX_SAMPLES ? next.slice(next.length - MAX_SAMPLES) : next;
}

/**
 * Adds a sample. Plain position updates are thinned out; samples carrying a battery level are
 * always kept, but a repeated reading (same time) is stored only once.
 */
export function appendSample(log: TripLog, sample: TripSample): TripLog {
  if (![sample.t, sample.lat, sample.lng].every(Number.isFinite)) return log;
  const last = log.samples.at(-1);
  if (sample.socPct !== null) {
    if (!Number.isFinite(sample.socPct) || sample.socPct < 0 || sample.socPct > 100) return log;
    if (log.samples.some((s) => s.t === sample.t && s.socPct !== null)) return log;
    return { ...log, samples: insertSorted(log.samples, sample) };
  }
  if (last) {
    const moved =
      sample.km !== null && last.km !== null && sample.planId === last.planId
        ? Math.abs(sample.km - last.km)
        : 0;
    if (
      sample.t - last.t < SAMPLE_INTERVAL_MS &&
      moved < SAMPLE_DISTANCE_KM &&
      sample.planId === last.planId
    )
      return log;
  }
  return { ...log, samples: insertSorted(log.samples, sample) };
}

export interface ChargingEvent {
  before: number;
  after: number;
  /** Index of the sample with the level after charging. */
  index: number;
}

/** Battery levels in order, with their sample index. */
function socSeries(samples: TripSample[]) {
  return samples.flatMap((s, index) => (s.socPct === null ? [] : [{ soc: s.socPct, index, s }]));
}

/**
 * Charging stops in the recording: consecutive battery levels rising by at least
 * CHARGING_STEP_PCT, or while the car reported charging. Smaller rises are regeneration.
 * Back-to-back rises (several readings during one stop) form one event.
 */
export function chargingEvents(samples: TripSample[]): ChargingEvent[] {
  const series = socSeries(samples);
  const events: ChargingEvent[] = [];
  let open: ChargingEvent | null = null;
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1];
    const b = series[i];
    const rise = b.soc - a.soc;
    const charging = rise >= CHARGING_STEP_PCT || (rise > 0 && (b.s.charging || a.s.charging));
    if (charging) {
      if (open && open.index === a.index) {
        open.after = b.soc;
        open.index = b.index;
      } else {
        open = { before: a.soc, after: b.soc, index: b.index };
        events.push(open);
      }
    } else if (rise < 0) {
      open = null;
    }
  }
  return events;
}

export interface RecordedMeasurement {
  start: number;
  arrival: number;
  /** One [before, after] pair per charging event, in driving order. */
  charges: Array<[number, number]>;
  readings: number;
}

/**
 * Battery values of the part of the recording that belongs to `planId`: first and last level
 * and the charging events in between. Needs at least two levels.
 */
export function measurementFromLog(log: TripLog, planId: string): RecordedMeasurement | null {
  const samples = log.samples.filter((s) => s.planId === planId);
  const series = socSeries(samples);
  if (series.length < 2) return null;
  return {
    start: series[0].soc,
    arrival: series.at(-1)!.soc,
    charges: chargingEvents(samples).map((e) => [e.before, e.after]),
    readings: series.length,
  };
}

const ID = /^[\w-]{6,80}$/;
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const numOrNull = (v: unknown) => v === null || num(v);

/** Shape check for logs received by the server. */
export function isTripLog(value: unknown): value is TripLog {
  const log = value as TripLog;
  return (
    !!log &&
    typeof log.id === 'string' &&
    ID.test(log.id) &&
    typeof log.vehicleId === 'string' &&
    log.vehicleId.length <= 80 &&
    num(log.capacityKwh) &&
    typeof log.bikeRackMounted === 'boolean' &&
    typeof log.startedAt === 'string' &&
    Array.isArray(log.samples) &&
    log.samples.length <= MAX_SAMPLES &&
    log.samples.every(
      (s) =>
        num(s.t) &&
        num(s.lat) &&
        num(s.lng) &&
        typeof s.planId === 'string' &&
        s.planId.length <= 64 &&
        numOrNull(s.km) &&
        numOrNull(s.speedKmh) &&
        numOrNull(s.socPct) &&
        numOrNull(s.tempC) &&
        (s.e === undefined || (Array.isArray(s.e) && s.e.length === 5 && s.e.every(num))),
    )
  );
}
