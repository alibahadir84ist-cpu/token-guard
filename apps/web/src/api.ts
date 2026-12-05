/**
 * Calls apps/api, which holds the CoinGecko key. The web app never calls CoinGecko itself: in
 * development Vite proxies /api to the API server (vite.config.ts).
 */
import { isApiErrorCode, type HealthBody, type TokenCheck } from '@token-guard/core/browser';
import type { CheckFailure } from './i18n';

export type CheckOutcome =
  | { ok: true; check: TokenCheck }
  | { ok: false; failure: CheckFailure; retryAfterSeconds: number | null };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface RequestOptions {
  signal?: AbortSignal;
  fetch?: Fetch;
}

const defaultFetch: Fetch = (input, init) => globalThis.fetch(input, init);

/** Asks the API to check one token. Rejects only when `signal` aborts the request. */
export async function requestCheck(address: string, options: RequestOptions = {}): Promise<CheckOutcome> {
  const fetch = options.fetch ?? defaultFetch;
  let response: Response;
  try {
    response = await fetch(`/api/check/${encodeURIComponent(address)}`, {
      headers: { accept: 'application/json' },
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return { ok: false, failure: 'unreachable', retryAfterSeconds: null };
  }
  const body = await readJson(response);
  if (response.ok && isTokenCheck(body)) return { ok: true, check: body };
  const error = isRecord(body) && isRecord(body.error) ? body.error : null;
  if (error && isApiErrorCode(error.code)) {
    const retry = error.retryAfterSeconds;
    return { ok: false, failure: error.code, retryAfterSeconds: typeof retry === 'number' ? retry : null };
  }
  // Not an answer of the API: the dev proxy could not reach it, or something else answered.
  return { ok: false, failure: 'unreachable', retryAfterSeconds: null };
}

/** The API's health, or null when it does not answer. */
export async function requestHealth(options: RequestOptions = {}): Promise<HealthBody | null> {
  const fetch = options.fetch ?? defaultFetch;
  try {
    const response = await fetch('/api/health', { headers: { accept: 'application/json' }, signal: options.signal });
    const body = await readJson(response);
    return response.ok && isRecord(body) && body.status === 'ok' && typeof body.limitedMode === 'boolean'
      ? { status: 'ok', limitedMode: body.limitedMode }
      : null;
  } catch {
    return null;
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTokenCheck(value: unknown): value is TokenCheck {
  return isRecord(value) && isRecord(value.reports) && isRecord(value.reports.en) && isRecord(value.reports.tr);
}
