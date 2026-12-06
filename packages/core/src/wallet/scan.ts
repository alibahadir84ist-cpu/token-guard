/**
 * The wallet scan's first step: which of a wallet's tokens get checked. The wallet's token accounts
 * are read over Solana RPC (both token programs); empty accounts and NFTs are left out. When more
 * tokens remain than `walletScan.maxTokens`, they are ranked by dollar value (CoinGecko token price
 * times the amount held) and the largest are kept. apps/api then checks each one like a single token.
 */
import type { ScanSelection } from '../api-contract';
import { CoinGeckoApiError, type CoinGeckoClient } from '../coingecko/client';
import { ENDPOINTS, resolvePath } from '../coingecko/endpoints';
import { toNumber } from '../coingecko/numbers';
import { SOLANA_NETWORK } from '../coingecko/snapshot';
import { RISK_CONFIG } from '../risk/config';
import { InvalidAddressError, isSolanaAddress } from '../solana/address';
import { SolanaRpcError, walletHoldings, type SolanaRpcClient, type TokenHolding } from '../solana/rpc';

/** The address is a token mint, not a wallet: Solana RPC read a mint account there. */
export class NotAWalletError extends Error {
  readonly address: string;

  constructor(address: string) {
    super(`Not a wallet: ${address} is a token mint`);
    this.name = 'NotAWalletError';
    this.address = address;
  }
}

/** The wallet's token accounts could not be read. The message never contains the RPC URL. */
export class WalletReadError extends Error {
  /** `rate_limited` when the Solana RPC node said so. */
  readonly kind: 'rate_limited' | 'error';

  constructor(kind: 'rate_limited' | 'error', message: string) {
    super(message);
    this.name = 'WalletReadError';
    this.kind = kind;
  }
}

export interface ScanToken extends TokenHolding {
  /** Amount held times the CoinGecko price; null when the tokens were not priced or this one has no price. */
  valueUsd: number | null;
}

export interface WalletScanPlan {
  wallet: string;
  /** Tokens the wallet holds, without empty accounts and NFTs. */
  found: number;
  /** The tokens to check, in the order they are checked (largest value first when ranked). */
  tokens: ScanToken[];
  /** Tokens found but not checked: `found` minus the tokens to check. */
  skipped: number;
  selection: ScanSelection;
}

export interface WalletScanOptions {
  /** Default: `walletScan.maxTokens` for the client's mode. */
  maxTokens?: number;
}

/**
 * Reads the wallet and picks the tokens to check. Throws InvalidAddressError for an address that is
 * not base58, NotAWalletError for a token mint, and WalletReadError when the token accounts cannot be
 * read. An address without any account still counts as a wallet: a wallet without SOL can hold tokens.
 */
export async function planWalletScan(
  client: CoinGeckoClient,
  rpc: SolanaRpcClient,
  address: string,
  options: WalletScanOptions = {},
): Promise<WalletScanPlan> {
  const wallet = address.trim();
  if (!isSolanaAddress(wallet)) throw new InvalidAddressError(wallet);
  if (await isTokenMint(rpc, wallet)) throw new NotAWalletError(wallet);

  let holdings: TokenHolding[];
  try {
    holdings = walletHoldings(await rpc.getTokenAccounts(wallet));
  } catch (error) {
    if (!(error instanceof SolanaRpcError)) throw error;
    throw new WalletReadError(error.kind === 'rate_limited' ? 'rate_limited' : 'error', error.message);
  }

  const maxTokens = options.maxTokens ?? RISK_CONFIG.walletScan.maxTokens[client.mode];
  if (holdings.length <= maxTokens) {
    return {
      wallet,
      found: holdings.length,
      tokens: holdings.map((holding) => ({ ...holding, valueUsd: null })),
      skipped: 0,
      selection: 'all',
    };
  }

  const prices = await fetchTokenPrices(
    client,
    holdings.map((holding) => holding.mint),
  );
  const priced = holdings.map((holding) => {
    const price = prices.get(holding.mint);
    return { ...holding, valueUsd: price === undefined ? null : holding.uiAmount * price };
  });
  return {
    wallet,
    found: holdings.length,
    tokens: rankByValue(priced).slice(0, maxTokens),
    skipped: holdings.length - maxTokens,
    selection: prices.size > 0 ? 'by_value' : 'unranked',
  };
}

/** Largest dollar value first; tokens without a value after them, in the order they came. */
export function rankByValue(tokens: readonly ScanToken[]): ScanToken[] {
  return [...tokens].sort((a, b) => {
    if (a.valueUsd === null || b.valueUsd === null) return a.valueUsd === null ? (b.valueUsd === null ? 0 : 1) : -1;
    return b.valueUsd - a.valueUsd;
  });
}

/**
 * USD prices by mint from the token price endpoint, in batches of `walletScan.priceBatchSize`. A
 * batch that fails leaves its tokens without a price: prices only rank the holdings, they never
 * enter a check or a score.
 */
export async function fetchTokenPrices(client: CoinGeckoClient, mints: readonly string[]): Promise<Map<string, number>> {
  const batchSize = RISK_CONFIG.walletScan.priceBatchSize[client.mode];
  const prices = new Map<string, number>();
  for (let start = 0; start < mints.length; start += batchSize) {
    const batch = mints.slice(start, start + batchSize);
    const path = resolvePath(ENDPOINTS.tokenPrices.pathTemplate, { network: SOLANA_NETWORK, addresses: batch.join(',') });
    try {
      const body = await client.get<unknown>(path);
      for (const [mint, price] of parseTokenPrices(body)) if (batch.includes(mint)) prices.set(mint, price);
    } catch (error) {
      if (!(error instanceof CoinGeckoApiError)) throw error;
    }
  }
  return prices;
}

/** `data.attributes.token_prices` of the token price endpoint: mint → USD price, readable ones only. */
export function parseTokenPrices(body: unknown): Map<string, number> {
  const prices = new Map<string, number>();
  const attributes = asRecord(asRecord(asRecord(body)?.data)?.attributes);
  const table = asRecord(attributes?.token_prices);
  for (const [mint, value] of Object.entries(table ?? {})) {
    const price = toNumber(value);
    if (price !== null && price >= 0) prices.set(mint, price);
  }
  return prices;
}

/** Whether Solana RPC reads a token mint at the address. Any failure to read means "not shown to be one". */
async function isTokenMint(rpc: SolanaRpcClient, address: string): Promise<boolean> {
  try {
    await rpc.getMintAccount(address);
    return true;
  } catch (error) {
    if (error instanceof SolanaRpcError) return false;
    throw error;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
