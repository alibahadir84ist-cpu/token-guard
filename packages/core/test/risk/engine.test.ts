import { describe, expect, it } from 'vitest';
import { RISK_CONFIG } from '../../src/risk/config';
import { assessToken } from '../../src/risk/engine';
import { bandOf } from '../../src/risk/score';
import { RULES } from '../../src/risk/rules';
import type { RiskAssessment, RuleId } from '../../src/risk/types';
import { isSolanaAddress } from '../../src/solana/address';
import {
  NOW,
  OTHER,
  daysAgo,
  hoursAgo,
  poolSections,
  riskySections,
  snapshot,
  token2022Account,
  tokenInfo,
  feeConfig,
  unavailable,
} from './fixtures';

const assess = (...args: Parameters<typeof snapshot>) => assessToken(snapshot(...args), { now: NOW });
const findingOf = (assessment: RiskAssessment, ruleId: RuleId) => {
  const found = assessment.findings.find((f) => f.ruleId === ruleId);
  if (!found) throw new Error(`no finding for ${ruleId}`);
  return found;
};

describe('risk config (single source of weights and thresholds)', () => {
  const rules = Object.entries(RISK_CONFIG.rules);

  it('has exactly one rule implementation per configured rule', () => {
    expect(Object.keys(RULES).sort()).toEqual(Object.keys(RISK_CONFIG.rules).sort());
  });

  it('starts every extra signal with a low weight', () => {
    const extras = rules.filter(([, settings]) => settings.extra);
    expect(extras.map(([id]) => id).sort()).toEqual(['communityReports', 'gtScoreDetails']);
    for (const [id, settings] of extras) {
      expect(settings.weight, id).toBeGreaterThan(0);
      expect(settings.weight, id).toBeLessThanOrEqual(RISK_CONFIG.maxExtraWeight);
    }
  });

  it('orders every step table from the riskiest step down, with levels in (0, 1]', () => {
    const tables = rules.flatMap(([id, settings]) =>
      Object.entries(settings)
        .filter(([, value]) => typeof value === 'object' && value !== null && 'compare' in value)
        .map(([key, table]) => [`${id}.${key}`, table] as const),
    );
    expect(tables.length).toBeGreaterThan(0);
    for (const [name, table] of tables) {
      const { compare, steps } = table as typeof RISK_CONFIG.rules.exitLiquidity.table;
      for (const [i, step] of steps.entries()) {
        expect(step.level, name).toBeGreaterThan(0);
        expect(step.level, name).toBeLessThanOrEqual(1);
        const prev = steps[i - 1];
        if (!prev) continue;
        expect(step.level, name).toBeLessThanOrEqual(prev.level);
        if (compare === 'below') expect(step.threshold, name).toBeGreaterThan(prev.threshold);
        else expect(step.threshold, name).toBeLessThan(prev.threshold);
      }
    }
  });

  it('no longer scores the removed honeypot and locked-liquidity signals', () => {
    // Removed on purpose (docs/endpoints.md): they must not come back into the score or the range.
    expect(Object.keys(RISK_CONFIG.rules)).not.toContain('honeypot');
    expect(Object.keys(RISK_CONFIG.rules)).not.toContain('lockedLiquidity');
  });

  it('keeps the trusted quote list to unique, valid mint addresses (SOL, stables, liquid staking SOL)', () => {
    const quotes = RISK_CONFIG.exitLiquidity.trustedQuoteTokens;
    expect(quotes.map((q) => q.symbol)).toEqual(['SOL', 'USDC', 'USDT', 'JitoSOL', 'bSOL', 'mSOL', 'JupSOL']);
    expect(new Set(quotes.map((q) => q.mint)).size).toBe(quotes.length);
    for (const quote of quotes) expect(isSolanaAddress(quote.mint), quote.symbol).toBe(true);
  });

  it.each([
    ['poolAge.ageFloors', RISK_CONFIG.rules.poolAge.ageFloors],
    ['exitLiquidity.exitFloors', RISK_CONFIG.rules.exitLiquidity.exitFloors],
  ])('orders %s from the strongest step: below ascending, minScore descending', (_name, floors) => {
    for (const [i, step] of floors.steps.entries()) {
      const prev = floors.steps[i - 1];
      if (!prev) continue;
      expect(step.below).toBeGreaterThan(prev.below);
      expect(step.minScore).toBeLessThan(prev.minScore);
    }
  });

  it('puts the age floors and exit floors where the user set them', () => {
    expect(RISK_CONFIG.rules.poolAge.ageFloors.steps.map((s) => [s.below, s.minScore, s.reason])).toEqual([
      [1, 50, 'VERY_NEW_TOKEN'],
      [7, 30, 'VERY_NEW_TOKEN'],
    ]);
    expect(RISK_CONFIG.rules.exitLiquidity.exitFloors.steps.map((s) => [s.below, s.minScore, s.reason])).toEqual([
      [1_000, 80, 'LIQUIDITY_PULLED'],
      [10_000, 50, 'LOW_EXIT_LIQUIDITY'],
    ]);
  });

  it('makes a pulled-liquidity floor land in the critical band ("very high risk")', () => {
    const pulled = RISK_CONFIG.rules.exitLiquidity.exitFloors.steps.find((s) => s.reason === 'LIQUIDITY_PULLED');
    expect(pulled).toBeDefined();
    expect(bandOf(pulled?.minScore ?? 0, RISK_CONFIG)).toBe('critical');
  });

  it('keeps the critical floor for pulled liquidity alone: a missing exit is high risk', () => {
    const { missingExitFloors } = RISK_CONFIG.rules.exitLiquidity;
    expect(missingExitFloors).toEqual({
      noPools: { minScore: 60, reason: 'NO_POOLS' },
      noTrustedPair: { minScore: 60, reason: 'NO_TRUSTED_EXIT' },
      noActivePair: { minScore: 60, reason: 'NO_ACTIVE_EXIT' },
    });
    for (const floor of Object.values(missingExitFloors)) expect(bandOf(floor.minScore, RISK_CONFIG)).toBe('high');
  });

  it('keeps the CoinGecko request budget under the Analyst plan and the keyless default where the user set them', () => {
    expect(RISK_CONFIG.coingecko).toEqual({ rateLimitPerMinute: { pro: 400, keyless: 30 }, cacheTtlSeconds: 60 });
  });

  it('defines bands from the highest score down to 0', () => {
    const scores = RISK_CONFIG.bands.map((b) => b.minScore);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(scores.at(-1)).toBe(0);
  });
});

describe('extra signals (low weight, each tested)', () => {
  it('communityReports: counts only pools where the token is the base token', () => {
    const reported = assess(poolSections([{ address: 'B', sus: 25 }]));
    expect(findingOf(reported, 'communityReports')).toMatchObject({ status: 'risk', level: 1 });

    const quoteOnly = assess(poolSections([{ address: 'Q', side: 'quote', sus: 25 }]));
    expect(findingOf(quoteOnly, 'communityReports')).toMatchObject({
      status: 'unknown',
      unknownReason: 'not_applicable',
    });
  });

  it('gtScoreDetails: counts sub-scores below the configured floor', () => {
    const result = assess({
      tokenInfo: tokenInfo({
        gt_score_details: { pool: 5, transaction: 10, creation: 0, info: 90, holders: 90 },
      }),
    });
    expect(findingOf(result, 'gtScoreDetails')).toMatchObject({
      level: 1,
      measured: expect.objectContaining({ lowSubScores: 3 }),
    });
  });
});

describe('core rules', () => {
  it('exitLiquidity: maps the exit total to the configured step and records sources', () => {
    const result = assess(poolSections([{ address: 'P', exitUsd: '30000', volume: '9000' }]));
    const finding = findingOf(result, 'exitLiquidity');
    expect(finding).toMatchObject({ level: 0.75, threshold: 'below 50000 usd -> 0.75' });
    expect(finding.sources.map((s) => s.endpointId)).toEqual(['top-pools-by-token', 'pools-multi']);
    expect(finding.notes[0]).toEqual({
      code: 'EXIT_LIQUIDITY_DEFINITION',
      params: { trustedQuotes: 'SOL, USDC, USDT, JitoSOL, bSOL, mSOL, JupSOL' },
    });
  });

  it('priceChange24h: reads the reference pool (highest exit liquidity), never an untrusted pair', () => {
    const result = assess(
      poolSections([
        { address: 'SMALL', exitUsd: '100000', priceChange: '-60' },
        { address: 'REAL', exitUsd: '2000000', priceChange: '-3' },
        { address: 'FAKE', pair: OTHER, reserve: '9000000000', volume: '1', priceChange: '-95' },
      ]),
    );
    expect(findingOf(result, 'priceChange24h')).toMatchObject({
      level: 0,
      measured: { priceChangePercent: -3 },
    });
  });

  it('volumeToLiquidity: flags wash-trading-like turnover over the exit pools', () => {
    const result = assess(poolSections([{ address: 'P', exitUsd: '100000', volume: '6000000' }]));
    expect(findingOf(result, 'volumeToLiquidity')).toMatchObject({
      level: 1,
      measured: expect.objectContaining({ ratio: 60, exitLiquidityUsd: 100_000 }),
    });
  });
});

describe('drained pool floor (exitLiquidity.exitFloors)', () => {
  const exitFloor = (result: RiskAssessment) =>
    result.floorsApplied.find((floor) => floor.ruleId === 'exitLiquidity');

  it('lifts a drained pool (Democat-like: ~1e-7 $ of SOL left) to at least 80, critical band', () => {
    // Shape seen live on 2026-12-05: Democat / SOL (pumpswap) held 0.000000002 SOL after 66,589 $ of volume.
    const result = assess(
      poolSections([{ address: 'P', exitUsd: '0.0000001141516', ownUsd: '0.0001519', volume: '66589' }]),
    );
    expect(exitFloor(result)).toEqual({ ruleId: 'exitLiquidity', minScore: 80, reason: 'LIQUIDITY_PULLED' });
    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.band).toBe('critical');
  });

  it.each([
    ['999', { minScore: 80, reason: 'LIQUIDITY_PULLED' }],
    ['1000', { minScore: 50, reason: 'LOW_EXIT_LIQUIDITY' }],
    ['9999', { minScore: 50, reason: 'LOW_EXIT_LIQUIDITY' }],
  ])('applies the matching step at %s $', (exitUsd, expected) => {
    const result = assess(poolSections([{ address: 'P', exitUsd, volume: '100' }]));
    expect(exitFloor(result)).toEqual({ ruleId: 'exitLiquidity', ...expected });
  });

  it('applies no exit floor from 10,000 $ on', () => {
    const result = assess(poolSections([{ address: 'P', exitUsd: '10000', volume: '100' }]));
    expect(exitFloor(result)).toBeUndefined();
  });

  it('lets an unknown exit liquidity reach the strongest exit floor at the top of the range', () => {
    const result = assess(
      poolSections([{ address: 'P' }], { composition: unavailable('pools-multi', 'error') }),
    );
    expect(exitFloor(result)).toBeUndefined();
    expect(result.range.max).toBeGreaterThanOrEqual(80);
  });
});

describe('very new token floor (poolAge.ageFloors)', () => {
  const ageFloor = (result: RiskAssessment) =>
    result.floorsApplied.find((floor) => floor.ruleId === 'poolAge');

  it('lifts a token younger than 24 hours to at least 50', () => {
    const result = assess(poolSections([{ address: 'P', createdAt: hoursAgo(23) }]));
    expect(ageFloor(result)).toEqual({ ruleId: 'poolAge', minScore: 50, reason: 'VERY_NEW_TOKEN' });
    expect(result.score).toBeGreaterThanOrEqual(50);
    expect(result.range.min).toBeGreaterThanOrEqual(50);
  });

  it('lifts a token younger than 7 days to at least 30', () => {
    const result = assess(poolSections([{ address: 'P', createdAt: daysAgo(3) }]));
    expect(ageFloor(result)).toEqual({ ruleId: 'poolAge', minScore: 30, reason: 'VERY_NEW_TOKEN' });
    expect(result.score).toBeGreaterThanOrEqual(30);
  });

  it('applies no age floor from 7 days on', () => {
    const result = assess(poolSections([{ address: 'P', createdAt: daysAgo(8) }]));
    expect(ageFloor(result)).toBeUndefined();
    expect(result.score).toBeLessThan(30);
  });

  it('lets an unknown age reach the strongest age floor at the top of the range', () => {
    const result = assess(poolSections([{ address: 'P', createdAt: null }]));
    expect(findingOf(result, 'poolAge').status).toBe('unknown');
    expect(ageFloor(result)).toBeUndefined();
    expect(result.range.max).toBeGreaterThanOrEqual(50);
  });
});

describe('score, uncertainty and limited mode', () => {
  it('gives a healthy token a score of 0 with full confidence', () => {
    const result = assess();
    expect(result).toMatchObject({ score: 0, band: 'low', confidence: 1, range: { min: 0, max: 0 } });
    expect(result.findings.every((f) => f.status === 'ok')).toBe(true);
  });

  it('shows missing data as uncertainty: lower confidence and a wider range, same known score', () => {
    const result = assess({ tokenTrades: unavailable('token-trades', 'rate_limited') });
    expect(result.score).toBe(0);
    expect(result.confidence).toBeLessThan(1);
    expect(result.range.min).toBe(0);
    expect(result.range.max).toBeGreaterThan(0);
  });

  it('never lets a missing section make a token look safer: max reaches the floors it could hide', () => {
    // Without Solana RPC to fill the authorities in.
    const result = assess({
      tokenInfo: unavailable('token-info', 'error'),
      mintAccount: unavailable('solana-rpc-mint-account', 'skipped'),
    });
    expect(findingOf(result, 'freezeAuthority').status).toBe('unknown');
    expect(result.range.max).toBeGreaterThanOrEqual(RISK_CONFIG.rules.freezeAuthority.floor?.minScore ?? 0);
  });

  it('applies a triggered floor to the score and reports it', () => {
    const result = assess({ tokenInfo: tokenInfo({ freeze_authority: 'yes' }) });
    const floor = RISK_CONFIG.rules.freezeAuthority.floor?.minScore ?? 0;
    expect(result.score).toBe(floor);
    expect(result.band).toBe('high');
    expect(result.floorsApplied).toEqual([
      { ruleId: 'freezeAuthority', minScore: floor, reason: 'OPEN_FREEZE_AUTHORITY' },
    ]);
  });

  it('flags limited (keyless) mode explicitly and lists what is missing', () => {
    const result = assess(
      {
        topHolders: unavailable('top-holders', 'requires_api_key'),
        tokenTrades: unavailable('token-trades', 'requires_api_key'),
      },
      'keyless',
    );
    expect(result.limitedMode).toEqual({ active: true });
    expect(result.unavailableSources.map((s) => [s.endpointId, s.reason])).toEqual([
      ['top-holders', 'requires_api_key'],
      ['token-trades', 'requires_api_key'],
    ]);
    expect(findingOf(result, 'sellPressureTrades').unknownReason).toBe('requires_api_key');
    expect(result.confidence).toBeLessThan(1);
  });

  it('is deterministic and carries attribution, disclaimer and config version', () => {
    const snap = snapshot(poolSections([{ address: 'P', createdAt: daysAgo(3) }]));
    const first = assessToken(snap, { now: NOW });
    expect(assessToken(snap, { now: NOW })).toEqual(first);
    expect(first).toMatchObject({
      attribution: { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com' },
      disclaimer: 'NOT_INVESTMENT_ADVICE',
      configVersion: RISK_CONFIG.version,
      limitedMode: { active: false },
    });
  });
});

describe('matched threshold step (the structured copy reports word in TR/EN)', () => {
  it('agrees with the threshold label on every finding', () => {
    const assessments = [assess(), assess(riskySections()), assess(poolSections([{ address: 'P', exitUsd: '0.5' }]))];
    for (const assessment of assessments) {
      for (const f of assessment.findings) {
        if (f.threshold === null) {
          expect(f.step, f.ruleId).toBeNull();
          continue;
        }
        expect(f.step, f.ruleId).toMatchObject({ level: f.level });
        const label = f.step && `${f.step.compare} ${f.step.threshold} ${f.step.unit} -> ${f.step.level}`;
        expect(label, f.ruleId).toBe(f.threshold);
      }
    }
  });

  it('is set by every rule that reads a step table', () => {
    // A 30% transfer fee: the extensions rule reads a step table only for the fee.
    const withStep = assess({ ...riskySections(), mintAccount: token2022Account({ transferFee: feeConfig(3_000) }) })
      .findings.filter((f) => f.step !== null)
      .map((f) => f.ruleId);
    const tableRules = Object.keys(RISK_CONFIG.rules).filter(
      (id) => id !== 'mintAuthority' && id !== 'freezeAuthority',
    );
    expect(withStep.sort()).toEqual(tableRules.sort());
  });
});
