/**
 * Physical constants and model parameters of the consumption model, each with its source
 * or the reasoning behind it. "Estimate" marks values that are not taken from a publication;
 * they are tuned so the model matches the reference table in tests/physicsReference.test.ts
 * and are corrected per driver by the trip calibration (shared/calibration.ts).
 */

/** Standard gravity, m/s². Source: ISO 80000-3 / CGPM 1901 (exact by definition). */
export const GRAVITY_M_S2 = 9.80665;

/** Sea-level air density at 15 °C, kg/m³. Source: ICAO Standard Atmosphere (Doc 7488). */
export const ISA_SEA_LEVEL_DENSITY_KG_M3 = 1.225;
/** Sea-level temperature of the standard atmosphere, K. Source: ICAO Doc 7488. */
export const ISA_SEA_LEVEL_TEMP_K = 288.15;
/**
 * Density scale height, m. Exponential approximation of the barometric formula; within
 * ±1 % of the ISA density up to 2,500 m, the highest roads on the planned routes.
 */
export const AIR_DENSITY_SCALE_HEIGHT_M = 8500;

/**
 * Wind correction from the 10 m measuring height of weather models (Open-Meteo
 * wind_speed_10m, WMO standard) to the height of a car (~1 m). Power-law wind profile
 * v(z) = v10 · (z / 10 m)^α with the Hellmann exponent α = 1/7 for open terrain
 * (Hellmann 1915; standard engineering value). (1/10)^(1/7) ≈ 0.72.
 */
export const VEHICLE_WIND_REFERENCE_HEIGHT_M = 1;
export const WIND_PROFILE_EXPONENT = 1 / 7;
export const WIND_HEIGHT_FACTOR = Math.pow(
  VEHICLE_WIND_REFERENCE_HEIGHT_M / 10,
  WIND_PROFILE_EXPONENT,
);

/**
 * Constant low-voltage load (control units, pumps, lights, infotainment), kW.
 * Estimate: 12 V consumers of compact EVs are commonly reported at 250–500 W.
 */
export const BASE_ELECTRONICS_KW = 0.38;
/** Cabin set point used for heating and cooling demand, °C. Common climate default. */
export const CABIN_TARGET_C = 21;
/** Below this outside temperature the heater runs, °C. Estimate. */
export const HEATING_BELOW_C = 17;
/** Above this outside temperature the A/C runs, °C. Estimate. */
export const COOLING_ABOVE_C = 24;
/**
 * Steady-state cabin heat loss of a compact hatchback, kW per K between cabin and outside.
 * Estimate: gives ~4 kW heat demand at −10 °C, in the 3–5 kW range reported for heating a
 * compact EV cabin at steady state.
 */
export const CABIN_HEAT_LOSS_KW_PER_K = 0.135;
/**
 * Heat pump COP as a linear function of outside temperature, clamped. Estimate following the
 * typical air-source heat pump curve: ~2.75 at +10 °C, ~1.65 at −10 °C.
 */
export const HEAT_PUMP_COP = { at0C: 2.2, perK: 0.055, min: 1.45, max: 2.9 } as const;
/** A/C electrical power per K above COOLING_ABOVE_C, kW/K. Estimate. */
export const AC_KW_PER_K = 0.11;

/**
 * Rolling resistance increase on wet roads (precipitation > 0.2 mm/h). Estimate within the
 * 5–20 % range reported for wet asphalt.
 */
export const WET_ROAD_ROLLING_FACTOR = 1.08;
export const WET_ROAD_MIN_PRECIPITATION_MM = 0.2;
/** Rolling resistance increase below 4 °C (stiffer tyre compound). Estimate. */
export const COLD_TYRE_ROLLING_FACTOR = 1.05;
export const COLD_TYRE_BELOW_C = 4;

/**
 * Extra traction energy for a cold battery (higher internal resistance), per K below 5 °C,
 * capped at 20 K. LFP cells lose more power at low temperature than NMC cells.
 * Estimate; the calibration absorbs the remaining per-car difference.
 */
export const COLD_BATTERY_BELOW_C = 5;
export const COLD_BATTERY_MAX_K = 20;
export const COLD_BATTERY_PENALTY_PER_K = { LFP: 0.004, NMC: 0.0025 } as const;

/** Maximum regenerative braking power, kW. Conservative estimate for MEB compact cars. */
export const MAX_REGEN_KW = 55;

/**
 * DC charging losses between charger meter (billed kWh) and battery, factor ≥ 1.
 * Estimate: DC losses of 4–8 % are typical; 6 % is used for price estimates.
 */
export const DC_CHARGING_LOSS_FACTOR = 1.06;

/**
 * Relative 1σ uncertainty of the predicted energy for one leg. Estimate from the spread of
 * real-world consumption around model predictions (driving style, traffic, forecast error);
 * the calibration reduces the bias but not this spread. Used for the P10/P90 arrival band.
 */
export const LEG_ENERGY_SIGMA_REL = 0.08;
/** z-score of the 10th/90th percentile of a normal distribution. */
export const Z_P90 = 1.2816;

/**
 * Temperature bands for the learned consumption correction. Below 5 °C the LFP battery and
 * cabin heating dominate the error (see COLD_BATTERY_BELOW_C); above 20 °C air conditioning
 * may start. Estimate: chosen to match the model's own temperature thresholds.
 */
export const CALIBRATION_COLD_BELOW_C = 5;
export const CALIBRATION_WARM_ABOVE_C = 20;
