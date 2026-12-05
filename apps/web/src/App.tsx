import {
  COINGECKO_ATTRIBUTION,
  DISCLAIMER_TEXT,
  isSolanaAddress,
  type ReportLanguage,
  type TokenCheck,
} from '@token-guard/core/browser';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { requestCheck, requestHealth } from './api';
import { UI_LANGUAGES, UI_TEXT, browserStorage, rememberLanguage, type CheckFailure } from './i18n';
import { ReportCard } from './ReportCard';

type CheckState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'failed'; failure: CheckFailure; retryAfterSeconds: number | null }
  | { kind: 'done'; check: TokenCheck };

/** Failures that are about what is in the address box: the box is marked invalid and points to the message. */
const ADDRESS_FAILURES: ReadonlySet<CheckFailure> = new Set(['empty', 'invalid_address', 'not_a_token']);

export interface AppProps {
  /**
   * English unless given: main.tsx passes the reader's saved choice or the browser's language. The
   * switch changes it without a new check.
   */
  initialLanguage?: ReportLanguage;
  /** Whether the server runs keyless before /api/health has answered (it updates this on load). */
  initialLimitedMode?: boolean;
}

export function App({ initialLanguage = 'en', initialLimitedMode = false }: AppProps) {
  const [language, setLanguage] = useState<ReportLanguage>(initialLanguage);
  const [address, setAddress] = useState('');
  const [state, setState] = useState<CheckState>({ kind: 'idle' });
  const [limitedMode, setLimitedMode] = useState(initialLimitedMode);
  const pending = useRef<AbortController | null>(null);
  const result = useRef<HTMLElement>(null);
  const inputId = useId();
  const errorId = useId();
  const text = UI_TEXT[language];

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  // Limited mode is shown before the first check too: a keyless check takes minutes.
  useEffect(() => {
    const controller = new AbortController();
    void requestHealth({ signal: controller.signal }).then((health) => {
      if (health) setLimitedMode(health.limitedMode);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => () => pending.current?.abort(), []);

  // Bring a new report into view and to screen readers.
  useEffect(() => {
    if (state.kind === 'done') result.current?.focus();
  }, [state]);

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = address.trim();
    if (!isSolanaAddress(trimmed)) {
      setState({ kind: 'failed', failure: trimmed === '' ? 'empty' : 'invalid_address', retryAfterSeconds: null });
      return;
    }
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setState({ kind: 'loading' });
    try {
      const outcome = await requestCheck(trimmed, { signal: controller.signal });
      if (outcome.ok) {
        setLimitedMode(outcome.check.limitedMode);
        setState({ kind: 'done', check: outcome.check });
      } else {
        setState({ kind: 'failed', failure: outcome.failure, retryAfterSeconds: outcome.retryAfterSeconds });
      }
    } catch {
      // Aborted because the page closed: nothing to show.
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  const loading = state.kind === 'loading';
  const invalid = state.kind === 'failed' && ADDRESS_FAILURES.has(state.failure);

  function chooseLanguage(option: ReportLanguage) {
    setLanguage(option);
    rememberLanguage(browserStorage(), option);
  }

  return (
    <div className="page">
      <header className="masthead">
        <p className="brand">
          <span className="brand-mark" aria-hidden="true" />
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

      <main>
        <section className="intro">
          <h1>{text.tagline}</h1>
          <p>{text.intro}</p>
        </section>

        <form className="check-form" onSubmit={(event) => void check(event)} noValidate>
          <label htmlFor={inputId}>{text.addressLabel}</label>
          <div className="field">
            <input
              id={inputId}
              name="address"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder={text.addressPlaceholder}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={invalid}
              aria-describedby={invalid ? errorId : undefined}
            />
            <button type="submit" disabled={loading}>
              {text.checkButton}
            </button>
          </div>
        </form>

        {limitedMode && <p className="banner-limited">{text.limitedModeBanner}</p>}

        <div className="status" role="status">
          {loading && (
            <p className="loading">
              <span className="spinner" aria-hidden="true" />
              <span>
                <strong>{text.checking}</strong> {text.checkingHint(limitedMode)}
              </span>
            </p>
          )}
        </div>

        {state.kind === 'failed' && (
          <p id={errorId} className="alert" role="alert">
            {text.failure(state.failure, state.retryAfterSeconds)}
          </p>
        )}

        {state.kind === 'done' && (
          <section ref={result} className="result" tabIndex={-1} aria-label={text.resultLabel}>
            <ReportCard check={state.check} language={language} />
          </section>
        )}
      </main>

      {/* A report card ends with these two lines itself; the page repeats them only without one. */}
      {state.kind !== 'done' && (
        <footer className="page-foot">
          <a href={COINGECKO_ATTRIBUTION.url} target="_blank" rel="noopener noreferrer">
            {COINGECKO_ATTRIBUTION.text}
          </a>
          <p>{DISCLAIMER_TEXT[language]}</p>
        </footer>
      )}
    </div>
  );
}
