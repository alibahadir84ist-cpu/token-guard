import { describe, expect, it } from 'vitest';
import { RISK_CONFIG } from '@token-guard/core';
import { DEFAULT_API_PORT, DEFAULT_CHECKS_PER_MINUTE, DEFAULT_SCANS_PER_MINUTE, apiSettingsFromEnv } from '../src/settings';

describe('apiSettingsFromEnv', () => {
  it('uses the defaults when nothing is set', () => {
    expect(apiSettingsFromEnv({})).toEqual({
      port: DEFAULT_API_PORT,
      checksPerMinute: DEFAULT_CHECKS_PER_MINUTE,
      scansPerMinute: DEFAULT_SCANS_PER_MINUTE,
    });
    expect(DEFAULT_API_PORT).toBe(8787);
    // The scan limit's default lives in config.ts with the rest of the scan settings: one a minute.
    expect(DEFAULT_SCANS_PER_MINUTE).toBe(RISK_CONFIG.walletScan.scansPerMinute);
    expect(DEFAULT_SCANS_PER_MINUTE).toBe(1);
  });

  it('reads API_PORT, API_RATE_LIMIT_PER_MIN and API_SCAN_RATE_LIMIT_PER_MIN', () => {
    expect(
      apiSettingsFromEnv({ API_PORT: '9000', API_RATE_LIMIT_PER_MIN: '3', API_SCAN_RATE_LIMIT_PER_MIN: '2' }),
    ).toEqual({ port: 9000, checksPerMinute: 3, scansPerMinute: 2 });
  });

  it.each(['0', '-1', '2.5', 'ten', ' '])('falls back to the default for %j', (value) => {
    expect(
      apiSettingsFromEnv({ API_PORT: value, API_RATE_LIMIT_PER_MIN: value, API_SCAN_RATE_LIMIT_PER_MIN: value }),
    ).toEqual({
      port: DEFAULT_API_PORT,
      checksPerMinute: DEFAULT_CHECKS_PER_MINUTE,
      scansPerMinute: DEFAULT_SCANS_PER_MINUTE,
    });
  });
});
