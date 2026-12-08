import { toTokenCheck, type ReportDetails, type ReportItem, type RiskAssessment } from '@token-guard/core/browser';
import { describe, expect, it } from 'vitest';
import proRun from '../../../fixtures/demo/night-after-1333-pro.json';
import {
  MAIN_ROWS,
  OTHER_ROWS,
  capitalize,
  formatUtc,
  labelRows,
  marksUsed,
  verdictMark,
} from '../src/facts';
import { withClassicMint } from './token-extensions';

const [recorded] = proRun as unknown as RiskAssessment[];
if (!recorded) throw new Error('empty demo fixture');
// Recorded before the token extensions rule: its row is added as a classic SPL mint's.
const { details } = toTokenCheck(withClassicMint(recorded)).reports.en;

const ids = (items: readonly ReportItem[]) => items.map((item) => item.ruleId);

describe('label rows', () => {
  it('puts the main rows and the other signals in their fixed order', () => {
    const rows = labelRows(details);
    expect(ids(rows.main)).toEqual(MAIN_ROWS);
    expect(ids(rows.other)).toEqual(OTHER_ROWS);
  });

  it('shows a rule once even when two blocks list it, and keeps the first', () => {
    const sells = details.sellPressure[0];
    if (!sells) throw new Error('the recording has a sell-pressure row');
    const copy: ReportItem = { ...sells, text: 'a second copy' };
    const doubled: ReportDetails = { ...details, info: [...details.info, copy] };
    const rows = labelRows(doubled);
    const all = [...rows.main, ...rows.other];
    expect(all.filter((item) => item.ruleId === sells.ruleId)).toEqual([sells]);
  });

  it('never drops a rule neither list names: it goes last under other signals', () => {
    const base = details.otherChecks[0];
    if (!base) throw new Error('the recording has a row without risk');
    const unnamed = { ...base, ruleId: 'aNewRule' } as unknown as ReportItem;
    const rows = labelRows({ ...details, otherChecks: [...details.otherChecks, unnamed] });
    expect(rows.other.at(-1)).toBe(unnamed);
  });

  it('leaves out a rule the report does not carry', () => {
    const rows = labelRows({ ...details, unknowns: [] });
    expect(ids(rows.main)).toEqual(MAIN_ROWS.filter((id) => id !== 'mintAuthority' && id !== 'freezeAuthority'));
    // A recording made before the token extensions rule existed has no row for it.
    const recordedRows = labelRows(toTokenCheck(recorded).reports.en.details);
    expect(ids(recordedRows.main)).toEqual(MAIN_ROWS.filter((id) => id !== 'tokenExtensions'));
  });

  it('puts the token extensions row last among the main rows, before the other signals', () => {
    expect(MAIN_ROWS.at(-1)).toBe('tokenExtensions');
    expect(OTHER_ROWS).not.toContain('tokenExtensions');
  });

  it('explains only the marks the label uses, in legend order', () => {
    expect(marksUsed(labelRows(details))).toEqual(['severe', 'caution', 'unknown', 'clear']);
  });
});

describe('verdict mark', () => {
  it('crosses the two red bands, flags moderate, asks when unrated and leaves low risk unmarked', () => {
    expect(verdictMark('critical')).toBe('severe');
    expect(verdictMark('high')).toBe('severe');
    expect(verdictMark('moderate')).toBe('caution');
    expect(verdictMark('low')).toBeNull();
    expect(verdictMark(null)).toBe('unknown');
  });
});

describe('capitalize', () => {
  it("upper-cases the first letter by the reader's language", () => {
    expect(capitalize('çok yüksek risk', 'tr')).toBe('Çok yüksek risk');
    expect(capitalize('istanbul', 'tr')).toBe('İstanbul');
    expect(capitalize('istanbul', 'en')).toBe('Istanbul');
    expect(capitalize('very high risk', 'en')).toBe('Very high risk');
    expect(capitalize('', 'en')).toBe('');
  });
});

describe('formatUtc', () => {
  it('writes the time the data was read in UTC on a 24-hour clock', () => {
    expect(formatUtc('2026-12-05T13:33:09.615Z', 'en')).toBe('5 Dec 2026, 13:33 UTC');
    expect(formatUtc('2026-12-05T13:33:09.615Z', 'tr')).toBe('5 Ara 2026 13:33 UTC');
  });

  it("writes midnight as 00, not 24, and never shifts to the reader's time zone", () => {
    expect(formatUtc('2026-01-02T00:05:00Z', 'en')).toBe('2 Jan 2026, 00:05 UTC');
    expect(formatUtc('2026-08-31T23:59:59+02:00', 'tr')).toBe('31 Ağu 2026 21:59 UTC');
  });

  it('returns a value that is not a time as it is', () => {
    expect(formatUtc('not a time', 'en')).toBe('not a time');
  });
});
