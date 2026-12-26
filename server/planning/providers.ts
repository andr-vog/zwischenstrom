import type { LatLng, RoutePlanRequest, StayOptions } from '../../shared/types.js';
import { enrichStopsWithNearbyAmenities } from '../services/amenities.js';
import { enrichStopsWithTomTomAvailability, findCorridorChargers } from '../services/chargers.js';
import { enrichChargersWithEControl } from '../services/econtrol.js';
import { DEFAULT_DAILY_LIMIT, takeGoogleRequest } from '../services/googleBudget.js';
import type { GoogleRouting } from '../services/googleRouting.js';
import { loadLiveStatus } from '../services/liveStatus.js';
import { searchMobidataAtPlaces } from '../services/mobidataChargers.js';
import { loadSerwaysSites } from '../services/serways.js';
import { calculateRawRoute, calculateRouteAlternatives } from '../services/routing.js';
import { enrichRouteWithElevationAndWeather } from '../services/weatherElevation.js';
import type { AppEnv } from '../environment.js';
import { getCachedJson, setCachedJson } from '../services/kvCache.js';
export function defaultProviders() {
  const cache = { get: getCachedJson, put: setCachedJson };
  return {
    cache,
    calculateRawRoute,
    calculateRouteAlternatives,
    findCorridorChargers,
    loadSerwaysSites,
    searchMobidataAtPlaces,
    loadLiveStatus,
    enrichStopsWithTomTomAvailability,
    enrichChargersWithEControl,
    enrichRouteWithElevationAndWeather,
    enrichStopsWithNearbyAmenities,
  };
}
type Defaults = ReturnType<typeof defaultProviders>;
type Optional = 'cache' | 'loadLiveStatus' | 'loadSerwaysSites' | 'searchMobidataAtPlaces';
export type PlanningProviders = Omit<Defaults, Optional> & {
  cache?: Defaults['cache'];
  loadSerwaysSites?: Defaults['loadSerwaysSites'];
  searchMobidataAtPlaces?: Defaults['searchMobidataAtPlaces'];
  loadLiveStatus?: Defaults['loadLiveStatus'];
};
export function providerConfig(req: RoutePlanRequest, env: AppEnv) {
  const tomtomApiKey = (req.tomtomApiKey || env.TOMTOM_API_KEY || '').trim() || undefined;
  const econtrolApiKey = (req.econtrolApiKey || env.ECONTROL_API_KEY || '').trim() || undefined;
  const ocmApiKey = (req.ocmApiKey || env.OCM_API_KEY || '').trim() || undefined;
  const econtrolReferer = (env.ECONTROL_REFERER || '').trim() || undefined;

  return {
    tomtomApiKey,
    ocmApiKey,
    econtrolApiKey,
    econtrolReferer,
    google: googleRouting(env),
  };
}

/** Only the server's own key: a key from a browser would have no daily limit. */
function googleRouting(env: AppEnv): GoogleRouting | undefined {
  const apiKey = env.GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) return undefined;
  const set = Number(env.GOOGLE_ROUTES_DAILY_LIMIT?.trim() || DEFAULT_DAILY_LIMIT);
  const limit = Number.isFinite(set) ? set : DEFAULT_DAILY_LIMIT;
  return { apiKey, takeRequest: () => takeGoogleRequest(env.TELEMETRY_KV, limit) };
}
export type PlanningContext = ReturnType<typeof providerConfig> & {
  req: RoutePlanRequest;
  env: AppEnv;
  providers: PlanningProviders;
  baseRoutePoints: LatLng[];
  useLiveTraffic: boolean;
  departureMs: number;
  /** Stays by the index of their place in `baseRoutePoints`, in driving order. */
  stays: Array<StayOptions & { pointIndex: number; label: string }>;
};
