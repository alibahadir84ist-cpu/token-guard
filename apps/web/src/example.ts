/**
 * What a first visit shows before any check: the label of NIGHT at 09:25 UTC on 8 Dec 2026, three
 * days after its liquidity was pulled and a day after its pools stopped trading
 * (fixtures/demo/night-after-dec08-0925-pro.json, a saved `assess --json` run with the pro key and
 * Solana RPC, so every rule had data, the token extensions too), and the tokens the example chips
 * check live. The recording is built into a report here in the browser, by the same code the
 * API uses; no request is made for it.
 */
import { toTokenCheck, type RiskAssessment, type TokenCheck } from '@token-guard/core/browser';
import recording from '../../../fixtures/demo/night-after-dec08-0925-pro.json';

function onlyAssessment(run: unknown): RiskAssessment {
  if (!Array.isArray(run) || run.length !== 1) throw new Error('The example recording must hold one assessment');
  return run[0] as RiskAssessment;
}

export const EXAMPLE_CHECK: TokenCheck = toTokenCheck(onlyAssessment(recording));

export interface ExampleToken {
  label: string;
  address: string;
}

/** Checked live from the chips under the form. NIGHT is the token of the example label. */
export const EXAMPLE_TOKENS: readonly ExampleToken[] = [
  { label: 'Bonk', address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
  { label: 'Jupiter', address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
  { label: 'NIGHT', address: '7iEqGxiLxvZMBGRh2eUh65J72MTiSDZqwtdgBCJLeA22' },
];
