const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Cheap syntactic check for a Solana base58 public key (32-44 chars, base58 alphabet).
 * It rejects obvious garbage before any API credit is spent; it does not prove the account exists.
 */
export function isSolanaAddress(value: string): boolean {
  return BASE58_ADDRESS.test(value);
}

export class InvalidAddressError extends Error {
  constructor(value: string) {
    super(`Not a valid Solana address: "${value.slice(0, 64)}"`);
    this.name = 'InvalidAddressError';
  }
}
