import {
  BAND_TEXT,
  REPORT_TEXT,
  type ReportItem,
  type ReportLanguage,
  type RiskBand,
  type TokenCheck,
} from '@token-guard/core/browser';
import { useEffect, useId, useState, type CSSProperties, type Ref } from 'react';
import { capitalize, formatUtc, labelRows, marksUsed, verdictMark } from './facts';
import { UI_TEXT } from './i18n';
import { RiskMark } from './RiskMark';
import { linkTo, shortAddress } from './share';

export interface FactsLabelProps {
  check: TokenCheck;
  language: ReportLanguage;
  /** The recorded example a first visit shows: a strip says so, the verdict is drawn in outline and nothing moves. */
  example?: boolean;
  /** The page focuses a new live label, so a screen reader starts reading it. */
  ref?: Ref<HTMLElement>;
  /**
   * Opened inside a wallet's strip, under its heading: the label's headings go one level down, and its rows
   * do not fade in (the strip re-sorts as results come, which would play the fade again).
   */
  nested?: boolean;
}

/**
 * One token's report as a label ("Token Facts"): the verdict, then one row per finding in a fixed
 * order. A row opens to what it means, the figure in a sentence, and its source, rule and threshold.
 * Every figure and sentence comes from the report the API built; the attribution and the disclaimer
 * end the label.
 */
export function FactsLabel({ check, language, example = false, ref, nested = false }: FactsLabelProps) {
  const report = check.reports[language];
  const { summary, details } = report;
  const text = UI_TEXT[language];
  const titleId = useId();
  const rows = labelRows(details);
  const time = formatUtc(check.fetchedAt, language);
  const Title = nested ? 'h3' : 'h2';
  const Subhead = nested ? 'h4' : 'h3';

  return (
    <>
      <article
        ref={ref}
        className="label"
        data-example={example ? '' : undefined}
        data-live={example || nested ? undefined : ''}
        aria-labelledby={titleId}
        lang={language}
        tabIndex={-1}
      >
        {example && <p className="label-strip">{text.exampleStrip(time)}</p>}
        <Title id={titleId} className="label-title">
          {text.labelTitle}
        </Title>
        <p className="label-token">{report.token}</p>
        <AddressLine address={check.address} language={language} />

        <hr className="rule rule-heavy" />
        <Verdict band={check.band} score={check.score} language={language} />
        {/* The band is right above and the rows below: the label's own wording of the advice. */}
        <p className="label-advice">{summary.advice.labelText}</p>
        {summary.dataGap !== null && <p className="label-note">{summary.dataGap}</p>}
        {summary.limitedMode !== null && <p className="label-limited">{summary.limitedMode}</p>}

        <hr className="rule rule-mid" />
        <p className="label-hint">{text.rowsHint}</p>
        <FactList items={rows.main} firstRow={0} language={language} />

        {rows.other.length > 0 && (
          <>
            <hr className="rule rule-mid" />
            <Subhead className="label-subhead">{text.otherSignals}</Subhead>
            <FactList items={rows.other} firstRow={rows.main.length} language={language} />
          </>
        )}

        <ul className="legend" aria-label={text.legendLabel}>
          {marksUsed(rows).map((mark) => (
            <li key={mark}>
              <RiskMark mark={mark} />
              {text.marks[mark]}
            </li>
          ))}
        </ul>

        <hr className="rule rule-mid" />
        <footer className="label-foot">
          <p>{text.checkedAt(time)}</p>
          <p>
            <a href={report.attribution.url} target="_blank" rel="noopener noreferrer">
              {report.attribution.text}
            </a>
          </p>
          <p>{report.disclaimer}</p>
        </footer>
      </article>

      <div className="under-label" lang={language}>
        <p>{details.confidenceNote}</p>
        {details.limitedMode !== null && <p>{details.limitedMode}</p>}
      </div>
    </>
  );
}

interface VerdictProps {
  band: RiskBand | null;
  score: number | null;
  language: ReportLanguage;
}

/** The band in its colour with the score; an unrated token gets "?" and no number. */
function Verdict({ band, score, language }: VerdictProps) {
  const text = UI_TEXT[language];
  const rated = band !== null && score !== null;
  const mark = verdictMark(rated ? band : null);
  return (
    <p className={`verdict verdict-${rated ? band : 'unknown'}`}>
      {mark !== null && <RiskMark mark={mark} />}
      <span className="verdict-word">{rated ? capitalize(BAND_TEXT[language][band], language) : text.riskUnknown}</span>
      {rated && (
        <span className="verdict-score">
          <span className="sr-only">{text.scoreLabel} </span>
          {score}/100
        </span>
      )}
    </p>
  );
}

type Copied =
  | { outcome: 'copied'; what: 'address' | 'link' }
  /** The browser refused (no clipboard on a plain-http page, a blocked permission): the text to copy by hand. */
  | { outcome: 'blocked'; value: string }
  | null;

/** The short address, with buttons that copy the whole address or a link to this check. */
function AddressLine({ address, language }: { address: string; language: ReportLanguage }) {
  const text = UI_TEXT[language];
  const [copied, setCopied] = useState<Copied>(null);

  // "Copied" goes back to the button's name after a moment; a refusal stays until the next try.
  useEffect(() => {
    if (copied?.outcome !== 'copied') return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy(what: 'address' | 'link') {
    const value = what === 'address' ? address : linkTo(window.location, address);
    try {
      await navigator.clipboard.writeText(value);
      setCopied({ outcome: 'copied', what });
    } catch {
      setCopied({ outcome: 'blocked', value });
    }
  }

  const done = (what: 'address' | 'link') => copied?.outcome === 'copied' && copied.what === what;
  const announcement =
    copied === null ? '' : copied.outcome === 'blocked' ? text.copyFailed : text.copied[copied.what];
  return (
    <div className="label-address">
      <span className="address" title={address}>
        {shortAddress(address)}
      </span>
      <span className="address-actions">
        <button type="button" className="text-button" onClick={() => void copy('address')}>
          {done('address') ? text.copiedButton : text.copyAddress}
        </button>
        <button type="button" className="text-button" onClick={() => void copy('link')}>
          {done('link') ? text.copiedButton : text.copyLink}
        </button>
      </span>
      <span className={copied?.outcome === 'blocked' ? 'copy-note' : 'sr-only'} aria-live="polite">
        {announcement}
      </span>
      {copied?.outcome === 'blocked' && <span className="copy-fallback">{copied.value}</span>}
    </div>
  );
}

/**
 * " (mint authority)" after a plain name. The term is the English one wallets and explorers show, in
 * both languages, so it is marked as English for a screen reader inside Turkish text.
 */
export function TechnicalTerm({ term, className }: { term: string; className?: string }) {
  return (
    <span className={className}>
      {' ('}
      <span lang="en">{term}</span>)
    </span>
  );
}

interface FactListProps {
  items: readonly ReportItem[];
  /** Index of the first row on the whole label: rows fade in one after another on a live label. */
  firstRow: number;
  language: ReportLanguage;
}

function FactList({ items, firstRow, language }: FactListProps) {
  return (
    <ul className="facts">
      {items.map((item, index) => (
        <FactRow key={item.ruleId} item={item} row={firstRow + index} language={language} />
      ))}
    </ul>
  );
}

function FactRow({ item, row, language }: { item: ReportItem; row: number; language: ReportLanguage }) {
  const { fact } = item;
  const text = UI_TEXT[language];
  const labels = REPORT_TEXT[language].factLabels;
  return (
    <li className={`fact fact-${fact.mark}`} style={{ '--row': row } as CSSProperties}>
      <details>
        <summary>
          <span className="fact-chevron" aria-hidden="true" />
          <span className="fact-name">
            {fact.name}
            {/* Shown only while the row is open (styles.css): the closed row keeps its short name. */}
            {fact.term !== null && <TechnicalTerm term={fact.term} className="fact-term" />}
          </span>
          <span className="fact-value">{fact.value}</span>
          <RiskMark mark={fact.mark} label={text.marks[fact.mark]} />
        </summary>
        <div className="fact-panel">
          <p className="fact-meaning">{text.meaning[fact.rule]}</p>
          <p className="fact-statement">{fact.statement}</p>
          {fact.floorNote !== null && <p className="fact-floor">{fact.floorNote}</p>}
          {item.details.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
          <dl className="fact-trace">
            <div>
              <dt>{labels.source}</dt>
              <dd>{fact.source}</dd>
            </div>
            <div>
              <dt>{labels.rule}</dt>
              <dd>{fact.rule}</dd>
            </div>
            {fact.threshold !== null && (
              <div>
                <dt>{labels.threshold}</dt>
                <dd>{fact.threshold}</dd>
              </div>
            )}
          </dl>
        </div>
      </details>
    </li>
  );
}
