/**
 * Deterministic risk rules. Each rule turns facts into one Finding with its sources, the configured
 * threshold that matched, and notes for the report. Every tuning number comes from RiskConfig.
 */
import { ENDPOINTS } from '../coingecko/endpoints';
import { toNumber } from '../coingecko/numbers';
import {
  TOP_HOLDERS_COUNT,
  coinGeckoAuthority,
  type RawTokenSnapshot,
  type SectionResult,
} from '../coingecko/snapshot';
import type { MintExtensions } from '../solana/rpc';
import type { RiskConfig, RuleSettings, StepTable, ValueFloors } from './config';
import {
  HOURS_PER_DAY,
  MS_PER_HOUR,
  MS_PER_SECOND,
  exitPools,
  summarizeTrades,
  trustedPairPools,
  type IssuerControl,
  type PoolFact,
} from './facts';
import type {
  Finding,
  Note,
  NoteScalar,
  RuleId,
  SourceRef,
  ThresholdStep,
  UnknownReason,
} from './types';

export interface RuleContext {
  snapshot: RawTokenSnapshot;
  config: RiskConfig;
  now: Date;
  /** null when the token pools section is unavailable. */
  pools: PoolFact[] | null;
  /** The pool with the highest exit liquidity, if any. */
  reference: PoolFact | null;
  issuer: IssuerControl;
}

/** First matching step of a table: its level, a readable label and the same step structured. */
export function matchStep(
  value: number,
  table: StepTable,
): { level: number; label: string; step: ThresholdStep } | null {
  for (const step of table.steps) {
    const hit = table.compare === 'below' ? value < step.threshold : value >= step.threshold;
    if (hit) {
      return {
        level: step.level,
        label: `${table.compare} ${step.threshold} ${table.unit} -> ${step.level}`,
        step: { compare: table.compare, threshold: step.threshold, unit: table.unit, level: step.level },
      };
    }
  }
  return null;
}

interface Outcome {
  level: number | null;
  /** Overrides the status derived from the level (used for "info"). */
  info?: boolean;
  threshold?: string | null;
  step?: ThresholdStep | null;
  measured?: Record<string, NoteScalar>;
  sources?: SourceRef[];
  notes?: Note[];
  unknownReason?: UnknownReason;
  /** Set by rules whose floor depends on a measured value rather than on the level. */
  floor?: Finding['floor'];
  /** Overrides the configured weight (e.g. trades that only support another source). */
  weight?: number;
  /** A stronger floor the missing part of the data could still trigger (lifts the top of the range). */
  possibleFloor?: Finding['possibleFloor'];
}

function finding(ruleId: RuleId, settings: RuleSettings, outcome: Outcome): Finding {
  const { level } = outcome;
  const status =
    level === null ? 'unknown' : outcome.info ? 'info' : level > 0 ? 'risk' : 'ok';
  const levelFloor = settings.floor
    ? {
        minScore: settings.floor.minScore,
        triggered: status === 'risk' && level !== null && level >= settings.floor.minLevel,
        reason: settings.floor.reason,
      }
    : null;
  const floor = outcome.floor !== undefined ? outcome.floor : levelFloor;
  const weight = outcome.weight ?? settings.weight;
  return {
    ruleId,
    extra: settings.extra,
    status,
    level,
    weight,
    points: level === null ? null : weight * level,
    measured: outcome.measured ?? {},
    threshold: outcome.threshold ?? null,
    step: outcome.step ?? null,
    floor,
    sources: outcome.sources ?? [],
    notes: outcome.notes ?? [],
    ...(outcome.unknownReason ? { unknownReason: outcome.unknownReason } : {}),
    ...(outcome.possibleFloor ? { possibleFloor: outcome.possibleFloor } : {}),
  };
}

function source(section: SectionResult<unknown>, fields: string[]): SourceRef {
  return { endpointId: section.endpointId, path: section.path, fields };
}

/** Level from a table, or 0 when no step matches (data present, no risk found). */
function levelFrom(
  value: number,
  table: StepTable,
): { level: number; threshold: string | null; step: ThresholdStep | null } {
  const match = matchStep(value, table);
  return match
    ? { level: match.level, threshold: match.label, step: match.step }
    : { level: 0, threshold: null, step: null };
}

function unknown(reason: UnknownReason, sources: SourceRef[], notes: Note[] = []): Outcome {
  return { level: null, unknownReason: reason, sources, notes };
}

/**
 * Notes that the pool scan missed pools a rule needs. Rules on exit pools need every active pool
 * (`active`): the scan may stop where the active pools end. Pool age reads every pool (`all`).
 */
function poolScanNotes(snapshot: RawTokenSnapshot, scope: 'active' | 'all'): Note[] {
  const { topPools } = snapshot.sections;
  if (topPools.status !== 'ok') return [];
  const complete = scope === 'active' ? topPools.data.activeComplete : topPools.data.complete;
  if (complete) return [];
  return [
    {
      code: 'POOL_SCAN_INCOMPLETE',
      params: {
        scope,
        poolsScanned: topPools.data.pools.length,
        pagesFetched: topPools.data.pagesFetched,
        stopReason: topPools.data.stoppedEarly?.reason ?? null,
      },
    },
  ];
}

/** Most pools a note lists by name; the note also carries the full count. */
const MAX_POOLS_LISTED = 10;

/** A transfer fee is set in basis points: 100 of them make 1%. */
const BASIS_POINTS_PER_PERCENT = 100;

function poolList(pools: readonly PoolFact[]) {
  return [...pools]
    .sort((a, b) => (b.reserveUsd ?? 0) - (a.reserveUsd ?? 0))
    .slice(0, MAX_POOLS_LISTED)
    .map((pool) => ({
      name: pool.name,
      address: pool.address,
      counterpartMint: pool.counterpartMint,
      reserveUsd: pool.reserveUsd,
      volumeH24Usd: pool.volumeH24Usd,
    }));
}

/** Exit liquidity: sum of the trusted counterpart side over the pools where it is known. */
export function exitLiquidityUsd(pools: readonly PoolFact[]): number {
  return pools.reduce(
    (sum, pool) => (pool.exit === 'counted' && pool.exitLiquidityUsd !== null ? sum + pool.exitLiquidityUsd : sum),
    0,
  );
}

const COMPOSITION_FIELDS = ['base_token_liquidity_usd', 'quote_token_liquidity_usd'];

/**
 * CoinGecko lists no pool for the token: the token pools endpoint gave an empty list, or answered 404
 * for an address known to be a token (CoinGecko's token info has it, or Solana RPC read its mint
 * account). Measured on 2026-12-05: every onchain endpoint answers 404 for an address CoinGecko does
 * not list. Without proof that the address is a token a 404 stays unknown: it may be a wallet.
 */
export function noPoolsListed({ sections }: RawTokenSnapshot): boolean {
  const { topPools, tokenInfo, mintAccount } = sections;
  if (topPools.status === 'ok') return topPools.data.pools.length === 0;
  return topPools.reason === 'not_found' && (tokenInfo.status === 'ok' || mintAccount.status === 'ok');
}

function exitLiquidity(ctx: RuleContext): Finding {
  const settings = ctx.config.rules.exitLiquidity;
  const missingExit = settings.missingExitFloors;
  const { topPools, poolComposition } = ctx.snapshot.sections;
  // No pool at all is a measurement: nothing to sell into, so exit liquidity is 0.
  if (noPoolsListed(ctx.snapshot)) {
    return finding('exitLiquidity', settings, {
      ...levelFrom(0, settings.table),
      floor: { ...missingExit.noPools, triggered: true },
      measured: { exitLiquidityUsd: 0, poolsScanned: 0, trustedPairPools: 0 },
      sources: [source(topPools, ['data'])],
    });
  }
  const sources = [
    source(topPools, ['relationships.base_token', 'relationships.quote_token', 'reserve_in_usd']),
    source(poolComposition, COMPOSITION_FIELDS),
  ];
  // Unknown exit liquidity could hide the strongest floor: the top of the range must reach it.
  const unknownFloor = valueFloor(null, settings.exitFloors);
  if (topPools.status !== 'ok' || ctx.pools === null) {
    return finding('exitLiquidity', settings, {
      ...unknown(reasonOf(topPools), sources),
      floor: unknownFloor,
    });
  }
  const trustedQuotes = ctx.config.exitLiquidity.trustedQuoteTokens.map((q) => q.symbol).join(', ');
  const trusted = trustedPairPools(ctx.pools);
  // Pools a holder could sell into: trusted pair, not known to be inactive.
  const paired = exitPools(ctx.pools);
  const counted = paired.filter((pool) => pool.exit === 'counted');
  const withoutComposition = paired.filter((pool) => pool.exit === 'composition_missing');
  const withoutVolume = paired.filter((pool) => pool.exit === 'volume_unknown');
  const inactive = trusted.filter((pool) => pool.exit === 'inactive');
  const notCounted = ctx.pools.filter((pool) => pool.exit === 'untrusted_pair' || pool.exit === 'unknown_side');

  const notes: Note[] = [
    { code: 'EXIT_LIQUIDITY_DEFINITION', params: { trustedQuotes } },
    ...poolScanNotes(ctx.snapshot, 'active'),
  ];
  if (notCounted.length > 0) {
    notes.push({
      code: 'POOLS_NOT_COUNTED',
      params: { count: notCounted.length, largest: poolList(notCounted) },
    });
  }
  if (inactive.length > 0) {
    notes.push({
      code: 'INACTIVE_POOLS_NOT_COUNTED',
      params: { count: inactive.length, largest: poolList(inactive) },
    });
  }
  if (withoutComposition.length > 0 || withoutVolume.length > 0) {
    notes.push({
      code: 'EXIT_LIQUIDITY_PARTIAL',
      params: {
        poolsWithoutComposition: withoutComposition.length,
        poolsWithoutVolume: withoutVolume.length,
        reason:
          withoutComposition.length === 0
            ? 'volume_unreadable'
            : poolComposition.status === 'unavailable'
              ? poolComposition.reason
              : 'not_returned',
      },
    });
  }
  // The trusted side left in the pools not traded in 24 hours. Known only when the scan reached the
  // end of the list and every one of them has a composition; never the exit liquidity value itself.
  const idleUsd =
    topPools.data.complete && inactive.length > 0 && inactive.every((pool) => pool.idleCounterpartUsd !== null)
      ? inactive.reduce((sum, pool) => sum + (pool.idleCounterpartUsd ?? 0), 0)
      : null;
  const measured = {
    poolsScanned: ctx.pools.length,
    trustedPairPools: trusted.length,
    inactivePairPools: inactive.length,
    idleExitLiquidityUsd: idleUsd,
    poolsCounted: counted.length,
    poolsWithoutComposition: withoutComposition.length,
    poolsWithoutVolume: withoutVolume.length,
    poolsNotCounted: notCounted.length,
  };
  // Pools a holder could sell into exist but none could be counted: unknown, never a guess.
  if (paired.length > 0 && counted.length === 0) {
    const reason = withoutComposition.length > 0 ? reasonOf(poolComposition) : 'missing_field';
    return finding('exitLiquidity', settings, {
      ...unknown(reason, sources, notes),
      measured,
      floor: unknownFloor,
    });
  }
  // No active pool against a trusted quote token is a measurement: there is no exit to count.
  const total = exitLiquidityUsd(counted);
  const { level, threshold, step } = levelFrom(total, settings.table);
  let floor = valueFloor(total, settings.exitFloors);
  let possibleFloor: Finding['possibleFloor'];
  // Nothing was pulled when there never was a trusted pair: the floor for a missing exit. When no
  // trusted pair was traded in the last 24 hours, what is left in those pools decides: almost nothing
  // means the liquidity was pulled (the stronger floor, ahead of "no trades"), real liquidity means the
  // pools are only idle. Unknown leftovers keep "no trades" for the score, but the part not read could
  // be empty, so the pull floor lifts the top of the range (the user's decisions, 2026-12-08).
  if (floor?.triggered && trusted.length === 0) {
    floor = { ...missingExit.noTrustedPair, triggered: true };
  } else if (floor?.triggered && paired.length === 0) {
    const stronger = (candidate: Finding['floor']) =>
      candidate?.triggered === true && candidate.minScore > missingExit.noActivePair.minScore ? candidate : null;
    const pulled = idleUsd === null ? null : stronger(valueFloor(idleUsd, settings.exitFloors));
    floor = pulled ?? { ...missingExit.noActivePair, triggered: true };
    // What could be read is a lower bound of what is left: already enough means it was not pulled.
    const readSoFar = inactive.reduce((sum, pool) => sum + (pool.idleCounterpartUsd ?? 0), 0);
    const couldBePulled = idleUsd === null ? stronger(valueFloor(readSoFar, settings.exitFloors)) : null;
    if (couldBePulled) possibleFloor = { minScore: couldBePulled.minScore, reason: couldBePulled.reason };
  }
  return finding('exitLiquidity', settings, {
    level,
    threshold,
    step,
    floor,
    measured: {
      exitLiquidityUsd: total,
      ...measured,
      referencePoolName: ctx.reference?.name ?? null,
      referencePoolAddress: ctx.reference?.address ?? null,
    },
    sources,
    notes,
    possibleFloor,
  });
}

/**
 * Floor from a measured value: the first step whose `below` the value is under. When the value is
 * unknown (or no step matches) the strongest step is returned untriggered: an unknown value could
 * hide it, so it lifts the top of the range.
 */
export function valueFloor(value: number | null, floors: ValueFloors): Finding['floor'] {
  if (value !== null) {
    const step = floors.steps.find((candidate) => value < candidate.below);
    if (step) return { minScore: step.minScore, triggered: true, reason: step.reason };
  }
  let strongest: ValueFloors['steps'][number] | null = null;
  for (const step of floors.steps) {
    if (!strongest || step.minScore > strongest.minScore) strongest = step;
  }
  return strongest ? { minScore: strongest.minScore, triggered: false, reason: strongest.reason } : null;
}

/**
 * The token has pools against a trusted quote token and no pool at all was traded in the last 24
 * hours: every active pool was scanned (active pools come first, docs/endpoints.md Note 9) and every
 * scanned pool has a readable 24h volume of zero. A measurement: the rules on those pools say "no
 * trades in the last 24 hours", never "unknown". An unreadable volume, or an untrusted pool that
 * still trades, keeps the rules as they were.
 */
function noTradesOnExit(ctx: RuleContext): boolean {
  const { topPools } = ctx.snapshot.sections;
  if (topPools.status !== 'ok' || ctx.pools === null || !topPools.data.activeComplete) return false;
  return trustedPairPools(ctx.pools).length > 0 && ctx.pools.every((pool) => pool.activity === 'inactive');
}

function poolAge(ctx: RuleContext): Finding {
  const settings = ctx.config.rules.poolAge;
  const { topPools } = ctx.snapshot.sections;
  const sources = [source(topPools, ['pool_created_at'])];
  const unknownFloor = valueFloor(null, settings.ageFloors);
  if (topPools.status !== 'ok' || ctx.pools === null) {
    return finding('poolAge', settings, { ...unknown(reasonOf(topPools), sources), floor: unknownFloor });
  }
  // Every scanned pool counts here, including ones left out of exit liquidity: a pool holding the
  // token cannot be older than the token, so the oldest one is a valid lower bound.
  let oldest: PoolFact | null = null;
  for (const pool of ctx.pools) {
    if (pool.createdAt === null) continue;
    if (!oldest || Date.parse(pool.createdAt) < Date.parse(oldest.createdAt ?? '')) oldest = pool;
  }
  if (!oldest?.createdAt) {
    return finding('poolAge', settings, {
      ...unknown('missing_field', sources, poolScanNotes(ctx.snapshot, 'all')),
      floor: unknownFloor,
    });
  }
  const ageDays =
    (ctx.now.getTime() - Date.parse(oldest.createdAt)) / MS_PER_HOUR / HOURS_PER_DAY;
  const { level, threshold, step } = levelFrom(ageDays, settings.table);
  return finding('poolAge', settings, {
    level,
    threshold,
    step,
    floor: valueFloor(ageDays, settings.ageFloors),
    measured: {
      ageDays,
      oldestPoolCreatedAt: oldest.createdAt,
      oldestPoolName: oldest.name,
      oldestPoolAddress: oldest.address,
      poolsScanned: ctx.pools.length,
    },
    sources,
    notes: [
      ...poolScanNotes(ctx.snapshot, 'all'),
      {
        code: 'AGE_IS_LOWER_BOUND',
        params: { poolsScanned: ctx.pools.length, scanComplete: topPools.data.complete },
      },
    ],
  });
}

/**
 * Mint or freeze authority. CoinGecko's "yes"/"no" comes first; when CoinGecko leaves the field
 * empty, the mint account read from Solana RPC fills it (a null authority there means removed).
 * With neither, the authority stays unknown: never closed.
 */
function authority(
  ruleId: 'mintAuthority' | 'freezeAuthority',
  field: 'mint_authority' | 'freeze_authority',
  ctx: RuleContext,
): Finding {
  const settings = ctx.config.rules[ruleId];
  const { tokenInfo, coinData, mintAccount } = ctx.snapshot.sections;
  const accountField = field === 'mint_authority' ? 'mintAuthority' : 'freezeAuthority';
  const stated = tokenInfo.status === 'ok' ? tokenInfo.data.data.attributes[field] : undefined;
  const answer = coinGeckoAuthority(stated);

  let open: boolean;
  let measured: Record<string, NoteScalar>;
  let valueSources: SourceRef[];
  let notes: Note[] = [];
  if (answer !== null) {
    open = answer === 'yes';
    measured = { [field]: answer };
    valueSources = [source(tokenInfo, [field])];
  } else if (mintAccount.status === 'ok') {
    const holder = mintAccount.data[accountField];
    open = holder !== null;
    measured = { [field]: stated ?? null, [accountField]: holder, tokenProgram: mintAccount.data.program };
    valueSources = [source(mintAccount, [accountField])];
    notes = [{ code: 'AUTHORITY_FROM_RPC', params: { program: mintAccount.data.program } }];
  } else {
    // Neither source has it. The mint account is named as a source only when it was really asked.
    const asked = mintAccount.reason !== 'skipped';
    const reason: UnknownReason =
      tokenInfo.status !== 'ok' ? tokenInfo.reason : asked ? mintAccount.reason : 'missing_field';
    const sources = [source(tokenInfo, [field]), ...(asked ? [source(mintAccount, [accountField])] : [])];
    return finding(ruleId, settings, { ...unknown(reason, sources), measured: { [field]: stated ?? null } });
  }

  if (!open) return finding(ruleId, settings, { level: 0, measured, sources: valueSources, notes });

  const issuerSources =
    answer !== null
      ? [source(tokenInfo, [field, 'coingecko_coin_id', 'gt_verified']), source(coinData, ['categories'])]
      : [...valueSources, source(tokenInfo, ['coingecko_coin_id', 'gt_verified']), source(coinData, ['categories'])];
  const { issuer } = ctx;
  if (issuer.status === 'controlled') {
    return finding(ruleId, settings, {
      level: ctx.config.issuerControl.issuerControlledLevel,
      info: true,
      measured: { ...measured, issuerCategory: issuer.matchedCategory },
      sources: issuerSources,
      notes: [
        ...notes,
        {
          code: 'ISSUER_CONTROLLED',
          params: { authority: field, category: issuer.matchedCategory, gtVerified: issuer.gtVerified },
        },
      ],
    });
  }
  // Open authority without a known issuer: risk. If the issuer check itself failed, stay
  // conservative (still risk) and say so: missing data must never make a token look safer.
  return finding(ruleId, settings, {
    level: settings.openLevel,
    measured: {
      ...measured,
      issuerCheck: issuer.status === 'unknown' ? `unknown:${issuer.reason}` : issuer.reason,
    },
    sources: issuerSources,
    notes:
      issuer.status === 'unknown'
        ? [...notes, { code: 'ISSUER_STATUS_UNKNOWN', params: { reason: issuer.reason } }]
        : notes,
  });
}

/** The transfer fee in percent: the higher of the two settings, so a raise already set counts now. */
export function transferFeePercent(fee: MintExtensions['transferFee']): number | null {
  return fee === null ? null : Math.max(fee.older.basisPoints, fee.newer.basisPoints) / BASIS_POINTS_PER_PERCENT;
}

/**
 * Token-2022 extensions on the mint account (Solana RPC). The level is the highest of the extensions
 * found, and a permanent delegate also sets a floor. Only the mint account shows them: when it could
 * not be read the rule is unknown, and the floor it could impose lifts the top of the range.
 */
function tokenExtensions(ctx: RuleContext): Finding {
  const settings = ctx.config.rules.tokenExtensions;
  const { mintAccount } = ctx.snapshot.sections;
  const sources = [source(mintAccount, ['extensions'])];
  const delegateFloor = settings.permanentDelegate.floor;
  if (mintAccount.status !== 'ok') {
    return finding('tokenExtensions', settings, {
      ...unknown(mintAccount.reason, sources),
      floor: { ...delegateFloor, triggered: false },
    });
  }
  const { program, extensions } = mintAccount.data;
  const feePercent = transferFeePercent(extensions.transferFee);
  const fee = feePercent === null ? null : matchStep(feePercent, settings.transferFee);
  // A permanent delegate on a verified issuer-controlled token (the same test as for the
  // authorities) is a caution without a floor. If the issuer check failed it stays a strong risk:
  // missing data never makes a token look safer.
  const { issuer } = ctx;
  const delegateSet = extensions.permanentDelegate !== null;
  const delegateIssuer = delegateSet && issuer.status === 'controlled' ? issuer : null;
  const delegateLevel = !delegateSet
    ? 0
    : delegateIssuer
      ? settings.permanentDelegate.issuerControlledLevel
      : settings.permanentDelegate.level;
  const levels = [
    delegateLevel,
    fee?.level ?? 0,
    extensions.transferHook?.program ? settings.transferHookLevel : 0,
    extensions.nonTransferable ? settings.nonTransferableLevel : 0,
    extensions.defaultAccountState === 'frozen' ? settings.frozenByDefaultLevel : 0,
  ];
  const level = Math.max(...levels);
  const measured: Record<string, NoteScalar> = {
    tokenProgram: program,
    extensions: extensions.names.join(', '),
    unreadableExtensions: extensions.unreadable,
    permanentDelegate: extensions.permanentDelegate,
    transferFeePercent: feePercent,
    // The level the fee alone set (0 under every threshold), so a report words only a fee that is a risk as one.
    transferFeeLevel: fee?.level ?? (feePercent === null ? null : 0),
    transferFeeOlderPercent: extensions.transferFee
      ? extensions.transferFee.older.basisPoints / BASIS_POINTS_PER_PERCENT
      : null,
    transferFeeNewerPercent: extensions.transferFee
      ? extensions.transferFee.newer.basisPoints / BASIS_POINTS_PER_PERCENT
      : null,
    transferFeeNewerEpoch: extensions.transferFee?.newer.epoch ?? null,
    transferFeeAuthority: extensions.transferFee?.authority ?? null,
    transferHookProgram: extensions.transferHook?.program ?? null,
    transferHookAuthority: extensions.transferHook?.authority ?? null,
    nonTransferable: extensions.nonTransferable,
    defaultAccountState: extensions.defaultAccountState,
    permanentDelegateIssuerCategory: delegateIssuer?.matchedCategory ?? null,
  };
  const floor = { ...delegateFloor, triggered: delegateSet && delegateIssuer === null };
  const issuerSources = delegateSet
    ? [source(ctx.snapshot.sections.tokenInfo, ['coingecko_coin_id', 'gt_verified']), source(ctx.snapshot.sections.coinData, ['categories'])]
    : [];
  const notes: Note[] = delegateIssuer
    ? [
        {
          code: 'ISSUER_CONTROLLED',
          params: { authority: 'permanentDelegate', category: delegateIssuer.matchedCategory, gtVerified: delegateIssuer.gtVerified },
        },
      ]
    : delegateSet && issuer.status === 'unknown'
      ? [{ code: 'ISSUER_STATUS_UNKNOWN', params: { reason: issuer.reason } }]
      : [];
  // An entry the node could not decode may be one of the checked extensions: without a risk found,
  // the rule cannot say "none".
  if (level === 0 && extensions.unreadable > 0) {
    return finding('tokenExtensions', settings, { ...unknown('unreadable', sources), measured, floor, notes });
  }
  // The fee's threshold is shown when the fee set the level.
  const feeSetLevel = fee !== null && fee.level === level;
  return finding('tokenExtensions', settings, {
    level,
    threshold: feeSetLevel ? fee.label : null,
    step: feeSetLevel ? fee.step : null,
    floor,
    measured,
    sources: [...sources, ...issuerSources],
    notes,
  });
}

function holderConcentration(ctx: RuleContext): Finding {
  const settings = ctx.config.rules.holderConcentration;
  const { tokenInfo, topHolders } = ctx.snapshot.sections;
  const infoTop10 =
    tokenInfo.status === 'ok'
      ? toNumber(tokenInfo.data.data.attributes.holders?.distribution_percentage?.top_10)
      : null;
  const holders = topHolders.status === 'ok' ? (topHolders.data.data.attributes.holders ?? []) : [];
  const top10 = holders.slice(0, TOP_HOLDERS_COUNT);
  const holderPercents = top10.map((holder) => toNumber(holder.percentage));
  const topHoldersSum =
    top10.length > 0 && holderPercents.every((p) => p !== null)
      ? holderPercents.reduce<number>((sum, p) => sum + (p ?? 0), 0)
      : null;

  const caveat: Note = { code: 'TOP_HOLDERS_MAY_BE_EXCHANGES_OR_POOLS' };
  const value = infoTop10 ?? topHoldersSum;
  if (value === null) {
    return finding(
      'holderConcentration',
      settings,
      unknown(tokenInfo.status === 'ok' ? 'missing_field' : tokenInfo.reason, [
        source(tokenInfo, ['holders.distribution_percentage.top_10']),
        source(topHolders, ['holders[].percentage']),
      ]),
    );
  }
  const notes: Note[] = [caveat];
  const sources: SourceRef[] = [];
  if (infoTop10 !== null) {
    sources.push(source(tokenInfo, ['holders.distribution_percentage.top_10']));
  } else {
    notes.push({ code: 'HOLDERS_FROM_TOP_HOLDERS' });
  }
  // `label` is deliberately ignored: it is unreliable (null for every top USDC holder).
  if (topHoldersSum !== null) sources.push(source(topHolders, ['holders[].percentage']));
  const { level, threshold, step } = levelFrom(value, settings.table);
  return finding('holderConcentration', settings, {
    level,
    threshold,
    step,
    measured: { top10Percent: value, tokenInfoTop10Percent: infoTop10, topHoldersSumPercent: topHoldersSum },
    sources,
    notes,
  });
}

function sellPressureTrades(ctx: RuleContext): Finding {
  const settings = ctx.config.rules.sellPressureTrades;
  const { tokenTrades } = ctx.snapshot.sections;
  const sources = [
    source(tokenTrades, [
      'from_token_address',
      'to_token_address',
      'volume_in_usd',
      'block_timestamp',
      'is_anomalous',
    ]),
  ];
  if (tokenTrades.status !== 'ok') {
    return finding('sellPressureTrades', settings, unknown(tokenTrades.reason, sources));
  }
  const flow = summarizeTrades(
    (tokenTrades.data.data ?? []).map((trade) => trade.attributes),
    ctx.snapshot.address,
  );
  const windowSeconds =
    flow.oldest && flow.newest
      ? (Date.parse(flow.newest) - Date.parse(flow.oldest)) / MS_PER_SECOND
      : null;
  const notes: Note[] = [
    {
      code: 'TRADES_WINDOW',
      params: {
        from: flow.oldest,
        to: flow.newest,
        seconds: windowSeconds,
        trades: flow.buyCount + flow.sellCount,
      },
    },
  ];
  if (flow.anomalousSkipped > 0) {
    notes.push({ code: 'ANOMALOUS_TRADES_SKIPPED', params: { count: flow.anomalousSkipped } });
  }
  // A short window (busy token) makes the 24h pool counts the main source; trades only support.
  const shortWindow = windowSeconds !== null && windowSeconds < settings.shortWindow.belowSeconds;
  const weight = shortWindow ? settings.shortWindow.weight : settings.weight;
  if (shortWindow) {
    notes.push({
      code: 'TRADES_SUPPORTING_ONLY',
      params: { windowSeconds, minWindowSeconds: settings.shortWindow.belowSeconds },
    });
  }
  const measured = {
    buyCount: flow.buyCount,
    sellCount: flow.sellCount,
    buyUsd: flow.buyUsd,
    sellUsd: flow.sellUsd,
    windowSeconds,
  };
  // The trades are asked for one day (trading_period=1d): an empty answer means no trade at all in
  // the last 24 hours, a measurement rather than a small sample.
  if ((tokenTrades.data.data ?? []).length === 0) {
    return finding('sellPressureTrades', settings, {
      level: 0,
      weight,
      measured: { ...measured, noTrades24h: true },
      sources,
      notes,
    });
  }
  const totalUsd = flow.buyUsd + flow.sellUsd;
  if (flow.buyCount + flow.sellCount < settings.minDirectionalTrades || totalUsd <= 0) {
    return finding('sellPressureTrades', settings, {
      ...unknown('insufficient_sample', sources, notes),
      measured,
      weight,
    });
  }
  const sellShare = flow.sellUsd / totalUsd;
  const { level, threshold, step } = levelFrom(sellShare, settings.table);
  return finding('sellPressureTrades', settings, {
    level,
    threshold,
    step,
    weight,
    measured: { ...measured, sellShareUsd: sellShare },
    sources,
    notes,
  });
}

function sellPressurePools(ctx: RuleContext): Finding {
  const settings = ctx.config.rules.sellPressurePools;
  const { topPools } = ctx.snapshot.sections;
  const sources = [
    source(topPools, ['transactions.h24.buys', 'transactions.h24.sells', 'relationships.base_token']),
  ];
  if (topPools.status !== 'ok' || ctx.pools === null) {
    return finding('sellPressurePools', settings, unknown(reasonOf(topPools), sources));
  }
  // Only pools against a trusted quote token: wash-traded pairs carry fake transactions. Inactive
  // pools have no 24h transactions, so leaving them out changes no count.
  const pools = exitPools(ctx.pools).filter(
    (pool) => pool.tokenBuysH24 !== null && pool.tokenSellsH24 !== null,
  );
  const buys = pools.reduce((sum, pool) => sum + (pool.tokenBuysH24 ?? 0), 0);
  const sells = pools.reduce((sum, pool) => sum + (pool.tokenSellsH24 ?? 0), 0);
  const notes: Note[] = [
    ...poolScanNotes(ctx.snapshot, 'active'),
    {
      code: 'POOL_COUNTS_WINDOW',
      params: {
        window: 'h24',
        pools: pools.length,
        quoteSidePools: pools.filter((pool) => pool.tokenSide === 'quote').length,
        perspective: ENDPOINTS.topPools.poolFiguresPerspective,
      },
    },
  ];
  const measured = { buys, sells, pools: pools.length };
  if (noTradesOnExit(ctx)) {
    return finding('sellPressurePools', settings, {
      level: 0,
      measured: { ...measured, noTrades24h: true },
      sources: [...sources, source(topPools, ['volume_usd.h24'])],
      notes,
    });
  }
  if (buys + sells < settings.minTransactions) {
    return finding('sellPressurePools', settings, {
      ...unknown('insufficient_sample', sources, notes),
      measured,
    });
  }
  const sellShare = sells / (buys + sells);
  const { level, threshold, step } = levelFrom(sellShare, settings.table);
  return finding('sellPressurePools', settings, {
    level,
    threshold,
    step,
    measured: { ...measured, sellShareCount: sellShare },
    sources,
    notes,
  });
}

function volumeToLiquidity(ctx: RuleContext): Finding {
  const settings = ctx.config.rules.volumeToLiquidity;
  const { topPools, poolComposition } = ctx.snapshot.sections;
  const sources = [source(topPools, ['volume_usd.h24']), source(poolComposition, COMPOSITION_FIELDS)];
  if (topPools.status !== 'ok' || ctx.pools === null) {
    return finding('volumeToLiquidity', settings, unknown(reasonOf(topPools), sources));
  }
  // Numerator and denominator over the same pools: counted exit pools that report a volume.
  const pools = ctx.pools.filter((pool) => pool.exit === 'counted' && pool.volumeH24Usd !== null);
  const volume = pools.reduce((sum, pool) => sum + (pool.volumeH24Usd ?? 0), 0);
  const liquidityUsd = exitLiquidityUsd(pools);
  const measured = { volumeH24Usd: volume, exitLiquidityUsd: liquidityUsd, pools: pools.length };
  if (pools.length === 0) {
    if (noTradesOnExit(ctx)) {
      return finding('volumeToLiquidity', settings, { level: 0, measured: { ...measured, noTrades24h: true }, sources });
    }
    const reason = exitPools(ctx.pools).length === 0 ? 'not_applicable' : reasonOf(poolComposition);
    return finding('volumeToLiquidity', settings, { ...unknown(reason, sources), measured });
  }
  if (liquidityUsd <= 0) {
    return finding('volumeToLiquidity', settings, { ...unknown('not_applicable', sources), measured });
  }
  const ratio = volume / liquidityUsd;
  const high = matchStep(ratio, settings.high);
  const low = high ? null : matchStep(ratio, settings.low);
  const matched = high ?? low;
  return finding('volumeToLiquidity', settings, {
    level: matched?.level ?? 0,
    threshold: matched?.label ?? null,
    step: matched?.step ?? null,
    measured: { ratio, ...measured },
    sources,
  });
}

function priceChange24h(ctx: RuleContext): Finding {
  const settings = ctx.config.rules.priceChange24h;
  const { topPools, poolComposition } = ctx.snapshot.sections;
  const sources = [
    source(topPools, ['price_change_percentage.h24']),
    source(poolComposition, COMPOSITION_FIELDS),
  ];
  if (topPools.status !== 'ok' || ctx.pools === null) {
    return finding('priceChange24h', settings, unknown(reasonOf(topPools), sources));
  }
  const pool = ctx.reference;
  if (!pool && noTradesOnExit(ctx)) {
    // Not traded, so no price was made in the last 24 hours: nothing moved.
    return finding('priceChange24h', settings, {
      level: 0,
      measured: { noTrades24h: true },
      sources: [source(topPools, ['volume_usd.h24'])],
    });
  }
  if (!pool) {
    const reason = exitPools(ctx.pools).length === 0 ? 'not_applicable' : reasonOf(poolComposition);
    return finding('priceChange24h', settings, unknown(reason, sources));
  }
  const notes: Note[] = [{ code: 'MEASURED_IN_POOL', params: { name: pool.name, address: pool.address } }];
  if (pool.tokenPriceChangeH24 === null) {
    return finding('priceChange24h', settings, unknown('missing_field', sources, notes));
  }
  const change = pool.tokenPriceChangeH24;
  const { level, threshold, step } = levelFrom(Math.abs(change), settings.table);
  return finding('priceChange24h', settings, {
    level,
    threshold,
    step,
    measured: { priceChangePercent: change },
    sources,
    notes,
  });
}

function gtScore(ctx: RuleContext): Finding {
  const settings = ctx.config.rules.gtScore;
  const { tokenInfo } = ctx.snapshot.sections;
  const sources = [source(tokenInfo, ['gt_score'])];
  if (tokenInfo.status !== 'ok') return finding('gtScore', settings, unknown(tokenInfo.reason, sources));
  const score = toNumber(tokenInfo.data.data.attributes.gt_score);
  if (score === null) return finding('gtScore', settings, unknown('missing_field', sources));
  const { level, threshold, step } = levelFrom(score, settings.table);
  return finding('gtScore', settings, { level, threshold, step, measured: { gtScore: score }, sources });
}

function communityReports(ctx: RuleContext): Finding {
  const settings = ctx.config.rules.communityReports;
  const { topPools } = ctx.snapshot.sections;
  const sources = [source(topPools, ['community_sus_report', 'relationships.base_token'])];
  if (topPools.status !== 'ok' || ctx.pools === null) {
    return finding('communityReports', settings, unknown(reasonOf(topPools), sources));
  }
  // Reports are about a pool; only pools where the queried token is the base token speak for it.
  // Inactive trusted pairs still count here: a report on a dead pool is still a warning.
  let worst: PoolFact | null = null;
  for (const pool of trustedPairPools(ctx.pools)) {
    if (pool.tokenSide !== 'base' || pool.communitySusReports === null) continue;
    if (!worst || pool.communitySusReports > (worst.communitySusReports ?? 0)) worst = pool;
  }
  if (!worst || worst.communitySusReports === null) {
    return finding('communityReports', settings, unknown('not_applicable', sources));
  }
  const { level, threshold, step } = levelFrom(worst.communitySusReports, settings.table);
  return finding('communityReports', settings, {
    level,
    threshold,
    step,
    measured: { susReports: worst.communitySusReports },
    sources,
    notes: [{ code: 'MEASURED_IN_POOL', params: { name: worst.name, address: worst.address } }],
  });
}

function gtScoreDetails(ctx: RuleContext): Finding {
  const settings = ctx.config.rules.gtScoreDetails;
  const { tokenInfo } = ctx.snapshot.sections;
  const sources = [source(tokenInfo, ['gt_score_details'])];
  if (tokenInfo.status !== 'ok') {
    return finding('gtScoreDetails', settings, unknown(tokenInfo.reason, sources));
  }
  const details = tokenInfo.data.data.attributes.gt_score_details ?? {};
  const subScores: Record<string, NoteScalar> = {};
  let lowCount = 0;
  let known = 0;
  for (const [name, raw] of Object.entries(details)) {
    const value = toNumber(raw);
    subScores[name] = value;
    if (value === null) continue;
    known++;
    if (value < settings.lowSubscoreBelow) lowCount++;
  }
  if (known === 0) return finding('gtScoreDetails', settings, unknown('missing_field', sources));
  const { level, threshold, step } = levelFrom(lowCount, settings.table);
  return finding('gtScoreDetails', settings, {
    level,
    threshold,
    step,
    measured: { lowSubScores: lowCount, lowSubscoreBelow: settings.lowSubscoreBelow, ...subScores },
    sources,
  });
}

function reasonOf(section: SectionResult<unknown>): UnknownReason {
  return section.status === 'unavailable' ? section.reason : 'missing_field';
}

/** Rules in report order. Keys must match RiskConfig['rules']. */
export const RULES: { readonly [K in RuleId]: (ctx: RuleContext) => Finding } = {
  exitLiquidity,
  poolAge,
  mintAuthority: (ctx) => authority('mintAuthority', 'mint_authority', ctx),
  freezeAuthority: (ctx) => authority('freezeAuthority', 'freeze_authority', ctx),
  tokenExtensions,
  holderConcentration,
  sellPressureTrades,
  sellPressurePools,
  volumeToLiquidity,
  priceChange24h,
  gtScore,
  communityReports,
  gtScoreDetails,
};
