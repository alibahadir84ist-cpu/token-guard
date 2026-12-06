import {
  NotATokenError,
  planWalletScan,
  type CoinGeckoClient,
  type ScanEvent,
  type ScanFailureCode,
  type SolanaRpcClient,
  type WalletScanPlan,
} from '@token-guard/core';
import type { Response } from 'express';
import { CheckDroppedError, type CheckQueue } from './check-queue';

/** A comment line this often keeps proxies from closing a quiet stream. */
export const HEARTBEAT_MS = 15_000;

/** Reads a wallet and picks the tokens a scan checks. Built by walletScanner(); tests may pass their own. */
export interface WalletScanner {
  plan(address: string): Promise<WalletScanPlan>;
}

/**
 * The scanner the server uses: Solana RPC for the wallet's token accounts and CoinGecko (the same
 * client as the token checks, so one request budget) for the prices that rank them.
 */
export function walletScanner(client: CoinGeckoClient, solanaRpc: SolanaRpcClient): WalletScanner {
  return { plan: (address) => planWalletScan(client, solanaRpc, address) };
}

export interface ScanLogger {
  info(message: string): void;
  error(message: string): void;
}

export interface StreamScanOptions {
  queue: CheckQueue;
  limitedMode: boolean;
  logger: ScanLogger;
  heartbeatMs?: number;
}

/** "7xKX…9fGh": a wallet says more about a person than a token does, so logs only show it short. */
export function shortWallet(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/**
 * Answers with a text/event-stream: `start`, then a `result` or `failure` for each token as its
 * check ends (from the shared queue), then `done`. When the client goes away, its tokens still
 * waiting in the queue are dropped. Never throws: once the stream has started, a failure can only be
 * told inside it.
 */
export async function streamScan(res: Response, plan: WalletScanPlan, options: StreamScanOptions): Promise<void> {
  const { queue, limitedMode, logger } = options;
  const started = Date.now();
  const controller = new AbortController();
  // `res` closes when the client goes away; `req` would close as soon as the body was read.
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no',
    Connection: 'keep-alive',
  });
  res.flushHeaders();
  const send = (event: ScanEvent) => {
    if (!controller.signal.aborted) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  };
  const heartbeat = setInterval(() => {
    if (!controller.signal.aborted) res.write(': still checking\n\n');
  }, options.heartbeatMs ?? HEARTBEAT_MS);

  let checked = 0;
  let failed = 0;
  try {
    send({
      type: 'start',
      wallet: plan.wallet,
      found: plan.found,
      skipped: plan.skipped,
      selection: plan.selection,
      limitedMode,
      tokens: plan.tokens.map(({ mint }) => ({ mint })),
    });
    await Promise.all(
      plan.tokens.map(async ({ mint }) => {
        try {
          const check = await queue.run(mint, controller.signal);
          checked += 1;
          send({ type: 'result', mint, check });
        } catch (error) {
          if (error instanceof CheckDroppedError) return;
          failed += 1;
          const code: ScanFailureCode = error instanceof NotATokenError ? 'not_a_token' : 'internal_error';
          if (code === 'internal_error') logger.error(`scan ${shortWallet(plan.wallet)}: check of ${mint} failed: ${describe(error)}`);
          send({ type: 'failure', mint, code });
        }
      }),
    );
    send({ type: 'done', checked, failed });
  } finally {
    clearInterval(heartbeat);
    const ending = controller.signal.aborted ? ', closed by the client' : '';
    logger.info(
      `scan ${shortWallet(plan.wallet)}: ${plan.found} tokens, ${plan.tokens.length} checked ` +
        `(${checked} done, ${failed} failed), ${plan.skipped} left out, ${Date.now() - started} ms${ending}`,
    );
    if (!res.writableEnded) res.end();
  }
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`;
  return String(error);
}
