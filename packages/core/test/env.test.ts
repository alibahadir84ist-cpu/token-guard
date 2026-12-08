import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createClientFromEnv,
  createSolanaRpcFromEnv,
  findRepoRoot,
  keylessReason,
  limitedModeForced,
  loadRootEnv,
  rateLimitFromEnv,
  solanaRpcRpsFromEnv,
} from '../src/env';
import { KEYLESS_RATE_LIMIT_PER_MINUTE } from '../src/coingecko/client';
import { RISK_CONFIG } from '../src/risk/config';
import { SolanaRpcClient } from '../src/solana/rpc';

const tempDirs: string[] = [];

function makeWorkspace(withEnv: boolean): { root: string; pkgDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'token-guard-env-'));
  tempDirs.push(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ workspaces: ['packages/*'] }));
  const pkgDir = join(root, 'packages', 'core');
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: '@x/core' }));
  if (withEnv) writeFileSync(join(root, '.env'), 'TOKEN_GUARD_TEST_VAR=from-root-env\n');
  return { root, pkgDir };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.TOKEN_GUARD_TEST_VAR;
});

describe('env loading', () => {
  it('finds the workspace root from a package directory', () => {
    const { root, pkgDir } = makeWorkspace(false);
    expect(findRepoRoot(pkgDir)).toBe(root);
  });

  it('loads .env from the repo root, not the package directory', () => {
    const { root, pkgDir } = makeWorkspace(true);
    expect(loadRootEnv(pkgDir)).toBe(join(root, '.env'));
    expect(process.env.TOKEN_GUARD_TEST_VAR).toBe('from-root-env');
  });

  it('returns undefined when there is no .env', () => {
    const { pkgDir } = makeWorkspace(false);
    expect(loadRootEnv(pkgDir)).toBeUndefined();
  });

  it('builds a keyless client when the key is empty and a pro client when it is set', () => {
    expect(createClientFromEnv({ COINGECKO_API_KEY: '' }).mode).toBe('keyless');
    expect(createClientFromEnv({ COINGECKO_API_KEY: 'CG-test-not-a-real-key' }).mode).toBe('pro');
  });
});

describe('CoinGecko request budget and limited mode from env', () => {
  const KEY = { COINGECKO_API_KEY: 'CG-test-not-a-real-key-0000' };

  it('takes the request budget from the config for the client mode when the env does not set one', () => {
    expect(createClientFromEnv(KEY).rateLimitPerMinute).toBe(RISK_CONFIG.coingecko.rateLimitPerMinute.pro);
    expect(createClientFromEnv(KEY).rateLimitPerMinute).toBe(400);
    // Keyless: the config's 30, capped to the measured public pace.
    expect(createClientFromEnv({}).rateLimitPerMinute).toBe(KEYLESS_RATE_LIMIT_PER_MINUTE);
  });

  it('lets COINGECKO_RATE_LIMIT_PER_MIN set the budget, and ignores a value that is not a whole number of at least 1', () => {
    expect(createClientFromEnv({ ...KEY, COINGECKO_RATE_LIMIT_PER_MIN: ' 120 ' }).rateLimitPerMinute).toBe(120);
    for (const value of ['', '  ', 'abc', '0', '-5', '2.5']) {
      expect(rateLimitFromEnv({ COINGECKO_RATE_LIMIT_PER_MIN: value }), value).toBeUndefined();
      expect(createClientFromEnv({ ...KEY, COINGECKO_RATE_LIMIT_PER_MIN: value }).rateLimitPerMinute, value).toBe(400);
    }
    // Even a set budget cannot raise the keyless pace.
    expect(createClientFromEnv({ COINGECKO_RATE_LIMIT_PER_MIN: '120' }).rateLimitPerMinute).toBe(KEYLESS_RATE_LIMIT_PER_MINUTE);
  });

  it('runs keyless when FORCE_LIMITED_MODE is set, even with a key, and says why', () => {
    for (const value of ['1', 'true', 'TRUE', ' yes ']) {
      const env = { ...KEY, FORCE_LIMITED_MODE: value };
      expect(limitedModeForced(env), value).toBe(true);
      expect(createClientFromEnv(env).mode, value).toBe('keyless');
      expect(keylessReason(env)).toBe('FORCE_LIMITED_MODE is set');
    }
    for (const value of ['', '0', 'false', 'no']) {
      expect(createClientFromEnv({ ...KEY, FORCE_LIMITED_MODE: value }).mode, value).toBe('pro');
    }
    expect(keylessReason({})).toBe('COINGECKO_API_KEY is not set');
  });
});

describe('Solana RPC from env', () => {
  it('builds no RPC client when SOLANA_RPC_URL is empty or missing', () => {
    expect(createSolanaRpcFromEnv({})).toBeNull();
    expect(createSolanaRpcFromEnv({ SOLANA_RPC_URL: '   ' })).toBeNull();
  });

  it('builds an RPC client from an http(s) URL', () => {
    const rpc = createSolanaRpcFromEnv({ SOLANA_RPC_URL: 'https://rpc.example.invalid/?api-key=test-not-a-real-key' });
    expect(rpc).toBeInstanceOf(SolanaRpcClient);
    // The URL lives in a private field: it does not show up when the client is serialized.
    expect(JSON.stringify(rpc)).not.toContain('test-not-a-real-key');
  });

  it('takes its request budget from SOLANA_RPC_RPS, or the config when it is not a whole number of at least 1', () => {
    const url = 'https://rpc.example.invalid/?api-key=test-not-a-real-key';
    expect(createSolanaRpcFromEnv({ SOLANA_RPC_URL: url, SOLANA_RPC_RPS: '5' })?.requestsPerSecond).toBe(5);
    for (const value of [undefined, '', '0', '-2', '2.5', 'fast']) {
      expect(solanaRpcRpsFromEnv({ SOLANA_RPC_RPS: value })).toBeUndefined();
      expect(createSolanaRpcFromEnv({ SOLANA_RPC_URL: url, SOLANA_RPC_RPS: value })?.requestsPerSecond).toBe(
        RISK_CONFIG.solanaRpc.requestsPerSecond,
      );
    }
  });

  it('refuses a malformed URL without quoting it', () => {
    const run = () => createSolanaRpcFromEnv({ SOLANA_RPC_URL: 'not-a-url?api-key=test-not-a-real-key' });
    expect(run).toThrow('SOLANA_RPC_URL must be an http(s) URL.');
    try {
      run();
    } catch (error) {
      expect(String(error)).not.toContain('test-not-a-real-key');
    }
  });
});
