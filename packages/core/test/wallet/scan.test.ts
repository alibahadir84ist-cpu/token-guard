import { describe, expect, it, vi } from 'vitest';
import { CoinGeckoClient, type FetchLike } from '../../src/coingecko/client';
import { RISK_CONFIG } from '../../src/risk/config';
import { InvalidAddressError } from '../../src/solana/address';
import { SPL_TOKEN_PROGRAM_ID, SYSTEM_PROGRAM_ID, SolanaRpcClient } from '../../src/solana/rpc';
import {
  NotAWalletError,
  WalletReadError,
  parseTokenPrices,
  planWalletScan,
  rankByValue,
  type ScanToken,
} from '../../src/wallet/scan';

/** Obviously fake values: neither may ever show up in an error. */
const FAKE_KEY = 'CG-test-not-a-real-key-0000';
const FAKE_RPC_URL = 'https://rpc.example.invalid/?api-key=test-not-a-real-key-0000';
const WALLET = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** A made-up but valid base58 mint for index i. */
const mintOf = (i: number) => `Mint${BASE58[i % 58]}${BASE58[Math.floor(i / 58) % 58]}${'x'.repeat(30)}`;

const rpcAnswer = (value: unknown) => ({ jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** One SPL token account per holding: [mint, raw amount, decimals]. */
function tokenAccounts(holdings: ReadonlyArray<readonly [string, string, number]>) {
  return holdings.map(([mint, amount, decimals]) => ({
    pubkey: WALLET,
    account: {
      owner: SPL_TOKEN_PROGRAM_ID,
      data: {
        program: 'spl-token',
        parsed: { type: 'account', info: { mint, owner: WALLET, tokenAmount: { amount, decimals } } },
      },
    },
  }));
}

interface FakeRpc {
  /** getAccountInfo's `value` for the scanned address: null (no account) or an account. */
  account?: unknown;
  holdings?: ReadonlyArray<readonly [string, string, number]>;
  fail?: boolean;
}

function fakeRpc({ account = { owner: SYSTEM_PROGRAM_ID, data: ['', 'base64'] }, holdings = [], fail = false }: FakeRpc) {
  const fetchMock = vi.fn<FetchLike>(async (_input, init) => {
    const request = JSON.parse(String(init?.body)) as { method: string; params: [string, { programId?: string }] };
    if (request.method === 'getAccountInfo') return json(rpcAnswer(account));
    if (fail) return new Response('busy', { status: 429 });
    const isSplToken = request.params[1].programId === SPL_TOKEN_PROGRAM_ID;
    return json(rpcAnswer(isSplToken ? tokenAccounts(holdings) : []));
  });
  return { fetchMock, rpc: new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: fetchMock, sleep: async () => {} }) };
}

/** A CoinGecko client whose token price endpoint answers from `prices` (mint → USD). */
function fakeCoinGecko(prices: Record<string, string> | 'fail', options: { keyless?: boolean } = {}) {
  const fetchMock = vi.fn<FetchLike>(async (input) => {
    const path = decodeURIComponent(new URL(input).pathname);
    if (!path.includes('/simple/networks/solana/token_price/')) return json({ errors: [{ title: 'Not Found' }] }, 404);
    if (prices === 'fail') return json({ status: { error_message: 'busy' } }, 500);
    const asked = path.slice(path.lastIndexOf('/') + 1).split(',');
    const known = Object.fromEntries(asked.filter((mint) => mint in prices).map((mint) => [mint, prices[mint]]));
    return json({ data: { id: 'x', type: 'simple_token_price', attributes: { token_prices: known } } });
  });
  // Keyless calls are paced; a fake clock lets the pacing pass at once.
  let time = 0;
  const client = new CoinGeckoClient({
    apiKey: options.keyless ? undefined : FAKE_KEY,
    fetch: fetchMock,
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
  });
  return { fetchMock, client };
}

const priceCalls = (fetchMock: ReturnType<typeof vi.fn<FetchLike>>) =>
  fetchMock.mock.calls.filter(([input]) => input.includes('/token_price/'));

describe('planWalletScan', () => {
  it('checks every token when the wallet holds no more than the limit, without asking for prices', async () => {
    const { rpc } = fakeRpc({ holdings: [[mintOf(1), '5', 0], [mintOf(2), '1500000', 6]] });
    const { client, fetchMock } = fakeCoinGecko({});

    const plan = await planWalletScan(client, rpc, ` ${WALLET} `);

    expect(plan).toMatchObject({ wallet: WALLET, found: 2, skipped: 0, selection: 'all' });
    expect(plan.tokens.map(({ mint, valueUsd }) => ({ mint, valueUsd }))).toEqual([
      { mint: mintOf(1), valueUsd: null },
      { mint: mintOf(2), valueUsd: null },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the largest holdings by dollar value, puts unpriced ones last, and counts the rest as left out', async () => {
    const { rpc } = fakeRpc({
      holdings: [
        [mintOf(1), '10000000', 6], // 10 tokens × $1 = $10
        [mintOf(2), '5000000', 6], // 5 × $100 = $500
        [mintOf(3), '1000', 0], // 1,000 × $0.05 = $50
        [mintOf(4), '999999999', 0], // no price
      ],
    });
    const { client } = fakeCoinGecko({ [mintOf(1)]: '1', [mintOf(2)]: '100', [mintOf(3)]: '0.05' });

    const plan = await planWalletScan(client, rpc, WALLET, { maxTokens: 3 });

    expect(plan).toMatchObject({ found: 4, skipped: 1, selection: 'by_value' });
    expect(plan.tokens.map(({ mint }) => mint)).toEqual([mintOf(2), mintOf(3), mintOf(1)]);
    expect(plan.tokens.map(({ valueUsd }) => valueUsd)).toEqual([500, 50, 10]);
  });

  it('asks for prices in batches of the documented maximum: 100 a call with a key, 30 without', async () => {
    const holdings = Array.from({ length: 130 }, (_, i) => [mintOf(i), '1', 6] as const);
    const pro = fakeCoinGecko({});
    await planWalletScan(pro.client, fakeRpc({ holdings }).rpc, WALLET);
    expect(priceCalls(pro.fetchMock)).toHaveLength(2);

    const keyless = fakeCoinGecko({}, { keyless: true });
    const plan = await planWalletScan(keyless.client, fakeRpc({ holdings }).rpc, WALLET);
    expect(priceCalls(keyless.fetchMock)).toHaveLength(5);
    // Keyless mode checks fewer tokens: the public API takes a few calls a minute.
    expect(plan.tokens).toHaveLength(RISK_CONFIG.walletScan.maxTokens.keyless);
    expect(plan.skipped).toBe(130 - RISK_CONFIG.walletScan.maxTokens.keyless);
  });

  it('takes the first tokens in the order Solana lists them when no price can be read, and says so', async () => {
    const holdings = [1, 2, 3].map((i) => [mintOf(i), '1', 6] as const);
    const { client } = fakeCoinGecko('fail');

    const plan = await planWalletScan(client, fakeRpc({ holdings }).rpc, WALLET, { maxTokens: 2 });

    expect(plan.selection).toBe('unranked');
    expect(plan.tokens.map(({ mint }) => mint)).toEqual([mintOf(1), mintOf(2)]);
    expect(plan.skipped).toBe(1);
  });

  it('scans an address with no account at all: a wallet without SOL can still hold tokens', async () => {
    const { rpc } = fakeRpc({ account: null, holdings: [[mintOf(1), '1', 6]] });
    const plan = await planWalletScan(fakeCoinGecko({}).client, rpc, WALLET);
    expect(plan.found).toBe(1);
  });

  it('refuses a token mint, which is no wallet, before reading any token account', async () => {
    const mint = {
      owner: SPL_TOKEN_PROGRAM_ID,
      data: { program: 'spl-token', parsed: { type: 'mint', info: { mintAuthority: null, freezeAuthority: null } } },
    };
    const { rpc, fetchMock } = fakeRpc({ account: mint });
    await expect(planWalletScan(fakeCoinGecko({}).client, rpc, WALLET)).rejects.toBeInstanceOf(NotAWalletError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails with WalletReadError when the token accounts cannot be read, without quoting the RPC URL', async () => {
    const { rpc } = fakeRpc({ fail: true });
    const error: unknown = await planWalletScan(fakeCoinGecko({}).client, rpc, WALLET).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(WalletReadError);
    expect((error as WalletReadError).kind).toBe('rate_limited');
    expect(String(error)).not.toContain('example.invalid');
  });

  it('refuses an address that is not base58 before any call', async () => {
    const { rpc, fetchMock } = fakeRpc({});
    await expect(planWalletScan(fakeCoinGecko({}).client, rpc, 'not-a-wallet')).rejects.toBeInstanceOf(
      InvalidAddressError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('rankByValue and parseTokenPrices', () => {
  const token = (mint: string, valueUsd: number | null): ScanToken => ({
    mint,
    program: 'spl-token',
    amount: '1',
    decimals: 0,
    uiAmount: 1,
    valueUsd,
  });

  it('ranks by value and keeps tokens without one after the rest, in the order they came', () => {
    const ranked = rankByValue([token('a', null), token('b', 5), token('c', null), token('d', 50)]);
    expect(ranked.map(({ mint }) => mint)).toEqual(['d', 'b', 'a', 'c']);
  });

  it('reads prices keyed by the mint as written (base58 is case-sensitive) and drops unreadable ones', () => {
    const prices = parseTokenPrices({
      data: { attributes: { token_prices: { [mintOf(1)]: '0.25', [mintOf(2)]: null, [mintOf(3)]: 'abc', [mintOf(4)]: '-1' } } },
    });
    expect([...prices]).toEqual([[mintOf(1), 0.25]]);
    expect(parseTokenPrices({})).toEqual(new Map());
  });
});

describe('walletScan config', () => {
  it('checks at most 25 tokens with a key and fewer without one, and batches prices as documented', () => {
    const { walletScan } = RISK_CONFIG;
    expect(walletScan.maxTokens.pro).toBe(25);
    expect(walletScan.maxTokens.keyless).toBeLessThan(walletScan.maxTokens.pro);
    expect(walletScan.priceBatchSize).toEqual({ pro: 100, keyless: 30 });
    expect(walletScan.scansPerMinute).toBe(1);
    expect(walletScan.concurrentChecks.keyless).toBe(1);
  });
});
