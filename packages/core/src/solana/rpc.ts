/**
 * Reads Solana accounts over JSON-RPC, always with the jsonParsed encoding (docs/endpoints.md):
 * - a token mint (getAccountInfo): is the address a token, the authorities CoinGecko leaves empty,
 *   and its Token-2022 extensions. Response shape verified live on 2026-12-05 for SPL Token and
 *   Token-2022 mints: `value.owner` is the token program, `data.program` its parser name,
 *   `data.parsed.type` is "mint", and a removed authority is `null`. An account owned by the System
 *   Program is a wallet. Extensions verified live on 2026-12-06 (docs/endpoints.md, Note 13).
 * - a wallet's token accounts (getTokenAccountsByOwner, once per token program), for the wallet scan.
 *
 * The RPC URL can carry a provider API key (for example "?api-key=..."), so it is kept in a private
 * field and never put in an error, a log, a snapshot or a report.
 */
import type { FetchLike } from '../coingecko/client';
import { RateLimiter, realSleep, type Sleep } from '../coingecko/rate-limiter';
import { RISK_CONFIG } from '../risk/config';
import { isSolanaAddress } from './address';

const MS_PER_SECOND = 1_000;

/** SPL Token program; the RPC's jsonParsed parser for it is named "spl-token". */
export const SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
/** Token-2022 program; the RPC's jsonParsed parser for it is named "spl-token-2022". */
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
/** System Program: it owns every plain wallet account (one that holds only SOL). */
export const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';

export type TokenProgram = 'spl-token' | 'spl-token-2022';

const PARSER_BY_OWNER: Readonly<Record<string, TokenProgram>> = {
  [SPL_TOKEN_PROGRAM_ID]: 'spl-token',
  [TOKEN_2022_PROGRAM_ID]: 'spl-token-2022',
};

/** The token programs a wallet's token accounts can belong to, and their parser names. */
export const TOKEN_PROGRAMS: ReadonlyArray<{ readonly id: string; readonly program: TokenProgram }> = [
  { id: SPL_TOKEN_PROGRAM_ID, program: 'spl-token' },
  { id: TOKEN_2022_PROGRAM_ID, program: 'spl-token-2022' },
];

/** Section id of the mint account read; reports name it "Solana RPC (mint account)". */
export const MINT_ACCOUNT_SOURCE_ID = 'solana-rpc-mint-account';
export const MINT_ACCOUNT_METHOD = 'getAccountInfo';

/** Section path of a mint account read: the RPC method and the account, never the RPC URL. */
export function mintAccountPath(address: string): string {
  return `${MINT_ACCOUNT_METHOD}/${address}`;
}

export const TOKEN_ACCOUNTS_METHOD = 'getTokenAccountsByOwner';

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
  /** The mint's Token-2022 extensions; an SPL Token mint has none. */
  extensions: MintExtensions;
  /** Slot the node answered at, when it said. */
  slot: number | null;
}

/** One fee setting of the Token-2022 `transferFeeConfig` extension. */
export interface TransferFeeSetting {
  /** The epoch from which this setting applies. */
  epoch: number;
  /** The fee in basis points: 100 is 1%, 10,000 is 100%. */
  basisPoints: number;
  /** The most one transfer pays, in the token's smallest unit. Not used to judge the fee. */
  maximumFee: number;
}

/**
 * A mint's Token-2022 extensions, as the jsonParsed encoding lists them under `info.extensions`
 * (shapes verified live and in the Agave account decoder, 2026-12-06: docs/endpoints.md, Note 13).
 * Only the extensions a check scores are read into fields; every other one is kept by name.
 */
export interface MintExtensions {
  /** Every extension read, by its jsonParsed name, in the account's order. Empty for an SPL Token mint. */
  names: string[];
  /**
   * Entries that could not be read: `unparseableExtension` (the node could not decode one, and its name
   * is lost) or an entry of a scored extension whose fields are malformed.
   */
  unreadable: number;
  /** Address that can move or burn the token from any account; null without one. */
  permanentDelegate: string | null;
  /** Both fee settings and the address that can change them; null without the extension. */
  transferFee: { older: TransferFeeSetting; newer: TransferFeeSetting; authority: string | null } | null;
  /** The program every transfer calls (null when none is set yet) and who can set it; null without the extension. */
  transferHook: { program: string | null; authority: string | null } | null;
  /** The token cannot be moved out of the account that holds it. */
  nonTransferable: boolean;
  /** The state every new token account starts in; null without the extension. */
  defaultAccountState: 'uninitialized' | 'initialized' | 'frozen' | null;
}

/** A mint without extensions: every SPL Token mint, and a Token-2022 mint whose answer lists none. */
export function noExtensions(): MintExtensions {
  return {
    names: [],
    unreadable: 0,
    permanentDelegate: null,
    transferFee: null,
    transferHook: null,
    nonTransferable: false,
    defaultAccountState: null,
  };
}

/**
 * Why a read failed: no account at the address, an account that is not a token mint (`wallet` when
 * the System Program owns it), the node's rate limit, or anything else.
 */
export type SolanaRpcErrorKind = 'not_found' | 'not_a_mint' | 'wallet' | 'rate_limited' | 'error';

/** One token account of a wallet, as getTokenAccountsByOwner (jsonParsed) shows it. */
export interface TokenAccountBalance {
  mint: string;
  program: TokenProgram;
  /** The raw amount in the token's smallest unit, as the node sends it (a string of digits). */
  amount: string;
  decimals: number;
}

/** What a wallet holds of one token: every token account of that mint added up. */
export interface TokenHolding {
  mint: string;
  program: TokenProgram;
  /** The raw amount, summed over the wallet's accounts of this mint. */
  amount: string;
  decimals: number;
  /** The amount in whole tokens (amount / 10^decimals), for sorting by value. */
  uiAmount: number;
}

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
  /** Default: the risk config's `solanaRpc.requestsPerSecond`. */
  requestsPerSecond?: number | undefined;
  now?: () => number;
  sleep?: Sleep;
}

export class SolanaRpcClient {
  /** Requests per second this client sends at most, for every check and scan it serves together. */
  readonly requestsPerSecond: number;
  readonly #url: string;
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;
  readonly #limiter: RateLimiter;
  readonly #sleep: Sleep;

  constructor(options: SolanaRpcOptions) {
    const url = options.url.trim();
    if (!isHttpUrl(url)) throw new TypeError('The Solana RPC URL must be an http(s) URL.');
    this.#url = url;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#timeoutMs = options.timeoutMs ?? SOLANA_RPC_TIMEOUT_MS;
    this.#sleep = options.sleep ?? realSleep;
    this.requestsPerSecond = options.requestsPerSecond ?? RISK_CONFIG.solanaRpc.requestsPerSecond;
    // One limiter per client: the server builds one client, so the budget holds across all requests.
    this.#limiter = new RateLimiter({
      maxPerWindow: this.requestsPerSecond,
      windowMs: MS_PER_SECOND,
      sleep: this.#sleep,
      ...(options.now ? { now: options.now } : {}),
    });
  }

  /** Reads a token mint account. Throws SolanaRpcError for anything but an SPL Token or Token-2022 mint. */
  async getMintAccount(address: string): Promise<MintAccount> {
    return parseMintAccount(
      await this.#call(MINT_ACCOUNT_METHOD, [address, { encoding: 'jsonParsed', commitment: 'confirmed' }]),
    );
  }

  /**
   * Every token account the wallet owns, under both token programs (one call each). An owner with no
   * token accounts, or no account at all, gives an empty list.
   */
  async getTokenAccounts(owner: string): Promise<TokenAccountBalance[]> {
    const answers = await Promise.all(
      TOKEN_PROGRAMS.map(async ({ id, program }) =>
        parseTokenAccounts(
          await this.#call(TOKEN_ACCOUNTS_METHOD, [
            owner,
            { programId: id },
            { encoding: 'jsonParsed', commitment: 'confirmed' },
          ]),
          program,
        ),
      ),
    );
    return answers.flat();
  }

  /**
   * One JSON-RPC call; the answer's JSON, or SolanaRpcError. No error ever quotes the URL. Every
   * attempt waits for the rate limiter; an HTTP 429 is retried once, after Retry-After (capped) or
   * a short default wait.
   */
  async #call(method: string, params: unknown[]): Promise<unknown> {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
    let response: Response;
    for (let attempt = 0; ; attempt++) {
      await this.#limiter.acquire();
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
      if (response.status !== HTTP_TOO_MANY_REQUESTS) break;
      if (attempt > 0) throw new SolanaRpcError('rate_limited', 'Solana RPC rate limit reached (HTTP 429)');
      await this.#sleep(retryAfterMs(response.headers.get('retry-after')));
    }
    if (!response.ok) throw new SolanaRpcError('error', `Solana RPC answered HTTP ${response.status}`);
    try {
      return await response.json();
    } catch {
      throw new SolanaRpcError('error', 'Solana RPC answered with something that is not JSON');
    }
  }
}

/** Wait before retrying a 429: Retry-After in seconds when usable (capped), otherwise the config default. */
function retryAfterMs(header: string | null): number {
  const { retryAfterMs: fallback, maxRetryAfterMs } = RISK_CONFIG.solanaRpc;
  const seconds = header === null ? Number.NaN : Number(header);
  if (!Number.isFinite(seconds) || seconds <= 0) return fallback;
  return Math.min(seconds * MS_PER_SECOND, maxRetryAfterMs);
}

/** Reads a getAccountInfo (jsonParsed) answer; only an SPL Token or Token-2022 mint is accepted. */
export function parseMintAccount(payload: unknown): MintAccount {
  const result = resultOf(payload);
  if (result.value === null) throw new SolanaRpcError('not_found', 'No account exists at this address');

  const value = asRecord(result.value);
  if (value?.owner === SYSTEM_PROGRAM_ID) {
    throw new SolanaRpcError('wallet', 'The account is owned by the System Program: a wallet, not a token mint');
  }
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
    extensions: parseExtensions(info?.extensions),
    slot: typeof slot === 'number' ? slot : null,
  };
}

/** The node's name for an extension it could not decode; the extension's own name is lost. */
const UNPARSEABLE_EXTENSION = 'unparseableExtension';
const MAX_BASIS_POINTS = 10_000;

/**
 * Reads `info.extensions`. The node leaves the key out when a mint has none. An entry that cannot be
 * read is counted, never skipped or guessed, and never fails the mint read: the authorities and the
 * not-a-token answer do not depend on it.
 */
export function parseExtensions(value: unknown): MintExtensions {
  const extensions = noExtensions();
  if (value === undefined) return extensions;
  if (!Array.isArray(value)) return { ...extensions, unreadable: 1 };
  for (const entry of value) {
    if (!readExtension(asRecord(entry), extensions)) extensions.unreadable++;
  }
  return extensions;
}

/** Reads one entry into `into`; false when it cannot be read. */
function readExtension(entry: Record<string, unknown> | null, into: MintExtensions): boolean {
  const name = entry?.extension;
  if (typeof name !== 'string' || name === '' || name === UNPARSEABLE_EXTENSION) return false;
  const state = asRecord(entry?.state);
  switch (name) {
    case 'permanentDelegate': {
      const delegate = optionalAddress(state, 'delegate');
      if (delegate === undefined) return false;
      into.permanentDelegate = delegate;
      break;
    }
    case 'transferFeeConfig': {
      const older = feeSetting(state?.olderTransferFee);
      const newer = feeSetting(state?.newerTransferFee);
      const authority = optionalAddress(state, 'transferFeeConfigAuthority');
      if (!older || !newer || authority === undefined) return false;
      into.transferFee = { older, newer, authority };
      break;
    }
    case 'transferHook': {
      const program = optionalAddress(state, 'programId');
      const authority = optionalAddress(state, 'authority');
      if (program === undefined || authority === undefined) return false;
      into.transferHook = { program, authority };
      break;
    }
    // A unit variant: the node sends no `state` for it.
    case 'nonTransferable':
      into.nonTransferable = true;
      break;
    case 'defaultAccountState': {
      const accountState = state?.accountState;
      if (accountState !== 'uninitialized' && accountState !== 'initialized' && accountState !== 'frozen') {
        return false;
      }
      into.defaultAccountState = accountState;
      break;
    }
  }
  into.names.push(name);
  return true;
}

/** One `TransferFee` of the fee config; null when a field is missing or out of range. */
function feeSetting(value: unknown): TransferFeeSetting | null {
  const fee = asRecord(value);
  const epoch = fee?.epoch;
  const basisPoints = fee?.transferFeeBasisPoints;
  const maximumFee = fee?.maximumFee;
  if (
    typeof epoch !== 'number' ||
    !Number.isInteger(epoch) ||
    epoch < 0 ||
    typeof basisPoints !== 'number' ||
    !Number.isInteger(basisPoints) ||
    basisPoints < 0 ||
    basisPoints > MAX_BASIS_POINTS ||
    typeof maximumFee !== 'number' ||
    !Number.isFinite(maximumFee) ||
    maximumFee < 0
  ) {
    return null;
  }
  return { epoch, basisPoints, maximumFee };
}

/** An address or null as the node sends an `Option<Pubkey>`; undefined when the field is missing or malformed. */
function optionalAddress(state: Record<string, unknown> | null, key: string): string | null | undefined {
  if (!state || !(key in state)) return undefined;
  const value = state[key];
  if (value === null) return null;
  return typeof value === 'string' && isSolanaAddress(value) ? value : undefined;
}

/**
 * Reads a getTokenAccountsByOwner (jsonParsed) answer for one token program. An account whose data
 * is not a parsed token account of that program, or whose mint or amount cannot be read, is an
 * error: a wallet is never read with a balance quietly missing.
 */
export function parseTokenAccounts(payload: unknown, program: TokenProgram): TokenAccountBalance[] {
  const result = resultOf(payload);
  if (!Array.isArray(result.value)) throw new SolanaRpcError('error', 'Solana RPC answer has no account list');
  return result.value.map((entry: unknown) => {
    const data = asRecord(asRecord(asRecord(entry)?.account)?.data);
    const parsed = asRecord(data?.parsed);
    const info = asRecord(parsed?.info);
    const tokenAmount = asRecord(info?.tokenAmount);
    const mint = info?.mint;
    const amount = tokenAmount?.amount;
    const decimals = tokenAmount?.decimals;
    if (
      data?.program !== program ||
      parsed?.type !== 'account' ||
      typeof mint !== 'string' ||
      !isSolanaAddress(mint) ||
      typeof amount !== 'string' ||
      !/^\d+$/.test(amount) ||
      typeof decimals !== 'number' ||
      !Number.isInteger(decimals) ||
      decimals < 0
    ) {
      throw new SolanaRpcError('error', 'A token account in the Solana RPC answer could not be read');
    }
    return { mint, program, amount, decimals };
  });
}

/**
 * A wallet's holdings: its token accounts added up by mint, without empty ones and without NFTs
 * (decimals 0 and exactly one token). The order is the order the mints first appear.
 */
export function walletHoldings(accounts: readonly TokenAccountBalance[]): TokenHolding[] {
  const byMint = new Map<string, { mint: string; program: TokenProgram; amount: bigint; decimals: number }>();
  for (const account of accounts) {
    const held = byMint.get(account.mint);
    if (held) held.amount += BigInt(account.amount);
    else byMint.set(account.mint, { ...account, amount: BigInt(account.amount) });
  }
  return [...byMint.values()]
    .filter(({ amount, decimals }) => amount > 0n && !(decimals === 0 && amount === 1n))
    .map(({ mint, program, amount, decimals }) => ({
      mint,
      program,
      amount: amount.toString(),
      decimals,
      uiAmount: Number(amount) / 10 ** decimals,
    }));
}

/** The `result` of a JSON-RPC answer; an RPC error or a missing result throws. */
function resultOf(payload: unknown): Record<string, unknown> {
  const answer = asRecord(payload);
  const rpcError = asRecord(answer?.error);
  if (rpcError) {
    const code = typeof rpcError.code === 'number' ? rpcError.code : 'without a code';
    throw new SolanaRpcError('error', `Solana RPC returned error ${code}`);
  }
  const result = asRecord(answer?.result);
  if (!result || !('value' in result)) throw new SolanaRpcError('error', 'Solana RPC answer has no result');
  return result;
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
