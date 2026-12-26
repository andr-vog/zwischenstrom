import { Hono } from 'hono';
import { buildActiveCarRoute } from '../../shared/activeRoute.js';
import { planningVehicle } from '../../shared/calibration.js';
import { routeStatus } from '../../shared/journey.js';
import {
  DEFAULT_FALLBACK_PRICE_EUR,
  DEFAULT_NETWORK_PREFERENCES,
  DEFAULT_NETWORK_PRICES_EUR,
} from '../../shared/networks.js';
import { DEFAULT_CHARGING_CARDS } from '../../shared/pricing.js';
import type {
  ActiveCarRoute,
  RoutePlanRequest,
  SyncedUserProfile,
  TripOptions,
} from '../../shared/types.js';
import { DEFAULT_VEHICLES } from '../../shared/vehicles.js';
import { NoRouteError, planTrip } from '../planning/plan.js';
import { RoutingUnavailableError } from '../lib/routingErrors.js';
import { defaultProviders, type PlanningProviders } from '../planning/providers.js';
import { getActiveCarRoute, saveActiveCarRoute } from '../services/activeRoute.js';
import { getSyncedProfile, ProfileReadError, saveSyncedProfile } from '../services/profileSync.js';
import type { AppEnv } from '../environment.js';

const FALLBACK_TRIP_OPTIONS: TripOptions = {
  startSocPct: 80,
  minChargerArrivalSocPct: 12,
  minDestinationSocPct: 20,
  maxChargeTargetSocPct: 100,
  standardChargeTargetSocPct: 80,
  chargeStopStrategy: 'optimal',
  routeOptimizationGoal: 'fastest',
  avoid: { tolls: false, highways: false, ferriesAndCarTrains: false, borders: false },
  useLiveTraffic: true,
  allowSpeedAdjustment: false,
  minChargerStalls: 1,
  amenities: {
    restroom: false,
    trailerFriendly: false,
    dogFriendly: false,
    familyFriendly: false,
  },
  weatherMode: 'realtime',
  maxHighwaySpeedKmh: 130,
  speedAdjustmentPct: 100,
  bikeRackMounted: false,
  extraWeightKg: 85,
  useLiveWeather: true,
  roundTrip: false,
  manualTempC: 12,
  manualWindKmh: 10,
  manualHeadwindMode: 'calm',
  minChargerPowerKw: 100,
  networkPreferences: { ...DEFAULT_NETWORK_PREFERENCES },
  networkPricesEurPerKwh: { ...DEFAULT_NETWORK_PRICES_EUR },
  chargingCards: DEFAULT_CHARGING_CARDS.map((c) => ({ ...c })),
  defaultFallbackPriceEurPerKwh: DEFAULT_FALLBACK_PRICE_EUR,
  preferSingleFastStops: true,
  batteryPreconditioning: true,
};

export function registerProfile(
  app: Hono,
  getEnv: () => AppEnv,
  providers: PlanningProviders = defaultProviders(),
) {
  // Cloudflare KV Profile Sync (Home, Work, Favorites, Vehicles, Charging Cards, Calibration)
  app.get('/api/profile', async (c) => {
    const env = getEnv();
    try {
      const profile = await getSyncedProfile(env.TELEMETRY_KV);
      return c.json({
        profile,
        kvEnabled: Boolean(env.TELEMETRY_KV),
      });
    } catch (err) {
      if (err instanceof ProfileReadError) {
        return c.json(
          { ok: false, error: 'Profil konnte nicht gelesen werden.', kvEnabled: true },
          503,
        );
      }
      throw err;
    }
  });

  app.put('/api/profile', async (c) => {
    const env = getEnv();
    const body = (await c.req.json().catch(() => null)) as SyncedUserProfile | null;
    if (!body || !Array.isArray(body.vehicles)) {
      return c.json({ ok: false, error: 'Ungültiges Profil-Payload.' }, 400);
    }
    let res;
    try {
      res = await saveSyncedProfile(body, env.TELEMETRY_KV);
    } catch (err) {
      if (err instanceof ProfileReadError) {
        // Refuse to write: merging against an unreadable profile would delete stored data.
        return c.json(
          {
            ok: false,
            error: 'Gespeichertes Profil nicht lesbar, Speichern abgebrochen.',
            kvEnabled: true,
            persistedToKv: false,
          },
          503,
        );
      }
      throw err;
    }
    if (res.kvEnabled && !res.persistedToKv) {
      return c.json(
        {
          ok: false,
          error: 'Cloudflare KV Schreibvorgang fehlgeschlagen.',
          savedAt: res.savedAt,
          kvEnabled: res.kvEnabled,
          persistedToKv: false,
        },
        503,
      );
    }
    return c.json({ ok: true, ...res });
  });

  // Active Route Sync ("An mein Auto senden" -> Android Auto SbrpApiClient)
  app.get('/api/active-route', async (c) => {
    const env = getEnv();
    const route = await getActiveCarRoute(env.TELEMETRY_KV);
    return c.json({ route, kvEnabled: Boolean(env.TELEMETRY_KV) });
  });

  app.put('/api/active-route', async (c) => {
    const env = getEnv();
    const body = (await c.req.json().catch(() => null)) as ActiveCarRoute | null;
    if (
      !body ||
      typeof body.originLabel !== 'string' ||
      typeof body.destinationLabel !== 'string'
    ) {
      return c.json({ ok: false, error: 'Ungültige aktive Route.' }, 400);
    }
    const res = await saveActiveCarRoute(body, env.TELEMETRY_KV);
    if (res.kvEnabled && !res.persistedToKv) {
      return c.json(
        {
          ok: false,
          error: 'Route konnte nicht in Cloudflare KV gespeichert werden.',
          sentAt: res.sentAt,
          kvEnabled: res.kvEnabled,
          persistedToKv: false,
        },
        503,
      );
    }
    return c.json({ ok: true, ...res });
  });

  // Dynamic in-car replan triggered directly from Android Auto (GPS + live WiCAN SoC/temp)
  app.post('/api/active-route/replan', async (c) => {
    const env = getEnv();
    const body = (await c.req.json().catch(() => null)) as {
      lat?: number;
      lng?: number;
      currentSocPct?: number;
      batteryTempC?: number;
      destinationLat?: number;
      destinationLng?: number;
      destinationLabel?: string;
      excludeChargerIds?: string[];
    } | null;

    if (
      !body ||
      typeof body.lat !== 'number' ||
      typeof body.lng !== 'number' ||
      !Number.isFinite(body.lat) ||
      !Number.isFinite(body.lng) ||
      Math.abs(body.lat) > 90 ||
      Math.abs(body.lng) > 180 ||
      typeof body.currentSocPct !== 'number' ||
      !Number.isFinite(body.currentSocPct) ||
      body.currentSocPct < 0 ||
      body.currentSocPct > 100
    ) {
      return c.json(
        { ok: false, error: 'GPS-Koordinaten und aktueller SoC (0–100) erforderlich.' },
        400,
      );
    }

    const activeRoute = await getActiveCarRoute(env.TELEMETRY_KV);
    const destLat =
      typeof body.destinationLat === 'number' && Number.isFinite(body.destinationLat)
        ? body.destinationLat
        : activeRoute?.destinationLat;
    const destLng =
      typeof body.destinationLng === 'number' && Number.isFinite(body.destinationLng)
        ? body.destinationLng
        : activeRoute?.destinationLng;
    const destLabel = body.destinationLabel || activeRoute?.destinationLabel || 'Ziel';

    if (
      typeof destLat !== 'number' ||
      typeof destLng !== 'number' ||
      !Number.isFinite(destLat) ||
      !Number.isFinite(destLng)
    ) {
      return c.json(
        { ok: false, error: 'Keine Zielkoordinaten in der aktiven Route hinterlegt.' },
        400,
      );
    }

    let profile: SyncedUserProfile | null = null;
    try {
      profile = await getSyncedProfile(env.TELEMETRY_KV);
    } catch {
      profile = null;
    }

    const baseVehicle =
      profile?.vehicles?.find((v) => v.id === profile.activeVehicleId) ??
      profile?.vehicles?.[0] ??
      DEFAULT_VEHICLES[0];
    const baseOptions: TripOptions = {
      ...FALLBACK_TRIP_OPTIONS,
      ...(profile?.options ?? {}),
      roundTrip: false,
      departureTimeIso: undefined,
      arrivalTimeIso: undefined,
      startSocPct: Math.round(body.currentSocPct),
      liveBatteryTempC:
        typeof body.batteryTempC === 'number' && Number.isFinite(body.batteryTempC)
          ? body.batteryTempC
          : undefined,
    };

    const calibratedVehicle = planningVehicle(
      profile?.calibrationHistory ?? [],
      profile?.drivenSegments ?? [],
      baseVehicle,
      baseOptions.bikeRackMounted,
    ).vehicle;

    const stationNotes = profile?.stationNotes ?? [];
    const excludedChargerIds = Array.from(
      new Set([
        ...(Array.isArray(body.excludeChargerIds) ? body.excludeChargerIds.slice(0, 20) : []),
        ...stationNotes.filter((n) => n.rating === 'avoid').map((n) => n.stationId),
      ]),
    );
    const favoriteChargerIds = stationNotes
      .filter((n) => n.rating === 'favorite')
      .map((n) => n.stationId);

    const planReq: RoutePlanRequest = {
      origin: { lat: body.lat, lng: body.lng, label: 'Aktuelle Position' },
      destination: { lat: destLat, lng: destLng, label: destLabel },
      waypoints: [],
      vehicle: calibratedVehicle,
      options: baseOptions,
      includeAlternatives: false,
      excludedChargerIds,
      favoriteChargerIds,
    };

    try {
      const effectiveEnv: AppEnv = env.ECONTROL_REFERER
        ? env
        : { ...env, ECONTROL_REFERER: new URL(c.req.url).origin };
      const plan = await planTrip(planReq, effectiveEnv, providers);
      const status = routeStatus(plan, baseOptions);
      const nextActive = buildActiveCarRoute(plan, baseOptions);
      const saveRes = await saveActiveCarRoute(nextActive, env.TELEMETRY_KV);
      return c.json({
        ok: true,
        status,
        route: nextActive,
        persistedToKv: saveRes.persistedToKv,
        kvEnabled: saveRes.kvEnabled,
      });
    } catch (err) {
      if (err instanceof NoRouteError) {
        return c.json({ ok: false, error: err.message }, 422);
      }
      if (err instanceof RoutingUnavailableError) {
        return c.json({ ok: false, error: err.message }, 503);
      }
      throw err;
    }
  });
}
