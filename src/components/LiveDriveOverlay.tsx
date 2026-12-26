import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  ExternalLink,
  Flame,
  Gauge,
  LocateFixed,
  Navigation,
  Radio,
  RefreshCw,
  Sparkles,
  Thermometer,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  evaluateDynamicReplan,
  evaluateLiveChargingSession,
  projectArrivalSocPct,
} from '../../shared/dynamicDrive';
import { itinerary } from '../../shared/journey';
import { freshReading } from '../../shared/tracking';
import { useDrive } from '../lib/useDrive';
import { useTripRecorder, type RecorderVehicle } from '../lib/tripRecorder';
import type { TripSample } from '../../shared/tripLog';
import type {
  ChargerAvailability,
  LiveSocReading,
  RoutePlanResponse,
  TripOptions,
  VehicleProfile,
} from '../../shared/types';
import { buildGoogleMapsUrl, fitsGoogleMaps } from '../lib/exportRoute';
import { apiFetch, readJson } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

interface LiveDriveOverlayProps {
  plan: RoutePlanResponse;
  tomtomKey?: string;
  liveSocReading: LiveSocReading | null;
  onRefreshLiveSoc: () => Promise<void>;
  onGpsUpdate: (pos: { lat: number; lng: number } | null) => void;
  onReplanFromHere: (
    pos: { lat: number; lng: number },
    currentSocPct: number,
    km: number,
    swap?: [string, string],
  ) => void;
  connected: boolean;
  pending: boolean;
  /** Car the drive is recorded for (shared/tripLog.ts). */
  vehicle: RecorderVehicle;
  /** Full vehicle profile for live charging-curve countdown. */
  vehicleProfile: VehicleProfile;
  /** Current trip options (reserve floors, max charge limit, preconditioning). */
  tripOptions: TripOptions;
  /** Model energy for a recorded stretch (shared/segmentModel.ts intervalModel). */
  model?: (prev: TripSample, next: TripSample) => TripSample['e'];
  onClose: () => void;
}

export function LiveDriveOverlay({
  plan,
  tomtomKey,
  liveSocReading,
  onRefreshLiveSoc,
  onGpsUpdate,
  onReplanFromHere,
  connected,
  pending,
  vehicle,
  vehicleProfile,
  tripOptions,
  model,
  onClose,
}: LiveDriveOverlayProps) {
  const { t } = useI18n();
  const {
    gpsPos,
    gpsError,
    km: currentRouteKm,
    expected,
    offRoute,
    now,
  } = useDrive(plan, onGpsUpdate);
  const reading = freshReading(liveSocReading, now);
  const recorder = useTripRecorder({
    plan,
    vehicle,
    fix: gpsPos ?? null,
    km: currentRouteKm,
    offRoute,
    reading,
    model,
  });
  const actualSoc = reading?.socPct;
  const [manual, setManual] = useState('');
  const inputSoc =
    actualSoc ?? (/^\d{1,3}$/.test(manual) && Number(manual) <= 100 ? Number(manual) : undefined);
  const [availability, setAvailability] = useState<{
    id: string;
    data: ChargerAvailability;
    time: number;
  }>();
  const [checkingAvail, setCheckingAvail] = useState(false);
  const [availabilityError, setAvailabilityError] = useState(false);
  const [autoDynamic, setAutoDynamic] = useState(true);
  const [dynamicBanner, setDynamicBanner] = useState<{
    headline: string;
    detail: string;
    at: string;
  } | null>(null);
  const lastAutoReplanMsRef = useRef(0);
  const readyVibratedRef = useRef<string | null>(null);
  const end = plan.roundTrip ? plan.origin : plan.destination;
  const visits = itinerary(plan).filter((v) => v.km > currentRouteKm);
  const remaining = gpsPos
    ? {
        ...plan,
        origin: { lat: gpsPos.lat, lng: gpsPos.lng, label: 'GPS' },
        destination: end,
        roundTrip: false,
        waypoints: visits.map((v) => v.place),
        chargingStops: [],
      }
    : plan;
  const remainingKm = Math.max(0, plan.summary.totalDistanceKm - currentRouteKm);
  const nextStop =
    plan.chargingStops.find((s) => s.distanceFromStartKm > currentRouteKm - 1) ?? null;
  const kmToNextStop = nextStop ? Math.max(0, nextStop.distanceFromStartKm - currentRouteKm) : null;

  const socDelta =
    actualSoc !== undefined && expected !== undefined ? Math.round(actualSoc - expected) : null;
  const nextStation = nextStop?.station;
  const nextStationId = nextStation?.id;
  const nextStationRef = useRef(nextStation);
  nextStationRef.current = nextStation;
  const currentAvail =
    !availabilityError &&
    availability &&
    availability.id === nextStationId &&
    now - availability.time < 180000
      ? availability.data
      : null;
  const arrived = expected !== undefined && remainingKm < 0.25 && (gpsPos?.speedKmh ?? 0) < 5;
  const canReplan = gpsPos && inputSoc !== undefined && !pending;
  const replan = (swap?: [string, string]) => {
    if (gpsPos && inputSoc !== undefined && !pending)
      onReplanFromHere({ lat: gpsPos.lat, lng: gpsPos.lng }, inputSoc, currentRouteKm, swap);
  };
  const nextStopFull = Boolean(
    currentAvail && currentAvail.total > 0 && currentAvail.available === 0,
  );
  const liveCharging = evaluateLiveChargingSession({
    reading,
    plan,
    currentRouteKm,
    vehicle: vehicleProfile,
    options: tripOptions,
  });
  const dynamicDecision = evaluateDynamicReplan({
    nowMs: now,
    lastReplanMs: lastAutoReplanMsRef.current,
    autoReplanEnabled: autoDynamic,
    pending,
    hasGps: Boolean(gpsPos),
    offRoute,
    remainingKm,
    actualSocPct: actualSoc,
    expectedSocPct: expected,
    isCharging: Boolean(reading?.isCharging),
    nextStop,
    kmToNextStop,
    nextStopFull,
    planArrivalSocPct: plan.summary.arrivalSocPct,
    hasPlannedStops: plan.chargingStops.length > 0,
    minChargerArrivalSocPct: tripOptions.minChargerArrivalSocPct,
    minDestinationSocPct: tripOptions.minDestinationSocPct,
  });
  const projectedNextStopArrivalSoc = nextStop
    ? Math.round(projectArrivalSocPct(nextStop.arrivalSocPct, actualSoc, expected))
    : null;
  const projectedDestArrivalSoc = Math.round(
    projectArrivalSocPct(plan.summary.arrivalSocPct, actualSoc, expected),
  );

  // Trigger seamless background auto-replan when dynamic thresholds fire (SoC drift / surplus / off-route)
  const replanRef = useRef(onReplanFromHere);
  replanRef.current = onReplanFromHere;
  useEffect(() => {
    if (dynamicDecision.action !== 'auto_replan' || !gpsPos || pending) return;
    const socForReplan =
      actualSoc ?? inputSoc ?? (expected !== undefined ? Math.round(expected) : undefined);
    if (socForReplan === undefined) return;

    lastAutoReplanMsRef.current = now;
    setDynamicBanner({
      headline: dynamicDecision.headline,
      detail: dynamicDecision.detail,
      at: new Date(now).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }),
    });
    replanRef.current({ lat: gpsPos.lat, lng: gpsPos.lng }, socForReplan, currentRouteKm);
  }, [dynamicDecision, gpsPos, pending, actualSoc, inputSoc, expected, now, currentRouteKm]);

  // Gentle haptic ping once when live charging reaches the target departure SoC
  useEffect(() => {
    if (!liveCharging?.readyToContinue) return;
    const key = `${liveCharging.stationName}:${liveCharging.targetSocPct}`;
    if (readyVibratedRef.current === key) return;
    readyVibratedRef.current = key;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([180, 90, 180]);
    }
  }, [liveCharging]);

  const availabilityRequest = useRef<AbortController | null>(null);
  const checkNextStopAvailability = useCallback(async () => {
    const station = nextStationRef.current;
    if (!station) return;
    availabilityRequest.current?.abort();
    const controller = new AbortController();
    availabilityRequest.current = controller;
    setAvailabilityError(false);
    setCheckingAvail(true);
    try {
      const res = await apiFetch('/api/chargers/availability', {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          station: {
            id: station.id,
            name: station.name,
            operator: station.operator,
            networkId: station.networkId,
            lat: station.lat,
            lng: station.lng,
          },
          availabilityId: station.availabilityId,
          tomtomApiKey: tomtomKey || undefined,
        }),
      });
      const data = await readJson<{
        ok: boolean;
        availability?: ChargerAvailability | null;
      }>(res);
      if (controller.signal.aborted) return;
      if (data.ok && data.availability) {
        setAvailability({ id: station.id, data: data.availability, time: Date.now() });
      } else setAvailabilityError(true);
    } catch {
      if (!controller.signal.aborted) setAvailabilityError(true);
    } finally {
      if (!controller.signal.aborted) setCheckingAvail(false);
    }
  }, [tomtomKey]);

  useEffect(() => {
    if (!connected) return;
    const poll = () => {
      void onRefreshLiveSoc().catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 60000);
    return () => clearInterval(timer);
  }, [connected, onRefreshLiveSoc]);

  useEffect(() => {
    setAvailability(undefined);
    setCheckingAvail(false);
    setAvailabilityError(false);
    if (!nextStationId) return;
    void checkNextStopAvailability();
    const timer = setInterval(checkNextStopAvailability, 60000);
    return () => {
      clearInterval(timer);
      availabilityRequest.current?.abort();
    };
  }, [nextStationId, checkNextStopAvailability]);

  return (
    <div className="space-y-3">
      {/* Top Drive Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-fill text-on-brand-fill">
            <Navigation className="h-4 w-4" />
          </span>
          <div>
            <div className="text-sm font-extrabold text-white">
              {t('Live-Fahrtmodus', 'Live Drive Mode')}
            </div>
            <div className="text-[11px] text-slate-400 truncate max-w-[230px]">
              {t('Ziel:', 'Dest:')} {end.label}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAutoDynamic((v) => !v)}
            className={`flex h-9 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold transition cursor-pointer ${
              autoDynamic
                ? 'bg-brand-fill/20 text-brand border border-brand/35'
                : 'bg-card text-slate-400 border border-white/10'
            }`}
            title={t(
              'Automatische Hintergrund-Umplanung bei SoC-Abweichung oder Umweg',
              'Automatic background replanning on SoC drift or detour',
            )}
          >
            <Sparkles className="h-3 w-3" />
            {autoDynamic ? 'Auto' : t('Manuell', 'Manual')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 items-center gap-1 rounded-full bg-rose-500/15 px-3 text-xs font-bold text-rose-300 hover:bg-rose-500/25 transition cursor-pointer"
          >
            <X className="h-3.5 w-3.5" /> {t('Beenden', 'End')}
          </button>
        </div>
      </div>

      {/* Live Charging Assistant (active whenever car reports isCharging = true) */}
      {liveCharging && (
        <div
          role="status"
          className={`rounded-2xl border p-3.5 space-y-2.5 ${
            liveCharging.readyToContinue
              ? 'border-emerald-400/60 bg-emerald-500/15'
              : 'border-amber-400/50 bg-amber-500/10'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-white">
              {liveCharging.readyToContinue ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : (
                <BatteryCharging className="h-4 w-4 animate-pulse text-amber-300" />
              )}
              <span>
                {liveCharging.readyToContinue
                  ? t('Genug geladen — Weiterfahren!', 'Ready to continue!')
                  : t('Live-Lade-Assistent', 'Live Charging Assistant')}
              </span>
            </div>
            {liveCharging.livePowerKw !== null && (
              <span className="rounded-full bg-slate-950/70 px-2.5 py-0.5 text-xs font-extrabold text-amber-300 num">
                {liveCharging.livePowerKw} kW
              </span>
            )}
          </div>
          <div className="text-xs text-slate-200 truncate">{liveCharging.stationName}</div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-950/80">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                liveCharging.readyToContinue ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
              style={{ width: `${Math.max(6, liveCharging.progressPct)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-xs font-bold num">
            <span className="text-white">
              {liveCharging.currentSocPct}% → {t('Ziel', 'Target')} {liveCharging.targetSocPct}%
            </span>
            <span className={liveCharging.readyToContinue ? 'text-emerald-300' : 'text-amber-200'}>
              {liveCharging.readyToContinue
                ? t('Ziel-SoC erreicht', 'Target SoC reached')
                : t(
                    `noch ~${liveCharging.estimatedRemainingMin} Min (+${liveCharging.remainingEnergyKwh} kWh)`,
                    `~${liveCharging.estimatedRemainingMin} min left (+${liveCharging.remainingEnergyKwh} kWh)`,
                  )}
            </span>
          </div>
          {liveCharging.slowChargerWarning && (
            <div className="flex items-start gap-1.5 rounded-xl bg-amber-500/15 px-2.5 py-1.5 text-[11px] text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{liveCharging.slowChargerWarning}</span>
            </div>
          )}
        </div>
      )}

      {/* Seamless Dynamic Replan Status Banner */}
      {(pending || dynamicBanner) && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-2xl border border-brand/30 bg-brand-fill/10 px-3 py-2 text-xs text-slate-100"
        >
          <div className="min-w-0">
            <div className="font-bold text-brand">
              {pending
                ? 'Aktualisiere Route & Ladestopps im Hintergrund…'
                : `${dynamicBanner?.headline} (${dynamicBanner?.at})`}
            </div>
            {!pending && dynamicBanner?.detail && (
              <div className="text-[11px] text-slate-300 truncate">{dynamicBanner.detail}</div>
            )}
          </div>
          {!pending && (
            <button
              type="button"
              onClick={() => setDynamicBanner(null)}
              aria-label="Hinweis schließen"
              className="shrink-0 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Proactive 1-Tap Swap Banner when next charger reports 0 free stalls */}
      {dynamicDecision.action === 'suggest_swap' && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/50 bg-rose-500/15 p-3 space-y-2 text-xs"
        >
          <div className="font-extrabold text-rose-200">{dynamicDecision.headline}</div>
          <div className="text-rose-100/90">{dynamicDecision.detail}</div>
          <button
            type="button"
            disabled={!canReplan}
            onClick={() => replan([dynamicDecision.fromStationId, dynamicDecision.toStation.id])}
            className="w-full rounded-xl bg-inverse py-2.5 text-xs font-extrabold text-on-inverse hover:bg-inverse-hover disabled:opacity-50 cursor-pointer"
          >
            Auf {dynamicDecision.toStation.operator} ({dynamicDecision.toStation.maxPowerKw} kW)
            umplanen
          </button>
        </div>
      )}

      {/* Live Telemetry KPIs: Remaining Distance, Speed, Ist vs Soll SoC */}
      <div className="grid grid-cols-3 gap-2 num">
        <div className="rounded-2xl bg-card p-3">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <LocateFixed className="h-3 w-3 text-brand" /> {t('Reststrecke', 'Remaining')}
          </div>
          <div className="mt-1 text-lg font-extrabold text-white">{remainingKm.toFixed(0)} km</div>
          <div className="text-[10px] text-slate-400">
            {t('von', 'of')} {plan.summary.totalDistanceKm.toFixed(0)} km
          </div>
        </div>

        <div className="rounded-2xl bg-card p-3">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <Gauge className="h-3 w-3 text-sky-400" /> {t('Tempo', 'Speed')}
          </div>
          <div className="mt-1 text-lg font-extrabold text-white">
            {gpsPos?.speedKmh != null
              ? `${gpsPos.speedKmh} km/h`
              : reading?.speedKmh != null
                ? `${reading.speedKmh} km/h`
                : '—'}
          </div>
          <div className="text-[10px] text-slate-400">
            {gpsPos ? t('GPS aktiv', 'GPS active') : gpsError || t('Suche GPS…', 'Searching GPS…')}
          </div>
          <div className="text-[10px] text-slate-400" title="Fahrtaufzeichnung zum Lernen">
            {t('Aufzeichnung', 'Log')} · {recorder.samples} {t('Punkte', 'pts')},{' '}
            {recorder.readings} {t('Akkuwerte', 'SoC')}
          </div>
        </div>

        <div className="rounded-2xl bg-card p-3">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <BatteryCharging className="h-3 w-3 text-amber-400" />{' '}
            {t('Ist / Soll', 'Actual / Plan')}
          </div>
          <div className="mt-1 text-lg font-extrabold text-white">
            {typeof actualSoc === 'number' ? `${actualSoc}%` : '—'}
          </div>
          <div
            className={`text-[10px] font-semibold ${
              socDelta === null
                ? 'text-slate-400'
                : socDelta >= 0
                  ? 'text-brand'
                  : socDelta <= -4
                    ? 'text-rose-300'
                    : 'text-amber-300'
            }`}
          >
            {socDelta === null
              ? expected === undefined
                ? t('Kein Vergleich', 'No baseline')
                : `${t('Soll', 'Plan')} ${Math.round(expected)}%`
              : `${socDelta >= 0 ? '+' : ''}${socDelta}% ${t('vs. Plan', 'vs. plan')}`}
          </div>
        </div>
      </div>

      {/* Live Battery Temperature (from WiCAN / CarConnectivity) */}
      {typeof reading?.batteryTempC === 'number' && (
        <div className="flex items-center justify-between rounded-xl bg-field px-3 py-2 text-xs text-slate-300 num">
          <span className="flex items-center gap-1.5">
            <Thermometer className="h-3.5 w-3.5 text-sky-400" />
            {t('HV-Akkutemperatur (Live)', 'HV battery temperature (live)')}
          </span>
          <span className="font-bold text-white">{reading.batteryTempC} °C</span>
        </div>
      )}

      {/* Battery Preconditioning Reminder */}
      {nextStop &&
        kmToNextStop !== null &&
        kmToNextStop <= 75 &&
        ((nextStop.preconditioningRecommendedMinBefore ?? 0) > 0 ||
          (typeof reading?.batteryTempC === 'number' && reading.batteryTempC < 15)) && (
          <div className="rounded-2xl border border-orange-500/45 bg-orange-500/12 p-3 space-y-1 text-xs">
            <div className="flex items-center gap-1.5 font-extrabold text-orange-300">
              <Flame className="h-4 w-4 shrink-0" />
              {t(
                'Jetzt im Fahrzeug Akku-Vorkonditionierung starten!',
                'Start battery preconditioning in your EV now!',
              )}
            </div>
            <div className="text-[11px] text-orange-100/90">
              {t('Noch ca.', 'About')} <strong>{Math.round(kmToNextStop)} km</strong>{' '}
              {t('bis', 'to')} <strong>{nextStop.station.name}</strong> —{' '}
              {t(
                `dein Akku braucht bei Kälte ca. ${nextStop.preconditioningRecommendedMinBefore || 30} Min Vorlauf für volle DC-Power.`,
                `your battery needs ~${nextStop.preconditioningRecommendedMinBefore || 30} min of preheating in cold weather for full DC speed.`,
              )}
            </div>
          </div>
        )}

      {arrived ? (
        <div role="status" className="rounded-2xl bg-emerald-500/10 p-4 text-sm">
          <strong>{t('Ziel in der Nähe', 'Approaching destination')}</strong>
          <p>
            {t(
              'Nach dem Parken kannst du die Fahrt mit dem tatsächlichen Akkustand auswerten.',
              'After parking you can review the trip with your actual arrival SoC.',
            )}
          </p>
          <button type="button" className="mt-2 py-2 font-semibold underline" onClick={onClose}>
            {t('Fahrt beenden und auswerten', 'End drive & review')}
          </button>
        </div>
      ) : (
        <div className="space-y-2 rounded-2xl bg-card p-3 text-sm">
          {offRoute && (
            <p role="alert" className="text-amber-300">
              {t(
                'Du bist abseits der geplanten Strecke. Der letzte bestätigte Fortschritt bleibt erhalten.',
                'You are off the planned route. Your last confirmed progress is kept.',
              )}
            </p>
          )}
          {socDelta !== null && socDelta <= -4 && (
            <p role="alert" className="text-amber-300">
              {t(
                `Akku liegt ${Math.abs(socDelta)} Prozentpunkte unter Plan.`,
                `Battery is ${Math.abs(socDelta)} percentage points below plan.`,
              )}
            </p>
          )}
          {actualSoc === undefined && (
            <label className="flex items-center justify-between gap-2">
              {liveSocReading
                ? t('Veralteter Messwert. Akku jetzt (%)', 'Stale reading. Battery now (%)')
                : t('Aktueller Akku (%)', 'Current battery (%)')}
              <input
                className="w-20 rounded-lg bg-slate-950 p-2 text-center"
                inputMode="numeric"
                value={manual}
                placeholder="0–100"
                onChange={(e) => setManual(e.target.value)}
                onBlur={() => {
                  if (/^\d{1,3}$/.test(manual) && Number(manual) <= 100)
                    recorder.recordSoc(Number(manual));
                }}
              />
            </label>
          )}
          <button
            type="button"
            disabled={!canReplan}
            onClick={() => replan()}
            className="w-full rounded-xl bg-brand-fill p-3 font-bold text-on-brand-fill disabled:opacity-50"
          >
            {pending
              ? t('Berechne …', 'Calculating…')
              : !gpsPos
                ? t('Warte auf GPS', 'Waiting for GPS')
                : t('Ab hier neu planen', 'Replan from here')}
          </button>
        </div>
      )}

      {/* Next Charging Stop Card with Live Availability Check */}
      {nextStop ? (
        <div
          className={`rounded-2xl border p-3.5 space-y-2.5 ${
            nextStopFull ? 'border-rose-500/50 bg-rose-500/10' : 'border-amber-500/30 bg-card'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                <Zap className="h-3.5 w-3.5" />{' '}
                {t('Nächster Ladestopp (in', 'Next charging stop (in')}{' '}
                {Math.round(kmToNextStop ?? 0)} km)
              </div>
              <div className="mt-0.5 truncate text-sm font-bold text-white">
                {nextStop.station.name}
              </div>
              <div className="text-xs text-slate-400 num">
                {nextStop.station.operator} • {nextStop.station.maxPowerKw} kW •{' '}
                {t('Laden', 'Charge')}{' '}
                {projectedNextStopArrivalSoc !== null &&
                socDelta !== null &&
                Math.abs(socDelta) >= 2
                  ? `≈${projectedNextStopArrivalSoc}%`
                  : `${Math.round(nextStop.arrivalSocPct)}%`}{' '}
                → {Math.round(nextStop.departureSocPct)}% (~{Math.round(nextStop.chargeTimeMin)}{' '}
                {t('Min', 'min')})
              </div>
            </div>

            <button
              type="button"
              onClick={checkNextStopAvailability}
              disabled={checkingAvail}
              className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-white/8 px-2.5 text-[11px] font-semibold text-slate-200 hover:bg-white/15 disabled:opacity-40 cursor-pointer"
              title={t('Live-Belegung jetzt aktualisieren', 'Refresh live availability now')}
            >
              <RefreshCw className={`h-3 w-3 ${checkingAvail ? 'animate-spin' : ''}`} />
              {t('Belegung', 'Status')}
            </button>
          </div>

          {availabilityError && (
            <p role="status" className="text-sm text-amber-200">
              {t('Belegung derzeit unbekannt.', 'Availability currently unknown.')}
            </p>
          )}
          {currentAvail && currentAvail.total > 0 && (
            <div
              className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs font-bold num ${
                nextStopFull ? 'bg-rose-500/20 text-rose-200' : 'bg-brand-fill/15 text-brand'
              }`}
            >
              <span>
                {nextStopFull
                  ? t('⚠️ Alle Säulen aktuell belegt!', '⚠️ All stalls currently occupied!')
                  : t(
                      `✓ ${currentAvail.available} von ${currentAvail.total} CCS-Plätzen frei`,
                      `✓ ${currentAvail.available} of ${currentAvail.total} CCS stalls free`,
                    )}
              </span>
              {currentAvail.occupied > 0 && (
                <span className="text-[10px] opacity-80">
                  {currentAvail.occupied} {t('belegt', 'busy')}
                </span>
              )}
            </div>
          )}

          {nextStopFull && nextStop.alternatives.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-rose-200">
                {t('Schnelle Ausweich-Stationen:', 'Quick backup stations:')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {nextStop.alternatives.slice(0, 2).map((alt) => (
                  <button
                    key={alt.id}
                    type="button"
                    disabled={!canReplan}
                    onClick={() => replan([nextStop.station.id, alt.id])}
                    className="rounded-xl bg-inverse px-3 py-1.5 text-xs font-bold text-on-inverse hover:bg-inverse-hover cursor-pointer"
                  >
                    {t('Wechseln', 'Switch')} → {alt.operator} ({alt.maxPowerKw} kW)
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-2xl bg-card p-3.5 text-xs text-slate-300">
          {socDelta !== null && Math.abs(socDelta) >= 2
            ? t('Prognose', 'Projected SoC')
            : t('Geplanter Akkustand', 'Planned arrival SoC')}{' '}
          {t('bei', 'at')} <strong>{end.label}</strong> ·{' '}
          <strong
            className={
              projectedDestArrivalSoc < tripOptions.minDestinationSocPct
                ? 'text-amber-300'
                : 'text-brand'
            }
          >
            {projectedDestArrivalSoc} %
          </strong>
        </div>
      )}

      {/* Action Footer */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onRefreshLiveSoc()}
          className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-card text-xs font-semibold text-slate-200 hover:bg-card-hover transition cursor-pointer"
        >
          <Radio className="h-3.5 w-3.5 text-brand" />
          {connected
            ? t('Live-SoC aktualisieren', 'Refresh Live SoC')
            : t('Live-SoC einrichten', 'Set up Live SoC')}
        </button>
        {fitsGoogleMaps(visits.length) && gpsPos && (
          <a
            href={buildGoogleMapsUrl(remaining)}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-inverse text-xs font-bold text-on-inverse hover:bg-inverse-hover transition"
          >
            Google Maps <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
    </div>
  );
}
