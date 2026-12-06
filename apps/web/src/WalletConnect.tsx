/**
 * "Connect wallet": the Solana wallets this browser has (Wallet Standard wallets such as Phantom,
 * Solflare and Jupiter; on Android also the Solana Mobile wallet adapter) and, once one connects, its
 * address for the scan. Read only: it takes the wallet's public address and nothing else, and never
 * asks a wallet to sign or send anything (test/read-only.test.ts keeps it so). The page loads this
 * file only after "Connect wallet" is pressed, so a visit that never connects never downloads it.
 */
import { WalletReadyState, type Adapter, type WalletName } from '@solana/wallet-adapter-base';
import { WalletProvider, useWallet } from '@solana/wallet-adapter-react';
import type { ReportLanguage } from '@token-guard/core/browser';
import { useEffect, useRef, useState } from 'react';
import { UI_TEXT } from './i18n';
import { shortAddress } from './share';

/** Where the adapter keeps the name of the wallet last chosen; it never connects by itself. */
export const WALLET_STORAGE_KEY = 'token-guard.wallet';

/** Wallet Standard wallets are found on their own: no adapter is listed by hand. Stable, as the provider memoizes on it. */
const NO_EXTRA_ADAPTERS: Adapter[] = [];

export interface WalletConnectProps {
  language: ReportLanguage;
  /** Called once a connection gives an address (base58): the page scans it. */
  onAddress: (address: string) => void;
  onClose: () => void;
}

export default function WalletConnect({ language, onAddress, onClose }: WalletConnectProps) {
  const [failed, setFailed] = useState(false);
  return (
    <WalletProvider
      wallets={NO_EXTRA_ADAPTERS}
      autoConnect={false}
      localStorageKey={WALLET_STORAGE_KEY}
      onError={() => setFailed(true)}
    >
      <WalletPicker language={language} onAddress={onAddress} onClose={onClose} failed={failed} onFailed={setFailed} />
    </WalletProvider>
  );
}

/** Wallets that can connect now: installed in this browser, or loadable without an install. */
export function isUsable(readyState: WalletReadyState): boolean {
  return readyState === WalletReadyState.Installed || readyState === WalletReadyState.Loadable;
}

interface WalletPickerProps extends WalletConnectProps {
  failed: boolean;
  onFailed: (failed: boolean) => void;
}

function WalletPicker({ language, onAddress, onClose, failed, onFailed }: WalletPickerProps) {
  const text = UI_TEXT[language];
  const { wallets, wallet, publicKey, connecting, connected, select, connect, disconnect } = useWallet();
  const usable = wallets.filter(({ readyState }) => isUsable(readyState));
  const address = connected ? (publicKey?.toBase58() ?? null) : null;
  // `select` takes effect on the next render: the connection starts once the chosen wallet is in place.
  const connectChosen = useRef(false);
  const sent = useRef<string | null>(null);

  useEffect(() => {
    if (!connectChosen.current || wallet === null || connected || connecting) return;
    connectChosen.current = false;
    connect().catch(() => onFailed(true));
  }, [wallet, connected, connecting, connect, onFailed]);

  // Each connection hands its address on once.
  useEffect(() => {
    if (address === null) {
      sent.current = null;
      return;
    }
    if (sent.current === address) return;
    sent.current = address;
    onAddress(address);
  }, [address, onAddress]);

  function choose(name: WalletName) {
    onFailed(false);
    // Chosen on an earlier visit: it is already in place, so `select` would change nothing.
    if (wallet?.adapter.name === name) {
      connect().catch(() => onFailed(true));
      return;
    }
    connectChosen.current = true;
    select(name);
  }

  if (address !== null && wallet !== null) {
    return (
      <div className="wallets">
        <p className="wallets-connected">{text.connectedAs(wallet.adapter.name, shortAddress(address))}</p>
        <button type="button" className="text-button" onClick={() => void disconnect().catch(() => undefined)}>
          {text.disconnect}
        </button>
      </div>
    );
  }

  return (
    <div className="wallets" role="group" aria-label={text.walletsLabel}>
      {usable.length === 0 ? (
        <p className="wallets-none">{text.noWallets}</p>
      ) : (
        <ul className="chips">
          {usable.map(({ adapter }) => (
            <li key={adapter.name}>
              <button type="button" className="chip" disabled={connecting} onClick={() => choose(adapter.name)}>
                {adapter.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="wallets-status" role="status">
        {connecting && wallet !== null ? text.connecting(wallet.adapter.name) : ''}
      </p>
      {failed && (
        <p className="field-error" role="alert">
          {text.connectFailed}
        </p>
      )}
      <button type="button" className="text-button" onClick={onClose}>
        {text.closeWallets}
      </button>
    </div>
  );
}
