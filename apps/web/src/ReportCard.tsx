import type { FindingStatus, ReportItem, ReportLanguage, TokenCheck } from '@token-guard/core/browser';
import { useId, type CSSProperties } from 'react';

/** Sell pressure without risk gets a dash, as in the CLI: a check mark would read as "safe". */
const SELL_PRESSURE_MARKERS: Readonly<Record<FindingStatus, string>> = { risk: '!', ok: '-', info: 'i', unknown: '?' };

export interface ReportCardProps {
  check: TokenCheck;
  language: ReportLanguage;
}

/**
 * One token's report: the summary card, with the full details folded under it. Every word comes
 * from the report the API built; the attribution and the disclaimer sit under both views.
 */
export function ReportCard({ check, language }: ReportCardProps) {
  const report = check.reports[language];
  const { summary, details } = report;
  const titleId = useId();
  const showRisks = summary.risks.length > 0 || summary.noRisk !== null;

  return (
    <article className={`report band-${check.band ?? 'unknown'}`} aria-labelledby={titleId} lang={language}>
      <header className="report-head">
        <ScoreDial score={check.score} />
        <div className="report-title">
          <h2 id={titleId}>{report.title}</h2>
          <p className="address">{report.address}</p>
        </div>
      </header>

      <p className="verdict">{summary.verdict}</p>
      {summary.limitedMode && <p className="callout callout-limited">{summary.limitedMode}</p>}
      {summary.dataGap && <p className="callout">{summary.dataGap}</p>}

      {showRisks && (
        <section className="risks">
          <h3>{summary.risksHeading}</h3>
          {summary.noRisk ? (
            <p>{summary.noRisk}</p>
          ) : (
            <ol>
              {summary.risks.map((risk) => (
                <li key={risk.ruleId}>{risk.text}</li>
              ))}
            </ol>
          )}
        </section>
      )}

      <section className="advice">
        <h3>{summary.advice.heading}</h3>
        <p>{summary.advice.text}</p>
      </section>

      <details className="details">
        <summary>{details.heading}</summary>
        <div className="details-body">
          <p className="score-line">{details.scoreLine}</p>
          <p className="muted">{details.scoreLegend}</p>
          {details.limitedMode && <p className="callout callout-limited">{details.limitedMode}</p>}
          <ItemList heading={details.sectionHeadings.unknowns} items={details.unknowns} marker={() => '?'} />
          <ItemList heading={details.sectionHeadings.risks} items={details.risks} marker={(_item, index) => `${index + 1}`} ordered />
          <ItemList
            heading={details.sectionHeadings.sellPressure}
            items={details.sellPressure}
            marker={(item) => SELL_PRESSURE_MARKERS[item.status]}
          />
          <ItemList heading={details.sectionHeadings.info} items={details.info} marker={() => 'i'} />
          <ItemList heading={details.sectionHeadings.otherChecks} items={details.otherChecks} marker={() => '✓'} />
          <p className="muted data-time">{details.dataTime}</p>
        </div>
      </details>

      <footer className="report-foot">
        <a href={report.attribution.url} target="_blank" rel="noopener noreferrer">
          {report.attribution.text}
        </a>
        <p>{report.disclaimer}</p>
      </footer>
    </article>
  );
}

/** The score as a ring filled to its value; the verdict next to it says the same in words. */
function ScoreDial({ score }: { score: number | null }) {
  const style = { '--score': score ?? 0 } as CSSProperties;
  return (
    <div className="dial" style={style} aria-hidden="true">
      <span className="dial-value">{score ?? '?'}</span>
      <span className="dial-max">/100</span>
    </div>
  );
}

interface ItemListProps {
  heading: string;
  items: readonly ReportItem[];
  marker: (item: ReportItem, index: number) => string;
  ordered?: boolean;
}

function ItemList({ heading, items, marker, ordered = false }: ItemListProps) {
  if (items.length === 0) return null;
  const List = ordered ? 'ol' : 'ul';
  return (
    <section className="item-section">
      <h4>{heading}</h4>
      <List className="items">
        {items.map((item, index) => (
          <li key={item.ruleId} className={`item item-${item.status}`}>
            <span className="marker" aria-hidden="true">
              {marker(item, index)}
            </span>
            <div className="item-body">
              <p className="item-text">{item.text}</p>
              {item.details.map((line, lineIndex) => (
                <p key={lineIndex} className="item-detail">
                  {line}
                </p>
              ))}
              <p className="trace">{item.trace}</p>
            </div>
          </li>
        ))}
      </List>
    </section>
  );
}
