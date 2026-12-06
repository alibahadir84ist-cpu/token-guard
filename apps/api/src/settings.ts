import { RISK_CONFIG } from '@token-guard/core';

export const DEFAULT_API_PORT = 8787;
/** Checks one client IP may start per minute. A pro check makes up to 27 CoinGecko calls. */
export const DEFAULT_CHECKS_PER_MINUTE = 10;
/** Wallet scans one client IP may start per minute (config.ts, `walletScan.scansPerMinute`). */
export const DEFAULT_SCANS_PER_MINUTE = RISK_CONFIG.walletScan.scansPerMinute;

export interface ApiSettings {
  port: number;
  checksPerMinute: number;
  scansPerMinute: number;
}

/**
 * Reads API_PORT, API_RATE_LIMIT_PER_MIN and API_SCAN_RATE_LIMIT_PER_MIN. A value that is not a
 * positive integer falls back to the default; server.ts prints the values in use at startup.
 */
export function apiSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): ApiSettings {
  return {
    port: positiveInteger(env.API_PORT) ?? DEFAULT_API_PORT,
    checksPerMinute: positiveInteger(env.API_RATE_LIMIT_PER_MIN) ?? DEFAULT_CHECKS_PER_MINUTE,
    scansPerMinute: positiveInteger(env.API_SCAN_RATE_LIMIT_PER_MIN) ?? DEFAULT_SCANS_PER_MINUTE,
  };
}

function positiveInteger(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 ? number : null;
}
