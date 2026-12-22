import {
  ArrowLeft,
  Baby,
  Bike,
  CalendarClock,
  Caravan,
  Check,
  ChevronRight,
  CircleDollarSign,
  Dog,
  Gauge,
  Globe,
  RouteOff,
  Ship,
  Thermometer,
  TrafficCone,
  Users,
  Utensils,
  Wind,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { CHARGING_NETWORKS } from '../../shared/networks';
import type { ChargeStopStrategy, TripOptions, WeatherMode } from '../../shared/types';
import { PillSlider, Switch } from './Controls';
import { useDialog } from '../lib/useDialog';
import { useI18n } from '../lib/i18n';

interface PlanOptionsModalProps {
  initialSection?: 'routing' | 'charging';
  options: TripOptions;
  excludedChargerCount: number;
  onClearExcludedChargers: () => void;
  onApply: (next: TripOptions) => void;
  onEditNetworks: () => void;
  onClose: () => void;
}

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const STRATEGIES: Array<{ id: ChargeStopStrategy; label: string; hint: string }> = [
  {
    id: 'optimal',
    label: 'Optimal',
    hint: 'Beste Balance zwischen schnellster Ankunft (10–80 % Ladefenster) und deinen Präferenzen.',
  },
  {
    id: 'fewer',
    label: 'Weniger',
    hint: 'Lädt etwas höher (~88 %), um kurze Zwischenstopps einzusparen.',
  },
  {
    id: 'fewest',
    label: 'Minimal',
    hint: 'So wenige Ladestopps wie möglich — nutzt deinen LFP-Akku bis ans Ladelimit aus.',
  },
];

const WEATHER_MODES: Array<{ id: WeatherMode; label: string }> = [
  { id: 'realtime', label: 'Echtzeit' },
  { id: 'seasonal', label: 'Saisonal' },
  { id: 'manual', label: 'Manuell' },
];

export function PlanOptionsModal({
  initialSection = 'routing',
  options,
  excludedChargerCount,
  onClearExcludedChargers,
  onApply,
  onEditNetworks,
  onClose,
}: PlanOptionsModalProps) {
  const dialogRef = useDialog(onClose);
  const { t } = useI18n();
  const [section, setSection] = useState<'routing' | 'charging'>(initialSection);
  const [draft, setDraft] = useState<TripOptions>({
    ...options,
    avoid: { ...options.avoid },
    amenities: { ...options.amenities },
  });

  const preferredCount = CHARGING_NETWORKS.filter(
    (n) => draft.networkPreferences[n.id] === 'prefer',
  ).length;
  const activeCardsCount = (draft.chargingCards ?? []).filter((c) => c.enabled).length;
  const activeStrategy = STRATEGIES.find((s) => s.id === draft.chargeStopStrategy) ?? STRATEGIES[0];

  const handleSave = () => {
    const synced: TripOptions = {
      ...draft,
      useLiveWeather: draft.weatherMode === 'realtime',
    };
    onApply(synced);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Routenoptionen"
        tabIndex={-1}
        className="max-h-[calc(92dvh-env(safe-area-inset-top))] w-full sm:max-w-[460px] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] border border-white/10 bg-surface shadow-2xl"
      >
        {/* Top Header: Round Back/Close — Title — Round Apply Check */}
        <div className="sticky top-0 z-10 flex items-center justify-between bg-surface/95 px-5 py-4 backdrop-blur-md">
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-card-hover text-slate-200 hover:bg-raised transition cursor-pointer"
            title="Zurück"
            aria-label="Zurück"
          >
            <ArrowLeft aria-hidden="true" className="h-5 w-5" />
          </button>

          <h2 className="text-lg font-bold text-white tracking-tight">
            {section === 'routing' ? 'Routing' : t('Laden', 'Charging')}
          </h2>

          <button
            type="button"
            onClick={handleSave}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-fill text-on-brand-fill hover:bg-brand-fill-hover transition cursor-pointer shadow-lg"
            title="Übernehmen"
            aria-label="Übernehmen"
          >
            <Check aria-hidden="true" className="h-5 w-5 stroke-[2.5]" />
          </button>
        </div>

        {/* Clean 2-Segment Section Switcher: Routing | Laden */}
        <div className="px-5 pb-4">
          <div className="grid grid-cols-2 rounded-full bg-card p-1">
            <button
              type="button"
              onClick={() => setSection('routing')}
              className={`h-9 rounded-full text-sm font-semibold transition cursor-pointer ${
                section === 'routing'
                  ? 'bg-inverse text-on-inverse shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t('Routing & Wetter', 'Routing & Weather')}
            </button>
            <button
              type="button"
              onClick={() => setSection('charging')}
              className={`h-9 rounded-full text-sm font-semibold transition cursor-pointer ${
                section === 'charging'
                  ? 'bg-inverse text-on-inverse shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t('Laden & Akku', 'Charging & Battery')}
            </button>
          </div>
        </div>

        {/* SECTION 1: ROUTING */}
        {section === 'routing' && (
          <div className="space-y-6 px-5 pb-6">
            <section className="space-y-2">
              <h3 className="text-sm font-bold">Fahrprofil übernehmen</h3>
              <p className="text-xs text-slate-300">
                Ändert Tempo, Fahrradträger und Zielreserve. Danach einzeln anpassbar.
              </p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { label: 'Alltag', speed: 130, rack: false, reserve: 15 },
                  { label: 'Eco', speed: 110, rack: false, reserve: 15 },
                  { label: 'Gravelbike', speed: 120, rack: true, reserve: 20 },
                  { label: 'Winter', speed: 115, rack: false, reserve: 20 },
                ].map(({ label, speed, rack, reserve }) => (
                  <button
                    type="button"
                    key={label}
                    aria-pressed={
                      draft.maxHighwaySpeedKmh === speed &&
                      draft.bikeRackMounted === rack &&
                      draft.minDestinationSocPct === reserve
                    }
                    onClick={() =>
                      setDraft({
                        ...draft,
                        maxHighwaySpeedKmh: speed,
                        bikeRackMounted: rack,
                        minDestinationSocPct: reserve,
                      })
                    }
                    className="rounded-xl bg-card border border-transparent aria-pressed:border-emerald-300 px-3 py-2 text-left"
                  >
                    <strong className="text-sm">{label}</strong>
                    <span className="block text-xs text-slate-300">
                      {speed} km/h · Ziel {reserve} %
                    </span>
                  </button>
                ))}
              </div>
            </section>
            {/* DP Optimization Goal: Fastest vs Cheapest */}
            <div className="space-y-2">
              <div className="text-sm font-semibold text-white">Optimierungsziel</div>
              <div className="grid grid-cols-2 rounded-full bg-raised p-1">
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, routeOptimizationGoal: 'fastest' })}
                  className={`h-10 rounded-full text-sm font-semibold transition cursor-pointer ${
                    (draft.routeOptimizationGoal ?? 'fastest') === 'fastest'
                      ? 'bg-inverse text-on-inverse shadow'
                      : 'text-slate-200 hover:text-white'
                  }`}
                >
                  ⚡ Schnellste Ankunft
                </button>
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, routeOptimizationGoal: 'cheapest' })}
                  className={`h-10 rounded-full text-sm font-semibold transition cursor-pointer ${
                    draft.routeOptimizationGoal === 'cheapest'
                      ? 'bg-brand-fill text-on-brand-fill shadow'
                      : 'text-slate-200 hover:text-white'
                  }`}
                >
                  💶 Günstigste Kosten
                </button>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                {draft.routeOptimizationGoal === 'cheapest'
                  ? 'Minimiert deine gesamten Ladekosten (€) anhand deiner Ladekarten & E-Control-Live-Preise.'
                  : 'Minimiert die gesamte Reisezeit (Fahrt + Ladezeit + Umwege) über alle Stopp-Kombinationen.'}
              </p>
            </div>

            {/* Charge stops 3-way pill */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold text-white">Ladestopps</div>
              <div className="grid grid-cols-3 rounded-full bg-raised p-1">
                {STRATEGIES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setDraft({ ...draft, chargeStopStrategy: s.id })}
                    className={`h-10 rounded-full text-sm font-semibold transition cursor-pointer ${
                      draft.chargeStopStrategy === s.id
                        ? 'bg-inverse text-on-inverse shadow'
                        : 'text-slate-200 hover:text-white'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <p className="text-xs leading-relaxed text-slate-400">{activeStrategy.hint}</p>
            </div>

            {/* Avoid on route — Grouped Card with Toggle Switches */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold text-white">Auf Route vermeiden</div>
              <div className="divide-y divide-white/8 rounded-2xl bg-card px-4">
                {(
                  [
                    { key: 'tolls', label: 'Maut vermeiden', icon: CircleDollarSign },
                    { key: 'borders', label: 'Grenzen vermeiden', icon: Globe },
                    { key: 'highways', label: 'Autobahnen vermeiden', icon: RouteOff },
                    {
                      key: 'ferriesAndCarTrains',
                      label: 'Fähren & Autozüge vermeiden',
                      icon: Ship,
                    },
                  ] as const
                ).map(({ key, label, icon: Icon }) => (
                  <div
                    key={key}
                    className="flex min-h-[54px] items-center justify-between gap-3 py-2"
                  >
                    <span className="flex items-center gap-3 text-sm font-medium text-slate-100">
                      <Icon className="h-5 w-5 text-slate-300" />
                      {label}
                    </span>
                    <Switch
                      checked={draft.avoid[key]}
                      ariaLabel={label}
                      onChange={(checked) =>
                        setDraft({
                          ...draft,
                          avoid: { ...draft.avoid, [key]: checked },
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Route optimization — Live traffic & Adjust speed + Bike Rack */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold text-white">Routenoptimierung</div>
              <div className="divide-y divide-white/8 rounded-2xl bg-card px-4">
                <div className="flex min-h-[54px] items-center justify-between gap-3 py-2">
                  <span className="flex items-center gap-3 text-sm font-medium text-slate-100">
                    <TrafficCone className="h-5 w-5 text-slate-300" />
                    Live-Verkehr (TomTom)
                  </span>
                  <Switch
                    checked={draft.useLiveTraffic}
                    ariaLabel="Live-Verkehr"
                    onChange={(checked) => setDraft({ ...draft, useLiveTraffic: checked })}
                  />
                </div>

                <div className="flex min-h-[60px] items-center justify-between gap-3 py-2.5">
                  <div className="flex items-start gap-3">
                    <Gauge className="mt-0.5 h-5 w-5 shrink-0 text-slate-300" />
                    <div>
                      <div className="text-sm font-medium text-slate-100">
                        Geschwindigkeit anpassen
                      </div>
                      <div className="text-xs text-slate-400">
                        Erlaubt geringeres Tempo, um das Ziel ohne Zusatzstopp zu erreichen.
                      </div>
                    </div>
                  </div>
                  <Switch
                    checked={draft.allowSpeedAdjustment}
                    ariaLabel="Geschwindigkeit anpassen"
                    onChange={(checked) => setDraft({ ...draft, allowSpeedAdjustment: checked })}
                  />
                </div>

                <div className="flex min-h-[60px] items-center justify-between gap-3 py-2.5">
                  <div className="flex items-start gap-3">
                    <Bike className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                    <div>
                      <div className="text-sm font-medium text-slate-100">
                        Fahrradträger montiert
                      </div>
                      <div className="text-xs text-slate-400">
                        +18 % Luftwiderstand &amp; +42 kg Heckträger-Gewicht
                      </div>
                    </div>
                  </div>
                  <Switch
                    checked={draft.bikeRackMounted}
                    ariaLabel="Fahrradträger montiert"
                    onChange={(checked) => setDraft({ ...draft, bikeRackMounted: checked })}
                  />
                </div>

                {/* Meal / Coffee Break Stop Planner */}
                <div className="py-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <Utensils className="mt-0.5 h-5 w-5 shrink-0 text-brand" />
                      <div>
                        <div className="text-sm font-medium text-slate-100">
                          Essens- / Pausen-Stopp einplanen
                        </div>
                        <div className="text-xs text-slate-400">
                          Bevorzugt einen entspannten Autohof-/Gastro-Stopp im Pausenfenster.
                        </div>
                      </div>
                    </div>
                    <Switch
                      checked={Boolean(draft.mealBreak?.enabled)}
                      ariaLabel="Essens- oder Pausen-Stopp einplanen"
                      onChange={(checked) =>
                        setDraft({
                          ...draft,
                          mealBreak: {
                            enabled: checked,
                            afterHours: draft.mealBreak?.afterHours ?? 2.0,
                            durationMin: draft.mealBreak?.durationMin ?? 35,
                          },
                        })
                      }
                    />
                  </div>
                  {draft.mealBreak?.enabled && (
                    <div className="grid grid-cols-2 gap-2 pt-1 pl-8 text-xs">
                      <label className="space-y-1">
                        <span className="text-slate-400">Nach ca. (Std.)</span>
                        <select
                          value={draft.mealBreak.afterHours}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              mealBreak: {
                                ...draft.mealBreak!,
                                afterHours: Number(e.target.value),
                              },
                            })
                          }
                          className="h-9 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
                        >
                          <option value={1.5}>1,5 Std. (~155 km)</option>
                          <option value={2}>2,0 Std. (~210 km)</option>
                          <option value={2.5}>2,5 Std. (~260 km)</option>
                          <option value={3}>3,0 Std. (~315 km)</option>
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-slate-400">Pausendauer</span>
                        <select
                          value={draft.mealBreak.durationMin}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              mealBreak: {
                                ...draft.mealBreak!,
                                durationMin: Number(e.target.value),
                              },
                            })
                          }
                          className="h-9 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
                        >
                          <option value={25}>25 Min (Kaffee)</option>
                          <option value={35}>35 Min (Essen)</option>
                          <option value={45}>45 Min (Entspannt)</option>
                        </select>
                      </label>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Max Highway Speed + Cargo */}
            <div className="rounded-2xl bg-card p-4 space-y-4">
              <PillSlider
                label="Max. Autobahntempo"
                value={draft.maxHighwaySpeedKmh}
                min={95}
                max={150}
                step={5}
                unit=" km/h"
                accent="sky"
                onChange={(val) => setDraft({ ...draft, maxHighwaySpeedKmh: val })}
              />
              <PillSlider
                label="Zuladung / Gepäck"
                value={draft.extraWeightKg}
                min={0}
                max={450}
                step={15}
                unit=" kg"
                accent="sky"
                compact
                onChange={(val) => setDraft({ ...draft, extraWeightKg: val })}
              />
            </div>

            {/* Weather 3-Way Pill: Real-time | Seasonal | Manual */}
            <div className="space-y-3">
              <div className="text-sm font-semibold text-white">Wetter</div>
              <div className="grid grid-cols-3 rounded-full bg-raised p-1">
                {WEATHER_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        weatherMode: m.id,
                        useLiveWeather: m.id === 'realtime',
                      })
                    }
                    className={`h-10 rounded-full text-sm font-semibold transition cursor-pointer ${
                      draft.weatherMode === m.id
                        ? 'bg-inverse text-on-inverse shadow'
                        : 'text-slate-200 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {draft.weatherMode === 'realtime' && (
                <div className="rounded-2xl bg-card p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between text-slate-300">
                    <span className="flex items-center gap-1.5 font-medium">
                      <CalendarClock className="h-4 w-4 text-sky-400" />
                      Abfahrtszeit (stündliche Prognose)
                    </span>
                    {draft.departureTimeIso && (
                      <button
                        type="button"
                        onClick={() => setDraft({ ...draft, departureTimeIso: undefined })}
                        className="text-emerald-400 font-semibold hover:underline"
                      >
                        Jetzt
                      </button>
                    )}
                  </div>
                  <input
                    type="datetime-local"
                    value={toDatetimeLocalValue(draft.departureTimeIso)}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraft({
                        ...draft,
                        departureTimeIso: val ? new Date(val).toISOString() : undefined,
                      });
                    }}
                    className="h-10 w-full rounded-xl border border-white/10 bg-field px-3 text-slate-100"
                  />
                </div>
              )}

              {draft.weatherMode === 'seasonal' && (
                <p className="text-xs text-slate-400">
                  Nutzt typische österreichische Monats-Durchschnittswerte für Temperatur &amp;
                  leichten Wind.
                </p>
              )}

              {draft.weatherMode === 'manual' && (
                <div className="grid grid-cols-3 gap-2 rounded-2xl bg-card p-3.5 text-xs">
                  <label className="space-y-1">
                    <span className="flex items-center gap-1 text-slate-300">
                      <Thermometer className="h-3.5 w-3.5" /> Temp (°C)
                    </span>
                    <input
                      type="number"
                      min={-20}
                      max={42}
                      value={draft.manualTempC}
                      onChange={(e) => setDraft({ ...draft, manualTempC: Number(e.target.value) })}
                      className="h-10 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="flex items-center gap-1 text-slate-300">
                      <Wind className="h-3.5 w-3.5" /> Wind (km/h)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={80}
                      value={draft.manualWindKmh}
                      onChange={(e) =>
                        setDraft({ ...draft, manualWindKmh: Number(e.target.value) })
                      }
                      className="h-10 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-300">Richtung</span>
                    <select
                      value={draft.manualHeadwindMode}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          manualHeadwindMode: e.target.value as TripOptions['manualHeadwindMode'],
                        })
                      }
                      className="h-10 w-full rounded-xl border border-white/10 bg-field px-2 text-slate-100"
                    >
                      <option value="calm">Still</option>
                      <option value="headwind">Gegenwind</option>
                      <option value="tailwind">Rückenwind</option>
                    </select>
                  </label>
                </div>
              )}
            </div>
          </div>
        )}

        {/* SECTION 2: CHARGING */}
        {section === 'charging' && (
          <div className="space-y-6 px-5 pb-6">
            {/* Charger preferences grouped list */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold text-white">Ladepräferenzen</div>
              <div className="divide-y divide-white/8 rounded-2xl bg-card px-4">
                <button
                  type="button"
                  onClick={() => {
                    handleSave();
                    onEditNetworks();
                  }}
                  className="flex min-h-[54px] w-full items-center justify-between text-sm text-slate-100 hover:text-emerald-300 transition cursor-pointer"
                >
                  <span>Ladekarten-Wallet</span>
                  <span className="flex items-center gap-1.5 text-slate-400 num">
                    {activeCardsCount} aktiv <ChevronRight className="h-4 w-4" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleSave();
                    onEditNetworks();
                  }}
                  className="flex min-h-[54px] w-full items-center justify-between text-sm text-slate-100 hover:text-emerald-300 transition cursor-pointer"
                >
                  <span>Bevorzugte Ladenetzwerke</span>
                  <span className="flex items-center gap-1.5 text-slate-400 num">
                    {preferredCount} <ChevronRight className="h-4 w-4" />
                  </span>
                </button>

                <div className="flex min-h-[54px] items-center justify-between text-sm text-slate-100">
                  <span>Ausgeschlossene Lader</span>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-400 num">{excludedChargerCount}</span>
                    {excludedChargerCount > 0 && (
                      <button
                        type="button"
                        onClick={onClearExcludedChargers}
                        className="flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                      >
                        <X className="h-3 w-3" /> Zurücksetzen
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex min-h-[54px] items-center justify-between gap-2 text-sm text-slate-100">
                  <span>Min. Ladepunkte (Stalls)</span>
                  <div className="flex items-center gap-1">
                    {[1, 2, 4, 6, 8].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setDraft({ ...draft, minChargerStalls: n })}
                        className={`h-8 w-8 rounded-full text-xs font-bold transition cursor-pointer num ${
                          draft.minChargerStalls === n
                            ? 'bg-inverse text-on-inverse'
                            : 'bg-card-hover text-slate-300 hover:text-white'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex min-h-[54px] items-center justify-between gap-2 text-sm text-slate-100">
                  <span>Min. Ladeleistung</span>
                  <div className="flex items-center gap-1">
                    {[50, 100, 150].map((kw) => (
                      <button
                        key={kw}
                        type="button"
                        onClick={() => setDraft({ ...draft, minChargerPowerKw: kw })}
                        className={`h-8 rounded-full px-2.5 text-xs font-bold transition cursor-pointer num ${
                          draft.minChargerPowerKw === kw
                            ? 'bg-inverse text-on-inverse'
                            : 'bg-card-hover text-slate-300 hover:text-white'
                        }`}
                      >
                        {kw} kW
                      </button>
                    ))}
                  </div>
                </div>

                <div className="py-3.5">
                  <PillSlider
                    label="Max. Ladelimit"
                    value={draft.maxChargeTargetSocPct}
                    min={60}
                    max={100}
                    step={5}
                    unit="%"
                    compact
                    onChange={(val) => setDraft({ ...draft, maxChargeTargetSocPct: val })}
                  />
                </div>
              </div>
            </div>

            {/* Charger Amenities Switches */}
            <div className="divide-y divide-white/8 rounded-2xl bg-card px-4">
              {(
                [
                  { key: 'restroom', label: 'WC / Raststätte verfügbar', icon: Users },
                  { key: 'trailerFriendly', label: 'Gespann- / Trägerfreundlich', icon: Caravan },
                  { key: 'dogFriendly', label: 'Hundefreundlich', icon: Dog },
                  { key: 'familyFriendly', label: 'Familienfreundlich', icon: Baby },
                ] as const
              ).map(({ key, label, icon: Icon }) => (
                <div
                  key={key}
                  className="flex min-h-[54px] items-center justify-between gap-3 py-2"
                >
                  <span className="flex items-center gap-3 text-sm font-medium text-slate-100">
                    <Icon className="h-5 w-5 text-slate-300" />
                    {label}
                  </span>
                  <Switch
                    checked={draft.amenities[key]}
                    ariaLabel={label}
                    onChange={(checked) =>
                      setDraft({
                        ...draft,
                        amenities: { ...draft.amenities, [key]: checked },
                      })
                    }
                  />
                </div>
              ))}
            </div>

            {/* Preferred min. arrival battery (Charger & Destination) */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold text-white">
                Bevorzugter min. Akku bei Ankunft
              </div>
              <div className="divide-y divide-white/8 rounded-2xl bg-card px-4">
                <div className="py-3.5">
                  <PillSlider
                    label="Am Ladestopp"
                    value={draft.minChargerArrivalSocPct}
                    min={5}
                    max={40}
                    step={1}
                    unit="%"
                    compact
                    onChange={(val) => setDraft({ ...draft, minChargerArrivalSocPct: val })}
                  />
                </div>
                <div className="py-3.5 space-y-2.5">
                  <PillSlider
                    label="Am Ziel"
                    value={draft.minDestinationSocPct}
                    min={5}
                    max={80}
                    step={5}
                    unit="%"
                    compact
                    onChange={(val) => setDraft({ ...draft, minDestinationSocPct: val })}
                  />
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {[
                      { label: 'Lader am Ziel (15%)', val: 15 },
                      { label: 'Puffer (25%)', val: 25 },
                      { label: 'Kein Lader am Ziel (40%)', val: 40 },
                    ].map((preset) => (
                      <button
                        key={preset.val}
                        type="button"
                        onClick={() => setDraft({ ...draft, minDestinationSocPct: preset.val })}
                        className={`rounded-full px-2.5 py-1 font-semibold transition cursor-pointer ${
                          draft.minDestinationSocPct === preset.val
                            ? 'bg-brand-fill text-on-brand-fill'
                            : 'bg-card-hover text-slate-300 hover:text-white'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
