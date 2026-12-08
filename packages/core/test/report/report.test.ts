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
import { reportFormatter } from '../../src/report/format';
import { MAX_LISTED_RISKS, buildReport, renderReportText, type TokenReport } from '../../src/report/report';
import { RISK_CONFIG } from '../../src/risk/config';
import { assessToken } from '../../src/risk/engine';
import { computeScore } from '../../src/risk/score';
import type { RiskAssessment, RuleId } from '../../src/risk/types';
import { MINT_ACCOUNT_SOURCE_ID } from '../../src/solana/rpc';
import {
  NOW,
  OTHER,
  coinData,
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
    mintAccount: unavailable('solana-rpc-mint-account'),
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

/** Keeps an amount and its word together on a label row. */
const NBSP = '\u00A0';

/** The volume row of `healthy()`. */
const HEALTHY_VOLUME_ROW = {
  en: `$1M${NBSP}volume / $2.5M${NBSP}liquidity`,
  tr: `hacim${NBSP}1${NBSP}mn${NBSP}$ / likidite${NBSP}2,5${NBSP}mn${NBSP}$`,
};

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

  it.each(REPORT_LANGUAGES)('says "liquidity pulled" when the idle pools were drained, and shows what is left (%s)', (language) => {
    const pulled = assess({ ...poolSections([{ address: 'DEAD', volume: '0', exitUsd: '0.5' }]), tokenTrades: trades([]) });
    const report = buildReport(pulled, language);
    expect(report.summary.advice.text).toBe(REPORT_TEXT[language].summary.floorAdvice.LIQUIDITY_PULLED);
    expect(report.summary.verdict).not.toContain(pick(language, 'son 24 saatte hiç işlem yok', 'no trades in the last 24 hours'));
    // The summary and the row say what is left, so they agree with the floor; not "no trades" alone.
    const left = reportFormatter(language).usd(0.5);
    expect(report.summary.risks[0]?.text).toBe(`${REPORT_TEXT[language].summaryRules.pulledIdle(left)}.`);
    expect(itemOf(report, 'exitLiquidity')?.fact.value).toBe(REPORT_TEXT[language].factValues.pulledIdle(left));
    expect(itemOf(report, 'exitLiquidity')?.details).toContain(
      REPORT_TEXT[language].rules.exitLiquidity.idleLeft(reportFormatter(language).usd(0.5)),
    );
  });

  it.each(REPORT_LANGUAGES)('says the liquidity may have been pulled when the idle pools could not all be read (%s)', (language) => {
    const unread = assess(
      poolSections([{ address: 'DEAD', volume: '0', exitUsd: '0.5' }], { composition: unavailable<never>('pools-multi', 'rate_limited') }),
    );
    expect(unread).toMatchObject({ score: 60, range: { max: 80 } });
    const report = buildReport(unread, language);
    expect(itemOf(report, 'exitLiquidity')?.details).toContain(REPORT_TEXT[language].rules.exitLiquidity.idleUnknown('80'));
    expect(report.summary.verdict).toContain(pick(language, 'eksik veriyle üst sınır 80', 'up to 80 with the missing data'));
  });

  it.each(REPORT_LANGUAGES)('words "no trades in the last 24 hours" as a known value, never as unknown (%s)', (language) => {
    const idle = assess({ ...poolSections([{ address: 'DEAD', volume: '0', exitUsd: '900000' }]), tokenTrades: trades([]) });
    const report = buildReport(idle, language);
    const words = REPORT_TEXT[language];
    for (const ruleId of ['sellPressurePools', 'sellPressureTrades', 'volumeToLiquidity', 'priceChange24h'] as const) {
      const item = itemOf(report, ruleId);
      expect(item?.status).toBe('ok');
      expect(item?.text).toBe(words.noTradesItem(words.ruleName[ruleId]));
      expect(item?.fact.value).toBe(pick(language, 'son 24 saatte işlem yok', 'no trades in the last 24 hours'));
    }
    expect(report.details.unknowns.map((item) => item.ruleId)).not.toContain('volumeToLiquidity');
    expect(itemOf(report, 'exitLiquidity')?.details).toContain(
      words.rules.exitLiquidity.idleLeft(reportFormatter(language).usd(900_000)),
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

  it.each(REPORT_LANGUAGES)('carries the token line of the label apart from the title (%s)', (language) => {
    const unnamed = buildReport(nothingKnown(), language);
    expect(unnamed.token).toBe(REPORT_TEXT[language].unknownToken);
    expect(unnamed.token).not.toContain(unnamed.address);
    expect(buildReport(healthy(), language).token).toBe('Test Token (TST)');
    expect(buildReport(healthy(), language).title).toBe(REPORT_TEXT[language].title('Test Token (TST)'));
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
    // The label's own wording of the advice too.
    for (const sentence of Object.values(REPORT_TEXT.tr.summary.labelAdvice)) expect(sentence).not.toMatch(/güvenli(?!k)/i);
    for (const sentence of Object.values(REPORT_TEXT.en.summary.labelAdvice)) expect(sentence).not.toMatch(/\bsafe/i);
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
    const { advice, labelAdvice } = REPORT_TEXT[language].summary;
    const heading = pick(language, 'Ne yapmalısın?', 'What should you do?');
    for (const { band, minScore } of RISK_CONFIG.bands) {
      const report = buildReport({ ...base, score: minScore, band, range: { min: minScore, max: minScore } }, language);
      expect(report.summary.advice).toEqual({ heading, text: advice[band], labelText: labelAdvice[band] });
      expectOneSentence(report.summary.advice.text);
      expectOneSentence(report.summary.advice.labelText);
      // The CLI keeps the sentence that names the band.
      expect(renderReportText(report)).toContain(`${heading} ${advice[band]}`);
    }
    const unrated = buildReport(nothingKnown(), language).summary.advice;
    expect(unrated.text).toBe(advice.unknown);
    expect(unrated.labelText).toBe(labelAdvice.unknown);
  });

  it.each(REPORT_LANGUAGES)("never repeats the band's name in the label's advice, and points down to the rows (%s)", (language) => {
    const locale = pick(language, 'tr-TR', 'en-US');
    const named = [...Object.values(BAND_TEXT[language]), pick(language, 'risk bilinmiyor', 'risk unknown')];
    const { labelAdvice } = REPORT_TEXT[language].summary;
    for (const sentence of Object.values(labelAdvice)) {
      for (const name of named) expect(sentence.toLocaleLowerCase(locale).startsWith(name), sentence).toBe(false);
      // The label puts its rows below the advice; the CLI puts the risk list above it.
      expect(sentence).not.toMatch(pick(language, 'yukarı', 'above'));
      expect(sentence).toMatch(/^\p{Lu}/u);
      expectOneSentence(sentence);
    }
    expect(labelAdvice.low).toBe(pick(language, "Yine de her token'da olduğu gibi kendi araştırmanı yap.", 'Still do your own research, as with any token.'));
    expect(labelAdvice.high).toBe(
      pick(language, 'Almadan önce aşağıdaki riskleri tek tek gözden geçir.', 'Go through each risk below before you buy.'),
    );
  });

  it.each(REPORT_LANGUAGES)('says what the strongest floor reason means instead of the band guidance (%s)', (language) => {
    const { floorAdvice } = REPORT_TEXT[language].summary;
    const base = healthy();
    for (const reason of Object.keys(floorAdvice) as Array<keyof typeof floorAdvice>) {
      const floored = { ...base, score: 60, band: 'high' as const, floorsApplied: [{ ruleId: 'exitLiquidity' as const, minScore: 60, reason }] };
      const { text, labelText } = buildReport(floored, language).summary.advice;
      expect(text).toBe(floorAdvice[reason]);
      // A floor's sentence names its reason, not the band: the label uses it as it is.
      expect(labelText).toBe(floorAdvice[reason]);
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
    // CoinGecko leaves the authority empty and there is no Solana RPC to fill it.
    const report = buildReport(
      assess({ tokenInfo: tokenInfo({ mint_authority: null }), mintAccount: unavailable('solana-rpc-mint-account', 'skipped') }),
      language,
    );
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
    expect(itemOf(tr, 'exitLiquidity')?.text).toBe('Çıkış likiditesi: 45.965\u00A0$.');
    expect(itemOf(en, 'exitLiquidity')?.text).toBe('Exit liquidity: $45,965.');
    expect(itemOf(tr, 'exitLiquidity')?.trace).toContain('eşik: 50.000\u00A0$ altı');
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
      '24 saatlik hacim: 66.589\u00A0$, çıkış likiditesi: 1 dolardan az.',
    );
  });
});

/** A saved `assess --json` run from fixtures/demo/ holding one assessment. */
function load(name: string): RiskAssessment {
  const list: unknown = JSON.parse(readFileSync(new URL(`../../../../fixtures/demo/${name}`, import.meta.url), 'utf8'));
  if (!Array.isArray(list) || list.length !== 1) throw new Error(`${name}: expected one assessment`);
  return list[0] as RiskAssessment;
}

describe('demo recordings (fixtures/demo): NIGHT before and after its liquidity was pulled', () => {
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

describe('label rows (ReportItem.fact) and the confidence note', () => {
  const factsOf = (report: TokenReport) => new Map(detailItems(report).map((item) => [item.ruleId, item.fact]));

  /** The parts of a row the label shows before it is opened. */
  const rowOf = (report: TokenReport, ruleId: RuleId) => {
    const fact = factsOf(report).get(ruleId);
    return fact && { name: fact.name, value: fact.value, mark: fact.mark, floorNote: fact.floorNote };
  };

  /** USDC-like: open authorities on a verified stablecoin are info, not risk. */
  const issuerControlled = () =>
    assess({
      tokenInfo: tokenInfo({
        coingecko_coin_id: 'usd-coin',
        gt_verified: true,
        mint_authority: 'yes',
        freeze_authority: 'yes',
      }),
      coinData: coinData(['Stablecoins', 'USD Stablecoin', 'Solana Ecosystem']),
    });

  it('words NIGHT at 13:33 (pro mode) as label rows', () => {
    const report = buildReport(load('night-after-1333-pro.json'), 'en');
    const row = (ruleId: RuleId) => rowOf(report, ruleId);
    expect(row('exitLiquidity')).toEqual({
      name: 'Exit liquidity',
      value: 'less than $1',
      mark: 'severe',
      floorNote: 'Score at least 80: liquidity pulled.',
    });
    expect(row('poolAge')).toEqual({
      name: 'Token age',
      value: 'at least 4.7 hours',
      mark: 'severe',
      floorNote: 'Score at least 50: very new token.',
    });
    expect(row('holderConcentration')).toEqual({ name: 'Top 10 wallets', value: '100%', mark: 'severe', floorNote: null });
    expect(row('mintAuthority')).toEqual({ name: 'Minting right', value: 'unknown', mark: 'unknown', floorNote: null });
    expect(row('freezeAuthority')).toEqual({ name: 'Freezing right', value: 'unknown', mark: 'unknown', floorNote: null });
    expect(row('sellPressurePools')).toEqual({
      name: 'Sells, last 24 hours',
      value: '15.3%',
      mark: 'clear',
      floorNote: null,
    });
    expect(row('sellPressureTrades')).toEqual({
      name: 'Sells, recent trades',
      value: '49.9%',
      mark: 'clear',
      floorNote: null,
    });
    expect(row('volumeToLiquidity')).toEqual({
      name: 'Volume vs. exit liquidity',
      value: `$1.7M${NBSP}volume / <${NBSP}$1${NBSP}liquidity`,
      mark: 'severe',
      floorNote: null,
    });
    expect(row('priceChange24h')).toEqual({ name: '24h price change', value: '-6.8%', mark: 'clear', floorNote: null });
    expect(row('gtScore')).toEqual({
      name: 'GeckoTerminal trust score',
      value: '63.6/100',
      mark: 'caution',
      floorNote: null,
    });
    expect(row('communityReports')).toEqual({ name: 'Community reports', value: '0', mark: 'clear', floorNote: null });
    expect(row('gtScoreDetails')).toEqual({
      name: 'Low GeckoTerminal sub-scores',
      value: 'creation 0',
      mark: 'caution',
      floorNote: null,
    });

    const exit = factsOf(report).get('exitLiquidity');
    expect(exit?.statement).toBe('Exit liquidity: less than $1.');
    expect(exit?.source).toBe(
      'top-pools-by-token (relationships.base_token, relationships.quote_token, reserve_in_usd) + pools-multi (base_token_liquidity_usd, quote_token_liquidity_usd)',
    );
    expect(exit?.rule).toBe('exitLiquidity');
    expect(factsOf(report).get('mintAuthority')?.statement).toBe('Mint authority: unknown (the field was empty).');
    expect(factsOf(report).get('holderConcentration')?.threshold).toBe('80% or more');
    expect(factsOf(report).get('sellPressurePools')?.threshold).toBeNull();
  });

  it('words the same rows in Turkish', () => {
    const report = buildReport(load('night-after-1333-pro.json'), 'tr');
    expect(rowOf(report, 'exitLiquidity')).toEqual({
      name: 'Çıkış likiditesi',
      value: '1 dolardan az',
      mark: 'severe',
      floorNote: 'Skor en az 80: likidite çekilmiş.',
    });
    expect(rowOf(report, 'poolAge')).toEqual({
      name: 'Token yaşı',
      value: 'en az 4,7 saat',
      mark: 'severe',
      floorNote: 'Skor en az 50: çok yeni token.',
    });
    expect(rowOf(report, 'holderConcentration')?.value).toBe('%100');
    expect(rowOf(report, 'mintAuthority')?.value).toBe('bilinmiyor');
    expect(rowOf(report, 'volumeToLiquidity')?.value).toBe(`hacim${NBSP}1,7${NBSP}mn${NBSP}$ / likidite${NBSP}<${NBSP}1${NBSP}$`);
    expect(factsOf(report).get('holderConcentration')?.threshold).toBe('%80 ve üzeri');
  });

  it('words NIGHT on 6 Dec (pro key and Solana RPC: every rule had data) as label rows', () => {
    const assessment = load('night-after-dec06-0921-pro.json');
    expect(assessment.confidence).toBe(1);
    const report = buildReport(assessment, 'en');
    const row = (ruleId: RuleId) => rowOf(report, ruleId);
    expect(row('exitLiquidity')).toEqual({
      name: 'Exit liquidity',
      value: 'less than $1',
      mark: 'severe',
      floorNote: 'Score at least 80: liquidity pulled.',
    });
    expect(row('mintAuthority')).toEqual({ name: 'Minting right', value: 'closed', mark: 'clear', floorNote: null });
    expect(row('freezeAuthority')).toEqual({ name: 'Freezing right', value: 'closed', mark: 'clear', floorNote: null });
    expect(factsOf(report).get('mintAuthority')?.source).toBe('Solana RPC (mint account) (mintAuthority)');
    expect(row('volumeToLiquidity')?.value).toBe(`$690K${NBSP}volume / <${NBSP}$1${NBSP}liquidity`);
    expect(report.summary.advice.labelText).toBe("Liquidity has been pulled: if you buy, you most likely won't be able to sell.");
    expect(report.details.confidenceNote).toBe('Share of the check that could be run: 100%.');
  });

  it('words NIGHT on 8 Dec (pools no longer traded): the pull is remembered, every rule had data', () => {
    const assessment = load('night-after-dec08-0925-pro.json');
    expect(assessment).toMatchObject({ score: 80, band: 'critical', confidence: 1 });
    expect(assessment.floorsApplied.map((floor) => floor.reason)).toEqual(['LIQUIDITY_PULLED', 'VERY_NEW_TOKEN']);
    const report = buildReport(assessment, 'en');
    const row = (ruleId: RuleId) => rowOf(report, ruleId);
    expect(row('exitLiquidity')).toEqual({
      name: 'Exit liquidity',
      value: 'less than $1 left, no trades in 24 hours',
      mark: 'severe',
      floorNote: 'Score at least 80: liquidity pulled.',
    });
    expect(row('tokenExtensions')).toMatchObject({ value: 'none', mark: 'clear' });
    for (const ruleId of ['sellPressurePools', 'volumeToLiquidity', 'priceChange24h'] as const) {
      expect(row(ruleId)).toMatchObject({ value: 'no trades in the last 24 hours', mark: 'clear' });
    }
    expect(report.summary.advice.labelText).toBe("Liquidity has been pulled: if you buy, you most likely won't be able to sell.");
    expect(report.details.confidenceNote).toBe('Share of the check that could be run: 100%.');
  });

  it('shows volume and exit liquidity as two compact amounts for every token, never a bare ratio', () => {
    // Liquidity well above a dollar: the same two amounts, where the ratio alone used to stand.
    const en = rowOf(buildReport(healthy(), 'en'), 'volumeToLiquidity');
    const tr = rowOf(buildReport(healthy(), 'tr'), 'volumeToLiquidity');
    expect(en?.value).toBe(HEALTHY_VOLUME_ROW.en);
    expect(tr?.value).toBe(HEALTHY_VOLUME_ROW.tr);
    // The ratio stays in the sentence, next to the full amounts.
    expect(factsOf(buildReport(healthy(), 'en')).get('volumeToLiquidity')?.statement).toMatch(/× the liquidity\)\.$/);
    // An unknown rule says so, as every row does: no amount is guessed.
    expect(rowOf(buildReport(withoutPools(), 'en'), 'volumeToLiquidity')?.value).toBe('unknown');
  });

  it('names the technical term behind a plain row name: the same English term in both languages', () => {
    for (const language of REPORT_LANGUAGES) {
      const facts = factsOf(buildReport(load('night-after-dec06-0921-pro.json'), language));
      expect(facts.get('mintAuthority')?.term).toBe('mint authority');
      expect(facts.get('freezeAuthority')?.term).toBe('freeze authority');
      for (const [ruleId, fact] of facts) {
        if (ruleId !== 'mintAuthority' && ruleId !== 'freezeAuthority') expect(fact.term, ruleId).toBeNull();
      }
    }
  });

  it('holds the parts of text and trace: both stay as they were', () => {
    const assessments = [
      ...samples(),
      issuerControlled(),
      load('night-before-1321-pro.json'),
      load('night-after-1323-limited.json'),
      load('night-after-1333-pro.json'),
    ];
    for (const assessment of assessments) {
      for (const language of REPORT_LANGUAGES) {
        const words = REPORT_TEXT[language];
        for (const item of detailItems(buildReport(assessment, language))) {
          const { fact } = item;
          const finding = assessment.findings.find((f) => f.ruleId === item.ruleId);
          expect(fact.rule).toBe(item.ruleId);
          expect(fact.name).toBe(words.factName[item.ruleId]);
          expect(fact.statement).toMatch(/[.!?]$/);
          expect(item.text.startsWith(fact.statement.slice(0, -1))).toBe(true);
          if (fact.floorNote === null) expect(item.text).toBe(fact.statement);
          expect(fact.floorNote !== null).toBe(finding?.floor?.triggered === true);
          expect(item.trace).toBe(words.trace({ sources: fact.source, rule: fact.rule, threshold: fact.threshold }));
          if (item.status === 'unknown') expect([fact.value, fact.mark]).toEqual([words.unknownWord, 'unknown']);
        }
      }
    }
  });

  it('marks a risk severe from a triggered floor or config.facts.severeLevel, caution below it', () => {
    expect(RISK_CONFIG.facts.severeLevel).toBe(0.75);
    const markAt = (level: number) =>
      rowOf(buildReport(withLevels({ holderConcentration: level }), 'en'), 'holderConcentration')?.mark;
    expect(markAt(0.5)).toBe('caution');
    expect(markAt(0.75)).toBe('severe');
    expect(markAt(0)).toBe('clear');

    // The level is read from the config the report is built with; floors stay severe whatever it says.
    const strict = buildReport(load('night-after-1333-pro.json'), 'en', {
      ...RISK_CONFIG,
      facts: { severeLevel: 1.01 },
    });
    expect(rowOf(strict, 'holderConcentration')?.mark).toBe('caution');
    expect(rowOf(strict, 'volumeToLiquidity')?.mark).toBe('caution');
    expect(rowOf(strict, 'exitLiquidity')?.mark).toBe('severe');
    expect(rowOf(strict, 'poolAge')?.mark).toBe('severe');
  });

  it('never marks an unknown rule by the floor it could impose', () => {
    const exit = rowOf(buildReport(nothingKnown(), 'en'), 'exitLiquidity');
    expect(exit).toEqual({ name: 'Exit liquidity', value: 'unknown', mark: 'unknown', floorNote: null });
  });

  it('marks open authorities on an issuer-controlled token as info, with their value', () => {
    const report = buildReport(issuerControlled(), 'en');
    expect(rowOf(report, 'mintAuthority')).toEqual({
      name: 'Minting right',
      value: 'open',
      mark: 'info',
      floorNote: null,
    });
    expect(rowOf(buildReport(healthy(), 'tr'), 'freezeAuthority')?.value).toBe('kapalı');
  });

  it.each(REPORT_LANGUAGES)('names a missing exit by its kind instead of a dollar figure (%s)', (language) => {
    const values = REPORT_TEXT[language].factValues;
    const exitOf = (assessment: RiskAssessment) => rowOf(buildReport(assessment, language), 'exitLiquidity');
    expect(exitOf(withoutPools())).toMatchObject({ value: values.noPools, mark: 'severe' });
    expect(exitOf(assess(poolSections([{ address: 'P1', pair: OTHER }])))).toMatchObject({
      value: values.noTrustedExit,
      mark: 'severe',
    });
    expect(exitOf(assess(poolSections([{ address: 'P1', volume: '0' }])))).toMatchObject({
      value: values.noActiveExit,
      mark: 'severe',
    });
    expect(exitOf(drained())?.value).toBe(pick(language, '1 dolardan az', 'less than $1'));
    expect(exitOf(healthy())).toMatchObject({ value: pick(language, '2.500.000\u00A0$', '$2,500,000'), mark: 'clear' });
  });

  it.each(REPORT_LANGUAGES)('explains confidence, and the range only when the score line shows one (%s)', (language) => {
    const complete = buildReport(healthy(), language).details.confidenceNote;
    const partial = buildReport(assess({ tokenTrades: unavailable('token-trades', 'rate_limited') }), language).details
      .confidenceNote;
    expect(complete).toBe(pick(language, 'Yapılabilen kontrol payı: %100.', 'Share of the check that could be run: 100%.'));
    expect(partial).toBe(
      pick(
        language,
        'Yapılabilen kontrol payı: %96. Eksik verilere göre skor şu aralıkta olabilir: 0-4.',
        'Share of the check that could be run: 96%. Depending on the missing data, the score could be anywhere from 0 to 4.',
      ),
    );
  });

  it('never attaches a suffix to a number in Turkish row values, floor notes or the confidence note', () => {
    const assessments = [...samples(), issuerControlled(), load('night-after-1333-pro.json')];
    for (const assessment of assessments) {
      const report = buildReport(assessment, 'tr');
      const texts = [
        report.details.confidenceNote,
        ...detailItems(report).flatMap(({ fact }) => [fact.value, fact.floorNote ?? '']),
      ];
      for (const text of texts) expect(text).not.toMatch(/\d['’]/);
    }
  });
});

describe('label row names', () => {
  it.each(REPORT_LANGUAGES)('name the authorities with the words the summary uses for them (%s)', (language) => {
    const words = REPORT_TEXT[language];
    for (const rule of ['mintAuthority', 'freezeAuthority'] as const) {
      expect(words.topic[rule]).toContain(words.factName[rule].toLocaleLowerCase(language));
    }
  });
});
