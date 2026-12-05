/**
 * One block per known data pitfall (docs/endpoints.md, "Uyarı" column). Each test pins down how the
 * engine handles the pitfall so a later change cannot silently reintroduce it.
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
  USDC,
  coinData,
  daysAgo,
  holders,
  poolSections,
  snapshot,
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
    const result = assess({ tokenInfo: tokenInfo({ mint_authority: null }) });
    expect(findingOf(result, 'mintAuthority')).toMatchObject({
      status: 'unknown',
      level: null,
      unknownReason: 'missing_field',
    });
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
    // Same floor as a pulled pool (exit below 1,000 $), but the reason says what was observed.
    expect(result.floorsApplied).toContainEqual({ ruleId: 'exitLiquidity', minScore: 80, reason: 'NO_TRUSTED_EXIT' });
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
      params: { poolsWithoutComposition: 1, reason: 'not_returned' },
    });
  });

  it('reads only composition fields from pools/multi (its transactions are base-token figures)', () => {
    // The composition fixture carries 999999 buys and -99% price change; they must be ignored.
    const result = assess(poolSections([{ address: 'P', side: 'quote', buys: 10, sells: 90 }]));
    expect(findingOf(result, 'sellPressurePools').measured).toMatchObject({ buys: 10, sells: 90 });
    expect(findingOf(result, 'priceChange24h').measured).toMatchObject({ priceChangePercent: 2 });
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
    const result = assess(poolSections([{ address: 'P' }], { complete: false }));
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
