import { RISK_CONFIG } from '../risk/config';
import { InvalidAddressError, isSolanaAddress } from '../solana/address';
import { CoinGeckoApiError, type CoinGeckoClient, type ClientMode, type QueryValue } from './client';
import { ENDPOINTS, resolvePath, type EndpointSpec } from './endpoints';
import type {
  CoinDataResponse,
  JsonApiResource,
  PoolAttributes,
  PoolsResponse,
  TokenDataResponse,
  TokenInfoResponse,
  TopHoldersResponse,
  TradesResponse,
} from './types';

export const SOLANA_NETWORK = 'solana';
/** Documented pools/multi address limit per request: 50 on Analyst and above, 30 otherwise. */
export const POOLS_MULTI_BATCH_SIZE: Readonly<Record<ClientMode, number>> = { pro: 50, keyless: 30 };
/**
 * Cap on pools whose composition is looked up: at most 2 calls in pro mode (100 / 50). A keyless
 * scan finds at most 60 pools (3 pages), so it also needs at most 2 calls (60 / 30).
 */
export const MAX_COMPOSITION_POOLS = 100;
/** Number of top holders requested (documented max for Solana is 40). */
export const TOP_HOLDERS_COUNT = 10;
/** Documented page size of the token pools endpoint. A shorter page means the list is exhausted. */
export const POOLS_PER_PAGE = 20;
/**
 * Default page budget for the token pools scan. Pro: 10 pages = 200 pools (beyond 10 needs
 * Analyst+). Keyless: 3 pages, because the public API is paced to a few calls a minute; the scan
 * is then marked incomplete and pool age stays a lower bound.
 */
export const DEFAULT_MAX_POOL_PAGES: Readonly<Record<ClientMode, number>> = { pro: 10, keyless: 3 };

export type UnavailableReason =
  | 'requires_api_key'
  | 'plan_restricted'
  | 'not_found'
  | 'rate_limited'
  | 'skipped'
  | 'error';

/**
 * Outcome of one endpoint call. Every section records the endpoint it came from so that
 * each figure in a report can be traced back to its source.
 */
export type SectionResult<T> =
  | { status: 'ok'; endpointId: string; path: string; data: T }
  | {
      status: 'unavailable';
      endpointId: string;
      path: string;
      reason: UnavailableReason;
      detail: string;
    };

/** Every pool page fetched from the token pools endpoint, merged and de-duplicated. */
export interface TopPoolsData {
  pools: JsonApiResource<PoolAttributes>[];
  pagesFetched: number;
  /** true when the last page was short, i.e. every pool the endpoint lists was fetched. */
  complete: boolean;
  /** Present when the scan stopped before the list was exhausted. */
  stoppedEarly?: { page: number; reason: UnavailableReason | 'page_limit'; detail: string };
}

/**
 * Composition (each side's balance and USD value) of the pools paired with a trusted quote token,
 * from pools/multi with include_composition=true. Only the composition fields are meant to be read:
 * pools/multi reports transactions and price change for the base token, not the queried token.
 */
export interface PoolCompositionData {
  pools: JsonApiResource<PoolAttributes>[];
  /** Scanned pools whose counterpart is a trusted quote token. */
  eligible: number;
  /** Addresses sent to pools/multi (the eligible ones, capped at MAX_COMPOSITION_POOLS). */
  requested: string[];
  /** true when every eligible pool was requested and every batch succeeded. */
  complete: boolean;
  /** Present when a batch failed after earlier batches succeeded. */
  stoppedEarly?: { batch: number; reason: UnavailableReason; detail: string };
}

export interface RawTokenSnapshot {
  network: string;
  address: string;
  mode: ClientMode;
  /** ISO-8601 time the snapshot was assembled (responses may come from the 60 s cache). */
  fetchedAt: string;
  sections: {
    tokenInfo: SectionResult<TokenInfoResponse>;
    tokenData: SectionResult<TokenDataResponse>;
    topPools: SectionResult<TopPoolsData>;
    poolComposition: SectionResult<PoolCompositionData>;
    topHolders: SectionResult<TopHoldersResponse>;
    tokenTrades: SectionResult<TradesResponse>;
    /** CoinGecko coin categories; only fetched when an authority is open and the coin is listed. */
    coinData: SectionResult<CoinDataResponse>;
  };
}

export interface SnapshotOptions {
  now?: () => Date;
  maxPoolPages?: number;
  /** Counterpart mints whose pools get a composition lookup. Default: the risk config's trusted quotes. */
  trustedQuoteMints?: readonly string[];
}

/** Base and quote mints of a pool, from `relationships.{base,quote}_token` ids ("<network>_<mint>"). */
export function poolTokenMints(
  pool: JsonApiResource<PoolAttributes>,
  network: string,
): { base: string | null; quote: string | null } {
  const mintOf = (relation: string): string | null => {
    const data = pool.relationships?.[relation]?.data;
    const id = data && !Array.isArray(data) ? data.id : undefined;
    const prefix = `${network}_`;
    return id?.startsWith(prefix) ? id.slice(prefix.length) : null;
  };
  return { base: mintOf('base_token'), quote: mintOf('quote_token') };
}

/** The other token of a pool, or null when the queried token is on neither side. */
export function counterpartMint(
  pool: JsonApiResource<PoolAttributes>,
  network: string,
  token: string,
): string | null {
  const { base, quote } = poolTokenMints(pool, network);
  if (base === token) return quote;
  if (quote === token) return base;
  return null;
}

/**
 * Fetches every raw signal source for one Solana token. Never throws for API failures:
 * each failing section comes back as `unavailable` with a reason, so missing data stays "unknown".
 * Throws InvalidAddressError before any request if the address is malformed.
 */
export async function fetchRawTokenSnapshot(
  client: CoinGeckoClient,
  address: string,
  options: SnapshotOptions = {},
): Promise<RawTokenSnapshot> {
  const now = options.now ?? (() => new Date());
  const maxPoolPages = options.maxPoolPages ?? DEFAULT_MAX_POOL_PAGES[client.mode];
  const trustedQuoteMints =
    options.trustedQuoteMints ??
    RISK_CONFIG.exitLiquidity.trustedQuoteTokens.map((quote) => quote.mint);
  const trimmed = address.trim();
  if (!isSolanaAddress(trimmed)) throw new InvalidAddressError(trimmed);

  const params = { network: SOLANA_NETWORK, address: trimmed };

  const [tokenInfo, tokenData, topPools, topHolders, tokenTrades] = await Promise.all([
    fetchSection<TokenInfoResponse>(client, ENDPOINTS.tokenInfo, params),
    fetchSection<TokenDataResponse>(client, ENDPOINTS.tokenData, params),
    fetchTopPools(client, params, maxPoolPages),
    fetchSection<TopHoldersResponse>(client, ENDPOINTS.topHolders, params, {
      holders: TOP_HOLDERS_COUNT,
    }),
    fetchSection<TradesResponse>(client, ENDPOINTS.tokenTrades, params, { trading_period: '1d' }),
  ]);

  const [poolComposition, coinData] = await Promise.all([
    fetchPoolComposition(client, topPools, trimmed, trustedQuoteMints),
    fetchCoinData(client, tokenInfo),
  ]);

  return {
    network: SOLANA_NETWORK,
    address: trimmed,
    mode: client.mode,
    fetchedAt: now().toISOString(),
    sections: { tokenInfo, tokenData, topPools, poolComposition, topHolders, tokenTrades, coinData },
  };
}

/**
 * Walks the token pools pages until a short page (list exhausted) or the page budget.
 * A failure after page 1 keeps the pools already fetched and records why the scan stopped.
 */
async function fetchTopPools(
  client: CoinGeckoClient,
  params: Record<string, string>,
  maxPages: number,
): Promise<SectionResult<TopPoolsData>> {
  const pools: JsonApiResource<PoolAttributes>[] = [];
  const seen = new Set<string>();
  const ok = (data: TopPoolsData): SectionResult<TopPoolsData> => ({
    status: 'ok',
    endpointId: ENDPOINTS.topPools.id,
    path: resolvePath(ENDPOINTS.topPools.pathTemplate, params),
    data,
  });

  for (let page = 1; page <= maxPages; page++) {
    const result = await fetchSection<PoolsResponse>(client, ENDPOINTS.topPools, params, {
      include_gt_community_data: true,
      page,
    });
    if (result.status === 'unavailable') {
      if (page === 1) return result;
      return ok({
        pools,
        pagesFetched: page - 1,
        complete: false,
        stoppedEarly: { page, reason: result.reason, detail: result.detail },
      });
    }
    const batch = result.data.data ?? [];
    for (const pool of batch) {
      if (seen.has(pool.attributes.address)) continue;
      seen.add(pool.attributes.address);
      pools.push(pool);
    }
    if (batch.length < POOLS_PER_PAGE) return ok({ pools, pagesFetched: page, complete: true });
  }

  return ok({
    pools,
    pagesFetched: maxPages,
    complete: false,
    stoppedEarly: {
      page: maxPages + 1,
      reason: 'page_limit',
      detail: `Stopped after ${maxPages} pages (${pools.length} pools)`,
    },
  });
}

/**
 * Looks up the composition of the pools paired with a trusted quote token, in batches of the
 * documented pools/multi limit. A failed batch keeps the earlier ones and records why it stopped.
 */
async function fetchPoolComposition(
  client: CoinGeckoClient,
  topPools: SectionResult<TopPoolsData>,
  token: string,
  trustedQuoteMints: readonly string[],
): Promise<SectionResult<PoolCompositionData>> {
  const spec = ENDPOINTS.poolsMulti;
  if (topPools.status !== 'ok') return skipped(spec, 'Token pools unavailable');
  const trusted = new Set(trustedQuoteMints);
  const eligible = topPools.data.pools
    .filter((pool) => {
      const counterpart = counterpartMint(pool, SOLANA_NETWORK, token);
      return counterpart !== null && trusted.has(counterpart);
    })
    .map((pool) => pool.attributes.address);
  if (eligible.length === 0) {
    return skipped(spec, 'No pool is paired with a trusted quote token');
  }

  const requested = eligible.slice(0, MAX_COMPOSITION_POOLS);
  const batchSize = POOLS_MULTI_BATCH_SIZE[client.mode];
  const pools: JsonApiResource<PoolAttributes>[] = [];
  let firstPath = '';
  for (let start = 0, batch = 1; start < requested.length; start += batchSize, batch++) {
    const result = await fetchSection<PoolsResponse>(
      client,
      spec,
      { network: SOLANA_NETWORK, addresses: requested.slice(start, start + batchSize).join(',') },
      { include_composition: true },
    );
    if (batch === 1) firstPath = result.path;
    if (result.status === 'unavailable') {
      if (batch === 1) return result;
      return {
        status: 'ok',
        endpointId: spec.id,
        path: firstPath,
        data: {
          pools,
          eligible: eligible.length,
          requested,
          complete: false,
          stoppedEarly: { batch, reason: result.reason, detail: result.detail },
        },
      };
    }
    pools.push(...(result.data.data ?? []));
  }
  return {
    status: 'ok',
    endpointId: spec.id,
    path: firstPath,
    data: {
      pools,
      eligible: eligible.length,
      requested,
      complete: requested.length === eligible.length,
    },
  };
}

/** Coin categories are only needed to judge an open authority, so the call is skipped otherwise. */
async function fetchCoinData(
  client: CoinGeckoClient,
  tokenInfo: SectionResult<TokenInfoResponse>,
): Promise<SectionResult<CoinDataResponse>> {
  if (tokenInfo.status !== 'ok') {
    return skipped(ENDPOINTS.coinData, 'Token info unavailable');
  }
  const attributes = tokenInfo.data.data.attributes;
  const coinId = attributes.coingecko_coin_id;
  if (!coinId) {
    return skipped(ENDPOINTS.coinData, 'Token is not listed on CoinGecko (no coingecko_coin_id)');
  }
  if (attributes.mint_authority !== 'yes' && attributes.freeze_authority !== 'yes') {
    return skipped(ENDPOINTS.coinData, 'Not needed: no open mint or freeze authority');
  }
  return fetchSection<CoinDataResponse>(
    client,
    ENDPOINTS.coinData,
    { id: coinId },
    { localization: false, tickers: false, market_data: false, sparkline: false },
  );
}

function skipped<T>(spec: EndpointSpec, detail: string): SectionResult<T> {
  return {
    status: 'unavailable',
    endpointId: spec.id,
    path: spec.pathTemplate,
    reason: 'skipped',
    detail,
  };
}

async function fetchSection<T>(
  client: CoinGeckoClient,
  spec: EndpointSpec,
  params: Record<string, string>,
  query: Record<string, QueryValue> = {},
): Promise<SectionResult<T>> {
  const path = resolvePath(spec.pathTemplate, params);

  if (spec.analystOnly && client.mode === 'keyless') {
    return {
      status: 'unavailable',
      endpointId: spec.id,
      path,
      reason: 'requires_api_key',
      detail: 'Analyst plan endpoint; set COINGECKO_API_KEY to enable it',
    };
  }

  try {
    const data = await client.get<T>(path, query, spec.api);
    return { status: 'ok', endpointId: spec.id, path, data };
  } catch (error) {
    if (!(error instanceof CoinGeckoApiError)) throw error;
    return {
      status: 'unavailable',
      endpointId: spec.id,
      path,
      reason: classifyError(error, client.mode),
      detail: error.message,
    };
  }
}

function classifyError(error: CoinGeckoApiError, mode: ClientMode): UnavailableReason {
  // 10005 = "Plan Restricted" (docs.coingecko.com/docs/errors-and-rate-limits).
  if (error.errorCode === 10005) return 'plan_restricted';
  if (error.status === 404) return 'not_found';
  if (error.status === 429) return 'rate_limited';
  // Keyless 401 means the endpoint needs a key; a pro-mode 401 means the key itself is bad,
  // which is reported as a plain error (the message carries CoinGecko's explanation).
  if (error.status === 401 && mode === 'keyless') return 'requires_api_key';
  return 'error';
}
