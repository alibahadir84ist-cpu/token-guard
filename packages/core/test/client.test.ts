import { inspect } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import {
  CoinGeckoApiError,
  CoinGeckoClient,
  KEYLESS_CORE_BASE_URL,
  KEYLESS_RATE_LIMIT_PER_MINUTE,
  KEYLESS_ONCHAIN_BASE_URL,
  PRO_API_KEY_HEADER,
  PRO_CORE_BASE_URL,
  PRO_ONCHAIN_BASE_URL,
  type FetchLike,
} from '../src/coingecko/client';

// Obviously fake value used only to check that it never leaks.
const FAKE_KEY = 'CG-test-not-a-real-key-0000';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function mockFetch(...responses: Response[]) {
  const queue = [...responses];
  return vi.fn<FetchLike>(async () => {
    const next = queue.shift();
    if (!next) throw new Error('unexpected extra fetch');
    return next;
  });
}

/** Virtual time: sleeping advances the clock instantly, so paced clients run without waiting. */
function virtualClock() {
  let t = 0;
  const sleep = vi.fn(async (ms: number) => {
    t += ms;
  });
  return { now: () => t, sleep };
}

function headerOf(fetchMock: ReturnType<typeof mockFetch>, call: number, name: string) {
  const init = fetchMock.mock.calls[call]?.[1];
  return (init?.headers as Record<string, string> | undefined)?.[name];
}

describe('CoinGeckoClient', () => {
  it('uses the pro onchain root and the x-cg-pro-api-key header when a key is set', async () => {
    const fetchMock = mockFetch(jsonResponse({ data: [] }));
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    await client.get('/networks/solana/tokens/abc/pools', { page: 1, include: 'dex' });

    expect(client.mode).toBe('pro');
    expect(PRO_ONCHAIN_BASE_URL).toBe('https://pro-api.coingecko.com/api/v3/onchain');
    expect(PRO_API_KEY_HEADER).toBe('x-cg-pro-api-key');
    // Query keys are sorted so the cache key is stable; the key is never in the URL.
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${PRO_ONCHAIN_BASE_URL}/networks/solana/tokens/abc/pools?include=dex&page=1`,
    );
    expect(headerOf(fetchMock, 0, PRO_API_KEY_HEADER)).toBe(FAKE_KEY);
  });

  it('falls back to the keyless GeckoTerminal root without any key header', async () => {
    const fetchMock = mockFetch(jsonResponse({ data: {} }));
    const client = new CoinGeckoClient({ apiKey: '   ', fetch: fetchMock });

    await client.get('/networks/solana/tokens/abc');

    expect(client.mode).toBe('keyless');
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${KEYLESS_ONCHAIN_BASE_URL}/networks/solana/tokens/abc`);
    expect(headerOf(fetchMock, 0, PRO_API_KEY_HEADER)).toBeUndefined();
  });

  it('sends core (/coins) paths to the API root, and caches them apart from onchain paths', async () => {
    const pro = mockFetch(jsonResponse({ id: 'usd-coin' }), jsonResponse({ data: {} }));
    const proClient = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: pro });
    await proClient.get('/coins/usd-coin', {}, 'core');
    await proClient.get('/coins/usd-coin'); // same path, onchain root: must not hit the core cache entry
    expect(pro.mock.calls.map(([url]) => url)).toEqual([
      `${PRO_CORE_BASE_URL}/coins/usd-coin`,
      `${PRO_ONCHAIN_BASE_URL}/coins/usd-coin`,
    ]);
    expect(headerOf(pro, 0, PRO_API_KEY_HEADER)).toBe(FAKE_KEY);

    const keyless = mockFetch(jsonResponse({ id: 'usd-coin' }));
    await new CoinGeckoClient({ fetch: keyless }).get('/coins/usd-coin', {}, 'core');
    expect(keyless.mock.calls[0]?.[0]).toBe(`${KEYLESS_CORE_BASE_URL}/coins/usd-coin`);
    expect(headerOf(keyless, 0, PRO_API_KEY_HEADER)).toBeUndefined();
  });

  it('serves repeated calls from cache for 60 s, then refetches', async () => {
    let now = 0;
    const fetchMock = mockFetch(jsonResponse({ n: 1 }), jsonResponse({ n: 2 }));
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock, now: () => now });

    expect(await client.get('/x')).toEqual({ n: 1 });
    now += 59_000;
    expect(await client.get('/x')).toEqual({ n: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    now += 1_000;
    expect(await client.get('/x')).toEqual({ n: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shares one request between concurrent identical calls', async () => {
    const fetchMock = mockFetch(jsonResponse({ ok: true }));
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const [a, b] = await Promise.all([client.get('/same'), client.get('/same')]);

    expect(a).toEqual({ ok: true });
    expect(b).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries once after a 429, honouring Retry-After', async () => {
    const sleep = vi.fn(async () => undefined);
    const fetchMock = mockFetch(
      jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '3' }),
      jsonResponse({ ok: true }),
    );
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock, sleep });

    expect(await client.get('/rl')).toEqual({ ok: true });
    expect(sleep).toHaveBeenCalledWith(3_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('treats Retry-After: 0 as no hint in pro mode (short default wait)', async () => {
    const sleep = vi.fn(async () => undefined);
    const fetchMock = mockFetch(
      jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '0' }),
      jsonResponse({ ok: true }),
    );
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock, sleep });

    expect(await client.get('/rl0')).toEqual({ ok: true });
    expect(sleep).toHaveBeenCalledWith(2_000);
  });

  it('does not cache failures', async () => {
    const fetchMock = mockFetch(jsonResponse({ error: 'boom' }, 500), jsonResponse({ ok: true }));
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    await expect(client.get('/flaky')).rejects.toBeInstanceOf(CoinGeckoApiError);
    expect(await client.get('/flaky')).toEqual({ ok: true });
  });

  it('parses CoinGecko error codes into CoinGeckoApiError', async () => {
    const fetchMock = mockFetch(
      jsonResponse({ status: { error_code: 10005, error_message: 'Plan restricted' } }, 401),
    );
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

    const error = await client.get('/restricted').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CoinGeckoApiError);
    expect(error).toMatchObject({ status: 401, errorCode: 10005, path: '/restricted' });
  });

  describe('secret hygiene', () => {
    it('never exposes the key through inspect or JSON of the client', () => {
      const client = new CoinGeckoClient({ apiKey: FAKE_KEY });
      expect(inspect(client, { showHidden: true, depth: 5 })).not.toContain(FAKE_KEY);
      expect(JSON.stringify(client)).not.toContain(FAKE_KEY);
    });

    it('redacts the key even if an error body echoes it back', async () => {
      const fetchMock = mockFetch(
        jsonResponse({ status: { error_code: 10010, error_message: `Invalid key ${FAKE_KEY}` } }, 401),
      );
      const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

      const error = await client.get('/bad-key').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(CoinGeckoApiError);
      expect(String(error)).not.toContain(FAKE_KEY);
      expect(inspect(error, { showHidden: true, depth: 5 })).not.toContain(FAKE_KEY);
      expect(String(error)).toContain('[REDACTED]');
    });

    it('reports network failures without leaking request details', async () => {
      const fetchMock = vi.fn<FetchLike>(async () => {
        throw new TypeError('fetch failed');
      });
      const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });

      const error = await client.get('/down').catch((e: unknown) => e);

      expect(error).toMatchObject({ status: 0, path: '/down' });
      expect(inspect(error, { showHidden: true, depth: 5 })).not.toContain(FAKE_KEY);
    });
  });
});

describe('keyless (public API) pacing', () => {
  it('spreads requests evenly and caps a higher configured rate at the keyless pace', async () => {
    const clock = virtualClock();
    const fetchMock = mockFetch(jsonResponse({ a: 1 }), jsonResponse({ b: 2 }), jsonResponse({ c: 3 }));
    const client = new CoinGeckoClient({ fetch: fetchMock, rateLimitPerMinute: 30, ...clock });

    expect(client.mode).toBe('keyless');
    expect(client.rateLimitPerMinute).toBe(KEYLESS_RATE_LIMIT_PER_MINUTE);
    await client.get('/a');
    await client.get('/b');
    await client.get('/c');
    const spacing = 60_000 / KEYLESS_RATE_LIMIT_PER_MINUTE;
    expect(clock.sleep.mock.calls.map(([ms]) => ms)).toEqual([spacing, spacing]);
  });

  it('keeps the configured budget (with bursts) in pro mode', () => {
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, rateLimitPerMinute: 120 });
    expect(client.rateLimitPerMinute).toBe(120);
  });

  it('waits a full minute after a 429 with Retry-After: 0, then retries once', async () => {
    // The public API answers bursts with "429, Retry-After: 0"; retrying at once fails again.
    const clock = virtualClock();
    const fetchMock = mockFetch(
      jsonResponse({ error: 'rate limited' }, 429, { 'retry-after': '0' }),
      jsonResponse({ ok: true }),
    );
    const client = new CoinGeckoClient({ fetch: fetchMock, ...clock });

    expect(await client.get('/busy')).toEqual({ ok: true });
    expect(clock.sleep).toHaveBeenCalledWith(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
