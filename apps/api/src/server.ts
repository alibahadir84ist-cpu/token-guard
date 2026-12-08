import {
  createClientFromEnv,
  createSolanaRpcFromEnv,
  keylessReason,
  loadRootEnv,
  rateLimitFromEnv,
} from '@token-guard/core';
import { createApp, tokenChecker } from './app';
import { walletScanner } from './scan';
import { apiSettingsFromEnv } from './settings';

loadRootEnv(import.meta.dirname);

// Never log env values: the CoinGecko key and the Solana RPC URL (which can hold a provider key)
// live in process.env. Only modes and numbers are printed.
const client = createClientFromEnv();
const solanaRpc = createSolanaRpcFromEnv();
const { port, checksPerMinute, scansPerMinute } = apiSettingsFromEnv();
const rateSource = rateLimitFromEnv() === undefined ? 'default' : 'from COINGECKO_RATE_LIMIT_PER_MIN';

// One CoinGecko client for checks and scans: one request budget for the whole server.
const app = createApp({
  checker: tokenChecker(client, solanaRpc),
  scanner: solanaRpc ? walletScanner(client, solanaRpc) : null,
  checksPerMinute,
  scansPerMinute,
});
app.listen(port, (error) => {
  if (error) throw error;
  console.log(`Token Guard API listening on http://localhost:${port}`);
  const checks = `${checksPerMinute} ${checksPerMinute === 1 ? 'check' : 'checks'}`;
  const scans = `${scansPerMinute} wallet ${scansPerMinute === 1 ? 'scan' : 'scans'}`;
  console.log(`Rate limit: ${checks} and ${scans} per minute per client IP.`);
  if (client.mode === 'keyless') {
    // Limited mode must never kick in silently.
    console.warn(
      `!! LIMITED MODE: ${keylessReason()}. Using the keyless public API (dev only); ` +
        'top holders and token trades are unavailable, and requests are paced to ' +
        `${client.rateLimitPerMinute}/min (public per-IP limit), so a check takes minutes.`,
    );
  } else {
    console.log(`CoinGecko: paid API, up to ${client.rateLimitPerMinute} calls per minute (${rateSource}).`);
  }
  if (!solanaRpc) {
    console.warn(
      'Note: SOLANA_RPC_URL is not set; the token extensions stay unknown, and so does an authority that CoinGecko leaves empty; ' +
        'wallet scans are unavailable.',
    );
  }
});
