/**
 * User-facing wording for reports (TR first, EN second). Only words live here: every number in a
 * report comes from the engine's findings and is formatted by report/format.ts before it is put
 * into these templates. Turkish templates never attach a suffix to a number ("Label: value").
 */
import type { FloorReason, RiskBand } from '../risk/config';
import type { RuleId, UnknownReason } from '../risk/types';

export type ReportLanguage = 'tr' | 'en';

export const REPORT_LANGUAGES: readonly ReportLanguage[] = ['tr', 'en'];

/** "Exit liquidity", with the one-sentence explanation shown next to its value. */
export const EXIT_LIQUIDITY_TEXT: Readonly<
  Record<ReportLanguage, { label: string; explain: (trustedQuotes: string) => string }>
> = {
  tr: {
    label: 'Çıkış likiditesi',
    explain: (trustedQuotes) =>
      `Çıkış likiditesi, havuzlarda bu token'ın karşısında duran güvenilir token'ların (${trustedQuotes}) ` +
      `toplam dolar değeridir; token'ı satarak havuzlardan en fazla bu kadarını alabilirsiniz ve ` +
      `token'ın kendi tarafındaki rezerv buna sayılmaz.`,
  },
  en: {
    label: 'Exit liquidity',
    explain: (trustedQuotes) =>
      `Exit liquidity is the total dollar value of trusted tokens (${trustedQuotes}) sitting opposite ` +
      `this token in its pools: the most you could take out of the pools by selling it, without ` +
      `counting the token's own side of the reserves.`,
  },
};

/** Reasons a score floor was applied. */
export const FLOOR_REASON_TEXT: Readonly<Record<ReportLanguage, Readonly<Record<FloorReason, string>>>> = {
  tr: {
    LIQUIDITY_PULLED: 'likidite çekilmiş',
    NO_TRUSTED_EXIT: 'güvenilir çıkış yok',
    LOW_EXIT_LIQUIDITY: 'çıkış likiditesi çok düşük',
    OPEN_MINT_AUTHORITY: 'yeni token basma yetkisi açık',
    OPEN_FREEZE_AUTHORITY: 'dondurma yetkisi açık',
    VERY_NEW_TOKEN: 'çok yeni token',
  },
  en: {
    LIQUIDITY_PULLED: 'liquidity pulled',
    NO_TRUSTED_EXIT: 'no trusted exit',
    LOW_EXIT_LIQUIDITY: 'very low exit liquidity',
    OPEN_MINT_AUTHORITY: 'mint authority is open',
    OPEN_FREEZE_AUTHORITY: 'freeze authority is open',
    VERY_NEW_TOKEN: 'very new token',
  },
};

/** Band labels, used verbatim in the verdict ("çok yüksek risk" = critical). */
export const BAND_TEXT: Readonly<Record<ReportLanguage, Readonly<Record<RiskBand, string>>>> = {
  tr: { critical: 'çok yüksek risk', high: 'yüksek risk', moderate: 'orta risk', low: 'düşük risk' },
  en: { critical: 'very high risk', high: 'high risk', moderate: 'moderate risk', low: 'low risk' },
};

/** Why a rule is unknown, shown as "bilinmiyor (…)". */
export const UNKNOWN_REASON_TEXT: Readonly<
  Record<ReportLanguage, Readonly<Record<UnknownReason, string>>>
> = {
  tr: {
    requires_api_key: 'API anahtarı gerekiyor',
    plan_restricted: 'API planı bu veriyi kapsamıyor',
    not_found: "CoinGecko'da bulunamadı",
    rate_limited: 'istek sınırına takıldı',
    skipped: 'sorgulanmadı',
    error: 'veri alınamadı',
    missing_field: 'veri boş geldi',
    insufficient_sample: 'yeterli işlem yok',
    not_applicable: "bu token'da ölçülemedi",
  },
  en: {
    requires_api_key: 'needs an API key',
    plan_restricted: 'not included in the API plan',
    not_found: 'not found on CoinGecko',
    rate_limited: 'rate limited',
    skipped: 'not queried',
    error: 'could not be fetched',
    missing_field: 'the field was empty',
    insufficient_sample: 'too few trades',
    not_applicable: 'could not be measured for this token',
  },
};

/** Data sources by endpoint id (EndpointSpec.id), for the limited-mode line. */
export const SOURCE_NAME_TEXT: Readonly<Record<ReportLanguage, Readonly<Record<string, string>>>> = {
  tr: {
    'token-info': 'token bilgisi',
    'token-data': 'token verisi',
    'top-pools-by-token': 'token havuzları',
    'pools-multi': 'havuz içerikleri',
    'top-holders': 'en büyük cüzdanlar',
    'token-trades': 'son işlemler',
    'coin-data': 'coin verisi',
  },
  en: {
    'token-info': 'token info',
    'token-data': 'token data',
    'top-pools-by-token': 'token pools',
    'pools-multi': 'pool composition',
    'top-holders': 'top holders',
    'token-trades': 'recent trades',
    'coin-data': 'coin data',
  },
};

/** GeckoTerminal score detail names (`gt_score_details` keys). Unlisted keys are shown as they come. */
export const GT_SUBSCORE_TEXT: Readonly<Record<ReportLanguage, Readonly<Record<string, string>>>> = {
  tr: { pool: 'havuz', transaction: 'işlem', creation: 'oluşturulma', info: 'bilgi', holders: 'sahipler' },
  en: { pool: 'pool', transaction: 'transactions', creation: 'creation', info: 'info', holders: 'holders' },
};

export interface RuleWording {
  exitLiquidity: {
    value: (amount: string, atLeast: boolean) => string;
    referencePool: (name: string) => string;
    lowerBoundScan: (pools: string) => string;
    lowerBoundPartial: (pools: string) => string;
    noTrustedPair: (trustedQuotes: string) => string;
  };
  poolAge: { value: (age: string) => string; oldestPool: (name: string, opened: string) => string };
  mintAuthority: { value: (open: boolean) => string; explainOpen: string };
  freezeAuthority: { value: (open: boolean) => string; explainOpen: string };
  issuerControlled: (category: string) => string;
  issuerUnknown: string;
  holderConcentration: { value: (share: string) => string; caveat: string; fromTopHolders: string };
  sellPressurePools: { value: (share: string, sells: string, buys: string) => string };
  sellPressureTrades: {
    value: (share: string, trades: string, window: string) => string;
    window: (window: string, trades: string) => string;
    supportingOnly: (minWindow: string) => string;
    anomalousSkipped: (count: string) => string;
  };
  volumeToLiquidity: {
    value: (volume: string, liquidity: string, ratio: string | null) => string;
    explainHigh: string;
    explainLow: string;
  };
  priceChange24h: { value: (change: string, pool: string | null) => string };
  gtScore: { value: (score: string) => string };
  communityReports: { value: (count: string, pool: string | null) => string };
  gtScoreDetails: { value: (lowOnes: string | null, below: string) => string };
}

export interface ReportWording {
  title: (token: string) => string;
  addressLabel: string;
  /** Used when the token has neither a name nor a symbol. */
  thisToken: string;
  verdict: (parts: {
    token: string;
    band: string;
    score: string;
    /** Top of the range, set only when it falls in a higher band than the score. */
    upTo: string | null;
    reasons: string | null;
  }) => string;
  verdictUnknown: (token: string) => string;
  scoreLine: (parts: { score: string; band: string; confidence: string; range: string | null }) => string;
  scoreUnknownLine: (confidence: string) => string;
  scoreLegend: string;
  limitedMode: (missing: string | null) => string;
  headings: {
    unknowns: string;
    mainRisks: string;
    pointsToNote: string;
    sellPressure: string;
    info: string;
    otherChecks: string;
  };
  noRisk: string;
  /** Stands in for a figure the assessment does not carry: never a guess. */
  unknownWord: string;
  unknownItem: (name: string, reason: string) => string;
  trace: (parts: { sources: string; rule: string; threshold: string | null }) => string;
  thresholdCompare: Readonly<Record<'below' | 'atLeast', (value: string) => string>>;
  floorNote: (reason: string, minScore: string) => string;
  dataTime: (time: string) => string;
  disclaimer: string;
  lessThanOneDollar: string;
  units: {
    ratio: (value: string) => string;
    points: (value: string) => string;
    reports: (value: string, count: number) => string;
    subScores: (value: string, count: number) => string;
  };
  ruleName: Readonly<Record<RuleId, string>>;
  rules: RuleWording;
}

const plural = (count: number, one: string, other: string) => (count === 1 ? one : other);

const TR: ReportWording = {
  title: (token) => `Token Guard raporu: ${token}`,
  addressLabel: 'Adres',
  thisToken: 'Bu token',
  verdict: ({ token, band, score, upTo, reasons }) =>
    `${token} ${band} olarak değerlendirildi (skor ${score}/100` +
    `${upTo ? `, eksik veriyle üst sınır ${upTo}` : ''})${reasons ? `: ${reasons}` : ''}.`,
  verdictUnknown: (token) => `${token} için risk bilinmiyor: skor hesaplanacak veri alınamadı.`,
  scoreLine: ({ score, band, confidence, range }) =>
    `Skor: ${score}/100 · Bant: ${band} · Güven: ${confidence}${range ? ` · Aralık: ${range}` : ''}`,
  scoreUnknownLine: (confidence) => `Skor: bilinmiyor · Güven: ${confidence}`,
  scoreLegend:
    'Güven, verisi olan kuralların toplam ağırlıktaki payıdır. Aralık, bilinmeyen kurallar hiç risk ' +
    'yok ve en yüksek risk sayıldığında skorun alabileceği en düşük ve en yüksek değerdir.',
  limitedMode: (missing) =>
    'Sınırlı mod: CoinGecko API anahtarı olmadan çalışıldı, bu yüzden bazı veriler alınamadı' +
    `${missing ? ` (${missing})` : ''}. Güven daha düşük, skor aralığı daha geniş.`,
  headings: {
    unknowns: 'Bilinmeyenler',
    mainRisks: 'En önemli riskler',
    pointsToNote: 'Dikkat edilecek noktalar',
    sellPressure: 'Satış baskısı',
    info: 'Bilgi',
    otherChecks: 'Diğer kontroller',
  },
  noRisk: 'Verisi olan kurallarda risk bulunmadı.',
  unknownWord: 'bilinmiyor',
  unknownItem: (name, reason) => `${name}: bilinmiyor (${reason})`,
  trace: ({ sources, rule, threshold }) =>
    `Kaynak: ${sources} · Kural: ${rule}${threshold ? `, eşik: ${threshold}` : ''}`,
  thresholdCompare: { below: (value) => `${value} altı`, atLeast: (value) => `${value} ve üzeri` },
  floorNote: (reason, minScore) => `(${reason}: skor en az ${minScore})`,
  dataTime: (time) => `Veri zamanı: ${time}`,
  disclaimer: 'Bu bir güvenlik aracıdır, yatırım tavsiyesi değildir.',
  lessThanOneDollar: '1 dolardan az',
  units: {
    ratio: (value) => `${value} kat`,
    points: (value) => `${value} puan`,
    reports: (value) => `${value} bildirim`,
    subScores: (value) => `${value} alt puan`,
  },
  ruleName: {
    exitLiquidity: 'Çıkış likiditesi',
    poolAge: 'Token yaşı',
    mintAuthority: 'Yeni token basma yetkisi (mint authority)',
    freezeAuthority: 'Dondurma yetkisi (freeze authority)',
    holderConcentration: 'En büyük 10 cüzdanın payı',
    sellPressureTrades: 'Son işlemler',
    sellPressurePools: 'Son 24 saatte satışların payı',
    volumeToLiquidity: 'Hacim ve çıkış likiditesi',
    priceChange24h: '24 saatlik fiyat değişimi',
    gtScore: 'GeckoTerminal güven skoru',
    communityReports: 'Topluluk şüphe bildirimleri',
    gtScoreDetails: 'GeckoTerminal alt puanları',
  },
  rules: {
    exitLiquidity: {
      value: (amount, atLeast) => `Çıkış likiditesi: ${atLeast ? 'en az ' : ''}${amount}`,
      referencePool: (name) => `En büyük çıkış havuzu: ${name}.`,
      lowerBoundScan: (pools) =>
        `Taranan havuz sayısı: ${pools}; liste daha uzun olduğu için değer bir alt sınırdır.`,
      lowerBoundPartial: (pools) =>
        `Verisi gelmeyen havuz sayısı: ${pools}; bu yüzden değer bir alt sınırdır.`,
      noTrustedPair: (trustedQuotes) =>
        `Hiçbir havuz güvenilir bir token'la (${trustedQuotes}) eşleşmemiş; token'ı bunlardan birine ` +
        `satma yolu görünmüyor.`,
    },
    poolAge: {
      value: (age) => `Token yaşı: en az ${age}`,
      oldestPool: (name, opened) => `En eski havuz: ${name}, açılış: ${opened}.`,
    },
    mintAuthority: {
      value: (open) => `Yeni token basma yetkisi (mint authority): ${open ? 'açık' : 'kapalı'}`,
      explainOpen:
        "Yetkiyi elinde tutan, istediği zaman yeni token basıp elinizdeki token'ların değerini düşürebilir.",
    },
    freezeAuthority: {
      value: (open) => `Dondurma yetkisi (freeze authority): ${open ? 'açık' : 'kapalı'}`,
      explainOpen:
        "Yetkiyi elinde tutan, cüzdanınızdaki token'ları dondurabilir; dondurulan token satılamaz.",
    },
    issuerControlled: (category) =>
      `Token, bir ihraççının yönettiği bir varlık (CoinGecko kategorisi: ${category}, GeckoTerminal ` +
      `doğrulamalı); bu tür token'larda bu yetki olağandır, bu yüzden risk sayılmadı.`,
    issuerUnknown:
      "Token'ın bir ihraççı tarafından yönetilip yönetilmediği kontrol edilemedi, bu yüzden risk sayıldı.",
    holderConcentration: {
      value: (share) => `En büyük 10 cüzdanın payı: ${share}`,
      caveat: 'Bu cüzdanların bir kısmı borsa veya havuz olabilir.',
      fromTopHolders: 'Değer, en büyük cüzdanların payları toplanarak bulundu.',
    },
    sellPressurePools: {
      value: (share, sells, buys) =>
        `Son 24 saatte satışların payı: ${share} (güvenilir eşli havuzlarda ${sells} satış, ${buys} alış)`,
    },
    sellPressureTrades: {
      value: (share, trades, window) =>
        `Son işlemlerde satışların dolar payı: ${share} (${trades} işlem, pencere: ${window})`,
      window: (window, trades) => `Pencere: ${window}, işlem sayısı: ${trades}.`,
      supportingOnly: (minWindow) =>
        `Pencere kısa (eşik: ${minWindow}), bu yüzden son işlemler yalnızca destekleyici sayıldı.`,
      anomalousSkipped: (count) => `Anormal işaretli işlem sayısı: ${count}; bunlar hesaba katılmadı.`,
    },
    volumeToLiquidity: {
      value: (volume, liquidity, ratio) =>
        `24 saatlik hacim: ${volume}, çıkış likiditesi: ${liquidity}` +
        `${ratio ? ` (hacim, likiditenin ${ratio} katı)` : ''}`,
      explainHigh:
        'Hacmin likiditeye göre bu kadar yüksek olması sahte işlem (wash trading) belirtisi olabilir.',
      explainLow: 'Hacim likiditeye göre çok düşük; piyasa durgun olabilir.',
    },
    priceChange24h: {
      value: (change, pool) => `24 saatlik fiyat değişimi: ${change}${pool ? ` (${pool} havuzunda)` : ''}`,
    },
    gtScore: { value: (score) => `GeckoTerminal güven skoru: ${score}/100` },
    communityReports: {
      value: (count, pool) =>
        `Topluluk şüphe bildirimleri: ${count}${pool ? ` (${pool} havuzunda)` : ''}`,
    },
    gtScoreDetails: {
      value: (lowOnes, below) => `${below} altındaki GeckoTerminal alt puanları: ${lowOnes ?? 'yok'}`,
    },
  },
};

const EN: ReportWording = {
  title: (token) => `Token Guard report: ${token}`,
  addressLabel: 'Address',
  thisToken: 'This token',
  verdict: ({ token, band, score, upTo, reasons }) =>
    `${token} is rated ${band} (score ${score}/100` +
    `${upTo ? `, up to ${upTo} with the missing data` : ''})${reasons ? `: ${reasons}` : ''}.`,
  verdictUnknown: (token) =>
    `${token} could not be rated: the risk is unknown because no data could be fetched.`,
  scoreLine: ({ score, band, confidence, range }) =>
    `Score: ${score}/100 · Band: ${band} · Confidence: ${confidence}${range ? ` · Range: ${range}` : ''}`,
  scoreUnknownLine: (confidence) => `Score: unknown · Confidence: ${confidence}`,
  scoreLegend:
    'Confidence is the share of the total rule weight that had data. The range is the lowest and ' +
    'highest score if every unknown rule were no risk or maximum risk.',
  limitedMode: (missing) =>
    'Limited mode: this ran without a CoinGecko API key, so some data could not be fetched' +
    `${missing ? ` (${missing})` : ''}. Confidence is lower and the score range is wider.`,
  headings: {
    unknowns: 'Unknowns',
    mainRisks: 'Main risks',
    pointsToNote: 'Points to note',
    sellPressure: 'Sell pressure',
    info: 'Info',
    otherChecks: 'Other checks',
  },
  noRisk: 'No risk was found in the rules that had data.',
  unknownWord: 'unknown',
  unknownItem: (name, reason) => `${name}: unknown (${reason})`,
  trace: ({ sources, rule, threshold }) =>
    `Source: ${sources} · Rule: ${rule}${threshold ? `, threshold: ${threshold}` : ''}`,
  thresholdCompare: { below: (value) => `below ${value}`, atLeast: (value) => `${value} or more` },
  floorNote: (reason, minScore) => `(${reason}: score at least ${minScore})`,
  dataTime: (time) => `Data time: ${time}`,
  disclaimer: 'This is a security tool, not investment advice.',
  lessThanOneDollar: 'less than $1',
  units: {
    ratio: (value) => `${value}×`,
    points: (value) => `${value} points`,
    reports: (value, count) => `${value} ${plural(count, 'report', 'reports')}`,
    subScores: (value, count) => `${value} ${plural(count, 'sub-score', 'sub-scores')}`,
  },
  ruleName: {
    exitLiquidity: 'Exit liquidity',
    poolAge: 'Token age',
    mintAuthority: 'Mint authority',
    freezeAuthority: 'Freeze authority',
    holderConcentration: 'Share held by the top 10 wallets',
    sellPressureTrades: 'Recent trades',
    sellPressurePools: 'Sell share in the last 24 hours',
    volumeToLiquidity: 'Volume and exit liquidity',
    priceChange24h: '24h price change',
    gtScore: 'GeckoTerminal trust score',
    communityReports: 'Community suspicious reports',
    gtScoreDetails: 'GeckoTerminal sub-scores',
  },
  rules: {
    exitLiquidity: {
      value: (amount, atLeast) => `Exit liquidity: ${atLeast ? 'at least ' : ''}${amount}`,
      referencePool: (name) => `Largest exit pool: ${name}.`,
      lowerBoundScan: (pools) => `Pools scanned: ${pools}; the list is longer, so this is a lower bound.`,
      lowerBoundPartial: (pools) => `Pools without data: ${pools}, so this is a lower bound.`,
      noTrustedPair: (trustedQuotes) =>
        `No pool pairs it with a trusted token (${trustedQuotes}); there is no visible way to sell it ` +
        `for one of them.`,
    },
    poolAge: {
      value: (age) => `Token age: at least ${age}`,
      oldestPool: (name, opened) => `Oldest pool: ${name}, opened ${opened}.`,
    },
    mintAuthority: {
      value: (open) => `Mint authority: ${open ? 'open' : 'closed'}`,
      explainOpen: 'Whoever holds it can mint new tokens at any time and dilute your holdings.',
    },
    freezeAuthority: {
      value: (open) => `Freeze authority: ${open ? 'open' : 'closed'}`,
      explainOpen: 'Whoever holds it can freeze the tokens in your wallet; frozen tokens cannot be sold.',
    },
    issuerControlled: (category) =>
      `The token is an issuer-managed asset (CoinGecko category: ${category}, verified on ` +
      `GeckoTerminal); this authority is normal for such tokens, so it is not scored as risk.`,
    issuerUnknown: 'Whether an issuer manages the token could not be checked, so it is scored as risk.',
    holderConcentration: {
      value: (share) => `Share held by the top 10 wallets: ${share}`,
      caveat: 'Some of these wallets may be exchanges or pools.',
      fromTopHolders: "The value is the sum of the top holders' shares.",
    },
    sellPressurePools: {
      value: (share, sells, buys) =>
        `Sell share in the last 24 hours: ${share} (${sells} sells, ${buys} buys in trusted-pair pools)`,
    },
    sellPressureTrades: {
      value: (share, trades, window) =>
        `Sell share of recent trades by dollar volume: ${share} (${trades} trades, window: ${window})`,
      window: (window, trades) => `Window: ${window}, trades: ${trades}.`,
      supportingOnly: (minWindow) =>
        `The window is short (threshold: ${minWindow}), so recent trades only support the 24-hour pool counts.`,
      anomalousSkipped: (count) => `Trades flagged as anomalous: ${count}; they were left out.`,
    },
    volumeToLiquidity: {
      value: (volume, liquidity, ratio) =>
        `24h volume: ${volume}, exit liquidity: ${liquidity}${ratio ? ` (${ratio}× the liquidity)` : ''}`,
      explainHigh: 'Volume this far above liquidity can be a sign of wash trading.',
      explainLow: 'Volume is very low compared to liquidity; the market may be inactive.',
    },
    priceChange24h: {
      value: (change, pool) => `24h price change: ${change}${pool ? ` (in the ${pool} pool)` : ''}`,
    },
    gtScore: { value: (score) => `GeckoTerminal trust score: ${score}/100` },
    communityReports: {
      value: (count, pool) => `Community suspicious reports: ${count}${pool ? ` (on the ${pool} pool)` : ''}`,
    },
    gtScoreDetails: {
      value: (lowOnes, below) => `GeckoTerminal sub-scores below ${below}: ${lowOnes ?? 'none'}`,
    },
  },
};

export const REPORT_TEXT: Readonly<Record<ReportLanguage, ReportWording>> = { tr: TR, en: EN };
