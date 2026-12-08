/**
 * The tokenExtensions rule: Token-2022 extensions read from the mint account (Solana RPC), its score,
 * floor and label row, and its TR/EN wording. The parsing of the RPC answer is tested in
 * test/solana/rpc.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { FLOOR_REASON_TEXT, REPORT_LANGUAGES, REPORT_TEXT, type ReportLanguage } from '../../src/report/glossary';
import { buildReport, type ReportItem, type TokenReport } from '../../src/report/report';
import { RISK_CONFIG } from '../../src/risk/config';
import { assessToken } from '../../src/risk/engine';
import type { RiskAssessment } from '../../src/risk/types';
import { NOW, coinData, feeConfig, mintAccount, snapshot, token2022Account, tokenInfo, unavailable } from './fixtures';

const DELEGATE = '3sNBr7kMccME5D55xNgsmYpZnzPgP2g12CixAajXypn6';
const HOOK_PROGRAM = 'HooKF1ow5qcsZtUw3RCHuVLumL5XyGHsXo6TKbyG8T1u';
const settings = RISK_CONFIG.rules.tokenExtensions;

const assess = (...args: Parameters<typeof snapshot>) => assessToken(snapshot(...args), { now: NOW });
const withMint = (account: ReturnType<typeof mintAccount>) => assess({ mintAccount: account });
const extensionsOf = (assessment: RiskAssessment) => {
  const found = assessment.findings.find((f) => f.ruleId === 'tokenExtensions');
  if (!found) throw new Error('no tokenExtensions finding');
  return found;
};
const itemOf = (report: TokenReport): ReportItem => {
  const { details } = report;
  const all = [...details.unknowns, ...details.risks, ...details.info, ...details.otherChecks];
  const item = all.find((entry) => entry.ruleId === 'tokenExtensions');
  if (!item) throw new Error('no tokenExtensions item');
  return item;
};
const pick = (language: ReportLanguage, tr: string, en: string) => (language === 'tr' ? tr : en);

describe('tokenExtensions rule', () => {
  it('is a main rule with its weight, levels and the permanent delegate floor in the config', () => {
    expect(settings).toMatchObject({
      weight: 12,
      extra: false,
      permanentDelegate: { level: 1, issuerControlledLevel: 0.5, floor: { minScore: 80, reason: 'PERMANENT_DELEGATE' } },
      transferHookLevel: 0.5,
      nonTransferableLevel: 1,
      frozenByDefaultLevel: 1,
    });
    expect(settings.transferFee).toEqual({
      compare: 'atLeast',
      unit: '%',
      steps: [
        { threshold: 25, level: 1 },
        { threshold: 5, level: 0.5 },
      ],
    });
    // Its floor has to reach the summary: it is never a technical rule.
    expect(RISK_CONFIG.summary.technicalRules).not.toContain('tokenExtensions');
  });

  it('finds no risk on a classic SPL token, and none on a Token-2022 mint without the checked extensions', () => {
    for (const account of [mintAccount(), token2022Account({ names: ['metadataPointer', 'tokenMetadata'] })]) {
      const finding = extensionsOf(withMint(account));
      expect(finding).toMatchObject({ status: 'ok', level: 0, points: 0, step: null });
      expect(finding.floor).toMatchObject({ minScore: 80, triggered: false });
    }
  });

  it('turns a permanent delegate into a strong risk with a floor of 80', () => {
    const result = withMint(token2022Account({ names: ['permanentDelegate'], permanentDelegate: DELEGATE }));
    expect(extensionsOf(result)).toMatchObject({
      status: 'risk',
      level: 1,
      floor: { minScore: 80, triggered: true, reason: 'PERMANENT_DELEGATE' },
      measured: { permanentDelegate: DELEGATE, tokenProgram: 'spl-token-2022' },
    });
    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.band).toBe('critical');
    expect(result.floorsApplied).toContainEqual({ ruleId: 'tokenExtensions', minScore: 80, reason: 'PERMANENT_DELEGATE' });
  });

  it('counts only the delegate on a PYUSD-like mint: a 0% fee and a hook with no program are no risk', () => {
    const finding = extensionsOf(
      withMint(
        token2022Account({
          names: ['permanentDelegate', 'transferFeeConfig', 'transferHook'],
          permanentDelegate: DELEGATE,
          transferFee: feeConfig(0, 0, DELEGATE),
          transferHook: { program: null, authority: DELEGATE },
        }),
      ),
    );
    expect(finding).toMatchObject({ level: 1, step: null, measured: { transferFeePercent: 0, transferFeeLevel: 0 } });
    expect(finding.measured.transferHookProgram).toBeNull();
  });

  it('words a transfer fee by its thresholds: under 5% no risk, from 5% a caution, from 25% a strong sign', () => {
    const levelFor = (basisPoints: number) =>
      extensionsOf(withMint(token2022Account({ names: ['transferFeeConfig'], transferFee: feeConfig(basisPoints) })));
    expect(levelFor(499)).toMatchObject({ status: 'ok', level: 0, step: null, measured: { transferFeePercent: 4.99 } });
    expect(levelFor(500)).toMatchObject({
      status: 'risk',
      level: 0.5,
      threshold: 'atLeast 5 % -> 0.5',
      step: { compare: 'atLeast', threshold: 5, unit: '%', level: 0.5 },
    });
    expect(levelFor(2_500)).toMatchObject({ level: 1, step: { threshold: 25 } });
  });

  it('counts the higher of the two fee settings: a raise that is already set counts now', () => {
    const finding = extensionsOf(
      withMint(token2022Account({ names: ['transferFeeConfig'], transferFee: feeConfig(100, 3_000) })),
    );
    expect(finding).toMatchObject({
      level: 1,
      measured: { transferFeePercent: 30, transferFeeOlderPercent: 1, transferFeeNewerPercent: 30, transferFeeNewerEpoch: 601 },
    });
  });

  it('marks a transfer hook program as a caution, and a token that cannot be transferred or starts frozen as strong', () => {
    const hook = extensionsOf(
      withMint(token2022Account({ names: ['transferHook'], transferHook: { program: HOOK_PROGRAM, authority: null } })),
    );
    expect(hook).toMatchObject({ status: 'risk', level: 0.5, floor: { triggered: false } });
    const locked = extensionsOf(withMint(token2022Account({ names: ['nonTransferable'], nonTransferable: true })));
    expect(locked).toMatchObject({ status: 'risk', level: 1, floor: { triggered: false } });
    const frozen = extensionsOf(
      withMint(token2022Account({ names: ['defaultAccountState'], defaultAccountState: 'frozen' })),
    );
    expect(frozen).toMatchObject({ status: 'risk', level: 1, floor: { triggered: false } });
    const thawed = extensionsOf(
      withMint(token2022Account({ names: ['defaultAccountState'], defaultAccountState: 'initialized' })),
    );
    expect(thawed).toMatchObject({ status: 'ok', level: 0 });
  });

  it('takes the highest level when several extensions are set, and shows the fee threshold only when the fee set it', () => {
    const both = extensionsOf(
      withMint(
        token2022Account({
          names: ['transferFeeConfig', 'nonTransferable'],
          transferFee: feeConfig(600),
          nonTransferable: true,
        }),
      ),
    );
    expect(both).toMatchObject({ level: 1, step: null, threshold: null });
  });

  it('never says "none" when the mint account could not be read: unknown, and the floor lifts the range', () => {
    for (const account of [
      unavailable<never>('solana-rpc-mint-account', 'skipped'),
      unavailable<never>('solana-rpc-mint-account', 'rate_limited'),
    ]) {
      const result = assess({ mintAccount: account });
      expect(extensionsOf(result)).toMatchObject({ status: 'unknown', level: null });
      expect(result.range.max).toBeGreaterThanOrEqual(80);
      expect(result.confidence).toBeLessThan(1);
    }
  });

  it('stays unknown when an extension could not be read and no risk was found, but keeps a risk it did find', () => {
    const unread = assess({ mintAccount: token2022Account({ unreadable: 1 }) });
    expect(extensionsOf(unread)).toMatchObject({ status: 'unknown', unknownReason: 'unreadable' });
    expect(unread.range.max).toBeGreaterThanOrEqual(80);
    const withDelegate = extensionsOf(
      withMint(token2022Account({ names: ['permanentDelegate'], permanentDelegate: DELEGATE, unreadable: 1 })),
    );
    expect(withDelegate).toMatchObject({ status: 'risk', floor: { triggered: true }, measured: { unreadableExtensions: 1 } });
  });
});

describe('tokenExtensions report (TR/EN)', () => {
  const delegateMint = () =>
    withMint(
      token2022Account({
        names: ['permanentDelegate', 'metadataPointer', 'tokenMetadata'],
        permanentDelegate: DELEGATE,
      }),
    );

  it.each(REPORT_LANGUAGES)('shows a classic SPL token as "none", with no risk (%s)', (language) => {
    const words = REPORT_TEXT[language];
    const item = itemOf(buildReport(withMint(mintAccount()), language));
    expect(item.fact).toMatchObject({
      name: pick(language, 'Token uzantıları', 'Token extensions'),
      term: 'Token-2022',
      value: pick(language, 'yok', 'none'),
      mark: 'clear',
      floorNote: null,
      source: 'Solana RPC (mint account) (extensions)',
      rule: 'tokenExtensions',
    });
    expect(item.text).toBe(pick(language, 'Token uzantıları: yok.', 'Token extensions: none.'));
    expect(item.details).toEqual([words.rules.tokenExtensions.classic]);
  });

  it.each(REPORT_LANGUAGES)("puts the user's sentence on a permanent delegate in the summary, the floor note in the row (%s)", (language) => {
    const sentence = pick(
      language,
      "Çıkaran kişi bu token'ı herhangi bir cüzdandan alabilir ya da yakabilir.",
      'The issuer can take or burn this token from any wallet.',
    );
    const report = buildReport(delegateMint(), language);
    const item = itemOf(report);
    expect(item.fact).toMatchObject({
      value: pick(language, 'kalıcı yetkili', 'permanent delegate'),
      mark: 'severe',
      floorNote: REPORT_TEXT[language].factFloorNote(FLOOR_REASON_TEXT[language].PERMANENT_DELEGATE, '80'),
    });
    // The floor note already says it on the row: the sentence is not repeated under it.
    expect(item.details).not.toContain(sentence);
    expect(item.details).toContain(REPORT_TEXT[language].rules.tokenExtensions.others('metadataPointer, tokenMetadata'));
    // The summary: the risk in the user's words, the floor in the verdict, the floor's advice.
    expect(report.summary.risks[0]).toEqual({ ruleId: 'tokenExtensions', text: sentence });
    expect(report.summary.verdict).toContain(FLOOR_REASON_TEXT[language].PERMANENT_DELEGATE);
    expect(report.summary.advice.labelText).toBe(REPORT_TEXT[language].summary.floorAdvice.PERMANENT_DELEGATE);
    expect(report.summary.advice.labelText.startsWith(sentence.slice(0, -1))).toBe(true);
    // The delegate's address is a measured value, never a figure on the row.
    expect(item.fact.value).not.toContain(DELEGATE);
  });

  it.each(REPORT_LANGUAGES)('shows a fee to the hundredth, and lists it in the summary only from 5% (%s)', (language) => {
    const feeOf = (basisPoints: number) =>
      buildReport(withMint(token2022Account({ names: ['transferFeeConfig'], transferFee: feeConfig(basisPoints) })), language);
    const below = feeOf(499);
    expect(itemOf(below).fact).toMatchObject({
      value: pick(language, '%4,99 transfer ücreti', '4.99% transfer fee'),
      mark: 'clear',
    });
    expect(below.summary.risks.map((r) => r.ruleId)).not.toContain('tokenExtensions');
    const at = feeOf(500);
    expect(itemOf(at).fact).toMatchObject({
      mark: 'caution',
      threshold: pick(language, '%5 ve üzeri', '5% or more'),
    });
    expect(at.summary.risks).toContainEqual({
      ruleId: 'tokenExtensions',
      text: REPORT_TEXT[language].summaryRules.tokenExtensions.transferFee(pick(language, '%5', '5%')),
    });
  });

  it.each(REPORT_LANGUAGES)('names both fee settings when they differ, and who can change the fee (%s)', (language) => {
    const rules = REPORT_TEXT[language].rules.tokenExtensions;
    const item = itemOf(
      buildReport(
        withMint(token2022Account({ names: ['transferFeeConfig'], transferFee: feeConfig(100, 3_000, DELEGATE) })),
        language,
      ),
    );
    expect(item.details).toContain(rules.feeSettings(pick(language, '%1', '1%'), pick(language, '%30', '30%'), '601'));
    expect(item.details).toContain(rules.feeCanChange);
    expect(item.fact.mark).toBe('severe');
  });

  it.each(REPORT_LANGUAGES)('says a fee can still be set when it is 0% and someone holds its authority (PYUSD) (%s)', (language) => {
    const rules = REPORT_TEXT[language].rules.tokenExtensions;
    const item = itemOf(
      buildReport(withMint(token2022Account({ names: ['transferFeeConfig'], transferFee: feeConfig(0, 0, DELEGATE) })), language),
    );
    expect(item.fact).toMatchObject({ value: pick(language, 'yok', 'none'), mark: 'clear' });
    expect(item.details).toContain(rules.feeCanBeSet);
    expect(item.details).not.toContain(rules.feeCanChange);
  });

  it.each(REPORT_LANGUAGES)('says a hook can still be set when its extension has no program yet (%s)', (language) => {
    const rules = REPORT_TEXT[language].rules.tokenExtensions;
    const unset = itemOf(
      buildReport(withMint(token2022Account({ names: ['transferHook'], transferHook: { program: null, authority: DELEGATE } })), language),
    );
    expect(unset.fact).toMatchObject({ value: pick(language, 'yok', 'none'), mark: 'clear' });
    expect(unset.details).toContain(rules.hookCanBeSet);
    const set = itemOf(
      buildReport(withMint(token2022Account({ names: ['transferHook'], transferHook: { program: HOOK_PROGRAM, authority: null } })), language),
    );
    expect(set.fact).toMatchObject({ value: pick(language, 'transfer kancası', 'transfer hook'), mark: 'caution' });
    expect(set.details).toContain(rules.transferHook);
    expect(set.details).not.toContain(rules.hookCanBeSet);
  });

  it.each(REPORT_LANGUAGES)('lists every extension found on the row, strongest first (%s)', (language) => {
    const item = itemOf(
      buildReport(
        withMint(
          token2022Account({
            names: ['transferFeeConfig', 'defaultAccountState', 'nonTransferable'],
            transferFee: feeConfig(1_000),
            defaultAccountState: 'frozen',
            nonTransferable: true,
          }),
        ),
        language,
      ),
    );
    expect(item.fact.value).toBe(
      pick(
        language,
        'transfer edilemez, hesaplar donuk başlar ve %10 transfer ücreti',
        'cannot be transferred, accounts start frozen, and 10% transfer fee',
      ),
    );
    expect(item.fact.mark).toBe('severe');
  });

  it.each(REPORT_LANGUAGES)('says unknown, with its reason, when the mint account was not read (%s)', (language) => {
    const report = buildReport(assess({ mintAccount: unavailable('solana-rpc-mint-account', 'skipped') }), language);
    const item = itemOf(report);
    expect(item.fact).toMatchObject({ value: REPORT_TEXT[language].unknownWord, mark: 'unknown' });
    expect(item.text).toBe(
      pick(language, 'Token uzantıları (Token-2022): bilinmiyor (sorgulanmadı).', 'Token extensions (Token-2022): unknown (not queried).'),
    );
    // The missing-data line names it in plain words once confidence drops below the minimum.
    expect(REPORT_TEXT[language].topic.tokenExtensions).toBe(pick(language, 'token uzantıları', 'token extensions'));
  });

  it.each(REPORT_LANGUAGES)('counts the extensions it could not read (%s)', (language) => {
    const item = itemOf(buildReport(assess({ mintAccount: token2022Account({ unreadable: 2 }) }), language));
    expect(item.text).toBe(
      pick(language, 'Token uzantıları (Token-2022): bilinmiyor (okunamadı).', 'Token extensions (Token-2022): unknown (could not be read).'),
    );
    expect(item.details).toEqual([REPORT_TEXT[language].rules.tokenExtensions.unreadable('2', 2)]);
  });
});

describe('permanent delegate on a verified issuer-controlled token (the user\'s decision, 2026-12-06)', () => {
  const delegate = token2022Account({ names: ['permanentDelegate'], permanentDelegate: DELEGATE });
  /** A token listed on CoinGecko with both authorities closed, so only the delegate is in question. */
  const listed = (overrides: Parameters<typeof tokenInfo>[0] = {}) =>
    tokenInfo({ coingecko_coin_id: 'paypal-usd', gt_verified: true, mint_authority: 'no', freeze_authority: 'no', ...overrides });
  const issuerSentence = (language: ReportLanguage) =>
    pick(
      language,
      "İhraççı bu token'ı herhangi bir cüzdandan alabilir ya da yakabilir. Düzenlemeye tabi token'larda genelde yasal uyum için tutulur.",
      'The issuer can take or burn this token from any wallet. Regulated tokens usually keep this power for legal compliance.',
    );

  it('keeps the exempt level a caution: under the level that makes a strong sign', () => {
    expect(settings.permanentDelegate.issuerControlledLevel).toBeGreaterThan(0);
    expect(settings.permanentDelegate.issuerControlledLevel).toBeLessThan(RISK_CONFIG.facts.severeLevel);
  });

  it('gives a verified stablecoin a caution without the floor, with the issuer sources and note', () => {
    const result = assess({ tokenInfo: listed(), coinData: coinData(['Stablecoins', 'Solana Ecosystem']), mintAccount: delegate });
    const finding = extensionsOf(result);
    expect(finding).toMatchObject({
      status: 'risk',
      level: settings.permanentDelegate.issuerControlledLevel,
      floor: { triggered: false },
      measured: { permanentDelegate: DELEGATE, permanentDelegateIssuerCategory: 'Stablecoins' },
    });
    expect(finding.notes).toContainEqual({
      code: 'ISSUER_CONTROLLED',
      params: { authority: 'permanentDelegate', category: 'Stablecoins', gtVerified: true },
    });
    expect(finding.sources.map(({ endpointId }) => endpointId)).toEqual(['solana-rpc-mint-account', 'token-info', 'coin-data']);
    expect(result.floorsApplied).toEqual([]);
  });

  it.each(REPORT_LANGUAGES)('words it with the user\'s sentence and a ! on the row (%s)', (language) => {
    const report = buildReport(
      assess({ tokenInfo: listed(), coinData: coinData(['Stablecoins']), mintAccount: delegate }),
      language,
    );
    const item = itemOf(report);
    expect(item.fact).toMatchObject({ value: pick(language, 'kalıcı yetkili', 'permanent delegate'), mark: 'caution', floorNote: null });
    expect(item.details).toContain(issuerSentence(language));
    expect(item.details).toContain(REPORT_TEXT[language].rules.tokenExtensions.delegateIssuer('Stablecoins'));
    expect(report.summary.risks).toContainEqual({ ruleId: 'tokenExtensions', text: issuerSentence(language) });
    expect(report.summary.verdict).not.toContain(FLOOR_REASON_TEXT[language].PERMANENT_DELEGATE);
  });

  it.each([
    ['not verified on GeckoTerminal', listed({ gt_verified: false }), coinData(['Stablecoins'])],
    ['a meme category cancels the exemption', listed(), coinData(['Stablecoins', 'Meme'])],
    ['no issuer category', listed(), coinData(['Solana Ecosystem'])],
    ['not listed on CoinGecko', listed({ coingecko_coin_id: null }), coinData(['Stablecoins'])],
  ])('keeps ✕ and the floor of 80 when the token is not a verified issuer token: %s', (_case, info, coins) => {
    const result = assess({ tokenInfo: info, coinData: coins, mintAccount: delegate });
    expect(extensionsOf(result)).toMatchObject({
      level: settings.permanentDelegate.level,
      floor: { minScore: 80, triggered: true },
      measured: { permanentDelegateIssuerCategory: null },
    });
    expect(result.score).toBeGreaterThanOrEqual(80);
  });

  it.each(REPORT_LANGUAGES)('keeps ✕ and the floor when the issuer check failed, and says why (%s)', (language) => {
    const result = assess({ tokenInfo: listed(), coinData: unavailable('coin-data', 'rate_limited'), mintAccount: delegate });
    expect(extensionsOf(result)).toMatchObject({ floor: { triggered: true } });
    expect(extensionsOf(result).notes).toContainEqual({ code: 'ISSUER_STATUS_UNKNOWN', params: { reason: 'rate_limited' } });
    const item = itemOf(buildReport(result, language));
    expect(item.fact.mark).toBe('severe');
    expect(item.details).toContain(REPORT_TEXT[language].rules.issuerUnknown);
  });
});
