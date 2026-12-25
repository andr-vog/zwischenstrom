import { TripReview } from './TripReview';
import { RouteComparison } from './RouteComparison';
import type { Measurement, TripCalibration } from '../../shared/calibration';
import type { LiveSocReading } from '../../shared/types';
import { itinerary, routeStatus } from '../../shared/journey';
import { minutesToDestination, stopArrivalMs } from '../../shared/journey';
import { arrivalSocBand } from '../../shared/uncertainty';
import { BackupLine } from './BackupLine';
import { backupDistance, formatStay } from '../lib/tripText';
import { AvailabilityLine, TypicalLoad } from './ChargerLive';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Ban,
  BatteryCharging,
  Car,
  Check,
  CloudRain,
  CloudSun,
  Download,
  ExternalLink,
  Flag,
  Flame,
  Gauge,
  Loader2,
  MapPin,
  MessageSquare,
  Navigation,
  Play,
  PlugZap,
  RefreshCw,
  Route as RouteIcon,
  Share2,
  Sparkles,
  Thermometer,
  ThumbsUp,
  Utensils,
  Wind,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import { getNetworkById } from '../../shared/networks';
import type {
  CalibrationEntry,
  ChargerStation,
  RoutePlanResponse,
  StationNote,
} from '../../shared/types';
import type { CarHandoffResult } from '../lib/apiClient';
import {
  buildAppleMapsUrl,
  buildGoogleMapsUrl,
  buildShareRouteUrl,
  downloadGpxFile,
  formatDuration,
} from '../lib/exportRoute';
import { ElevationSocChart } from './ElevationSocChart';
import { apiFetch, readJson } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

interface TripSummaryProps {
  status: ReturnType<typeof routeStatus>;
  outdated: boolean;
  onAdjust: () => void;
  onRetry: () => void;
  plan: RoutePlanResponse;
  minChargerSoc: number;
  currentCalibrationPct: number;
  /** Band, correction and plan multiplier the trip review calibrates (bandCalibration). */
  calibration?: TripCalibration;
  calibrationHistory?: CalibrationEntry[];
  stationNotes?: StationNote[];
  reading: LiveSocReading | null;
  capacity: number;
  reviewTrip: boolean;
  destinationReserve: number;
  bikeRackMounted?: boolean;
  departureTimeIso?: string;
  tomtomKey?: string;
  econtrolKey?: string;
  onSwapCharger: (oldId: string, newId: string) => void;
  onExcludeCharger: (chargerId: string) => void;
  /** Charge levels chosen by the driver, by charger id. */
  chargeTargets?: Record<string, number>;
  onSetChargeTarget: (chargerId: string, targetSocPct: number | null) => void;
  /** Charge level for stops without a level of their own; 0 = as much as needed. */
  standardChargeTarget?: number;
  showCosts?: boolean;
  onSetDestinationReserve: (minSocPct: number) => void;
  onSelectAlternative?: (altId: string) => void;
  onStartLiveDrive?: () => void;
  onSendToCar?: () => Promise<CarHandoffResult>;
  onSaveStationNote?: (note: StationNote | null, stationId: string) => void;
  onApplyCalibration?: (m: Measurement) => void;
}

/** What a note keeps of its charger; the server needs the position to record the load. */
function stationIdentity(station: ChargerStation) {
  const { id, name, lat, lng, networkId, operator } = station;
  return { stationId: id, name, lat, lng, networkId, operator };
}

const DESTINATION_RESERVE_CHOICES = [10, 15, 20, 25, 30, 40, 50, 60, 70, 80];
const CHARGE_TARGET_CHOICES = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100];

function socBadgeClass(soc: number): string {
  if (soc >= 40) return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
  if (soc >= 18) return 'bg-sky-500/15 text-sky-300 border-sky-500/35';
  if (soc >= 10) return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
}

export function TripSummary({
  status,
  outdated,
  onAdjust,
  onRetry,
  plan,
  minChargerSoc,
  currentCalibrationPct,
  calibration,
  calibrationHistory = [],
  stationNotes = [],
  reading,
  capacity,
  reviewTrip,
  destinationReserve,
  bikeRackMounted,
  departureTimeIso,
  tomtomKey,
  econtrolKey,
  onSwapCharger,
  onExcludeCharger,
  chargeTargets,
  onSetChargeTarget,
  standardChargeTarget = 0,
  showCosts = false,
  onSetDestinationReserve,
  onSelectAlternative,
  onStartLiveDrive,
  onSendToCar,
  onSaveStationNote,
  onApplyCalibration,
}: TripSummaryProps) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'timeline' | 'physics'>('timeline');
  const [shareCopied, setShareCopied] = useState(false);
  const [sendingToCar, setSendingToCar] = useState(false);
  const [carHandoff, setCarHandoff] = useState<CarHandoffResult | null>(null);
  const [editingNoteStationId, setEditingNoteStationId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [destChargers, setDestChargers] = useState<ChargerStation[] | null>(null);
  const [loadingDestChargers, setLoadingDestChargers] = useState(false);
  const [destChargersError, setDestChargersError] = useState<string | null>(null);
  // The summary stays mounted across re-plans (tab and note editing survive); results that
  // belong to the previous plan are reset when a new plan arrives.
  const [shownPlan, setShownPlan] = useState(plan);
  if (shownPlan !== plan) {
    setShownPlan(plan);
    setCarHandoff(null);
    setShareCopied(false);
    const d0 = shownPlan.destination;
    const d1 = plan.destination;
    if (d0.lat !== d1.lat || d0.lng !== d1.lng) {
      setDestChargers(null);
      setDestChargersError(null);
    }
  }
  const { summary, energyBreakdown, weather } = plan;

  const findNote = (stationId: string) =>
    stationNotes.find((n) => n.stationId === stationId) ?? null;

  const handleSendToCarClick = async () => {
    if (!onSendToCar || sendingToCar) return;
    setCarHandoff(null);
    setSendingToCar(true);
    try {
      const result = await onSendToCar();
      setCarHandoff(result);
    } finally {
      setSendingToCar(false);
    }
  };

  const handleLoadDestChargers = async () => {
    if (destChargers !== null) {
      setDestChargers(null);
      return;
    }
    setLoadingDestChargers(true);
    try {
      const res = await apiFetch('/api/chargers/nearby', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: (plan.roundTrip ? plan.origin : plan.destination).lat,
          lng: (plan.roundTrip ? plan.origin : plan.destination).lng,
          radiusM: 1600,
          tomtomApiKey: tomtomKey || undefined,
          econtrolApiKey: econtrolKey || undefined,
        }),
      });
      const data = await readJson<{ chargers?: ChargerStation[] }>(res);
      setDestChargersError(null);
      setDestChargers(data.chargers ?? []);
    } catch (e) {
      // An error must not read as "no chargers nearby".
      setDestChargersError(
        e instanceof Error ? e.message : 'Ladestationen konnten nicht geladen werden.',
      );
      setDestChargers(null);
    } finally {
      setLoadingDestChargers(false);
    }
  };

  const handleCopyShareLink = async () => {
    const url = buildShareRouteUrl(plan, {
      startSocPct: summary.startSocPct,
      bikeRackMounted,
      departureTimeIso,
    });
    try {
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2200);
    } catch {
      window.prompt('Routen-Link kopieren:', url);
    }
  };

  const totalPosEnergy = Math.max(
    0.1,
    energyBreakdown.aerodynamicKwh +
      energyBreakdown.rollingKwh +
      Math.max(0, energyBreakdown.elevationNetKwh) +
      energyBreakdown.hvacAndAuxKwh,
  );
  const pct = (val: number) => Math.max(0, Math.min(100, (val / totalPosEnergy) * 100));

  const visits = itinerary(plan);
  const arrivalBand = arrivalSocBand(plan);
  const finalLegKm = Math.max(0, summary.totalDistanceKm - (visits.at(-1)?.km ?? 0));
  const [accepted, setAccepted] = useState<RoutePlanResponse | null>(null);
  const missingChargers =
    status === 'unreachable' && plan.chargerProvider === 'none' && plan.chargingStops.length === 0;
  const canStart = !outdated && (status === 'ready' || (status === 'reserve' && accepted === plan));
  const departure = Date.parse(plan.departureTimeIso ?? (departureTimeIso || plan.computedAt));
  const eta = new Date(departure + summary.totalTripTimeMin * 60000);
  const clock = (at: Date) =>
    Number.isFinite(at.getTime())
      ? at.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
      : '';
  const departureDate = new Date(departure);
  const arrivalLabel =
    eta.toDateString() === departureDate.toDateString()
      ? clock(eta)
      : `${eta.toLocaleDateString('de-DE', { weekday: 'short' })} ${clock(eta)}`;
  const departsAnotherDay = departureDate.toDateString() !== new Date().toDateString();
  const departureLabel = [
    departsAnotherDay &&
      departureDate.toLocaleDateString('de-DE', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
      }),
    clock(departureDate),
  ]
    .filter(Boolean)
    .join(', ');
  const destinationMinutes = plan.roundTrip ? minutesToDestination(plan) : null;
  return (
    <div className="space-y-4">
      {/* Hero Summary Card */}
      <div className="rounded-2xl border border-slate-700/70 bg-slate-900/90 p-4 space-y-3 shadow-lg">
        {outdated ? (
          <p role="status" className="text-sm text-amber-200">
            {t('Bisheriger Plan • noch nicht aktualisiert', 'Previous plan • not yet updated')}
          </p>
        ) : (
          status !== 'ready' && (
            <div role="alert" className={status === 'reserve' ? 'text-amber-200' : 'text-rose-200'}>
              <h2 className="font-bold text-lg">
                {missingChargers
                  ? t('Ladestopp erforderlich', 'Charging stop required')
                  : status === 'reserve'
                    ? t('Reserve unterschritten', 'Below reserve target')
                    : status === 'unreachable'
                      ? t('Ziel nicht erreichbar', 'Destination unreachable')
                      : t('Route unvollständig', 'Route incomplete')}
              </h2>
              <p className="text-sm">
                {missingChargers
                  ? t(
                      'Die Reichweite reicht nicht bis zum Ziel. Für diese Strecke liegen keine passenden Ladestationen vor.',
                      'Range is not sufficient to reach the destination. No matching chargers were found along this route.',
                    )
                  : status === 'unreachable'
                    ? t(
                        'Der Akku reicht für mindestens eine Etappe nicht aus. Prüfe Startladung, Tempo oder Ladefilter.',
                        'Battery is not sufficient for at least one leg. Check start SoC, speed, or charger filters.',
                      )
                    : status === 'reserve'
                      ? t(
                          'Der berechnete Ladestand fällt unter deine Vorgabe.',
                          'Projected arrival SoC falls below your configured minimum.',
                        )
                      : t(
                          'Strecke, Zufahrt oder ein festgelegter Ladestopp konnte nicht bestätigt werden.',
                          'Route, approach, or a pinned charging stop could not be confirmed.',
                        )}
              </p>
              {missingChargers && (
                <button
                  type="button"
                  className="mt-3 min-h-11 w-full rounded-xl bg-brand-fill px-3 py-2 font-bold text-on-brand-fill"
                  onClick={onRetry}
                >
                  {t('Ladestationen erneut suchen', 'Search chargers again')}
                </button>
              )}
            </div>
          )
        )}
        {/* Top headline: Total Time + Distance + Arrival SoC */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <span className="num text-2xl max-[359px]:text-lg font-extrabold tracking-tight text-white">
                {formatDuration(summary.totalTripTimeMin)}
              </span>
              <span className="num text-sm font-semibold text-slate-300">
                {summary.totalDistanceKm.toFixed(0)} km
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-300 num">
              {plan.chargingStops.length > 0 && (
                <span>
                  {t('Fahrt', 'Drive')} {formatDuration(summary.drivingTimeMin)}
                </span>
              )}
              {Boolean(summary.stayTimeMin) && (
                <span className="text-violet-200">
                  {t('Aufenthalt', 'Stay')} {formatStay(summary.stayTimeMin!)}
                </span>
              )}
              {summary.trafficDelayMin >= 2 && (
                <span className="font-semibold text-amber-300">
                  {t(
                    `davon ${Math.round(summary.trafficDelayMin)} min Stau`,
                    `incl. ${Math.round(summary.trafficDelayMin)} min traffic`,
                  )}
                </span>
              )}

              {plan.chargingStops.length === 0 ? (
                <span className={status === 'ready' ? 'text-emerald-300' : 'text-amber-200'}>
                  {status === 'ready'
                    ? t('Ohne Ladestopp', 'No charging stop')
                    : t('Kein Ladestopp geplant', 'No charging stop planned')}
                </span>
              ) : (
                <span className="text-amber-300 font-medium">
                  {plan.chargingStops.length}× {t('Laden', 'Charging')} (
                  {formatDuration(summary.chargingTimeMin)})
                </span>
              )}
            </div>
          </div>

          <div
            className={`flex shrink-0 flex-col items-end rounded-xl border px-2.5 py-1.5 num ${socBadgeClass(
              summary.arrivalSocPct,
            )}`}
          >
            <span className="text-[10px] font-semibold uppercase tracking-wider opacity-80 max-[359px]:max-w-16 max-[359px]:text-right">
              {canStart ? `${t('Ankunft', 'Arrival')} ${arrivalLabel}` : t('Ziel', 'Arrival')}
            </span>
            <span className="text-base font-extrabold leading-tight">
              {summary.arrivalSocPct < 0 ? '—' : Math.round(summary.arrivalSocPct) + ' %'}
            </span>
            {arrivalBand && summary.arrivalSocPct >= 0 && (
              <span
                className="text-[10px] font-semibold opacity-80"
                title="In 8 von 10 Fahrten liegt der Ankunfts-Akkustand in diesem Bereich (P10–P90)."
              >
                {Math.round(arrivalBand.p10)}–{Math.round(arrivalBand.p90)} %
              </span>
            )}
          </div>
        </div>

        {/* Compact At-a-Glance Strip (Consumption, Cost, Live Weather) */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/90 pt-2.5 text-xs text-slate-300 num">
          <span className="flex items-center gap-1 rounded-lg bg-slate-950/70 px-2 py-1">
            <Gauge className="h-3.5 w-3.5 text-sky-400" />
            <strong className="text-slate-100">
              {summary.avgConsumptionKwh100.toFixed(1).replace('.', ',')}
            </strong>{' '}
            kWh/100
          </span>
          {showCosts && plan.chargingStops.length > 0 && (
            <span className="flex items-center gap-1 rounded-lg bg-slate-950/70 px-2 py-1">
              <Zap className="h-3.5 w-3.5 text-amber-400" />
              <strong className="text-emerald-300">
                ~{summary.estimatedChargingCostEur.toFixed(2).replace('.', ',')} €
              </strong>
            </span>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('physics')}
            className="flex items-center gap-1 rounded-lg bg-slate-950/70 px-2 py-1 hover:bg-slate-800 transition cursor-pointer"
            title="Details zu Wetter, Wind & Physik anzeigen"
          >
            <CloudSun className="h-3.5 w-3.5 text-sky-400" />
            <span>{weather.avgTempC.toFixed(0)} °C</span>
            {Math.abs(weather.avgHeadwindKmh) >= 3 && (
              <span className={weather.avgHeadwindKmh > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                {weather.avgHeadwindKmh > 0
                  ? t('↗ Gegenwind', '↗ Headwind')
                  : t('↘ Rückenwind', '↘ Tailwind')}{' '}
                {Math.round(Math.abs(weather.avgHeadwindKmh))}
              </span>
            )}
          </button>
        </div>

        {/* Warnings (only if present) */}
        {plan.warnings.length > 0 && (
          <details open={!missingChargers} className="space-y-1.5">
            <summary className="cursor-pointer text-sm text-amber-200">
              {t('Hinweise zur Route', 'Route notes')} ({plan.warnings.length})
            </summary>
            {plan.warnings.map((w, i) => (
              <div
                key={i}
                className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{w}</span>
              </div>
            ))}
          </details>
        )}

        {!outdated && status !== 'ready' && (
          <div className="space-y-2">
            {status === 'reserve' && (
              <label className="flex items-center gap-3 py-2 text-sm text-amber-200">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={accepted === plan}
                  onChange={(e) => setAccepted(e.target.checked ? plan : null)}
                />
                Mit reduzierter Reserve fortfahren
              </label>
            )}
            <div className="flex gap-2 text-sm font-bold">
              <button
                type="button"
                className="flex-1 rounded-xl p-3 bg-white text-slate-950"
                onClick={onAdjust}
              >
                Ladefilter ändern
              </button>
              {!missingChargers && (
                <button
                  type="button"
                  className="flex-1 rounded-xl bg-slate-800 p-3"
                  onClick={onRetry}
                >
                  Neu berechnen
                </button>
              )}
            </div>
          </div>
        )}
        {canStart && (
          <div className="space-y-2 pt-0.5">
            <div className="flex items-center gap-2">
              {onStartLiveDrive && (
                <button
                  type="button"
                  onClick={onStartLiveDrive}
                  className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-fill px-3 text-xs sm:text-sm font-extrabold text-on-brand-fill shadow-lg shadow-brand/20 hover:bg-brand-fill-hover transition cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current shrink-0" />
                  {t('Fahrt starten', 'Start drive')}
                </button>
              )}
              {onSendToCar && (
                <button
                  type="button"
                  onClick={handleSendToCarClick}
                  disabled={sendingToCar}
                  className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition cursor-pointer ${
                    carHandoff?.status === 'stored_in_kv'
                      ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                      : carHandoff?.status === 'stored_in_memory'
                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                        : 'border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
                  }`}
                  title="Route auf dem Server (Cloudflare KV) ablegen — Android Auto holt sie beim nächsten Sync ab"
                >
                  {sendingToCar ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : carHandoff?.status === 'stored_in_kv' ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <Car className="h-4 w-4" />
                  )}
                  <span>
                    {carHandoff?.status === 'stored_in_kv'
                      ? t('Am Server bereit', 'Ready on server')
                      : carHandoff?.status === 'stored_in_memory'
                        ? t('Nur lokal', 'Local only')
                        : t('An Auto', 'Send to car')}
                  </span>
                </button>
              )}
            </div>
            {carHandoff?.status === 'stored_in_kv' && (
              <p role="status" className="text-xs text-emerald-200/90">
                In Cloudflare KV gespeichert — Android Auto übernimmt die Route beim nächsten Sync
                (noch nicht vom Fahrzeug bestätigt).
              </p>
            )}
            {carHandoff?.status === 'stored_in_memory' && (
              <p role="status" className="text-xs text-amber-200/90">
                Nur im lokalen Server-Speicher abgelegt (Cloudflare KV ist in dieser Umgebung nicht
                aktiv).
              </p>
            )}
            {carHandoff?.status === 'error' && (
              <p role="alert" className="text-xs text-rose-200">
                Übergabe fehlgeschlagen: {carHandoff.error}
              </p>
            )}
            <details>
              <summary className="cursor-pointer text-center py-2 text-sm font-medium text-slate-300">
                {t('Karten, Teilen & GPX', 'Maps, Share & GPX')}
              </summary>
              <div className="flex items-center gap-2">
                {visits.length > 9 ? (
                  <span className="text-xs text-amber-200">
                    Zu viele Stopps für Google Maps. GPX verwenden.
                  </span>
                ) : (
                  <a
                    href={buildGoogleMapsUrl(plan)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25 transition"
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    Google Maps
                    <ExternalLink className="h-3 w-3 opacity-70" />
                  </a>
                )}
                <a
                  href={buildAppleMapsUrl(plan)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex h-10 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/80 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition"
                  title="In Apple Maps öffnen"
                >
                  Apple
                </a>
                <button
                  type="button"
                  onClick={handleCopyShareLink}
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition cursor-pointer ${
                    shareCopied
                      ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                      : 'border-slate-700/80 bg-slate-800/80 text-slate-200 hover:bg-slate-700'
                  }`}
                  title="Routen-Link kopieren & teilen"
                >
                  {shareCopied ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => downloadGpxFile(plan)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/80 text-slate-200 hover:bg-slate-700 transition cursor-pointer"
                  title="Route als GPX herunterladen"
                >
                  <Download className="h-4 w-4" />
                </button>
              </div>
            </details>
          </div>
        )}
      </div>

      {!outdated && onSelectAlternative && (
        <RouteComparison
          showCosts={showCosts}
          plan={plan}
          select={onSelectAlternative}
          minDestinationSocPct={destinationReserve}
          minChargerArrivalSocPct={minChargerSoc}
        />
      )}

      {/* AT/EU Toll, Section Toll & IG-L Advisories */}
      {plan.tollAdvisories && plan.tollAdvisories.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {plan.tollAdvisories.map((t) => (
            <span
              key={t.id}
              title={t.detail}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                t.kind === 'igl'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : t.kind === 'section-toll'
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                    : 'border-slate-700 bg-slate-900/90 text-slate-300'
              }`}
            >
              <span>{t.country}</span>
              <span>•</span>
              <span>{t.label}</span>
            </span>
          ))}
        </div>
      )}

      {/* Holiday Subscription Break-Even Advice ("Lohnt sich ein 1-Monats-Abo?") */}
      {showCosts && plan.subscriptionAdvice && plan.subscriptionAdvice.length > 0 && (
        <div className="flex items-start gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <div>
            <div className="font-bold text-emerald-100">Urlaubs-Abo-Tipp</div>
            <div className="text-[11px] text-emerald-200/90">
              {plan.subscriptionAdvice[0].summary}
            </div>
          </div>
        </div>
      )}

      {canStart && onApplyCalibration && (
        <details open={reviewTrip || undefined} className="rounded-xl border border-slate-700">
          <summary className="cursor-pointer p-3 text-sm font-bold text-slate-200">
            {t('Verbrauch nach der Fahrt auswerten', 'Calibrate consumption after drive')}
          </summary>
          <TripReview
            plan={plan}
            history={calibrationHistory}
            capacity={capacity}
            rack={!!bikeRackMounted}
            adjustment={calibration?.adjustment ?? currentCalibrationPct}
            calibration={calibration}
            reading={reading}
            save={onApplyCalibration}
          />
        </details>
      )}

      {/* Clean Segmented Tabs: Route & Laden | Physik & Wetter (Hick's Law / Progressive Disclosure) */}
      <div className="grid grid-cols-2 rounded-xl border border-slate-800 bg-slate-900/80 p-1">
        <button
          type="button"
          onClick={() => setActiveTab('timeline')}
          className={`flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
            activeTab === 'timeline'
              ? 'bg-slate-800 text-white shadow'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <RouteIcon className="h-3.5 w-3.5 text-emerald-400" />
          {t('Route & Laden', 'Route & Charging')}{' '}
          {plan.chargingStops.length > 0 ? `(${plan.chargingStops.length})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('physics')}
          className={`flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
            activeTab === 'physics'
              ? 'bg-slate-800 text-white shadow'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Activity className="h-3.5 w-3.5 text-sky-400" />
          {t('Physik & Wetter', 'Physics & Weather')}
        </button>
      </div>

      {/* TAB 1: Vertical Route Timeline */}
      {activeTab === 'timeline' && (
        <div className="relative pl-5 space-y-3 before:absolute before:left-[9px] before:top-3 before:bottom-3 before:w-[2px] before:bg-slate-800">
          {/* Start Node */}
          <div className="relative flex items-center justify-between gap-2 rounded-xl border border-slate-800/90 bg-slate-900/70 px-3.5 py-2.5">
            <span className="absolute -left-5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-slate-950 bg-emerald-500 text-[10px] font-black text-slate-950">
              A
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-white">{plan.origin.label}</div>
              <div className="text-[11px] text-slate-400 num">
                {t('Abfahrt', 'Departure')} {departureLabel}
              </div>
            </div>
            <span
              className={`num shrink-0 rounded-lg border px-2 py-0.5 text-xs font-bold ${socBadgeClass(
                summary.startSocPct,
              )}`}
            >
              {summary.startSocPct} %
            </span>
          </div>

          {/* Charging Stops */}
          {visits.map(({ place, stopIndex: idx, km }, i) => {
            const legKm = Math.max(0, km - (visits[i - 1]?.km ?? 0));
            if (idx < 0) {
              const stay = plan.stays?.find(
                (s) => s.label === place.label && Math.abs(s.distanceFromStartKm - km) < 1,
              );
              return (
                <div key={'via-' + i} className="space-y-2">
                  <div className="text-xs text-slate-400">
                    ↓ {Math.round(legKm)} km {t('fahren', 'drive')}
                  </div>
                  <div className="rounded-xl border border-violet-400/30 bg-violet-400/10 px-3 py-2 text-sm">
                    <div className="text-xs text-violet-200">
                      {t('Zwischenziel', 'Waypoint')} · km {Math.round(km)}
                    </div>
                    <strong>{place.label}</strong>
                    {destinationMinutes !== null && place === plan.destination && (
                      <div className="text-xs text-slate-300 num">
                        {t('Ankunft', 'Arrival')}{' '}
                        {clock(new Date(departure + destinationMinutes * 60000))}
                      </div>
                    )}
                    {stay && (
                      <div className="mt-1 text-xs text-slate-200 num">
                        {t('Aufenthalt', 'Stay')} {formatStay(stay.minutes)} ·{' '}
                        {stay.energyAddedKwh > 0
                          ? `${Math.round(stay.arrivalSocPct)} → ${Math.round(stay.departureSocPct)} % (+${stay.energyAddedKwh.toFixed(1).replace('.', ',')} kWh, ${String(stay.chargePowerKw).replace('.', ',')} kW)`
                          : `${t('Akku', 'Battery')} ${Math.round(stay.arrivalSocPct)} %`}
                      </div>
                    )}
                  </div>
                </div>
              );
            }
            const stop = plan.chargingStops[idx];
            const net = getNetworkById(stop.station.networkId);
            const avail = stop.station.availability;

            const stNote = findNote(stop.station.id);
            const am = stop.nearbyAmenities;
            const amenityPills = am
              ? [
                  am.restroom ? t('🚻 WC', '🚻 Restroom') : null,
                  am.restaurant ? t('🍽️ Essen', '🍽️ Food') : null,
                  am.fastFood && !am.restaurant ? t('🍔 Imbiss', '🍔 Fast food') : null,
                  am.cafe ? t('☕ Kaffee', '☕ Coffee') : null,
                  am.supermarket ? t('🛒 Markt', '🛒 Market') : null,
                  am.shelter ? t('⛱️ Dach', '⛱️ Canopy') : null,
                ].filter((x): x is string => Boolean(x))
              : [];
            return (
              <div key={i} className="space-y-2">
                <div className="pl-1 text-[11px] font-medium text-slate-400 num">
                  ↓ {legKm.toFixed(0)} km {t('fahren', 'drive')}
                </div>

                <div className="relative rounded-2xl border border-amber-500/25 bg-slate-900/95 p-3.5 space-y-2.5 shadow">
                  <span className="absolute -left-5 top-4 flex h-5 w-5 items-center justify-center rounded-full border-2 border-slate-950 bg-amber-400 text-[10px] font-black text-slate-950">
                    ⚡
                  </span>

                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-bold text-white">
                          {stop.station.name}
                        </span>
                        {net && (
                          <span
                            className="rounded-md px-1.5 py-0.5 text-[10px] font-bold text-white"
                            style={{ backgroundColor: `${net.color}dd` }}
                          >
                            {net.name}
                          </span>
                        )}
                        {stop.isMealBreakStop && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                            <Utensils className="h-2.5 w-2.5" /> {t('Pause', 'Break')}
                          </span>
                        )}
                        {stNote?.rating === 'favorite' && (
                          <span className="rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                            ★ {t('Favorit', 'Favorite')}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-400 num">
                        {stop.station.operator} • max. {stop.station.maxPowerKw} kW CCS • km{' '}
                        {Math.round(stop.distanceFromStartKm)}
                        {stop.detourKm > 0.5 && ` (+${stop.detourKm.toFixed(1)} km)`}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {avail && avail.total > 0 && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-bold num ${
                            avail.stale
                              ? 'bg-slate-500/15 text-slate-300 border border-slate-500/35'
                              : avail.available > 0
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                                : 'bg-rose-500/15 text-rose-300 border border-rose-500/35'
                          }`}
                        >
                          {avail.available}/{avail.total} {t('frei', 'free')}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onExcludeCharger(stop.station.id)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 text-slate-400 hover:border-rose-500/50 hover:text-rose-300 transition cursor-pointer"
                        title={t(
                          'Diesen Lader ausschließen & neu planen',
                          'Exclude this charger & replan',
                        )}
                      >
                        <Ban className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {avail && avail.total > 0 && <AvailabilityLine status={avail} />}
                  {stNote?.rating === 'favorite' && (
                    <TypicalLoad
                      station={stop.station}
                      arrivalMs={stopArrivalMs(plan, idx, departure)}
                    />
                  )}

                  {/* Charge Progress Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-950/90 px-3 py-2 text-xs num">
                    <div className="flex items-center gap-1.5 font-bold">
                      <span className="text-amber-300">{Math.round(stop.arrivalSocPct)} %</span>
                      <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                      <span className="text-emerald-400">{Math.round(stop.departureSocPct)} %</span>
                      <span className="font-normal text-slate-400">
                        (+{stop.energyAddedKwh.toFixed(1)} kWh)
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-bold text-amber-300">
                        ~{Math.round(stop.chargeTimeMin)} Min
                      </span>
                      {showCosts && (
                        <span className="font-semibold text-emerald-300">
                          ~{stop.estimatedCostEur.toFixed(2).replace('.', ',')} €
                        </span>
                      )}
                      <span className="hidden sm:flex items-center gap-1 text-slate-400">
                        <Flame className="h-3 w-3 text-orange-400" /> Ø{' '}
                        {Math.round(stop.avgChargePowerKw)} kW
                      </span>
                    </div>
                  </div>

                  <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl bg-slate-950/90 px-3 text-xs">
                    <span className="font-semibold text-slate-200">
                      {t('Laden bis', 'Charge to')}
                    </span>
                    <select
                      className="min-h-9 rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm font-bold text-white num"
                      value={chargeTargets?.[stop.station.id] ?? ''}
                      disabled={outdated}
                      onChange={(e) =>
                        onSetChargeTarget(
                          stop.station.id,
                          e.target.value === '' ? null : Number(e.target.value),
                        )
                      }
                    >
                      <option value="">
                        {standardChargeTarget && stop !== plan.chargingStops.at(-1)
                          ? `Standard (${standardChargeTarget} %)`
                          : t('Nach Bedarf', 'As needed')}
                      </option>
                      {CHARGE_TARGET_CHOICES.map((pct) => (
                        <option key={pct} value={pct}>
                          {pct} %
                        </option>
                      ))}
                    </select>
                  </label>

                  {/* Real Nearby Amenities (250m OSM) + LFP Preconditioning + Idle Fee Warning */}
                  {(amenityPills.length > 0 || (am?.highlights?.length ?? 0) > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {amenityPills.map((pill) => (
                        <span
                          key={pill}
                          className="rounded-full bg-slate-800/90 px-2 py-0.5 text-slate-200"
                        >
                          {pill}
                        </span>
                      ))}
                      {am?.highlights && am.highlights.length > 0 && (
                        <span className="truncate text-[10px] text-slate-400">
                          ({am.highlights.join(', ')})
                        </span>
                      )}
                    </div>
                  )}

                  {(stop.preconditioningRecommendedMinBefore ?? 0) > 0 && (
                    <div className="flex items-start gap-1.5 rounded-xl border border-orange-500/30 bg-orange-500/10 px-2.5 py-1.5 text-[11px] text-orange-200">
                      <Flame className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-400" />
                      <span>
                        {stop.coldBatteryWarning ||
                          `Winter-Tipp: Akku ca. ${stop.preconditioningRecommendedMinBefore} Min vorher vorheizen${stop.preconditioningEnergyKwh ? ` (~${stop.preconditioningEnergyKwh.toFixed(1)} kWh)` : ''}.`}
                      </span>
                    </div>
                  )}

                  {showCosts && stop.bestCardQuote?.idleFeeWarning && (
                    <div className="flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>{stop.bestCardQuote.idleFeeWarning}</span>
                    </div>
                  )}

                  {/* Best Card Recommendation + E-Control Live Ad-hoc + 1-Click Verification Links */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {showCosts && stop.bestCardQuote && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 font-semibold text-emerald-200">
                          {t('Beste Karte:', 'Best card:')} {stop.bestCardQuote.cardName} (
                          {stop.bestCardQuote.billingLabel})
                        </span>
                      )}
                      {showCosts &&
                        stop.adHocQuote &&
                        stop.bestCardQuote &&
                        !stop.bestCardQuote.isAdHoc &&
                        stop.adHocQuote.estimatedCostEur >
                          stop.bestCardQuote.estimatedCostEur + 0.5 && (
                          <span className="text-slate-400 num">
                            Ad-hoc {stop.adHocQuote.estimatedCostEur.toFixed(2).replace('.', ',')} €
                          </span>
                        )}
                    </div>
                    <div className="flex items-center gap-2.5">
                      {showCosts && (
                        <a
                          href={`https://www.chargeprice.app/?poi_lat=${stop.station.lat.toFixed(5)}&poi_lng=${stop.station.lng.toFixed(5)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 text-sky-400 hover:text-sky-300 font-semibold"
                          title="Alle Ladekarten-Tarife vergleichen"
                        >
                          Chargeprice <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${stop.station.name} ${stop.station.lat.toFixed(5)},${stop.station.lng.toFixed(5)}`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-slate-300 hover:text-white font-semibold"
                        title="Google Maps Bewertungen & StreetView prüfen"
                      >
                        {t('Bewertungen', 'Reviews')} <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                      <a
                        href={`https://www.plugshare.com/?latitude=${stop.station.lat.toFixed(5)}&longitude=${stop.station.lng.toFixed(5)}&spanLat=0.02&spanLng=0.02`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-emerald-400 hover:text-emerald-300 font-semibold"
                        title="Station auf PlugShare prüfen"
                      >
                        PlugShare <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    </div>
                  </div>

                  <BackupLine backup={stop.alternatives[0]} />

                  <details>
                    <summary className="cursor-pointer py-2 text-sm text-slate-200">
                      {t('Notizen & alternative Lader', 'Notes & backup chargers')} (
                      {stop.alternatives.length})
                    </summary>
                    {/* Personal Station Note / Favorite / Permanent Blacklist */}
                    {onSaveStationNote && (
                      <div className="space-y-1.5 pt-0.5 border-t border-slate-800/80">
                        {stNote?.note && editingNoteStationId !== stop.station.id && (
                          <div className="rounded-lg bg-slate-950/70 px-2.5 py-1.5 text-[11px] text-slate-300">
                            📝 {stNote.note}
                          </div>
                        )}
                        {editingNoteStationId === stop.station.id ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={noteDraft}
                              onChange={(e) => setNoteDraft(e.target.value)}
                              placeholder="z. B. Gute Bäckerei, gut mit Fahrradträger..."
                              className="h-8 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 text-xs text-white outline-none focus:border-emerald-400"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                onSaveStationNote(
                                  {
                                    ...stationIdentity(stop.station),
                                    rating: stNote?.rating ?? 'note',
                                    note: noteDraft.trim(),
                                    updatedAt: new Date().toISOString(),
                                  },
                                  stop.station.id,
                                );
                                setEditingNoteStationId(null);
                              }}
                              className="h-8 rounded-lg bg-brand-fill px-2.5 text-xs font-bold text-on-brand-fill cursor-pointer"
                            >
                              OK
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() =>
                                onSaveStationNote(
                                  stNote?.rating === 'favorite'
                                    ? null
                                    : {
                                        ...stationIdentity(stop.station),
                                        rating: 'favorite',
                                        note: stNote?.note ?? '',
                                        updatedAt: new Date().toISOString(),
                                      },
                                  stop.station.id,
                                )
                              }
                              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold transition cursor-pointer ${
                                stNote?.rating === 'favorite'
                                  ? 'bg-amber-400/20 text-amber-300'
                                  : 'bg-slate-800/70 text-slate-300 hover:text-amber-300'
                              }`}
                            >
                              <ThumbsUp className="h-3 w-3" />
                              {stNote?.rating === 'favorite'
                                ? t('Lieblingslader', 'Favorite')
                                : t('Merken', 'Save')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingNoteStationId(stop.station.id);
                                setNoteDraft(stNote?.note ?? '');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-800/70 px-2 py-1 text-slate-300 hover:text-white transition cursor-pointer"
                            >
                              <MessageSquare className="h-3 w-3" />
                              {stNote?.note ? t('Notiz ändern', 'Edit note') : t('Notiz', 'Note')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onSaveStationNote(
                                  {
                                    ...stationIdentity(stop.station),
                                    rating: 'avoid',
                                    note:
                                      stNote?.note ||
                                      t('Dauerhaft gemieden', 'Permanently avoided'),
                                    updatedAt: new Date().toISOString(),
                                  },
                                  stop.station.id,
                                );
                                onExcludeCharger(stop.station.id);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-800/70 px-2 py-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300 transition cursor-pointer"
                              title={t(
                                'Dauerhaft auf deine Blacklist setzen (über alle Geräte synchronisiert)',
                                'Permanently blacklist this charger (synced across devices)',
                              )}
                            >
                              <Ban className="h-3 w-3" /> {t('Nie wieder', 'Never again')}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Nearby 1-Click Alternatives */}
                    {stop.alternatives.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="flex items-center gap-1 text-slate-400">
                          <RefreshCw className="h-3 w-3" /> {t('Tauschen:', 'Swap:')}
                        </span>
                        {stop.alternatives.slice(0, 3).map((alt) => (
                          <button
                            key={alt.id}
                            type="button"
                            onClick={() => onSwapCharger(stop.station.id, alt.id)}
                            className="rounded-lg border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300 transition cursor-pointer"
                          >
                            {alt.operator} ({alt.maxPowerKw} kW, {backupDistance(alt.offsetKm)},{' '}
                            {Math.round(alt.arrivalSocPct)} %)
                          </button>
                        ))}
                      </div>
                    )}
                  </details>
                </div>
              </div>
            );
          })}

          {/* Final Leg & Destination Node */}
          <div className="pl-1 text-[11px] font-medium text-slate-400 num">
            ↓ {finalLegKm.toFixed(0)} km {t('fahren', 'drive')}
          </div>
          <div className="relative rounded-xl border border-slate-800/90 bg-slate-900/70 px-3.5 py-2.5 space-y-2.5">
            <span className="absolute -left-5 top-3.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-slate-950 bg-sky-400 text-[10px] font-black text-slate-950">
              <Flag className="h-2.5 w-2.5" />
            </span>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-white">
                  {plan.roundTrip
                    ? `${plan.origin.label} (${t('über', 'via')} ${plan.destination.label})`
                    : plan.destination.label}
                </div>
                <div className="text-[11px] text-slate-400 num">
                  {t('Gesamt', 'Total')} {summary.totalEnergyConsumedKwh.toFixed(1)} kWh{' '}
                  {t('verbraucht', 'used')}
                </div>
              </div>
              <span
                className={`num shrink-0 rounded-lg border px-2 py-0.5 text-xs font-bold ${socBadgeClass(
                  summary.arrivalSocPct,
                )}`}
              >
                {summary.arrivalSocPct < 0 ? '—' : Math.round(summary.arrivalSocPct) + ' %'}
              </span>
            </div>

            <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl bg-slate-950/90 px-3 text-xs">
              <span className="font-semibold text-slate-200">
                {t('Ankommen mit mindestens', 'Arrive with at least')}
              </span>
              <select
                className="min-h-9 rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm font-bold text-white num"
                value={destinationReserve}
                disabled={outdated}
                onChange={(e) => onSetDestinationReserve(Number(e.target.value))}
              >
                {[...new Set([...DESTINATION_RESERVE_CHOICES, destinationReserve])]
                  .sort((a, b) => a - b)
                  .map((pct) => (
                    <option key={pct} value={pct}>
                      {pct} %
                    </option>
                  ))}
              </select>
            </label>

            {/* Destination Charger Finder ("Lader am Ziel") */}
            <button
              type="button"
              onClick={handleLoadDestChargers}
              disabled={loadingDestChargers}
              className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-slate-800/90 text-[11px] font-semibold text-sky-300 hover:bg-slate-800 transition cursor-pointer"
            >
              {loadingDestChargers ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PlugZap className="h-3.5 w-3.5" />
              )}
              <span>
                {destChargers !== null
                  ? t(
                      `Lader am Ziel ausblenden (${destChargers.length})`,
                      `Hide destination chargers (${destChargers.length})`,
                    )
                  : t(
                      'Lader am Ziel suchen (AC & DC im 1,5-km-Radius)',
                      'Find chargers at destination (AC & DC within 1.5 km)',
                    )}
              </span>
            </button>

            {destChargersError && (
              <p role="alert" className="mt-2 text-xs text-red-400">
                {destChargersError}
              </p>
            )}
            {destChargers !== null && (
              <div className="space-y-1.5 pt-1">
                {destChargers.length === 0 ? (
                  <div className="text-[11px] text-slate-400 text-center py-1">
                    {t(
                      'Keine öffentlichen Lader im 1,5-km-Radius gefunden — plane ggf. 40 % Ziel-SoC ein!',
                      'No public chargers found within 1.5 km — consider setting a higher destination SoC.',
                    )}
                  </div>
                ) : (
                  destChargers.slice(0, 6).map((ch) => (
                    <div
                      key={ch.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/80 px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-slate-100">{ch.name}</div>
                        <div className="text-[10px] text-slate-400 num">
                          {ch.operator} • {ch.maxPowerKw} kW ({ch.connectorTypes.join('/')}) •{' '}
                          {ch.distanceFromRouteKm.toFixed(1)} km
                          {showCosts && ch.adHocPrice?.pricePerKwhEur
                            ? ` • Ad-hoc ${ch.adHocPrice.pricePerKwhEur.toFixed(2).replace('.', ',')} €/kWh`
                            : ''}
                        </div>
                      </div>
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${ch.lat.toFixed(5)},${ch.lng.toFixed(5)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 text-sky-400 hover:text-sky-300"
                        title="In Google Maps zeigen"
                      >
                        <MapPin className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Full Physics, Elevation, Weather & Energy Breakdown (all details preserved!) */}
      {activeTab === 'physics' && (
        <div className="space-y-3">
          {/* Interactive Elevation & SoC Sawtooth Chart */}
          <ElevationSocChart profile={plan.profile} minChargerSoc={minChargerSoc} />

          {/* Weather & Wind Detail Card */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-bold text-slate-100">
                <CloudSun className="h-4 w-4 text-sky-400" />
                {t('Wetter & Wind entlang der Route', 'Weather & Wind Along Route')}
              </span>
              <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                {weather.source === 'open-meteo'
                  ? t('Open-Meteo Stündlich', 'Open-Meteo Hourly')
                  : t('Manuell simuliert', 'Manual simulation')}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs num">
              <div className="rounded-xl bg-slate-950/80 p-2.5">
                <div className="flex items-center gap-1 text-[11px] text-slate-400">
                  <Thermometer className="h-3 w-3 text-rose-400" /> {t('Temperatur', 'Temperature')}
                </div>
                <div className="mt-0.5 font-bold text-white">
                  Ø {weather.avgTempC.toFixed(0)} °C
                </div>
                <div className="text-[10px] text-slate-400">
                  {weather.minTempC.toFixed(0)}° {t('bis', 'to')} {weather.maxTempC.toFixed(0)}°
                </div>
              </div>

              <div className="rounded-xl bg-slate-950/80 p-2.5">
                <div className="flex items-center gap-1 text-[11px] text-slate-400">
                  <Wind className="h-3 w-3 text-sky-400" /> {t('Windvektor', 'Wind vector')}
                </div>
                <div
                  className={`mt-0.5 font-bold ${
                    weather.avgHeadwindKmh > 4
                      ? 'text-amber-300'
                      : weather.avgHeadwindKmh < -4
                        ? 'text-emerald-300'
                        : 'text-white'
                  }`}
                >
                  {Math.abs(weather.avgHeadwindKmh) < 3
                    ? t('Windstill', 'Calm')
                    : weather.avgHeadwindKmh > 0
                      ? `+${Math.round(weather.avgHeadwindKmh)} km/h`
                      : `-${Math.round(Math.abs(weather.avgHeadwindKmh))} km/h`}
                </div>
                <div className="text-[10px] text-slate-400">
                  {weather.avgHeadwindKmh >= 3
                    ? t('Gegenwind', 'Headwind')
                    : weather.avgHeadwindKmh <= -3
                      ? t('Rückenwind', 'Tailwind')
                      : `Max ${Math.round(weather.maxWindKmh)} km/h`}
                </div>
              </div>

              <div className="rounded-xl bg-slate-950/80 p-2.5">
                <div className="flex items-center gap-1 text-[11px] text-slate-400">
                  <CloudRain className="h-3 w-3 text-indigo-400" /> {t('Fahrbahn', 'Road')}
                </div>
                <div className="mt-0.5 font-bold text-white">
                  {weather.precipitationMm > 0.2 ? t('Nass', 'Wet') : t('Trocken', 'Dry')}
                </div>
                <div className="text-[10px] text-slate-400">
                  {weather.precipitationMm.toFixed(1)} mm/h
                </div>
              </div>
            </div>
          </div>

          {/* Physics Energy Breakdown */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs num">
              <span className="flex items-center gap-1.5 font-bold text-slate-100">
                <BatteryCharging className="h-4 w-4 text-emerald-400" />
                {t('Physik-Energiebilanz', 'Physics Energy Breakdown')} (
                {summary.totalEnergyConsumedKwh.toFixed(1)} kWh)
              </span>
              <span className="text-emerald-400 font-semibold">
                {t('Reku', 'Regen')} -{energyBreakdown.regenRecoveredKwh.toFixed(1)} kWh
              </span>
            </div>

            <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                style={{ width: `${pct(energyBreakdown.aerodynamicKwh)}%` }}
                className="bg-sky-500"
                title={`Luftwiderstand inkl. Wind: ${energyBreakdown.aerodynamicKwh.toFixed(1)} kWh`}
              />
              <div
                style={{ width: `${pct(energyBreakdown.rollingKwh)}%` }}
                className="bg-indigo-400"
                title={`Rollwiderstand: ${energyBreakdown.rollingKwh.toFixed(1)} kWh`}
              />
              <div
                style={{ width: `${pct(Math.max(0, energyBreakdown.elevationNetKwh))}%` }}
                className="bg-amber-400"
                title={`Höhenprofil (netto): ${energyBreakdown.elevationNetKwh.toFixed(1)} kWh`}
              />
              <div
                style={{ width: `${pct(energyBreakdown.hvacAndAuxKwh)}%` }}
                className="bg-rose-400"
                title={`Wärmepumpe / Klima / Bordelektronik: ${energyBreakdown.hvacAndAuxKwh.toFixed(1)} kWh`}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs text-slate-300 num">
              <div className="flex items-center justify-between rounded-xl bg-slate-950/75 px-2.5 py-1.5">
                <span className="flex items-center gap-1.5 text-slate-400">
                  <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />{' '}
                  {t('Luft & Wind', 'Aero & Wind')}
                </span>
                <span className="font-bold">
                  {energyBreakdown.aerodynamicKwh.toFixed(1)} kWh
                  {Math.abs(energyBreakdown.windImpactKwh) >= 0.4 && (
                    <span
                      className={`ml-1 text-[10px] ${
                        energyBreakdown.windImpactKwh > 0 ? 'text-amber-300' : 'text-emerald-300'
                      }`}
                    >
                      ({energyBreakdown.windImpactKwh > 0 ? '+' : ''}
                      {energyBreakdown.windImpactKwh.toFixed(1)})
                    </span>
                  )}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-slate-950/75 px-2.5 py-1.5">
                <span className="flex items-center gap-1.5 text-slate-400">
                  <span className="h-2.5 w-2.5 rounded-full bg-indigo-400" />{' '}
                  {t('Rollwiderstand', 'Rolling')}
                </span>
                <span className="font-bold">{energyBreakdown.rollingKwh.toFixed(1)} kWh</span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-slate-950/75 px-2.5 py-1.5">
                <span className="flex items-center gap-1.5 text-slate-400">
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />{' '}
                  {t('Höhe (netto)', 'Elevation (net)')}
                </span>
                <span className="font-bold">
                  {energyBreakdown.elevationNetKwh >= 0 ? '+' : ''}
                  {energyBreakdown.elevationNetKwh.toFixed(1)} kWh
                </span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-slate-950/75 px-2.5 py-1.5">
                <span className="flex items-center gap-1.5 text-slate-400">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />{' '}
                  {t('Wärmepumpe/Aux', 'HVAC / Aux')}
                </span>
                <span className="font-bold">{energyBreakdown.hvacAndAuxKwh.toFixed(1)} kWh</span>
              </div>
            </div>
          </div>

          {/* Data Sources Footer */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-0.5 text-slate-300">
              Routing: {plan.routingProvider === 'tomtom' ? 'TomTom Live-Traffic' : 'OSRM'}
            </span>
            <span className="rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-0.5 text-slate-300">
              {t('Lader:', 'Chargers:')}{' '}
              {plan.chargerProvider === 'mixed'
                ? t('Mehrere Quellen', 'Multiple sources')
                : plan.chargerProvider === 'tomtom'
                  ? t('TomTom Live-Belegung', 'TomTom live status')
                  : plan.chargerProvider === 'none'
                    ? t('Keine Daten', 'No data')
                    : plan.chargerProvider === 'ocm'
                      ? 'Open Charge Map'
                      : 'OpenStreetMap'}
            </span>
            {plan.reroutedThroughChargers && (
              <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-300">
                {t('Re-Routing inkl. Lader aktiv', 'Charger-aware routing active')}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
