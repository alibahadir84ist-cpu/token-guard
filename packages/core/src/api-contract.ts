/**
 * The JSON that apps/api sends and apps/web reads, typed once for both sides. A successful
 * GET /api/check/:address answers with a TokenCheck (report/token-check.ts); a successful
 * POST /api/scan answers with a stream of ScanEvents.
 */
import type { TokenCheck } from './report/token-check';

export const API_ERROR_CODES = [
  'invalid_address',
  /** A valid address that holds no token mint (a wallet, a program, or no account at all). */
  'not_a_token',
  /** POST /api/scan: the address is a token mint, not a wallet. */
  'not_a_wallet',
  /** POST /api/scan: the server has no Solana RPC (SOLANA_RPC_URL), so it cannot read a wallet. */
  'scan_unavailable',
  /** POST /api/scan: Solana RPC did not give the wallet's token accounts (a failure or its rate limit). */
  'wallet_unreadable',
  'rate_limited',
  'not_found',
  'bad_request',
  'internal_error',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    /** English, for developers. The web app shows its own wording for each code. */
    message: string;
    /** Set with `rate_limited`: seconds until this client may start another check. */
    retryAfterSeconds?: number;
    /** Set with `not_a_token` when the address is a wallet's (the System Program owns it): it can be scanned. */
    looksLikeWallet?: boolean;
  };
}

/** POST /api/scan: the request body (JSON). */
export interface ScanRequestBody {
  address: string;
}

/**
 * How a scan chose the tokens it checks: all of them; the largest by dollar value, when the wallet
 * held more than the scan checks; or the first ones the wallet lists, when no price could be read.
 */
export type ScanSelection = 'all' | 'by_value' | 'unranked';

/** Why one token of a scan has no label. */
export type ScanFailureCode = 'not_a_token' | 'internal_error';

/**
 * One event of a scan's stream (text/event-stream, one JSON object per `data:` line), in this order:
 * `start` once, then a `result` or a `failure` for each token as its check ends, then `done`.
 */
export type ScanEvent =
  | {
      type: 'start';
      wallet: string;
      /** Tokens the wallet holds, without empty accounts and NFTs. */
      found: number;
      /** Tokens found but not checked: the scan checks at most `walletScan.maxTokens`. */
      skipped: number;
      selection: ScanSelection;
      limitedMode: boolean;
      /** The tokens being checked, in the order they are checked. */
      tokens: Array<{ mint: string }>;
    }
  | { type: 'result'; mint: string; check: TokenCheck }
  | { type: 'failure'; mint: string; code: ScanFailureCode }
  | { type: 'done'; checked: number; failed: number };

/** GET /api/health */
export interface HealthBody {
  status: 'ok';
  /** The server has no CoinGecko key: keyless public API, less data, and checks take minutes. */
  limitedMode: boolean;
}

export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === 'string' && (API_ERROR_CODES as readonly string[]).includes(value);
}
