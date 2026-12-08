/**
 * Runs the risk engine on one or more Solana tokens and prints every finding with its source,
 * the threshold that matched and the notes, then a comparison table.
 *
 * Usage (from repo root):
 *   npm run assess -- <token-address> [more addresses...] [--json] [--max-pages=N]
 */
import {
  COINGECKO_ATTRIBUTION,
  EXIT_LIQUIDITY_TEXT,
  FLOOR_REASON_TEXT,
  InvalidAddressError,
  RISK_CONFIG,
  assessToken,
  createClientFromEnv,
  createSolanaRpcFromEnv,
  fetchRawTokenSnapshot,
  keylessReason,
  loadRootEnv,
  type Finding,
  type Note,
  type RiskAssessment,
} from '../src/index';

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const maxPagesArg = args.find((arg) => arg.startsWith('--max-pages='));
  const maxPoolPages = maxPagesArg ? Number(maxPagesArg.split('=')[1]) : undefined;
  const addresses = args.filter((arg) => !arg.startsWith('--'));
  if (addresses.length === 0) addresses.push(USDC_MINT);

  loadRootEnv(import.meta.dirname);
  const client = createClientFromEnv();
  if (client.mode === 'keyless') {
    console.warn(
      [
        '',
        `!! LIMITED MODE: ${keylessReason()}. Using the keyless public API (DEV ONLY).`,
        '!! Top holders and token trades are unavailable; their rules are reported as unknown.',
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

  if (asJson) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }
  for (const result of results) printAssessment(result);
  printTable(results);
  console.log('');
  console.log('This is a security tool, not investment advice.');
  console.log(`${COINGECKO_ATTRIBUTION.text}: ${COINGECKO_ATTRIBUTION.url}`);
}

function printAssessment(a: RiskAssessment): void {
  console.log('');
  console.log('='.repeat(100));
  console.log(`${a.name ?? 'unknown'} (${a.symbol ?? '?'})  ${a.address}`);
  if (a.limitedMode.active) console.log('*** LIMITED MODE (no API key): some sources are unavailable ***');
  console.log(
    `score ${show(a.score)}/100  band=${show(a.band)}  confidence=${pct(a.confidence)}  range=${a.range.min}-${a.range.max}` +
      (a.floorsApplied.length ? `  floors=${floorsText(a)}` : ''),
  );
  if (a.unavailableSources.length) {
    console.log(
      `unavailable: ${a.unavailableSources.map((s) => `${s.endpointId} (${s.reason})`).join(', ')}`,
    );
  }
  for (const f of a.findings) printFinding(f);
}

function floorsText(a: RiskAssessment): string {
  return a.floorsApplied
    .map((f) => `${f.ruleId}>=${f.minScore} (${FLOOR_REASON_TEXT.tr[f.reason]})`)
    .join(', ');
}

function printFinding(f: Finding): void {
  const head =
    f.status === 'unknown'
      ? `unknown (${f.unknownReason ?? '?'})`
      : `level=${f.level} pts=${round(f.points ?? 0)}/${f.weight}`;
  console.log(
    `  [${f.status.toUpperCase().padEnd(7)}] ${f.ruleId.padEnd(20)}${f.extra ? '*' : ' '} ${head}` +
      (f.threshold ? `  <${f.threshold}>` : ''),
  );
  const measured = Object.entries(f.measured)
    .map(([key, value]) => `${key}=${typeof value === 'number' ? round(value) : show(value)}`)
    .join(' ');
  if (measured) console.log(`      measured: ${measured}`);
  console.log(`      source:   ${f.sources.map((s) => `${s.endpointId}[${s.fields.join(',')}]`).join(' + ')}`);
  for (const note of f.notes) {
    if (note.code === 'EXIT_LIQUIDITY_DEFINITION') {
      console.log(`      meaning:  ${EXIT_LIQUIDITY_TEXT.tr.explain(show(note.params?.trustedQuotes))}`);
      continue;
    }
    console.log(`      note:     ${describeNote(note)}`);
  }
}

function describeNote(note: Note): string {
  if (!note.params) return note.code;
  const parts = Object.entries(note.params).map(([key, value]) => {
    if (Array.isArray(value)) {
      const rows = value.map((row) =>
        Object.entries(row)
          .filter(([, v]) => v !== null)
          .map(([k, v]) => `${k}=${typeof v === 'number' ? round(v) : v}`)
          .join(' '),
      );
      return `${key}=[${rows.join(' | ')}]`;
    }
    return `${key}=${typeof value === 'number' ? round(value) : show(value)}`;
  });
  return `${note.code} ${parts.join(' ')}`;
}

function printTable(results: RiskAssessment[]): void {
  const measured = (a: RiskAssessment, ruleId: Finding['ruleId'], key: string) => {
    const f = a.findings.find((x) => x.ruleId === ruleId);
    if (!f || f.status === 'unknown') return 'unknown';
    const value = f.measured[key];
    return typeof value === 'number' ? round(value) : show(value);
  };
  const rows = results.map((a) => [
    a.symbol ?? a.address.slice(0, 6),
    show(a.score),
    show(a.band),
    pct(a.confidence),
    `${a.range.min}-${a.range.max}`,
    measured(a, 'exitLiquidity', 'exitLiquidityUsd'),
    measured(a, 'exitLiquidity', 'referencePoolName'),
    measured(a, 'poolAge', 'ageDays'),
    measured(a, 'holderConcentration', 'top10Percent'),
    measured(a, 'sellPressureTrades', 'sellShareUsd'),
    measured(a, 'sellPressurePools', 'sellShareCount'),
    a.floorsApplied.map((f) => `${f.reason}>=${f.minScore}`).join(',') || '-',
  ]);
  const header = [
    'token', 'score', 'band', 'conf', 'range', 'exit_liq_usd', 'ref_pool',
    'age_days', 'top10_%', 'sell_usd', 'sell_tx', 'floors',
  ];
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  console.log('');
  console.log('='.repeat(100));
  for (const row of [header, ...rows]) {
    console.log(row.map((cell, i) => String(cell).padEnd(widths[i] ?? 0)).join('  '));
  }
  const trustedQuotes = RISK_CONFIG.exitLiquidity.trustedQuoteTokens.map((q) => q.symbol).join(', ');
  console.log('');
  console.log(`exit_liq_usd: ${EXIT_LIQUIDITY_TEXT.en.explain(trustedQuotes)}`);
}

function round(value: number): string {
  if (Math.abs(value) >= 1000) return Math.round(value).toLocaleString('en-US');
  return String(Math.round(value * 1000) / 1000);
}

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function show(value: unknown): string {
  return value === null || value === undefined || value === '' ? 'unknown' : String(value);
}

main().catch((error: unknown) => {
  if (error instanceof InvalidAddressError) {
    console.error(error.message);
  } else {
    console.error('Unexpected failure:', error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 1;
});
