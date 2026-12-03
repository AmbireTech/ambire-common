import { getAddress, isAddress, isHexString, ZeroAddress } from 'ethers'

import { CALLDATA_SELECTOR_HEX_LENGTH } from '../../decodeCall'
import { HumanizerVisualization, HumanizerWarning } from '../interfaces'
import {
  getAbiWordAsAddressHex,
  getAbiWordAsBigInt,
  getAddressVisualization,
  getLabel,
  getText,
  getToken,
  getWarning
} from '../utils'
import { SAFE_EXEC_TRANSACTION_SELECTOR } from './consts'

/** Details of a Safe transaction's additional gas-refund payment. */
export type SafeTxGasRefund = {
  // undefined when `refundReceiver` is the zero address - Safe.sol's handlePayment then pays
  // tx.origin (whoever broadcasts this transaction) instead of a fixed address, it does NOT mean
  // no refund is paid
  refundReceiver?: string
  gasToken: string
  // `gasUsed * effectiveGasPrice` is always added on top of this at execution time and can't be
  // known ahead of time, so this is only the extra, fully attacker-controlled additive component
  // (`baseGas * gasPrice`) - a guaranteed floor when nonzero, but frequently zero on its own
  // (baseGas defaults to 0), in which case the real payment still happens, its size just isn't
  // predictable from calldata alone
  minAmount: bigint
}

const toBigIntOrNull = (value: unknown): bigint | null => {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number' || typeof value === 'string') {
    try {
      return BigInt(value)
    } catch {
      return null
    }
  }

  return null
}

/**
 * Safe.sol's execTransaction only pays a gas refund at all when `gasPrice > 0` - see the
 * `if (gasPrice > 0) { payment = handlePayment(...) }` guard - independent of `baseGas`, which
 * only adds to the payment on top of the real (unknowable ahead of time) execution gas cost. Both
 * are static SafeTx/execTransaction fields, decodable without a relayer or ERC-7730 descriptor, so
 * this never depends on what fields an external descriptor declares - it works the same whether
 * the source is a signed SafeTx message or a broadcast execTransaction call.
 */
export const buildSafeTxGasRefund = (
  baseGas: unknown,
  gasPrice: unknown,
  gasToken: unknown,
  refundReceiver: unknown
): SafeTxGasRefund | null => {
  const bigintBaseGas = toBigIntOrNull(baseGas ?? 0)
  const bigintGasPrice = toBigIntOrNull(gasPrice ?? 0)
  if (bigintBaseGas === null || bigintGasPrice === null || bigintGasPrice <= 0n) return null

  const receiver =
    typeof refundReceiver === 'string' && isAddress(refundReceiver)
      ? getAddress(refundReceiver)
      : null

  return {
    refundReceiver: receiver && receiver !== ZeroAddress ? receiver : undefined,
    gasToken:
      typeof gasToken === 'string' && isAddress(gasToken) ? getAddress(gasToken) : ZeroAddress,
    minAmount: bigintBaseGas * bigintGasPrice
  }
}

// Positions of the static `execTransaction` arguments a gas refund is made of
const BASE_GAS_WORD = 5
const GAS_PRICE_WORD = 6
const GAS_TOKEN_WORD = 7
const REFUND_RECEIVER_WORD = 8

/**
 * The gas refund a Safe `execTransaction` call pays, read from its calldata. Its arguments are
 * static, so each one is read straight from its word instead of decoding the whole call: calldata
 * Safe accepts but strict ABI decoding rejects (e.g. `signatures` without their padding, or other
 * bytes in front of an address) still has its refund read. An address is read from the last 20
 * bytes of its word, the way Safe reads it. Null if it isn't such a call or it pays no refund
 */
export const getExecTransactionGasRefund = (callData: string): SafeTxGasRefund | null => {
  if (!isHexString(callData)) return null
  const selector = callData.slice(0, CALLDATA_SELECTOR_HEX_LENGTH).toLowerCase()
  if (selector !== SAFE_EXEC_TRANSACTION_SELECTOR) return null

  // `callData` is hex, so each word is read as long as the calldata is long enough to hold it
  const baseGas = getAbiWordAsBigInt(callData, BASE_GAS_WORD)
  const gasPrice = getAbiWordAsBigInt(callData, GAS_PRICE_WORD)
  const gasToken = getAbiWordAsAddressHex(callData, GAS_TOKEN_WORD)
  const refundReceiver = getAbiWordAsAddressHex(callData, REFUND_RECEIVER_WORD)
  if (baseGas === null || gasPrice === null || gasToken === null || refundReceiver === null) {
    return null
  }

  return buildSafeTxGasRefund(baseGas, gasPrice, gasToken, refundReceiver)
}

/** The warning that a Safe transaction also pays a gas refund, or none if it pays no refund */
export const getGasRefundWarning = (gasRefund: SafeTxGasRefund | null): HumanizerWarning[] =>
  gasRefund
    ? [
        getWarning(
          gasRefund.refundReceiver
            ? 'This transaction also sends a separate payment to the address below as a "gas refund", on top of what is shown above. Only proceed if you expect this'
            : 'This transaction also sends a separate payment to whoever broadcasts it, as a "gas refund", on top of what is shown above. Only proceed if you expect this',
          'SAFE{WALLET}_GAS_REFUND',
          undefined,
          gasRefund.refundReceiver
        )
      ]
    : []

/** Who gets a Safe transaction's gas refund and how much, as one line */
export const getGasRefundVisualization = (gasRefund: SafeTxGasRefund): HumanizerVisualization[] => [
  getLabel('Gas refund to'),
  gasRefund.refundReceiver
    ? getAddressVisualization(gasRefund.refundReceiver)
    : getText('whoever broadcasts this transaction'),
  gasRefund.minAmount > 0n
    ? getToken(gasRefund.gasToken, gasRefund.minAmount)
    : getText('amount depends on gas used')
]
