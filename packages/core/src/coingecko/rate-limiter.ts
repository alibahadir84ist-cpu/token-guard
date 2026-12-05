export type Sleep = (ms: number) => Promise<void>;

export const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sliding-window limiter: at most `maxPerWindow` acquisitions in any `windowMs` window.
 * Callers are served in FIFO order.
 */
export class RateLimiter {
  readonly #timestamps: number[] = [];
  readonly #maxPerWindow: number;
  readonly #windowMs: number;
  readonly #now: () => number;
  readonly #sleep: Sleep;
  #queue: Promise<void> = Promise.resolve();

  constructor(options: {
    maxPerWindow: number;
    windowMs?: number;
    now?: () => number;
    sleep?: Sleep;
  }) {
    if (!Number.isFinite(options.maxPerWindow) || options.maxPerWindow < 1) {
      throw new RangeError('maxPerWindow must be a positive number');
    }
    this.#maxPerWindow = Math.floor(options.maxPerWindow);
    this.#windowMs = options.windowMs ?? 60_000;
    this.#now = options.now ?? Date.now;
    this.#sleep = options.sleep ?? realSleep;
  }

  acquire(): Promise<void> {
    const turn = this.#queue.then(() => this.#waitForSlot());
    this.#queue = turn.catch(() => undefined);
    return turn;
  }

  async #waitForSlot(): Promise<void> {
    for (;;) {
      const now = this.#now();
      while (this.#timestamps.length > 0 && now - this.#timestamps[0]! >= this.#windowMs) {
        this.#timestamps.shift();
      }
      if (this.#timestamps.length < this.#maxPerWindow) {
        this.#timestamps.push(now);
        return;
      }
      await this.#sleep(this.#windowMs - (now - this.#timestamps[0]!));
    }
  }
}
