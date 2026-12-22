import {
  CheckCircle2,
  CreditCard,
  Globe,
  KeyRound,
  Loader2,
  Plus,
  Radio,
  Settings,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../lib/i18n';
import { CHARGING_NETWORKS } from '../../shared/networks';
import type {
  ChargingCard,
  LiveSocConfig,
  LiveSocReading,
  NetworkPreference,
  TripOptions,
} from '../../shared/types';
import { Switch } from './Controls';
import { apiFetch, readJson } from '../lib/apiClient';
import { ServerAccessSection } from './settings/ServerAccessSection';
import { setDevMode, useDevModeSetting } from '../lib/devMode';
import { useDialog } from '../lib/useDialog';

interface SettingsModalProps {
  initialTab?: 'tomtom' | 'networks' | 'livesoc';
  tomtomKey: string;
  onSaveTomTomKey: (key: string) => void;
  econtrolKey: string;
  onSaveEControlKey: (key: string) => void;
  ocmKey: string;
  onSaveOcmKey: (key: string) => void;
  serverTomTomActive?: boolean;
  serverEControlActive?: boolean;
  serverOcmActive?: boolean;
  options: TripOptions;
  onUpdateOptions: (opts: TripOptions) => void;
  liveSocConfig: LiveSocConfig;
  onSaveLiveSocConfig: (cfg: LiveSocConfig) => void;
  onApplyLiveSoc: (reading: LiveSocReading) => void;
  onClose: () => void;
}

export function SettingsModal({
  initialTab = 'tomtom',
  tomtomKey,
  onSaveTomTomKey,
  econtrolKey,
  onSaveEControlKey,
  ocmKey,
  onSaveOcmKey,
  serverTomTomActive = false,
  serverEControlActive = false,
  serverOcmActive = false,
  options,
  onUpdateOptions,
  liveSocConfig,
  onSaveLiveSocConfig,
  onApplyLiveSoc,
  onClose,
}: SettingsModalProps) {
  const dialogRef = useDialog(onClose);
  const [tab, setTab] = useState<'tomtom' | 'networks' | 'livesoc'>(initialTab);

  // TomTom state
  const [keyDraft, setKeyDraft] = useState(tomtomKey);
  const [testingKey, setTestingKey] = useState(false);
  const [keyResult, setKeyResult] = useState<{ ok: boolean; message: string } | null>(null);

  // E-Control Austria state
  const [ecDraft, setEcDraft] = useState(econtrolKey);
  const [testingEc, setTestingEc] = useState(false);
  const [ecResult, setEcResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Open Charge Map (EU holiday coverage)
  const [ocmDraft, setOcmDraft] = useState(ocmKey);
  const [ocmSaved, setOcmSaved] = useState(false);

  // Live-SoC state
  const [socDraft, setSocDraft] = useState<LiveSocConfig>({ ...liveSocConfig });
  const [testingSoc, setTestingSoc] = useState(false);
  const [socResult, setSocResult] = useState<{ ok: boolean; message: string } | null>(null);

  const testTomTom = async () => {
    setTestingKey(true);
    setKeyResult(null);
    try {
      const res = await apiFetch('/api/test-tomtom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: keyDraft }),
      });
      const data = await readJson<{ ok: boolean; message: string }>(res);
      setKeyResult(data);
      if (data.ok) {
        onSaveTomTomKey(keyDraft);
      }
    } catch (e) {
      setKeyResult({
        ok: false,
        message: e instanceof Error ? e.message : 'Server nicht erreichbar.',
      });
    } finally {
      setTestingKey(false);
    }
  };

  const testEControl = async () => {
    setTestingEc(true);
    setEcResult(null);
    try {
      const res = await apiFetch('/api/test-econtrol', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: ecDraft }),
      });
      const data = await readJson<{ ok: boolean; message: string }>(res);
      setEcResult(data);
      if (data.ok) {
        onSaveEControlKey(ecDraft);
      }
    } catch (e) {
      setEcResult({
        ok: false,
        message: e instanceof Error ? e.message : 'Server nicht erreichbar.',
      });
    } finally {
      setTestingEc(false);
    }
  };

  const testLiveSoc = async () => {
    setTestingSoc(true);
    setSocResult(null);
    onSaveLiveSocConfig(socDraft);
    try {
      const res = await apiFetch('/api/live-soc/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(socDraft),
      });
      type SocResponse = { ok: boolean; reading?: LiveSocReading; error?: string };
      const data = await readJson<SocResponse>(res).catch((e: unknown): SocResponse => ({
        ok: false,
        error: e instanceof Error ? e.message : 'Live-SoC Abruf fehlgeschlagen.',
      }));
      if (data.ok && data.reading) {
        setSocResult({
          ok: true,
          message: `Verbunden! Aktueller SoC: ${data.reading.socPct}% (${data.reading.source})`,
        });
        onApplyLiveSoc(data.reading);
      } else {
        setSocResult({ ok: false, message: data.error || 'Kein Wert empfangen.' });
      }
    } catch {
      setSocResult({ ok: false, message: 'Abruf fehlgeschlagen.' });
    } finally {
      setTestingSoc(false);
    }
  };

  const setNetworkPref = (networkId: string, pref: NetworkPreference) => {
    onUpdateOptions({
      ...options,
      networkPreferences: {
        ...options.networkPreferences,
        [networkId]: pref,
      },
    });
  };

  const updateCard = (id: string, patch: Partial<ChargingCard>) => {
    onUpdateOptions({
      ...options,
      chargingCards: (options.chargingCards ?? []).map((c) =>
        c.id === id ? { ...c, ...patch } : c,
      ),
    });
  };

  const addCustomCard = () => {
    const custom: ChargingCard = {
      id: `custom-${Date.now()}`,
      name: 'Meine Ladekarte',
      enabled: true,
      color: '#6ed684',
      partnerNetworkIds: [],
      billingMode: 'kwh',
      ownRateEur: 0.52,
      notes: 'Gilt überall (eigenes Tarif-Profil)',
    };
    onUpdateOptions({
      ...options,
      chargingCards: [...(options.chargingCards ?? []), custom],
    });
  };

  const deleteCard = (id: string) => {
    onUpdateOptions({
      ...options,
      chargingCards: (options.chargingCards ?? []).filter((c) => c.id !== id),
    });
  };

  const { lang, setLang, t } = useI18n();
  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://drive.example.com';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-3 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('Einstellungen', 'Settings')}
        tabIndex={-1}
        className="max-h-[calc(92dvh-env(safe-area-inset-top))] w-full max-w-2xl overflow-y-auto rounded-t-[28px] sm:rounded-[28px] border border-white/10 bg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/8 bg-surface/95 px-5 py-4 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
              <Settings className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                {t('Einstellungen & Live-APIs', 'Settings & Live APIs')}
              </h2>
              <p className="text-xs text-slate-400">Web-Build {import.meta.env.VITE_APP_BUILD}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-card text-slate-300 hover:bg-card-hover hover:text-white cursor-pointer"
            aria-label={t('Schließen', 'Close')}
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-white/8 px-5 pt-2 gap-1">
          {[
            {
              id: 'tomtom',
              label: t('Live-APIs (TomTom & E-Control)', 'Live APIs (TomTom & E-Control)'),
              icon: KeyRound,
            },
            {
              id: 'networks',
              label: t('Ladekarten & Netze', 'Charging Cards & Networks'),
              icon: CreditCard,
            },
            { id: 'livesoc', label: 'Live-SoC', icon: Radio },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={`flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-semibold transition cursor-pointer ${
                  tab === item.id
                    ? 'border-brand text-brand'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="p-5 space-y-5">
          {tab === 'tomtom' && (
            <div className="space-y-5 text-xs">
              {/* Language Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card p-4">
                <div className="flex items-center gap-2.5">
                  <Globe className="h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-bold text-white">
                      {t('Sprache / Language', 'Language / Sprache')}
                    </div>
                    <p className="text-slate-400">
                      {t(
                        'Oberfläche zwischen Deutsch und Englisch umschalten.',
                        'Switch the app interface between English and German.',
                      )}
                    </p>
                  </div>
                </div>
                <div
                  role="group"
                  aria-label={t('Sprache auswählen', 'Select language')}
                  className="grid shrink-0 grid-cols-2 rounded-xl border border-white/10 bg-field p-1 text-xs"
                >
                  <button
                    type="button"
                    aria-pressed={lang === 'de'}
                    onClick={() => setLang('de')}
                    className={`rounded-lg px-3 py-1.5 font-semibold transition cursor-pointer ${
                      lang === 'de'
                        ? 'bg-brand-fill text-on-brand-fill'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Deutsch
                  </button>
                  <button
                    type="button"
                    aria-pressed={lang === 'en'}
                    onClick={() => setLang('en')}
                    className={`rounded-lg px-3 py-1.5 font-semibold transition cursor-pointer ${
                      lang === 'en'
                        ? 'bg-brand-fill text-on-brand-fill'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    English
                  </button>
                </div>
              </div>

              <ServerAccessSection />
              <DevModeSwitch />
              {/* 1. TomTom Section */}
              <div className="rounded-2xl bg-card p-4 space-y-3">
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <span>
                      {t(
                        'TomTom Developer API (Live-Verkehr & Live-Belegung)',
                        'TomTom Developer API (Live Traffic & Availability)',
                      )}
                    </span>
                    {serverTomTomActive && (
                      <span className="rounded-full bg-brand-fill/15 px-2 py-0.5 text-[10px] font-bold text-brand">
                        {t('Server-Secret aktiv', 'Server secret active')}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-slate-400">
                    {t(
                      'Kostenlos bis 2.500 Anfragen/Tag unter ',
                      'Free up to 2,500 requests/day at ',
                    )}
                    <a
                      href="https://developer.tomtom.com/"
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-400 underline"
                    >
                      developer.tomtom.com
                    </a>
                    .
                  </p>
                </div>

                <div className="flex gap-2">
                  <input
                    type="password"
                    placeholder={
                      serverTomTomActive
                        ? t(
                            'Server-Secret aktiv (optional überschreiben)...',
                            'Server secret active (optional override)...',
                          )
                        : t('TomTom API-Key...', 'TomTom API key...')
                    }
                    value={keyDraft}
                    onChange={(e) => setKeyDraft(e.target.value)}
                    className="h-10 flex-1 rounded-xl border border-white/10 bg-field px-3 text-sm text-slate-100 outline-none focus:border-brand"
                  />
                  <button
                    type="button"
                    onClick={testTomTom}
                    disabled={testingKey || (!keyDraft.trim() && !serverTomTomActive)}
                    className="flex h-10 items-center gap-1.5 rounded-xl bg-brand-fill px-4 font-bold text-on-brand-fill hover:bg-brand-fill-hover disabled:opacity-50 cursor-pointer"
                  >
                    {testingKey && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {!keyDraft.trim() && serverTomTomActive
                      ? t('Server-Key testen', 'Test server key')
                      : t('Testen & Speichern', 'Test & Save')}
                  </button>
                </div>

                {keyResult && (
                  <div
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${
                      keyResult.ok
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                    }`}
                  >
                    {keyResult.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0" />
                    )}
                    <span>{keyResult.message}</span>
                  </div>
                )}

                {tomtomKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setKeyDraft('');
                      onSaveTomTomKey('');
                      setKeyResult(null);
                    }}
                    className="text-rose-400 hover:underline cursor-pointer"
                  >
                    {t('TomTom Key aus Browser entfernen', 'Remove TomTom key from browser')}
                  </button>
                )}
              </div>

              {/* 2. E-Control Austria Section */}
              <div className="rounded-2xl bg-card p-4 space-y-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-white">
                    <span>
                      {t(
                        'E-Control Österreich API (Ad-hoc Live-Preise & AT-Säulen)',
                        'E-Control Austria API (Live Ad-hoc Prices & Status)',
                      )}
                    </span>
                    {serverEControlActive ? (
                      <span className="rounded-full bg-brand-fill/15 px-2 py-0.5 text-[10px] font-bold text-brand">
                        {t('Server-Secret aktiv', 'Server secret active')}
                      </span>
                    ) : (
                      <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                        {t('AT Gratis', 'AT Free')}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-slate-400">
                    {t(
                      'Offizielle österreichische Ladestellen-API (',
                      'Official Austrian charging directory API (',
                    )}
                    <a
                      href="https://admin.ladestellen.at/#/api/registrieren"
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-400 underline"
                    >
                      admin.ladestellen.at
                    </a>
                    , Domain{' '}
                    <code className="text-slate-200">{originUrl.replace(/^https?:\/\//, '')}</code>
                    ).{' '}
                    {t(
                      'Liefert gesetzliche Ad-hoc-Livepreise & Live-Status an österreichischen Ladestopps.',
                      'Provides official live ad-hoc prices & stall status across Austria.',
                    )}
                  </p>
                </div>

                <div className="flex gap-2">
                  <input
                    type="password"
                    placeholder={
                      serverEControlActive
                        ? t(
                            'Server-Secret aktiv (optional überschreiben)...',
                            'Server secret active (optional override)...',
                          )
                        : t('E-Control API-Key...', 'E-Control API key...')
                    }
                    value={ecDraft}
                    onChange={(e) => setEcDraft(e.target.value)}
                    className="h-10 flex-1 rounded-xl border border-white/10 bg-field px-3 text-sm text-slate-100 outline-none focus:border-brand"
                  />
                  <button
                    type="button"
                    onClick={testEControl}
                    disabled={testingEc || (!ecDraft.trim() && !serverEControlActive)}
                    className="flex h-10 items-center gap-1.5 rounded-xl bg-brand-fill px-4 font-bold text-on-brand-fill hover:bg-brand-fill-hover disabled:opacity-50 cursor-pointer"
                  >
                    {testingEc && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {!ecDraft.trim() && serverEControlActive
                      ? t('Server-Key testen', 'Test server key')
                      : t('Testen & Speichern', 'Test & Save')}
                  </button>
                </div>

                {ecResult && (
                  <div
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${
                      ecResult.ok
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                    }`}
                  >
                    {ecResult.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0" />
                    )}
                    <span>{ecResult.message}</span>
                  </div>
                )}

                {econtrolKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setEcDraft('');
                      onSaveEControlKey('');
                      setEcResult(null);
                    }}
                    className="text-rose-400 hover:underline cursor-pointer"
                  >
                    {t('E-Control Key aus Browser entfernen', 'Remove E-Control key from browser')}
                  </button>
                )}
              </div>

              {/* 3. Open Charge Map (EU Holiday Coverage: IT, HR, SI, DE, CH) */}
              <div className="rounded-2xl bg-card p-4 space-y-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-white">
                    <span>
                      {t(
                        'Open Charge Map API (EU-Abdeckung: IT / HR / SI / DE)',
                        'Open Charge Map API (EU Coverage: IT / HR / SI / DE)',
                      )}
                    </span>
                    {serverOcmActive ? (
                      <span className="rounded-full bg-brand-fill/15 px-2 py-0.5 text-[10px] font-bold text-brand">
                        {t('Server-Secret aktiv', 'Server secret active')}
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                        {t('Optional / Gratis', 'Optional / Free')}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-slate-400">
                    {t(
                      'Ergänzt TomTom/OSM im EU-Ausland mit echten Stall-Zahlen & Community-Infos (',
                      'Augments TomTom/OSM across Europe with stall counts & community data (',
                    )}
                    <a
                      href="https://openchargemap.org/site/develop/api"
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-400 underline"
                    >
                      openchargemap.org
                    </a>
                    ).
                  </p>
                </div>

                <div className="flex gap-2">
                  <input
                    type="password"
                    placeholder={
                      serverOcmActive
                        ? t(
                            'Server-Secret aktiv (optional überschreiben)...',
                            'Server secret active (optional override)...',
                          )
                        : t(
                            'Open Charge Map API-Key (optional)...',
                            'Open Charge Map API key (optional)...',
                          )
                    }
                    value={ocmDraft}
                    onChange={(e) => {
                      setOcmDraft(e.target.value);
                      setOcmSaved(false);
                    }}
                    className="h-10 flex-1 rounded-xl border border-white/10 bg-field px-3 text-sm text-slate-100 outline-none focus:border-brand"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onSaveOcmKey(ocmDraft);
                      setOcmSaved(true);
                    }}
                    className="flex h-10 items-center gap-1.5 rounded-xl bg-inverse px-4 font-bold text-on-inverse hover:bg-inverse-hover cursor-pointer"
                  >
                    {t('Speichern', 'Save')}
                  </button>
                </div>
                {ocmSaved && (
                  <div className="text-[11px] font-semibold text-emerald-300">
                    ✓ {t('Open Charge Map Key gespeichert.', 'Open Charge Map key saved.')}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'networks' && (
            <div className="space-y-5 text-xs">
              {/* Ladekarten-Wallet */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold text-white">
                      {t('Dein Ladekarten-Wallet', 'Your Charging Card Wallet')}
                    </div>
                    <p className="text-slate-400">
                      {t(
                        'Aktivierte Karten werden an jedem Stopp automatisch verglichen (kWh- & AT-Minutentarife anhand der echten Fahrzeug-Ladezeit!).',
                        'Enabled cards are automatically compared at every stop (kWh & per-minute tariffs using actual vehicle charge duration).',
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addCustomCard}
                    className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-card px-3 font-semibold text-brand hover:bg-card-hover cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> {t('Karte', 'Card')}
                  </button>
                </div>

                <div className="space-y-2">
                  {(options.chargingCards ?? []).map((card) => (
                    <div
                      key={card.id}
                      className={`rounded-2xl border p-3 space-y-2 transition ${
                        card.enabled
                          ? 'border-white/10 bg-card'
                          : 'border-white/5 bg-field opacity-60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <span
                            className="h-3 w-3 shrink-0 rounded-full"
                            style={{ backgroundColor: card.color }}
                          />
                          <input
                            type="text"
                            value={card.name}
                            onChange={(e) => updateCard(card.id, { name: e.target.value })}
                            className="w-full bg-transparent text-sm font-bold text-white outline-none"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={card.enabled}
                            ariaLabel={card.name}
                            onChange={(enabled) => updateCard(card.id, { enabled })}
                          />
                          {card.id.startsWith('custom-') && (
                            <button
                              type="button"
                              onClick={() => deleteCard(card.id)}
                              className="text-slate-400 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={card.billingMode}
                          onChange={(e) =>
                            updateCard(card.id, {
                              billingMode: e.target.value as 'kwh' | 'minute',
                            })
                          }
                          className="h-8 rounded-lg border border-white/10 bg-field px-2 text-[11px] font-semibold text-slate-200"
                        >
                          <option value="kwh">€/kWh</option>
                          <option value="minute">
                            {t('€/Min (AT Zeittarif)', '€/min (time tariff)')}
                          </option>
                        </select>

                        <label className="flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-field px-2 text-[11px] text-slate-300">
                          <span className="text-slate-500">{t('Eigennetz:', 'Own network:')}</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="2"
                            value={card.ownRateEur}
                            onChange={(e) =>
                              updateCard(card.id, { ownRateEur: Number(e.target.value) || 0 })
                            }
                            className="w-12 bg-transparent text-right font-bold text-brand outline-none num"
                          />
                          <span>€</span>
                        </label>

                        <label className="flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-field px-2 text-[11px] text-slate-300">
                          <span className="text-slate-500">Roaming:</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="2"
                            placeholder="—"
                            value={card.roamingRateEur ?? ''}
                            onChange={(e) =>
                              updateCard(card.id, {
                                roamingRateEur:
                                  e.target.value === '' ? undefined : Number(e.target.value),
                              })
                            }
                            className="w-12 bg-transparent text-right font-bold text-slate-200 outline-none num"
                          />
                          <span>€</span>
                        </label>
                      </div>

                      {card.notes && <div className="text-[11px] text-slate-400">{card.notes}</div>}
                    </div>
                  ))}
                </div>
              </div>

              {/* Network Preferences */}
              <div className="space-y-2 border-t border-white/8 pt-4">
                <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                  <Zap className="h-4 w-4 text-amber-400" />
                  {t('Ladenetzwerk-Priorisierung (AT & DACH)', 'Charging Network Priority')}
                </div>
                <div className="space-y-1.5">
                  {CHARGING_NETWORKS.map((net) => {
                    const pref = options.networkPreferences[net.id] ?? 'neutral';
                    return (
                      <div
                        key={net.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-card px-3 py-2"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: net.color }}
                          />
                          <span className="font-medium text-slate-100">{net.name}</span>
                          <span className="rounded bg-field px-1.5 py-0.5 text-[10px] text-slate-400">
                            {net.region}
                          </span>
                        </div>
                        <div className="flex rounded-full bg-field p-0.5">
                          {(
                            [
                              [
                                'prefer',
                                t('Bevorzugen', 'Prefer'),
                                'bg-brand-fill text-on-brand-fill',
                              ],
                              ['neutral', 'Neutral', 'bg-raised text-white'],
                              ['avoid', t('Meiden', 'Avoid'), 'bg-rose-500 text-white'],
                            ] as const
                          ).map(([val, lbl, activeCls]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => setNetworkPref(net.id, val)}
                              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                                pref === val ? activeCls : 'text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === 'livesoc' && (
            <div className="space-y-4 text-xs">
              <div className="rounded-2xl bg-card p-3.5 text-slate-300">
                {t(
                  'Verbinde dein E-Auto mit 1 Klick für Live-Akkustand & Standort über Home Assistant, EVCC im Heimnetz oder einen Webhook / OBD2-Push (z. B. WiCAN Pro — gespeichert in Cloudflare KV oder lokalem Datei-KV).',
                  'Connect your EV with 1 click for live battery SoC & location via Home Assistant, EVCC on your LAN, or a Webhook / OBD2 push (e.g. WiCAN Pro — stored in Cloudflare KV or local file KV).',
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    ['none', t('Aus (Manuell)', 'Off (Manual)')],
                    ['homeassistant', 'Home Assistant'],
                    ['evcc', 'EVCC (LAN/NAS)'],
                    ['webhook', 'Webhook / OBD2'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSocDraft({ ...socDraft, provider: id })}
                    className={`h-10 rounded-xl border px-3 font-semibold transition cursor-pointer ${
                      socDraft.provider === id
                        ? 'border-brand bg-brand-fill/15 text-brand'
                        : 'border-white/10 bg-card text-slate-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {socDraft.provider === 'homeassistant' && (
                <div className="space-y-2.5 rounded-2xl bg-card p-4">
                  <label className="block space-y-1">
                    <span className="text-slate-400">Home Assistant URL</span>
                    <input
                      type="url"
                      value={socDraft.haUrl}
                      onChange={(e) => setSocDraft({ ...socDraft, haUrl: e.target.value })}
                      placeholder="https://homeassistant.local:8123"
                      className="h-10 w-full rounded-xl border border-white/10 bg-field px-3 text-slate-100"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-slate-400">Long-Lived Access Token</span>
                    <input
                      type="password"
                      value={socDraft.haToken}
                      onChange={(e) => setSocDraft({ ...socDraft, haToken: e.target.value })}
                      placeholder="eyJ0eXAiOiJKV1Qi..."
                      className="h-10 w-full rounded-xl border border-white/10 bg-field px-3 text-slate-100"
                    />
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="text-slate-400">SoC Entity ID</span>
                      <input
                        type="text"
                        value={socDraft.haSocEntity}
                        onChange={(e) => setSocDraft({ ...socDraft, haSocEntity: e.target.value })}
                        className="h-10 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-400">
                        {t('Laden-Entity (opt.)', 'Charging entity (opt.)')}
                      </span>
                      <input
                        type="text"
                        value={socDraft.haChargingEntity}
                        onChange={(e) =>
                          setSocDraft({ ...socDraft, haChargingEntity: e.target.value })
                        }
                        className="h-10 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-400">GPS-Tracker (opt.)</span>
                      <input
                        type="text"
                        value={socDraft.haLocationEntity}
                        onChange={(e) =>
                          setSocDraft({ ...socDraft, haLocationEntity: e.target.value })
                        }
                        className="h-10 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
                      />
                    </label>
                  </div>
                </div>
              )}

              {socDraft.provider === 'evcc' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-2xl bg-card p-4">
                  <label className="space-y-1">
                    <span className="text-slate-400">EVCC URL</span>
                    <input
                      type="url"
                      value={socDraft.evccUrl}
                      onChange={(e) => setSocDraft({ ...socDraft, evccUrl: e.target.value })}
                      className="h-10 w-full rounded-xl border border-white/10 bg-field px-3 text-slate-100"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400">
                      {t('Fahrzeugname in EVCC', 'Vehicle name in EVCC')}
                    </span>
                    <input
                      type="text"
                      value={socDraft.evccVehicleName}
                      onChange={(e) =>
                        setSocDraft({ ...socDraft, evccVehicleName: e.target.value })
                      }
                      className="h-10 w-full rounded-xl border border-white/10 bg-field px-3 text-slate-100"
                    />
                  </label>
                </div>
              )}

              {socDraft.provider === 'webhook' && (
                <div className="rounded-2xl bg-card p-4 space-y-2">
                  <div className="font-semibold text-white">
                    {t(
                      'Webhook / WiCAN Pro OBD2 / CarConnectivity Endpunkt',
                      'Webhook / WiCAN Pro OBD2 / CarConnectivity Endpoint',
                    )}
                  </div>
                  <p className="text-slate-400">
                    {t(
                      'Unterstützt SoC, GPS, Ladeleistung und HV-Akkutemperatur (fließt direkt in die Ladekurve ein). Ein fertiger Docker-/Portainer-Stack liegt in ',
                      'Supports SoC, GPS, charging power, and HV battery temperature (fed directly into the charging curve). Ready-to-use Docker stack in ',
                    )}
                    <code className="text-slate-200">docker-compose.telemetry.yml</code>.
                  </p>
                  <pre className="overflow-x-auto rounded-xl bg-field p-3 text-[11px] text-brand">
                    {`POST ${originUrl}/api/telemetry/push
Content-Type: application/json

{
  "soc": 78,
  "batteryTempC": 14.5,
  "isCharging": false,
  "lat": 47.0707,
  "lng": 15.4395,
  "source": "WiCAN Pro"
}`}
                  </pre>
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSaveLiveSocConfig(socDraft);
                    setSocResult({
                      ok: true,
                      message: t('Live-SoC Einstellungen gespeichert.', 'Live SoC settings saved.'),
                    });
                  }}
                  className="h-10 rounded-full bg-card px-4 font-semibold text-white hover:bg-card-hover cursor-pointer"
                >
                  {t('Speichern', 'Save')}
                </button>
                {socDraft.provider !== 'none' && (
                  <button
                    type="button"
                    onClick={testLiveSoc}
                    disabled={testingSoc}
                    className="flex h-10 items-center gap-1.5 rounded-full bg-brand-fill px-4 font-bold text-on-brand-fill hover:bg-brand-fill-hover disabled:opacity-50 cursor-pointer"
                  >
                    {testingSoc && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {t('Testen & SoC laden', 'Test & Fetch SoC')}
                  </button>
                )}
              </div>

              {socResult && (
                <div
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${
                    socResult.ok
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {socResult.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{socResult.message}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DevModeSwitch() {
  const { t } = useI18n();
  const on = useDevModeSetting();
  return (
    <label className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-card p-4">
      <span>
        <span className="block text-sm font-semibold text-white">
          {t('Entwickler-Funktionen', 'Developer Features')}
        </span>
        <span className="block text-slate-400">
          {t(
            'Zeigt den Android-Auto- und Bolus-Simulator in der Werkzeugleiste.',
            'Shows the Android Auto & Bolus simulator in the toolbar.',
          )}
        </span>
      </span>
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => setDevMode(e.target.checked)}
        className="h-5 w-5 accent-[var(--brand-fill)]"
      />
    </label>
  );
}
