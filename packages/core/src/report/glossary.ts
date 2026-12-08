/**
 * User-facing wording for reports (TR first, EN second). Only words live here: every number in a
 * report comes from the engine's findings and is formatted by report/format.ts before it is put
 * into these templates. Turkish templates never attach a suffix to a number ("Label: value") and
 * speak to the reader as "sen".
 */
import type { FloorReason, RiskBand } from '../risk/config';
import type { RuleId, UnknownReason } from '../risk/types';

export type ReportLanguage = 'tr' | 'en';

/** The thousands step of a compact dollar amount: 690,531 is 690 thousand. */
export type DollarScale = 'thousand' | 'million' | 'billion' | 'trillion';

export const REPORT_LANGUAGES: readonly ReportLanguage[] = ['tr', 'en'];

/** The not-investment-advice line under every report; the web page shows it under its form too. */
export const DISCLAIMER_TEXT: Readonly<Record<ReportLanguage, string>> = {
  tr: 'Bu bir güvenlik aracıdır, yatırım tavsiyesi değildir.',
  en: 'This is a security tool, not investment advice.',
};

/**
 * "Exit liquidity": `short` is the one-sentence meaning shown in the summary, `explain` the full
 * definition shown in the details.
 */
export const EXIT_LIQUIDITY_TEXT: Readonly<
  Record<ReportLanguage, { label: string; short: string; explain: (trustedQuotes: string) => string }>
> = {
  tr: {
    label: 'Çıkış likiditesi',
    short: "token'ı satarsan havuzlardan çekebileceğin en fazla para",
    explain: (trustedQuotes) =>
      `Çıkış likiditesi, son 24 saatte işlem görmüş havuzlarda bu token'ın karşısında duran güvenilir ` +
      `token'ların (${trustedQuotes}) toplam dolar değeridir; token'ı satarak havuzlardan en fazla bu ` +
      `kadarını alabilirsin ve token'ın kendi tarafındaki rezerv buna sayılmaz.`,
  },
  en: {
    label: 'Exit liquidity',
    short: 'the most money you could take out of the pools by selling the token',
    explain: (trustedQuotes) =>
      `Exit liquidity is the total dollar value of trusted tokens (${trustedQuotes}) sitting opposite ` +
      `this token in its pools traded in the last 24 hours: the most you could take out of the pools by ` +
      `selling it, without counting the token's own side of the reserves.`,
  },
};

/** Reasons a score floor was applied. They appear in the summary's verdict, so no technical terms. */
export const FLOOR_REASON_TEXT: Readonly<Record<ReportLanguage, Readonly<Record<FloorReason, string>>>> = {
  tr: {
    LIQUIDITY_PULLED: 'likidite çekilmiş',
    NO_POOLS: "bilinen DEX'lerde işlem havuzu bulunamadı",
    NO_TRUSTED_EXIT: 'güvenilir çıkış yok',
    NO_ACTIVE_EXIT: 'son 24 saatte hiç işlem yok',
    LOW_EXIT_LIQUIDITY: 'çıkış likiditesi çok düşük',
    OPEN_MINT_AUTHORITY: 'yeni token basma yetkisi açık',
    OPEN_FREEZE_AUTHORITY: 'dondurma yetkisi açık',
    PERMANENT_DELEGATE: 'çıkaran kişi onu herhangi bir cüzdandan alabilir ya da yakabilir',
    VERY_NEW_TOKEN: 'çok yeni token',
  },
  en: {
    LIQUIDITY_PULLED: 'liquidity pulled',
    NO_POOLS: 'no trading pools found on known DEXes',
    NO_TRUSTED_EXIT: 'no trusted exit',
    NO_ACTIVE_EXIT: 'no trades in the last 24 hours',
    LOW_EXIT_LIQUIDITY: 'very low exit liquidity',
    OPEN_MINT_AUTHORITY: 'new tokens can still be created',
    OPEN_FREEZE_AUTHORITY: 'tokens can still be frozen',
    PERMANENT_DELEGATE: 'the issuer can take or burn it from any wallet',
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
    not_found: 'kaynakta bulunamadı',
    rate_limited: 'istek sınırına takıldı',
    skipped: 'sorgulanmadı',
    error: 'veri alınamadı',
    missing_field: 'veri boş geldi',
    insufficient_sample: 'yeterli işlem yok',
    not_applicable: "bu token'da ölçülemedi",
    unreadable: 'okunamadı',
  },
  en: {
    requires_api_key: 'needs an API key',
    plan_restricted: 'not included in the API plan',
    not_found: 'not found at the source',
    rate_limited: 'rate limited',
    skipped: 'not queried',
    error: 'could not be fetched',
    missing_field: 'the field was empty',
    insufficient_sample: 'too few trades',
    not_applicable: 'could not be measured for this token',
    unreadable: 'could not be read',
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
    'solana-rpc-mint-account': 'mint hesabı',
  },
  en: {
    'token-info': 'token info',
    'token-data': 'token data',
    'top-pools-by-token': 'token pools',
    'pools-multi': 'pool composition',
    'top-holders': 'top holders',
    'token-trades': 'recent trades',
    'coin-data': 'coin data',
    'solana-rpc-mint-account': 'mint account',
  },
};

/**
 * How a source is named in the details trace. CoinGecko endpoints keep their id; sources that are
 * not CoinGecko say where they come from.
 */
export const SOURCE_TRACE_LABEL: Readonly<Record<string, string>> = {
  'solana-rpc-mint-account': 'Solana RPC (mint account)',
};

/** GeckoTerminal score detail names (`gt_score_details` keys). Unlisted keys are shown as they come. */
export const GT_SUBSCORE_TEXT: Readonly<Record<ReportLanguage, Readonly<Record<string, string>>>> = {
  tr: { pool: 'havuz', transaction: 'işlem', creation: 'oluşturulma', info: 'bilgi', holders: 'sahipler' },
  en: { pool: 'pool', transaction: 'transactions', creation: 'creation', info: 'info', holders: 'holders' },
};

/** Detail wording: each finding with its figure, for the full report. */
const TR_DOLLAR_SCALE: Readonly<Record<DollarScale, string>> = {
  thousand: 'bin',
  million: 'mn',
  billion: 'mr',
  trillion: 'trilyon',
};
const EN_DOLLAR_SCALE: Readonly<Record<DollarScale, string>> = { thousand: 'K', million: 'M', billion: 'B', trillion: 'T' };

/** What each risky Token-2022 extension means for a holder, in one plain sentence (summary and details). */
export interface ExtensionRiskWording {
  permanentDelegate: string;
  /** A permanent delegate on a verified issuer-controlled token: a caution, not a floor. */
  permanentDelegateIssuer: string;
  transferFee: (fee: string) => string;
  transferHook: string;
  nonTransferable: string;
  frozenByDefault: string;
}

export interface RuleWording {
  exitLiquidity: {
    value: (amount: string, atLeast: boolean) => string;
    referencePool: (name: string) => string;
    lowerBoundScan: (pools: string) => string;
    lowerBoundPartial: (pools: string) => string;
    /** The trusted side left in the pools not traded in the last 24 hours (never counted as exit liquidity). */
    idleLeft: (amount: string) => string;
    /** What is left in the idle pools could not all be read: it may have been pulled. */
    idleUnknown: (top: string) => string;
    /** CoinGecko lists no trading pool for the token at all. */
    noPools: string;
    noTrustedPair: (trustedQuotes: string) => string;
    /** Trusted-pair pools exist, but none was traded in the last 24 hours. */
    noActivePair: (trustedQuotes: string) => string;
  };
  poolAge: { value: (age: string) => string; oldestPool: (name: string, opened: string) => string };
  mintAuthority: { value: (open: boolean) => string; explainOpen: string };
  freezeAuthority: { value: (open: boolean) => string; explainOpen: string };
  /** CoinGecko left the authority empty and the mint account filled it. */
  authorityFromRpc: string;
  issuerControlled: (category: string) => string;
  issuerUnknown: string;
  tokenExtensions: ExtensionRiskWording & {
    /** The statement: the checked extensions found, or "none". */
    value: (found: string) => string;
    /** An SPL Token mint: that program has no extensions. */
    classic: string;
    /** Both fee settings; the higher one is counted. */
    feeSettings: (older: string, newer: string, epoch: string) => string;
    /** Someone still holds the right to change the fee. */
    feeCanChange: string;
    /** The fee is 0% in both settings, and someone still holds the right to set one. */
    feeCanBeSet: string;
    /** Why a permanent delegate set no floor: the token is a verified issuer-managed asset. */
    delegateIssuer: (category: string) => string;
    /** The hook extension is there, no program is set yet, and someone can set one. */
    hookCanBeSet: string;
    /** Extensions on the mint that are not scored, by their jsonParsed names. */
    others: (names: string) => string;
    /** Entries the node could not decode. */
    unreadable: (count: string, n: number) => string;
  };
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

/** Summary wording: one plain sentence per risk, with its figure and without technical terms. */
export interface SummaryRuleWording {
  exitLiquidity: (amount: string, atLeast: boolean, meaning: string) => string;
  noPools: string;
  noTrustedExit: string;
  noActiveExit: string;
  /** No trusted pool was traded in 24 hours and what is left in them counts as pulled liquidity. */
  pulledIdle: (amount: string) => string;
  poolAge: (age: string) => string;
  mintAuthorityOpen: string;
  freezeAuthorityOpen: string;
  tokenExtensions: ExtensionRiskWording;
  holderConcentration: (share: string) => string;
  sellPressurePools: (share: string) => string;
  sellPressureTrades: (share: string, window: string) => string;
  volumeToLiquidity: (volume: string, direction: 'high' | 'low') => string;
  priceChange24h: (change: string) => string;
  gtScore: (score: string) => string;
  communityReports: (count: string) => string;
  gtScoreDetails: (lowOnes: string) => string;
}

export interface ReportWording {
  title: (token: string) => string;
  addressLabel: string;
  /** Used in sentences when the token has neither a name nor a symbol. */
  thisToken: string;
  /** Used in the title when the token has neither a name nor a symbol: the address is never shown as a name. */
  unknownToken: string;
  verdict: (parts: {
    token: string;
    band: string;
    score: string;
    /** Top of the range, set only when it falls in a higher band than the score. */
    upTo: string | null;
    reasons: string | null;
  }) => string;
  verdictUnknown: (token: string) => string;
  summary: {
    /** Limited mode in one plain sentence; the details name the missing sources. */
    limitedMode: string;
    /** Shown when confidence is below the configured minimum. */
    dataGap: (topics: string | null, mayBeHigher: boolean) => string;
    /** Every risk found was technical and changes nothing: the details list them. */
    onlyMinorRisks: string;
    adviceHeading: string;
    /** Safety guidance by band, never investment advice and never "safe". It follows the risk list. */
    advice: Readonly<Record<RiskBand | 'unknown', string>>;
    /**
     * The band's guidance where the band is shown right above it and the findings below it (the web
     * label): it never repeats the band's name, and it points down to the rows, not up.
     */
    labelAdvice: Readonly<Record<RiskBand | 'unknown', string>>;
    /**
     * Guidance for the strongest floor reason, used instead of the band's: what the reason means
     * for someone about to buy, in one short factual sentence.
     */
    floorAdvice: Readonly<Record<FloorReason, string>>;
  };
  /** Plain names of what a rule looks at, for the summary's missing-data line. */
  topic: Readonly<Record<RuleId, string>>;
  scoreLine: (parts: { score: string; band: string; confidence: string; range: string | null }) => string;
  scoreUnknownLine: (confidence: string) => string;
  /** Always explains confidence; explains the range too when the score line shows one. */
  scoreLegend: (hasRange: boolean) => string;
  limitedModeDetails: (missing: string | null) => string;
  headings: {
    details: string;
    unknowns: string;
    mainRisks: string;
    pointsToNote: string;
    risksFound: string;
    sellPressure: string;
    info: string;
    otherChecks: string;
  };
  noRisk: string;
  /** Stands in for a figure the assessment does not carry: never a guess. */
  unknownWord: string;
  unknownItem: (name: string, reason: string) => string;
  /** A rule on trades or pool figures when the token was not traded in the last 24 hours: a known value. */
  noTradesItem: (name: string) => string;
  trace: (parts: { sources: string; rule: string; threshold: string | null }) => string;
  thresholdCompare: Readonly<Record<'below' | 'atLeast', (value: string) => string>>;
  floorNote: (reason: string, minScore: string) => string;
  dataTime: (time: string) => string;
  disclaimer: string;
  lessThanOneDollar: string;
  /**
   * A whole dollar amount, `amount` already rounded down and written in the reader's locale:
   * "$22,942,609" / "22.942.609 $" (Turkish puts the sign after the amount, as in the compact form).
   */
  dollars: (amount: string) => string;
  /** The same in compact figures, where an amount is written as "$1.7M" / "1,7 mn $". */
  lessThanOneDollarCompact: string;
  /**
   * A compact dollar amount: `amount` is already rounded down and written in the reader's locale,
   * `scale` is null under a thousand. Turkish spells the scale out ("690 bin $"): the locale's own
   * "B" (bin) reads as a billion to many readers.
   */
  dollarsCompact: (amount: string, scale: DollarScale | null) => string;
  units: {
    ratio: (value: string) => string;
    points: (value: string) => string;
    reports: (value: string, count: number) => string;
    subScores: (value: string, count: number) => string;
  };
  ruleName: Readonly<Record<RuleId, string>>;
  rules: RuleWording;
  summaryRules: SummaryRuleWording;
  /** Short row names for the label (the web page's "Token Facts"); the details keep `ruleName`. */
  factName: Readonly<Record<RuleId, string>>;
  /**
   * The technical term behind a plain row name, where one exists: the English term wallets and
   * explorers show, in both languages. The opened row and "What we check" put it in parentheses.
   */
  factTerm: Readonly<Partial<Record<RuleId, string>>>;
  /** A label row's figure in words, where it is more than one formatted number. */
  factValues: {
    atLeast: (value: string) => string;
    noPools: string;
    noTrustedExit: string;
    noActiveExit: string;
    /** What is left in trusted pools not traded in 24 hours, when it counts as pulled liquidity. */
    pulledIdle: (amount: string) => string;
    /** Sell pressure, volume and price change of a token not traded in the last 24 hours. */
    noTrades: string;
    authority: (open: boolean) => string;
    /** Short names of the checked extensions a token has, listed on its row; `none` without any. */
    extensions: {
      none: string;
      permanentDelegate: string;
      transferFee: (fee: string) => string;
      transferHook: string;
      nonTransferable: string;
      frozenByDefault: string;
    };
    /** Both compact amounts, always: next to an exit liquidity under a dollar a ratio means nothing. */
    volumeAndLiquidity: (volume: string, liquidity: string) => string;
    outOf100: (score: string) => string;
    noLowSubScores: string;
  };
  /** A triggered floor as a sentence of its own, for the label: "Score at least 80: liquidity pulled." */
  factFloorNote: (reason: string, minScore: string) => string;
  /** Names of a label row's source, rule and threshold. */
  factLabels: { source: string; rule: string; threshold: string };
  /** Confidence, and the range when it is shown, in plain sentences for the line under the label. */
  confidenceNote: (parts: { confidence: string; range: { min: string; max: string } | null }) => string;
}

const plural = (count: number, one: string, other: string) => (count === 1 ? one : other);

// The permanent delegate's sentences are the user's own (2026-12-06).
const TR_EXTENSION_RISKS: ExtensionRiskWording = {
  permanentDelegate: "Çıkaran kişi bu token'ı herhangi bir cüzdandan alabilir ya da yakabilir.",
  permanentDelegateIssuer:
    "İhraççı bu token'ı herhangi bir cüzdandan alabilir ya da yakabilir. Düzenlemeye tabi token'larda genelde yasal uyum için tutulur.",
  transferFee: (fee) => `Bu token'ın her transferinden ${fee} ücret kesilir: satarken eline o kadar az geçer.`,
  transferHook: "Bu token'ın her transferinde bir program çalışır: satışı engelleyebilir.",
  nonTransferable: 'Bu token tutulduğu cüzdandan çıkarılamaz, bu yüzden satılamaz.',
  frozenByDefault:
    "Bu token'ın her yeni hesabı donuk başlar: aldığını, çıkaran kişi çözene kadar hareket ettiremezsin.",
};

const EN_EXTENSION_RISKS: ExtensionRiskWording = {
  permanentDelegate: 'The issuer can take or burn this token from any wallet.',
  permanentDelegateIssuer:
    'The issuer can take or burn this token from any wallet. Regulated tokens usually keep this power for legal compliance.',
  transferFee: (fee) => `Every transfer of this token pays a fee of ${fee}, so a sale brings you that much less.`,
  transferHook: 'A program runs on every transfer of this token and can block a sale.',
  nonTransferable: 'This token cannot be moved out of the wallet that holds it, so it cannot be sold.',
  frozenByDefault:
    'Every new account for this token starts frozen: what you buy cannot be moved until the issuer unfreezes it.',
};

const TR: ReportWording = {
  title: (token) => `Token Guard raporu: ${token}`,
  addressLabel: 'Adres',
  thisToken: 'Bu token',
  unknownToken: 'Bilinmeyen token',
  verdict: ({ token, band, score, upTo, reasons }) =>
    `${token} ${band} olarak değerlendirildi (skor ${score}/100` +
    `${upTo ? `, eksik veriyle üst sınır ${upTo}` : ''})${reasons ? `: ${reasons}` : ''}.`,
  verdictUnknown: (token) => `${token} için risk bilinmiyor: skor hesaplanacak veri alınamadı.`,
  summary: {
    limitedMode: 'Sınırlı mod: CoinGecko API anahtarı olmadan çalışıldı, bazı veriler alınamadı.',
    dataGap: (topics, mayBeHigher) =>
      `Bazı veriler eksik${topics ? ` (${topics})` : ''}` +
      `${mayBeHigher ? '; gerçek risk daha yüksek olabilir' : ''}.`,
    onlyMinorRisks: 'Öne çıkan bir risk bulunmadı; küçük teknik bulgular ayrıntılarda.',
    adviceHeading: 'Ne yapmalısın?',
    advice: {
      critical: "Çok yüksek risk: bu token'ı almadan önce iki kez düşün.",
      high: 'Yüksek risk: almadan önce yukarıdaki riskleri tek tek gözden geçir.',
      moderate: 'Orta risk: almadan önce yukarıdaki noktalara bak ve kendi araştırmanı yap.',
      low: "Düşük risk: yine de her token'da olduğu gibi kendi araştırmanı yap.",
      unknown: 'Risk bilinmiyor: veri alınamadığı için bir şey söylenemiyor; daha sonra yeniden dene.',
    },
    labelAdvice: {
      critical: "Bu token'ı almadan önce iki kez düşün.",
      high: 'Almadan önce aşağıdaki riskleri tek tek gözden geçir.',
      moderate: 'Almadan önce aşağıdaki noktalara bak ve kendi araştırmanı yap.',
      low: "Yine de her token'da olduğu gibi kendi araştırmanı yap.",
      unknown: 'Veri alınamadığı için bir şey söylenemiyor; daha sonra yeniden dene.',
    },
    floorAdvice: {
      LIQUIDITY_PULLED: 'Likidite çekilmiş: alırsan büyük ihtimalle satamazsın.',
      NO_POOLS: 'İşlem havuzu bulunamadı: alırsan satabileceğin bir yer olmayabilir.',
      NO_TRUSTED_EXIT:
        "SOL ya da USDC karşılığında işlem gören bir havuzu yok: alırsan onu yalnızca başka token'larla takas edebilirsin.",
      NO_ACTIVE_EXIT: 'Son 24 saatte hiç işlem yok: alırsan satacak kimseyi bulamayabilirsin.',
      LOW_EXIT_LIQUIDITY: 'Havuzlarında çok az para var: küçük bir satış bile fiyatı sert düşürebilir.',
      OPEN_MINT_AUTHORITY: 'Hâlâ yeni token basılabilir: alırsan payın her an sulandırılabilir.',
      OPEN_FREEZE_AUTHORITY: "Token'lar hâlâ dondurulabilir: alırsan token'ların kilitlenip satılamaz hâle gelebilir.",
      PERMANENT_DELEGATE:
        "Çıkaran kişi bu token'ı herhangi bir cüzdandan alabilir ya da yakabilir: alırsan token'ların her an elinden alınabilir.",
      VERY_NEW_TOKEN: 'Bu token çok yeni: değerlendirmek için henüz yeterli işlem geçmişi yok.',
    },
  },
  topic: {
    exitLiquidity: 'çıkış likiditesi',
    poolAge: 'token yaşı',
    mintAuthority: 'yeni token basma yetkisi',
    freezeAuthority: 'dondurma yetkisi',
    tokenExtensions: 'token uzantıları',
    holderConcentration: 'en büyük cüzdanlar',
    sellPressureTrades: 'son işlemler',
    sellPressurePools: 'son 24 saatin alım satımları',
    volumeToLiquidity: 'işlem hacmi',
    priceChange24h: 'fiyat değişimi',
    gtScore: 'GeckoTerminal güven skoru',
    communityReports: 'kullanıcı bildirimleri',
    gtScoreDetails: 'GeckoTerminal alt puanları',
  },
  scoreLine: ({ score, band, confidence, range }) =>
    `Skor: ${score}/100 · Bant: ${band} · Güven: ${confidence}${range ? ` · Aralık: ${range}` : ''}`,
  scoreUnknownLine: (confidence) => `Skor: bilinmiyor · Güven: ${confidence}`,
  scoreLegend: (hasRange) =>
    "Güven, verisi olan kuralların toplam ağırlıktaki payıdır: kontrolün ne kadarının yapılabildiğini " +
    "gösterir, token'ın ne kadar güvenilir olduğunu değil." +
    (hasRange
      ? ' Aralık, bilinmeyen kurallar hiç risk yok ve en yüksek risk sayıldığında skorun alabileceği en ' +
        'düşük ve en yüksek değerdir.'
      : ''),
  limitedModeDetails: (missing) =>
    missing
      ? `Sınırlı modda alınamayan veriler: ${missing}. Güven daha düşük, skor aralığı daha geniş.`
      : 'Sınırlı mod: güven daha düşük, skor aralığı daha geniş.',
  headings: {
    details: 'Ayrıntılar',
    unknowns: 'Bilinmeyenler',
    mainRisks: 'En önemli riskler',
    pointsToNote: 'Dikkat edilecek noktalar',
    risksFound: 'Bulunan riskler',
    sellPressure: 'Satış baskısı',
    info: 'Bilgi',
    otherChecks: 'Diğer kontroller',
  },
  noRisk: 'Verisi olan kontrollerde risk bulunmadı.',
  unknownWord: 'bilinmiyor',
  unknownItem: (name, reason) => `${name}: bilinmiyor (${reason})`,
  noTradesItem: (name) => `${name}: son 24 saatte işlem yok.`,
  trace: ({ sources, rule, threshold }) =>
    `Kaynak: ${sources} · Kural: ${rule}${threshold ? `, eşik: ${threshold}` : ''}`,
  thresholdCompare: { below: (value) => `${value} altı`, atLeast: (value) => `${value} ve üzeri` },
  floorNote: (reason, minScore) => `(${reason}: skor en az ${minScore})`,
  dataTime: (time) => `Veri zamanı: ${time}`,
  disclaimer: DISCLAIMER_TEXT.tr,
  lessThanOneDollar: '1 dolardan az',
  dollars: (amount) => `${amount}\u00A0$`,
  lessThanOneDollarCompact: '<\u00A01\u00A0$',
  dollarsCompact: (amount, scale) =>
    `${amount}\u00A0${scale === null ? '' : `${TR_DOLLAR_SCALE[scale]}\u00A0`}$`,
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
    tokenExtensions: 'Token uzantıları (Token-2022)',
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
        `Taranan havuz sayısı: ${pools}; işlem gören havuzların listesi daha uzun olduğu için değer bir ` +
        `alt sınırdır.`,
      lowerBoundPartial: (pools) =>
        `Verisi gelmeyen havuz sayısı: ${pools}; bu yüzden değer bir alt sınırdır.`,
      idleLeft: (amount) => `Son 24 saatte işlem görmeyen bu havuzlarda güvenilir tarafta kalan toplam: ${amount}.`,
      idleUnknown: (top) =>
        `Bu havuzlarda kalan paranın hepsi okunamadı; likidite çekilmiş olabilir. Bu yüzden skorun üst sınırı: ${top}.`,
      noPools:
        "CoinGecko, izlediği DEX'lerde bu token için hiçbir işlem havuzu listelemiyor; token'ı satabileceğin bir yer görünmüyor.",
      noTrustedPair: (trustedQuotes) =>
        `Hiçbir havuz güvenilir bir token'la (${trustedQuotes}) eşleşmemiş; token'ı bunlardan birine ` +
        `satma yolu görünmüyor.`,
      noActivePair: (trustedQuotes) =>
        `Güvenilir token'larla (${trustedQuotes}) eşleşen havuzlar var ama hiçbirinde son 24 saatte işlem ` +
        `olmamış; işlem görmeyen havuzların rezervi bayat ya da tek taraflı olabileceği için sayılmaz.`,
    },
    poolAge: {
      value: (age) => `Token yaşı: en az ${age}`,
      oldestPool: (name, opened) => `En eski havuz: ${name}, açılış: ${opened}.`,
    },
    mintAuthority: {
      value: (open) => `Yeni token basma yetkisi (mint authority): ${open ? 'açık' : 'kapalı'}`,
      explainOpen:
        "Yetkiyi elinde tutan, istediği zaman yeni token basıp elindeki token'ların değerini düşürebilir.",
    },
    freezeAuthority: {
      value: (open) => `Dondurma yetkisi (freeze authority): ${open ? 'açık' : 'kapalı'}`,
      explainOpen:
        "Yetkiyi elinde tutan, cüzdanındaki token'ları dondurabilir; dondurulan token satılamaz.",
    },
    authorityFromRpc:
      "CoinGecko bu bilgiyi boş verdi; değer token'ın mint hesabından (Solana RPC) okundu.",
    issuerControlled: (category) =>
      `Token, bir ihraççının yönettiği bir varlık (CoinGecko kategorisi: ${category}, GeckoTerminal ` +
      `doğrulamalı); bu tür token'larda bu yetki olağandır, bu yüzden risk sayılmadı.`,
    issuerUnknown:
      "Token'ın bir ihraççı tarafından yönetilip yönetilmediği kontrol edilemedi, bu yüzden risk sayıldı.",
    tokenExtensions: {
      ...TR_EXTENSION_RISKS,
      value: (found) => `Token uzantıları: ${found}`,
      classic: "Bu klasik bir SPL token'ı: programında token uzantısı yoktur.",
      feeSettings: (older, newer, epoch) =>
        `Ücret ayarları: eski ${older}, yeni ${newer} (epoch ${epoch} itibarıyla); yüksek olan sayıldı.`,
      feeCanChange: 'Ücret yetkisini tutan kişi bu ücreti değiştirebilir.',
      feeCanBeSet: 'Şu an transfer ücreti yok, ama ücret yetkisini tutan kişi bir ücret koyabilir.',
      delegateIssuer: (category) =>
        `Token, bir ihraççının yönettiği bir varlık (CoinGecko kategorisi: ${category}, GeckoTerminal ` +
        'doğrulamalı); bu yüzden kalıcı yetkili skora taban koymadı.',
      hookCanBeSet: 'Henüz bir transfer kancası programı atanmamış, ama yetkisini tutan kişi atayabilir.',
      others: (names) => `Mint hesabındaki puanlanmayan diğer uzantılar: ${names}.`,
      unreadable: (count) => `Okunamayan uzantı sayısı: ${count}.`,
    },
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
  summaryRules: {
    exitLiquidity: (amount, atLeast, meaning) =>
      `Çıkış likiditesi: ${atLeast ? 'en az ' : ''}${amount} (${meaning})`,
    noPools: "Bu token için bilinen DEX'lerde işlem havuzu bulunamadı",
    noTrustedExit: "Token'ı SOL veya USDC gibi güvenilir bir token'a satabileceğin bir havuz bulunamadı",
    noActiveExit:
      "Token'ı SOL veya USDC gibi güvenilir bir token'a satabileceğin havuzlarda son 24 saatte hiç işlem olmamış",
    pulledIdle: (amount) => `Satabileceğin havuzlarda kalan para: ${amount}. Son 24 saatte hiç işlem olmamış`,
    poolAge: (age) => `Token yaşı: en az ${age}`,
    mintAuthorityOpen: 'Yeni token basma yetkisi açık: bu yetkiyi tutan kişi istediği zaman yeni token basabilir',
    freezeAuthorityOpen: "Dondurma yetkisi açık: bu yetkiyi tutan kişi cüzdanındaki token'ları dondurabilir",
    tokenExtensions: TR_EXTENSION_RISKS,
    holderConcentration: (share) => `En büyük 10 cüzdanın payı: ${share}`,
    sellPressurePools: (share) => `Son 24 saatteki işlemlerde satışların payı: ${share}`,
    sellPressureTrades: (share, window) => `Son işlemlerde satışların payı: ${share} (son ${window})`,
    volumeToLiquidity: (volume, direction) =>
      direction === 'high'
        ? `24 saatlik işlem hacmi: ${volume}; havuzdaki paraya göre olağan dışı yüksek, sahte işlem olabilir`
        : `24 saatlik işlem hacmi: ${volume}; havuzdaki paraya göre çok düşük, alıcı bulmak zor olabilir`,
    priceChange24h: (change) => `Son 24 saatteki fiyat değişimi: ${change}`,
    gtScore: (score) => `GeckoTerminal güven skoru: ${score}/100`,
    communityReports: (count) => `Kullanıcıların şüpheli bildirimi: ${count}`,
    gtScoreDetails: (lowOnes) => `GeckoTerminal'in düşük alt puanları: ${lowOnes}`,
  },
  factName: {
    exitLiquidity: 'Çıkış likiditesi',
    poolAge: 'Token yaşı',
    mintAuthority: 'Basma yetkisi',
    freezeAuthority: 'Dondurma yetkisi',
    tokenExtensions: 'Token uzantıları',
    holderConcentration: 'En büyük 10 cüzdan',
    sellPressureTrades: 'Satışlar, son işlemler',
    sellPressurePools: 'Satışlar, son 24 saat',
    volumeToLiquidity: 'Hacim ve çıkış likiditesi',
    priceChange24h: '24 saatlik fiyat değişimi',
    gtScore: 'GeckoTerminal güven skoru',
    communityReports: 'Topluluk bildirimleri',
    gtScoreDetails: 'Düşük GeckoTerminal alt puanları',
  },
  factTerm: { mintAuthority: 'mint authority', freezeAuthority: 'freeze authority', tokenExtensions: 'Token-2022' },
  factValues: {
    atLeast: (value) => `en az ${value}`,
    noPools: 'havuz bulunamadı',
    noTrustedExit: 'SOL ya da USDC havuzu yok',
    noActiveExit: '24 saatte işlem yok',
    pulledIdle: (amount) => `kalan: ${amount}, 24 saatte işlem yok`,
    noTrades: 'son 24 saatte işlem yok',
    authority: (open) => (open ? 'açık' : 'kapalı'),
    extensions: {
      none: 'yok',
      permanentDelegate: 'kalıcı yetkili',
      transferFee: (fee) => `${fee} transfer ücreti`,
      transferHook: 'transfer kancası',
      nonTransferable: 'transfer edilemez',
      frozenByDefault: 'hesaplar donuk başlar',
    },
    // No space breaks inside an amount and its word: a narrow row wraps at the slash.
    volumeAndLiquidity: (volume, liquidity) => `hacim\u00A0${volume} / likidite\u00A0${liquidity}`,
    outOf100: (score) => `${score}/100`,
    noLowSubScores: 'yok',
  },
  factFloorNote: (reason, minScore) => `Skor en az ${minScore}: ${reason}.`,
  factLabels: { source: 'Kaynak', rule: 'Kural', threshold: 'Eşik' },
  confidenceNote: ({ confidence, range }) =>
    `Yapılabilen kontrol payı: ${confidence}.` +
    (range ? ` Eksik verilere göre skor şu aralıkta olabilir: ${range.min}-${range.max}.` : ''),
};

const EN: ReportWording = {
  title: (token) => `Token Guard report: ${token}`,
  addressLabel: 'Address',
  thisToken: 'This token',
  unknownToken: 'Unknown token',
  verdict: ({ token, band, score, upTo, reasons }) =>
    `${token} is rated ${band} (score ${score}/100` +
    `${upTo ? `, up to ${upTo} with the missing data` : ''})${reasons ? `: ${reasons}` : ''}.`,
  verdictUnknown: (token) =>
    `${token} could not be rated: the risk is unknown because no data could be fetched.`,
  summary: {
    limitedMode: 'Limited mode: this ran without a CoinGecko API key, so some data could not be fetched.',
    dataGap: (topics, mayBeHigher) =>
      `Some data is missing${topics ? ` (${topics})` : ''}${mayBeHigher ? '; the real risk may be higher' : ''}.`,
    onlyMinorRisks: 'No major risk was found; minor technical findings are in the details.',
    adviceHeading: 'What should you do?',
    advice: {
      critical: 'Very high risk: think twice before buying this token.',
      high: 'High risk: go through each risk above before you buy.',
      moderate: 'Moderate risk: look at the points above and do your own research before you buy.',
      low: 'Low risk: still do your own research, as with any token.',
      unknown: 'Risk unknown: no data could be fetched, so nothing can be said yet; try again later.',
    },
    labelAdvice: {
      critical: 'Think twice before buying this token.',
      high: 'Go through each risk below before you buy.',
      moderate: 'Look at the points below and do your own research before you buy.',
      low: 'Still do your own research, as with any token.',
      unknown: 'No data could be fetched, so nothing can be said yet; try again later.',
    },
    floorAdvice: {
      LIQUIDITY_PULLED: "Liquidity has been pulled: if you buy, you most likely won't be able to sell.",
      NO_POOLS: 'No trading pools were found: if you buy, there may be nowhere to sell it.',
      NO_TRUSTED_EXIT: 'No pool trades it for SOL or USDC: if you buy, you can only swap it for other tokens.',
      NO_ACTIVE_EXIT: 'No trades in the last 24 hours: if you buy, you may find no one to sell to.',
      LOW_EXIT_LIQUIDITY: 'There is very little money in its pools: even a small sale can push the price down sharply.',
      OPEN_MINT_AUTHORITY: 'New tokens can still be created: if you buy, your share can be diluted at any time.',
      OPEN_FREEZE_AUTHORITY: 'Tokens can still be frozen: if you buy, your tokens could be locked so that you cannot sell.',
      PERMANENT_DELEGATE:
        'The issuer can take or burn this token from any wallet: if you buy, your tokens can be taken from you at any time.',
      VERY_NEW_TOKEN: 'This token is very new: there is not enough trading history yet to judge it.',
    },
  },
  topic: {
    exitLiquidity: 'exit liquidity',
    poolAge: 'token age',
    mintAuthority: 'minting right',
    freezeAuthority: 'freezing right',
    tokenExtensions: 'token extensions',
    holderConcentration: 'largest wallets',
    sellPressureTrades: 'recent trades',
    sellPressurePools: 'buys and sells of the last 24 hours',
    volumeToLiquidity: 'trading volume',
    priceChange24h: 'price change',
    gtScore: 'GeckoTerminal trust score',
    communityReports: 'user reports',
    gtScoreDetails: 'GeckoTerminal sub-scores',
  },
  scoreLine: ({ score, band, confidence, range }) =>
    `Score: ${score}/100 · Band: ${band} · Confidence: ${confidence}${range ? ` · Range: ${range}` : ''}`,
  scoreUnknownLine: (confidence) => `Score: unknown · Confidence: ${confidence}`,
  scoreLegend: (hasRange) =>
    'Confidence is the share of the total rule weight that had data: how much of the check could be ' +
    'run, not how trustworthy the token is.' +
    (hasRange
      ? ' The range is the lowest and highest score if every unknown rule were no risk or maximum risk.'
      : ''),
  limitedModeDetails: (missing) =>
    missing
      ? `Not available in limited mode: ${missing}. Confidence is lower and the score range is wider.`
      : 'Limited mode: confidence is lower and the score range is wider.',
  headings: {
    details: 'Details',
    unknowns: 'Unknowns',
    mainRisks: 'Main risks',
    pointsToNote: 'Points to note',
    risksFound: 'Risks found',
    sellPressure: 'Sell pressure',
    info: 'Info',
    otherChecks: 'Other checks',
  },
  noRisk: 'No risk was found in the checks that had data.',
  unknownWord: 'unknown',
  unknownItem: (name, reason) => `${name}: unknown (${reason})`,
  noTradesItem: (name) => `${name}: no trades in the last 24 hours.`,
  trace: ({ sources, rule, threshold }) =>
    `Source: ${sources} · Rule: ${rule}${threshold ? `, threshold: ${threshold}` : ''}`,
  thresholdCompare: { below: (value) => `below ${value}`, atLeast: (value) => `${value} or more` },
  floorNote: (reason, minScore) => `(${reason}: score at least ${minScore})`,
  dataTime: (time) => `Data time: ${time}`,
  disclaimer: DISCLAIMER_TEXT.en,
  lessThanOneDollar: 'less than $1',
  dollars: (amount) => `$${amount}`,
  lessThanOneDollarCompact: '<\u00A0$1',
  dollarsCompact: (amount, scale) => `$${amount}${scale === null ? '' : EN_DOLLAR_SCALE[scale]}`,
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
    tokenExtensions: 'Token extensions (Token-2022)',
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
      lowerBoundScan: (pools) => `Pools scanned: ${pools}; more pools with trades are listed, so this is a lower bound.`,
      lowerBoundPartial: (pools) => `Pools without data: ${pools}, so this is a lower bound.`,
      idleLeft: (amount) => `Left on the trusted side of these pools, not traded in the last 24 hours: ${amount} in all.`,
      idleUnknown: (top) =>
        `Not all of the money left in these pools could be read, so the liquidity may have been pulled: the score could be up to ${top}.`,
      noPools: 'CoinGecko lists no trading pool for this token on the DEXes it tracks, so there is nowhere to sell it.',
      noTrustedPair: (trustedQuotes) =>
        `No pool pairs it with a trusted token (${trustedQuotes}); there is no visible way to sell it ` +
        `for one of them.`,
      noActivePair: (trustedQuotes) =>
        `Pools pair it with trusted tokens (${trustedQuotes}), but none was traded in the last 24 hours; ` +
        `pools without trades are not counted, because their reserves can be stale or one-sided.`,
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
    authorityFromRpc: "CoinGecko left this field empty; the value was read from the token's mint account (Solana RPC).",
    issuerControlled: (category) =>
      `The token is an issuer-managed asset (CoinGecko category: ${category}, verified on ` +
      `GeckoTerminal); this authority is normal for such tokens, so it is not scored as risk.`,
    issuerUnknown: 'Whether an issuer manages the token could not be checked, so it is scored as risk.',
    tokenExtensions: {
      ...EN_EXTENSION_RISKS,
      value: (found) => `Token extensions: ${found}`,
      classic: 'This is a classic SPL token: its program has no token extensions.',
      feeSettings: (older, newer, epoch) =>
        `Fee settings: older ${older}, newer ${newer} (from epoch ${epoch}); the higher one is counted.`,
      feeCanChange: 'Whoever holds the fee authority can change this fee.',
      feeCanBeSet: 'There is no transfer fee now, but whoever holds the fee authority can set one.',
      delegateIssuer: (category) =>
        `The token is an issuer-managed asset (CoinGecko category: ${category}, verified on ` +
        'GeckoTerminal), so the permanent delegate sets no floor on the score.',
      hookCanBeSet: 'No transfer hook program is set yet, but whoever holds its authority can set one.',
      others: (names) => `Other extensions on the mint, not scored: ${names}.`,
      unreadable: (count, n) => `${count} ${plural(n, 'extension', 'extensions')} on the mint could not be read.`,
    },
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
  summaryRules: {
    exitLiquidity: (amount, atLeast, meaning) =>
      `Exit liquidity: ${atLeast ? 'at least ' : ''}${amount} (${meaning})`,
    noPools: 'No trading pools found for this token on known DEXes',
    noTrustedExit: 'No pool was found where you could sell the token for a trusted token such as SOL or USDC',
    noActiveExit:
      'There were no trades in the last 24 hours in the pools where you could sell the token for a trusted token such as SOL or USDC',
    pulledIdle: (amount) => `Money left in the pools you could sell into: ${amount}. No trades in the last 24 hours`,
    poolAge: (age) => `Token age: at least ${age}`,
    mintAuthorityOpen: 'Minting is still open: whoever holds that right can create new tokens at any time',
    freezeAuthorityOpen: 'Freezing is still possible: whoever holds that right can freeze the tokens in your wallet',
    tokenExtensions: EN_EXTENSION_RISKS,
    holderConcentration: (share) => `Share held by the top 10 wallets: ${share}`,
    sellPressurePools: (share) => `Share of sells in the last 24 hours: ${share}`,
    sellPressureTrades: (share, window) => `Share of sells in recent trades: ${share} (last ${window})`,
    volumeToLiquidity: (volume, direction) =>
      direction === 'high'
        ? `24h trading volume: ${volume}; unusually high for the money in the pools, which can mean fake trading`
        : `24h trading volume: ${volume}; very low for the money in the pools, so buyers may be hard to find`,
    priceChange24h: (change) => `24h price change: ${change}`,
    gtScore: (score) => `GeckoTerminal trust score: ${score}/100`,
    communityReports: (count) => `Suspicious reports from users: ${count}`,
    gtScoreDetails: (lowOnes) => `Low GeckoTerminal sub-scores: ${lowOnes}`,
  },
  factName: {
    exitLiquidity: 'Exit liquidity',
    poolAge: 'Token age',
    // The summary's own plain words (topic), so the label never names one thing two ways.
    mintAuthority: 'Minting right',
    freezeAuthority: 'Freezing right',
    tokenExtensions: 'Token extensions',
    holderConcentration: 'Top 10 wallets',
    sellPressureTrades: 'Sells, recent trades',
    sellPressurePools: 'Sells, last 24 hours',
    volumeToLiquidity: 'Volume vs. exit liquidity',
    priceChange24h: '24h price change',
    gtScore: 'GeckoTerminal trust score',
    communityReports: 'Community reports',
    gtScoreDetails: 'Low GeckoTerminal sub-scores',
  },
  factTerm: { mintAuthority: 'mint authority', freezeAuthority: 'freeze authority', tokenExtensions: 'Token-2022' },
  factValues: {
    atLeast: (value) => `at least ${value}`,
    noPools: 'no pools found',
    noTrustedExit: 'no SOL or USDC pool',
    noActiveExit: 'no trades in 24 hours',
    pulledIdle: (amount) => `${amount} left, no trades in 24 hours`,
    noTrades: 'no trades in the last 24 hours',
    authority: (open) => (open ? 'open' : 'closed'),
    extensions: {
      none: 'none',
      permanentDelegate: 'permanent delegate',
      transferFee: (fee) => `${fee} transfer fee`,
      transferHook: 'transfer hook',
      nonTransferable: 'cannot be transferred',
      frozenByDefault: 'accounts start frozen',
    },
    // No space breaks inside an amount and its word: a narrow row wraps at the slash.
    volumeAndLiquidity: (volume, liquidity) => `${volume}\u00A0volume / ${liquidity}\u00A0liquidity`,
    outOf100: (score) => `${score}/100`,
    noLowSubScores: 'none',
  },
  factFloorNote: (reason, minScore) => `Score at least ${minScore}: ${reason}.`,
  factLabels: { source: 'Source', rule: 'Rule', threshold: 'Threshold' },
  confidenceNote: ({ confidence, range }) =>
    `Share of the check that could be run: ${confidence}.` +
    (range ? ` Depending on the missing data, the score could be anywhere from ${range.min} to ${range.max}.` : ''),
};

export const REPORT_TEXT: Readonly<Record<ReportLanguage, ReportWording>> = { tr: TR, en: EN };
