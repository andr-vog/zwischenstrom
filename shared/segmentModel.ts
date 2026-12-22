/**
 * Learning from recorded drives. While driving, each stretch between two samples gets the
 * energy the uncalibrated model expects for it, split into air drag, rolling resistance,
 * heating/cooling and the rest (intervalModel). After the drive, stretches between battery
 * readings become segments with a measured energy (segmentsFromLog). A regularised least
 * squares fit over many segments then finds one factor per cause (fitSegmentModel), which the
 * planner applies instead of the flat percentage correction.
 */
import { calculateHvacAndAuxKw, calculateSegmentEnergy } from './physics.js';
import { CHARGING_STEP_PCT, type TripLog, type TripSample } from './tripLog.js';
import type {
  DrivenSegment,
  LearnedFactors,
  RouteProfilePoint,
  TripOptions,
  VehicleProfile,
} from './types.js';

/** Longest gap between two samples that is still modelled (GPS loss, app in background). */
const MAX_INTERVAL_MS = 10 * 60_000;
/** Faster than this between two samples means a bad position, not driving. */
const MAX_SPEED_KMH = 200;
/** Below this the car stands (traffic, parking): only heating/cooling and electronics count. */
const STANDING_KM = 0.05;
/** A segment needs this much battery used: a reading has 1 % resolution (0.5 kWh at 50 kWh). */
export const MIN_SEGMENT_DROP_PCT = 6;
export const MIN_SEGMENT_KM = 8;
/** The fit is used once there is this much data, from more than one drive. */
export const MIN_FIT_SEGMENTS = 6;
export const MIN_FIT_KM = 100;
export const MIN_FIT_TRIPS = 2;
/** Segments considered, newest first. */
const MAX_FIT_SEGMENTS = 200;
/**
 * Pull towards the unlearned model (factor 1), in segments' worth of evidence: few drives
 * cannot move a factor far, many can.
 */
const PRIOR_SEGMENTS = 5;
const FACTOR_MIN = 0.6;
const FACTOR_MAX = 1.6;
/** Uncertainty of one segment: SoC rounding at both ends plus 5 % of its energy. */
const SOC_ROUNDING_PCT = 0.41;
const MODEL_NOISE_REL = 0.05;

function interpolate(profile: RouteProfilePoint[], km: number) {
  let a = profile[0];
  for (const b of profile) {
    if (b.distanceKm >= km) {
      const span = b.distanceKm - a.distanceKm;
      const t = span > 0 ? (km - a.distanceKm) / span : 0;
      const mix = (x: number, y: number) => x + (y - x) * t;
      return {
        elevationM: mix(a.elevationM, b.elevationM),
        tempC: mix(a.tempC, b.tempC),
        headwindKmh: mix(a.headwindKmh, b.headwindKmh),
      };
    }
    a = b;
  }
  return { elevationM: a.elevationM, tempC: a.tempC, headwindKmh: a.headwindKmh };
}

/**
 * Model energy for the stretch from `prev` to `next` on the plan both were recorded with, at
 * the speed actually driven, without any learned or percentage correction. Undefined when the
 * stretch cannot be modelled reliably.
 */
export function intervalModel(
  prev: TripSample,
  next: TripSample,
  plan: { computedAt: string; profile: RouteProfilePoint[] },
  vehicle: VehicleProfile,
  options: Pick<TripOptions, 'bikeRackMounted' | 'extraWeightKg'>,
): TripSample['e'] {
  const ms = next.t - prev.t;
  if (
    prev.planId !== plan.computedAt ||
    next.planId !== plan.computedAt ||
    prev.km === null ||
    next.km === null ||
    !(ms > 0) ||
    ms > MAX_INTERVAL_MS ||
    plan.profile.length < 2
  )
    return undefined;
  const km = next.km - prev.km;
  const hours = ms / 3_600_000;
  if (km < -0.1 || km / hours > MAX_SPEED_KMH) return undefined;
  const a = interpolate(plan.profile, prev.km);
  const b = interpolate(plan.profile, next.km);
  const measuredTemps = [prev.tempC, next.tempC].filter((t): t is number => t !== null);
  const tempC = measuredTemps.length
    ? measuredTemps.reduce((x, y) => x + y, 0) / measuredTemps.length
    : (a.tempC + b.tempC) / 2;
  const hvacKwh = calculateHvacAndAuxKw(tempC, vehicle.hasHeatPump) * hours;
  if (km < STANDING_KM) return [0, 0, hvacKwh, 0, Math.max(0, km)];
  const raw: VehicleProfile = {
    ...vehicle,
    consumptionAdjustmentPct: 0,
    consumptionAdjustmentByBandPct: undefined,
    learnedFactors: undefined,
  };
  const res = calculateSegmentEnergy(
    {
      distanceM: km * 1000,
      elevationDeltaM: b.elevationM - a.elevationM,
      avgElevationM: (a.elevationM + b.elevationM) / 2,
      speedKmh: km / hours,
      tempC,
      headwindKmh: (a.headwindKmh + b.headwindKmh) / 2,
      precipitationMm: 0,
    },
    raw,
    {
      bikeRackMounted: options.bikeRackMounted,
      extraWeightKg: options.extraWeightKg,
      maxHighwaySpeedKmh: MAX_SPEED_KMH,
      speedAdjustmentPct: 100,
    },
  );
  const traction = res.totalKwh - res.hvacAndAuxKwh;
  const rest = traction - res.aerodynamicKwh - res.rollingKwh;
  return [res.aerodynamicKwh, res.rollingKwh, hvacKwh, rest, km];
}

/**
 * Splits a recording into segments between battery readings with at least
 * MIN_SEGMENT_DROP_PCT used over MIN_SEGMENT_KM. A stretch that could not be modelled, or
 * charging, starts a new segment at the next reading.
 */
export function segmentsFromLog(log: TripLog): DrivenSegment[] {
  const out: DrivenSegment[] = [];
  let anchor: { soc: number; t: number } | null = null;
  let sum = [0, 0, 0, 0, 0];
  let temps: number[] = [];
  const restart = (s: TripSample) => {
    anchor = s.socPct === null ? null : { soc: s.socPct, t: s.t };
    sum = [0, 0, 0, 0, 0];
    temps = [];
  };
  let prevT = -Infinity;
  for (const s of log.samples) {
    const gap = s.t - prevT > MAX_INTERVAL_MS;
    prevT = s.t;
    if (!anchor) {
      if (s.socPct !== null) restart(s);
      continue;
    }
    if (gap || (!s.e && s.socPct === null)) {
      // Unmodelled stretch: the energy since the anchor is unknown.
      anchor = null;
      if (s.socPct !== null) restart(s);
      continue;
    }
    // A battery reading carries no energy of its own when it arrived late and was filed
    // between two positions; the next position's stretch covers that time.
    if (s.e) sum = sum.map((v, i) => v + s.e![i]);
    if (s.tempC !== null) temps.push(s.tempC);
    if (s.socPct === null) continue;
    const start: { soc: number; t: number } = anchor;
    const drop = start.soc - s.socPct;
    if (-drop >= CHARGING_STEP_PCT || (drop < 0 && s.charging)) {
      restart(s);
      continue;
    }
    if (drop >= MIN_SEGMENT_DROP_PCT && sum[4] >= MIN_SEGMENT_KM) {
      const [aero, rolling, hvac, rest, km] = sum;
      const r = (x: number) => Math.round(x * 1000) / 1000;
      out.push({
        id: `${log.id}-${out.length}`,
        tripId: log.id,
        date: new Date(start.t).toISOString(),
        vehicleId: log.vehicleId,
        capacityKwh: log.capacityKwh,
        bikeRackMounted: log.bikeRackMounted,
        km: r(km),
        measuredKwh: r((drop * log.capacityKwh) / 100),
        aeroKwh: r(aero),
        rollingKwh: r(rolling),
        hvacKwh: r(hvac),
        restKwh: r(rest),
        tempC: temps.length ? r(temps.reduce((x, y) => x + y, 0) / temps.length) : NaN,
      });
      restart(s);
    }
  }
  return out.map((seg) => (Number.isFinite(seg.tempC) ? seg : { ...seg, tempC: 15 }));
}

export function matchingSegments(
  segments: DrivenSegment[],
  vehicle: VehicleProfile,
  rack: boolean,
): DrivenSegment[] {
  return segments
    .filter(
      (s) =>
        s.vehicleId === vehicle.id &&
        s.bikeRackMounted === rack &&
        s.capacityKwh === vehicle.batteryUsableKwh,
    )
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, MAX_FIT_SEGMENTS);
}

export interface SegmentFit {
  /** The factors, or null while there is too little data. */
  factors: LearnedFactors | null;
  segments: number;
  km: number;
  trips: number;
  /** Mean absolute error per segment, % of the measured energy, before and after learning. */
  errorBeforePct: number;
  errorAfterPct: number;
}

/** Solves A·x = b for a small square system (Gaussian elimination with pivoting). */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-12) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Weighted, regularised least squares for measured = a·aero + r·rolling + h·hvac + rest.
 * Each segment is weighted by its uncertainty. The causes are hard to tell apart from 1 %
 * battery steps (air drag and rolling resistance both grow with distance), so every factor is
 * pulled, with the weight of PRIOR_SEGMENTS typical segments, towards the single factor that
 * fits the same data best. With little data the result is therefore a flat correction; only a
 * clear pattern (more at speed, more in the cold) separates the causes. Limits: 0.6-1.6.
 */
export function fitSegmentModel(segments: DrivenSegment[]): SegmentFit {
  const rows = segments.filter(
    (s) =>
      [s.measuredKwh, s.aeroKwh, s.rollingKwh, s.hvacKwh, s.restKwh].every(Number.isFinite) &&
      s.measuredKwh > 0,
  );
  const km = rows.reduce((sum, s) => sum + s.km, 0);
  const trips = new Set(rows.map((s) => s.tripId)).size;
  const predict = (s: DrivenSegment, f: LearnedFactors) =>
    f.aero * s.aeroKwh + f.rolling * s.rollingKwh + f.hvac * s.hvacKwh + s.restKwh;
  const meanError = (f: LearnedFactors) =>
    rows.length
      ? (100 / rows.length) *
        rows.reduce((sum, s) => sum + Math.abs(predict(s, f) - s.measuredKwh) / s.measuredKwh, 0)
      : 0;
  const one = { aero: 1, rolling: 1, hvac: 1 };
  const base = {
    factors: null,
    segments: rows.length,
    km,
    trips,
    errorBeforePct: meanError(one),
    errorAfterPct: meanError(one),
  };
  if (rows.length < MIN_FIT_SEGMENTS || km < MIN_FIT_KM || trips < MIN_FIT_TRIPS) return base;

  const ata = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const atb = [0, 0, 0];
  const scale = [0, 0, 0];
  let flatNum = 0;
  let flatDen = 0;
  for (const s of rows) {
    const sigma = (SOC_ROUNDING_PCT * s.capacityKwh) / 100 + MODEL_NOISE_REL * s.measuredKwh;
    const w = 1 / (sigma * sigma);
    const x = [s.aeroKwh, s.rollingKwh, s.hvacKwh];
    const y = s.measuredKwh - s.restKwh;
    const scaled = x[0] + x[1] + x[2];
    flatNum += w * scaled * y;
    flatDen += w * scaled * scaled;
    for (let i = 0; i < 3; i++) {
      atb[i] += w * x[i] * y;
      scale[i] += (w * x[i] * x[i]) / rows.length;
      for (let j = 0; j < 3; j++) ata[i][j] += w * x[i] * x[j];
    }
  }
  const flat = flatDen > 0 ? clamp(flatNum / flatDen, FACTOR_MIN, FACTOR_MAX) : 1;
  for (let i = 0; i < 3; i++) {
    const lambda = PRIOR_SEGMENTS * Math.max(scale[i], 1e-9);
    ata[i][i] += lambda;
    atb[i] += lambda * flat;
  }
  const x = solve(ata, atb);
  if (!x || !x.every(Number.isFinite)) return base;
  const factors = {
    aero: Number(clamp(x[0], FACTOR_MIN, FACTOR_MAX).toFixed(3)),
    rolling: Number(clamp(x[1], FACTOR_MIN, FACTOR_MAX).toFixed(3)),
    hvac: Number(clamp(x[2], FACTOR_MIN, FACTOR_MAX).toFixed(3)),
  };
  return { ...base, factors, errorAfterPct: meanError(factors) };
}

/** Newest first, without duplicates; at most `limit` segments. */
export function mergeSegments(
  existing: DrivenSegment[],
  added: DrivenSegment[],
  limit = 400,
): DrivenSegment[] {
  const byId = new Map<string, DrivenSegment>();
  for (const s of [...added, ...existing]) if (!byId.has(s.id)) byId.set(s.id, s);
  return [...byId.values()].sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, limit);
}
