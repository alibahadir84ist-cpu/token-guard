import {
  InvalidAddressError,
  NotATokenError,
  checkToken,
  isSolanaAddress,
  type CoinGeckoClient,
  type HealthBody,
  type SolanaRpcClient,
  type TokenCheck,
} from '@token-guard/core';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { sendError } from './errors';
import { FixedWindowLimiter, rateLimit } from './rate-limit';
import { DEFAULT_CHECKS_PER_MINUTE } from './settings';

/** Runs token checks for the app. Built by tokenChecker() from the real clients; tests may pass their own. */
export interface TokenChecker {
  /** Keyless CoinGecko client: less data and slow checks. The web app warns before a check starts. */
  limitedMode: boolean;
  check(address: string): Promise<TokenCheck>;
}

/**
 * The checker the server uses: CoinGecko for the data, and Solana RPC for the mint account, read
 * first to turn away an address that holds no token mint and to fill an authority that CoinGecko
 * leaves empty (null skips both: such an address is checked, such an authority stays unknown).
 */
export function tokenChecker(client: CoinGeckoClient, solanaRpc: SolanaRpcClient | null): TokenChecker {
  return {
    limitedMode: client.mode === 'keyless',
    check: (address) => checkToken(client, address, { solanaRpc }),
  };
}

export interface Logger {
  info(message: string): void;
  error(message: string): void;
}

export interface AppOptions {
  checker: TokenChecker;
  /** Checks one client IP may start per minute. */
  checksPerMinute?: number;
  /** Clock of the rate limiter, for tests. */
  now?: () => number;
  logger?: Logger;
}

/** Builds the HTTP app. Kept apart from server.ts so tests can mount it on an ephemeral port. */
export function createApp(options: AppOptions): Express {
  const { checker, logger = console } = options;
  const limiter = new FixedWindowLimiter({
    limit: options.checksPerMinute ?? DEFAULT_CHECKS_PER_MINUTE,
    ...(options.now ? { now: options.now } : {}),
  });

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    // Every answer is fresh data for one request: never let a browser or proxy cache it.
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    next();
  });

  app.get('/api/health', (_req, res) => {
    const body: HealthBody = { status: 'ok', limitedMode: checker.limitedMode };
    res.json(body);
  });

  app.get('/api/check/:address', rateLimit(limiter), async (req, res) => {
    const param = req.params.address;
    const address = typeof param === 'string' ? param.trim() : '';
    if (!isSolanaAddress(address)) {
      sendError(res, 400, 'invalid_address', 'Not a Solana token address (base58, 32-44 characters).');
      return;
    }
    const started = Date.now();
    const check = await checker.check(address);
    const mode = check.limitedMode ? ', limited mode' : '';
    logger.info(`check ${address}: score ${check.score ?? 'unknown'} (${check.band ?? 'unrated'}), ${Date.now() - started} ms${mode}`);
    res.json(check);
  });

  app.use((_req, res) => {
    sendError(res, 404, 'not_found', 'No such route.');
  });

  const onError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error instanceof InvalidAddressError) {
      sendError(res, 400, 'invalid_address', 'Not a Solana token address (base58, 32-44 characters).');
      return;
    }
    if (error instanceof NotATokenError) {
      logger.info(`check ${error.address}: not a token mint (${error.kind})`);
      sendError(res, 422, 'not_a_token', 'This address holds no token mint; send the mint address of a token.');
      return;
    }
    const status = httpStatusOf(error);
    if (status !== null && status >= 400 && status < 500) {
      sendError(res, status, 'bad_request', 'The request could not be read.');
      return;
    }
    // Core keeps keys and the RPC URL out of its error messages; the client gets no details at all.
    logger.error(`Unexpected failure: ${describe(error)}`);
    sendError(res, 500, 'internal_error', 'The check failed on the server.');
  };
  app.use(onError);

  return app;
}

/** The HTTP status Express and its parsers attach to client errors (e.g. a malformed URL). */
function httpStatusOf(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
  const value = typeof status === 'number' ? status : statusCode;
  return typeof value === 'number' ? value : null;
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`;
  return String(error);
}
