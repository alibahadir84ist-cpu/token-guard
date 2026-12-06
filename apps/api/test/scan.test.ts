import {
  CoinGeckoClient,
  NotATokenError,
  NotAWalletError,
  SolanaRpcClient,
  WalletReadError,
  type FetchLike,
  type ScanEvent,
  type TokenCheck,
  type WalletScanPlan,
} from '@token-guard/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, type AppOptions, type TokenChecker } from '../src/app';
import { walletScanner, type WalletScanner } from '../src/scan';
import { collectingLogger, getJson, start, type Running } from './helpers';

/** Obviously fake values: neither may ever show up in an answer or a log line. */
const FAKE_KEY = 'CG-test-not-a-real-key-0000';
const FAKE_RPC_URL = 'https://rpc.example.invalid/?api-key=test-not-a-real-key-0000';
const WALLET = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';

const fakeCheck = (address: string): TokenCheck => ({ address, score: 10, band: 'low' }) as TokenCheck;

const planOf = (mints: string[], extra: Partial<WalletScanPlan> = {}): WalletScanPlan => ({
  wallet: WALLET,
  found: mints.length,
  tokens: mints.map((mint) => ({ mint, program: 'spl-token', amount: '1', decimals: 0, uiAmount: 1, valueUsd: null })),
  skipped: 0,
  selection: 'all',
  ...extra,
});

const scannerOf = (plan: WalletScanPlan | Error): WalletScanner => ({
  plan: async () => {
    if (plan instanceof Error) throw plan;
    return plan;
  },
});

const checkerOf = (check: TokenChecker['check']): TokenChecker => ({ limitedMode: false, check });

let running: Running | undefined;

async function serve(options: AppOptions): Promise<string> {
  running = await start(createApp({ logger: collectingLogger(), ...options }));
  return running.baseUrl;
}

afterEach(async () => {
  await running?.close();
  running = undefined;
});

interface ScanAnswer {
  status: number;
  headers: Headers;
  text: string;
  events: ScanEvent[];
}

/** POSTs a scan and reads the whole stream; a JSON error answer comes back with no events. */
async function postScan(base: string, body: unknown, init: RequestInit = {}): Promise<ScanAnswer> {
  const response = await fetch(`${base}/api/scan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...init,
  });
  const text = await response.text();
  const events = text
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice('data: '.length)) as ScanEvent);
  return { status: response.status, headers: response.headers, text, events };
}

describe('POST /api/scan', () => {
  it('streams start, a result for each token as its check ends, then done', async () => {
    const logger = collectingLogger();
    const base = await serve({
      checker: checkerOf(async (address) => fakeCheck(address)),
      scanner: scannerOf(planOf([USDC, BONK], { found: 3, skipped: 1, selection: 'by_value' })),
      logger,
    });

    const answer = await postScan(base, { address: WALLET });

    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(answer.events[0]).toEqual({
      type: 'start',
      wallet: WALLET,
      found: 3,
      skipped: 1,
      selection: 'by_value',
      limitedMode: false,
      tokens: [{ mint: USDC }, { mint: BONK }],
    });
    const results = answer.events.filter((event) => event.type === 'result');
    expect(results.map((event) => event.mint).sort()).toEqual([BONK, USDC].sort());
    expect(answer.events.at(-1)).toEqual({ type: 'done', checked: 2, failed: 0 });
    expect(answer.text).toContain('event: start\ndata: ');
    // One line per scan, with the wallet shortened.
    expect(logger.lines.some((line) => line.startsWith('scan 3sNB…ypn6: 3 tokens, 2 checked (2 done, 0 failed), 1 left out'))).toBe(true);
    expect(logger.lines.join('\n')).not.toContain(WALLET);
  });

  it('tells a token that is not a mint and a check that failed apart, and keeps going', async () => {
    const logger = collectingLogger();
    const base = await serve({
      checker: checkerOf(async (address) => {
        if (address === BONK) throw new NotATokenError(address, 'not_a_mint');
        if (address === JUP) throw new Error('boom');
        return fakeCheck(address);
      }),
      scanner: scannerOf(planOf([USDC, BONK, JUP])),
      logger,
    });

    const { events } = await postScan(base, { address: WALLET });

    expect(events).toContainEqual({ type: 'failure', mint: BONK, code: 'not_a_token' });
    expect(events).toContainEqual({ type: 'failure', mint: JUP, code: 'internal_error' });
    expect(events.at(-1)).toEqual({ type: 'done', checked: 1, failed: 2 });
    // The client never gets the error's details; the server log does.
    expect(JSON.stringify(events)).not.toContain('boom');
    expect(logger.lines.some((line) => line.includes('boom'))).toBe(true);
  });

  it('streams an empty wallet as start and done', async () => {
    const base = await serve({ checker: checkerOf(async (a) => fakeCheck(a)), scanner: scannerOf(planOf([])) });
    const { events } = await postScan(base, { address: WALLET });
    expect(events.map((event) => event.type)).toEqual(['start', 'done']);
  });

  it('checks the address before the scan limit counts it, so a typo costs no scan', async () => {
    const plan = vi.fn<WalletScanner['plan']>(async () => planOf([]));
    const base = await serve({ checker: checkerOf(async (a) => fakeCheck(a)), scanner: { plan }, scansPerMinute: 1 });

    for (const body of [{ address: 'not-an-address' }, {}, { address: 42 }]) {
      const answer = await postScan(base, body);
      expect(answer.status).toBe(400);
      expect(JSON.parse(answer.text)).toEqual({ error: { code: 'invalid_address', message: expect.any(String) } });
    }
    expect(plan).not.toHaveBeenCalled();
    expect((await postScan(base, { address: WALLET })).status).toBe(200);
  });

  it('answers 400 bad_request for a body that is not JSON', async () => {
    const base = await serve({ checker: checkerOf(async (a) => fakeCheck(a)), scanner: scannerOf(planOf([])) });
    const answer = await postScan(base, '{"address":');
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.text)).toMatchObject({ error: { code: 'bad_request' } });
  });

  it('allows one scan a minute per client IP, counted apart from the token checks', async () => {
    let now = 0;
    const base = await serve({
      checker: checkerOf(async (a) => fakeCheck(a)),
      scanner: scannerOf(planOf([])),
      scansPerMinute: 1,
      now: () => now,
    });

    expect((await postScan(base, { address: WALLET })).status).toBe(200);
    const second = await postScan(base, { address: WALLET });
    expect(second.status).toBe(429);
    expect(second.headers.get('retry-after')).toBe('60');
    expect(JSON.parse(second.text)).toEqual({
      error: { code: 'rate_limited', message: expect.any(String), retryAfterSeconds: 60 },
    });
    // The token check limit is its own.
    expect((await getJson(`${base}/api/check/${USDC}`)).status).toBe(200);

    now += 60_000;
    expect((await postScan(base, { address: WALLET })).status).toBe(200);
  });

  it('answers 503 scan_unavailable when the server has no Solana RPC, without counting a scan', async () => {
    const base = await serve({ checker: checkerOf(async (a) => fakeCheck(a)), scanner: null });
    const answer = await postScan(base, { address: WALLET });
    expect(answer.status).toBe(503);
    expect(JSON.parse(answer.text)).toMatchObject({ error: { code: 'scan_unavailable' } });
  });

  it('answers 422 not_a_wallet for a token mint and 502 wallet_unreadable when Solana RPC fails', async () => {
    const mintBase = await serve({
      checker: checkerOf(async (a) => fakeCheck(a)),
      scanner: scannerOf(new NotAWalletError(WALLET)),
    });
    const mint = await postScan(mintBase, { address: WALLET });
    expect(mint.status).toBe(422);
    expect(JSON.parse(mint.text)).toMatchObject({ error: { code: 'not_a_wallet' } });
    await running?.close();

    const readBase = await serve({
      checker: checkerOf(async (a) => fakeCheck(a)),
      scanner: scannerOf(new WalletReadError('error', 'Solana RPC answered HTTP 500')),
    });
    const unreadable = await postScan(readBase, { address: WALLET });
    expect(unreadable.status).toBe(502);
    expect(JSON.parse(unreadable.text)).toMatchObject({ error: { code: 'wallet_unreadable' } });
  });

  it('reads the wallet over the real Solana RPC client and never leaks its URL or the CoinGecko key', async () => {
    const rpcFetch = vi.fn<FetchLike>(async () => new Response('down', { status: 500 }));
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: vi.fn<FetchLike>() });
    const logger = collectingLogger();
    const base = await serve({
      checker: checkerOf(async (a) => fakeCheck(a)),
      scanner: walletScanner(client, new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: rpcFetch })),
      logger,
    });

    const answer = await postScan(base, { address: WALLET });

    expect(answer.status).toBe(502);
    for (const output of [answer.text, logger.lines.join('\n')]) {
      expect(output).not.toContain('rpc.example.invalid');
      expect(output).not.toContain('test-not-a-real-key');
    }
  });

  it('drops the tokens still waiting when the client goes away', async () => {
    const started: string[] = [];
    let release: () => void = () => undefined;
    const firstGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const logger = collectingLogger();
    const mints = [USDC, BONK, JUP, '7iEqGxiLxvZMBGRh2eUh65J72MTiSDZqwtdgBCJLeA22', 'So11111111111111111111111111111111111111112'];
    const base = await serve({
      checker: checkerOf(async (address) => {
        started.push(address);
        await firstGate;
        return fakeCheck(address);
      }),
      scanner: scannerOf(planOf(mints)),
      logger,
    });

    const controller = new AbortController();
    const response = await fetch(`${base}/api/scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ address: WALLET }),
      signal: controller.signal,
    });
    const reader = response.body?.getReader();
    await reader?.read();
    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    await vi.waitFor(() => expect(logger.lines.some((line) => line.includes('closed by the client'))).toBe(true));

    // Four checks run at once with a key (walletScan.concurrentChecks); the fifth never started.
    expect(started).toHaveLength(4);
  });
});
