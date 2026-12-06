import {
  COINGECKO_ATTRIBUTION,
  DISCLAIMER_TEXT,
  REPORT_TEXT,
  isSolanaAddress,
  type ReportLanguage,
  type RuleId,
  type TokenCheck,
} from '@token-guard/core/browser';
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from 'react';
import { requestCheck, requestHealth } from './api';
import { EXAMPLE_CHECK, EXAMPLE_TOKENS } from './example';
import { FactsLabel, TechnicalTerm } from './FactsLabel';
import { UI_LANGUAGES, UI_TEXT, browserStorage, rememberLanguage, type CheckFailure } from './i18n';
import { LoadingLabel, NoticeLabel } from './LabelStates';
import { searchWith, startFrom } from './share';

/** What the label area shows. */
type View =
  | { kind: 'example' }
  | { kind: 'loading'; address: string }
  | {
      kind: 'failed';
      address: string;
      failure: CheckFailure;
      retryAfterSeconds: number | null;
      /** When the API allows the next check, for a 429 that said how long to wait. */
      retryAt: number | null;
    }
  | { kind: 'done'; check: TokenCheck };

/** Caught before any request, and shown under the address box. */
type FieldError = 'empty' | 'invalid_address';

/** API failures that are about the address itself: the box is marked invalid and points to the notice. */
const ADDRESS_FAILURES: ReadonlySet<CheckFailure> = new Set(['invalid_address', 'not_a_token']);

/** "What we check": the label's main rows by the same names; "Selling" stands for both sell rows. */
const CHECKED_RULES: readonly RuleId[] = [
  'exitLiquidity',
  'holderConcentration',
  'poolAge',
  'mintAuthority',
  'freezeAuthority',
];

export interface AppProps {
  /**
   * English unless given: main.tsx passes the reader's saved choice or the browser's language. The
   * switch changes it without a new check.
   */
  initialLanguage?: ReportLanguage;
  /** Whether the server runs keyless before /api/health has answered (it updates this on load). */
  initialLimitedMode?: boolean;
  /**
   * The page's query string (main.tsx passes location.search). With ?t=<address> the page checks that
   * address at once instead of showing the example; an address that is not valid fills the box with
   * the field error.
   */
  initialSearch?: string;
}

export function App({ initialLanguage = 'en', initialLimitedMode = false, initialSearch = '' }: AppProps) {
  const [start] = useState(() => startFrom(initialSearch));
  const [language, setLanguage] = useState<ReportLanguage>(initialLanguage);
  const [address, setAddress] = useState(start.kind === 'example' ? '' : start.address);
  const [fieldError, setFieldError] = useState<FieldError | null>(
    start.kind === 'invalid' ? 'invalid_address' : null,
  );
  const [view, setView] = useState<View>(
    start.kind === 'check' ? { kind: 'loading', address: start.address } : { kind: 'example' },
  );
  const [limitedMode, setLimitedMode] = useState(initialLimitedMode);
  const pending = useRef<AbortController | null>(null);
  const label = useRef<HTMLElement>(null);
  const labelArea = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const fieldErrorId = useId();
  const noticeId = useId();
  const examplesId = useId();
  const nightNoteId = useId();
  const checksId = useId();
  const text = UI_TEXT[language];
  const factName = REPORT_TEXT[language].factName;

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  // Limited mode is shown before the first check too: a keyless check takes about 45 seconds.
  useEffect(() => {
    const controller = new AbortController();
    void requestHealth({ signal: controller.signal }).then((health) => {
      if (health) setLimitedMode(health.limitedMode);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => () => pending.current?.abort(), []);

  // A check's frame, notice or label appears where the example was. Where that is out of sight (one
  // column, below the form) the page brings it up; a new label also takes the focus, so a screen
  // reader starts reading it. The focus itself never scrolls: a label is taller than most screens.
  useEffect(() => {
    if (view.kind === 'example') return;
    if (view.kind === 'done') label.current?.focus({ preventScroll: true });
    const area = labelArea.current;
    if (area === null) return;
    const { top } = area.getBoundingClientRect();
    if (top < 0 || top > window.innerHeight / 2) {
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      area.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
    }
  }, [view]);

  /** Asks the API and shows the answer. The label area already shows the loading frame. */
  async function fetchCheck(target: string) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const outcome = await requestCheck(target, { signal: controller.signal });
      if (outcome.ok) {
        setLimitedMode(outcome.check.limitedMode);
        setView({ kind: 'done', check: outcome.check });
      } else {
        const { failure, retryAfterSeconds } = outcome;
        const retryAt = retryAfterSeconds === null ? null : Date.now() + retryAfterSeconds * 1000;
        setView({ kind: 'failed', address: target, failure, retryAfterSeconds, retryAt });
      }
    } catch {
      // Aborted: a newer check replaced this one, or the page closed.
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  // ?t=<address>: check it on load. The timer lets StrictMode's trial mount go without a request.
  const checkLinkedAddress = useEffectEvent(() => {
    if (start.kind === 'check') void fetchCheck(start.address);
  });
  useEffect(() => {
    const timer = setTimeout(() => checkLinkedAddress(), 0);
    return () => clearTimeout(timer);
  }, []);

  function startCheck(raw: string) {
    const target = raw.trim();
    setAddress(target);
    if (!isSolanaAddress(target)) {
      setFieldError(target === '' ? 'empty' : 'invalid_address');
      input.current?.focus();
      return;
    }
    setFieldError(null);
    // The same address is already being checked: a second press changes nothing.
    if (view.kind === 'loading' && view.address === target) return;
    window.history.replaceState(window.history.state, '', searchWith(window.location.search, target));
    setView({ kind: 'loading', address: target });
    void fetchCheck(target);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startCheck(address);
  }

  function chooseLanguage(option: ReportLanguage) {
    setLanguage(option);
    rememberLanguage(browserStorage(), option);
  }

  const addressFailure = view.kind === 'failed' && ADDRESS_FAILURES.has(view.failure);
  const describedBy = fieldError !== null ? fieldErrorId : addressFailure ? noticeId : undefined;
  const showsLabel = view.kind === 'example' || view.kind === 'done';

  return (
    <div className="page">
      <header className="masthead">
        <p className="wordmark">
          <LabelIcon />
          Token Guard
        </p>
        <div className="language" role="group" aria-label={text.languageLabel}>
          {UI_LANGUAGES.map((option) => (
            <button
              key={option}
              type="button"
              lang={option}
              aria-pressed={language === option}
              onClick={() => chooseLanguage(option)}
            >
              {option.toUpperCase()}
            </button>
          ))}
        </div>
      </header>

      <main className="layout">
        <div className="intro">
          <h1>{text.tagline}</h1>
          <p className="intro-text">{text.intro}</p>

          <form className="check-form" onSubmit={submit} noValidate>
            <label htmlFor={inputId}>{text.addressLabel}</label>
            <div className="field">
              <input
                ref={input}
                id={inputId}
                name="address"
                value={address}
                onChange={(event) => {
                  setAddress(event.target.value);
                  setFieldError(null);
                }}
                placeholder={text.addressPlaceholder}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                aria-invalid={fieldError !== null || addressFailure}
                aria-describedby={describedBy}
              />
              <button type="submit">{text.checkButton}</button>
            </div>
            {/* An alert: Enter in the box keeps the focus there, so the box's description is not read again. */}
            {fieldError !== null && (
              <p id={fieldErrorId} className="field-error" role="alert">
                {text.failure(fieldError, null)}
              </p>
            )}
          </form>

          <div className="examples">
            <p id={examplesId} className="examples-label">
              {text.examplesLabel}
            </p>
            <ul className="chips" aria-labelledby={examplesId}>
              {EXAMPLE_TOKENS.map((token) => (
                <li key={token.address}>
                  <button
                    type="button"
                    className="chip"
                    aria-describedby={token.address === EXAMPLE_CHECK.address ? nightNoteId : undefined}
                    onClick={() => startCheck(token.address)}
                  >
                    {token.label}
                  </button>
                </li>
              ))}
            </ul>
            <p id={nightNoteId} className="examples-note">
              {text.nightNote}
            </p>
          </div>

          {limitedMode && <p className="banner-limited">{text.limitedModeBanner}</p>}
        </div>

        <div ref={labelArea} className="label-area">
          <p className="sr-only" role="status">
            {view.kind === 'loading' ? `${text.loadingLine}${limitedMode ? ` ${text.slowLine}` : ''}` : ''}
          </p>
          {view.kind === 'example' && <FactsLabel check={EXAMPLE_CHECK} language={language} example />}
          {view.kind === 'loading' && (
            <LoadingLabel language={language} limitedMode={limitedMode} address={view.address} />
          )}
          {view.kind === 'failed' && (
            <NoticeLabel
              language={language}
              failure={view.failure}
              retryAfterSeconds={view.retryAfterSeconds}
              retryAt={view.retryAt}
              noticeId={noticeId}
              address={view.address}
              onRetry={() => startCheck(view.address)}
            />
          )}
          {view.kind === 'done' && <FactsLabel ref={label} check={view.check} language={language} />}
        </div>

        <section className="checks" aria-labelledby={checksId}>
          <h2 id={checksId}>{text.checksHeading}</h2>
          <p>{text.checksIntro}</p>
          <dl>
            {CHECKED_RULES.map((rule) => {
              const term = REPORT_TEXT[language].factTerm[rule];
              return (
                <div key={rule}>
                  <dt>
                    {factName[rule]}
                    {term !== undefined && <TechnicalTerm term={term} />}
                  </dt>
                  <dd>{text.meaning[rule]}</dd>
                </div>
              );
            })}
            <div>
              <dt>{text.sellingName}</dt>
              <dd>{text.sellingMeaning}</dd>
            </div>
          </dl>
        </section>
      </main>

      {/* A label ends with these two lines itself; the page repeats them only while no label is shown. */}
      {!showsLabel && (
        <footer className="page-foot">
          <p>
            <a href={COINGECKO_ATTRIBUTION.url} target="_blank" rel="noopener noreferrer">
              {COINGECKO_ATTRIBUTION.text}
            </a>
          </p>
          <p>{DISCLAIMER_TEXT[language]}</p>
        </footer>
      )}
    </div>
  );
}

/** The wordmark's mark: a small label, as on the page. The favicon in index.html is the same drawing. */
function LabelIcon() {
  return (
    <svg className="wordmark-icon" viewBox="0 0 20 24" width="20" height="24" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="18" height="22" fill="#fff" stroke="#000" strokeWidth="2" />
      <rect x="4" y="4" width="12" height="4" />
      <rect x="4" y="10" width="12" height="3" />
      <rect x="4" y="15" width="12" height="2" />
      <rect x="4" y="19" width="8" height="2" />
    </svg>
  );
}
