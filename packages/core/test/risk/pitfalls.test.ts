/**
 * One block per known data pitfall (docs/endpoints.md, "Caveat and handling" column). Each test pins
 * down how the engine handles the pitfall so a later change cannot silently reintroduce it.
 */
import { describe, expect, it } from 'vitest';
import { RISK_CONFIG } from '../../src/risk/config';
import { assessToken } from '../../src/risk/engine';
import { toTokenPerspective } from '../../src/risk/facts';
import type { RiskAssessment, RuleId } from '../../src/risk/types';
import {
  NOW,
  OTHER,
  SOL,
  TOKEN,
  USDC,
  coinData,
  daysAgo,
  feeConfig,
  holders,
  mintAccount,
  poolSections,
  snapshot,
  token2022Account,
  tokenInfo,
  trade,
  trades,
  unavailable,
} from './fixtures';

const assess = (...args: Parameters<typeof snapshot>) => assessToken(snapshot(...args), { now: NOW });
const MONERO = 'MoneroFake111111111111111111111111111111111';
const findingOf = (assessment: RiskAssessment, ruleId: RuleId) => {
  const found = assessment.findings.find((f) => f.ruleId === ruleId);
  if (!found) throw new Error(`no finding for ${ruleId}`);
  return found;
};
const noteCodes = (assessment: RiskAssessment, ruleId: RuleId) =>
  findingOf(assessment, ruleId).notes.map((note) => note.code);

describe('pitfall: open authority on issuer-controlled tokens (USDC)', () => {
  const openAuthorities = (overrides = {}) =>
    tokenInfo({
      coingecko_coin_id: 'usd-coin',
      gt_verified: true,
      mint_authority: 'yes',
      freeze_authority: 'yes',
      ...overrides,
    });

  it('scores an open authority on a verified stablecoin as info, not risk', () => {
    const result = assess({
      tokenInfo: openAuthorities(),
      coinData: coinData(['Stablecoins', 'USD Stablecoin', 'Solana Ecosystem']),
    });

    for (const ruleId of ['mintAuthority', 'freezeAuthority'] as const) {
      const finding = findingOf(result, ruleId);
      expect(finding.status).toBe('info');
      expect(finding.level).toBe(RISK_CONFIG.issuerControl.issuerControlledLevel);
      expect(finding.floor?.triggered).toBe(false);
      expect(finding.notes[0]).toMatchObject({
        code: 'ISSUER_CONTROLLED',
        params: { category: 'Stablecoins', gtVerified: true },
      });
    }
    expect(result.score).toBe(0);
  });

  it('keeps it a risk for a listed, verified meme coin (verification alone is not an exemption)', () => {
    const result = assess({
      tokenInfo: openAuthorities(),
      coinData: coinData(['Meme', 'Solana Meme', 'Solana Ecosystem']),
    });

    expect(findingOf(result, 'mintAuthority')).toMatchObject({ status: 'risk', level: 1 });
    expect(findingOf(result, 'freezeAuthority')).toMatchObject({ status: 'risk', level: 1 });
    expect(result.score).toBeGreaterThanOrEqual(RISK_CONFIG.rules.freezeAuthority.floor?.minScore ?? 0);
  });

  it('cancels the exemption when a meme category appears next to an issuer category', () => {
    const result = assess({
      tokenInfo: openAuthorities(),
      coinData: coinData(['Stablecoins', 'Meme']),
    });
    expect(findingOf(result, 'mintAuthority').status).toBe('risk');
  });

  it.each([
    ['no issuer-type category', ['Solana Ecosystem', 'Decentralized Finance (DeFi)'], true],
    ['issuer category but not GT-verified', ['Stablecoins'], false],
    ["the issuer's own token (Stablecoin Issuer)", ['Stablecoin Issuer'], true],
  ])('keeps it a risk with %s', (_label, categories, gtVerified) => {
    const result = assess({
      tokenInfo: openAuthorities({ gt_verified: gtVerified }),
      coinData: coinData(categories),
    });
    expect(findingOf(result, 'mintAuthority').status).toBe('risk');
  });

  it('stays a risk, and says so, when the category lookup failed', () => {
    const result = assess({
      tokenInfo: openAuthorities(),
      coinData: unavailable('coin-data', 'rate_limited'),
    });
    const finding = findingOf(result, 'freezeAuthority');
    expect(finding.status).toBe('risk');
    expect(finding.notes).toContainEqual({
      code: 'ISSUER_STATUS_UNKNOWN',
      params: { reason: 'rate_limited' },
    });
  });

  it('reports a missing authority value as unknown, never as safe', () => {
    // No Solana RPC to fill it in.
    const result = assess({
      tokenInfo: tokenInfo({ mint_authority: null }),
      mintAccount: unavailable('solana-rpc-mint-account', 'skipped'),
    });
    expect(findingOf(result, 'mintAuthority')).toMatchObject({
      status: 'unknown',
      level: null,
      unknownReason: 'missing_field',
    });
  });
});

describe('pitfall: CoinGecko leaves an authority empty -> mint account (Solana RPC)', () => {
  const HOLDER = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';
  const emptyAuthorities = tokenInfo({ mint_authority: null, freeze_authority: '' });

  it('fills a closed authority from the mint account and names it as the source', () => {
    const result = assess({ tokenInfo: emptyAuthorities, mintAccount: mintAccount() });
    for (const [ruleId, field] of [
      ['mintAuthority', 'mintAuthority'],
      ['freezeAuthority', 'freezeAuthority'],
    ] as const) {
      const finding = findingOf(result, ruleId);
      expect(finding).toMatchObject({ status: 'ok', level: 0 });
      expect(finding.measured).toMatchObject({ [field]: null, tokenProgram: 'spl-token' });
      expect(finding.sources).toEqual([
        { endpointId: 'solana-rpc-mint-account', path: `getAccountInfo/${TOKEN}`, fields: [field] },
      ]);
      expect(finding.notes).toEqual([{ code: 'AUTHORITY_FROM_RPC', params: { program: 'spl-token' } }]);
    }
  });

  it('scores an authority the mint account shows open as risk, with its floor', () => {
    const result = assess({
      tokenInfo: emptyAuthorities,
      mintAccount: mintAccount({ program: 'spl-token-2022', freezeAuthority: HOLDER }),
    });
    const finding = findingOf(result, 'freezeAuthority');
    expect(finding).toMatchObject({ status: 'risk', level: 1, measured: { freezeAuthority: HOLDER } });
    expect(finding.floor).toMatchObject({ triggered: true, reason: 'OPEN_FREEZE_AUTHORITY' });
    expect(finding.sources[0]?.endpointId).toBe('solana-rpc-mint-account');
    expect(noteCodes(result, 'freezeAuthority')).toContain('AUTHORITY_FROM_RPC');
    expect(result.score).toBeGreaterThanOrEqual(RISK_CONFIG.rules.freezeAuthority.floor?.minScore ?? Infinity);
  });

  it('keeps CoinGecko first when it states the authority', () => {
    const result = assess({
      tokenInfo: tokenInfo({ mint_authority: 'no', freeze_authority: 'no' }),
      mintAccount: mintAccount({ mintAuthority: HOLDER }),
    });
    expect(findingOf(result, 'mintAuthority')).toMatchObject({ status: 'ok', measured: { mint_authority: 'no' } });
    expect(noteCodes(result, 'mintAuthority')).not.toContain('AUTHORITY_FROM_RPC');
  });

  it('stays unknown, never safe, when neither source has the authority', () => {
    const notSet = assess({ tokenInfo: emptyAuthorities, mintAccount: unavailable('solana-rpc-mint-account', 'skipped') });
    const failed = assess({
      tokenInfo: emptyAuthorities,
      mintAccount: unavailable('solana-rpc-mint-account', 'rate_limited'),
    });
    expect(findingOf(notSet, 'mintAuthority')).toMatchObject({ status: 'unknown', unknownReason: 'missing_field' });
    // The mint account is only named as a source when it was really asked.
    expect(findingOf(notSet, 'mintAuthority').sources.map((s) => s.endpointId)).toEqual(['token-info']);
    expect(findingOf(failed, 'mintAuthority')).toMatchObject({ status: 'unknown', unknownReason: 'rate_limited' });
    expect(findingOf(failed, 'mintAuthority').sources.map((s) => s.endpointId)).toEqual([
      'token-info',
      'solana-rpc-mint-account',
    ]);
    for (const result of [notSet, failed]) {
      expect(result.range.max).toBeGreaterThanOrEqual(RISK_CONFIG.rules.freezeAuthority.floor?.minScore ?? Infinity);
    }
  });
});

describe('pitfall: inflated pool reserves (wash-traded pairs) -> exit liquidity', () => {
  // Shape seen live for USDC on 2026-12-05 (pools/multi?include_composition=true):
  // MONERO / USDC reported a reserve of ~8.1B $, of which ~120 $ was USDC; SOL / USDC held ~12.56M $
  // of SOL and ~1.16M $ of USDC. The queried token is USDC.
  const usdcSnapshot = () =>
    assess(
      poolSections([
        {
          address: 'MONERO_USDC',
          name: 'MONERO / USDC',
          token: USDC,
          side: 'quote',
          pair: MONERO,
          reserve: '8101152754',
          volume: '1000000',
          priceChange: '-95',
          buys: 5_000,
          sells: 9_000,
        },
        {
          address: 'SOL_USDC',
          name: 'SOL / USDC',
          token: USDC,
          side: 'quote',
          pair: SOL,
          reserve: '13714641',
          exitUsd: '12558191',
          ownUsd: '1156449',
          priceChange: '0.01',
          buys: 100,
          sells: 100,
        },
      ]),
      'pro',
      USDC,
    );

  it('eliminates a MONERO/USDC-style wash pool: an untrusted counterpart never counts', () => {
    const exit = findingOf(usdcSnapshot(), 'exitLiquidity');
    // Only the SOL side of SOL / USDC: not the 8.1B $ MONERO pool, not USDC's own 1.16M $ side.
    expect(exit.measured).toMatchObject({
      exitLiquidityUsd: 12_558_191,
      poolsCounted: 1,
      poolsNotCounted: 1,
      referencePoolAddress: 'SOL_USDC',
    });
    expect(exit.level).toBe(0);
    const notCounted = exit.notes.find((note) => note.code === 'POOLS_NOT_COUNTED');
    expect(notCounted?.params).toMatchObject({
      count: 1,
      largest: [expect.objectContaining({ address: 'MONERO_USDC', counterpartMint: MONERO, reserveUsd: 8_101_152_754 })],
    });
  });

  it('reads pool-level signals from the reference pool and trusted pairs only', () => {
    const result = usdcSnapshot();
    expect(findingOf(result, 'priceChange24h')).toMatchObject({
      level: 0,
      measured: { priceChangePercent: 0.01 },
      notes: [{ code: 'MEASURED_IN_POOL', params: { name: 'SOL / USDC', address: 'SOL_USDC' } }],
    });
    // MONERO / USDC's 5000 buys / 9000 sells are left out.
    expect(findingOf(result, 'sellPressurePools').measured).toMatchObject({ buys: 100, sells: 100, pools: 1 });
  });

  it("never counts the queried token's own side: a thin SOL side means thin exit liquidity", () => {
    const result = assess(poolSections([{ address: 'P', exitUsd: '4000', ownUsd: '90000000', reserve: '90004000' }]));
    const exit = findingOf(result, 'exitLiquidity');
    expect(exit).toMatchObject({ level: 1, measured: expect.objectContaining({ exitLiquidityUsd: 4000 }) });
    expect(result.floorsApplied).toContainEqual({
      ruleId: 'exitLiquidity',
      minScore: 50,
      reason: 'LOW_EXIT_LIQUIDITY',
    });
  });

  it('measures 0 when no pool is paired with a trusted quote token, without claiming a pull', () => {
    const result = assess(poolSections([{ address: 'P', pair: OTHER, reserve: '50000000' }]));
    expect(findingOf(result, 'exitLiquidity')).toMatchObject({
      status: 'risk',
      level: 1,
      measured: expect.objectContaining({ exitLiquidityUsd: 0, trustedPairPools: 0 }),
    });
    // Not a pull: the missing-exit floor (high band), with the reason that says what was observed.
    expect(result.floorsApplied).toContainEqual({ ruleId: 'exitLiquidity', minScore: 60, reason: 'NO_TRUSTED_EXIT' });
    expect(result.floorsApplied.map((floor) => floor.reason)).not.toContain('LIQUIDITY_PULLED');
    expect(result.band).toBe('high');
  });

  it('treats a failed composition lookup as unknown, never falling back to reserve_in_usd', () => {
    const result = assess(
      poolSections([{ address: 'P' }], { composition: unavailable('pools-multi', 'rate_limited') }),
    );
    expect(findingOf(result, 'exitLiquidity')).toMatchObject({
      status: 'unknown',
      unknownReason: 'rate_limited',
    });
    // The missing data could hide the strongest exit floor (liquidity pulled): the range reaches it.
    expect(result.range.max).toBeGreaterThanOrEqual(80);
  });

  it('treats absent composition fields (e.g. keyless response) as unknown', () => {
    const result = assess(poolSections([{ address: 'P', exitUsd: null }]), 'keyless');
    expect(findingOf(result, 'exitLiquidity')).toMatchObject({
      status: 'unknown',
      unknownReason: 'missing_field',
    });
  });

  it('reports a lower bound when only some trusted pools have composition', () => {
    const result = assess(poolSections([{ address: 'A', exitUsd: '3000000' }, { address: 'B', exitUsd: null }]));
    const exit = findingOf(result, 'exitLiquidity');
    expect(exit.measured).toMatchObject({ exitLiquidityUsd: 3_000_000, poolsWithoutComposition: 1 });
    expect(exit.notes).toContainEqual({
      code: 'EXIT_LIQUIDITY_PARTIAL',
      params: { poolsWithoutComposition: 1, poolsWithoutVolume: 0, reason: 'not_returned' },
    });
  });

  it('reads only composition fields from pools/multi (its transactions are base-token figures)', () => {
    // The composition fixture carries 999999 buys and -99% price change; they must be ignored.
    const result = assess(poolSections([{ address: 'P', side: 'quote', buys: 10, sells: 90 }]));
    expect(findingOf(result, 'sellPressurePools').measured).toMatchObject({ buys: 10, sells: 90 });
    expect(findingOf(result, 'priceChange24h').measured).toMatchObject({ priceChangePercent: 2 });
  });
});

describe('pitfall: CoinGecko answers 404 for an address it lists no pool for -> "no pools" only for a known token', () => {
  // Measured on 2026-12-05: for an address CoinGecko does not list, every onchain endpoint answers 404,
  // the token pools endpoint included. A real mint without a pool and a wallet address look the same.
  const NO_POOLS_FLOOR = { ruleId: 'exitLiquidity', minScore: 60, reason: 'NO_POOLS' };
  const noPoolList = (reason: 'not_found' | 'rate_limited' = 'not_found') => ({
    topPools: unavailable<never>('top-pools-by-token', reason),
    poolComposition: unavailable<never>('pools-multi', 'skipped'),
  });
  const unlisted = {
    tokenInfo: unavailable<never>('token-info', 'not_found'),
    tokenData: unavailable<never>('token-data', 'not_found'),
  };

  it('rates an empty pool list high risk: nowhere to sell, so exit liquidity is 0', () => {
    const result = assess(poolSections([]));
    expect(findingOf(result, 'exitLiquidity')).toMatchObject({
      status: 'risk',
      level: 1,
      measured: { exitLiquidityUsd: 0, poolsScanned: 0, trustedPairPools: 0 },
    });
    expect(result.floorsApplied).toContainEqual(NO_POOLS_FLOOR);
    expect(result.band).toBe('high');
  });

  it('reads a 404 from the token pools endpoint as no pools when CoinGecko knows the token', () => {
    const result = assess(noPoolList());
    expect(result.floorsApplied).toContainEqual(NO_POOLS_FLOOR);
    expect(result.band).toBe('high');
  });

  it('reads it the same way when only the mint account (Solana RPC) shows that the address is a token', () => {
    const result = assess({ ...unlisted, ...noPoolList(), mintAccount: mintAccount() });
    expect(result.floorsApplied).toContainEqual(NO_POOLS_FLOOR);
    expect(result.band).toBe('high');
  });

  it('keeps a 404 unknown when nothing shows that the address is a token: it may be a wallet', () => {
    const result = assess({
      ...unlisted,
      ...noPoolList(),
      mintAccount: unavailable<never>('solana-rpc-mint-account', 'skipped'),
    });
    expect(findingOf(result, 'exitLiquidity')).toMatchObject({ status: 'unknown', unknownReason: 'not_found' });
    expect(result.floorsApplied.map((floor) => floor.reason)).not.toContain('NO_POOLS');
  });

  it('never reads another failure of the pool list as no pools', () => {
    const result = assess(noPoolList('rate_limited'));
    expect(findingOf(result, 'exitLiquidity')).toMatchObject({ status: 'unknown', unknownReason: 'rate_limited' });
    expect(result.floorsApplied.map((floor) => floor.reason)).not.toContain('NO_POOLS');
  });
});

describe('pitfall: dead pools with stale or one-sided reserves (no 24h volume) -> active pools only', () => {
  // Measured on Bonk (docs/endpoints.md, Note 9): a Bonk / USDC pool with zero 24h volume held about
  // $220k on its USDC side and a Bonk / USDT pool with a $98k reserve had $126 of USDT.
  const deadAndLive = () =>
    assess(
      poolSections([
        { address: 'LIVE', name: 'TST / SOL', exitUsd: '40000', priceChange: '-30' },
        { address: 'DEAD', name: 'TST / USDC', pair: USDC, volume: '0.0', exitUsd: '900000', priceChange: '0', sus: 25 },
      ]),
    );

  it('never counts a trusted pool without 24h volume, whatever its reserve', () => {
    const exit = findingOf(deadAndLive(), 'exitLiquidity');
    expect(exit.measured).toMatchObject({
      exitLiquidityUsd: 40_000,
      trustedPairPools: 2,
      inactivePairPools: 1,
      poolsCounted: 1,
    });
    expect(exit.notes).toContainEqual({
      code: 'INACTIVE_POOLS_NOT_COUNTED',
      params: { count: 1, largest: [expect.objectContaining({ address: 'DEAD', volumeH24Usd: 0 })] },
    });
    // The step for "below $50,000", not the one the dead pool's $900k would reach.
    expect(exit.step).toMatchObject({ compare: 'below', threshold: 50_000 });
  });

  it('picks the reference pool among active pools only, so the price comes from a traded pool', () => {
    const result = deadAndLive();
    expect(findingOf(result, 'exitLiquidity').measured).toMatchObject({ referencePoolAddress: 'LIVE' });
    expect(findingOf(result, 'priceChange24h')).toMatchObject({
      status: 'risk',
      measured: { priceChangePercent: -30 },
      notes: [{ code: 'MEASURED_IN_POOL', params: { name: 'TST / SOL', address: 'LIVE' } }],
    });
  });

  it('still reads community reports on a dead trusted pool: a report is a warning either way', () => {
    expect(findingOf(deadAndLive(), 'communityReports')).toMatchObject({ status: 'risk', measured: { susReports: 25 } });
  });

  it('says "no trades in 24 hours", not "liquidity pulled", when every trusted pool is inactive but still full', () => {
    const result = assess(poolSections([{ address: 'DEAD', volume: '0', exitUsd: '900000' }]));
    expect(findingOf(result, 'exitLiquidity')).toMatchObject({
      status: 'risk',
      level: 1,
      // The idle pool's $900k is shown apart; it never becomes the exit liquidity value.
      measured: expect.objectContaining({
        exitLiquidityUsd: 0,
        idleExitLiquidityUsd: 900_000,
        trustedPairPools: 1,
        inactivePairPools: 1,
        poolsCounted: 0,
      }),
    });
    expect(result.floorsApplied).toContainEqual({ ruleId: 'exitLiquidity', minScore: 60, reason: 'NO_ACTIVE_EXIT' });
    // An idle exit is high risk; the critical floor (80) stays for pulled liquidity.
    expect(result.score).toBeGreaterThanOrEqual(60);
    expect(result.band).toBe('high');
    // No trade is a measurement: the volume and price rules say so, they are not unknown.
    for (const ruleId of ['volumeToLiquidity', 'priceChange24h'] as const) {
      expect(findingOf(result, ruleId)).toMatchObject({ status: 'ok', level: 0, measured: { noTrades24h: true } });
    }
  });

  it('keeps "liquidity pulled", and its critical floor, when an active trusted pool exists but is drained', () => {
    const result = assess(
      poolSections([
        { address: 'DRAINED', exitUsd: '0.5' },
        { address: 'DEAD', pair: USDC, volume: '0', exitUsd: '900000' },
      ]),
    );
    expect(result.floorsApplied).toContainEqual({ ruleId: 'exitLiquidity', minScore: 80, reason: 'LIQUIDITY_PULLED' });
  });

  it('treats an unreadable volume as unknown activity: not counted, not inactive, and a lower bound', () => {
    const result = assess(
      poolSections([
        { address: 'LIVE', exitUsd: '3000000' },
        { address: 'NO_VOLUME', pair: USDC, volume: null },
      ]),
    );
    const exit = findingOf(result, 'exitLiquidity');
    expect(exit.measured).toMatchObject({ exitLiquidityUsd: 3_000_000, poolsWithoutVolume: 1, inactivePairPools: 0 });
    expect(exit.notes).toContainEqual({
      code: 'EXIT_LIQUIDITY_PARTIAL',
      params: { poolsWithoutComposition: 0, poolsWithoutVolume: 1, reason: 'volume_unreadable' },
    });
  });

  it('is unknown, never 0, when the only trusted pool has an unreadable volume', () => {
    const result = assess(poolSections([{ address: 'NO_VOLUME', volume: null }]));
    expect(findingOf(result, 'exitLiquidity')).toMatchObject({ status: 'unknown', unknownReason: 'missing_field' });
    expect(result.floorsApplied).toEqual([]);
    expect(result.range.max).toBeGreaterThanOrEqual(80);
  });

  it('gives an exact exit liquidity when the scan stopped where the active pools end', () => {
    const result = assess(poolSections([{ address: 'LIVE' }], { scan: 'active_pools_ended' }));
    expect(noteCodes(result, 'exitLiquidity')).not.toContain('POOL_SCAN_INCOMPLETE');
    expect(noteCodes(result, 'sellPressurePools')).not.toContain('POOL_SCAN_INCOMPLETE');
    // Pool age reads every pool, so for it the scan is still incomplete.
    expect(findingOf(result, 'poolAge').notes).toContainEqual({
      code: 'POOL_SCAN_INCOMPLETE',
      params: { scope: 'all', poolsScanned: 1, pagesFetched: 1, stopReason: 'active_pools_ended' },
    });
  });

  it('gives a lower bound when the page budget ran out before the active pools ended', () => {
    const result = assess(poolSections([{ address: 'LIVE' }], { scan: 'page_limit' }));
    expect(findingOf(result, 'exitLiquidity').notes).toContainEqual({
      code: 'POOL_SCAN_INCOMPLETE',
      params: { scope: 'active', poolsScanned: 1, pagesFetched: 20, stopReason: 'page_limit' },
    });
  });
});

describe('pitfall: liquidity pulled, then trading stopped -> the trusted side left in idle pools decides', () => {
  // Measured on NIGHT (docs/endpoints.md, Note 9): the liquidity was pulled and a day later its pools
  // had no trades. Looking at active pools alone, the tool "forgot" the pull (80 -> 60).
  const reasons = (result: RiskAssessment) => result.floorsApplied.map((floor) => floor.reason);
  const drainedAndIdle = () =>
    poolSections([
      { address: 'DRAINED_SOL', volume: '0', exitUsd: '0.5' },
      { address: 'DRAINED_USDC', pair: USDC, volume: '0', exitUsd: '12' },
    ]);

  it('keeps "liquidity pulled" (80) when every trusted pool is drained and has no trades', () => {
    const result = assess(drainedAndIdle());
    expect(result.floorsApplied).toContainEqual({ ruleId: 'exitLiquidity', minScore: 80, reason: 'LIQUIDITY_PULLED' });
    expect(reasons(result)).not.toContain('NO_ACTIVE_EXIT');
    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.band).toBe('critical');
    // What is left is shown apart; the exit liquidity value still comes from active pools only.
    expect(findingOf(result, 'exitLiquidity').measured).toMatchObject({
      exitLiquidityUsd: 0,
      idleExitLiquidityUsd: 12.5,
      inactivePairPools: 2,
      poolsCounted: 0,
      referencePoolAddress: null,
    });
  });

  it('keeps "no trades" (60) when the idle trusted pools still hold real liquidity together', () => {
    const result = assess(
      poolSections([
        { address: 'DRAINED_SOL', volume: '0', exitUsd: '0.5' },
        { address: 'FULL_USDC', pair: USDC, volume: '0', exitUsd: '250000' },
      ]),
    );
    expect(result.floorsApplied).toContainEqual({ ruleId: 'exitLiquidity', minScore: 60, reason: 'NO_ACTIVE_EXIT' });
    expect(reasons(result)).not.toContain('LIQUIDITY_PULLED');
    expect(result.band).toBe('high');
    expect(findingOf(result, 'exitLiquidity').measured).toMatchObject({ idleExitLiquidityUsd: 250_000.5 });
  });

  it.each([
    ['the scan stopped before the end of the pool list', { scan: 'active_pools_ended' as const }],
    ['the composition of the idle pools could not be read', { composition: unavailable<never>('pools-multi', 'rate_limited') }],
  ])('keeps "no trades" (60) for the score, but lifts the top of the range to 80, when the leftovers are not known: %s', (_case, options) => {
    const result = assess(poolSections([{ address: 'DRAINED_SOL', volume: '0', exitUsd: '0.5' }], options));
    const exit = findingOf(result, 'exitLiquidity');
    expect(exit.measured).toMatchObject({ idleExitLiquidityUsd: null });
    expect(reasons(result)).toContain('NO_ACTIVE_EXIT');
    expect(reasons(result)).not.toContain('LIQUIDITY_PULLED');
    // What was not read could be empty: "liquidity pulled" if the unknowns turn out worst.
    expect(exit.possibleFloor).toEqual({ minScore: 80, reason: 'LIQUIDITY_PULLED' });
    expect(result.score).toBeLessThan(80);
    expect(result.range.max).toBeGreaterThanOrEqual(80);
  });

  it('does not lift the top of the range when what could be read already holds real liquidity', () => {
    const result = assess(
      poolSections([{ address: 'FULL_SOL', volume: '0', exitUsd: '250000' }], { scan: 'active_pools_ended' }),
    );
    const exit = findingOf(result, 'exitLiquidity');
    expect(exit.measured).toMatchObject({ idleExitLiquidityUsd: null });
    expect(exit.possibleFloor).toBeUndefined();
    expect(result.range.max).toBeLessThan(80);
  });

  it('sets no possible floor once the leftovers are known', () => {
    expect(findingOf(assess(drainedAndIdle()), 'exitLiquidity').possibleFloor).toBeUndefined();
    const full = assess(poolSections([{ address: 'FULL_SOL', volume: '0', exitUsd: '250000' }]));
    expect(findingOf(full, 'exitLiquidity').possibleFloor).toBeUndefined();
  });

  it('counts "no trades in the last 24 hours" as known data: the share of the check is not lowered', () => {
    const result = assess({ ...drainedAndIdle(), tokenTrades: trades([]) });
    for (const ruleId of ['sellPressurePools', 'sellPressureTrades', 'volumeToLiquidity', 'priceChange24h'] as const) {
      expect(findingOf(result, ruleId)).toMatchObject({ status: 'ok', level: 0, measured: { noTrades24h: true } });
    }
    expect(result.confidence).toBe(assess().confidence);
  });

  it.each([
    ['the only trusted pool has an unreadable volume', [{ address: 'NO_VOLUME', volume: null }]],
    [
      'an untrusted pool still trades',
      [
        { address: 'IDLE_SOL', volume: '0', exitUsd: '0.5' },
        { address: 'BUSY_OTHER', pair: OTHER, volume: '50000' },
      ],
    ],
  ])('never says "no trades" when %s: the rules stay as they were', (_case, specs) => {
    const result = assess(poolSections(specs));
    for (const ruleId of ['sellPressurePools', 'volumeToLiquidity', 'priceChange24h'] as const) {
      const finding = findingOf(result, ruleId);
      expect(finding.measured.noTrades24h, ruleId).toBeUndefined();
      // Sell pressure still reads its own 24h counts; volume and price have nothing to go on.
      if (ruleId !== 'sellPressurePools') expect(finding.status, ruleId).toBe('unknown');
    }
  });

  it('never calls a token without trusted-pair pools "no trades": that stays unknown or not applicable', () => {
    const result = assess(poolSections([{ address: 'OTHER_PAIR', pair: OTHER, volume: '0' }]));
    for (const ruleId of ['volumeToLiquidity', 'priceChange24h'] as const) {
      expect(findingOf(result, ruleId).measured.noTrades24h).toBeUndefined();
    }
  });
});

describe('pitfall: pool age', () => {
  it('uses the oldest pool_created_at across all pools, including ones left out of exit liquidity', () => {
    const result = assess(
      poolSections([
        { address: 'YOUNG', createdAt: daysAgo(10) },
        { address: 'OLD_FAKE', pair: OTHER, reserve: '9000000000', volume: '1', createdAt: daysAgo(500) },
      ]),
    );
    const age = findingOf(result, 'poolAge');
    expect(age.measured).toMatchObject({ oldestPoolAddress: 'OLD_FAKE' });
    expect(age.measured.ageDays).toBeCloseTo(500);
    expect(age.level).toBe(0);
  });

  it('says "unknown" when no pool has a creation date', () => {
    const result = assess(poolSections([{ address: 'P', createdAt: null }]));
    expect(findingOf(result, 'poolAge')).toMatchObject({ status: 'unknown', unknownReason: 'missing_field' });
  });

  it('marks the age as a lower bound and reports an incomplete pool scan', () => {
    const result = assess(poolSections([{ address: 'P' }], { scan: 'page_limit' }));
    const age = findingOf(result, 'poolAge');
    expect(age.notes).toContainEqual({
      code: 'AGE_IS_LOWER_BOUND',
      params: { poolsScanned: 1, scanComplete: false },
    });
    expect(noteCodes(result, 'poolAge')).toContain('POOL_SCAN_INCOMPLETE');
  });
});

describe('pitfall: sell pressure direction', () => {
  it('derives trade direction from token addresses and ignores `kind`', () => {
    // Every trade sells the token while `kind` says "buy" (kind refers to the pool's base token).
    const sells = Array.from({ length: 12 }, () => trade({ direction: 'sell', usd: 100, kind: 'buy' }));
    const result = assess({ tokenTrades: trades(sells) });

    const finding = findingOf(result, 'sellPressureTrades');
    expect(finding.measured).toMatchObject({ buyCount: 0, sellCount: 12, sellShareUsd: 1 });
    expect(finding.level).toBe(1);
  });

  it('shows the time window the trades cover', () => {
    const list = [
      ...Array.from({ length: 6 }, () => trade({ direction: 'buy', usd: 50, at: '2026-12-05T11:00:00Z' })),
      ...Array.from({ length: 6 }, () => trade({ direction: 'sell', usd: 50, at: '2026-12-05T11:00:03Z' })),
    ];
    const result = assess({ tokenTrades: trades(list) });
    expect(findingOf(result, 'sellPressureTrades').notes).toContainEqual({
      code: 'TRADES_WINDOW',
      params: { from: '2026-12-05T11:00:00Z', to: '2026-12-05T11:00:03Z', seconds: 3, trades: 12 },
    });
  });

  it('skips anomalous trades and treats a tiny sample as unknown', () => {
    const list = [
      ...Array.from({ length: 3 }, () => trade({ direction: 'sell', usd: 100 })),
      ...Array.from({ length: 20 }, () => trade({ direction: 'sell', usd: 100, anomalous: true })),
    ];
    const result = assess({ tokenTrades: trades(list) });
    const finding = findingOf(result, 'sellPressureTrades');
    expect(finding).toMatchObject({ status: 'unknown', unknownReason: 'insufficient_sample' });
    expect(finding.notes).toContainEqual({ code: 'ANOMALOUS_TRADES_SKIPPED', params: { count: 20 } });
  });

  describe('short trade window (300 trades can cover only seconds on a busy token)', () => {
    const POOLS_BALANCED = poolSections([{ address: 'P', buys: 100, sells: 100 }]);
    const allSells = (spanSeconds: number) =>
      trades(
        Array.from({ length: 20 }, (_, i) =>
          trade({
            direction: 'sell',
            usd: 100,
            at: new Date(NOW.getTime() - 3_600_000 - (spanSeconds * 1000 * i) / 19).toISOString(),
          }),
        ),
      );
    const tradesFinding = (spanSeconds: number) =>
      findingOf(assess({ ...POOLS_BALANCED, tokenTrades: allSells(spanSeconds) }), 'sellPressureTrades');

    it('makes the 24h pool counts the main source and lowers the trades weight below 1 hour', () => {
      const result = assess({ ...POOLS_BALANCED, tokenTrades: allSells(3) });
      const tradesSignal = findingOf(result, 'sellPressureTrades');
      const poolsSignal = findingOf(result, 'sellPressurePools');
      expect(tradesSignal).toMatchObject({
        level: 1,
        weight: RISK_CONFIG.rules.sellPressureTrades.shortWindow.weight,
      });
      expect(poolsSignal.weight).toBe(RISK_CONFIG.rules.sellPressurePools.weight);
      expect(poolsSignal.weight).toBeGreaterThan(tradesSignal.weight);
      expect(tradesSignal.notes).toContainEqual({
        code: 'TRADES_SUPPORTING_ONLY',
        params: { windowSeconds: 3, minWindowSeconds: 3600 },
      });
    });

    it('keeps showing the window the trades cover', () => {
      expect(tradesFinding(3).notes).toContainEqual(
        expect.objectContaining({ code: 'TRADES_WINDOW', params: expect.objectContaining({ seconds: 3 }) }),
      );
    });

    it('treats exactly 1 hour as long enough: full weight, no supporting note', () => {
      const finding = tradesFinding(3600);
      expect(finding.weight).toBe(RISK_CONFIG.rules.sellPressureTrades.weight);
      expect(finding.notes.map((note) => note.code)).not.toContain('TRADES_SUPPORTING_ONLY');
    });

    it('lets the same one-sided trades move the score less when they span seconds, not hours', () => {
      const short = assess({ ...POOLS_BALANCED, tokenTrades: allSells(3) });
      const long = assess({ ...POOLS_BALANCED, tokenTrades: allSells(2 * 3600) });
      expect(short.score).toBeLessThan(long.score ?? 0);
    });

    it('keeps the full weight when the window is unknown (trades unavailable)', () => {
      const result = assess({ tokenTrades: unavailable('token-trades', 'requires_api_key') });
      expect(findingOf(result, 'sellPressureTrades')).toMatchObject({
        status: 'unknown',
        weight: RISK_CONFIG.rules.sellPressureTrades.weight,
      });
    });
  });

  it('uses token-pools counts as they are: that endpoint already speaks for the queried token', () => {
    // The token is the QUOTE token here; flipping again would turn 90% sells into 90% buys.
    const result = assess(poolSections([{ address: 'Q', side: 'quote', buys: 10, sells: 90 }]));
    const finding = findingOf(result, 'sellPressurePools');
    expect(finding.measured).toMatchObject({ buys: 10, sells: 90 });
    expect(finding.level).toBe(1);
    expect(finding.notes).toContainEqual(
      expect.objectContaining({
        code: 'POOL_COUNTS_WINDOW',
        params: expect.objectContaining({ window: 'h24', quoteSidePools: 1, perspective: 'queried_token' }),
      }),
    );
  });

  it('flips base-token counts when the token is the quote token', () => {
    expect(toTokenPerspective(256, 32, 'quote', 'base_token')).toEqual({ buys: 32, sells: 256 });
    expect(toTokenPerspective(256, 32, 'base', 'base_token')).toEqual({ buys: 256, sells: 32 });
    expect(toTokenPerspective(256, 32, 'quote', 'queried_token')).toEqual({ buys: 256, sells: 32 });
    expect(toTokenPerspective(256, 32, 'unknown', 'base_token')).toBeNull();
  });
});

describe('pitfall: top holders may be exchanges or pools', () => {
  it('always adds the caveat and ignores labels', () => {
    const plain = assess({ topHolders: holders(Array.from({ length: 10 }, () => ({ percentage: '9' }))) });
    const labelled = assess({
      topHolders: holders(Array.from({ length: 10 }, () => ({ percentage: '9', label: 'Binance' }))),
    });

    expect(noteCodes(plain, 'holderConcentration')).toContain('TOP_HOLDERS_MAY_BE_EXCHANGES_OR_POOLS');
    expect(findingOf(labelled, 'holderConcentration')).toEqual(findingOf(plain, 'holderConcentration'));
  });

  it('falls back to the top holders list when the token info distribution is missing', () => {
    const result = assess({
      tokenInfo: tokenInfo({ holders: null }),
      topHolders: holders(Array.from({ length: 10 }, () => ({ percentage: '7' }))),
    });
    const finding = findingOf(result, 'holderConcentration');
    expect(finding.measured.top10Percent).toBeCloseTo(70);
    expect(finding.level).toBe(0.75);
    expect(finding.notes.map((n) => n.code)).toEqual([
      'TOP_HOLDERS_MAY_BE_EXCHANGES_OR_POOLS',
      'HOLDERS_FROM_TOP_HOLDERS',
    ]);
  });
});

describe('pitfall: Token-2022 extensions that look set but are not, and ones the node cannot decode', () => {
  const HOLDER = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';
  const extensions = (assessment: RiskAssessment) => findingOf(assessment, 'tokenExtensions');

  it('a transfer hook extension with no program (PYUSD) is no hook: no risk, but its authority can set one', () => {
    const result = assess({
      mintAccount: token2022Account({ names: ['transferHook'], transferHook: { program: null, authority: HOLDER } }),
    });
    expect(extensions(result)).toMatchObject({
      status: 'ok',
      level: 0,
      measured: { transferHookProgram: null, transferHookAuthority: HOLDER },
    });
  });

  it('a delegate extension with a null delegate is no permanent delegate: no floor', () => {
    const result = assess({ mintAccount: token2022Account({ names: ['permanentDelegate'], permanentDelegate: null }) });
    expect(extensions(result)).toMatchObject({ status: 'ok', floor: { triggered: false } });
    expect(result.floorsApplied).toEqual([]);
  });

  it('the newer fee setting may not be in effect yet: the higher of the two counts, never the lower', () => {
    const lowered = assess({ mintAccount: token2022Account({ names: ['transferFeeConfig'], transferFee: feeConfig(3_000, 100) }) });
    const raised = assess({ mintAccount: token2022Account({ names: ['transferFeeConfig'], transferFee: feeConfig(100, 3_000) }) });
    expect(extensions(lowered)).toMatchObject({ level: 1, measured: { transferFeePercent: 30 } });
    expect(extensions(raised)).toMatchObject({ level: 1, measured: { transferFeePercent: 30 } });
  });

  it('an extension the node could not decode loses its name: never read as "none"', () => {
    const result = assess({ mintAccount: token2022Account({ unreadable: 1 }) });
    expect(extensions(result)).toMatchObject({ status: 'unknown', unknownReason: 'unreadable' });
    expect(result.range.max).toBeGreaterThanOrEqual(RISK_CONFIG.rules.tokenExtensions.permanentDelegate.floor.minScore);
  });

  it('CoinGecko never states the extensions: without the mint account they stay unknown, never "none"', () => {
    const result = assess({ mintAccount: unavailable('solana-rpc-mint-account', 'skipped') });
    expect(extensions(result)).toMatchObject({ status: 'unknown', unknownReason: 'skipped' });
  });
});
