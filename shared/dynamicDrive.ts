import { simulateChargingSession } from './physics.js';
import type {
  ChargerStation,
  LiveSocReading,
  PlannedChargingStop,
  RoutePlanResponse,
  TripOptions,
  VehicleProfile,
} from './types.js';

export const AUTO_REPLAN_SOC_COOLDOWN_MS = 4 * 60_000;
export const AUTO_REPLAN_SURPLUS_COOLDOWN_MS = 5 * 60_000;
export const AUTO_REPLAN_OFF_ROUTE_COOLDOWN_MS = 90_000;

export interface DynamicDriveInput {
  nowMs: number;
  lastReplanMs: number;
  autoReplanEnabled: boolean;
  pending: boolean;
  hasGps: boolean;
  offRoute: boolean;
  remainingKm: number;
  actualSocPct?: number;
  expectedSocPct?: number;
  isCharging: boolean;
  nextStop: PlannedChargingStop | null;
  kmToNextStop: number | null;
  nextStopFull: boolean;
  planArrivalSocPct: number;
  hasPlannedStops: boolean;
  minChargerArrivalSocPct: number;
  minDestinationSocPct: number;
}

export type DynamicReplanDecision =
  | { action: 'none' }
  | {
      action: 'auto_replan';
      reason: 'soc_low' | 'soc_surplus' | 'off_route';
      headline: string;
      detail: string;
    }
  | {
      action: 'suggest_swap';
      reason: 'charger_full';
      fromStationId: string;
      toStation: ChargerStation;
      headline: string;
      detail: string;
    };

/**
 * Computes the projected arrival SoC at the next stop (or destination) by shifting the planned
 * arrival SoC by the current live SoC delta (actual - expected).
 */
export function projectArrivalSocPct(
  plannedArrivalSocPct: number,
  actualSocPct?: number,
  expectedSocPct?: number,
): number {
  if (actualSocPct === undefined || expectedSocPct === undefined) {
    return plannedArrivalSocPct;
  }
  return Math.max(0, Math.min(100, plannedArrivalSocPct + (actualSocPct - expectedSocPct)));
}

/**
 * Pure decision engine for dynamic in-drive charging optimization.
 * Enforces strict cooldowns and safety guards (never auto-replans while charging,
 * near the destination, or while a replan is already in flight).
 */
export function evaluateDynamicReplan(input: DynamicDriveInput): DynamicReplanDecision {
  if (input.pending || input.isCharging || input.remainingKm < 2.5) {
    return { action: 'none' };
  }

  // 1. Live full-station swap suggestion (always offered proactively as 1-tap choice, even if auto-replan is off)
  if (
    input.nextStop &&
    input.nextStopFull &&
    input.kmToNextStop !== null &&
    input.kmToNextStop <= 60 &&
    input.nextStop.alternatives.length > 0
  ) {
    const bestAlt = input.nextStop.alternatives[0];
    return {
      action: 'suggest_swap',
      reason: 'charger_full',
      fromStationId: input.nextStop.station.id,
      toStation: bestAlt,
      headline: `${input.nextStop.station.name} ist voll`,
      detail: `Empfohlene Alternative: ${bestAlt.name} (${bestAlt.maxPowerKw} kW)`,
    };
  }

  if (!input.autoReplanEnabled || !input.hasGps) {
    return { action: 'none' };
  }

  const sinceLastMs = input.lastReplanMs > 0 ? input.nowMs - input.lastReplanMs : Infinity;

  // 2. Off-route auto-replan (requires known SoC or fallback to expected SoC)
  if (input.offRoute && sinceLastMs >= AUTO_REPLAN_OFF_ROUTE_COOLDOWN_MS) {
    return {
      action: 'auto_replan',
      reason: 'off_route',
      headline: 'Route dynamisch angepasst',
      detail: 'Abseits der geplanten Strecke — neue Route ab aktueller Position berechnet.',
    };
  }

  if (input.actualSocPct === undefined || input.expectedSocPct === undefined) {
    return { action: 'none' };
  }

  const socDelta = input.actualSocPct - input.expectedSocPct;

  // 3. Battery below plan or projected reserve breach
  const projectedNextStopSoc = input.nextStop
    ? projectArrivalSocPct(input.nextStop.arrivalSocPct, input.actualSocPct, input.expectedSocPct)
    : null;
  const projectedDestSoc = projectArrivalSocPct(
    input.planArrivalSocPct,
    input.actualSocPct,
    input.expectedSocPct,
  );

  const nextStopReserveBreached =
    projectedNextStopSoc !== null && projectedNextStopSoc < input.minChargerArrivalSocPct - 2;
  const destReserveBreached =
    !input.hasPlannedStops && projectedDestSoc < input.minDestinationSocPct - 2;

  if (
    (socDelta <= -5 || nextStopReserveBreached || destReserveBreached) &&
    sinceLastMs >= AUTO_REPLAN_SOC_COOLDOWN_MS
  ) {
    return {
      action: 'auto_replan',
      reason: 'soc_low',
      headline: 'Ladestopps dynamisch angepasst',
      detail: `Ist-Akku liegt ${Math.abs(Math.round(socDelta))} % unter Plan — aktualisiert für ${Math.round(input.actualSocPct)} %.`,
    };
  }

  // 4. Significant positive SoC surplus -> shorten or skip upcoming charging stop
  if (
    socDelta >= 7 &&
    input.hasPlannedStops &&
    input.remainingKm >= 25 &&
    sinceLastMs >= AUTO_REPLAN_SURPLUS_COOLDOWN_MS
  ) {
    return {
      action: 'auto_replan',
      reason: 'soc_surplus',
      headline: 'Ladezeit dynamisch verkürzt',
      detail: `Ist-Akku liegt +${Math.round(socDelta)} % über Plan — Stopps neu optimiert.`,
    };
  }

  return { action: 'none' };
}

export interface LiveChargingStatus {
  stationName: string;
  currentSocPct: number;
  arrivalSocPct: number;
  targetSocPct: number;
  remainingSocPct: number;
  remainingEnergyKwh: number;
  livePowerKw: number | null;
  estimatedRemainingMin: number;
  readyToContinue: boolean;
  progressPct: number;
  slowChargerWarning?: string;
}

/**
 * Evaluates an active DC/AC charging session during a live drive using real telemetry
 * (SoC, live chargingPowerKw, live batteryTempC) and the vehicle's charging curve.
 */
export function evaluateLiveChargingSession(params: {
  reading: LiveSocReading | null;
  plan: RoutePlanResponse;
  currentRouteKm: number;
  vehicle: VehicleProfile;
  options: TripOptions;
}): LiveChargingStatus | null {
  const { reading, plan, currentRouteKm, vehicle, options } = params;
  if (!reading?.isCharging) return null;

  const currentSocPct = Math.max(0, Math.min(100, Math.round(reading.socPct)));

  // Match the stop we are currently parked at (within 6 km along the route), or nearest upcoming stop
  const matchedStop =
    plan.chargingStops.find((s) => Math.abs(s.distanceFromStartKm - currentRouteKm) <= 6) ??
    plan.chargingStops.find((s) => s.distanceFromStartKm >= currentRouteKm - 2) ??
    null;

  const usableKwh = Math.max(10, vehicle.batteryUsableKwh);
  const targetSocPct = matchedStop
    ? Math.round(matchedStop.departureSocPct)
    : Math.min(
        options.maxChargeTargetSocPct || 100,
        Math.max(currentSocPct, Math.ceil(options.minDestinationSocPct + 10)),
      );
  const arrivalSocPct = matchedStop
    ? Math.min(currentSocPct, Math.round(matchedStop.arrivalSocPct))
    : Math.max(0, currentSocPct - 5);

  const remainingSocPct = Math.max(0, targetSocPct - currentSocPct);
  const remainingEnergyKwh = Number(((remainingSocPct / 100) * usableKwh).toFixed(1));
  const readyToContinue = currentSocPct >= targetSocPct - 0.5;

  const livePowerKw =
    typeof reading.chargingPowerKw === 'number' &&
    Number.isFinite(reading.chargingPowerKw) &&
    reading.chargingPowerKw > 0.5
      ? Number(reading.chargingPowerKw.toFixed(1))
      : null;

  let estimatedRemainingMin = 0;
  if (!readyToContinue) {
    const stationCapKw = matchedStop?.station.maxPowerKw ?? vehicle.maxDcPowerKw;
    const effectiveCapKw = livePowerKw ? Math.min(stationCapKw, livePowerKw) : stationCapKw;
    const tempC =
      typeof reading.batteryTempC === 'number' && Number.isFinite(reading.batteryTempC)
        ? reading.batteryTempC
        : plan.weather.avgTempC;

    const curveSim = simulateChargingSession(
      vehicle,
      currentSocPct,
      targetSocPct,
      effectiveCapKw,
      tempC,
      options.batteryPreconditioning,
      45,
      true,
    );
    // Remove initial 1.5 min handshake overhead since car is already plugged in & charging
    estimatedRemainingMin = Math.max(1, Math.round(Math.max(0, curveSim.chargeTimeMin - 1.5)));
  }

  const span = Math.max(1, targetSocPct - arrivalSocPct);
  const progressPct = readyToContinue
    ? 100
    : Math.max(0, Math.min(99, Math.round(((currentSocPct - arrivalSocPct) / span) * 100)));

  let slowChargerWarning: string | undefined;
  if (
    !readyToContinue &&
    livePowerKw !== null &&
    matchedStop &&
    matchedStop.station.maxPowerKw >= 100 &&
    currentSocPct < 65 &&
    livePowerKw < 48
  ) {
    slowChargerWarning = `Säule lädt aktuell nur mit ${livePowerKw} kW (erwartet > 60 kW) — kalter Akku oder gedrosselte Säule.`;
  }

  return {
    stationName: matchedStop?.station.name ?? 'Aktiver Ladestopp',
    currentSocPct,
    arrivalSocPct,
    targetSocPct,
    remainingSocPct,
    remainingEnergyKwh,
    livePowerKw,
    estimatedRemainingMin,
    readyToContinue,
    progressPct,
    slowChargerWarning,
  };
}
