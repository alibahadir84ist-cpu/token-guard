import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import indexHtml from '../index.html?raw';
import { App } from '../src/App';
import { UI_TEXT } from '../src/i18n';

describe('App', () => {
  const english = renderToString(<App />);
  const turkish = renderToString(<App initialLanguage="tr" />);

  it('starts in English, with the switch to Turkish', () => {
    expect(english).toContain('Check a Solana token before you buy it.');
    expect(english).toMatch(/<button type="button" lang="en" aria-pressed="true">EN<\/button>/);
    expect(english).toMatch(/<button type="button" lang="tr" aria-pressed="false">TR<\/button>/);
    expect(english).toContain('>Check</button>');
  });

  it('shows the page in Turkish when Turkish is chosen', () => {
    expect(turkish).toContain('Bir Solana token&#x27;ını almadan önce kontrol et.');
    expect(turkish).toMatch(/<button type="button" lang="tr" aria-pressed="true">TR<\/button>/);
    expect(turkish).toContain('>Kontrol et</button>');
  });

  it('labels the address box', () => {
    expect(english).toMatch(/<label for="[^"]+">Solana token address<\/label>/);
  });

  it('shows the CoinGecko attribution with a link', () => {
    for (const page of [english, turkish]) {
      expect(page).toContain(
        '<a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">Data provided by CoinGecko</a>',
      );
    }
  });

  it('shows the not-investment-advice disclaimer in the chosen language', () => {
    expect(english).toContain('This is a security tool, not investment advice.');
    expect(turkish).toContain('Bu bir güvenlik aracıdır, yatırım tavsiyesi değildir.');
  });

  it('shows no report before a check', () => {
    expect(english).not.toContain('class="report');
  });

  it('opts the page out of browser machine translation: it has its own TR/EN switch', () => {
    expect(indexHtml).toMatch(/<html lang="en" translate="no">/);
    expect(indexHtml).toContain('<meta name="google" content="notranslate" />');
  });

  it('warns about limited mode before any check, in the chosen language', () => {
    const keylessEnglish = renderToString(<App initialLimitedMode />);
    const keylessTurkish = renderToString(<App initialLanguage="tr" initialLimitedMode />);
    expect(keylessEnglish).toContain(`<p class="banner-limited">${UI_TEXT.en.limitedModeBanner}</p>`);
    expect(keylessTurkish).toContain(`<p class="banner-limited">${UI_TEXT.tr.limitedModeBanner}</p>`);
    expect(english).not.toContain('banner-limited');
    expect(turkish).not.toContain('banner-limited');
  });
});
