import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createClientFromEnv, findRepoRoot, loadRootEnv } from '../src/env';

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
