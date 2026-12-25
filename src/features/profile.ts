import { withCorrectedChargingData } from '../../shared/vehicleCatalog';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { SyncedUserProfile, TripOptions } from '../../shared/types';
import { fetchSyncedProfile, saveSyncedProfileApi, apiFetch } from '../lib/apiClient';
import { parseSharedRouteFromUrl } from '../lib/exportRoute';
import { preferencesOf, withPreferences } from '../lib/tripOptions';
import { mergeSegments } from '../../shared/segmentModel';
import {
  loadCalibrationHistory,
  loadFavorites,
  loadHomePlace,
  loadProfileDirty,
  loadProfileRevision,
  loadProfileUpdatedAt,
  loadSavedPlans,
  loadTripOptions,
  loadWorkPlace,
  saveActiveVehicleId,
  saveCalibrationHistory,
  saveDrivenSegments,
  saveFavorites,
  saveHomePlace,
  saveProfileDeletions,
  saveProfileDirty,
  saveProfileRevision,
  saveProfileUpdatedAt,
  saveRecentPlaces,
  saveSavedPlans,
  saveStationNotes,
  saveTripOptions,
  saveVehicles,
  saveWorkPlace,
} from '../lib/storage';
import { toSelectedPlace } from '../lib/places';
import { getPlannerStore, useFields } from '../state/planner';
import type { usePlanning } from './planning';

export function useProfileSync(runPlan: ReturnType<typeof usePlanning>['runPlan']) {
  const {
    vehicles,
    setVehicles,
    activeVehicleId,
    setActiveVehicleId,
    options,
    setOptions,
    homePlace,
    setHomePlace,
    workPlace,
    setWorkPlace,
    favorites,
    setFavorites,
    recentPlaces,
    setRecentPlaces,
    savedPlans,
    setSavedPlans,
    calibrationHistory,
    setCalibrationHistory,
    drivenSegments,
    setDrivenSegments,
    stationNotes,
    setStationNotes,
    profileDeletions,
    setProfileDeletions,
    setCloudSyncStatus,
    setCloudSyncError,
    setOrigin,
    setDestination,
    setWaypoints,
    setServerTomTomActive,
    setServerEControlActive,
    setServerOcmActive,
  } = useFields(
    'vehicles',
    'setVehicles',
    'activeVehicleId',
    'setActiveVehicleId',
    'options',
    'setOptions',
    'homePlace',
    'setHomePlace',
    'workPlace',
    'setWorkPlace',
    'favorites',
    'setFavorites',
    'recentPlaces',
    'setRecentPlaces',
    'savedPlans',
    'setSavedPlans',
    'calibrationHistory',
    'setCalibrationHistory',
    'drivenSegments',
    'setDrivenSegments',
    'stationNotes',
    'setStationNotes',
    'profileDeletions',
    'setProfileDeletions',
    'setCloudSyncStatus',
    'setCloudSyncError',
    'setOrigin',
    'setDestination',
    'setWaypoints',
    'setServerTomTomActive',
    'setServerEControlActive',
    'setServerOcmActive',
  );
  const syncHydratedRef = useRef(false);
  const pendingStartupUploadRef = useRef(false);
  const uploadRef = useRef<(() => Promise<void>) | null>(null);
  const skipNextUploadRef = useRef(false);
  const uploadSeqRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => saveTripOptions(options), 150);
    return () => window.clearTimeout(timer);
  }, [options]);

  // Stable while only trip draft fields change, so a new start SoC or departure time
  // does not trigger a profile upload.
  const preferencesJson = JSON.stringify(preferencesOf(options));
  const preferences = useMemo(
    () => JSON.parse(preferencesJson) as SyncedUserProfile['options'],
    [preferencesJson],
  );

  const applyRemoteProfile = useCallback(
    (remote: SyncedUserProfile, allowOriginUpdate: boolean) => {
      skipNextUploadRef.current = true;
      const remoteVehicles = withCorrectedChargingData(remote.vehicles);
      setVehicles(remoteVehicles);
      saveVehicles(remoteVehicles);
      if (remote.activeVehicleId) {
        setActiveVehicleId(remote.activeVehicleId);
        saveActiveVehicleId(remote.activeVehicleId);
      }
      // Only preferences travel between devices; this device's trip draft stays as it is.
      if (remote.options) {
        setOptions((prev) => withPreferences(prev, remote.options));
      }
      if (remote.homePlace !== undefined) {
        setHomePlace(remote.homePlace);
        saveHomePlace(remote.homePlace);
        if (remote.homePlace && allowOriginUpdate) {
          setOrigin(toSelectedPlace(remote.homePlace));
        }
      }
      if (remote.workPlace !== undefined) {
        setWorkPlace(remote.workPlace);
        saveWorkPlace(remote.workPlace);
      }
      if (Array.isArray(remote.favorites)) {
        setFavorites(remote.favorites);
        saveFavorites(remote.favorites);
      }
      if (Array.isArray(remote.recentPlaces)) {
        setRecentPlaces(remote.recentPlaces);
        saveRecentPlaces(remote.recentPlaces);
      }
      if (Array.isArray(remote.savedPlans)) {
        setSavedPlans(remote.savedPlans);
        saveSavedPlans(remote.savedPlans);
      }
      if (Array.isArray(remote.calibrationHistory)) {
        setCalibrationHistory(remote.calibrationHistory);
        saveCalibrationHistory(remote.calibrationHistory);
      }
      if (Array.isArray(remote.drivenSegments)) {
        // Append-only learning data: keep segments a slower upload has not delivered yet.
        const merged = mergeSegments(
          getPlannerStore().getState().drivenSegments,
          remote.drivenSegments,
        );
        setDrivenSegments(merged);
        saveDrivenSegments(merged);
      }
      if (Array.isArray(remote.stationNotes)) {
        setStationNotes(remote.stationNotes);
        saveStationNotes(remote.stationNotes);
      }
      if (remote.deleted) {
        setProfileDeletions(remote.deleted);
        saveProfileDeletions(remote.deleted);
      }
      if (remote.updatedAt) saveProfileUpdatedAt(remote.updatedAt);
      saveProfileRevision(remote.revision);
    },
    // Store setters are created once per store and never change.
    [
      setActiveVehicleId,
      setCalibrationHistory,
      setDrivenSegments,
      setFavorites,
      setHomePlace,
      setOptions,
      setOrigin,
      setProfileDeletions,
      setRecentPlaces,
      setSavedPlans,
      setStationNotes,
      setVehicles,
      setWorkPlace,
    ],
  );

  // 1. Health check + 2. Cloudflare KV Profile Sync hydration + 3. Shared URL route auto-load
  useEffect(() => {
    const controller = new AbortController();

    apiFetch('/api/health', { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            serverTomTomConfigured?: boolean;
            serverEControlConfigured?: boolean;
            serverOcmConfigured?: boolean;
          } | null,
        ) => {
          if (data?.serverTomTomConfigured) setServerTomTomActive(true);
          if (data?.serverEControlConfigured) setServerEControlActive(true);
          if (data?.serverOcmConfigured) setServerOcmActive(true);
        },
      )
      .catch(() => {});

    fetchSyncedProfile({ signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        if (res.status === 'error') {
          setCloudSyncStatus('error');
          setCloudSyncError(res.error);
          if (loadProfileDirty() === true) pendingStartupUploadRef.current = true;
          return;
        }
        const remote = res.profile;
        const dirty = loadProfileDirty();
        if (remote && Array.isArray(remote.vehicles) && remote.vehicles.length > 0) {
          if (dirty === true || (dirty === null && !shouldApplyLegacy(remote))) {
            // Local edits never reached the server: upload them, the server merges
            // them with the remote state and the merged result is applied afterwards.
            pendingStartupUploadRef.current = true;
          } else {
            applyRemoteProfile(remote, !parseSharedRouteFromUrl(window.location.search));
          }
          setCloudSyncError(null);
          setCloudSyncStatus(res.kvEnabled ? 'synced' : 'local');
        } else {
          if (dirty === true) pendingStartupUploadRef.current = true;
          setCloudSyncError(null);
          setCloudSyncStatus(res.kvEnabled ? 'synced' : 'local');
        }
      })
      .finally(() => {
        // Also after a failed GET: the server merges every upload, so edits are not lost.
        syncHydratedRef.current = true;
        if (pendingStartupUploadRef.current && !controller.signal.aborted) {
          pendingStartupUploadRef.current = false;
          void uploadRef.current?.();
        }
      });

    // Check if opened via shared route link (?o=...&d=...)
    const shared = parseSharedRouteFromUrl(window.location.search);
    if (shared) {
      setOrigin(shared.origin);
      setDestination(shared.destination);
      setWaypoints(shared.waypoints);
      const nextOpts: TripOptions = {
        ...loadTripOptions(),
        roundTrip: Boolean(shared.roundTrip),
        startSocPct: shared.startSocPct ?? loadTripOptions().startSocPct,
        bikeRackMounted: shared.bikeRackMounted ?? loadTripOptions().bikeRackMounted,
        departureTimeIso: shared.departureTimeIso ?? loadTripOptions().departureTimeIso,
      };
      setOptions(nextOpts);
      runPlan({
        origin: shared.origin,
        destination: shared.destination,
        waypoints: shared.waypoints,
        options: nextOpts,
      });
    }

    return () => controller.abort();
    // Startup only: health check, first profile hydration and shared-link import run once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const uploadProfileNow = useCallback(async () => {
    const seq = ++uploadSeqRef.current;
    setCloudSyncStatus('saving');
    setCloudSyncError(null);
    const nowIso = new Date().toISOString();
    const baseRevision = loadProfileRevision();
    const payload: SyncedUserProfile = {
      vehicles,
      activeVehicleId,
      options: preferences,
      homePlace,
      workPlace,
      favorites,
      recentPlaces,
      savedPlans,
      calibrationHistory,
      drivenSegments,
      stationNotes,
      deleted: profileDeletions,
      updatedAt: nowIso,
      baseRevision,
    };
    const res = await saveSyncedProfileApi(payload);
    if (seq !== uploadSeqRef.current) return; // Discard stale late response
    if (res.status === 'synced') {
      const mergedOthers = (res.profile.revision ?? 0) > baseRevision + 1;
      if (mergedOthers && unchangedSince(payload)) {
        // Another device wrote in between: take over the merged state (items, deletions).
        applyRemoteProfile(res.profile, false);
      } else {
        saveProfileUpdatedAt(res.savedAt);
        saveProfileRevision(res.profile.revision);
        if (res.profile.deleted) saveProfileDeletions(res.profile.deleted);
      }
      // Edits made while the request was in flight start their own upload and stay dirty.
      if (unchangedSince(payload)) saveProfileDirty(false);
      setCloudSyncError(null);
      setCloudSyncStatus('synced');
    } else if (res.status === 'local_only') {
      setCloudSyncError(null);
      setCloudSyncStatus('local');
    } else {
      setCloudSyncError(res.error);
      setCloudSyncStatus('error');
    }
  }, [
    applyRemoteProfile,
    setCloudSyncError,
    setCloudSyncStatus,
    vehicles,
    activeVehicleId,
    preferences,
    homePlace,
    workPlace,
    favorites,
    recentPlaces,
    savedPlans,
    calibrationHistory,
    drivenSegments,
    stationNotes,
    profileDeletions,
  ]);

  uploadRef.current = uploadProfileNow;

  // Debounced auto-sync of user profile to Cloudflare KV (PC <-> Mobile <-> Android Auto)
  useEffect(() => {
    if (!syncHydratedRef.current) return;
    if (skipNextUploadRef.current) {
      skipNextUploadRef.current = false;
      return;
    }
    saveProfileDirty(true);
    setCloudSyncStatus('pending');
    const timer = setTimeout(() => {
      void uploadProfileNow();
    }, 1200);
    return () => clearTimeout(timer);
  }, [uploadProfileNow, setCloudSyncStatus]);

  return { retryProfileSync: uploadProfileNow };
}

/** True when none of the synced fields changed since `payload` was built. */
function unchangedSince(payload: SyncedUserProfile): boolean {
  const state = getPlannerStore().getState();
  return (
    state.vehicles === payload.vehicles &&
    state.activeVehicleId === payload.activeVehicleId &&
    JSON.stringify(preferencesOf(state.options)) === JSON.stringify(payload.options) &&
    state.homePlace === payload.homePlace &&
    state.workPlace === payload.workPlace &&
    state.favorites === payload.favorites &&
    state.recentPlaces === payload.recentPlaces &&
    state.savedPlans === payload.savedPlans &&
    state.calibrationHistory === payload.calibrationHistory &&
    state.drivenSegments === payload.drivenSegments &&
    state.stationNotes === payload.stationNotes &&
    state.profileDeletions === payload.deleted
  );
}

/** Installs from before the dirty flag: keep the previous timestamp heuristic once. */
function shouldApplyLegacy(remote: SyncedUserProfile): boolean {
  const localUpdatedMs = Date.parse(loadProfileUpdatedAt() || '0') || 0;
  const remoteUpdatedMs = Date.parse(remote.updatedAt || '0') || 0;
  const localHasData = Boolean(
    loadHomePlace() ||
    loadWorkPlace() ||
    loadFavorites().length > 0 ||
    loadCalibrationHistory().length > 0 ||
    loadSavedPlans().length > 0,
  );
  return remoteUpdatedMs >= localUpdatedMs || !localHasData;
}
