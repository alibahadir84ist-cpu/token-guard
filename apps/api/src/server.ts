import {
  createClientFromEnv,
  createSolanaRpcFromEnv,
  keylessReason,
  loadRootEnv,
  rateLimitFromEnv,
} from '@token-guard/core';
import { createApp, tokenChecker } from './app';
import { apiSettingsFromEnv } from './settings';

loadRootEnv(import.meta.dirname);

// Never log env values: the CoinGecko key and the Solana RPC URL (which can hold a provider key)
// live in process.env. Only modes and numbers are printed.
const client = createClientFromEnv();
const solanaRpc = createSolanaRpcFromEnv();
const { port, checksPerMinute } = apiSettingsFromEnv();
const rateSource = rateLimitFromEnv() === undefined ? 'default' : 'from COINGECKO_RATE_LIMIT_PER_MIN';

createApp({ checker: tokenChecker(client, solanaRpc), checksPerMinute }).listen(port, (error) => {
  if (error) throw error;
  console.log(`Token Guard API listening on http://localhost:${port}`);
  console.log(`Rate limit: ${checksPerMinute} checks per minute per client IP.`);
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
    console.warn('Note: SOLANA_RPC_URL is not set; an authority that CoinGecko leaves empty stays unknown.');
  }
});
