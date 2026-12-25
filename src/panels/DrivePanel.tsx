import { buildActiveCarRoute } from '../../shared/activeRoute';
import { itinerary } from '../../shared/journey';
import { LiveDriveOverlay } from '../components/LiveDriveOverlay';
import { sendActiveRouteApi } from '../lib/apiClient';
import { useFields } from '../state/planner';
import { useWakeLock } from '../lib/useWakeLock';
import { endTripLog, takeTripSegments } from '../lib/tripRecorder';
import { intervalModel, mergeSegments } from '../../shared/segmentModel';
import { saveDrivenSegments } from '../lib/storage';
import { type Planner } from '../features/usePlanner';

export function DrivePanel({
  planner,
}: {
  planner: Pick<
    Planner,
    'plan' | 'planning' | 'cancel' | 'runPlan' | 'handleFetchLiveSoc' | 'activeVehicle'
  >;
}) {
  // The panel is mounted only in drive mode: keep the screen on for navigation.
  useWakeLock(true);
  const {
    options,
    setOptions,
    tomtomKey,
    liveSocConfig,
    setLiveGpsPos,
    setOrigin,
    setDestination,
    setWaypoints,
    setCardView,
    setReviewTrip,
    lockedChargerIds,
    setLockedChargerIds,
    excludedChargerIds,
    setExcludedChargerIds,
    liveSocReading,
    drivenSegments,
    setDrivenSegments,
  } = useFields(
    'options',
    'setOptions',
    'tomtomKey',
    'liveSocConfig',
    'setLiveGpsPos',
    'setOrigin',
    'setDestination',
    'setWaypoints',
    'setCardView',
    'setReviewTrip',
    'lockedChargerIds',
    'setLockedChargerIds',
    'excludedChargerIds',
    'setExcludedChargerIds',
    'liveSocReading',
    'drivenSegments',
    'setDrivenSegments',
  );
  const { plan, planning, cancel, runPlan, handleFetchLiveSoc, activeVehicle } = planner;
  if (!plan) return null;
  return (
    <LiveDriveOverlay
      plan={plan}
      tomtomKey={tomtomKey}
      liveSocReading={liveSocReading}
      connected={liveSocConfig.provider !== 'none'}
      pending={planning}
      onRefreshLiveSoc={handleFetchLiveSoc}
      vehicle={{
        vehicleId: activeVehicle.id,
        capacityKwh: activeVehicle.batteryUsableKwh,
        bikeRackMounted: options.bikeRackMounted,
      }}
      vehicleProfile={activeVehicle}
      tripOptions={options}
      model={(prev, next) => intervalModel(prev, next, plan, activeVehicle, options)}
      onGpsUpdate={setLiveGpsPos}
      onReplanFromHere={(pos, currentSocPct, km, swap) => {
        const nextOrigin = { label: 'Aktuelle Position', lat: pos.lat, lng: pos.lng };
        const nextOpts = {
          ...options,
          roundTrip: false,
          departureTimeIso: undefined,
          arrivalTimeIso: undefined,
          startSocPct: currentSocPct,
          liveBatteryTempC:
            typeof liveSocReading?.batteryTempC === 'number'
              ? liveSocReading.batteryTempC
              : options.liveBatteryTempC,
        };
        const end = plan.roundTrip ? plan.origin : plan.destination;
        const remaining = itinerary(plan)
          .filter((v) => v.stopIndex < 0 && v.km > km)
          .map((v) => v.place);
        const locked = lockedChargerIds.filter(
          (id) =>
            id !== swap?.[0] &&
            plan.chargingStops.some((s) => s.station.id === id && s.distanceFromStartKm > km),
        );
        const excluded = excludedChargerIds.filter((id) => id !== swap?.[1]);
        if (swap) {
          if (!locked.includes(swap[1])) locked.push(swap[1]);
          if (!excluded.includes(swap[0])) excluded.push(swap[0]);
        }
        setExcludedChargerIds(excluded);
        setOrigin(nextOrigin);
        setDestination(end);
        setOptions(nextOpts);
        setWaypoints(remaining);
        setLockedChargerIds(locked);
        void runPlan({
          origin: nextOrigin,
          destination: end,
          waypoints: remaining,
          options: nextOpts,
          locked,
          excluded,
          stayInDrive: true,
        }).then((updated) => {
          if (updated) {
            void sendActiveRouteApi(buildActiveCarRoute(updated, nextOpts));
          }
        });
      }}
      onClose={() => {
        endTripLog();
        const segments = takeTripSegments();
        if (segments.length) {
          const next = mergeSegments(drivenSegments, segments);
          setDrivenSegments(next);
          saveDrivenSegments(next);
        }
        cancel();
        setReviewTrip(true);
        setLiveGpsPos(null);
        setCardView('result');
      }}
    />
  );
}
