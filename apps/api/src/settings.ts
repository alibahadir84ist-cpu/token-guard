import { RISK_CONFIG } from '@token-guard/core';

export const DEFAULT_API_PORT = 8787;
/** Checks one client IP may start per minute. A pro check makes up to 27 CoinGecko calls. */
export const DEFAULT_CHECKS_PER_MINUTE = 10;
/** Wallet scans one client IP may start per minute (config.ts, `walletScan.scansPerMinute`). */
export const DEFAULT_SCANS_PER_MINUTE = RISK_CONFIG.walletScan.scansPerMinute;
/**
 * Proxies in front of the server whose X-Forwarded-For entry Express trusts, when TRUST_PROXY_HOPS is
 * not set: one in production. Render needs 3 (Cloudflare and its internal proxy, measured with
 * DEBUG_IP), which render.yaml sets. In development there is none: trusting the header there would let
 * any client pick its own IP for the rate limits.
 */
export const DEFAULT_TRUST_PROXY_HOPS = { production: 1, development: 0 } as const;

export interface ApiSettings {
  port: number;
  checksPerMinute: number;
  scansPerMinute: number;
  /** Express `trust proxy` hop count; 0 trusts no proxy (the socket address is the client IP). */
  trustProxyHops: number;
  /** DEBUG_IP=1: the temporary GET /api/debug/ip route exists, to measure the proxy chain on a host. */
  debugIp: boolean;
}

/**
 * Reads PORT (set by the host, e.g. Render; it wins over API_PORT), API_PORT, API_RATE_LIMIT_PER_MIN,
 * API_SCAN_RATE_LIMIT_PER_MIN, TRUST_PROXY_HOPS and DEBUG_IP (1, true or yes). A value that is not a whole number in range falls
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
    debugIp: /^(?:1|true|yes)$/i.test(env.DEBUG_IP?.trim() ?? ''),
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
