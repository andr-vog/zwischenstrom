import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, Loader2, RefreshCw, XCircle } from 'lucide-react';
import {
  shortVersion,
  updatePhase,
  type UpdateInfo,
  type UpdateProgress,
  type UpdaterStatus,
} from '../../../shared/update';
import { apiFetch, readJson } from '../../lib/apiClient';
import { reloadWithNewVersion } from '../../lib/appReload';
import { useI18n } from '../../lib/i18n';

const POLL_MS = 3000;
const SETUP_URL =
  'https://github.com/andr-vog/zwischenstrom/blob/main/FORK.md#updating-the-server-from-the-app';

/** Installs the newest version on the server. The work is done by the updater on the host. */
export function UpdateSection() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  /** True once an update was started here, so that an older result is not shown as news. */
  const [started, setStarted] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    setError('');
    try {
      const loaded = await readJson<UpdateInfo>(await apiFetch('/api/update', { signal }));
      setNow(Date.now());
      setInfo(loaded);
    } catch (e) {
      if (!signal?.aborted) setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const busy = info !== null && updatePhase(info, now) === 'busy';
  useEffect(() => {
    if (!busy) return;
    const controller = new AbortController();
    const poll = async () => {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(POLL_MS * 2)]);
        const res = await apiFetch('/api/update/progress', { signal });
        const progress = await readJson<UpdateProgress>(res);
        if (!controller.signal.aborted) setInfo((prev) => prev && { ...prev, ...progress });
      } catch {
        // Expected: the server is away for a moment while it restarts.
      }
      if (!controller.signal.aborted) setNow(Date.now());
    };
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [busy]);

  const start = async () => {
    setError('');
    try {
      const res = await apiFetch('/api/update', { method: 'POST' });
      const progress = await readJson<UpdateProgress>(res);
      setStarted(true);
      setNow(Date.now());
      setInfo((prev) => prev && { ...prev, ...progress });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <UpdateView
      info={info}
      error={error}
      now={now}
      started={started}
      onStart={() => void start()}
      onRefresh={() => void load()}
      onReload={() => void reloadWithNewVersion()}
    />
  );
}

interface UpdateViewProps {
  info: UpdateInfo | null;
  error: string;
  now: number;
  started: boolean;
  onStart: () => void;
  onRefresh: () => void;
  onReload: () => void;
}

export function UpdateView({
  info,
  error,
  now,
  started,
  onStart,
  onRefresh,
  onReload,
}: UpdateViewProps) {
  const { t, lang } = useI18n();
  const phase = info ? updatePhase(info, now) : null;
  const isNew = Boolean(info?.latest && info.latest.version !== info.current);
  const dateTime = (iso: string) =>
    new Date(iso).toLocaleString(lang === 'en' ? 'en-GB' : 'de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  const failure = (status: UpdaterStatus | null) =>
    status?.reason === 'pull'
      ? t(
          'Die neue Version konnte nicht geladen werden. Es läuft weiter die bisherige.',
          'The new version could not be downloaded. The previous one keeps running.',
        )
      : status?.reason === 'version'
        ? t(
            'Die geladene Version ist nicht erkennbar. Es läuft weiter die bisherige.',
            'The downloaded version could not be identified. The previous one keeps running.',
          )
        : t(
            'Die neue Version startet nicht. Bitte auf dem Server nachsehen.',
            'The new version does not start. Please check the server.',
          );

  let headline = t('Suche nach Updates …', 'Checking for updates …');
  if (info) {
    if (phase === 'busy') headline = t('Update läuft …', 'Updating …');
    else if (phase === 'done' && started) headline = t('Update fertig', 'Update finished');
    else if (!info.latest)
      headline = t('Neueste Version unbekannt', 'Newest version could not be determined');
    else headline = isNew ? t('Update verfügbar', 'Update available') : t('Aktuell', 'Up to date');
  } else if (error) headline = t('Abfrage fehlgeschlagen', 'Check failed');

  const showOffer = info !== null && isNew && phase !== 'busy' && !(phase === 'done' && started);

  return (
    <div className="space-y-4 text-xs">
      <div className="rounded-2xl bg-card p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div role="status">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              {(phase === 'busy' || (!info && !error)) && (
                <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden="true" />
              )}
              {headline}
            </div>
            {info && (
              <p className="mt-1 text-slate-400">
                {t('Auf dem Server:', 'On the server:')}{' '}
                {info.current ? shortVersion(info.current) : t('unbekannt', 'unknown')}
                {info.latest && isNew && (
                  <>
                    <br />
                    {t('Neu:', 'New:')} {shortVersion(info.latest.version)} ·{' '}
                    {dateTime(info.latest.builtAt)}
                  </>
                )}
              </p>
            )}
          </div>
          {phase !== 'busy' && (info || error) && (
            <button
              type="button"
              onClick={onRefresh}
              aria-label={t('Erneut nach Updates suchen', 'Check for updates again')}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-field text-slate-300 hover:text-white cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {phase === 'busy' && (
          <p className="text-slate-300">
            {t(
              'Das dauert meist ein bis zwei Minuten. Der Server ist dabei kurz nicht erreichbar.',
              'This usually takes one or two minutes. The server is briefly unavailable meanwhile.',
            )}
          </p>
        )}

        {info?.building && phase !== 'busy' && (
          <p className="text-slate-400">
            {t(
              'Eine neuere Version wird gerade gebaut und ist in ein paar Minuten verfügbar.',
              'A newer version is being built and will be available in a few minutes.',
            )}
          </p>
        )}

        {showOffer && info.changes.length > 0 && (
          <div>
            <div className="font-semibold text-slate-200">{t('Änderungen', 'Changes')}</div>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-300">
              {info.changes.map((title, i) => (
                <li key={i}>{title}</li>
              ))}
            </ul>
          </div>
        )}

        {showOffer && phase !== 'unavailable' && (
          <button
            type="button"
            onClick={onStart}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-fill px-4 text-sm font-bold text-on-brand-fill hover:bg-brand-fill-hover cursor-pointer"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {t('Jetzt aktualisieren', 'Update now')}
          </button>
        )}

        {phase === 'done' && started && (
          <button
            type="button"
            onClick={onReload}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-fill px-4 text-sm font-bold text-on-brand-fill hover:bg-brand-fill-hover cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {t('App neu laden', 'Reload app')}
          </button>
        )}
      </div>

      {phase === 'done' && !started && info?.status && (
        <p className="flex items-center gap-2 px-1 text-slate-400">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
          {t('Letztes Update:', 'Last update:')} {dateTime(info.status.at)}
        </p>
      )}

      {phase === 'unavailable' && (
        <p className="rounded-2xl bg-card p-4 text-slate-300">
          {t(
            'Updates aus der App sind auf diesem Server noch nicht eingerichtet.',
            'Updates from the app are not set up on this server yet.',
          )}{' '}
          <a className="text-sky-400 underline" href={SETUP_URL} target="_blank" rel="noreferrer">
            {t('Anleitung', 'Instructions')}
          </a>
        </p>
      )}

      {(phase === 'failed' || phase === 'rolled_back' || phase === 'stuck' || error) && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-300"
        >
          <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {error ||
              (phase === 'stuck'
                ? t(
                    'Der Server hat das Update nicht abgeschlossen. Bitte auf dem Server nachsehen.',
                    'The server did not finish the update. Please check the server.',
                  )
                : phase === 'rolled_back'
                  ? t(
                      'Die neue Version startet nicht. Es läuft wieder die bisherige.',
                      'The new version does not start. The previous one is running again.',
                    )
                  : failure(info?.status ?? null))}
          </span>
        </div>
      )}
    </div>
  );
}
