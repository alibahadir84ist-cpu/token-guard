import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as browser from '../src/browser';

const SRC = resolve(import.meta.dirname, '../src');

/**
 * Module specifiers a source file still imports at runtime. `import type` and `export type`
 * statements are erased (verbatimModuleSyntax keeps type-only imports explicit), so they are skipped.
 */
function runtimeSpecifiers(source: string): string[] {
  const statement = /^(?:import|export)\s+(?!type\s)(?:[^;'"]*?\sfrom\s+)?'([^']+)'/gm;
  return [...source.matchAll(statement)].map((match) => match[1] ?? '');
}

function resolveModule(fromDir: string, specifier: string): string {
  const base = join(fromDir, specifier);
  const file = [`${base}.ts`, join(base, 'index.ts')].find((candidate) => existsSync(candidate));
  if (!file) throw new Error(`Cannot resolve ${specifier} from ${fromDir}`);
  return file;
}

/** Every source file the entry loads at runtime (paths relative to src/), and every package it imports. */
function runtimeGraph(entry: string): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    for (const specifier of runtimeSpecifiers(readFileSync(file, 'utf8'))) {
      if (specifier.startsWith('.')) queue.push(resolveModule(dirname(file), specifier));
      else packages.add(specifier);
    }
  }
  return {
    files: [...files].map((file) => relative(SRC, file).replaceAll('\\', '/')).sort(),
    packages: [...packages].sort(),
  };
}

describe('browser entry (@token-guard/core/browser)', () => {
  const graph = runtimeGraph(join(SRC, 'browser.ts'));

  it('is the package export the web app imports', () => {
    const manifest = JSON.parse(readFileSync(resolve(SRC, '../package.json'), 'utf8')) as {
      exports: Record<string, string>;
    };
    expect(manifest.exports['./browser']).toBe('./src/browser.ts');
  });

  it('loads no Node module and no package at runtime', () => {
    expect(graph.files).toContain('report/report.ts');
    expect(graph.packages).toEqual([]);
  });

  it('never loads env.ts, the CoinGecko or Solana RPC client, or the snapshot fetcher', () => {
    for (const file of ['env.ts', 'index.ts', 'check.ts', 'coingecko/client.ts', 'coingecko/snapshot.ts', 'solana/rpc.ts']) {
      expect(graph.files).not.toContain(file);
    }
  });

  it('exports what the web app needs and nothing that reaches CoinGecko or reads keys', () => {
    const names = Object.keys(browser);
    expect(names).toEqual(
      expect.arrayContaining(['COINGECKO_ATTRIBUTION', 'DISCLAIMER_TEXT', 'isApiErrorCode', 'isSolanaAddress', 'toTokenCheck']),
    );
    for (const name of [
      'CoinGeckoClient',
      'SolanaRpcClient',
      'checkToken',
      'fetchRawTokenSnapshot',
      'loadRootEnv',
      'createClientFromEnv',
      'createSolanaRpcFromEnv',
    ]) {
      expect(names).not.toContain(name);
    }
  });
});
