import { useEffect, useState } from 'react';
import { ArrowLeft, Heart, Trash2 } from 'lucide-react';
import { recordProfileDeletion, saveActiveVehicleId, saveSavedPlans } from '../lib/storage';
import { futureDepartureOrUndefined } from '../lib/tripOptions';
import { useI18n } from '../lib/i18n';
import { useFields } from '../state/planner';
import { type Planner } from '../features/usePlanner';

export function SavedPanel({
  planner,
}: {
  planner: Pick<Planner, 'activeVehicle' | 'plan' | 'setPlan' | 'cancel' | 'stale' | 'runPlan'>;
}) {
  const { t } = useI18n();
  // Deleting needs a second tap on the same button within a few seconds.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = setTimeout(() => setConfirmDeleteId(null), 4000);
    return () => clearTimeout(timer);
  }, [confirmDeleteId]);
  const {
    vehicles,
    setActiveVehicleId,
    options,
    setOptions,
    savedPlans,
    setSavedPlans,
    setProfileDeletions,
    setOrigin,
    setDestination,
    setWaypoints,
    setCardView,
    setLockedChargerIds,
    setExcludedChargerIds,
  } = useFields(
    'vehicles',
    'setActiveVehicleId',
    'options',
    'setOptions',
    'savedPlans',
    'setSavedPlans',
    'setProfileDeletions',
    'setOrigin',
    'setDestination',
    'setWaypoints',
    'setCardView',
    'setLockedChargerIds',
    'setExcludedChargerIds',
  );
  const { activeVehicle, plan, setPlan, cancel, stale, runPlan } = planner;

  return (
    <>
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            cancel();
            if (stale) setPlan(null);
            setCardView(plan && !stale ? 'result' : 'home');
          }}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-card-hover text-white hover:bg-raised transition cursor-pointer"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h2 className="text-base font-bold text-white">
          {t('Gespeicherte Routen', 'Saved routes')}
        </h2>
        <div className="w-10" />
      </div>

      {savedPlans.length === 0 ? (
        <div className="rounded-2xl bg-card p-6 text-center text-xs text-slate-400 space-y-2">
          <Heart className="mx-auto h-6 w-6 text-slate-500" />
          <p>
            {t(
              'Noch keine Routen gespeichert. Plane eine Strecke und tippe oben rechts auf das Herz-Symbol, um sie hier abzulegen!',
              'No saved routes yet. Plan a trip and tap the heart icon in the top bar to save it here.',
            )}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-white/8 rounded-2xl bg-card px-3">
          {savedPlans.map((sp) => (
            <div key={sp.id} className="flex items-center justify-between gap-2 py-3">
              <button
                type="button"
                onClick={() => {
                  setOrigin(sp.origin);
                  setDestination(sp.destination);
                  setWaypoints(sp.waypoints ?? []);
                  // A saved route brings its route and round-trip flag; the user's current
                  // preferences (networks, reserves, speed) stay as they are.
                  const nextOpts = {
                    ...options,
                    roundTrip: sp.roundTrip,
                    departureTimeIso: futureDepartureOrUndefined(sp.options?.departureTimeIso),
                    arrivalTimeIso: futureDepartureOrUndefined(sp.options?.arrivalTimeIso),
                    chargeTargets: sp.options?.chargeTargets,
                  };
                  const vehicle = vehicles.find((v) => v.id === sp.vehicleId) ?? activeVehicle;
                  setActiveVehicleId(vehicle.id);
                  saveActiveVehicleId(vehicle.id);
                  setLockedChargerIds(sp.locked ?? []);
                  setExcludedChargerIds(sp.excluded ?? []);
                  setOptions(nextOpts);
                  runPlan({
                    vehicle,
                    locked: sp.locked ?? [],
                    excluded: sp.excluded ?? [],
                    origin: sp.origin,
                    destination: sp.destination,
                    waypoints: sp.waypoints ?? [],
                    options: nextOpts,
                  });
                }}
                className="min-w-0 flex-1 text-left hover:text-brand transition cursor-pointer"
              >
                <div className="truncate text-sm font-semibold text-white">{sp.name}</div>
                <div className="text-[11px] text-slate-400">
                  {sp.waypoints.length > 0
                    ? `${sp.waypoints.length} ${t('Zwischenstopp(s)', 'stop(s)')} • `
                    : ''}
                  {t('Tippen zum Laden', 'Tap to load')}
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirmDeleteId !== sp.id) {
                    setConfirmDeleteId(sp.id);
                    return;
                  }
                  setConfirmDeleteId(null);
                  const next = savedPlans.filter((item) => item.id !== sp.id);
                  setSavedPlans(next);
                  saveSavedPlans(next);
                  setProfileDeletions((prev) => recordProfileDeletion(prev, 'savedPlans', sp.id));
                }}
                aria-label={
                  confirmDeleteId === sp.id
                    ? `„${sp.name}“ endgültig löschen`
                    : `„${sp.name}“ löschen`
                }
                className={`flex h-11 min-w-11 items-center justify-center gap-1 rounded-full px-2 text-xs font-semibold cursor-pointer ${
                  confirmDeleteId === sp.id
                    ? 'bg-rose-500/20 text-rose-200'
                    : 'text-slate-400 hover:bg-rose-500/15 hover:text-rose-300'
                }`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {confirmDeleteId === sp.id && <span>{t('Löschen?', 'Delete?')}</span>}
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
