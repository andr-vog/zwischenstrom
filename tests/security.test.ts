import { describe, expect, it } from 'vitest';
import { createApiApp, resolveHomeAssistantCredentials } from '../server/app.js';
import { safeEqual } from '../server/middleware/security.js';
import { clientTelemetryUrlAllowed } from '../server/routes/telemetry.js';
import { validateRoutePlanRequest } from '../server/validation.js';
import { escapeHtml } from '../src/lib/html.js';

describe('Home Assistant credential resolution', () => {
  const env = { HA_URL: 'http://ha.local:8123/', HA_TOKEN: 'server-secret' };

  it('uses the server token for the server URL', () => {
    expect(resolveHomeAssistantCredentials({ haUrl: '', haToken: '' }, env)).toEqual({
      url: 'http://ha.local:8123',
      token: 'server-secret',
    });
    expect(
      resolveHomeAssistantCredentials({ haUrl: 'http://ha.local:8123', haToken: '' }, env),
    ).toEqual({ url: 'http://ha.local:8123', token: 'server-secret' });
  });

  it('never sends the server token to a client-supplied foreign URL', () => {
    expect(
      resolveHomeAssistantCredentials({ haUrl: 'https://evil.example', haToken: '' }, env),
    ).toBeNull();
  });

  it('allows a foreign URL with its own client token', () => {
    expect(
      resolveHomeAssistantCredentials({ haUrl: 'https://my-ha.example', haToken: 'mine' }, env),
    ).toEqual({ url: 'https://my-ha.example', token: 'mine' });
  });
});

describe('escapeHtml', () => {
  it('neutralises markup in third-party charger names', () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">')).toBe(
      '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;',
    );
    expect(escapeHtml("Rast & Ruh' 150")).toBe('Rast &amp; Ruh&#39; 150');
    expect(escapeHtml(undefined)).toBe('');
  });
});

describe('validateRoutePlanRequest', () => {
  const valid = {
    origin: { lat: 47.07, lng: 15.44 },
    destination: { lat: 48.21, lng: 16.37 },
    vehicle: { batteryUsableKwh: 52 },
    options: {
      startSocPct: 90,
      minChargerArrivalSocPct: 10,
      minDestinationSocPct: 15,
      maxChargeTargetSocPct: 100,
    },
  };

  it('accepts a well-formed request', () => {
    expect(validateRoutePlanRequest(valid)).toBeNull();
  });

  it('rejects NaN/out-of-range values the optimizer cannot handle', () => {
    expect(validateRoutePlanRequest({ ...valid, origin: { lat: 999, lng: 15 } })).toContain(
      'Koordinaten',
    );
    expect(
      validateRoutePlanRequest({ ...valid, options: { ...valid.options, startSocPct: 140 } }),
    ).toContain('Start-SoC');
    expect(validateRoutePlanRequest({ ...valid, vehicle: { batteryUsableKwh: 0 } })).toContain(
      'Akkukapazität',
    );
    expect(
      validateRoutePlanRequest({
        ...valid,
        waypoints: Array.from({ length: 11 }, () => ({ lat: 47, lng: 15 })),
      }),
    ).toContain('Zwischenstopps');
  });
});

describe('#10: optional API token, CORS allow-list and webhook secret', () => {
  it('compares secrets without short-circuiting on length or content', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
  });

  it('keeps the API open when no API_TOKEN is configured', async () => {
    const app = createApiApp(() => ({}));
    expect((await app.request('/api/profile')).status).toBe(200);
  });

  it('requires a bearer token on protected routes once API_TOKEN is set', async () => {
    const app = createApiApp(() => ({ API_TOKEN: 'top-secret' }));
    expect((await app.request('/api/health')).status).toBe(200);
    expect((await app.request('/api/profile')).status).toBe(401);
    expect((await app.request('/api/telemetry/latest')).status).toBe(401);
    expect(
      (await app.request('/api/profile', { headers: { Authorization: 'Bearer wrong' } })).status,
    ).toBe(401);
    expect(
      (await app.request('/api/auth/check', { headers: { Authorization: 'Bearer top-secret' } }))
        .status,
    ).toBe(200);
  });

  it('sends CORS headers only to allowed origins', async () => {
    const closed = createApiApp(() => ({}));
    const res = await closed.request('/api/health', {
      headers: { Origin: 'https://evil.example' },
    });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();

    const open = createApiApp(() => ({ ALLOWED_ORIGINS: 'https://route.example' }));
    const allowed = await open.request('/api/health', {
      headers: { Origin: 'https://route.example' },
    });
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://route.example');
    const denied = await open.request('/api/health', {
      headers: { Origin: 'https://evil.example' },
    });
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('accepts the webhook secret only via header', async () => {
    const app = createApiApp(() => ({ WEBHOOK_SECRET: 'hook' }));
    const body = JSON.stringify({ soc: 55 });
    const headers = { 'Content-Type': 'application/json' };
    expect(
      (await app.request('/api/telemetry/push?secret=hook', { method: 'POST', body, headers }))
        .status,
    ).toBe(401);
    expect(
      (
        await app.request('/api/telemetry/push', {
          method: 'POST',
          body,
          headers: { ...headers, 'X-Webhook-Secret': 'hook' },
        })
      ).status,
    ).toBe(200);
  });
});

describe('#11: live-SoC requests cannot be pointed at arbitrary hosts', () => {
  const post = (
    app: ReturnType<typeof createApiApp>,
    body: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request('/api/live-soc/fetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  it('rejects a client-supplied EVCC URL that the server did not configure', async () => {
    const app = createApiApp(() => ({}));
    const res = await post(app, { provider: 'evcc', evccUrl: 'http://192.168.1.1:80' });
    expect(res.status).toBe(403);
  });

  it('rejects non-http schemes even for authenticated callers', async () => {
    expect(
      clientTelemetryUrlAllowed('file:///etc/passwd', undefined, {
        authenticated: true,
        allowClientUrls: true,
      }),
    ).toBe(false);
  });

  it('allows the configured server URL and authenticated or opted-in callers', () => {
    const base = { authenticated: false, allowClientUrls: false };
    expect(
      clientTelemetryUrlAllowed('http://evcc.local:7070/', 'http://evcc.local:7070', base),
    ).toBe(true);
    expect(clientTelemetryUrlAllowed('http://other:7070', 'http://evcc.local:7070', base)).toBe(
      false,
    );
    expect(
      clientTelemetryUrlAllowed('http://other:7070', undefined, { ...base, authenticated: true }),
    ).toBe(true);
    expect(
      clientTelemetryUrlAllowed('http://other:7070', undefined, { ...base, allowClientUrls: true }),
    ).toBe(true);
  });

  it('does not leak network error details', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new TypeError('connect ECONNREFUSED 10.0.0.7:7070');
    }) as typeof fetch;
    try {
      const app = createApiApp(() => ({ EVCC_URL: 'http://evcc.local:7070' }));
      const res = await post(app, { provider: 'evcc', evccUrl: 'http://evcc.local:7070' });
      expect(res.status).toBe(502);
      const data = (await res.json()) as { error: string };
      expect(data.error).not.toContain('10.0.0.7');
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('login redirect for auth proxies', () => {
  it('sends the browser back to the app without needing the API token', async () => {
    const app = createApiApp(() => ({ API_TOKEN: 'top-secret' }));
    const res = await app.request('/api/auth/login');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
