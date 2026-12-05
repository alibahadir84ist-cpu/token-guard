import { toTokenCheck, type ReportLanguage, type RiskAssessment, type TokenCheck } from '@token-guard/core/browser';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import limitedRun from '../../../fixtures/demo/night-after-1323-limited.json';
import proRun from '../../../fixtures/demo/night-after-1333-pro.json';
import { ReportCard } from '../src/ReportCard';

/** Saved `assess --json` runs of NIGHT after its liquidity was pulled (fixtures/demo). */
function demoCheck(run: unknown): TokenCheck {
  const [assessment] = run as RiskAssessment[];
  if (!assessment) throw new Error('empty demo fixture');
  return toTokenCheck(assessment);
}

const pro = demoCheck(proRun);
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

const render = (check: TokenCheck, language: ReportLanguage) =>
  renderToString(<ReportCard check={check} language={language} />);

describe('ReportCard', () => {
  it.each(LANGUAGES)('shows the summary: verdict, the listed risks and what to do (%s)', (language) => {
    const { summary } = pro.reports[language];
    const out = render(pro, language);
    expect(out).toContain(html(summary.verdict));
    expect(out).toContain(html(summary.risksHeading));
    expect(summary.risks.length).toBeGreaterThan(0);
    for (const risk of summary.risks) expect(out).toContain(html(risk.text));
    expect(out).toContain(html(summary.advice.heading));
    expect(out).toContain(html(summary.advice.text));
  });

  it.each(LANGUAGES)('folds every detail, with its source, under the Details summary (%s)', (language) => {
    const { details } = pro.reports[language];
    const out = render(pro, language);
    expect(out).toMatch(/<details class="details"><summary>/);
    expect(out).toContain(`<summary>${language === 'en' ? 'Details' : 'Ayrıntılar'}</summary>`);
    const folded = out.slice(out.indexOf('<details'), out.indexOf('</details>'));
    expect(folded).toContain(html(details.scoreLine));
    const items = [...details.unknowns, ...details.risks, ...details.sellPressure, ...details.info, ...details.otherChecks];
    for (const item of items) {
      expect(folded).toContain(html(item.text));
      expect(folded).toContain(html(item.trace));
    }
    expect(folded).toContain(html(details.sectionHeadings.risks));
    expect(folded).toContain(html(details.dataTime));
  });

  it.each(LANGUAGES)('ends the card with the CoinGecko attribution and the disclaimer (%s)', (language) => {
    const report = pro.reports[language];
    const out = render(pro, language);
    const foot = out.slice(out.indexOf('</details>'));
    expect(foot).toContain('<a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">Data provided by CoinGecko</a>');
    expect(foot).toContain(html(report.disclaimer));
  });

  it.each(LANGUAGES)('shows limited mode in the summary and the details, only when the check ran keyless (%s)', (language) => {
    const report = limited.reports[language];
    expect(report.summary.limitedMode).not.toBeNull();
    const out = render(limited, language);
    expect(out).toContain(html(report.summary.limitedMode ?? ''));
    expect(out).toContain(html(report.details.limitedMode ?? ''));
    expect(render(pro, language)).not.toContain('callout-limited');
  });

  it('marks the band and shows the score in the dial', () => {
    expect(pro.band).toBe('critical');
    const out = render(pro, 'en');
    expect(out).toContain('class="report band-critical"');
    expect(out).toContain(`<span class="dial-value">${pro.score}</span>`);
  });

  it('shows an unrated token with a question mark, never a made-up score', () => {
    const unrated: TokenCheck = { ...pro, score: null, band: null };
    const out = render(unrated, 'en');
    expect(out).toContain('class="report band-unknown"');
    expect(out).toContain('<span class="dial-value">?</span>');
  });
});
