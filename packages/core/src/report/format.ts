/**
 * Number and time formatting for reports, in the reader's locale (Intl). Values are only formatted
 * here, never computed: they come from the engine's findings unchanged. Lower bounds (token age,
 * dollar amounts, durations) are rounded down, so a rounded figure never claims more than the data.
 */
import type { ThresholdUnit } from '../risk/config';
import type { ThresholdStep } from '../risk/types';
import { REPORT_TEXT, type DollarScale, type ReportLanguage } from './glossary';

const LOCALES: Readonly<Record<ReportLanguage, string>> = { tr: 'tr-TR', en: 'en-US' };

const PERCENT = 100;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3_600;
const MINUTES_PER_DAY = 1_440;
const HOURS_PER_DAY = 24;
/** Ages from this many days on are shown in whole days; younger ones keep one decimal. */
const WHOLE_DAYS_FROM = 10;

export interface ReportFormatter {
  integer(value: number): string;
  decimal(value: number): string;
  /** Whole dollars, rounded down: "22.942.609 $" / "$22,942,609"; between 0 and 1 the glossary's "less than $1". */
  usd(value: number): string;
  /** Dollars in short form, rounded down: 1,705,516 → "1,7 mn $" / "$1.7M"; between 0 and 1 "< 1 $" / "< $1". */
  usdCompact(value: number): string;
  /** A value already in percent: 37.783 → "%37,8" / "37.8%". */
  percent(value: number): string;
  /**
   * A transfer fee already in percent, to the hundredth that basis points can set: 4.99 → "%4,99" /
   * "4.99%". One decimal would show 4.99% as 5%, a fee that looks like it reached a 5% threshold.
   */
  fee(value: number): string;
  /** A 0..1 share: 0.378 → "%37,8" / "37.8%". */
  share(value: number): string;
  /** A 0..1 share in whole percent: 0.769 → "%77" / "77%". */
  wholePercent(value: number): string;
  /** A signed change already in percent: -17.35 → "-%17,4" / "-17.4%". */
  change(value: number): string;
  /** A plain ratio with three significant digits: 35.113 → "35,1" / "35.1". */
  ratio(value: number): string;
  /** An age in days, rounded down, in minutes, hours or days. */
  age(days: number): string;
  /** A duration in seconds, rounded down: "1 saat 17 dakika" / "1 hour 17 minutes". */
  duration(seconds: number): string;
  /** An ISO time as "2026-12-05 08:48 UTC". */
  dateTime(iso: string): string;
  list(items: readonly string[]): string;
  /** A configured threshold step in the reader's language, e.g. "below $50,000". */
  threshold(step: ThresholdStep): string;
}

/** Where each compact dollar scale starts. */
const DOLLAR_SCALES: ReadonlyArray<{ from: number; scale: DollarScale }> = [
  { from: 1e3, scale: 'thousand' },
  { from: 1e6, scale: 'million' },
  { from: 1e9, scale: 'billion' },
  { from: 1e12, scale: 'trillion' },
];

/** Absorbs float noise such as 1.4 → 1.3999999999999999 before rounding down. */
const FLOAT_NOISE = 1e-9;

/** Rounds down to the given number of decimals. */
function floorTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.floor(value * factor + FLOAT_NOISE) / factor;
}

export function reportFormatter(language: ReportLanguage): ReportFormatter {
  const locale = LOCALES[language];
  const words = REPORT_TEXT[language];
  const numberFormat = (options: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, options);

  const integer = numberFormat({ maximumFractionDigits: 0 });
  const decimal = numberFormat({ maximumFractionDigits: 1 });
  // The rounding Intl's compact notation uses ("1.7", "23", "232"), always down.
  const compactAmount = numberFormat({
    maximumFractionDigits: 0,
    maximumSignificantDigits: 2,
    roundingPriority: 'morePrecision',
    roundingMode: 'floor',
  });
  const percent = numberFormat({ style: 'percent', maximumFractionDigits: 1 });
  const fee = numberFormat({ style: 'percent', maximumFractionDigits: 2 });
  const wholePercent = numberFormat({ style: 'percent', maximumFractionDigits: 0 });
  const change = numberFormat({ style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });
  const smallChange = numberFormat({ style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const ratio = numberFormat({ maximumSignificantDigits: 3 });
  const list = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' });
  const unit = (name: 'second' | 'minute' | 'hour' | 'day', value: number, decimals = 0) =>
    numberFormat({ style: 'unit', unit: name, unitDisplay: 'long', maximumFractionDigits: decimals }).format(
      floorTo(value, decimals),
    );

  // The sign's place is the glossary's: Intl's tr-TR currency format puts "$" first ("$22.942.609").
  const usd = (value: number) =>
    value > 0 && value < 1 ? words.lessThanOneDollar : words.dollars(integer.format(floorTo(value, 0)));
  const usdCompact = (value: number) => {
    if (value > 0 && value < 1) return words.lessThanOneDollarCompact;
    // Whole dollars first, so an amount under $1,000 stays whole as in `usd`.
    const whole = floorTo(value, 0);
    const step = DOLLAR_SCALES.findLast(({ from }) => whole >= from);
    if (step === undefined) return words.dollarsCompact(integer.format(whole), null);
    return words.dollarsCompact(compactAmount.format(whole / step.from), step.scale);
  };

  const unitValue = (value: number, unitName: ThresholdUnit): string => {
    switch (unitName) {
      case 'usd':
        return usd(value);
      case 'days':
        return unit('day', value, 1);
      case '%':
        return percent.format(value / PERCENT);
      case 'share':
        return percent.format(value);
      case 'ratio':
        return words.units.ratio(ratio.format(value));
      case 'points':
        return words.units.points(decimal.format(value));
      case 'reports':
        return words.units.reports(integer.format(value), value);
      case 'sub-scores':
        return words.units.subScores(integer.format(value), value);
    }
  };

  return {
    integer: (value) => integer.format(value),
    decimal: (value) => decimal.format(value),
    usd,
    usdCompact,
    percent: (value) => percent.format(value / PERCENT),
    fee: (value) => fee.format(value / PERCENT),
    share: (value) => percent.format(value),
    wholePercent: (value) => wholePercent.format(value),
    change: (value) => (Math.abs(value) < 1 ? smallChange : change).format(value / PERCENT),
    ratio: (value) => ratio.format(value),
    age: (days) => {
      if (days < 1 / HOURS_PER_DAY) return unit('minute', days * MINUTES_PER_DAY);
      if (days < 1) return unit('hour', days * HOURS_PER_DAY, 1);
      return unit('day', days, days < WHOLE_DAYS_FROM ? 1 : 0);
    },
    duration: (seconds) => {
      const total = Math.max(0, Math.floor(seconds));
      if (total < SECONDS_PER_MINUTE) return unit('second', total);
      if (total < SECONDS_PER_HOUR) {
        const minutes = Math.floor(total / SECONDS_PER_MINUTE);
        const rest = total % SECONDS_PER_MINUTE;
        return rest === 0 ? unit('minute', minutes) : `${unit('minute', minutes)} ${unit('second', rest)}`;
      }
      const hours = Math.floor(total / SECONDS_PER_HOUR);
      const minutes = Math.floor((total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
      return minutes === 0 ? unit('hour', hours) : `${unit('hour', hours)} ${unit('minute', minutes)}`;
    },
    dateTime: (iso) => {
      const time = Date.parse(iso);
      if (Number.isNaN(time)) return iso;
      const text = new Date(time).toISOString();
      return `${text.slice(0, 10)} ${text.slice(11, 16)} UTC`;
    },
    list: (items) => list.format(items),
    threshold: (step) => words.thresholdCompare[step.compare](unitValue(step.threshold, step.unit)),
  };
}
