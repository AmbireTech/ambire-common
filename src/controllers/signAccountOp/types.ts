import { ExternalKey, InternalKey, Key } from '../../interfaces/keystore'
import { FeeSpeed } from '../../interfaces/signAccountOp'
import { AccountOp } from '../../libs/accountOp/accountOp'
import { SubmittedAccountOp } from '../../libs/accountOp/submittedAccountOp'
import { TokenResult } from '../../libs/portfolio'
import { GasSpeeds } from '../../services/bundlers/types'
import { SignAccountOpType } from './helper'

/** The methods of safeOwnerApproval the UI can call, see callSafeOwnerApprovalMethod */
export type SafeOwnerApprovalUiMethod =
  | 'update'
  | 'updateStatus'
  | 'dismissGasFeeChangedConfirmation'
  | 'enableErc4337AndReestimate'
  | 'retry'
  | 'cancelSignReq'
  | 'replacePendingAccountOp'
  | 'stopReplacingPendingAccountOp'

/** How waiting for a sent approval of a Safe smart account owner ended */
export type SafeOwnerApprovalResult = {
  /** The Safe has the approval onchain */
  isApproved: boolean
  /** The approval transaction failed, so it will never be onchain */
  hasFailed: boolean
}

export type SignAccountOpUpdateProps = {
  gasPrices?: GasSpeeds
  rpcGasPrices?: GasSpeeds
  customGasPrices?: GasSpeeds
  customGasLimit?: bigint
  /** Drops the custom gas prices and gas limit and goes back to the network gas prices */
  shouldResetCustomGas?: boolean
  feeToken?: TokenResult
  pendingFeeTokenPreference?: TokenResult | null
  paidBy?: string
  paidByKeyType?: Key['type']
  speed?: FeeSpeed
  shouldPersistSpeed?: boolean
  signingKeyAddr?: Key['addr']
  signingKeyType?: InternalKey['type'] | ExternalKey['type']
  signedTransactionsCount?: number | null
  hasNewEstimation?: boolean
  accountOpData?: Partial<AccountOp>
}

export type OnboardingSuccessProps = {
  submittedAccountOp: SubmittedAccountOp
  accountOp: AccountOp
  type: SignAccountOpType
  fromRequestId: string | number
}

export type OnBroadcastSuccess = (props: OnboardingSuccessProps) => Promise<void>

export type OnBroadcastFailed = (accountOp: AccountOp) => void

/**
 * Called when only the first txns of a batch broadcast one by one went out,
 * e.g. the approval of a swap was sent but the swap itself was rejected on the device.
 * Receives the sent part, so it can be recorded and tracked until confirmed.
 */
export type OnPartialBroadcast = (sentAccountOp: SubmittedAccountOp) => Promise<void>
