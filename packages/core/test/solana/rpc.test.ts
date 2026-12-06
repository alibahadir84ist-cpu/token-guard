import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../../src/coingecko/client';
import {
  SPL_TOKEN_PROGRAM_ID,
  SolanaRpcClient,
  SolanaRpcError,
  TOKEN_2022_PROGRAM_ID,
  parseMintAccount,
} from '../../src/solana/rpc';

/** Obviously fake: a provider URL with a key in it must never show up in an error. */
const FAKE_RPC_URL = 'https://rpc.example.invalid/?api-key=test-not-a-real-key-0000';
const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const HOLDER = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';

/** A getAccountInfo (jsonParsed) answer for a mint, shaped like the live answers of 2026-12-05. */
function mintAnswer(
  options: {
    owner?: string;
    program?: string;
    type?: string;
    mintAuthority?: string | null;
    freezeAuthority?: string | null;
  } = {},
) {
  const owner = options.owner ?? SPL_TOKEN_PROGRAM_ID;
  const info: Record<string, unknown> = {
    decimals: 6,
    isInitialized: true,
    supply: '1000',
    mintAuthority: options.mintAuthority === undefined ? null : options.mintAuthority,
    freezeAuthority: options.freezeAuthority === undefined ? null : options.freezeAuthority,
  };
  return {
    jsonrpc: '2.0',
    id: 1,
    result: {
      context: { apiVersion: '2.2.0', slot: 123 },
      value: {
        owner,
        lamports: 1,
        executable: false,
        space: 82,
        data: {
          program: options.program ?? (owner === TOKEN_2022_PROGRAM_ID ? 'spl-token-2022' : 'spl-token'),
          parsed: { type: options.type ?? 'mint', info },
          space: 82,
        } as unknown,
      },
    },
  };
}

function rpcWith(body: unknown, status = 200) {
  const fetchMock = vi.fn<FetchLike>(async () => new Response(JSON.stringify(body), { status }));
  return { fetchMock, rpc: new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: fetchMock }) };
}

async function failureOf(promise: Promise<unknown>): Promise<SolanaRpcError> {
  const error: unknown = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof SolanaRpcError)) throw new Error('expected a SolanaRpcError');
  return error;
}

describe('SolanaRpcClient.getMintAccount', () => {
  it('sends one getAccountInfo call with the jsonParsed encoding', async () => {
    const { fetchMock, rpc } = rpcWith(mintAnswer());
    await rpc.getMintAccount(MINT);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(FAKE_RPC_URL);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'getAccountInfo',
      params: [MINT, { encoding: 'jsonParsed', commitment: 'confirmed' }],
    });
  });

  it('reads removed authorities as null (closed)', async () => {
    const { rpc } = rpcWith(mintAnswer());
    await expect(rpc.getMintAccount(MINT)).resolves.toEqual({
      program: 'spl-token',
      mintAuthority: null,
      freezeAuthority: null,
      slot: 123,
    });
  });

  it('returns the holder of an open authority', async () => {
    const { rpc } = rpcWith(mintAnswer({ mintAuthority: HOLDER, freezeAuthority: HOLDER }));
    await expect(rpc.getMintAccount(MINT)).resolves.toMatchObject({
      mintAuthority: HOLDER,
      freezeAuthority: HOLDER,
    });
  });

  it('accepts Token-2022 mints', async () => {
    const { rpc } = rpcWith(mintAnswer({ owner: TOKEN_2022_PROGRAM_ID, freezeAuthority: HOLDER }));
    await expect(rpc.getMintAccount(MINT)).resolves.toMatchObject({
      program: 'spl-token-2022',
      mintAuthority: null,
      freezeAuthority: HOLDER,
    });
  });

  it('maps HTTP 429 to rate_limited and other HTTP errors to error', async () => {
    expect((await failureOf(rpcWith({}, 429).rpc.getMintAccount(MINT))).kind).toBe('rate_limited');
    expect((await failureOf(rpcWith({}, 503).rpc.getMintAccount(MINT))).kind).toBe('error');
  });

  it('never puts the RPC URL (and the key in it) in an error', async () => {
    const fetchMock = vi.fn<FetchLike>(async (url) => {
      throw new TypeError(`fetch failed for ${url}`);
    });
    const rpc = new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: fetchMock });
    const error = await failureOf(rpc.getMintAccount(MINT));
    expect(error.kind).toBe('error');
    expect(error.message).toBe('Solana RPC request failed (TypeError)');
    expect(`${error.message} ${error.stack ?? ''}`).not.toContain('test-not-a-real-key');
  });

  it('rejects a URL that is not http(s), without quoting it', () => {
    expect(() => new SolanaRpcClient({ url: 'ftp://rpc.example.invalid/?api-key=test-not-a-real-key' })).toThrow(
      'The Solana RPC URL must be an http(s) URL.',
    );
  });
});

describe('parseMintAccount', () => {
  const kindOf = (payload: unknown) => {
    try {
      parseMintAccount(payload);
      return 'parsed';
    } catch (error) {
      return error instanceof SolanaRpcError ? error.kind : 'other';
    }
  };

  it('reports a missing account as not_found', () => {
    expect(kindOf({ jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: null } })).toBe('not_found');
  });

  it('refuses an account that a token program does not own, and names a wallet as one', () => {
    // The System Program owns every plain wallet account.
    expect(kindOf(mintAnswer({ owner: '11111111111111111111111111111111' }))).toBe('wallet');
    // Any other program's account (here the upgradeable BPF loader's) is just not a mint.
    expect(kindOf(mintAnswer({ owner: 'BPFLoaderUpgradeab1e11111111111111111111111' }))).toBe('not_a_mint');
  });

  it('refuses a token account that is not a mint', () => {
    expect(kindOf(mintAnswer({ type: 'account' }))).toBe('not_a_mint');
  });

  it('refuses raw base64 data (no parser), never reading it as a mint', () => {
    const raw = mintAnswer();
    raw.result.value.data = ['AQAAAA==', 'base64'];
    expect(kindOf(raw)).toBe('not_a_mint');
  });

  it('refuses a parser name that does not match the owner', () => {
    expect(kindOf(mintAnswer({ owner: SPL_TOKEN_PROGRAM_ID, program: 'spl-token-2022' }))).toBe('not_a_mint');
  });

  it('turns an RPC error object into an error with its code only', () => {
    const payload = { jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Invalid param: WrongSize' } };
    expect(kindOf(payload)).toBe('error');
    expect(() => parseMintAccount(payload)).toThrow('Solana RPC returned error -32602');
  });

  it('never reads a missing or malformed authority as removed', () => {
    const missing = mintAnswer();
    const data = missing.result.value.data as { parsed: { info: Record<string, unknown> } };
    delete data.parsed.info.freezeAuthority;
    expect(kindOf(missing)).toBe('error');
    expect(kindOf(mintAnswer({ mintAuthority: 'not an address!' }))).toBe('error');
  });

  it('refuses an answer without a result', () => {
    expect(kindOf({ jsonrpc: '2.0', id: 1 })).toBe('error');
    expect(kindOf('<html>')).toBe('error');
  });
});
