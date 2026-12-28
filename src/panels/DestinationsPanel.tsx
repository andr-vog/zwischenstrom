import {
  ArrowLeft,
  ArrowUpDown,
  Briefcase,
  ChevronDown,
  ChevronUp,
  Clock,
  Home,
  Loader2,
  Plus,
  Repeat,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { useRef } from 'react';
import { PlaceInput } from '../components/PlaceInput';
import { StayEditor } from '../components/StayEditor';
import { planningReading } from '../../shared/tracking';
import { TripTimePicker } from '../components/TripTimePicker';
import { isSameCoords } from '../lib/places';
import { useFields } from '../state/planner';
import { useI18n } from '../lib/i18n';
import { type Planner } from '../features/usePlanner';
import { VehicleCard } from './VehicleCard';

export function DestinationsPanel({
  planner,
}: {
  planner: Pick<
    Planner,
    | 'plan'
    | 'setPlan'
    | 'planning'
    | 'cancel'
    | 'stale'
    | 'runPlan'
    | 'handleSwapEndpoints'
    | 'handleStarPlace'
    | 'isFavorite'
    | 'openPlacesView'
    | 'applyPlaceAs'
    | 'localPlaceOptions'
    | 'openOptions'
    | 'activeAvoidCount'
    | 'activeVehicle'
  >;
}) {
  const { t } = useI18n();
  const {
    options,
    setOptions,
    liveSocReading,
    tomtomKey,
    homePlace,
    workPlace,
    favorites,
    recentPlaces,
    origin,
    setOrigin,
    destination,
    setDestination,
    waypoints,
    setWaypoints,
    setCardView,
    focusDestInput,
    setFocusDestInput,
    quickPickTarget,
    setQuickPickTarget,
    setPlaceEditor,
    setLockedChargerIds,
    setExcludedChargerIds,
  } = useFields(
    'options',
    'setOptions',
    'liveSocReading',
    'tomtomKey',
    'homePlace',
    'workPlace',
    'favorites',
    'recentPlaces',
    'origin',
    'setOrigin',
    'destination',
    'setDestination',
    'waypoints',
    'setWaypoints',
    'setCardView',
    'focusDestInput',
    'setFocusDestInput',
    'quickPickTarget',
    'setQuickPickTarget',
    'setPlaceEditor',
    'setLockedChargerIds',
    'setExcludedChargerIds',
  );
  const {
    plan,
    setPlan,
    planning,
    cancel,
    stale,
    runPlan,
    handleSwapEndpoints,
    handleStarPlace,
    isFavorite,
    openPlacesView,
    applyPlaceAs,
    localPlaceOptions,
    openOptions,
    activeAvoidCount,
  } = planner;

  // Stable React keys for waypoint rows, so reordering or removing a stop keeps each
  // input's own typing state. Rebuilt when the list is replaced from outside.
  const waypointKeys = useRef<string[]>([]);
  const keyCounter = useRef(0);
  const newKey = () => `wp-${keyCounter.current++}`;
  if (waypointKeys.current.length !== waypoints.length) {
    waypointKeys.current = waypoints.map(newKey);
  }
  const editWaypoints = (next: typeof waypoints, keys: string[]) => {
    waypointKeys.current = keys;
    setWaypoints(next);
  };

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
          title="Zurück"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h2 className="text-base font-bold text-white">{t('Ziele', 'Destinations')}</h2>
        <button
          type="button"
          onClick={() => openOptions('routing')}
          className="relative flex h-10 w-10 items-center justify-center rounded-full bg-card-hover text-white hover:bg-raised transition cursor-pointer"
          title="Planungsoptionen"
        >
          <SlidersHorizontal className="h-4 w-4" />
          {activeAvoidCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-brand-fill text-[10px] font-extrabold text-on-brand-fill">
              {activeAvoidCount}
            </span>
          )}
        </button>
      </div>

      {/* Grouped Rounded Destinations Container */}
      <div className="divide-y divide-white/8 rounded-[22px] bg-card p-2">
        <div className="flex items-center gap-1.5 py-1">
          <div className="flex-1 min-w-0">
            <PlaceInput
              placeholder={t('Startort oder Favorit...', 'Start or favorite...')}
              dotColor="#6ed684"
              value={origin}
              onChange={(p) => {
                setOrigin(p);
                setLockedChargerIds([]);
                setExcludedChargerIds([]);
              }}
              tomtomApiKey={tomtomKey}
              localPlaces={localPlaceOptions}
              allowGps
            />
          </div>
          <button
            type="button"
            onClick={() => handleStarPlace(origin)}
            disabled={!origin}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition cursor-pointer ${
              isFavorite(origin) ? 'text-amber-400' : 'text-slate-500 hover:text-amber-300'
            }`}
            title={isFavorite(origin) ? 'Aus Favoriten entfernen' : 'Als Favorit speichern'}
          >
            <Star className={`h-4 w-4 ${isFavorite(origin) ? 'fill-amber-400' : ''}`} />
          </button>
        </div>

        {waypoints.map((wp, idx) => (
          <div key={waypointKeys.current[idx]}>
            <div className="flex items-center gap-1.5 py-1">
              {waypoints.length > 1 && (
                <div className="flex flex-col">
                  {[-1, 1].map((delta) => (
                    <button
                      type="button"
                      key={delta}
                      aria-label={
                        delta < 0 ? 'Zwischenstopp nach oben' : 'Zwischenstopp nach unten'
                      }
                      disabled={!(idx + delta in waypoints)}
                      className="flex h-11 w-9 items-center justify-center disabled:opacity-20"
                      onClick={() => {
                        const next = [...waypoints];
                        const keys = [...waypointKeys.current];
                        [next[idx], next[idx + delta]] = [next[idx + delta], next[idx]];
                        [keys[idx], keys[idx + delta]] = [keys[idx + delta], keys[idx]];
                        editWaypoints(next, keys);
                      }}
                    >
                      {delta < 0 ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex-1 min-w-0">
                <PlaceInput
                  placeholder={t(
                    `Zwischenstopp ${idx + 1} oder Favorit...`,
                    `Stop ${idx + 1} or favorite...`,
                  )}
                  dotColor="#a855f7"
                  value={wp}
                  onChange={(p) => {
                    const next = [...waypoints];
                    next[idx] = p;
                    setWaypoints(next);
                  }}
                  tomtomApiKey={tomtomKey}
                  localPlaces={localPlaceOptions}
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  editWaypoints(
                    waypoints.filter((_, i) => i !== idx),
                    waypointKeys.current.filter((_, i) => i !== idx),
                  )
                }
                aria-label={`Zwischenstopp ${idx + 1} entfernen`}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:text-rose-300 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {wp && (
              <StayEditor
                place={wp.label}
                stay={wp.stay}
                // A fast charge and a stay at the same place would count the time twice.
                onChange={(stay) =>
                  setWaypoints(
                    waypoints.map((w, i) =>
                      i === idx ? { ...wp, stay, fastCharge: undefined } : w,
                    ),
                  )
                }
                fastCharge={wp.fastCharge}
                onFastCharge={(fastCharge) =>
                  setWaypoints(
                    waypoints.map((w, i) =>
                      i === idx ? { ...wp, fastCharge, stay: undefined } : w,
                    ),
                  )
                }
              />
            )}
          </div>
        ))}

        <div className="flex items-center gap-1.5 py-1">
          <div className="flex-1 min-w-0">
            <PlaceInput
              placeholder={t(
                'Zielort oder Favorit eingeben...',
                'Enter destination or favorite...',
              )}
              dotColor="#38bdf8"
              value={destination}
              onChange={(p) => {
                setDestination(p);
                setFocusDestInput(false);
                setLockedChargerIds([]);
                setExcludedChargerIds([]);
              }}
              tomtomApiKey={tomtomKey}
              localPlaces={localPlaceOptions}
              autoFocus={focusDestInput}
            />
          </div>
          <button
            type="button"
            onClick={() => handleStarPlace(destination)}
            disabled={!destination}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition cursor-pointer ${
              isFavorite(destination) ? 'text-amber-400' : 'text-slate-500 hover:text-amber-300'
            }`}
            title={isFavorite(destination) ? 'Aus Favoriten entfernen' : 'Als Favorit speichern'}
          >
            <Star className={`h-4 w-4 ${isFavorite(destination) ? 'fill-amber-400' : ''}`} />
          </button>
        </div>
        {options.roundTrip && destination && (
          <StayEditor
            place={destination.label}
            stay={destination.stay}
            onChange={(stay) => setDestination({ ...destination, stay })}
          />
        )}
      </div>

      {/* + Stopp hinzufügen | Hin & Zurück | Route umkehren */}
      <div className="flex items-center justify-between px-1 text-xs font-semibold text-slate-200">
        <button
          type="button"
          disabled={waypoints.length >= 4}
          onClick={() => editWaypoints([...waypoints, null], [...waypointKeys.current, newKey()])}
          className="flex h-9 items-center gap-1.5 rounded-full px-2.5 hover:bg-card disabled:opacity-40 transition cursor-pointer"
        >
          <Plus className="h-4 w-4" /> {t('Stopp hinzufügen', 'Add stop')}
        </button>

        <button
          type="button"
          onClick={() => setOptions({ ...options, roundTrip: !options.roundTrip })}
          className={`flex h-9 items-center gap-1 rounded-full px-2.5 transition cursor-pointer ${
            options.roundTrip ? 'bg-brand-fill/20 text-brand' : 'text-slate-300 hover:bg-card'
          }`}
        >
          <Repeat className="h-3.5 w-3.5" /> {t('Hin & Zurück', 'Round trip')}
        </button>

        <button
          type="button"
          onClick={handleSwapEndpoints}
          className="flex h-9 items-center gap-1.5 rounded-full px-2.5 hover:bg-card transition cursor-pointer"
        >
          <ArrowUpDown className="h-4 w-4" /> {t('Umkehren', 'Swap')}
        </button>
      </div>

      {/* Quick Pick Panel: Zuhause, Arbeit, Favoriten & Letzte Ziele */}
      <div className="rounded-[20px] bg-field p-3 space-y-2.5 border border-white/5">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-full bg-card p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setQuickPickTarget('destination')}
              className={`rounded-full px-2.5 py-1 transition cursor-pointer ${
                quickPickTarget === 'destination'
                  ? 'bg-inverse text-on-inverse'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t('Als Ziel', 'As dest.')}
            </button>
            <button
              type="button"
              onClick={() => setQuickPickTarget('origin')}
              className={`rounded-full px-2.5 py-1 transition cursor-pointer ${
                quickPickTarget === 'origin'
                  ? 'bg-inverse text-on-inverse'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t('Als Start', 'As start')}
            </button>
          </div>

          <button
            type="button"
            onClick={() => openPlacesView('destinations')}
            className="text-[11px] font-semibold text-brand hover:underline cursor-pointer"
          >
            {t('Orte verwalten', 'Manage places')}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Zuhause chip */}
          <button
            type="button"
            onClick={() => {
              if (!homePlace) {
                setPlaceEditor({ mode: 'home', initialPlace: null });
              } else {
                applyPlaceAs(homePlace, quickPickTarget);
              }
            }}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition cursor-pointer ${
              homePlace
                ? 'bg-brand-fill/15 text-brand hover:bg-brand-fill/25'
                : 'bg-card text-slate-300 hover:bg-card-hover'
            }`}
          >
            <Home className="h-3.5 w-3.5" />
            <span>{homePlace ? t('Zuhause', 'Home') : t('+ Zuhause', '+ Home')}</span>
          </button>

          {/* Arbeit chip */}
          <button
            type="button"
            onClick={() => {
              if (!workPlace) {
                setPlaceEditor({ mode: 'work', initialPlace: null });
              } else {
                applyPlaceAs(workPlace, quickPickTarget);
              }
            }}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition cursor-pointer ${
              workPlace
                ? 'bg-sky-400/15 text-sky-300 hover:bg-sky-400/25'
                : 'bg-card text-slate-300 hover:bg-card-hover'
            }`}
          >
            <Briefcase className="h-3.5 w-3.5" />
            <span>{workPlace ? t('Arbeit', 'Work') : t('+ Arbeit', '+ Work')}</span>
          </button>

          {/* Favorite chips */}
          {favorites.map((fav) => (
            <button
              key={fav.id}
              type="button"
              onClick={() => applyPlaceAs(fav, quickPickTarget)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-amber-400/12 px-3 text-xs font-semibold text-amber-200 hover:bg-amber-400/22 transition cursor-pointer"
              title={fav.address || fav.label}
            >
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
              <span className="max-w-[140px] truncate">{fav.label}</span>
            </button>
          ))}

          {/* Recent destinations (deduplicated against Home/Work/Favorites & duplicate labels) */}
          {recentPlaces
            .filter(
              (rp, idx, arr) =>
                !isSameCoords(rp, homePlace) &&
                !isSameCoords(rp, workPlace) &&
                !favorites.some((f) => isSameCoords(f, rp)) &&
                arr.findIndex(
                  (o) =>
                    o.label.split('(')[0].trim().toLowerCase() ===
                    rp.label.split('(')[0].trim().toLowerCase(),
                ) === idx,
            )
            .slice(0, 4)
            .map((rp) => {
              const shortLabel = rp.label.split('(')[0].trim() || rp.label;
              return (
                <button
                  key={rp.id}
                  type="button"
                  onClick={() => applyPlaceAs(rp, quickPickTarget)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-card px-3 text-xs font-medium text-slate-200 hover:bg-card-hover transition cursor-pointer"
                  title={rp.address || shortLabel}
                >
                  <Clock className="h-3 w-3 text-slate-400" />
                  <span className="max-w-[140px] truncate">{shortLabel}</span>
                </button>
              );
            })}
        </div>
      </div>

      <TripTimePicker
        value={options}
        liveSocPct={planningReading(liveSocReading, Date.now())?.socPct}
        onChange={(time) => setOptions({ ...options, ...time })}
      />

      {/* Quick Goal (fastest or scenic) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="inline-flex rounded-full bg-card p-0.5 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => setOptions({ ...options, routeOptimizationGoal: 'fastest' })}
            className={`rounded-full px-3 py-1 transition cursor-pointer ${
              (options.routeOptimizationGoal ?? 'fastest') === 'fastest'
                ? 'bg-inverse text-on-inverse'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {t('Schnellste', 'Fastest')}
          </button>
          <button
            type="button"
            onClick={() => setOptions({ ...options, routeOptimizationGoal: 'scenic' })}
            className={`rounded-full px-3 py-1 transition cursor-pointer ${
              options.routeOptimizationGoal === 'scenic'
                ? 'bg-sky-400 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {t('Landschaft', 'Scenic')}
          </button>
        </div>
      </div>

      {/* Signature Vehicle Card */}
      <VehicleCard planner={planner} />

      {/* Opaque Sticky Footer Bar — prevents CTA button from bleeding over VehicleCard */}
      <div className="sticky -bottom-4 -mx-4 mt-1 z-10 border-t border-white/10 bg-surface/96 px-4 pb-4 pt-3 backdrop-blur-xl">
        <button
          type="button"
          disabled={planning || !origin || !destination || waypoints.includes(null)}
          onClick={() => runPlan()}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-inverse px-5 text-sm font-bold text-on-inverse shadow-md hover:bg-inverse-hover disabled:bg-raised disabled:text-slate-400 disabled:shadow-none disabled:cursor-not-allowed transition cursor-pointer"
        >
          {planning ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('Berechne Route...', 'Calculating route...')}
            </>
          ) : (
            t('Planen', 'Plan route')
          )}
        </button>
      </div>
    </>
  );
}
