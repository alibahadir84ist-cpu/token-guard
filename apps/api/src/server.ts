import { KEYLESS_RATE_LIMIT_PER_MINUTE, loadRootEnv } from '@token-guard/core';
import { createApp } from './app';

loadRootEnv(import.meta.dirname);

const port = Number(process.env.API_PORT) || 8787;

createApp().listen(port, () => {
  // Never log env values here: the CoinGecko key lives in process.env.
  console.log(`Token Guard API listening on http://localhost:${port}`);
  if (!process.env.COINGECKO_API_KEY?.trim()) {
    // Limited mode must never kick in silently.
    console.warn(
      '!! LIMITED MODE: COINGECKO_API_KEY is not set. Using the keyless public API (dev only); ' +
        'top holders and token trades are unavailable, and requests are paced to ' +
        `${KEYLESS_RATE_LIMIT_PER_MINUTE}/min (public per-IP limit).`,
    );
  }
});
