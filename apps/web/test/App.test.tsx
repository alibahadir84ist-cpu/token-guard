import { REPORT_TEXT } from '@token-guard/core/browser';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import indexHtml from '../index.html?raw';
import { App } from '../src/App';
import { UI_TEXT } from '../src/i18n';

const NIGHT = '7iEqGxiLxvZMBGRh2eUh65J72MTiSDZqwtdgBCJLeA22';
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';

/** The markup without the comments React puts between neighbouring text parts. */
const render = (element: ReactElement) => renderToString(element).replaceAll('<!-- -->', '');

describe('App', () => {
  const english = render(<App />);
  const turkish = render(<App initialLanguage="tr" />);

  it('starts in English, with the switch to Turkish', () => {
    expect(english).toContain('Check a Solana token before you buy it.');
    expect(english).toMatch(/<button type="button" lang="en" aria-pressed="true">EN<\/button>/);
    expect(english).toMatch(/<button type="button" lang="tr" aria-pressed="false">TR<\/button>/);
    expect(english).toContain('<button type="submit">Check token</button>');
  });

  it('shows the page in Turkish when Turkish is chosen', () => {
    expect(turkish).toContain('Bir Solana token&#x27;ını almadan önce kontrol et.');
    expect(turkish).toMatch(/<button type="button" lang="tr" aria-pressed="true">TR<\/button>/);
    expect(turkish).toContain('<button type="submit">Token&#x27;ı kontrol et</button>');
  });

  it('labels the address box', () => {
    expect(english).toMatch(/<label for="[^"]+">Solana token address<\/label>/);
  });

  it('shows the recorded NIGHT label on a first visit, marked as an example', () => {
    expect(english).toContain('<p class="label-strip">Example, recorded 8 Dec 2026, 09:25 UTC</p>');
    expect(english).toContain('<p class="label-token">Midnight (NIGHT)</p>');
    expect(turkish).toContain('<p class="label-strip">Örnek, 8 Ara 2026 09:25 UTC&#x27;de kaydedildi</p>');
    expect(english).not.toContain('label-loading');
  });

  it('shows an example where every rule had data: pulled liquidity after trading stopped, extensions from Solana RPC', () => {
    expect(english).toContain('<div class="under-label" lang="en"><p>Share of the check that could be run: 100%.</p></div>');
    expect(english).not.toContain('class="label-note"');
    expect(english).toContain('<dd>Solana RPC (mint account) (mintAuthority)</dd>');
    expect(english).toContain('<dd>Solana RPC (mint account) (extensions)</dd>');
    // The pull is remembered once the pools stop trading: what is left, and no trades.
    expect(english).toContain('<span class="fact-value">less than $1 left, no trades in 24 hours</span>');
    expect(turkish).toContain('<span class="fact-value">kalan: 1 dolardan az, 24 saatte işlem yok</span>');
    expect(english).toContain('Score at least 80: liquidity pulled.');
    // No trade is a known value, never "unknown".
    expect(english).toContain('<span class="fact-value">no trades in the last 24 hours</span>');
    expect(turkish).toContain('<span class="fact-value">son 24 saatte işlem yok</span>');
    expect(english).toContain('<span class="fact-value">none</span>');
    expect(english).not.toContain('<span class="fact-value">unknown</span>');
  });

  it('offers three tokens to try, with the dated fact under NIGHT', () => {
    for (const name of ['Bonk', 'Jupiter', 'NIGHT']) expect(english).toContain(`>${name}</button>`);
    const noteId = /<p id="([^"]+)" class="examples-note">NIGHT&#x27;s liquidity was pulled on 5 Dec 2026\.<\/p>/.exec(
      english,
    )?.[1];
    expect(noteId).toBeDefined();
    expect(english).toContain(`aria-describedby="${noteId}">NIGHT</button>`);
    expect(turkish).toContain('NIGHT&#x27;ın likiditesi 5 Ara 2026 tarihinde çekildi.');
  });

  it('names what it checks by the same names as the label rows', () => {
    for (const language of ['en', 'tr'] as const) {
      const page = language === 'en' ? english : turkish;
      const names = REPORT_TEXT[language].factName;
      const checks = page.slice(page.indexOf('<section class="checks"'));
      for (const rule of ['exitLiquidity', 'holderConcentration', 'poolAge'] as const) {
        expect(checks).toContain(`<dt>${names[rule]}</dt>`);
        expect(page).toContain(`<span class="fact-name">${names[rule]}</span>`);
      }
      // The authorities' plain names carry the technical term, as an open row does.
      for (const [rule, term] of [
        ['mintAuthority', 'mint authority'],
        ['freezeAuthority', 'freeze authority'],
      ] as const) {
        expect(checks).toContain(`<dt>${names[rule]}<span> (<span lang="en">${term}</span>)</span></dt>`);
        expect(page).toContain(
          `<span class="fact-name">${names[rule]}<span class="fact-term"> (<span lang="en">${term}</span>)</span></span>`,
        );
      }
      expect(checks).toContain(`<dt>${UI_TEXT[language].sellingName}</dt>`);
    }
  });

  it('shows the CoinGecko attribution with a link, and the disclaimer, in the chosen language', () => {
    for (const page of [english, turkish]) {
      expect(page).toContain(
        '<a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">Data provided by CoinGecko</a>',
      );
    }
    expect(english).toContain('This is a security tool, not investment advice.');
    expect(turkish).toContain('Bu bir güvenlik aracıdır, yatırım tavsiyesi değildir.');
  });

  it('checks the address in ?t= at once: the loading frame instead of the example', () => {
    for (const address of [NIGHT, BONK, JUP]) {
      const page = render(<App initialSearch={`?t=${address}`} />);
      expect(page).toContain(`value="${address}"`);
      expect(page).toContain('<div class="label label-loading" aria-hidden="true"');
      expect(page).toContain('<p class="sr-only" role="status">Reading pools… holders… authorities…</p>');
      expect(page).not.toContain('label-strip');
      // No label on the page: its foot carries the attribution and the disclaimer.
      expect(page).toContain('<footer class="page-foot">');
      expect(page).toContain('Data provided by CoinGecko');
    }
  });

  it('puts an address from ?t= that is not valid in the box, with the field error, and keeps the example', () => {
    const page = render(<App initialSearch="?t=not-an-address" />);
    expect(page).toContain('value="not-an-address"');
    // An alert: Enter in the box keeps the focus there, so only the alert is read out.
    const errorId = /<p id="([^"]+)" class="field-error" role="alert">/.exec(page)?.[1];
    expect(errorId).toBeDefined();
    expect(page).toContain(`aria-invalid="true" aria-describedby="${errorId}"`);
    expect(page).toContain(UI_TEXT.en.failure('invalid_address', null));
    expect(page).toContain('label-strip');
  });

  it('marks the box valid and shows no field error on a first visit', () => {
    expect(english).toContain('aria-invalid="false"');
    expect(english).not.toContain('field-error');
  });

  it('always credits CoinGecko at the page foot; the disclaimer there only while no label is shown', () => {
    const attribution =
      '<a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">Data provided by CoinGecko</a>';
    for (const [page, disclaimer] of [
      [english, 'This is a security tool, not investment advice.'],
      [turkish, 'Bu bir güvenlik aracıdır, yatırım tavsiyesi değildir.'],
    ] as const) {
      // The example label carries both lines under its data, and the page foot credits CoinGecko again.
      const foot = page.slice(page.indexOf('<footer class="page-foot">'));
      expect(foot).toContain(attribution);
      expect(foot).not.toContain(disclaimer);
      expect(page.slice(0, page.indexOf('<footer class="page-foot">'))).toContain(attribution);
    }
  });

  it('opts the page out of browser machine translation and dark mode: it has its own switch and palette', () => {
    expect(indexHtml).toMatch(/<html lang="en" translate="no">/);
    expect(indexHtml).toContain('<meta name="google" content="notranslate" />');
    expect(indexHtml).toContain('<meta name="color-scheme" content="light" />');
  });

  it('warns about limited mode before any check, in the chosen language', () => {
    const keylessEnglish = render(<App initialLimitedMode />);
    const keylessTurkish = render(<App initialLanguage="tr" initialLimitedMode />);
    expect(keylessEnglish).toContain(`<p class="banner-limited">${UI_TEXT.en.limitedModeBanner}</p>`);
    expect(keylessTurkish).toContain(`<p class="banner-limited">${UI_TEXT.tr.limitedModeBanner}</p>`);
    expect(english).not.toContain('banner-limited');
    expect(turkish).not.toContain('banner-limited');
  });

  it('offers a wallet scan two ways: a pasted address, or a connected wallet', () => {
    const scan = english.slice(english.indexOf('<section class="scan"'), english.indexOf('<section class="checks"'));
    expect(scan).toMatch(/<h2 id="[^"]+">Scan a wallet<\/h2>/);
    expect(scan).toMatch(/<label for="[^"]+">Solana wallet address<\/label>/);
    expect(scan).toContain('placeholder="Paste a wallet address…"');
    expect(scan).toContain('<button type="submit">Scan wallet</button>');
    expect(scan).toContain(
      '<button type="button" class="button button-secondary" aria-expanded="false">Connect wallet</button>',
    );
    // The wallet list (and its code) loads only after "Connect wallet" is pressed.
    expect(scan).not.toContain('class="wallets');
    const turkishScan = turkish.slice(turkish.indexOf('<section class="scan"'));
    expect(turkishScan).toContain('<button type="submit">Cüzdanı tara</button>');
    expect(turkishScan).toContain('aria-expanded="false">Cüzdan bağla</button>');
  });

  it('puts the wallet scan after the token check, before what we check', () => {
    expect(english.indexOf('class="check-form"')).toBeLessThan(english.indexOf('<section class="scan"'));
    expect(english.indexOf('<section class="scan"')).toBeLessThan(english.indexOf('<section class="checks"'));
  });

  it('adds the slow line to the loading frame in limited mode', () => {
    const page = render(<App initialSearch={`?t=${NIGHT}`} initialLimitedMode />);
    expect(page).toContain(
      '<p class="sr-only" role="status">Reading pools… holders… authorities… Limited mode: this takes about 45 seconds.</p>',
    );
  });
});
