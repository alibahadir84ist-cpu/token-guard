/**
 * Wording of the web page around the report: the form, the label's frame, status lines and errors
 * (EN default, TR). The report's own wording (row names, values, statements, sources) comes from
 * the API and lives in core's report/glossary.ts. Turkish speaks to the reader as "sen"; no text
 * calls a token "safe".
 */
import {
  EXIT_LIQUIDITY_TEXT,
  type ApiErrorCode,
  type FactMark,
  type ReportLanguage,
  type RuleId,
} from '@token-guard/core/browser';
import { capitalize } from './facts';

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
  /** Before the example chips. */
  examplesLabel: string;
  /** The dated fact under the NIGHT chip. */
  nightNote: string;
  limitedModeBanner: string;
  /** The label's heading. */
  labelTitle: string;
  /** Across the top of the example label: it is a recording, not a live check. */
  exampleStrip: (time: string) => string;
  /** The label's last lines: when the data was read. */
  checkedAt: (time: string) => string;
  copyAddress: string;
  copyLink: string;
  /** On the copy button for a moment after it worked. */
  copiedButton: string;
  /** Read out after a copy worked. */
  copied: Readonly<Record<'address' | 'link', string>>;
  /** Shown when the browser refuses to copy, above the text to copy by hand. */
  copyFailed: string;
  /** The verdict when the token could not be rated: no band, no score. */
  riskUnknown: string;
  /** Read out before "80/100" in the verdict. */
  scoreLabel: string;
  rowsHint: string;
  otherSignals: string;
  legendLabel: string;
  /** Each row mark in words: the legend, and what a screen reader says for the mark. */
  marks: Readonly<Record<FactMark, string>>;
  /** What each row means, in one or two plain sentences: the first line of an opened row. */
  meaning: Readonly<Record<RuleId, string>>;
  checksHeading: string;
  checksIntro: string;
  /** "What we check" names both sell rows once. */
  sellingName: string;
  sellingMeaning: string;
  /** The one line while a check runs. */
  loadingLine: string;
  /** Added under it in limited mode. */
  slowLine: string;
  rateLimited: string;
  retryIn: (seconds: number) => string;
  checkAgain: string;
  tryAgain: string;
  failure: (failure: CheckFailure, retryAfterSeconds: number | null) => string;
}

const sentence = (text: string, language: ReportLanguage) => `${capitalize(text, language)}.`;

const EN: UiText = {
  tagline: 'Check a Solana token before you buy it.',
  intro: 'Paste its address. You get a risk score from 0 to 100 and the facts behind it, each with where it comes from.',
  languageLabel: 'Language',
  addressLabel: 'Solana token address',
  addressPlaceholder: "Paste the token's mint address…",
  checkButton: 'Check token',
  examplesLabel: 'Or try one:',
  nightNote: "NIGHT's liquidity was pulled on 5 Dec 2026.",
  limitedModeBanner:
    'Limited mode: this server has no CoinGecko API key, so some data cannot be fetched and each check takes about 45 seconds.',
  labelTitle: 'Token Facts',
  exampleStrip: (time) => `Example, recorded ${time}`,
  checkedAt: (time) => `Checked ${time}`,
  copyAddress: 'Copy address',
  copyLink: 'Copy link',
  copiedButton: 'Copied',
  copied: { address: 'Address copied.', link: 'Link copied.' },
  copyFailed: 'This browser blocked copying. Select the text below and copy it yourself:',
  riskUnknown: 'Risk unknown',
  scoreLabel: 'Score',
  rowsHint: 'Open a row to see what it means and where it comes from.',
  otherSignals: 'Other signals',
  legendLabel: 'What the marks mean',
  marks: {
    severe: 'Strong risk sign',
    caution: 'Risk sign',
    unknown: 'Unknown',
    clear: 'No risk found',
    info: 'Note',
  },
  meaning: {
    exitLiquidity: sentence(EXIT_LIQUIDITY_TEXT.en.short, 'en'),
    holderConcentration:
      'How much of the supply the 10 largest wallets hold. When a few wallets hold most of it, they can crash the price by selling.',
    poolAge: 'How long the token has been trading, counted from its oldest pool. The newest tokens carry the most risk.',
    mintAuthority:
      'Whether someone can still create new tokens. If they can, they can flood the supply and shrink your share.',
    freezeAuthority: 'Whether someone can freeze the token in your wallet. A frozen token cannot be sold.',
    sellPressurePools: 'The share of sells among all trades in the last 24 hours, in SOL, USDC and similar pools.',
    sellPressureTrades: 'The share of sells, by dollar volume, in the most recent trades.',
    volumeToLiquidity:
      'Trading volume in the last 24 hours next to exit liquidity. Volume far above it can be a sign of fake trading.',
    priceChange24h: 'How much the price moved in the last 24 hours.',
    communityReports: "How many times GeckoTerminal users reported the token's main pool as suspicious.",
    gtScore: "GeckoTerminal's own score from 0 to 100 for the token's pools, trades, holders and information.",
    gtScoreDetails: "The parts of GeckoTerminal's score that are very low.",
  },
  checksHeading: 'What we check',
  checksIntro:
    'Every figure comes from CoinGecko onchain data or from Solana itself, and every row on the label shows its source.',
  sellingName: 'Selling',
  sellingMeaning: 'The share of sells in the last 24 hours and in the most recent trades.',
  loadingLine: 'Reading pools… holders… authorities…',
  slowLine: 'Limited mode: this takes about 45 seconds.',
  rateLimited: 'Too many checks in a short time.',
  retryIn: (seconds) => `Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`,
  checkAgain: 'Check again',
  tryAgain: 'Try again',
  failure: (failure, retryAfterSeconds) => {
    switch (failure) {
      case 'empty':
        return 'Paste a token address first.';
      case 'invalid_address':
        return 'This does not look like a Solana token address. One has 32 to 44 letters and digits, and no zero, capital O, capital I or small L.';
      case 'not_a_token':
        return "This is not a token address. It may be a wallet or program address; paste the token's mint address.";
      case 'rate_limited':
        return retryAfterSeconds === null
          ? 'Too many checks in a short time. Try again in a minute.'
          : `Too many checks in a short time. Try again in ${retryAfterSeconds} seconds.`;
      case 'internal_error':
        return 'The check failed on the server. Try again in a moment.';
      case 'unreachable':
        return 'Could not reach the Token Guard server. Check your connection and try again.';
      case 'not_found':
      case 'bad_request':
        return 'The server could not read this request. Reload the page and try again.';
    }
  },
};

const TR: UiText = {
  tagline: "Bir Solana token'ını almadan önce kontrol et.",
  intro: 'Adresini yapıştır: 0-100 arası risk skorunu ve arkasındaki bilgileri, her birinin kaynağıyla gör.',
  languageLabel: 'Dil',
  addressLabel: 'Solana token adresi',
  addressPlaceholder: "Token'ın mint adresini yapıştır…",
  checkButton: "Token'ı kontrol et",
  examplesLabel: 'Ya da birini dene:',
  nightNote: "NIGHT'ın likiditesi 5 Ara 2026 tarihinde çekildi.",
  limitedModeBanner:
    'Sınırlı mod: bu sunucuda CoinGecko API anahtarı yok; bazı veriler alınamaz ve her kontrol yaklaşık 45 saniye sürer.',
  labelTitle: 'Token Künyesi',
  exampleStrip: (time) => `Örnek, ${time}'de kaydedildi`,
  checkedAt: (time) => `Kontrol zamanı: ${time}`,
  copyAddress: 'Adresi kopyala',
  copyLink: 'Bağlantıyı kopyala',
  copiedButton: 'Kopyalandı',
  copied: { address: 'Adres kopyalandı.', link: 'Bağlantı kopyalandı.' },
  copyFailed: 'Bu tarayıcı kopyalamayı engelledi. Aşağıdaki metni seçip kendin kopyala:',
  riskUnknown: 'Risk bilinmiyor',
  scoreLabel: 'Skor',
  rowsHint: 'Bir satırı aç: ne anlama geldiğini ve nereden geldiğini gör.',
  otherSignals: 'Diğer sinyaller',
  legendLabel: 'İşaretlerin anlamı',
  marks: {
    severe: 'Güçlü risk işareti',
    caution: 'Risk işareti',
    unknown: 'Bilinmiyor',
    clear: 'Risk bulunmadı',
    info: 'Not',
  },
  meaning: {
    exitLiquidity: sentence(EXIT_LIQUIDITY_TEXT.tr.short, 'tr'),
    holderConcentration:
      'Arzın ne kadarının en büyük 10 cüzdanda olduğu. Arzın çoğu birkaç cüzdandaysa, satarak fiyatı çökertebilirler.',
    poolAge: "Token'ın en eski havuzundan bu yana ne kadar süredir işlem gördüğü. En yeni token'lar en çok riski taşır.",
    mintAuthority: 'Birinin hâlâ yeni token basıp basamayacağı. Basabiliyorsa arzı şişirip payını küçültebilir.',
    freezeAuthority: "Birinin cüzdanındaki token'ı dondurup donduramayacağı. Dondurulan token satılamaz.",
    sellPressurePools: 'Son 24 saatteki işlemler içinde satışların payı; SOL, USDC ve benzeri havuzlarda.',
    sellPressureTrades: 'Son işlemlerde dolar hacmine göre satışların payı.',
    volumeToLiquidity:
      'Son 24 saatlik işlem hacminin çıkış likiditesiyle karşılaştırması. Hacim bunun çok üstündeyse sahte işlem işareti olabilir.',
    priceChange24h: 'Fiyatın son 24 saatte ne kadar değiştiği.',
    communityReports: "GeckoTerminal kullanıcılarının token'ın ana havuzunu kaç kez şüpheli diye bildirdiği.",
    gtScore: "GeckoTerminal'in token'ın havuzları, işlemleri, sahipleri ve bilgileri için verdiği 0-100 arası puan.",
    gtScoreDetails: 'GeckoTerminal puanının çok düşük çıkan parçaları.',
  },
  checksHeading: 'Neye bakıyoruz',
  checksIntro:
    "Her rakam CoinGecko zincir üstü verisinden ya da doğrudan Solana'dan gelir; künyedeki her satır kaynağını gösterir.",
  sellingName: 'Satışlar',
  sellingMeaning: 'Son 24 saatte ve son işlemlerde satışların payı.',
  loadingLine: 'Havuzlar… cüzdanlar… yetkiler okunuyor…',
  slowLine: 'Sınırlı mod: bu yaklaşık 45 saniye sürer.',
  rateLimited: 'Kısa sürede çok fazla kontrol yapıldı.',
  retryIn: (seconds) => `${seconds} saniye sonra tekrar dene.`,
  checkAgain: 'Tekrar kontrol et',
  tryAgain: 'Tekrar dene',
  failure: (failure, retryAfterSeconds) => {
    switch (failure) {
      case 'empty':
        return 'Önce bir token adresi yapıştır.';
      case 'invalid_address':
        return 'Bu bir Solana token adresine benzemiyor. Adres 32-44 harf ve rakamdan oluşur; içinde sıfır, büyük O, büyük I ve küçük L olmaz.';
      case 'not_a_token':
        return "Bu bir token adresi değil. Bir cüzdan ya da program adresi olabilir; token'ın mint adresini yapıştır.";
      case 'rate_limited':
        return retryAfterSeconds === null
          ? 'Kısa sürede çok fazla kontrol yapıldı. Bir dakika sonra tekrar dene.'
          : `Kısa sürede çok fazla kontrol yapıldı. ${retryAfterSeconds} saniye sonra tekrar dene.`;
      case 'internal_error':
        return 'Kontrol sunucuda başarısız oldu. Biraz sonra tekrar dene.';
      case 'unreachable':
        return 'Token Guard sunucusuna ulaşılamadı. Bağlantını kontrol edip tekrar dene.';
      case 'not_found':
      case 'bad_request':
        return 'Sunucu bu isteği okuyamadı. Sayfayı yenileyip tekrar dene.';
    }
  },
};

export const UI_TEXT: Readonly<Record<ReportLanguage, UiText>> = { en: EN, tr: TR };
