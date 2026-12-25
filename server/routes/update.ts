import type { Hono } from 'hono';
import { updatePhase, type UpdateInfo, type UpdateProgress } from '../../shared/update.js';
import type { AppEnv } from '../environment.js';
import { errorName, logEvent } from '../lib/log.js';
import { createReleaseLookup } from '../services/releases.js';

async function readProgress(env: AppEnv): Promise<UpdateProgress> {
  const status = (await env.UPDATER?.status()) ?? null;
  return {
    current: env.APP_VERSION || null,
    // Without a token anyone could restart the server.
    available: Boolean(env.API_TOKEN && status),
    status,
    requestedAt: (await env.UPDATER?.requestedAt()) ?? null,
  };
}

export function registerUpdate(app: Hono, getEnv: () => AppEnv) {
  const findRelease = createReleaseLookup();

  app.get('/api/update', async (c) => {
    const progress = await readProgress(getEnv());
    const offer = await findRelease(progress.current).catch((err: unknown) => {
      logEvent('warn', 'release_lookup_failed', { error: errorName(err) });
      return { latest: null, building: false, changes: [] };
    });
    return c.json({ ...progress, ...offer } satisfies UpdateInfo);
  });

  // Asked every few seconds during an update, so it must not use up the GitHub limit.
  app.get('/api/update/progress', async (c) => c.json(await readProgress(getEnv())));

  app.post('/api/update', async (c) => {
    const env = getEnv();
    const progress = await readProgress(env);
    if (!progress.available || !env.UPDATER) {
      return c.json({ error: 'Updates aus der App sind auf dem Server nicht eingerichtet.' }, 409);
    }
    if (updatePhase(progress, Date.now()) !== 'busy') await env.UPDATER.request();
    return c.json(await readProgress(env), 202);
  });
}
