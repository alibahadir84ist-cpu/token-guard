import {
  FLOOR_REASON_TEXT,
  REPORT_TEXT,
  toTokenCheck,
  type ReportLanguage,
  type RiskAssessment,
  type TokenCheck,
} from '@token-guard/core/browser';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import limitedRun from '../../../fixtures/demo/night-after-1323-limited.json';
import proRun from '../../../fixtures/demo/night-after-1333-pro.json';
import { FactsLabel } from '../src/FactsLabel';
import { MAIN_ROWS, OTHER_ROWS, labelRows } from '../src/facts';
import { UI_TEXT } from '../src/i18n';
import { TEST_DELEGATE, withClassicMint, withPermanentDelegate } from './token-extensions';

/** Saved `assess --json` runs of NIGHT after its liquidity was pulled (fixtures/demo). */
function demoAssessment(run: unknown): RiskAssessment {
  const [assessment] = run as RiskAssessment[];
  if (!assessment) throw new Error('empty demo fixture');
  return assessment;
}

const demoCheck = (run: unknown): TokenCheck => toTokenCheck(demoAssessment(run));

// Recorded before the token extensions rule: its row is added as a classic SPL mint's.
const pro = toTokenCheck(withClassicMint(demoAssessment(proRun)));
const limited = demoCheck(limitedRun);
const LANGUAGES: readonly ReportLanguage[] = ['en', 'tr'];

/** Text as renderToString writes it. */
const html = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#x27;');

/** The markup without the comments React puts between neighbouring text parts. */
const render = (check: TokenCheck, language: ReportLanguage, example = false) =>
  renderToString(<FactsLabel check={check} language={language} example={example} />).replaceAll('<!-- -->', '');

describe('FactsLabel', () => {
  it.each(LANGUAGES)('heads the label with its title, the token and its short address (%s)', (language) => {
    const out = render(pro, language);
    expect(out).toMatch(new RegExp(`<h2 id="[^"]+" class="label-title">${UI_TEXT[language].labelTitle}</h2>`));
    expect(out).toContain('<p class="label-token">Midnight (NIGHT)</p>');
    expect(out).toContain(`<span class="address" title="${pro.address}">7iEq…eA22</span>`);
    expect(out).toContain(`>${html(UI_TEXT[language].copyAddress)}</button>`);
    expect(out).toContain(`>${html(UI_TEXT[language].copyLink)}</button>`);
  });

  it('shows the verdict in the band colour with the score', () => {
    expect(pro.band).toBe('critical');
    const en = render(pro, 'en');
    expect(en).toContain('class="verdict verdict-critical"');
    expect(en).toContain('<span class="verdict-word">Very high risk</span>');
    expect(en).toContain(`<span class="verdict-score"><span class="sr-only">Score </span>${pro.score}/100</span>`);
    expect(render(pro, 'tr')).toContain('<span class="verdict-word">Çok yüksek risk</span>');
  });

  it('shows an unrated token with a question mark, never a made-up score', () => {
    const unrated: TokenCheck = { ...pro, score: null, band: null };
    const out = render(unrated, 'en');
    const verdict = out.slice(out.indexOf('<p class="verdict'), out.indexOf('</p>', out.indexOf('<p class="verdict')));
    expect(verdict).toContain('class="verdict verdict-unknown"');
    expect(verdict).toContain('<span class="mark-glyph" aria-hidden="true">?</span>');
    expect(verdict).toContain('<span class="verdict-word">Risk unknown</span>');
    expect(verdict).not.toMatch(/\d/);
  });

  it.each(LANGUAGES)('says what to do, and what is missing (%s)', (language) => {
    const { summary } = pro.reports[language];
    const out = render(pro, language);
    expect(out).toContain(`<p class="label-advice">${html(summary.advice.labelText)}</p>`);
    expect(summary.dataGap).not.toBeNull();
    expect(out).toContain(html(summary.dataGap ?? ''));
  });

  it.each(LANGUAGES)("gives the band's advice under the verdict without repeating the band's name (%s)", (language) => {
    const assessment = demoAssessment(proRun);
    const { advice, labelAdvice } = REPORT_TEXT[language].summary;
    // Without a floor the advice is the band's own.
    for (const [band, score] of [
      ['critical', 80],
      ['high', 60],
      ['moderate', 40],
      ['low', 10],
    ] as const) {
      const out = render(toTokenCheck({ ...assessment, floorsApplied: [], band, score }), language);
      expect(out).toContain(`<p class="label-advice">${html(labelAdvice[band])}</p>`);
      expect(out).not.toContain(html(advice[band]));
    }
  });

  it.each(LANGUAGES)('shows the extensions of a classic SPL mint as "none", with no risk mark (%s)', (language) => {
    const out = render(pro, language);
    const words = REPORT_TEXT[language];
    const name = `<span class="fact-name">${html(words.factName.tokenExtensions)}`;
    const row = out.slice(out.indexOf(name), out.indexOf('</li>', out.indexOf(name)));
    expect(row).toContain(`<span class="fact-value">${html(words.factValues.extensions.none)}</span>`);
    expect(row).toContain('class="mark mark-clear"');
    expect(row).toContain(html(words.rules.tokenExtensions.classic));
    expect(row).toContain(html(UI_TEXT[language].meaning.tokenExtensions));
    // The technical term in parentheses, as the other rows with one.
    expect(row).toContain('<span lang="en">Token-2022</span>');
  });

  it.each(LANGUAGES)('opens the token extensions row to the extensions found, with the floor (%s)', (language) => {
    const check = toTokenCheck(withPermanentDelegate(demoAssessment(proRun)));
    const out = render(check, language);
    const words = REPORT_TEXT[language];
    const name = `<span class="fact-name">${html(words.factName.tokenExtensions)}`;
    const row = out.slice(out.indexOf(name), out.indexOf('</li>', out.indexOf(name)));
    expect(row).toContain(`<span class="fact-value">${html(words.factValues.extensions.permanentDelegate)}</span>`);
    expect(row).toContain('class="mark mark-severe"');
    // The floor note says it; the user's sentence is not repeated under it. The extension not scored and the source.
    expect(row).not.toContain(
      html(
        language === 'tr'
          ? "Çıkaran kişi bu token'ı herhangi bir cüzdandan alabilir ya da yakabilir."
          : 'The issuer can take or burn this token from any wallet.',
      ),
    );
    expect(row).toContain(html(words.factFloorNote(FLOOR_REASON_TEXT[language].PERMANENT_DELEGATE, '80')));
    expect(row).toContain(html(words.rules.tokenExtensions.others('metadataPointer')));
    expect(row).toContain('Solana RPC (mint account) (extensions)');
    // The delegate's address is never shown as a figure.
    expect(row).not.toContain(TEST_DELEGATE);
  });

  it.each(LANGUAGES)('lists every row in its fixed order, main rows first (%s)', (language) => {
    const out = render(pro, language);
    const names = REPORT_TEXT[language].factName;
    // A name ends where its closing tag, or the technical term after it, begins.
    const positions = [...MAIN_ROWS, ...OTHER_ROWS].map((rule) =>
      out.indexOf(`<span class="fact-name">${html(names[rule])}<`),
    );
    expect(positions.every((position) => position > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(out.indexOf(html(UI_TEXT[language].otherSignals))).toBeGreaterThan(positions[MAIN_ROWS.length - 1] ?? 0);
  });

  it.each(LANGUAGES)('opens every row to its meaning, statement, floor note, source, rule and threshold (%s)', (language) => {
    const { details } = pro.reports[language];
    const labels = REPORT_TEXT[language].factLabels;
    const out = render(pro, language);
    const rows = labelRows(details);
    for (const item of [...rows.main, ...rows.other]) {
      const { fact } = item;
      expect(out).toContain(`<span class="fact-value">${html(fact.value)}</span>`);
      expect(out).toContain(html(UI_TEXT[language].meaning[fact.rule]));
      expect(out).toContain(`<p class="fact-statement">${html(fact.statement)}</p>`);
      if (fact.floorNote !== null) expect(out).toContain(`<p class="fact-floor">${html(fact.floorNote)}</p>`);
      for (const line of item.details) expect(out).toContain(html(line));
      expect(out).toContain(`<dt>${labels.source}</dt><dd>${html(fact.source)}</dd>`);
      expect(out).toContain(`<dt>${labels.rule}</dt><dd>${fact.rule}</dd>`);
      if (fact.threshold !== null) expect(out).toContain(`<dt>${labels.threshold}</dt><dd>${html(fact.threshold)}</dd>`);
    }
  });

  it('adds the technical term to a plain row name, shown only while the row is open', () => {
    const term = (english: string) => `<span class="fact-term"> (<span lang="en">${english}</span>)</span>`;
    const en = render(pro, 'en');
    expect(en).toContain(`<span class="fact-name">Minting right${term('mint authority')}</span>`);
    expect(en).toContain(`<span class="fact-name">Freezing right${term('freeze authority')}</span>`);
    const tr = render(pro, 'tr');
    expect(tr).toContain(`<span class="fact-name">Basma yetkisi${term('mint authority')}</span>`);
    expect(tr).toContain(`<span class="fact-name">Dondurma yetkisi${term('freeze authority')}</span>`);
    expect(en).toContain(`<span class="fact-name">Token extensions${term('Token-2022')}</span>`);
    expect(tr).toContain(`<span class="fact-name">Token uzantıları${term('Token-2022')}</span>`);
    // Rows without a separate technical term get none. styles.css hides the term on a closed row
    // (`.fact details:not([open]) .fact-term`); Vitest loads no CSS, so the browser check covers that.
    expect(en.match(/class="fact-term"/g)).toHaveLength(3);
  });

  it('names each mark for screen readers and never uses a check mark', () => {
    const out = render(pro, 'en');
    const exit = out.slice(out.indexOf('<li class="fact fact-severe"'), out.indexOf('</summary>', out.indexOf('Exit liquidity')));
    expect(exit).toContain('<span class="sr-only">Strong risk sign</span>');
    expect(out).toContain('<span class="sr-only">No risk found</span>');
    expect(out).toContain('<span class="sr-only">Unknown</span>');
    for (const language of LANGUAGES) expect(render(pro, language)).not.toContain('✓');
  });

  it('explains only the marks on the label in the legend', () => {
    const out = render(pro, 'en');
    const legend = out.slice(out.indexOf('<ul class="legend"'), out.indexOf('</ul>', out.indexOf('<ul class="legend"')));
    expect(legend).toContain('aria-label="What the marks mean"');
    for (const word of ['Strong risk sign', 'Risk sign', 'Unknown', 'No risk found']) expect(legend).toContain(word);
    expect(legend).not.toContain('Note');
  });

  it.each(LANGUAGES)('ends the label with the time, the CoinGecko attribution and the disclaimer (%s)', (language) => {
    const report = pro.reports[language];
    const out = render(pro, language);
    const foot = out.slice(out.indexOf('<footer class="label-foot">'));
    expect(foot).toContain(
      language === 'en' ? 'Checked 5 Dec 2026, 13:33 UTC' : 'Kontrol zamanı: 5 Ara 2026 13:33 UTC',
    );
    expect(foot).toContain(
      '<a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">Data provided by CoinGecko</a>',
    );
    expect(foot).toContain(html(report.disclaimer));
  });

  it.each(LANGUAGES)('puts the share that could be checked under the label (%s)', (language) => {
    const out = render(pro, language);
    const under = out.slice(out.indexOf('<div class="under-label"'));
    expect(under).toContain(html(pro.reports[language].details.confidenceNote));
  });

  it.each(LANGUAGES)('shows limited mode on the label and under it, only when the check ran keyless (%s)', (language) => {
    const report = limited.reports[language];
    expect(report.summary.limitedMode).not.toBeNull();
    expect(report.details.limitedMode).not.toBeNull();
    const out = render(limited, language);
    expect(out).toContain(`<p class="label-limited">${html(report.summary.limitedMode ?? '')}</p>`);
    expect(out.slice(out.indexOf('<div class="under-label"'))).toContain(html(report.details.limitedMode ?? ''));
    expect(render(pro, language)).not.toContain('label-limited');
  });

  it('marks the example as a recording, with the time it was recorded, and keeps it still', () => {
    const en = render(pro, 'en', true);
    expect(en).toContain('<p class="label-strip">Example, recorded 5 Dec 2026, 13:33 UTC</p>');
    expect(en).toContain('data-example=""');
    expect(en).not.toContain('data-live');
    expect(render(pro, 'tr', true)).toContain(
      '<p class="label-strip">Örnek, 5 Ara 2026 13:33 UTC&#x27;de kaydedildi</p>',
    );
  });

  it('lets only a live label move, and marks no live label as an example', () => {
    const live = render(pro, 'en');
    expect(live).toContain('data-live=""');
    expect(live).not.toContain('label-strip');
    expect(live).not.toContain('data-example');
    expect(live).toContain('style="--row:0"');
  });
});
