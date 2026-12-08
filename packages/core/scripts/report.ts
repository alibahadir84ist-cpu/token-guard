/**
 * Prints Token Guard reports in Turkish and English: the plain summary by default, the full report
 * (sources, rules, thresholds, confidence and range, sell-pressure details) with --details.
 *
 * Usage (from repo root):
 *   npm run report -- <token-address> [more addresses...] [--lang=tr|en] [--details] [--max-pages=N]
 *   npm run report -- --from=<assessments.json> [--lang=tr|en] [--details]
 *
 * --from renders saved `npm run assess -- <addresses> --json` output again without calling the API,
 * so the TR and EN reports of a token show the same figures.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  InvalidAddressError,
  REPORT_LANGUAGES,
  assessToken,
  buildReport,
  createClientFromEnv,
  createSolanaRpcFromEnv,
  fetchRawTokenSnapshot,
  keylessReason,
  loadRootEnv,
  renderReportText,
  type RiskAssessment,
} from '../src/index';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const option = (name: string) => {
    const arg = args.find((candidate) => candidate.startsWith(`--${name}=`));
    return arg === undefined ? undefined : arg.slice(name.length + 3);
  };
  const lang = option('lang');
  const languages = lang === undefined ? REPORT_LANGUAGES : REPORT_LANGUAGES.filter((l) => l === lang);
  if (languages.length === 0) throw new Error(`--lang must be one of: ${REPORT_LANGUAGES.join(', ')}`);
  const details = args.includes('--details');
  const from = option('from');
  const maxPages = option('max-pages');

  const assessments = from
    ? readAssessments(from)
    : await fetchAssessments(
        args.filter((arg) => !arg.startsWith('--')),
        maxPages === undefined ? undefined : Number(maxPages),
      );

  for (const assessment of assessments) {
    for (const language of languages) {
      console.log('');
      console.log('='.repeat(100));
      console.log(renderReportText(buildReport(assessment, language), { details }));
    }
  }
}

/** Reads `assess --json` output. A path is resolved from the directory npm was started in. */
function readAssessments(file: string): RiskAssessment[] {
  const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const list = Array.isArray(parsed) ? parsed : [parsed];
  for (const entry of list) {
    if (typeof entry !== 'object' || entry === null || !Array.isArray((entry as { findings?: unknown }).findings)) {
      throw new Error(`${file} does not hold assessments (run: npm run assess -- <address> --json)`);
    }
  }
  return list as RiskAssessment[];
}

async function fetchAssessments(addresses: string[], maxPoolPages: number | undefined): Promise<RiskAssessment[]> {
  if (addresses.length === 0) throw new Error('Give at least one token address, or --from=<file>.');
  loadRootEnv(import.meta.dirname);
  const client = createClientFromEnv();
  if (client.mode === 'keyless') {
    console.warn(
      [
        '',
        `!! LIMITED MODE: ${keylessReason()}. Using the keyless public API (DEV ONLY).`,
        `!! Requests are paced to ${client.rateLimitPerMinute}/min (public per-IP limit): a scan takes minutes.`,
        '',
      ].join('\n'),
    );
  }
  const solanaRpc = createSolanaRpcFromEnv();
  if (!solanaRpc) {
    console.warn('Note: SOLANA_RPC_URL is not set; the token extensions stay unknown, and so does an authority that CoinGecko leaves empty.');
  }
  const results: RiskAssessment[] = [];
  for (const address of addresses) {
    const snapshot = await fetchRawTokenSnapshot(client, address, {
      ...(maxPoolPages ? { maxPoolPages } : {}),
      solanaRpc,
    });
    results.push(assessToken(snapshot));
  }
  return results;
}

main().catch((error: unknown) => {
  if (error instanceof InvalidAddressError) {
    console.error(error.message);
  } else {
    console.error('Unexpected failure:', error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 1;
});
