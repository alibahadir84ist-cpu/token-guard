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
    text.checking,
    text.checkingHint(true),
    text.checkingHint(false),
    text.limitedModeBanner,
    text.resultLabel,
    ...FAILURES.flatMap((failure) => [text.failure(failure, null), text.failure(failure, 30)]),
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
  });

  it('says how long to wait when the API says so', () => {
    expect(UI_TEXT.en.failure('rate_limited', 30)).toContain('30 seconds');
    expect(UI_TEXT.tr.failure('rate_limited', 30)).toContain('30 saniye');
  });

  it('asks for an address when the box is empty', () => {
    expect(UI_TEXT.en.failure('empty', null)).toBe('Paste a token address first.');
    expect(UI_TEXT.tr.failure('empty', null)).toBe('Önce bir token adresi yapıştır.');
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
