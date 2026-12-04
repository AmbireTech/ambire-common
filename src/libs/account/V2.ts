/* eslint-disable @typescript-eslint/no-unused-vars */
import { Interface, ZeroAddress } from 'ethers'

import AmbireAccount from '../../../contracts/compiled/AmbireAccount.json'
import AmbireFactory from '../../../contracts/compiled/AmbireFactory.json'
import { ENTRY_POINT_MARKER, ERC_4337_ENTRYPOINT } from '../../consts/deploy'
import { IActivityController } from '../../interfaces/activity'
import { Hex } from '../../interfaces/hex'
import { RPCProvider } from '../../interfaces/provider'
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
import { privSlot } from '../proxyDeploy/deploy'
import { UserOperation } from '../userOperation/types'
import { getSpoof } from './account'
import { BaseAccount } from './BaseAccount'
import { isTransferredTokenFeeOption } from './feeOptions'
import { UserOpSigningData, UserOpSigningDataParams } from './types'
import { getStandardUserOpSigningData } from './userOpSigning'

// this class describes a plain EOA that cannot transition
// to 7702 either because the network or the hardware wallet doesnt' support it
export class V2 extends BaseAccount {
  // we're state overriding the estimation to make it think
  // the account is deployed and it has the entry point as a signer
  //
  // deployment costs are already added and calculated by the ambire estimation
  // we're adding 20k gas for SSTORE in the privilege for the entry point
  // and 15k gas entry point overhead to be on the safe side
  ENTRY_POINT_DEPLOYMENT_ADDITIONAL_GAS = 35000n

  #isTransitioningTo4337() {
    return this.accountState.isDeployed && !this.accountState.isErc4337Enabled
  }

  getEstimationCriticalError(estimation: FullEstimation): Error | null {
    if (estimation.ambire instanceof Error) return estimation.ambire
    return null
  }

  supportsBundlerEstimation() {
    return this.isErc4337Enabled && !this.#isTransitioningTo4337()
  }

  getAvailableFeeOptions(
    estimation: FullEstimationSummary,
    feePaymentOptions: FeePaymentOption[],
    op: AccountOp
  ): FeePaymentOption[] {
    // until the account is switched over to ERC-4337, it cannot pay
    // the fee by itself so it can be paid only by another wallet of the user
    if (this.#isTransitioningTo4337()) {
      return feePaymentOptions.filter(
        (opt) => opt.paidBy !== this.account.addr && opt.availableAmount > 0n
      )
    }

    if (!this.isErc4337Enabled) {
      return feePaymentOptions.filter(
        (opt) =>
          isNative(opt.token) || (opt.paidBy !== this.account.addr && opt.availableAmount > 0n)
      )
    }

    const hasPaymaster =
      estimation.bundlerEstimation && estimation.bundlerEstimation.paymaster.isUsable()

    return feePaymentOptions.filter(
      (opt) =>
        // always show account native, even if not enough
        (isNative(opt.token) && opt.paidBy === this.account.addr) ||
        // show EOA native only if it has amount to pay the fee
        (isNative(opt.token) && opt.availableAmount > 0n) ||
        ((opt.availableAmount > 0n || isTransferredTokenFeeOption(opt, op)) &&
          (this.network.hasRelayer || hasPaymaster))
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
    if (isError || !estimation.ambireEstimation) return 0n

    const ambireBroaddcastGas = getBroadcastGas(this, options.op)
    const ambireGas = ambireBroaddcastGas + estimation.ambireEstimation.gasUsed

    // are we transitioning to 4337?
    if (this.#isTransitioningTo4337()) return ambireGas

    // use the bundler if it doesn't have an error
    if (!estimation.bundlerEstimation) return ambireGas
    let bundlerGasUsed = BigInt(estimation.bundlerEstimation.callGasLimit)

    // if the account is not deployed, add the ambire estimation deployment calc
    // to the bundler total as we're state overriding the bundler to think
    // the account is already deployed during estimation
    if (!this.accountState.isDeployed)
      bundlerGasUsed +=
        estimation.ambireEstimation.deploymentGas + this.ENTRY_POINT_DEPLOYMENT_ADDITIONAL_GAS

    return bundlerGasUsed > ambireGas ? bundlerGasUsed : ambireGas
  }

  getBroadcastOption(
    feeOption: FeePaymentOption,
    options: {
      op: AccountOp
    }
  ): string {
    // the transition transaction (when the account is deployed but it
    // doesn't have the entry point as a signer) is always paid by another
    // wallet (see getAvailableFeeOptions)
    if (feeOption.paidBy !== this.getAccount().addr) return BROADCAST_OPTIONS.byOtherEOA

    return BROADCAST_OPTIONS.byBundler
  }

  shouldIncludeActivatorCall(paidBy?: string) {
    // if the account is not deployed and we're paying with an EOA,
    // include the 4337 priv
    if (
      !this.accountState.isDeployed &&
      paidBy &&
      paidBy.toLowerCase() !== this.account.addr.toLowerCase()
    )
      return true

    return this.#isTransitioningTo4337()
  }

  /** Signs the userOp hash as the standard AmbireOperation of the account */
  getUserOpSigningData(params: UserOpSigningDataParams): UserOpSigningData {
    return getStandardUserOpSigningData(this.network.chainId, params)
  }

  canUseReceivingNativeForFee(): boolean {
    return true
  }

  getBroadcastCalldata(accountOp: AccountOp): Hex {
    if (this.accountState.isDeployed) {
      const ambireAccount = new Interface(AmbireAccount.abi)
      return ambireAccount.encodeFunctionData('executeBySender', [
        getSignableCalls(accountOp)
      ]) as Hex
    }

    const ambireFactory = new Interface(AmbireFactory.abi)
    return ambireFactory.encodeFunctionData('deployAndExecute', [
      this.account.creation!.bytecode,
      this.account.creation!.salt,
      getSignableCalls(accountOp),
      getSpoof(this.account)
    ]) as Hex
  }

  getBundlerStateOverride(userOp: UserOperation): BundlerStateOverride | undefined {
    if (this.accountState.isDeployed || !!userOp.factory) return undefined

    return {
      [this.account.addr]: {
        code: AmbireAccount.binRuntime,
        stateDiff: {
          [privSlot(0, 'uint256', ERC_4337_ENTRYPOINT, 'uint256')]: ENTRY_POINT_MARKER
        }
      }
    }
  }

  // we need to authorize the entry point as a signer if we're deploying
  // the account via 4337
  shouldSignDeployAuth(broadcastOption: string): boolean {
    return broadcastOption === BROADCAST_OPTIONS.byBundler && !this.accountState.isDeployed
  }

  isSponsorable(): boolean {
    return this.network.chainId === 100n
  }

  canUseErc4337(): boolean {
    return true
  }

  getAtomicStatus(): 'unsupported' | 'supported' | 'ready' {
    return 'supported'
  }

  getNonceId(): string {
    // v2 accounts have two nonces: ambire smart account & entry point nonce
    return `${this.accountState.nonce.toString()}-${this.accountState.erc4337Nonce.toString()}`
  }

  async getBroadcastNonce(
    activity: IActivityController,
    op: AccountOp,
    provider: RPCProvider
  ): Promise<bigint> {
    return op.nonce as bigint
  }

  /**
   * The Ambire estimation is made to work perfectly with Ambire SA
   */
  shouldStateOverrideDuringSimulations(): boolean {
    return false
  }

  canBroadcastByOtherEOA(): boolean {
    return true
  }

  canSetCustomGasPrices(feeOption: FeePaymentOption): boolean {
    return (
      feeOption.token.address === ZeroAddress &&
      feeOption.paidBy.toLowerCase() !== this.account.addr.toLowerCase()
    )
  }

  canSetCustomGas(feeOption: FeePaymentOption): boolean {
    return this.canSetCustomGasPrices(feeOption)
  }

  canBroadcastByItself() {
    return this.isErc4337Enabled
  }
}
