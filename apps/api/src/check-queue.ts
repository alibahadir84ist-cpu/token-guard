import type { TokenCheck } from '@token-guard/core';

/** Thrown for a queued check whose every caller went away before it started: it never runs. */
export class CheckDroppedError extends Error {
  constructor(address: string) {
    super(`Check of ${address} dropped: every scan waiting for it was closed`);
    this.name = 'CheckDroppedError';
  }
}

export interface CheckQueueOptions {
  /** Checks that run at the same time; the rest wait in line, first come first served. */
  concurrency: number;
  /** A finished check is reused for this long (its label shows when its data was read). */
  ttlMs: number;
  check: (address: string) => Promise<TokenCheck>;
  now?: () => number;
}

interface Waiting {
  address: string;
  /** One per caller; a caller without a signal never goes away. */
  signals: Array<AbortSignal | null>;
  resolve: (check: TokenCheck) => void;
  reject: (error: unknown) => void;
}

/** Expired results are dropped once this many are kept, so memory stays bounded. */
const SWEEP_AT = 1_000;

/**
 * The line every scan's token checks wait in, one for the whole server: at most `concurrency` run at
 * once, so scans share the CoinGecko budget fairly (the CoinGecko client paces each call on its own).
 * The same token asked for twice is checked once; a finished check is kept for `ttlMs`. A failed
 * check is never kept.
 */
export class CheckQueue {
  readonly #options: CheckQueueOptions;
  readonly #now: () => number;
  readonly #waiting: Waiting[] = [];
  /** Checks waiting or running, by address: a second caller joins the first. */
  readonly #pending = new Map<string, { promise: Promise<TokenCheck>; waiting: Waiting | null }>();
  readonly #done = new Map<string, { check: TokenCheck; until: number }>();
  #running = 0;

  constructor(options: CheckQueueOptions) {
    if (!Number.isInteger(options.concurrency) || options.concurrency < 1) {
      throw new RangeError('The check concurrency must be a positive integer.');
    }
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** Checks waiting for a free slot. */
  get waiting(): number {
    return this.#waiting.length;
  }

  /** Checks running now. */
  get running(): number {
    return this.#running;
  }

  /**
   * The check of `address`: from the cache, by joining the same check already waiting or running, or
   * by a new one at the end of the line. When every caller of a waiting check has aborted, it is taken
   * out of the line and rejects with CheckDroppedError; a running check always finishes.
   */
  run(address: string, signal: AbortSignal | null = null): Promise<TokenCheck> {
    const kept = this.#done.get(address);
    if (kept && kept.until > this.#now()) return Promise.resolve(kept.check);
    if (kept) this.#done.delete(address);
    // A caller that is already gone never joins the line (its abort event will not fire again).
    if (signal?.aborted) return Promise.reject(new CheckDroppedError(address));

    const pending = this.#pending.get(address);
    if (pending) {
      pending.waiting?.signals.push(signal);
      signal?.addEventListener('abort', () => this.#dropIfAbandoned(address), { once: true });
      return pending.promise;
    }

    let waiting: Waiting | undefined;
    const promise = new Promise<TokenCheck>((resolve, reject) => {
      waiting = { address, signals: [signal], resolve, reject };
    });
    if (waiting === undefined) throw new Error('unreachable: the promise executor runs at once');
    this.#waiting.push(waiting);
    this.#pending.set(address, { promise, waiting });
    signal?.addEventListener('abort', () => this.#dropIfAbandoned(address), { once: true });
    this.#pump();
    return promise;
  }

  #dropIfAbandoned(address: string): void {
    const pending = this.#pending.get(address);
    const waiting = pending?.waiting;
    if (!waiting || !waiting.signals.every((signal) => signal?.aborted === true)) return;
    this.#waiting.splice(this.#waiting.indexOf(waiting), 1);
    this.#pending.delete(address);
    waiting.reject(new CheckDroppedError(address));
  }

  #pump(): void {
    while (this.#running < this.#options.concurrency) {
      const next = this.#waiting.shift();
      if (!next) return;
      const pending = this.#pending.get(next.address);
      if (pending) pending.waiting = null;
      this.#running += 1;
      void this.#start(next);
    }
  }

  async #start(job: Waiting): Promise<void> {
    try {
      const check = await this.#options.check(job.address);
      if (this.#done.size >= SWEEP_AT) this.#sweep();
      this.#done.set(job.address, { check, until: this.#now() + this.#options.ttlMs });
      job.resolve(check);
    } catch (error) {
      job.reject(error);
    } finally {
      this.#pending.delete(job.address);
      this.#running -= 1;
      this.#pump();
    }
  }

  #sweep(): void {
    const now = this.#now();
    for (const [address, kept] of this.#done) if (kept.until <= now) this.#done.delete(address);
  }
}
