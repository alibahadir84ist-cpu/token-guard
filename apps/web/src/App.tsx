import {
  COINGECKO_ATTRIBUTION,
  DISCLAIMER_TEXT,
  REPORT_TEXT,
  isSolanaAddress,
  type ReportLanguage,
  type RuleId,
  type TokenCheck,
} from '@token-guard/core/browser';
import { Suspense, lazy, useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from 'react';
import { requestCheck, requestHealth, requestScan, type RequestFailure } from './api';
import { EXAMPLE_CHECK, EXAMPLE_TOKENS } from './example';
import { FactsLabel, TechnicalTerm } from './FactsLabel';
import { UI_LANGUAGES, UI_TEXT, browserStorage, rememberLanguage, type CheckFailure, type UiText } from './i18n';
import { LabelStrip } from './LabelStrip';
import { LoadingLabel, NoticeLabel } from './LabelStates';
import { applyScanEvent, endScan, newScan, progressOf, type ScanState } from './scan';
import { searchWith, startFrom, withoutAddress } from './share';

/** Loaded only when the reader asks to connect a wallet: a visit that never does never downloads it. */
const WalletConnect = lazy(() => import('./WalletConnect'));

/** Why a request gave no answer, and when the API allows the next one. */
interface Failed {
  failure: CheckFailure;
  retryAfterSeconds: number | null;
  /** When the API allows the next request, for a 429 that said how long to wait. */
  retryAt: number | null;
}

/** What the label area shows. A scan's rows live in their own state: they change with every event. */
type View =
  | { kind: 'example' }
  | { kind: 'loading'; address: string }
  | ({ kind: 'failed'; address: string; looksLikeWallet: boolean } & Failed)
  | { kind: 'done'; check: TokenCheck }
  | { kind: 'scan'; wallet: string }
  | ({ kind: 'scanFailed'; wallet: string } & Failed);

/** Caught before any request, and shown under the address box. */
type FieldError = 'empty' | 'invalid_address';

/** API failures that are about the address itself: the box is marked invalid and points to the notice. */
const ADDRESS_FAILURES: ReadonlySet<CheckFailure> = new Set(['invalid_address', 'not_a_token']);
const WALLET_FAILURES: ReadonlySet<CheckFailure> = new Set(['invalid_address', 'not_a_wallet']);

/** "What we check": the label's main rows by the same names and in its order; "Selling" stands for both sell rows. */
const CHECKED_ROWS: readonly (RuleId | 'selling')[] = [
  'exitLiquidity',
  'holderConcentration',
  'poolAge',
  'mintAuthority',
  'freezeAuthority',
  'selling',
  'tokenExtensions',
];

function failedFrom({ failure, retryAfterSeconds }: RequestFailure): Failed {
  return { failure, retryAfterSeconds, retryAt: retryAfterSeconds === null ? null : Date.now() + retryAfterSeconds * 1000 };
}

/** What the status region reads out during a scan: its start, its checks starting, its end. */
function scanStatus(scan: ScanState, text: UiText): string {
  switch (scan.phase) {
    case 'reading':
      return text.readingWallet;
    case 'checking':
      return text.scanStarted(scan.rows.length);
    case 'done': {
      const { checked, total } = progressOf(scan);
      return total === 0 ? text.emptyWallet : text.scanDone(checked, total);
    }
    case 'interrupted':
      return text.interrupted;
  }
}

/** True when nothing has the focus: the element that had it left the page with the view it was in. */
function focusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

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
  const [wallet, setWallet] = useState('');
  const [walletError, setWalletError] = useState<FieldError | null>(null);
  const [walletsOpen, setWalletsOpen] = useState(false);
  const [view, setView] = useState<View>(
    start.kind === 'check' ? { kind: 'loading', address: start.address } : { kind: 'example' },
  );
  const [scan, setScan] = useState<ScanState | null>(null);
  const [limitedMode, setLimitedMode] = useState(initialLimitedMode);
  const pending = useRef<AbortController | null>(null);
  const label = useRef<HTMLElement>(null);
  const strip = useRef<HTMLElement>(null);
  const labelArea = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const walletInput = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const fieldErrorId = useId();
  const noticeId = useId();
  const examplesId = useId();
  const nightNoteId = useId();
  const checksId = useId();
  const scanId = useId();
  const walletInputId = useId();
  const walletErrorId = useId();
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

  // A check's frame, notice or label, or a scan's strip, appears where the example was. Where that
  // is out of sight (one column, above or below the form) the page brings it up; a new label also
  // takes the focus, so a screen reader starts reading it. The focus itself never scrolls: a label is
  // taller than most screens. A scan's rows change with each event, but the view only once. The strip
  // takes the focus only from a button that went away with the old view ("Scan it instead?").
  useEffect(() => {
    if (view.kind === 'example') return;
    if (view.kind === 'done') label.current?.focus({ preventScroll: true });
    if (view.kind === 'scan' && focusLost()) strip.current?.focus({ preventScroll: true });
    const area = labelArea.current;
    if (area === null) return;
    const { top } = area.getBoundingClientRect();
    if (top < 0 || top > window.innerHeight / 2) {
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      area.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
    }
  }, [view]);

  /** Starts a request in place of any other (a check or a scan): the newest one wins. */
  function takeOver(): AbortController {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    return controller;
  }

  /** Asks the API and shows the answer. The label area already shows the loading frame. */
  async function fetchCheck(target: string) {
    const controller = takeOver();
    try {
      const outcome = await requestCheck(target, { signal: controller.signal });
      if (outcome.ok) {
        setLimitedMode(outcome.check.limitedMode);
        setView({ kind: 'done', check: outcome.check });
      } else {
        setView({ kind: 'failed', address: target, looksLikeWallet: outcome.looksLikeWallet, ...failedFrom(outcome) });
      }
    } catch {
      // Aborted: a newer check or scan replaced this one, or the page closed.
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  /** Streams a scan into the strip: each token's row fills in as its check ends. */
  async function fetchScan(target: string) {
    const controller = takeOver();
    const current = () => pending.current === controller;
    try {
      const outcome = await requestScan(
        target,
        (event) => {
          if (!current()) return;
          if (event.type === 'start') setLimitedMode(event.limitedMode);
          setScan((state) => (state === null ? state : applyScanEvent(state, event)));
        },
        { signal: controller.signal },
      );
      if (!current()) return;
      if (outcome.ok) setScan((state) => (state === null ? state : endScan(state)));
      else setView({ kind: 'scanFailed', wallet: target, ...failedFrom(outcome) });
    } catch {
      // Aborted: a newer check or scan replaced this one, or the page closed.
    } finally {
      if (current()) pending.current = null;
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
    setScan(null);
    setView({ kind: 'loading', address: target });
    void fetchCheck(target);
  }

  function startScan(raw: string) {
    const target = raw.trim();
    setWallet(target);
    if (!isSolanaAddress(target)) {
      setWalletError(target === '' ? 'empty' : 'invalid_address');
      walletInput.current?.focus();
      return;
    }
    setWalletError(null);
    // The same wallet is already being scanned: a second press changes nothing.
    const running = scan !== null && (scan.phase === 'reading' || scan.phase === 'checking');
    if (view.kind === 'scan' && view.wallet === target && running) return;
    window.history.replaceState(window.history.state, '', withoutAddress(window.location));
    setScan(newScan(target));
    setView({ kind: 'scan', wallet: target });
    void fetchScan(target);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startCheck(address);
  }

  function submitScan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startScan(wallet);
  }

  function chooseLanguage(option: ReportLanguage) {
    setLanguage(option);
    rememberLanguage(browserStorage(), option);
  }

  const addressFailure = view.kind === 'failed' && ADDRESS_FAILURES.has(view.failure);
  const describedBy = fieldError !== null ? fieldErrorId : addressFailure ? noticeId : undefined;
  const walletFailure = view.kind === 'scanFailed' && WALLET_FAILURES.has(view.failure);
  const walletDescribedBy = walletError !== null ? walletErrorId : walletFailure ? noticeId : undefined;
  // The example, a label and the strip end with the attribution and the disclaimer themselves.
  const showsLabel = view.kind === 'example' || view.kind === 'done' || view.kind === 'scan';
  const status =
    view.kind === 'loading'
      ? `${text.loadingLine}${limitedMode ? ` ${text.slowLine}` : ''}`
      : view.kind === 'scan' && scan !== null
        ? scanStatus(scan, text)
        : '';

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
            {status}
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
              action={
                view.failure === 'not_a_token' && view.looksLikeWallet
                  ? { label: text.scanInstead, onClick: () => startScan(view.address) }
                  : null
              }
            />
          )}
          {view.kind === 'done' && <FactsLabel ref={label} check={view.check} language={language} />}
          {view.kind === 'scan' && scan !== null && (
            <LabelStrip ref={strip} scan={scan} language={language} onScanAgain={() => startScan(scan.wallet)} />
          )}
          {view.kind === 'scanFailed' && (
            <NoticeLabel
              kind="scan"
              language={language}
              failure={view.failure}
              retryAfterSeconds={view.retryAfterSeconds}
              retryAt={view.retryAt}
              noticeId={noticeId}
              address={view.wallet}
              onRetry={() => startScan(view.wallet)}
              action={
                view.failure === 'not_a_wallet'
                  ? { label: text.checkInstead, onClick: () => startCheck(view.wallet) }
                  : null
              }
            />
          )}
        </div>

        <section className="scan" aria-labelledby={scanId}>
          <h2 id={scanId}>{text.scanHeading}</h2>
          <p className="scan-intro">{text.scanIntro}</p>
          <form className="check-form" onSubmit={submitScan} noValidate>
            <label htmlFor={walletInputId}>{text.walletLabel}</label>
            <div className="field">
              <input
                ref={walletInput}
                id={walletInputId}
                name="wallet"
                value={wallet}
                onChange={(event) => {
                  setWallet(event.target.value);
                  setWalletError(null);
                }}
                placeholder={text.walletPlaceholder}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                aria-invalid={walletError !== null || walletFailure}
                aria-describedby={walletDescribedBy}
              />
              <button type="submit">{text.scanButton}</button>
            </div>
            {walletError !== null && (
              <p id={walletErrorId} className="field-error" role="alert">
                {text.scanFailure(walletError, null)}
              </p>
            )}
          </form>
          <div className="connect">
            <p className="connect-line">
              <span>{text.orConnect}</span>
              <button
                type="button"
                className="button button-secondary"
                aria-expanded={walletsOpen}
                onClick={() => setWalletsOpen((open) => !open)}
              >
                {text.connectButton}
              </button>
            </p>
            {walletsOpen && (
              <Suspense fallback={<p className="wallets-status">{text.walletsLoading}</p>}>
                <WalletConnect language={language} onAddress={startScan} onClose={() => setWalletsOpen(false)} />
              </Suspense>
            )}
          </div>
        </section>

        <section className="checks" aria-labelledby={checksId}>
          <h2 id={checksId}>{text.checksHeading}</h2>
          <p>{text.checksIntro}</p>
          <dl>
            {CHECKED_ROWS.map((rule) => {
              if (rule === 'selling') {
                return (
                  <div key={rule}>
                    <dt>{text.sellingName}</dt>
                    <dd>{text.sellingMeaning}</dd>
                  </div>
                );
              }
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
          </dl>
        </section>
      </main>

      {/* The page always credits CoinGecko at its foot (brand.coingecko.com attribution guide), as the
          label and the strip do under their data. The disclaimer ends a label itself, so the page
          repeats it only while no label is shown. */}
      <footer className="page-foot">
        <p>
          <a href={COINGECKO_ATTRIBUTION.url} target="_blank" rel="noopener noreferrer">
            {COINGECKO_ATTRIBUTION.text}
          </a>
        </p>
        {!showsLabel && <p>{DISCLAIMER_TEXT[language]}</p>}
      </footer>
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
