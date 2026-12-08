import { describe, expect, it } from 'vitest';
import { buildReport } from '../../src/report/report';
import { toTokenCheck } from '../../src/report/token-check';
import { assessToken } from '../../src/risk/engine';
import { NOW, snapshot, unavailable } from '../risk/fixtures';

const assess = (...args: Parameters<typeof snapshot>) => assessToken(snapshot(...args), { now: NOW });

describe('toTokenCheck', () => {
  it('carries the figures of the assessment and its report in every language', () => {
    const assessment = assess();
    const check = toTokenCheck(assessment);

    expect(check).toMatchObject({
      address: assessment.address,
      name: assessment.name,
      symbol: assessment.symbol,
      score: assessment.score,
      band: assessment.band,
      confidence: assessment.confidence,
      range: assessment.range,
      limitedMode: false,
      fetchedAt: assessment.fetchedAt,
    });
    expect(check.reports.en).toEqual(buildReport(assessment, 'en'));
    expect(check.reports.tr).toEqual(buildReport(assessment, 'tr'));
  });

  it('flags limited mode, so a client cannot miss it', () => {
    const keyless = assess(
      {
        topHolders: unavailable('top-holders', 'requires_api_key'),
        tokenTrades: unavailable('token-trades', 'requires_api_key'),
      },
      'keyless',
    );
    const check = toTokenCheck(keyless);
    expect(check.limitedMode).toBe(true);
    expect(check.reports.en.summary.limitedMode).not.toBeNull();
    expect(check.reports.tr.summary.limitedMode).not.toBeNull();
  });

  it('keeps a token that could not be rated unrated: no score, no band', () => {
    const check = toTokenCheck(
      assess({
        tokenInfo: unavailable('token-info'),
        tokenData: unavailable('token-data'),
        topPools: unavailable('top-pools-by-token'),
        poolComposition: unavailable('pools-multi'),
        topHolders: unavailable('top-holders'),
        tokenTrades: unavailable('token-trades'),
        mintAccount: unavailable('solana-rpc-mint-account'),
      }),
    );
    expect(check.score).toBeNull();
    expect(check.band).toBeNull();
  });

  it('survives the trip through JSON unchanged, because the API sends it as JSON', () => {
    const check = toTokenCheck(assess());
    expect(JSON.parse(JSON.stringify(check))).toEqual(check);
  });
});
