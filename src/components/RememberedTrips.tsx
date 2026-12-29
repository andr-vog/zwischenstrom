import { ChevronRight, History, Route } from 'lucide-react';
import { useState } from 'react';
import { locateDevice } from '../lib/devicePosition';
import { isDevicePosition, loadLastPlanned, type Journey } from '../lib/draft';
import { useI18n } from '../lib/i18n';
import { isSameCoords } from '../lib/places';
import { useFields } from '../state/planner';
import type { Planner } from '../features/usePlanner';

const short = (label: string) => label.split(',')[0];

/** The current input and the last planned route, one tap away from the start card. */
export function RememberedTrips({ runPlan }: Pick<Planner, 'runPlan'>) {
  const { t } = useI18n();
  const {
    options,
    setOptions,
    origin,
    setOrigin,
    destination,
    setDestination,
    waypoints,
    setWaypoints,
    setCardView,
    setLockedChargerIds,
    setExcludedChargerIds,
  } = useFields(
    'options',
    'setOptions',
    'origin',
    'setOrigin',
    'destination',
    'setDestination',
    'waypoints',
    'setWaypoints',
    'setCardView',
    'setLockedChargerIds',
    'setExcludedChargerIds',
  );
  const [last] = useState(loadLastPlanned);

  const sameAsCurrent =
    last &&
    isSameCoords(last.destination, destination) &&
    (isDevicePosition(last.origin)
      ? !origin || isDevicePosition(origin)
      : isSameCoords(last.origin, origin)) &&
    last.roundTrip === Boolean(options.roundTrip) &&
    last.waypoints.length === waypoints.length &&
    last.waypoints.every((w, i) => w === waypoints[i] || isSameCoords(w, waypoints[i]));

  const planAgain = async (trip: Journey) => {
    // "My location" means where the car is now, not where it was back then.
    const start = isDevicePosition(trip.origin) ? await locateDevice() : trip.origin;
    const nextOptions = { ...options, roundTrip: trip.roundTrip };
    setOrigin(start);
    setDestination(trip.destination);
    setWaypoints(trip.waypoints);
    setOptions(nextOptions);
    setLockedChargerIds([]);
    setExcludedChargerIds([]);
    if (!start) return setCardView('destinations');
    await runPlan({
      origin: start,
      destination: trip.destination,
      waypoints: trip.waypoints,
      options: nextOptions,
      locked: [],
      excluded: [],
    });
  };

  const row = (title: string, trip: Journey, Icon: typeof Route, open: () => void) => (
    <button
      type="button"
      onClick={open}
      className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-card-hover transition cursor-pointer"
    >
      <Icon className="h-4 w-4 shrink-0 text-brand" />
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] text-slate-400">{title}</span>
        <span className="block truncate text-xs font-semibold text-white">
          {trip.origin ? short(trip.origin.label) : t('Start offen', 'No start yet')}{' '}
          {trip.roundTrip ? '↔' : '→'} {trip.destination ? short(trip.destination.label) : ''}
        </span>
      </span>
      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
    </button>
  );

  const current = destination
    ? { origin, destination, waypoints, roundTrip: Boolean(options.roundTrip) }
    : null;
  if (!current && !last) return null;
  return (
    <div className="divide-y divide-white/5 overflow-hidden rounded-[20px] border border-white/5 bg-card">
      {current &&
        row(t('Aktuelle Planung', 'Current planning'), current, Route, () =>
          setCardView('destinations'),
        )}
      {last &&
        !sameAsCurrent &&
        row(t('Zuletzt geplant', 'Last planned'), last, History, () => void planAgain(last))}
    </div>
  );
}
