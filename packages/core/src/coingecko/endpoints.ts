import type { ApiRoot } from './client';

/**
 * Single source of truth for the CoinGecko endpoints Token Guard calls.
 * Onchain paths are relative to the onchain root (pro: https://pro-api.coingecko.com/api/v3/onchain),
 * core paths to the API root (pro: https://pro-api.coingecko.com/api/v3).
 * Plan requirements come from https://docs.coingecko.com/reference/endpoint-overview (see docs/endpoints.md).
 */
export interface EndpointSpec {
  readonly id: string;
  readonly api: ApiRoot;
  readonly pathTemplate: string;
  /** true when the endpoint needs the Analyst plan or above (never called in keyless mode). */
  readonly analystOnly: boolean;
  readonly docsUrl: string;
  /**
   * Pool endpoints only: whose point of view `transactions.*.buys/sells` and
   * `price_change_percentage` take. Verified live on 2026-12-05 (docs/endpoints.md):
   * the token pools endpoint reports them for the queried token, pool endpoints for the pool's base token.
   */
  readonly poolFiguresPerspective?: 'queried_token' | 'base_token';
}

export const ENDPOINTS = {
  tokenInfo: {
    id: 'token-info',
    api: 'onchain',
    pathTemplate: '/networks/{network}/tokens/{address}/info',
    analystOnly: false,
    docsUrl: 'https://docs.coingecko.com/reference/token-info-contract-address',
  },
  tokenData: {
    id: 'token-data',
    api: 'onchain',
    pathTemplate: '/networks/{network}/tokens/{address}',
    analystOnly: false,
    docsUrl: 'https://docs.coingecko.com/reference/token-data-contract-address',
  },
  topPools: {
    id: 'top-pools-by-token',
    api: 'onchain',
    pathTemplate: '/networks/{network}/tokens/{address}/pools',
    analystOnly: false,
    docsUrl: 'https://docs.coingecko.com/reference/top-pools-contract-address',
    poolFiguresPerspective: 'queried_token',
  },
  poolsMulti: {
    id: 'pools-multi',
    api: 'onchain',
    pathTemplate: '/networks/{network}/pools/multi/{addresses}',
    analystOnly: false,
    docsUrl: 'https://docs.coingecko.com/reference/pools-addresses',
    poolFiguresPerspective: 'base_token',
  },
  topHolders: {
    id: 'top-holders',
    api: 'onchain',
    pathTemplate: '/networks/{network}/tokens/{address}/top_holders',
    analystOnly: true,
    docsUrl: 'https://docs.coingecko.com/reference/top-token-holders-token-address',
  },
  tokenTrades: {
    id: 'token-trades',
    api: 'onchain',
    pathTemplate: '/networks/{network}/tokens/{address}/trades',
    analystOnly: true,
    docsUrl: 'https://docs.coingecko.com/reference/token-trades-contract-address',
  },
  /** Prices of up to 100 tokens a call (30 keyless), for ranking a wallet's holdings by value. */
  tokenPrices: {
    id: 'token-price',
    api: 'onchain',
    pathTemplate: '/simple/networks/{network}/token_price/{addresses}',
    analystOnly: false,
    docsUrl: 'https://docs.coingecko.com/reference/onchain-simple-price',
  },
  coinData: {
    id: 'coin-data',
    api: 'core',
    pathTemplate: '/coins/{id}',
    analystOnly: false,
    docsUrl: 'https://docs.coingecko.com/reference/coins-id',
  },
} as const satisfies Record<string, EndpointSpec>;

/** Fills `{name}` placeholders with URI-encoded values. */
export function resolvePath(template: string, params: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`Missing path parameter: ${name}`);
    return encodeURIComponent(value);
  });
}
