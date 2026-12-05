import { describe, expect, it } from 'vitest';
import { BAND_TEXT, REPORT_LANGUAGES, type ReportLanguage } from '../../src/report/glossary';
import { buildReport, renderReportText, type TokenReport } from '../../src/report/report';
import { RISK_CONFIG } from '../../src/risk/config';
import { assessToken } from '../../src/risk/engine';
import type { RiskAssessment, RuleId } from '../../src/risk/types';
import {
  NOW,
  hoursAgo,
  poolSections,
  riskySections,
  snapshot,
  tokenInfo,
  trade,
  trades,
  unavailable,
} from '../risk/fixtures';

const assess = (...args: Parameters<typeof snapshot>) => assessToken(snapshot(...args), { now: NOW });

const healthy = () => assess();

/** Democat-like: the trusted side of the only pool is gone, on a token about 1.4 hours old. */
const drained = () =>
  assess({
    ...poolSections([
      { address: 'P1', name: 'TST / SOL', exitUsd: '0.0000001', createdAt: hoursAgo(1.45), volume: '66589' },
    ]),
    tokenInfo: tokenInfo({ holders: { count: 10, distribution_percentage: { top_10: '99.1' } } }),
  });

const keyless = () =>
  assess(
    {
      topHolders: unavailable('top-holders', 'requires_api_key'),
      tokenTrades: unavailable('token-trades', 'requires_api_key'),
    },
    'keyless',
  );

/** Nothing could be fetched: no rule has data, and the token has no name. */
const nothingKnown = () =>
  assess({
    tokenInfo: unavailable('token-info'),
    tokenData: unavailable('token-data'),
    topPools: unavailable('top-pools-by-token'),
    poolComposition: unavailable('pools-multi'),
    topHolders: unavailable('top-holders'),
    tokenTrades: unavailable('token-trades'),
  });

const samples = () => [healthy(), drained(), keyless(), nothingKnown(), assess(riskySections())];

const allItems = (report: TokenReport) => [
  ...report.unknowns,
  ...report.risks,
  ...report.sellPressure,
  ...report.info,
  ...report.otherChecks,
];

const itemOf = (report: TokenReport, ruleId: RuleId) => allItems(report).find((i) => i.ruleId === ruleId);

const pick = (language: ReportLanguage, tr: string, en: string) => (language === 'tr' ? tr : en);

/** One sentence: one terminator, at the very end, and no new sentence started inside. */
function expectOneSentence(text: string) {
  expect(text).not.toContain('\n');
  expect(text).toMatch(/[.!?]$/);
  expect(text.slice(0, -1)).not.toMatch(/[.!?]\s+\p{Lu}/u);
}

describe('report: lines every report carries', () => {
  it.each(REPORT_LANGUAGES)('ends with the CoinGecko attribution and the disclaimer (%s)', (language) => {
    for (const assessment of samples()) {
      const report = buildReport(assessment, language);
      expect(report.attribution).toEqual({ text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com' });
      const lines = renderReportText(report).split('\n');
      expect(lines.at(-2)).toBe('Data provided by CoinGecko (https://www.coingecko.com)');
      expect(lines.at(-1)).toBe(
        pick(language, 'Bu bir güvenlik aracıdır, yatırım tavsiyesi değildir.', 'This is a security tool, not investment advice.'),
      );
    }
  });

  it.each(REPORT_LANGUAGES)('warns about limited mode only when it is active (%s)', (language) => {
    const marker = pick(language, 'Sınırlı mod', 'Limited mode');
    const limited = buildReport(keyless(), language);
    expect(limited.limitedMode).toBe(
      pick(
        language,
        'Sınırlı mod: CoinGecko API anahtarı olmadan çalışıldı, bu yüzden bazı veriler alınamadı ' +
          '(en büyük cüzdanlar ve son işlemler). Güven daha düşük, skor aralığı daha geniş.',
        'Limited mode: this ran without a CoinGecko API key, so some data could not be fetched ' +
          '(top holders and recent trades). Confidence is lower and the score range is wider.',
      ),
    );
    expect(renderReportText(limited)).toContain(marker);
    for (const assessment of [healthy(), drained(), nothingKnown()]) {
      const report = buildReport(assessment, language);
      expect(report.limitedMode).toBeNull();
      expect(renderReportText(report, { details: true })).not.toContain(marker);
    }
  });

  it('never prints a placeholder instead of a figure', () => {
    for (const assessment of samples()) {
      for (const language of REPORT_LANGUAGES) {
        expect(renderReportText(buildReport(assessment, language), { details: true })).not.toMatch(
          /undefined|NaN|null|Infinity/,
        );
      }
    }
  });

  it('is deterministic', () => {
    const assessment = drained();
    expect(buildReport(assessment, 'tr')).toEqual(buildReport(assessment, 'tr'));
  });
});

describe('report: verdict', () => {
  it.each(REPORT_LANGUAGES)('is one sentence with the band label and the score, for every band (%s)', (language) => {
    const base = healthy();
    for (const { band, minScore } of RISK_CONFIG.bands) {
      const assessment: RiskAssessment = { ...base, score: minScore, band, range: { min: minScore, max: minScore } };
      const { verdict } = buildReport(assessment, language);
      expectOneSentence(verdict);
      expect(verdict).toContain(BAND_TEXT[language][band]);
      expect(verdict).toContain(`${minScore}/100`);
    }
  });

  it('names the floor reasons of a drained pool on a very new token', () => {
    expect(buildReport(drained(), 'tr').verdict).toBe(
      'Test Token (TST) çok yüksek risk olarak değerlendirildi (skor 80/100): likidite çekilmiş ve çok yeni token.',
    );
    expect(buildReport(drained(), 'en').verdict).toBe(
      'Test Token (TST) is rated very high risk (score 80/100): liquidity pulled and very new token.',
    );
  });

  it.each(REPORT_LANGUAGES)('adds the top of the range when missing data could raise the band (%s)', (language) => {
    const base = healthy();
    const raised = buildReport({ ...base, score: 66, band: 'high', range: { min: 50, max: 75 } }, language).verdict;
    expectOneSentence(raised);
    expect(raised).toContain(pick(language, 'eksik veriyle üst sınır 75', 'up to 75 with the missing data'));
    const sameBand = buildReport({ ...base, score: 62, band: 'high', range: { min: 50, max: 71 } }, language);
    expect(sameBand.verdict).not.toContain('71');
  });

  it('never calls a low-risk token safe', () => {
    expect(buildReport(healthy(), 'tr').verdict).not.toContain('güvenli');
    expect(buildReport(healthy(), 'en').verdict.toLowerCase()).not.toContain('safe');
  });

  it.each(REPORT_LANGUAGES)('says the risk is unknown when no rule had data (%s)', (language) => {
    const report = buildReport(nothingKnown(), language);
    expectOneSentence(report.verdict);
    expect(report.verdict).toBe(
      pick(
        language,
        'Bu token için risk bilinmiyor: skor hesaplanacak veri alınamadı.',
        'This token could not be rated: the risk is unknown because no data could be fetched.',
      ),
    );
    expect(report.scoreLine).toBe(pick(language, 'Skor: bilinmiyor · Güven: %0', 'Score: unknown · Confidence: 0%'));
  });
});

describe('report: main risks', () => {
  it('lists at most three: triggered floors first, then points', () => {
    const report = buildReport(drained(), 'tr');
    expect(report.risks.map((r) => r.ruleId)).toEqual(['exitLiquidity', 'poolAge', 'holderConcentration']);
    expect(report.risksHeading).toBe('En önemli riskler');
    expect(report.risks[0]?.text).toBe('Çıkış likiditesi: 1 dolardan az (likidite çekilmiş: skor en az 80).');
    expect(report.risks[1]?.text).toBe('Token yaşı: en az 1,4 saat (çok yeni token: skor en az 50).');
    expect(buildReport(drained(), 'en').risks[0]?.text).toBe(
      'Exit liquidity: less than $1 (liquidity pulled: score at least 80).',
    );
  });

  it('shows the amounts instead of a meaningless ratio next to a pulled liquidity', () => {
    expect(itemOf(buildReport(drained(), 'tr'), 'volumeToLiquidity')?.text).toBe(
      '24 saatlik hacim: $66.589, çıkış likiditesi: 1 dolardan az.',
    );
  });

  it('never pads the list, and softens the heading for a low score', () => {
    const oneRisk = assess({ tokenInfo: tokenInfo({ holders: { count: 10, distribution_percentage: { top_10: '37.8' } } }) });
    const report = buildReport(oneRisk, 'tr');
    expect(oneRisk.band).toBe('low');
    expect(report.risks.map((r) => r.ruleId)).toEqual(['holderConcentration']);
    expect(report.risksHeading).toBe('Dikkat edilecek noktalar');
    expect(report.noRisk).toBeNull();

    const none = buildReport(healthy(), 'en');
    expect(none.risks).toEqual([]);
    expect(none.noRisk).toBe('No risk was found in the rules that had data.');
  });

  it('keeps supporting-only trades out of the ranking but shows their window', () => {
    // 20 sells within about a minute: a short window, so the trades only support the pool counts.
    const burst = trades(
      Array.from({ length: 20 }, (_, i) => trade({ direction: 'sell', usd: 100, at: hoursAgo(0.5 + i / 1000) })),
    );
    const assessment = assess({ tokenTrades: burst });
    expect(assessment.findings.find((f) => f.ruleId === 'sellPressureTrades')).toMatchObject({
      status: 'risk',
      weight: RISK_CONFIG.rules.sellPressureTrades.shortWindow.weight,
    });
    for (const language of REPORT_LANGUAGES) {
      const report = buildReport(assessment, language);
      expect(report.risks.map((r) => r.ruleId)).not.toContain('sellPressureTrades');
      const line = report.sellPressure.find((i) => i.ruleId === 'sellPressureTrades');
      expect(line?.text).toContain(pick(language, 'pencere: 1 dakika 8 saniye', 'window: 1 minute 8 seconds'));
      expect(line?.details.join(' ')).toContain(pick(language, 'yalnızca destekleyici', 'only support'));
    }
  });
});

describe('report: sell pressure block', () => {
  it.each(REPORT_LANGUAGES)('always shows the trades window, even with no sell pressure (%s)', (language) => {
    const report = buildReport(healthy(), language);
    expect(report.sellPressure.map((i) => i.ruleId)).toEqual(['sellPressurePools', 'sellPressureTrades']);
    expect(report.sellPressure.every((i) => i.status === 'ok')).toBe(true);
    expect(renderReportText(report)).toContain(pick(language, 'pencere: 1 saat 54 dakika', 'window: 1 hour 54 minutes'));
  });

  it.each(REPORT_LANGUAGES)('says the trades are unknown in limited mode (%s)', (language) => {
    const line = buildReport(keyless(), language).sellPressure.find((i) => i.ruleId === 'sellPressureTrades');
    expect(line?.status).toBe('unknown');
    expect(line?.text).toBe(
      pick(language, 'Son işlemler: bilinmiyor (API anahtarı gerekiyor).', 'Recent trades: unknown (needs an API key).'),
    );
  });
});

describe('report: unknowns, sources and formats', () => {
  it.each(REPORT_LANGUAGES)('renders missing data as unknown, with its source (%s)', (language) => {
    const report = buildReport(assess({ tokenInfo: tokenInfo({ mint_authority: null }) }), language);
    const mint = report.unknowns.find((i) => i.ruleId === 'mintAuthority');
    expect(mint?.text).toBe(
      pick(
        language,
        'Yeni token basma yetkisi (mint authority): bilinmiyor (veri boş geldi).',
        'Mint authority: unknown (the field was empty).',
      ),
    );
    expect(mint?.trace).toContain('token-info (mint_authority)');
  });

  it('places every finding in exactly one block', () => {
    for (const assessment of samples()) {
      const ids = allItems(buildReport(assessment, 'tr')).map((i) => i.ruleId);
      expect(ids.sort()).toEqual(assessment.findings.map((f) => f.ruleId).sort());
    }
  });

  it('names the source endpoints, fields and rule on every item', () => {
    for (const assessment of samples()) {
      for (const language of REPORT_LANGUAGES) {
        for (const item of allItems(buildReport(assessment, language))) {
          const finding = assessment.findings.find((f) => f.ruleId === item.ruleId);
          expect(finding?.sources.length).toBeGreaterThan(0);
          for (const source of finding?.sources ?? []) {
            expect(item.trace).toContain(`${source.endpointId} (${source.fields.join(', ')})`);
          }
          expect(item.trace).toContain(item.ruleId);
          expect(item.text).toMatch(/[.!?]$/);
        }
      }
    }
  });

  it('writes figures and thresholds in the reader’s format', () => {
    const assessment = assess(riskySections());
    const tr = buildReport(assessment, 'tr');
    const en = buildReport(assessment, 'en');
    expect(itemOf(tr, 'exitLiquidity')?.text).toBe('Çıkış likiditesi: $45.965.');
    expect(itemOf(en, 'exitLiquidity')?.text).toBe('Exit liquidity: $45,965.');
    expect(itemOf(tr, 'exitLiquidity')?.trace).toContain('eşik: $50.000 altı');
    expect(itemOf(en, 'exitLiquidity')?.trace).toContain('threshold: below $50,000');
    expect(itemOf(tr, 'holderConcentration')?.text).toBe('En büyük 10 cüzdanın payı: %90.');
    expect(itemOf(en, 'holderConcentration')?.trace).toContain('threshold: 80% or more');
    expect(itemOf(tr, 'gtScoreDetails')?.text).toBe(
      '20 altındaki GeckoTerminal alt puanları: havuz 10, işlem 10 ve oluşturulma 0.',
    );
    expect(itemOf(en, 'volumeToLiquidity')?.details).toEqual([
      'Volume this far above liquidity can be a sign of wash trading.',
    ]);
  });
});
