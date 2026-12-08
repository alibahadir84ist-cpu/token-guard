import { toTokenCheck, type RiskAssessment, type ScanEvent, type TokenCheck } from '@token-guard/core/browser';
import { describe, expect, it } from 'vitest';
import proRun from '../../../fixtures/demo/night-after-1333-pro.json';
import { MAIN_ROWS } from '../src/facts';
import {
  applyScanEvent,
  createEventReader,
  endScan,
  newScan,
  progressOf,
  riskOf,
  rowMarks,
  rowsInOrder,
  type ScanRow,
  type ScanState,
} from '../src/scan';
import { withClassicMint, withPermanentDelegate } from './token-extensions';

const WALLET = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';
const [assessment] = proRun as unknown as RiskAssessment[];
if (!assessment) throw new Error('empty demo fixture');
const night = toTokenCheck(assessment);

/** A check with its headline figures changed; the report stays NIGHT's. */
function checkOf(address: string, figures: Partial<Pick<TokenCheck, 'score' | 'band' | 'range' | 'symbol' | 'name'>>): TokenCheck {
  return { ...night, address, ...figures };
}

const start = (mints: string[], extra: Partial<Extract<ScanEvent, { type: 'start' }>> = {}): ScanEvent => ({
  type: 'start',
  wallet: WALLET,
  found: mints.length,
  skipped: 0,
  selection: 'all',
  limitedMode: false,
  tokens: mints.map((mint) => ({ mint })),
  ...extra,
});

const wire = (event: ScanEvent) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

describe('reading the event stream', () => {
  // A small stand-in for a check: every split point of the stream is tried.
  const tiny = { address: 'a', reports: { en: {}, tr: {} } } as unknown as TokenCheck;
  const events: ScanEvent[] = [
    start(['a', 'b']),
    { type: 'result', mint: 'a', check: tiny },
    { type: 'failure', mint: 'b', code: 'not_a_token' },
    { type: 'done', checked: 1, failed: 1 },
  ];
  const text = events.map(wire).join(': still checking\n\n');

  it('reads every event however the chunks split it, and skips heartbeat comments', () => {
    for (let at = 0; at <= text.length; at += 1) {
      const seen: ScanEvent[] = [];
      const reader = createEventReader((event) => seen.push(event));
      reader.push(text.slice(0, at));
      reader.push(text.slice(at));
      reader.end();
      expect(seen, `split at ${at}`).toEqual(events);
    }
  });

  it('reads CRLF line ends and a last event that has no blank line after it', () => {
    const seen: ScanEvent[] = [];
    const reader = createEventReader((event) => seen.push(event));
    reader.push(text.replaceAll('\n', '\r\n').replace(/\r\n\r\n$/, ''));
    reader.end();
    expect(seen).toEqual(events);
  });

  it('joins an event whose data is split over several lines, and skips anything that is not a scan event', () => {
    const seen: ScanEvent[] = [];
    const reader = createEventReader((event) => seen.push(event));
    reader.push('data: {"type":"done",\ndata: "checked":2,"failed":0}\n\n');
    reader.push('data: not json\n\n');
    reader.push('data: {"type":"result","mint":"a"}\n\n');
    reader.push('data: {"type":"failure","mint":"a","code":"boom"}\n\n');
    reader.push('event: ping\n\n');
    reader.end();
    expect(seen).toEqual([{ type: 'done', checked: 2, failed: 0 }]);
  });
});

describe('the scan as its events arrive', () => {
  const run = (...events: ScanEvent[]): ScanState => events.reduce(applyScanEvent, newScan(WALLET));

  it('starts reading the wallet, then lists every token as waiting', () => {
    expect(newScan(WALLET)).toMatchObject({ phase: 'reading', rows: [] });
    const scan = run(start(['a', 'b'], { found: 30, skipped: 28, selection: 'by_value', limitedMode: true }));
    expect(scan).toMatchObject({ phase: 'checking', found: 30, skipped: 28, selection: 'by_value', limitedMode: true });
    expect(scan.rows).toEqual([
      { mint: 'a', check: null, failure: null },
      { mint: 'b', check: null, failure: null },
    ]);
    expect(progressOf(scan)).toEqual({ checked: 0, total: 2 });
  });

  it('fills each row as its check ends, counting failed ones as checked', () => {
    const scan = run(
      start(['a', 'b', 'c']),
      { type: 'result', mint: 'b', check: night },
      { type: 'failure', mint: 'c', code: 'internal_error' },
    );
    expect(scan.rows.map((row) => [row.mint, row.check !== null, row.failure])).toEqual([
      ['a', false, null],
      ['b', true, null],
      ['c', false, 'internal_error'],
    ]);
    expect(progressOf(scan)).toEqual({ checked: 2, total: 3 });
  });

  it('ignores an event for a token the scan does not list', () => {
    const before = run(start(['a']));
    expect(applyScanEvent(before, { type: 'result', mint: 'zzz', check: night })).toBe(before);
  });

  it('is done at once for a wallet with nothing to check', () => {
    expect(run(start([])).phase).toBe('done');
  });

  it('marks a scan whose stream ended before `done` as interrupted, and keeps its rows', () => {
    const cut = endScan(run(start(['a', 'b']), { type: 'result', mint: 'a', check: night }));
    expect(cut.phase).toBe('interrupted');
    expect(progressOf(cut)).toEqual({ checked: 1, total: 2 });
    const finished = run(start(['a']), { type: 'result', mint: 'a', check: night }, { type: 'done', checked: 1, failed: 0 });
    expect(endScan(finished)).toBe(finished);
    expect(endScan(newScan(WALLET)).phase).toBe('interrupted');
  });
});

describe('the order of the strip', () => {
  const row = (mint: string, check: TokenCheck | null, failure: ScanRow['failure'] = null): ScanRow => ({
    mint,
    check,
    failure,
  });

  it('puts the riskiest checked token first, then the waiting ones in turn, then the failed ones', () => {
    const rows = [
      row('waiting-1', null),
      row('low', checkOf('low', { score: 12, band: 'low', range: { min: 12, max: 12 } })),
      row('failed', null, 'internal_error'),
      row('high', checkOf('high', { score: 62, band: 'high', range: { min: 50, max: 71 } })),
      row('waiting-2', null),
      row('critical', checkOf('critical', { score: 80, band: 'critical', range: { min: 80, max: 80 } })),
    ];
    expect(rowsInOrder(rows).map(({ mint }) => mint)).toEqual([
      'critical',
      'high',
      'low',
      'waiting-1',
      'waiting-2',
      'failed',
    ]);
  });

  it('ranks a token that could not be rated by the top of its range: missing data never looks safer', () => {
    const unrated = checkOf('unrated', { score: null, band: null, range: { min: 0, max: 70 } });
    expect(riskOf(unrated)).toBe(70);
    const rows = [
      row('moderate', checkOf('moderate', { score: 40, band: 'moderate', range: { min: 40, max: 40 } })),
      row('unrated', unrated),
    ];
    expect(rowsInOrder(rows).map(({ mint }) => mint)).toEqual(['unrated', 'moderate']);
  });

  it('breaks a tie by the top of the range, then by name', () => {
    const tie = (mint: string, symbol: string, max: number) =>
      row(mint, checkOf(mint, { score: 30, band: 'moderate', range: { min: 30, max }, symbol }));
    const rows = [tie('m1', 'ZZZ', 30), tie('m2', 'AAA', 30), tie('m3', 'MMM', 45)];
    expect(rowsInOrder(rows).map(({ mint }) => mint)).toEqual(['m3', 'm2', 'm1']);
  });
});

describe('the marks of a row', () => {
  it("gives the label's eight main rows in the label's order, with the label's own marks", () => {
    const marks = rowMarks(night);
    expect(marks.map(({ rule }) => rule)).toEqual(MAIN_ROWS);
    expect(marks.find(({ rule }) => rule === 'exitLiquidity')?.mark).toBe('severe');
  });

  it('shows a rule the report does not carry as unknown, never as no risk found', () => {
    const report = night.reports.en;
    const keep = (items: typeof report.details.risks) => items.filter((item) => item.ruleId !== 'mintAuthority');
    const without: TokenCheck = {
      ...night,
      reports: {
        ...night.reports,
        en: {
          ...report,
          details: {
            ...report.details,
            unknowns: keep(report.details.unknowns),
            risks: keep(report.details.risks),
            sellPressure: keep(report.details.sellPressure),
            info: keep(report.details.info),
            otherChecks: keep(report.details.otherChecks),
          },
        },
      },
    };
    expect(rowMarks(without).find(({ rule }) => rule === 'mintAuthority')?.mark).toBe('unknown');
  });

  it('ends with the token extensions mark: ✕ for a permanent delegate, a dash for a classic mint, ? before the rule existed', () => {
    const lastMark = (check: TokenCheck) => {
      const marks = rowMarks(check);
      expect(marks.at(-1)?.rule).toBe('tokenExtensions');
      return marks.at(-1)?.mark;
    };
    expect(lastMark(toTokenCheck(withPermanentDelegate(assessment)))).toBe('severe');
    expect(lastMark(toTokenCheck(withClassicMint(assessment)))).toBe('clear');
    expect(lastMark(night)).toBe('unknown');
  });
});
