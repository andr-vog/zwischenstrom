import { useEffect, useState } from 'react';
import { useI18n } from '../lib/i18n';
import {
  assessTrip,
  BAND_LABELS,
  entryBand,
  type Measurement,
  type TripCalibration,
} from '../../shared/calibration';
import type { CalibrationEntry, RoutePlanResponse, LiveSocReading } from '../../shared/types';
import { plannedCharges } from '../../shared/journey';
import { freshReading } from '../../shared/tracking';
import { measurementFromLog } from '../../shared/tripLog';
import { loadTripLog } from '../lib/storage';
import {
  MIN_FIT_KM,
  MIN_FIT_SEGMENTS,
  MIN_FIT_TRIPS,
  type SegmentFit,
} from '../../shared/segmentModel';

const factor = (n: number) => '×' + n.toLocaleString('de-AT', { minimumFractionDigits: 2 });

/** What the app has learned from recorded drives, or how much is still missing. */
export function LearnedModel({ fit }: { fit: SegmentFit }) {
  const { t } = useI18n();
  if (fit.factors) {
    return (
      <div className="rounded-xl bg-slate-800 p-3 text-xs text-slate-300">
        <strong className="block text-sm text-white">
          {t('Gelerntes Verbrauchsmodell', 'Learned consumption model')}
        </strong>
        {t('Luftwiderstand', 'Aero')} {factor(fit.factors.aero)} · {t('Rollwiderstand', 'Rolling')}{' '}
        {factor(fit.factors.rolling)} · {t('Heizung/Klima', 'HVAC')} {factor(fit.factors.hvac)}
        <span className="block">
          {t(
            `Aus ${fit.segments} Abschnitten, ${Math.round(fit.km)} km, ${fit.trips} Fahrten. Fehler pro Abschnitt ${decimal(fit.errorBeforePct)} % → ${decimal(fit.errorAfterPct)} %. Ersetzt die Prozent-Korrektur.`,
            `From ${fit.segments} segments, ${Math.round(fit.km)} km, ${fit.trips} trips. Error per segment ${decimal(fit.errorBeforePct)}% → ${decimal(fit.errorAfterPct)}%. Replaces flat % correction.`,
          )}
        </span>
      </div>
    );
  }
  return (
    <p className="text-xs text-slate-400">
      {t(
        `Lernt aus aufgezeichneten Fahrten mit Akkuwerten: ${fit.segments}/${MIN_FIT_SEGMENTS} Abschnitte, ${Math.round(fit.km)}/${MIN_FIT_KM} km, ${fit.trips}/${MIN_FIT_TRIPS} Fahrten.`,
        `Learning from recorded trips with SoC readings: ${fit.segments}/${MIN_FIT_SEGMENTS} segments, ${Math.round(fit.km)}/${MIN_FIT_KM} km, ${fit.trips}/${MIN_FIT_TRIPS} trips.`,
      )}
    </p>
  );
}

const decimal = (n: number) => n.toLocaleString('de-AT', { maximumFractionDigits: 1 });
const parse = (s: string) => (/^\d{1,3}([.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : NaN);

interface Props {
  plan: RoutePlanResponse;
  history: CalibrationEntry[];
  capacity: number;
  rack: boolean;
  adjustment: number;
  reading?: LiveSocReading | null;
  /** Temperature band of this trip; without it the review uses one overall correction. */
  calibration?: TripCalibration;
  save: (m: Measurement) => void;
}

export function TripReview({
  plan,
  history,
  capacity,
  rack,
  adjustment,
  reading,
  calibration,
  save,
}: Props) {
  const { t } = useI18n();
  // Battery levels recorded during the drive (live readings or typed in on the way).
  const [recorded] = useState(() => {
    const log = loadTripLog();
    return log ? measurementFromLog(log, plan.computedAt) : null;
  });
  const planned = plannedCharges(plan);
  const recordedStops = recorded?.charges.length === planned.length;
  const [start, setStart] = useState(String(recorded?.start ?? plan.summary.startSocPct));
  const [arrival, setArrival] = useState(recorded ? String(recorded.arrival) : '');
  const [charges, setCharges] = useState(() =>
    planned.map((_, i) => (recordedStops ? recorded!.charges[i].map(String) : ['', ''])),
  );
  const [confirmed, setConfirmed] = useState(false);
  const [now, setNow] = useState(Date.now);
  const entries = history.filter(
    (e) => Number.isFinite(e.errorPct) && Number.isFinite(e.measuredKwh),
  );
  const saved = history.some((e) => e.tripId === plan.computedAt);
  const measurement = {
    start: parse(start),
    arrival: parse(arrival),
    charged: charges.reduce((sum, [a, b]) => {
      const from = parse(a),
        to = parse(b);
      return from >= 0 && to <= 100 && to >= from ? sum + to - from : NaN;
    }, 0),
  };
  // `history` holds only trips for this vehicle and setting (matchingHistory), newest first;
  // the correction is learned per temperature band, so only trips in this band count.
  const bandHistory = calibration
    ? history.filter((e) => entryBand(e) === calibration.band)
    : history;
  const proposal = assessTrip(
    plan,
    capacity,
    adjustment,
    measurement,
    bandHistory,
    calibration?.basePct ?? history[0]?.baseAdjustmentPct ?? adjustment,
    calibration?.multiplier,
  );
  const bandLabel = calibration ? ` bei ${BAND_LABELS[calibration.band]}` : '';
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, [reading]);
  const live = freshReading(reading ?? null, now);
  const field = (label: string, value: string, set: (v: string) => void) => (
    <label className="block min-w-0 flex-1 text-xs text-slate-300">
      {label}
      <input
        value={value}
        inputMode="decimal"
        placeholder="0–100"
        onChange={(e) => {
          set(e.target.value);
          setConfirmed(false);
        }}
        className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-base text-white"
      />
    </label>
  );
  return (
    <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-4 text-sm">
      <p className="text-slate-300">
        {rack ? t('Mit Fahrradträger', 'With bike rack') : t('Ohne Fahrradträger', 'No bike rack')}{' '}
        · {t('Korrektur', 'Correction')}
        {bandLabel} {decimal(adjustment)} %
      </p>
      {calibration?.learned && <LearnedModel fit={calibration.learned} />}
      {entries.length > 0 && (
        <p className="text-xs text-slate-300">
          {t(
            `Mittlerer absoluter Verbrauchsfehler aus ${entries.length} ${entries.length === 1 ? 'Fahrt' : 'Fahrten'}`,
            `Mean absolute error across ${entries.length} ${entries.length === 1 ? 'trip' : 'trips'}`,
          )}{' '}
          · {decimal(entries.reduce((sum, e) => sum + Math.abs(e.errorPct!), 0) / entries.length)} %
        </p>
      )}
      {saved ? (
        <p role="status" className="text-emerald-300">
          {t(
            `Gespeichert. Neue Korrektur${bandLabel} für die nächste Planung mit diesem Fahrzeug und Trägerstatus`,
            `Saved. New correction${bandLabel} for future trips with this vehicle`,
          )}{' '}
          · {decimal(history.find((e) => e.tripId === plan.computedAt)!.appliedAdjustmentPct)} %
        </p>
      ) : (
        <>
          <p className="text-slate-300">
            {t(
              'Verwende die Akkustände aus dem Auto. Bei Umwegen oder ungeplanten Ladungen diese Fahrt auslassen.',
              'Use the battery percentages from your car. Skip this trip if you took major detours or unplanned stops.',
            )}
          </p>
          {recorded && (
            <p role="status" className="text-xs text-emerald-300">
              {t(
                `Aus der Aufzeichnung übernommen (${recorded.readings} Akkuwerte)`,
                `Pre-filled from drive log (${recorded.readings} SoC readings)`,
              )}
              {recordedStops
                ? t('. Bitte prüfen.', '. Please verify.')
                : t(
                    `. ${recorded.charges.length} statt ${planned.length} Ladungen erkannt, Ladestopps bitte eintragen.`,
                    `. Detected ${recorded.charges.length} of ${planned.length} charges — please enter stops.`,
                  )}
            </p>
          )}
          <div className="flex gap-2">
            {field(t('Start (%)', 'Start (%)'), start, setStart)}
            {field(t('Ziel (%)', 'Arrival (%)'), arrival, setArrival)}
          </div>
          {live && !live.isCharging && (
            <button
              type="button"
              className="py-2 text-emerald-300"
              onClick={() => {
                const current = freshReading(reading ?? null, Date.now());
                if (current) {
                  setArrival(String(current.socPct));
                  setConfirmed(false);
                }
                setNow(Date.now());
              }}
            >
              {t('Als Zielwert übernehmen', 'Use as arrival SoC')} · {live.socPct} %
            </button>
          )}
          {planned.map((s, i) => (
            <fieldset key={i}>
              <legend className="mb-1 font-semibold">
                {i + 1}. {s.label}
              </legend>
              <div className="flex gap-2">
                {[
                  t('Vor Laden (%)', 'Before charge (%)'),
                  t('Nach Laden (%)', 'After charge (%)'),
                ].map((label, j) => (
                  <div className="flex-1" key={j}>
                    {field(label, charges[i][j], (val) =>
                      setCharges((prev) =>
                        prev.map((row, k) =>
                          k === i ? row.map((v, l) => (j === l ? val : v)) : row,
                        ),
                      ),
                    )}
                  </div>
                ))}
              </div>
            </fieldset>
          ))}
          {'error' in proposal ? (
            <p className="text-xs text-amber-200">{proposal.error}</p>
          ) : calibration?.learned?.factors ? (
            <div className="rounded-xl bg-slate-800 p-3">
              {t('Plan', 'Planned')} {decimal(proposal.planned)} kWh ·{' '}
              {t('gemessen ca.', 'measured ~')} {decimal(proposal.measured)} kWh
            </div>
          ) : (
            <>
              <div className="rounded-xl bg-slate-800 p-3">
                <div>
                  {t('Plan', 'Planned')} {decimal(proposal.planned)} kWh ·{' '}
                  {t('gemessen ca.', 'measured ~')} {decimal(proposal.measured)} kWh
                </div>
                <strong>
                  {t('Neue Korrektur', 'New correction')}
                  {bandLabel} {decimal(proposal.next)} %
                </strong>
              </div>
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                {t(
                  'Strecke und Ladestopps wie geplant gefahren',
                  'Drove route and charging stops as planned',
                )}
              </label>
              <button
                type="button"
                disabled={!confirmed}
                onClick={() => save(measurement)}
                className="w-full rounded-xl bg-brand-fill p-3 font-bold text-on-brand-fill disabled:opacity-50"
              >
                {t('Korrektur übernehmen', 'Save calibration')}
              </button>
            </>
          )}
        </>
      )}
      {entries.slice(0, 3).map((e) => (
        <div
          key={e.id}
          className="flex justify-between gap-2 border-t border-slate-700 pt-2 text-xs"
        >
          <span className="truncate">{e.routeLabel}</span>
          <span className="shrink-0">
            {decimal(e.distanceKm)} km · {decimal(e.measuredKwh!)} kWh
          </span>
        </div>
      ))}
    </section>
  );
}
