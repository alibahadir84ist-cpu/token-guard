import { CoinGeckoClient } from '@token-guard/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, tokenChecker, type TokenChecker } from '../src/app';
import { collectingLogger, getJson, start, type Running } from './helpers';

let running: Running | undefined;

async function serve(checker: TokenChecker): Promise<string> {
  running = await start(createApp({ checker, logger: collectingLogger() }));
  return running.baseUrl;
}

afterEach(async () => {
  await running?.close();
  running = undefined;
});

describe('GET /api/health', () => {
  it('responds with status ok, the limited-mode flag and no framework fingerprint', async () => {
    const base = await serve({ limitedMode: false, check: vi.fn<TokenChecker['check']>() });
    const answer = await getJson(`${base}/api/health`);
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ status: 'ok', limitedMode: false });
    expect(answer.headers.get('x-powered-by')).toBeNull();
    expect(answer.headers.get('cache-control')).toBe('no-store');
  });

  it('reports limited mode when the CoinGecko client has no key', async () => {
    const base = await serve(tokenChecker(new CoinGeckoClient({ apiKey: '' }), null));
    const answer = await getJson(`${base}/api/health`);
    expect(answer.body).toEqual({ status: 'ok', limitedMode: true });
  });
});
