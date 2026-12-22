import { Sun, Moon, Monitor } from 'lucide-react';
import { Cloud, CloudOff, Loader2, MonitorSmartphone, Radio, Settings, Zap } from 'lucide-react';
import { useDevMode } from '../lib/devMode';
import { useI18n } from '../lib/i18n';
import { useFields } from '../state/planner';
import { type Planner } from '../features/usePlanner';

export function Toolbar({
  planner,
}: {
  planner: Pick<
    Planner,
    'handleFetchLiveSoc' | 'retryProfileSync' | 'mode' | 'cycle' | 'openOptions'
  >;
}) {
  const devMode = useDevMode();
  const { t } = useI18n();
  const {
    cloudSyncStatus,
    cloudSyncError,
    setShowSettingsModal,
    setSettingsInitialTab,
    setShowAutoDemoModal,
    liveSocReading,
    fetchingSoc,
  } = useFields(
    'cloudSyncStatus',
    'cloudSyncError',
    'setShowSettingsModal',
    'setSettingsInitialTab',
    'setShowAutoDemoModal',
    'liveSocReading',
    'fetchingSoc',
  );
  const { handleFetchLiveSoc, retryProfileSync, mode, cycle, openOptions } = planner;

  return (
    <>
      <div className="pointer-events-none fixed right-3 top-[calc(env(safe-area-inset-top)+0.75rem)] sm:right-4 sm:top-[calc(env(safe-area-inset-top)+1rem)] z-30 flex items-center gap-2">
        <button
          type="button"
          onClick={cycle}
          aria-label={t('Darstellung wechseln', 'Switch appearance')}
          title={
            t('Darstellung wechseln · ', 'Switch appearance · ') +
            (mode === 'system'
              ? t('Automatisch', 'Auto')
              : mode === 'dark'
                ? t('Dunkel', 'Dark')
                : t('Hell', 'Light'))
          }
          className="pointer-events-auto flex h-10 items-center gap-2 rounded-full border border-white/10 bg-surface/95 px-3 text-xs shadow-lg"
        >
          {mode === 'system' ? (
            <Monitor size={17} />
          ) : mode === 'light' ? (
            <Sun size={17} />
          ) : (
            <Moon size={17} />
          )}
          <span className="hidden sm:inline">
            {mode === 'system'
              ? 'System'
              : mode === 'light'
                ? t('Hell', 'Light')
                : t('Dunkel', 'Dark')}
          </span>
        </button>
        {cloudSyncStatus === 'error' ? (
          <button
            type="button"
            onClick={() => void retryProfileSync()}
            aria-label="Synchronisierung fehlgeschlagen, erneut versuchen"
            className="pointer-events-auto flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-full border border-rose-500/45 bg-rose-950/85 px-3 text-[11px] font-semibold text-rose-200 shadow-xl backdrop-blur-xl hover:bg-rose-900/80 transition cursor-pointer"
            title={
              cloudSyncError || 'Cloudflare KV Sync fehlgeschlagen — klicken für erneuten Versuch'
            }
          >
            <CloudOff className="h-3.5 w-3.5 text-rose-400" />
            <span className="hidden md:inline">Sync-Fehler · Retry</span>
          </button>
        ) : (
          <span
            className="pointer-events-auto hidden md:flex h-10 items-center gap-1.5 rounded-full border border-white/10 bg-surface/90 px-3 text-[11px] font-semibold text-slate-300 shadow-xl backdrop-blur-xl"
            title={
              cloudSyncStatus === 'synced'
                ? 'In Cloudflare KV bestätigt gespeichert (PC ↔ Handy)'
                : cloudSyncStatus === 'saving'
                  ? 'Änderungen werden in Cloudflare KV geschrieben...'
                  : cloudSyncStatus === 'pending'
                    ? 'Lokale Änderungen vorgemerkt — Cloud-Sync startet gleich'
                    : 'Nur lokal im Browser gespeichert (kein aktives Cloudflare KV)'
            }
          >
            <Cloud
              className={`h-3.5 w-3.5 ${
                cloudSyncStatus === 'saving' || cloudSyncStatus === 'pending'
                  ? 'animate-pulse text-amber-300'
                  : cloudSyncStatus === 'synced'
                    ? 'text-brand'
                    : 'text-slate-400'
              }`}
            />
            <span>
              {cloudSyncStatus === 'synced'
                ? 'KV Sync'
                : cloudSyncStatus === 'saving'
                  ? 'Sync...'
                  : cloudSyncStatus === 'pending'
                    ? t('Ausstehend', 'Pending')
                    : t('Lokal', 'Local')}
            </span>
          </span>
        )}
        <button
          type="button"
          onClick={handleFetchLiveSoc}
          className={`pointer-events-auto flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold shadow-xl backdrop-blur-xl transition cursor-pointer ${
            liveSocReading
              ? 'border-brand/50 bg-card/95 text-brand'
              : 'border-white/10 bg-surface/90 text-slate-200 hover:bg-field'
          }`}
          title="Live-Akkustand vom Auto abrufen"
        >
          {fetchingSoc ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" />
          ) : (
            <Radio className="h-3.5 w-3.5 text-brand" />
          )}
          <span className="hidden sm:inline num">
            {liveSocReading ? `Live ${liveSocReading.socPct}%` : 'Live-SoC'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => openOptions('charging')}
          className="pointer-events-auto flex h-10 items-center gap-1.5 rounded-full border border-white/10 bg-surface/90 px-3.5 text-xs font-semibold text-slate-200 shadow-xl backdrop-blur-xl hover:bg-field transition cursor-pointer"
          title={t(
            'Ladepräferenzen, Stalls & Max-Ladelimit',
            'Charging preferences, stalls & max limit',
          )}
        >
          <Zap className="h-3.5 w-3.5 text-amber-400" />
          <span className="hidden md:inline">{t('Laden', 'Charging')}</span>
        </button>

        {devMode && (
          <button
            type="button"
            onClick={() => setShowAutoDemoModal(true)}
            className="pointer-events-auto flex h-10 items-center gap-1.5 rounded-full border border-brand/35 bg-surface/90 px-3.5 text-xs font-semibold text-brand shadow-xl backdrop-blur-xl hover:bg-field transition cursor-pointer"
            title="Android Auto & AAPS Bolus-Wizard Simulator"
          >
            <MonitorSmartphone className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Auto Demo</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setSettingsInitialTab('tomtom');
            setShowSettingsModal(true);
          }}
          className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-surface/90 text-slate-200 shadow-xl backdrop-blur-xl hover:bg-field transition cursor-pointer"
          title={t(
            'Sprache, API-Keys, Ladekarten & Live-SoC Einstellungen',
            'Language, API keys, charging cards & Live SoC settings',
          )}
        >
          <Settings className="h-4 w-4 text-slate-200" />
        </button>
      </div>
    </>
  );
}
