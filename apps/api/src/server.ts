import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createClientFromEnv,
  createSolanaRpcFromEnv,
  keylessReason,
  loadRootEnv,
  rateLimitFromEnv,
  solanaRpcRpsFromEnv,
} from '@token-guard/core';
import { createApp, tokenChecker } from './app';
import { walletScanner } from './scan';
import { apiSettingsFromEnv } from './settings';

/** Defined as true by the production build (vite.server.config.ts); absent under tsx in development. */
declare const __TOKEN_GUARD_PRODUCTION__: boolean | undefined;
const production = typeof __TOKEN_GUARD_PRODUCTION__ !== 'undefined' && __TOKEN_GUARD_PRODUCTION__;

loadRootEnv(import.meta.dirname);

// Never log env values: the CoinGecko key and the Solana RPC URL (which can hold a provider key)
// live in process.env. Only modes and numbers are printed.
const client = createClientFromEnv();
const solanaRpc = createSolanaRpcFromEnv();
const { port, checksPerMinute, scansPerMinute, trustProxyHops, debugIp } = apiSettingsFromEnv(process.env, { production });
const rateSource = rateLimitFromEnv() === undefined ? 'default' : 'from COINGECKO_RATE_LIMIT_PER_MIN';
const rpcRateSource = solanaRpcRpsFromEnv() === undefined ? 'default' : 'from SOLANA_RPC_RPS';

// Production serves the web build from the same address: apps/web/dist, next to this app's folder
// (dist/server.js and src/server.ts are both one level under apps/api).
const webRoot = production ? resolve(import.meta.dirname, '../../web/dist') : null;
if (webRoot !== null && !existsSync(resolve(webRoot, 'index.html'))) {
  console.error('The web build is missing (apps/web/dist/index.html): run "npm run build" first.');
  process.exit(1);
}

// One CoinGecko client for checks and scans: one request budget for the whole server. The same holds
// for the one Solana RPC client.
const app = createApp({
  checker: tokenChecker(client, solanaRpc),
  scanner: solanaRpc ? walletScanner(client, solanaRpc) : null,
  checksPerMinute,
  scansPerMinute,
  trustProxyHops,
  webRoot,
  debugIp,
});
app.listen(port, (error) => {
  if (error) throw error;
  console.log(
    production
      ? `Token Guard listening on port ${port} (production: the web page and the API from the same address).`
      : `Token Guard API listening on http://localhost:${port}`,
  );
  const checks = `${checksPerMinute} ${checksPerMinute === 1 ? 'check' : 'checks'}`;
  const scans = `${scansPerMinute} wallet ${scansPerMinute === 1 ? 'scan' : 'scans'}`;
  const proxies =
    trustProxyHops === 0 ? 'no proxy trusted' : `client IP from X-Forwarded-For, ${trustProxyHops} trusted proxy hop(s)`;
  console.log(`Rate limit: ${checks} and ${scans} per minute per client IP (${proxies}).`);
  if (debugIp) {
    console.warn('!! DEBUG_IP is set: GET /api/debug/ip shows the client IP as the server reads it. Remove DEBUG_IP after the proxy check.');
  }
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
  if (solanaRpc) {
    console.log(`Solana RPC: up to ${solanaRpc.requestsPerSecond} requests per second (${rpcRateSource}).`);
  } else {
    console.warn(
      'Note: SOLANA_RPC_URL is not set; the token extensions stay unknown, and so does an authority that CoinGecko leaves empty; ' +
        'wallet scans are unavailable.',
    );
  }
});
