import { CalendarClock } from 'lucide-react';
import { isLaterDeparture, type TripStart, withTripTime } from '../../shared/tracking';
import { useI18n } from '../lib/i18n';
import { PillSlider } from './Controls';

type TripTime = Omit<TripStart, 'startSocPct'>;

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The next full hour that is at least `minutes` away. */
function nextFullHour(minutes: number): string {
  const d = new Date(Date.now() + minutes * 60_000);
  d.setHours(d.getHours() + 1, 0, 0, 0);
  return d.toISOString();
}

/** Drive now, at a chosen time, or so that the destination is reached in time. */
export function TripTimePicker({
  value,
  liveSocPct,
  onChange,
}: {
  value: TripStart;
  /** What the car reports, if the reading is recent enough to plan with. */
  liveSocPct?: number;
  onChange: (next: TripStart) => void;
}) {
  const { t } = useI18n();
  const mode = value.arrivalTimeIso ? 'arrival' : value.departureTimeIso ? 'departure' : 'now';
  const time = value.arrivalTimeIso ?? value.departureTimeIso;
  const timeFor = (kind: 'departure' | 'arrival', iso: string): TripTime => ({
    departureTimeIso: kind === 'departure' ? iso : undefined,
    arrivalTimeIso: kind === 'arrival' ? iso : undefined,
  });
  const changeTime = (next: TripTime) =>
    onChange(withTripTime(value, next, liveSocPct, Date.now()));
  const setLevel = (startSocPct: number) =>
    onChange({
      departureTimeIso: value.departureTimeIso,
      arrivalTimeIso: value.arrivalTimeIso,
      startSocPct,
    });
  const levelLabel = t('Ladestand bei Abfahrt', 'Charge level at departure');
  const modes = [
    {
      id: 'now',
      label: t('Jetzt', 'Now'),
      next: () => ({ departureTimeIso: undefined, arrivalTimeIso: undefined }),
    },
    {
      id: 'departure',
      label: t('Abfahrt um', 'Depart at'),
      next: () => timeFor('departure', time ?? nextFullHour(0)),
    },
    {
      id: 'arrival',
      label: t('Ankunft bis', 'Arrive by'),
      next: () => timeFor('arrival', time ?? nextFullHour(180)),
    },
  ] as const;

  return (
    <div className="space-y-2 rounded-2xl bg-card p-2.5 text-xs">
      <div className="flex items-center gap-2">
        <CalendarClock aria-hidden="true" className="ml-1 h-4 w-4 shrink-0 text-sky-400" />
        <div className="grid flex-1 grid-cols-3 rounded-full bg-raised p-0.5">
          {modes.map(({ id, label, next }) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              onClick={() => changeTime(next())}
              className="h-9 rounded-full font-semibold text-slate-300 transition cursor-pointer hover:text-white aria-pressed:bg-inverse aria-pressed:text-on-inverse"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {mode !== 'now' && (
        <input
          type="datetime-local"
          aria-label={
            mode === 'arrival'
              ? t('Späteste Ankunft am Ziel', 'Latest arrival at the destination')
              : t('Abfahrtszeit', 'Departure time')
          }
          value={toDatetimeLocalValue(time)}
          onChange={(e) => {
            const at = new Date(e.target.value);
            // An emptied field keeps the last time; "now" has its own button.
            if (!Number.isNaN(at.getTime())) changeTime(timeFor(mode, at.toISOString()));
          }}
          className="h-10 w-full rounded-xl border border-white/10 bg-field px-3 text-sm text-slate-100"
        />
      )}
      {isLaterDeparture(time, Date.now()) && (
        <div className="space-y-1.5 px-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="font-semibold text-white">
              {levelLabel} <span className="num">{value.startSocPct} %</span>
            </span>
            {liveSocPct !== undefined && (
              <span className="text-[11px] text-slate-400 num">
                {t(`Auto meldet jetzt ${liveSocPct} %`, `Car reports ${liveSocPct} % now`)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {[80, 100].map((level) => (
              <button
                key={level}
                type="button"
                aria-pressed={value.startSocPct === level}
                onClick={() => setLevel(level)}
                className="h-9 shrink-0 rounded-full bg-raised px-3 font-semibold text-slate-300 transition cursor-pointer num hover:text-white aria-pressed:bg-inverse aria-pressed:text-on-inverse"
              >
                {level} %
              </button>
            ))}
            <div className="min-w-0 flex-1">
              <PillSlider
                ariaLabel={levelLabel}
                value={value.startSocPct}
                min={10}
                max={100}
                onChange={setLevel}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
