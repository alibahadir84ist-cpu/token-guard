/**
 * Calls apps/api, which holds the CoinGecko key and the Solana RPC. The web app never calls CoinGecko
 * or Solana RPC itself: in development Vite proxies /api to the API server (vite.config.ts).
 */
import {
  isApiErrorCode,
  type HealthBody,
  type ScanEvent,
  type ScanRequestBody,
  type TokenCheck,
} from '@token-guard/core/browser';
import type { CheckFailure } from './i18n';
import { createEventReader } from './scan';

/** Why a request gave no answer, as the API said it. */
export interface RequestFailure {
  ok: false;
  failure: CheckFailure;
  retryAfterSeconds: number | null;
  /** The address is a wallet's: the page offers to scan it instead (with `not_a_token`). */
  looksLikeWallet: boolean;
}

export type CheckOutcome = { ok: true; check: TokenCheck } | RequestFailure;

/**
 * A scan's stream was read to its end: `completed` is false when it broke off before its `done`
 * event (the events that came are kept by the caller).
 */
export type ScanOutcome = { ok: true; completed: boolean } | RequestFailure;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface RequestOptions {
  signal?: AbortSignal;
  fetch?: Fetch;
}

const defaultFetch: Fetch = (input, init) => globalThis.fetch(input, init);

const UNREACHABLE: RequestFailure = { ok: false, failure: 'unreachable', retryAfterSeconds: null, looksLikeWallet: false };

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
    return UNREACHABLE;
  }
  const body = await readJson(response);
  if (response.ok && isTokenCheck(body)) return { ok: true, check: body };
  return failureOf(body);
}

/**
 * Asks the API to scan a wallet and hands each event of its stream to `onEvent` as it arrives. Rejects
 * only when `signal` aborts the request; a stream that breaks off resolves with `completed: false`.
 */
export async function requestScan(
  address: string,
  onEvent: (event: ScanEvent) => void,
  options: RequestOptions = {},
): Promise<ScanOutcome> {
  const fetch = options.fetch ?? defaultFetch;
  const body: ScanRequestBody = { address };
  let response: Response;
  try {
    response = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return UNREACHABLE;
  }
  const isStream = response.headers.get('content-type')?.startsWith('text/event-stream') ?? false;
  if (!response.ok || !isStream || response.body === null) return failureOf(await readJson(response));

  let completed = false;
  const events = createEventReader((event) => {
    if (event.type === 'done') completed = true;
    onEvent(event);
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      events.push(decoder.decode(value, { stream: true }));
    }
    events.push(decoder.decode());
    events.end();
  } catch (error) {
    if (options.signal?.aborted) throw error;
    // The connection broke off: the rows that came stay, the scan is marked as cut short.
  }
  return { ok: true, completed };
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

/** The failure an API error body names; anything else did not come from the API. */
function failureOf(body: unknown): RequestFailure {
  const error = isRecord(body) && isRecord(body.error) ? body.error : null;
  if (error && isApiErrorCode(error.code)) {
    const retry = error.retryAfterSeconds;
    return {
      ok: false,
      failure: error.code,
      retryAfterSeconds: typeof retry === 'number' ? retry : null,
      looksLikeWallet: error.looksLikeWallet === true,
    };
  }
  // Not an answer of the API: the dev proxy could not reach it, or something else answered.
  return UNREACHABLE;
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
