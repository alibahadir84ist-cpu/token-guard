import { describe, expect, it } from 'vitest';
import { reportFormatter } from '../../src/report/format';
import type { ThresholdStep } from '../../src/risk/types';

const tr = reportFormatter('tr');
const en = reportFormatter('en');

const step = (
  compare: ThresholdStep['compare'],
  threshold: number,
  unit: ThresholdStep['unit'],
): ThresholdStep => ({ compare, threshold, unit, level: 1 });

describe('report formatter', () => {
  it("uses each language's number format", () => {
    expect(tr.usd(22_942_609.4)).toBe('22.942.609\u00A0$');
    expect(en.usd(22_942_609.4)).toBe('$22,942,609');
    expect(tr.percent(37.783)).toBe('%37,8');
    expect(en.percent(37.783)).toBe('37.8%');
    expect(tr.share(0.486)).toBe('%48,6');
    expect(tr.wholePercent(0.769)).toBe('%77');
    expect(tr.change(16.6)).toBe('+%16,6');
    expect(en.change(-0.12)).toBe('-0.12%');
    expect(tr.ratio(35.113)).toBe('35,1');
  });

  it('never rounds a lower bound up', () => {
    expect(tr.age(1.49 / 24)).toBe('1,4 saat');
    expect(tr.age(1.4 / 24)).toBe('1,4 saat');
    expect(en.age(9.99)).toBe('9.9 days');
    expect(en.age(920.9)).toBe('920 days');
    expect(tr.age(0.75 / 24)).toBe('45 dakika');
    expect(en.usd(999.99)).toBe('$999');
  });

  it('words amounts below one dollar instead of rounding them to zero', () => {
    expect(tr.usd(0.0119)).toBe('1 dolardan az');
    expect(en.usd(0.0119)).toBe('less than $1');
    expect(en.usd(0)).toBe('$0');
    expect(en.usdCompact(0.0119)).toBe('<\u00A0$1');
    expect(tr.usdCompact(0.0119)).toBe('<\u00A01\u00A0$');
    expect(en.usdCompact(0)).toBe('$0');
    expect(tr.usdCompact(0)).toBe('0\u00A0$');
  });

  it('writes compact dollars in each language, rounded down like every dollar figure', () => {
    expect(en.usdCompact(1_705_516)).toBe('$1.7M');
    expect(en.usdCompact(1_750_000)).toBe('$1.7M');
    expect(en.usdCompact(690_531.57)).toBe('$690K');
    expect(en.usdCompact(232_999)).toBe('$232K');
    expect(en.usdCompact(23_456_789)).toBe('$23M');
    expect(en.usdCompact(3_499_000_000)).toBe('$3.4B');
    expect(en.usdCompact(999_999)).toBe('$999K');
    // Under a thousand the amount stays in whole dollars, as `usd` writes it.
    expect(en.usdCompact(999.99)).toBe('$999');
    expect(en.usdCompact(1.5)).toBe('$1');
  });

  it('spells the scale out in Turkish, with the dollar sign after the amount: "B" would read as a billion', () => {
    expect(tr.usdCompact(690_531.57)).toBe('690\u00A0bin\u00A0$');
    expect(tr.usdCompact(1_250_000)).toBe('1,2\u00A0mn\u00A0$');
    expect(tr.usdCompact(1_705_516)).toBe('1,7\u00A0mn\u00A0$');
    expect(tr.usdCompact(3_499_000_000)).toBe('3,4\u00A0mr\u00A0$');
    expect(tr.usdCompact(2_000_000_000_000)).toBe('2\u00A0trilyon\u00A0$');
    expect(tr.usdCompact(1_500)).toBe('1,5\u00A0bin\u00A0$');
    expect(tr.usdCompact(999_999)).toBe('999\u00A0bin\u00A0$');
    expect(tr.usdCompact(999.99)).toBe('999\u00A0$');
  });

  it('writes durations in long units', () => {
    expect(tr.duration(23)).toBe('23 saniye');
    expect(tr.duration(393)).toBe('6 dakika 33 saniye');
    expect(tr.duration(4_646)).toBe('1 saat 17 dakika');
    expect(tr.duration(3_600)).toBe('1 saat');
    expect(en.duration(68.4)).toBe('1 minute 8 seconds');
    expect(en.duration(16_260)).toBe('4 hours 31 minutes');
  });

  it('words every configured threshold unit', () => {
    const cases: Array<[ThresholdStep, string, string]> = [
      [step('below', 50_000, 'usd'), '50.000\u00A0$ altı', 'below $50,000'],
      [step('below', 1, 'days'), '1 gün altı', 'below 1 day'],
      [step('atLeast', 80, '%'), '%80 ve üzeri', '80% or more'],
      [step('atLeast', 0.65, 'share'), '%65 ve üzeri', '65% or more'],
      [step('atLeast', 50, 'ratio'), '50 kat ve üzeri', '50× or more'],
      [step('below', 0.01, 'ratio'), '0,01 kat altı', 'below 0.01×'],
      [step('below', 75, 'points'), '75 puan altı', 'below 75 points'],
      [step('atLeast', 5, 'reports'), '5 bildirim ve üzeri', '5 reports or more'],
      [step('atLeast', 1, 'sub-scores'), '1 alt puan ve üzeri', '1 sub-score or more'],
    ];
    for (const [threshold, trText, enText] of cases) {
      expect(tr.threshold(threshold)).toBe(trText);
      expect(en.threshold(threshold)).toBe(enText);
    }
  });

  it('prints times in UTC', () => {
    expect(tr.dateTime('2026-12-05T08:48:39Z')).toBe('2026-12-05 08:48 UTC');
    expect(en.dateTime('not a date')).toBe('not a date');
  });
});
