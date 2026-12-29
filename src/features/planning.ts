import { useRoutePlanner } from '../lib/useRoutePlanner';
import { routeStatus } from '../../shared/journey';
import { buildEffectivePlanRequest, selectRoute } from '../lib/planning';
import { useSheet } from '../lib/useSheet';
import { useEffect, useRef, useState } from 'react';
import { clearTripSession, loadTripSession, saveTripSession } from '../lib/tripSession';
import type { TripOptions, VehicleProfile } from '../../shared/types';
import { DEFAULT_VEHICLES } from '../../shared/vehicles';
import { pushRecentPlace } from '../lib/storage';
import { isDevicePosition, saveDraft, saveLastPlanned } from '../lib/draft';
import { locateDevice } from '../lib/devicePosition';
import { type SelectedPlace, isSameCoords } from '../lib/places';
import { getPlannerStore, useFields } from '../state/planner';

export function usePlanning(sheet: ReturnType<typeof useSheet>) {
  const {
    vehicles,
    activeVehicleId,
    options,
    setOptions,
    tomtomKey,
    econtrolKey,
    homePlace,
    workPlace,
    favorites,
    setRecentPlaces,
    calibrationHistory,
    drivenSegments,
    stationNotes,
    origin,
    setOrigin,
    destination,
    setDestination,
    waypoints,
    setWaypoints,
    cardView,
    setCardView,
    setReviewTrip,
    lockedChargerIds,
    setLockedChargerIds,
    excludedChargerIds,
    setExcludedChargerIds,
    showVehicleModal,
    showSettingsModal,
    showPlanOptionsModal,
    setPanelOpen,
  } = useFields(
    'vehicles',
    'activeVehicleId',
    'options',
    'setOptions',
    'tomtomKey',
    'econtrolKey',
    'homePlace',
    'workPlace',
    'favorites',
    'setRecentPlaces',
    'calibrationHistory',
    'drivenSegments',
    'stationNotes',
    'origin',
    'setOrigin',
    'destination',
    'setDestination',
    'waypoints',
    'setWaypoints',
    'cardView',
    'setCardView',
    'setReviewTrip',
    'lockedChargerIds',
    'setLockedChargerIds',
    'excludedChargerIds',
    'setExcludedChargerIds',
    'showVehicleModal',
    'showSettingsModal',
    'showPlanOptionsModal',
    'setPanelOpen',
  );
  // Restore an interrupted trip once (reload, PWA killed, service-worker update).
  const [restored] = useState(loadTripSession);
  const { plan, setPlan, planning, plannedInputs, adjustment, error, setError, cancel, calculate } =
    useRoutePlanner(restored);
  useEffect(() => {
    if (!restored) return;
    setOrigin(restored.origin);
    setDestination(restored.destination);
    setWaypoints(restored.waypoints);
    if (restored.cardView === 'result' || restored.cardView === 'drive') {
      setCardView(restored.cardView);
      setPanelOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once with the restored session
  }, []);
  // Without a remembered start the trip begins where the device is. That position is
  // read again whenever the app comes back to the front.
  useEffect(() => {
    let active = true;
    const locate = async () => {
      const { origin: before, cardView: view } = getPlannerStore().getState();
      if (document.visibilityState !== 'visible' || view === 'result' || view === 'drive') return;
      if (before && !isDevicePosition(before)) return;
      const here = await locateDevice();
      // Not if the driver has chosen something else in the meantime.
      if (active && here && getPlannerStore().getState().origin === before) setOrigin(here);
    };
    void locate();
    document.addEventListener('visibilitychange', locate);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', locate);
    };
  }, [setOrigin]);
  useEffect(() => {
    saveDraft({ origin, destination, waypoints, roundTrip: Boolean(options.roundTrip) });
  }, [origin, destination, waypoints, options.roundTrip]);
  useEffect(() => {
    // Only an open result or a running drive is worth restoring.
    if (!plan || (cardView !== 'result' && cardView !== 'drive')) {
      clearTripSession();
      return;
    }
    saveTripSession({ plan, plannedInputs, adjustment, origin, destination, waypoints, cardView });
  }, [plan, plannedInputs, adjustment, origin, destination, waypoints, cardView]);
  const activeVehicle =
    vehicles.find((v) => v.id === activeVehicleId) ?? vehicles[0] ?? DEFAULT_VEHICLES[0];
  const handleSelectAlternative = (altId: string, showDetails = true) => {
    setPlan((current) => (current ? { ...selectRoute(current, altId), driverChosen: true } : null));
    if (!showDetails) return;
    sheet.setLevel(2);
    sheet.body.current?.scrollTo(0, 0);
  };

  const currentPlan = buildEffectivePlanRequest({
    origin,
    destination,
    waypoints,
    vehicle: activeVehicle,
    options,
    calibrationHistory,
    drivenSegments,
    stationNotes,
    lockedChargerIds,
    excludedChargerIds,
    tomtomKey,
    econtrolKey,
  });
  const currentInputs = currentPlan.fingerprint;
  const stale = currentInputs !== plannedInputs;
  const status: ReturnType<typeof routeStatus> = plan
    ? routeStatus(plan, options, lockedChargerIds)
    : 'incomplete';

  const runPlan = async (overrides?: {
    origin?: SelectedPlace | null;
    destination?: SelectedPlace | null;
    waypoints?: Array<SelectedPlace | null>;
    options?: TripOptions;
    vehicle?: VehicleProfile;
    locked?: string[];
    excluded?: string[];
    stayInDrive?: boolean;
  }) => {
    const useOrigin = overrides?.origin !== undefined ? overrides.origin : origin;
    const useDest = overrides?.destination !== undefined ? overrides.destination : destination;
    const rawWaypoints = overrides?.waypoints ?? waypoints;
    const useOptions = overrides?.options ?? options;
    const useLocked = overrides?.locked ?? lockedChargerIds;
    const useExcluded = overrides?.excluded ?? excludedChargerIds;
    const vehicle = overrides?.vehicle ?? activeVehicle;

    const { payload, fingerprint } = buildEffectivePlanRequest({
      origin: useOrigin,
      destination: useDest,
      waypoints: rawWaypoints,
      vehicle,
      options: useOptions,
      calibrationHistory,
      drivenSegments,
      stationNotes,
      lockedChargerIds: useLocked,
      excludedChargerIds: useExcluded,
      tomtomKey,
      econtrolKey,
    });

    if (!payload || !useOrigin || !useDest) {
      setError('Bitte wähle Start, Ziel und alle Zwischenstopps aus der Vorschlagsliste aus.');
      return;
    }

    setPanelOpen(true);
    const result = await calculate(payload, fingerprint);
    if (result === undefined) return undefined;
    if (overrides?.stayInDrive) {
      return result;
    }
    sheet.setLevel(2);
    sheet.body.current?.scrollTo(0, 0);
    if (result) {
      setReviewTrip(false);
      saveLastPlanned({
        origin: useOrigin,
        destination: useDest,
        waypoints: rawWaypoints,
        roundTrip: Boolean(useOptions.roundTrip),
      });
      const matchedKnown =
        (homePlace && isSameCoords(homePlace, useDest) ? homePlace : null) ??
        (workPlace && isSameCoords(workPlace, useDest) ? workPlace : null) ??
        favorites.find((f) => isSameCoords(f, useDest)) ??
        null;
      setRecentPlaces((prev) =>
        pushRecentPlace(prev, {
          label: matchedKnown ? matchedKnown.label : useDest.label,
          address: matchedKnown?.address ?? useDest.label,
          lat: useDest.lat,
          lng: useDest.lng,
        }),
      );
      setCardView('result');
      setPanelOpen(true);
    }
  };

  // The auto-replan timer must call the runPlan of the latest render, not the one captured
  // when the timer was scheduled.
  const runPlanRef = useRef(runPlan);
  runPlanRef.current = runPlan;

  useEffect(() => {
    if (
      cardView !== 'result' ||
      !stale ||
      planning ||
      error ||
      !origin ||
      !destination ||
      showVehicleModal ||
      showSettingsModal ||
      showPlanOptionsModal
    )
      return;
    const timer = setTimeout(() => runPlanRef.current(), 650);
    return () => clearTimeout(timer);
  }, [
    currentInputs,
    cardView,
    stale,
    planning,
    error,
    showVehicleModal,
    showSettingsModal,
    showPlanOptionsModal,
    origin,
    destination,
  ]);

  const handleSwapEndpoints = () => {
    setOrigin(destination);
    setDestination(origin);
    setWaypoints([...waypoints].reverse());
    setLockedChargerIds([]);
    setExcludedChargerIds([]);
  };

  const handleExcludeCharger = (chargerId: string) => {
    const nextExcluded = [...excludedChargerIds, chargerId];
    const nextLocked = lockedChargerIds.filter((id) => id !== chargerId);
    setExcludedChargerIds(nextExcluded);
    setLockedChargerIds(nextLocked);
    runPlan({ locked: nextLocked, excluded: nextExcluded });
  };

  const handleLockCharger = (chargerId: string) => {
    const nextLocked = Array.from(new Set([...lockedChargerIds, chargerId]));
    const nextExcluded = excludedChargerIds.filter((id) => id !== chargerId);
    setLockedChargerIds(nextLocked);
    setExcludedChargerIds(nextExcluded);
    runPlan({ locked: nextLocked, excluded: nextExcluded });
  };

  const handleSwapCharger = (oldId: string, newId: string) => {
    const nextExcluded = Array.from(new Set([...excludedChargerIds, oldId])).filter(
      (id) => id !== newId,
    );
    const nextLocked = Array.from(
      new Set([...lockedChargerIds.filter((id) => id !== oldId), newId]),
    );
    setExcludedChargerIds(nextExcluded);
    setLockedChargerIds(nextLocked);
    runPlan({ locked: nextLocked, excluded: nextExcluded });
  };

  /** Fixes a stop with a charge level; null hands stop and level back to the planner. */
  const handleSetChargeTarget = (chargerId: string, targetSocPct: number | null) => {
    const { [chargerId]: _previous, ...others } = options.chargeTargets ?? {};
    const nextOptions = {
      ...options,
      chargeTargets: targetSocPct === null ? others : { ...others, [chargerId]: targetSocPct },
    };
    const nextLocked =
      targetSocPct === null
        ? lockedChargerIds.filter((id) => id !== chargerId)
        : Array.from(new Set([...lockedChargerIds, chargerId]));
    setOptions(nextOptions);
    setLockedChargerIds(nextLocked);
    runPlan({ locked: nextLocked, options: nextOptions });
  };

  return {
    activeVehicle,
    plan,
    setPlan,
    planning,
    adjustment,
    cancel,
    error,
    setError,
    stale,
    status,
    runPlan,
    handleSwapEndpoints,
    handleExcludeCharger,
    handleLockCharger,
    handleSwapCharger,
    handleSetChargeTarget,
    handleSelectAlternative,
  } as const;
}
