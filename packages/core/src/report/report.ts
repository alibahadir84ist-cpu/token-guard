/**
 * Token Guard report (TR/EN) built from a RiskAssessment, in two layers that the web UI shows apart:
 * - summary: the one-sentence verdict, up to three risks in plain words, what to do, and the lines
 *   that are never dropped (limited mode, missing data). No sources, rules or thresholds.
 * - details: every finding with its source endpoints and fields, rule and matched threshold, the
 *   score line with confidence and range, and the sell-pressure block with the trades window.
 * Every finding also comes as a label row (`ReportItem.fact`): a short name, its figure in words and
 * a mark, with the floor note, source, rule and threshold apart, for the web page's "Token Facts".
 * Template based and deterministic: every number comes from the assessment's findings, every word
 * from glossary.ts.
 */
import { COINGECKO_ATTRIBUTION } from '../attribution';
import { RISK_CONFIG, type RiskConfig } from '../risk/config';
import { bandOf, computeScore } from '../risk/score';
import type {
  Finding,
  FindingStatus,
  Note,
  NoteCode,
  RiskAssessment,
  RuleId,
} from '../risk/types';
import { reportFormatter, type ReportFormatter } from './format';
import {
  BAND_TEXT,
  EXIT_LIQUIDITY_TEXT,
  FLOOR_REASON_TEXT,
  GT_SUBSCORE_TEXT,
  REPORT_TEXT,
  SOURCE_NAME_TEXT,
  SOURCE_TRACE_LABEL,
  UNKNOWN_REASON_TEXT,
  type ExtensionRiskWording,
  type ReportLanguage,
  type ReportWording,
} from './glossary';

/** Most risks in the summary. The list is never padded. */
export const MAX_LISTED_RISKS = 3;

/** Sell-pressure rules have their own block in the details, so the trades window is always visible. */
const SELL_PRESSURE_RULES: readonly RuleId[] = ['sellPressurePools', 'sellPressureTrades'];

/** Keys of the gtScoreDetails measurement that are not sub-scores. */
const GT_DETAIL_META_KEYS = new Set(['lowSubScores', 'lowSubscoreBelow']);

/** The Token-2022 extensions the tokenExtensions rule scores, by their jsonParsed names. */
const SCORED_EXTENSIONS = new Set([
  'permanentDelegate',
  'transferFeeConfig',
  'transferHook',
  'nonTransferable',
  'defaultAccountState',
]);

/**
 * How a finding's row is marked on the label. A risk is severe (✕) when it triggers a score floor or
 * its level reaches `config.facts.severeLevel`, caution (!) otherwise. A finding without risk is
 * "clear" (a dash), never a check mark: that would read as "safe".
 */
export type FactMark = 'severe' | 'caution' | 'unknown' | 'clear' | 'info';

/** A finding as one row of the label, with the parts of `text` and `trace` apart. */
export interface ReportFact {
  /** Short row name, e.g. "Top 10 wallets". */
  name: string;
  /** The English technical term behind the name, e.g. "mint authority"; null when the name is the term. */
  term: string | null;
  /** The figure in words, from the same measured value as `text`: "less than $1", "at least 4.7 hours", "unknown". */
  value: string;
  mark: FactMark;
  /** The finding in one sentence without its floor note: `text` up to the note. */
  statement: string;
  /** "Score at least 80: liquidity pulled." when the finding triggered a floor; otherwise null. */
  floorNote: string | null;
  /** Source endpoints and fields, as in `trace`. */
  source: string;
  rule: RuleId;
  /** The configured threshold that matched, in the reader's language; null when none matched. */
  threshold: string | null;
}

/** A finding in the details: its figure, explanations, and where it came from. */
export interface ReportItem {
  ruleId: RuleId;
  status: FindingStatus;
  /** The finding in one sentence, with its figure. */
  text: string;
  /** Explanations and caveats, one sentence each. */
  details: string[];
  /** Source endpoints and fields, the rule, and the configured threshold that matched. */
  trace: string;
  /** The same finding as a label row. */
  fact: ReportFact;
}

/** A risk in the summary: one plain sentence with its figure and without technical terms. */
export interface SummaryRisk {
  ruleId: RuleId;
  text: string;
}

/** The short view, shown by default. */
export interface ReportSummary {
  /** One sentence: band, score, and the reasons of any floor. */
  verdict: string;
  /** Set only in limited (keyless) mode, which must never be silent. */
  limitedMode: string | null;
  /** "Some data is missing", set only when confidence is below `config.summary.minConfidence`. */
  dataGap: string | null;
  risksHeading: string;
  /**
   * Up to MAX_LISTED_RISKS risks: triggered floors first, then points. A technical finding
   * (`config.summary.technicalRules`) is listed only when it changes the band.
   */
  risks: SummaryRisk[];
  /**
   * Shown instead of the risk list when it is empty. Null when the token could not be rated: then
   * neither the list nor this line is shown.
   */
  noRisk: string | null;
  /**
   * Safety guidance, never investment advice: the strongest floor reason's own sentence when a floor
   * applies, otherwise the band's. `text` stands alone after the risk list (the CLI). `labelText` is
   * for a view that shows the band right above it and the findings below (the web label): the same
   * floor sentence, or the band's guidance without the band's name.
   */
  advice: { heading: string; text: string; labelText: string };
}

/** The full view: every finding with its source, rule and threshold. */
export interface ReportDetails {
  heading: string;
  scoreLine: string;
  /** Always explains confidence ("how much could be checked", not "how trustworthy"); the range too when shown. */
  scoreLegend: string;
  /** Confidence, and the range when the score line shows one, in plain sentences (the line under the label). */
  confidenceNote: string;
  /** The sources limited mode could not reach; set only in limited mode. */
  limitedMode: string | null;
  /** Headings of the item lists below, in the report's language, so every view words them the same. */
  sectionHeadings: {
    unknowns: string;
    risks: string;
    sellPressure: string;
    info: string;
    otherChecks: string;
  };
  unknowns: ReportItem[];
  /** Every risk outside the sell-pressure block, most important first. */
  risks: ReportItem[];
  /** Pool sell pressure and the recent trades with their window, always present. */
  sellPressure: ReportItem[];
  info: ReportItem[];
  /** Checks that had data and found no risk. */
  otherChecks: ReportItem[];
  dataTime: string;
}

export interface TokenReport {
  language: ReportLanguage;
  address: string;
  title: string;
  /** The token's name and symbol as in the title, or "Unknown token": the label's token line. */
  token: string;
  summary: ReportSummary;
  details: ReportDetails;
  /** Shown under either view: wherever CoinGecko data is shown, these two lines are too. */
  attribution: { text: string; url: string };
  disclaimer: string;
}

interface Context {
  language: ReportLanguage;
  words: ReportWording;
  format: ReportFormatter;
  config: RiskConfig;
}

export function buildReport(
  assessment: RiskAssessment,
  language: ReportLanguage,
  config: RiskConfig = RISK_CONFIG,
): TokenReport {
  const context: Context = { language, words: REPORT_TEXT[language], format: reportFormatter(language), config };
  const { words } = context;
  const token = tokenLabel(assessment);
  return {
    language,
    address: assessment.address,
    // Without a name or symbol the title says so; the address has its own line and is never a name.
    title: words.title(token ?? words.unknownToken),
    token: token ?? words.unknownToken,
    summary: summaryOf(assessment, token ?? words.thisToken, context),
    details: detailsOf(assessment, context),
    attribution: { ...COINGECKO_ATTRIBUTION },
    disclaimer: words.disclaimer,
  };
}

function summaryOf(assessment: RiskAssessment, token: string, context: Context): ReportSummary {
  const { words, config } = context;
  const risks = rankRisks(assessment.findings)
    .filter((f) => !supportsOnly(f) && (!isTechnical(f, config) || changesBand(f, assessment, config)))
    .slice(0, MAX_LISTED_RISKS);
  const anyRisk = assessment.findings.some((f) => f.status === 'risk');
  // Without a score the verdict already says that no data could be fetched: nothing to list.
  const rated = assessment.score !== null;
  let noRisk: string | null = null;
  if (rated && risks.length === 0) noRisk = anyRisk ? words.summary.onlyMinorRisks : words.noRisk;
  return {
    verdict: verdictOf(assessment, token, context),
    limitedMode: assessment.limitedMode.active ? words.summary.limitedMode : null,
    dataGap: rated ? dataGapOf(assessment, context) : null,
    risksHeading: assessment.band === 'low' ? words.headings.pointsToNote : words.headings.mainRisks,
    risks: risks.map((f) => ({ ruleId: f.ruleId, text: sentence(summaryLine(f, context)) })),
    noRisk,
    advice: { heading: words.summary.adviceHeading, ...adviceOf(assessment, words) },
  };
}

/** The strongest floor's sentence (ties: rule order), or the band's guidance when no floor applies. */
function adviceOf(assessment: RiskAssessment, words: ReportWording): { text: string; labelText: string } {
  const strongest = [...assessment.floorsApplied].sort((a, b) => b.minScore - a.minScore)[0];
  if (strongest) {
    const sentence = words.summary.floorAdvice[strongest.reason];
    return { text: sentence, labelText: sentence };
  }
  const band = assessment.band ?? 'unknown';
  return { text: words.summary.advice[band], labelText: words.summary.labelAdvice[band] };
}

function detailsOf(assessment: RiskAssessment, context: Context): ReportDetails {
  const { words, format } = context;
  const { findings } = assessment;
  const item = (finding: Finding) => itemFor(finding, context);
  const isSellPressure = (finding: Finding) => SELL_PRESSURE_RULES.includes(finding.ruleId);
  return {
    heading: words.headings.details,
    scoreLine: scoreLineOf(assessment, context),
    scoreLegend: words.scoreLegend(showsRange(assessment)),
    confidenceNote: confidenceNoteOf(assessment, context),
    limitedMode: assessment.limitedMode.active
      ? words.limitedModeDetails(missingSources(assessment, context))
      : null,
    sectionHeadings: {
      unknowns: words.headings.unknowns,
      risks: words.headings.risksFound,
      sellPressure: words.headings.sellPressure,
      info: words.headings.info,
      otherChecks: words.headings.otherChecks,
    },
    unknowns: findings.filter((f) => f.status === 'unknown' && !isSellPressure(f)).map(item),
    risks: rankRisks(findings).filter((f) => !isSellPressure(f)).map(item),
    sellPressure: SELL_PRESSURE_RULES.flatMap((ruleId) => findings.filter((f) => f.ruleId === ruleId)).map(item),
    info: findings.filter((f) => f.status === 'info').map(item),
    otherChecks: findings.filter((f) => f.status === 'ok' && !isSellPressure(f)).map(item),
    dataTime: words.dataTime(format.dateTime(assessment.fetchedAt)),
  };
}

/** Sell pressure without risk gets a plain dash: a check mark would read as "safe". */
const SELL_PRESSURE_MARKERS: Readonly<Record<FindingStatus, string>> = { risk: '!', ok: '-', info: 'i', unknown: '?' };

/** Plain-text rendering for the CLI: the summary, or with `details` the full report. */
export function renderReportText(report: TokenReport, options: { details?: boolean } = {}): string {
  const words = REPORT_TEXT[report.language];
  const { summary } = report;
  const lines = [report.title, `${words.addressLabel}: ${report.address}`, '', summary.verdict];
  if (summary.limitedMode) lines.push(`!! ${summary.limitedMode}`);
  if (summary.dataGap) lines.push(summary.dataGap);
  if (summary.risks.length > 0 || summary.noRisk) {
    lines.push('', `${summary.risksHeading}:`);
    if (summary.noRisk) lines.push(summary.noRisk);
    summary.risks.forEach((risk, index) => lines.push(`${index + 1}. ${risk.text}`));
  }
  lines.push('', `${summary.advice.heading} ${summary.advice.text}`);
  if (options.details) lines.push('', ...detailLines(report.details));
  lines.push('', `${report.attribution.text} (${report.attribution.url})`, report.disclaimer);
  return lines.join('\n');
}

function detailLines(details: ReportDetails): string[] {
  const headings = details.sectionHeadings;
  const lines = [`--- ${details.heading} ---`, details.scoreLine, details.scoreLegend];
  if (details.limitedMode) lines.push(`!! ${details.limitedMode}`);
  const block = (
    heading: string,
    items: readonly ReportItem[],
    marker: (entry: ReportItem, index: number) => string,
  ) => {
    if (items.length === 0) return;
    lines.push('', `${heading}:`);
    items.forEach((entry, index) => {
      const mark = marker(entry, index);
      const indent = ' '.repeat(mark.length + 1);
      lines.push(`${mark} ${entry.text}`, ...entry.details.map((d) => indent + d), indent + entry.trace);
    });
  };
  block(headings.unknowns, details.unknowns, () => '?');
  block(headings.risks, details.risks, (_entry, index) => `${index + 1}.`);
  block(headings.sellPressure, details.sellPressure, (entry) => SELL_PRESSURE_MARKERS[entry.status]);
  block(headings.info, details.info, () => 'i');
  block(headings.otherChecks, details.otherChecks, () => '✓');
  lines.push('', details.dataTime);
  return lines;
}

/** "Name (SYMBOL)", or whichever of the two exists. */
function tokenLabel(assessment: RiskAssessment): string | null {
  const name = assessment.name?.trim() || null;
  const symbol = assessment.symbol?.trim() || null;
  if (name && symbol && name.toLowerCase() !== symbol.toLowerCase()) return `${name} (${symbol})`;
  return name ?? symbol;
}

function verdictOf(assessment: RiskAssessment, token: string, context: Context): string {
  const { words, format, language, config } = context;
  if (assessment.score === null || assessment.band === null) return words.verdictUnknown(token);
  // The range only goes up from the score; name its top when missing data could change the band.
  const upTo =
    bandOf(assessment.range.max, config) !== assessment.band ? format.integer(assessment.range.max) : null;
  const reasons = [
    ...new Set(
      [...assessment.floorsApplied]
        .sort((a, b) => b.minScore - a.minScore)
        .map((floor) => FLOOR_REASON_TEXT[language][floor.reason]),
    ),
  ];
  return words.verdict({
    token,
    band: BAND_TEXT[language][assessment.band],
    score: format.integer(assessment.score),
    upTo,
    reasons: reasons.length > 0 ? format.list(reasons) : null,
  });
}

/** "Some data is missing", naming the plain topics of the unknown rules, weightiest first. */
function dataGapOf(assessment: RiskAssessment, { words, format, config }: Context): string | null {
  if (assessment.confidence >= config.summary.minConfidence) return null;
  const topics = [
    ...new Set(
      assessment.findings
        .filter((f) => f.status === 'unknown' && !isTechnical(f, config))
        .sort((a, b) => b.weight - a.weight)
        .map((f) => words.topic[f.ruleId]),
    ),
  ];
  const mayBeHigher = assessment.score !== null && assessment.range.max > assessment.score;
  return words.summary.dataGap(topics.length > 0 ? format.list(topics) : null, mayBeHigher);
}

/** The score line shows a range only for a rated token whose unknown rules leave room for change. */
function showsRange(assessment: RiskAssessment): boolean {
  return assessment.score !== null && assessment.band !== null && assessment.range.min !== assessment.range.max;
}

function scoreLineOf(assessment: RiskAssessment, { words, format, language }: Context): string {
  const confidence = format.wholePercent(assessment.confidence);
  if (assessment.score === null || assessment.band === null) return words.scoreUnknownLine(confidence);
  const { min, max } = assessment.range;
  return words.scoreLine({
    score: format.integer(assessment.score),
    band: BAND_TEXT[language][assessment.band],
    confidence,
    range: showsRange(assessment) ? `${format.integer(min)}-${format.integer(max)}` : null,
  });
}

function confidenceNoteOf(assessment: RiskAssessment, { words, format }: Context): string {
  const { min, max } = assessment.range;
  return words.confidenceNote({
    confidence: format.wholePercent(assessment.confidence),
    range: showsRange(assessment) ? { min: format.integer(min), max: format.integer(max) } : null,
  });
}

/** Sources that limited mode could not reach, by name. */
function missingSources(assessment: RiskAssessment, { format, language }: Context): string | null {
  const names = assessment.unavailableSources
    .filter((source) => source.reason === 'requires_api_key')
    .map((source) => SOURCE_NAME_TEXT[language][source.endpointId] ?? source.endpointId);
  return names.length > 0 ? format.list([...new Set(names)]) : null;
}

const noteOf = (finding: Finding, code: NoteCode): Note | undefined =>
  finding.notes.find((note) => note.code === code);

/** Recent trades that only support the pool counts never rank as a main risk. */
const supportsOnly = (finding: Finding) => noteOf(finding, 'TRADES_SUPPORTING_ONLY') !== undefined;

const isTechnical = (finding: Finding, config: RiskConfig) =>
  config.summary.technicalRules.includes(finding.ruleId);

/** Whether the band would be different if this finding had found no risk, all else unchanged. */
function changesBand(finding: Finding, assessment: RiskAssessment, config: RiskConfig): boolean {
  const band = computeScore(assessment.findings, config).band;
  if (band === null) return false;
  const withoutIt = assessment.findings.map((f) =>
    f === finding ? { ...f, level: 0, points: 0, floor: f.floor ? { ...f.floor, triggered: false } : null } : f,
  );
  return computeScore(withoutIt, config).band !== band;
}

/** Every risk in order of importance: triggered floors (strongest first), then points, then weight. */
function rankRisks(findings: readonly Finding[]): Finding[] {
  const floorOf = (finding: Finding) => (finding.floor?.triggered ? finding.floor.minScore : 0);
  return findings
    .map((finding, order) => ({ finding, order }))
    .filter(({ finding }) => finding.status === 'risk')
    .sort(
      (a, b) =>
        floorOf(b.finding) - floorOf(a.finding) ||
        (b.finding.points ?? 0) - (a.finding.points ?? 0) ||
        b.finding.weight - a.finding.weight ||
        a.order - b.order,
    )
    .map(({ finding }) => finding);
}

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** A measured number of the finding, or null when it does not carry one. */
function measuredNumber(finding: Finding, key: string): number | null {
  const value = finding.measured[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function measuredText(finding: Finding, key: string): string | null {
  const value = finding.measured[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

function numberParam(note: Note | undefined, key: string): number | null {
  const value = note?.params?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringParam(note: Note | undefined, key: string): string | null {
  const value = note?.params?.[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** CoinGecko lists no pool for the token at all (the rule measured 0 pools). */
function noPools(finding: Finding): boolean {
  return measuredNumber(finding, 'poolsScanned') === 0;
}

/**
 * Trusted-pair pools exist, but none was traded in the last 24 hours. Assessments made before the
 * inactive-pool count existed lack it: then this is false and their wording stays as it was.
 */
function noActiveExit(finding: Finding): boolean {
  const trusted = measuredNumber(finding, 'trustedPairPools');
  return trusted !== null && trusted > 0 && measuredNumber(finding, 'inactivePairPools') === trusted;
}

/**
 * No trusted pool was traded in the last 24 hours, and what is left in them is so little that the
 * liquidity counts as pulled (the floor says so): the amount left, otherwise null.
 */
function pulledIdleUsd(finding: Finding): number | null {
  const idle = measuredNumber(finding, 'idleExitLiquidityUsd');
  const pulled = finding.floor?.triggered === true && finding.floor.reason === 'LIQUIDITY_PULLED';
  return idle !== null && pulled && noActiveExit(finding) ? idle : null;
}

/** No trade in the last 24 hours: a known value for the rules on trades and pool figures. */
function noTrades(finding: Finding): boolean {
  return finding.measured.noTrades24h === true;
}

/** Exit liquidity is a lower bound when the pool scan or the composition lookup was incomplete. */
function exitIsLowerBound(finding: Finding, usd: number | null): boolean {
  const incomplete =
    noteOf(finding, 'POOL_SCAN_INCOMPLETE') !== undefined || noteOf(finding, 'EXIT_LIQUIDITY_PARTIAL') !== undefined;
  return incomplete && usd !== null && usd >= 1;
}

/** The GeckoTerminal sub-scores under the configured limit, by name: "pool 10, transactions 10 and creation 0". */
function lowSubScores(finding: Finding, { format, language, config }: Context): string | null {
  const below = measuredNumber(finding, 'lowSubscoreBelow') ?? config.rules.gtScoreDetails.lowSubscoreBelow;
  const lowOnes = Object.entries(finding.measured).flatMap(([key, value]) =>
    !GT_DETAIL_META_KEYS.has(key) && typeof value === 'number' && value < below
      ? [`${GT_SUBSCORE_TEXT[language][key] ?? key} ${format.decimal(value)}`]
      : [],
  );
  return lowOnes.length > 0 ? format.list(lowOnes) : null;
}

/** A risk in plain words for the summary: its figure, no source, rule or threshold. */
function summaryLine(finding: Finding, context: Context): string {
  const { words, format, language } = context;
  const wording = words.summaryRules;
  const measured = (key: string) => measuredNumber(finding, key);
  /** A figure the finding does not carry is shown as unknown, never guessed. */
  const show = (value: number | null, formatValue: (v: number) => string) =>
    value === null ? words.unknownWord : formatValue(value);

  switch (finding.ruleId) {
    case 'exitLiquidity': {
      if (noPools(finding)) return wording.noPools;
      if (measured('trustedPairPools') === 0) return wording.noTrustedExit;
      const pulledIdle = pulledIdleUsd(finding);
      if (pulledIdle !== null) return wording.pulledIdle(format.usd(pulledIdle));
      if (noActiveExit(finding)) return wording.noActiveExit;
      const usd = measured('exitLiquidityUsd');
      return wording.exitLiquidity(
        show(usd, format.usd),
        exitIsLowerBound(finding, usd),
        EXIT_LIQUIDITY_TEXT[language].short,
      );
    }
    case 'poolAge':
      return wording.poolAge(show(measured('ageDays'), format.age));
    case 'mintAuthority':
      return wording.mintAuthorityOpen;
    case 'freezeAuthority':
      return wording.freezeAuthorityOpen;
    case 'tokenExtensions':
      // Each risky extension in its own plain sentence, strongest first.
      return extensionRisks(finding, wording.tokenExtensions, context, 'risks').join(' ');
    case 'holderConcentration':
      return wording.holderConcentration(show(measured('top10Percent'), format.percent));
    case 'sellPressurePools':
      return wording.sellPressurePools(show(measured('sellShareCount'), format.share));
    case 'sellPressureTrades':
      return wording.sellPressureTrades(
        show(measured('sellShareUsd'), format.share),
        show(measured('windowSeconds'), format.duration),
      );
    case 'volumeToLiquidity':
      return wording.volumeToLiquidity(
        show(measured('volumeH24Usd'), format.usd),
        finding.step?.compare === 'below' ? 'low' : 'high',
      );
    case 'priceChange24h':
      return wording.priceChange24h(show(measured('priceChangePercent'), format.change));
    case 'gtScore':
      return wording.gtScore(show(measured('gtScore'), format.decimal));
    case 'communityReports':
      return wording.communityReports(show(measured('susReports'), format.integer));
    case 'gtScoreDetails':
      return wording.gtScoreDetails(lowSubScores(finding, context) ?? words.unknownWord);
  }
}

function itemFor(finding: Finding, context: Context): ReportItem {
  const { line, details } =
    finding.status === 'unknown' ? unknownLines(finding, context) : knownLines(finding, context);
  return {
    ruleId: finding.ruleId,
    status: finding.status,
    text: sentence(withFloor(line, finding, context)),
    details,
    trace: context.words.trace({
      sources: sourcesOf(finding),
      rule: finding.ruleId,
      threshold: thresholdOf(finding, context),
    }),
    fact: factOf(finding, sentence(line), context),
  };
}

function withFloor(line: string, finding: Finding, { words, format, language }: Context): string {
  if (!finding.floor?.triggered) return line;
  const reason = FLOOR_REASON_TEXT[language][finding.floor.reason];
  return `${line} ${words.floorNote(reason, format.integer(finding.floor.minScore))}`;
}

/** The source endpoints and fields: "top-pools-by-token (pool_created_at) + pools-multi (…)". */
function sourcesOf(finding: Finding): string {
  return finding.sources
    .map((source) => `${SOURCE_TRACE_LABEL[source.endpointId] ?? source.endpointId} (${source.fields.join(', ')})`)
    .join(' + ');
}

function thresholdOf(finding: Finding, { format }: Context): string | null {
  return finding.step ? format.threshold(finding.step) : null;
}

function factOf(finding: Finding, statement: string, context: Context): ReportFact {
  const { words, format, language } = context;
  const floor = finding.floor?.triggered ? finding.floor : null;
  return {
    name: words.factName[finding.ruleId],
    term: words.factTerm[finding.ruleId] ?? null,
    value: finding.status === 'unknown' ? words.unknownWord : factValue(finding, context),
    mark: markOf(finding, context.config),
    statement,
    floorNote: floor
      ? words.factFloorNote(FLOOR_REASON_TEXT[language][floor.reason], format.integer(floor.minScore))
      : null,
    source: sourcesOf(finding),
    rule: finding.ruleId,
    threshold: thresholdOf(finding, context),
  };
}

/**
 * Only a triggered floor counts: an unknown rule carries the strongest floor it could impose, untriggered,
 * and no level.
 */
function markOf(finding: Finding, config: RiskConfig): FactMark {
  switch (finding.status) {
    case 'unknown':
      return 'unknown';
    case 'info':
      return 'info';
    case 'ok':
      return 'clear';
    case 'risk':
      return finding.floor?.triggered || (finding.level ?? 0) >= config.facts.severeLevel ? 'severe' : 'caution';
  }
}

/** A known finding's figure in words, from the same measured values and formats as its sentence. */
function factValue(finding: Finding, context: Context): string {
  const { words, format } = context;
  const values = words.factValues;
  const measured = (key: string) => measuredNumber(finding, key);
  /** A figure the finding does not carry is shown as unknown, never guessed. */
  const show = (value: number | null, formatValue: (v: number) => string) =>
    value === null ? words.unknownWord : formatValue(value);

  if (noTrades(finding)) return values.noTrades;
  switch (finding.ruleId) {
    case 'exitLiquidity': {
      if (noPools(finding)) return values.noPools;
      if (measured('trustedPairPools') === 0) return values.noTrustedExit;
      const pulledIdle = pulledIdleUsd(finding);
      if (pulledIdle !== null) return values.pulledIdle(format.usd(pulledIdle));
      if (noActiveExit(finding)) return values.noActiveExit;
      const usd = measured('exitLiquidityUsd');
      const amount = show(usd, format.usd);
      return exitIsLowerBound(finding, usd) ? values.atLeast(amount) : amount;
    }
    case 'poolAge':
      // The oldest pool CoinGecko lists: the token can be older, never younger.
      return values.atLeast(show(measured('ageDays'), format.age));
    case 'mintAuthority':
    case 'freezeAuthority':
      // ok = the authority is closed; risk and info = it is open.
      return values.authority(finding.status !== 'ok');
    case 'tokenExtensions':
      return extensionsFound(finding, context);
    case 'holderConcentration':
      return show(measured('top10Percent'), format.percent);
    case 'sellPressurePools':
      return show(measured('sellShareCount'), format.share);
    case 'sellPressureTrades':
      return show(measured('sellShareUsd'), format.share);
    case 'volumeToLiquidity':
      // Both amounts for every token: next to an exit liquidity under a dollar a ratio means nothing,
      // and one shape reads the same on every label. The ratio is in the sentence and the threshold.
      return values.volumeAndLiquidity(
        show(measured('volumeH24Usd'), format.usdCompact),
        show(measured('exitLiquidityUsd'), format.usdCompact),
      );
    case 'priceChange24h':
      return show(measured('priceChangePercent'), format.change);
    case 'gtScore':
      return values.outOf100(show(measured('gtScore'), format.decimal));
    case 'communityReports':
      return show(measured('susReports'), format.integer);
    case 'gtScoreDetails':
      return lowSubScores(finding, context) ?? values.noLowSubScores;
  }
}

interface Lines {
  line: string;
  details: string[];
}

function unknownLines(finding: Finding, { words, format, language }: Context): Lines {
  const reason = UNKNOWN_REASON_TEXT[language][finding.unknownReason ?? 'missing_field'];
  const details: string[] = [];
  if (finding.ruleId === 'sellPressureTrades') {
    // Even without a verdict on the trades, their window stays visible when it is known.
    const window = noteOf(finding, 'TRADES_WINDOW');
    const seconds = numberParam(window, 'seconds');
    const trades = numberParam(window, 'trades');
    if (seconds !== null && trades !== null) {
      details.push(words.rules.sellPressureTrades.window(format.duration(seconds), format.integer(trades)));
    }
  }
  if (finding.ruleId === 'tokenExtensions') {
    const unreadable = measuredNumber(finding, 'unreadableExtensions');
    if (unreadable) details.push(words.rules.tokenExtensions.unreadable(format.integer(unreadable), unreadable));
  }
  return { line: words.unknownItem(words.ruleName[finding.ruleId], reason), details };
}

/**
 * The checked extensions a finding found, by short name, or "none": the label row's value. A fee is
 * named whenever it is above 0, a hook only when a program is set.
 */
function extensionsFound(finding: Finding, { words, format }: Context): string {
  const names = words.factValues.extensions;
  const found: string[] = [];
  if (measuredText(finding, 'permanentDelegate')) found.push(names.permanentDelegate);
  if (finding.measured.nonTransferable === true) found.push(names.nonTransferable);
  if (finding.measured.defaultAccountState === 'frozen') found.push(names.frozenByDefault);
  const fee = measuredNumber(finding, 'transferFeePercent');
  if (fee !== null && fee > 0) found.push(names.transferFee(format.fee(fee)));
  if (measuredText(finding, 'transferHookProgram')) found.push(names.transferHook);
  return found.length > 0 ? format.list(found) : names.none;
}

/**
 * What each extension found means for a holder, strongest first. `risks` keeps a fee only when it
 * reaches a threshold (the summary lists risks); `all` keeps any fee above 0 (the details show it).
 */
function extensionRisks(
  finding: Finding,
  wording: ExtensionRiskWording,
  { format }: Context,
  which: 'risks' | 'all',
): string[] {
  const sentences: string[] = [];
  if (measuredText(finding, 'permanentDelegate')) {
    // On an issuer-managed token it is a caution with its own sentence. Otherwise its floor note
    // already says it in the details, so only the summary repeats it (the user's decision, 2026-12-06).
    if (measuredText(finding, 'permanentDelegateIssuerCategory')) sentences.push(wording.permanentDelegateIssuer);
    else if (which === 'risks' || !finding.floor?.triggered) sentences.push(wording.permanentDelegate);
  }
  if (finding.measured.nonTransferable === true) sentences.push(wording.nonTransferable);
  if (finding.measured.defaultAccountState === 'frozen') sentences.push(wording.frozenByDefault);
  const fee = measuredNumber(finding, 'transferFeePercent');
  const feeIsRisk = (measuredNumber(finding, 'transferFeeLevel') ?? 0) > 0;
  if (fee !== null && fee > 0 && (which === 'all' || feeIsRisk)) sentences.push(wording.transferFee(format.fee(fee)));
  if (measuredText(finding, 'transferHookProgram')) sentences.push(wording.transferHook);
  return sentences;
}

/** The mint's extensions that the rule does not score, by their jsonParsed names. */
function otherExtensions(finding: Finding): string[] {
  const names = measuredText(finding, 'extensions');
  return names === null ? [] : names.split(', ').filter((name) => !SCORED_EXTENSIONS.has(name));
}

function knownLines(finding: Finding, context: Context): Lines {
  const { words, format, language, config } = context;
  const { rules } = words;
  const measured = (key: string) => measuredNumber(finding, key);
  const text = (key: string) => measuredText(finding, key);
  /** A figure the finding does not carry is shown as unknown, never guessed. */
  const show = (value: number | null, formatValue: (v: number) => string) =>
    value === null ? words.unknownWord : formatValue(value);
  const poolName = stringParam(noteOf(finding, 'MEASURED_IN_POOL'), 'name');

  if (noTrades(finding)) return { line: words.noTradesItem(words.ruleName[finding.ruleId]), details: [] };
  switch (finding.ruleId) {
    case 'exitLiquidity': {
      const usd = measured('exitLiquidityUsd');
      const scan = noteOf(finding, 'POOL_SCAN_INCOMPLETE');
      const partial = noteOf(finding, 'EXIT_LIQUIDITY_PARTIAL');
      const quotes = stringParam(noteOf(finding, 'EXIT_LIQUIDITY_DEFINITION'), 'trustedQuotes') ?? '';
      let definition = EXIT_LIQUIDITY_TEXT[language].explain(quotes);
      if (noPools(finding)) definition = rules.exitLiquidity.noPools;
      else if (measured('trustedPairPools') === 0) definition = rules.exitLiquidity.noTrustedPair(quotes);
      else if (noActiveExit(finding)) definition = rules.exitLiquidity.noActivePair(quotes);
      const details = [definition];
      // What is left in pools that stopped trading: it tells pulled liquidity from idle pools.
      const idle = measured('idleExitLiquidityUsd');
      if (idle !== null && noActiveExit(finding)) details.push(rules.exitLiquidity.idleLeft(format.usd(idle)));
      if (finding.possibleFloor) details.push(rules.exitLiquidity.idleUnknown(format.integer(finding.possibleFloor.minScore)));
      const reference = text('referencePoolName');
      if (reference) details.push(rules.exitLiquidity.referencePool(reference));
      const scanned = numberParam(scan, 'poolsScanned');
      if (scanned !== null) details.push(rules.exitLiquidity.lowerBoundScan(format.integer(scanned)));
      // Pools without composition and, since the active-pool rule, pools without a readable volume.
      const withoutComposition = numberParam(partial, 'poolsWithoutComposition');
      const withoutVolume = numberParam(partial, 'poolsWithoutVolume');
      if (withoutComposition !== null || withoutVolume !== null) {
        const withoutData = (withoutComposition ?? 0) + (withoutVolume ?? 0);
        details.push(rules.exitLiquidity.lowerBoundPartial(format.integer(withoutData)));
      }
      return { line: rules.exitLiquidity.value(show(usd, format.usd), exitIsLowerBound(finding, usd)), details };
    }
    case 'poolAge': {
      const name = text('oldestPoolName');
      const created = text('oldestPoolCreatedAt');
      return {
        line: rules.poolAge.value(show(measured('ageDays'), format.age)),
        details: name && created ? [rules.poolAge.oldestPool(name, format.dateTime(created))] : [],
      };
    }
    case 'mintAuthority':
    case 'freezeAuthority': {
      const wording = rules[finding.ruleId];
      const details: string[] = [];
      if (noteOf(finding, 'AUTHORITY_FROM_RPC')) details.push(rules.authorityFromRpc);
      if (finding.status === 'info') {
        const category = text('issuerCategory');
        if (category) details.push(rules.issuerControlled(category));
      } else if (finding.status === 'risk') {
        details.push(wording.explainOpen);
        if (noteOf(finding, 'ISSUER_STATUS_UNKNOWN')) details.push(rules.issuerUnknown);
      }
      // ok = the authority is closed; risk and info = it is open.
      return { line: wording.value(finding.status !== 'ok'), details };
    }
    case 'tokenExtensions': {
      const wording = rules.tokenExtensions;
      const details: string[] = [];
      if (text('tokenProgram') === 'spl-token') details.push(wording.classic);
      details.push(...extensionRisks(finding, wording, context, 'all'));
      const issuerCategory = text('permanentDelegateIssuerCategory');
      if (issuerCategory) details.push(wording.delegateIssuer(issuerCategory));
      else if (text('permanentDelegate') && noteOf(finding, 'ISSUER_STATUS_UNKNOWN')) details.push(rules.issuerUnknown);
      const older = measured('transferFeeOlderPercent');
      const newer = measured('transferFeeNewerPercent');
      const epoch = measured('transferFeeNewerEpoch');
      if (older !== null && newer !== null && epoch !== null && older !== newer) {
        details.push(wording.feeSettings(format.fee(older), format.fee(newer), format.integer(epoch)));
      }
      if (text('transferFeeAuthority')) {
        details.push(measured('transferFeePercent') === 0 ? wording.feeCanBeSet : wording.feeCanChange);
      }
      if (text('transferHookAuthority') && !text('transferHookProgram')) details.push(wording.hookCanBeSet);
      const others = otherExtensions(finding);
      if (others.length > 0) details.push(wording.others(others.join(', ')));
      const unreadable = measured('unreadableExtensions');
      if (unreadable) details.push(wording.unreadable(format.integer(unreadable), unreadable));
      return { line: wording.value(extensionsFound(finding, context)), details };
    }
    case 'holderConcentration': {
      const details: string[] = [];
      if (noteOf(finding, 'TOP_HOLDERS_MAY_BE_EXCHANGES_OR_POOLS')) details.push(rules.holderConcentration.caveat);
      if (noteOf(finding, 'HOLDERS_FROM_TOP_HOLDERS')) details.push(rules.holderConcentration.fromTopHolders);
      return { line: rules.holderConcentration.value(show(measured('top10Percent'), format.percent)), details };
    }
    case 'sellPressurePools':
      return {
        line: rules.sellPressurePools.value(
          show(measured('sellShareCount'), format.share),
          show(measured('sells'), format.integer),
          show(measured('buys'), format.integer),
        ),
        details: [],
      };
    case 'sellPressureTrades': {
      const details: string[] = [];
      const supporting = noteOf(finding, 'TRADES_SUPPORTING_ONLY');
      if (supporting) {
        details.push(
          rules.sellPressureTrades.supportingOnly(
            show(numberParam(supporting, 'minWindowSeconds'), format.duration),
          ),
        );
      }
      const anomalous = numberParam(noteOf(finding, 'ANOMALOUS_TRADES_SKIPPED'), 'count');
      if (anomalous !== null) details.push(rules.sellPressureTrades.anomalousSkipped(format.integer(anomalous)));
      return {
        line: rules.sellPressureTrades.value(
          show(measured('sellShareUsd'), format.share),
          show(numberParam(noteOf(finding, 'TRADES_WINDOW'), 'trades'), format.integer),
          show(measured('windowSeconds'), format.duration),
        ),
        details,
      };
    }
    case 'volumeToLiquidity': {
      const liquidity = measured('exitLiquidityUsd');
      const ratio = measured('ratio');
      // Next to an exit liquidity under a dollar the ratio is meaningless: the two amounts say it.
      const shownRatio = liquidity !== null && liquidity >= 1 && ratio !== null ? format.ratio(ratio) : null;
      const details: string[] = [];
      if (finding.status === 'risk' && finding.step) {
        details.push(
          finding.step.compare === 'atLeast'
            ? rules.volumeToLiquidity.explainHigh
            : rules.volumeToLiquidity.explainLow,
        );
      }
      return {
        line: rules.volumeToLiquidity.value(
          show(measured('volumeH24Usd'), format.usd),
          show(liquidity, format.usd),
          shownRatio,
        ),
        details,
      };
    }
    case 'priceChange24h':
      return {
        line: rules.priceChange24h.value(show(measured('priceChangePercent'), format.change), poolName),
        details: [],
      };
    case 'gtScore':
      return { line: rules.gtScore.value(show(measured('gtScore'), format.decimal)), details: [] };
    case 'communityReports':
      return {
        line: rules.communityReports.value(show(measured('susReports'), format.integer), poolName),
        details: [],
      };
    case 'gtScoreDetails': {
      const below = measured('lowSubscoreBelow') ?? config.rules.gtScoreDetails.lowSubscoreBelow;
      return {
        line: rules.gtScoreDetails.value(lowSubScores(finding, context), format.integer(below)),
        details: [],
      };
    }
  }
}
