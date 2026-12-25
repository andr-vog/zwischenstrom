import {
  Car,
  Check,
  Flame,
  ImagePlus,
  Plus,
  RotateCcw,
  Search,
  Snowflake,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { simulateChargingSession } from '../../shared/physics';
import type { VehicleProfile } from '../../shared/types';
import {
  filterVehicleCatalog,
  toVehicleProfile,
  VEHICLE_CATALOG,
  VEHICLE_CATALOG_BRANDS,
} from '../../shared/vehicleCatalog';
import { DEFAULT_VEHICLES } from '../../shared/vehicles';
import { useDialog } from '../lib/useDialog';
import { useI18n } from '../lib/i18n';
import { prepareVehiclePhoto, saveVehiclePhoto, useVehiclePhoto } from '../lib/vehiclePhoto';
import { Id3CarIllustration } from './Controls';

interface VehicleModalProps {
  vehicles: VehicleProfile[];
  activeVehicleId: string;
  onSelectVehicle: (id: string) => void;
  onUpdateVehicle: (vehicle: VehicleProfile) => void;
  onRemoveVehicle?: (id: string) => void;
  onResetDefaults: () => void;
  onClose: () => void;
}

export function VehicleModal({
  vehicles,
  activeVehicleId,
  onSelectVehicle,
  onUpdateVehicle,
  onRemoveVehicle,
  onResetDefaults,
  onClose,
}: VehicleModalProps) {
  const dialogRef = useDialog(onClose);
  const { t } = useI18n();
  const active = vehicles.find((v) => v.id === activeVehicleId) ?? vehicles[0];
  const [draft, setDraft] = useState<VehicleProfile>({ ...active });
  const [tab, setTab] = useState<'garage' | 'catalog'>('garage');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogBrand, setCatalogBrand] = useState('all');

  const catalogMatches = useMemo(
    () => filterVehicleCatalog(catalogQuery, catalogBrand),
    [catalogQuery, catalogBrand],
  );
  const garageIds = useMemo(() => new Set(vehicles.map((v) => v.id)), [vehicles]);

  const sim10to80 = simulateChargingSession(draft, 10, 80, draft.maxDcPowerKw, 18, true);

  const selectPreset = (v: VehicleProfile) => {
    onSelectVehicle(v.id);
    setDraft({ ...v });
  };

  const addFromCatalog = (profile: VehicleProfile) => {
    onUpdateVehicle(profile);
    setDraft({ ...profile });
    setTab('garage');
  };

  const createCustomVehicle = () => {
    const custom: VehicleProfile = {
      ...DEFAULT_VEHICLES[0],
      id: `custom-ev-${Date.now()}`,
      name: 'Mein E-Auto',
      subtitle: 'Benutzerdefiniertes Profil',
      colorHex: '#10b981',
      colorName: 'Custom',
      consumptionAdjustmentPct: 0,
      chargingCurve: DEFAULT_VEHICLES[0].chargingCurve.map((pt) => ({ ...pt })),
    };
    onUpdateVehicle(custom);
    setDraft(custom);
    setTab('garage');
  };

  const handleSave = () => {
    onUpdateVehicle(draft);
    onClose();
  };

  // Build SVG polyline for DC charging curve
  const chartW = 420;
  const chartH = 120;
  const maxKw = Math.max(120, Math.ceil((draft.maxDcPowerKw + 20) / 25) * 25);
  const sortedCurve = [...draft.chargingCurve].sort((a, b) => a.soc - b.soc);
  const curvePts = sortedCurve
    .map((pt) => {
      const x = 32 + (pt.soc / 100) * (chartW - 44);
      const y = chartH - 22 - (pt.powerKw / maxKw) * (chartH - 34);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Fahrzeuge"
        tabIndex={-1}
        className="max-h-[calc(92dvh/var(--page-zoom,1)-env(safe-area-inset-top))] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-800 bg-slate-900/95 px-5 py-4 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Car className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                {t('Fahrzeugprofil & Ladekurve', 'Vehicle Profile & Charging Curve')}
              </h2>
              <p className="text-xs text-slate-400">
                {t(
                  `Physikprofil, DC-Ladekurve & EV-Katalog (${VEHICLE_CATALOG.length} Modelle)`,
                  `Physics profile, DC charging curve & EV catalog (${VEHICLE_CATALOG.length} models)`,
                )}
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

        <div className="space-y-5 p-5">
          {/* Mode Tabs: Meine Garage vs EV-Katalog */}
          <div className="flex items-center gap-2">
            <div className="grid flex-1 grid-cols-2 rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
              <button
                type="button"
                onClick={() => setTab('garage')}
                className={`rounded-lg py-2 font-semibold transition ${
                  tab === 'garage'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('Meine Garage', 'My Garage')} ({vehicles.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('catalog')}
                className={`rounded-lg py-2 font-semibold transition ${
                  tab === 'catalog'
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('EV-Katalog', 'EV Catalog')} ({VEHICLE_CATALOG.length})
              </button>
            </div>
            <button
              type="button"
              onClick={createCustomVehicle}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs font-semibold text-slate-200 hover:border-emerald-500/60 hover:text-white"
              title={t('Neues eigenes Fahrzeug anlegen', 'Create custom vehicle')}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {t('Eigenes', 'Custom')}
            </button>
          </div>

          {tab === 'catalog' ? (
            <div className="space-y-3">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={catalogQuery}
                  onChange={(e) => setCatalogQuery(e.target.value)}
                  placeholder={t(
                    'Marke oder Modell suchen (z. B. Tesla, IONIQ 5, Enyaq, BYD, LFP)...',
                    'Search brand or model (e.g. Tesla, IONIQ 5, Enyaq, BYD, LFP)...',
                  )}
                  className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950 pl-9 pr-3 text-xs text-slate-100 outline-none focus:border-sky-500"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setCatalogBrand('all')}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    catalogBrand === 'all'
                      ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                      : 'bg-slate-950 text-slate-400 hover:text-white'
                  }`}
                >
                  {t('Alle Marken', 'All Brands')}
                </button>
                {VEHICLE_CATALOG_BRANDS.map((brand) => (
                  <button
                    key={brand}
                    type="button"
                    onClick={() => setCatalogBrand(brand)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      catalogBrand === brand
                        ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                        : 'bg-slate-950 text-slate-400 hover:text-white'
                    }`}
                  >
                    {brand}
                  </button>
                ))}
              </div>

              <div className="grid max-h-96 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                {catalogMatches.map((entry) => {
                  const inGarage = garageIds.has(entry.id);
                  return (
                    <div
                      key={entry.id}
                      className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                            {entry.brand} • {entry.segment}
                          </span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                            {entry.chemistry}
                          </span>
                        </div>
                        <div className="mt-1 text-xs font-bold text-white">{entry.name}</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {entry.batteryUsableKwh} kWh • max. {entry.maxDcPowerKw} kW DC •{' '}
                          {entry.referenceConsumption110Kwh100} kWh/100
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (inGarage) {
                            const existing = vehicles.find((v) => v.id === entry.id);
                            if (existing) selectPreset(existing);
                            setTab('garage');
                          } else {
                            addFromCatalog(toVehicleProfile(entry));
                          }
                        }}
                        className={`mt-2.5 flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-[11px] font-semibold transition ${
                          inGarage
                            ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                            : 'bg-sky-500/20 text-sky-200 hover:bg-sky-500/30'
                        }`}
                      >
                        {inGarage ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            {t('In Garage auswählen', 'Select in Garage')}
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            {t('Zur Garage hinzufügen', 'Add to Garage')}
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
                {catalogMatches.length === 0 && (
                  <p className="col-span-full py-6 text-center text-xs text-slate-400">
                    Kein Modell gefunden. Nutze „+ Eigenes“, um jedes beliebige E-Auto manuell
                    anzulegen.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Vehicle Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {vehicles.map((v) => {
                  const isSelected = v.id === draft.id;
                  return (
                    <div
                      key={v.id}
                      className={`relative rounded-xl border p-3 text-left transition ${
                        isSelected
                          ? 'border-emerald-500 bg-emerald-500/10'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectPreset(v)}
                        className="w-full text-left"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="h-3 w-3 rounded-full border border-white/25"
                            style={{ backgroundColor: v.colorHex }}
                          />
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                            {v.chemistry}
                          </span>
                        </div>
                        <div className="mt-1.5 pr-5 text-xs font-bold text-white">{v.name}</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {v.batteryUsableKwh} kWh • max. {v.maxDcPowerKw} kW DC
                        </div>
                      </button>
                      {onRemoveVehicle && vehicles.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            onRemoveVehicle(v.id);
                            if (v.id === draft.id) {
                              const fallback = vehicles.find((x) => x.id !== v.id);
                              if (fallback) setDraft({ ...fallback });
                            }
                          }}
                          className="absolute bottom-2 right-2 rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                          aria-label={`${v.name} aus Garage entfernen`}
                          title="Aus Garage entfernen"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <VehiclePhotoSection vehicle={draft} />

              {/* Editable Vehicle Name & Subtitle */}
              <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-slate-400">{t('Fahrzeugname', 'Vehicle name')}</span>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('Kurzbeschreibung', 'Subtitle')}</span>
                  <input
                    type="text"
                    value={draft.subtitle}
                    onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  />
                </label>
              </div>

              {/* Core Specs Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-400">
                    {t('Akku netto (kWh)', 'Usable battery (kWh)')}
                  </span>
                  <input
                    type="number"
                    step="0.5"
                    value={draft.batteryUsableKwh}
                    onChange={(e) =>
                      setDraft({ ...draft, batteryUsableKwh: Number(e.target.value) || 50 })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400">
                    {t('Max. DC-Ladeleistung (kW)', 'Max DC charge power (kW)')}
                  </span>
                  <input
                    type="number"
                    step="5"
                    value={draft.maxDcPowerKw}
                    onChange={(e) =>
                      setDraft({ ...draft, maxDcPowerKw: Number(e.target.value) || 105 })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400">
                    {t('Leergewicht (kg)', 'Curb weight (kg)')}
                  </span>
                  <input
                    type="number"
                    step="10"
                    value={draft.curbWeightKg}
                    onChange={(e) =>
                      setDraft({ ...draft, curbWeightKg: Number(e.target.value) || 1795 })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400">
                    {t('cw-Wert (Luftwiderstand)', 'Drag coefficient (Cd)')}
                  </span>
                  <input
                    type="number"
                    step="0.005"
                    value={draft.cd}
                    onChange={(e) => setDraft({ ...draft, cd: Number(e.target.value) || 0.275 })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400">
                    {t('Fahrradträger-Aufschlag (%)', 'Bike rack drag (%)')}
                  </span>
                  <input
                    type="number"
                    step="1"
                    value={draft.bikeRackDragIncreasePct}
                    onChange={(e) =>
                      setDraft({ ...draft, bikeRackDragIncreasePct: Number(e.target.value) || 18 })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400">{t('Zellchemie', 'Battery chemistry')}</span>
                  <select
                    value={draft.chemistry}
                    onChange={(e) =>
                      setDraft({ ...draft, chemistry: e.target.value as 'LFP' | 'NMC' })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  >
                    <option value="LFP">
                      {t('LFP (100% alltagstauglich)', 'LFP (100% daily-friendly)')}
                    </option>
                    <option value="NMC">NMC</option>
                  </select>
                </label>
              </div>

              {/* Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <Snowflake className="h-4 w-4 text-sky-400" />
                    {t('Wärmepumpe verbaut', 'Heat pump installed')}
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.hasHeatPump}
                    onChange={(e) => setDraft({ ...draft, hasHeatPump: e.target.checked })}
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <Flame className="h-4 w-4 text-amber-400" />
                    {t('Akku-Vorkonditionierung', 'Battery preconditioning')}
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.hasBatteryPreconditioning}
                    onChange={(e) =>
                      setDraft({ ...draft, hasBatteryPreconditioning: e.target.checked })
                    }
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>
              </div>

              {/* Personal Real-World Calibration Slider */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">
                    {t('Persönliche Verbrauchs-Kalibrierung', 'Personal Consumption Calibration')}
                  </span>
                  <span className="font-semibold text-emerald-400">
                    {draft.consumptionAdjustmentPct > 0 ? '+' : ''}
                    {draft.consumptionAdjustmentPct} %
                  </span>
                </div>
                <input
                  type="range"
                  min={-15}
                  max={25}
                  step={1}
                  value={draft.consumptionAdjustmentPct}
                  onChange={(e) =>
                    setDraft({ ...draft, consumptionAdjustmentPct: Number(e.target.value) })
                  }
                  className="w-full accent-emerald-500"
                />
                <p className="text-[11px] text-slate-500">
                  {t(
                    'Falls dein Fahrzeug im Alltag z. B. 4 % sparsamer oder durstiger ist als das Physikmodell, kannst du hier feinjustieren.',
                    'Fine-tune if your real-world consumption is e.g. 4% lower or higher than the physics model.',
                  )}
                </p>
              </div>

              {/* DC Charging Curve Visual + Quick Editor */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">
                    {t('DC-Ladekurve', 'DC Charging Curve')}
                  </span>
                  <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                    10 → 80 % in ~{Math.round(sim10to80.chargeTimeMin)} {t('Min', 'min')} (Ø{' '}
                    {Math.round(sim10to80.avgPowerKw)} kW)
                  </span>
                </div>

                <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full h-32">
                  {[0, 0.5, 1].map((f) => {
                    const y = chartH - 22 - f * (chartH - 34);
                    return (
                      <g key={f}>
                        <line
                          x1="32"
                          x2={chartW - 12}
                          y1={y}
                          y2={y}
                          stroke="rgba(148,163,184,0.14)"
                          strokeDasharray="3 3"
                        />
                        <text x="28" y={y + 3} textAnchor="end" fontSize="9.5" fill="#94a3b8">
                          {Math.round(maxKw * f)}
                        </text>
                      </g>
                    );
                  })}
                  <polyline
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="2.6"
                    strokeLinejoin="round"
                    points={curvePts}
                  />
                  {sortedCurve.map((pt) => {
                    const x = 32 + (pt.soc / 100) * (chartW - 44);
                    const y = chartH - 22 - (pt.powerKw / maxKw) * (chartH - 34);
                    return (
                      <circle
                        key={pt.soc}
                        cx={x}
                        cy={y}
                        r="3.2"
                        fill="#fbbf24"
                        stroke="#020617"
                        strokeWidth="1.2"
                      />
                    );
                  })}
                  {[0, 20, 40, 60, 80, 100].map((s) => (
                    <text
                      key={s}
                      x={32 + (s / 100) * (chartW - 44)}
                      y={chartH - 5}
                      textAnchor="middle"
                      fontSize="9.5"
                      fill="#94a3b8"
                    >
                      {s}%
                    </text>
                  ))}
                </svg>

                <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 text-[11px]">
                  {sortedCurve.map((pt, idx) => (
                    <label
                      key={pt.soc}
                      className="flex flex-col rounded-lg border border-slate-800 bg-slate-900 px-2 py-1"
                    >
                      <span className="text-slate-500">{pt.soc}% SoC</span>
                      <input
                        type="number"
                        min={5}
                        max={350}
                        value={pt.powerKw}
                        onChange={(e) => {
                          const val = Number(e.target.value) || 10;
                          const nextCurve = sortedCurve.map((p, i) =>
                            i === idx ? { ...p, powerKw: val } : p,
                          );
                          setDraft({ ...draft, chargingCurve: nextCurve });
                        }}
                        className="bg-transparent font-semibold text-amber-300 outline-none"
                      />
                    </label>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="sticky bottom-0 flex items-center justify-between border-t border-slate-800 bg-slate-900/95 px-5 py-3.5">
          <button
            type="button"
            onClick={() => {
              onResetDefaults();
              setDraft({ ...DEFAULT_VEHICLES[0] });
            }}
            className="flex items-center gap-1.5 rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t('Standardwerte', 'Reset defaults')}
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 transition"
          >
            <Check className="h-4 w-4" />
            {t('Profil speichern', 'Save profile')}
          </button>
        </div>
      </div>
    </div>
  );
}

function VehiclePhotoSection({ vehicle }: { vehicle: VehicleProfile }) {
  const { t } = useI18n();
  const photo = useVehiclePhoto(vehicle.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const dataUrl = await prepareVehiclePhoto(file);
      if (!saveVehiclePhoto(vehicle.id, dataUrl)) {
        setError(
          t(
            'Speicher des Browsers ist voll. Bitte ein kleineres Bild wählen.',
            'Browser storage is full. Please choose a smaller image.',
          ),
        );
      }
    } catch {
      setError(t('Das Bild konnte nicht gelesen werden.', 'Could not read image.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
      <div className="flex h-20 w-40 shrink-0 items-center justify-center">
        {photo ? (
          <img
            src={photo}
            alt={t(`Foto von ${vehicle.name}`, `Photo of ${vehicle.name}`)}
            className="max-h-20 max-w-40 object-contain"
          />
        ) : (
          <Id3CarIllustration bodyColor={vehicle.colorHex} className="h-20 w-40" />
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-2 text-xs">
        <p className="text-slate-400">
          {t(
            'Eigenes Foto für die Fahrzeugkarte. Ein heller, einfarbiger Hintergrund wird automatisch entfernt. Bleibt nur auf diesem Gerät.',
            'Custom photo for the vehicle card. Solid light backgrounds are removed automatically. Stored only on this device.',
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <label
            className={`flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-800 px-3 font-semibold text-slate-100 hover:bg-slate-700 focus-within:outline focus-within:outline-2 focus-within:outline-sky-500 ${busy ? 'opacity-60' : ''}`}
          >
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
            {busy
              ? t('Wird bearbeitet …', 'Processing…')
              : photo
                ? t('Foto ersetzen', 'Replace photo')
                : t('Foto wählen', 'Choose photo')}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                void onFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          {photo && (
            <button
              type="button"
              onClick={() => saveVehiclePhoto(vehicle.id, null)}
              className="flex h-9 items-center gap-1.5 rounded-lg px-3 font-semibold text-slate-300 hover:bg-rose-500/15 hover:text-rose-200"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Entfernen
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-rose-300">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
