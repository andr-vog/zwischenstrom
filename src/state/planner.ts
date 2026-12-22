import type {
  CalibrationEntry,
  DrivenSegment,
  LiveSocConfig,
  LiveSocReading,
  ProfileDeletions,
  RecentPlace,
  SavedPlace,
  SavedRoutePlan,
  StationNote,
  TripOptions,
  VehicleProfile,
} from '../../shared/types';
import {
  loadActiveVehicleId,
  loadCalibrationHistory,
  loadDrivenSegments,
  loadEControlKey,
  loadFavorites,
  loadHomePlace,
  loadLiveSocConfig,
  loadOcmKey,
  loadProfileDeletions,
  loadRecentPlaces,
  loadSavedPlans,
  loadStationNotes,
  loadTomTomKey,
  loadTripOptions,
  loadVehicles,
  loadWorkPlace,
} from '../lib/storage';
import {
  type SelectedPlace,
  type PlaceEditorMode,
  type CardView,
  toSelectedPlace,
  QUICK_ROUTES,
} from '../lib/places';
import { createStore, useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';

export interface PlannerState {
  vehicles: VehicleProfile[];
  activeVehicleId: string;
  options: TripOptions;
  tomtomKey: string;
  econtrolKey: string;
  ocmKey: string;
  liveSocConfig: LiveSocConfig;
  homePlace: SavedPlace | null;
  workPlace: SavedPlace | null;
  favorites: SavedPlace[];
  recentPlaces: RecentPlace[];
  savedPlans: SavedRoutePlan[];
  calibrationHistory: CalibrationEntry[];
  drivenSegments: DrivenSegment[];
  stationNotes: StationNote[];
  profileDeletions: ProfileDeletions;
  liveGpsPos: { lat: number; lng: number } | null;
  cloudSyncStatus: 'local' | 'pending' | 'saving' | 'synced' | 'error';
  cloudSyncError: string | null;
  origin: SelectedPlace | null;
  destination: SelectedPlace | null;
  waypoints: Array<SelectedPlace | null>;
  cardView: CardView;
  focusDestInput: boolean;
  placesReturnView: 'home' | 'destinations';
  quickPickTarget: 'destination' | 'origin';
  placeEditor: {
    mode: PlaceEditorMode;
    initialPlace?: SavedPlace | null;
  } | null;
  reviewTrip: boolean;
  lockedChargerIds: string[];
  excludedChargerIds: string[];
  showVehicleModal: boolean;
  showSettingsModal: boolean;
  settingsInitialTab: 'tomtom' | 'networks' | 'livesoc';
  showAutoDemoModal: boolean;
  showPlanOptionsModal: boolean;
  planOptionsSection: 'routing' | 'charging';
  panelOpen: boolean;
  liveSocReading: LiveSocReading | null;
  fetchingSoc: boolean;
  serverTomTomActive: boolean;
  serverEControlActive: boolean;
  serverOcmActive: boolean;
}
type Update<T> = T | ((current: T) => T);
type Actions = {
  [K in keyof PlannerState as `set${Capitalize<K>}`]: (value: Update<PlannerState[K]>) => void;
};
export type PlannerStore = PlannerState & Actions;

export function initialState(): PlannerState {
  const homePlace = loadHomePlace();
  return {
    // profile
    vehicles: loadVehicles(),
    activeVehicleId: loadActiveVehicleId(),
    options: loadTripOptions(),
    tomtomKey: loadTomTomKey(),
    econtrolKey: loadEControlKey(),
    ocmKey: loadOcmKey(),
    liveSocConfig: loadLiveSocConfig(),
    homePlace: homePlace,
    workPlace: loadWorkPlace(),
    favorites: loadFavorites(),
    recentPlaces: loadRecentPlaces(),
    savedPlans: loadSavedPlans(),
    calibrationHistory: loadCalibrationHistory(),
    drivenSegments: loadDrivenSegments(),
    stationNotes: loadStationNotes(),
    profileDeletions: loadProfileDeletions(),
    // session
    liveGpsPos: null,
    cloudSyncStatus: 'local',
    cloudSyncError: null,
    // journey
    origin: homePlace ? toSelectedPlace(homePlace) : QUICK_ROUTES[0].origin,
    destination: null,
    waypoints: [],
    // view
    cardView: 'home',
    focusDestInput: false,
    placesReturnView: 'home',
    quickPickTarget: 'destination',
    placeEditor: null,
    // navigation
    reviewTrip: false,
    lockedChargerIds: [],
    excludedChargerIds: [],
    // dialogs
    showVehicleModal: false,
    showSettingsModal: false,
    settingsInitialTab: 'tomtom',
    showAutoDemoModal: false,
    showPlanOptionsModal: false,
    planOptionsSection: 'routing',
    panelOpen: true,
    // telemetry
    liveSocReading: null,
    fetchingSoc: false,
    serverTomTomActive: false,
    serverEControlActive: false,
    serverOcmActive: false,
  };
}

export function createPlannerStore(initial = initialState()) {
  return createStore<PlannerStore>()((set, get) => {
    // State fields contain data only. Function arguments are updater callbacks.
    function setter<K extends keyof PlannerState>(key: K) {
      return (next: Update<PlannerState[K]>) => {
        const current = get()[key];
        const value =
          typeof next === 'function'
            ? (next as (v: PlannerState[K]) => PlannerState[K])(current)
            : next;
        if (!Object.is(value, current)) set({ [key]: value } as Partial<PlannerStore>);
      };
    }
    return {
      ...initial,
      setVehicles: setter('vehicles'),
      setActiveVehicleId: setter('activeVehicleId'),
      setOptions: setter('options'),
      setTomtomKey: setter('tomtomKey'),
      setEcontrolKey: setter('econtrolKey'),
      setOcmKey: setter('ocmKey'),
      setLiveSocConfig: setter('liveSocConfig'),
      setHomePlace: setter('homePlace'),
      setWorkPlace: setter('workPlace'),
      setFavorites: setter('favorites'),
      setRecentPlaces: setter('recentPlaces'),
      setSavedPlans: setter('savedPlans'),
      setCalibrationHistory: setter('calibrationHistory'),
      setDrivenSegments: setter('drivenSegments'),
      setStationNotes: setter('stationNotes'),
      setProfileDeletions: setter('profileDeletions'),
      setLiveGpsPos: setter('liveGpsPos'),
      setCloudSyncStatus: setter('cloudSyncStatus'),
      setCloudSyncError: setter('cloudSyncError'),
      setOrigin: setter('origin'),
      setDestination: setter('destination'),
      setWaypoints: setter('waypoints'),
      setCardView: setter('cardView'),
      setFocusDestInput: setter('focusDestInput'),
      setPlacesReturnView: setter('placesReturnView'),
      setQuickPickTarget: setter('quickPickTarget'),
      setPlaceEditor: setter('placeEditor'),
      setReviewTrip: setter('reviewTrip'),
      setLockedChargerIds: setter('lockedChargerIds'),
      setExcludedChargerIds: setter('excludedChargerIds'),
      setShowVehicleModal: setter('showVehicleModal'),
      setShowSettingsModal: setter('showSettingsModal'),
      setSettingsInitialTab: setter('settingsInitialTab'),
      setShowAutoDemoModal: setter('showAutoDemoModal'),
      setShowPlanOptionsModal: setter('showPlanOptionsModal'),
      setPlanOptionsSection: setter('planOptionsSection'),
      setPanelOpen: setter('panelOpen'),
      setLiveSocReading: setter('liveSocReading'),
      setFetchingSoc: setter('fetchingSoc'),
      setServerTomTomActive: setter('serverTomTomActive'),
      setServerEControlActive: setter('serverEControlActive'),
      setServerOcmActive: setter('serverOcmActive'),
    };
  });
}
let store: ReturnType<typeof createPlannerStore> | undefined;
export function getPlannerStore() {
  return (store ??= createPlannerStore());
}

// Subscribe only to the fields a panel or feature uses. GPS updates stay local to the map.
export function useFields<K extends keyof PlannerStore>(...keys: K[]): Pick<PlannerStore, K> {
  return useStore(
    getPlannerStore(),
    useShallow((state) => {
      const selected = {} as Pick<PlannerStore, K>;
      for (const key of keys) selected[key] = state[key];
      return selected;
    }),
  );
}
