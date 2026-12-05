import { toTokenCheck, type RiskAssessment } from '@token-guard/core/browser';
import { describe, expect, it, vi } from 'vitest';
import proRun from '../../../fixtures/demo/night-after-1333-pro.json';
import { requestCheck, requestHealth, type RequestOptions } from '../src/api';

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
    });

    const failing = answering(() => json({ error: { code: 'internal_error', message: 'x' } }, 500));
    expect(await requestCheck(MINT, { fetch: failing })).toEqual({
      ok: false,
      failure: 'internal_error',
      retryAfterSeconds: null,
    });
  });

  it('calls an answer that is not from the API, or no answer, unreachable', async () => {
    const proxyError = answering(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    const unreachable = { ok: false, failure: 'unreachable', retryAfterSeconds: null };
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
