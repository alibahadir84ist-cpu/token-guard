import { describe, expect, it } from 'vitest';
import { TtlCache } from '../src/coingecko/cache';
import { RateLimiter } from '../src/coingecko/rate-limiter';

describe('TtlCache', () => {
  it('returns a value until the TTL elapses, then forgets it', () => {
    let now = 1_000;
    const cache = new TtlCache<string>({ ttlMs: 60_000, now: () => now });
    cache.set('k', 'v');

    now += 59_999;
    expect(cache.get('k')).toBe('v');

    now += 1;
    expect(cache.get('k')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('evicts the oldest entry when full', () => {
    const cache = new TtlCache<number>({ ttlMs: 60_000, maxEntries: 2 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe(2);
    expect(cache.get('c')).toBe(3);
  });
});

describe('RateLimiter', () => {
  it('allows N calls per window and makes the next caller wait for the window to slide', async () => {
    let now = 0;
    const sleeps: number[] = [];
    const limiter = new RateLimiter({
      maxPerWindow: 2,
      windowMs: 60_000,
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    });

    await limiter.acquire();
    now += 10_000;
    await limiter.acquire();
    await limiter.acquire();

    // Third call waits until the first slot (t=0) leaves the window at t=60000.
    expect(sleeps).toEqual([50_000]);
    expect(now).toBe(60_000);
  });

  it('rejects a non-positive budget', () => {
    expect(() => new RateLimiter({ maxPerWindow: 0 })).toThrow(RangeError);
  });
});
