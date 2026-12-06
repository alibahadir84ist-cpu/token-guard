import {
  BAND_TEXT,
  COINGECKO_ATTRIBUTION,
  DISCLAIMER_TEXT,
  REPORT_TEXT,
  type FactMark,
  type ReportLanguage,
  type TokenCheck,
} from '@token-guard/core/browser';
import { Fragment, useId, useState, type MouseEvent, type Ref } from 'react';
import { FactsLabel } from './FactsLabel';
import { MAIN_ROWS, MARK_ORDER, capitalize } from './facts';
import { UI_TEXT } from './i18n';
import { RiskMark } from './RiskMark';
import { progressOf, rowMarks, rowName, rowsInOrder, type ScanRow, type ScanState } from './scan';
import { shortAddress } from './share';

export interface LabelStripProps {
  scan: ScanState;
  language: ReportLanguage;
  /** Starts the same scan again, after the stream broke off. */
  onScanAgain: () => void;
  /**
   * The page focuses the strip when the button that started the scan went away with the view it
   * was in ("Scan it instead?", "Scan again"), so the keyboard and a screen reader stay on the page.
   */
  ref?: Ref<HTMLElement>;
}

/** Columns besides the seven marks: the token and its verdict. */
const LEAD_COLUMNS = 2;

/**
 * A wallet's tokens on one strip ("Wallet Facts"): one row per token with its name, its verdict and
 * the marks of the label's seven main rows, in the label's order, so the columns compare. Checked
 * tokens are sorted by risk, highest first; a row opens to the token's full label. While the scan
 * runs, the heavy rule fills up as tokens are checked.
 */
export function LabelStrip({ scan, language, onScanAgain, ref }: LabelStripProps) {
  const text = UI_TEXT[language];
  const names = REPORT_TEXT[language].factName;
  const titleId = useId();
  const panelIds = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const { checked, total } = progressOf(scan);
  const rows = rowsInOrder(scan.rows);
  const reading = scan.phase === 'reading';
  const share = reading ? 0 : total === 0 ? 1 : checked / total;
  const count = reading
    ? text.readingWallet
    : total > 0
      ? text.progress(checked, total)
      : scan.phase === 'interrupted'
        ? null
        : text.emptyWallet;
  const marks = stripMarks(scan.rows);

  function toggle(mint: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(mint)) next.add(mint);
      return next;
    });
  }

  return (
    <section ref={ref} className="label strip" aria-labelledby={titleId} lang={language} tabIndex={-1}>
      <h2 id={titleId} className="label-title">
        {text.stripTitle}
      </h2>
      <p className="label-address">
        <span className="address" title={scan.wallet}>
          {shortAddress(scan.wallet)}
        </span>
      </p>

      {/* The heavy rule is the progress bar: it is full once every token has its row. */}
      <div className="strip-meter" data-reading={reading ? '' : undefined} aria-hidden="true">
        <span style={{ transform: `scaleX(${Math.round(share * 1000) / 1000})` }} />
      </div>
      {/* An empty wallet gets its reason here, not "0 / 0 checked". A scan cut off before its token
          list came says nothing here: its notice below says what happened. */}
      {count !== null && <p className="strip-count">{count}</p>}

      {scan.skipped > 0 && (
        <p className="label-note">{text.skippedNote(scan.found, total, scan.skipped, scan.selection)}</p>
      )}
      {scan.limitedMode && <p className="label-limited">{text.scanLimited}</p>}
      {scan.phase === 'interrupted' && (
        <div className="strip-interrupted">
          <p className="notice">{text.interrupted}</p>
          <button type="button" className="button" onClick={onScanAgain}>
            {text.scanAgain}
          </button>
        </div>
      )}

      {total > 0 && (
        <table className="strip-table">
          <caption className="strip-hint">{text.stripHint}</caption>
          <thead>
            <tr>
              <th scope="col" className="strip-head-token">
                {text.tokenColumn}
              </th>
              <th scope="col" className="strip-head-risk">
                {text.riskColumn}
              </th>
              {MAIN_ROWS.map((rule) => (
                <th key={rule} scope="col" className="strip-head-mark">
                  <span>{names[rule]}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const panelId = `${panelIds}-${row.mint}`;
              const isOpen = row.check !== null && open.has(row.mint);
              return (
                <Fragment key={row.mint}>
                  <StripRow
                    row={row}
                    language={language}
                    open={isOpen}
                    panelId={panelId}
                    onToggle={() => toggle(row.mint)}
                  />
                  {isOpen && row.check !== null && (
                    <tr className="strip-open">
                      <td id={panelId} colSpan={LEAD_COLUMNS + MAIN_ROWS.length}>
                        <FactsLabel check={row.check} language={language} nested />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}

      {marks.length > 0 && (
        <ul className="legend" aria-label={text.legendLabel}>
          {marks.map((mark) => (
            <li key={mark}>
              <RiskMark mark={mark} />
              {text.marks[mark]}
            </li>
          ))}
        </ul>
      )}

      <hr className="rule rule-mid" />
      <footer className="label-foot">
        <p>
          <a href={COINGECKO_ATTRIBUTION.url} target="_blank" rel="noopener noreferrer">
            {COINGECKO_ATTRIBUTION.text}
          </a>
        </p>
        <p>{DISCLAIMER_TEXT[language]}</p>
      </footer>
    </section>
  );
}

interface StripRowProps {
  row: ScanRow;
  language: ReportLanguage;
  open: boolean;
  panelId: string;
  onToggle: () => void;
}

/**
 * One token: a waiting row has bars where its verdict and marks will be, a failed row says why in
 * ink, a checked row opens to its label. The button in the first cell is the control; a click
 * anywhere else on the row does the same, for a pointer.
 */
function StripRow({ row, language, open, panelId, onToggle }: StripRowProps) {
  const text = UI_TEXT[language];
  const { check } = row;

  if (check === null) {
    return (
      <tr className={row.failure === null ? 'strip-row strip-waiting' : 'strip-row strip-failed'}>
        <th scope="row" className="strip-token">
          <span className="strip-name address" title={row.mint}>
            {shortAddress(row.mint)}
          </span>
        </th>
        {row.failure === null ? (
          <>
            <td className="strip-risk">
              <span className="bar strip-bar-verdict" />
              <span className="sr-only">{text.rowWaiting}</span>
            </td>
            {MAIN_ROWS.map((rule) => (
              <td key={rule} className="strip-mark">
                <span className="bar strip-bar-mark" />
              </td>
            ))}
          </>
        ) : (
          <td className="strip-failure" colSpan={1 + MAIN_ROWS.length}>
            {text.rowFailure[row.failure]}
          </td>
        )}
      </tr>
    );
  }

  const name = rowName(check) ?? check.reports[language].token;
  // A pointer may click anywhere on the row; the button itself handles its own click and keys.
  const clickRow = (event: MouseEvent<HTMLTableRowElement>) => {
    if (event.target instanceof Element && event.target.closest('button, a')) return;
    onToggle();
  };
  return (
    <tr className="strip-row strip-checked" data-open={open ? '' : undefined} onClick={clickRow}>
      <th scope="row" className="strip-token">
        <button
          type="button"
          className="strip-toggle"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={onToggle}
        >
          <span className="fact-chevron" aria-hidden="true" />
          <span className="strip-label">
            <span className="strip-name">{name}</span>
            <span className="strip-mint address">{shortAddress(check.address)}</span>
          </span>
        </button>
      </th>
      <td className="strip-risk">
        <StripVerdict check={check} language={language} />
      </td>
      {rowMarks(check).map(({ rule, mark }) => (
        <td key={rule} className="strip-mark">
          <RiskMark mark={mark} label={text.marks[mark]} />
        </td>
      ))}
    </tr>
  );
}

/** The verdict as a slab in the band's colour with the score; "?" when the token could not be rated. */
function StripVerdict({ check, language }: { check: TokenCheck; language: ReportLanguage }) {
  const text = UI_TEXT[language];
  const { band, score } = check;
  if (band === null || score === null) {
    return (
      <span className="strip-verdict verdict-unknown">
        <span aria-hidden="true">?</span>
        <span className="sr-only">{text.riskUnknown}</span>
      </span>
    );
  }
  return (
    <span className={`strip-verdict verdict-${band}`}>
      <span className="sr-only">{capitalize(BAND_TEXT[language][band], language)}, </span>
      {score}
      <span className="sr-only">/100</span>
    </span>
  );
}

/** The marks the strip's rows use, in legend order: the legend explains only what is on it. */
export function stripMarks(rows: readonly ScanRow[]): FactMark[] {
  const used = new Set(rows.flatMap((row) => (row.check === null ? [] : rowMarks(row.check).map(({ mark }) => mark))));
  return MARK_ORDER.filter((mark) => used.has(mark));
}
