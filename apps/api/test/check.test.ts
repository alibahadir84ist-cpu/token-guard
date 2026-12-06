import {
  CoinGeckoClient,
  InvalidAddressError,
  MINT_ACCOUNT_SOURCE_ID,
  SOURCE_TRACE_LABEL,
  SPL_TOKEN_PROGRAM_ID,
  SolanaRpcClient,
  type FetchLike,
  type TokenCheck,
} from '@token-guard/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, tokenChecker, type AppOptions, type TokenChecker } from '../src/app';
import { collectingLogger, getJson, start, type Running } from './helpers';

/** Obviously fake values: neither may ever show up in an answer or a log line. */
const FAKE_KEY = 'CG-test-not-a-real-key-0000';
const FAKE_RPC_URL = 'https://rpc.example.invalid/?api-key=test-not-a-real-key-0000';
const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const notFound = () => json({ errors: [{ title: 'Not Found' }] }, 404);

/** CoinGecko knows the token but leaves both authorities empty; every other call answers 404. */
const coinGeckoFetch = () =>
  vi.fn<FetchLike>(async (input) =>
    new URL(input).pathname.endsWith(`/tokens/${MINT}/info`)
      ? json({
          data: {
            id: `solana_${MINT}`,
            type: 'token',
            attributes: { address: MINT, name: 'Test', symbol: 'TST', mint_authority: null, freeze_authority: null },
          },
        })
      : notFound(),
  );

/** A getAccountInfo (jsonParsed) answer: an SPL Token mint whose authorities were both removed. */
const closedMintAnswer = {
  jsonrpc: '2.0',
  id: 1,
  result: {
    context: { slot: 123 },
    value: {
      owner: SPL_TOKEN_PROGRAM_ID,
      data: {
        program: 'spl-token',
        parsed: { type: 'mint', info: { decimals: 6, isInitialized: true, supply: '1000', mintAuthority: null, freezeAuthority: null } },
      },
    },
  },
};

/** The real pipeline on a CoinGecko that knows nothing: an unrated but complete answer. */
const unknownTokenChecker = () =>
  tokenChecker(new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: vi.fn<FetchLike>(async () => notFound()) }), null);

let running: Running | undefined;

async function serve(options: AppOptions): Promise<string> {
  running = await start(createApp({ logger: collectingLogger(), ...options }));
  return running.baseUrl;
}

afterEach(async () => {
  await running?.close();
  running = undefined;
});

describe('GET /api/check/:address', () => {
  it('checks the token with CoinGecko and reads empty authorities over Solana RPC', async () => {
    const rpcFetch = vi.fn<FetchLike>(async () => json(closedMintAnswer));
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: coinGeckoFetch() });
    const solanaRpc = new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: rpcFetch });
    const logger = collectingLogger();
    const base = await serve({ checker: tokenChecker(client, solanaRpc), logger });

    const answer = await getJson(`${base}/api/check/${MINT}`);

    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    const check = answer.body as TokenCheck;
    expect(check).toMatchObject({ address: MINT, name: 'Test', symbol: 'TST', limitedMode: false });
    expect(Object.keys(check.reports).sort()).toEqual(['en', 'tr']);
    for (const report of Object.values(check.reports)) {
      expect(report.attribution).toEqual({ text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com' });
    }
    expect(rpcFetch).toHaveBeenCalledTimes(1);
    const mint = check.reports.en.details.otherChecks.find((item) => item.ruleId === 'mintAuthority');
    expect(mint?.trace).toContain(SOURCE_TRACE_LABEL[MINT_ACCOUNT_SOURCE_ID]);
    expect(logger.lines.some((line) => line.includes(MINT))).toBe(true);
    for (const output of [answer.text, logger.lines.join('\n')]) {
      expect(output).not.toContain('test-not-a-real-key');
      expect(output).not.toContain('rpc.example.invalid');
    }
  });

  it('rejects an address that is not base58 with 400, before any check', async () => {
    const check = vi.fn<TokenChecker['check']>();
    const base = await serve({ checker: { limitedMode: false, check } });

    const answer = await getJson(`${base}/api/check/not-a-solana-address`);

    expect(answer.status).toBe(400);
    expect(answer.body).toEqual({ error: { code: 'invalid_address', message: expect.any(String) } });
    expect(check).not.toHaveBeenCalled();
  });

  it('answers 422 not_a_token for an address that holds no token mint, without calling CoinGecko', async () => {
    const wallet = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';
    // A wallet: an account owned by the System Program, not by a token program.
    const walletAnswer = {
      jsonrpc: '2.0',
      id: 1,
      result: { context: { slot: 1 }, value: { owner: '11111111111111111111111111111111', data: ['', 'base64'] } },
    };
    const coinGecko = vi.fn<FetchLike>();
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: coinGecko });
    const solanaRpc = new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: vi.fn<FetchLike>(async () => json(walletAnswer)) });
    const logger = collectingLogger();
    const base = await serve({ checker: tokenChecker(client, solanaRpc), logger });

    const answer = await getJson(`${base}/api/check/${wallet}`);

    expect(answer.status).toBe(422);
    // A wallet's address: the page offers to scan it instead.
    expect(answer.body).toEqual({ error: { code: 'not_a_token', message: expect.any(String), looksLikeWallet: true } });
    expect(coinGecko).not.toHaveBeenCalled();
    // A wallet is logged short.
    expect(logger.lines).toContain('check 3sNB…ypn6: not a token mint (wallet)');
    expect(logger.lines.join('\n')).not.toContain(wallet);
    for (const output of [answer.text, ...logger.lines]) expect(output).not.toContain('rpc.example.invalid');
  });

  it('answers 422 not_a_token without the wallet hint for an address with no account at all', async () => {
    const empty = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';
    const noAccount = { jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: null } };
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: vi.fn<FetchLike>() });
    const solanaRpc = new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: vi.fn<FetchLike>(async () => json(noAccount)) });
    const logger = collectingLogger();
    const base = await serve({ checker: tokenChecker(client, solanaRpc), logger });

    const answer = await getJson(`${base}/api/check/${empty}`);

    expect(answer.status).toBe(422);
    expect(answer.body).toEqual({ error: { code: 'not_a_token', message: expect.any(String) } });
    // A wallet that never held SOL looks the same: logged short too.
    expect(logger.lines).toContain('check 3sNB…ypn6: not a token mint (not_found)');
    expect(logger.lines.join('\n')).not.toContain(empty);
  });

  it('answers 429 with Retry-After once a client used up its checks, and lets it in after the window', async () => {
    let now = 0;
    const base = await serve({ checker: unknownTokenChecker(), checksPerMinute: 2, now: () => now });
    const check = () => getJson(`${base}/api/check/${MINT}`);

    expect((await check()).status).toBe(200);
    now += 10_000;
    expect((await check()).status).toBe(200);
    const limited = await check();
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('50');
    expect(limited.body).toEqual({ error: { code: 'rate_limited', message: expect.any(String), retryAfterSeconds: 50 } });
    expect((await getJson(`${base}/api/health`)).status).toBe(200);

    now += 50_000;
    expect((await check()).status).toBe(200);
  });

  it('hides an unexpected failure from the client and logs it', async () => {
    const logger = collectingLogger();
    const failing: TokenChecker = {
      limitedMode: false,
      check: async () => {
        throw new Error('engine exploded at rule X');
      },
    };
    const base = await serve({ checker: failing, logger });

    const answer = await getJson(`${base}/api/check/${MINT}`);

    expect(answer.status).toBe(500);
    expect(answer.body).toEqual({ error: { code: 'internal_error', message: 'The check failed on the server.' } });
    expect(answer.text).not.toContain('exploded');
    expect(logger.lines.join('\n')).toContain('engine exploded at rule X');
  });

  it('answers 400 when the checker still finds the address invalid', async () => {
    const check = vi.fn<TokenChecker['check']>(async () => {
      throw new InvalidAddressError(MINT);
    });
    const base = await serve({ checker: { limitedMode: false, check } });

    const answer = await getJson(`${base}/api/check/${MINT}`);

    expect(answer.status).toBe(400);
    expect(answer.body).toMatchObject({ error: { code: 'invalid_address' } });
  });

  it('answers a malformed URL with 400 bad_request', async () => {
    const base = await serve({ checker: unknownTokenChecker() });
    const answer = await getJson(`${base}/api/check/%E0%A4%A`);
    expect(answer.status).toBe(400);
    expect(answer.body).toMatchObject({ error: { code: 'bad_request' } });
  });

  it('answers an unknown route with a JSON 404', async () => {
    const base = await serve({ checker: unknownTokenChecker() });
    const answer = await getJson(`${base}/api/nothing-here`);
    expect(answer.status).toBe(404);
    expect(answer.body).toEqual({ error: { code: 'not_found', message: expect.any(String) } });
  });
});
