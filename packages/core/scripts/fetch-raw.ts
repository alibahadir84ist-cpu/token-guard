/**
 * Fetches raw CoinGecko onchain data for one Solana token and prints it section by section.
 * No scoring happens here; values are printed exactly as the API returned them.
 *
 * Usage (from repo root):
 *   npm run fetch:raw -- <token-address> [--json]
 */
import {
  COINGECKO_ATTRIBUTION,
  ENDPOINTS,
  InvalidAddressError,
  createClientFromEnv,
  createSolanaRpcFromEnv,
  fetchRawTokenSnapshot,
  keylessReason,
  loadRootEnv,
  type JsonApiResource,
  type PoolAttributes,
  type RawTokenSnapshot,
  type SectionResult,
} from '../src/index';

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const MAX_POOLS_SHOWN = 5;
const MAX_TRADES_SHOWN = 5;
const UNKNOWN = 'unknown';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const address = args.find((arg) => !arg.startsWith('--')) ?? USDC_MINT;

  loadRootEnv(import.meta.dirname);
  const client = createClientFromEnv();

  if (client.mode === 'keyless') {
    console.warn(
      [
        '',
        `!! ${keylessReason()}: using the keyless public GeckoTerminal API (DEV ONLY).`,
        '!! Analyst-only sections (top holders, token trades) will be reported as unavailable.',
        '!! Add your key to the .env file at the repo root to use the pro API.',
        '',
      ].join('\n'),
    );
  }

  const solanaRpc = createSolanaRpcFromEnv();
  if (!solanaRpc) {
    console.warn('Note: SOLANA_RPC_URL is not set; the token extensions stay unknown, and so does an authority that CoinGecko leaves empty.');
  }

  const snapshot = await fetchRawTokenSnapshot(client, address, { solanaRpc });

  if (asJson) {
    console.log(JSON.stringify(snapshot, null, 2));
    return;
  }
  printSnapshot(snapshot, client.baseUrl);
}

function printSnapshot(snapshot: RawTokenSnapshot, baseUrl: string): void {
  const { sections } = snapshot;
  console.log('Token Guard: raw CoinGecko onchain data');
  console.log(`token:    ${snapshot.address}`);
  console.log(`network:  ${snapshot.network}`);
  console.log(`mode:     ${snapshot.mode} (${baseUrl})`);
  console.log(`fetched:  ${snapshot.fetchedAt}`);

  section('1. Token info', sections.tokenInfo, (res) => {
    const a = res.data.data.attributes;
    field('name / symbol', `${show(a.name)} (${show(a.symbol)})`);
    field('coingecko_coin_id', a.coingecko_coin_id);
    field('mint_authority', a.mint_authority);
    field('freeze_authority', a.freeze_authority);
    field('is_honeypot', a.is_honeypot);
    field('gt_score', a.gt_score);
    field('gt_score_details', a.gt_score_details ? entries(a.gt_score_details) : null);
    field('gt_verified', a.gt_verified);
    field('holders.count', a.holders?.count);
    field(
      'holders.distribution_percentage',
      a.holders?.distribution_percentage ? entries(a.holders.distribution_percentage) : null,
    );
    field('holders.last_updated', a.holders?.last_updated);
    field('developer_holding_percentage', a.developer_holding_percentage);
    field('launchpad_details', a.launchpad_details ? entries(a.launchpad_details) : null);
  });

  section('2. Token data', sections.tokenData, (res) => {
    const a = res.data.data.attributes;
    field('price_usd', a.price_usd);
    field('total_reserve_in_usd', a.total_reserve_in_usd);
    field('volume_usd.h24', a.volume_usd?.h24);
    field('fdv_usd', a.fdv_usd);
    field('market_cap_usd', a.market_cap_usd);
    field('normalized_total_supply', a.normalized_total_supply);
    field('last_trade_timestamp', a.last_trade_timestamp);
  });

  section('3. Top pools by token', sections.topPools, (res) => {
    const { pools, pagesFetched, complete, activeComplete, stoppedEarly } = res.data;
    field(
      'pools scanned',
      `${pools.length} (${pagesFetched} pages, complete=${complete}, activeComplete=${activeComplete})`,
    );
    if (stoppedEarly) field('scan stopped', `${stoppedEarly.reason}: ${stoppedEarly.detail}`);
    pools.slice(0, MAX_POOLS_SHOWN).forEach((pool, index) => printPool(index + 1, pool));
    if (pools.length > MAX_POOLS_SHOWN) {
      console.log(`  ... ${pools.length - MAX_POOLS_SHOWN} more pools not shown (use --json)`);
    }
  });

  section('4. Pool composition (active pools paired with a trusted quote token)', sections.poolComposition, (res) => {
    const { pools, eligible, requested, complete, stoppedEarly } = res.data;
    field('pools', `${eligible} eligible, ${requested.length} requested, ${pools.length} returned (complete=${complete})`);
    if (stoppedEarly) field('stopped', `batch ${stoppedEarly.batch}: ${stoppedEarly.reason}`);
    for (const pool of pools.slice(0, MAX_POOLS_SHOWN)) {
      const a = pool.attributes;
      field(
        show(a.name),
        `base_liquidity_usd=${show(a.base_token_liquidity_usd)}  quote_liquidity_usd=${show(a.quote_token_liquidity_usd)}`,
      );
    }
  });

  section('5. Top holders', sections.topHolders, (res) => {
    const a = res.data.data.attributes;
    field('last_updated_at', a.last_updated_at);
    if (!a.holders) field('holders', null);
    for (const holder of a.holders ?? []) {
      field(
        `#${holder.rank} ${holder.address}`,
        `${show(holder.percentage)}%  label=${show(holder.label)}`,
      );
    }
  });

  section('6. Token trades (last 24h, all pools)', sections.tokenTrades, (res) => {
    const trades = res.data.data ?? [];
    field('trades returned', trades.length);
    field('meta.next_cursor', res.data.meta?.next_cursor);
    for (const trade of trades.slice(0, MAX_TRADES_SHOWN)) {
      const t = trade.attributes;
      field(
        t.block_timestamp,
        `${t.kind}  volume_in_usd=${show(t.volume_in_usd)}  dex=${show(t.pool_dex)}`,
      );
    }
  });

  section('7. Coin categories (only when an authority is open)', sections.coinData, (res) => {
    field('coin id', res.data.id);
    field('categories', (res.data.categories ?? []).join(', '));
  });

  section('8. Mint account, Solana RPC (only when CoinGecko leaves an authority empty)', sections.mintAccount, (res) => {
    field('token program', res.data.program);
    field('mintAuthority', res.data.mintAuthority ?? 'none (removed)');
    field('freezeAuthority', res.data.freezeAuthority ?? 'none (removed)');
    field('slot', res.data.slot);
  });

  console.log('');
  console.log(`${COINGECKO_ATTRIBUTION.text}: ${COINGECKO_ATTRIBUTION.url}`);
}

function section<T>(
  title: string,
  result: SectionResult<T>,
  render: (ok: { data: T }) => void,
): void {
  const spec = Object.values(ENDPOINTS).find((endpoint) => endpoint.id === result.endpointId);
  console.log('');
  console.log(`== ${title}`);
  // CoinGecko sections are GET paths; the RPC section is a JSON-RPC method (its URL is never shown).
  console.log(`   ${spec ? 'GET' : 'RPC'} ${result.path}${spec?.analystOnly ? '  [Analyst+]' : ''}`);
  if (result.status === 'unavailable' && result.reason === 'skipped') {
    console.log(`   SKIPPED: ${result.detail}`);
    return;
  }
  if (result.status === 'unavailable') {
    console.log(`   UNAVAILABLE (${result.reason}): ${result.detail}`);
    return;
  }
  render(result);
}

function printPool(rank: number, pool: JsonApiResource<PoolAttributes>): void {
  const a = pool.attributes;
  const dex = pool.relationships?.dex?.data;
  const dexId = dex && !Array.isArray(dex) ? dex.id : undefined;
  const h24 = a.transactions?.h24;
  console.log(`  [${rank}] ${show(a.name)}  dex=${show(dexId)}  ${a.address}`);
  field('    reserve_in_usd', a.reserve_in_usd);
  field('    pool_created_at', a.pool_created_at);
  field('    volume_usd.h24', a.volume_usd?.h24);
  field('    price_change_percentage.h24', a.price_change_percentage?.h24);
  field('    transactions.h24', h24 ? entries(h24) : null);
  field('    community_sus_report', a.community_sus_report);
  field(
    '    sentiment_vote_pos/neg %',
    `${show(a.sentiment_vote_positive_percentage)} / ${show(a.sentiment_vote_negative_percentage)}`,
  );
}

function field(label: string, value: unknown): void {
  console.log(`  ${label.padEnd(36)} ${show(value)}`);
}

function entries(record: object): string {
  return Object.entries(record)
    .map(([key, value]) => `${key}=${show(value)}`)
    .join(', ');
}

function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return UNKNOWN;
  return String(value);
}

main().catch((error: unknown) => {
  if (error instanceof InvalidAddressError) {
    console.error(error.message);
  } else {
    console.error('Unexpected failure:', error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 1;
});
