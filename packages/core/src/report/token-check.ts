/**
 * What one token check gives a client (the API's answer): the headline figures and the same report
 * in every language, so a client can switch language without a new request. Node-free: the web app
 * reads these types through the browser entry.
 */
import type { RiskBand } from '../risk/config';
import type { RiskAssessment } from '../risk/types';
import type { ReportLanguage } from './glossary';
import { buildReport, type TokenReport } from './report';

export interface TokenCheck {
  address: string;
  name: string | null;
  symbol: string | null;
  /** 0-100; null when no rule had data. */
  score: number | null;
  band: RiskBand | null;
  /** Share of the total rule weight that had data (0..1). */
  confidence: number;
  range: { min: number; max: number };
  /** Keyless fallback: less data and slow checks. A client must show it, never hide it. */
  limitedMode: boolean;
  fetchedAt: string;
  reports: Record<ReportLanguage, TokenReport>;
}

/** Pure: the assessment's figures and its report in every language. */
export function toTokenCheck(assessment: RiskAssessment): TokenCheck {
  return {
    address: assessment.address,
    name: assessment.name,
    symbol: assessment.symbol,
    score: assessment.score,
    band: assessment.band,
    confidence: assessment.confidence,
    range: { ...assessment.range },
    limitedMode: assessment.limitedMode.active,
    fetchedAt: assessment.fetchedAt,
    reports: { tr: buildReport(assessment, 'tr'), en: buildReport(assessment, 'en') },
  };
}
