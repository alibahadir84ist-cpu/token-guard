/**
 * The production setup on Render: the web build from the same address as the API, the client IP
 * behind the host's proxies for the rate limits, no CORS, and a health check that touches nothing outside.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, type AppOptions, type TokenChecker } from '../src/app';
import { collectingLogger, start, type Running } from './helpers';

const NIGHT = '7iEqGxiLxvZMBGRh2eUh65J72MTiSDZqwtdgBCJLeA22';
const INDEX_HTML = '<!doctype html><title>Token Guard</title><div id="root"></div>';
const ASSET = 'assets/index-AbC123.js';

let running: Running | undefined;
let webRoot: string;

beforeAll(() => {
  webRoot = mkdtempSync(join(tmpdir(), 'token-guard-web-'));
  mkdirSync(join(webRoot, 'assets'));
  writeFileSync(join(webRoot, 'index.html'), INDEX_HTML);
  writeFileSync(join(webRoot, ASSET), 'console.log("app");');
  writeFileSync(join(webRoot, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
});

afterAll(() => {
  rmSync(webRoot, { recursive: true, force: true });
});

afterEach(async () => {
  await running?.close();
  running = undefined;
});

/** A checker that must not be reached by the requests under test. */
function idleChecker() {
  return { limitedMode: false, check: vi.fn<TokenChecker['check']>() };
}

async function serve(options: Partial<AppOptions> = {}): Promise<string> {
  running = await start(createApp({ checker: idleChecker(), logger: collectingLogger(), ...options }));
  return running.baseUrl;
}

describe('the web build from the same address (production)', () => {
  it('serves index.html for the page, revalidated on every visit', async () => {
    const base = await serve({ webRoot });
    const page = await fetch(`${base}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
    expect(page.headers.get('cache-control')).toBe('no-cache');
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await page.text()).toBe(INDEX_HTML);
  });

  it.each([`/?t=${NIGHT}`, '/scan', '/some/deep/page'])('answers the page path %s with index.html', async (path) => {
    const base = await serve({ webRoot });
    const page = await fetch(`${base}${path}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toBe(INDEX_HTML);
  });

  it('caches hashed assets for a year, and other files not at all', async () => {
    const base = await serve({ webRoot });
    const asset = await fetch(`${base}/${ASSET}`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    const icon = await fetch(`${base}/favicon.svg`);
    expect(icon.status).toBe(200);
    expect(icon.headers.get('cache-control')).toBe('no-cache');
  });

  it('answers a missing file with a 404, never with the page', async () => {
    const base = await serve({ webRoot });
    const missing = await fetch(`${base}/assets/missing-123.js`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('keeps /api for the API: an unknown API path is a JSON 404, never the page, and never cached', async () => {
    const base = await serve({ webRoot });
    for (const path of ['/api', '/api/nope', '/api/check']) {
      const answer = await fetch(`${base}${path}`);
      expect(answer.status, path).toBe(404);
      expect(answer.headers.get('cache-control'), path).toBe('no-store');
      expect(await answer.json(), path).toMatchObject({ error: { code: 'not_found' } });
    }
    const health = await fetch(`${base}/api/health`);
    expect(health.headers.get('cache-control')).toBe('no-store');
  });

  it('answers HEAD for the page and leaves other methods to the API', async () => {
    const base = await serve({ webRoot });
    expect((await fetch(`${base}/`, { method: 'HEAD' })).status).toBe(200);
    expect((await fetch(`${base}/`, { method: 'POST' })).status).toBe(404);
  });

  it('serves no page without a web build (development: Vite serves it)', async () => {
    const base = await serve();
    const answer = await fetch(`${base}/`);
    expect(answer.status).toBe(404);
    expect(await answer.json()).toMatchObject({ error: { code: 'not_found' } });
  });
});

describe('the client IP behind a proxy (rate limits)', () => {
  /** Rate-limited, but turned away before a check: an invalid address answers 400 while allowed. */
  const hit = (base: string, forwardedFor: string) =>
    fetch(`${base}/api/check/not-an-address`, { headers: { 'x-forwarded-for': forwardedFor } }).then((r) => r.status);

  it('counts each client apart behind one trusted proxy (Render)', async () => {
    const base = await serve({ trustProxyHops: 1, checksPerMinute: 1 });
    expect(await hit(base, '203.0.113.1')).toBe(400);
    expect(await hit(base, '203.0.113.1')).toBe(429);
    // Another client behind the same proxy has its own window.
    expect(await hit(base, '203.0.113.2')).toBe(400);
  });

  it('keys on the address the trusted proxy appended, not on one the client wrote in front of it', async () => {
    const base = await serve({ trustProxyHops: 1, checksPerMinute: 1 });
    expect(await hit(base, '203.0.113.1')).toBe(400);
    // A client faking another IP still arrives with its real one last.
    expect(await hit(base, '198.51.100.7, 203.0.113.1')).toBe(429);
  });

  it('ignores X-Forwarded-For when no proxy is trusted (development): a client cannot pick its own IP', async () => {
    const base = await serve({ checksPerMinute: 1 });
    expect(await hit(base, '203.0.113.1')).toBe(400);
    expect(await hit(base, '203.0.113.2')).toBe(429);
  });
});

describe('no CORS: the page and the API share one address', () => {
  it('sends no Access-Control-Allow-Origin, so another site cannot read an answer', async () => {
    const base = await serve({ webRoot });
    const answer = await fetch(`${base}/api/health`, { headers: { origin: 'https://other-site.example' } });
    expect(answer.status).toBe(200);
    expect(answer.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('allows no cross-site preflight for a wallet scan', async () => {
    const base = await serve({ webRoot });
    const preflight = await fetch(`${base}/api/scan`, {
      method: 'OPTIONS',
      headers: { origin: 'https://other-site.example', 'access-control-request-method': 'POST' },
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
    expect(preflight.headers.get('access-control-allow-methods')).toBeNull();
  });
});

describe('GET /api/debug/ip for measuring the proxy chain (DEBUG_IP=1)', () => {
  const forwarded = '198.51.100.7, 203.0.113.1';

  it('does not exist without DEBUG_IP: a JSON 404, never the page', async () => {
    const base = await serve({ trustProxyHops: 1, webRoot });
    const answer = await fetch(`${base}/api/debug/ip`, { headers: { 'x-forwarded-for': forwarded } });
    expect(answer.status).toBe(404);
    expect(await answer.json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('answers the client IP as Express reads it, the trusted entries and the raw header, and logs nothing', async () => {
    const logger = collectingLogger();
    const base = await serve({ trustProxyHops: 1, debugIp: true, logger });
    const answer = await fetch(`${base}/api/debug/ip`, { headers: { 'x-forwarded-for': forwarded } });
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    // One trusted hop: the last entry, the one the proxy appended, is the client.
    expect(await answer.json()).toEqual({ ip: '203.0.113.1', ips: ['203.0.113.1'], xForwardedFor: forwarded, trustProxyHops: 1 });
    expect(logger.lines).toEqual([]);
  });

  it('finds the client 3 hops away behind Cloudflare and Render\'s internal proxy (measured on Render)', async () => {
    const chain = '203.0.113.9, 104.16.0.1, 10.0.0.2';
    const base = await serve({ trustProxyHops: 3, debugIp: true });
    const body = (await (await fetch(`${base}/api/debug/ip`, { headers: { 'x-forwarded-for': chain } })).json()) as { ip: string };
    expect(body.ip).toBe('203.0.113.9');
  });

  it('shows the socket address and an empty list when no proxy is trusted', async () => {
    const base = await serve({ debugIp: true });
    const body = (await (await fetch(`${base}/api/debug/ip`, { headers: { 'x-forwarded-for': forwarded } })).json()) as {
      ip: string;
      ips: string[];
      xForwardedFor: string;
    };
    expect(body.ip).toMatch(/127\.0\.0\.1|::1/);
    expect(body.ips).toEqual([]);
    expect(body.xForwardedFor).toBe(forwarded);
  });

  it('answers null for the header when there is none', async () => {
    const base = await serve({ debugIp: true });
    const body = (await (await fetch(`${base}/api/debug/ip`)).json()) as { xForwardedFor: string | null };
    expect(body.xForwardedFor).toBeNull();
  });
});

describe('GET /api/health for the host health check', () => {
  it('answers 200 at once, calls no checker and is never rate limited', async () => {
    const checker = idleChecker();
    const base = await serve({ checker, checksPerMinute: 1, scansPerMinute: 1, webRoot });
    for (let i = 0; i < 5; i++) {
      const answer = await fetch(`${base}/api/health`);
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({ status: 'ok', limitedMode: false });
    }
    expect(checker.check).not.toHaveBeenCalled();
  });
});
