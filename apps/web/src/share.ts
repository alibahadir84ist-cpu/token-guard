/**
 * The page's link to a check (/?t=<address>), the short address on the label and the countdown after
 * a 429. Pure: the page reads location and history itself; tested in test/share.test.ts.
 */
import { isSolanaAddress } from '@token-guard/core/browser';

/** The query parameter that holds the token address. */
export const ADDRESS_PARAM = 't';

/** How a visit starts, from its query string. */
export type Start =
  /** No address: the recorded example label. */
  | { kind: 'example' }
  /** A Solana address: it is checked at once. */
  | { kind: 'check'; address: string }
  /** Something else: it fills the box, with the field error. */
  | { kind: 'invalid'; address: string };

export function startFrom(search: string): Start {
  const value = new URLSearchParams(search).get(ADDRESS_PARAM)?.trim() ?? '';
  if (value === '') return { kind: 'example' };
  return isSolanaAddress(value) ? { kind: 'check', address: value } : { kind: 'invalid', address: value };
}

/** The query string with the address set; any other parameter is kept. */
export function searchWith(search: string, address: string): string {
  const params = new URLSearchParams(search);
  params.set(ADDRESS_PARAM, address);
  return `?${params.toString()}`;
}

/**
 * The page's URL without the token address, any other parameter kept: a wallet scan replaces the
 * check a ?t= link opened. Never empty: history.replaceState reads '' as "keep the current URL".
 */
export function withoutAddress(page: Pick<Location, 'pathname' | 'search'>): string {
  const params = new URLSearchParams(page.search);
  params.delete(ADDRESS_PARAM);
  const query = params.toString();
  return query === '' ? page.pathname : `${page.pathname}?${query}`;
}

/** The link that opens the page on a check of this address. */
export function linkTo(page: Pick<Location, 'origin' | 'pathname'>, address: string): string {
  return `${page.origin}${page.pathname}${searchWith('', address)}`;
}

/** "7iEq…eA22": the first and last four characters, as wallets show addresses. */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** Whole seconds left until `until` (ms since the epoch), rounded up and never below 0. */
export function secondsLeft(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}
