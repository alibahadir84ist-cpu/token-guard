import { WalletReadyState } from '@solana/wallet-adapter-base';
import { describe, expect, it } from 'vitest';
import { WALLET_STORAGE_KEY, isUsable } from '../src/WalletConnect';

/** Every source file of the web app, as text. */
const SOURCES = import.meta.glob<string>('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });

describe('connecting a wallet is read only', () => {
  it('finds the source files', () => {
    expect(Object.keys(SOURCES)).toContain('../src/WalletConnect.tsx');
    expect(Object.keys(SOURCES).length).toBeGreaterThan(5);
  });

  it('never asks a wallet to sign or send anything', () => {
    for (const [file, source] of Object.entries(SOURCES)) {
      expect(source, file).not.toMatch(/\b(signTransaction|signAllTransactions|signMessage|signIn|sendTransaction)\b/);
    }
  });

  it('takes nothing from the wallet but its public address', () => {
    const source = SOURCES['../src/WalletConnect.tsx'] ?? '';
    const fromHook = /const \{([^}]+)\} = useWallet\(\);/.exec(source)?.[1];
    expect(fromHook?.split(',').map((name) => name.trim())).toEqual([
      'wallets',
      'wallet',
      'publicKey',
      'connecting',
      'connected',
      'select',
      'connect',
      'disconnect',
    ]);
    expect(source).toContain('autoConnect={false}');
  });

  it('loads the wallet code only when the reader asks to connect', () => {
    for (const [file, source] of Object.entries(SOURCES)) {
      if (file === '../src/WalletConnect.tsx') continue;
      expect(source, file).not.toMatch(/from ['"]@solana\//);
      expect(source, file).not.toMatch(/^import .* from ['"]\.\/WalletConnect['"]/m);
    }
    expect(SOURCES['../src/App.tsx']).toContain("lazy(() => import('./WalletConnect'))");
  });

  it('lists only the wallets that can connect now', () => {
    expect(isUsable(WalletReadyState.Installed)).toBe(true);
    expect(isUsable(WalletReadyState.Loadable)).toBe(true);
    expect(isUsable(WalletReadyState.NotDetected)).toBe(false);
    expect(isUsable(WalletReadyState.Unsupported)).toBe(false);
    expect(WALLET_STORAGE_KEY).toBe('token-guard.wallet');
  });
});
