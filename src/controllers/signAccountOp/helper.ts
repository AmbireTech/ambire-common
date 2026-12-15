import { isError } from 'ethers'

import EmittableError from '../../classes/EmittableError'

import { WARNINGS } from '../../consts/signAccountOp/errorHandling'
import { getRpcErrorReply } from '../../libs/mevProtection/mevProtection'
import { Price } from '../../interfaces/assets'
import { TraceCallDiscoveryStatus, Warning } from '../../interfaces/signAccountOp'
import { AccountOp } from '../../libs/accountOp/accountOp'
import { FeePaymentOption } from '../../libs/estimate/interfaces'
import { buildSafeTxGasRefund } from '../../libs/humanizer/erc7730/safeTxGasRefund'
import { shouldDisplaySafeDelegateCallWarning } from '../../libs/humanizer/modules/Safe'
import { TokenResult } from '../../libs/portfolio'
import { doCallsMatchSafeTx } from '../../libs/safe/helpers'
import { getAccountPortfolioTotal, getTotal } from '../../libs/portfolio/helpers'
import { AccountState } from '../../libs/portfolio/interfaces'
import { safeTokenAmountAndNumberMultiplication } from '../../utils/numbers/formatters'

/**
 * - `safe-owner-approval` - the transaction of a smart account owner of a Safe that approves a Safe
 * transaction onchain, see SignAccountOpController.initSafeOwnerApproval
 */
export type SignAccountOpType =
  | 'default'
  | 'one-click-swap-and-bridge'
  | 'one-click-transfer'
  | 'one-click-limit-order'
  | 'safe-owner-approval'

function getFeeSpeedIdentifier(option: FeePaymentOption, accountAddr: string) {
  return `${option.paidBy}:${option.token.address}:${option.token.symbol.toLowerCase()}:${
    option.token.flags.onGasTank ? 'gasTank' : 'feeToken'
  }`
}

function getTokenUsdAmount(token: TokenResult, gasAmount: bigint): string {
  const isUsd = (price: Price) => price.baseCurrency === 'usd'
  const usdPrice = token.priceIn.find(isUsd)?.price

  if (!usdPrice) return ''

  return safeTokenAmountAndNumberMultiplication(gasAmount, token.decimals, usdPrice)
}

function getSignificantBalanceDecreaseWarning(
  portfolioState: AccountState,
  chainId: bigint,
  discoveryStatus: TraceCallDiscoveryStatus
): Warning | null {
  const portfolioNetworkState = portfolioState?.[chainId.toString()]

  // calculate this only after traceCall has ended
  const isDiscoveryOver =
    discoveryStatus === TraceCallDiscoveryStatus.Failed ||
    discoveryStatus === TraceCallDiscoveryStatus.Done

  if (portfolioNetworkState && portfolioNetworkState.result && isDiscoveryOver) {
    const totalInUSD = getAccountPortfolioTotal(portfolioState, ['rewards', 'gasTank'], false)
    const simulatedTokens = portfolioNetworkState.result.tokens.filter(
      (t) => typeof t.amountPostSimulation === 'bigint'
    )

    if (!simulatedTokens.length) return null

    // Calculates the amount on the pending block * the price of the token
    const simulatedTokensValueBeforeSimulationInUSD = getTotal(simulatedTokens, null, {
      includeHiddenTokens: true,
      beforeSimulation: true
    })?.usd
    // Calculates the amount after the simulation * the price of the token
    const simulatedTokensValueAfterSimulationInUSD = getTotal(simulatedTokens, null, {
      includeHiddenTokens: true,
      beforeSimulation: false
    })?.usd

    if (
      typeof simulatedTokensValueBeforeSimulationInUSD !== 'number' ||
      typeof simulatedTokensValueAfterSimulationInUSD !== 'number'
    )
      return null

    const absoluteDecreaseInUSD =
      simulatedTokensValueBeforeSimulationInUSD - simulatedTokensValueAfterSimulationInUSD

    // In case the balance increased or stayed the same
    if (absoluteDecreaseInUSD <= 0) return null

    const hasSignificantBalanceDecrease =
      absoluteDecreaseInUSD >= totalInUSD * 0.2 && absoluteDecreaseInUSD >= 1000

    if (!hasSignificantBalanceDecrease) return null

    return WARNINGS.significantBalanceDecrease
  }

  return null
}

const getUnknownTokenWarning = (pending: AccountState, chainId: bigint): Warning | null => {
  const networkData = pending?.[chainId.toString()]

  if (networkData?.isLoading) return null

  const tokens = networkData?.result?.tokens || []
  const hasUnknownTokens = tokens.some((t) => t.flags.suspectedType)

  return hasUnknownTokens ? WARNINGS.unknownToken : null
}

const getFeeTokenPriceUnavailableWarning = (
  hasSpeed: boolean,
  feeTokenHasPrice: boolean,
  areTokenPricesEnabled: boolean
): Warning | null => {
  if (!areTokenPricesEnabled || !hasSpeed || feeTokenHasPrice) return null

  return WARNINGS.feeTokenPriceUnavailable
}

function getSafeDelegateCallWarning(accountOp: AccountOp): Warning | null {
  if (!accountOp.safeTx) return null

  const shouldWarn = shouldDisplaySafeDelegateCallWarning(
    BigInt(accountOp.safeTx.operation),
    accountOp.safeTx.to
  )

  return shouldWarn ? WARNINGS.safeDelegateCall : null
}

/**
 * A warning for a Safe transaction from the Safe Transaction Service that is shown as it will be
 * sent instead of as its calls, because they couldn't be read from it exactly (see getSafeTxCalls).
 * Its estimated effects come from simulating it as a plain call, so they may be inaccurate
 */
function getSafeTxNotShownAsCallsWarning(accountOp: AccountOp): Warning | null {
  if (!accountOp.safeTx || doCallsMatchSafeTx(accountOp.calls, accountOp.safeTx)) return null

  return WARNINGS.safeTxNotShownAsCalls
}

// Reuses the same "sus" gas refund detection the humanizer already applies when a Safe signer
// signs the raw SafeTx message (see getSafeTxMessageWarnings in libs/humanizer/erc7730/humanize.ts),
// so the account-op level sign screen (i.e. signing with the Safe account itself) warns about it too.
// The wording is intentionally its own (not humanizer's getGasRefundWarning text) - this renders
// as a standalone banner with no adjacent visualization row, so it can't reference "the address
// below" or "what is shown above" and has to spell out the address itself.
function getSafeGasRefundWarning(accountOp: AccountOp): Warning | null {
  if (!accountOp.safeTx) return null

  const gasRefund = buildSafeTxGasRefund(
    accountOp.safeTx.baseGas,
    accountOp.safeTx.gasPrice,
    accountOp.safeTx.gasToken,
    accountOp.safeTx.refundReceiver
  )
  if (!gasRefund) return null

  const text = gasRefund.refundReceiver
    ? `This transaction also sends a separate payment to ${gasRefund.refundReceiver} as a "gas refund", on top of the transaction itself. Only proceed if you expect this.`
    : `This transaction also sends a separate payment to whoever broadcasts it, as a "gas refund", on top of the transaction itself. Only proceed if you expect this.`

  return {
    id: 'safeGasRefund',
    title: 'Suspicious gas refund detected',
    text
  }
}

const isUnderpriced = (msg: string): boolean => {
  return (
    msg.includes('underpriced') ||
    msg.includes('Fee confirmation failed') ||
    msg.includes('maxFeePerGas') ||
    msg.includes('maxPriorityFeePerGas')
  )
}
/**
 * Whether the node refused a raw txn because another pending txn of the sender already uses
 * its nonce, and the new fee is not high enough to replace it.
 */
const isReplacementRefused = (error: unknown): boolean =>
  isError(error, 'REPLACEMENT_UNDERPRICED') ||
  (error instanceof Error && error.message.includes('replacement transaction underpriced'))

/** Whether the node refused a raw txn because its nonce was already used by a mined txn. */
const isNonceTooLow = (error: unknown): boolean =>
  isError(error, 'NONCE_EXPIRED') ||
  (error instanceof Error && error.message.includes('nonce too low'))

/**
 * Whether the node refused a raw txn because it already has the exact same txn, so it was sent
 * before. A wrong match would report a txn as sent when it never went out, so only the exact
 * answer of Geth and its forks counts.
 */
const isTxnAlreadyKnown = (error: unknown): boolean =>
  error instanceof Error && error.message.includes('already known')

/**
 * Returns only the message the broadcast service (bundler, RPC, relayer) responded with.
 *
 * ethers wraps a failed JSON-RPC request in an error whose message also contains the
 * request payload. For a bundler that payload is the user operation, which always has
 * `maxFeePerGas` and `maxPriorityFeePerGas`, so checking the full message with
 * `isUnderpriced` would treat every bundler error as a fee change.
 */
const getBroadcastServiceErrorMessage = (error?: Error): string => {
  if (!error) return ''
  if (!('shortMessage' in error) || typeof error.shortMessage !== 'string') return error.message

  // ethers keeps the service's own JSON-RPC error either at the top level or under `info`
  const rpcError =
    'error' in error
      ? error.error
      : 'info' in error && !!error.info && typeof error.info === 'object' && 'error' in error.info
        ? error.info.error
        : undefined
  const rpcErrorMessage =
    !!rpcError && typeof rpcError === 'object' && 'message' in rpcError
      ? rpcError.message
      : undefined

  return typeof rpcErrorMessage === 'string' ? rpcErrorMessage : error.shortMessage
}

/** Shown when the MEV protection service of the network fails to take a transaction */
const MEV_PROTECTION_FAILED_MESSAGE =
  "The MEV protection service set up for this network didn't take the transaction, so it wasn't sent. Try again, or turn off MEV protection for this network in Settings to send it the usual way."

/**
 * The error to report when sending through an MEV protection service failed.
 *
 * The service's errors carry its URL, and that URL may hold the user's own settings (e.g. their
 * refund address). So the error is never passed on as it is: only the service's own reply is
 * kept, and only when the usual handling of a failed send (a pending transaction, a fee too
 * low, not enough funds) needs it. Every other failure gets a message that says the private
 * service is what failed, as falling back to the public RPC would expose the transaction the
 * user wanted to hide.
 */
const toMevProtectionError = (error: unknown): Error => {
  const serviceMessage = getRpcErrorReply(error)?.message ?? ''
  const isHandledReply =
    isUnderpriced(serviceMessage) ||
    serviceMessage.includes('nonce too low') ||
    serviceMessage.includes('insufficient funds')

  if (isHandledReply) return new Error(serviceMessage)

  // An EmittableError, so the broadcast error humanizer shows it as it is instead of
  // shortening it into a generic "unexpected issue" message
  return new EmittableError({ message: MEV_PROTECTION_FAILED_MESSAGE, level: 'major' })
}

export {
  getBroadcastServiceErrorMessage,
  getFeeSpeedIdentifier,
  getFeeTokenPriceUnavailableWarning,
  getSafeDelegateCallWarning,
  getSafeGasRefundWarning,
  getSafeTxNotShownAsCallsWarning,
  getSignificantBalanceDecreaseWarning,
  getTokenUsdAmount,
  getUnknownTokenWarning,
  isNonceTooLow,
  isReplacementRefused,
  isTxnAlreadyKnown,
  isUnderpriced,
  MEV_PROTECTION_FAILED_MESSAGE,
  toMevProtectionError
}
