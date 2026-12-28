import { visitDistances } from './journey.js';
import { evaluateStopPricing } from './pricing.js';
import {
  calculateSegmentEnergy,
  estimatePreconditioning,
  simulateChargingSession,
} from './physics.js';
import type {
  BackupCharger,
  ChargerStation,
  EnergyBreakdown,
  PlannedChargingStop,
  PlannedStay,
  RouteProfilePoint,
  StayOptions,
  TripOptions,
  VehicleProfile,
} from './types.js';

/** Fixed time per charging stop for plugging in, payment and leaving (min). */
const STOP_OVERHEAD_MIN = 3;
/** Assumed average speed on the off-route detour to a charger and back (km/h). */
const DETOUR_AVG_SPEED_KMH = 48;
/** Share of the socket's energy that reaches the battery when charging with AC. */
const AC_CHARGE_EFFICIENCY = 0.9;
/** Level a backup charger must still be reached with, coming from the planned stop. */
const BACKUP_MIN_SOC_PCT = 5;
/** How far along the route to look for a backup charger (km). */
const BACKUP_RANGE_KM = 50;
const MAX_BACKUPS = 6;

/** A stay together with its position on the route. */
export interface StayVisit extends StayOptions {
  label: string;
  lat: number;
  lng: number;
  routeKm: number;
}

export interface RouteSample {
  lat: number;
  lng: number;
  distanceKm: number; // cumulative distance from start
  elevationM: number;
  speedKmh: number;
  /** Average reached with traffic, if known; the driving time follows from it. */
  avgSpeedKmh?: number;
  tempC: number;
  headwindKmh: number;
  precipitationMm: number;
}

export interface EvaluatedSample extends RouteSample {
  segDistanceKm: number;
  segEnergyKwh: number;
  segDurationSec: number;
  cumEnergyKwh: number;
  cumDurationSec: number;
  consumptionKwhPer100: number;
}

export interface OptimizationOutput {
  profile: RouteProfilePoint[];
  chargingStops: PlannedChargingStop[];
  stays: PlannedStay[];
  energyBreakdown: EnergyBreakdown;
  drivingTimeMin: number;
  chargingTimeMin: number;
  totalDistanceKm: number;
  totalEnergyConsumedKwh: number;
  totalEnergyChargedKwh: number;
  estimatedChargingCostEur: number;
  arrivalSocPct: number;
  reachableWithoutCharging: boolean;
  warnings: string[];
}

/** Lowest charge target the planner uses; lower targets make most long trips infeasible. */
export const MIN_CHARGE_TARGET_SOC_PCT = 60;

export function evaluateRouteSegments(
  samples: RouteSample[],
  vehicle: VehicleProfile,
  options: TripOptions,
): {
  evaluated: EvaluatedSample[];
  breakdown: EnergyBreakdown;
  totalDurationSec: number;
} {
  const evaluated: EvaluatedSample[] = [];
  const breakdown: EnergyBreakdown = {
    totalKwh: 0,
    aerodynamicKwh: 0,
    rollingKwh: 0,
    elevationNetKwh: 0,
    elevationClimbKwh: 0,
    regenRecoveredKwh: 0,
    hvacAndAuxKwh: 0,
    windImpactKwh: 0,
  };

  let cumEnergyKwh = 0;
  let cumDurationSec = 0;

  for (let i = 0; i < samples.length; i++) {
    const curr = samples[i];
    if (i === 0) {
      evaluated.push({
        ...curr,
        segDistanceKm: 0,
        segEnergyKwh: 0,
        segDurationSec: 0,
        cumEnergyKwh: 0,
        cumDurationSec: 0,
        consumptionKwhPer100: vehicle.referenceConsumption110Kwh100,
      });
      continue;
    }

    const prev = samples[i - 1];
    const segDistanceKm = Math.max(0, curr.distanceKm - prev.distanceKm);
    const segRes = calculateSegmentEnergy(
      {
        distanceM: segDistanceKm * 1000,
        elevationDeltaM: curr.elevationM - prev.elevationM,
        avgElevationM: (curr.elevationM + prev.elevationM) / 2,
        speedKmh: curr.speedKmh,
        avgSpeedKmh: curr.avgSpeedKmh,
        tempC: curr.tempC,
        headwindKmh: curr.headwindKmh,
        precipitationMm: curr.precipitationMm,
      },
      vehicle,
      options,
    );

    cumEnergyKwh += segRes.totalKwh;
    cumDurationSec += segRes.durationSec;

    breakdown.totalKwh += segRes.totalKwh;
    breakdown.aerodynamicKwh += segRes.aerodynamicKwh;
    breakdown.rollingKwh += segRes.rollingKwh;
    breakdown.elevationNetKwh += segRes.elevationNetKwh;
    breakdown.elevationClimbKwh += segRes.elevationClimbKwh;
    breakdown.regenRecoveredKwh += segRes.regenRecoveredKwh;
    breakdown.hvacAndAuxKwh += segRes.hvacAndAuxKwh;
    breakdown.windImpactKwh += segRes.windImpactKwh;

    const consumptionKwhPer100 =
      segDistanceKm > 0.05
        ? Math.max(-25, Math.min(60, (segRes.totalKwh / segDistanceKm) * 100))
        : vehicle.referenceConsumption110Kwh100;

    evaluated.push({
      ...curr,
      segDistanceKm,
      segEnergyKwh: segRes.totalKwh,
      segDurationSec: segRes.durationSec,
      cumEnergyKwh,
      cumDurationSec,
      consumptionKwhPer100,
    });
  }

  return { evaluated, breakdown, totalDurationSec: cumDurationSec };
}

function interpolateSampleAtKm(evaluated: EvaluatedSample[], km: number): EvaluatedSample {
  if (!evaluated.length) {
    throw new Error('Route has no sample points');
  }
  if (km <= evaluated[0].distanceKm) return evaluated[0];
  const last = evaluated[evaluated.length - 1];
  if (km >= last.distanceKm) return last;

  for (let i = 0; i < evaluated.length - 1; i++) {
    const a = evaluated[i];
    const b = evaluated[i + 1];
    if (km >= a.distanceKm && km <= b.distanceKm) {
      const span = Math.max(0.0001, b.distanceKm - a.distanceKm);
      const t = (km - a.distanceKm) / span;
      return {
        lat: a.lat + t * (b.lat - a.lat),
        lng: a.lng + t * (b.lng - a.lng),
        distanceKm: km,
        elevationM: a.elevationM + t * (b.elevationM - a.elevationM),
        speedKmh: a.speedKmh + t * (b.speedKmh - a.speedKmh),
        tempC: a.tempC + t * (b.tempC - a.tempC),
        headwindKmh: a.headwindKmh + t * (b.headwindKmh - a.headwindKmh),
        precipitationMm: a.precipitationMm + t * (b.precipitationMm - a.precipitationMm),
        segDistanceKm: 0,
        segEnergyKwh: 0,
        segDurationSec: 0,
        cumEnergyKwh: a.cumEnergyKwh + t * (b.cumEnergyKwh - a.cumEnergyKwh),
        cumDurationSec: a.cumDurationSec + t * (b.cumDurationSec - a.cumDurationSec),
        consumptionKwhPer100: a.consumptionKwhPer100,
      };
    }
  }
  return last;
}

/**
 * Finds the peak cumulative energy needed between fromKm and toKm
 * (crucial for mountain passes where you need enough SoC to crest the peak!).
 */
function maxEnergyBetweenKm(
  evaluated: EvaluatedSample[],
  fromKm: number,
  toKm: number,
): { endDeltaKwh: number; peakDeltaKwh: number } {
  const startEnergy = interpolateSampleAtKm(evaluated, fromKm).cumEnergyKwh;
  const endEnergy = interpolateSampleAtKm(evaluated, toKm).cumEnergyKwh;
  let peak = endEnergy - startEnergy;

  for (const s of evaluated) {
    if (s.distanceKm > fromKm && s.distanceKm < toKm) {
      const delta = s.cumEnergyKwh - startEnergy;
      if (delta > peak) peak = delta;
    }
  }

  return {
    endDeltaKwh: endEnergy - startEnergy,
    peakDeltaKwh: peak,
  };
}

function isLikelyRestHub(station: ChargerStation): boolean {
  const labelLower =
    `${station.name} ${station.operator} ${station.address ?? ''} ${station.amenitiesText ?? ''}`.toLowerCase();
  return (
    labelLower.includes('rast') ||
    labelLower.includes('autohof') ||
    labelLower.includes('landzeit') ||
    labelLower.includes('rosenberger') ||
    labelLower.includes('marché') ||
    labelLower.includes('asfinag') ||
    labelLower.includes('omv') ||
    labelLower.includes('shell') ||
    labelLower.includes('aral') ||
    labelLower.includes('ionity') ||
    labelLower.includes('fastned') ||
    (station.stallCount ?? 0) >= 4
  );
}

function isInMealBreakWindow(station: ChargerStation, options: TripOptions): boolean {
  const mb = options.mealBreak;
  if (!mb?.enabled) return false;
  const targetKm = Math.max(40, mb.afterHours * 105);
  return Math.abs(station.routeKm - targetKm) <= 65 && isLikelyRestHub(station);
}

function computeStationPreferencePenaltyMin(
  station: ChargerStation,
  options: TripOptions,
  lockedIds: Set<string>,
  favoriteIds: Set<string> = new Set(),
): number {
  if (lockedIds.has(station.id) || favoriteIds.has(station.id)) return 0;

  let penalty = 0;

  // Network preference (non-negative relative penalty so extra stops never yield negative cost)
  const label = `${station.operator} ${station.name}`.toLowerCase();
  const pref = options.preferredOperators?.some((o) => label.includes(o.toLowerCase()))
    ? 'prefer'
    : station.networkId
      ? (options.networkPreferences[station.networkId] ?? 'neutral')
      : 'neutral';
  if (pref === 'neutral') penalty += 3.5;
  if (pref === 'avoid') penalty += 38;
  // Far more than any difference in charging or detour, so it decides wherever it can.
  if (options.serwaysOnly && !station.serways) penalty += 90;

  // Stall count reliability
  if (station.stallCount && station.stallCount < 4) {
    penalty += 1.5;
  }
  if (station.maxPowerKw < 75) penalty += 6;

  // Amenities preference
  const am = options.amenities;
  if (am && (am.restroom || am.trailerFriendly || am.dogFriendly || am.familyFriendly)) {
    if (!isLikelyRestHub(station)) penalty += 5;
  }

  // Live availability
  if (station.availability && station.availability.total > 0) {
    if (station.availability.available === 0) {
      penalty += 26; // All stalls currently occupied!
    } else if (station.availability.available === 1) {
      penalty += 2;
    }
  }

  // If user has personal favorites, slightly prefer them over non-favorites
  if (favoriteIds.size > 0) {
    penalty += 4;
  }

  return Math.max(0, penalty);
}

/**
 * Downsamples dense corridor chargers to at most ~48 high-quality candidates
 * while always preserving locked & favorite chargers and evenly covering the full corridor.
 */
function selectDpCandidates(
  chargers: ChargerStation[],
  totalDistanceKm: number,
  options: TripOptions,
  lockedIds: Set<string>,
  favoriteIds: Set<string> = new Set(),
): ChargerStation[] {
  if (chargers.length <= 48) return chargers;

  const pinned = chargers.filter((c) => lockedIds.has(c.id) || favoriteIds.has(c.id));
  const others = chargers.filter((c) => !lockedIds.has(c.id) && !favoriteIds.has(c.id));

  // Bucket into ~24 route slices and keep top 2 stations per slice
  const sliceCount = Math.max(8, Math.min(24, Math.ceil(totalDistanceKm / 40)));
  const sliceKm = totalDistanceKm / sliceCount;
  const kept = new Map<string, ChargerStation>();
  for (const c of pinned) kept.set(c.id + '@' + c.routeKm, c);

  for (let s = 0; s < sliceCount; s++) {
    const lo = s * sliceKm;
    const hi = (s + 1) * sliceKm;
    const inSlice = others
      .filter((c) => c.routeKm >= lo && c.routeKm < hi)
      .sort((a, b) => {
        const aScore =
          a.maxPowerKw * 0.4 -
          a.distanceFromRouteKm * 18 -
          computeStationPreferencePenaltyMin(a, options, lockedIds, favoriteIds) * 3;
        const bScore =
          b.maxPowerKw * 0.4 -
          b.distanceFromRouteKm * 18 -
          computeStationPreferencePenaltyMin(b, options, lockedIds, favoriteIds) * 3;
        return bScore - aScore;
      });
    const best = inSlice.slice(0, 2);
    // Keep a way out for where no Serways charger can be reached.
    const other = options.serwaysOnly ? inSlice.find((c) => !c.serways) : undefined;
    if (other) best.push(other);
    for (const c of best) kept.set(c.id + '@' + c.routeKm, c);
  }

  return Array.from(kept.values()).sort((a, b) => a.routeKm - b.routeKm);
}

/** Battery level the car could gain during a stay, before the chosen limit applies (%). */
function stayGainPct(stay: StayOptions, vehicle: VehicleProfile): number {
  const kwh =
    Math.min(stay.chargePowerKw, vehicle.maxAcPowerKw) * (stay.minutes / 60) * AC_CHARGE_EFFICIENCY;
  return (Math.max(0, kwh) / Math.max(10, vehicle.batteryUsableKwh)) * 100;
}

function socAfterStay(stay: StayOptions, vehicle: VehicleProfile, arrivalSocPct: number): number {
  return Math.max(
    arrivalSocPct,
    Math.min(stay.chargeToSocPct, arrivalSocPct + stayGainPct(stay, vehicle)),
  );
}

/** Lowest level to arrive with. Where the car charges, the socket may turn out to be taken. */
function stayFloorPct(stay: StayOptions, options: TripOptions, chargerFloor: number): number {
  return stay.chargePowerKw > 0
    ? Math.max(chargerFloor, options.minDestinationSocPct)
    : chargerFloor;
}

/** Level needed on arrival at a stay to leave it with `departure`. */
function arrivalForStay(
  stay: StayOptions,
  vehicle: VehicleProfile,
  departure: number,
  floor: number,
): number {
  return departure <= stay.chargeToSocPct
    ? Math.max(floor, departure - stayGainPct(stay, vehicle))
    : departure;
}

function buildPlannedStay(
  stay: StayVisit,
  vehicle: VehicleProfile,
  arrivalSocPct: number,
  km = stay.routeKm,
): PlannedStay {
  const departureSocPct = socAfterStay(stay, vehicle, arrivalSocPct);
  return {
    label: stay.label,
    lat: stay.lat,
    lng: stay.lng,
    minutes: stay.minutes,
    chargePowerKw: stay.chargePowerKw,
    chargeToSocPct: stay.chargeToSocPct,
    distanceFromStartKm: Number(km.toFixed(1)),
    arrivalSocPct: Number(arrivalSocPct.toFixed(1)),
    departureSocPct: Number(departureSocPct.toFixed(1)),
    energyAddedKwh: Number(
      (((departureSocPct - arrivalSocPct) / 100) * vehicle.batteryUsableKwh).toFixed(1),
    ),
  };
}

interface DpChoice {
  stay?: StayVisit;
  station: ChargerStation;
  arrivalSocPct: number;
  departureSocPct: number;
}

/** The level to charge to at a station: chosen for this stop, else the standard, else open. */
function chargeTargetFor(
  stationId: string,
  options: TripOptions,
  lockedSet: Set<string>,
): number | undefined {
  const chosen = lockedSet.has(stationId) ? options.chargeTargets?.[stationId] : undefined;
  return chosen ?? (options.standardChargeTargetSocPct || undefined);
}

/**
 * Dynamic Programming / Shortest-Path State-Space Solver over corridor chargers & discrete departure SoC buckets.
 * Globally optimizes total trip time ('fastest') or total charging cost ('cheapest') while strictly obeying
 * mountain-pass peak energy, min arrival SoC, max charge limit, and locked chargers.
 */
function solveChargingStopsDp(params: {
  evaluated: EvaluatedSample[];
  candidates: ChargerStation[];
  totalDistanceKm: number;
  avgKwhPerKm: number;
  usableKwh: number;
  vehicle: VehicleProfile;
  options: TripOptions;
  lockedSet: Set<string>;
  favoriteSet: Set<string>;
  floorSoc: number;
  minSafeMidwaySoc: number;
  /** Stays by the id of their pseudo station among the candidates; they are never skipped. */
  staysById: Map<string, StayVisit>;
  /** Second attempt when the chosen levels allow no plan: they become lower bounds. */
  chargeTargetsAreMinimum?: boolean;
  /** Fixed chargers at waypoints; the stop before them may charge only what reaching them needs. */
  waypointSet?: Set<string>;
  /** The standard level is a lower bound, to find a plan with fewer stops. */
  aboveStandard?: boolean;
}): DpChoice[] | null {
  const {
    evaluated,
    candidates,
    totalDistanceKm,
    avgKwhPerKm,
    usableKwh,
    vehicle,
    options,
    lockedSet,
    favoriteSet,
    floorSoc,
    minSafeMidwaySoc,
    staysById,
    chargeTargetsAreMinimum = false,
    aboveStandard = false,
    waypointSet = new Set<string>(),
  } = params;

  const N = candidates.length;
  const DEST = N + 1;
  const userMaxLimit = Math.max(
    MIN_CHARGE_TARGET_SOC_PCT,
    Math.min(100, options.maxChargeTargetSocPct || 100),
  );
  const strategy = options.chargeStopStrategy ?? 'optimal';
  const goal = options.routeOptimizationGoal ?? 'fastest';
  // Looking for fewer stops, a stop weighs more than the slow charging near full, but for 'fewer'
  // still less than a network the driver avoids.
  const stopPenaltyMin = aboveStandard
    ? strategy === 'fewest'
      ? 60
      : 30
    : strategy === 'fewest'
      ? 16
      : strategy === 'fewer'
        ? 7
        : 2.5;

  // Node coordinates (km) and one-way detour energy (kWh)
  const nodeKm = (idx: number): number => {
    if (idx === 0) return 0;
    if (idx === DEST) return totalDistanceKm;
    return candidates[idx - 1].routeKm;
  };
  const nodeDetourKwh = (idx: number): number => {
    if (idx === 0 || idx === DEST) return 0;
    return candidates[idx - 1].distanceFromRouteKm * avgKwhPerKm;
  };

  // Precompute pairwise leg energy & peak energy for fast DP transitions
  const legEndKwh = new Float64Array((DEST + 1) * (DEST + 1));
  const legPeakKwh = new Float64Array((DEST + 1) * (DEST + 1));
  const stride = DEST + 1;
  for (let u = 0; u <= N; u++) {
    const kmU = nodeKm(u);
    for (let v = u + 1; v <= DEST; v++) {
      const kmV = nodeKm(v);
      const res = maxEnergyBetweenKm(evaluated, kmU, kmV);
      legEndKwh[u * stride + v] = res.endDeltaKwh;
      legPeakKwh[u * stride + v] = res.peakDeltaKwh;
    }
  }

  const stayAt = (idx: number): StayVisit | undefined =>
    idx > 0 && idx < DEST ? staysById.get(candidates[idx - 1].id) : undefined;

  // Track indices of locked chargers (1..N) that MUST NOT be skipped
  const lockedIndices: number[] = [];
  for (let i = 1; i <= N; i++) {
    if (lockedSet.has(candidates[i - 1].id) || stayAt(i)) {
      lockedIndices.push(i);
    }
  }
  const hasLockedBetween = (u: number, v: number): boolean => {
    for (const li of lockedIndices) {
      if (li > u && li < v) return true;
    }
    return false;
  };

  // DP state table: dp[node] maps integer departure SoC (0..100) -> best cumulative cost + parent pointer
  interface StateRecord {
    cost: number;
    stopsCount: number;
    prevNode: number;
    prevDepSoc: number;
    arrivalSocPct: number;
    departureSocPct: number;
  }

  const dp: Array<Map<number, StateRecord>> = Array.from(
    { length: DEST + 1 },
    () => new Map<number, StateRecord>(),
  );

  const startSocInt = Math.round(options.startSocPct);
  dp[0].set(startSocInt, {
    cost: 0,
    stopsCount: 0,
    prevNode: -1,
    prevDepSoc: -1,
    arrivalSocPct: options.startSocPct,
    departureSocPct: options.startSocPct,
  });

  // Precompute sample temps and drive times at each charger
  const nodeTempC: number[] = [15];
  const nodeDriveMin: number[] = [0];
  // The battery cools down during a stay, so driving time counts from the last one.
  let restedAtMin = 0;
  for (let i = 1; i <= N; i++) {
    const sample = interpolateSampleAtKm(evaluated, candidates[i - 1].routeKm);
    nodeTempC.push(
      typeof options.liveBatteryTempC === 'number' && Number.isFinite(options.liveBatteryTempC)
        ? options.liveBatteryTempC
        : sample.tempC,
    );
    nodeDriveMin.push(sample.cumDurationSec / 60 - restedAtMin);
    if (stayAt(i)) restedAtMin = sample.cumDurationSec / 60;
  }

  const isWaypointCharger = (idx: number): boolean =>
    idx > 0 && idx < DEST && waypointSet.has(candidates[idx - 1].id);

  /** Levels to leave node `v` with: enough for the next stay, and enough to finish the trip. */
  const levelsWithoutFurtherStop = (v: number): number[] => {
    const next = lockedIndices.find((i) => i > v) ?? DEST;
    const stay = stayAt(next);
    if (next !== DEST && !stay) {
      if (!isWaypointCharger(next)) return []; // a fixed charger comes first
      const preconditioning = estimatePreconditioning(
        vehicle,
        nodeTempC[next],
        options.batteryPreconditioning,
        nodeDriveMin[next],
        true,
      ).energyKwh;
      const kwh = nodeDetourKwh(v) + nodeDetourKwh(next) + preconditioning;
      const end = legEndKwh[v * stride + next] + kwh;
      const peak = Math.max(end, legPeakKwh[v * stride + next] + kwh);
      const need = floorSoc + (Math.max(end, peak) / usableKwh) * 100;
      return [Math.ceil(need + 0.5)];
    }
    const end = legEndKwh[v * stride + next] + nodeDetourKwh(v);
    const peak = Math.max(end, legPeakKwh[v * stride + next] + nodeDetourKwh(v));
    const needPeak = minSafeMidwaySoc + (peak / usableKwh) * 100;
    const leaveWith = (arrival: number) =>
      Math.ceil(Math.max(arrival + (end / usableKwh) * 100, needPeak) + 0.5);
    if (!stay) return [leaveWith(options.minDestinationSocPct)];
    const floor = stayFloorPct(stay, options, floorSoc);
    const onwards = levelsWithoutFurtherStop(next).map((departure) =>
      // One point more, because the levels between two stops are rounded.
      leaveWith(arrivalForStay(stay, vehicle, departure + 1, floor)),
    );
    return stay.chargePowerKw > 0 ? [leaveWith(floor), ...onwards] : onwards;
  };

  /** Lowest level to leave a stop with when another stop follows. */
  const standardFloorAt = (u: number): number => {
    if (stayAt(u)) return 0;
    const id = candidates[u - 1].id;
    const chosen = lockedSet.has(id) ? options.chargeTargets?.[id] : undefined;
    return chosen === undefined ? (options.standardChargeTargetSocPct ?? 0) : 0;
  };

  for (let u = 0; u <= N; u++) {
    const statesU = dp[u];
    if (statesU.size === 0) continue;

    // Process departure SoC states in ascending order. States are keyed by integer SoC,
    // so a node holds at most 101 of them; there is no further Pareto pruning.
    const finishLevels = u > 0 ? levelsWithoutFurtherStop(u) : [];
    const stateEntries = Array.from(statesU.entries()).sort((a, b) => a[0] - b[0]);

    for (const [depSocU, recU] of stateEntries) {
      if (recU.stopsCount >= 10) continue; // safety bound

      const returnDetourU = nodeDetourKwh(u);
      const finishes = finishLevels.some((level) => depSocU >= level);

      for (let v = u + 1; v <= DEST; v++) {
        // Never skip a locked charger!
        if (hasLockedBetween(u, v)) continue;

        const kmU = nodeKm(u);
        const kmV = nodeKm(v);
        const stayV = stayAt(v);
        if (u > 0 && v < DEST && kmV - kmU < 8 && !stayV && !stayAt(u)) continue;
        // Charging less than the standard level is meant for the last stop only.
        if (
          u > 0 &&
          v < DEST &&
          depSocU < standardFloorAt(u) &&
          !((stayV || isWaypointCharger(v)) && finishes)
        )
          continue;

        const entryDetourV = nodeDetourKwh(v);
        const precondKwhV =
          v < DEST && !stayV
            ? estimatePreconditioning(
                vehicle,
                nodeTempC[v],
                options.batteryPreconditioning,
                nodeDriveMin[v],
                u > 0 && !stayAt(u),
              ).energyKwh
            : 0;
        const endKwh = legEndKwh[u * stride + v] + returnDetourU + entryDetourV + precondKwhV;
        const peakKwh = Math.max(
          endKwh,
          legPeakKwh[u * stride + v] + returnDetourU + entryDetourV + precondKwhV,
        );

        const arrivalSocV = depSocU - (endKwh / usableKwh) * 100;
        const minSocOnLeg = depSocU - (peakKwh / usableKwh) * 100;

        if (v === DEST) {
          if (
            arrivalSocV < options.minDestinationSocPct - 0.1 ||
            minSocOnLeg < minSafeMidwaySoc - 0.5
          ) {
            continue;
          }
          // Reward slight excess arrival SoC weakly so ties favor comfortable buffer
          const finalCost = recU.cost;
          const destBucket = Math.round(arrivalSocV);
          const existing = dp[DEST].get(destBucket);
          if (!existing || finalCost < existing.cost) {
            dp[DEST].set(destBucket, {
              cost: finalCost,
              stopsCount: recU.stopsCount,
              prevNode: u,
              prevDepSoc: depSocU,
              arrivalSocPct: arrivalSocV,
              departureSocPct: arrivalSocV,
            });
          }
          continue;
        }

        // v is a charging station
        if (arrivalSocV < floorSoc - 0.5 || minSocOnLeg < floorSoc - 1.5) {
          continue;
        }

        const stationV = candidates[v - 1];
        if (stayV) {
          if (arrivalSocV < stayFloorPct(stayV, options, floorSoc) - 0.1) continue;
          const departure = socAfterStay(stayV, vehicle, arrivalSocV);
          const key = Math.floor(departure);
          const existing = dp[v].get(key);
          if (!existing || recU.cost < existing.cost) {
            dp[v].set(key, {
              cost: recU.cost,
              stopsCount: recU.stopsCount,
              prevNode: u,
              prevDepSoc: depSocU,
              arrivalSocPct: arrivalSocV,
              departureSocPct: departure,
            });
          }
          continue;
        }
        const chosenTarget = chargeTargetFor(stationV.id, options, lockedSet);
        // A level that is nearly reached is no reason to stop, unless the stop itself is fixed.
        const mustStop = lockedSet.has(stationV.id);
        if (chosenTarget !== undefined && !mustStop && chosenTarget <= arrivalSocV + 4) continue;
        const isStandard = standardFloorAt(v) > 0;
        const exactTarget =
          chargeTargetsAreMinimum || (aboveStandard && isStandard) ? undefined : chosenTarget;
        const chargeLimit = Math.max(userMaxLimit, chosenTarget ?? 0);
        const minChargeTo = Math.min(
          chargeLimit,
          Math.max(Math.ceil(arrivalSocV + 6), chosenTarget ?? 0),
        );

        // Build candidate departure SoC targets:
        // 1. Exact SoC needed to reach Destination directly (if feasible & no locked charger ahead)
        // 2. Discrete 5% buckets from minChargeTo up to userMaxLimit
        // A level chosen by the driver replaces both; above it, there is nothing to charge.
        const targetSet = new Set<number>();
        if (exactTarget !== undefined) {
          targetSet.add(Math.max(exactTarget, Math.ceil(arrivalSocV)));
        }

        for (const exactFinish of exactTarget === undefined || isStandard
          ? levelsWithoutFurtherStop(v)
          : []) {
          const lowest = isStandard ? Math.ceil(arrivalSocV + 6) : minChargeTo;
          const highest = isStandard && exactTarget !== undefined ? exactTarget : chargeLimit;
          if (
            isStandard ? exactFinish <= highest : exactFinish >= lowest && exactFinish <= highest
          ) {
            targetSet.add(Math.min(highest, Math.max(lowest, exactFinish)));
          }
        }

        if (exactTarget === undefined) {
          const firstBucket = Math.ceil(minChargeTo / 5) * 5;
          for (let b = firstBucket; b <= chargeLimit; b += 5) {
            targetSet.add(b);
          }
          targetSet.add(chargeLimit);
        }

        const overheadTimeMin = STOP_OVERHEAD_MIN;
        const detourMin = ((stationV.distanceFromRouteKm * 2) / DETOUR_AVG_SPEED_KMH) * 60;
        const prefPenaltyMin = computeStationPreferencePenaltyMin(
          stationV,
          options,
          lockedSet,
          favoriteSet,
        );
        const mealWindow = isInMealBreakWindow(stationV, options);
        const driveTimeMinV = nodeDriveMin[v];

        for (const depSocV of targetSet) {
          if (exactTarget === undefined && depSocV <= arrivalSocV + 4) continue;
          const sim = simulateChargingSession(
            vehicle,
            arrivalSocV,
            depSocV,
            stationV.maxPowerKw,
            nodeTempC[v],
            options.batteryPreconditioning,
            driveTimeMinV,
            u > 0 && !stayAt(u),
          );
          const pricing = evaluateStopPricing({
            networkId: stationV.networkId,
            energyAddedKwh: sim.energyAddedKwh,
            chargeTimeMin: sim.chargeTimeMin,
            adHocPrice: stationV.adHocPrice,
            chargingCards: options.chargingCards,
            networkPricesEurPerKwh: options.networkPricesEurPerKwh,
            fallbackPriceEurPerKwh: options.defaultFallbackPriceEurPerKwh,
          });

          // If user plans a meal/coffee break around this km, charging during the break is mostly "free time"
          const mealCreditMin =
            mealWindow && options.mealBreak?.enabled
              ? Math.min(sim.chargeTimeMin * 0.72, options.mealBreak.durationMin * 0.7)
              : 0;
          const effectiveChargeMin = Math.max(2, sim.chargeTimeMin - mealCreditMin);
          const timeCostMin = effectiveChargeMin + overheadTimeMin + detourMin + stopPenaltyMin;
          const costEur = pricing.bestQuote.estimatedCostEur;

          // Objective function: 'fastest' minimizes total trip time; 'cheapest' minimizes € cost!
          const edgeCost =
            goal === 'cheapest'
              ? costEur * 5.0 + timeCostMin * 0.22 + prefPenaltyMin * 0.45
              : timeCostMin + prefPenaltyMin + (options.showCosts === false ? 0 : costEur * 0.12);

          const nextCost = recU.cost + edgeCost;
          const existing = dp[v].get(depSocV);
          if (!existing || nextCost < existing.cost) {
            dp[v].set(depSocV, {
              cost: nextCost,
              stopsCount: recU.stopsCount + 1,
              prevNode: u,
              prevDepSoc: depSocU,
              arrivalSocPct: arrivalSocV,
              departureSocPct: depSocV,
            });
          }
        }
      }
    }
  }

  // Find globally best final state at DEST
  let bestDestRec: StateRecord | null = null;
  for (const rec of dp[DEST].values()) {
    if (!bestDestRec || rec.cost < bestDestRec.cost) {
      bestDestRec = rec;
    }
  }

  if (!bestDestRec) return null;

  // Backtrack path from DEST to 0
  const choices: DpChoice[] = [];
  let curNode = bestDestRec.prevNode;
  let curDepSoc = bestDestRec.prevDepSoc;

  while (curNode > 0) {
    const rec = dp[curNode].get(curDepSoc);
    if (!rec) break;
    choices.push({
      station: candidates[curNode - 1],
      stay: stayAt(curNode),
      arrivalSocPct: rec.arrivalSocPct,
      departureSocPct: rec.departureSocPct,
    });
    curNode = rec.prevNode;
    curDepSoc = rec.prevDepSoc;
  }

  choices.reverse();
  return choices;
}

/**
 * Backup chargers for a stop, the best one first. "Reachable" means: for a charger further on,
 * with the battery level at the planned stop, because that is where a full site is noticed; for
 * one before it, coming from the previous charge.
 */
function pickBackups(params: {
  chargers: ChargerStation[];
  station: ChargerStation;
  routeKm: number;
  arrivalSocPct: number;
  detourKm: number;
  /** No backup from before the previous charge or stay. */
  previousKm: number;
  evaluated: EvaluatedSample[];
  vehicle: VehicleProfile;
  options: TripOptions;
}): BackupCharger[] {
  const { station, routeKm, arrivalSocPct, evaluated, vehicle, options } = params;
  const total = evaluated[evaluated.length - 1].distanceKm;
  const usableKwh = Math.max(10, vehicle.batteryUsableKwh);
  const kwhPerKm = Math.max(
    0.12,
    evaluated[evaluated.length - 1].cumEnergyKwh / Math.max(1, total),
  );
  const minutes = (c: BackupCharger) =>
    computeStationPreferencePenaltyMin(c, options, new Set()) +
    (Math.abs(c.offsetKm) + c.distanceFromRouteKm * 2) * 0.6 +
    // Fast enough is enough: twice the power does not make up for a long way.
    (c.maxPowerKw < options.minChargerPowerKw ? 15 : 0);

  return params.chargers
    .filter((c) => c.id !== station.id && Math.abs(c.routeKm - station.routeKm) <= BACKUP_RANGE_KM)
    .flatMap((c): BackupCharger[] => {
      const offsetKm = c.routeKm - station.routeKm;
      const km = routeKm + offsetKm;
      if (km <= params.previousKm || km >= total) return [];
      const ahead = offsetKm >= 0;
      const leg = ahead
        ? maxEnergyBetweenKm(evaluated, routeKm, km)
        : maxEnergyBetweenKm(evaluated, km, routeKm);
      const detourKwh =
        (c.distanceFromRouteKm + (ahead ? params.detourKm / 2 : -params.detourKm / 2)) * kwhPerKm;
      const drop = ((ahead ? leg.endDeltaKwh : -leg.endDeltaKwh) + detourKwh) / usableKwh;
      const arrival = arrivalSocPct - drop * 100;
      const lowest = ahead
        ? arrivalSocPct - ((leg.peakDeltaKwh + detourKwh) / usableKwh) * 100
        : arrival;
      if (Math.min(arrival, lowest) < BACKUP_MIN_SOC_PCT) return [];
      return [
        {
          ...c,
          offsetKm: Number(offsetKm.toFixed(1)),
          arrivalSocPct: Number(arrival.toFixed(1)),
        },
      ];
    })
    .sort((a, b) => Number(a.offsetKm < 0) - Number(b.offsetKm < 0) || minutes(a) - minutes(b))
    .filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i)
    .slice(0, MAX_BACKUPS);
}

/** Simulates one charging session (curve + temperature) and prices it. */
function buildPlannedStop(params: {
  station: ChargerStation;
  arrivalSocPct: number;
  departureSocPct: number;
  routeKm: number;
  detourKm: number;
  evaluated: EvaluatedSample[];
  vehicle: VehicleProfile;
  options: TripOptions;
  /** Chargers to choose backups from. */
  nearby: ChargerStation[];
  /** Where the car last charged or stayed. */
  previousKm: number;
  /** Driving time before the last stay; the battery has cooled down since (min). */
  restedAtMin?: number;
  alreadyWarmFromPrevCharge?: boolean;
}): PlannedChargingStop {
  const {
    station,
    arrivalSocPct,
    departureSocPct,
    routeKm,
    detourKm,
    evaluated,
    vehicle,
    options,
    alreadyWarmFromPrevCharge = false,
  } = params;
  const localSample = interpolateSampleAtKm(evaluated, routeKm);
  const effTempC =
    typeof options.liveBatteryTempC === 'number' && Number.isFinite(options.liveBatteryTempC)
      ? options.liveBatteryTempC
      : localSample.tempC;
  const driveTimeMin = localSample.cumDurationSec / 60 - (params.restedAtMin ?? 0);

  const sim = simulateChargingSession(
    vehicle,
    arrivalSocPct,
    departureSocPct,
    station.maxPowerKw,
    effTempC,
    options.batteryPreconditioning,
    driveTimeMin,
    alreadyWarmFromPrevCharge,
  );

  const pricing = evaluateStopPricing({
    networkId: station.networkId,
    energyAddedKwh: sim.energyAddedKwh,
    chargeTimeMin: sim.chargeTimeMin,
    adHocPrice: station.adHocPrice,
    chargingCards: options.chargingCards,
    networkPricesEurPerKwh: options.networkPricesEurPerKwh,
    fallbackPriceEurPerKwh: options.defaultFallbackPriceEurPerKwh,
  });

  return {
    station,
    arrivalSocPct: Number(arrivalSocPct.toFixed(1)),
    departureSocPct: Number(departureSocPct.toFixed(1)),
    energyAddedKwh: Number(sim.energyAddedKwh.toFixed(1)),
    chargeTimeMin: Number(sim.chargeTimeMin.toFixed(1)),
    overheadTimeMin: STOP_OVERHEAD_MIN,
    avgChargePowerKw: Number(sim.avgPowerKw.toFixed(1)),
    peakChargePowerKw: Number(sim.peakPowerKw.toFixed(1)),
    distanceFromStartKm: Number(routeKm.toFixed(1)),
    detourKm: Number(detourKm.toFixed(1)),
    estimatedCostEur: pricing.bestQuote.estimatedCostEur,
    priceEurPerKwh: pricing.bestQuote.effectiveEurPerKwh,
    bestCardQuote: pricing.bestQuote,
    adHocQuote: pricing.adHocQuote,
    allQuotes: pricing.allQuotes,
    preconditioningEnergyKwh: sim.preconditioningEnergyKwh || undefined,
    preconditioningRecommendedMinBefore: sim.preconditioningRecommendedMinBefore || undefined,
    coldBatteryWarning: sim.coldBatteryWarning,
    isMealBreakStop: isInMealBreakWindow(station, options) || undefined,
    alternatives: pickBackups({
      chargers: params.nearby,
      station,
      routeKm,
      arrivalSocPct,
      detourKm,
      previousKm: params.previousKm,
      evaluated,
      vehicle,
      options,
    }),
  };
}

/** A place where the battery level may jump: a charging stop or a stay. */
interface SocEvent {
  km: number;
  lat: number;
  lng: number;
  name: string;
  arrivalSocPct: number;
  departureSocPct: number;
  preheatKwh: number;
  /** Extra energy for the way back to the route. */
  returnKwh: number;
}

function socEvents(
  stops: PlannedChargingStop[],
  stays: PlannedStay[],
  returnKwh: (stop: PlannedChargingStop) => number,
): SocEvent[] {
  return [
    // Same order as in the solver, where a stay comes before a charger at the same place.
    ...stays.map((s) => ({
      km: s.distanceFromStartKm,
      lat: s.lat,
      lng: s.lng,
      name: s.label,
      arrivalSocPct: s.arrivalSocPct,
      departureSocPct: s.departureSocPct,
      preheatKwh: 0,
      returnKwh: 0,
    })),
    ...stops.map((s) => ({
      km: s.distanceFromStartKm,
      lat: s.station.lat,
      lng: s.station.lng,
      name: s.station.name,
      arrivalSocPct: s.arrivalSocPct,
      departureSocPct: s.departureSocPct,
      preheatKwh: s.preconditioningEnergyKwh ?? 0,
      returnKwh: returnKwh(s),
    })),
  ].sort((a, b) => a.km - b.km);
}

/**
 * Builds the SoC sawtooth profile along the evaluated samples.
 */
function buildSocProfile(
  evaluated: EvaluatedSample[],
  events: SocEvent[],
  startSocPct: number,
  usableKwh: number,
): RouteProfilePoint[] {
  const profile: RouteProfilePoint[] = [];
  let runningSoc = startSocPct;
  let stopIdx = 0;

  for (let i = 0; i < evaluated.length; i++) {
    const pt = evaluated[i];
    if (i > 0) {
      const prevKm = evaluated[i - 1].distanceKm;
      let preheatSegKwh = 0;
      const upcoming = events[stopIdx];
      if (upcoming && upcoming.preheatKwh > 0) {
        const preheatEndKm = upcoming.km;
        const preheatSpanKm = Math.max(10, Math.min(40, preheatEndKm));
        const preheatStartKm = Math.max(0, preheatEndKm - preheatSpanKm);
        const overlapStart = Math.max(prevKm, preheatStartKm);
        const overlapEnd = Math.min(pt.distanceKm, preheatEndKm);
        if (overlapEnd > overlapStart) {
          preheatSegKwh =
            upcoming.preheatKwh *
            ((overlapEnd - overlapStart) / Math.max(1, preheatEndKm - preheatStartKm));
        }
      }
      runningSoc -= ((pt.segEnergyKwh + preheatSegKwh) / usableKwh) * 100;
    }

    while (stopIdx < events.length && events[stopIdx].km <= pt.distanceKm) {
      const stop = events[stopIdx];
      const stopSample = interpolateSampleAtKm(evaluated, stop.km);
      for (const socPct of [stop.arrivalSocPct, stop.departureSocPct]) {
        profile.push({
          lat: stop.lat,
          lng: stop.lng,
          distanceKm: stop.km,
          elevationM: Math.round(stopSample.elevationM),
          socPct: Number(socPct.toFixed(1)),
          speedKmh: Math.round(stopSample.speedKmh),
          tempC: Number(stopSample.tempC.toFixed(1)),
          headwindKmh: Number(stopSample.headwindKmh.toFixed(1)),
          consumptionKwhPer100: Number(stopSample.consumptionKwhPer100.toFixed(1)),
          isChargingStop: true,
          stopName: stop.name,
        });
      }
      const afterStopDelta = pt.cumEnergyKwh - stopSample.cumEnergyKwh;
      runningSoc = stop.departureSocPct - ((afterStopDelta + stop.returnKwh) / usableKwh) * 100;
      stopIdx++;
    }

    profile.push({
      lat: pt.lat,
      lng: pt.lng,
      distanceKm: Number(pt.distanceKm.toFixed(2)),
      elevationM: Math.round(pt.elevationM),
      socPct: Number(runningSoc.toFixed(1)),
      speedKmh: Math.round(pt.speedKmh),
      tempC: Number(pt.tempC.toFixed(1)),
      headwindKmh: Number(pt.headwindKmh.toFixed(1)),
      consumptionKwhPer100: Number(pt.consumptionKwhPer100.toFixed(1)),
    });
  }
  return profile;
}

function roundBreakdown(b: EnergyBreakdown, totalKwh: number): EnergyBreakdown {
  return {
    totalKwh: Number(totalKwh.toFixed(2)),
    aerodynamicKwh: Number(b.aerodynamicKwh.toFixed(2)),
    rollingKwh: Number(b.rollingKwh.toFixed(2)),
    elevationNetKwh: Number(b.elevationNetKwh.toFixed(2)),
    elevationClimbKwh: Number(b.elevationClimbKwh.toFixed(2)),
    regenRecoveredKwh: Number(b.regenRecoveredKwh.toFixed(2)),
    hvacAndAuxKwh: Number(b.hvacAndAuxKwh.toFixed(2)),
    windImpactKwh: Number(b.windImpactKwh.toFixed(2)),
  };
}

/**
 * Re-evaluates an already chosen stop sequence on the real (re-routed) geometry that runs
 * through the chargers. Detours are part of the samples here, so no detour estimates are added.
 * Arrival SoC at every stop is recomputed; a departure target is raised (up to the user's max
 * charge limit) when the next leg would otherwise undercut the safety floor.
 */
export function replanStopsOnRoute(
  samples: RouteSample[],
  stops: PlannedChargingStop[],
  vehicle: VehicleProfile,
  options: TripOptions,
  projectedStops?: number[],
  /** Stays with their position on this geometry. */
  stays: StayVisit[] = [],
): OptimizationOutput {
  const warnings: string[] = [];
  const { evaluated, breakdown, totalDurationSec } = evaluateRouteSegments(
    samples,
    vehicle,
    options,
  );
  const usableKwh = Math.max(10, vehicle.batteryUsableKwh);
  const totalDistanceKm = evaluated.length ? evaluated[evaluated.length - 1].distanceKm : 0;
  const userMaxLimit = Math.max(
    MIN_CHARGE_TARGET_SOC_PCT,
    Math.min(100, options.maxChargeTargetSocPct || 100),
  );

  // The server also matches non-charging visits, so return stops stay after the turnaround.
  const stopKms =
    projectedStops ??
    visitDistances(
      stops.map((s) => s.station),
      evaluated,
    );

  const legSocDrop = (fromKm: number, toKm: number) => {
    const res = maxEnergyBetweenKm(evaluated, fromKm, toKm);
    return {
      endPct: (res.endDeltaKwh / usableKwh) * 100,
      peakPct: (Math.max(res.endDeltaKwh, res.peakDeltaKwh) / usableKwh) * 100,
    };
  };

  type Visit = { km: number; stop?: PlannedChargingStop; stay?: StayVisit };
  const visits: Visit[] = [
    ...stays.map((stay) => ({ km: stay.routeKm, stay })),
    ...stops.map((stop, i) => ({ km: stopKms[i], stop })),
  ].sort((a, b) => a.km - b.km);

  /** Driving time at the last stay before a visit; the battery has cooled down there. */
  const restedAtMin = (idx: number): number => {
    const last = visits
      .slice(0, idx)
      .filter((v) => v.stay)
      .at(-1);
    return last ? interpolateSampleAtKm(evaluated, last.km).cumDurationSec / 60 : 0;
  };
  const isWarm = (idx: number) => Boolean(visits[idx - 1]?.stop);

  const precondPctAt = (idx: number): number => {
    if (!visits[idx]?.stop) return 0;
    const sample = interpolateSampleAtKm(evaluated, visits[idx].km);
    const effTempC =
      typeof options.liveBatteryTempC === 'number' && Number.isFinite(options.liveBatteryTempC)
        ? options.liveBatteryTempC
        : sample.tempC;
    const { energyKwh } = estimatePreconditioning(
      vehicle,
      effTempC,
      options.batteryPreconditioning,
      sample.cumDurationSec / 60 - restedAtMin(idx),
      isWarm(idx),
    );
    return (energyKwh / usableKwh) * 100;
  };

  /** Level needed when leaving a visit to make it safely to the next charge or the end. */
  const neededAfter = (idx: number): number => {
    const next = visits[idx + 1];
    const leg = legSocDrop(visits[idx].km, next?.km ?? totalDistanceKm);
    const precondPct = precondPctAt(idx + 1);
    const minSafeMidway = Math.min(options.minChargerArrivalSocPct, options.minDestinationSocPct);
    const arrival = next?.stay
      ? arrivalForStay(
          next.stay,
          vehicle,
          neededAfter(idx + 1),
          stayFloorPct(next.stay, options, options.minChargerArrivalSocPct),
        )
      : next
        ? options.minChargerArrivalSocPct
        : options.minDestinationSocPct;
    return Math.max(arrival + leg.endPct, minSafeMidway + leg.peakPct) + precondPct;
  };

  const plannedStops: PlannedChargingStop[] = [];
  const plannedStays: PlannedStay[] = [];
  let soc = options.startSocPct;
  let prevKm = 0;
  let totalChargingTimeMin = 0;
  let totalEnergyChargedKwh = 0;
  let totalChargingCostEur = 0;
  let totalPrecondKwh = 0;

  for (let i = 0; i < visits.length; i++) {
    const { km, stop, stay } = visits[i];
    const leg = legSocDrop(prevKm, km);
    const precondPct = precondPctAt(i);
    const arrival = soc - leg.endPct - precondPct;
    const lowest = Math.min(arrival, soc - leg.peakPct - precondPct);
    const floor = stay
      ? stayFloorPct(stay, options, options.minChargerArrivalSocPct)
      : options.minChargerArrivalSocPct;
    if (lowest < floor - 0.5) {
      warnings.push(
        `Auf der realen Strecke kommst du bei „${stop?.station.name ?? stay?.label}“ mit nur ~${Math.round(lowest)} % an (Ziel: ≥ ${floor} %).`,
      );
    }
    const legStartKm = prevKm;
    prevKm = km;

    if (stay) {
      const planned = buildPlannedStay(stay, vehicle, arrival, km);
      plannedStays.push(planned);
      totalEnergyChargedKwh += planned.energyAddedKwh;
      soc = planned.departureSocPct;
      continue;
    }
    if (!stop) continue;

    const needed = Math.ceil(neededAfter(i) + 0.5);
    let departure = Math.max(stop.departureSocPct, arrival);
    if (needed > departure) {
      const raised = Math.min(Math.max(userMaxLimit, departure), needed);
      if (raised > departure + 0.5) {
        warnings.push(
          `Ladeziel an „${stop.station.name}“ auf ${Math.round(raised)} % angehoben (reale Strecke braucht mehr Energie als geschätzt).`,
        );
      }
      departure = Math.max(departure, raised);
    }

    const replanned = buildPlannedStop({
      station: stop.station,
      arrivalSocPct: arrival,
      departureSocPct: departure,
      routeKm: km,
      detourKm: stop.detourKm,
      evaluated,
      vehicle,
      options,
      nearby: stop.alternatives,
      previousKm: legStartKm,
      restedAtMin: restedAtMin(i),
      alreadyWarmFromPrevCharge: isWarm(i),
    });
    plannedStops.push(replanned);
    totalChargingTimeMin += replanned.chargeTimeMin + replanned.overheadTimeMin;
    totalEnergyChargedKwh += replanned.energyAddedKwh;
    totalChargingCostEur += replanned.estimatedCostEur;
    totalPrecondKwh += replanned.preconditioningEnergyKwh ?? 0;

    soc = departure;
  }

  const profile = buildSocProfile(
    evaluated,
    socEvents(plannedStops, plannedStays, () => 0),
    options.startSocPct,
    usableKwh,
  );
  const finalArrivalSocPct = profile.length
    ? profile[profile.length - 1].socPct
    : options.startSocPct;

  if (finalArrivalSocPct < options.minDestinationSocPct - 0.5) {
    warnings.push(
      `Auf der realen Strecke erreichst du das Ziel mit nur ~${Math.round(finalArrivalSocPct)} % (Ziel: ≥ ${options.minDestinationSocPct} %).`,
    );
  }

  const adjustedBreakdown: EnergyBreakdown = {
    ...breakdown,
    hvacAndAuxKwh: breakdown.hvacAndAuxKwh + totalPrecondKwh,
    totalKwh: breakdown.totalKwh + totalPrecondKwh,
  };

  return {
    profile,
    chargingStops: plannedStops,
    stays: plannedStays,
    energyBreakdown: roundBreakdown(adjustedBreakdown, adjustedBreakdown.totalKwh),
    drivingTimeMin: Number((totalDurationSec / 60).toFixed(1)),
    chargingTimeMin: Number(totalChargingTimeMin.toFixed(1)),
    totalDistanceKm: Number(totalDistanceKm.toFixed(1)),
    totalEnergyConsumedKwh: Number(adjustedBreakdown.totalKwh.toFixed(2)),
    totalEnergyChargedKwh: Number(totalEnergyChargedKwh.toFixed(2)),
    estimatedChargingCostEur: Number(totalChargingCostEur.toFixed(2)),
    arrivalSocPct: Number(finalArrivalSocPct.toFixed(1)),
    reachableWithoutCharging: false,
    warnings,
  };
}

/** Extra trip time that 'fewer' accepts for saving a charging stop; 'fewest' has no limit. */
const MAX_EXTRA_MIN_FOR_FEWER_STOPS = 15;

/**
 * Plans the charging stops. With the strategies 'fewer' and 'fewest' the plan may charge above
 * the standard level, but only if that saves a stop.
 */
export function optimizeChargingStops(
  ...args: Parameters<typeof planChargingStops>
): OptimizationOutput {
  const plan = planChargingStops(...args);
  const [samples, chargers, vehicle, options, locked, excluded, favorites, stays, , waypoints] =
    args;
  const standard = options.standardChargeTargetSocPct;
  const strategy = options.chargeStopStrategy ?? 'optimal';
  if (strategy === 'optimal' || !standard || plan.chargingStops.length < 2) return plan;

  const fewer = planChargingStops(
    samples,
    chargers,
    vehicle,
    options,
    locked,
    excluded,
    favorites,
    stays,
    true,
    waypoints,
  );
  const saved = plan.chargingStops.length - fewer.chargingStops.length;
  if (fewer.chargingStops.length === 0 || saved <= 0) return plan;
  const extraMin = Math.round(
    fewer.drivingTimeMin + fewer.chargingTimeMin - plan.drivingTimeMin - plan.chargingTimeMin,
  );
  if (strategy === 'fewer' && extraMin > MAX_EXTRA_MIN_FOR_FEWER_STOPS) return plan;

  const higher = fewer.chargingStops
    .filter((s) => s.departureSocPct > standard + 0.5)
    .map((s) => `„${s.station.name}“ auf ${Math.round(s.departureSocPct)} %`);
  const time =
    extraMin === 0
      ? 'dauert etwa gleich lang'
      : `dauert etwa ${Math.abs(extraMin)} min ${extraMin > 0 ? 'länger' : 'kürzer'}`;
  if (higher.length > 0) {
    fewer.warnings.push(
      `Lädt an ${higher.join(' und ')} statt auf ${standard} %. Das spart ${saved === 1 ? 'einen Ladestopp' : `${saved} Ladestopps`} und ${time}.`,
    );
  }
  return fewer;
}

function planChargingStops(
  samples: RouteSample[],
  corridorChargers: ChargerStation[],
  vehicle: VehicleProfile,
  options: TripOptions,
  lockedChargerIds: string[] = [],
  excludedChargerIds: string[] = [],
  favoriteChargerIds: string[] = [],
  stays: StayVisit[] = [],
  /** Only plans that keep every reserve, with the standard level as a lower bound. */
  aboveStandard = false,
  waypointChargerIds: string[] = [],
): OptimizationOutput {
  const warnings: string[] = [];
  let effectiveOptions = options;
  let evalRes = evaluateRouteSegments(samples, vehicle, effectiveOptions);
  if (
    options.maxChargeTargetSocPct > 0 &&
    options.maxChargeTargetSocPct < MIN_CHARGE_TARGET_SOC_PCT
  ) {
    warnings.push(
      `Ladelimit ${options.maxChargeTargetSocPct} % liegt unter ${MIN_CHARGE_TARGET_SOC_PCT} % und wurde für die Planung auf ${MIN_CHARGE_TARGET_SOC_PCT} % angehoben.`,
    );
  }

  const usableKwh = Math.max(10, vehicle.batteryUsableKwh);
  const totalDistanceKm = evalRes.evaluated.length
    ? evalRes.evaluated[evalRes.evaluated.length - 1].distanceKm
    : 0;

  // Optional speed adjustment — test lower highway speed to skip a charging stop if close!
  if (options.allowSpeedAdjustment && lockedChargerIds.length === 0 && stays.length === 0) {
    const baseDirect = maxEnergyBetweenKm(evalRes.evaluated, 0, totalDistanceKm);
    const baseEndSoc = options.startSocPct - (baseDirect.endDeltaKwh / usableKwh) * 100;
    const baseMinSoc = options.startSocPct - (baseDirect.peakDeltaKwh / usableKwh) * 100;
    const safeMin = Math.min(options.minChargerArrivalSocPct, options.minDestinationSocPct);

    if (baseEndSoc < options.minDestinationSocPct || baseMinSoc < safeMin) {
      for (const trySpeed of [115, 105, 95]) {
        if (trySpeed >= options.maxHighwaySpeedKmh) continue;
        const slowedOpts = { ...options, maxHighwaySpeedKmh: trySpeed };
        const slowedEval = evaluateRouteSegments(samples, vehicle, slowedOpts);
        const slowedDirect = maxEnergyBetweenKm(slowedEval.evaluated, 0, totalDistanceKm);
        const slowedEnd = options.startSocPct - (slowedDirect.endDeltaKwh / usableKwh) * 100;
        const slowedMin = options.startSocPct - (slowedDirect.peakDeltaKwh / usableKwh) * 100;
        if (slowedEnd >= options.minDestinationSocPct && slowedMin >= safeMin) {
          effectiveOptions = slowedOpts;
          evalRes = slowedEval;
          warnings.push(
            `Tempo automatisch auf max. ${trySpeed} km/h reduziert, um das Ziel ohne Ladestopp zu erreichen.`,
          );
          break;
        }
      }
    }
  }

  const { evaluated, breakdown, totalDurationSec } = evalRes;
  const avgKwhPerKm =
    totalDistanceKm > 1 ? Math.max(0.12, breakdown.totalKwh / totalDistanceKm) : 0.18;

  const excludedSet = new Set(excludedChargerIds);
  const lockedSet = new Set(lockedChargerIds);
  const favoriteSet = new Set(favoriteChargerIds);

  const availableChargers = corridorChargers
    .filter((c) => !excludedSet.has(c.id))
    .filter((c) => c.routeKm > 5 && c.routeKm < totalDistanceKm - 2)
    .sort((a, b) => a.routeKm - b.routeKm);

  const directEnergy = maxEnergyBetweenKm(evaluated, 0, totalDistanceKm);
  const directEndSoc = options.startSocPct - (directEnergy.endDeltaKwh / usableKwh) * 100;
  const directMinSoc = options.startSocPct - (directEnergy.peakDeltaKwh / usableKwh) * 100;

  const minSafeMidwaySoc = Math.min(options.minChargerArrivalSocPct, options.minDestinationSocPct);
  let reachableWithoutCharging =
    stays.length === 0 &&
    directEndSoc >= options.minDestinationSocPct &&
    directMinSoc >= minSafeMidwaySoc &&
    lockedSet.size === 0;

  const staysById = new Map(stays.map((stay, i) => [`stay:${i}`, stay]));
  // For the solver a stay is a place on the route that is never skipped.
  const stayNodes: ChargerStation[] = [...staysById].map(([id, stay]) => ({
    id,
    name: stay.label,
    operator: '',
    networkId: null,
    lat: stay.lat,
    lng: stay.lng,
    maxPowerKw: stay.chargePowerKw,
    connectorTypes: [],
    distanceFromRouteKm: 0,
    routeKm: stay.routeKm,
    source: 'overpass',
  }));

  const plannedStops: PlannedChargingStop[] = [];
  const plannedStays: PlannedStay[] = [];
  let extraDetourKm = 0;
  let extraDetourTimeMin = 0;
  let totalChargingTimeMin = 0;
  let totalEnergyChargedKwh = 0;
  let totalChargingCostEur = 0;

  if (!reachableWithoutCharging) {
    const minStalls = Math.max(1, options.minChargerStalls ?? 1);
    const filterChargers = (minKw: number, requireStalls: boolean) =>
      availableChargers.filter((c) => {
        if (lockedSet.has(c.id)) return true;
        if (c.maxPowerKw < minKw) return false;
        if (
          requireStalls &&
          minStalls > 1 &&
          typeof c.stallCount === 'number' &&
          c.stallCount < minStalls
        ) {
          return false;
        }
        return true;
      });

    // Progressive DP attempts (strict -> relax stalls -> relax power -> relax floor SoC)
    const stages: Array<{
      minKw: number;
      requireStalls: boolean;
      floorSoc: number;
      warning?: string;
    }> = [
      {
        minKw: options.minChargerPowerKw,
        requireStalls: true,
        floorSoc: options.minChargerArrivalSocPct,
      },
    ];

    if (minStalls > 1) {
      stages.push({
        minKw: options.minChargerPowerKw,
        requireStalls: false,
        floorSoc: options.minChargerArrivalSocPct,
      });
    }
    if (options.minChargerPowerKw > 50) {
      stages.push({
        minKw: 50,
        requireStalls: false,
        floorSoc: options.minChargerArrivalSocPct,
        warning: `Nicht auf jedem Abschnitt wurden Lader ≥ ${options.minChargerPowerKw} kW gefunden — 50+ kW Lader eingebunden.`,
      });
    }
    stages.push({
      minKw: 22,
      requireStalls: false,
      floorSoc: Math.min(3, options.minChargerArrivalSocPct),
      warning: `Knapper Streckenabschnitt: Ankunfts-SoC am Lader musste unter ${options.minChargerArrivalSocPct}% abgesenkt werden.`,
    });

    // Chosen charge levels are tried with the full safety reserve first. Only if that allows no
    // plan do they become lower bounds, which is safer than arriving with less.
    const hasChargeTargets =
      Boolean(options.standardChargeTargetSocPct) ||
      lockedChargerIds.some((id) => options.chargeTargets?.[id] !== undefined);
    const attempts = aboveStandard
      ? stages
          .filter((stage) => !stage.warning)
          .map((stage) => ({ stage, chargeTargetsAreMinimum: false }))
      : hasChargeTargets
        ? [
            ...stages
              .filter((s) => s.floorSoc >= options.minChargerArrivalSocPct)
              .map((stage) => ({ stage, chargeTargetsAreMinimum: false })),
            ...stages.map((stage) => ({ stage, chargeTargetsAreMinimum: true })),
          ]
        : stages.map((stage) => ({ stage, chargeTargetsAreMinimum: false }));

    let dpSolution: DpChoice[] | null = null;
    for (const { stage, chargeTargetsAreMinimum } of attempts) {
      const filtered = filterChargers(stage.minKw, stage.requireStalls);
      if (filtered.length === 0 && stays.length === 0) continue;
      const dpCandidates = [
        ...stayNodes,
        ...selectDpCandidates(filtered, totalDistanceKm, effectiveOptions, lockedSet, favoriteSet),
      ].sort((a, b) => a.routeKm - b.routeKm);
      const sol = solveChargingStopsDp({
        evaluated,
        candidates: dpCandidates,
        totalDistanceKm,
        avgKwhPerKm,
        usableKwh,
        vehicle,
        options: effectiveOptions,
        lockedSet,
        favoriteSet,
        floorSoc: stage.floorSoc,
        minSafeMidwaySoc: Math.min(stage.floorSoc, options.minDestinationSocPct),
        staysById,
        chargeTargetsAreMinimum,
        aboveStandard,
        waypointSet: new Set(waypointChargerIds),
      });
      // An empty solution is valid: with this stage's floor the destination is reachable
      // without a stop. Only null means "no feasible plan".
      if (sol) {
        dpSolution = sol;
        if (stage.warning) warnings.push(stage.warning);
        for (const stop of sol) {
          if (stop.stay) continue;
          const target = chargeTargetFor(stop.station.id, options, lockedSet);
          if (target === undefined || stop.departureSocPct <= target + 0.5) continue;
          if (aboveStandard) continue; // the caller explains the higher level
          warnings.push(
            stop.arrivalSocPct >= target
              ? `Ladeziel ${target} % an „${stop.station.name}“ ist bei der Ankunft schon erreicht.`
              : `Ladeziel ${target} % an „${stop.station.name}“ reicht nicht und wurde auf ${Math.round(stop.departureSocPct)} % angehoben.`,
          );
        }
        break;
      }
    }

    if (!dpSolution) {
      warnings.push(
        `Für diese Strecke wurden im Korridor keine durchgängigen Schnelllader gefunden. Prüfe Startladung und Ladefilter.`,
      );
      // The stays take place anyway, so show what they contribute.
      let soc = options.startSocPct;
      let km = 0;
      for (const stay of [...stays].sort((a, b) => a.routeKm - b.routeKm)) {
        const leg = maxEnergyBetweenKm(evaluated, km, stay.routeKm);
        const planned = buildPlannedStay(stay, vehicle, soc - (leg.endDeltaKwh / usableKwh) * 100);
        plannedStays.push(planned);
        totalEnergyChargedKwh += planned.energyAddedKwh;
        soc = planned.departureSocPct;
        km = stay.routeKm;
      }
    } else {
      reachableWithoutCharging = dpSolution.every((choice) => choice.stay);
      let previousKm = 0;
      let restedAtMin = 0;
      for (let idx = 0; idx < dpSolution.length; idx++) {
        const choice = dpSolution[idx];
        const legStartKm = previousKm;
        previousKm = choice.station.routeKm;
        if (choice.stay) {
          const planned = buildPlannedStay(choice.stay, vehicle, choice.arrivalSocPct);
          plannedStays.push(planned);
          totalEnergyChargedKwh += planned.energyAddedKwh;
          restedAtMin = interpolateSampleAtKm(evaluated, previousKm).cumDurationSec / 60;
          continue;
        }
        const detourTotalKm = choice.station.distanceFromRouteKm * 2;
        const stop = buildPlannedStop({
          station: choice.station,
          arrivalSocPct: choice.arrivalSocPct,
          departureSocPct: choice.departureSocPct,
          routeKm: choice.station.routeKm,
          detourKm: detourTotalKm,
          evaluated,
          vehicle,
          options: effectiveOptions,
          nearby: availableChargers,
          previousKm: legStartKm,
          restedAtMin,
          alreadyWarmFromPrevCharge: idx > 0 && !dpSolution[idx - 1].stay,
        });

        extraDetourKm += detourTotalKm;
        extraDetourTimeMin += (detourTotalKm / DETOUR_AVG_SPEED_KMH) * 60;
        totalChargingTimeMin += stop.chargeTimeMin + stop.overheadTimeMin;
        totalEnergyChargedKwh += stop.energyAddedKwh;
        totalChargingCostEur += stop.estimatedCostEur;
        plannedStops.push(stop);
      }
    }
  }

  const profile = buildSocProfile(
    evaluated,
    socEvents(plannedStops, plannedStays, (stop) => (stop.detourKm / 2) * avgKwhPerKm),
    options.startSocPct,
    usableKwh,
  );

  const finalArrivalSocPct = profile.length
    ? profile[profile.length - 1].socPct
    : options.startSocPct;

  const extraDetourEnergyKwh = extraDetourKm * avgKwhPerKm;
  const totalPrecondKwh = plannedStops.reduce(
    (sum, stop) => sum + (stop.preconditioningEnergyKwh ?? 0),
    0,
  );
  const totalEnergyConsumedKwh = breakdown.totalKwh + extraDetourEnergyKwh + totalPrecondKwh;
  const adjustedBreakdown: EnergyBreakdown = {
    ...breakdown,
    hvacAndAuxKwh: breakdown.hvacAndAuxKwh + totalPrecondKwh,
    totalKwh: totalEnergyConsumedKwh,
  };
  const drivingTimeMin = totalDurationSec / 60 + extraDetourTimeMin;

  if (finalArrivalSocPct < 0) {
    warnings.push(
      `Der Akku würde vor dem Ziel leer werden. Plane einen erreichbaren Ladestopp ein.`,
    );
  }

  return {
    profile,
    chargingStops: plannedStops,
    stays: plannedStays,
    energyBreakdown: roundBreakdown(adjustedBreakdown, totalEnergyConsumedKwh),
    drivingTimeMin: Number(drivingTimeMin.toFixed(1)),
    chargingTimeMin: Number(totalChargingTimeMin.toFixed(1)),
    totalDistanceKm: Number((totalDistanceKm + extraDetourKm).toFixed(1)),
    totalEnergyConsumedKwh: Number(totalEnergyConsumedKwh.toFixed(2)),
    totalEnergyChargedKwh: Number(totalEnergyChargedKwh.toFixed(2)),
    estimatedChargingCostEur: Number(totalChargingCostEur.toFixed(2)),
    arrivalSocPct: Number(finalArrivalSocPct.toFixed(1)),
    reachableWithoutCharging,
    warnings,
  };
}
