/**
 * Pure helpers for the label ("Token Facts"): which rows it shows and in which order, the verdict's
 * mark, and how words and times are written. No I/O; tested in test/facts.test.ts.
 */
import type { FactMark, ReportDetails, ReportItem, ReportLanguage, RiskBand, RuleId } from '@token-guard/core/browser';

/**
 * The label's main rows, always in this order: the token's Token-2022 extensions come last, as one
 * row. A rule the report does not carry is left out (a recording made before the rule existed).
 */
export const MAIN_ROWS: readonly RuleId[] = [
  'exitLiquidity',
  'holderConcentration',
  'poolAge',
  'mintAuthority',
  'freezeAuthority',
  'sellPressurePools',
  'sellPressureTrades',
  'tokenExtensions',
];

/** The rows under "Other signals", in this order. */
export const OTHER_ROWS: readonly RuleId[] = [
  'volumeToLiquidity',
  'priceChange24h',
  'communityReports',
  'gtScore',
  'gtScoreDetails',
];

/** The order marks are explained in the legend. */
export const MARK_ORDER: readonly FactMark[] = ['severe', 'caution', 'unknown', 'info', 'clear'];

export interface LabelRows {
  main: ReportItem[];
  /** "Other signals", then any rule neither list names, so a new rule is never dropped. */
  other: ReportItem[];
}

/** Every finding of the report once, in the label's fixed order; the first block that lists a rule wins. */
export function labelRows(details: ReportDetails): LabelRows {
  const byRule = new Map<RuleId, ReportItem>();
  const blocks = [details.unknowns, details.risks, details.sellPressure, details.info, details.otherChecks];
  for (const item of blocks.flat()) if (!byRule.has(item.ruleId)) byRule.set(item.ruleId, item);

  const inOrder = (ids: readonly RuleId[]) =>
    ids.flatMap((id) => {
      const item = byRule.get(id);
      return item ? [item] : [];
    });
  const named = new Set<RuleId>([...MAIN_ROWS, ...OTHER_ROWS]);
  const unnamed = [...byRule.values()].filter((item) => !named.has(item.ruleId));
  return { main: inOrder(MAIN_ROWS), other: [...inOrder(OTHER_ROWS), ...unnamed] };
}

/** The marks a label uses, in legend order: the legend explains only what is on it. */
export function marksUsed(rows: LabelRows): FactMark[] {
  const used = new Set([...rows.main, ...rows.other].map((item) => item.fact.mark));
  return MARK_ORDER.filter((mark) => used.has(mark));
}

/**
 * The verdict's mark: ✕ for the two red bands, ! for moderate, ? when unrated. Low risk has none: a
 * dash in front of "Low risk" would read as a minus sign.
 */
export function verdictMark(band: RiskBand | null): FactMark | null {
  switch (band) {
    case 'critical':
    case 'high':
      return 'severe';
    case 'moderate':
      return 'caution';
    case 'low':
      return null;
    case null:
      return 'unknown';
  }
}

/** The first letter upper-cased by the reader's language rules: "çok yüksek risk" → "Çok yüksek risk", i → İ in Turkish. */
export function capitalize(text: string, language: ReportLanguage): string {
  const [first = ''] = text;
  return first.toLocaleUpperCase(language) + text.slice(first.length);
}

const DATE_LOCALES: Readonly<Record<ReportLanguage, string>> = { en: 'en-GB', tr: 'tr-TR' };

/**
 * "5 Dec 2026, 13:33 UTC" / "5 Ara 2026 13:33 UTC": always UTC on a 24-hour clock, whatever the
 * reader's time zone, so the label shows the time the data was read the same way everywhere. A
 * value that is not a time is returned as it is.
 */
export function formatUtc(iso: string, language: ReportLanguage): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  const parts = new Intl.DateTimeFormat(DATE_LOCALES[language], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).formatToParts(time);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  const date = `${part('day')} ${part('month')} ${part('year')}`;
  const clock = `${part('hour')}:${part('minute')} UTC`;
  return language === 'tr' ? `${date} ${clock}` : `${date}, ${clock}`;
}
