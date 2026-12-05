import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENDPOINTS } from '../../src/coingecko/endpoints';
import {
  BAND_TEXT,
  DISCLAIMER_TEXT,
  EXIT_LIQUIDITY_TEXT,
  REPORT_LANGUAGES,
  REPORT_TEXT,
  SOURCE_TRACE_LABEL,
  type ReportLanguage,
} from '../../src/report/glossary';
import { MAX_LISTED_RISKS, buildReport, renderReportText, type TokenReport } from '../../src/report/report';
import { RISK_CONFIG } from '../../src/risk/config';
import { assessToken } from '../../src/risk/engine';
import { computeScore } from '../../src/risk/score';
import type { RiskAssessment, RuleId } from '../../src/risk/types';
import { MINT_ACCOUNT_SOURCE_ID } from '../../src/solana/rpc';
import {
  NOW,
  hoursAgo,
  mintAccount,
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

/** CoinGecko lists no pool for the token: nowhere to sell it. */
const withoutPools = () => assess(poolSections([]));

const HOLDER = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';

/** CoinGecko left both authorities empty; the mint account shows freezing still possible. */
const fromRpc = () =>
  assess({
    tokenInfo: tokenInfo({ mint_authority: null, freeze_authority: null }),
    mintAccount: mintAccount({ freezeAuthority: HOLDER }),
  });

const samples = () => [
  healthy(),
  drained(),
  keyless(),
  nothingKnown(),
  assess(riskySections()),
  fromRpc(),
  withoutPools(),
];

/** The healthy token with some rules set to a risk level, scored again with the engine's own scorer. */
function withLevels(levels: Partial<Record<RuleId, number>>): RiskAssessment {
  const base = healthy();
  const findings = base.findings.map((f) => {
    const level = levels[f.ruleId];
    if (level === undefined) return f;
    return { ...f, status: level > 0 ? ('risk' as const) : ('ok' as const), level, points: f.weight * level };
  });
  const { score, band, confidence, range, floorsApplied } = computeScore(findings, RISK_CONFIG);
  return { ...base, findings, score, band, confidence, range, floorsApplied };
}

const detailItems = (report: TokenReport) => {
  const { details } = report;
  return [...details.unknowns, ...details.risks, ...details.sellPressure, ...details.info, ...details.otherChecks];
};

const itemOf = (report: TokenReport, ruleId: RuleId) => detailItems(report).find((i) => i.ruleId === ruleId);

const summaryIds = (report: TokenReport) => report.summary.risks.map((r) => r.ruleId);

const pick = (language: ReportLanguage, tr: string, en: string) => (language === 'tr' ? tr : en);

/** One sentence: one terminator, at the very end, and no new sentence started inside. */
function expectOneSentence(text: string) {
  expect(text).not.toContain('\n');
  expect(text).toMatch(/[.!?]$/);
  expect(text.slice(0, -1)).not.toMatch(/[.!?]\s+\p{Lu}/u);
}

describe('report: lines every report carries', () => {
  it.each(REPORT_LANGUAGES)('ends both views with the CoinGecko attribution and the disclaimer (%s)', (language) => {
    for (const assessment of samples()) {
      const report = buildReport(assessment, language);
      expect(report.attribution).toEqual({ text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com' });
      for (const details of [false, true]) {
        const lines = renderReportText(report, { details }).split('\n');
        expect(lines.at(-2)).toBe('Data provided by CoinGecko (https://www.coingecko.com)');
        expect(lines.at(-1)).toBe(
          pick(language, 'Bu bir güvenlik aracıdır, yatırım tavsiyesi değildir.', 'This is a security tool, not investment advice.'),
        );
      }
    }
  });

  it.each(REPORT_LANGUAGES)('takes the disclaimer from the one shared wording the web page uses too (%s)', (language) => {
    for (const assessment of samples()) {
      expect(buildReport(assessment, language).disclaimer).toBe(DISCLAIMER_TEXT[language]);
    }
  });

  it.each(REPORT_LANGUAGES)('warns about limited mode in both views, only when it is active (%s)', (language) => {
    const limited = buildReport(keyless(), language);
    expect(limited.summary.limitedMode).toBe(
      pick(
        language,
        'Sınırlı mod: CoinGecko API anahtarı olmadan çalışıldı, bazı veriler alınamadı.',
        'Limited mode: this ran without a CoinGecko API key, so some data could not be fetched.',
      ),
    );
    expect(limited.details.limitedMode).toBe(
      pick(
        language,
        'Sınırlı modda alınamayan veriler: en büyük cüzdanlar ve son işlemler. Güven daha düşük, skor aralığı daha geniş.',
        'Not available in limited mode: top holders and recent trades. Confidence is lower and the score range is wider.',
      ),
    );
    expect(renderReportText(limited)).toContain(limited.summary.limitedMode);

    const marker = pick(language, 'ınırlı mod', 'imited mode');
    for (const assessment of [healthy(), drained(), nothingKnown()]) {
      const report = buildReport(assessment, language);
      expect(report.summary.limitedMode).toBeNull();
      expect(report.details.limitedMode).toBeNull();
      expect(renderReportText(report, { details: true })).not.toContain(marker);
    }
  });

  it('never prints a placeholder instead of a figure, in either view', () => {
    for (const assessment of samples()) {
      for (const language of REPORT_LANGUAGES) {
        const report = buildReport(assessment, language);
        for (const details of [false, true]) {
          expect(renderReportText(report, { details })).not.toMatch(/undefined|NaN|null|Infinity/);
        }
      }
    }
  });

  it('is deterministic', () => {
    const assessment = drained();
    expect(buildReport(assessment, 'tr')).toEqual(buildReport(assessment, 'tr'));
  });

  it('shows the summary by default and adds the details only on request', () => {
    const report = buildReport(drained(), 'tr');
    const summary = renderReportText(report);
    const full = renderReportText(report, { details: true });
    expect(summary).not.toContain('--- Ayrıntılar ---');
    expect(full).toContain('--- Ayrıntılar ---');
    expect(full.startsWith(summary.split('\n').slice(0, -3).join('\n'))).toBe(true);
  });
});

describe('summary: verdict', () => {
  it.each(REPORT_LANGUAGES)('is one sentence with the band label and the score, for every band (%s)', (language) => {
    const base = healthy();
    for (const { band, minScore } of RISK_CONFIG.bands) {
      const assessment: RiskAssessment = { ...base, score: minScore, band, range: { min: minScore, max: minScore } };
      const { verdict } = buildReport(assessment, language).summary;
      expectOneSentence(verdict);
      expect(verdict).toContain(BAND_TEXT[language][band]);
      expect(verdict).toContain(`${minScore}/100`);
    }
  });

  it('names the floor reasons of a drained pool on a very new token', () => {
    expect(buildReport(drained(), 'tr').summary.verdict).toBe(
      'Test Token (TST) çok yüksek risk olarak değerlendirildi (skor 80/100): likidite çekilmiş ve çok yeni token.',
    );
    expect(buildReport(drained(), 'en').summary.verdict).toBe(
      'Test Token (TST) is rated very high risk (score 80/100): liquidity pulled and very new token.',
    );
  });

  it.each(REPORT_LANGUAGES)('adds the top of the range when missing data could raise the band (%s)', (language) => {
    const base = healthy();
    const raised = buildReport({ ...base, score: 66, band: 'high', range: { min: 50, max: 75 } }, language);
    expectOneSentence(raised.summary.verdict);
    expect(raised.summary.verdict).toContain(pick(language, 'eksik veriyle üst sınır 75', 'up to 75 with the missing data'));
    const sameBand = buildReport({ ...base, score: 62, band: 'high', range: { min: 50, max: 71 } }, language);
    expect(sameBand.summary.verdict).not.toContain('71');
  });

  it.each(REPORT_LANGUAGES)('names a token without any pool by what was observed (%s)', (language) => {
    const report = buildReport(withoutPools(), language);
    expectOneSentence(report.summary.verdict);
    expect(report.summary.verdict).toContain(
      pick(language, "yüksek risk olarak değerlendirildi (skor 60/100", 'is rated high risk (score 60/100'),
    );
    expect(report.summary.verdict).toContain(
      pick(language, "bilinen DEX'lerde işlem havuzu bulunamadı", 'no trading pools found on known DEXes'),
    );
    expect(report.summary.risks[0]?.text).toBe(
      pick(language, "Bu token için bilinen DEX'lerde işlem havuzu bulunamadı.", 'No trading pools found for this token on known DEXes.'),
    );
    expect(report.summary.advice.text).toBe(REPORT_TEXT[language].summary.floorAdvice.NO_POOLS);
    expect(itemOf(report, 'exitLiquidity')?.details[0]).toBe(REPORT_TEXT[language].rules.exitLiquidity.noPools);
  });

  it.each(REPORT_LANGUAGES)('says "no trades in the last 24 hours" when every trusted pool is idle (%s)', (language) => {
    const idle = assess(poolSections([{ address: 'DEAD', volume: '0', exitUsd: '900000' }]));
    expect(buildReport(idle, language).summary.verdict).toContain(
      pick(language, 'yüksek risk olarak değerlendirildi', 'is rated high risk'),
    );
    expect(buildReport(idle, language).summary.verdict).toContain(
      pick(language, 'son 24 saatte hiç işlem yok', 'no trades in the last 24 hours'),
    );
  });

  it.each(REPORT_LANGUAGES)('titles a token without a name or symbol "Unknown token", never by its address (%s)', (language) => {
    const unnamed = buildReport(nothingKnown(), language);
    expect(unnamed.title).toBe(pick(language, 'Token Guard raporu: Bilinmeyen token', 'Token Guard report: Unknown token'));
    expect(unnamed.title).not.toContain(unnamed.address);
    expect(buildReport(healthy(), language).title).toBe(
      pick(language, 'Token Guard raporu: Test Token (TST)', 'Token Guard report: Test Token (TST)'),
    );
  });

  it.each(REPORT_LANGUAGES)('says the risk is unknown when no rule had data, and lists nothing (%s)', (language) => {
    const report = buildReport(nothingKnown(), language);
    expectOneSentence(report.summary.verdict);
    expect(report.summary.verdict).toBe(
      pick(
        language,
        'Bu token için risk bilinmiyor: skor hesaplanacak veri alınamadı.',
        'This token could not be rated: the risk is unknown because no data could be fetched.',
      ),
    );
    expect(report.summary).toMatchObject({ dataGap: null, risks: [], noRisk: null });
    expect(renderReportText(report)).not.toContain(report.summary.risksHeading);
    expect(report.details.scoreLine).toBe(pick(language, 'Skor: bilinmiyor · Güven: %0', 'Score: unknown · Confidence: 0%'));
  });
});

describe('summary: risks in plain words', () => {
  it('lists at most three: triggered floors first, then points, with the figure and no floor note', () => {
    const tr = buildReport(drained(), 'tr');
    expect(summaryIds(tr)).toEqual(['exitLiquidity', 'poolAge', 'holderConcentration']);
    expect(tr.summary.risksHeading).toBe('En önemli riskler');
    expect(tr.summary.risks.map((r) => r.text)).toEqual([
      "Çıkış likiditesi: 1 dolardan az (token'ı satarsan havuzlardan çekebileceğin en fazla para).",
      'Token yaşı: en az 1,4 saat.',
      'En büyük 10 cüzdanın payı: %99,1.',
    ]);
    expect(buildReport(drained(), 'en').summary.risks[0]?.text).toBe(
      'Exit liquidity: less than $1 (the most money you could take out of the pools by selling the token).',
    );
  });

  it('keeps the floor note and the long exit liquidity definition in the details', () => {
    const report = buildReport(drained(), 'tr');
    const exit = itemOf(report, 'exitLiquidity');
    expect(exit?.text).toBe('Çıkış likiditesi: 1 dolardan az (likidite çekilmiş: skor en az 80).');
    const trustedQuotes = RISK_CONFIG.exitLiquidity.trustedQuoteTokens.map((q) => q.symbol).join(', ');
    expect(exit?.details[0]).toBe(EXIT_LIQUIDITY_TEXT.tr.explain(trustedQuotes));
    expect(renderReportText(report)).not.toContain(EXIT_LIQUIDITY_TEXT.tr.explain(trustedQuotes));
  });

  it('never pads the list, and softens the heading for a low score', () => {
    const oneRisk = assess({ tokenInfo: tokenInfo({ holders: { count: 10, distribution_percentage: { top_10: '37.8' } } }) });
    const report = buildReport(oneRisk, 'tr');
    expect(oneRisk.band).toBe('low');
    expect(summaryIds(report)).toEqual(['holderConcentration']);
    expect(report.summary.risksHeading).toBe('Dikkat edilecek noktalar');
    expect(report.summary.noRisk).toBeNull();

    const none = buildReport(healthy(), 'en');
    expect(none.summary.risks).toEqual([]);
    expect(none.summary.noRisk).toBe('No risk was found in the checks that had data.');
  });

  it('lists a technical finding only when it changes the band', () => {
    // 15 + 4 + 8 + 2 points: moderate. Without gtScore it would be low; without gtScoreDetails still moderate.
    const assessment = withLevels({ holderConcentration: 1, priceChange24h: 1, gtScore: 1, gtScoreDetails: 1 });
    expect(assessment.band).toBe('moderate');
    expect(RISK_CONFIG.summary.technicalRules).toEqual(expect.arrayContaining(['gtScore', 'gtScoreDetails']));

    const report = buildReport(assessment, 'tr');
    expect(summaryIds(report)).toEqual(['holderConcentration', 'gtScore', 'priceChange24h']);
    expect(report.details.risks.map((i) => i.ruleId)).toContain('gtScoreDetails');
  });

  it.each(REPORT_LANGUAGES)('says only minor findings remain when every risk is technical (%s)', (language) => {
    const report = buildReport(withLevels({ gtScoreDetails: 1 }), language);
    expect(report.summary.risks).toEqual([]);
    expect(report.summary.noRisk).toBe(REPORT_TEXT[language].summary.onlyMinorRisks);
    expect(report.details.risks.map((i) => i.ruleId)).toEqual(['gtScoreDetails']);
  });

  it('keeps technical findings that change nothing out of a risky token’s summary', () => {
    const assessment = assess(riskySections());
    const technical = assessment.findings.filter(
      (f) => f.status === 'risk' && RISK_CONFIG.summary.technicalRules.includes(f.ruleId),
    );
    expect(technical.length).toBeGreaterThan(0);
    const report = buildReport(assessment, 'tr');
    expect(report.summary.risks.length).toBeLessThanOrEqual(MAX_LISTED_RISKS);
    for (const finding of technical) expect(summaryIds(report)).not.toContain(finding.ruleId);
  });

  it('uses no technical terms: no sources, rules, thresholds, confidence or range', () => {
    const endpointIds = [...Object.values(ENDPOINTS).map((e) => e.id), MINT_ACCOUNT_SOURCE_ID];
    const ruleIds = Object.keys(RISK_CONFIG.rules);
    const terms = [
      'Kaynak:', 'Kural:', 'Güven:', 'Aralık:', 'eşik', 'Source:', 'Rule:', 'Confidence:', 'Range:',
      'threshold', 'authority', 'wash trading', 'RPC', '✓',
    ];
    const extraRisks = withLevels({ gtScore: 1, gtScoreDetails: 1, volumeToLiquidity: 1, holderConcentration: 1 });
    for (const assessment of [...samples(), extraRisks]) {
      for (const language of REPORT_LANGUAGES) {
        const summary = renderReportText(buildReport(assessment, language));
        for (const term of [...endpointIds, ...ruleIds, ...terms]) expect(summary, term).not.toContain(term);
      }
    }
  });

  it('never calls a token safe, in the verdict or in the advice', () => {
    const base = healthy();
    const everyBand = RISK_CONFIG.bands.map(({ band, minScore }) => ({
      ...base,
      score: minScore,
      band,
      range: { min: minScore, max: minScore },
    }));
    for (const assessment of [...samples(), ...everyBand]) {
      // "güvenli" (safe) in any form, but not "güvenlik" (security) of the disclaimer.
      expect(renderReportText(buildReport(assessment, 'tr'))).not.toMatch(/güvenli(?!k)/i);
      expect(renderReportText(buildReport(assessment, 'en'))).not.toMatch(/\bsafe/i);
    }
  });
});

describe('summary: missing data and advice', () => {
  it.each(REPORT_LANGUAGES)('says some data is missing only below the configured confidence (%s)', (language) => {
    const minConfidence = RISK_CONFIG.summary.minConfidence;
    const complete = buildReport(healthy(), language);
    expect(complete.summary.dataGap).toBeNull();

    const tradesMissing = assess({ tokenTrades: unavailable('token-trades', 'rate_limited') });
    expect(tradesMissing.confidence).toBeLessThan(1);
    expect(tradesMissing.confidence).toBeGreaterThanOrEqual(minConfidence);
    const fewMissing = buildReport(tradesMissing, language);
    expect(fewMissing.summary.dataGap).toBeNull();
    expect(fewMissing.details.scoreLegend).toBe(REPORT_TEXT[language].scoreLegend(true));

    const poolsMissing = assess({ topPools: unavailable('top-pools-by-token'), poolComposition: unavailable('pools-multi') });
    expect(poolsMissing.confidence).toBeLessThan(minConfidence);
    expect(buildReport(poolsMissing, language).summary.dataGap).toBe(
      pick(
        language,
        'Bazı veriler eksik (çıkış likiditesi, token yaşı, son 24 saatin alım satımları, fiyat değişimi ve ' +
          'kullanıcı bildirimleri); gerçek risk daha yüksek olabilir.',
        'Some data is missing (exit liquidity, token age, buys and sells of the last 24 hours, price change, and ' +
          'user reports); the real risk may be higher.',
      ),
    );
  });

  it.each(REPORT_LANGUAGES)('gives one line of guidance for every band, and for an unknown risk (%s)', (language) => {
    const base = healthy();
    expect(base.floorsApplied).toEqual([]);
    const advice = REPORT_TEXT[language].summary.advice;
    for (const { band, minScore } of RISK_CONFIG.bands) {
      const report = buildReport({ ...base, score: minScore, band, range: { min: minScore, max: minScore } }, language);
      expect(report.summary.advice).toEqual({ heading: pick(language, 'Ne yapmalısın?', 'What should you do?'), text: advice[band] });
      expectOneSentence(report.summary.advice.text);
    }
    expect(buildReport(nothingKnown(), language).summary.advice.text).toBe(advice.unknown);
  });

  it.each(REPORT_LANGUAGES)('says what the strongest floor reason means instead of the band guidance (%s)', (language) => {
    const { floorAdvice } = REPORT_TEXT[language].summary;
    const base = healthy();
    for (const reason of Object.keys(floorAdvice) as Array<keyof typeof floorAdvice>) {
      const floored = { ...base, score: 60, band: 'high' as const, floorsApplied: [{ ruleId: 'exitLiquidity' as const, minScore: 60, reason }] };
      const text = buildReport(floored, language).summary.advice.text;
      expect(text).toBe(floorAdvice[reason]);
      expectOneSentence(text);
    }
    // The drained token has two floors: liquidity pulled (80) comes before very new token (50).
    expect(drained().floorsApplied.map((floor) => floor.reason)).toEqual(['LIQUIDITY_PULLED', 'VERY_NEW_TOKEN']);
    expect(renderReportText(buildReport(drained(), language))).toContain(
      pick(
        language,
        'Ne yapmalısın? Likidite çekilmiş: alırsan büyük ihtimalle satamazsın.',
        "What should you do? Liquidity has been pulled: if you buy, you most likely won't be able to sell.",
      ),
    );
  });
});

describe('sell pressure', () => {
  it.each(REPORT_LANGUAGES)('always shows the trades window in the details, without a check mark (%s)', (language) => {
    const report = buildReport(healthy(), language);
    expect(report.details.sellPressure.map((i) => i.ruleId)).toEqual(['sellPressurePools', 'sellPressureTrades']);
    expect(report.details.sellPressure.every((i) => i.status === 'ok')).toBe(true);

    const full = renderReportText(report, { details: true }).split('\n');
    const start = full.indexOf(`${REPORT_TEXT[language].headings.sellPressure}:`);
    const block = full.slice(start + 1, full.indexOf('', start + 1));
    expect(block.join('\n')).toContain(pick(language, 'pencere: 1 saat 54 dakika', 'window: 1 hour 54 minutes'));
    expect(block.filter((line) => !line.startsWith(' '))).toHaveLength(2);
    for (const line of block) expect(line).not.toContain('✓');
    expect(block.filter((line) => line.startsWith('- '))).toHaveLength(2);
  });

  it.each(REPORT_LANGUAGES)('leaves sell pressure without risk out of the summary (%s)', (language) => {
    const summary = renderReportText(buildReport(healthy(), language));
    expect(summary).not.toContain(REPORT_TEXT[language].headings.sellPressure);
    expect(summary).not.toContain(pick(language, 'pencere', 'window'));
  });

  it('keeps supporting-only trades out of the summary but shows their window in the details', () => {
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
      expect(summaryIds(report)).not.toContain('sellPressureTrades');
      const line = report.details.sellPressure.find((i) => i.ruleId === 'sellPressureTrades');
      expect(line?.text).toContain(pick(language, 'pencere: 1 dakika 8 saniye', 'window: 1 minute 8 seconds'));
      expect(line?.details.join(' ')).toContain(pick(language, 'yalnızca destekleyici', 'only support'));
    }
  });

  it.each(REPORT_LANGUAGES)('says the trades are unknown in limited mode (%s)', (language) => {
    const line = buildReport(keyless(), language).details.sellPressure.find((i) => i.ruleId === 'sellPressureTrades');
    expect(line?.status).toBe('unknown');
    expect(line?.text).toBe(
      pick(language, 'Son işlemler: bilinmiyor (API anahtarı gerekiyor).', 'Recent trades: unknown (needs an API key).'),
    );
  });
});

describe('details: section headings', () => {
  it.each(REPORT_LANGUAGES)('carries the headings of its item lists, so every view words them the same (%s)', (language) => {
    const { headings } = REPORT_TEXT[language];
    const report = buildReport(drained(), language);
    expect(report.details.sectionHeadings).toEqual({
      unknowns: headings.unknowns,
      risks: headings.risksFound,
      sellPressure: headings.sellPressure,
      info: headings.info,
      otherChecks: headings.otherChecks,
    });
    const full = renderReportText(report, { details: true }).split('\n');
    expect(full).toContain(`${report.details.sectionHeadings.risks}:`);
    expect(full).toContain(`${report.details.sectionHeadings.sellPressure}:`);
  });
});

describe('details: score line', () => {
  it.each(REPORT_LANGUAGES)('always explains confidence, and the range only when it is shown (%s)', (language) => {
    const words = REPORT_TEXT[language];
    const rangeLabel = pick(language, 'Aralık', 'Range');

    const complete = buildReport(healthy(), language);
    expect(complete.details.scoreLine).not.toContain(rangeLabel);
    expect(complete.details.scoreLegend).toBe(words.scoreLegend(false));
    expect(complete.details.scoreLegend).toContain(
      pick(language, "token'ın ne kadar güvenilir olduğunu değil", 'not how trustworthy the token is'),
    );
    expect(renderReportText(complete, { details: true })).toContain(complete.details.scoreLegend);

    const partial = buildReport(assess({ tokenTrades: unavailable('token-trades', 'rate_limited') }), language);
    expect(partial.details.scoreLine).toContain(rangeLabel);
    expect(partial.details.scoreLegend).toBe(words.scoreLegend(true));
  });
});

describe('details: unknowns, sources and formats', () => {
  it.each(REPORT_LANGUAGES)('renders missing data as unknown, with its source (%s)', (language) => {
    const report = buildReport(assess({ tokenInfo: tokenInfo({ mint_authority: null }) }), language);
    const mint = report.details.unknowns.find((i) => i.ruleId === 'mintAuthority');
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
      const ids = detailItems(buildReport(assessment, 'tr')).map((i) => i.ruleId);
      expect(ids.sort()).toEqual(assessment.findings.map((f) => f.ruleId).sort());
    }
  });

  it('names the source endpoints, fields and rule on every item', () => {
    for (const assessment of samples()) {
      for (const language of REPORT_LANGUAGES) {
        for (const item of detailItems(buildReport(assessment, language))) {
          const finding = assessment.findings.find((f) => f.ruleId === item.ruleId);
          expect(finding?.sources.length).toBeGreaterThan(0);
          for (const source of finding?.sources ?? []) {
            const label = SOURCE_TRACE_LABEL[source.endpointId] ?? source.endpointId;
            expect(item.trace).toContain(`${label} (${source.fields.join(', ')})`);
          }
          expect(item.trace).toContain(item.ruleId);
          expect(item.text).toMatch(/[.!?]$/);
        }
      }
    }
  });

  it.each(REPORT_LANGUAGES)('names the mint account read as "Solana RPC (mint account)" (%s)', (language) => {
    const report = buildReport(fromRpc(), language);
    const mint = itemOf(report, 'mintAuthority');
    expect(mint?.status).toBe('ok');
    expect(mint?.text).toBe(
      pick(language, 'Yeni token basma yetkisi (mint authority): kapalı.', 'Mint authority: closed.'),
    );
    expect(mint?.details).toEqual([REPORT_TEXT[language].rules.authorityFromRpc]);
    expect(mint?.trace).toBe(
      pick(
        language,
        'Kaynak: Solana RPC (mint account) (mintAuthority) · Kural: mintAuthority',
        'Source: Solana RPC (mint account) (mintAuthority) · Rule: mintAuthority',
      ),
    );

    const freeze = report.details.risks.find((i) => i.ruleId === 'freezeAuthority');
    expect(freeze?.trace).toContain('Solana RPC (mint account) (freezeAuthority)');
    expect(freeze?.details[0]).toBe(REPORT_TEXT[language].rules.authorityFromRpc);
    expect(report.summary.risks[0]).toEqual({
      ruleId: 'freezeAuthority',
      text: `${REPORT_TEXT[language].summaryRules.freezeAuthorityOpen}.`,
    });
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

  it('shows the amounts instead of a meaningless ratio next to a pulled liquidity', () => {
    expect(itemOf(buildReport(drained(), 'tr'), 'volumeToLiquidity')?.text).toBe(
      '24 saatlik hacim: $66.589, çıkış likiditesi: 1 dolardan az.',
    );
  });
});

describe('demo recordings (fixtures/demo): NIGHT before and after its liquidity was pulled', () => {
  const load = (name: string): RiskAssessment => {
    const list: unknown = JSON.parse(readFileSync(new URL(`../../../../fixtures/demo/${name}`, import.meta.url), 'utf8'));
    if (!Array.isArray(list) || list.length !== 1) throw new Error(`${name}: expected one assessment`);
    return list[0] as RiskAssessment;
  };

  it('13:21, pro mode: high risk, with missing data called out', () => {
    const { summary } = buildReport(load('night-before-1321-pro.json'), 'tr');
    expect(summary.verdict).toBe('Midnight (NIGHT) yüksek risk olarak değerlendirildi (skor 62/100): çok yeni token.');
    expect(summary.limitedMode).toBeNull();
    expect(summary.dataGap).toMatch(/^Bazı veriler eksik/);
  });

  it('13:23, limited mode: liquidity pulled, very high risk, and limited mode shown', () => {
    const { summary } = buildReport(load('night-after-1323-limited.json'), 'tr');
    expect(summary.verdict).toBe(
      'Midnight (NIGHT) çok yüksek risk olarak değerlendirildi (skor 80/100): likidite çekilmiş ve çok yeni token.',
    );
    expect(summary.limitedMode).toBe(REPORT_TEXT.tr.summary.limitedMode);
    expect(summary.advice.text).toBe('Likidite çekilmiş: alırsan büyük ihtimalle satamazsın.');
  });

  it('13:33, pro mode: the exit liquidity is gone', () => {
    const { summary } = buildReport(load('night-after-1333-pro.json'), 'en');
    expect(summary.verdict).toBe(
      'Midnight (NIGHT) is rated very high risk (score 80/100): liquidity pulled and very new token.',
    );
    expect(summary.risks[0]?.text).toBe(
      'Exit liquidity: less than $1 (the most money you could take out of the pools by selling the token).',
    );
  });
});
