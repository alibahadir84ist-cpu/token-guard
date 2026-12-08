import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CoinGeckoClient } from './coingecko/client';
import { SolanaRpcClient } from './solana/rpc';

/** Walks up from `startDir` to the npm workspace root (the package.json that declares "workspaces"). */
export function findRepoRoot(startDir: string): string | undefined {
  let dir = resolve(startDir);
  for (;;) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      try {
        const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as { workspaces?: unknown };
        if (pkg.workspaces !== undefined) return dir;
      } catch {
        // Malformed package.json: keep walking up.
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/**
 * Loads `<repo root>/.env` into process.env when it exists. Values are never printed.
 * Returns the loaded file path, or undefined if there was nothing to load.
 */
export function loadRootEnv(startDir: string): string | undefined {
  const root = findRepoRoot(startDir);
  if (!root) return undefined;
  const envPath = join(root, '.env');
  if (!existsSync(envPath)) return undefined;
  process.loadEnvFile(envPath);
  return envPath;
}

/**
 * FORCE_LIMITED_MODE=1 (or true, yes) runs the keyless client even when a key is set, so limited mode
 * can be tried without touching .env.
 */
export function limitedModeForced(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(?:1|true|yes)$/i.test(env.FORCE_LIMITED_MODE?.trim() ?? '');
}

/**
 * COINGECKO_RATE_LIMIT_PER_MIN when it holds a whole number of at least 1. Otherwise undefined, and
 * the risk config's default for the client mode applies.
 */
export function rateLimitFromEnv(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const value = env.COINGECKO_RATE_LIMIT_PER_MIN?.trim();
  const rate = value ? Number(value) : Number.NaN;
  return Number.isInteger(rate) && rate >= 1 ? rate : undefined;
}

/**
 * Builds the CoinGecko client from COINGECKO_API_KEY (left out when FORCE_LIMITED_MODE is set). The
 * request budget is COINGECKO_RATE_LIMIT_PER_MIN when set, otherwise the config default for the mode.
 */
export function createClientFromEnv(env: NodeJS.ProcessEnv = process.env): CoinGeckoClient {
  return new CoinGeckoClient({
    apiKey: limitedModeForced(env) ? undefined : env.COINGECKO_API_KEY,
    rateLimitPerMinute: rateLimitFromEnv(env),
  });
}

/** Why the client runs keyless, for startup warnings: it names a variable, never a value. */
export function keylessReason(env: NodeJS.ProcessEnv = process.env): string {
  return limitedModeForced(env) ? 'FORCE_LIMITED_MODE is set' : 'COINGECKO_API_KEY is not set';
}

/**
 * SOLANA_RPC_RPS when it holds a whole number of at least 1. Otherwise undefined, and the risk
 * config's `solanaRpc.requestsPerSecond` applies.
 */
export function solanaRpcRpsFromEnv(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const value = env.SOLANA_RPC_RPS?.trim();
  const rate = value ? Number(value) : Number.NaN;
  return Number.isInteger(rate) && rate >= 1 ? rate : undefined;
}

/**
 * Builds the Solana RPC client from SOLANA_RPC_URL, or null when it is not set, with the request
 * budget from SOLANA_RPC_RPS or the config. The URL can hold a provider key, so it is never printed,
 * not even when it is malformed.
 */
export function createSolanaRpcFromEnv(env: NodeJS.ProcessEnv = process.env): SolanaRpcClient | null {
  const url = env.SOLANA_RPC_URL?.trim();
  if (!url) return null;
  try {
    return new SolanaRpcClient({ url, requestsPerSecond: solanaRpcRpsFromEnv(env) });
  } catch {
    throw new TypeError('SOLANA_RPC_URL must be an http(s) URL.');
  }
}
