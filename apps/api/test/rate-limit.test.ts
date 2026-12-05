import { describe, expect, it } from 'vitest';
import { FixedWindowLimiter, RATE_WINDOW_MS } from '../src/rate-limit';

describe('FixedWindowLimiter', () => {
  it('allows `limit` hits per window for each key, counted apart', () => {
    const limiter = new FixedWindowLimiter({ limit: 2, now: () => 0 });
    expect(limiter.hit('a').allowed).toBe(true);
    expect(limiter.hit('a').allowed).toBe(true);
    expect(limiter.hit('a').allowed).toBe(false);
    expect(limiter.hit('b').allowed).toBe(true);
  });

  it('says how long until the window starts over, and starts it over then', () => {
    let now = 0;
    const limiter = new FixedWindowLimiter({ limit: 1, now: () => now });
    limiter.hit('a');
    now = 15_000;
    expect(limiter.hit('a')).toEqual({ allowed: false, resetInMs: RATE_WINDOW_MS - 15_000 });
    now = RATE_WINDOW_MS;
    expect(limiter.hit('a')).toEqual({ allowed: true, resetInMs: RATE_WINDOW_MS });
  });

  it('drops expired counters once many clients are tracked, so memory stays bounded', () => {
    let now = 0;
    const limiter = new FixedWindowLimiter({ limit: 1, now: () => now });
    for (let i = 0; i < 10_000; i++) limiter.hit(`client-${i}`);
    expect(limiter.trackedKeys).toBe(10_000);
    now = RATE_WINDOW_MS;
    limiter.hit('late-client');
    expect(limiter.trackedKeys).toBe(1);
  });

  it.each([0, -1, 2.5, Number.NaN])('rejects the limit %s', (limit) => {
    expect(() => new FixedWindowLimiter({ limit })).toThrow(RangeError);
  });
});
