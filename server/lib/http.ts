import { logEvent } from './log.js';

export type ProviderErrorKind = 'timeout' | 'network' | 'circuit_open' | 'aborted';

/** A request to an external provider failed before an HTTP status was received. */
export class ProviderError extends Error {
  constructor(
    readonly provider: string,
    readonly kind: ProviderErrorKind,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ProviderError';
  }
}

export interface ProviderFetchOptions extends RequestInit {
  /** Short provider name for logs and errors, e.g. 'tomtom', 'osrm', 'open-meteo'. */
  provider: string;
  /** Per-attempt timeout. */
  timeoutMs?: number;
  /** Extra attempts after a network error, timeout, 429 or 502/503/504. Default: 1 for GET, 0 otherwise. */
  retries?: number;
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const BREAKER_THRESHOLD = 5;
const BREAKER_OPEN_MS = 30_000;
const MAX_BACKOFF_MS = 2_500;

/** Consecutive failures per host. In Workers this lives per isolate, which is enough to shed load. */
const breakers = new Map<string, { failures: number; openUntil: number }>();

export function resetProviderBreakers(): void {
  breakers.clear();
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid-url';
  }
}

function backoffMs(attempt: number, retryAfter: string | null, status?: number): number {
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_BACKOFF_MS);
  // HTTP 429 (e.g. TomTom 5 QPS bucket) needs >= ~850 ms to clear the 1-second window.
  const base = status === 429 ? 850 * (attempt + 1) : 250 * 2 ** attempt;
  return Math.min(base + Math.random() * 250, MAX_BACKOFF_MS);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * fetch() for external providers: per-attempt timeout, retry with jitter for transient
 * failures, a per-host circuit breaker and structured logs without URLs (they carry API keys).
 *
 * HTTP error statuses are returned as responses (callers decide); only failures without a
 * response throw a ProviderError.
 */
export async function providerFetch(url: string, options: ProviderFetchOptions): Promise<Response> {
  const { provider, timeoutMs = 10_000, retries, signal: outerSignal, ...init } = options;
  const method = (init.method ?? 'GET').toUpperCase();
  const maxRetries = retries ?? (method === 'GET' ? 1 : 0);
  const host = hostOf(url);
  const now = Date.now();
  const breaker = breakers.get(host);
  if (breaker && breaker.openUntil > now) {
    throw new ProviderError(provider, 'circuit_open', `${provider} vorübergehend deaktiviert`);
  }

  for (let attempt = 0; ; attempt++) {
    const signal = outerSignal
      ? AbortSignal.any([outerSignal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);
    let failure: { kind: ProviderErrorKind; status?: number; cause?: unknown } | null = null;
    let response: Response | null = null;
    try {
      response = await fetch(url, { ...init, signal });
      if (RETRYABLE_STATUS.has(response.status))
        failure = { kind: 'network', status: response.status };
    } catch (err) {
      if (outerSignal?.aborted)
        throw new ProviderError(provider, 'aborted', `${provider} abgebrochen`, { cause: err });
      const timedOut = err instanceof DOMException && err.name === 'TimeoutError';
      failure = { kind: timedOut ? 'timeout' : 'network', cause: err };
    }

    if (!failure && response) {
      breakers.delete(host);
      return response;
    }

    const effectiveMaxRetries =
      failure!.status === 429 && retries === undefined && method === 'GET'
        ? Math.max(maxRetries, 2)
        : maxRetries;
    const canRetry = attempt < effectiveMaxRetries;
    logEvent('warn', 'provider_request_failed', {
      provider,
      host,
      kind: failure!.kind,
      status: failure!.status,
      attempt: attempt + 1,
      willRetry: canRetry,
    });
    if (canRetry) {
      await sleep(
        backoffMs(attempt, response?.headers.get('retry-after') ?? null, failure!.status),
      );
      continue;
    }

    // Rate limits (429) are temporary QPS bursts, not host outages — do not trip the 30s breaker.
    if (failure!.status !== 429) {
      const state = breakers.get(host) ?? { failures: 0, openUntil: 0 };
      state.failures += 1;
      if (state.failures >= BREAKER_THRESHOLD) {
        state.openUntil = Date.now() + BREAKER_OPEN_MS;
        state.failures = 0;
        logEvent('warn', 'provider_circuit_open', { provider, host, openForMs: BREAKER_OPEN_MS });
      }
      breakers.set(host, state);
    }

    if (response) return response;
    throw new ProviderError(
      provider,
      failure!.kind,
      failure!.kind === 'timeout'
        ? `${provider}: Zeitüberschreitung`
        : `${provider}: nicht erreichbar`,
      { cause: failure!.cause },
    );
  }
}
