import { API_ERROR_CODES, type ReportLanguage } from '@token-guard/core/browser';
import { describe, expect, it } from 'vitest';
import {
  LANGUAGE_STORAGE_KEY,
  UI_LANGUAGES,
  UI_TEXT,
  preferredLanguage,
  rememberLanguage,
  type CheckFailure,
} from '../src/i18n';

const FAILURES: readonly CheckFailure[] = [...API_ERROR_CODES, 'unreachable', 'empty'];

function everyString(language: ReportLanguage): string[] {
  const text = UI_TEXT[language];
  return [
    text.tagline,
    text.intro,
    text.languageLabel,
    text.addressLabel,
    text.addressPlaceholder,
    text.checkButton,
    text.examplesLabel,
    text.nightNote,
    text.limitedModeBanner,
    text.labelTitle,
    text.exampleStrip('5 Dec 2026, 13:33 UTC'),
    text.checkedAt('5 Dec 2026, 13:33 UTC'),
    text.copyAddress,
    text.copyLink,
    text.copiedButton,
    ...Object.values(text.copied),
    text.copyFailed,
    text.riskUnknown,
    text.scoreLabel,
    text.rowsHint,
    text.otherSignals,
    text.legendLabel,
    ...Object.values(text.marks),
    ...Object.values(text.meaning),
    text.checksHeading,
    text.checksIntro,
    text.sellingName,
    text.sellingMeaning,
    text.loadingLine,
    text.slowLine,
    text.rateLimited,
    text.retryIn(1),
    text.retryIn(30),
    text.checkAgain,
    text.tryAgain,
    ...FAILURES.flatMap((failure) => [text.failure(failure, null), text.failure(failure, 30)]),
    text.scanInstead,
    text.scanHeading,
    text.scanIntro,
    text.walletLabel,
    text.walletPlaceholder,
    text.scanButton,
    text.orConnect,
    text.connectButton,
    text.walletsLoading,
    text.walletsLabel,
    text.noWallets,
    text.connecting('Phantom'),
    text.connectedAs('Phantom', '3sNB…ypn6'),
    text.disconnect,
    text.connectFailed,
    text.closeWallets,
    text.stripTitle,
    text.readingWallet,
    text.progress(12, 25),
    text.stripHint,
    text.scanStarted(1),
    text.scanStarted(25),
    text.scanDone(25, 25),
    text.skippedNote(40, 25, 15, 'by_value'),
    text.skippedNote(40, 25, 15, 'unranked'),
    text.emptyWallet,
    text.interrupted,
    text.scanAgain,
    text.scanLimited,
    text.tokenColumn,
    text.riskColumn,
    text.rowWaiting,
    ...Object.values(text.rowFailure),
    text.checkInstead,
    text.scanRateLimited,
    ...FAILURES.flatMap((failure) => [text.scanFailure(failure, null), text.scanFailure(failure, 30)]),
  ];
}

describe('web page wording', () => {
  it('offers English first, as the default, and Turkish', () => {
    expect(UI_LANGUAGES).toEqual(['en', 'tr']);
  });

  it.each(UI_LANGUAGES)('words every way a check can fail (%s)', (language) => {
    for (const failure of FAILURES) expect(UI_TEXT[language].failure(failure, null)).toMatch(/\S/);
  });

  it('never calls a token safe', () => {
    for (const line of everyString('en')) expect(line).not.toMatch(/\bsafe\b/i);
    // "güvenlik" (security) is fine; "güvenli" (safe) is not.
    for (const line of everyString('tr')) expect(line).not.toMatch(/güvenli(?!k)/i);
  });

  it('names limited mode the way the report does', () => {
    expect(UI_TEXT.en.limitedModeBanner).toMatch(/^Limited mode:/);
    expect(UI_TEXT.tr.limitedModeBanner).toMatch(/^Sınırlı mod:/);
    expect(UI_TEXT.en.slowLine).toMatch(/^Limited mode:/);
    expect(UI_TEXT.tr.slowLine).toMatch(/^Sınırlı mod:/);
  });

  it('never attaches a suffix to a number in Turkish', () => {
    for (const line of everyString('tr')) expect(line).not.toMatch(/\d['’]/);
  });

  it('never shows a check mark: no risk found is a dash', () => {
    for (const language of UI_LANGUAGES) for (const line of everyString(language)) expect(line).not.toContain('✓');
  });

  it('names the label and dates the example in the words the user chose', () => {
    expect(UI_TEXT.en.labelTitle).toBe('Token Facts');
    expect(UI_TEXT.tr.labelTitle).toBe('Token Künyesi');
    expect(UI_TEXT.en.exampleStrip('5 Dec 2026, 13:33 UTC')).toBe('Example, recorded 5 Dec 2026, 13:33 UTC');
    expect(UI_TEXT.tr.exampleStrip('5 Ara 2026 13:33 UTC')).toBe("Örnek, 5 Ara 2026 13:33 UTC'de kaydedildi");
    expect(UI_TEXT.en.checkedAt('5 Dec 2026, 13:33 UTC')).toBe('Checked 5 Dec 2026, 13:33 UTC');
    expect(UI_TEXT.tr.checkedAt('5 Ara 2026 13:33 UTC')).toBe('Kontrol zamanı: 5 Ara 2026 13:33 UTC');
  });

  it('counts down in whole seconds, with the right English plural', () => {
    expect(UI_TEXT.en.retryIn(1)).toBe('Try again in 1 second.');
    expect(UI_TEXT.en.retryIn(30)).toBe('Try again in 30 seconds.');
    expect(UI_TEXT.tr.retryIn(30)).toBe('30 saniye sonra tekrar dene.');
  });

  it("explains exit liquidity with the report's own short definition", () => {
    expect(UI_TEXT.en.meaning.exitLiquidity).toBe(
      'The most money you could take out of the pools by selling the token.',
    );
    expect(UI_TEXT.tr.meaning.exitLiquidity).toBe("Token'ı satarsan havuzlardan çekebileceğin en fazla para.");
  });

  it('says how long to wait when the API says so', () => {
    expect(UI_TEXT.en.failure('rate_limited', 30)).toContain('30 seconds');
    expect(UI_TEXT.tr.failure('rate_limited', 30)).toContain('30 saniye');
  });

  it('asks for an address when the box is empty', () => {
    expect(UI_TEXT.en.failure('empty', null)).toBe('Paste a token address first.');
    expect(UI_TEXT.tr.failure('empty', null)).toBe('Önce bir token adresi yapıştır.');
  });

  it.each(UI_LANGUAGES)('says what to do next after a failure the reader can act on (%s)', (language) => {
    const text = UI_TEXT[language];
    const nextStep = language === 'en' ? /try again/i : /tekrar dene/i;
    for (const failure of ['unreachable', 'internal_error', 'not_found', 'bad_request'] as const) {
      expect(text.failure(failure, null)).toMatch(nextStep);
    }
    expect(text.copyFailed).toMatch(language === 'en' ? /copy it yourself:$/ : /kendin kopyala:$/);
  });

  it('ends the address placeholder with an ellipsis, in the words of the not-a-token message', () => {
    expect(UI_TEXT.en.addressPlaceholder).toBe("Paste the token's mint address…");
    expect(UI_TEXT.tr.addressPlaceholder).toBe("Token'ın mint adresini yapıştır…");
  });

  it('names in words the four characters a Solana address never has: I and l look alike in this font', () => {
    expect(UI_TEXT.en.failure('invalid_address', null)).toBe(
      'This does not look like a Solana token address. One has 32 to 44 letters and digits, and no zero, capital O, capital I or small L.',
    );
    expect(UI_TEXT.tr.failure('invalid_address', null)).toBe(
      'Bu bir Solana token adresine benzemiyor. Adres 32-44 harf ve rakamdan oluşur; içinde sıfır, büyük O, büyük I ve küçük L olmaz.',
    );
  });

  it('offers to scan a wallet address pasted as a token, in the words the user chose', () => {
    expect(UI_TEXT.en.scanInstead).toBe('This looks like a wallet. Scan it instead?');
    expect(UI_TEXT.tr.scanInstead).toBe('Bu bir cüzdana benziyor. Cüzdan olarak taransın mı?');
    expect(UI_TEXT.en.checkInstead).toBe('This is a token. Check it instead?');
  });

  it('counts a scan as "12 / 25 checked"', () => {
    expect(UI_TEXT.en.progress(12, 25)).toBe('12 / 25 checked');
    expect(UI_TEXT.tr.progress(12, 25)).toBe('12 / 25 kontrol edildi');
  });

  it.each(UI_LANGUAGES)('words every way a scan can fail, for a wallet address (%s)', (language) => {
    const text = UI_TEXT[language];
    for (const failure of FAILURES) expect(text.scanFailure(failure, null)).toMatch(/\S/);
    expect(text.scanFailure('empty', null)).toMatch(language === 'en' ? /wallet address/ : /cüzdan adresi/);
    expect(text.scanFailure('rate_limited', 42)).toContain('42');
    expect(text.scanRateLimited).toMatch(language === 'en' ? /One wallet scan a minute/ : /Dakikada bir cüzdan/);
  });

  it('says connecting a wallet asks for no signature', () => {
    expect(UI_TEXT.en.scanIntro).toContain('never asks you to sign anything');
    expect(UI_TEXT.tr.scanIntro).toContain('hiçbir şey imzalamanı istemez');
  });

  it('says when an address is not a token, and what to paste instead', () => {
    expect(UI_TEXT.en.failure('not_a_token', null)).toBe(
      "This is not a token address. It may be a wallet or program address; paste the token's mint address.",
    );
    expect(UI_TEXT.tr.failure('not_a_token', null)).toBe(
      "Bu bir token adresi değil. Bir cüzdan ya da program adresi olabilir; token'ın mint adresini yapıştır.",
    );
  });
});

describe('the language a visit starts in', () => {
  const storageWith = (value: string | null): Pick<Storage, 'getItem'> => ({
    getItem: (key) => (key === LANGUAGE_STORAGE_KEY ? value : null),
  });
  const blocked: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: () => {
      throw new Error('SecurityError: storage is blocked');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };

  it("keeps the reader's saved choice over the browser's language", () => {
    expect(preferredLanguage(storageWith('en'), 'tr-TR')).toBe('en');
    expect(preferredLanguage(storageWith('tr'), 'en-US')).toBe('tr');
  });

  it('starts in Turkish for a browser set to Turkish, and in English for any other language', () => {
    for (const browser of ['tr', 'tr-TR', 'TR-tr']) expect(preferredLanguage(null, browser), browser).toBe('tr');
    for (const browser of ['en-US', 'de-DE', 'az-AZ', '', undefined]) {
      expect(preferredLanguage(storageWith(null), browser), String(browser)).toBe('en');
    }
  });

  it('ignores a saved value it does not know, and storage that cannot be read', () => {
    expect(preferredLanguage(storageWith('de'), 'tr-TR')).toBe('tr');
    expect(preferredLanguage(blocked, 'tr-TR')).toBe('tr');
    expect(preferredLanguage(blocked, 'en-GB')).toBe('en');
  });

  it("saves the reader's choice, and goes on quietly when storage cannot be written", () => {
    const saved = new Map<string, string>();
    rememberLanguage({ setItem: (key, value) => saved.set(key, value) }, 'tr');
    expect(saved.get(LANGUAGE_STORAGE_KEY)).toBe('tr');
    expect(() => rememberLanguage(blocked, 'en')).not.toThrow();
    expect(() => rememberLanguage(null, 'en')).not.toThrow();
  });
});
