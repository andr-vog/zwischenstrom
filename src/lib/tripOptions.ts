import type { TripOptions, TripPreferences } from '../../shared/types';

/**
 * Trip options mix standing preferences (networks, reserves, speed, ...) with fields that only
 * describe the trip being planned. Preferences are persisted and synced; the draft is not, so
 * loading a saved route or re-planning on the road never rewrites the user's defaults.
 */
export function preferencesOf(options: TripOptions | TripPreferences): TripPreferences {
  const {
    startSocPct: _startSocPct,
    departureTimeIso: _departureTimeIso,
    arrivalTimeIso: _arrivalTimeIso,
    roundTrip: _roundTrip,
    liveBatteryTempC: _liveBatteryTempC,
    chargeTargets: _chargeTargets,
    ...preferences
  } = options;
  return preferences;
}

/**
 * The app plans without prices. Profiles from older versions may still ask for them, which would
 * steer the choice of chargers without the user seeing why.
 */
export function withoutPrices(options: TripOptions): TripOptions {
  return {
    ...options,
    showCosts: false,
    routeOptimizationGoal:
      options.routeOptimizationGoal === 'cheapest' ? 'fastest' : options.routeOptimizationGoal,
  };
}

/** Applies preferences from storage or another device while keeping this trip's draft fields. */
export function withPreferences(
  current: TripOptions,
  incoming: Partial<TripOptions> | TripPreferences | undefined,
): TripOptions {
  if (!incoming) return current;
  return withoutPrices({ ...current, ...preferencesOf(incoming as TripPreferences) });
}

/** A departure time that already passed means "now". */
export function futureDepartureOrUndefined(iso: string | undefined, nowMs = Date.now()) {
  return iso && Date.parse(iso) > nowMs ? iso : undefined;
}
