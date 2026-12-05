/**
 * Raw CoinGecko onchain (GeckoTerminal) response shapes, limited to the fields Token Guard reads.
 * Source: OpenAPI schemas on docs.coingecko.com (see docs/endpoints.md).
 *
 * Decimal values arrive as high-precision strings and are kept as strings here; conversion
 * happens in the risk engine. Fields that are Beta or not guaranteed are typed as optional/nullable
 * so that missing data surfaces as "unknown" instead of a guess.
 */

/** A decimal number encoded as a string by the API, e.g. "324836.6973". */
export type DecimalString = string;

export type TimeWindow = 'm5' | 'm15' | 'm30' | 'h1' | 'h6' | 'h24';

export interface RelationshipRef {
  id: string;
  type: string;
}

export interface JsonApiResource<A> {
  id: string;
  type: string;
  attributes: A;
  relationships?: Record<string, { data: RelationshipRef | RelationshipRef[] | null }>;
}

export interface JsonApiDocument<A> {
  data: JsonApiResource<A>;
}

export interface JsonApiCollection<A> {
  data: JsonApiResource<A>[];
  meta?: { next_cursor?: string | null };
}

export interface LaunchpadDetails {
  graduation_percentage?: number | null;
  completed?: boolean | null;
  completed_at?: string | null;
  migrated_destination_pool_address?: string | null;
}

/** GET /networks/{network}/tokens/{address}/info */
export interface TokenInfoAttributes {
  address: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  coingecko_coin_id: string | null;
  gt_score?: number | null;
  gt_score_details?: {
    pool?: number | null;
    transaction?: number | null;
    creation?: number | null;
    info?: number | null;
    holders?: number | null;
  } | null;
  gt_verified?: boolean | null;
  categories?: string[];
  /** Beta. Solana buckets: top_10, 11_20, 21_40, rest (percent of total supply, as strings). */
  holders?: {
    count?: number | null;
    distribution_percentage?: Record<string, DecimalString> | null;
    last_updated?: string | null;
  } | null;
  /** "yes" / "no" or null when unknown. */
  mint_authority?: string | null;
  /** "yes" / "no" or null when unknown. */
  freeze_authority?: string | null;
  /** true / false or the string "unknown". */
  is_honeypot?: boolean | string | null;
  is_nsfw?: boolean | null;
  developer_address?: string | null;
  developer_holding_percentage?: DecimalString | null;
  launchpad_details?: LaunchpadDetails | null;
}

/** GET /networks/{network}/tokens/{address} */
export interface TokenDataAttributes {
  address: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  coingecko_coin_id: string | null;
  total_supply?: DecimalString | null;
  normalized_total_supply?: DecimalString | null;
  price_usd?: DecimalString | null;
  fdv_usd?: DecimalString | null;
  /** Reserve of this token only, summed across all its pools. */
  total_reserve_in_usd?: DecimalString | null;
  volume_usd?: { h24?: DecimalString | null } | null;
  /** null for unverified tokens. */
  market_cap_usd?: DecimalString | null;
  /** Unix seconds, as a string. */
  last_trade_timestamp?: string | null;
  launchpad_details?: LaunchpadDetails | null;
}

export interface WindowTransactions {
  buys?: number | null;
  sells?: number | null;
  buyers?: number | null;
  sellers?: number | null;
}

/**
 * Pool attributes from GET /networks/{network}/tokens/{address}/pools and /pools/multi/{addresses}.
 * `transactions` and `price_change_percentage` are NOT comparable between the two endpoints:
 * the token pools endpoint reports them for the queried token, pools/multi for the pool's base token
 * (see EndpointSpec.poolFiguresPerspective).
 */
export interface PoolAttributes {
  address: string;
  name: string | null;
  pool_created_at?: string | null;
  base_token_price_usd?: DecimalString | null;
  quote_token_price_usd?: DecimalString | null;
  /** Token pools endpoint only: price of the queried token. */
  token_price_usd?: DecimalString | null;
  fdv_usd?: DecimalString | null;
  market_cap_usd?: DecimalString | null;
  reserve_in_usd?: DecimalString | null;
  price_change_percentage?: Partial<Record<TimeWindow, DecimalString | null>> | null;
  transactions?: Partial<Record<TimeWindow, WindowTransactions | null>> | null;
  volume_usd?: Partial<Record<TimeWindow, DecimalString | null>> | null;
  /** Only with include_gt_community_data=true (top pools endpoint). */
  sentiment_vote_positive_percentage?: number | null;
  sentiment_vote_negative_percentage?: number | null;
  community_sus_report?: number | null;
  /**
   * pools/multi with include_composition=true only: each side's balance and its USD value.
   * Exit liquidity reads the counterpart side from here; nothing else is read from pools/multi.
   */
  base_token_balance?: DecimalString | null;
  base_token_liquidity_usd?: DecimalString | null;
  quote_token_balance?: DecimalString | null;
  quote_token_liquidity_usd?: DecimalString | null;
  launchpad_details?: LaunchpadDetails | null;
}

export interface TopHolder {
  rank: number;
  address: string;
  label: string | null;
  amount: DecimalString | null;
  percentage: DecimalString | null;
  value: DecimalString | null;
  explorer_url?: string | null;
}

/** GET /networks/{network}/tokens/{address}/top_holders (Analyst+, Beta). */
export interface TopHoldersAttributes {
  last_updated_at?: string | null;
  /** Beta data: treat a missing list as unknown, not as "no holders". */
  holders?: TopHolder[] | null;
}

/** Trade attributes from GET /networks/{network}/tokens/{address}/trades (Analyst+). */
export interface TradeAttributes {
  block_number?: number | null;
  block_timestamp: string;
  tx_hash?: string | null;
  tx_from_address?: string | null;
  /**
   * Relative to the pool's BASE token, not to the queried token (observed live; the docs only
   * say "buy or sell"). Derive the queried token's direction from from/to_token_address instead.
   */
  kind: 'buy' | 'sell' | string;
  volume_in_usd?: DecimalString | null;
  from_token_address?: string | null;
  to_token_address?: string | null;
  from_token_amount?: DecimalString | null;
  to_token_amount?: DecimalString | null;
  pool_address?: string | null;
  pool_dex?: string | null;
  is_anomalous?: boolean | null;
}

/** GET /coins/{id} (core API, not JSON:API). Only the fields Token Guard reads. */
export interface CoinDataResponse {
  id: string;
  symbol?: string | null;
  name?: string | null;
  /** Category names, e.g. "Stablecoins", "Fiat-backed Stablecoin". */
  categories?: Array<string | null> | null;
}

export type TokenInfoResponse = JsonApiDocument<TokenInfoAttributes>;
export type TokenDataResponse = JsonApiDocument<TokenDataAttributes>;
export type PoolsResponse = JsonApiCollection<PoolAttributes>;
export type TopHoldersResponse = JsonApiDocument<TopHoldersAttributes>;
export type TradesResponse = JsonApiCollection<TradeAttributes>;
