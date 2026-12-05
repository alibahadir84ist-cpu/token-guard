/**
 * Token Guard report (TR/EN) built from a RiskAssessment. Template based and deterministic: every
 * number comes from the assessment's findings, every word from glossary.ts. The structured
 * TokenReport is what the web UI renders and what an optional LLM layer may reword later; that
 * layer must never add figures of its own.
 */
import { COINGECKO_ATTRIBUTION } from '../attribution';
import { RISK_CONFIG, type RiskConfig } from '../risk/config';
import { bandOf } from '../risk/score';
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
  UNKNOWN_REASON_TEXT,
  type ReportLanguage,
  type ReportWording,
} from './glossary';

/** Most risks listed under the verdict. The list is never padded. */
export const MAX_LISTED_RISKS = 3;

/** Sell-pressure rules have their own block, so the trades window is always visible. */
const SELL_PRESSURE_RULES: readonly RuleId[] = ['sellPressurePools', 'sellPressureTrades'];

/** Keys of the gtScoreDetails measurement that are not sub-scores. */
const GT_DETAIL_META_KEYS = new Set(['lowSubScores', 'lowSubscoreBelow']);

export interface ReportItem {
  ruleId: RuleId;
  status: FindingStatus;
  /** The finding in one sentence, with its figure. */
  text: string;
  /** Explanations and caveats, one sentence each. */
  details: string[];
  /** Source endpoints and fields, the rule, and the configured threshold that matched. */
  trace: string;
}

export interface TokenReport {
  language: ReportLanguage;
  address: string;
  title: string;
  /** One sentence: band, score, and the reasons of any floor. */
  verdict: string;
  scoreLine: string;
  /** Explains confidence and range; set only when some rule is unknown. */
  scoreLegend: string | null;
  /** Set only in limited (keyless) mode, which must never be silent. */
  limitedMode: string | null;
  unknowns: ReportItem[];
  risksHeading: string;
  /** Up to MAX_LISTED_RISKS risks: triggered floors first, then points. */
  risks: ReportItem[];
  /** Shown instead of the risk list when no rule with data found a risk. */
  noRisk: string | null;
  /** Pool sell pressure and the recent trades with their window, always present. */
  sellPressure: ReportItem[];
  info: ReportItem[];
  /** Every other finding, for a full view. */
  otherChecks: ReportItem[];
  dataTime: string;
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
  const { words, format } = context;
  const { findings } = assessment;
  const token = tokenLabel(assessment);

  const risks = rankRisks(findings);
  const sellPressure = SELL_PRESSURE_RULES.flatMap((ruleId) =>
    findings.filter((f) => f.ruleId === ruleId && !risks.includes(f)),
  );
  const unknowns = findings.filter(
    (f) => f.status === 'unknown' && !SELL_PRESSURE_RULES.includes(f.ruleId),
  );
  const info = findings.filter((f) => f.status === 'info');
  const listed = new Set([...risks, ...sellPressure, ...unknowns, ...info]);
  const item = (finding: Finding) => itemFor(finding, context);

  return {
    language,
    address: assessment.address,
    title: words.title(token ?? assessment.address),
    verdict: verdictOf(assessment, token ?? words.thisToken, context),
    scoreLine: scoreLineOf(assessment, context),
    scoreLegend: assessment.confidence < 1 ? words.scoreLegend : null,
    limitedMode: assessment.limitedMode.active ? words.limitedMode(missingSources(assessment, context)) : null,
    unknowns: unknowns.map(item),
    risksHeading: assessment.band === 'low' ? words.headings.pointsToNote : words.headings.mainRisks,
    risks: risks.map(item),
    noRisk: risks.length === 0 ? words.noRisk : null,
    sellPressure: sellPressure.map(item),
    info: info.map(item),
    otherChecks: findings.filter((f) => !listed.has(f)).map(item),
    dataTime: words.dataTime(format.dateTime(assessment.fetchedAt)),
    attribution: { ...COINGECKO_ATTRIBUTION },
    disclaimer: words.disclaimer,
  };
}

const MARKERS: Readonly<Record<FindingStatus, string>> = { risk: '!', ok: '✓', info: 'i', unknown: '?' };

/** Plain-text rendering for the CLI. `details` adds every other check. */
export function renderReportText(report: TokenReport, options: { details?: boolean } = {}): string {
  const { headings, addressLabel } = REPORT_TEXT[report.language];
  const lines = [report.title, `${addressLabel}: ${report.address}`, '', report.verdict, report.scoreLine];
  if (report.scoreLegend) lines.push(report.scoreLegend);
  if (report.limitedMode) lines.push('', `!! ${report.limitedMode}`);

  const block = (heading: string, items: readonly ReportItem[], numbered = false) => {
    if (items.length === 0) return;
    lines.push('', `${heading}:`);
    items.forEach((entry, index) => {
      const marker = numbered ? `${index + 1}.` : MARKERS[entry.status];
      const indent = ' '.repeat(marker.length + 1);
      lines.push(`${marker} ${entry.text}`, ...entry.details.map((d) => indent + d), indent + entry.trace);
    });
  };
  block(headings.unknowns, report.unknowns);
  if (report.noRisk) lines.push('', `${report.risksHeading}:`, report.noRisk);
  block(report.risksHeading, report.risks, true);
  block(headings.sellPressure, report.sellPressure);
  block(headings.info, report.info);
  if (options.details) block(headings.otherChecks, report.otherChecks);

  lines.push(
    '',
    report.dataTime,
    `${report.attribution.text} (${report.attribution.url})`,
    report.disclaimer,
  );
  return lines.join('\n');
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

function scoreLineOf(assessment: RiskAssessment, { words, format, language }: Context): string {
  const confidence = format.wholePercent(assessment.confidence);
  if (assessment.score === null || assessment.band === null) return words.scoreUnknownLine(confidence);
  const { min, max } = assessment.range;
  return words.scoreLine({
    score: format.integer(assessment.score),
    band: BAND_TEXT[language][assessment.band],
    confidence,
    range: min === max ? null : `${format.integer(min)}-${format.integer(max)}`,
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

/** Risks in order of importance: triggered floors (strongest first), then points, then weight. */
function rankRisks(findings: readonly Finding[]): Finding[] {
  const floorOf = (finding: Finding) => (finding.floor?.triggered ? finding.floor.minScore : 0);
  return findings
    .map((finding, order) => ({ finding, order }))
    .filter(({ finding }) => finding.status === 'risk' && !supportsOnly(finding))
    .sort(
      (a, b) =>
        floorOf(b.finding) - floorOf(a.finding) ||
        (b.finding.points ?? 0) - (a.finding.points ?? 0) ||
        b.finding.weight - a.finding.weight ||
        a.order - b.order,
    )
    .slice(0, MAX_LISTED_RISKS)
    .map(({ finding }) => finding);
}

function itemFor(finding: Finding, context: Context): ReportItem {
  const { line, details } =
    finding.status === 'unknown' ? unknownLines(finding, context) : knownLines(finding, context);
  return {
    ruleId: finding.ruleId,
    status: finding.status,
    text: sentence(withFloor(line, finding, context)),
    details,
    trace: traceOf(finding, context),
  };
}

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function withFloor(line: string, finding: Finding, { words, format, language }: Context): string {
  if (!finding.floor?.triggered) return line;
  const reason = FLOOR_REASON_TEXT[language][finding.floor.reason];
  return `${line} ${words.floorNote(reason, format.integer(finding.floor.minScore))}`;
}

function traceOf(finding: Finding, { words, format }: Context): string {
  const sources = finding.sources
    .map((source) => `${source.endpointId} (${source.fields.join(', ')})`)
    .join(' + ');
  return words.trace({
    sources,
    rule: finding.ruleId,
    threshold: finding.step ? format.threshold(finding.step) : null,
  });
}

interface Lines {
  line: string;
  details: string[];
}

function numberParam(note: Note | undefined, key: string): number | null {
  const value = note?.params?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringParam(note: Note | undefined, key: string): string | null {
  const value = note?.params?.[key];
  return typeof value === 'string' && value !== '' ? value : null;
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
  return { line: words.unknownItem(words.ruleName[finding.ruleId], reason), details };
}

function knownLines(finding: Finding, context: Context): Lines {
  const { words, format, language, config } = context;
  const { rules } = words;
  const measured = (key: string): number | null => {
    const value = finding.measured[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };
  const text = (key: string): string | null => {
    const value = finding.measured[key];
    return typeof value === 'string' && value !== '' ? value : null;
  };
  /** A figure the finding does not carry is shown as unknown, never guessed. */
  const show = (value: number | null, formatValue: (v: number) => string) =>
    value === null ? words.unknownWord : formatValue(value);
  const poolName = stringParam(noteOf(finding, 'MEASURED_IN_POOL'), 'name');

  switch (finding.ruleId) {
    case 'exitLiquidity': {
      const usd = measured('exitLiquidityUsd');
      const scan = noteOf(finding, 'POOL_SCAN_INCOMPLETE');
      const partial = noteOf(finding, 'EXIT_LIQUIDITY_PARTIAL');
      const quotes = stringParam(noteOf(finding, 'EXIT_LIQUIDITY_DEFINITION'), 'trustedQuotes') ?? '';
      const lowerBound = (scan !== undefined || partial !== undefined) && usd !== null && usd >= 1;
      const details = [
        measured('trustedPairPools') === 0
          ? rules.exitLiquidity.noTrustedPair(quotes)
          : EXIT_LIQUIDITY_TEXT[language].explain(quotes),
      ];
      const reference = text('referencePoolName');
      if (reference) details.push(rules.exitLiquidity.referencePool(reference));
      const scanned = numberParam(scan, 'poolsScanned');
      if (scanned !== null) details.push(rules.exitLiquidity.lowerBoundScan(format.integer(scanned)));
      const withoutData = numberParam(partial, 'poolsWithoutComposition');
      if (withoutData !== null) details.push(rules.exitLiquidity.lowerBoundPartial(format.integer(withoutData)));
      return { line: rules.exitLiquidity.value(show(usd, format.usd), lowerBound), details };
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
      const lowOnes = Object.entries(finding.measured).flatMap(([key, value]) =>
        !GT_DETAIL_META_KEYS.has(key) && typeof value === 'number' && value < below
          ? [`${GT_SUBSCORE_TEXT[language][key] ?? key} ${format.decimal(value)}`]
          : [],
      );
      return {
        line: rules.gtScoreDetails.value(lowOnes.length > 0 ? format.list(lowOnes) : null, format.integer(below)),
        details: [],
      };
    }
  }
}
