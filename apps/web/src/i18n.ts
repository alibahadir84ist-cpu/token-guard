/**
 * Wording of the web page around the report: the form, status lines and errors (EN default, TR).
 * The report's own wording comes from the API and lives in core's report/glossary.ts. Turkish
 * speaks to the reader as "sen"; no text calls a token "safe".
 */
import type { ApiErrorCode, ReportLanguage } from '@token-guard/core/browser';

/**
 * Why a check gave no report: an API error code, no answer from the API at all, or an empty address
 * box (caught before any request).
 */
export type CheckFailure = ApiErrorCode | 'unreachable' | 'empty';

/** The order of the language switch: English first, it is the default. */
export const UI_LANGUAGES: readonly ReportLanguage[] = ['en', 'tr'];

/** Where the reader's choice of language is kept between visits. */
export const LANGUAGE_STORAGE_KEY = 'token-guard.language';

function isUiLanguage(value: unknown): value is ReportLanguage {
  return typeof value === 'string' && (UI_LANGUAGES as readonly string[]).includes(value);
}

/**
 * The language a visit starts in: the reader's saved choice; otherwise Turkish when the browser's
 * language starts with "tr", English for anything else. Storage that cannot be read (private mode,
 * blocked storage) counts as no saved choice.
 */
export function preferredLanguage(
  storage: Pick<Storage, 'getItem'> | null,
  browserLanguage: string | undefined,
): ReportLanguage {
  try {
    const saved = storage?.getItem(LANGUAGE_STORAGE_KEY);
    if (isUiLanguage(saved)) return saved;
  } catch {
    // Storage blocked: fall back to the browser's language.
  }
  return browserLanguage?.toLowerCase().startsWith('tr') ? 'tr' : 'en';
}

/** Saves the reader's choice; storage that cannot be written only means the choice is not kept. */
export function rememberLanguage(storage: Pick<Storage, 'setItem'> | null, language: ReportLanguage): void {
  try {
    storage?.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Storage blocked or full: the page works the same, the choice is just not kept.
  }
}

/** The page's localStorage, or null where even touching it throws (some privacy settings do). */
export function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export interface UiText {
  tagline: string;
  intro: string;
  languageLabel: string;
  addressLabel: string;
  addressPlaceholder: string;
  checkButton: string;
  checking: string;
  checkingHint: (limitedMode: boolean) => string;
  limitedModeBanner: string;
  resultLabel: string;
  failure: (failure: CheckFailure, retryAfterSeconds: number | null) => string;
}

const EN: UiText = {
  tagline: 'Check a Solana token before you buy it.',
  intro: 'Paste a token address to get a risk score from 0 to 100 with the reasons behind it, in plain words.',
  languageLabel: 'Language',
  addressLabel: 'Solana token address',
  addressPlaceholder: 'Paste the token address (mint)',
  checkButton: 'Check',
  checking: 'Checking the token…',
  checkingHint: (limitedMode) =>
    limitedMode
      ? 'Limited mode is slow: this can take a few minutes.'
      : 'Reading its pools, holders and trades. This can take up to a minute.',
  limitedModeBanner:
    'Limited mode: this server has no CoinGecko API key, so some data cannot be fetched and checks are slow.',
  resultLabel: 'Report',
  failure: (failure, retryAfterSeconds) => {
    switch (failure) {
      case 'empty':
        return 'Paste a token address first.';
      case 'invalid_address':
        return 'This does not look like a Solana token address (32 to 44 letters and digits).';
      case 'not_a_token':
        return "This is not a token address. It may be a wallet or program address; paste the token's mint address.";
      case 'rate_limited':
        return retryAfterSeconds === null
          ? 'Too many checks in a short time. Try again in a minute.'
          : `Too many checks in a short time. Try again in ${retryAfterSeconds} seconds.`;
      case 'internal_error':
        return 'The check failed on the server. Try again in a moment.';
      case 'unreachable':
        return 'Could not reach the Token Guard server.';
      case 'not_found':
      case 'bad_request':
        return 'The server could not read this request.';
    }
  },
};

const TR: UiText = {
  tagline: "Bir Solana token'ını almadan önce kontrol et.",
  intro: "Token adresini yapıştır; 0-100 arası risk skorunu ve nedenlerini sade bir dille gör.",
  languageLabel: 'Dil',
  addressLabel: 'Solana token adresi',
  addressPlaceholder: 'Token adresini (mint) yapıştır',
  checkButton: 'Kontrol et',
  checking: 'Token kontrol ediliyor…',
  checkingHint: (limitedMode) =>
    limitedMode
      ? 'Sınırlı mod yavaştır: bu birkaç dakika sürebilir.'
      : "Token'ın havuzları, sahipleri ve işlemleri okunuyor. Bu bir dakika kadar sürebilir.",
  limitedModeBanner:
    'Sınırlı mod: bu sunucuda CoinGecko API anahtarı yok; bazı veriler alınamaz ve kontroller yavaştır.',
  resultLabel: 'Rapor',
  failure: (failure, retryAfterSeconds) => {
    switch (failure) {
      case 'empty':
        return 'Önce bir token adresi yapıştır.';
      case 'invalid_address':
        return 'Bu bir Solana token adresine benzemiyor (32-44 harf ve rakam).';
      case 'not_a_token':
        return "Bu bir token adresi değil. Bir cüzdan ya da program adresi olabilir; token'ın mint adresini yapıştır.";
      case 'rate_limited':
        return retryAfterSeconds === null
          ? 'Kısa sürede çok fazla kontrol yapıldı. Bir dakika sonra tekrar dene.'
          : `Kısa sürede çok fazla kontrol yapıldı. ${retryAfterSeconds} saniye sonra tekrar dene.`;
      case 'internal_error':
        return 'Kontrol sunucuda başarısız oldu. Biraz sonra tekrar dene.';
      case 'unreachable':
        return 'Token Guard sunucusuna ulaşılamadı.';
      case 'not_found':
      case 'bad_request':
        return 'Sunucu bu isteği okuyamadı.';
    }
  },
};

export const UI_TEXT: Readonly<Record<ReportLanguage, UiText>> = { en: EN, tr: TR };
