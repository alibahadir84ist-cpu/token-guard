import type { TokenCheck } from '@token-guard/core';
import { describe, expect, it } from 'vitest';
import { CheckDroppedError, CheckQueue } from '../src/check-queue';

/** A check the test finishes by hand. */
interface Gate {
  address: string;
  finish(): void;
  fail(error: unknown): void;
}

function harness(options: { concurrency?: number; ttlMs?: number } = {}) {
  let now = 0;
  const gates: Gate[] = [];
  const started: string[] = [];
  const queue = new CheckQueue({
    concurrency: options.concurrency ?? 2,
    ttlMs: options.ttlMs ?? 1_000,
    now: () => now,
    check: (address) => {
      started.push(address);
      return new Promise<TokenCheck>((resolve, reject) => {
        gates.push({
          address,
          finish: () => resolve({ address } as TokenCheck),
          fail: reject,
        });
      });
    },
  });
  const finish = async (address: string) => {
    gates.find((gate) => gate.address === address)?.finish();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { queue, started, gates, finish, advance: (ms: number) => (now += ms) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('CheckQueue', () => {
  it('runs at most `concurrency` checks at once and starts the next in line as one ends', async () => {
    const { queue, started, finish } = harness({ concurrency: 2 });
    const results = ['a', 'b', 'c'].map((address) => queue.run(address));
    expect(started).toEqual(['a', 'b']);
    expect(queue.waiting).toBe(1);

    await finish('a');
    await settle();
    expect(started).toEqual(['a', 'b', 'c']);
    await finish('b');
    await finish('c');
    expect((await Promise.all(results)).map((check) => check.address)).toEqual(['a', 'b', 'c']);
    expect(queue.running).toBe(0);
  });

  it('checks a token once when two scans ask for it together', async () => {
    const { queue, started, finish } = harness();
    const first = queue.run('a');
    const second = queue.run('a');
    await finish('a');
    expect(await first).toBe(await second);
    expect(started).toEqual(['a']);
  });

  it('reuses a finished check until it is older than the cache time, then checks again', async () => {
    const { queue, started, finish, advance } = harness({ ttlMs: 1_000 });
    const first = queue.run('a');
    await finish('a');
    await first;

    advance(999);
    await queue.run('a');
    expect(started).toEqual(['a']);

    advance(1);
    void queue.run('a');
    expect(started).toEqual(['a', 'a']);
  });

  it('never keeps a failed check', async () => {
    const { queue, started, gates } = harness();
    const failing = queue.run('a');
    gates[0]?.fail(new Error('upstream down'));
    await expect(failing).rejects.toThrow('upstream down');
    await settle();
    void queue.run('a');
    expect(started).toEqual(['a', 'a']);
  });

  it('drops a waiting check once every scan that asked for it has gone, but finishes a running one', async () => {
    const { queue, started, finish } = harness({ concurrency: 1 });
    const gone = new AbortController();
    const running = queue.run('a', gone.signal);
    const waiting = queue.run('b', gone.signal);

    gone.abort();
    await expect(waiting).rejects.toBeInstanceOf(CheckDroppedError);
    await finish('a');
    expect((await running).address).toBe('a');
    await settle();
    expect(started).toEqual(['a']);
  });

  it('keeps a waiting check while another scan still wants it', async () => {
    const { queue, started, finish } = harness({ concurrency: 1 });
    void queue.run('a');
    const gone = new AbortController();
    const dropped = queue.run('b', gone.signal);
    const kept = queue.run('b', new AbortController().signal);

    gone.abort();
    await finish('a');
    await settle();
    expect(started).toEqual(['a', 'b']);
    await finish('b');
    expect((await kept).address).toBe('b');
    expect((await dropped).address).toBe('b');
  });

  it('refuses a caller that has already gone', async () => {
    const { queue, started } = harness();
    const gone = new AbortController();
    gone.abort();
    await expect(queue.run('a', gone.signal)).rejects.toBeInstanceOf(CheckDroppedError);
    expect(started).toEqual([]);
  });

  it('refuses a concurrency that is not a positive integer', () => {
    for (const concurrency of [0, 1.5, -1]) {
      expect(() => new CheckQueue({ concurrency, ttlMs: 1, check: async () => ({}) as TokenCheck })).toThrow(RangeError);
    }
  });
});
