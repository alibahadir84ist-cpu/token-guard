import type { RequestHandler } from 'express';
import { sendError } from './errors';

export const RATE_WINDOW_MS = 60_000;

/** Expired counters are dropped once this many clients are tracked, so memory stays bounded. */
const SWEEP_AT = 10_000;

export interface RateDecision {
  allowed: boolean;
  /** Milliseconds until this key's window starts over. */
  resetInMs: number;
}

/**
 * Fixed-window counter per key (a client IP): at most `limit` hits per window. It protects the
 * CoinGecko budget from one busy client; the CoinGecko client paces the upstream calls on its own.
 */
export class FixedWindowLimiter {
  readonly limit: number;
  readonly windowMs: number;
  readonly #now: () => number;
  readonly #windows = new Map<string, { start: number; count: number }>();

  constructor(options: { limit: number; windowMs?: number; now?: () => number }) {
    if (!Number.isInteger(options.limit) || options.limit < 1) {
      throw new RangeError('The rate limit must be a positive integer.');
    }
    this.limit = options.limit;
    this.windowMs = options.windowMs ?? RATE_WINDOW_MS;
    this.#now = options.now ?? Date.now;
  }

  /** Number of clients with a counter, expired ones included until the next sweep. */
  get trackedKeys(): number {
    return this.#windows.size;
  }

  hit(key: string): RateDecision {
    const now = this.#now();
    if (this.#windows.size >= SWEEP_AT) this.#sweep(now);
    let window = this.#windows.get(key);
    if (!window || now - window.start >= this.windowMs) {
      window = { start: now, count: 0 };
      this.#windows.set(key, window);
    }
    const resetInMs = window.start + this.windowMs - now;
    if (window.count >= this.limit) return { allowed: false, resetInMs };
    window.count += 1;
    return { allowed: true, resetInMs };
  }

  #sweep(now: number): void {
    for (const [key, window] of this.#windows) {
      if (now - window.start >= this.windowMs) this.#windows.delete(key);
    }
  }
}

/** Answers 429 with Retry-After once a client IP has used up its checks for the current window. */
export function rateLimit(limiter: FixedWindowLimiter): RequestHandler {
  return (req, res, next) => {
    const decision = limiter.hit(req.ip ?? req.socket.remoteAddress ?? 'unknown');
    if (decision.allowed) {
      next();
      return;
    }
    const retryAfterSeconds = Math.max(1, Math.ceil(decision.resetInMs / 1000));
    res.set('Retry-After', String(retryAfterSeconds));
    sendError(res, 429, 'rate_limited', `Too many checks from this client; try again in ${retryAfterSeconds} s.`, {
      retryAfterSeconds,
    });
  };
}
