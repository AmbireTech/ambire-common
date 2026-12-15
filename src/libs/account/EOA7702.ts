import { Interface, ZeroAddress } from 'ethers'

import AmbireAccount from '../../../contracts/compiled/AmbireAccount.json'
import AmbireAccount7702 from '../../../contracts/compiled/AmbireAccount7702.json'
import { EIP_7702_AMBIRE_ACCOUNT } from '../../consts/deploy'
import { Hex } from '../../interfaces/hex'
import { getUserOpDelegator } from '../7702/7702'
import { AccountOp, getSignableCalls } from '../accountOp/accountOp'
import { BROADCAST_OPTIONS } from '../broadcast/broadcast'
import {
  BundlerStateOverride,
  FeePaymentOption,
  FullEstimation,
  FullEstimationSummary
} from '../estimate/interfaces'
import { getBroadcastGas } from '../gasPrice/gasPrice'
import { TokenResult } from '../portfolio'
import { isNative } from '../portfolio/helpers'
import { get7702UserOpTypedData, wrapUnprotected } from '../signMessage/signMessage'
import { UserOperation } from '../userOperation/types'
import { getPackedUserOp, getUserOpHash } from '../userOperation/userOperation'
import { BaseAccount } from './BaseAccount'
import { isTransferredTokenFeeOption } from './feeOptions'
import { UserOpSigningData, UserOpSigningDataParams } from './types'
import { getStandardUserOpSigningData } from './userOpSigning'

// this class describes an EOA that CAN transition to 7702
// even if it is YET to transition to 7702
export class EOA7702 extends BaseAccount {
  /**
   * Introduce a public variable we can use to make a simple check on the FE
   * whether this account type is 7702.
   * This should only be used in cases where refactoring the logic on the FE
   * would mean a time-consuming event like sorting the fee payment options.
   * Use this as an exception rather than rule. Long term, we should refactor
   */
  is7702 = true

  getEstimationCriticalError(estimation: FullEstimation, op: AccountOp): Error | null {
    // the critical error should be from the provider if we can broadcast in EOA only mode
    if (!this.accountState.isSmarterEoa && op.calls.length === 1) {
      const estimateGasError = estimation.provider instanceof Error
      const ambireError = estimation.ambire instanceof Error
      const bundlerError = estimation.bundler instanceof Error

      // if one estimation is succeeding, allow the user to proceed
      if (!estimateGasError || !ambireError || !bundlerError) return null

      if (ambireError) return estimation.ambire as Error
      if (estimateGasError) return estimation.provider as Error

      // if only the bundler is failing, allow the estimation
      return null
    }

    // a smarter EOA broadcasts a single call directly, so the estimateGas
    // result is enough to proceed. Ambire estimation errors are critical only
    // if they're OOG as the inner calls estimate is better in that case
    const isProviderSuccessful = !!estimation.provider && !(estimation.provider instanceof Error)
    if (this.accountState.isSmarterEoa && op.calls.length === 1 && isProviderSuccessful) {
      if (estimation.ambire instanceof Error) {
        return estimation.ambire.cause === 'OOG' ? estimation.ambire : null
      }
      return null
    }

    if (estimation.ambire instanceof Error) return estimation.ambire
    return null
  }

  supportsBundlerEstimation() {
    return this.isErc4337Enabled
  }

  /*
   * Available options:
   * - Native
   * - Token/Gas tank, if bundler estimation & paymaster
   */
  getAvailableFeeOptions(
    estimation: FullEstimationSummary,
    feePaymentOptions: FeePaymentOption[],
    op: AccountOp
  ): FeePaymentOption[] {
    const isDelegating = op.meta && op.meta.setDelegation !== undefined
    return feePaymentOptions.filter(
      (opt) =>
        opt.paidBy === this.account.addr &&
        (isNative(opt.token) ||
          (!isDelegating &&
            (opt.availableAmount > 0n || isTransferredTokenFeeOption(opt, op)) &&
            estimation.bundlerEstimation &&
            estimation.bundlerEstimation.paymaster.isUsable()))
    )
  }

  getGasUsed(
    estimation: FullEstimationSummary | Error,
    options: {
      feeToken: TokenResult
      op: AccountOp
    }
  ): bigint {
    const isError = estimation instanceof Error
    if (isError) return 0n

    if (isNative(options.feeToken)) {
      // if we're delegating, we need to add the gas used for the authorization list
      const isDelegating = options.op.meta && options.op.meta.setDelegation !== undefined
      const revokeGas = isDelegating ? this.ACTIVATOR_GAS_USED : 0n

      if (this.accountState.isSmarterEoa) {
        // paying in native + smartEOA makes the provider estimation more accurate
        if (estimation.providerEstimation) return estimation.providerEstimation.gasUsed + revokeGas

        // smarter EOAs with a failing ambire and provider estimation cannot broadcast
        if (!estimation.ambireEstimation) return 0n

        // trust the ambire estimaton as it's more precise
        // but also add the broadcast gas as it's not included in the ambire estimate
        return estimation.ambireEstimation.gasUsed + getBroadcastGas(this, options.op) + revokeGas
      }

      // if calls are only 1, use the provider if set
      const numberOfCalls = options.op.calls.length
      if (numberOfCalls === 1) {
        if (estimation.providerEstimation) return estimation.providerEstimation.gasUsed + revokeGas
        return estimation.ambireEstimation ? estimation.ambireEstimation.gasUsed + revokeGas : 0n
      }

      // txn type 4
      // play it safe and use the bundler estimation if any
      if (estimation.bundlerEstimation)
        return BigInt(estimation.bundlerEstimation.callGasLimit) + this.ACTIVATOR_GAS_USED

      if (!estimation.ambireEstimation) return 0n
      return BigInt(estimation.ambireEstimation.gasUsed) + this.ACTIVATOR_GAS_USED
    }

    // if we're paying in tokens, we're using the bundler
    if (!estimation.bundlerEstimation) return 0n

    return this.accountState.isSmarterEoa
      ? BigInt(estimation.bundlerEstimation.callGasLimit)
      : BigInt(estimation.bundlerEstimation.callGasLimit) + this.ACTIVATOR_GAS_USED
  }

  getBroadcastOption(
    feeOption: FeePaymentOption,
    options: {
      op: AccountOp
      isSponsored?: boolean
    }
  ): string {
    if (options.op.meta && options.op.meta.setDelegation !== undefined)
      return BROADCAST_OPTIONS.delegation
    if (options.isSponsored) return BROADCAST_OPTIONS.byBundler

    const feeToken = feeOption.token
    if (isNative(feeToken)) {
      // if there's no native in the account, use the bundler as a broadcast method
      if (feeToken.amount === 0n) return BROADCAST_OPTIONS.byBundler

      // if the call is only 1, broadcast normally
      if (options.op.calls.length === 1) return BROADCAST_OPTIONS.bySelf

      // if already smart, executeBySender() on itself
      if (this.accountState.isSmarterEoa) return BROADCAST_OPTIONS.bySelf7702

      // calls are more than 0 and it's not smart, delegation time
      return BROADCAST_OPTIONS.delegation
    }

    // txn type 4 OR paying in token
    return BROADCAST_OPTIONS.byBundler
  }

  // if the EOA is not yet smarter and the broadcast option is a bundler,
  // sign the authorization
  shouldSignAuthorization(broadcastOption: string): boolean {
    return !this.accountState.isSmarterEoa && broadcastOption === BROADCAST_OPTIONS.byBundler
  }

  /**
   * Which signature format a 7702 EOA needs is dictated by the delegator
   * it points to, not by the key type: the Ambire 7702 account validates
   * the Ambire4337AccountOp typed data in unprotected mode, while the
   * GridPlus one expects the standard AmbireOperation wrapping that smart
   * accounts use. Getting this wrong fails the userOp with AA24.
   */
  getUserOpSigningData(params: UserOpSigningDataParams): UserOpSigningData {
    const { userOp, accountOp, accountState, accountKeys } = params
    const delegator = getUserOpDelegator({
      eip7702Auth: userOp.eip7702Auth,
      delegatedContract: accountState.delegatedContract,
      chainId: this.network.chainId,
      accountKeys
    })
    const signsAsAmbire7702Eoa =
      accountState.isEOA && delegator.toLowerCase() === EIP_7702_AMBIRE_ACCOUNT.toLowerCase()
    if (!signsAsAmbire7702Eoa) return getStandardUserOpSigningData(this.network.chainId, params)

    return {
      typedData: get7702UserOpTypedData(
        this.network.chainId,
        getSignableCalls(accountOp),
        getPackedUserOp(userOp),
        getUserOpHash(userOp, this.network.chainId)
      ),
      wrapSignature: wrapUnprotected
    }
  }

  canUseReceivingNativeForFee(amount: bigint): boolean {
    // when we use the bundler, we can use receiving eth for fee payment
    return !this.accountState.isSmarterEoa || amount === 0n
  }

  getBroadcastCalldata(accountOp: AccountOp): Hex {
    const ambireAccount = new Interface(AmbireAccount.abi)
    return ambireAccount.encodeFunctionData('executeBySender', [getSignableCalls(accountOp)]) as Hex
  }

  getBundlerStateOverride(userOp: UserOperation): BundlerStateOverride | undefined {
    if (this.accountState.isSmarterEoa || !!userOp.eip7702Auth) return undefined

    // if EOA without eip7702Auth, make it look like a smart account so we could
    // do the estimation
    return {
      [this.account.addr]: {
        code: AmbireAccount7702.binRuntime
      }
    }
  }

  isSponsorable(): boolean {
    return this.network.chainId === 100n
  }

  canUseErc4337(): boolean {
    return true
  }

  getAtomicStatus(): 'unsupported' | 'supported' | 'ready' {
    // always supported to make dapps recognize it correctly
    return 'supported'
  }

  getNonceId(): string {
    // 7702 accounts have an execution layer nonce and an entry point nonce
    return `${this.accountState.eoaNonce!.toString()}-${this.accountState.erc4337Nonce.toString()}`
  }

  /**
   * We need to state override if the account still hasn't transitioned
   */
  shouldStateOverrideDuringSimulations(): boolean {
    return !this.accountState.isSmarterEoa
  }

  canBroadcastByOtherEOA(): boolean {
    return false
  }

  canSetCustomGasPrices(feeOption: FeePaymentOption): boolean {
    return feeOption.token.address === ZeroAddress
  }

  canSetCustomGas(feeOption: FeePaymentOption): boolean {
    return this.canSetCustomGasPrices(feeOption)
  }
}
