import { getAddress, Interface, isAddress, isHexString, ZeroAddress } from 'ethers'

import { execTransactionAbi } from '../../../consts/safe'
import { HumanizerVisualization, HumanizerWarning } from '../interfaces'
import { getAddressVisualization, getLabel, getText, getToken, getWarning } from '../utils'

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

const EXEC_TRANSACTION_SELECTOR = new Interface(execTransactionAbi).getFunction(
  'execTransaction'
)?.selector
const SELECTOR_HEX_LENGTH = 10
const ABI_WORD_HEX_LENGTH = 64
const ADDRESS_HEX_LENGTH = 40
// Positions of the static `execTransaction` arguments a gas refund is made of
const BASE_GAS_WORD = 5
const GAS_PRICE_WORD = 6
const GAS_TOKEN_WORD = 7
const REFUND_RECEIVER_WORD = 8

const getAbiWord = (callData: string, wordIndex: number): string | null => {
  const wordStart = SELECTOR_HEX_LENGTH + wordIndex * ABI_WORD_HEX_LENGTH
  const wordEnd = wordStart + ABI_WORD_HEX_LENGTH
  if (callData.length < wordEnd) return null

  return callData.slice(wordStart, wordEnd)
}

/**
 * The gas refund a Safe `execTransaction` call pays, read from its calldata. Its arguments are
 * static, so each one is read straight from its word instead of decoding the whole call: calldata
 * Safe accepts but strict ABI decoding rejects (e.g. `signatures` without their padding, or other
 * bytes in front of an address) still has its refund read. An address is read from the last 20
 * bytes of its word, the way Safe reads it. Null if it isn't such a call or it pays no refund
 */
export const getExecTransactionGasRefund = (callData: string): SafeTxGasRefund | null => {
  if (!isHexString(callData)) return null
  if (callData.slice(0, SELECTOR_HEX_LENGTH).toLowerCase() !== EXEC_TRANSACTION_SELECTOR) {
    return null
  }

  const baseGas = getAbiWord(callData, BASE_GAS_WORD)
  const gasPrice = getAbiWord(callData, GAS_PRICE_WORD)
  const gasToken = getAbiWord(callData, GAS_TOKEN_WORD)
  const refundReceiver = getAbiWord(callData, REFUND_RECEIVER_WORD)
  if (baseGas === null || gasPrice === null || gasToken === null || refundReceiver === null) {
    return null
  }

  return buildSafeTxGasRefund(
    BigInt(`0x${baseGas}`),
    BigInt(`0x${gasPrice}`),
    `0x${gasToken.slice(-ADDRESS_HEX_LENGTH)}`,
    `0x${refundReceiver.slice(-ADDRESS_HEX_LENGTH)}`
  )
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
