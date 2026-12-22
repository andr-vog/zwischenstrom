import { useEffect, useState } from 'react';
import {
  assessTrip,
  BAND_LABELS,
  entryBand,
  type Measurement,
  type TripCalibration,
} from '../../shared/calibration';
import type { CalibrationEntry, RoutePlanResponse, LiveSocReading } from '../../shared/types';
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
  if (fit.factors) {
    return (
      <div className="rounded-xl bg-slate-800 p-3 text-xs text-slate-300">
        <strong className="block text-sm text-white">Gelerntes Verbrauchsmodell</strong>
        Luftwiderstand {factor(fit.factors.aero)} · Rollwiderstand {factor(fit.factors.rolling)} ·
        Heizung/Klima {factor(fit.factors.hvac)}
        <span className="block">
          Aus {fit.segments} Abschnitten, {Math.round(fit.km)} km, {fit.trips} Fahrten. Fehler pro
          Abschnitt {decimal(fit.errorBeforePct)} % → {decimal(fit.errorAfterPct)} %. Ersetzt die
          Prozent-Korrektur.
        </span>
      </div>
    );
  }
  return (
    <p className="text-xs text-slate-400">
      Lernt aus aufgezeichneten Fahrten mit Akkuwerten: {fit.segments}/{MIN_FIT_SEGMENTS}{' '}
      Abschnitte, {Math.round(fit.km)}/{MIN_FIT_KM} km, {fit.trips}/{MIN_FIT_TRIPS} Fahrten.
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
  // Battery levels recorded during the drive (live readings or typed in on the way).
  const [recorded] = useState(() => {
    const log = loadTripLog();
    return log ? measurementFromLog(log, plan.computedAt) : null;
  });
  const recordedStops = recorded?.charges.length === plan.chargingStops.length;
  const [start, setStart] = useState(String(recorded?.start ?? plan.summary.startSocPct));
  const [arrival, setArrival] = useState(recorded ? String(recorded.arrival) : '');
  const [charges, setCharges] = useState(() =>
    plan.chargingStops.map((_, i) => (recordedStops ? recorded!.charges[i].map(String) : ['', ''])),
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
        {rack ? 'Mit Fahrradträger' : 'Ohne Fahrradträger'} · Korrektur{bandLabel}{' '}
        {decimal(adjustment)} %
      </p>
      {calibration?.learned && <LearnedModel fit={calibration.learned} />}
      {entries.length > 0 && (
        <p className="text-xs text-slate-300">
          Mittlerer absoluter Verbrauchsfehler aus {entries.length}{' '}
          {entries.length === 1 ? 'Fahrt' : 'Fahrten'} ·{' '}
          {decimal(entries.reduce((sum, e) => sum + Math.abs(e.errorPct!), 0) / entries.length)} %
        </p>
      )}
      {saved ? (
        <p role="status" className="text-emerald-300">
          Gespeichert. Neue Korrektur{bandLabel} für die nächste Planung mit diesem Fahrzeug und
          Trägerstatus ·{' '}
          {decimal(history.find((e) => e.tripId === plan.computedAt)!.appliedAdjustmentPct)} %
        </p>
      ) : (
        <>
          <p className="text-slate-300">
            Verwende die Akkustände aus dem Auto. Bei Umwegen oder ungeplanten Ladungen diese Fahrt
            auslassen.
          </p>
          {recorded && (
            <p role="status" className="text-xs text-emerald-300">
              Aus der Aufzeichnung übernommen ({recorded.readings} Akkuwerte)
              {recordedStops
                ? '. Bitte prüfen.'
                : `. ${recorded.charges.length} statt ${plan.chargingStops.length} Ladungen erkannt, Ladestopps bitte eintragen.`}
            </p>
          )}
          <div className="flex gap-2">
            {field('Start (%)', start, setStart)}
            {field('Ziel (%)', arrival, setArrival)}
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
              Als Zielwert übernehmen · {live.socPct} %
            </button>
          )}
          {plan.chargingStops.map((s, i) => (
            <fieldset key={i}>
              <legend className="mb-1 font-semibold">
                {i + 1}. {s.station.name}
              </legend>
              <div className="flex gap-2">
                {['Vor Laden (%)', 'Nach Laden (%)'].map((label, j) => (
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
              Plan {decimal(proposal.planned)} kWh · gemessen ca. {decimal(proposal.measured)} kWh
            </div>
          ) : (
            <>
              <div className="rounded-xl bg-slate-800 p-3">
                <div>
                  Plan {decimal(proposal.planned)} kWh · gemessen ca. {decimal(proposal.measured)}{' '}
                  kWh
                </div>
                <strong>
                  Neue Korrektur{bandLabel} {decimal(proposal.next)} %
                </strong>
              </div>
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                Strecke und Ladestopps wie geplant gefahren
              </label>
              <button
                type="button"
                disabled={!confirmed}
                onClick={() => save(measurement)}
                className="w-full rounded-xl bg-brand-fill p-3 font-bold text-on-brand-fill disabled:opacity-50"
              >
                Korrektur übernehmen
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
