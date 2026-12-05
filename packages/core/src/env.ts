import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CoinGeckoClient, DEFAULT_RATE_LIMIT_PER_MINUTE } from './coingecko/client';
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

/** Builds a client from COINGECKO_API_KEY and COINGECKO_RATE_LIMIT_PER_MIN. */
export function createClientFromEnv(env: NodeJS.ProcessEnv = process.env): CoinGeckoClient {
  const rate = Number(env.COINGECKO_RATE_LIMIT_PER_MIN);
  return new CoinGeckoClient({
    apiKey: env.COINGECKO_API_KEY,
    rateLimitPerMinute: Number.isFinite(rate) && rate >= 1 ? rate : DEFAULT_RATE_LIMIT_PER_MINUTE,
  });
}

/**
 * Builds the Solana RPC client from SOLANA_RPC_URL, or null when it is not set. The URL can hold a
 * provider key, so it is never printed, not even when it is malformed.
 */
export function createSolanaRpcFromEnv(env: NodeJS.ProcessEnv = process.env): SolanaRpcClient | null {
  const url = env.SOLANA_RPC_URL?.trim();
  if (!url) return null;
  try {
    return new SolanaRpcClient({ url });
  } catch {
    throw new TypeError('SOLANA_RPC_URL must be an http(s) URL.');
  }
}
