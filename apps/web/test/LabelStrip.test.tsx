import {
  REPORT_TEXT,
  toTokenCheck,
  type ReportLanguage,
  type RiskAssessment,
  type ScanEvent,
  type TokenCheck,
} from '@token-guard/core/browser';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import beforeRun from '../../../fixtures/demo/night-before-1321-pro.json';
import afterRun from '../../../fixtures/demo/night-after-1333-pro.json';
import { MAIN_ROWS } from '../src/facts';
import { UI_TEXT } from '../src/i18n';
import { LabelStrip, stripMarks } from '../src/LabelStrip';
import { applyScanEvent, newScan, type ScanState } from '../src/scan';

const WALLET = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const LANGUAGES: readonly ReportLanguage[] = ['en', 'tr'];

const checkFrom = (run: unknown, address: string, symbol: string): TokenCheck => {
  const [assessment] = run as RiskAssessment[];
  if (!assessment) throw new Error('empty demo fixture');
  return { ...toTokenCheck(assessment), address, symbol };
};

/** NIGHT before the pull (62, high) and after it (80, critical), under made-up names. */
const HIGH = checkFrom(beforeRun, BONK, 'HIGHX');
const CRITICAL = checkFrom(afterRun, JUP, 'CRITX');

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

const scanOf = (...events: ScanEvent[]): ScanState => events.reduce(applyScanEvent, newScan(WALLET));

const render = (scan: ScanState, language: ReportLanguage = 'en') =>
  renderToString(<LabelStrip scan={scan} language={language} onScanAgain={() => {}} />).replaceAll('<!-- -->', '');

/** HIGH arrives first, CRITICAL second, USDC still waiting: the strip mid-scan. */
const midScan = scanOf(
  start([USDC, BONK, JUP]),
  { type: 'result', mint: BONK, check: HIGH },
  { type: 'result', mint: JUP, check: CRITICAL },
);

describe('LabelStrip', () => {
  it.each(LANGUAGES)("heads the strip with its title and the wallet's short address (%s)", (language) => {
    const out = render(midScan, language);
    expect(out).toMatch(new RegExp(`<h2 id="[^"]+" class="label-title">${UI_TEXT[language].stripTitle}</h2>`));
    expect(out).toContain(`<span class="address" title="${WALLET}">3sNB…ypn6</span>`);
    expect(UI_TEXT.en.stripTitle).toBe('Wallet Facts');
    expect(UI_TEXT.tr.stripTitle).toBe('Cüzdan Künyesi');
  });

  it.each(LANGUAGES)("names its columns by the label's seven main rows, in the label's order (%s)", (language) => {
    const out = render(midScan, language);
    const names = REPORT_TEXT[language].factName;
    const heads = [...out.matchAll(/<th scope="col" class="strip-head-mark"><span>([^<]+)<\/span><\/th>/g)].map(
      (match) => match[1],
    );
    expect(heads).toEqual(MAIN_ROWS.map((rule) => names[rule]));
  });

  it('counts the checked tokens while the scan runs, and fills the heavy rule as far', () => {
    const out = render(midScan);
    expect(out).toContain('<p class="strip-count">2 / 3 checked</p>');
    // Scaled, not sized: the growing fill never lays the page out again.
    expect(out).toContain('<span style="transform:scaleX(0.667)"></span>');
    expect(render(midScan, 'tr')).toContain('<p class="strip-count">2 / 3 kontrol edildi</p>');
  });

  it('says it is reading the wallet before the token list comes', () => {
    const out = render(newScan(WALLET));
    expect(out).toContain('<p class="strip-count">Reading the wallet&#x27;s tokens from Solana…</p>');
    expect(out).toContain('data-reading=""');
    expect(out).not.toContain('<table');
  });

  it('puts the riskiest token first, with its name, its short mint and its verdict', () => {
    const out = render(midScan);
    const order = [...out.matchAll(/<tr class="strip-row ([a-z-]+)"/g)].map((match) => match[1]);
    expect(order).toEqual(['strip-checked', 'strip-checked', 'strip-waiting']);
    expect(out.indexOf('CRITX')).toBeLessThan(out.indexOf('HIGHX'));
    expect(out).toContain(
      '<span class="strip-label"><span class="strip-name">CRITX</span><span class="strip-mint address">JUPy…DvCN</span></span>',
    );
    expect(out).toContain(
      '<span class="strip-verdict verdict-critical"><span class="sr-only">Very high risk, </span>80<span class="sr-only">/100</span></span>',
    );
    expect(out).toContain('<span class="strip-verdict verdict-high"><span class="sr-only">High risk, </span>62');
  });

  it('opens a row with a button that says whether it is open', () => {
    const out = render(midScan);
    expect(out.match(/<button type="button" class="strip-toggle" aria-expanded="false">/g)).toHaveLength(2);
    // Nothing is open yet: no label on the strip.
    expect(out).not.toContain('<article');
  });

  it('gives each checked row one mark per column, read out in words', () => {
    const out = render(midScan);
    const criticalRow = out.slice(out.indexOf('CRITX'), out.indexOf('</tr>', out.indexOf('CRITX')));
    expect(criticalRow.match(/<td class="strip-mark">/g)).toHaveLength(MAIN_ROWS.length);
    expect(criticalRow).toContain('<span class="sr-only">Strong risk sign</span>');
  });

  it('shows bars where a waiting token\'s verdict and marks will be, and says it is waiting', () => {
    const out = render(midScan);
    const waiting = out.slice(out.indexOf('strip-waiting'));
    expect(waiting).toContain(`<span class="strip-name address" title="${USDC}">EPjF…Dt1v</span>`);
    expect(waiting).toContain('<span class="sr-only">Waiting</span>');
    expect(waiting.match(/class="bar strip-bar-mark"/g)).toHaveLength(MAIN_ROWS.length);
  });

  it('says in ink why a token has no row, across its columns', () => {
    const out = render(scanOf(start([USDC]), { type: 'failure', mint: USDC, code: 'internal_error' }));
    expect(out).toContain(`<td class="strip-failure" colSpan="${1 + MAIN_ROWS.length}">The check failed.</td>`);
  });

  it('says how many tokens were left out, and how the rest were chosen', () => {
    const byValue = render(scanOf(start([USDC, BONK], { found: 40, skipped: 38, selection: 'by_value' })));
    expect(byValue).toContain(
      '<p class="label-note">This wallet holds 40 tokens. The 2 largest by dollar value are checked; 38 are left out.</p>',
    );
    const unranked = render(scanOf(start([USDC, BONK], { found: 40, skipped: 38, selection: 'unranked' })), 'tr');
    expect(unranked).toContain(
      'Bu cüzdanda 40 token var. Fiyatları okunamadı; ilk 2 tanesi kontrol ediliyor, 38 tanesi dışarıda kaldı.',
    );
    expect(render(midScan)).not.toContain('left out');
  });

  it('can take the focus from the page, out of the tab order', () => {
    expect(render(midScan)).toMatch(/^<section class="label strip" aria-labelledby="[^"]+" lang="en" tabindex="-1">/);
  });

  it('says when a wallet holds nothing to check', () => {
    const out = render(scanOf(start([])));
    // The reason stands where the count would, never "0 / 0 checked".
    expect(out).toContain(`<p class="strip-count">${UI_TEXT.en.emptyWallet}</p>`);
    expect(out).not.toContain(UI_TEXT.en.progress(0, 0));
    expect(out).not.toContain('<table');
  });

  it('never calls a wallet empty when the stream broke off before its token list came', () => {
    const out = render({ ...newScan(WALLET), phase: 'interrupted' });
    expect(out).toContain(`<p class="notice">${UI_TEXT.en.interrupted}</p>`);
    expect(out).not.toContain(UI_TEXT.en.emptyWallet);
    expect(out).not.toContain(UI_TEXT.en.progress(0, 0));
  });

  it('offers to scan again when the stream broke off', () => {
    const out = render({ ...midScan, phase: 'interrupted' });
    expect(out).toContain(`<p class="notice">${UI_TEXT.en.interrupted}</p>`);
    expect(out).toContain('<button type="button" class="button">Scan again</button>');
  });

  it('shows limited mode in amber under black, as the label does', () => {
    const out = render(scanOf(start([USDC], { limitedMode: true })));
    expect(out).toContain(`<p class="label-limited">${UI_TEXT.en.scanLimited}</p>`);
    expect(UI_TEXT.en.scanLimited).toMatch(/^Limited mode:/);
    expect(UI_TEXT.tr.scanLimited).toMatch(/^Sınırlı mod:/);
  });

  it('explains only the marks it uses, and ends with the attribution and the disclaimer', () => {
    expect(stripMarks(midScan.rows)).toEqual(stripMarks(midScan.rows).filter((mark) => mark !== 'info'));
    const out = render(midScan);
    expect(out).toContain('<ul class="legend" aria-label="What the marks mean">');
    expect(out).toContain(
      '<a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">Data provided by CoinGecko</a>',
    );
    expect(out).toContain('This is a security tool, not investment advice.');
    expect(render(newScan(WALLET))).not.toContain('class="legend"');
  });

  it.each(LANGUAGES)('never shows a check mark and never calls a token safe (%s)', (language) => {
    const out = render(midScan, language);
    expect(out).not.toContain('✓');
    expect(out).not.toMatch(language === 'en' ? /\bsafe\b/i : /güvenli(?!k)/i);
  });
});
