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
  type ScanFailureCode,
  type ScanSelection,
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
  /** On the not_a_token notice when the address is a wallet's. */
  scanInstead: string;

  // The wallet scan: its form.
  scanHeading: string;
  scanIntro: string;
  walletLabel: string;
  walletPlaceholder: string;
  scanButton: string;
  /** Between the wallet box and the connect button. */
  orConnect: string;
  connectButton: string;
  /** While the wallet code loads, after "Connect wallet". */
  walletsLoading: string;
  /** Names the list of wallets the browser has. */
  walletsLabel: string;
  noWallets: string;
  connecting: (wallet: string) => string;
  connectedAs: (wallet: string, address: string) => string;
  disconnect: string;
  connectFailed: string;
  /** Closes the list of wallets without connecting. */
  closeWallets: string;

  // The wallet scan: its strip.
  stripTitle: string;
  readingWallet: string;
  /** "12 / 25 checked": every token that has its row, failed ones included. */
  progress: (checked: number, total: number) => string;
  stripHint: string;
  /** Read out once when the checks start, and once when the scan ends. */
  scanStarted: (total: number) => string;
  scanDone: (checked: number, total: number) => string;
  /** When the scan checks fewer tokens than the wallet holds. */
  skippedNote: (found: number, checked: number, skipped: number, selection: ScanSelection) => string;
  emptyWallet: string;
  interrupted: string;
  scanAgain: string;
  scanLimited: string;
  tokenColumn: string;
  riskColumn: string;
  /** A row still waiting for its check, for screen readers. */
  rowWaiting: string;
  rowFailure: Readonly<Record<ScanFailureCode, string>>;
  /** On the not_a_wallet notice: the address is a token's. */
  checkInstead: string;
  scanRateLimited: string;
  /** Why a scan gave no strip; an empty or invalid box is worded for a wallet address. */
  scanFailure: (failure: CheckFailure, retryAfterSeconds: number | null) => string;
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
    tokenExtensions:
      'Extra rules a Token-2022 token can carry. Some let the issuer take tokens from any wallet, charge a fee on every transfer or block a sale.',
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
      case 'not_a_wallet':
        return 'This address is a token, not a wallet.';
      case 'scan_unavailable':
        return 'This server cannot read wallets: it has no Solana RPC connection. Check tokens one at a time instead.';
      case 'wallet_unreadable':
        return 'Could not read this wallet from Solana. Try again in a moment.';
    }
  },
  scanInstead: 'This looks like a wallet. Scan it instead?',

  scanHeading: 'Scan a wallet',
  scanIntro:
    'Check every token a wallet holds in one go, riskiest first. Paste its address, or connect your wallet: Token Guard only reads its address and never asks you to sign anything.',
  walletLabel: 'Solana wallet address',
  walletPlaceholder: 'Paste a wallet address…',
  scanButton: 'Scan wallet',
  orConnect: 'or',
  connectButton: 'Connect wallet',
  walletsLoading: 'Looking for wallets…',
  walletsLabel: 'Wallets in this browser',
  noWallets: 'No Solana wallet found in this browser. Install Phantom, Solflare or Jupiter, or paste a wallet address.',
  connecting: (wallet) => `Connecting to ${wallet}…`,
  connectedAs: (wallet, address) => `Connected with ${wallet}: ${address}`,
  disconnect: 'Disconnect',
  connectFailed: 'The wallet did not connect. Try again, or paste its address.',
  closeWallets: 'Close',

  stripTitle: 'Wallet Facts',
  readingWallet: "Reading the wallet's tokens from Solana…",
  progress: (checked, total) => `${checked} / ${total} checked`,
  stripHint: "Highest risk first. Open a row to see the token's full label.",
  scanStarted: (total) => `Checking ${total} ${total === 1 ? 'token' : 'tokens'}.`,
  scanDone: (checked, total) => `Scan finished: ${checked} / ${total} checked.`,
  skippedNote: (found, checked, skipped, selection) =>
    selection === 'unranked'
      ? `This wallet holds ${found} tokens. Their prices could not be read, so the first ${checked} are checked and ${skipped} are left out.`
      : `This wallet holds ${found} tokens. The ${checked} largest by dollar value are checked; ${skipped} are left out.`,
  emptyWallet: 'This wallet holds no tokens to check. Empty token accounts and NFTs are skipped.',
  interrupted: 'The connection broke off before every token was checked. Scan again to finish.',
  scanAgain: 'Scan again',
  scanLimited:
    'Limited mode: this server has no CoinGecko API key, so only a few tokens are checked and each takes about 45 seconds.',
  tokenColumn: 'Token',
  riskColumn: 'Risk',
  rowWaiting: 'Waiting',
  rowFailure: {
    not_a_token: 'Could not be read as a token.',
    internal_error: 'The check failed.',
  },
  checkInstead: 'This is a token. Check it instead?',
  scanRateLimited: 'One wallet scan a minute.',
  scanFailure: (failure, retryAfterSeconds) => {
    switch (failure) {
      case 'empty':
        return 'Paste a wallet address first.';
      case 'invalid_address':
        return 'This does not look like a Solana address. One has 32 to 44 letters and digits, and no zero, capital O, capital I or small L.';
      case 'rate_limited':
        return retryAfterSeconds === null
          ? 'One wallet scan a minute. Try again in a minute.'
          : `One wallet scan a minute. Try again in ${retryAfterSeconds} seconds.`;
      case 'internal_error':
        return 'The scan failed on the server. Try again in a moment.';
      default:
        return EN.failure(failure, retryAfterSeconds);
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
    tokenExtensions:
      "Bir Token-2022 token'ının taşıyabileceği ek kurallar. Bazıları çıkaran kişiye token'ları herhangi bir cüzdandan alma, her transferden ücret kesme ya da satışı engelleme imkânı verir.",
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
      case 'not_a_wallet':
        return 'Bu adres bir cüzdan değil, bir token.';
      case 'scan_unavailable':
        return "Bu sunucu cüzdan okuyamıyor: Solana RPC bağlantısı yok. Token'ları tek tek kontrol et.";
      case 'wallet_unreadable':
        return "Bu cüzdan Solana'dan okunamadı. Biraz sonra tekrar dene.";
    }
  },
  scanInstead: 'Bu bir cüzdana benziyor. Cüzdan olarak taransın mı?',

  scanHeading: 'Bir cüzdanı tara',
  scanIntro:
    "Bir cüzdandaki bütün token'ları tek seferde kontrol et; en riskli olan en üstte. Adresini yapıştır ya da cüzdanını bağla: Token Guard yalnızca adresini okur, senden hiçbir şey imzalamanı istemez.",
  walletLabel: 'Solana cüzdan adresi',
  walletPlaceholder: 'Bir cüzdan adresi yapıştır…',
  scanButton: 'Cüzdanı tara',
  orConnect: 'ya da',
  connectButton: 'Cüzdan bağla',
  walletsLoading: 'Cüzdanlar aranıyor…',
  walletsLabel: 'Bu tarayıcıdaki cüzdanlar',
  noWallets:
    'Bu tarayıcıda Solana cüzdanı bulunamadı. Phantom, Solflare ya da Jupiter kur veya bir cüzdan adresi yapıştır.',
  connecting: (wallet) => `${wallet} bağlanıyor…`,
  connectedAs: (wallet, address) => `${wallet} ile bağlandı: ${address}`,
  disconnect: 'Bağlantıyı kes',
  connectFailed: 'Cüzdan bağlanmadı. Tekrar dene ya da adresini yapıştır.',
  closeWallets: 'Kapat',

  stripTitle: 'Cüzdan Künyesi',
  readingWallet: "Cüzdandaki token'lar Solana'dan okunuyor…",
  progress: (checked, total) => `${checked} / ${total} kontrol edildi`,
  stripHint: "En riskli olan en üstte. Bir satırı aç, token'ın tam künyesini gör.",
  scanStarted: (total) => `${total} token kontrol ediliyor.`,
  scanDone: (checked, total) => `Tarama bitti: ${checked} / ${total} kontrol edildi.`,
  skippedNote: (found, checked, skipped, selection) =>
    selection === 'unranked'
      ? `Bu cüzdanda ${found} token var. Fiyatları okunamadı; ilk ${checked} tanesi kontrol ediliyor, ${skipped} tanesi dışarıda kaldı.`
      : `Bu cüzdanda ${found} token var. Dolar değerine göre en büyük ${checked} tanesi kontrol ediliyor; ${skipped} tanesi dışarıda kaldı.`,
  emptyWallet: "Bu cüzdanda kontrol edilecek token yok. Bakiyesi sıfır olan hesaplar ve NFT'ler atlanır.",
  interrupted: "Bütün token'lar kontrol edilmeden bağlantı koptu. Bitirmek için yeniden tara.",
  scanAgain: 'Yeniden tara',
  scanLimited:
    'Sınırlı mod: bu sunucuda CoinGecko API anahtarı yok; yalnızca birkaç token kontrol edilir ve her biri yaklaşık 45 saniye sürer.',
  tokenColumn: 'Token',
  riskColumn: 'Risk',
  rowWaiting: 'Sırada',
  rowFailure: {
    not_a_token: 'Token olarak okunamadı.',
    internal_error: 'Kontrol başarısız oldu.',
  },
  checkInstead: 'Bu bir token. Token olarak kontrol edilsin mi?',
  scanRateLimited: 'Dakikada bir cüzdan taranabilir.',
  scanFailure: (failure, retryAfterSeconds) => {
    switch (failure) {
      case 'empty':
        return 'Önce bir cüzdan adresi yapıştır.';
      case 'invalid_address':
        return 'Bu bir Solana adresine benzemiyor. Adres 32-44 harf ve rakamdan oluşur; içinde sıfır, büyük O, büyük I ve küçük L olmaz.';
      case 'rate_limited':
        return retryAfterSeconds === null
          ? 'Dakikada bir cüzdan taranabilir. Bir dakika sonra tekrar dene.'
          : `Dakikada bir cüzdan taranabilir. ${retryAfterSeconds} saniye sonra tekrar dene.`;
      case 'internal_error':
        return 'Tarama sunucuda başarısız oldu. Biraz sonra tekrar dene.';
      default:
        return TR.failure(failure, retryAfterSeconds);
    }
  },
};

export const UI_TEXT: Readonly<Record<ReportLanguage, UiText>> = { en: EN, tr: TR };
