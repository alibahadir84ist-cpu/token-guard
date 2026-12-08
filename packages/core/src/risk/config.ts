/**
 * Token Guard risk configuration: the ONLY place that holds rule weights, thresholds and floors.
 * Rule code reads every tuning number from here; the report shows which threshold matched,
 * so every point of the score can be traced back to a line in this file.
 */
import type { ClientMode } from '../coingecko/client';

/** Units of configured thresholds; the report generator words each one in the reader's language. */
export type ThresholdUnit =
  | 'usd'
  | 'days'
  | '%'
  | 'share'
  | 'ratio'
  | 'points'
  | 'reports'
  | 'sub-scores';

/** Ordered thresholds; the first step that matches sets the rule's risk level (0 = none, 1 = max). */
export interface StepTable {
  /** `below`: matches when value < threshold. `atLeast`: matches when value >= threshold. */
  readonly compare: 'below' | 'atLeast';
  readonly steps: ReadonlyArray<{ readonly threshold: number; readonly level: number }>;
  /** Unit of the measured value, shown next to the matched threshold. */
  readonly unit: ThresholdUnit;
}

/** Why a floor lifted the score; the report generator turns it into TR/EN text. */
export type FloorReason =
  /** Exit liquidity is practically gone although active trusted-pair pools exist ("liquidity pulled"). */
  | 'LIQUIDITY_PULLED'
  /** CoinGecko lists no trading pool for the token at all, so there is nowhere to sell it. */
  | 'NO_POOLS'
  /** No pool is paired with a trusted quote token at all, so there is no exit to measure. */
  | 'NO_TRUSTED_EXIT'
  /** Trusted-pair pools exist, but none was traded in the last 24 hours, so none counts as an exit. */
  | 'NO_ACTIVE_EXIT'
  | 'LOW_EXIT_LIQUIDITY'
  | 'OPEN_MINT_AUTHORITY'
  | 'OPEN_FREEZE_AUTHORITY'
  /** A Token-2022 permanent delegate can move or burn the token from any wallet. */
  | 'PERMANENT_DELEGATE'
  | 'VERY_NEW_TOKEN';

/** When a rule's level reaches `minLevel`, the final score is at least `minScore`. */
export interface ScoreFloor {
  readonly minLevel: number;
  readonly minScore: number;
  readonly reason: FloorReason;
}

/** A floor set by a situation rather than by a measured value. */
export interface FixedFloor {
  readonly minScore: number;
  readonly reason: FloorReason;
}

/**
 * Floors set directly by a measured value. Steps go from the strongest (smallest `below`) up;
 * the first step whose `below` the value is under applies, with its own reason.
 */
export interface ValueFloors {
  readonly unit: ThresholdUnit;
  readonly steps: ReadonlyArray<{
    readonly below: number;
    readonly minScore: number;
    readonly reason: FloorReason;
  }>;
}

export interface RuleSettings {
  readonly weight: number;
  /** Extra signal (added beyond the original brief): starts with a low weight until validated. */
  readonly extra: boolean;
  readonly floor?: ScoreFloor;
}

export type RiskBand = 'low' | 'moderate' | 'high' | 'critical';

export interface RiskConfig {
  readonly version: string;
  /** Highest first; a score gets the first band whose minScore it reaches. */
  readonly bands: ReadonlyArray<{ readonly band: RiskBand; readonly minScore: number }>;
  /** Upper bound for the weight of any extra signal (enforced by tests). */
  readonly maxExtraWeight: number;
  /** The CoinGecko client: its request budget and cache time. Neither changes a score. */
  readonly coingecko: {
    /**
     * Requests per minute by client mode, unless COINGECKO_RATE_LIMIT_PER_MIN is set. Keyless requests
     * are capped further to the measured public per-IP pace (KEYLESS_RATE_LIMIT_PER_MINUTE in
     * coingecko/client.ts).
     */
    readonly rateLimitPerMinute: Readonly<Record<ClientMode, number>>;
    /** An identical request is answered from the cache for this long. */
    readonly cacheTtlSeconds: number;
  };
  /** The Solana RPC client: one request budget for the whole server. It never changes a score. */
  readonly solanaRpc: {
    /** Requests per second across every check and scan, unless SOLANA_RPC_RPS is set. */
    readonly requestsPerSecond: number;
    /** Wait before the one retry after an HTTP 429 without a usable Retry-After. */
    readonly retryAfterMs: number;
    /** The longest Retry-After honoured; a longer one is cut to this. */
    readonly maxRetryAfterMs: number;
  };
  /** What the short report summary shows; the details always show every finding. */
  readonly summary: {
    /** Below this confidence the summary says that some data is missing. */
    readonly minConfidence: number;
    /**
     * Rules whose findings need technical background to read. The summary lists such a finding only
     * when it changes the band, i.e. when the band would differ if the rule had found no risk.
     */
    readonly technicalRules: ReadonlyArray<keyof RiskConfig['rules']>;
  };
  /** How the label (the web page's "Token Facts") marks each finding's row. Neither changes a score. */
  readonly facts: {
    /**
     * A risk is marked severe (✕) when it triggers a score floor or its level (0..1) reaches this;
     * every other risk is marked caution (!).
     */
    readonly severeLevel: number;
  };
  /**
   * The token pools scan. The endpoint lists pools traded in the last 24 hours ("active") before the
   * rest (measured, not documented: docs/endpoints.md, Note 9), so the scan stops after the first
   * page that holds an inactive pool, or at the page budget.
   */
  readonly poolScan: {
    /** Page budget per client mode (20 pools a page). */
    readonly maxPages: Readonly<Record<ClientMode, number>>;
    /**
     * A pool whose 24h volume (USD) is known and at most this is inactive: its reserve can be stale or
     * one-sided, so it never counts as exit liquidity. A pool without a readable volume is not
     * inactive but unknown: it is not counted either, does not stop the scan, and makes exit
     * liquidity a lower bound.
     */
    readonly inactiveMaxVolumeUsd: number;
  };
  /** The wallet scan (POST /api/scan): which of a wallet's tokens are checked, and how fast. No score changes. */
  readonly walletScan: {
    /**
     * Most tokens one scan checks, by client mode. A wallet with more gets its largest holdings by
     * dollar value checked, and the page says how many were left out.
     */
    readonly maxTokens: Readonly<Record<ClientMode, number>>;
    /** Addresses per call of the token price endpoint, by client mode (the documented maximum). */
    readonly priceBatchSize: Readonly<Record<ClientMode, number>>;
    /** Token checks the server runs at the same time, over every scan; the rest wait in line. */
    readonly concurrentChecks: Readonly<Record<ClientMode, number>>;
    /** A finished token check is reused by scans for this long; its label shows when its data was read. */
    readonly checkCacheTtlSeconds: number;
    /** Scans one client IP may start per minute, unless API_SCAN_RATE_LIMIT_PER_MIN is set. */
    readonly scansPerMinute: number;
  };
  readonly exitLiquidity: {
    /**
     * Counterpart tokens a holder can sell into ("exit"). Only pools paired with one of these count,
     * and only the counterpart side of their reserve. Matched by mint address, never by symbol
     * (symbols can be copied). Each mint was checked with the token info endpoint.
     */
    readonly trustedQuoteTokens: ReadonlyArray<{ readonly symbol: string; readonly mint: string }>;
  };
  readonly issuerControl: {
    /** CoinGecko category names (from /coins/{id}) marking an issuer-controlled asset. Case-insensitive regex sources. */
    readonly issuerCategoryPatterns: readonly string[];
    /** Category names that match an issuer pattern but are not issuer-controlled assets (e.g. "Stablecoin Issuer"). */
    readonly issuerCategoryExceptions: readonly string[];
    /** If any of the token's categories matches one of these, the exemption never applies. */
    readonly disqualifyingCategoryPatterns: readonly string[];
    /** Also require GeckoTerminal verification (`gt_verified`) for the exemption. */
    readonly requireGtVerified: boolean;
    /** Risk level of an open authority on an issuer-controlled token (reported as "info"). */
    readonly issuerControlledLevel: number;
  };
  readonly rules: {
    readonly exitLiquidity: RuleSettings & {
      readonly table: StepTable;
      /** Floors by the measured exit liquidity: a pulled or a thin exit. */
      readonly exitFloors: ValueFloors;
      /**
       * Floors for an exit that is missing rather than pulled. Exit liquidity is 0 in each case; the
       * floor here replaces the exitFloors step that 0 matches, which stays for pulled liquidity.
       */
      readonly missingExitFloors: {
        /** CoinGecko lists no trading pool for the token: an empty list, or 404 for a known token. */
        readonly noPools: FixedFloor;
        /** Pools exist, but none is paired with a trusted quote token. */
        readonly noTrustedPair: FixedFloor;
        /** Trusted-pair pools exist, but none was traded in the last 24 hours. */
        readonly noActivePair: FixedFloor;
      };
    };
    readonly poolAge: RuleSettings & { readonly table: StepTable; readonly ageFloors: ValueFloors };
    readonly mintAuthority: RuleSettings & { readonly openLevel: number };
    readonly freezeAuthority: RuleSettings & { readonly openLevel: number };
    /**
     * Token-2022 extensions on the mint account (Solana RPC). The rule's level is the highest level of
     * the extensions found; an SPL Token mint has none.
     */
    readonly tokenExtensions: RuleSettings & {
      /**
       * A permanent delegate can move or burn the token from any wallet: its level and its floor. On a
       * verified issuer-controlled token (`issuerControl`, as for the authorities) it has
       * `issuerControlledLevel` and no floor; that level stays under `facts.severeLevel`, so it is a !.
       */
      readonly permanentDelegate: {
        readonly level: number;
        readonly issuerControlledLevel: number;
        readonly floor: FixedFloor;
      };
      /** The transfer fee in percent: the higher of the two fee settings, so a raise already set counts. */
      readonly transferFee: StepTable;
      /** A transfer hook program is set: it runs on every transfer and can make a sale fail. */
      readonly transferHookLevel: number;
      /** The token cannot be moved out of the account that holds it. */
      readonly nonTransferableLevel: number;
      /** Every new token account starts frozen until the freeze authority thaws it. */
      readonly frozenByDefaultLevel: number;
    };
    readonly holderConcentration: RuleSettings & { readonly table: StepTable };
    readonly sellPressureTrades: RuleSettings & {
      readonly minDirectionalTrades: number;
      /**
       * When the latest trades span less than `belowSeconds`, the 24h pool counts are the main
       * sell-pressure source and the trades only support them, with this lower weight.
       */
      readonly shortWindow: { readonly belowSeconds: number; readonly weight: number };
      readonly table: StepTable;
    };
    readonly sellPressurePools: RuleSettings & {
      readonly minTransactions: number;
      readonly table: StepTable;
    };
    readonly volumeToLiquidity: RuleSettings & { readonly high: StepTable; readonly low: StepTable };
    readonly priceChange24h: RuleSettings & { readonly table: StepTable };
    readonly gtScore: RuleSettings & { readonly table: StepTable };
    readonly communityReports: RuleSettings & { readonly table: StepTable };
    readonly gtScoreDetails: RuleSettings & {
      readonly lowSubscoreBelow: number;
      readonly table: StepTable;
    };
  };
}

export const RISK_CONFIG: RiskConfig = {
  version: '2026-12-06.2',
  bands: [
    { band: 'critical', minScore: 75 },
    { band: 'high', minScore: 50 },
    { band: 'moderate', minScore: 25 },
    { band: 'low', minScore: 0 },
  ],
  maxExtraWeight: 3,
  coingecko: {
    // Pro: the hackathon key is on the Analyst plan (500 calls a minute, 500,000 a month); 400 leaves
    // headroom. Keyless: 30, which the client caps further to the measured public pace (4 a minute).
    rateLimitPerMinute: { pro: 400, keyless: 30 },
    cacheTtlSeconds: 60,
  },
  solanaRpc: {
    // Helius's free plan allows 10 requests a second; 8 leaves headroom.
    requestsPerSecond: 8,
    retryAfterMs: 1_000,
    maxRetryAfterMs: 5_000,
  },
  summary: {
    minConfidence: 0.8,
    // GeckoTerminal's own scores and the volume/liquidity ratio need background to read.
    technicalRules: ['gtScoreDetails', 'gtScore', 'volumeToLiquidity'],
  },
  facts: {
    // A rule at three quarters of its worst level or above, or one that sets a minimum score, is a
    // strong sign on its own.
    severeLevel: 0.75,
  },

  poolScan: {
    // Pro: measured on 2026-12-05, Bonk's active pools end on page 11 and JUP's on page 13, so 20 pages
    // leave room; USDC has more active pools than that and stays a lower bound (far above every
    // threshold). Keyless: 3 pages, because the public API is paced to a few calls a minute.
    maxPages: { pro: 20, keyless: 3 },
    inactiveMaxVolumeUsd: 0,
  },

  walletScan: {
    // Pro: a token check makes up to 27 calls, so 25 tokens stay under 700 calls, under two minutes
    // of the 400-a-minute budget. Keyless: the public API takes 4 calls a minute and one check up to
    // 8, so even 3 tokens take about 6 minutes.
    maxTokens: { pro: 25, keyless: 3 },
    // docs/endpoints.md: up to 100 addresses a call on the Analyst plan, 30 on the public API.
    priceBatchSize: { pro: 100, keyless: 30 },
    concurrentChecks: { pro: 4, keyless: 1 },
    checkCacheTtlSeconds: 300,
    scansPerMinute: 1,
  },

  exitLiquidity: {
    trustedQuoteTokens: [
      // Wrapped SOL (the mint every SOL-paired pool uses).
      { symbol: 'SOL', mint: 'So11111111111111111111111111111111111111112' },
      // Token info: symbol USDC, coingecko_coin_id "usd-coin", gt_verified true.
      { symbol: 'USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
      // Token info: symbol USDT, coingecko_coin_id "tether", gt_verified true (checked 2026-12-05).
      { symbol: 'USDT', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' },
      // Liquid staking SOL. Each mint checked both ways on 2026-12-05: token info gave the symbol,
      // the coin id and gt_verified true, and /coins/{id} lists the same mint under platforms.solana.
      // Coin id "jito-staked-sol".
      { symbol: 'JitoSOL', mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn' },
      // Coin id "blazestake-staked-sol".
      { symbol: 'bSOL', mint: 'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1' },
      // Coin id "msol".
      { symbol: 'mSOL', mint: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So' },
      // Coin id "jupiter-staked-sol".
      { symbol: 'JupSOL', mint: 'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v' },
    ],
  },

  issuerControl: {
    issuerCategoryPatterns: ['stablecoin', '^wrapped-tokens$', '^bridged[- ]', '^tokenized '],
    issuerCategoryExceptions: ['issuer'],
    disqualifyingCategoryPatterns: ['meme'],
    requireGtVerified: true,
    issuerControlledLevel: 0,
  },

  rules: {
    // Exit liquidity: USD value of the trusted counterpart side (exitLiquidity.trustedQuoteTokens)
    // summed over the token's active pools (poolScan). The token's own side is never counted, so an
    // inflated pair price cannot add to it.
    exitLiquidity: {
      weight: 20,
      extra: false,
      table: {
        compare: 'below',
        unit: 'usd',
        steps: [
          { threshold: 10_000, level: 1 },
          { threshold: 50_000, level: 0.75 },
          { threshold: 250_000, level: 0.5 },
          { threshold: 1_000_000, level: 0.25 },
        ],
      },
      // Below 1,000 $ the exit is practically gone (LIQUIDITY_PULLED): at least 80, which is in the
      // critical band ("very high risk"). Below 10,000 $: at least 50.
      exitFloors: {
        unit: 'usd',
        steps: [
          { below: 1_000, minScore: 80, reason: 'LIQUIDITY_PULLED' },
          { below: 10_000, minScore: 50, reason: 'LOW_EXIT_LIQUIDITY' },
        ],
      },
      // An exit that never existed or sits idle is not a pull: at least 60, the high band. The 80 of
      // the critical band stays for pulled liquidity alone.
      missingExitFloors: {
        noPools: { minScore: 60, reason: 'NO_POOLS' },
        noTrustedPair: { minScore: 60, reason: 'NO_TRUSTED_EXIT' },
        noActivePair: { minScore: 60, reason: 'NO_ACTIVE_EXIT' },
      },
    },
    // Age of the oldest pool_created_at among all scanned pools.
    poolAge: {
      weight: 15,
      extra: false,
      table: {
        compare: 'below',
        unit: 'days',
        steps: [
          { threshold: 1, level: 1 },
          { threshold: 7, level: 0.75 },
          { threshold: 30, level: 0.5 },
          { threshold: 90, level: 0.25 },
        ],
      },
      // "Very new token": a minimum score by age, whatever the other rules say.
      ageFloors: {
        unit: 'days',
        steps: [
          { below: 1, minScore: 50, reason: 'VERY_NEW_TOKEN' },
          { below: 7, minScore: 30, reason: 'VERY_NEW_TOKEN' },
        ],
      },
    },
    mintAuthority: {
      weight: 12,
      extra: false,
      openLevel: 1,
      floor: { minLevel: 1, minScore: 50, reason: 'OPEN_MINT_AUTHORITY' },
    },
    freezeAuthority: {
      weight: 12,
      extra: false,
      openLevel: 1,
      floor: { minLevel: 1, minScore: 60, reason: 'OPEN_FREEZE_AUTHORITY' },
    },
    // Token-2022 extensions, read from the mint account. As heavy as an open authority: each one hands
    // the issuer, or a program, a say over every holder's tokens. ✕ marks come from the levels
    // (facts.severeLevel); only a permanent delegate sets a floor (the user's decision, 2026-12-06).
    tokenExtensions: {
      weight: 12,
      extra: false,
      // Regulated issuers (PYUSD) keep this power for legal compliance: a caution there, not a floor
      // (the user's decision, 2026-12-06).
      permanentDelegate: { level: 1, issuerControlledLevel: 0.5, floor: { minScore: 80, reason: 'PERMANENT_DELEGATE' } },
      // A fee of 5% or more is a caution (!), 25% or more a strong sign (✕).
      transferFee: {
        compare: 'atLeast',
        unit: '%',
        steps: [
          { threshold: 25, level: 1 },
          { threshold: 5, level: 0.5 },
        ],
      },
      transferHookLevel: 0.5,
      nonTransferableLevel: 1,
      frozenByDefaultLevel: 1,
    },
    // Share of total supply held by the top 10 holders, in percent.
    holderConcentration: {
      weight: 15,
      extra: false,
      table: {
        compare: 'atLeast',
        unit: '%',
        steps: [
          { threshold: 80, level: 1 },
          { threshold: 60, level: 0.75 },
          { threshold: 40, level: 0.5 },
          { threshold: 25, level: 0.25 },
        ],
      },
    },
    // Sell share of USD volume in the latest trades (direction from from/to token address).
    sellPressureTrades: {
      weight: 5,
      extra: false,
      minDirectionalTrades: 10,
      // 300 trades can cover only seconds on a busy token: below 1 hour they only support.
      shortWindow: { belowSeconds: 3_600, weight: 1 },
      table: {
        compare: 'atLeast',
        unit: 'share',
        steps: [
          { threshold: 0.8, level: 1 },
          { threshold: 0.65, level: 0.5 },
        ],
      },
    },
    // Sell share of 24h transaction counts across exit pools, in the queried token's perspective.
    sellPressurePools: {
      weight: 5,
      extra: false,
      minTransactions: 20,
      table: {
        compare: 'atLeast',
        unit: 'share',
        steps: [
          { threshold: 0.7, level: 1 },
          { threshold: 0.6, level: 0.5 },
        ],
      },
    },
    // 24h volume / exit liquidity over the same exit pools: very high suggests wash trading,
    // very low an inactive market.
    volumeToLiquidity: {
      weight: 4,
      extra: false,
      high: {
        compare: 'atLeast',
        unit: 'ratio',
        steps: [
          { threshold: 50, level: 1 },
          { threshold: 20, level: 0.5 },
        ],
      },
      low: { compare: 'below', unit: 'ratio', steps: [{ threshold: 0.01, level: 0.5 }] },
    },
    // Absolute 24h price change of the queried token in the reference pool (highest exit liquidity).
    priceChange24h: {
      weight: 4,
      extra: false,
      table: {
        compare: 'atLeast',
        unit: '%',
        steps: [
          { threshold: 50, level: 1 },
          { threshold: 25, level: 0.5 },
          { threshold: 10, level: 0.25 },
        ],
      },
    },
    // CoinGecko / GeckoTerminal trust score (0-100).
    gtScore: {
      weight: 8,
      extra: false,
      table: {
        compare: 'below',
        unit: 'points',
        steps: [
          { threshold: 20, level: 1 },
          { threshold: 40, level: 0.75 },
          { threshold: 60, level: 0.5 },
          { threshold: 75, level: 0.25 },
        ],
      },
    },

    // ---- Extra signals (low weight until validated on real data) ----
    // Highest GeckoTerminal community "suspicious" report count among exit pools where the token is base.
    communityReports: {
      weight: 2,
      extra: true,
      table: {
        compare: 'atLeast',
        unit: 'reports',
        steps: [
          { threshold: 20, level: 1 },
          { threshold: 5, level: 0.5 },
        ],
      },
    },
    // Number of GT score sub-scores below lowSubscoreBelow.
    gtScoreDetails: {
      weight: 2,
      extra: true,
      lowSubscoreBelow: 20,
      table: {
        compare: 'atLeast',
        unit: 'sub-scores',
        steps: [
          { threshold: 3, level: 1 },
          { threshold: 2, level: 0.5 },
          { threshold: 1, level: 0.25 },
        ],
      },
    },
  },
};
