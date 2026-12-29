import { findCorridorChargers } from '../services/chargers.js';
import { buildCorridorCacheKey } from '../services/kvCache.js';
import { type RawRoutePoint } from '../services/routing.js';
import { enrichRouteWithElevationAndWeather } from '../services/weatherElevation.js';
import type { PlanningContext } from './providers.js';
import type { RawRouteResult } from '../services/routing.js';
import type { RouteBreak } from '../services/weatherElevation.js';
import { sameStation } from '../services/mobidataChargers.js';
import { addPinnedChargers, pinnedPlaces } from './pinnedChargers.js';
import { projectOntoRoute } from '../services/routeGeometry.js';
import { markSerways, serwaysSites } from '../services/serways.js';
export async function loadCorridor(
  rawRoute: RawRouteResult,
  context: PlanningContext,
  breaks: RouteBreak[] = [],
) {
  const { req, env, providers, tomtomApiKey, ocmApiKey, econtrolApiKey, econtrolReferer } = context;
  const weatherKeyExtra = `${req.options.weatherMode}:${req.options.departureTimeIso?.slice(0, 16) ?? 'now'}:${req.options.manualTempC}:${req.options.manualHeadwindMode}:${req.options.manualWindKmh}:${breaks.map((b) => b.minutes).join(',')}`;
  const weatherCacheKey = buildCorridorCacheKey('wx', rawRoute.sampledPoints, weatherKeyExtra);
  const chargerCacheKey = buildCorridorCacheKey(
    'chg',
    rawRoute.sampledPoints,
    `${req.options.minChargerPowerKw}:${tomtomApiKey ? 'tt' : 'osm'}:${ocmApiKey ? 'ocm' : 'no'}:${econtrolApiKey ? 'ec' : 'no'}`,
  );

  const loadWeather = async (
    points: RawRoutePoint[] = rawRoute.sampledPoints,
    cacheKey: string = weatherCacheKey,
    breaksOnRoute: RouteBreak[] = breaks,
  ) => {
    const cached = await providers.cache?.get<
      Awaited<ReturnType<typeof enrichRouteWithElevationAndWeather>>
    >(cacheKey, env.TELEMETRY_KV);
    if (cached) return cached;
    const fresh = await providers.enrichRouteWithElevationAndWeather(
      points,
      req.options,
      breaksOnRoute,
    );
    // Degraded results (interpolated elevation, manual weather fallback) would otherwise
    // pin the fallback for 15 minutes even after the provider recovered.
    if (!fresh.degraded) await providers.cache?.put(cacheKey, fresh, 900, env.TELEMETRY_KV);
    return fresh;
  };

  const loadChargers = async () => {
    const cached = await providers.cache?.get<{
      chargers: Awaited<ReturnType<typeof findCorridorChargers>>['chargers'];
      provider: Awaited<ReturnType<typeof findCorridorChargers>>['provider'];
      warnings: string[];
      econtrolWarnings: string[];
    }>(chargerCacheKey, env.TELEMETRY_KV);
    if (cached) return cached;

    const fresh = await providers.findCorridorChargers(
      rawRoute.sampledPoints,
      req.options.minChargerPowerKw,
      tomtomApiKey,
      ocmApiKey,
      env.TELEMETRY_KV,
    );
    const ecWarnings: string[] = [];
    if (econtrolApiKey && fresh.chargers.length > 0) {
      const ecRes = await providers.enrichChargersWithEControl(
        fresh.chargers,
        econtrolApiKey,
        econtrolReferer,
      );
      if (ecRes.warning) ecWarnings.push(ecRes.warning);
    }
    const bundled = { ...fresh, econtrolWarnings: ecWarnings };
    // A partial search is not kept, so planning again can complete it.
    if (fresh.chargers.length > 0 && !fresh.partial) {
      await providers.cache?.put(chargerCacheKey, bundled, 300, env.TELEMETRY_KV);
    }
    return bundled;
  };

  /** The chargers on Serways service areas along the route are searched for themselves. */
  const addSerways = async (bundle: Awaited<ReturnType<typeof loadChargers>>) => {
    if (!req.options.serwaysOnly) return bundle;
    const points = rawRoute.sampledPoints;
    // Sample points are kilometres apart, so the line between them can miss a curve.
    const along = serwaysSites.filter(
      (s) => projectOntoRoute(s.lat, s.lng, points).distanceFromRouteKm <= 2,
    );
    const atSites = along.length
      ? await providers.searchMobidataAtPlaces?.(along, points, env.TELEMETRY_KV)
      : undefined;
    const added = (atSites?.stations ?? []).filter(
      (s) => !bundle.chargers.some((c) => sameStation(c, s)),
    );
    return {
      ...bundle,
      chargers: markSerways([...bundle.chargers, ...added], along),
      warnings: atSites?.partial
        ? [...bundle.warnings, 'Nicht alle Serways-Raststätten konnten geprüft werden.']
        : bundle.warnings,
    };
  };

  /** Chargers at waypoints to charge at are searched for themselves, too. */
  const addAtWaypoints = async (bundle: Awaited<ReturnType<typeof loadChargers>>) => {
    const places = (req.waypoints ?? []).filter((w) => w.fastCharge);
    if (!places.length) return bundle;
    const found = await providers.searchMobidataAtPlaces?.(
      places,
      rawRoute.sampledPoints,
      env.TELEMETRY_KV,
      0.011,
    );
    const added = (found?.stations ?? []).filter(
      (s) => !bundle.chargers.some((c) => sameStation(c, s)),
    );
    return { ...bundle, chargers: [...bundle.chargers, ...added] };
  };

  /** Chargers picked on the map are searched for where they were picked. */
  const addPinned = async (bundle: Awaited<ReturnType<typeof loadChargers>>) => {
    const locked = req.lockedChargerIds ?? [];
    const places = pinnedPlaces(locked);
    if (!places.length) return bundle;
    const found = await providers.searchMobidataAtPlaces?.(
      places,
      rawRoute.sampledPoints,
      env.TELEMETRY_KV,
    );
    const { chargers, missing } = addPinnedChargers(bundle.chargers, found?.stations ?? [], locked);
    return {
      ...bundle,
      chargers,
      warnings: missing
        ? [...bundle.warnings, 'Ein auf der Karte gewählter Lader war nicht abrufbar.']
        : bundle.warnings,
    };
  };

  const [baseEnriched, chargerBundle] = await Promise.all([
    loadWeather(),
    loadChargers().then(addAtWaypoints).then(addSerways).then(addPinned),
  ]);
  const chargerRes = chargerBundle;
  const econtrolWarnings = chargerBundle.econtrolWarnings;

  return { baseEnriched, chargerRes, econtrolWarnings, loadWeather, weatherKeyExtra };
}
