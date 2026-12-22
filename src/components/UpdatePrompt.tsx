import { useRegisterSW } from 'virtual:pwa-register/react';
import { useI18n } from '../lib/i18n';
import { useFields } from '../state/planner';

/**
 * A new app version is only activated when the user agrees, and never offered while
 * driving: an automatic reload mid-drive would interrupt navigation.
 */
export function UpdatePrompt() {
  const { t } = useI18n();
  const { cardView } = useFields('cardView');
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  if (!needRefresh || cardView === 'drive') return null;
  return (
    <div
      role="status"
      className="fixed left-1/2 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[60] flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-white/10 bg-card px-4 py-2 text-sm text-slate-100 shadow-2xl"
    >
      <span>{t('Neue Version verfügbar', 'New version available')}</span>
      <button
        type="button"
        onClick={() => void updateServiceWorker(true)}
        className="min-h-9 rounded-lg bg-brand-fill px-3 font-bold text-on-brand-fill"
      >
        {t('Aktualisieren', 'Update')}
      </button>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        className="min-h-9 rounded-lg px-2 text-slate-400"
        aria-label={t('Später aktualisieren', 'Update later')}
      >
        {t('Später', 'Later')}
      </button>
    </div>
  );
}
