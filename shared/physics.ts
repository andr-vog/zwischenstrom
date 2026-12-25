import type {
  ChargingCurvePoint,
  LatLng,
  TemperatureBand,
  TripOptions,
  VehicleProfile,
} from './types.js';
import {
  AC_KW_PER_K,
  AIR_DENSITY_SCALE_HEIGHT_M,
  BASE_ELECTRONICS_KW,
  CABIN_HEAT_LOSS_KW_PER_K,
  CABIN_TARGET_C,
  CALIBRATION_COLD_BELOW_C,
  CALIBRATION_WARM_ABOVE_C,
  COLD_BATTERY_BELOW_C,
  COLD_BATTERY_MAX_K,
  COLD_BATTERY_PENALTY_PER_K,
  COLD_TYRE_BELOW_C,
  COLD_TYRE_ROLLING_FACTOR,
  COOLING_ABOVE_C,
  GRAVITY_M_S2 as GRAVITY,
  HEAT_PUMP_COP,
  HEATING_BELOW_C,
  ISA_SEA_LEVEL_DENSITY_KG_M3,
  ISA_SEA_LEVEL_TEMP_K,
  MAX_REGEN_KW,
  WET_ROAD_MIN_PRECIPITATION_MM,
  WET_ROAD_ROLLING_FACTOR,
  WIND_HEIGHT_FACTOR,
} from './physicsConstants.js';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EARTH_RADIUS_M = 6371000;

export function haversineDistanceM(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Bearing in degrees clockwise from true North (0..360)
 */
export function calculateBearingDeg(a: LatLng, b: LatLng): number {
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * RAD_TO_DEG + 360) % 360;
}

/**
 * Meteorological wind direction = direction wind is blowing FROM (deg from N).
 * Returns positive headwind (km/h) if wind blows against car travel bearing,
 * negative if tailwind.
 */
export function calculateHeadwindKmh(
  travelBearingDeg: number,
  windSpeedKmh: number,
  windFromDeg: number,
): number {
  const angleRad = (windFromDeg - travelBearingDeg) * DEG_TO_RAD;
  return windSpeedKmh * Math.cos(angleRad);
}

/**
 * Air density (kg/m^3) adjusted for ambient temperature (°C) and elevation (m).
 */
export function airDensityKgM3(tempC: number, elevationM: number): number {
  const tempK = Math.max(220, 273.15 + tempC);
  const seaLevelDensity = ISA_SEA_LEVEL_DENSITY_KG_M3 * (ISA_SEA_LEVEL_TEMP_K / tempK);
  return seaLevelDensity * Math.exp(-Math.max(0, elevationM) / AIR_DENSITY_SCALE_HEIGHT_M);
}

/**
 * Auxiliary + HVAC power draw (kW) accounting for Heat Pump vs PTC heater.
 */
export function calculateHvacAndAuxKw(tempC: number, hasHeatPump: boolean): number {
  if (tempC < HEATING_BELOW_C) {
    const thermalDemandKw = CABIN_HEAT_LOSS_KW_PER_K * (CABIN_TARGET_C - tempC);
    if (hasHeatPump) {
      const cop = Math.max(
        HEAT_PUMP_COP.min,
        Math.min(HEAT_PUMP_COP.max, HEAT_PUMP_COP.at0C + tempC * HEAT_PUMP_COP.perK),
      );
      return BASE_ELECTRONICS_KW + thermalDemandKw / cop;
    }
    // Resistive PTC heater, COP 1
    return BASE_ELECTRONICS_KW + thermalDemandKw;
  }

  if (tempC > COOLING_ABOVE_C) {
    return BASE_ELECTRONICS_KW + (tempC - COOLING_ABOVE_C) * AC_KW_PER_K;
  }

  return BASE_ELECTRONICS_KW;
}

export function temperatureBand(tempC: number): TemperatureBand {
  if (tempC < CALIBRATION_COLD_BELOW_C) return 'cold';
  return tempC > CALIBRATION_WARM_ABOVE_C ? 'warm' : 'mild';
}

/** Consumption multiplier from the calibration for a segment at this temperature. */
export function calibrationMultiplier(vehicle: VehicleProfile, tempC: number): number {
  // Learned factors already describe this car; the percentage correction is not added on top.
  if (vehicle.learnedFactors) return 1;
  const band = vehicle.consumptionAdjustmentByBandPct?.[temperatureBand(tempC)];
  const pct = Number.isFinite(band) ? band! : vehicle.consumptionAdjustmentPct || 0;
  return 1 + pct / 100;
}

export interface SegmentInput {
  distanceM: number;
  elevationDeltaM: number;
  avgElevationM: number;
  /** Speed driven when the road is clear. */
  speedKmh: number;
  /** Average reached with traffic, if known. Slower than the driving speed, it sets the time. */
  avgSpeedKmh?: number;
  tempC: number;
  headwindKmh: number; // positive = headwind
  precipitationMm: number;
}

export interface SegmentEnergyResult {
  totalKwh: number;
  aerodynamicKwh: number;
  rollingKwh: number;
  elevationNetKwh: number;
  elevationClimbKwh: number;
  regenRecoveredKwh: number;
  hvacAndAuxKwh: number;
  windImpactKwh: number;
  durationSec: number;
}

/**
 * Computes realistic battery energy consumed (kWh) over a road segment.
 */
export function calculateSegmentEnergy(
  seg: SegmentInput,
  vehicle: VehicleProfile,
  options: Pick<
    TripOptions,
    'bikeRackMounted' | 'extraWeightKg' | 'maxHighwaySpeedKmh' | 'speedAdjustmentPct'
  >,
): SegmentEnergyResult {
  if (seg.distanceM <= 0.1) {
    return {
      totalKwh: 0,
      aerodynamicKwh: 0,
      rollingKwh: 0,
      elevationNetKwh: 0,
      elevationClimbKwh: 0,
      regenRecoveredKwh: 0,
      hvacAndAuxKwh: 0,
      windImpactKwh: 0,
      durationSec: 0,
    };
  }

  // Apply user speed preference & highway speed cap
  const speedScale = Math.max(0.7, Math.min(1.3, (options.speedAdjustmentPct || 100) / 100));
  let effSpeedKmh = Math.max(15, seg.speedKmh * speedScale);
  if (seg.speedKmh >= 95) {
    effSpeedKmh = Math.min(effSpeedKmh, options.maxHighwaySpeedKmh);
  }
  const vCar = effSpeedKmh / 3.6; // m/s
  const reachedKmh = Math.min(effSpeedKmh, (seg.avgSpeedKmh ?? effSpeedKmh) * speedScale);
  const durationSec = seg.distanceM / (Math.max(3, reachedKmh) / 3.6);

  const totalMassKg =
    vehicle.curbWeightKg +
    Math.max(0, options.extraWeightKg || 0) +
    (options.bikeRackMounted ? vehicle.bikeRackWeightKg : 0);

  const rho = airDensityKgM3(seg.tempC, seg.avgElevationM);
  const bikeRackMult = options.bikeRackMounted ? 1 + vehicle.bikeRackDragIncreasePct / 100 : 1;
  const learned = vehicle.learnedFactors;
  const cdA = vehicle.cd * vehicle.frontalAreaM2 * bikeRackMult * (learned?.aero ?? 1);

  // Weather data gives wind at 10 m; the car sees the slower wind near the ground.
  const vHeadwind = (seg.headwindKmh * WIND_HEIGHT_FACTOR) / 3.6;
  const vAir = Math.max(0, vCar + vHeadwind);

  // Aerodynamic energy at wheel (Joules -> kWh)
  const pAeroWatts = 0.5 * rho * cdA * vAir * vAir * vCar;
  const pAeroNoWindWatts = 0.5 * rho * cdA * vCar * vCar * vCar;
  const movingSec = seg.distanceM / vCar;
  const aeroWheelKwh = (pAeroWatts * movingSec) / 3_600_000;
  const aeroNoWindWheelKwh = (pAeroNoWindWatts * movingSec) / 3_600_000;

  // Rolling resistance (slightly higher on cold/wet tarmac)
  let crr = vehicle.rollingResistance * (learned?.rolling ?? 1);
  if (seg.precipitationMm > WET_ROAD_MIN_PRECIPITATION_MM) crr *= WET_ROAD_ROLLING_FACTOR;
  if (seg.tempC < COLD_TYRE_BELOW_C) crr *= COLD_TYRE_ROLLING_FACTOR;

  const slope = seg.elevationDeltaM / seg.distanceM;
  const cosAlpha = 1 / Math.sqrt(1 + slope * slope);
  const fRollN = crr * totalMassKg * GRAVITY * cosAlpha;
  const rollWheelKwh = (fRollN * seg.distanceM) / 3_600_000;

  // Potential energy change (Joules -> kWh)
  const potWheelKwh = (totalMassKg * GRAVITY * seg.elevationDeltaM) / 3_600_000;

  // Cold battery internal resistance factor (especially LFP below 5°C)
  let coldDrivePenalty = 1.0;
  if (seg.tempC < COLD_BATTERY_BELOW_C) {
    const coldDeg = Math.min(COLD_BATTERY_MAX_K, COLD_BATTERY_BELOW_C - seg.tempC);
    coldDrivePenalty =
      1 +
      coldDeg *
        (vehicle.chemistry === 'LFP'
          ? COLD_BATTERY_PENALTY_PER_K.LFP
          : COLD_BATTERY_PENALTY_PER_K.NMC);
  }

  const totalWheelKwh = aeroWheelKwh + rollWheelKwh + potWheelKwh;
  const driveEff = Math.max(0.75, Math.min(0.96, vehicle.drivetrainEfficiency));
  const regenEff = Math.max(0.5, Math.min(0.85, vehicle.regenEfficiency));

  let tractionBattKwh: number;
  let regenRecoveredKwh = 0;

  if (totalWheelKwh >= 0) {
    tractionBattKwh = (totalWheelKwh / driveEff) * coldDrivePenalty;
  } else {
    // Regenerative braking, capped by the maximum regen power
    const maxRegenKwh = (MAX_REGEN_KW * durationSec) / 3600;
    const rawRegenKwh = Math.min(maxRegenKwh, Math.abs(totalWheelKwh) * regenEff);
    tractionBattKwh = -rawRegenKwh;
    regenRecoveredKwh = rawRegenKwh;
  }

  const hvacKw = calculateHvacAndAuxKw(seg.tempC, vehicle.hasHeatPump) * (learned?.hvac ?? 1);
  const hvacAndAuxKwh = (hvacKw * durationSec) / 3600;

  // Calibration adjustment from vehicle profile
  const userCalibMult = calibrationMultiplier(vehicle, seg.tempC);
  const totalKwh = (tractionBattKwh + hvacAndAuxKwh) * userCalibMult;

  const aeroBattKwh = (aeroWheelKwh / driveEff) * userCalibMult;
  const rollBattKwh = (rollWheelKwh / driveEff) * userCalibMult;
  const windImpactKwh = ((aeroWheelKwh - aeroNoWindWheelKwh) / driveEff) * userCalibMult;
  const elevationClimbKwh = potWheelKwh > 0 ? (potWheelKwh / driveEff) * userCalibMult : 0;
  const elevationNetKwh =
    potWheelKwh >= 0
      ? (potWheelKwh / driveEff) * userCalibMult
      : potWheelKwh * regenEff * userCalibMult;

  return {
    totalKwh,
    aerodynamicKwh: aeroBattKwh,
    rollingKwh: rollBattKwh,
    elevationNetKwh,
    elevationClimbKwh,
    regenRecoveredKwh,
    hvacAndAuxKwh: hvacAndAuxKwh * userCalibMult,
    windImpactKwh,
    durationSec,
  };
}

// The optimizer interpolates the same curve millions of times: sort each curve once.
const sortedCurves = new WeakMap<ChargingCurvePoint[], ChargingCurvePoint[]>();
function sortedCurve(curve: ChargingCurvePoint[]): ChargingCurvePoint[] {
  let sorted = sortedCurves.get(curve);
  if (!sorted) {
    sorted = [...curve].sort((a, b) => a.soc - b.soc);
    sortedCurves.set(curve, sorted);
  }
  return sorted;
}

/**
 * Piecewise linear interpolation of vehicle DC charging curve at given SoC (0..100).
 */
export function interpolateChargingPowerKw(curve: ChargingCurvePoint[], socPct: number): number {
  if (!curve.length) return 50;
  const sorted = sortedCurve(curve);
  const clamped = Math.max(0, Math.min(100, socPct));

  if (clamped <= sorted[0].soc) return sorted[0].powerKw;
  if (clamped >= sorted[sorted.length - 1].soc) return sorted[sorted.length - 1].powerKw;

  for (let i = 0; i < sorted.length - 1; i++) {
    const p1 = sorted[i];
    const p2 = sorted[i + 1];
    if (clamped >= p1.soc && clamped <= p2.soc) {
      const t = (clamped - p1.soc) / Math.max(0.0001, p2.soc - p1.soc);
      return p1.powerKw + t * (p2.powerKw - p1.powerKw);
    }
  }
  return sorted[sorted.length - 1].powerKw;
}

export interface PreconditioningEstimate {
  energyKwh: number;
  recommendedMinBefore: number;
  coldDerating: number;
  coldBatteryWarning?: string;
}

/**
 * Estimates battery preconditioning energy draw (kWh), lead time, and cold DC derating
 * (especially relevant for LFP packs like VW ID.3 50 kWh below 8 °C).
 * When `alreadyWarmFromPrevCharge` is true (2nd+ DC stop on the same trip), the battery
 * retains heat from the prior DC charge, drastically reducing preheat energy needed.
 */
export function estimatePreconditioning(
  vehicle: VehicleProfile,
  ambientTempC = 15,
  preconditioning = true,
  driveTimeBeforeStopMin = 60,
  alreadyWarmFromPrevCharge = false,
): PreconditioningEstimate {
  let coldDerating = 1.0;
  let energyKwh = 0;
  let recommendedMinBefore = 0;
  let coldBatteryWarning: string | undefined;

  const coldThresholdC = vehicle.chemistry === 'LFP' ? 8 : 5;
  if (ambientTempC < coldThresholdC) {
    const coldGap = Math.min(22, coldThresholdC - ambientTempC);

    if (alreadyWarmFromPrevCharge) {
      // Pack is still warm from the previous DC session; only sub-zero temps need a brief top-up
      if (ambientTempC < 0 && preconditioning && vehicle.hasBatteryPreconditioning) {
        const topUpMin = Math.round(Math.min(15, 6 + Math.abs(ambientTempC) * 0.6));
        recommendedMinBefore = topUpMin;
        energyKwh = Number(((topUpMin / 60) * 3.0).toFixed(2));
        coldDerating = Math.max(0.92, 1 - Math.abs(ambientTempC) * 0.004);
      } else if (ambientTempC < 0) {
        coldDerating = Math.max(0.82, 1 - Math.abs(ambientTempC) * 0.01);
      }
      return { energyKwh, recommendedMinBefore, coldDerating, coldBatteryWarning };
    }

    const neededPreheatMin = Math.round(Math.min(45, 18 + coldGap * 1.4));
    recommendedMinBefore = neededPreheatMin;

    if (preconditioning && vehicle.hasBatteryPreconditioning) {
      // Heater draws ~3.4 kW over neededPreheatMin (~1.1 - 2.4 kWh)
      const effectivePreheatMin = Math.min(neededPreheatMin, Math.max(5, driveTimeBeforeStopMin));
      const warmFraction = Math.min(1, effectivePreheatMin / Math.max(15, neededPreheatMin));
      energyKwh = Number(((effectivePreheatMin / 60) * 3.4).toFixed(2));

      const warmDerating = Math.max(0.88, 1 - coldGap * 0.004);
      const coldUnwarmedDerating = Math.max(
        0.52,
        1 - coldGap * (vehicle.chemistry === 'LFP' ? 0.024 : 0.016),
      );
      coldDerating = coldUnwarmedDerating + warmFraction * (warmDerating - coldUnwarmedDerating);

      if (warmFraction < 0.75) {
        coldBatteryWarning = `Kalter ${vehicle.chemistry}-Akku (~${Math.round(ambientTempC)} °C): Nach ${Math.round(driveTimeBeforeStopMin)} Min Fahrt noch nicht voll vorgeheizt (braucht ~${neededPreheatMin} Min) — ggf. vor Abfahrt an der Wallbox vorheizen.`;
      }
    } else {
      coldDerating = Math.max(0.52, 1 - coldGap * (vehicle.chemistry === 'LFP' ? 0.024 : 0.016));
      coldBatteryWarning = `Kalter ${vehicle.chemistry}-Akku (~${Math.round(ambientTempC)} °C) ohne Vorkonditionierung — reduzierte DC-Ladeleistung eingeplant.`;
    }
  }

  return { energyKwh, recommendedMinBefore, coldDerating, coldBatteryWarning };
}

export interface ChargeSimulationResult {
  chargeTimeMin: number;
  energyAddedKwh: number;
  avgPowerKw: number;
  peakPowerKw: number;
  preconditioningEnergyKwh: number;
  preconditioningRecommendedMinBefore: number;
  coldBatteryWarning?: string;
}

/**
 * Integrates the vehicle's charging curve from fromSocPct to toSocPct in 0.5% SoC steps,
 * accounting for station max kW, cold-weather LFP/NMC derating, and realistic preconditioning
 * lead-time & energy draw (crucial for VW ID.3 50 kWh LFP in Austrian winters).
 */
export function simulateChargingSession(
  vehicle: VehicleProfile,
  fromSocPct: number,
  toSocPct: number,
  chargerMaxPowerKw: number,
  ambientTempC = 15,
  preconditioning = true,
  driveTimeBeforeStopMin = 60,
  alreadyWarmFromPrevCharge = false,
): ChargeSimulationResult {
  const start = Math.max(0, Math.min(100, fromSocPct));
  const end = Math.max(start, Math.min(100, toSocPct));
  if (end <= start + 0.05) {
    return {
      chargeTimeMin: 0,
      energyAddedKwh: 0,
      avgPowerKw: 0,
      peakPowerKw: 0,
      preconditioningEnergyKwh: 0,
      preconditioningRecommendedMinBefore: 0,
    };
  }

  const precond = estimatePreconditioning(
    vehicle,
    ambientTempC,
    preconditioning,
    driveTimeBeforeStopMin,
    alreadyWarmFromPrevCharge,
  );
  const {
    coldDerating,
    energyKwh: preconditioningEnergyKwh,
    recommendedMinBefore: preconditioningRecommendedMinBefore,
    coldBatteryWarning,
  } = precond;

  const steps = Math.max(10, Math.ceil((end - start) * 2)); // 0.5% SoC increments
  const dSoc = (end - start) / steps;
  const dKwh = (dSoc / 100) * vehicle.batteryUsableKwh;

  let totalHours = 0;
  let peakPowerKw = 0;

  for (let i = 0; i < steps; i++) {
    const midSoc = start + (i + 0.5) * dSoc;
    const carKw = interpolateChargingPowerKw(vehicle.chargingCurve, midSoc) * coldDerating;
    const actualKw = Math.max(5, Math.min(chargerMaxPowerKw, vehicle.maxDcPowerKw, carKw));
    if (actualKw > peakPowerKw) peakPowerKw = actualKw;
    totalHours += dKwh / actualKw;
  }

  // ~1.5 min DC handshake + ramp-up
  const chargeTimeMin = totalHours * 60 + 1.5;
  const energyAddedKwh = ((end - start) / 100) * vehicle.batteryUsableKwh;
  const avgPowerKw = totalHours > 0 ? energyAddedKwh / totalHours : 0;

  return {
    chargeTimeMin,
    energyAddedKwh,
    avgPowerKw,
    peakPowerKw,
    preconditioningEnergyKwh,
    preconditioningRecommendedMinBefore,
    coldBatteryWarning,
  };
}
