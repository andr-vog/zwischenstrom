import { ChevronRight } from 'lucide-react';
import type { RoutePlanResponse } from '../../shared/types';
import { routeStatus } from '../../shared/journey';
import { formatDuration } from '../lib/exportRoute';
import { useI18n } from '../lib/i18n';

interface Props {
  plan: RoutePlanResponse;
  select: (id: string) => void;
  minDestinationSocPct: number;
  minChargerArrivalSocPct: number;
}

export function RouteComparison({ plan, select, ...limits }: Props) {
  const { t } = useI18n();
  if (!plan.alternatives?.length) return null;
  const active = plan.summary;
  const ranked = [plan, ...plan.alternatives].filter((r) => routeStatus(r, limits) === 'ready');
  const fastest = Math.min(...ranked.map((r) => r.summary.totalTripTimeMin));
  return (
    <section className="space-y-2" aria-label={t('Routenvergleich', 'Route comparison')}>
      <h3 className="text-sm font-bold">{t('Alternativen im Vergleich', 'Alternative routes')}</h3>
      {plan.alternatives.map((r) => {
        const s = r.summary;
        const minutes = Math.round(s.totalTripTimeMin - active.totalTripTimeMin);
        const km = Math.round(s.totalDistanceKm - active.totalDistanceKm);
        const state = routeStatus(r, limits);
        const detail =
          state === 'reserve'
            ? t('Unter Reserve', 'Below reserve')
            : state !== 'ready'
              ? t('Prüfen', 'Check')
              : s.totalTripTimeMin === fastest && fastest < active.totalTripTimeMin
                ? t('Schnellste', 'Fastest')
                : r.label;
        return (
          <button
            type="button"
            key={r.id}
            onClick={() => select(r.id)}
            className="w-full cursor-pointer rounded-2xl border border-slate-700 bg-slate-900 p-3 text-left hover:border-emerald-400"
          >
            <span className="flex items-center justify-between gap-2">
              <strong className="text-base num">{formatDuration(s.totalTripTimeMin)}</strong>
              <span className="text-sm text-slate-300">{Math.round(s.totalDistanceKm)} km</span>
              <span
                className={
                  state === 'ready'
                    ? 'ml-auto text-xs text-emerald-300'
                    : 'ml-auto text-xs text-amber-300'
                }
              >
                {detail}
              </span>
              <ChevronRight className="size-4" />
            </span>
            <span className="mt-1 flex flex-wrap justify-between gap-1 text-xs text-slate-300">
              <span>
                {r.chargingStops.length}× {t('Laden', 'Charging')} · {Math.round(s.chargingTimeMin)}{' '}
                min
              </span>
              <span>
                {t('Ziel', 'Arrival')} {Math.round(s.arrivalSocPct)} %
              </span>
            </span>
            <span className="mt-2 block border-t border-slate-700 pt-2 text-sm font-medium">
              {minutes === 0
                ? t('Gleiche Dauer', 'Same duration')
                : `${Math.abs(minutes)} min ${minutes < 0 ? t('schneller', 'faster') : t('länger', 'longer')}`}
              {` · ${km === 0 ? t('gleiche Strecke', 'same distance') : `${Math.abs(km)} km ${km < 0 ? t('kürzer', 'shorter') : t('länger', 'longer')}`}`}
            </span>
          </button>
        );
      })}
    </section>
  );
}
