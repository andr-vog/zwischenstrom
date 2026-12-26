import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { corsForAllowedOrigins, requireApiToken } from './middleware/security.js';
import { registerTelemetry } from './routes/telemetry.js';
import { registerProfile } from './routes/profile.js';
import { registerStations } from './routes/stations.js';
import { registerPlanning } from './routes/planning.js';
import { registerTrips } from './routes/trips.js';
import { registerUpdate } from './routes/update.js';
import { defaultProviders, type PlanningProviders } from './planning/providers.js';
import type { AppEnv } from './environment.js';
import { logEvent } from './lib/log.js';
export type { AppEnv } from './environment.js';
export { resolveHomeAssistantCredentials } from './routes/telemetry.js';
/** Well above any real request (planning, profile, trip log); only stops abuse of memory. */
const MAX_API_BODY_BYTES = 10 * 1024 * 1024;

/**
 * Scripts only from the app itself. Map style, tiles, glyphs and sprites come from https hosts,
 * MapLibre starts its worker from a blob URL and popups use inline styles.
 */
const CONTENT_SECURITY_POLICY = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'"],
  workerSrc: ["'self'", 'blob:'],
  childSrc: ["'self'", 'blob:'],
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
  fontSrc: ["'self'", 'data:', 'https:'],
  connectSrc: ["'self'", 'https:'],
  manifestSrc: ["'self'"],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
};

export function createApiApp(getEnv: () => AppEnv, overrides: Partial<PlanningProviders> = {}) {
  const app = new Hono();

  // On every path, so that the web app served by node-entry.ts gets them too.
  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: CONTENT_SECURITY_POLICY,
      // No includeSubDomains: other services may share the domain.
      strictTransportSecurity: 'max-age=15552000',
      xFrameOptions: 'DENY',
    }),
  );

  // Request ID for correlating client errors with server logs.
  app.use('/api/*', async (c, next) => {
    const incoming = c.req.header('x-request-id');
    const id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    c.set('requestId' as never, id as never);
    await next();
    c.header('X-Request-Id', id);
  });
  app.use('/api/*', corsForAllowedOrigins(getEnv));
  app.use('/api/*', requireApiToken(getEnv));
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: MAX_API_BODY_BYTES,
      onError: (c) => c.json({ ok: false, error: 'Anfrage zu groß.' }, 413),
    }),
  );

  app.get('/api/health', (c) => {
    const env = getEnv();
    return c.json({
      status: 'ok',
      service: 'Zwischenstrom',
      serverTomTomConfigured: Boolean(env.TOMTOM_API_KEY),
      serverGoogleConfigured: Boolean(env.GOOGLE_MAPS_API_KEY),
      serverEControlConfigured: Boolean(env.ECONTROL_API_KEY),
      serverOcmConfigured: Boolean(env.OCM_API_KEY),
      serverHaConfigured: Boolean(env.HA_URL && env.HA_TOKEN),
      kvPersistenceEnabled: Boolean(env.TELEMETRY_KV),
      authRequired: Boolean(env.API_TOKEN),
      timestamp: new Date().toISOString(),
    });
  });

  // Opened as a page navigation: an auth proxy (e.g. Cloudflare Access) shows its login first,
  // then sends the browser back here and on to the app.
  app.get('/api/auth/login', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.redirect('/');
  });

  // Protected by requireApiToken: lets clients verify their token.
  app.get('/api/auth/check', (c) => c.json({ ok: true }));

  app.onError((err, c) => {
    const requestId = (c.get('requestId' as never) as string | undefined) ?? 'unknown';
    logEvent('error', 'api_error', {
      requestId,
      method: c.req.method,
      path: c.req.routePath,
      error: err.name,
      message: err.message,
      stack: err.stack?.split('\n').slice(0, 6).join('\n'),
    });
    c.header('X-Request-Id', requestId);
    return c.json({ error: 'Anfrage konnte nicht verarbeitet werden.', requestId }, 500);
  });
  // Custom providers must never share cached results with the production providers,
  // nor silently ask the live status service.
  const defaults = defaultProviders();
  const providers = Object.keys(overrides).length
    ? { ...defaults, cache: undefined, loadLiveStatus: undefined, ...overrides }
    : defaults;
  registerProfile(app, getEnv, providers);
  registerStations(app, getEnv);
  registerTelemetry(app, getEnv);
  registerTrips(app, getEnv);
  registerUpdate(app, getEnv);
  registerPlanning(app, getEnv, providers);
  return app;
}
