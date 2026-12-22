import {
  AlertTriangle,
  BatteryCharging,
  Calculator,
  CheckCircle2,
  Droplets,
  Gauge,
  Music,
  Navigation,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  SkipForward,
  Sliders,
  Smartphone,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { calculateBolusWizard } from './bolusWizard';
import type { RoutePlanResponse } from '../../shared/types';
import { useDialog } from '../lib/useDialog';

interface AndroidAutoDemoModalProps {
  plan: RoutePlanResponse | null;
  vehicleName: string;
  startSocPct: number;
  onClose: () => void;
}

type TrendKey =
  'DoubleUp' | 'SingleUp' | 'FortyFiveUp' | 'Flat' | 'FortyFiveDown' | 'SingleDown' | 'DoubleDown';

type CarScreenMode = 'navigation' | 'wizard' | 'confirm';

const TRENDS: Array<{
  key: TrendKey;
  arrow: string;
  label: string;
  deltaMgDl: number;
}> = [
  { key: 'DoubleUp', arrow: '⇈', label: 'Stark steigend', deltaMgDl: 14 },
  { key: 'SingleUp', arrow: '↑', label: 'Steigend', deltaMgDl: 8 },
  { key: 'FortyFiveUp', arrow: '↗', label: 'Leicht steigend', deltaMgDl: 4 },
  { key: 'Flat', arrow: '→', label: 'Stabil', deltaMgDl: 1 },
  { key: 'FortyFiveDown', arrow: '↘', label: 'Leicht fallend', deltaMgDl: -4 },
  { key: 'SingleDown', arrow: '↓', label: 'Fallend', deltaMgDl: -9 },
  { key: 'DoubleDown', arrow: '⇊', label: 'Stark fallend', deltaMgDl: -16 },
];

function formatGlucose(mgDl: number, unit: 'mg/dL' | 'mmol/L'): string {
  return unit === 'mmol/L' ? (mgDl / 18.0182).toFixed(1) : String(Math.round(mgDl));
}

function formatDelta(deltaMgDl: number, unit: 'mg/dL' | 'mmol/L'): string {
  const sign = deltaMgDl >= 0 ? '+' : '';
  return unit === 'mmol/L'
    ? `${sign}${(deltaMgDl / 18.0182).toFixed(1)}`
    : `${sign}${Math.round(deltaMgDl)}`;
}

export function AndroidAutoDemoModal({
  plan,
  vehicleName,
  startSocPct,
  onClose,
}: AndroidAutoDemoModalProps) {
  const dialogRef = useDialog(onClose);
  // Car UI screen mode (Map/HUD vs Bolus Wizard vs 2-Step Confirm)
  const [screenMode, setScreenMode] = useState<CarScreenMode>('navigation');

  // Glucose / AAPS state
  const [glucoseMgDl, setGlucoseMgDl] = useState(124);
  const [trendKey, setTrendKey] = useState<TrendKey>('Flat');
  const [unit, setUnit] = useState<'mg/dL' | 'mmol/L'>('mg/dL');
  const [iobUnits, setIobUnits] = useState(1.1);
  const [cobGrams, setCobGrams] = useState(0);
  const [minutesAgo, setMinutesAgo] = useState(1);
  const [lowThresholdMgDl, setLowThresholdMgDl] = useState(75);
  const [highThresholdMgDl] = useState(180);

  // AAPS Profile & Bolus Wizard state
  const [icrGramsPerUnit, setIcrGramsPerUnit] = useState(10);
  const [isfMgDlPerUnit, setIsfMgDlPerUnit] = useState(40);
  const [targetBgMgDl, setTargetBgMgDl] = useState(110);
  const [maxBolusUnits, setMaxBolusUnits] = useState(8.0);
  const [wizardCarbs, setWizardCarbs] = useState(30);
  const [includeBgCorr, setIncludeBgCorr] = useState(true);
  const [includeIob, setIncludeIob] = useState(true);
  const [includeCob, setIncludeCob] = useState(false);
  const [manualAdjustU, setManualAdjustU] = useState(0);
  const [sentFeedback, setSentFeedback] = useState<string | null>(null);

  // Cockpit / HUD sync & simulated drive
  const [directInsulinEnabled, setDirectInsulinEnabled] = useState(false);
  const [hudSyncEnabled, setHudSyncEnabled] = useState(true);
  const [playing, setPlaying] = useState(true);
  const [progressPct, setProgressPct] = useState(18);
  const [nightscoutUrl, setNightscoutUrl] = useState('');
  const [nsStatus, setNsStatus] = useState<string | null>(null);

  const trend = TRENDS.find((t) => t.key === trendKey) ?? TRENDS[3];

  const wizardCalc = useMemo(
    () =>
      calculateBolusWizard(
        {
          carbsGrams: wizardCarbs,
          currentBgMgDl: glucoseMgDl,
          iobUnits,
          cobGrams,
          includeBgCorrection: includeBgCorr,
          includeIob,
          includeCob,
          manualAdjustUnits: manualAdjustU,
        },
        {
          icrGramsPerUnit,
          isfMgDlPerUnit,
          targetBgMgDl,
          pumpStepUnits: 0.05,
          maxBolusUnits,
          lowGuardMgDl: lowThresholdMgDl,
        },
      ),
    [
      wizardCarbs,
      glucoseMgDl,
      iobUnits,
      cobGrams,
      includeBgCorr,
      includeIob,
      includeCob,
      manualAdjustU,
      icrGramsPerUnit,
      isfMgDlPerUnit,
      targetBgMgDl,
      maxBolusUnits,
      lowThresholdMgDl,
    ],
  );

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setProgressPct((p) => (p >= 100 ? 0 : Number((p + 0.7).toFixed(1))));
    }, 350);
    return () => clearInterval(id);
  }, [playing]);

  const simState = useMemo(() => {
    const totalKm = plan?.summary.totalDistanceKm ?? 296;
    const currentKm = (progressPct / 100) * totalKm;
    const remainingKm = Math.max(0, totalKm - currentKm);

    let currentSoc = Math.max(8, Math.round(startSocPct - progressPct * 0.65));
    let currentSpeedKmh = 126;
    let nextStopName = 'IONITY St. Valentin (350 kW)';
    let distToNextStopKm = Math.max(0, 165 - currentKm);
    let nextStopArrivalSoc = 18;
    let nextStopChargeMin = 19;

    if (plan && plan.profile.length > 1) {
      let closest = plan.profile[0];
      let bestDiff = Infinity;
      for (const pt of plan.profile) {
        const diff = Math.abs(pt.distanceKm - currentKm);
        if (diff < bestDiff) {
          bestDiff = diff;
          closest = pt;
        }
      }
      currentSoc = Math.max(1, Math.round(closest.socPct));
      currentSpeedKmh = Math.round(closest.speedKmh || 120);

      const upcomingStop = plan.chargingStops.find((s) => s.distanceFromStartKm > currentKm + 1);
      if (upcomingStop) {
        nextStopName = `${upcomingStop.station.name} (${upcomingStop.station.maxPowerKw} kW)`;
        distToNextStopKm = Math.max(0, upcomingStop.distanceFromStartKm - currentKm);
        nextStopArrivalSoc = Math.round(upcomingStop.arrivalSocPct);
        nextStopChargeMin = Math.round(upcomingStop.chargeTimeMin);
      } else {
        nextStopName = `Ziel: ${plan.destination.label}`;
        distToNextStopKm = remainingKm;
        nextStopArrivalSoc = Math.round(plan.summary.arrivalSocPct);
        nextStopChargeMin = 0;
      }
    }

    const etaMin = Math.round((remainingKm / Math.max(60, currentSpeedKmh)) * 60);
    const nextTurnDistM = Math.max(150, Math.round((distToNextStopKm % 4.5) * 1000));
    const roadLabel = plan
      ? `A1 Richtung ${plan.destination.label.split(',')[0]}`
      : 'A1 Westautobahn Richtung Salzburg';

    return {
      totalKm,
      currentKm,
      remainingKm,
      currentSoc,
      currentSpeedKmh,
      nextStopName,
      distToNextStopKm,
      nextStopArrivalSoc,
      nextStopChargeMin,
      etaMin,
      nextTurnDistM,
      roadLabel,
    };
  }, [plan, progressPct, startSocPct]);

  const isHypo = glucoseMgDl <= lowThresholdMgDl;
  const isFallingFastNearLow =
    glucoseMgDl <= lowThresholdMgDl + 20 &&
    (trendKey === 'SingleDown' || trendKey === 'DoubleDown');
  const isHyper = glucoseMgDl >= highThresholdMgDl;

  const glucoseTheme = isHypo
    ? { bg: 'bg-rose-600/95', border: 'border-rose-300', text: 'text-white' }
    : isFallingFastNearLow || isHyper
      ? { bg: 'bg-amber-500/95', border: 'border-amber-200', text: 'text-slate-950' }
      : { bg: 'bg-emerald-600/95', border: 'border-emerald-300', text: 'text-white' };

  const showCarAlert = isHypo || isFallingFastNearLow;

  const handleConfirmSendAaps = () => {
    const units = directInsulinEnabled ? wizardCalc.recommendedUnits : 0;
    const carbs = wizardCarbs;
    if (units > 0) {
      setIobUnits((prev) => Number((prev + units).toFixed(2)));
    }
    setCobGrams((prev) => prev + carbs);
    setSentFeedback(
      units > 0
        ? `AAPS Bolus-Befehl gesendet: ${units.toFixed(2)} U Bolus + ${carbs} g KH!`
        : `Nur Kohlenhydrate erfasst: ${carbs} g KH (kein Insulin — Direktabgabe in Settings AUS).`,
    );
    setManualAdjustU(0);
    setScreenMode('navigation');
    setTimeout(() => setSentFeedback(null), 6500);
  };

  const fetchNightscoutLive = async () => {
    const clean = nightscoutUrl.trim().replace(/\/+$/, '');
    if (!clean) return;
    setNsStatus('Lade Nightscout (BZ + Profil)...');
    try {
      const [entriesRes, profileRes] = await Promise.all([
        fetch(`${clean}/api/v1/entries.json?count=2`),
        fetch(`${clean}/api/v1/profile.json?count=1`).catch(() => null),
      ]);
      if (!entriesRes.ok) throw new Error(`HTTP ${entriesRes.status}`);
      const arr = (await entriesRes.json()) as Array<{
        sgv?: number;
        direction?: string;
        date?: number;
      }>;
      const latest = arr[0];
      if (!latest?.sgv) throw new Error('Keine sgv-Werte gefunden.');
      setGlucoseMgDl(Math.round(latest.sgv));
      if (latest.direction && TRENDS.some((t) => t.key === latest.direction)) {
        setTrendKey(latest.direction as TrendKey);
      }
      if (latest.date) {
        setMinutesAgo(Math.max(0, Math.round((Date.now() - latest.date) / 60000)));
      }
      if (profileRes && profileRes.ok) {
        const profArr = (await profileRes.json()) as Array<{
          defaultProfile?: string;
          store?: Record<
            string,
            {
              carbratio?: Array<{ value: number }>;
              sens?: Array<{ value: number }>;
              target_low?: Array<{ value: number }>;
              target_high?: Array<{ value: number }>;
            }
          >;
        }>;
        const activeName = profArr[0]?.defaultProfile;
        const store = activeName ? profArr[0]?.store?.[activeName] : undefined;
        const cr = store?.carbratio?.[0]?.value;
        const sens = store?.sens?.[0]?.value;
        const tLow = store?.target_low?.[0]?.value;
        const tHigh = store?.target_high?.[0]?.value;
        if (cr) setIcrGramsPerUnit(cr);
        if (sens) setIsfMgDlPerUnit(sens < 20 ? Math.round(sens * 18.0182) : Math.round(sens));
        if (tLow && tHigh) {
          const avg = (tLow + tHigh) / 2;
          setTargetBgMgDl(avg < 20 ? Math.round(avg * 18.0182) : Math.round(avg));
        }
      }
      setNsStatus(`Live übernommen: ${latest.sgv} mg/dL (+ Profil falls freigegeben)`);
    } catch (err) {
      setNsStatus(
        `Direktabruf im Browser blockiert (${err instanceof Error ? err.message : 'CORS'}). In der nativen Android-App funktioniert es direkt ohne CORS.`,
      );
    }
  };

  const surfaceRoutePath = useMemo(() => {
    if (!plan || plan.geometry.length < 4) {
      return 'M 40 245 C 120 230, 175 180, 260 165 C 340 150, 410 110, 495 75';
    }
    const lngs = plan.geometry.map((g) => g[0]);
    const lats = plan.geometry.map((g) => g[1]);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const spanLng = Math.max(0.01, maxLng - minLng);
    const spanLat = Math.max(0.01, maxLat - minLat);

    const stride = Math.max(1, Math.floor(plan.geometry.length / 45));
    const pts: string[] = [];
    for (let i = 0; i < plan.geometry.length; i += stride) {
      const [lng, lat] = plan.geometry[i];
      const x = 45 + ((lng - minLng) / spanLng) * 440;
      const y = 250 - ((lat - minLat) / spanLat) * 185;
      pts.push(`${pts.length === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [plan]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-2 sm:p-4 backdrop-blur-md">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Android-Auto-Vorschau"
        tabIndex={-1}
        className="max-h-[96vh] w-full max-w-6xl overflow-y-auto rounded-2xl border border-slate-700/90 bg-slate-900 shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-800 bg-slate-900/95 px-5 py-3.5 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-400">
              <Navigation className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                VW ID.3 Android Auto &amp; AAPS 4.0 Bolus-Wizard Simulator
              </h2>
              <p className="text-[11px] text-slate-400">
                12,9&quot; Coolwalk Split-Screen • AAPS/Nightscout HUD • ICR/ISF/IOB Bolus-Wizard
                mit 2-Schritt-Bestätigung • ID.Cockpit-Sync
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Schließen"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* TOP: VW ID.Cockpit */}
          <div className="mx-auto max-w-2xl rounded-2xl border-2 border-slate-700 bg-gradient-to-b from-slate-950 to-slate-900 p-3 shadow-xl">
            <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500">
              <span>VW ID.Cockpit (Tacho) • NavigationManager.updateTrip()</span>
              <span
                className={`rounded-full px-2 py-0.5 font-semibold ${
                  hudSyncEnabled
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {hudSyncEnabled ? 'Cockpit/HUD-Sync AN' : 'Cockpit/HUD-Sync AUS'}
              </span>
            </div>

            <div className="grid grid-cols-3 items-center gap-3 rounded-xl bg-black/70 px-4 py-2.5 border border-slate-800">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs text-emerald-400 font-semibold">
                  <BatteryCharging className="h-4 w-4" />
                  {simState.currentSoc} %
                </div>
                <div className="text-[11px] text-slate-400">
                  ~{Math.round(simState.currentSoc * 2.55)} km • {vehicleName.split('(')[0]}
                </div>
              </div>

              <div className="text-center">
                <div className="text-3xl font-black tracking-tight text-white tabular-nums">
                  {simState.currentSpeedKmh}
                </div>
                <div className="text-[10px] uppercase tracking-widest text-slate-500">km/h • D</div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5 text-right">
                {hudSyncEnabled ? (
                  <>
                    <div
                      className={`text-sm font-extrabold tabular-nums ${
                        isHypo
                          ? 'text-rose-400'
                          : isFallingFastNearLow || isHyper
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                      }`}
                    >
                      BZ {formatGlucose(glucoseMgDl, unit)} {trend.arrow}{' '}
                      <span className="text-[11px] font-semibold">
                        ({formatDelta(trend.deltaMgDl, unit)})
                      </span>
                    </div>
                    <div className="truncate text-[10px] text-slate-300">
                      ↱ {(simState.nextTurnDistM / 1000).toFixed(1)} km • {simState.roadLabel}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-xs font-bold text-sky-300">
                      ↱ {(simState.nextTurnDistM / 1000).toFixed(1)} km
                    </div>
                    <div className="truncate text-[10px] text-slate-400">{simState.roadLabel}</div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* MIDDLE: 12.9" VW ID.3 Center Screen */}
          <div className="rounded-[26px] border-4 border-slate-700 bg-black p-2.5 shadow-2xl">
            <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] text-slate-400">
              <span>12,9&quot; VW ID.3 Infotainment • Android Auto Coolwalk</span>
              <div className="flex items-center gap-3">
                <span className="text-sky-300">AAPS 4.0.2 Remote gekoppelt</span>
                <span>5G</span>
                <span>20:05</span>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[60px_1fr_265px] gap-2.5 rounded-2xl bg-slate-950 p-2.5 min-h-[385px] border border-slate-800">
              {/* Coolwalk Left Dock */}
              <div className="hidden lg:flex flex-col items-center justify-between rounded-xl bg-slate-900/90 py-3 px-1.5 border border-slate-800">
                <div className="space-y-2.5 flex flex-col items-center">
                  <button
                    type="button"
                    onClick={() => setScreenMode('navigation')}
                    className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                      screenMode === 'navigation'
                        ? 'bg-emerald-500 text-slate-950 shadow-lg'
                        : 'bg-slate-800 text-emerald-400 hover:bg-slate-700'
                    }`}
                    title="EV-Navigation & BZ-HUD"
                  >
                    <Zap className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setScreenMode('wizard')}
                    className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                      screenMode !== 'navigation'
                        ? 'bg-sky-400 text-slate-950 shadow-lg'
                        : 'bg-slate-800 text-sky-400 hover:bg-slate-700'
                    }`}
                    title="AAPS Bolus-Wizard öffnen"
                  >
                    <Calculator className="h-5 w-5" />
                  </button>
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-800 text-emerald-400">
                    <Music className="h-5 w-5" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1 p-1.5 opacity-60">
                  <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                  <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                  <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                  <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                </div>
              </div>

              {/* MAIN TILE: Switches between Navigation Surface, Bolus Wizard, and 2-Step Confirmation */}
              <div className="relative overflow-hidden rounded-2xl border border-slate-700/80 bg-app min-h-[355px] flex flex-col">
                {screenMode === 'navigation' && (
                  <>
                    {/* Simulated Map Canvas */}
                    <svg
                      viewBox="0 0 540 310"
                      className="absolute inset-0 h-full w-full object-cover opacity-90"
                    >
                      <defs>
                        <pattern id="mapGrid" width="36" height="36" patternUnits="userSpaceOnUse">
                          <path
                            d="M 36 0 L 0 0 0 36"
                            fill="none"
                            stroke="rgba(51,65,85,0.28)"
                            strokeWidth="1"
                          />
                        </pattern>
                      </defs>
                      <rect width="540" height="310" fill="url(#mapGrid)" />
                      <path
                        d={surfaceRoutePath}
                        fill="none"
                        stroke="#10b981"
                        strokeOpacity="0.24"
                        strokeWidth="14"
                        strokeLinecap="round"
                      />
                      <path
                        d={surfaceRoutePath}
                        fill="none"
                        stroke="#10b981"
                        strokeWidth="5"
                        strokeLinecap="round"
                      />
                      <circle
                        cx="295"
                        cy="155"
                        r="10"
                        fill="#f59e0b"
                        stroke="#020617"
                        strokeWidth="2.5"
                      />
                      <text
                        x="295"
                        y="159"
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="bold"
                        fill="#020617"
                      >
                        ⚡
                      </text>
                      <circle cx="155" cy="205" r="14" fill="#38bdf8" fillOpacity="0.22" />
                      <circle
                        cx="155"
                        cy="205"
                        r="6"
                        fill="#38bdf8"
                        stroke="#ffffff"
                        strokeWidth="2"
                      />
                    </svg>

                    {/* Top Row: Turn Card + Live CGM HUD */}
                    <div className="relative z-10 flex items-start justify-between gap-2 p-3">
                      <div className="rounded-xl bg-emerald-950/95 border border-emerald-500/50 px-3.5 py-2.5 shadow-xl max-w-[245px]">
                        <div className="flex items-center gap-2 text-emerald-300">
                          <Navigation className="h-5 w-5 shrink-0" />
                          <span className="text-lg font-extrabold tabular-nums text-white">
                            {(simState.nextTurnDistM / 1000).toFixed(1)} km
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-xs font-medium text-emerald-100">
                          {simState.roadLabel}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-amber-300">
                          <Zap className="h-3 w-3" />
                          <span className="truncate">
                            {simState.nextStopName} ({simState.distToNextStopKm.toFixed(0)} km)
                          </span>
                        </div>
                      </div>

                      {/* Clickable CGM HUD -> opens Bolus Wizard! */}
                      <div className="flex flex-col items-end gap-2">
                        <div
                          className={`rounded-2xl border-2 px-3.5 py-2.5 shadow-2xl min-w-[168px] ${glucoseTheme.bg} ${glucoseTheme.border} ${glucoseTheme.text}`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider opacity-90">
                            <span className="flex items-center gap-1">
                              <Droplets className="h-3 w-3" /> AAPS / CGM
                            </span>
                            <span>vor {minutesAgo}m</span>
                          </div>
                          <div className="mt-0.5 flex items-baseline justify-between gap-2">
                            <div className="text-3xl font-black tracking-tight tabular-nums leading-none">
                              {formatGlucose(glucoseMgDl, unit)}
                            </div>
                            <div className="text-2xl font-black leading-none">{trend.arrow}</div>
                          </div>
                          <div className="mt-1 flex items-center justify-between text-[11px] font-semibold opacity-95">
                            <span>
                              {formatDelta(trend.deltaMgDl, unit)} {unit}
                            </span>
                            <span>
                              IOB {iobUnits.toFixed(1)}U • {cobGrams}g
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setScreenMode('wizard')}
                          className="flex items-center gap-1.5 rounded-xl bg-sky-400 px-3.5 py-2 text-xs font-extrabold text-slate-950 shadow-xl hover:bg-sky-300 transition cursor-pointer"
                        >
                          <Calculator className="h-4 w-4" />
                          Bolus-Wizard öffnen
                        </button>
                      </div>
                    </div>

                    {/* Sent Confirmation Toast */}
                    {sentFeedback && (
                      <div className="relative z-10 mx-3 flex items-center gap-2 rounded-xl border border-emerald-400 bg-emerald-950/95 px-3.5 py-2.5 text-xs font-semibold text-emerald-200 shadow-2xl">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                        <span>{sentFeedback}</span>
                      </div>
                    )}

                    {/* Hypo Alert */}
                    {showCarAlert && (
                      <div className="relative z-10 mx-3 mt-1 flex items-center justify-between gap-3 rounded-xl border-2 border-rose-300 bg-rose-700/95 px-3.5 py-2 text-white shadow-2xl">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-200" />
                          <div>
                            <div className="text-xs font-extrabold uppercase">
                              {isHypo
                                ? `Hypo: ${formatGlucose(glucoseMgDl, unit)} ${unit}`
                                : `Fällt schnell: ${formatGlucose(glucoseMgDl, unit)} ${trend.arrow}`}
                            </div>
                            <div className="text-[11px] text-rose-100">
                              Rast-/Ladestopp in {simState.distToNextStopKm.toFixed(0)} km
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setWizardCarbs(15);
                            setScreenMode('wizard');
                          }}
                          className="rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-extrabold text-rose-800 shrink-0"
                        >
                          +15g KH
                        </button>
                      </div>
                    )}

                    {/* Bottom TravelEstimate Bar */}
                    <div className="mt-auto relative z-10 m-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700/90 bg-slate-950/92 px-3.5 py-2 backdrop-blur-md">
                      <div className="text-xs">
                        <span className="text-base font-extrabold text-white">
                          {Math.floor(simState.etaMin / 60)}h{' '}
                          {String(simState.etaMin % 60).padStart(2, '0')}m
                        </span>
                        <span className="ml-2 text-slate-400">
                          {simState.remainingKm.toFixed(0)} km Rest
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="rounded-lg bg-emerald-500/15 border border-emerald-500/40 px-2 py-1 font-bold text-emerald-300">
                          Akku {simState.currentSoc}%
                        </span>
                        <span className="rounded-lg bg-amber-500/15 border border-amber-500/40 px-2 py-1 font-semibold text-amber-300">
                          Lader @{simState.nextStopArrivalSoc}%
                        </span>
                      </div>
                    </div>
                  </>
                )}

                {screenMode === 'wizard' && (
                  <div className="flex flex-1 flex-col justify-between p-4 space-y-3 bg-slate-950">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                      <div className="flex items-center gap-2">
                        <Calculator className="h-5 w-5 text-sky-400" />
                        <div>
                          <div className="text-sm font-extrabold text-white">
                            AAPS Bolus-Wizard (ICR 1:{icrGramsPerUnit} • ISF {isfMgDlPerUnit})
                          </div>
                          <div className="text-[11px] text-slate-400">
                            BZ {formatGlucose(glucoseMgDl, unit)} {unit} {trend.arrow} • IOB{' '}
                            {iobUnits.toFixed(1)} U • COB {cobGrams} g • Ziel {targetBgMgDl}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setScreenMode('navigation')}
                        className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white"
                      >
                        Zur Karte
                      </button>
                    </div>

                    {/* Large Car-Friendly KH Buttons */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Kohlenhydrate eingeben:</span>
                        <span className="text-lg font-black text-amber-300 tabular-nums">
                          {wizardCarbs} g KH
                        </span>
                      </div>
                      <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                        {[
                          { lbl: '-5g', d: -5 },
                          { lbl: '+5g', d: 5 },
                          { lbl: '+10g', d: 10 },
                          { lbl: '+15g', d: 15 },
                          { lbl: '+20g', d: 20 },
                          { lbl: '+30g', d: 30 },
                        ].map((b) => (
                          <button
                            key={b.lbl}
                            type="button"
                            onClick={() =>
                              setWizardCarbs((c) => Math.max(0, Math.min(200, c + b.d)))
                            }
                            className="rounded-xl border border-slate-700 bg-slate-900 py-2.5 text-xs font-extrabold text-white hover:border-sky-400 hover:bg-slate-800 transition cursor-pointer"
                          >
                            {b.lbl}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            setWizardCarbs(0);
                            setManualAdjustU(0);
                          }}
                          className="rounded-xl border border-rose-500/40 bg-rose-500/10 py-2.5 text-xs font-bold text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                        >
                          Reset
                        </button>
                      </div>
                    </div>

                    {/* Transparent ICR / ISF / IOB Calculation Breakdown */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-2.5">
                        <div className="text-[10px] text-slate-400">
                          KH / ICR (1:{icrGramsPerUnit})
                        </div>
                        <div className="mt-0.5 text-sm font-bold text-emerald-300">
                          +{wizardCalc.carbsBolusUnits.toFixed(2)} U
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIncludeBgCorr((v) => !v)}
                        className={`rounded-xl border p-2.5 text-left transition ${
                          includeBgCorr
                            ? 'border-sky-500/50 bg-sky-500/10'
                            : 'border-slate-800 bg-slate-900/50 opacity-50'
                        }`}
                      >
                        <div className="text-[10px] text-slate-400">BZ-Korrektur (ISF)</div>
                        <div className="mt-0.5 text-sm font-bold text-sky-300">
                          {wizardCalc.bgCorrectionUnits >= 0 ? '+' : ''}
                          {wizardCalc.bgCorrectionUnits.toFixed(2)} U
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIncludeIob((v) => !v)}
                        className={`rounded-xl border p-2.5 text-left transition ${
                          includeIob
                            ? 'border-amber-500/50 bg-amber-500/10'
                            : 'border-slate-800 bg-slate-900/50 opacity-50'
                        }`}
                      >
                        <div className="text-[10px] text-slate-400">IOB-Abzug</div>
                        <div className="mt-0.5 text-sm font-bold text-amber-300">
                          {wizardCalc.iobDeductionUnits.toFixed(2)} U
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIncludeCob((v) => !v)}
                        className={`rounded-xl border p-2.5 text-left transition ${
                          includeCob
                            ? 'border-purple-500/50 bg-purple-500/10'
                            : 'border-slate-800 bg-slate-900/50 opacity-60'
                        }`}
                      >
                        <div className="text-[10px] text-slate-400">COB ({cobGrams}g)</div>
                        <div className="mt-0.5 text-sm font-bold text-purple-300">
                          +{wizardCalc.cobBolusUnits.toFixed(2)} U
                        </div>
                      </button>
                    </div>

                    {wizardCalc.warnings.length > 0 && (
                      <div className="rounded-xl border border-rose-500/50 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                        {wizardCalc.warnings[0]}
                      </div>
                    )}

                    {/* Result & Action Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900 p-3">
                      <div className="flex items-center gap-2">
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-slate-400">
                            {directInsulinEnabled
                              ? 'Bolus-Vorschlag (Direktabgabe AN)'
                              : 'Bolus-Vorschlag (nur Info — Abgabe AUS)'}
                          </div>
                          <div
                            className={`text-2xl font-black tabular-nums leading-none ${
                              directInsulinEnabled ? 'text-emerald-400' : 'text-slate-400'
                            }`}
                          >
                            {wizardCalc.recommendedUnits.toFixed(2)} U
                          </div>
                        </div>
                        {directInsulinEnabled && !wizardCalc.blockedByHypoGuard && (
                          <div className="flex gap-1 ml-2">
                            <button
                              type="button"
                              onClick={() => setManualAdjustU((a) => Number((a - 0.25).toFixed(2)))}
                              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
                            >
                              -0,25
                            </button>
                            <button
                              type="button"
                              onClick={() => setManualAdjustU((a) => Number((a + 0.25).toFixed(2)))}
                              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
                            >
                              +0,25
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSentFeedback(
                              'Parkmodus-Intent: Originaler AAPS Bolus-Wizard am Smartphone geöffnet.',
                            );
                            setScreenMode('navigation');
                            setTimeout(() => setSentFeedback(null), 5000);
                          }}
                          className="flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs font-semibold text-slate-300 hover:text-white"
                          title="Öffnet im Stand das normale AAPS-Fenster am Handy"
                        >
                          <Smartphone className="h-3.5 w-3.5" />
                          Am Handy
                        </button>
                        <button
                          type="button"
                          disabled={
                            wizardCarbs === 0 &&
                            (!directInsulinEnabled || wizardCalc.recommendedUnits === 0)
                          }
                          onClick={() => setScreenMode('confirm')}
                          className="rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-emerald-400 disabled:opacity-40 cursor-pointer"
                        >
                          {directInsulinEnabled ? 'Weiter →' : 'KH prüfen →'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {screenMode === 'confirm' && (
                  <div className="flex flex-1 flex-col items-center justify-center p-5 text-center space-y-4 bg-slate-950">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400">
                      <ShieldCheck className="h-7 w-7" />
                    </div>
                    <div className="space-y-1">
                      <div className="text-xs font-bold uppercase tracking-wider text-sky-400">
                        {directInsulinEnabled
                          ? '2-Schritt-Bestätigung • Direkte Insulin-Abgabe AKTIV'
                          : '2-Schritt-Bestätigung • Nur Kohlenhydrate (Insulin AUS)'}
                      </div>
                      <div className="text-2xl font-black text-white">
                        {directInsulinEnabled
                          ? `${wizardCalc.recommendedUnits.toFixed(2)} U Bolus + ${wizardCarbs} g KH`
                          : `${wizardCarbs} g KH (kein Insulin)`}
                      </div>
                      <div className="text-xs text-slate-400">
                        BZ {formatGlucose(glucoseMgDl, unit)} {unit} {trend.arrow} • IOB{' '}
                        {iobUnits.toFixed(1)} U • ICR 1:{icrGramsPerUnit} • ISF {isfMgDlPerUnit}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setScreenMode('wizard')}
                        className="rounded-xl border border-slate-700 bg-slate-900 px-5 py-3 text-xs font-bold text-slate-300 hover:bg-slate-800 cursor-pointer"
                      >
                        Abbrechen
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmSendAaps}
                        className={`rounded-xl px-6 py-3 text-sm font-black text-slate-950 shadow-xl cursor-pointer ${
                          directInsulinEnabled
                            ? 'bg-amber-400 shadow-amber-400/20 hover:bg-amber-300'
                            : 'bg-emerald-500 shadow-emerald-500/20 hover:bg-emerald-400'
                        }`}
                      >
                        {directInsulinEnabled
                          ? '✓ Bolus & KH jetzt absenden'
                          : '✓ Nur KH eintragen'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* RIGHT COOLWALK SPLIT-SCREEN TILE */}
              <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 to-slate-950 p-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-400">
                      <Music className="h-4 w-4" /> Medien / Radio (Split-Screen)
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                      Ungestört!
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-800/80 p-3 border border-slate-700/60">
                    <div className="text-sm font-bold text-white">Roadtrip Playlist</div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      Läuft parallel zu EV-Navi &amp; Bolus-Wizard
                    </div>
                    <div className="mt-3 flex items-center justify-center gap-4 text-slate-200">
                      <button
                        type="button"
                        onClick={() => setPlaying((p) => !p)}
                        className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-950"
                      >
                        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                      </button>
                      <SkipForward className="h-5 w-5 text-slate-400" />
                    </div>
                  </div>
                </div>

                <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-amber-300">
                    <Zap className="h-3.5 w-3.5" /> Nächster Ladestopp
                  </div>
                  <div className="font-semibold text-white truncate">{simState.nextStopName}</div>
                  <div className="text-slate-300">
                    In {simState.distToNextStopKm.toFixed(0)} km • Ankunft ~
                    {simState.nextStopArrivalSoc}%
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* BOTTOM: Interactive Simulator Controls */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 rounded-2xl border border-slate-800 bg-slate-950/80 p-4 text-xs">
            {/* Glucose & AAPS Profile Controls */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-slate-200">
                  <Droplets className="h-4 w-4 text-emerald-400" />
                  AAPS CGM &amp; Profil-Parameter (ICR / ISF / IOB)
                </span>
                <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5">
                  {(['mg/dL', 'mmol/L'] as const).map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setUnit(u)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        unit === u ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'
                      }`}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">
                    Blutzucker testen (≤75 sperrt Insulin-Bolus):
                  </span>
                  <span className="font-bold text-white">
                    {formatGlucose(glucoseMgDl, unit)} {unit}
                  </span>
                </div>
                <input
                  type="range"
                  min={45}
                  max={280}
                  step={1}
                  value={glucoseMgDl}
                  onChange={(e) => setGlucoseMgDl(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
              </div>

              <div className="grid grid-cols-7 gap-1">
                {TRENDS.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTrendKey(t.key)}
                    className={`rounded-lg border py-1 text-center text-sm font-bold transition ${
                      trendKey === t.key
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    {t.arrow}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                <label className="space-y-1">
                  <span className="text-slate-400">ICR (g/U)</span>
                  <input
                    type="number"
                    min="2"
                    max="40"
                    value={icrGramsPerUnit}
                    onChange={(e) => setIcrGramsPerUnit(Number(e.target.value) || 10)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">ISF</span>
                  <input
                    type="number"
                    min="10"
                    max="150"
                    value={isfMgDlPerUnit}
                    onChange={(e) => setIsfMgDlPerUnit(Number(e.target.value) || 40)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Ziel-BZ</span>
                  <input
                    type="number"
                    min="80"
                    max="160"
                    value={targetBgMgDl}
                    onChange={(e) => setTargetBgMgDl(Number(e.target.value) || 110)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">IOB (U)</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="15"
                    value={iobUnits}
                    onChange={(e) => setIobUnits(Number(e.target.value) || 0)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Max U</span>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    max="20"
                    value={maxBolusUnits}
                    onChange={(e) => setMaxBolusUnits(Number(e.target.value) || 8)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Hypo</span>
                  <input
                    type="number"
                    min="55"
                    max="100"
                    value={lowThresholdMgDl}
                    onChange={(e) => setLowThresholdMgDl(Number(e.target.value) || 75)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                </label>
              </div>
            </div>

            {/* Drive Playback, HUD Sync & Nightscout Live Test */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-slate-200">
                  <Sliders className="h-4 w-4 text-sky-400" />
                  Fahrt-Simulation &amp; Nightscout Live-Profil
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPlaying((p) => !p)}
                    className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-semibold text-slate-200 hover:bg-slate-800"
                  >
                    {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    {playing ? 'Pause' : 'Start'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setProgressPct(0)}
                    className="rounded-lg border border-slate-700 bg-slate-900 p-1 text-slate-400 hover:text-white"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-slate-400">
                  <span className="flex items-center gap-1">
                    <Gauge className="h-3.5 w-3.5" /> Routenfortschritt
                  </span>
                  <span className="font-semibold text-white">
                    km {simState.currentKm.toFixed(0)} / {simState.totalKm.toFixed(0)} (
                    {Math.round(progressPct)}%)
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={progressPct}
                  onChange={(e) => setProgressPct(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </div>

              <label className="flex items-center justify-between rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 cursor-pointer">
                <div>
                  <div className="font-semibold text-amber-200">
                    Direkte Insulin-Abgabe im Auto erlauben (Opt-in)
                  </div>
                  <div className="text-[11px] text-slate-300">
                    {directInsulinEnabled
                      ? 'AKTIV: Bolus-Wizard sendet Insulin + KH nach 2-Schritt-Bestätigung.'
                      : 'Standardmäßig AUS — im Auto werden nur KH erfasst, Vorschlag ist reine Info.'}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={directInsulinEnabled}
                  onChange={(e) => setDirectInsulinEnabled(e.target.checked)}
                  className="h-4 w-4 accent-amber-400"
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2 cursor-pointer">
                <div>
                  <div className="font-semibold text-slate-200">
                    Experimenteller ID.Cockpit / HUD-Sync
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Schreibt BZ + Trendpfeil über NavigationManager.updateTrip() ins
                    VW-Tacho-Display
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={hudSyncEnabled}
                  onChange={(e) => setHudSyncEnabled(e.target.checked)}
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>

              <div className="space-y-1.5">
                <span className="text-slate-400">
                  Optional: Nightscout-URL (lädt BZ + aktives AAPS-Profil ICR/ISF)
                </span>
                <div className="flex gap-1.5">
                  <input
                    type="url"
                    placeholder="https://your-nightscout.example.com"
                    value={nightscoutUrl}
                    onChange={(e) => setNightscoutUrl(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={fetchNightscoutLive}
                    disabled={!nightscoutUrl.trim()}
                    className="rounded-lg bg-sky-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                  >
                    Live laden
                  </button>
                </div>
                {nsStatus && <div className="text-[11px] text-sky-300">{nsStatus}</div>}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
