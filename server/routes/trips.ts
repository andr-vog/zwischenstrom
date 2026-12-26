import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { isTripLog } from '../../shared/tripLog.js';
import type { AppEnv } from '../environment.js';
import { getTripLog, saveTripLog } from '../services/tripLogs.js';

/** A full-day recording is far below this; anything larger is not a trip log. */
const MAX_BODY_BYTES = 1_500_000;

/** Counts the bytes received when the request does not announce its length. */
const limitTripLog = bodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: (c) => c.json({ ok: false, error: 'Aufzeichnung zu groß.' }, 413),
});

export function registerTrips(app: Hono, getEnv: () => AppEnv) {
  app.put('/api/trips/log', limitTripLog, async (c) => {
    const env = getEnv();
    const body = await c.req.json().catch(() => null);
    if (!isTripLog(body)) {
      return c.json({ ok: false, error: 'Ungültige Aufzeichnung.' }, 400);
    }
    const res = await saveTripLog(body, env.TELEMETRY_KV);
    return c.json({ ok: true, ...res });
  });

  app.get('/api/trips/log/:id', async (c) => {
    const log = await getTripLog(c.req.param('id'), getEnv().TELEMETRY_KV);
    return log ? c.json({ ok: true, log }) : c.json({ ok: false, error: 'Nicht gefunden.' }, 404);
  });
}
