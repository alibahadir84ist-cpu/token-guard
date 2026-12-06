import {
  InvalidAddressError,
  NotATokenError,
  NotAWalletError,
  RISK_CONFIG,
  WalletReadError,
  checkToken,
  isSolanaAddress,
  type CoinGeckoClient,
  type HealthBody,
  type SolanaRpcClient,
  type TokenCheck,
} from '@token-guard/core';
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from 'express';
import { CheckQueue } from './check-queue';
import { sendError } from './errors';
import { FixedWindowLimiter, rateLimit } from './rate-limit';
import { shortWallet, streamScan, type WalletScanner } from './scan';
import { DEFAULT_CHECKS_PER_MINUTE, DEFAULT_SCANS_PER_MINUTE } from './settings';

const MS_PER_SECOND = 1_000;
/** A scan request is one address in JSON; anything much larger is not one. */
const SCAN_BODY_LIMIT = '1kb';
const INVALID_ADDRESS_MESSAGE = 'Not a Solana address (base58, 32-44 characters).';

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
  /** Reads wallets for POST /api/scan; null when the server has no Solana RPC (scans answer 503). */
  scanner?: WalletScanner | null;
  /** Checks one client IP may start per minute. */
  checksPerMinute?: number;
  /** Wallet scans one client IP may start per minute; counted apart from the checks. */
  scansPerMinute?: number;
  /** The scan stream's keep-alive interval, for tests. */
  heartbeatMs?: number;
  /** Clock of the rate limiter, for tests. */
  now?: () => number;
  logger?: Logger;
}

/** Builds the HTTP app. Kept apart from server.ts so tests can mount it on an ephemeral port. */
export function createApp(options: AppOptions): Express {
  const { checker, scanner = null, logger = console } = options;
  const clock = options.now ? { now: options.now } : {};
  const limiter = new FixedWindowLimiter({ limit: options.checksPerMinute ?? DEFAULT_CHECKS_PER_MINUTE, ...clock });
  const scanLimiter = new FixedWindowLimiter({ limit: options.scansPerMinute ?? DEFAULT_SCANS_PER_MINUTE, ...clock });
  // One line for every scan's token checks, so scans share the CoinGecko budget fairly.
  const mode = checker.limitedMode ? 'keyless' : 'pro';
  const queue = new CheckQueue({
    concurrency: RISK_CONFIG.walletScan.concurrentChecks[mode],
    ttlMs: RISK_CONFIG.walletScan.checkCacheTtlSeconds * MS_PER_SECOND,
    check: (address) => checker.check(address),
    ...clock,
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
      sendError(res, 400, 'invalid_address', INVALID_ADDRESS_MESSAGE);
      return;
    }
    const started = Date.now();
    const check = await checker.check(address);
    const mode = check.limitedMode ? ', limited mode' : '';
    logger.info(`check ${address}: score ${check.score ?? 'unknown'} (${check.band ?? 'unrated'}), ${Date.now() - started} ms${mode}`);
    res.json(check);
  });

  // A scan: the address is checked before the scan limit counts it, so a typo costs no scan.
  const scanAddress: RequestHandler = (req, res, next) => {
    const body: unknown = req.body;
    const value = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).address : undefined;
    const address = typeof value === 'string' ? value.trim() : '';
    if (!isSolanaAddress(address)) {
      sendError(res, 400, 'invalid_address', INVALID_ADDRESS_MESSAGE);
      return;
    }
    if (scanner === null) {
      sendError(res, 503, 'scan_unavailable', 'This server has no Solana RPC (SOLANA_RPC_URL), so it cannot read a wallet.');
      return;
    }
    res.locals.address = address;
    next();
  };
  app.post('/api/scan', express.json({ limit: SCAN_BODY_LIMIT }), scanAddress, rateLimit(scanLimiter), async (_req, res) => {
    const address = String(res.locals.address);
    if (scanner === null) return;
    const plan = await scanner.plan(address);
    await streamScan(res, plan, {
      queue,
      limitedMode: checker.limitedMode,
      logger,
      ...(options.heartbeatMs !== undefined ? { heartbeatMs: options.heartbeatMs } : {}),
    });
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
      sendError(res, 400, 'invalid_address', INVALID_ADDRESS_MESSAGE);
      return;
    }
    if (error instanceof NotATokenError) {
      // Logged short, as in the scan lines: an address that holds no mint may be someone's wallet,
      // and a wallet that never held SOL has no account at all, like a mistyped address.
      logger.info(`check ${shortWallet(error.address)}: not a token mint (${error.kind})`);
      sendError(res, 422, 'not_a_token', 'This address holds no token mint; send the mint address of a token.', {
        ...(error.kind === 'wallet' ? { looksLikeWallet: true } : {}),
      });
      return;
    }
    if (error instanceof NotAWalletError) {
      logger.info(`scan ${error.address}: a token mint, not a wallet`);
      sendError(res, 422, 'not_a_wallet', 'This address is a token mint; send a wallet address to scan.');
      return;
    }
    if (error instanceof WalletReadError) {
      // The message comes from the Solana RPC client, which never quotes its URL.
      logger.error(`scan: the wallet's token accounts could not be read (${error.kind}): ${error.message}`);
      sendError(res, 502, 'wallet_unreadable', "Solana RPC did not give the wallet's token accounts; try again later.");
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
