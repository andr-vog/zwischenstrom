import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError, providerFetch, resetProviderBreakers } from '../server/lib/http.js';
import { createApiApp } from '../server/app.js';

describe('#15: providerFetch', () => {
  const realFetch = globalThis.fetch;
  let logs: string[];
  beforeEach(() => {
    resetProviderBreakers();
    logs = [];
    vi.spyOn(console, 'warn').mockImplementation((line: string) => void logs.push(line));
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });

  function stubFetch(...responses: Array<Response | Error>) {
    const calls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      calls.push(url);
      const next = responses.shift();
      if (!next) throw new Error('no more stubbed responses');
      if (next instanceof Error) throw next;
      return next;
    }) as typeof fetch;
    return calls;
  }

  it('retries a GET once after 503 and returns the successful response', async () => {
    const calls = stubFetch(
      new Response('', { status: 503, headers: { 'retry-after': '0' } }),
      new Response('ok'),
    );
    const res = await providerFetch('https://api.example/x?key=SECRET', { provider: 'test' });
    expect(await res.text()).toBe('ok');
    expect(calls).toHaveLength(2);
  });

  it('does not retry POST requests by default', async () => {
    const calls = stubFetch(new Response('', { status: 503 }));
    const res = await providerFetch('https://api.example/x', { provider: 'test', method: 'POST' });
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(1);
  });

  it('returns non-retryable HTTP errors to the caller unchanged', async () => {
    stubFetch(new Response('', { status: 404 }));
    const res = await providerFetch('https://api.example/x', { provider: 'test' });
    expect(res.status).toBe(404);
  });

  it('turns a timeout into ProviderError(kind=timeout)', async () => {
    globalThis.fetch = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
      })) as typeof fetch;
    const err = await providerFetch('https://slow.example/x', {
      provider: 'slow',
      timeoutMs: 20,
      retries: 0,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe('timeout');
  });

  it('opens the circuit after repeated failures and never logs the URL', async () => {
    stubFetch(...Array.from({ length: 5 }, () => new TypeError('fetch failed')));
    for (let i = 0; i < 5; i++) {
      await providerFetch('https://down.example/x?key=SECRET', {
        provider: 'down',
        retries: 0,
      }).catch(() => null);
    }
    const err = await providerFetch('https://down.example/x', { provider: 'down' }).catch(
      (e: unknown) => e,
    );
    expect((err as ProviderError).kind).toBe('circuit_open');
    expect(logs.join('\n')).not.toContain('SECRET');
  });

  it('does not trip the 30s outage circuit breaker on temporary HTTP 429 rate limits', async () => {
    stubFetch(
      ...Array.from({ length: 6 }, () => new Response('', { status: 429 })),
      new Response('recovered', { status: 200 }),
    );
    for (let i = 0; i < 6; i++) {
      const r = await providerFetch('https://api.tomtom.com/x', { provider: 'tomtom', retries: 0 });
      expect(r.status).toBe(429);
    }
    const next = await providerFetch('https://api.tomtom.com/x', {
      provider: 'tomtom',
      retries: 0,
    });
    expect(next.status).toBe(200);
    expect(await next.text()).toBe('recovered');
  });
});

describe('#15: API error responses carry a request id', () => {
  it('sets X-Request-Id on responses', async () => {
    const app = createApiApp(() => ({}));
    const res = await app.request('/api/health');
    expect(res.headers.get('x-request-id')).toMatch(/^[\w-]{8,}$/);
  });
});
