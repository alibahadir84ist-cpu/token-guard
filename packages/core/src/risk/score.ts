/**
 * Combines findings into the 0-100 risk score.
 *
 * - score: weighted average of the rules that had data (Σ weight·level / Σ known weight × 100).
 * - range: min treats every unknown rule as no risk, max as maximum risk (level 1); a floor of an
 *   unknown rule also lifts max, because the missing data could have triggered it, and so does the
 *   possible floor of a known rule whose data is partly missing (`Finding.possibleFloor`).
 * - confidence: share of the total weight that had data.
 * - floors: a triggered floor lifts score, min and max to at least its minScore.
 */
import type { FloorReason, RiskBand, RiskConfig } from './config';
import type { Finding, RuleId } from './types';

/** Levels are on a 0..1 scale; an unknown rule can contribute at most this much. */
const MAX_LEVEL = 1;
const PERCENT = 100;

export interface ScoreSummary {
  score: number | null;
  band: RiskBand | null;
  confidence: number;
  range: { min: number; max: number };
  floorsApplied: Array<{ ruleId: RuleId; minScore: number; reason: FloorReason }>;
}

export function computeScore(findings: readonly Finding[], config: RiskConfig): ScoreSummary {
  const totalWeight = findings.reduce((sum, f) => sum + f.weight, 0);
  const known = findings.filter((f) => f.level !== null);
  const knownWeight = known.reduce((sum, f) => sum + f.weight, 0);
  const riskPoints = known.reduce((sum, f) => sum + (f.points ?? 0), 0);
  const unknownWeight = totalWeight - knownWeight;

  const floorsApplied = findings.flatMap((f) =>
    f.floor?.triggered
      ? [{ ruleId: f.ruleId, minScore: f.floor.minScore, reason: f.floor.reason }]
      : [],
  );
  const triggeredFloor = Math.max(0, ...floorsApplied.map((f) => f.minScore));
  const possibleFloor = Math.max(
    0,
    ...findings.filter((f) => f.level === null && f.floor).map((f) => f.floor?.minScore ?? 0),
    ...findings.map((f) => f.possibleFloor?.minScore ?? 0),
  );

  if (totalWeight <= 0) {
    return { score: null, band: null, confidence: 0, range: { min: 0, max: 0 }, floorsApplied };
  }

  const rawScore = knownWeight > 0 ? (riskPoints / knownWeight) * PERCENT : null;
  const rawMin = (riskPoints / totalWeight) * PERCENT;
  const rawMax = ((riskPoints + unknownWeight * MAX_LEVEL) / totalWeight) * PERCENT;

  const score = rawScore === null ? null : Math.round(Math.max(rawScore, triggeredFloor));
  const min = Math.round(Math.max(rawMin, triggeredFloor));
  const max = Math.round(Math.max(rawMax, triggeredFloor, possibleFloor));

  return {
    score,
    band: score === null ? null : bandOf(score, config),
    confidence: knownWeight / totalWeight,
    range: { min, max },
    floorsApplied,
  };
}

export function bandOf(score: number, config: RiskConfig): RiskBand {
  const match = config.bands.find((entry) => score >= entry.minScore);
  return match?.band ?? config.bands[config.bands.length - 1]?.band ?? 'low';
}
