import { describe, expect, it, vi } from 'vitest';
import { NotATokenError, checkToken } from '../src/check';
import { CoinGeckoClient, type FetchLike } from '../src/coingecko/client';
import { SOURCE_TRACE_LABEL } from '../src/report/glossary';
import { InvalidAddressError } from '../src/solana/address';
import { MINT_ACCOUNT_SOURCE_ID, SPL_TOKEN_PROGRAM_ID, SolanaRpcClient } from '../src/solana/rpc';

/** Obviously fake values: neither may ever show up in a result. */
const FAKE_KEY = 'CG-test-not-a-real-key-0000';
const FAKE_RPC_URL = 'https://rpc.example.invalid/?api-key=test-not-a-real-key-0000';
const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const NOW = () => new Date('2026-12-05T00:00:00Z');

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const notFound = () => json({ errors: [{ title: 'Not Found' }] }, 404);

/** CoinGecko knows the token but leaves both authorities empty; every other call answers 404. */
const coinGeckoFetch = () =>
  vi.fn<FetchLike>(async (input) =>
    new URL(input).pathname.endsWith(`/tokens/${MINT}/info`)
      ? json({
          data: {
            id: `solana_${MINT}`,
            type: 'token',
            attributes: { address: MINT, name: 'Test', symbol: 'TST', mint_authority: null, freeze_authority: null },
          },
        })
      : notFound(),
  );

/** A getAccountInfo (jsonParsed) answer: an SPL Token mint whose authorities were both removed. */
const closedMintAnswer = {
  jsonrpc: '2.0',
  id: 1,
  result: {
    context: { slot: 123 },
    value: {
      owner: SPL_TOKEN_PROGRAM_ID,
      data: {
        program: 'spl-token',
        parsed: { type: 'mint', info: { decimals: 6, isInitialized: true, supply: '1000', mintAuthority: null, freezeAuthority: null } },
      },
    },
  },
};

describe('checkToken', () => {
  it('rejects a malformed address before any request', async () => {
    const fetchMock = vi.fn<FetchLike>();
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: fetchMock });
    await expect(checkToken(client, 'not an address')).rejects.toBeInstanceOf(InvalidAddressError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads empty authorities from the mint account over the given Solana RPC client', async () => {
    const rpcFetch = vi.fn<FetchLike>(async () => json(closedMintAnswer));
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: coinGeckoFetch() });
    const solanaRpc = new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: rpcFetch });

    const check = await checkToken(client, MINT, { solanaRpc, now: NOW });

    expect(rpcFetch).toHaveBeenCalledTimes(1);
    const items = check.reports.en.details.otherChecks;
    for (const ruleId of ['mintAuthority', 'freezeAuthority']) {
      expect(items.find((item) => item.ruleId === ruleId)?.trace).toContain(SOURCE_TRACE_LABEL[MINT_ACCOUNT_SOURCE_ID]);
    }
    const sent = JSON.stringify(check);
    expect(sent).not.toContain('rpc.example.invalid');
    expect(sent).not.toContain('test-not-a-real-key');
  });

  it('turns away an address whose account is not a token mint, before any CoinGecko call', async () => {
    const coinGecko = vi.fn<FetchLike>();
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: coinGecko });
    // The System Program address: an account owned by the native loader, not by a token program.
    const wallet = '11111111111111111111111111111111';
    const systemAccount = {
      jsonrpc: '2.0',
      id: 1,
      result: { context: { slot: 1 }, value: { owner: 'NativeLoader1111111111111111111111111111111', data: ['', 'base64'] } },
    };
    const solanaRpc = new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: vi.fn<FetchLike>(async () => json(systemAccount)) });

    const failure = checkToken(client, ` ${wallet} `, { solanaRpc });

    await expect(failure).rejects.toBeInstanceOf(NotATokenError);
    await expect(failure).rejects.toMatchObject({ address: wallet, kind: 'not_a_mint' });
    expect(coinGecko).not.toHaveBeenCalled();
  });

  it('turns away an address that holds no account at all', async () => {
    const coinGecko = vi.fn<FetchLike>();
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: coinGecko });
    const noAccount = { jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: null } };
    const solanaRpc = new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: vi.fn<FetchLike>(async () => json(noAccount)) });

    await expect(checkToken(client, MINT, { solanaRpc })).rejects.toMatchObject({ name: 'NotATokenError', kind: 'not_found' });
    expect(coinGecko).not.toHaveBeenCalled();
  });

  it('goes on with the check when the RPC fails for another reason, never calling the token "not a token"', async () => {
    const rpcFetch = vi.fn<FetchLike>(async () => new Response('busy', { status: 429 }));
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: coinGeckoFetch() });
    const sleep = vi.fn(async () => {});
    const solanaRpc = new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: rpcFetch, sleep });

    const check = await checkToken(client, MINT, { solanaRpc, now: NOW });

    expect(check.name).toBe('Test');
    // Each read is retried once after the 429; the snapshot read the account once more, because
    // CoinGecko left the authorities empty: 2 reads, 2 requests each.
    expect(rpcFetch).toHaveBeenCalledTimes(4);
    const items = check.reports.en.details.unknowns.map((item) => item.ruleId);
    expect(items).toEqual(expect.arrayContaining(['mintAuthority', 'freezeAuthority']));
  });

  it('rates a mint that CoinGecko lists no pool for as high risk: no trading pools found', async () => {
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: vi.fn<FetchLike>(async () => notFound()) });
    const solanaRpc = new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: vi.fn<FetchLike>(async () => json(closedMintAnswer)) });

    const check = await checkToken(client, MINT, { solanaRpc, now: NOW });

    expect(check.band).toBe('high');
    expect(check.reports.en.title).toBe('Token Guard report: Unknown token');
    expect(check.reports.en.summary.verdict).toContain('no trading pools found on known DEXes');
    expect(check.reports.en.summary.risks[0]?.text).toBe('No trading pools found for this token on known DEXes.');
  });

  it('still answers with the report in every language when nothing could be fetched', async () => {
    const client = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: vi.fn<FetchLike>(async () => notFound()) });

    const check = await checkToken(client, MINT, { now: NOW });

    expect(check.score).toBeNull();
    expect(check.band).toBeNull();
    expect(check.fetchedAt).toBe('2026-12-05T00:00:00.000Z');
    expect(check.reports.en.language).toBe('en');
    expect(check.reports.tr.language).toBe('tr');
  });
});
