/**
 * CoinGecko sends numeric fields as high-precision decimal strings. They are stored raw and parsed
 * only where a figure is used: by the pool scan (24h volume) and by the risk engine.
 */

/** Parses a number or decimal string. Anything else (null, '', NaN, Infinity) becomes null: never a guess. */
export function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
