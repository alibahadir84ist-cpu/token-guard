import type { CoinGeckoClient } from './coingecko/client';
import { fetchRawTokenSnapshot, type SnapshotOptions } from './coingecko/snapshot';
import { toTokenCheck, type TokenCheck } from './report/token-check';
import { assessToken } from './risk/engine';
import { InvalidAddressError, isSolanaAddress } from './solana/address';
import { SolanaRpcError, type MintAccount, type SolanaRpcClient } from './solana/rpc';

/**
 * Why an address is not a token: no account lives there, the account belongs to a wallet (the System
 * Program owns it), or it is some other account that is not a token mint.
 */
export type NotATokenKind = 'not_found' | 'wallet' | 'not_a_mint';

const NOT_A_TOKEN_WORDS: Readonly<Record<NotATokenKind, string>> = {
  not_found: 'no account',
  wallet: 'a wallet account',
  not_a_mint: 'not a mint account',
};

/**
 * The address is a valid Solana address but holds no token mint (a wallet, a program, a token
 * account, or nothing at all), as Solana RPC shows it. Nothing is checked for it.
 */
export class NotATokenError extends Error {
  readonly address: string;
  readonly kind: NotATokenKind;

  constructor(address: string, kind: NotATokenKind) {
    super(`Not a token mint: ${address} (${NOT_A_TOKEN_WORDS[kind]})`);
    this.name = 'NotATokenError';
    this.address = address;
    this.kind = kind;
  }
}

/**
 * Checks one token end to end: the CoinGecko snapshot, the risk assessment and the report in every
 * language. With `options.solanaRpc` set, the mint account is read first: an address that holds no
 * token mint throws NotATokenError before any CoinGecko call, and the account read fills an
 * authority that CoinGecko leaves empty. Throws InvalidAddressError for an address that is not
 * base58; data that cannot be fetched comes back as "unknown" in the report, not as an error.
 */
export async function checkToken(
  client: CoinGeckoClient,
  address: string,
  options: SnapshotOptions = {},
): Promise<TokenCheck> {
  const trimmed = address.trim();
  if (!isSolanaAddress(trimmed)) throw new InvalidAddressError(trimmed);
  const mintAccount = await readMintFirst(options.solanaRpc ?? null, trimmed);
  const snapshot = await fetchRawTokenSnapshot(client, trimmed, mintAccount ? { ...options, mintAccount } : options);
  return toTokenCheck(assessToken(snapshot));
}

/**
 * The mint account, when Solana RPC can tell. Only "no account" and "not a mint" settle that the
 * address is not a token; any other failure (rate limit, network) leaves it open, so the check goes
 * on and the snapshot tries the account again if it needs it.
 */
async function readMintFirst(rpc: SolanaRpcClient | null, address: string): Promise<MintAccount | undefined> {
  if (!rpc) return undefined;
  try {
    return await rpc.getMintAccount(address);
  } catch (error) {
    if (!(error instanceof SolanaRpcError)) throw error;
    if (error.kind === 'not_found' || error.kind === 'not_a_mint' || error.kind === 'wallet') {
      throw new NotATokenError(address, error.kind);
    }
    return undefined;
  }
}
