import { ChevronRight } from 'lucide-react';
import type { RoutePlanResponse } from '../../shared/types';
import { routeStatus } from '../../shared/journey';
import { formatDuration } from '../lib/exportRoute';

const euro = new Intl.NumberFormat('de-AT', { style: 'currency', currency: 'EUR' });

interface Props {
  plan: RoutePlanResponse;
  select: (id: string) => void;
  minDestinationSocPct: number;
  minChargerArrivalSocPct: number;
}

export function RouteComparison({ plan, select, ...limits }: Props) {
  if (!plan.alternatives?.length) return null;
  const active = plan.summary;
  const ranked = [plan, ...plan.alternatives].filter((r) => routeStatus(r, limits) === 'ready');
  const fastest = Math.min(...ranked.map((r) => r.summary.totalTripTimeMin));
  const cheapest = Math.min(...ranked.map((r) => r.summary.estimatedChargingCostEur));
  return (
    <section className="space-y-2" aria-label="Routenvergleich">
      <h3 className="text-sm font-bold">Alternativen im Vergleich</h3>
      {plan.alternatives.map((r) => {
        const s = r.summary;
        const minutes = Math.round(s.totalTripTimeMin - active.totalTripTimeMin);
        const cost =
          Math.round((s.estimatedChargingCostEur - active.estimatedChargingCostEur) * 100) / 100;
        const state = routeStatus(r, limits);
        const detail =
          state === 'reserve'
            ? 'Unter Reserve'
            : state !== 'ready'
              ? 'Prüfen'
              : s.totalTripTimeMin === fastest && fastest < active.totalTripTimeMin
                ? 'Schnellste'
                : s.estimatedChargingCostEur === cheapest &&
                    cheapest < active.estimatedChargingCostEur
                  ? 'Günstigste'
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
                {r.chargingStops.length}× Laden · {Math.round(s.chargingTimeMin)} min
              </span>
              <span>{euro.format(s.estimatedChargingCostEur)}</span>
              <span>Ziel {Math.round(s.arrivalSocPct)} %</span>
            </span>
            <span className="mt-2 block border-t border-slate-700 pt-2 text-sm font-medium">
              {minutes === 0
                ? 'Gleiche Dauer'
                : Math.abs(minutes) + ' min ' + (minutes < 0 ? 'schneller' : 'länger')}
              {' · '}
              {cost === 0
                ? 'gleiche Ladekosten'
                : euro.format(Math.abs(cost)) + (cost < 0 ? ' günstiger' : ' teurer')}
            </span>
          </button>
        );
      })}
      <p className="px-1 text-xs text-slate-400">
        Preise für Ladestopps unterwegs, ohne Maut und Startladung.
      </p>
    </section>
  );
}
