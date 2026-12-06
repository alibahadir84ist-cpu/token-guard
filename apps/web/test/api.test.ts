import { toTokenCheck, type RiskAssessment } from '@token-guard/core/browser';
import { describe, expect, it, vi } from 'vitest';
import proRun from '../../../fixtures/demo/night-after-1333-pro.json';
import type { ScanEvent } from '@token-guard/core/browser';
import { requestCheck, requestHealth, requestScan, type RequestOptions } from '../src/api';

type Fetch = NonNullable<RequestOptions['fetch']>;

const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const answering = (response: () => Response) => vi.fn<Fetch>(async () => response());

describe('requestCheck', () => {
  it('asks the API (never CoinGecko) and hands back the check', async () => {
    const [assessment] = proRun as unknown as RiskAssessment[];
    if (!assessment) throw new Error('empty demo fixture');
    const check = toTokenCheck(assessment);
    const fetch = answering(() => json(check));

    const outcome = await requestCheck(MINT, { fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toBe(`/api/check/${MINT}`);
    expect(outcome).toEqual({ ok: true, check });
  });

  it('puts the address into the path encoded', async () => {
    const fetch = answering(() => json({ error: { code: 'invalid_address', message: 'x' } }, 400));
    await requestCheck('a/b c', { fetch });
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/check/a%2Fb%20c');
  });

  it('passes the API error code on, with the wait of a rate limit', async () => {
    const limited = answering(() =>
      json({ error: { code: 'rate_limited', message: 'slow down', retryAfterSeconds: 42 } }, 429),
    );
    expect(await requestCheck(MINT, { fetch: limited })).toEqual({
      ok: false,
      failure: 'rate_limited',
      retryAfterSeconds: 42,
      looksLikeWallet: false,
    });

    const failing = answering(() => json({ error: { code: 'internal_error', message: 'x' } }, 500));
    expect(await requestCheck(MINT, { fetch: failing })).toEqual({
      ok: false,
      failure: 'internal_error',
      retryAfterSeconds: null,
      looksLikeWallet: false,
    });
  });

  it('passes on that a refused address is a wallet, so the page can offer to scan it', async () => {
    const wallet = answering(() =>
      json({ error: { code: 'not_a_token', message: 'x', looksLikeWallet: true } }, 422),
    );
    expect(await requestCheck(MINT, { fetch: wallet })).toEqual({
      ok: false,
      failure: 'not_a_token',
      retryAfterSeconds: null,
      looksLikeWallet: true,
    });
  });

  it('calls an answer that is not from the API, or no answer, unreachable', async () => {
    const proxyError = answering(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    const unreachable = { ok: false, failure: 'unreachable', retryAfterSeconds: null, looksLikeWallet: false };
    expect(await requestCheck(MINT, { fetch: proxyError })).toEqual(unreachable);

    const offline = vi.fn<Fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await requestCheck(MINT, { fetch: offline })).toEqual(unreachable);
  });

  it('rejects when the request was aborted, so a newer check wins', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = vi.fn<Fetch>(async () => {
      throw new DOMException('aborted', 'AbortError');
    });
    await expect(requestCheck(MINT, { fetch, signal: controller.signal })).rejects.toThrow('aborted');
  });
});

describe('requestHealth', () => {
  it('reads whether the server runs in limited mode', async () => {
    const fetch = answering(() => json({ status: 'ok', limitedMode: true }));
    expect(await requestHealth({ fetch })).toEqual({ status: 'ok', limitedMode: true });
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/health');
  });

  it('gives null when the API does not answer properly', async () => {
    expect(await requestHealth({ fetch: answering(() => new Response('down', { status: 502 })) })).toBeNull();
    const offline = vi.fn<Fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await requestHealth({ fetch: offline })).toBeNull();
  });
});

describe('requestScan', () => {
  const WALLET = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';
  const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const [assessment] = proRun as unknown as RiskAssessment[];
  if (!assessment) throw new Error('empty demo fixture');
  const check = toTokenCheck(assessment);
  const events: ScanEvent[] = [
    {
      type: 'start',
      wallet: WALLET,
      found: 2,
      skipped: 0,
      selection: 'all',
      limitedMode: false,
      tokens: [{ mint: MINT }, { mint: BONK }],
    },
    { type: 'result', mint: MINT, check },
    { type: 'failure', mint: BONK, code: 'internal_error' },
    { type: 'done', checked: 1, failed: 1 },
  ];
  const wire = (event: ScanEvent) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

  /** An event stream that arrives in the given chunks, one per read, then ends or breaks off. */
  function stream(chunks: string[], { breaks = false } = {}): Response {
    const encoder = new TextEncoder();
    const left = [...chunks];
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = left.shift();
        if (chunk !== undefined) controller.enqueue(encoder.encode(chunk));
        else if (breaks) controller.error(new TypeError('network error'));
        else controller.close();
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  }

  /** The whole stream cut into pieces of `size` characters: events split anywhere. */
  const cut = (text: string, size: number) =>
    Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size));

  it('posts the wallet to the API and hands on each event as it arrives, however the stream is cut', async () => {
    const text = `${wire(events[0]!)}: still checking\n\n${events.slice(1).map(wire).join('')}`;
    for (const size of [7, 64, text.length]) {
      const fetch = answering(() => stream(cut(text, size)));
      const seen: ScanEvent[] = [];

      const outcome = await requestScan(WALLET, (event) => seen.push(event), { fetch });

      expect(outcome).toEqual({ ok: true, completed: true });
      expect(seen).toEqual(events);
      const [url, init] = fetch.mock.calls[0] ?? [];
      expect(url).toBe('/api/scan');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ address: WALLET });
    }
  });

  it('keeps the events that came and says the scan was cut short when the stream breaks off', async () => {
    const fetch = answering(() => stream([wire(events[0]!), wire(events[1]!)], { breaks: true }));
    const seen: ScanEvent[] = [];
    expect(await requestScan(WALLET, (event) => seen.push(event), { fetch })).toEqual({ ok: true, completed: false });
    expect(seen.map((event) => event.type)).toEqual(['start', 'result']);
  });

  it('passes on an API error that comes instead of the stream', async () => {
    const limited = answering(() =>
      json({ error: { code: 'rate_limited', message: 'x', retryAfterSeconds: 60 } }, 429),
    );
    expect(await requestScan(WALLET, () => undefined, { fetch: limited })).toEqual({
      ok: false,
      failure: 'rate_limited',
      retryAfterSeconds: 60,
      looksLikeWallet: false,
    });
    const token = answering(() => json({ error: { code: 'not_a_wallet', message: 'x' } }, 422));
    expect(await requestScan(WALLET, () => undefined, { fetch: token })).toMatchObject({ failure: 'not_a_wallet' });
  });

  it('calls an answer that is not an event stream from the API unreachable', async () => {
    const html = answering(() => new Response('<html>proxy</html>', { headers: { 'content-type': 'text/html' } }));
    expect(await requestScan(WALLET, () => undefined, { fetch: html })).toMatchObject({ failure: 'unreachable' });
  });

  it('rejects when the request was aborted, so a newer check or scan wins', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = vi.fn<Fetch>(async () => {
      throw new DOMException('aborted', 'AbortError');
    });
    await expect(requestScan(WALLET, () => undefined, { fetch, signal: controller.signal })).rejects.toThrow('aborted');
  });
});
