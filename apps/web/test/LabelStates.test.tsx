import { REPORT_TEXT, type ReportLanguage } from '@token-guard/core/browser';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MAIN_ROWS } from '../src/facts';
import { UI_TEXT, type CheckFailure } from '../src/i18n';
import { LoadingLabel, NoticeLabel } from '../src/LabelStates';

const LANGUAGES: readonly ReportLanguage[] = ['en', 'tr'];

const html = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#x27;');

const strip = (markup: string) => markup.replaceAll('<!-- -->', '');

/** NIGHT's mint: any valid address does; the frames show it short. */
const ADDRESS = '7iEqGxiLxvZMBGRh2eUh65J72MTiSDZqwtdgBCJLeA22';

function notice(failure: CheckFailure, retryAfterSeconds: number | null = null, language: ReportLanguage = 'en') {
  const retryAt = retryAfterSeconds === null ? null : Date.now() + retryAfterSeconds * 1000;
  return strip(
    renderToString(
      <NoticeLabel
        language={language}
        failure={failure}
        retryAfterSeconds={retryAfterSeconds}
        retryAt={retryAt}
        noticeId="notice"
        address={ADDRESS}
        onRetry={() => {}}
      />,
    ),
  );
}

describe('LoadingLabel', () => {
  it.each(LANGUAGES)('shows the row names with bars and one static line, hidden from screen readers (%s)', (language) => {
    const out = strip(renderToString(<LoadingLabel language={language} limitedMode={false} address={ADDRESS} />));
    expect(out).toMatch(/^<div class="label label-loading" aria-hidden="true"/);
    const names = REPORT_TEXT[language].factName;
    const positions = MAIN_ROWS.map((rule) => out.indexOf(`<span class="fact-name">${html(names[rule])}</span>`));
    expect(positions.every((position) => position > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(out).toContain(`<p class="loading-line">${html(UI_TEXT[language].loadingLine)}</p>`);
    expect(out).not.toContain(html(UI_TEXT[language].slowLine));
  });

  it('shows the address being checked, short, before the answer comes', () => {
    const out = strip(renderToString(<LoadingLabel language="en" limitedMode={false} address={ADDRESS} />));
    expect(out).toContain('<p class="label-address"><span class="address">7iEq…eA22</span></p>');
  });

  it('adds the slow line in limited mode', () => {
    const out = strip(renderToString(<LoadingLabel language="en" limitedMode address={ADDRESS} />));
    expect(out).toContain('<p class="loading-line">Limited mode: this takes about 45 seconds.</p>');
  });
});

describe('NoticeLabel', () => {
  it('says an address is not a token in a notice the address box can point to, in ink only', () => {
    const out = notice('not_a_token');
    expect(out).toContain(`<p id="notice" class="notice" role="alert">${html(UI_TEXT.en.failure('not_a_token', null))}</p>`);
    expect(out).not.toContain('<button');
  });

  it('names the address the check was for, short, with the whole address on hover', () => {
    expect(notice('not_a_token')).toContain(`<span class="address" title="${ADDRESS}">7iEq…eA22</span>`);
  });

  it.each(['internal_error', 'unreachable'] as const)('offers to try again after %s', (failure) => {
    const out = notice(failure);
    expect(out).toContain(html(UI_TEXT.en.failure(failure, null)));
    expect(out).toContain('<button type="button" class="button">Try again</button>');
  });

  it.each(['not_found', 'bad_request'] as const)('only explains %s: trying again would not help', (failure) => {
    const out = notice(failure);
    expect(out).toContain('The server could not read this request.');
    expect(out).not.toContain('<button');
  });

  it('counts down after a 429 with a wait, and screen readers hear the wait once', () => {
    const out = notice('rate_limited', 30);
    expect(out).toContain(
      '<p id="notice" class="notice" role="alert">Too many checks in a short time.<span class="sr-only"> Try again in 30 seconds.</span></p>',
    );
    expect(out).toContain('<p class="countdown" aria-hidden="true">Try again in 30 seconds.</p>');
    expect(out).not.toContain('<button');
  });

  it('offers to check again at once after a 429 without a wait', () => {
    const out = notice('rate_limited', null);
    expect(out).toContain('Too many checks in a short time. Try again in a minute.');
    expect(out).toContain('<button type="button" class="button">Check again</button>');
  });

  it('offers to scan a wallet address that was checked as a token, after the not-a-token message', () => {
    const out = strip(
      renderToString(
        <NoticeLabel
          language="en"
          failure="not_a_token"
          retryAfterSeconds={null}
          retryAt={null}
          noticeId="notice"
          address={ADDRESS}
          onRetry={() => {}}
          action={{ label: UI_TEXT.en.scanInstead, onClick: () => {} }}
        />,
      ),
    );
    const message = `<p id="notice" class="notice" role="alert">${html(UI_TEXT.en.failure('not_a_token', null))}</p>`;
    expect(out).toContain(
      `${message}<button type="button" class="button notice-action">This looks like a wallet. Scan it instead?</button>`,
    );
  });

  describe('for a wallet scan', () => {
    const scanNotice = (failure: CheckFailure, retryAfterSeconds: number | null = null, language: ReportLanguage = 'en') =>
      strip(
        renderToString(
          <NoticeLabel
            kind="scan"
            language={language}
            failure={failure}
            retryAfterSeconds={retryAfterSeconds}
            retryAt={retryAfterSeconds === null ? null : Date.now() + retryAfterSeconds * 1000}
            noticeId="notice"
            address={ADDRESS}
            onRetry={() => {}}
            action={failure === 'not_a_wallet' ? { label: UI_TEXT[language].checkInstead, onClick: () => {} } : null}
          />,
        ),
      );

    it.each(LANGUAGES)('is headed as the wallet strip (%s)', (language) => {
      const out = scanNotice('wallet_unreadable', null, language);
      expect(out).toContain(`aria-label="${UI_TEXT[language].stripTitle}"`);
      expect(out).toContain(`<p class="label-title" aria-hidden="true">${UI_TEXT[language].stripTitle}</p>`);
    });

    it('counts down to the next scan after a 429, then offers to scan again', () => {
      expect(scanNotice('rate_limited', 60)).toContain(
        '<p id="notice" class="notice" role="alert">One wallet scan a minute.<span class="sr-only"> Try again in 60 seconds.</span></p>',
      );
      expect(scanNotice('rate_limited', null)).toContain('<button type="button" class="button">Scan again</button>');
    });

    it('offers to try again when Solana could not give the wallet, and to check a token instead', () => {
      expect(scanNotice('wallet_unreadable')).toContain('<button type="button" class="button">Try again</button>');
      const token = scanNotice('not_a_wallet');
      expect(token).toContain(html(UI_TEXT.en.failure('not_a_wallet', null)));
      expect(token).toContain('<button type="button" class="button notice-action">This is a token. Check it instead?</button>');
    });

    it('words an invalid address for a wallet', () => {
      expect(scanNotice('invalid_address')).toContain('This does not look like a Solana address.');
    });
  });

  it('words the countdown in Turkish', () => {
    const out = notice('rate_limited', 30, 'tr');
    expect(out).toContain('Kısa sürede çok fazla kontrol yapıldı.');
    expect(out).toContain('<p class="countdown" aria-hidden="true">30 saniye sonra tekrar dene.</p>');
  });
});
