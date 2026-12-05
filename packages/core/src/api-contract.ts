/**
 * The JSON that apps/api sends and apps/web reads, typed once for both sides. A successful
 * GET /api/check/:address answers with a TokenCheck (report/token-check.ts).
 */

export const API_ERROR_CODES = [
  'invalid_address',
  /** A valid address that holds no token mint (a wallet, a program, or no account at all). */
  'not_a_token',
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
  };
}

/** GET /api/health */
export interface HealthBody {
  status: 'ok';
  /** The server has no CoinGecko key: keyless public API, less data, and checks take minutes. */
  limitedMode: boolean;
}

export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === 'string' && (API_ERROR_CODES as readonly string[]).includes(value);
}
