import { calibrationMultiplier, temperatureBand } from './physics.js';
import { fitSegmentModel, matchingSegments, type SegmentFit } from './segmentModel.js';
import type {
  CalibrationEntry,
  DrivenSegment,
  RoutePlanResponse,
  TemperatureBand,
  VehicleProfile,
} from './types.js';

export interface Measurement {
  start: number;
  arrival: number;
  // Sum of the actual increases in battery percentage across all stops.
  charged: number;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Allowed range of the consumption correction, %. */
const ADJUSTMENT_MIN = -20;
const ADJUSTMENT_MAX = 25;
/** Trips that count for the correction (newest first). */
const MAX_TRIPS = 10;
/** Each older trip weighs this much less than the next newer one. */
const RECENCY_DECAY = 0.8;
/** A trip of this length or longer counts fully; shorter trips are noisier. */
const FULL_WEIGHT_KM = 250;
/** Weight of the current setting, in full-trip units: one trip cannot replace it. */
const PRIOR_WEIGHT = 1.5;
/** Largest change one new trip may cause, percentage points. */
const MAX_STEP = 4;

export interface CalibrationSample {
  impliedPct: number;
  distanceKm: number;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Consumption correction learned from several trips (newest first): a weighted mean of what
 * each trip implies, after dropping outliers (more than 2.5 robust standard deviations from
 * the median), weighted by recency and distance and pulled towards the current setting.
 */
export function calibratedAdjustment(samples: CalibrationSample[], basePct: number): number {
  const recent = samples
    .slice(0, MAX_TRIPS)
    .filter((s) => Number.isFinite(s.impliedPct) && Number.isFinite(s.distanceKm));
  if (recent.length === 0) return basePct;
  const values = recent.map((s) => clamp(s.impliedPct, ADJUSTMENT_MIN, ADJUSTMENT_MAX));
  const med = median(values);
  const mad = median(values.map((v) => Math.abs(v - med)));
  const limit = Math.max(3, 2.5 * 1.4826 * mad);
  let sum = PRIOR_WEIGHT * basePct;
  let weight = PRIOR_WEIGHT;
  recent.forEach((s, i) => {
    if (recent.length >= 3 && Math.abs(values[i] - med) > limit) return;
    const w = Math.pow(RECENCY_DECAY, i) * clamp(s.distanceKm / FULL_WEIGHT_KM, 0.2, 1);
    sum += w * values[i];
    weight += w;
  });
  return clamp(sum / weight, ADJUSTMENT_MIN, ADJUSTMENT_MAX);
}

/** Samples from stored entries; entries from before multi-trip calibration use their result. */
export function samplesFrom(history: CalibrationEntry[]): CalibrationSample[] {
  return history.map((e) => ({
    impliedPct: e.impliedAdjustmentPct ?? e.appliedAdjustmentPct,
    distanceKm: e.distanceKm,
  }));
}

export function matchingHistory(
  history: CalibrationEntry[],
  vehicle: VehicleProfile,
  rack: boolean,
) {
  return [...history]
    .filter(
      (e) =>
        e.vehicleId === vehicle.id &&
        e.bikeRackMounted === rack &&
        e.capacityKwh === vehicle.batteryUsableKwh &&
        e.baseAdjustmentPct === vehicle.consumptionAdjustmentPct,
    )
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

export function adjustmentFor(history: CalibrationEntry[], vehicle: VehicleProfile, rack: boolean) {
  const match = matchingHistory(history, vehicle, rack)[0];
  return match && Number.isFinite(match.appliedAdjustmentPct)
    ? clamp(match.appliedAdjustmentPct, ADJUSTMENT_MIN, ADJUSTMENT_MAX)
    : vehicle.consumptionAdjustmentPct || 0;
}

export const BAND_LABELS: Record<TemperatureBand, string> = {
  cold: 'unter 5 °C',
  mild: '5–20 °C',
  warm: 'über 20 °C',
};

/** Temperature band a stored trip counts for (its average temperature). */
export function entryBand(entry: CalibrationEntry): TemperatureBand {
  return temperatureBand(entry.avgTempC);
}

/**
 * Learned correction per temperature band: the latest matching trip in each band. Bands
 * without a trip are left out; the planner then uses the overall correction (adjustmentFor).
 */
export function adjustmentsByBand(
  history: CalibrationEntry[],
  vehicle: VehicleProfile,
  rack: boolean,
): Partial<Record<TemperatureBand, number>> {
  const out: Partial<Record<TemperatureBand, number>> = {};
  for (const e of matchingHistory(history, vehicle, rack)) {
    const band = entryBand(e);
    if (out[band] === undefined && Number.isFinite(e.appliedAdjustmentPct)) {
      out[band] = clamp(e.appliedAdjustmentPct, ADJUSTMENT_MIN, ADJUSTMENT_MAX);
    }
  }
  return out;
}

/** Vehicle as the planner should use it: overall correction plus the per-band ones. */
export function calibratedVehicle(
  history: CalibrationEntry[],
  vehicle: VehicleProfile,
  rack: boolean,
): VehicleProfile {
  const byBand = adjustmentsByBand(history, vehicle, rack);
  return {
    ...vehicle,
    consumptionAdjustmentPct: adjustmentFor(history, vehicle, rack),
    ...(Object.keys(byBand).length ? { consumptionAdjustmentByBandPct: byBand } : {}),
  };
}

/**
 * The vehicle the planner uses: with enough recorded driving the learned factors (they replace
 * the percentage correction), otherwise the correction per temperature band.
 */
export function planningVehicle(
  history: CalibrationEntry[],
  segments: DrivenSegment[],
  vehicle: VehicleProfile,
  rack: boolean,
): { vehicle: VehicleProfile; fit: SegmentFit } {
  const fit = fitSegmentModel(matchingSegments(segments, vehicle, rack));
  return fit.factors
    ? { vehicle: { ...vehicle, consumptionAdjustmentPct: 0, learnedFactors: fit.factors }, fit }
    : { vehicle: calibratedVehicle(history, vehicle, rack), fit };
}

/**
 * Average calibration multiplier a plan was computed with, weighted by the energy of each
 * profile interval: planned energy = uncalibrated energy × this value.
 */
export function planMultiplier(plan: RoutePlanResponse, vehicle: VehicleProfile): number {
  let calibrated = 0;
  let raw = 0;
  const pts = plan.profile;
  for (let i = 1; i < pts.length; i++) {
    const km = pts[i].distanceKm - pts[i - 1].distanceKm;
    if (!(km > 0)) continue;
    const kwh = (pts[i].consumptionKwhPer100 * km) / 100;
    calibrated += kwh;
    raw += kwh / calibrationMultiplier(vehicle, pts[i].tempC);
  }
  return calibrated > 0 && raw > 0 ? calibrated / raw : calibrationMultiplier(vehicle, 15);
}

/**
 * Everything the trip review needs for the band this trip counts for: its current
 * correction, the earlier trips in that band and the multiplier the plan was made with.
 */
export type TripCalibration = ReturnType<typeof bandCalibration> & {
  /** Learning from recorded drives; with factors, the percentage correction is not used. */
  learned?: SegmentFit;
};

export function bandCalibration(
  plan: RoutePlanResponse,
  history: CalibrationEntry[],
  vehicle: VehicleProfile,
  rack: boolean,
  /** Vehicle the plan was computed with (planningVehicle); default: the band correction. */
  planned?: VehicleProfile,
) {
  const band = temperatureBand(plan.weather.avgTempC);
  const effective = calibratedVehicle(history, vehicle, rack);
  const adjustment =
    effective.consumptionAdjustmentByBandPct?.[band] ?? effective.consumptionAdjustmentPct;
  return {
    band,
    adjustment,
    history: matchingHistory(history, vehicle, rack).filter((e) => entryBand(e) === band),
    basePct: vehicle.consumptionAdjustmentPct || 0,
    multiplier: planMultiplier(plan, planned ?? effective),
  };
}

/**
 * Checks a finished trip and proposes the new correction. `history` are the earlier
 * matching trips (newest first, see matchingHistory); `basePct` the vehicle's own setting.
 */
export function assessTrip(
  plan: RoutePlanResponse,
  capacity: number,
  adjustment: number,
  m: Measurement,
  history: CalibrationEntry[] = [],
  basePct = adjustment,
  /** Multiplier the plan was computed with (planMultiplier); default: 1 + adjustment. */
  multiplier = 1 + adjustment / 100,
) {
  const { start, arrival, charged } = m;
  if (
    ![start, arrival, charged, capacity, adjustment].every(Number.isFinite) ||
    capacity <= 0 ||
    start < 0 ||
    start > 100 ||
    arrival < 0 ||
    arrival > 100 ||
    charged < 0 ||
    charged >
      100 *
        (plan.chargingStops.length + (plan.stays ?? []).filter((s) => s.energyAddedKwh > 0).length)
  )
    return { error: 'Bitte prüfe die Akkustände und die geladene Menge.' } as const;
  const measured = (capacity * (start - arrival + charged)) / 100;
  const planned = plan.summary.totalEnergyConsumedKwh;
  if (
    !Number.isFinite(planned) ||
    planned < capacity * 0.12 ||
    measured < capacity * 0.12 ||
    plan.summary.totalDistanceKm < 15
  )
    return {
      error: 'Für eine Kalibrierung sind mindestens 15 km und 12 % Akkunutzung nötig.',
    } as const;
  const ratio = measured / planned;
  if (ratio < 0.65 || ratio > 1.35)
    return {
      error: 'Abweichung über 35 %. Prüfe Umwege, Zwischenladungen und Messwerte.',
    } as const;
  // The prediction already includes the plan's multiplier, so the trip implies this one:
  const implied = 100 * multiplier * ratio - 100;
  const target = calibratedAdjustment(
    [{ impliedPct: implied, distanceKm: plan.summary.totalDistanceKm }, ...samplesFrom(history)],
    basePct,
  );
  const next = Number(
    clamp(
      clamp(target, adjustment - MAX_STEP, adjustment + MAX_STEP),
      ADJUSTMENT_MIN,
      ADJUSTMENT_MAX,
    ).toFixed(1),
  );
  return { measured, planned, next, implied, errorPct: 100 * (ratio - 1) } as const;
}
