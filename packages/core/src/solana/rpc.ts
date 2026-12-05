/**
 * Reads one account over Solana JSON-RPC: a token mint, with getAccountInfo and the jsonParsed
 * encoding. It is used only when CoinGecko leaves the mint or freeze authority empty
 * (docs/endpoints.md). Response shape verified live on 2026-12-05 for SPL Token and Token-2022 mints:
 * `value.owner` is the token program, `data.program` its parser name, `data.parsed.type` is "mint",
 * and a removed authority is `null`.
 *
 * The RPC URL can carry a provider API key (for example "?api-key=..."), so it is kept in a private
 * field and never put in an error, a log, a snapshot or a report.
 */
import type { FetchLike } from '../coingecko/client';
import { isSolanaAddress } from './address';

/** SPL Token program; the RPC's jsonParsed parser for it is named "spl-token". */
export const SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
/** Token-2022 program; the RPC's jsonParsed parser for it is named "spl-token-2022". */
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export type TokenProgram = 'spl-token' | 'spl-token-2022';

const PARSER_BY_OWNER: Readonly<Record<string, TokenProgram>> = {
  [SPL_TOKEN_PROGRAM_ID]: 'spl-token',
  [TOKEN_2022_PROGRAM_ID]: 'spl-token-2022',
};

/** Section id of the mint account read; reports name it "Solana RPC (mint account)". */
export const MINT_ACCOUNT_SOURCE_ID = 'solana-rpc-mint-account';
export const MINT_ACCOUNT_METHOD = 'getAccountInfo';

/** Section path of a mint account read: the RPC method and the account, never the RPC URL. */
export function mintAccountPath(address: string): string {
  return `${MINT_ACCOUNT_METHOD}/${address}`;
}

/** Time limit of one RPC call. */
export const SOLANA_RPC_TIMEOUT_MS = 10_000;
const HTTP_TOO_MANY_REQUESTS = 429;

export interface MintAccount {
  /** Token program that owns the mint. */
  program: TokenProgram;
  /** Address that can mint new tokens; null when the authority was removed. */
  mintAuthority: string | null;
  /** Address that can freeze token accounts; null when the authority was removed. */
  freezeAuthority: string | null;
  /** Slot the node answered at, when it said. */
  slot: number | null;
}

export type SolanaRpcErrorKind = 'not_found' | 'not_a_mint' | 'rate_limited' | 'error';

/** A failed mint account read. The message never contains the RPC URL. */
export class SolanaRpcError extends Error {
  readonly kind: SolanaRpcErrorKind;

  constructor(kind: SolanaRpcErrorKind, message: string) {
    super(message);
    this.name = 'SolanaRpcError';
    this.kind = kind;
  }
}

export interface SolanaRpcOptions {
  url: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

export class SolanaRpcClient {
  readonly #url: string;
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;

  constructor(options: SolanaRpcOptions) {
    const url = options.url.trim();
    if (!isHttpUrl(url)) throw new TypeError('The Solana RPC URL must be an http(s) URL.');
    this.#url = url;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#timeoutMs = options.timeoutMs ?? SOLANA_RPC_TIMEOUT_MS;
  }

  /** Reads a token mint account. Throws SolanaRpcError for anything but an SPL Token or Token-2022 mint. */
  async getMintAccount(address: string): Promise<MintAccount> {
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: MINT_ACCOUNT_METHOD,
      params: [address, { encoding: 'jsonParsed', commitment: 'confirmed' }],
    });
    let response: Response;
    try {
      response = await this.#fetch(this.#url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (error) {
      // A network error can quote the URL, and with it a provider key: only its type is kept.
      const type = error instanceof Error ? error.name : 'unknown error';
      throw new SolanaRpcError('error', `Solana RPC request failed (${type})`);
    }
    if (response.status === HTTP_TOO_MANY_REQUESTS) {
      throw new SolanaRpcError('rate_limited', 'Solana RPC rate limit reached (HTTP 429)');
    }
    if (!response.ok) throw new SolanaRpcError('error', `Solana RPC answered HTTP ${response.status}`);
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new SolanaRpcError('error', 'Solana RPC answered with something that is not JSON');
    }
    return parseMintAccount(payload);
  }
}

/** Reads a getAccountInfo (jsonParsed) answer; only an SPL Token or Token-2022 mint is accepted. */
export function parseMintAccount(payload: unknown): MintAccount {
  const answer = asRecord(payload);
  const rpcError = asRecord(answer?.error);
  if (rpcError) {
    const code = typeof rpcError.code === 'number' ? rpcError.code : 'without a code';
    throw new SolanaRpcError('error', `Solana RPC returned error ${code}`);
  }
  const result = asRecord(answer?.result);
  if (!result || !('value' in result)) throw new SolanaRpcError('error', 'Solana RPC answer has no result');
  if (result.value === null) throw new SolanaRpcError('not_found', 'No account exists at this address');

  const value = asRecord(result.value);
  const program = typeof value?.owner === 'string' ? PARSER_BY_OWNER[value.owner] : undefined;
  if (!value || !program) {
    throw new SolanaRpcError('not_a_mint', 'The account is not owned by the SPL Token or Token-2022 program');
  }
  // Without a parser the node sends [data, "base64"] instead of an object: never read as a mint.
  const data = asRecord(value.data);
  const parsed = asRecord(data?.parsed);
  if (data?.program !== program || parsed?.type !== 'mint') {
    throw new SolanaRpcError('not_a_mint', 'The account is not a token mint');
  }
  const info = asRecord(parsed.info);
  const slot = asRecord(result.context)?.slot;
  return {
    program,
    mintAuthority: authorityOf(info, 'mintAuthority'),
    freezeAuthority: authorityOf(info, 'freezeAuthority'),
    slot: typeof slot === 'number' ? slot : null,
  };
}

/** A removed authority is null; a missing or malformed field is an error, never "removed". */
function authorityOf(info: Record<string, unknown> | null, key: 'mintAuthority' | 'freezeAuthority'): string | null {
  if (!info || !(key in info)) throw new SolanaRpcError('error', `The mint account has no ${key} field`);
  const value = info[key];
  if (value === null) return null;
  if (typeof value === 'string' && isSolanaAddress(value)) return value;
  throw new SolanaRpcError('error', `The mint account's ${key} is not an address`);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}
