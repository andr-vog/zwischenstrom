import {
  toVehicleProfile,
  VEHICLE_CATALOG,
  withCorrectedChargingData,
} from '../../shared/vehicleCatalog';
import {
  DEFAULT_FALLBACK_PRICE_EUR,
  DEFAULT_NETWORK_PREFERENCES,
  DEFAULT_NETWORK_PRICES_EUR,
} from '../../shared/networks';
import { DEFAULT_CHARGING_CARDS } from '../../shared/pricing';
import { withoutPrices } from './tripOptions';
import type { TripLog } from '../../shared/tripLog';
import type {
  CalibrationEntry,
  DrivenSegment,
  LiveSocConfig,
  ProfileDeletions,
  RecentPlace,
  SavedPlace,
  SavedRoutePlan,
  StationNote,
  TripOptions,
  VehicleProfile,
} from '../../shared/types';
import { DEFAULT_VEHICLES } from '../../shared/vehicles';

const KEYS = {
  VEHICLES: 'sbrp_vehicles_v1',
  ACTIVE_VEHICLE: 'sbrp_active_vehicle_v1',
  OPTIONS: 'sbrp_trip_options_v1',
  TOMTOM_KEY: 'sbrp_tomtom_key_v1',
  ECONTROL_KEY: 'sbrp_econtrol_key_v1',
  OCM_KEY: 'sbrp_ocm_key_v1',
  LIVE_SOC: 'sbrp_live_soc_v1',
  MAP_THEME: 'sbrp_map_theme_v1',
  FAVORITES: 'sbrp_favorites_v1',
  HOME_PLACE: 'sbrp_home_place_v1',
  WORK_PLACE: 'sbrp_work_place_v1',
  RECENT_PLACES: 'sbrp_recent_places_v1',
  SAVED_PLANS: 'sbrp_saved_plans_v1',
  CALIBRATION_HISTORY: 'sbrp_calibration_v1',
  STATION_NOTES: 'sbrp_station_notes_v1',
  PROFILE_DELETIONS: 'sbrp_profile_deletions_v1',
  PROFILE_UPDATED_AT: 'sbrp_profile_updated_at_v1',
  PROFILE_REVISION: 'sbrp_profile_revision_v1',
  PROFILE_DIRTY: 'sbrp_profile_dirty_v1',
  TRIP_RECORDING: 'sbrp_trip_recording_v1',
  DRIVEN_SEGMENTS: 'sbrp_driven_segments_v1',
  PENDING_SEGMENTS: 'sbrp_pending_segments_v1',
};

export const DEFAULT_TRIP_OPTIONS: TripOptions = {
  startSocPct: 90,
  minChargerArrivalSocPct: 12,
  minDestinationSocPct: 20,
  maxChargeTargetSocPct: 100,
  standardChargeTargetSocPct: 80,
  showCosts: false,
  chargeStopStrategy: 'optimal',
  routeOptimizationGoal: 'fastest',
  mealBreak: {
    enabled: false,
    afterHours: 2.0,
    durationMin: 35,
  },
  avoid: {
    tolls: false,
    highways: false,
    ferriesAndCarTrains: false,
    borders: false,
  },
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
  departureTimeIso: undefined,
  roundTrip: false,
  manualTempC: 12,
  manualWindKmh: 10,
  manualHeadwindMode: 'calm',
  minChargerPowerKw: 100,
  networkPreferences: { ...DEFAULT_NETWORK_PREFERENCES },
  networkPricesEurPerKwh: { ...DEFAULT_NETWORK_PRICES_EUR },
  chargingCards: DEFAULT_CHARGING_CARDS.map((c) => ({ ...c, enabled: false })),
  defaultFallbackPriceEurPerKwh: DEFAULT_FALLBACK_PRICE_EUR,
  preferSingleFastStops: true,
  batteryPreconditioning: true,
};

export const DEFAULT_LIVE_SOC_CONFIG: LiveSocConfig = {
  provider: 'webhook',
  haUrl: 'http://homeassistant.local:8123',
  haToken: '',
  haSocEntity: 'sensor.id_3_battery_level',
  haChargingEntity: 'binary_sensor.id_3_charging',
  haLocationEntity: 'device_tracker.id_3_position',
  evccUrl: 'http://evcc.local:7070',
  evccVehicleName: 'ID.3',
  webhookSecret: '',
};

let storageWarned = false;

/**
 * localStorage.setItem that never throws. Quota errors (Safari private mode, large plans)
 * would otherwise abort the state update that triggered the save.
 */
function safeWrite(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    if (!storageWarned) {
      storageWarned = true;
      console.warn(
        JSON.stringify({
          event: 'storage_write_failed',
          key,
          error: err instanceof Error ? err.name : 'unknown',
        }),
      );
    }
  }
}

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** This fork starts with the Elroq 85; other vehicles stay available. */
export const START_VEHICLES: VehicleProfile[] = [
  ...VEHICLE_CATALOG.filter((v) => v.id === 'skoda-elroq-85-77-nmc').map(toVehicleProfile),
  ...DEFAULT_VEHICLES,
];

export function loadVehicles(): VehicleProfile[] {
  const saved = safeRead<VehicleProfile[] | null>(KEYS.VEHICLES, null);
  if (!saved || !Array.isArray(saved) || saved.length === 0) {
    return START_VEHICLES;
  }
  return withCorrectedChargingData(saved);
}

export function saveVehicles(vehicles: VehicleProfile[]): void {
  safeWrite(KEYS.VEHICLES, JSON.stringify(vehicles));
}

export function loadActiveVehicleId(): string {
  return localStorage.getItem(KEYS.ACTIVE_VEHICLE) || START_VEHICLES[0].id;
}

export function saveActiveVehicleId(id: string): void {
  safeWrite(KEYS.ACTIVE_VEHICLE, id);
}

export function loadTripOptions(): TripOptions {
  // Older versions stored the whole draft; departure time and round trip start fresh.
  const {
    departureTimeIso: _departureTimeIso,
    arrivalTimeIso: _arrivalTimeIso,
    roundTrip: _roundTrip,
    liveBatteryTempC: _liveBatteryTempC,
    chargeTargets: _chargeTargets,
    ...saved
  } = safeRead<Partial<TripOptions>>(KEYS.OPTIONS, {});
  return withoutPrices({
    ...DEFAULT_TRIP_OPTIONS,
    ...saved,
    avoid: {
      ...DEFAULT_TRIP_OPTIONS.avoid,
      ...(saved.avoid ?? {}),
    },
    amenities: {
      ...DEFAULT_TRIP_OPTIONS.amenities,
      ...(saved.amenities ?? {}),
    },
    networkPreferences: {
      ...DEFAULT_NETWORK_PREFERENCES,
      ...(saved.networkPreferences ?? {}),
    },
    networkPricesEurPerKwh: {
      ...DEFAULT_NETWORK_PRICES_EUR,
      ...(saved.networkPricesEurPerKwh ?? {}),
    },
    chargingCards:
      Array.isArray(saved.chargingCards) && saved.chargingCards.length > 0
        ? saved.chargingCards
        : DEFAULT_CHARGING_CARDS.map((c) => ({ ...c, enabled: false })),
  });
}

/** Persists preferences plus the last known battery level; other trip draft fields are not kept. */
export function saveTripOptions(options: TripOptions): void {
  const {
    departureTimeIso: _departureTimeIso,
    arrivalTimeIso: _arrivalTimeIso,
    roundTrip: _roundTrip,
    liveBatteryTempC: _liveBatteryTempC,
    chargeTargets: _chargeTargets,
    ...kept
  } = options;
  safeWrite(KEYS.OPTIONS, JSON.stringify(kept));
}

export function loadTomTomKey(): string {
  return localStorage.getItem(KEYS.TOMTOM_KEY) || '';
}

export function saveTomTomKey(key: string): void {
  safeWrite(KEYS.TOMTOM_KEY, key.trim());
}

export function loadEControlKey(): string {
  return localStorage.getItem(KEYS.ECONTROL_KEY) || '';
}

export function saveEControlKey(key: string): void {
  safeWrite(KEYS.ECONTROL_KEY, key.trim());
}

export function loadOcmKey(): string {
  return localStorage.getItem(KEYS.OCM_KEY) || '';
}

export function saveOcmKey(key: string): void {
  safeWrite(KEYS.OCM_KEY, key.trim());
}

export function loadCalibrationHistory(): CalibrationEntry[] {
  const saved = safeRead<CalibrationEntry[]>(KEYS.CALIBRATION_HISTORY, []);
  return Array.isArray(saved) ? saved : [];
}

export function saveCalibrationHistory(entries: CalibrationEntry[]): void {
  safeWrite(KEYS.CALIBRATION_HISTORY, JSON.stringify(entries.slice(0, 30)));
}

/** The current or last drive recording (see shared/tripLog.ts). */
export function loadTripLog(): TripLog | null {
  const log = safeRead<TripLog | null>(KEYS.TRIP_RECORDING, null);
  return log && Array.isArray(log.samples) ? log : null;
}

export function saveTripLog(log: TripLog): void {
  safeWrite(KEYS.TRIP_RECORDING, JSON.stringify(log));
}

export function loadDrivenSegments(): DrivenSegment[] {
  const saved = safeRead<DrivenSegment[]>(KEYS.DRIVEN_SEGMENTS, []);
  return Array.isArray(saved) ? saved : [];
}

export function saveDrivenSegments(segments: DrivenSegment[]): void {
  safeWrite(KEYS.DRIVEN_SEGMENTS, JSON.stringify(segments));
}

/** Segments of recordings that ended without the drive view closing normally. */
export function loadPendingSegments(): DrivenSegment[] {
  const saved = safeRead<DrivenSegment[]>(KEYS.PENDING_SEGMENTS, []);
  return Array.isArray(saved) ? saved : [];
}

export function savePendingSegments(segments: DrivenSegment[]): void {
  safeWrite(KEYS.PENDING_SEGMENTS, JSON.stringify(segments));
}

export function loadStationNotes(): StationNote[] {
  const saved = safeRead<StationNote[]>(KEYS.STATION_NOTES, []);
  return Array.isArray(saved) ? saved : [];
}

export function saveStationNotes(notes: StationNote[]): void {
  safeWrite(KEYS.STATION_NOTES, JSON.stringify(notes.slice(0, 100)));
}

export function loadProfileDeletions(): ProfileDeletions {
  const saved = safeRead<ProfileDeletions>(KEYS.PROFILE_DELETIONS, {});
  return saved && typeof saved === 'object' ? saved : {};
}

export function saveProfileDeletions(deletions: ProfileDeletions): void {
  safeWrite(KEYS.PROFILE_DELETIONS, JSON.stringify(deletions));
}

export function recordProfileDeletion(
  prev: ProfileDeletions,
  kind: 'favorites' | 'recentPlaces' | 'savedPlans' | 'stationNotes' | 'calibrationHistory',
  id: string,
  atIso = new Date().toISOString(),
): ProfileDeletions {
  if (!id) return prev;
  const next: ProfileDeletions = {
    ...prev,
    [kind]: {
      ...(prev[kind] ?? {}),
      [id]: atIso,
    },
  };
  saveProfileDeletions(next);
  return next;
}

export function recordRecentCleared(
  prev: ProfileDeletions,
  atIso = new Date().toISOString(),
): ProfileDeletions {
  const next: ProfileDeletions = {
    ...prev,
    recentClearedAt: atIso,
  };
  saveProfileDeletions(next);
  return next;
}

export function loadProfileUpdatedAt(): string | null {
  return localStorage.getItem(KEYS.PROFILE_UPDATED_AT);
}

export function saveProfileUpdatedAt(iso: string): void {
  safeWrite(KEYS.PROFILE_UPDATED_AT, iso);
}

/** Last server revision this device has seen (0 = never synced). */
export function loadProfileRevision(): number {
  const n = Number(localStorage.getItem(KEYS.PROFILE_REVISION));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function saveProfileRevision(revision: number | undefined): void {
  if (typeof revision === 'number' && Number.isFinite(revision)) {
    safeWrite(KEYS.PROFILE_REVISION, String(revision));
  }
}

/**
 * Whether local profile changes have not been confirmed by the server yet.
 * null = unknown (installs from before this flag existed).
 */
export function loadProfileDirty(): boolean | null {
  const raw = localStorage.getItem(KEYS.PROFILE_DIRTY);
  return raw === null ? null : raw === '1';
}

export function saveProfileDirty(dirty: boolean): void {
  safeWrite(KEYS.PROFILE_DIRTY, dirty ? '1' : '0');
}

export function loadLiveSocConfig(): LiveSocConfig {
  const saved = safeRead<Partial<LiveSocConfig>>(KEYS.LIVE_SOC, {});
  // The level is pushed to the server and there is no setting for another source.
  return { ...DEFAULT_LIVE_SOC_CONFIG, ...saved, provider: 'webhook' };
}

export function loadMapTheme(): 'dark' | 'light' {
  return localStorage.getItem(KEYS.MAP_THEME) === 'light' ? 'light' : 'dark';
}

export function saveMapTheme(theme: 'dark' | 'light'): void {
  safeWrite(KEYS.MAP_THEME, theme);
}

export function loadFavorites(): SavedPlace[] {
  const saved = safeRead<SavedPlace[]>(KEYS.FAVORITES, []);
  return Array.isArray(saved) ? saved : [];
}

export function saveFavorites(favorites: SavedPlace[]): void {
  safeWrite(KEYS.FAVORITES, JSON.stringify(favorites));
}

export function loadHomePlace(): SavedPlace | null {
  return safeRead<SavedPlace | null>(KEYS.HOME_PLACE, null);
}

export function saveHomePlace(place: SavedPlace | null): void {
  if (!place) {
    localStorage.removeItem(KEYS.HOME_PLACE);
  } else {
    safeWrite(KEYS.HOME_PLACE, JSON.stringify({ ...place, tag: 'home' }));
  }
}

export function loadWorkPlace(): SavedPlace | null {
  return safeRead<SavedPlace | null>(KEYS.WORK_PLACE, null);
}

export function saveWorkPlace(place: SavedPlace | null): void {
  if (!place) {
    localStorage.removeItem(KEYS.WORK_PLACE);
  } else {
    safeWrite(KEYS.WORK_PLACE, JSON.stringify({ ...place, tag: 'work' }));
  }
}

function normalizePlaceKey(label: string): string {
  return label.split('(')[0].split(',')[0].trim().toLowerCase();
}

function dedupeRecentPlaces(list: RecentPlace[]): RecentPlace[] {
  const out: RecentPlace[] = [];
  for (const item of list) {
    const baseLabel = item.label.split('(')[0].split(',')[0].trim() || item.label.trim();
    const key = normalizePlaceKey(baseLabel);
    const dup = out.some(
      (p) =>
        (Math.abs(p.lat - item.lat) < 0.004 && Math.abs(p.lng - item.lng) < 0.004) ||
        (key.length >= 3 && normalizePlaceKey(p.label) === key),
    );
    if (!dup) {
      out.push({ ...item, label: baseLabel });
    }
  }
  return out.slice(0, 10);
}

export function loadRecentPlaces(): RecentPlace[] {
  const saved = safeRead<RecentPlace[]>(KEYS.RECENT_PLACES, []);
  return Array.isArray(saved) ? dedupeRecentPlaces(saved) : [];
}

export function saveRecentPlaces(places: RecentPlace[]): void {
  safeWrite(KEYS.RECENT_PLACES, JSON.stringify(dedupeRecentPlaces(places)));
}

export function pushRecentPlace(
  existing: RecentPlace[],
  place: { label: string; address?: string; lat: number; lng: number },
): RecentPlace[] {
  const cleanLabel = place.label.trim();
  if (!cleanLabel) return existing;
  const baseLabel = cleanLabel.split('(')[0].split(',')[0].trim() || cleanLabel;
  const next = dedupeRecentPlaces([
    {
      id: `rec-${Date.now()}`,
      label: baseLabel,
      address: place.address || (cleanLabel.includes(',') ? cleanLabel : undefined),
      lat: place.lat,
      lng: place.lng,
      usedAt: new Date().toISOString(),
    },
    ...existing,
  ]);
  saveRecentPlaces(next);
  return next;
}

export function loadSavedPlans(): SavedRoutePlan[] {
  const saved = safeRead<SavedRoutePlan[]>(KEYS.SAVED_PLANS, []);
  return Array.isArray(saved) ? saved : [];
}

export function saveSavedPlans(plans: SavedRoutePlan[]): void {
  safeWrite(KEYS.SAVED_PLANS, JSON.stringify(plans));
}
