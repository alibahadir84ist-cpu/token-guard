import { RISK_CONFIG } from '../risk/config';
import { InvalidAddressError, isSolanaAddress } from '../solana/address';
import {
  MINT_ACCOUNT_SOURCE_ID,
  SolanaRpcError,
  mintAccountPath,
  type MintAccount,
  type SolanaRpcClient,
  type SolanaRpcErrorKind,
} from '../solana/rpc';
import { CoinGeckoApiError, type CoinGeckoClient, type ClientMode, type QueryValue } from './client';
import { ENDPOINTS, resolvePath, type EndpointSpec } from './endpoints';
import { toNumber } from './numbers';
import type {
  CoinDataResponse,
  JsonApiResource,
  PoolAttributes,
  PoolsResponse,
  TokenDataResponse,
  TokenInfoAttributes,
  TokenInfoResponse,
  TopHoldersResponse,
  TradesResponse,
} from './types';

export const SOLANA_NETWORK = 'solana';
/** Documented pools/multi address limit per request: 50 on Analyst and above, 30 otherwise. */
export const POOLS_MULTI_BATCH_SIZE: Readonly<Record<ClientMode, number>> = { pro: 50, keyless: 30 };
/**
 * Cap on active trusted-pair pools whose composition is looked up: at most 2 calls in pro mode
 * (100 / 50). A keyless scan finds at most 60 pools (3 pages), so it also needs at most 2 calls (60 / 30).
 */
export const MAX_COMPOSITION_POOLS = 100;
/** Number of top holders requested (documented max for Solana is 40). */
export const TOP_HOLDERS_COUNT = 10;
/** Documented page size of the token pools endpoint. A shorter page means the list is exhausted. */
export const POOLS_PER_PAGE = 20;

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

/** Why the pool scan stopped before the list was exhausted. */
export type PoolScanStop = UnavailableReason | 'page_limit' | 'active_pools_ended';

/** Every pool page fetched from the token pools endpoint, merged and de-duplicated. */
export interface TopPoolsData {
  pools: JsonApiResource<PoolAttributes>[];
  pagesFetched: number;
  /** true when the last page was short, i.e. every pool the endpoint lists was fetched. */
  complete: boolean;
  /**
   * true when every active pool was fetched: the list was exhausted, or a fetched page already held
   * an inactive pool (the endpoint lists active pools first; docs/endpoints.md, Note 9).
   */
  activeComplete: boolean;
  /** Present when the scan stopped before the list was exhausted. */
  stoppedEarly?: { page: number; reason: PoolScanStop; detail: string };
}

/**
 * Composition (each side's balance and USD value) of the active pools paired with a trusted quote
 * token or, when none of them is active, of the inactive ones (to tell pulled liquidity from an idle
 * pool), from pools/multi with include_composition=true. Only the composition fields are meant to be
 * read: pools/multi reports transactions and price change for the base token, not the queried token.
 */
export interface PoolCompositionData {
  pools: JsonApiResource<PoolAttributes>[];
  /** Scanned pools whose counterpart is a trusted quote token: the active ones, or the inactive ones when none is active. */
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
    /** The token's mint account from Solana RPC: its extensions, and the authorities CoinGecko leaves empty. */
    mintAccount: SectionResult<MintAccount>;
  };
}

export interface SnapshotOptions {
  now?: () => Date;
  /** Overrides the page budget of the token pools scan (default: the risk config's poolScan.maxPages). */
  maxPoolPages?: number;
  /** Counterpart mints whose pools get a composition lookup. Default: the risk config's trusted quotes. */
  trustedQuoteMints?: readonly string[];
  /**
   * Reads the mint account: its Token-2022 extensions, and a mint or freeze authority CoinGecko leaves
   * empty. Without it the extensions and such an authority stay unknown.
   */
  solanaRpc?: SolanaRpcClient | null;
  /**
   * The mint account when the caller has already read it (checkToken does, to tell a token from any
   * other account). It stands in for the RPC read, so the account is read once per check.
   */
  mintAccount?: MintAccount;
}

/** CoinGecko token info states each authority as "yes" or "no"; anything else counts as empty. */
export function coinGeckoAuthority(value: unknown): 'yes' | 'no' | null {
  return value === 'yes' || value === 'no' ? value : null;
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

/**
 * Whether a pool was traded in the last 24 hours, from its 24h USD volume: `active` above
 * `inactiveMaxVolumeUsd`, `inactive` at or below it, `unknown` when the volume cannot be read.
 */
export type PoolActivity = 'active' | 'inactive' | 'unknown';

export function poolActivity(pool: JsonApiResource<PoolAttributes>, inactiveMaxVolumeUsd: number): PoolActivity {
  const volume = toNumber(pool.attributes.volume_usd?.h24);
  if (volume === null) return 'unknown';
  return volume > inactiveMaxVolumeUsd ? 'active' : 'inactive';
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
 * Fetches every raw signal source for one Solana token: the CoinGecko endpoints and, when CoinGecko
 * leaves an authority empty, the mint account from Solana RPC. Never throws for API failures:
 * each failing section comes back as `unavailable` with a reason, so missing data stays "unknown".
 * Throws InvalidAddressError before any request if the address is malformed.
 */
export async function fetchRawTokenSnapshot(
  client: CoinGeckoClient,
  address: string,
  options: SnapshotOptions = {},
): Promise<RawTokenSnapshot> {
  const now = options.now ?? (() => new Date());
  const { inactiveMaxVolumeUsd } = RISK_CONFIG.poolScan;
  const maxPoolPages = options.maxPoolPages ?? RISK_CONFIG.poolScan.maxPages[client.mode];
  const trustedQuoteMints =
    options.trustedQuoteMints ??
    RISK_CONFIG.exitLiquidity.trustedQuoteTokens.map((quote) => quote.mint);
  const trimmed = address.trim();
  if (!isSolanaAddress(trimmed)) throw new InvalidAddressError(trimmed);

  const params = { network: SOLANA_NETWORK, address: trimmed };

  const [tokenInfo, tokenData, topPools, topHolders, tokenTrades] = await Promise.all([
    fetchSection<TokenInfoResponse>(client, ENDPOINTS.tokenInfo, params),
    fetchSection<TokenDataResponse>(client, ENDPOINTS.tokenData, params),
    fetchTopPools(client, params, maxPoolPages, inactiveMaxVolumeUsd),
    fetchSection<TopHoldersResponse>(client, ENDPOINTS.topHolders, params, {
      holders: TOP_HOLDERS_COUNT,
    }),
    fetchSection<TradesResponse>(client, ENDPOINTS.tokenTrades, params, { trading_period: '1d' }),
  ]);

  const [poolComposition, authorityData] = await Promise.all([
    fetchPoolComposition(client, topPools, trimmed, trustedQuoteMints, inactiveMaxVolumeUsd),
    fetchAuthorityData(client, options.solanaRpc ?? null, options.mintAccount ?? null, tokenInfo, trimmed),
  ]);

  return {
    network: SOLANA_NETWORK,
    address: trimmed,
    mode: client.mode,
    fetchedAt: now().toISOString(),
    sections: { tokenInfo, tokenData, topPools, poolComposition, topHolders, tokenTrades, ...authorityData },
  };
}

/**
 * The mint account first, then the coin categories, which are only needed once an authority is
 * known to be open.
 */
async function fetchAuthorityData(
  client: CoinGeckoClient,
  rpc: SolanaRpcClient | null,
  alreadyRead: MintAccount | null,
  tokenInfo: SectionResult<TokenInfoResponse>,
  address: string,
): Promise<Pick<RawTokenSnapshot['sections'], 'mintAccount' | 'coinData'>> {
  const mintAccount = await fetchMintAccount(rpc, alreadyRead, address);
  const coinData = await fetchCoinData(client, tokenInfo, mintAccount);
  return { mintAccount, coinData };
}

const RPC_ERROR_REASON: Readonly<Record<SolanaRpcErrorKind, UnavailableReason>> = {
  not_found: 'not_found',
  not_a_mint: 'error',
  wallet: 'error',
  rate_limited: 'rate_limited',
  error: 'error',
};

/**
 * One getAccountInfo call covers the token extensions and both authorities (the authorities are used
 * only where CoinGecko leaves one empty). The account is always read when Solana RPC is set: only it
 * shows the extensions. It is read once per check: a caller that has read it already passes it in.
 */
async function fetchMintAccount(
  rpc: SolanaRpcClient | null,
  alreadyRead: MintAccount | null,
  address: string,
): Promise<SectionResult<MintAccount>> {
  const path = mintAccountPath(address);
  if (alreadyRead) return { status: 'ok', endpointId: MINT_ACCOUNT_SOURCE_ID, path, data: alreadyRead };
  if (!rpc) {
    return { status: 'unavailable', endpointId: MINT_ACCOUNT_SOURCE_ID, path, reason: 'skipped', detail: 'SOLANA_RPC_URL is not set' };
  }
  try {
    return { status: 'ok', endpointId: MINT_ACCOUNT_SOURCE_ID, path, data: await rpc.getMintAccount(address) };
  } catch (error) {
    if (!(error instanceof SolanaRpcError)) throw error;
    return {
      status: 'unavailable',
      endpointId: MINT_ACCOUNT_SOURCE_ID,
      path,
      reason: RPC_ERROR_REASON[error.kind],
      detail: error.message,
    };
  }
}

/** An authority known to be open: as CoinGecko states it or, where CoinGecko is empty, as the mint account shows it. */
function anyAuthorityOpen(attributes: TokenInfoAttributes, mintAccount: SectionResult<MintAccount>): boolean {
  const account = mintAccount.status === 'ok' ? mintAccount.data : null;
  const open = (stated: unknown, holder: string | null | undefined) => {
    const answer = coinGeckoAuthority(stated);
    if (answer !== null) return answer === 'yes';
    return holder !== undefined && holder !== null;
  };
  return (
    open(attributes.mint_authority, account?.mintAuthority) ||
    open(attributes.freeze_authority, account?.freezeAuthority)
  );
}

/**
 * Walks the token pools pages until a short page (list exhausted), a page holding an inactive pool
 * (the endpoint lists active pools first, so no active pool comes after it), or the page budget.
 * A pool whose volume cannot be read does not stop the scan. A failure after page 1 keeps the pools
 * already fetched and records why the scan stopped.
 */
async function fetchTopPools(
  client: CoinGeckoClient,
  params: Record<string, string>,
  maxPages: number,
  inactiveMaxVolumeUsd: number,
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
        activeComplete: false,
        stoppedEarly: { page, reason: result.reason, detail: result.detail },
      });
    }
    const batch = result.data.data ?? [];
    for (const pool of batch) {
      if (seen.has(pool.attributes.address)) continue;
      seen.add(pool.attributes.address);
      pools.push(pool);
    }
    if (batch.length < POOLS_PER_PAGE) {
      return ok({ pools, pagesFetched: page, complete: true, activeComplete: true });
    }
    if (batch.some((pool) => poolActivity(pool, inactiveMaxVolumeUsd) === 'inactive')) {
      return ok({
        pools,
        pagesFetched: page,
        complete: false,
        activeComplete: true,
        stoppedEarly: {
          page: page + 1,
          reason: 'active_pools_ended',
          detail: `Page ${page} lists a pool without 24h volume; active pools come first`,
        },
      });
    }
  }

  return ok({
    pools,
    pagesFetched: maxPages,
    complete: false,
    activeComplete: false,
    stoppedEarly: {
      page: maxPages + 1,
      reason: 'page_limit',
      detail: `Stopped after ${maxPages} pages (${pools.length} pools)`,
    },
  });
}

/**
 * Looks up the composition of the active pools paired with a trusted quote token (an inactive or
 * unreadable pool never counts toward exit liquidity), in batches of the documented pools/multi
 * limit. When no such pool is active, the inactive ones are looked up instead: their trusted side
 * tells pulled liquidity from a pool that only stopped trading. A failed batch keeps the earlier
 * ones and records why it stopped.
 */
async function fetchPoolComposition(
  client: CoinGeckoClient,
  topPools: SectionResult<TopPoolsData>,
  token: string,
  trustedQuoteMints: readonly string[],
  inactiveMaxVolumeUsd: number,
): Promise<SectionResult<PoolCompositionData>> {
  const spec = ENDPOINTS.poolsMulti;
  if (topPools.status !== 'ok') return skipped(spec, 'Token pools unavailable');
  const trusted = new Set(trustedQuoteMints);
  const pairs = topPools.data.pools.filter((pool) => {
    const counterpart = counterpartMint(pool, SOLANA_NETWORK, token);
    return counterpart !== null && trusted.has(counterpart);
  });
  const withActivity = (activity: 'active' | 'inactive') =>
    pairs.filter((pool) => poolActivity(pool, inactiveMaxVolumeUsd) === activity);
  const active = withActivity('active');
  const eligible = (active.length > 0 ? active : withActivity('inactive')).map((pool) => pool.attributes.address);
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
  mintAccount: SectionResult<MintAccount>,
): Promise<SectionResult<CoinDataResponse>> {
  if (tokenInfo.status !== 'ok') {
    return skipped(ENDPOINTS.coinData, 'Token info unavailable');
  }
  const attributes = tokenInfo.data.data.attributes;
  const coinId = attributes.coingecko_coin_id;
  if (!coinId) {
    return skipped(ENDPOINTS.coinData, 'Token is not listed on CoinGecko (no coingecko_coin_id)');
  }
  const delegateSet = mintAccount.status === 'ok' && mintAccount.data.extensions.permanentDelegate !== null;
  if (!anyAuthorityOpen(attributes, mintAccount) && !delegateSet) {
    return skipped(ENDPOINTS.coinData, 'Not needed: no open mint or freeze authority and no permanent delegate');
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
