const MAX_AMOUNT_BY_BITS: { [bits: number]: bigint } = {
  256: 2n ** 256n - 1n,
  160: 2n ** 160n - 1n
}

/**
 * True when the amount is the largest value its type can hold. Contracts use this value to mean
 * "no limit". Only the exact maximum counts, so a large but finite approval is not reported.
 * Kept out of the humanizer, so the UI shows "unlimited" by the same rule without importing it.
 */
export const isUnlimitedAmount = (amount: bigint, bits: 256 | 160 = 256): boolean =>
  amount === MAX_AMOUNT_BY_BITS[bits]
