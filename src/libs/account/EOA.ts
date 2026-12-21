import { ZeroAddress } from 'ethers'

import { Hex } from '../../interfaces/hex'
import { AccountOp } from '../accountOp/accountOp'
import { BROADCAST_OPTIONS } from '../broadcast/broadcast'
import {
  AmbireEstimation,
  FeePaymentOption,
  FullEstimation,
  FullEstimationSummary,
  ProviderEstimation
} from '../estimate/interfaces'
import { TokenResult } from '../portfolio'
import { BaseAccount } from './BaseAccount'
import { USER_OP_SIGNING_NOT_SUPPORTED_MESSAGE } from './consts'
import { UserOpSigningData } from './types'

/**
 * The gas every transaction pays before executing anything (the cost of a plain native transfer)
 */
export const TXN_BASE_GAS = 21000n

// this class describes a plain EOA that cannot transition
// to 7702 either because the network or the hardware wallet doesnt' support it
export class EOA extends BaseAccount {
  providerEstimation?: ProviderEstimation

  ambireEstimation?: AmbireEstimation | Error

  getEstimationCriticalError(estimation: FullEstimation, op: AccountOp): Error | null {
    const numberOfCalls = op.calls.length
    if (numberOfCalls === 1) {
      if (estimation.provider instanceof Error) {
        return estimation.ambire instanceof Error ? estimation.ambire : estimation.provider
      }

      // case: the provider passes but ambire estimation doesn't
      // this could either be:
      // - a smart account not allowed error, which we should NOT return
      // - OOG which we should return as ambire inner calls estimate is better
      if (estimation.ambire instanceof Error) {
        return estimation.ambire.cause === 'OOG' ? estimation.ambire : null
      }

      return null
    }
    if (numberOfCalls > 1) {
      if (estimation.ambire instanceof Error) return estimation.ambire
    }
    return null
  }

  supportsBundlerEstimation() {
    return false
  }

  getAvailableFeeOptions(
    estimation: FullEstimationSummary,
    feePaymentOptions: FeePaymentOption[]
  ): FeePaymentOption[] {
    const native = feePaymentOptions.find(
      (opt) =>
        opt.paidBy === this.account.addr &&
        opt.token.address === ZeroAddress &&
        !opt.token.flags.onGasTank
    )
    if (!native) throw new Error('no native fee payment option, it should not happen')
    return [native]
  }

  getGasUsed(
    estimation: FullEstimationSummary | Error,
    options: {
      feeToken: TokenResult
      op: AccountOp
    }
  ): bigint {
    const isError = estimation instanceof Error
    if (isError || !estimation.providerEstimation || !options.op) return 0n

    // add extra gas if the user wants to revoke
    const isDelegating = options.op.meta && options.op.meta.setDelegation !== undefined
    const revokeGas = isDelegating ? this.ACTIVATOR_GAS_USED : 0n

    const calls = options.op.calls
    if (calls.length === 1) {
      const call = calls[0]! // ! as we check calls.length === 1 one line above
      // a normal transfer is 21k, so just return the providerEstimation
      if (call.data === '0x') return estimation.providerEstimation.gasUsed + revokeGas
    }

    // a batch is broadcast as one txn per call (see shouldBroadcastCallsSeparately)
    // and each txn pays the base txn cost, which the ambire estimation of the
    // calls doesn't include. Without it, the fee is lower than what the network
    // requires the account to hold and the broadcast fails for insufficient funds
    const separateTxnsBaseGas = this.shouldBroadcastCallsSeparately(options.op)
      ? TXN_BASE_GAS * BigInt(calls.length)
      : 0n
    const ambireGasUsed = estimation.ambireEstimation
      ? estimation.ambireEstimation.gasUsed + separateTxnsBaseGas
      : 0n
    const gasUsed =
      estimation.providerEstimation.gasUsed > ambireGasUsed
        ? estimation.providerEstimation.gasUsed
        : ambireGasUsed
    return gasUsed + revokeGas
  }

  getBroadcastOption(
    feeOption: FeePaymentOption,
    options: {
      op: AccountOp
    }
  ): string {
    if (options.op.meta && options.op.meta.setDelegation !== undefined)
      return BROADCAST_OPTIONS.delegation

    return BROADCAST_OPTIONS.bySelf
  }

  shouldBroadcastCallsSeparately(op: AccountOp): boolean {
    return op.calls.length > 1
  }

  /** A plain EOA never broadcasts through the bundler, see getBroadcastOption */
  getUserOpSigningData(): UserOpSigningData {
    throw new Error(USER_OP_SIGNING_NOT_SUPPORTED_MESSAGE)
  }

  canUseReceivingNativeForFee(): boolean {
    return false
  }

  getBroadcastCalldata(): Hex {
    return '0x'
  }

  getAtomicStatus(): 'unsupported' | 'supported' | 'ready' {
    return 'unsupported'
  }

  getNonceId(): string {
    // EOAs have only an execution layer nonce
    return this.accountState.eoaNonce!.toString()
  }

  /**
   * We always state override when using an EOA as otherwise,
   * we won't be able to perform the ambire estimation as it works
   * only with smart accounts
   */
  shouldStateOverrideDuringSimulations(): boolean {
    return true
  }

  canBroadcastByOtherEOA(): boolean {
    return false
  }

  canSetCustomGasPrices(): boolean {
    return true
  }

  canSetCustomGas(_feeOption?: FeePaymentOption, accountOp?: AccountOp): boolean {
    // we do not allow custom gas for a bundle as we can estimate
    // the gas for the next transaction after the first one has completed
    if (accountOp && accountOp.calls.length > 1) return false

    return this.canSetCustomGasPrices()
  }
}
