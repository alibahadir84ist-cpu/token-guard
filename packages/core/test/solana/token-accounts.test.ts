import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../../src/coingecko/client';
import {
  SPL_TOKEN_PROGRAM_ID,
  SolanaRpcClient,
  SolanaRpcError,
  TOKEN_2022_PROGRAM_ID,
  parseTokenAccounts,
  walletHoldings,
  type TokenAccountBalance,
  type TokenProgram,
} from '../../src/solana/rpc';

/** Obviously fake: a provider URL with a key in it must never show up in an error. */
const FAKE_RPC_URL = 'https://rpc.example.invalid/?api-key=test-not-a-real-key-0000';
const WALLET = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const NFT = 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn';
const PYUSD = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo';

/** One token account as getTokenAccountsByOwner (jsonParsed) lists it, shaped like the documented answer. */
function tokenAccount(mint: string, amount: string, decimals: number, program: TokenProgram = 'spl-token') {
  return {
    pubkey: 'C2gJg6tKpQs41PRS1nC8aw3ZKNZK3HQQZGVrDFDup5nx',
    account: {
      owner: program === 'spl-token' ? SPL_TOKEN_PROGRAM_ID : TOKEN_2022_PROGRAM_ID,
      lamports: 2039280,
      executable: false,
      space: 165,
      data: {
        program,
        parsed: {
          type: 'account',
          info: {
            isNative: false,
            mint,
            owner: WALLET,
            state: 'initialized',
            tokenAmount: { amount, decimals, uiAmount: null, uiAmountString: '0' },
          },
        },
        space: 165,
      },
    },
  };
}

const answer = (value: unknown) => ({ jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value } });

/** An RPC that answers getTokenAccountsByOwner per token program. */
function rpcWith(byProgram: Record<string, unknown[]>) {
  const fetchMock = vi.fn<FetchLike>(async (_input, init) => {
    const request = JSON.parse(String(init?.body)) as { params: [string, { programId: string }] };
    return new Response(JSON.stringify(answer(byProgram[request.params[1].programId] ?? [])), { status: 200 });
  });
  return { fetchMock, rpc: new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: fetchMock }) };
}

describe('SolanaRpcClient.getTokenAccounts', () => {
  it('reads both token programs, one getTokenAccountsByOwner call each, with the jsonParsed encoding', async () => {
    const { fetchMock, rpc } = rpcWith({
      [SPL_TOKEN_PROGRAM_ID]: [tokenAccount(USDC, '2500000', 6)],
      [TOKEN_2022_PROGRAM_ID]: [tokenAccount(PYUSD, '1000000', 6, 'spl-token-2022')],
    });

    const accounts = await rpc.getTokenAccounts(WALLET);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
    for (const body of bodies) {
      expect(body.method).toBe('getTokenAccountsByOwner');
      expect((body.params as unknown[])[0]).toBe(WALLET);
      expect((body.params as unknown[])[2]).toEqual({ encoding: 'jsonParsed', commitment: 'confirmed' });
    }
    expect(bodies.map((body) => (body.params as Array<{ programId?: string }>)[1]?.programId)).toEqual([
      SPL_TOKEN_PROGRAM_ID,
      TOKEN_2022_PROGRAM_ID,
    ]);
    expect(accounts).toEqual([
      { mint: USDC, program: 'spl-token', amount: '2500000', decimals: 6 },
      { mint: PYUSD, program: 'spl-token-2022', amount: '1000000', decimals: 6 },
    ]);
  });

  it('gives an empty list for a wallet without token accounts', async () => {
    const { rpc } = rpcWith({});
    expect(await rpc.getTokenAccounts(WALLET)).toEqual([]);
  });

  it('never puts the RPC URL (and the key in it) in an error', async () => {
    for (const fetchMock of [
      vi.fn<FetchLike>(async () => {
        throw new TypeError(`fetch failed: ${FAKE_RPC_URL}`);
      }),
      vi.fn<FetchLike>(async () => new Response('nope', { status: 429 })),
      vi.fn<FetchLike>(async () => new Response('{"jsonrpc":"2.0","id":1,"error":{"code":-32602}}')),
    ]) {
      const rpc = new SolanaRpcClient({ url: FAKE_RPC_URL, fetch: fetchMock, sleep: async () => {} });
      const error: unknown = await rpc.getTokenAccounts(WALLET).catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(SolanaRpcError);
      expect(String(error)).not.toContain('example.invalid');
      expect(String(error)).not.toContain('not-a-real-key');
    }
  });
});

describe('parseTokenAccounts', () => {
  it('refuses an account it cannot read instead of leaving a balance out', () => {
    const wrongProgram = tokenAccount(USDC, '1', 6, 'spl-token-2022');
    const noAmount = tokenAccount(USDC, '1', 6);
    noAmount.account.data.parsed.info.tokenAmount.amount = '1.5';
    const notAnAccount = tokenAccount(USDC, '1', 6);
    notAnAccount.account.data.parsed.type = 'mint';
    for (const entry of [wrongProgram, noAmount, notAnAccount]) {
      expect(() => parseTokenAccounts(answer([entry]), 'spl-token')).toThrow(SolanaRpcError);
    }
    expect(() => parseTokenAccounts(answer(null), 'spl-token')).toThrow('no account list');
  });
});

describe('walletHoldings', () => {
  const account = (mint: string, amount: string, decimals: number): TokenAccountBalance => ({
    mint,
    program: 'spl-token',
    amount,
    decimals,
  });

  it('adds up the accounts of one mint, without float rounding', () => {
    const holdings = walletHoldings([
      account(BONK, '9007199254740993', 5),
      account(USDC, '1500000', 6),
      account(BONK, '7', 5),
    ]);
    expect(holdings.map(({ mint, amount }) => ({ mint, amount }))).toEqual([
      { mint: BONK, amount: '9007199254741000' },
      { mint: USDC, amount: '1500000' },
    ]);
    expect(holdings[1]?.uiAmount).toBe(1.5);
  });

  it('leaves out empty accounts and NFTs (decimals 0, exactly one), but not other whole-number tokens', () => {
    const holdings = walletHoldings([
      account(USDC, '0', 6),
      account(NFT, '1', 0),
      account(BONK, '2', 0),
      account(PYUSD, '1', 6),
    ]);
    expect(holdings.map(({ mint }) => mint)).toEqual([BONK, PYUSD]);
  });

  it('leaves out a mint whose accounts are all empty, even when there are several', () => {
    expect(walletHoldings([account(USDC, '0', 6), account(USDC, '0', 6)])).toEqual([]);
  });
});
