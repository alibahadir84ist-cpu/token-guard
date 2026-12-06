/**
 * The wallet scan on the page: reading the API's event stream, the scan's state as its events
 * arrive, and the order of the strip's rows. Pure; tested in test/scan.test.ts.
 */
import type {
  FactMark,
  RuleId,
  ScanEvent,
  ScanFailureCode,
  ScanSelection,
  TokenCheck,
} from '@token-guard/core/browser';
import { MAIN_ROWS, labelRows } from './facts';

/**
 * Reads a text/event-stream as it arrives: `push` takes each decoded chunk (an event can be split
 * anywhere), `end` reads what is left after the last chunk. Each event's `data` is parsed as JSON;
 * anything that is not a scan event is skipped, comments (heartbeats) included.
 */
export function createEventReader(onEvent: (event: ScanEvent) => void): { push(chunk: string): void; end(): void } {
  let buffer = '';
  const read = (block: string) => {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).replace(/^ /, ''))
      .join('\n');
    if (data === '') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (isScanEvent(parsed)) onEvent(parsed);
  };
  return {
    push(chunk) {
      buffer += chunk;
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) read(block);
    },
    end() {
      if (buffer.trim() !== '') read(buffer);
      buffer = '';
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isScanEvent(value: unknown): value is ScanEvent {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case 'start':
      return typeof value.wallet === 'string' && Array.isArray(value.tokens) && typeof value.found === 'number';
    case 'result':
      return typeof value.mint === 'string' && isRecord(value.check) && isRecord(value.check.reports);
    case 'failure':
      return typeof value.mint === 'string' && (value.code === 'not_a_token' || value.code === 'internal_error');
    case 'done':
      return typeof value.checked === 'number' && typeof value.failed === 'number';
    default:
      return false;
  }
}

/** One token of a scan: waiting while both are null. */
export interface ScanRow {
  mint: string;
  check: TokenCheck | null;
  failure: ScanFailureCode | null;
}

export interface ScanState {
  wallet: string;
  /**
   * reading: the server reads the wallet; checking: the tokens are being checked; done: every token
   * has its row; interrupted: the stream ended before that (the connection was lost).
   */
  phase: 'reading' | 'checking' | 'done' | 'interrupted';
  found: number;
  skipped: number;
  selection: ScanSelection;
  limitedMode: boolean;
  /** In the order the server checks them. */
  rows: ScanRow[];
}

export function newScan(wallet: string): ScanState {
  return { wallet, phase: 'reading', found: 0, skipped: 0, selection: 'all', limitedMode: false, rows: [] };
}

/** The scan after one more event. Events for a token the scan does not list are ignored. */
export function applyScanEvent(state: ScanState, event: ScanEvent): ScanState {
  switch (event.type) {
    case 'start':
      return {
        ...state,
        wallet: event.wallet,
        phase: event.tokens.length === 0 ? 'done' : 'checking',
        found: event.found,
        skipped: event.skipped,
        selection: event.selection,
        limitedMode: event.limitedMode,
        rows: event.tokens.map(({ mint }) => ({ mint, check: null, failure: null })),
      };
    case 'result':
      return withRow(state, event.mint, { check: event.check, failure: null });
    case 'failure':
      return withRow(state, event.mint, { check: null, failure: event.code });
    case 'done':
      return { ...state, phase: 'done' };
  }
}

function withRow(state: ScanState, mint: string, change: Pick<ScanRow, 'check' | 'failure'>): ScanState {
  if (!state.rows.some((row) => row.mint === mint)) return state;
  return { ...state, rows: state.rows.map((row) => (row.mint === mint ? { ...row, ...change } : row)) };
}

/** The stream ended: a scan that had not finished is marked interrupted, its rows kept. */
export function endScan(state: ScanState): ScanState {
  return state.phase === 'done' ? state : { ...state, phase: 'interrupted' };
}

/** "12 / 25 checked": every token that has its row, failed ones included. */
export function progressOf(state: ScanState): { checked: number; total: number } {
  return {
    checked: state.rows.filter((row) => row.check !== null || row.failure !== null).length,
    total: state.rows.length,
  };
}

/**
 * How risky a checked token is, for sorting: its score, or for an unrated token the top of its
 * range, so missing data never puts a token below one with a low score.
 */
export function riskOf(check: TokenCheck): number {
  return check.score ?? check.range.max;
}

/** The name a strip row shows: the symbol, else the name; null when the token has neither. */
export function rowName(check: TokenCheck | null): string | null {
  return check?.symbol ?? check?.name ?? null;
}

/**
 * The strip's order: checked tokens by risk, highest first (ties by the top of the range, then by
 * name); then the tokens still waiting, in the order they are checked; then those that failed.
 */
export function rowsInOrder(rows: readonly ScanRow[]): ScanRow[] {
  const checked = rows.filter((row): row is ScanRow & { check: TokenCheck } => row.check !== null);
  checked.sort(
    (a, b) =>
      riskOf(b.check) - riskOf(a.check) ||
      b.check.range.max - a.check.range.max ||
      (rowName(a.check) ?? a.mint).localeCompare(rowName(b.check) ?? b.mint) ||
      a.mint.localeCompare(b.mint),
  );
  const waiting = rows.filter((row) => row.check === null && row.failure === null);
  const failed = rows.filter((row) => row.failure !== null);
  return [...checked, ...waiting, ...failed];
}

/**
 * The mark of each of the label's seven main rows, in the label's order. A rule the report does not
 * carry is unknown (?): missing data never looks like "no risk found".
 */
export function rowMarks(check: TokenCheck): Array<{ rule: RuleId; mark: FactMark }> {
  const byRule = new Map(labelRows(check.reports.en.details).main.map((item) => [item.ruleId, item.fact.mark]));
  return MAIN_ROWS.map((rule) => ({ rule, mark: byRule.get(rule) ?? 'unknown' }));
}
