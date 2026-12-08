import { describe, expect, it, vi } from 'vitest';
import { CoinGeckoClient, type FetchLike } from '../src/coingecko/client';
import { MAX_COMPOSITION_POOLS, fetchRawTokenSnapshot } from '../src/coingecko/snapshot';
import { RISK_CONFIG } from '../src/risk/config';
import { InvalidAddressError, isSolanaAddress } from '../src/solana/address';
import { SPL_TOKEN_PROGRAM_ID, SolanaRpcClient, noExtensions } from '../src/solana/rpc';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOL = 'So11111111111111111111111111111111111111112';
/** A counterpart that is not a trusted quote token. */
const OTHER = 'PairMint1111111111111111111111111111111111';
const FAKE_KEY = 'CG-test-not-a-real-key-0000';
const FIXED_NOW = () => new Date('2026-12-05T00:00:00Z');

/** Virtual time for keyless clients: their requests are paced, sleeping just advances the clock. */
function virtualClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
  };
}

/** A pool of the queried token (USDC, base side) against `pair`; traded in the last 24 hours by default. */
const pool = (address: string, pair = OTHER, volumeH24: string | null = '1500.25') => ({
  id: `solana_${address}`,
  type: 'pool',
  attributes: { address, name: 'USDC / PAIR', reserve_in_usd: '1000.5', volume_usd: { h24: volumeH24 } },
  relationships: {
    base_token: { data: { id: `solana_${USDC}`, type: 'token' } },
    quote_token: { data: { id: `solana_${pair}`, type: 'token' } },
  },
});
const poolPage = (prefix: string, count: number, pair = OTHER) =>
  Array.from({ length: count }, (_, i) => pool(`${prefix}${i}`, pair));

/** pools/multi mock: echoes every requested address back as a pool with composition. */
const compositionRoute = (url: URL) => {
  const addresses = decodeURIComponent(url.pathname.split('/').pop() ?? '').split(',');
  return {
    body: {
      data: addresses.map((address) => ({
        ...pool(address, SOL),
        attributes: { address, name: 'USDC / SOL', base_token_liquidity_usd: '5', quote_token_liquidity_usd: '7' },
      })),
    },
  };
};

type Route = { status?: number; body: unknown } | ((url: URL) => { status?: number; body: unknown });

/**
 * Routes mocked responses by URL path so the test does not depend on call order. A key ending in
 * "/" matches any path containing it; other keys match the end of the path.
 */
function routedFetch(routes: Record<string, Route>) {
  return vi.fn<FetchLike>(async (input) => {
    const url = new URL(input);
    const match = Object.entries(routes).find(([key]) =>
      key.endsWith('/') ? url.pathname.includes(key) : url.pathname.endsWith(key),
    );
    if (!match) return new Response(JSON.stringify({ errors: [{ title: 'Not Found' }] }), { status: 404 });
    const route = match[1];
    const { status = 200, body } = typeof route === 'function' ? route(url) : route;
    return new Response(JSON.stringify(body), { status });
  });
}

const tokenInfo = (attributes: Record<string, unknown> = {}) => ({
  body: { data: { id: 'x', type: 'token', attributes: { address: USDC, ...attributes } } },
});

const fullRoutes: Record<string, Route> = {
  [`/tokens/${USDC}/info`]: tokenInfo(),
  [`/tokens/${USDC}/pools`]: { body: { data: [pool('P1', SOL), pool('P2')] } },
  [`/tokens/${USDC}/top_holders`]: { body: { data: { id: 'x', type: 'top_holder', attributes: { holders: [] } } } },
  [`/tokens/${USDC}/trades`]: { body: { data: [], meta: { next_cursor: null } } },
  '/pools/multi/': compositionRoute,
  [`/tokens/${USDC}`]: { body: { data: { id: 'x', type: 'token', attributes: { address: USDC } } } },
};

describe('isSolanaAddress', () => {
  it.each([USDC, 'So11111111111111111111111111111111111111112'])('accepts %s', (value) => {
    expect(isSolanaAddress(value)).toBe(true);
  });

  it.each(['', 'short', '../../etc/passwd', `${USDC}0OIl`, '0x' + 'a'.repeat(40)])(
    'rejects %j',
    (value) => {
      expect(isSolanaAddress(value)).toBe(false);
    },
  );
});

describe('fetchRawTokenSnapshot', () => {
  it('rejects malformed addresses before any request', async () => {
    const fetchMock = routedFetch({});
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    await expect(fetchRawTokenSnapshot(client, 'not/an address')).rejects.toBeInstanceOf(
      InvalidAddressError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fetches every section in pro mode', async () => {
    const fetchMock = routedFetch(fullRoutes);
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const snapshot = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(snapshot.mode).toBe('pro');
    expect(snapshot.fetchedAt).toBe('2026-12-05T00:00:00.000Z');
    const { coinData, mintAccount, ...fetched } = snapshot.sections;
    for (const [name, section] of Object.entries(fetched)) {
      expect(section.status, name).toBe('ok');
    }
    // No coin id and no open authority: the coin categories call is not needed.
    expect(coinData).toMatchObject({ status: 'unavailable', reason: 'skipped' });
    // CoinGecko left the authorities empty, but no RPC is configured: they stay unknown.
    expect(mintAccount).toMatchObject({
      status: 'unavailable',
      endpointId: 'solana-rpc-mint-account',
      reason: 'skipped',
      detail: 'SOLANA_RPC_URL is not set',
    });
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('never calls Analyst-only endpoints in keyless mode and marks them requires_api_key', async () => {
    const fetchMock = routedFetch(fullRoutes);
    const client = new CoinGeckoClient({ fetch: fetchMock, ...virtualClock() });

    const snapshot = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(snapshot.mode).toBe('keyless');
    expect(snapshot.sections.topHolders).toMatchObject({ status: 'unavailable', reason: 'requires_api_key' });
    expect(snapshot.sections.tokenTrades).toMatchObject({ status: 'unavailable', reason: 'requires_api_key' });
    const calledPaths = fetchMock.mock.calls.map(([url]) => new URL(url).pathname);
    expect(calledPaths.some((p) => p.endsWith('/top_holders') || p.endsWith('/trades'))).toBe(false);
    expect(snapshot.sections.tokenInfo.status).toBe('ok');
  });

  it('reports failures per section instead of throwing, keeping data "unknown"', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/info`]: { status: 404, body: { errors: [{ title: 'Not Found' }] } },
      [`/tokens/${USDC}/pools`]: { body: { data: [] } },
      [`/tokens/${USDC}/top_holders`]: {
        status: 401,
        body: { status: { error_code: 10005, error_message: 'Plan restricted' } },
      },
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(sections.tokenInfo).toMatchObject({ status: 'unavailable', reason: 'not_found' });
    expect(sections.topHolders).toMatchObject({ status: 'unavailable', reason: 'plan_restricted' });
    expect(sections.poolComposition).toMatchObject({ status: 'unavailable', reason: 'skipped' });
    expect(sections.coinData).toMatchObject({ status: 'unavailable', reason: 'skipped' });
    expect(sections.tokenData.status).toBe('ok');
  });
});

describe('pool composition lookup (exit liquidity)', () => {
  /** Serves `total` pools paired with `pair`, 20 per page, then an empty page. */
  const pools = (total: number, pair: string): Route => (url) => {
    const page = Number(url.searchParams.get('page'));
    const all = poolPage('T', total, pair);
    return { body: { data: all.slice((page - 1) * 20, page * 20) } };
  };
  const multiCalls = (fetchMock: ReturnType<typeof routedFetch>) =>
    fetchMock.mock.calls.map(([url]) => new URL(url)).filter((url) => url.pathname.includes('/pools/multi/'));

  it('asks only for pools paired with a trusted quote token, with include_composition=true', async () => {
    const fetchMock = routedFetch(fullRoutes);
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(sections.poolComposition).toMatchObject({
      status: 'ok',
      path: '/networks/solana/pools/multi/P1',
      data: { eligible: 1, requested: ['P1'], complete: true },
    });
    const [call] = multiCalls(fetchMock);
    expect(call?.searchParams.get('include_composition')).toBe('true');
  });

  it('asks only for active pools: never for a pool without 24h volume or with an unreadable one', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/pools`]: {
        body: { data: [pool('LIVE', SOL), pool('DEAD', SOL, '0.0'), pool('UNREADABLE', SOL, null)] },
      },
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(sections.poolComposition).toMatchObject({
      status: 'ok',
      data: { eligible: 1, requested: ['LIVE'], complete: true },
    });
  });

  it('asks for the idle trusted pools when none is active, to tell pulled liquidity from idle pools', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/pools`]: {
        body: { data: [pool('DEAD_1', SOL, '0'), pool('DEAD_2', SOL, '0.0'), pool('UNREADABLE', SOL, null), pool('ELSE', OTHER, '0')] },
      },
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(sections.poolComposition).toMatchObject({
      status: 'ok',
      data: { eligible: 2, requested: ['DEAD_1', 'DEAD_2'], complete: true },
    });
  });

  it('skips the lookup when no pool is paired with a trusted quote token', async () => {
    const fetchMock = routedFetch({ ...fullRoutes, [`/tokens/${USDC}/pools`]: pools(3, OTHER) });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(sections.poolComposition).toMatchObject({ status: 'unavailable', reason: 'skipped' });
    expect(multiCalls(fetchMock)).toHaveLength(0);
  });

  it('batches 50 addresses per call in pro mode and caps the lookup', async () => {
    const fetchMock = routedFetch({ ...fullRoutes, [`/tokens/${USDC}/pools`]: pools(120, SOL) });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    if (sections.poolComposition.status !== 'ok') throw new Error('expected ok');
    expect(sections.poolComposition.data).toMatchObject({ eligible: 120, complete: false });
    expect(sections.poolComposition.data.requested).toHaveLength(MAX_COMPOSITION_POOLS);
    expect(sections.poolComposition.data.pools).toHaveLength(MAX_COMPOSITION_POOLS);
    const sizes = multiCalls(fetchMock).map((url) => decodeURIComponent(url.pathname).split(',').length);
    expect(sizes).toEqual([50, 50]);
  });

  it('batches 30 addresses per call in keyless mode (documented non-Analyst limit)', async () => {
    const fetchMock = routedFetch({ ...fullRoutes, [`/tokens/${USDC}/pools`]: pools(45, SOL) });
    const client = new CoinGeckoClient({ fetch: fetchMock, ...virtualClock() });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(sections.poolComposition).toMatchObject({ status: 'ok', data: { eligible: 45, complete: true } });
    const sizes = multiCalls(fetchMock).map((url) => decodeURIComponent(url.pathname).split(',').length);
    expect(sizes).toEqual([30, 15]);
  });

  it('keeps earlier batches when a later batch fails, and marks the lookup incomplete', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/pools`]: pools(60, SOL),
      '/pools/multi/': (url) =>
        decodeURIComponent(url.pathname).includes('T55')
          ? { status: 500, body: { error: 'boom' } }
          : compositionRoute(url),
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    if (sections.poolComposition.status !== 'ok') throw new Error('expected ok');
    expect(sections.poolComposition.data).toMatchObject({
      eligible: 60,
      complete: false,
      stoppedEarly: { batch: 2, reason: 'error' },
    });
    expect(sections.poolComposition.data.pools).toHaveLength(50);
  });
});

describe('token pools pagination (pool age needs every pool, not just page 1)', () => {
  const pagedPools = (pages: Record<number, { status?: number; body: unknown }>): Route => (url) =>
    pages[Number(url.searchParams.get('page'))] ?? { body: { data: [] } };

  it('walks pages until a short page and merges them', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/pools`]: pagedPools({
        1: { body: { data: poolPage('A', 20) } },
        2: { body: { data: poolPage('B', 20) } },
        3: { body: { data: poolPage('C', 5) } },
      }),
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(sections.topPools.status).toBe('ok');
    if (sections.topPools.status !== 'ok') return;
    expect(sections.topPools.data).toMatchObject({ pagesFetched: 3, complete: true, activeComplete: true });
    expect(sections.topPools.data.pools).toHaveLength(45);
    expect(sections.topPools.data.stoppedEarly).toBeUndefined();
  });

  const poolPageCalls = (fetchMock: ReturnType<typeof routedFetch>) =>
    fetchMock.mock.calls
      .map(([url]) => new URL(url))
      .filter((url) => url.pathname.endsWith(`/tokens/${USDC}/pools`))
      .map((url) => Number(url.searchParams.get('page')));

  it('stops after the first page that lists an inactive pool: active pools come first', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/pools`]: pagedPools({
        1: { body: { data: poolPage('A', 20) } },
        2: { body: { data: [...poolPage('B', 19), pool('DEAD', OTHER, '0.0')] } },
        3: { body: { data: poolPage('C', 20) } },
      }),
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    if (sections.topPools.status !== 'ok') throw new Error('expected ok');
    expect(sections.topPools.data).toMatchObject({
      pagesFetched: 2,
      complete: false,
      activeComplete: true,
      stoppedEarly: { page: 3, reason: 'active_pools_ended' },
    });
    expect(sections.topPools.data.pools).toHaveLength(40);
    expect(poolPageCalls(fetchMock)).toEqual([1, 2]);
  });

  it('does not stop on a pool whose 24h volume cannot be read: it is not known to be inactive', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/pools`]: pagedPools({
        1: { body: { data: [...poolPage('A', 19), pool('UNREADABLE', OTHER, null)] } },
        2: { body: { data: poolPage('B', 5) } },
      }),
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    if (sections.topPools.status !== 'ok') throw new Error('expected ok');
    expect(sections.topPools.data).toMatchObject({ pagesFetched: 2, complete: true, activeComplete: true });
  });

  it('takes the pro page budget from the risk config while every page is still active', async () => {
    const endless: Route = (url) => ({ body: { data: poolPage(`P${url.searchParams.get('page')}-`, 20) } });
    const fetchMock = routedFetch({ ...fullRoutes, [`/tokens/${USDC}/pools`]: endless });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    if (sections.topPools.status !== 'ok') throw new Error('expected ok');
    const budget = RISK_CONFIG.poolScan.maxPages.pro;
    expect(sections.topPools.data).toMatchObject({
      pagesFetched: budget,
      complete: false,
      activeComplete: false,
      stoppedEarly: { page: budget + 1, reason: 'page_limit' },
    });
    expect(poolPageCalls(fetchMock)).toHaveLength(budget);
  });

  it('stops at the page budget and marks the scan incomplete', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/pools`]: pagedPools({
        1: { body: { data: poolPage('A', 20) } },
        2: { body: { data: poolPage('B', 20) } },
        3: { body: { data: poolPage('C', 20) } },
      }),
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW, maxPoolPages: 2 });

    if (sections.topPools.status !== 'ok') throw new Error('expected ok');
    expect(sections.topPools.data).toMatchObject({
      pagesFetched: 2,
      complete: false,
      activeComplete: false,
      stoppedEarly: { reason: 'page_limit' },
    });
    expect(sections.topPools.data.pools).toHaveLength(40);
  });

  it('scans at most the keyless page budget (3 pages) and marks the scan incomplete', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/pools`]: pagedPools({
        1: { body: { data: poolPage('A', 20) } },
        2: { body: { data: poolPage('B', 20) } },
        3: { body: { data: poolPage('C', 20) } },
        4: { body: { data: poolPage('D', 20) } },
      }),
    });
    const client = new CoinGeckoClient({ fetch: fetchMock, ...virtualClock() });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    if (sections.topPools.status !== 'ok') throw new Error('expected ok');
    expect(RISK_CONFIG.poolScan.maxPages.keyless).toBe(3);
    expect(sections.topPools.data).toMatchObject({
      pagesFetched: 3,
      complete: false,
      activeComplete: false,
      stoppedEarly: { reason: 'page_limit' },
    });
  });

  it('keeps earlier pages when a later page fails', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/pools`]: pagedPools({
        1: { body: { data: poolPage('A', 20) } },
        2: { status: 500, body: { error: 'boom' } },
      }),
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    if (sections.topPools.status !== 'ok') throw new Error('expected ok');
    expect(sections.topPools.data).toMatchObject({
      pagesFetched: 1,
      complete: false,
      activeComplete: false,
      stoppedEarly: { page: 2, reason: 'error' },
    });
  });
});

describe('coin categories lookup (authority pitfall)', () => {
  it('calls /coins/{id} on the core API root only when an authority is open and the coin is listed', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/info`]: tokenInfo({
        coingecko_coin_id: 'usd-coin',
        mint_authority: 'yes',
        freeze_authority: 'yes',
      }),
      '/coins/usd-coin': { body: { id: 'usd-coin', categories: ['Stablecoins'] } },
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(sections.coinData).toMatchObject({ status: 'ok', data: { categories: ['Stablecoins'] } });
    const coinUrl = fetchMock.mock.calls.map(([url]) => url).find((url) => url.includes('/coins/'));
    expect(coinUrl).toMatch(/^https:\/\/pro-api\.coingecko\.com\/api\/v3\/coins\/usd-coin\?/);
    expect(coinUrl).not.toContain('/onchain/');
  });

  it('skips the lookup for tokens not listed on CoinGecko', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/info`]: tokenInfo({ coingecko_coin_id: null, mint_authority: 'yes' }),
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(sections.coinData).toMatchObject({ status: 'unavailable', reason: 'skipped' });
    expect(fetchMock.mock.calls.some(([url]) => url.includes('/coins/'))).toBe(false);
  });
});

describe('mint account (Solana RPC): the extensions, and the authorities CoinGecko leaves empty', () => {
  /** Obviously fake; a provider URL can carry a key, so it must never reach a snapshot. */
  const FAKE_RPC_URL = 'https://rpc.example.invalid/?api-key=test-not-a-real-key-0000';
  const HOLDER = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';

  /** A mocked RPC answering getAccountInfo (jsonParsed) for an SPL Token mint. */
  function mockRpc(
    authorities: { mintAuthority: string | null; freezeAuthority: string | null },
    status = 200,
  ) {
    const rpcFetch = vi.fn<FetchLike>(async () => {
      const body = {
        jsonrpc: '2.0',
        id: 1,
        result: {
          context: { slot: 7 },
          value: {
            owner: SPL_TOKEN_PROGRAM_ID,
            data: { program: 'spl-token', parsed: { type: 'mint', info: { decimals: 6, ...authorities } } },
          },
        },
      };
      return new Response(JSON.stringify(body), { status });
    });
    return { rpcFetch, solanaRpc: new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: rpcFetch }) };
  }

  it('reads the mint account even when CoinGecko states both authorities: only it shows the extensions', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/info`]: tokenInfo({ mint_authority: 'no', freeze_authority: 'no' }),
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });
    const { rpcFetch, solanaRpc } = mockRpc({ mintAuthority: null, freezeAuthority: null });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW, solanaRpc });

    expect(rpcFetch).toHaveBeenCalledTimes(1);
    expect(sections.mintAccount).toMatchObject({ status: 'ok', data: { program: 'spl-token', extensions: noExtensions() } });
    // CoinGecko's "no" still decides the authorities: the coin categories are not needed.
    expect(sections.coinData).toMatchObject({ status: 'unavailable', reason: 'skipped' });
  });

  it('says the mint account was not read when SOLANA_RPC_URL is not set', async () => {
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: routedFetch(fullRoutes) });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW });

    expect(sections.mintAccount).toMatchObject({
      status: 'unavailable',
      reason: 'skipped',
      detail: 'SOLANA_RPC_URL is not set',
    });
  });

  it('reads the mint account once when CoinGecko leaves an authority empty', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/info`]: tokenInfo({ mint_authority: null, freeze_authority: 'no' }),
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });
    const { rpcFetch, solanaRpc } = mockRpc({ mintAuthority: null, freezeAuthority: null });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW, solanaRpc });

    expect(rpcFetch).toHaveBeenCalledTimes(1);
    expect(sections.mintAccount).toEqual({
      status: 'ok',
      endpointId: 'solana-rpc-mint-account',
      path: `getAccountInfo/${USDC}`,
      data: { program: 'spl-token', mintAuthority: null, freezeAuthority: null, extensions: noExtensions(), slot: 7 },
    });
    // Both authorities are closed: the coin categories are not needed.
    expect(sections.coinData).toMatchObject({ status: 'unavailable', reason: 'skipped' });
  });

  it('uses a mint account the caller already read instead of reading it again', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/info`]: tokenInfo({ mint_authority: null, freeze_authority: 'no' }),
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });
    const { rpcFetch, solanaRpc } = mockRpc({ mintAuthority: null, freezeAuthority: null });
    const alreadyRead = {
      program: 'spl-token' as const,
      mintAuthority: HOLDER,
      freezeAuthority: null,
      extensions: noExtensions(),
      slot: 9,
    };

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW, solanaRpc, mintAccount: alreadyRead });

    expect(rpcFetch).not.toHaveBeenCalled();
    expect(sections.mintAccount).toEqual({
      status: 'ok',
      endpointId: 'solana-rpc-mint-account',
      path: `getAccountInfo/${USDC}`,
      data: alreadyRead,
    });
  });

  it('keeps a mint account the caller already read even when CoinGecko states both authorities', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/info`]: tokenInfo({ mint_authority: 'no', freeze_authority: 'no' }),
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });
    const { rpcFetch, solanaRpc } = mockRpc({ mintAuthority: null, freezeAuthority: null });
    const alreadyRead = {
      program: 'spl-token-2022' as const,
      mintAuthority: null,
      freezeAuthority: null,
      extensions: { ...noExtensions(), names: ['permanentDelegate'], permanentDelegate: HOLDER },
      slot: 9,
    };

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW, solanaRpc, mintAccount: alreadyRead });

    expect(rpcFetch).not.toHaveBeenCalled();
    expect(sections.mintAccount).toMatchObject({ status: 'ok', data: alreadyRead });
  });

  it('looks up the coin categories when the mint account shows an open authority', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/info`]: tokenInfo({ coingecko_coin_id: 'usd-coin', mint_authority: '', freeze_authority: '' }),
      '/coins/usd-coin': { body: { id: 'usd-coin', categories: ['Stablecoins'] } },
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });
    const { solanaRpc } = mockRpc({ mintAuthority: HOLDER, freezeAuthority: null });

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW, solanaRpc });

    expect(sections.mintAccount).toMatchObject({ status: 'ok', data: { mintAuthority: HOLDER } });
    expect(sections.coinData).toMatchObject({ status: 'ok', data: { categories: ['Stablecoins'] } });
  });

  it('looks up the coin categories for a permanent delegate even when both authorities are closed', async () => {
    const fetchMock = routedFetch({
      ...fullRoutes,
      [`/tokens/${USDC}/info`]: tokenInfo({ coingecko_coin_id: 'paypal-usd', mint_authority: 'no', freeze_authority: 'no' }),
      '/coins/paypal-usd': { body: { id: 'paypal-usd', categories: ['Stablecoins'] } },
    });
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });
    const alreadyRead = {
      program: 'spl-token-2022' as const,
      mintAuthority: null,
      freezeAuthority: null,
      extensions: { ...noExtensions(), names: ['permanentDelegate'], permanentDelegate: HOLDER },
      slot: 9,
    };

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW, mintAccount: alreadyRead });

    expect(sections.coinData).toMatchObject({ status: 'ok', data: { categories: ['Stablecoins'] } });
  });

  it('reports a failed RPC read as unavailable with its reason, never as closed', async () => {
    const fetchMock = routedFetch(fullRoutes);
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });
    const { solanaRpc } = mockRpc({ mintAuthority: null, freezeAuthority: null }, 429);

    const { sections } = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW, solanaRpc });

    expect(sections.mintAccount).toMatchObject({ status: 'unavailable', reason: 'rate_limited' });
  });

  it('never puts the RPC URL (or the key in it) in the snapshot', async () => {
    const fetchMock = routedFetch(fullRoutes);
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });
    const failing = new SolanaRpcClient({
      url: FAKE_RPC_URL,
      fetch: async (url) => {
        throw new TypeError(`connect failed: ${url}`);
      },
    });

    for (const solanaRpc of [mockRpc({ mintAuthority: HOLDER, freezeAuthority: null }).solanaRpc, failing]) {
      const snapshot = await fetchRawTokenSnapshot(client, USDC, { now: FIXED_NOW, solanaRpc });
      const json = JSON.stringify(snapshot);
      expect(json).not.toContain('rpc.example.invalid');
      expect(json).not.toContain('test-not-a-real-key');
    }
  });
});
