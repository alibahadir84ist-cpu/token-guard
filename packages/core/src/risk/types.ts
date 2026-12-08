import type { ClientMode } from '../coingecko/client';
import type { UnavailableReason } from '../coingecko/snapshot';
import type { FloorReason, RiskBand, RiskConfig, ThresholdUnit } from './config';

export type RuleId = keyof RiskConfig['rules'];

/**
 * `risk`: the rule found a risk (level > 0). `ok`: data present, no risk found.
 * `info`: relevant fact that is not scored as risk (e.g. issuer-controlled authority).
 * `unknown`: data missing; the rule is left out of the score and widens the uncertainty range.
 */
export type FindingStatus = 'risk' | 'ok' | 'info' | 'unknown';

export type UnknownReason =
  | UnavailableReason
  | 'missing_field'
  | 'insufficient_sample'
  | 'not_applicable'
  /** The data came, but a part the rule needs could not be read (e.g. an extension the node could not decode). */
  | 'unreadable';

export type NoteCode =
  | 'ISSUER_CONTROLLED'
  | 'ISSUER_STATUS_UNKNOWN'
  /** CoinGecko left the authority empty; the value comes from the mint account (Solana RPC). */
  | 'AUTHORITY_FROM_RPC'
  /** What exit liquidity means; params.trustedQuotes lists the counted counterpart symbols. */
  | 'EXIT_LIQUIDITY_DEFINITION'
  /** Pools left out of exit liquidity because their counterpart is not a trusted quote token. */
  | 'POOLS_NOT_COUNTED'
  /** Trusted-pair pools left out of exit liquidity because they were not traded in the last 24 hours. */
  | 'INACTIVE_POOLS_NOT_COUNTED'
  /** Some trusted-pair pools had no composition or no readable volume: exit liquidity is a lower bound. */
  | 'EXIT_LIQUIDITY_PARTIAL'
  /** The scan stopped before every pool the rule needs was fetched (`scope`: active pools or all pools). */
  | 'POOL_SCAN_INCOMPLETE'
  | 'AGE_IS_LOWER_BOUND'
  | 'TRADES_WINDOW'
  /** The latest trades cover less than the configured window: they only support the pool counts. */
  | 'TRADES_SUPPORTING_ONLY'
  | 'ANOMALOUS_TRADES_SKIPPED'
  | 'POOL_COUNTS_WINDOW'
  | 'TOP_HOLDERS_MAY_BE_EXCHANGES_OR_POOLS'
  | 'HOLDERS_FROM_TOP_HOLDERS'
  | 'MEASURED_IN_POOL';

export type NoteScalar = string | number | boolean | null;
export type NoteParam = NoteScalar | ReadonlyArray<Readonly<Record<string, NoteScalar>>>;

/** A structured remark; the report generator turns code + params into TR/EN text. */
export interface Note {
  code: NoteCode;
  params?: Record<string, NoteParam>;
}

/** The configured step that set a rule's level, so a report can word the threshold in its own language. */
export interface ThresholdStep {
  compare: 'below' | 'atLeast';
  threshold: number;
  unit: ThresholdUnit;
  level: number;
}

/** Where a figure came from: endpoint, request path and the response fields that were read. */
export interface SourceRef {
  endpointId: string;
  path: string;
  fields: string[];
}

export interface Finding {
  ruleId: RuleId;
  extra: boolean;
  status: FindingStatus;
  /** 0..1; null when unknown. */
  level: number | null;
  weight: number;
  /** weight × level; null when unknown. */
  points: number | null;
  /** The values the rule used, exactly as computed. */
  measured: Record<string, NoteScalar>;
  /** The configured threshold that set the level, e.g. "below 10000 usd -> 1"; null when none matched. */
  threshold: string | null;
  /** The same matched step, structured; null when none matched. */
  step: ThresholdStep | null;
  /**
   * Score floor this rule can impose: the matched one when triggered, otherwise the strongest one
   * configured (an unknown rule's floor lifts the top of the range).
   */
  floor: { minScore: number; triggered: boolean; reason: FloorReason } | null;
  /**
   * A stronger floor a known finding could still reach with the data it lacks (e.g. pulled liquidity
   * in idle pools that could not all be read). It never changes the score; it lifts the top of the range.
   */
  possibleFloor?: { minScore: number; reason: FloorReason };
  sources: SourceRef[];
  notes: Note[];
  unknownReason?: UnknownReason;
}

export interface RiskAssessment {
  network: string;
  address: string;
  name: string | null;
  symbol: string | null;
  mode: ClientMode;
  /**
   * Limited mode = keyless fallback. Must be shown prominently in the UI and the report
   * (worded "limited mode" in English), never applied silently.
   */
  limitedMode: { active: boolean };
  /** Every section that could not be fetched, with the reason. */
  unavailableSources: Array<{ endpointId: string; reason: UnavailableReason; detail: string }>;
  fetchedAt: string;
  assessedAt: string;
  /** 0-100 based on the rules with data; null when no rule had data. */
  score: number | null;
  band: RiskBand | null;
  /** Share of the total rule weight that had data (0..1). */
  confidence: number;
  /** Score if every unknown rule were no-risk (min) or maximum risk (max), floors included. */
  range: { min: number; max: number };
  /** Floors that lifted the score, if any, with the reason to show (e.g. VERY_NEW_TOKEN). */
  floorsApplied: Array<{ ruleId: RuleId; minScore: number; reason: FloorReason }>;
  findings: Finding[];
  configVersion: string;
  attribution: { text: string; url: string };
  disclaimer: 'NOT_INVESTMENT_ADVICE';
}
