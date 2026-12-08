/**
 * Builders for risk-engine tests. The default snapshot is a "healthy" token on which every rule
 * returns level 0, so each test only changes the data its pitfall is about.
 */
import type { ClientMode } from '../../src/coingecko/client';
import type {
  PoolCompositionData,
  RawTokenSnapshot,
  SectionResult,
  TopPoolsData,
  UnavailableReason,
} from '../../src/coingecko/snapshot';
import type {
  CoinDataResponse,
  JsonApiResource,
  PoolAttributes,
  TokenDataResponse,
  TokenInfoAttributes,
  TokenInfoResponse,
  TopHolder,
  TopHoldersResponse,
  TradeAttributes,
  TradesResponse,
} from '../../src/coingecko/types';
import { RISK_CONFIG } from '../../src/risk/config';
import { MINT_ACCOUNT_SOURCE_ID, mintAccountPath, noExtensions, type MintAccount } from '../../src/solana/rpc';

export const TOKEN = 'TestMint1111111111111111111111111111111111';
/** A counterpart that is NOT a trusted quote token. */
export const OTHER = 'PairMint1111111111111111111111111111111111';

function trustedMint(symbol: string): string {
  const quote = RISK_CONFIG.exitLiquidity.trustedQuoteTokens.find((q) => q.symbol === symbol);
  if (!quote) throw new Error(`${symbol} is not a trusted quote token in the risk config`);
  return quote.mint;
}
export const SOL = trustedMint('SOL');
export const USDC = trustedMint('USDC');
export const NOW = new Date('2026-12-05T12:00:00Z');

export const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
export const daysAgo = (days: number) => hoursAgo(days * 24);

export function ok<T>(endpointId: string, data: T, path = `/${endpointId}`): SectionResult<T> {
  return { status: 'ok', endpointId, path, data };
}

export function unavailable<T>(
  endpointId: string,
  reason: UnavailableReason = 'error',
): SectionResult<T> {
  return { status: 'unavailable', endpointId, path: `/${endpointId}`, reason, detail: reason };
}

export interface PoolSpec {
  address: string;
  name?: string;
  /** Side of the queried token. Default: base. */
  side?: 'base' | 'quote';
  /** Queried token mint. Default: TOKEN. */
  token?: string;
  /** Counterpart mint. Default: SOL (a trusted quote token). */
  pair?: string;
  reserve?: string | null;
  /** Composition: USD value of the counterpart's side. null = composition fields absent. */
  exitUsd?: string | null;
  /** Composition: USD value of the queried token's own side. */
  ownUsd?: string;
  volume?: string | null;
  createdAt?: string | null;
  buys?: number;
  sells?: number;
  priceChange?: string | null;
  sus?: number | null;
}

function relationships(spec: PoolSpec): JsonApiResource<PoolAttributes>['relationships'] {
  const me = { id: `solana_${spec.token ?? TOKEN}`, type: 'token' };
  const pair = { id: `solana_${spec.pair ?? SOL}`, type: 'token' };
  const base = (spec.side ?? 'base') === 'base';
  return {
    base_token: { data: base ? me : pair },
    quote_token: { data: base ? pair : me },
  };
}

/** A pool as the token pools endpoint returns it (figures in the queried token's perspective). */
export function pool(spec: PoolSpec): JsonApiResource<PoolAttributes> {
  return {
    id: `solana_${spec.address}`,
    type: 'pool',
    attributes: {
      address: spec.address,
      name: spec.name ?? spec.address,
      reserve_in_usd: spec.reserve === undefined ? '5000000' : spec.reserve,
      volume_usd: { h24: spec.volume === undefined ? '1000000' : spec.volume },
      pool_created_at: spec.createdAt === undefined ? daysAgo(400) : spec.createdAt,
      transactions: { h24: { buys: spec.buys ?? 100, sells: spec.sells ?? 100 } },
      price_change_percentage: { h24: spec.priceChange === undefined ? '2' : spec.priceChange },
      community_sus_report: spec.sus === undefined ? 0 : spec.sus,
    },
    relationships: relationships(spec),
  };
}

/**
 * The same pool as pools/multi?include_composition=true returns it. Its transactions are set to
 * nonsense on purpose: the engine must read only the composition fields from this endpoint.
 */
export function composition(spec: PoolSpec): JsonApiResource<PoolAttributes> {
  const exitUsd = spec.exitUsd === undefined ? '2500000' : spec.exitUsd;
  const ownUsd = spec.ownUsd ?? '2500000';
  const base = (spec.side ?? 'base') === 'base';
  return {
    id: `solana_${spec.address}`,
    type: 'pool',
    attributes: {
      address: spec.address,
      name: spec.name ?? spec.address,
      transactions: { h24: { buys: 999_999, sells: 0 } },
      price_change_percentage: { h24: '-99' },
      ...(exitUsd === null
        ? {}
        : {
            base_token_liquidity_usd: base ? ownUsd : exitUsd,
            quote_token_liquidity_usd: base ? exitUsd : ownUsd,
          }),
    },
    relationships: relationships(spec),
  };
}

/**
 * How the pool scan ended: the list was exhausted (`complete`), the page budget ran out while every
 * page was still active (`page_limit`), or a page held an inactive pool (`active_pools_ended`).
 */
export type PoolScanEnd = 'complete' | 'page_limit' | 'active_pools_ended';

/** A spec's 24h volume is above the configured inactive limit (the default volume is). */
function isActiveSpec(spec: PoolSpec): boolean {
  const volume = spec.volume === undefined ? '1000000' : spec.volume;
  return volume !== null && Number(volume) > RISK_CONFIG.poolScan.inactiveMaxVolumeUsd;
}

/**
 * Both pool sections, built the way the snapshot builds them: composition is looked up for the
 * active pools whose counterpart is a trusted quote token, or, when none of them is active, for
 * the inactive ones (to tell pulled liquidity from an exit that is only idle).
 */
export function poolSections(
  specs: PoolSpec[],
  options: { scan?: PoolScanEnd; composition?: SectionResult<PoolCompositionData> } = {},
): Pick<RawTokenSnapshot['sections'], 'topPools' | 'poolComposition'> {
  const trusted = new Set(RISK_CONFIG.exitLiquidity.trustedQuoteTokens.map((q) => q.mint));
  const paired = specs.filter((spec) => trusted.has(spec.pair ?? SOL));
  const active = paired.filter(isActiveSpec);
  const eligible = active.length > 0 ? active : paired.filter((spec) => spec.volume !== null && !isActiveSpec(spec));
  const defaultComposition =
    eligible.length === 0
      ? unavailable<PoolCompositionData>('pools-multi', 'skipped')
      : ok<PoolCompositionData>('pools-multi', {
          pools: eligible.map(composition),
          eligible: eligible.length,
          requested: eligible.map((spec) => spec.address),
          complete: true,
        });
  return {
    topPools: topPools(specs.map(pool), options.scan ?? 'complete'),
    poolComposition: options.composition ?? defaultComposition,
  };
}

export function topPools(pools: Array<JsonApiResource<PoolAttributes>>, scan: PoolScanEnd = 'complete') {
  const data: Record<PoolScanEnd, TopPoolsData> = {
    complete: { pools, pagesFetched: 1, complete: true, activeComplete: true },
    page_limit: {
      pools,
      pagesFetched: 20,
      complete: false,
      activeComplete: false,
      stoppedEarly: { page: 21, reason: 'page_limit', detail: 'page budget' },
    },
    active_pools_ended: {
      pools,
      pagesFetched: 1,
      complete: false,
      activeComplete: true,
      stoppedEarly: { page: 2, reason: 'active_pools_ended', detail: 'inactive pool on page 1' },
    },
  };
  return ok<TopPoolsData>('top-pools-by-token', data[scan]);
}

let tradeSeq = 0;

export function trade(spec: {
  direction: 'buy' | 'sell';
  usd: number;
  at?: string;
  /** Raw `kind`; deliberately settable to contradict the real direction. */
  kind?: string;
  anomalous?: boolean;
}): JsonApiResource<TradeAttributes> {
  const buy = spec.direction === 'buy';
  return {
    id: `trade_${tradeSeq++}`,
    type: 'trade',
    attributes: {
      block_timestamp: spec.at ?? hoursAgo(1),
      kind: spec.kind ?? spec.direction,
      from_token_address: buy ? OTHER : TOKEN,
      to_token_address: buy ? TOKEN : OTHER,
      volume_in_usd: String(spec.usd),
      is_anomalous: spec.anomalous ?? false,
    },
  };
}

export function trades(list: Array<JsonApiResource<TradeAttributes>>) {
  return ok<TradesResponse>('token-trades', { data: list });
}

export function tokenInfo(overrides: Partial<TokenInfoAttributes> = {}) {
  return ok<TokenInfoResponse>('token-info', {
    data: {
      id: `solana_${TOKEN}`,
      type: 'token',
      attributes: {
        address: TOKEN,
        name: 'Test Token',
        symbol: 'TST',
        decimals: 6,
        coingecko_coin_id: null,
        gt_score: 85,
        gt_score_details: { pool: 80, transaction: 80, creation: 80, info: 80, holders: 80 },
        gt_verified: false,
        holders: { count: 1000, distribution_percentage: { top_10: '20' } },
        mint_authority: 'no',
        freeze_authority: 'no',
        ...overrides,
      },
    },
  });
}

export function holders(list: Array<Partial<TopHolder>>) {
  return ok<TopHoldersResponse>('top-holders', {
    data: {
      id: 'h',
      type: 'top_holder',
      attributes: {
        holders: list.map((holder, index) => ({
          rank: index + 1,
          address: `Holder${index}`,
          label: null,
          amount: '1',
          percentage: '2',
          value: '1',
          ...holder,
        })),
      },
    },
  });
}

export function coinData(categories: string[]) {
  return ok<CoinDataResponse>('coin-data', { id: 'coin', categories });
}

/**
 * A mint account read over Solana RPC. Default: an SPL Token mint with both authorities removed and,
 * like every SPL Token mint, no extensions.
 */
export function mintAccount(overrides: Partial<MintAccount> = {}) {
  return ok<MintAccount>(
    MINT_ACCOUNT_SOURCE_ID,
    {
      program: 'spl-token',
      mintAuthority: null,
      freezeAuthority: null,
      extensions: noExtensions(),
      slot: 1,
      ...overrides,
    },
    mintAccountPath(TOKEN),
  );
}

/** One transfer fee setting in basis points (100 = 1%), from epoch 600, without a real cap. */
export function transferFee(basisPoints: number, epoch = 600) {
  return { epoch, basisPoints, maximumFee: Number.MAX_SAFE_INTEGER };
}

/** The transferFeeConfig extension with the same fee in both settings, unless `newer` is given. */
export function feeConfig(olderBps: number, newerBps = olderBps, authority: string | null = null) {
  return { older: transferFee(olderBps), newer: transferFee(newerBps, 601), authority };
}

/** A Token-2022 mint account with the given extensions over none (both authorities removed). */
export function token2022Account(extensions: Partial<MintAccount['extensions']> = {}) {
  return mintAccount({ program: 'spl-token-2022', extensions: { ...noExtensions(), ...extensions } });
}

export function healthySections(): RawTokenSnapshot['sections'] {
  // Spread over ~2 hours: a window long enough for the trades to count at full weight.
  const balanced = Array.from({ length: 20 }, (_, i) =>
    trade({ direction: i % 2 === 0 ? 'buy' : 'sell', usd: 100, at: hoursAgo(1 + i / 10) }),
  );
  return {
    tokenInfo: tokenInfo(),
    tokenData: ok<TokenDataResponse>('token-data', {
      data: {
        id: `solana_${TOKEN}`,
        type: 'token',
        attributes: {
          address: TOKEN,
          name: 'Test Token',
          symbol: 'TST',
          decimals: 6,
          coingecko_coin_id: null,
          volume_usd: { h24: '1000000' },
        },
      },
    }),
    ...poolSections([{ address: 'P1' }]),
    topHolders: holders(Array.from({ length: 10 }, () => ({}))),
    tokenTrades: trades(balanced),
    coinData: unavailable<CoinDataResponse>('coin-data', 'skipped'),
    // Read over Solana RPC: an SPL Token mint, so no extensions. CoinGecko gives both authorities.
    mintAccount: mintAccount(),
  };
}

/** A young token on which every step table matches: each table rule finds some risk. */
export function riskySections(): Partial<RawTokenSnapshot['sections']> {
  const sells = Array.from({ length: 20 }, (_, i) =>
    trade({ direction: 'sell', usd: 100, at: hoursAgo(1 + i / 10) }),
  );
  return {
    ...poolSections([
      {
        address: 'P1',
        name: 'TST / SOL',
        exitUsd: '45965',
        createdAt: hoursAgo(5),
        volume: '1613957',
        buys: 10,
        sells: 90,
        priceChange: '-30',
        sus: 25,
      },
    ]),
    tokenInfo: tokenInfo({
      gt_score: 30,
      gt_score_details: { pool: 10, transaction: 10, creation: 0, info: 50, holders: 50 },
      holders: { count: 10, distribution_percentage: { top_10: '90' } },
    }),
    tokenTrades: trades(sells),
  };
}

export function snapshot(
  overrides: Partial<RawTokenSnapshot['sections']> = {},
  mode: ClientMode = 'pro',
  address = TOKEN,
): RawTokenSnapshot {
  return {
    network: 'solana',
    address,
    mode,
    fetchedAt: NOW.toISOString(),
    sections: { ...healthySections(), ...overrides },
  };
}
