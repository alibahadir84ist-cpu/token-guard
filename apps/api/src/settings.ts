import { RISK_CONFIG } from '@token-guard/core';

export const DEFAULT_API_PORT = 8787;
/** Checks one client IP may start per minute. A pro check makes up to 27 CoinGecko calls. */
export const DEFAULT_CHECKS_PER_MINUTE = 10;
/** Wallet scans one client IP may start per minute (config.ts, `walletScan.scansPerMinute`). */
export const DEFAULT_SCANS_PER_MINUTE = RISK_CONFIG.walletScan.scansPerMinute;
/**
 * Proxies in front of the server whose X-Forwarded-For entry Express trusts. In production, Render's
 * load balancer is one. In development there is none: trusting the header there would let any client
 * pick its own IP for the rate limits.
 */
export const DEFAULT_TRUST_PROXY_HOPS = { production: 1, development: 0 } as const;

export interface ApiSettings {
  port: number;
  checksPerMinute: number;
  scansPerMinute: number;
  /** Express `trust proxy` hop count; 0 trusts no proxy (the socket address is the client IP). */
  trustProxyHops: number;
}

/**
 * Reads PORT (set by the host, e.g. Render; it wins over API_PORT), API_PORT, API_RATE_LIMIT_PER_MIN,
 * API_SCAN_RATE_LIMIT_PER_MIN and TRUST_PROXY_HOPS. A value that is not a whole number in range falls
 * back to the default; server.ts prints the values in use at startup.
 */
export function apiSettingsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  { production = false }: { production?: boolean } = {},
): ApiSettings {
  return {
    port: positiveInteger(env.PORT) ?? positiveInteger(env.API_PORT) ?? DEFAULT_API_PORT,
    checksPerMinute: positiveInteger(env.API_RATE_LIMIT_PER_MIN) ?? DEFAULT_CHECKS_PER_MINUTE,
    scansPerMinute: positiveInteger(env.API_SCAN_RATE_LIMIT_PER_MIN) ?? DEFAULT_SCANS_PER_MINUTE,
    trustProxyHops:
      wholeNumber(env.TRUST_PROXY_HOPS) ??
      (production ? DEFAULT_TRUST_PROXY_HOPS.production : DEFAULT_TRUST_PROXY_HOPS.development),
  };
}

function positiveInteger(value: string | undefined): number | null {
  const number = wholeNumber(value);
  return number !== null && number >= 1 ? number : null;
}

function wholeNumber(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : null;
}
