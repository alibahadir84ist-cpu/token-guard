import { describe, expect, it } from 'vitest';
import { DEFAULT_API_PORT, DEFAULT_CHECKS_PER_MINUTE, apiSettingsFromEnv } from '../src/settings';

describe('apiSettingsFromEnv', () => {
  it('uses the defaults when nothing is set', () => {
    expect(apiSettingsFromEnv({})).toEqual({ port: DEFAULT_API_PORT, checksPerMinute: DEFAULT_CHECKS_PER_MINUTE });
    expect(DEFAULT_API_PORT).toBe(8787);
  });

  it('reads API_PORT and API_RATE_LIMIT_PER_MIN', () => {
    expect(apiSettingsFromEnv({ API_PORT: '9000', API_RATE_LIMIT_PER_MIN: '3' })).toEqual({
      port: 9000,
      checksPerMinute: 3,
    });
  });

  it.each(['0', '-1', '2.5', 'ten', ' '])('falls back to the default for %j', (value) => {
    expect(apiSettingsFromEnv({ API_PORT: value, API_RATE_LIMIT_PER_MIN: value })).toEqual({
      port: DEFAULT_API_PORT,
      checksPerMinute: DEFAULT_CHECKS_PER_MINUTE,
    });
  });
});
