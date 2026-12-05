import { COINGECKO_ATTRIBUTION } from '../attribution';
import { ENDPOINTS } from '../coingecko/endpoints';
import type { RawTokenSnapshot } from '../coingecko/snapshot';
import { RISK_CONFIG, type RiskConfig } from './config';
import { buildPoolFacts, judgeIssuerControl, referencePool } from './facts';
import { RULES } from './rules';
import { computeScore } from './score';
import type { Finding, RiskAssessment, RuleId } from './types';

export interface AssessOptions {
  config?: RiskConfig;
  /** Reference time for ages; defaults to the snapshot's fetchedAt so results are reproducible. */
  now?: Date;
}

/** Runs every rule on a snapshot and combines the findings. Pure and deterministic. */
export function assessToken(snapshot: RawTokenSnapshot, options: AssessOptions = {}): RiskAssessment {
  const config = options.config ?? RISK_CONFIG;
  const now = options.now ?? new Date(snapshot.fetchedAt);
  const { sections } = snapshot;

  const pools =
    sections.topPools.status === 'ok'
      ? buildPoolFacts(sections.topPools.data.pools, {
          network: snapshot.network,
          token: snapshot.address,
          now,
          perspective: ENDPOINTS.topPools.poolFiguresPerspective,
          trustedQuoteMints: config.exitLiquidity.trustedQuoteTokens.map((quote) => quote.mint),
          inactiveMaxVolumeUsd: config.poolScan.inactiveMaxVolumeUsd,
          composition:
            sections.poolComposition.status === 'ok' ? sections.poolComposition.data.pools : null,
        })
      : null;

  const context = {
    snapshot,
    config,
    now,
    pools,
    reference: pools ? referencePool(pools) : null,
    issuer: judgeIssuerControl(snapshot, config.issuerControl),
  };
  const ruleIds = Object.keys(config.rules) as RuleId[];
  const findings: Finding[] = ruleIds.map((ruleId) => RULES[ruleId](context));
  const summary = computeScore(findings, config);

  const info = sections.tokenInfo.status === 'ok' ? sections.tokenInfo.data.data.attributes : null;
  const data = sections.tokenData.status === 'ok' ? sections.tokenData.data.data.attributes : null;

  return {
    network: snapshot.network,
    address: snapshot.address,
    name: info?.name ?? data?.name ?? null,
    symbol: info?.symbol ?? data?.symbol ?? null,
    mode: snapshot.mode,
    limitedMode: { active: snapshot.mode === 'keyless' },
    unavailableSources: Object.values(sections).flatMap((section) =>
      section.status === 'unavailable' && section.reason !== 'skipped'
        ? [{ endpointId: section.endpointId, reason: section.reason, detail: section.detail }]
        : [],
    ),
    fetchedAt: snapshot.fetchedAt,
    assessedAt: now.toISOString(),
    ...summary,
    findings,
    configVersion: config.version,
    attribution: { ...COINGECKO_ATTRIBUTION },
    disclaimer: 'NOT_INVESTMENT_ADVICE',
  };
}
