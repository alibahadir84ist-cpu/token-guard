import { RISK_CONFIG } from '../risk/config';
import { TtlCache } from './cache';
import { RateLimiter, realSleep, type Sleep } from './rate-limiter';

/** Paid (Analyst) API root. Verified at docs.coingecko.com/reference/authentication. */
export const PRO_CORE_BASE_URL = 'https://pro-api.coingecko.com/api/v3';
/** Paid API root for onchain (GeckoTerminal) endpoints. */
export const PRO_ONCHAIN_BASE_URL = `${PRO_CORE_BASE_URL}/onchain`;
/** Header carrying the paid API key. Header auth keeps the key out of URLs and logs. */
export const PRO_API_KEY_HEADER = 'x-cg-pro-api-key';
/**
 * Keyless public GeckoTerminal root (same paths, minus `/onchain`). DEV-ONLY fallback ("limited
 * mode") used when COINGECKO_API_KEY is not set; Analyst-only endpoints are never called in this mode.
 */
export const KEYLESS_ONCHAIN_BASE_URL = 'https://api.geckoterminal.com/api/v2';
/** Keyless public CoinGecko root for non-onchain endpoints listed in the Demo/Keyless endpoint overview. */
export const KEYLESS_CORE_BASE_URL = 'https://api.coingecko.com/api/v3';

/** `onchain` = GeckoTerminal paths (`/networks/...`); `core` = CoinGecko coin paths (`/coins/...`). */
export type ApiRoot = 'onchain' | 'core';

/**
 * Keyless (public) API pace. The docs give no number: "IP-based rate limiting, shared across all
 * users on the same IP", and failed requests count too (docs/errors-and-rate-limits). Measured on
 * 2026-12-05 (docs/endpoints.md, Note 3): bursts are rejected with `Retry-After: 0`; one request
 * every 12 s passed cleanly, one every 6 s got every second request rejected (about one success
 * per 13 s). Keyless requests are therefore spread evenly at a pace below that (one every 15 s),
 * and a higher configured rate is capped to it.
 */
export const KEYLESS_RATE_LIMIT_PER_MINUTE = 4;
const RATE_WINDOW_MS = 60_000;
const MS_PER_SECOND = 1_000;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RETRY_AFTER_MS = 60_000;
const DEFAULT_RETRY_AFTER_MS = 2_000;

export type ClientMode = 'pro' | 'keyless';
export type QueryValue = string | number | boolean | undefined;
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Error raised for non-2xx responses and network failures.
 * By construction it never carries request headers, so the API key cannot leak through it.
 */
export class CoinGeckoApiError extends Error {
  /** HTTP status, or 0 for network errors / timeouts. */
  readonly status: number;
  /** Request path relative to the base URL (no host, no credentials). */
  readonly path: string;
  /** CoinGecko error code from the body, e.g. 10005 (plan restricted), when present. */
  readonly errorCode: number | undefined;

  constructor(status: number, path: string, detail: string, errorCode?: number) {
    super(`CoinGecko API ${status === 0 ? 'network error' : status} on ${path}: ${detail}`);
    this.name = 'CoinGeckoApiError';
    this.status = status;
    this.path = path;
    this.errorCode = errorCode;
  }
}

export interface CoinGeckoClientOptions {
  /** Paid API key. When missing or blank the client runs in keyless dev mode. */
  apiKey?: string | undefined;
  /** Default: the risk config's `coingecko.cacheTtlSeconds`. */
  cacheTtlMs?: number;
  /** Default: the risk config's `coingecko.rateLimitPerMinute` for the client mode. */
  rateLimitPerMinute?: number | undefined;
  timeoutMs?: number;
  fetch?: FetchLike;
  now?: () => number;
  sleep?: Sleep;
}

export class CoinGeckoClient {
  readonly mode: ClientMode;
  /** Onchain root. */
  readonly baseUrl: string;
  /** Root for `core` endpoints such as /coins/{id}. */
  readonly coreBaseUrl: string;
  readonly #apiKey: string | undefined;
  readonly #cache: TtlCache<unknown>;
  readonly #inFlight = new Map<string, Promise<unknown>>();
  readonly #limiter: RateLimiter;
  /** Effective client-side request budget per minute (keyless: capped, evenly spaced). */
  readonly rateLimitPerMinute: number;
  readonly #fetch: FetchLike;
  readonly #sleep: Sleep;
  readonly #timeoutMs: number;

  constructor(options: CoinGeckoClientOptions = {}) {
    const key = options.apiKey?.trim();
    this.#apiKey = key ? key : undefined;
    this.mode = this.#apiKey ? 'pro' : 'keyless';
    this.baseUrl = this.mode === 'pro' ? PRO_ONCHAIN_BASE_URL : KEYLESS_ONCHAIN_BASE_URL;
    this.coreBaseUrl = this.mode === 'pro' ? PRO_CORE_BASE_URL : KEYLESS_CORE_BASE_URL;
    this.#cache = new TtlCache({
      ttlMs: options.cacheTtlMs ?? RISK_CONFIG.coingecko.cacheTtlSeconds * MS_PER_SECOND,
      ...(options.now ? { now: options.now } : {}),
    });
    this.#sleep = options.sleep ?? realSleep;
    const requested = options.rateLimitPerMinute ?? RISK_CONFIG.coingecko.rateLimitPerMinute[this.mode];
    this.rateLimitPerMinute =
      this.mode === 'keyless' ? Math.min(requested, KEYLESS_RATE_LIMIT_PER_MINUTE) : requested;
    this.#limiter = new RateLimiter({
      // Keyless: one request per slot, evenly spaced (the public API rejects even short bursts).
      // Pro: the plan budget per minute; short bursts are fine.
      ...(this.mode === 'keyless'
        ? { maxPerWindow: 1, windowMs: RATE_WINDOW_MS / this.rateLimitPerMinute }
        : { maxPerWindow: requested, windowMs: RATE_WINDOW_MS }),
      sleep: this.#sleep,
      ...(options.now ? { now: options.now } : {}),
    });
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /**
   * GET a path relative to the chosen root (onchain by default, e.g. `/networks/solana/tokens/{addr}`).
   * Successful responses are cached for the configured TTL; concurrent identical calls share one request.
   */
  async get<T>(
    path: string,
    query: Record<string, QueryValue> = {},
    root: ApiRoot = 'onchain',
  ): Promise<T> {
    const requestPath = buildRequestPath(path, query);
    const cacheKey = `${root}:${requestPath}`;

    const cached = this.#cache.get(cacheKey);
    if (cached !== undefined) return cached as T;

    const pending = this.#inFlight.get(cacheKey);
    if (pending) return pending as Promise<T>;

    const base = root === 'core' ? this.coreBaseUrl : this.baseUrl;
    const request = this.#request(base, requestPath)
      .then((body) => {
        this.#cache.set(cacheKey, body);
        return body;
      })
      .finally(() => this.#inFlight.delete(cacheKey));
    this.#inFlight.set(cacheKey, request);
    return request as Promise<T>;
  }

  clearCache(): void {
    this.#cache.clear();
  }

  async #request(base: string, requestPath: string): Promise<unknown> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.#apiKey) headers[PRO_API_KEY_HEADER] = this.#apiKey;

    for (let attempt = 0; ; attempt++) {
      await this.#limiter.acquire();

      let response: Response;
      try {
        response = await this.#fetch(`${base}${requestPath}`, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(this.#timeoutMs),
        });
      } catch (error) {
        const reason = error instanceof Error ? error.name : 'unknown';
        throw new CoinGeckoApiError(0, requestPath, `request failed (${reason})`);
      }

      if (response.status === 429 && attempt === 0) {
        await this.#sleep(this.#retryAfterMs(response.headers.get('retry-after')));
        continue;
      }

      if (!response.ok) {
        const { detail, errorCode } = await readErrorBody(response);
        const safeDetail = this.#redact(detail).slice(0, 200);
        throw new CoinGeckoApiError(response.status, requestPath, safeDetail, errorCode);
      }

      try {
        return await response.json();
      } catch {
        throw new CoinGeckoApiError(response.status, requestPath, 'invalid JSON in response');
      }
    }
  }

  /**
   * Wait before the single retry after a 429. A missing or zero `Retry-After` (the public API sends
   * "0") is no usable hint: keyless waits for the per-minute window to pass, pro a short default.
   */
  #retryAfterMs(header: string | null): number {
    const seconds = header === null ? Number.NaN : Number(header);
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return this.mode === 'keyless' ? RATE_WINDOW_MS : DEFAULT_RETRY_AFTER_MS;
    }
    return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  }

  /** Defense in depth: never let an error body that echoes the key reach a message or log. */
  #redact(text: string): string {
    return this.#apiKey ? text.replaceAll(this.#apiKey, '[REDACTED]') : text;
  }
}

function buildRequestPath(path: string, query: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query).sort(([a], [b]) => a.localeCompare(b))) {
    if (value !== undefined) params.set(name, String(value));
  }
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

/**
 * Extracts a short, safe description from a CoinGecko / GeckoTerminal error body.
 * Known shapes: `{ status: { error_code, error_message } }`, `{ error }`, `{ errors: [{ title }] }`.
 */
async function readErrorBody(
  response: Response,
): Promise<{ detail: string; errorCode: number | undefined }> {
  let text = '';
  try {
    text = await response.text();
  } catch {
    // Body unreadable: fall back to the status text below.
  }

  let detail = response.statusText || 'request failed';
  let errorCode: number | undefined;
  try {
    const body = JSON.parse(text) as {
      status?: { error_code?: unknown; error_message?: unknown };
      error?: unknown;
      errors?: Array<{ title?: unknown; detail?: unknown }>;
    };
    if (typeof body.status?.error_code === 'number') errorCode = body.status.error_code;
    const message =
      body.status?.error_message ?? body.error ?? body.errors?.[0]?.detail ?? body.errors?.[0]?.title;
    if (typeof message === 'string' && message.length > 0) detail = message;
  } catch {
    // Non-JSON body: keep the status text.
  }
  return { detail, errorCode };
}
