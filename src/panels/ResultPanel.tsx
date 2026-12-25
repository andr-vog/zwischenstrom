import { bandCalibration, matchingHistory, planningVehicle } from '../../shared/calibration';
import { ChevronLeft, Heart, Home, Loader2, SlidersHorizontal } from 'lucide-react';
import { TripSummary } from '../components/TripSummary';
import { useFields } from '../state/planner';
import { type Planner } from '../features/usePlanner';

export function ResultPanel({
  planner,
}: {
  planner: Pick<
    Planner,
    | 'activeVehicle'
    | 'plan'
    | 'planning'
    | 'adjustment'
    | 'cancel'
    | 'error'
    | 'stale'
    | 'status'
    | 'runPlan'
    | 'handleExcludeCharger'
    | 'handleSwapCharger'
    | 'handleSetChargeTarget'
    | 'handleSelectAlternative'
    | 'isCurrentPlanSaved'
    | 'toggleSaveCurrentPlan'
    | 'handleApplyCalibration'
    | 'handleSaveStationNote'
    | 'openOptions'
    | 'activeAvoidCount'
  >;
}) {
  const {
    options,
    setOptions,
    tomtomKey,
    econtrolKey,
    calibrationHistory,
    drivenSegments,
    stationNotes,
    setCardView,
    setFocusDestInput,
    reviewTrip,
    setReviewTrip,
    setPanelOpen,
    liveSocReading,
    homePlace,
    workPlace,
    favorites,
    recentPlaces,
  } = useFields(
    'options',
    'setOptions',
    'tomtomKey',
    'econtrolKey',
    'calibrationHistory',
    'drivenSegments',
    'stationNotes',
    'setCardView',
    'setFocusDestInput',
    'reviewTrip',
    'setReviewTrip',
    'setPanelOpen',
    'liveSocReading',
    'homePlace',
    'workPlace',
    'favorites',
    'recentPlaces',
  );
  const {
    activeVehicle,
    plan,
    planning,
    adjustment,
    cancel,
    error,
    stale,
    status,
    runPlan,
    handleExcludeCharger,
    handleSwapCharger,
    handleSetChargeTarget,
    handleSelectAlternative,
    isCurrentPlanSaved,
    toggleSaveCurrentPlan,
    handleApplyCalibration,
    handleSaveStationNote,
    openOptions,
    activeAvoidCount,
  } = planner;
  if (!plan) return null;
  const learning = planningVehicle(
    calibrationHistory,
    drivenSegments,
    activeVehicle,
    options.bikeRackMounted,
  );
  const tripCalibration = {
    ...bandCalibration(
      plan,
      calibrationHistory,
      activeVehicle,
      options.bikeRackMounted,
      learning.vehicle,
    ),
    learned: learning.fit,
  };
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label="Zur Startseite"
          className="grid size-10 shrink-0 place-items-center rounded-full bg-card"
          onClick={() => {
            cancel();
            setReviewTrip(false);
            setCardView('home');
          }}
        >
          <Home size={18} />
        </button>
        <button
          type="button"
          onClick={() => {
            setFocusDestInput(false);
            setCardView('destinations');
          }}
          className="min-w-0 flex-1 truncate rounded-full bg-card px-3.5 py-2 text-center text-xs font-bold text-white hover:bg-card-hover transition cursor-pointer"
          title="Start/Ziel ändern"
        >
          {plan.origin.label.split(',')[0]} {plan.roundTrip ? '↔' : '→'}{' '}
          {plan.destination.label.split(',')[0]}
        </button>

        <button
          type="button"
          disabled={planning || stale || Boolean(error)}
          onClick={toggleSaveCurrentPlan}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition cursor-pointer ${
            isCurrentPlanSaved
              ? 'bg-rose-500/20 text-rose-400'
              : 'bg-card-hover text-slate-200 hover:bg-raised'
          }`}
          title={isCurrentPlanSaved ? 'Aus Gespeicherten entfernen' : 'Route speichern'}
          aria-label="Route als Favorit speichern"
        >
          <Heart
            aria-hidden="true"
            className={`h-4 w-4 ${isCurrentPlanSaved ? 'fill-rose-400' : ''}`}
          />
        </button>

        <button
          type="button"
          onClick={() => openOptions('routing')}
          className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-card-hover text-white hover:bg-raised transition cursor-pointer"
          title="Routing- & Ladeoptionen anpassen"
        >
          <SlidersHorizontal className="h-4 w-4" />
          {activeAvoidCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-brand-fill text-[10px] font-extrabold text-on-brand-fill">
              {activeAvoidCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setPanelOpen(false)}
          className="hidden lg:flex h-9 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-card hover:text-white cursor-pointer"
          title="Seitenleiste einklappen"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      </div>

      {planning && (
        <div className="flex items-center justify-center gap-2 rounded-2xl bg-card py-2.5 text-xs font-semibold text-brand">
          <Loader2 className="h-4 w-4 animate-spin" />
          Aktualisiere Route, Wetter &amp; Ladestopps...
        </div>
      )}

      <TripSummary
        status={status}
        outdated={stale || planning || Boolean(error)}
        onAdjust={() => openOptions('charging')}
        onRetry={() => runPlan()}
        plan={plan}
        minChargerSoc={options.minChargerArrivalSocPct}
        currentCalibrationPct={adjustment}
        calibration={tripCalibration}
        capacity={activeVehicle.batteryUsableKwh}
        reviewTrip={reviewTrip}
        destinationReserve={options.minDestinationSocPct}
        calibrationHistory={matchingHistory(
          calibrationHistory,
          activeVehicle,
          options.bikeRackMounted,
        )}
        stationNotes={stationNotes}
        reading={liveSocReading}
        bikeRackMounted={options.bikeRackMounted}
        departureTimeIso={options.departureTimeIso}
        tomtomKey={tomtomKey}
        econtrolKey={econtrolKey}
        onSwapCharger={handleSwapCharger}
        onExcludeCharger={handleExcludeCharger}
        knownPlaces={[homePlace, workPlace, ...favorites, ...recentPlaces].filter(
          (p) => p !== null,
        )}
        chargeTargets={options.chargeTargets}
        standardChargeTarget={options.standardChargeTargetSocPct}
        onSetDestinationReserve={(minDestinationSocPct) =>
          setOptions({ ...options, minDestinationSocPct })
        }
        onSetChargeTarget={handleSetChargeTarget}
        onSelectAlternative={handleSelectAlternative}
        onStartLiveDrive={() => {
          if (stale || planning || error) return;
          setReviewTrip(false);
          setCardView('drive');
        }}
        onSaveStationNote={handleSaveStationNote}
        onApplyCalibration={handleApplyCalibration}
      />
    </>
  );
}
