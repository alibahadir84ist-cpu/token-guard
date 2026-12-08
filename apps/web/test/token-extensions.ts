/**
 * The demo recordings (fixtures/demo) were made before the token extensions rule existed, so their
 * labels leave its row out. For tests of that row only, these helpers add a tokenExtensions finding
 * to a recorded assessment, shaped as the engine writes it (packages/core/src/risk/rules.ts). The
 * recordings themselves are never changed.
 */
import type { Finding, RiskAssessment } from '@token-guard/core/browser';

/** A delegate address for the tests; any base58 address works here. */
export const TEST_DELEGATE = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';

const WEIGHT = 12;
const DELEGATE_FLOOR = 80;

function extensionsFinding(address: string, risky: boolean): Finding {
  return {
    ruleId: 'tokenExtensions',
    extra: false,
    status: risky ? 'risk' : 'ok',
    level: risky ? 1 : 0,
    weight: WEIGHT,
    points: risky ? WEIGHT : 0,
    measured: {
      tokenProgram: risky ? 'spl-token-2022' : 'spl-token',
      extensions: risky ? 'permanentDelegate, metadataPointer' : '',
      unreadableExtensions: 0,
      permanentDelegate: risky ? TEST_DELEGATE : null,
      transferFeePercent: null,
      transferFeeLevel: null,
      transferFeeOlderPercent: null,
      transferFeeNewerPercent: null,
      transferFeeNewerEpoch: null,
      transferFeeAuthority: null,
      transferHookProgram: null,
      transferHookAuthority: null,
      nonTransferable: false,
      defaultAccountState: null,
    },
    threshold: null,
    step: null,
    floor: { minScore: DELEGATE_FLOOR, triggered: risky, reason: 'PERMANENT_DELEGATE' },
    sources: [{ endpointId: 'solana-rpc-mint-account', path: `getAccountInfo/${address}`, fields: ['extensions'] }],
    notes: [],
  };
}

/** The recording as if its mint account had been read: a classic SPL Token mint, so no extensions. */
export function withClassicMint(assessment: RiskAssessment): RiskAssessment {
  return { ...assessment, findings: [...assessment.findings, extensionsFinding(assessment.address, false)] };
}

/** The recording with a Token-2022 permanent delegate on its mint (the finding only; the score stays as recorded). */
export function withPermanentDelegate(assessment: RiskAssessment): RiskAssessment {
  return { ...assessment, findings: [...assessment.findings, extensionsFinding(assessment.address, true)] };
}
