import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  apiFetch,
  readJson,
  SESSION_EXPIRED_MESSAGE,
  UNAUTHORIZED_MESSAGE,
  UNREACHABLE_MESSAGE,
} from '../src/lib/apiClient.js';
import {
  clearTripSession,
  loadTripSession,
  saveTripSession,
  TRIP_SESSION_MAX_AGE_MS,
} from '../src/lib/tripSession.js';
import type { RoutePlanResponse } from '../shared/types.js';

describe('#14: readJson turns failed responses into readable errors', () => {
  it('uses the server error text for non-2xx JSON responses', async () => {
    const res = new Response(JSON.stringify({ error: 'Ziel nicht erreichbar.' }), { status: 422 });
    await expect(readJson(res)).rejects.toThrow('Ziel nicht erreichbar.');
  });

  it('never surfaces a JSON parse error for an HTML error page', async () => {
    const res = new Response('<html>Bad Gateway</html>', { status: 502 });
    const err = await readJson(res).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toContain('HTTP 502');
    expect((err as ApiError).message).not.toContain('Unexpected token');
  });

  it('explains a missing access token', async () => {
    const res = new Response(JSON.stringify({ error: 'x' }), { status: 401 });
    await expect(readJson(res)).rejects.toThrow(UNAUTHORIZED_MESSAGE);
  });

  it('rejects a 200 response that is not JSON', async () => {
    await expect(readJson(new Response('ok', { status: 200 }))).rejects.toBeInstanceOf(ApiError);
  });

  it('returns parsed data for valid responses', async () => {
    await expect(readJson(new Response('{"a":1}'))).resolves.toEqual({ a: 1 });
  });
});

describe('#14: the active trip survives a reload', () => {
  const memory = new Map<string, string>();
  beforeEach(() => {
    memory.clear();
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => void memory.set(k, v),
      removeItem: (k: string) => void memory.delete(k),
      clear: () => memory.clear(),
      key: () => null,
      length: 0,
    } as Storage;
  });
  afterEach(() => {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  });

  const plan = { geometry: [[15.4, 47.07]], chargingStops: [] } as unknown as RoutePlanResponse;
  const session = {
    plan,
    plannedInputs: 'fp',
    adjustment: 0,
    origin: null,
    destination: null,
    waypoints: [],
    cardView: 'drive' as const,
  };

  it('restores a recent session', () => {
    saveTripSession(session, 1_000);
    expect(loadTripSession(2_000)?.cardView).toBe('drive');
  });

  it('drops sessions from a previous day and corrupt data', () => {
    saveTripSession(session, 1_000);
    expect(loadTripSession(1_000 + TRIP_SESSION_MAX_AGE_MS + 1)).toBeNull();
    memory.set('sbrp_trip_session_v1', '{broken');
    expect(loadTripSession()).toBeNull();
  });

  it('clears on request', () => {
    saveTripSession(session);
    clearTripSession();
    expect(loadTripSession()).toBeNull();
  });
});

describe('apiFetch explains failures without an HTTP response', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reports an auth proxy redirect as an expired session', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ type: 'opaqueredirect', status: 0 });
    vi.stubGlobal('fetch', fetchMock);
    await expect(apiFetch('/api/geocode?q=graz')).rejects.toThrow(SESSION_EXPIRED_MESSAGE);
    expect(fetchMock.mock.calls[0][1].redirect).toBe('manual');
  });

  it('never shows the raw "Failed to fetch"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(apiFetch('/api/route/plan')).rejects.toThrow(UNREACHABLE_MESSAGE);
  });

  it('keeps aborts recognisable', async () => {
    const abort = new DOMException('Aborted', 'AbortError');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abort));
    await expect(apiFetch('/api/geocode')).rejects.toBe(abort);
  });
});
