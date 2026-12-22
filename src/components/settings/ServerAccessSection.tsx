import { useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { apiFetch, getApiToken, setApiToken } from '../../lib/apiClient';

/** Lets the user store the optional server access token (API_TOKEN) and verify it. */
export function ServerAccessSection() {
  const [draft, setDraft] = useState(getApiToken);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const saveAndCheck = async () => {
    setApiToken(draft);
    setChecking(true);
    setResult(null);
    try {
      const res = await apiFetch('/api/auth/check');
      setResult(
        res.ok
          ? {
              ok: true,
              message: draft.trim()
                ? 'Token gespeichert und gültig.'
                : 'Server verlangt keinen Token.',
            }
          : res.status === 401
            ? { ok: false, message: 'Token ungültig oder fehlt.' }
            : { ok: false, message: `Server antwortet mit HTTP ${res.status}.` },
      );
    } catch {
      setResult({ ok: false, message: 'Server nicht erreichbar.' });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="rounded-2xl bg-card p-4 space-y-3">
      <div>
        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <ShieldCheck className="h-4 w-4 text-brand" aria-hidden="true" />
          <span>Server-Zugang</span>
        </div>
        <p className="mt-1 text-slate-400">
          Nur nötig, wenn auf dem Server <code>API_TOKEN</code> gesetzt ist. Der Token bleibt auf
          diesem Gerät.
        </p>
      </div>
      <div className="flex gap-2">
        <label className="sr-only" htmlFor="server-api-token">
          Server-Zugangstoken
        </label>
        <input
          id="server-api-token"
          type="password"
          autoComplete="off"
          placeholder="Zugangstoken..."
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="h-10 flex-1 rounded-xl border border-white/10 bg-field px-3 text-sm text-slate-100 outline-none focus:border-brand"
        />
        <button
          type="button"
          onClick={() => void saveAndCheck()}
          disabled={checking}
          className="flex h-10 items-center gap-1.5 rounded-xl bg-brand-fill px-4 font-bold text-on-brand-fill hover:bg-brand-fill-hover disabled:opacity-50 cursor-pointer"
        >
          {checking && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          Prüfen &amp; Speichern
        </button>
      </div>
      {result && (
        <p role="status" className={result.ok ? 'text-brand' : 'text-red-400'}>
          {result.message}
        </p>
      )}
    </div>
  );
}
