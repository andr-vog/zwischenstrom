import { useEffect, useState } from 'react';
import { berlinSlot, typicalLoad } from '../../shared/chargerHistory';
import { haversineDistanceM } from '../../shared/physics';
import type { ChargerAvailability, ChargerHistory, ChargerStation } from '../../shared/types';
import { apiFetch, readJson } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

const SOURCE_NAMES = { 'mobidata-bw': 'MobiData BW', tomtom: 'TomTom' };
const HOURS = Array.from({ length: 18 }, (_, i) => i + 5);

function clock(iso: string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === new Date().toDateString()) return time;
  return `${date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} ${time}`;
}

/** Free, occupied and defective charge points with the age and origin of the data. */
export function AvailabilityLine({ status }: { status: ChargerAvailability }) {
  const { t } = useI18n();
  const parts = [
    `${status.available} ${t('von', 'of')} ${status.total} ${t('frei', 'free')}`,
    status.outOfService > 0 ? `${status.outOfService} ${t('defekt', 'out of order')}` : null,
    status.unknown > 0 ? `${status.unknown} ${t('ohne Angabe', 'unknown')}` : null,
    status.updatedAt ? `${t('Stand', 'as of')} ${clock(status.updatedAt)}` : null,
    status.source ? SOURCE_NAMES[status.source] : null,
  ].filter(Boolean);
  return (
    <p className={`text-xs num ${status.stale ? 'text-amber-300' : 'text-slate-300'}`}>
      {status.stale && `${t('Ältere Daten', 'Older data')}: `}
      {parts.join(' · ')}
    </p>
  );
}

let cached: { until: number; value: Promise<ChargerHistory[]> } | null = null;

function loadHistory(): Promise<ChargerHistory[]> {
  if (!cached || cached.until < Date.now()) {
    const value = apiFetch('/api/chargers/history')
      .then((res) => readJson<{ stations?: ChargerHistory[] }>(res))
      .then((data) => data.stations ?? []);
    cached = { until: Date.now() + 5 * 60_000, value };
    value.catch(() => {
      cached = null;
    });
  }
  return cached.value;
}

/** The charger's own record, or the one of the same site known under another provider's ID. */
export function findHistory(
  histories: ChargerHistory[],
  station: Pick<ChargerStation, 'id' | 'lat' | 'lng'>,
): ChargerHistory | undefined {
  return (
    histories.find((h) => h.stationId === station.id) ??
    histories.find((h) => haversineDistanceM(h, station) < 100)
  );
}

export function TypicalLoadView({
  history,
  arrivalMs,
}: {
  history: ChargerHistory | undefined;
  arrivalMs: number;
}) {
  const { t, lang } = useI18n();
  const { day, hour } = berlinSlot(arrivalMs);
  const load = history ? typicalLoad(history, day, hour) : null;
  const weekday = new Date(arrivalMs).toLocaleDateString(lang === 'en' ? 'en-GB' : 'de-DE', {
    weekday: 'long',
    timeZone: 'Europe/Berlin',
  });
  if (!history || !load) {
    return (
      <p className="text-xs text-slate-400">
        {t(
          'Übliche Belegung: wird aufgezeichnet, für diese Uhrzeit gibt es noch zu wenig Daten.',
          'Typical load: being recorded, not enough data for this time yet.',
        )}
      </p>
    );
  }
  return (
    <details className="text-xs text-slate-300">
      <summary className="cursor-pointer py-1 num">
        {weekday} {hour}–{hour + 1} {t('Uhr meist zu', 'h usually')}{' '}
        <strong className="text-white">{load.occupiedPct} %</strong> {t('belegt', 'in use')}
        {load.fullPct > 0 &&
          `, ${t('voll in', 'full in')} ${load.fullPct} % ${t('der Fälle', 'of cases')}`}
      </summary>
      <div className="flex h-16 items-end gap-0.5 pt-1" aria-hidden="true">
        {HOURS.map((h) => {
          const value = typicalLoad(history, day, h);
          return (
            <div key={h} className="flex h-full flex-1 flex-col justify-end text-center">
              <div
                className={`rounded-t ${h === hour ? 'bg-amber-400' : 'bg-sky-400/60'}`}
                style={{ height: value ? `${Math.max(4, value.occupiedPct * 0.75)}%` : 0 }}
              />
              <span className="text-[10px] leading-4 text-slate-400">
                {h % 3 === 0 ? h : '\u00a0'}
              </span>
            </div>
          );
        })}
      </div>
      <p className="pt-1 text-slate-400 num">
        {load.samples} {t('Messungen', 'samples')}
        {!load.exact && ` (${t('noch von ähnlichen Tagen', 'from similar days so far')})`}
      </p>
    </details>
  );
}

/** Typical load of a favourite charger around the planned arrival. */
export function TypicalLoad({
  station,
  arrivalMs,
}: {
  station: Pick<ChargerStation, 'id' | 'lat' | 'lng'>;
  arrivalMs: number;
}) {
  const [histories, setHistories] = useState<ChargerHistory[] | null>(null);
  useEffect(() => {
    let active = true;
    loadHistory().then(
      (list) => active && setHistories(list),
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);
  if (!histories || !Number.isFinite(arrivalMs)) return null;
  return <TypicalLoadView history={findHistory(histories, station)} arrivalMs={arrivalMs} />;
}
