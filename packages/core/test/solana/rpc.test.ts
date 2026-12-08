import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../../src/coingecko/client';
import { RISK_CONFIG } from '../../src/risk/config';
import {
  SPL_TOKEN_PROGRAM_ID,
  SolanaRpcClient,
  SolanaRpcError,
  TOKEN_2022_PROGRAM_ID,
  noExtensions,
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
    /** `info.extensions` as the node sends it; left out when not given, as the node does for none. */
    extensions?: unknown;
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
  if (options.extensions !== undefined) info.extensions = options.extensions;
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
  // No real waiting: a 429 is retried once after a pause.
  const sleep = vi.fn(async () => undefined);
  return { fetchMock, rpc: new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: fetchMock, sleep }) };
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
      extensions: noExtensions(),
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

  it('maps HTTP 429 (twice: it is retried once) to rate_limited and other HTTP errors to error', async () => {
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

/** A Token-2022 mint answer with the given `info.extensions`. */
const token2022 = (extensions: unknown) => mintAnswer({ owner: TOKEN_2022_PROGRAM_ID, extensions });

/** PYUSD's `info.extensions` as mainnet-beta answered on 2026-12-06, in full (one authority for all of them). */
const PYUSD_AUTHORITY = '2apBGMsS6ti9RyF5TwQTDswXBWskiJP2LD4cUEDqYJjk';
const PYUSD_MINT = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo';
const PYUSD_EXTENSIONS = [
  { extension: 'mintCloseAuthority', state: { closeAuthority: PYUSD_AUTHORITY } },
  { extension: 'permanentDelegate', state: { delegate: PYUSD_AUTHORITY } },
  {
    extension: 'transferFeeConfig',
    state: {
      newerTransferFee: { epoch: 605, maximumFee: 0, transferFeeBasisPoints: 0 },
      olderTransferFee: { epoch: 605, maximumFee: 0, transferFeeBasisPoints: 0 },
      transferFeeConfigAuthority: PYUSD_AUTHORITY,
      withdrawWithheldAuthority: PYUSD_AUTHORITY,
      withheldAmount: 0,
    },
  },
  {
    extension: 'confidentialTransferMint',
    state: { auditorElgamalPubkey: null, authority: PYUSD_AUTHORITY, autoApproveNewAccounts: false },
  },
  {
    extension: 'confidentialTransferFeeConfig',
    state: {
      authority: PYUSD_AUTHORITY,
      harvestToMintEnabled: true,
      withdrawWithheldAuthorityElgamalPubkey: 'HDfmQztzBN2Cc3rkDZuL88SfWw5sSajVMyiz5QaQHFc=',
      withheldAmount: `${'A'.repeat(86)}==`,
    },
  },
  { extension: 'transferHook', state: { authority: PYUSD_AUTHORITY, programId: null } },
  { extension: 'metadataPointer', state: { authority: PYUSD_AUTHORITY, metadataAddress: PYUSD_MINT } },
  {
    extension: 'tokenMetadata',
    state: {
      additionalMetadata: [],
      mint: PYUSD_MINT,
      name: 'PayPal USD',
      symbol: 'PYUSD',
      updateAuthority: PYUSD_AUTHORITY,
      uri: 'https://token-metadata.paxos.com/pyusd_metadata/prod/solana/pyusd_metadata.json',
    },
  },
];

describe('parseMintAccount: Token-2022 extensions (jsonParsed info.extensions)', () => {
  const extensionsOf = (answer: unknown) => parseMintAccount(answer).extensions;

  it('reads no extensions on an SPL Token mint, and on a Token-2022 mint whose answer has no extensions key', () => {
    expect(extensionsOf(mintAnswer())).toEqual(noExtensions());
    expect(extensionsOf(mintAnswer({ owner: TOKEN_2022_PROGRAM_ID }))).toEqual(noExtensions());
    expect(extensionsOf(token2022([]))).toEqual(noExtensions());
  });

  it("reads PYUSD's live answer: a permanent delegate, a 0% fee and a hook extension with no program", () => {
    expect(extensionsOf(token2022(PYUSD_EXTENSIONS))).toEqual({
      names: [
        'mintCloseAuthority',
        'permanentDelegate',
        'transferFeeConfig',
        'confidentialTransferMint',
        'confidentialTransferFeeConfig',
        'transferHook',
        'metadataPointer',
        'tokenMetadata',
      ],
      unreadable: 0,
      permanentDelegate: PYUSD_AUTHORITY,
      transferFee: {
        older: { epoch: 605, basisPoints: 0, maximumFee: 0 },
        newer: { epoch: 605, basisPoints: 0, maximumFee: 0 },
        authority: PYUSD_AUTHORITY,
      },
      transferHook: { program: null, authority: PYUSD_AUTHORITY },
      nonTransferable: false,
      defaultAccountState: null,
    });
  });

  it('reads a permanent delegate, and a null delegate as none', () => {
    const set = extensionsOf(token2022([{ extension: 'permanentDelegate', state: { delegate: HOLDER } }]));
    expect(set.permanentDelegate).toBe(HOLDER);
    const cleared = extensionsOf(token2022([{ extension: 'permanentDelegate', state: { delegate: null } }]));
    expect(cleared).toMatchObject({ permanentDelegate: null, names: ['permanentDelegate'], unreadable: 0 });
  });

  it('reads both transfer fee settings with their epochs', () => {
    const fees = extensionsOf(
      token2022([
        {
          extension: 'transferFeeConfig',
          state: {
            olderTransferFee: { epoch: 700, maximumFee: 1_000_000, transferFeeBasisPoints: 100 },
            newerTransferFee: { epoch: 702, maximumFee: 1_000_000, transferFeeBasisPoints: 3_000 },
            transferFeeConfigAuthority: null,
            withdrawWithheldAuthority: HOLDER,
            withheldAmount: 12,
          },
        },
      ]),
    );
    expect(fees.transferFee).toEqual({
      older: { epoch: 700, basisPoints: 100, maximumFee: 1_000_000 },
      newer: { epoch: 702, basisPoints: 3_000, maximumFee: 1_000_000 },
      authority: null,
    });
  });

  it('reads a transfer hook program', () => {
    const hook = extensionsOf(token2022([{ extension: 'transferHook', state: { authority: null, programId: HOLDER } }]));
    expect(hook.transferHook).toEqual({ program: HOLDER, authority: null });
  });

  it('reads nonTransferable, which the node sends without a state', () => {
    expect(extensionsOf(token2022([{ extension: 'nonTransferable' }]))).toMatchObject({
      nonTransferable: true,
      names: ['nonTransferable'],
      unreadable: 0,
    });
  });

  it('reads the default account state: frozen, and initialized', () => {
    const frozen = extensionsOf(token2022([{ extension: 'defaultAccountState', state: { accountState: 'frozen' } }]));
    expect(frozen.defaultAccountState).toBe('frozen');
    const open = extensionsOf(token2022([{ extension: 'defaultAccountState', state: { accountState: 'initialized' } }]));
    expect(open.defaultAccountState).toBe('initialized');
  });

  it('counts an extension the node could not decode, and still reads the others', () => {
    const read = extensionsOf(
      token2022([{ extension: 'unparseableExtension' }, { extension: 'permanentDelegate', state: { delegate: HOLDER } }]),
    );
    expect(read).toMatchObject({ unreadable: 1, names: ['permanentDelegate'], permanentDelegate: HOLDER });
  });

  it('counts a malformed entry of a checked extension as unreadable, never as absent', () => {
    const malformed = [
      { extension: 'permanentDelegate', state: { delegate: 'not an address' } },
      { extension: 'permanentDelegate' },
      {
        extension: 'transferFeeConfig',
        state: {
          olderTransferFee: { epoch: 1, maximumFee: 0, transferFeeBasisPoints: 20_000 },
          newerTransferFee: { epoch: 1, maximumFee: 0, transferFeeBasisPoints: 0 },
          transferFeeConfigAuthority: null,
        },
      },
      { extension: 'transferHook', state: { authority: null } },
      { extension: 'defaultAccountState', state: { accountState: 'paused' } },
      { state: {} },
      'transferHook',
    ];
    expect(extensionsOf(token2022(malformed))).toEqual({ ...noExtensions(), unreadable: malformed.length });
    expect(extensionsOf(token2022({ extension: 'nonTransferable' }))).toEqual({ ...noExtensions(), unreadable: 1 });
  });

  it('keeps the mint read and its authorities when the extensions cannot be read', () => {
    const account = parseMintAccount(
      mintAnswer({ owner: TOKEN_2022_PROGRAM_ID, mintAuthority: HOLDER, extensions: [{ extension: 'unparseableExtension' }] }),
    );
    expect(account).toMatchObject({ program: 'spl-token-2022', mintAuthority: HOLDER, freezeAuthority: null });
    expect(account.extensions.unreadable).toBe(1);
  });
});

describe('SolanaRpcClient: one request budget and one retry after HTTP 429', () => {
  /** A client on a fake clock: sleeping moves the clock, and every wait is recorded. */
  function pacedRpc(answers: Array<() => Response>, requestsPerSecond?: number) {
    let now = 0;
    const waits: number[] = [];
    const sleep = vi.fn(async (ms: number) => {
      waits.push(ms);
      now += ms;
    });
    let call = 0;
    const fetchMock = vi.fn<FetchLike>(async () => {
      const answer = answers[Math.min(call, answers.length - 1)];
      call += 1;
      if (!answer) throw new Error('no answer');
      return answer();
    });
    const rpc = new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: fetchMock, now: () => now, sleep, requestsPerSecond });
    return { rpc, fetchMock, waits };
  }
  const mintOk = () => new Response(JSON.stringify(mintAnswer()));
  const tooMany = (retryAfter?: string) =>
    () => new Response('{}', { status: 429, headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter } });

  it('defaults to 8 requests a second (config), under the 10 of a free Helius plan', () => {
    expect(RISK_CONFIG.solanaRpc.requestsPerSecond).toBe(8);
    expect(pacedRpc([mintOk]).rpc.requestsPerSecond).toBe(8);
  });

  it('sends at most its budget in a second: the 9th request waits for the window to pass', async () => {
    const { rpc, fetchMock, waits } = pacedRpc([mintOk]);
    await Promise.all(Array.from({ length: 9 }, () => rpc.getMintAccount(MINT)));
    expect(fetchMock).toHaveBeenCalledTimes(9);
    expect(waits).toEqual([1_000]);
  });

  it('shares the budget between mint reads and token account reads', async () => {
    const accounts = () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: [] } }));
    const { rpc, waits } = pacedRpc([accounts], 2);
    // Two calls for the wallet (one per token program), then the mint read waits.
    await rpc.getTokenAccounts(HOLDER);
    await failureOf(rpc.getMintAccount(MINT));
    expect(waits).toEqual([1_000]);
  });

  it('retries an HTTP 429 once, after its Retry-After, and returns the answer', async () => {
    const { rpc, fetchMock, waits } = pacedRpc([tooMany('2'), mintOk]);
    await expect(rpc.getMintAccount(MINT)).resolves.toMatchObject({ program: 'spl-token' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([2_000]);
  });

  it.each([
    ['missing', undefined, RISK_CONFIG.solanaRpc.retryAfterMs],
    ['zero', '0', RISK_CONFIG.solanaRpc.retryAfterMs],
    ['not a number', 'soon', RISK_CONFIG.solanaRpc.retryAfterMs],
    ['too long', '120', RISK_CONFIG.solanaRpc.maxRetryAfterMs],
  ])('waits a short, bounded time when Retry-After is %s', async (_case, header, expected) => {
    const { rpc, waits } = pacedRpc([tooMany(header), mintOk]);
    await rpc.getMintAccount(MINT);
    expect(waits).toEqual([expected]);
  });

  it('gives up with rate_limited after the second 429, without quoting the URL', async () => {
    const { rpc, fetchMock } = pacedRpc([tooMany('1'), tooMany('1')]);
    const error = await failureOf(rpc.getMintAccount(MINT));
    expect(error.kind).toBe('rate_limited');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(error.message).not.toContain('test-not-a-real-key');
  });
});
