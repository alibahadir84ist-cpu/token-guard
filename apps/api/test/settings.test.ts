import { describe, expect, it } from 'vitest';
import { RISK_CONFIG } from '@token-guard/core';
import {
  DEFAULT_API_PORT,
  DEFAULT_CHECKS_PER_MINUTE,
  DEFAULT_SCANS_PER_MINUTE,
  DEFAULT_TRUST_PROXY_HOPS,
  apiSettingsFromEnv,
} from '../src/settings';

describe('apiSettingsFromEnv', () => {
  it('uses the defaults when nothing is set', () => {
    expect(apiSettingsFromEnv({})).toEqual({
      port: DEFAULT_API_PORT,
      checksPerMinute: DEFAULT_CHECKS_PER_MINUTE,
      scansPerMinute: DEFAULT_SCANS_PER_MINUTE,
      trustProxyHops: 0,
      debugIp: false,
    });
    expect(DEFAULT_API_PORT).toBe(8787);
    // The scan limit's default lives in config.ts with the rest of the scan settings: one a minute.
    expect(DEFAULT_SCANS_PER_MINUTE).toBe(RISK_CONFIG.walletScan.scansPerMinute);
    expect(DEFAULT_SCANS_PER_MINUTE).toBe(1);
  });

  it('reads API_PORT, API_RATE_LIMIT_PER_MIN and API_SCAN_RATE_LIMIT_PER_MIN', () => {
    expect(
      apiSettingsFromEnv({ API_PORT: '9000', API_RATE_LIMIT_PER_MIN: '3', API_SCAN_RATE_LIMIT_PER_MIN: '2' }),
    ).toEqual({ port: 9000, checksPerMinute: 3, scansPerMinute: 2, trustProxyHops: 0, debugIp: false });
  });

  it('takes the port from PORT (set by the host, e.g. Render) ahead of API_PORT', () => {
    expect(apiSettingsFromEnv({ PORT: '10000', API_PORT: '9000' }).port).toBe(10_000);
    expect(apiSettingsFromEnv({ PORT: 'nope', API_PORT: '9000' }).port).toBe(9000);
  });

  it('trusts one proxy hop in production (Render) and none in development, unless TRUST_PROXY_HOPS says otherwise', () => {
    expect(DEFAULT_TRUST_PROXY_HOPS).toEqual({ production: 1, development: 0 });
    expect(apiSettingsFromEnv({}, { production: true }).trustProxyHops).toBe(1);
    expect(apiSettingsFromEnv({}, { production: false }).trustProxyHops).toBe(0);
    expect(apiSettingsFromEnv({ TRUST_PROXY_HOPS: '2' }, { production: true }).trustProxyHops).toBe(2);
    expect(apiSettingsFromEnv({ TRUST_PROXY_HOPS: '0' }, { production: true }).trustProxyHops).toBe(0);
    expect(apiSettingsFromEnv({ TRUST_PROXY_HOPS: '-1' }, { production: true }).trustProxyHops).toBe(1);
  });

  it.each(['0', '-1', '2.5', 'ten', ' '])('falls back to the default for %j', (value) => {
    expect(
      apiSettingsFromEnv({ API_PORT: value, API_RATE_LIMIT_PER_MIN: value, API_SCAN_RATE_LIMIT_PER_MIN: value }),
    ).toEqual({
      port: DEFAULT_API_PORT,
      checksPerMinute: DEFAULT_CHECKS_PER_MINUTE,
      scansPerMinute: DEFAULT_SCANS_PER_MINUTE,
      trustProxyHops: 0,
      debugIp: false,
    });
  });

  it('turns the debug IP route on only for DEBUG_IP=1 (or true, yes)', () => {
    for (const value of ['1', 'true', 'YES', ' 1 ']) expect(apiSettingsFromEnv({ DEBUG_IP: value }).debugIp, value).toBe(true);
    for (const value of [undefined, '', '0', 'no', 'false']) expect(apiSettingsFromEnv({ DEBUG_IP: value }).debugIp, String(value)).toBe(false);
  });
});
