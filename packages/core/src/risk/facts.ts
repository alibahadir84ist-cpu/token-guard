/**
 * Turns raw CoinGecko sections into normalized facts for the rules: numbers parsed, pool figures
 * put in the queried token's perspective, exit liquidity read from pool composition, trade
 * direction derived from token addresses. No scoring happens here.
 */
import type { EndpointSpec } from '../coingecko/endpoints';
import { counterpartMint, poolTokenMints, type RawTokenSnapshot } from '../coingecko/snapshot';
import type { JsonApiResource, PoolAttributes, TradeAttributes } from '../coingecko/types';
import type { RiskConfig } from './config';

export const MS_PER_SECOND = 1_000;
export const MS_PER_HOUR = 3_600_000;
export const HOURS_PER_DAY = 24;

/** Parses a number or decimal string. Anything else (null, '', NaN, Infinity) becomes null: never a guess. */
export function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export type TokenSide = 'base' | 'quote' | 'unknown';
export type FiguresPerspective = NonNullable<EndpointSpec['poolFiguresPerspective']>;

/**
 * How a pool takes part in exit liquidity.
 * - `counted`: paired with a trusted quote token, and the USD value of that side is known.
 * - `composition_missing`: paired with a trusted quote token, but its composition was not returned
 *   (not requested, absent from the response, or the call failed). Never replaced by a guess.
 * - `untrusted_pair`: the counterpart is not a trusted quote token; the pool is left out.
 * - `unknown_side`: the queried token is on neither side of the pool.
 */
export type ExitStatus = 'counted' | 'composition_missing' | 'untrusted_pair' | 'unknown_side';

export interface PoolFact {
  address: string;
  name: string | null;
  tokenSide: TokenSide;
  counterpartMint: string | null;
  /** Total reserve of both sides. Informational only: an inflated pair price inflates it. */
  reserveUsd: number | null;
  volumeH24Usd: number | null;
  createdAt: string | null;
  ageHours: number | null;
  /** 24h buys / sells of the QUERIED token in this pool (perspective already normalized). */
  tokenBuysH24: number | null;
  tokenSellsH24: number | null;
  /** 24h price change of the QUERIED token in this pool, percent. */
  tokenPriceChangeH24: number | null;
  communitySusReports: number | null;
  exit: ExitStatus;
  /** USD value of the trusted counterpart side; null unless `exit` is `counted`. */
  exitLiquidityUsd: number | null;
}

/** Which side of the pool the queried token is on, from `relationships.{base,quote}_token`. */
export function tokenSideOf(
  pool: JsonApiResource<PoolAttributes>,
  network: string,
  token: string,
): TokenSide {
  const { base, quote } = poolTokenMints(pool, network);
  if (base === token) return 'base';
  if (quote === token) return 'quote';
  return 'unknown';
}

/**
 * USD value of the counterpart's side of a pool, from pools/multi composition. The side is read
 * from the composition resource's own relationships when present. Only the composition fields are
 * used: pools/multi reports transactions and price change for the base token.
 */
export function counterpartLiquidityUsd(
  composition: JsonApiResource<PoolAttributes>,
  network: string,
  counterpart: string,
  tokenSide: TokenSide,
): number | null {
  const mints = poolTokenMints(composition, network);
  const a = composition.attributes;
  let side: 'base' | 'quote' | null = null;
  if (mints.base === counterpart) side = 'base';
  else if (mints.quote === counterpart) side = 'quote';
  else if (mints.base === null && mints.quote === null && tokenSide !== 'unknown') {
    side = tokenSide === 'base' ? 'quote' : 'base';
  }
  if (side === null) return null;
  const usd = toNumber(side === 'base' ? a.base_token_liquidity_usd : a.quote_token_liquidity_usd);
  return usd !== null && usd >= 0 ? usd : null;
}

/**
 * Puts a pool's buys/sells in the queried token's perspective.
 * The token pools endpoint already reports them for the queried token, so they are used as they are
 * (flipping again would invert them). Pool endpoints report them for the base token, so they are
 * swapped when the queried token is the quote token.
 */
export function toTokenPerspective(
  buys: number | null,
  sells: number | null,
  side: TokenSide,
  perspective: FiguresPerspective,
): { buys: number; sells: number } | null {
  if (buys === null || sells === null) return null;
  if (perspective === 'queried_token' || side === 'base') return { buys, sells };
  if (side === 'quote') return { buys: sells, sells: buys };
  return null;
}

/** Price change of the queried token; a base-token figure says nothing about a quote token. */
export function tokenPriceChange(
  change: number | null,
  side: TokenSide,
  perspective: FiguresPerspective,
): number | null {
  if (perspective === 'queried_token' || side === 'base') return change;
  return null;
}

export interface PoolFactContext {
  network: string;
  token: string;
  now: Date;
  /** Perspective of the pool list's transactions / price change (the token pools endpoint's). */
  perspective: FiguresPerspective;
  trustedQuoteMints: readonly string[];
  /** pools/multi composition resources; null when that section is unavailable. */
  composition: ReadonlyArray<JsonApiResource<PoolAttributes>> | null;
}

function exitOf(
  pool: JsonApiResource<PoolAttributes>,
  side: TokenSide,
  counterpart: string | null,
  context: PoolFactContext,
  compositionByAddress: ReadonlyMap<string, JsonApiResource<PoolAttributes>>,
): { exit: ExitStatus; exitLiquidityUsd: number | null } {
  if (side === 'unknown' || counterpart === null) return { exit: 'unknown_side', exitLiquidityUsd: null };
  if (!context.trustedQuoteMints.includes(counterpart)) {
    return { exit: 'untrusted_pair', exitLiquidityUsd: null };
  }
  const composition = compositionByAddress.get(pool.attributes.address);
  const usd = composition
    ? counterpartLiquidityUsd(composition, context.network, counterpart, side)
    : null;
  return usd === null
    ? { exit: 'composition_missing', exitLiquidityUsd: null }
    : { exit: 'counted', exitLiquidityUsd: usd };
}

export function buildPoolFacts(
  pools: ReadonlyArray<JsonApiResource<PoolAttributes>>,
  context: PoolFactContext,
): PoolFact[] {
  const compositionByAddress = new Map(
    (context.composition ?? []).map((entry) => [entry.attributes.address, entry] as const),
  );
  return pools.map((pool) => {
    const a = pool.attributes;
    const side = tokenSideOf(pool, context.network, context.token);
    const counterpart = counterpartMint(pool, context.network, context.token);
    const createdMs = a.pool_created_at ? Date.parse(a.pool_created_at) : Number.NaN;
    const ageHours = Number.isFinite(createdMs)
      ? (context.now.getTime() - createdMs) / MS_PER_HOUR
      : null;
    const h24 = a.transactions?.h24;
    const flows = toTokenPerspective(
      toNumber(h24?.buys),
      toNumber(h24?.sells),
      side,
      context.perspective,
    );
    return {
      address: a.address,
      name: a.name ?? null,
      tokenSide: side,
      counterpartMint: counterpart,
      reserveUsd: toNumber(a.reserve_in_usd),
      volumeH24Usd: toNumber(a.volume_usd?.h24),
      createdAt: Number.isFinite(createdMs) ? (a.pool_created_at ?? null) : null,
      ageHours,
      tokenBuysH24: flows?.buys ?? null,
      tokenSellsH24: flows?.sells ?? null,
      tokenPriceChangeH24: tokenPriceChange(
        toNumber(a.price_change_percentage?.h24),
        side,
        context.perspective,
      ),
      communitySusReports: toNumber(a.community_sus_report),
      ...exitOf(pool, side, counterpart, context, compositionByAddress),
    };
  });
}

/** Pools paired with a trusted quote token (whether or not their composition is known). */
export function exitPools(pools: readonly PoolFact[]): PoolFact[] {
  return pools.filter((pool) => pool.exit === 'counted' || pool.exit === 'composition_missing');
}

/** The pool with the highest exit liquidity: the reference pool for price and pool-level signals. */
export function referencePool(pools: readonly PoolFact[]): PoolFact | null {
  let best: PoolFact | null = null;
  for (const pool of pools) {
    if (pool.exit !== 'counted' || pool.exitLiquidityUsd === null) continue;
    if (!best || pool.exitLiquidityUsd > (best.exitLiquidityUsd ?? 0)) best = pool;
  }
  return best;
}

export interface TradeFlow {
  buyCount: number;
  sellCount: number;
  buyUsd: number;
  sellUsd: number;
  /** Trades flagged `is_anomalous` by CoinGecko, left out of the flow. */
  anomalousSkipped: number;
  /** Trades in which the queried token appears on neither side. */
  unmatched: number;
  /** Time span of the counted trades (ISO-8601), null when none were counted. */
  oldest: string | null;
  newest: string | null;
}

/**
 * Buy/sell flow of the queried token. Direction comes from the token addresses, never from `kind`
 * (which refers to the pool's base token): receiving the token is a buy, giving it away a sell.
 */
export function summarizeTrades(trades: readonly TradeAttributes[], token: string): TradeFlow {
  const flow: TradeFlow = {
    buyCount: 0,
    sellCount: 0,
    buyUsd: 0,
    sellUsd: 0,
    anomalousSkipped: 0,
    unmatched: 0,
    oldest: null,
    newest: null,
  };
  let oldestMs = Number.POSITIVE_INFINITY;
  let newestMs = Number.NEGATIVE_INFINITY;

  for (const trade of trades) {
    if (trade.is_anomalous === true) {
      flow.anomalousSkipped++;
      continue;
    }
    const isBuy = trade.to_token_address === token;
    const isSell = trade.from_token_address === token;
    if (isBuy === isSell) {
      flow.unmatched++;
      continue;
    }
    const usd = toNumber(trade.volume_in_usd) ?? 0;
    if (isBuy) {
      flow.buyCount++;
      flow.buyUsd += usd;
    } else {
      flow.sellCount++;
      flow.sellUsd += usd;
    }
    const at = Date.parse(trade.block_timestamp);
    if (Number.isFinite(at)) {
      if (at < oldestMs) {
        oldestMs = at;
        flow.oldest = trade.block_timestamp;
      }
      if (at > newestMs) {
        newestMs = at;
        flow.newest = trade.block_timestamp;
      }
    }
  }
  return flow;
}

export type IssuerControl =
  | { status: 'controlled'; matchedCategory: string; gtVerified: boolean }
  | {
      status: 'not_controlled';
      reason: 'not_listed' | 'no_issuer_category' | 'disqualified_category' | 'not_gt_verified';
      category?: string;
    }
  | { status: 'unknown'; reason: string };

/**
 * Decides whether an open authority belongs to a known issuer (stablecoin, wrapped, bridged,
 * tokenized asset). Uses only CoinGecko category and verification data: no hand-kept token list.
 * Being listed or verified alone is never enough; an issuer-type category is required.
 */
export function judgeIssuerControl(
  snapshot: RawTokenSnapshot,
  settings: RiskConfig['issuerControl'],
): IssuerControl {
  const { tokenInfo, coinData } = snapshot.sections;
  if (tokenInfo.status !== 'ok') return { status: 'unknown', reason: tokenInfo.reason };
  const info = tokenInfo.data.data.attributes;
  if (!info.coingecko_coin_id) return { status: 'not_controlled', reason: 'not_listed' };
  if (coinData.status !== 'ok') return { status: 'unknown', reason: coinData.reason };

  const categories = (coinData.data.categories ?? []).filter(
    (name): name is string => typeof name === 'string',
  );
  const matches = (name: string, patterns: readonly string[]) =>
    patterns.some((pattern) => new RegExp(pattern, 'i').test(name));

  const disqualifying = categories.find((name) =>
    matches(name, settings.disqualifyingCategoryPatterns),
  );
  if (disqualifying) {
    return { status: 'not_controlled', reason: 'disqualified_category', category: disqualifying };
  }
  const issuerCategory = categories.find(
    (name) =>
      matches(name, settings.issuerCategoryPatterns) &&
      !matches(name, settings.issuerCategoryExceptions),
  );
  if (!issuerCategory) return { status: 'not_controlled', reason: 'no_issuer_category' };

  const gtVerified = info.gt_verified === true;
  if (settings.requireGtVerified && !gtVerified) {
    return { status: 'not_controlled', reason: 'not_gt_verified', category: issuerCategory };
  }
  return { status: 'controlled', matchedCategory: issuerCategory, gtVerified };
}
