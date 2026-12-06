/**
 * Node-free entry for the web app (`@token-guard/core/browser`): the API contract, the report types
 * and wording, address validation and the attribution. It never exports env.ts or the CoinGecko and
 * Solana RPC clients: the web app never calls CoinGecko and never sees a key.
 * test/browser.test.ts keeps the runtime imports of this file free of Node and of those modules.
 */
export * from './api-contract';
export * from './attribution';
export * from './solana/address';
export * from './report/glossary';
export * from './report/token-check';
export type {
  FactMark,
  ReportDetails,
  ReportFact,
  ReportItem,
  ReportSummary,
  SummaryRisk,
  TokenReport,
} from './report/report';
export type { RiskBand } from './risk/config';
export type * from './risk/types';
