/**
 * User-facing wording for terms a report must explain (TR first, EN second). Only words live here:
 * every number in a report comes from the engine's findings.
 */
import type { FloorReason } from '../risk/config';

export type ReportLanguage = 'tr' | 'en';

/** "Exit liquidity", with the one-sentence explanation shown next to its value. */
export const EXIT_LIQUIDITY_TEXT: Readonly<
  Record<ReportLanguage, { label: string; explain: (trustedQuotes: string) => string }>
> = {
  tr: {
    label: 'Çıkış likiditesi',
    explain: (trustedQuotes) =>
      `Çıkış likiditesi, havuzlarda bu token'ın karşısında duran güvenilir token'ların (${trustedQuotes}) ` +
      `toplam dolar değeridir; token'ı satarak havuzlardan en fazla bu kadarını alabilirsiniz ve ` +
      `token'ın kendi tarafındaki rezerv buna sayılmaz.`,
  },
  en: {
    label: 'Exit liquidity',
    explain: (trustedQuotes) =>
      `Exit liquidity is the total dollar value of trusted tokens (${trustedQuotes}) sitting opposite ` +
      `this token in its pools: the most you could take out of the pools by selling it, without ` +
      `counting the token's own side of the reserves.`,
  },
};

/** Reasons a score floor was applied. */
export const FLOOR_REASON_TEXT: Readonly<Record<ReportLanguage, Readonly<Record<FloorReason, string>>>> = {
  tr: {
    LIQUIDITY_PULLED: 'likidite çekilmiş',
    NO_TRUSTED_EXIT: 'güvenilir çıkış yok',
    LOW_EXIT_LIQUIDITY: 'çıkış likiditesi çok düşük',
    OPEN_MINT_AUTHORITY: 'yeni token basma yetkisi açık',
    OPEN_FREEZE_AUTHORITY: 'dondurma yetkisi açık',
    VERY_NEW_TOKEN: 'çok yeni token',
  },
  en: {
    LIQUIDITY_PULLED: 'liquidity pulled',
    NO_TRUSTED_EXIT: 'no trusted exit',
    LOW_EXIT_LIQUIDITY: 'very low exit liquidity',
    OPEN_MINT_AUTHORITY: 'mint authority is open',
    OPEN_FREEZE_AUTHORITY: 'freeze authority is open',
    VERY_NEW_TOKEN: 'very new token',
  },
};
