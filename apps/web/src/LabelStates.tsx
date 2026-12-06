import { REPORT_TEXT, type ReportLanguage } from '@token-guard/core/browser';
import { useEffect, useState } from 'react';
import { MAIN_ROWS } from './facts';
import { UI_TEXT, type CheckFailure } from './i18n';
import { secondsLeft, shortAddress } from './share';

export interface LoadingLabelProps {
  language: ReportLanguage;
  limitedMode: boolean;
  /** The address being checked: the one part of the label known before the answer. */
  address: string;
}

/**
 * The label's frame while a check runs: the address, the row names, bars where the figures will be,
 * and one static line. Screen readers get the same line from the page's status region, so this is
 * hidden from them.
 */
export function LoadingLabel({ language, limitedMode, address }: LoadingLabelProps) {
  const text = UI_TEXT[language];
  const names = REPORT_TEXT[language].factName;
  return (
    <div className="label label-loading" aria-hidden="true" lang={language}>
      <p className="label-title">{text.labelTitle}</p>
      <span className="bar bar-token" />
      <p className="label-address">
        <span className="address">{shortAddress(address)}</span>
      </p>
      <hr className="rule rule-heavy" />
      <div className="verdict verdict-loading" />
      <p className="loading-line">{text.loadingLine}</p>
      {limitedMode && <p className="loading-line">{text.slowLine}</p>}
      <hr className="rule rule-mid" />
      <ul className="facts">
        {MAIN_ROWS.map((rule) => (
          <li key={rule} className="fact">
            <span className="fact-loading">
              <span className="fact-name">{names[rule]}</span>
              <span className="bar bar-value" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface NoticeLabelProps {
  language: ReportLanguage;
  failure: CheckFailure;
  retryAfterSeconds: number | null;
  /** When the API allows the next check (ms since the epoch), for a 429 that said how long to wait. */
  retryAt: number | null;
  /** The notice's id: the address box points to it when the address was the problem. */
  noticeId: string;
  /** The address the check was for, shown short as on a label. */
  address: string;
  onRetry: () => void;
}

/** Failures that a second try can fix: the button repeats the same check. */
const RETRYABLE: ReadonlySet<CheckFailure> = new Set(['internal_error', 'unreachable']);

/** Why a check gave no label, in the label's frame and in ink only: colour on this page means risk. */
export function NoticeLabel({
  language,
  failure,
  retryAfterSeconds,
  retryAt,
  noticeId,
  address,
  onRetry,
}: NoticeLabelProps) {
  const text = UI_TEXT[language];
  return (
    <section className="label label-notice" aria-label={text.labelTitle} lang={language}>
      <p className="label-title" aria-hidden="true">
        {text.labelTitle}
      </p>
      <p className="label-address">
        <span className="address" title={address}>
          {shortAddress(address)}
        </span>
      </p>
      <hr className="rule rule-heavy" />
      {failure === 'rate_limited' && retryAt !== null && retryAfterSeconds !== null ? (
        <RateLimited
          key={retryAt}
          language={language}
          retryAfterSeconds={retryAfterSeconds}
          retryAt={retryAt}
          noticeId={noticeId}
          onRetry={onRetry}
        />
      ) : (
        <>
          <p id={noticeId} className="notice" role="alert">
            {text.failure(failure, retryAfterSeconds)}
          </p>
          {(RETRYABLE.has(failure) || failure === 'rate_limited') && (
            <button type="button" className="button" onClick={onRetry}>
              {failure === 'rate_limited' ? text.checkAgain : text.tryAgain}
            </button>
          )}
        </>
      )}
    </section>
  );
}

interface RateLimitedProps {
  language: ReportLanguage;
  retryAfterSeconds: number;
  retryAt: number;
  noticeId: string;
  onRetry: () => void;
}

/**
 * A 429 with a wait: a countdown, then a button. The countdown is hidden from screen readers, which
 * hear the wait once in a sentence that does not change.
 */
function RateLimited({ language, retryAfterSeconds, retryAt, noticeId, onRetry }: RateLimitedProps) {
  const text = UI_TEXT[language];
  const [left, setLeft] = useState(retryAfterSeconds);

  useEffect(() => {
    const timer = setInterval(() => {
      const next = secondsLeft(retryAt, Date.now());
      setLeft(next);
      if (next === 0) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [retryAt]);

  return (
    <>
      <p id={noticeId} className="notice" role="alert">
        {text.rateLimited}
        <span className="sr-only"> {text.retryIn(retryAfterSeconds)}</span>
      </p>
      {left > 0 ? (
        <p className="countdown" aria-hidden="true">
          {text.retryIn(left)}
        </p>
      ) : (
        <button type="button" className="button" onClick={onRetry}>
          {text.checkAgain}
        </button>
      )}
    </>
  );
}
