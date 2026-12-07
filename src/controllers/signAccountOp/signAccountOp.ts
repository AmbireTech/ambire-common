import {
  AbiCoder,
  concat,
  formatEther,
  formatUnits,
  getAddress,
  Interface,
  isAddress,
  isBytesLike,
  keccak256,
  toBeHex,
  ZeroAddress
} from 'ethers'
import { maxUint256 } from 'viem'

import {
  getGasLimitWithOverhead,
  getGasLimitWithOverheadForSelfEOA
} from '@/libs/estimate/estimate'
import { isNative } from '@/libs/portfolio/helpers'
import { BindedRelayerCall } from '@/libs/relayerCall/relayerCall'

import ERC20 from '../../../contracts/compiled/IERC20.json'
import EmittableError from '../../classes/EmittableError'
import ExternalSignerError, { isRejectedOnDevice } from '../../classes/ExternalSignerError'
import {
  IRecurringTimeout,
  RecurringTimeout
} from '../../classes/recurringTimeout/recurringTimeout'
import { EIP7702Auth } from '../../consts/7702'
import { FEE_COLLECTOR } from '../../consts/addresses'
import { PIMLICO } from '../../consts/bundlers'
import { EIP_7702_AMBIRE_ACCOUNT, SINGLETON } from '../../consts/deploy'
import gasTankFeeTokens from '../../consts/gasTankFeeTokens'
import { ACCOUNT_DATA_REFRESH_AGE } from '../../consts/account'
import { ESTIMATE_UPDATE_INTERVAL, GAS_PRICE_UPDATE_INTERVAL } from '../../consts/intervals'
import { SAFE_API_TIMEOUT_MS } from '../../consts/safe'
import {
  EARLIER_PENDING_TRANSACTION_ERROR_CODE,
  ERRORS,
  RETRY_TO_INIT_ACCOUNT_OP_MSG,
  WARNINGS
} from '../../consts/signAccountOp/errorHandling'
import {
  GAS_TANK_TRANSFER_GAS_USED,
  SA_ERC20_TRANSFER_GAS_USED,
  SA_NATIVE_TRANSFER_GAS_USED
} from '../../consts/signAccountOp/gas'
import { Account, AccountOnchainState, IAccountsController } from '../../interfaces/account'
import { IActivityController } from '../../interfaces/activity'
import { Price } from '../../interfaces/assets'
import { IContractInfoController } from '../../interfaces/contractInfo'
import { DAPP_VERIFICATION_BANNER_IDS, IDappsController } from '../../interfaces/dapp'
import { IErc7730Controller } from '../../interfaces/erc7730'
import { ErrorRef, IEventEmitterRegistryController } from '../../interfaces/eventEmitter'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { Hex } from '../../interfaces/hex'
import {
  ExternalKey,
  ExternalSignerControllers,
  IKeystoreController,
  InternalKey,
  Key,
  KeystoreSignerInterface
} from '../../interfaces/keystore'
import { INetworksController, Network } from '../../interfaces/network'
import { IPhishingController } from '../../interfaces/phishing'
import { Platform } from '../../interfaces/platform'
import { IPortfolioController } from '../../interfaces/portfolio'
import { IPrivacyPoolsController } from '../../interfaces/privacyPools'
import { RPCProvider } from '../../interfaces/provider'
import { SafeTx } from '../../interfaces/safe'
import {
  FeeSpeed,
  HardwareWalletSigningRequest,
  ISignAccountOpController,
  noStateUpdateStatuses,
  SafeFeePayerLinks,
  SignAccountOpBanner,
  SignAccountOpError,
  SigningStatus,
  TraceCallDiscoveryStatus,
  Warning
} from '../../interfaces/signAccountOp'
import { SigningAuthRequirement } from '../../interfaces/signingAuth'
import { UserRequest } from '../../interfaces/userRequest'
import { getContractImplementation, getUserOpDelegator } from '../../libs/7702/7702'
import {
  canBecomeSmarter,
  isAmbireV1LinkedAccount,
  isSmartAccount
} from '../../libs/account/account'
import { BaseAccount } from '../../libs/account/BaseAccount'
import { canFeeOptionCoverAmount, isTransferredTokenFeeOption } from '../../libs/account/feeOptions'
import { getBaseAccount } from '../../libs/account/getBaseAccount'
import { Safe } from '../../libs/account/Safe'
import {
  AccountOp,
  GasFeePayment,
  getAccountOpNonce,
  getPq1BroadcastBlocker,
  getSignableCalls
} from '../../libs/accountOp/accountOp'
import {
  getEarlierPendingAccountOp,
  getEarlierPendingReplacementAccountOp
} from '../../libs/accountOp/earlierPendingAccountOp'
import {
  AccountOpIdentifiedBy,
  getAccountOpRecipients,
  getSubmittedAccountOpNonce,
  SubmittedAccountOp
} from '../../libs/accountOp/submittedAccountOp'
import { AccountOpStatus, Call } from '../../libs/accountOp/types'
import { getScamDetectedText } from '../../libs/banners/banners'
import {
  BROADCAST_OPTIONS,
  broadcastTransaction,
  buildRawTransaction
} from '../../libs/broadcast/broadcast'
import { getUnauthenticatedDapps, isSigningAuthPlatform } from '../../libs/dapps/helpers'
import { withDecodedCalls } from '../../libs/decodeCall'
import { PaymasterErrorReponse, PaymasterSuccessReponse, Sponsor } from '../../libs/erc7677/types'
import { getHumanReadableBroadcastError } from '../../libs/errorHumanizer'
import { insufficientPaymasterFunds } from '../../libs/errorHumanizer/errors'
import { bundlerEstimate, fetchBundlerGasPrice } from '../../libs/estimate/estimateBundler'
import {
  Erc4337GasLimits,
  FeePaymentOption,
  FullEstimationSummary
} from '../../libs/estimate/interfaces'
import { calculateFeeAmount } from '../../libs/fees/fees'
import { humanizeAccountOp } from '../../libs/humanizer'
import { Erc7730CallDescriptors } from '../../libs/humanizer/erc7730/types'
import { HumanizerWarning, IrCall } from '../../libs/humanizer/interfaces'
import {
  flattenHumanizerVisualizations,
  hasErc7730Humanization,
  UNLIMITED_APPROVAL_WARNING_CODE
} from '../../libs/humanizer/utils'
import { waitForMevProtectedTxnToBeConfirmed } from '../../libs/mevProtection/mevProtection'
import { hasRelayerSupport } from '../../libs/networks/networks'
import { AbstractPaymaster } from '../../libs/paymaster/abstractPaymaster'
import { GetOptions, TokenResult } from '../../libs/portfolio'
import { getSafeFeePayerRank, isUnlinkedSafeFeePayer } from '../../libs/safe/feePayerLinks'
import { getSafeTxn } from '../../libs/safe/helpers'
import {
  canHotOwnersMeetSafeThreshold,
  confirm,
  getAlreadySignedOwners,
  getImportedSignersThatHaveNotSigned,
  getSafeApprovedHashSignature,
  getSafeTxnHash,
  getSigs,
  isSafeHashApproved,
  propose,
  sortSigs
} from '../../libs/safe/safe'
import {
  checkIncomingTokenSales,
  getIncomingTokenSalesCheckKey,
  getIncomingTokensToCheckSales,
  IncomingTokenSaleRisk
} from '../../libs/sellCheck/sellCheck'
import {
  get7702AuthorizationSigningRequest,
  getEIP712SigningRequest,
  getExecuteSigningRequest,
  getRawTransactionSigningRequest,
  getSigningRequestDisplayData
} from '../../libs/signingRequest/signingRequest'
import {
  adjustEntryPointAuthorization,
  get7702Sig,
  get7702UserOpTypedData,
  getEIP712Signature,
  getEntryPointAuthorization,
  getExecuteSignature,
  getTypedData,
  wrapStandard,
  wrapUnprotected
} from '../../libs/signMessage/signMessage'
import { isPermit2Interaction } from '../../libs/simulation/detectPermit2Interaction'
import { getGasUsed } from '../../libs/singleton/singleton'
import { UserOperation } from '../../libs/userOperation/types'
import {
  getActivatorCall,
  getPackedUserOp,
  getUserOpCalldata,
  getUserOperation,
  getUserOpHash
} from '../../libs/userOperation/userOperation'
import { BundlerSwitcher } from '../../services/bundlers/bundlerSwitcher'
import { GasSpeeds } from '../../services/bundlers/types'
import { failedPaymasters } from '../../services/paymaster/FailedPaymasters'
import { MevProtectionClient, sendRawTransactionWithMevProtection } from '../../services/provider'
import { ZERO_ADDRESS } from '../../services/socket/constants'
import { getPendingBlockTagIfSupported } from '../../utils/getBlockTag'
import isSameAddr from '../../utils/isSameAddr'
import { getNonceKeys } from '../../utils/nonce'
import shortenAddress from '../../utils/shortenAddress'
import { generateUuid } from '../../utils/uuid'
import { withTimeout } from '../../utils/with-timeout'
import { SELECTOR_LOADING_DEADLINE_MS } from '../contractInfo/contractInfo'
import { EstimationController } from '../estimation/estimation'
import { EstimationStatus } from '../estimation/types'
import { GasPriceController } from '../gasPrice/gasPrice'
import HumanizationController from '../humanization/humanization'
import { discoverTxnTokens } from './discoverTxnTokens'
import {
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
  SignAccountOpType,
  toMevProtectionError
} from './helper'
import {
  getSafeOwnerApprovalAccountOp,
  getSafeOwnerApprovalFailureMessage,
  getSafeSmartAccountOwners,
  SafeOwnerApprovalWait,
  waitForSafeOwnerApproval
} from './safeOwnerApproval'
import {
  SignAccountOpFeeTokenPreference,
  SignAccountOpPreferenceController
} from './signAccountOpPreference'
import { TxnReplacement } from './txnReplacement'
import { SafeOwnerApprovalUiMethod } from './types'

import type { SpeedCalc, Status } from '../../interfaces/signAccountOp'
// Re-exporting for backwards compatibility with existing importers
export { FeeSpeed, noStateUpdateStatuses, SigningStatus }
export type { SpeedCalc, Status }

/**
 * How many reestimates run at the normal interval before the loop slows down,
 * assuming the user left the request open without acting on it.
 */
const REESTIMATES_BEFORE_SLOWING_DOWN = 10

/** Each slowed-down reestimate waits this much longer than the previous one. */
const SLOWED_DOWN_REESTIMATE_STEP = 10000

/** After this many reestimates the loop gives up and stops refetching. */
export const MAX_REESTIMATES = 20

/**
 * Broadcast options that build a raw transaction and sign it with the fee payer key.
 * The others (bundler, relayer) only submit what's already signed, without a key.
 */
const RAW_TXN_BROADCAST_OPTIONS = [
  BROADCAST_OPTIONS.bySelf,
  BROADCAST_OPTIONS.bySelf7702,
  BROADCAST_OPTIONS.byOtherEOA,
  BROADCAST_OPTIONS.delegation
]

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

export class SignAccountOpController
  extends HumanizationController
  implements ISignAccountOpController
{
  #type: SignAccountOpType

  #callRelayer: BindedRelayerCall

  #erc7730: IErc7730Controller

  #contractInfo: IContractInfoController

  // Call datas of the current humanization whose selectors are still being fetched
  #callDatasWithPendingSelectors: Set<string> = new Set()

  #selectorLoadingTimeout?: ReturnType<typeof setTimeout>

  #accounts: IAccountsController

  #keystore: IKeystoreController

  #portfolio: IPortfolioController

  #featureFlags: IFeatureFlagsController

  #platform: Platform

  #signAccountOpPreference: SignAccountOpPreferenceController

  #externalSignerControllers: ExternalSignerControllers

  account: Account

  baseAccount: BaseAccount

  #network: Network

  #phishing: IPhishingController

  // this is not used in the controller directly but it's being read outside
  fromRequestId: UserRequest['id']

  hasSafeApiFailed: boolean = false

  isRefetchingAccountState: boolean = false

  /**
   * Never modify this directly, use #updateAccountOp instead.
   * Otherwise the accountOp will be out of sync with the one stored
   * in requests/actions.
   */
  #accountOp: AccountOp

  /**
   * Set when the calls of a Safe transaction from the Safe Transaction Service aren't exactly
   * what gets signed. Kept up to date with the account op, so the banners getter doesn't have
   * to encode the calls again on every update
   */
  #safeTxNotShownAsCallsWarning: Warning | null = null

  #customSafeNonce: bigint | null = null

  /**
   * Safes only: the transaction of a smart account owner (Ambire v1, v2 or another Safe) that
   * approves this Safe transaction onchain with `approveHash`, as smart accounts can't sign it.
   * Created when the user picks the owner and kept while it's for the same owner and Safe
   * transaction and isn't signed yet, see initSafeOwnerApproval
   */
  safeOwnerApproval: SignAccountOpController | null = null

  /** Safes only: the smart account owners whose approval was sent but isn't confirmed yet */
  pendingSafeOwnerApprovals: string[] = []

  /**
   * Safes only: the id of the last initSafeOwnerApproval request that finished, so the UI knows
   * safeOwnerApproval is the result of its request and not of an older one
   */
  safeOwnerApprovalRequestId: string | null = null

  /** The Safe transaction hash that safeOwnerApproval approves */
  #safeOwnerApprovalHash: string | null = null

  /** Discards the results of an older initSafeOwnerApproval once a newer one starts */
  #safeOwnerApprovalInitId = 0

  #networks: INetworksController

  #getMevProtectionClient?: () => MevProtectionClient | undefined

  #isRegistrable: boolean

  #privacyPools: IPrivacyPoolsController

  /**
   * The names of the Privacy Pools accounts the calls deposit into, by call index (see
   * `PrivacyPoolsController.getDepositAccountName`).
   */
  #getPrivacyPoolsAccountNames(): Record<number, string> {
    return this.accountOp.calls.reduce<Record<number, string>>((names, call, index) => {
      const name = this.#privacyPools.getDepositAccountName(this.#network.chainId, call)
      if (name) names[index] = name
      return names
    }, {})
  }

  #isDestroyed = false

  /** Safes only: the checks for sent approvals of smart account owners, stopped on destroy */
  #safeOwnerApprovalWaits = new Set<SafeOwnerApprovalWait>()

  /**
   * The network gas prices, never the custom ones the user sets. With the `rpcWithBundlerFallback`
   * strategy (see BaseAccount.getGasPriceFetchStrategy), these come from the bundler estimation
   * and are used for bundler broadcasts only. While there's no bundler estimation,
   * they're the gasPrice controller ones
   */
  gasPrices?: GasSpeeds

  /**
   * The gas prices for broadcasts outside the bundler with the `rpcWithBundlerFallback`
   * strategy (see BaseAccount.getGasPriceFetchStrategy). These are the RPC gas prices,
   * or the bundler ones if the RPC has failed and the bundler fallback has succeeded
   */
  rpcGasPrices?: GasSpeeds

  /**
   * The gas prices the user has set. Undefined when the user hasn't set custom gas prices
   */
  customGasPrices?: GasSpeeds

  customGasLimit?: bigint

  /**
   * The fee speeds at the network gas prices and the estimated gas limit. Always filled once
   * the estimation succeeds, even when the user has set custom gas. The speed picker uses them
   */
  networkFeeSpeeds: {
    [identifier: string]: SpeedCalc[]
  } = {}

  /**
   * The fee speeds at the custom gas prices or the custom gas limit.
   * Filled only while the user has set custom gas
   */
  #customFeeSpeeds: {
    [identifier: string]: SpeedCalc[]
  } = {}

  #paidBy: string | null = null

  /**
   * The selected fee token the user is going to broadcast with.
   * This probably exists in selectedOption as well and it could
   * be refactored away someday
   */
  feeTokenResult: TokenResult | null = null

  feeTokenPreference: SignAccountOpFeeTokenPreference = {}

  pendingFeeTokenPreference: SignAccountOpFeeTokenPreference | null = null

  selectedFeeSpeed: FeeSpeed | null = FeeSpeed.Medium

  /**
   * The selected payment option for txn broadcasting.
   * Depending on the account type, it could be various tokens,
   * gas tank, or payment by another EOA
   */
  selectedOption: FeePaymentOption | undefined = undefined

  /**
   * Safes only, null for other accounts. Paying the fee from an EOA publicly links it to the
   * Safe, unless it's an owner (listed in the Safe itself) or already paid for the Safe before.
   * Lowercased addresses; `linked` excludes the owners.
   */
  safeFeePayerLinks: SafeFeePayerLinks | null = null

  status: Status | null = null

  /**
   * The recipients of this account op the account has never sent to before, together with the
   * account op they were resolved for. Resolved asynchronously from the activity, so it is cached
   * here instead of read on every access.
   */
  #firstTimeRecipients: { accountOpId: string; recipients: string[] } | null = null

  broadcastStatus: 'INITIAL' | 'LOADING' | 'SUCCESS' | 'ERROR' = 'INITIAL'

  signedAccountOp: AccountOp | null

  replacementFeeLow: boolean

  // Set to true when a broadcast attempt fails because the network fee changed
  // significantly while the transaction was being prepared (e.g. during a gas
  // spike) and we auto-updated the gas prices. The UI uses this to show a soft
  // "Gas fee updated" confirmation instead of a scary error toast, so the user
  // can accept the new fee and continue without redoing the whole flow.
  gasFeeChangedConfirmationRequired: boolean = false

  previousFee: SpeedCalc | null = null

  warnings: Warning[] = []

  // indicates whether the transaction gas is sponsored or not
  isSponsored: boolean = false

  // the sponsor data to be displayed, if any
  sponsor: Sponsor | undefined = undefined

  bundlerSwitcher: BundlerSwitcher

  signedTransactionsCount: number | null = null

  /**
   * True while a batch sent through an MEV protection service waits for its previous
   * transaction to be confirmed, before the next one can be prepared and signed
   */
  isWaitingForPreviousTxn = false

  hardwareWalletSigningRequest: HardwareWalletSigningRequest | null = null

  /**
   * The type of the key whose signature the current sign and broadcast flow is on,
   * or null when no key is needed anymore. The UI uses it to show the "confirm on
   * your device" prompt only while a device is actually involved.
   */
  activeSigningKeyType: Key['type'] | null = null

  safeEip712Data: unknown | null = null

  // We track the status of token discovery logic (main.traceCall)
  // to ensure the "SignificantBalanceDecrease" banner is displayed correctly.
  // The latest/pending portfolio balance is essential for calculating balance differences.
  // However, during a SWAP, the user may receive a new token that isn't yet included (discovered) in the portfolio.
  // If the discovery process is in-process, and we only rely on portfolio balance change,
  // the banner may be incorrectly triggered due to the perceived balance drop.
  // Once discovery completes and updates the portfolio, the banner will be hidden.
  traceCallDiscoveryStatus: TraceCallDiscoveryStatus = TraceCallDiscoveryStatus.NotStarted

  /**
   * The tokens the transaction adds to the account that a simulated sale, right after it, found
   * can't be sold or keep a large part of the sale. Shown on the simulation's "Assets in" card.
   */
  incomingTokenSaleRisks: IncomingTokenSaleRisk[] = []

  /**
   * The calls and incoming tokens (not their amounts) the latest sale check ran for, so that it
   * runs once for them
   */
  #incomingTokenSalesCheckKey: string | null = null

  // the calculated gas used for the transaction estimation
  // it now depends on a variety of options and hence the need to move it
  // as its own property
  gasUsed: bigint = 0n

  provider: RPCProvider

  estimation: EstimationController

  #humanization: IrCall[] = []

  /**
   * The humanized calls, with the unlimited approval warnings of apps in the default Ambire
   * catalog taken out. Humanizer modules cannot read the catalog, so they report every unlimited
   * approval, and the ones from an app we already trust are dropped here.
   *
   * The catalog is fetched, so it often arrives after the calls were humanized. Deciding this on
   * read, rather than baking it into the humanization, means a catalog that lands late needs no
   * new humanization: the dapps update this controller already listens to emits, the UI reads
   * again, and the answer is right whether an app joins the catalog or leaves it.
   *
   * Returns the stored array itself when nothing was dropped, so the calls on screen keep their
   * identity while a new humanization is running.
   */
  get humanization(): IrCall[] {
    let didSuppressWarning = false

    const humanization = this.#humanization.map((call, index) => {
      const dappUrl = this.accountOp.calls[index]?.dapp?.url
      // an app with no url is never trusted - a request of unknown origin is not a safer one
      if (!dappUrl || !this.#dapps.isDappInDefaultCatalog(dappUrl)) return call

      const warnings = call.warnings?.filter(
        (warning) => warning.code !== UNLIMITED_APPROVAL_WARNING_CODE
      )
      if (warnings?.length === call.warnings?.length) return call

      didSuppressWarning = true

      return { ...call, warnings }
    })

    return didSuppressWarning ? humanization : this.#humanization
  }

  humanizationId: number | null = null

  isHumanizing: boolean = false

  gasPrice: GasPriceController

  shouldSignAuth: {
    type: 'V2Deploy' | '7702'
    text: string
  } | null = null

  /**
   * Should this signAccountOp instance simulate the accountOp it's
   * preparing as well as estimate. Simulaton is required in the
   * original signAccountOp but should be avoided in swap&bridge and Safe deployments.
   */
  #shouldSimulate: boolean

  #reestimateCounter: number = 0

  /**
   * Controls internal continuous updates - gasPrice and estimation.
   * When true, both intervals should be stopped and even if they
   * are not, they shouldn't make any calls/updates (fallback measure).
   */
  #stopRefetching: boolean = false

  #activity: IActivityController

  #dapps: IDappsController

  #onUpdateAfterTraceCallSuccess?: () => Promise<void>

  #onBroadcastSuccess: OnBroadcastSuccess

  #onBroadcastFailed?: OnBroadcastFailed

  #onPartialBroadcast?: OnPartialBroadcast

  #updateBlacklistedStatusPromise: Promise<void> | undefined

  signPromise: Promise<void> | undefined

  broadcastPromise: Promise<void> | undefined

  signAndBroadcastPromise: Promise<void> | undefined

  private traceCallTimeoutId: ReturnType<typeof setTimeout> | null = null

  #gasPriceInterval: IRecurringTimeout

  #simulateAndEstimateOrSimulateInterval: IRecurringTimeout

  #onDappsUpdateUnsubscribe?: () => void

  /** Set only when replacing a pending transaction, see TxnReplacement */
  #replacement?: TxnReplacement

  /**
   * Set when the user cancels the signing, which rejects the request waiting on the device
   * (e.g. "Operation cancelled by user"). That rejection is only logged, not shown as an error.
   * Cleared when signing starts again
   */
  #isSigningCancelledByUser = false

  /**
   * An earlier sent op that is not confirmed yet and holds a nonce this op needs, and the
   * account op to replace it with, when this op can (see `replacePendingAccountOp`). Null when
   * nothing holds this op back, and during a speed up or a cancel, as they take no new nonce.
   */
  #earlierPending: {
    accountOp: SubmittedAccountOp
    replacementAccountOp: AccountOp | null
  } | null = null

  #onActivityUpdateUnsubscribe?: () => void

  #onKeystoreUpdateUnsubscribe?: () => void

  #isReplacedPendingAccountOpProcessed = false

  constructor({
    eventEmitterRegistry,
    type,
    callRelayer,
    erc7730,
    contractInfo,
    accounts,
    networks,
    keystore,
    portfolio,
    featureFlags,
    platform,
    signAccountOpPreference,
    externalSignerControllers,
    account,
    network,
    activity,
    dapps,
    provider,
    phishing,
    fromRequestId,
    accountOp,
    shouldSimulate,
    onUpdateAfterTraceCallSuccess,
    onBroadcastSuccess,
    onBroadcastFailed,
    onPartialBroadcast,
    replacement,
    privacyPools,
    getMevProtectionClient
  }: {
    eventEmitterRegistry?: IEventEmitterRegistryController
    type?: SignAccountOpType
    callRelayer: BindedRelayerCall
    erc7730: IErc7730Controller
    contractInfo: IContractInfoController
    accounts: IAccountsController
    networks: INetworksController
    keystore: IKeystoreController
    portfolio: IPortfolioController
    featureFlags: IFeatureFlagsController
    platform: Platform
    signAccountOpPreference: SignAccountOpPreferenceController
    externalSignerControllers: ExternalSignerControllers
    account: Account
    network: Network
    activity: IActivityController
    dapps: IDappsController
    provider: RPCProvider
    phishing: IPhishingController
    fromRequestId: UserRequest['id']
    accountOp: AccountOp
    shouldSimulate: boolean
    onUpdateAfterTraceCallSuccess?: () => Promise<void>
    onBroadcastSuccess: OnBroadcastSuccess
    onBroadcastFailed?: OnBroadcastFailed
    onPartialBroadcast?: OnPartialBroadcast
    /** Pass only when speeding up or canceling a pending transaction */
    replacement?: TxnReplacement
    /** Names the Privacy Pools account each deposit in the batch goes to */
    privacyPools: IPrivacyPoolsController
    /**
     * The client of the MEV protection service set up for the network, if any. Read when
     * sending, so a service set up or turned off while signing is respected
     */
    getMevProtectionClient?: () => MevProtectionClient | undefined
  }) {
    super(eventEmitterRegistry, false)
    this.#isRegistrable = !!eventEmitterRegistry
    this.#privacyPools = privacyPools
    this.#getMevProtectionClient = getMevProtectionClient
    this.#networks = networks
    this.#type = type || 'default'
    this.#callRelayer = callRelayer
    this.#erc7730 = erc7730
    this.#contractInfo = contractInfo
    this.#accounts = accounts
    this.#keystore = keystore
    this.#portfolio = portfolio
    this.#featureFlags = featureFlags
    this.#platform = platform
    this.#signAccountOpPreference = signAccountOpPreference
    this.feeTokenPreference = this.#signAccountOpPreference.feeTokenPreference
    this.selectedFeeSpeed =
      this.#signAccountOpPreference.feeSpeedPreference[network.chainId.toString()] ||
      FeeSpeed.Medium
    this.#externalSignerControllers = externalSignerControllers
    this.account = account
    const accountState = accounts.accountStates[account.addr]![network.chainId.toString()]! // ! is safe as otherwise, nothing will work
    this.baseAccount = getBaseAccount(
      account,
      accountState,
      network,
      this.#featureFlags.isFeatureEnabled('erc4337'),
      this.#featureFlags.isFeatureEnabled('eip7702')
    )
    this.#network = network
    this.#activity = activity
    this.#dapps = dapps
    this.#phishing = phishing
    this.fromRequestId = fromRequestId
    this.#accountOp = structuredClone(accountOp)
    this.#safeTxNotShownAsCallsWarning = getSafeTxNotShownAsCallsWarning(this.#accountOp)
    this.#replacement = replacement
    this.#updateSafeEip712Data()

    // Only a Safe's signature is made of its owners' signatures, signed over the Safe
    // transaction hash (txnId). Another account can also come with a signature and a txnId,
    // e.g. a smart account speed up reusing the signature of the transaction it replaces, but
    // its signature isn't one to split into owners. Neither is a Safe speed up's: the txnId of
    // the executed transaction it replaces is the onchain hash, not the Safe transaction hash
    if (
      this.account.safeCreation &&
      !this.#isSignedSafeSpeedUp &&
      this.#accountOp.signature &&
      this.#accountOp.txnId
    ) {
      this.#accountOp.signed = getAlreadySignedOwners(
        this.#accountOp.signature,
        this.#accountOp.txnId,
        this.#accountOp.safeTx
      )
      const notSigned = getImportedSignersThatHaveNotSigned(this.#accountOp.signed, [
        ...accountState.importedAccountKeys.map((k) => k.addr),
        ...this.#safeSmartAccountOwnersToApprove
      ])

      // make the status queued if there are no additional owners left to sign
      if (this.#accountOp.signed.length < accountState.threshold && !notSigned.length)
        this.status = { type: SigningStatus.Queued }
    }

    this.signedAccountOp = null
    this.replacementFeeLow = false
    this.bundlerSwitcher = new BundlerSwitcher(
      network,
      () => {
        return this.status ? noStateUpdateStatuses.indexOf(this.status.type) !== -1 : false
      },
      { canDelegate: this.baseAccount.shouldSignAuthorization(BROADCAST_OPTIONS.byBundler) }
    )
    this.provider = provider
    this.estimation = new EstimationController(
      keystore,
      accounts,
      networks,
      provider,
      portfolio,
      this.bundlerSwitcher,
      this.#activity,
      this.#featureFlags
    )
    this.#onUpdateAfterTraceCallSuccess = onUpdateAfterTraceCallSuccess
    this.gasPrice = new GasPriceController(
      network,
      provider,
      this.baseAccount,
      () => ({
        estimation: this.estimation,
        readyToSign: this.readyToSign,
        stopRefetching: this.#stopRefetching
      }),
      this.#featureFlags
    )
    this.#shouldSimulate = shouldSimulate && !this.#accountOp.meta?.isSafeDeploy

    this.#onBroadcastSuccess = onBroadcastSuccess
    if (onBroadcastFailed) this.#onBroadcastFailed = onBroadcastFailed
    if (onPartialBroadcast) this.#onPartialBroadcast = onPartialBroadcast

    // Intervals
    this.#gasPriceInterval = new RecurringTimeout(async () => {
      // Null when the controller is destroyed
      if (!this.gasPrice || this.#stopRefetching) {
        this.#gasPriceInterval.stop()
        return
      }

      // Users often just browse quotes on the swap screen, so a failed background
      // refresh shouldn't interrupt them with an error
      const gasPriceErrorLevel = this.#type === 'one-click-swap-and-bridge' ? 'silent' : 'major'
      await this.gasPrice.fetch(gasPriceErrorLevel)
    }, GAS_PRICE_UPDATE_INTERVAL)

    this.#simulateAndEstimateOrSimulateInterval = new RecurringTimeout(async () => {
      if (!this.estimation || this.#stopRefetching) {
        this.#simulateAndEstimateOrSimulateInterval.stop()
        return
      }

      await this.#simulateAndEstimateOrEstimate()
    }, ESTIMATE_UPDATE_INTERVAL)
    // Intervals end

    this.#load()
  }

  get safetyChecksLoading() {
    return !!this.#updateBlacklistedStatusPromise
  }

  get accountOp(): Readonly<AccountOp> {
    return this.#accountOp
  }

  /** Whether it speeds up or cancels a pending transaction (see `TxnReplacementKind`) */
  get isSpeedUpTransaction(): boolean {
    return this.#replacement?.kind === 'speedUp' || this.#replacement?.kind === 'cancel'
  }

  /**
   * The earlier pending op that holds this op back, see `#earlierPending`. `canReplace` tells
   * whether this op can take its place, or stop doing so, and `isReplacing` whether it does.
   * Neither once a Safe owner signed, as the signature is for the Safe nonce it has.
   */
  get earlierPendingAccountOp(): {
    id: string
    canReplace: boolean
    isReplacing: boolean
  } | null {
    if (!this.#earlierPending) return null

    return {
      id: this.#earlierPending.accountOp.id,
      // While replacing, it can always stop, even when replacing fails for a moment
      canReplace:
        !this.#isSignedBySafeOwner &&
        (this.#replacement?.kind === 'newCalls' || !!this.#earlierPending.replacementAccountOp),
      isReplacing: this.#replacement?.kind === 'newCalls'
    }
  }

  /**
   * Whether replace mode ended because the earlier pending op was processed, so the UI can tell
   * it from the user stopping the replacement. Set to false when replace mode starts again.
   */
  get isReplacedPendingAccountOpProcessed(): boolean {
    return this.#isReplacedPendingAccountOpProcessed
  }

  /**
   * A cancel that is signed anew, with empty calls in place of the pending transaction's
   * (see `TxnReplacement.isNewCancel`). A speed up of a pending cancel reuses its signatures instead
   */
  get #isNewCancel(): boolean {
    return !!this.#replacement?.isNewCancel
  }

  /**
   * Whether `update()` accepts a different signing key. A speed up reuses the signatures of
   * the pending transaction, so its signer can't change. A cancel is signed again, so any of
   * the account's keys (e.g. another Safe owner) can sign
   */
  get canChangeSigningKey(): boolean {
    return !this.isSpeedUpTransaction || this.#isNewCancel
  }

  /**
   * A Safe speed up reuses the owners' signatures of the Safe transaction it replaces. Those
   * are complete, as that transaction was executed with them, so it's ready to execute again
   * as it is, without collecting signatures. Not a new cancel, which is a new Safe transaction
   */
  get #isSignedSafeSpeedUp(): boolean {
    return (
      !!this.account.safeCreation &&
      this.isSpeedUpTransaction &&
      !this.#isNewCancel &&
      !!this.accountOp.signature &&
      this.accountOp.signature !== '0x'
    )
  }

  #updateAccountOp(accountOp: Partial<AccountOp>) {
    if (!Object.keys(accountOp).length) return

    const hasUpdatedCalls = !!accountOp.calls

    this.#accountOp = {
      ...this.#accountOp,
      ...accountOp,
      id: hasUpdatedCalls ? generateUuid() : this.#accountOp.id
    }
    if (hasUpdatedCalls || 'safeTx' in accountOp)
      this.#safeTxNotShownAsCallsWarning = getSafeTxNotShownAsCallsWarning(this.#accountOp)
    this.#updateSafeEip712Data()

    if (hasUpdatedCalls) void this.#updateFirstTimeRecipients()
  }

  /**
   * Which recipients of this account op have never been sent to. A saved contact or an added
   * account still counts; only the fee collector is left out, as the app picks it, not the user.
   */
  async #updateFirstTimeRecipients() {
    // Only the signing authentication reads them, so elsewhere the activity lookups are skipped
    if (!isSigningAuthPlatform(this.#platform)) return

    const accountOpId = this.#accountOp.id
    const recipients = getAccountOpRecipients(this.#accountOp)
      .map(({ address }) => address)
      .filter((recipient) => recipient.toLowerCase() !== FEE_COLLECTOR.toLowerCase())

    try {
      const sentToResults = await Promise.all(
        recipients.map((recipient) =>
          this.#activity.hasAccountOpsSentTo(recipient, this.account.addr)
        )
      )

      // The calls may have changed while the activity was being read, in which case this result
      // describes an account op that is no longer on screen
      if (accountOpId !== this.#accountOp.id) return

      this.#firstTimeRecipients = {
        accountOpId,
        recipients: recipients.filter((_, index) => !sentToResults[index]!.found)
      }
      this.emitUpdate()
    } catch (error) {
      // Leaving the cache untouched means the recipients are not reported as first time ones,
      // so the user is not blocked - but this should never happen, hence the report
      this.emitError({
        level: 'silent',
        message: 'Could not check whether this account has sent to these addresses before.',
        error:
          error instanceof Error
            ? error
            : new Error('signAccountOp: reading the sent to history failed')
      })
    }
  }

  /**
   * Why this account op needs the password/biometrics confirmation, or `null` when it does not.
   * Read live for the dapps, whose stored flag can change while the request is on screen.
   * Mobile only. A Safe needs it only when its hot owners can meet the threshold on their own.
   */
  get signingAuthRequirement(): SigningAuthRequirement | null {
    if (!isSigningAuthPlatform(this.#platform)) return null

    if (
      this.account.safeCreation &&
      !canHotOwnersMeetSafeThreshold(this.accountKeyStoreKeys, this.threshold)
    )
      return null

    const unauthenticatedDapps = getUnauthenticatedDapps(
      this.#accountOp.calls.map((call) =>
        call.dapp?.id ? this.#dapps.getDapp(call.dapp.id) : undefined
      )
    )

    // The cache belongs to a previous version of the calls until the activity read finishes,
    // so it must not be reported against the calls currently on screen
    const firstTimeRecipients =
      this.#firstTimeRecipients?.accountOpId === this.#accountOp.id
        ? this.#firstTimeRecipients.recipients
        : []

    if (!firstTimeRecipients.length && !unauthenticatedDapps.length) return null

    return { firstTimeRecipients, unauthenticatedDapps }
  }

  #rebuildBaseAccount() {
    const accountState =
      this.#accounts.accountStates[this.account.addr]?.[this.#network.chainId.toString()]

    if (!accountState) return

    this.baseAccount = getBaseAccount(
      this.account,
      accountState,
      this.#network,
      this.#featureFlags.isFeatureEnabled('erc4337'),
      this.#featureFlags.isFeatureEnabled('eip7702')
    )
    this.gasPrice?.setBaseAccount(this.baseAccount)
  }

  #clearFeeSelection() {
    this.#paidBy = null
    this.feeTokenResult = null
    this.selectedOption = undefined
    this.selectedFeeSpeed = FeeSpeed.Medium
    this.networkFeeSpeeds = {}
    this.#customFeeSpeeds = {}
    this.#updateAccountOp({ gasFeePayment: null })
  }

  /**
   * Takes the Safe signatures collected so far (e.g. by other owners, through the Safe API):
   * sorts them by owner, as the Safe requires, and adds their owners to the ones who signed
   *
   * @param safeTx the Safe transaction the signatures were made for, to recover the owners of
   * signatures that aren't a plain ECDSA one (e.g. a contract owner's)
   */
  #mergeSafeSignatures(signature: string, safeTx = this.accountOp.safeTx) {
    const { txnId } = this.accountOp
    if (!txnId) return

    const newlySigned = getAlreadySignedOwners(signature, txnId, safeTx)
    this.#updateAccountOp({
      signature: sortSigs(getSigs(signature), txnId, safeTx?.confirmations),
      signed: [...new Set([...(this.accountOp.signed ?? []), ...newlySigned])]
    })
  }

  /**
   * Adds the signatures other Safe owners made for this Safe cancel through the Safe API.
   * Only the signatures (and the Safe transaction they were made for) are taken.
   *
   * Merged per owner: every signature collected so far stays (one may have never reached the
   * Safe API), and a signature is added only for an owner who hasn't signed yet, so no owner
   * is ever counted twice (the Safe rejects a repeated owner)
   */
  #addSafeCancelSignatures({
    signature,
    safeTx
  }: NonNullable<SignAccountOpUpdateProps['accountOpData']>) {
    const { txnId } = this.accountOp
    if (!signature || !txnId) return
    // The Safe transaction must be the one being signed, otherwise its signatures don't apply
    if (safeTx && safeTx.safeTxHash.toLowerCase() !== txnId.toLowerCase()) return

    const ownersSafeTx = safeTx ?? this.accountOp.safeTx
    const getSignaturesByOwner = (signatures: string) => {
      const owners = getAlreadySignedOwners(signatures, txnId, ownersSafeTx)

      return getSigs(signatures).map((sig, i) => ({ sig, owner: owners[i]!.toLowerCase() }))
    }
    const collected = getSignaturesByOwner(this.accountOp.signature ?? '0x')
    const collectedOwners = new Set(collected.map(({ owner }) => owner))
    const added = getSignaturesByOwner(signature).filter(({ owner }) => {
      if (collectedOwners.has(owner)) return false
      collectedOwners.add(owner)
      return true
    })

    if (safeTx) this.#updateAccountOp({ safeTx })
    if (!added.length) return

    this.#mergeSafeSignatures(concat([...collected, ...added].map(({ sig }) => sig)), ownersSafeTx)
  }

  #updateNonce(nonce: bigint) {
    if (this.#customSafeNonce !== null) return
    this.#updateAccountOp({ nonce })
  }

  /**
   * Sets the Safe nonce the user picked. The Safe nonce of the pending transaction this one can
   * replace starts replacing it, as Replace pending does, and any other nonce stops replacing it,
   * so this one becomes a later transaction at the picked nonce.
   */
  setSafeNonce(nonce: bigint) {
    const pendingSafeNonce = this.#getPendingSafeNonceToReplace()
    const isReplacing = this.#replacement?.kind === 'newCalls'

    if (nonce === pendingSafeNonce && !isReplacing) {
      this.replacePendingAccountOp()
      // Replacing sets the nonce. When it can't start, the nonce is set as any other
      if (this.#replacement?.kind === 'newCalls') return
    }

    const isLeavingReplaceMode =
      nonce !== pendingSafeNonce &&
      isReplacing &&
      pendingSafeNonce !== null &&
      this.canUpdate() &&
      !this.#isSignedBySafeOwner
    if (isLeavingReplaceMode) this.#leaveReplaceMode()

    if (!this.#setCustomSafeNonce(nonce) || !isLeavingReplaceMode) return
    this.update({ hasNewEstimation: true })
  }

  /**
   * The Safe nonce of the pending transaction of this Safe that this one replaces, or can
   * replace. Null when there's none, e.g. when it's a transaction of the account paying the fee
   */
  #getPendingSafeNonceToReplace(): bigint | null {
    if (!this.account.safeCreation) return null
    if (this.#replacement?.kind === 'newCalls') return this.#getReplacedAccountNonce()

    const replacementAccountOp = this.#earlierPending?.replacementAccountOp
    if (!replacementAccountOp || !isSameAddr(replacementAccountOp.accountAddr, this.account.addr))
      return null
    return getAccountOpNonce(replacementAccountOp)
  }

  /**
   * Sets the Safe nonce as it is, without starting or stopping a Replace.
   * Returns whether it was set.
   */
  #setCustomSafeNonce(nonce: bigint): boolean {
    if (!this.account.safeCreation) {
      const message = 'Nonce could not be set, Safe account data is missing'
      this.emitError({
        message,
        error: new Error(message),
        level: 'minor'
      })
      return false
    }
    if (this.status?.type && noStateUpdateStatuses.includes(this.status.type)) {
      const message = 'Nonce cannot be set as the transaction is in a signing state'
      this.emitError({
        message,
        error: new Error(message),
        level: 'minor'
      })
      return false
    }
    if (this.#isSignedBySafeOwner) {
      const message = 'Nonce cannot be set as the transaction is already signed'
      this.emitError({
        message,
        error: new Error(message),
        level: 'minor'
      })
      return false
    }
    if (nonce < 0n || nonce > maxUint256) {
      const message = `Invalid nonce: ${nonce.toString()}`
      this.emitError({
        message,
        error: new Error(message),
        level: 'minor'
      })
      return false
    }

    this.#customSafeNonce = nonce
    this.#updateAccountOp({
      nonce,
      safeTx: this.accountOp.safeTx
        ? {
            ...this.accountOp.safeTx,
            nonce: nonce.toString()
          }
        : undefined,
      signature: null,
      txnId: undefined,
      asUserOperation: undefined
    })
    this.emitUpdate()
    return true
  }

  async refetchAccountState() {
    if (this.isRefetchingAccountState) return

    this.isRefetchingAccountState = true
    this.emitUpdate()

    try {
      await this.#accounts.updateAccountState(
        this.accountOp.accountAddr,
        'pending',
        [this.accountOp.chainId],
        { force: true }
      )
      await this.#simulateAndEstimate()
    } catch (error) {
      this.emitError({
        level: 'silent',
        message: 'Unable to refresh your account information. Please try again.',
        error: error instanceof Error ? error : new Error(String(error))
      })
    } finally {
      this.isRefetchingAccountState = false
      this.emitUpdate()
    }
  }

  #getSafeSigningData(accountState: AccountOnchainState) {
    const safeTxn = getSafeTxn(this.accountOp, accountState)
    const typedData = (this.baseAccount as Safe).getTxnTypedData(safeTxn)
    const safeTxnHash = getSafeTxnHash(typedData)

    return {
      safeTxn,
      typedData,
      safeTxnHash,
      signingRequest: getEIP712SigningRequest({ ...typedData, safeTxHash: safeTxnHash })
    }
  }

  #updateSafeEip712Data() {
    if (!this.account.safeCreation || this.accountOp.meta?.isSafeDeploy) {
      this.safeEip712Data = null
      return
    }

    const accountState =
      this.#accounts.accountStates[this.account.addr]?.[this.#network.chainId.toString()]
    if (!accountState) {
      this.safeEip712Data = null
      return
    }

    try {
      this.safeEip712Data = getSigningRequestDisplayData(
        this.#getSafeSigningData(accountState).signingRequest
      )
    } catch (error) {
      this.safeEip712Data = null
      this.emitError({
        message: 'Error calculating Safe EIP-712 data',
        error: error instanceof Error ? error : new Error(String(error)),
        level: 'silent'
      })
    }
  }

  #setHardwareWalletSigningRequest(request: HardwareWalletSigningRequest | null) {
    let serializedRequestData: unknown = null

    try {
      if (request) serializedRequestData = getSigningRequestDisplayData(request)
    } catch {
      serializedRequestData = null
    }

    this.hardwareWalletSigningRequest =
      request && serializedRequestData !== null
        ? {
            ...request,
            data: serializedRequestData
          }
        : null
    this.emitUpdate()
  }

  /**
   * Runs a signing step and marks the type of the signer's key as the active
   * signing key type. It intentionally stays set after the step, so the device
   * prompt in the UI doesn't close and reopen between two device signatures in
   * a row. It's cleared when sign() or the whole sign and broadcast flow no
   * longer needs a key.
   */
  async #withHardwareWalletSigningRequest<T>(
    request: HardwareWalletSigningRequest | null,
    sign: () => Promise<T>,
    signer: KeystoreSignerInterface
  ) {
    this.activeSigningKeyType = signer.key.type

    if (!request) {
      this.emitUpdate()
      return sign()
    }

    this.#setHardwareWalletSigningRequest({ ...request, signerAddr: signer.key.addr })

    try {
      return await sign()
    } finally {
      this.#setHardwareWalletSigningRequest(null)
    }
  }

  /** A speed up or a Replace must be paid the same way as the pending transaction it replaces */
  #selectReplacedFeeOption() {
    if (this.estimation.status !== EstimationStatus.Success) return

    const replacedFeeOption = this.#replacement?.findReplacedFeeOption(
      this.estimation.availableFeeOptions
    )
    if (!replacedFeeOption) return

    this.#paidBy = replacedFeeOption.paidBy
    this.feeTokenResult = replacedFeeOption.token
    this.selectedOption = replacedFeeOption
  }

  /**
   * When replacing a pending transaction, raises the gas prices of every speed
   * to the minimum the network needs to accept the replacement. The estimation keeps
   * running, so speeds that are already above that minimum are used as they are
   */
  #applyReplacementMinFees(gasPrices?: GasSpeeds): GasSpeeds | undefined {
    return this.#replacement ? this.#replacement.applyMinFees(gasPrices) : gasPrices
  }

  #isKeyStored(addr: Key['addr'], type: Key['type']) {
    return this.#keystore.keys.some((key) => key.addr === addr && key.type === type)
  }

  /**
   * Forgets the signing and the fee payer key once they are removed, so `update` picks the
   * default ones again and the user sees them before signing. Never while signing, as the user
   * agreed to what is on the screen. A speed up keeps its signer, as it can't sign with another
   */
  #forgetRemovedKeys() {
    if (this.status?.type && noStateUpdateStatuses.indexOf(this.status.type) !== -1) return

    const { signingKeyAddr, signingKeyType, gasFeePayment } = this.accountOp
    const isSigningKeyRemoved =
      !!signingKeyAddr &&
      !!signingKeyType &&
      this.canChangeSigningKey &&
      !this.#isKeyStored(signingKeyAddr, signingKeyType)
    // Set only when an imported key pays the fee
    const isFeePayerKeyRemoved =
      !!gasFeePayment?.paidByKeyType &&
      !this.#isKeyStored(gasFeePayment.paidBy, gasFeePayment.paidByKeyType)
    if (!isSigningKeyRemoved && !isFeePayerKeyRemoved) return

    if (isSigningKeyRemoved) this.#updateAccountOp({ signingKeyAddr: null, signingKeyType: null })
    if (gasFeePayment && isFeePayerKeyRemoved) gasFeePayment.paidByKeyType = null
    this.update({})
  }

  async #getDefaultSigner() {
    // call this method during signing only

    if (!this.accountOp.signingKeyAddr || !this.accountOp.signingKeyType)
      throw new Error('signing not set')

    const signer = await this.#keystore.getSigner(
      this.accountOp.signingKeyAddr,
      this.accountOp.signingKeyType
    )

    if (signer.init) signer.init(this.#externalSignerControllers[this.accountOp.signingKeyType])
    return signer
  }

  #validateAccountOp(): SignAccountOpError | null {
    const invalidAccountOpError =
      'The transaction is missing essential data. Please contact support.'
    if (!this.accountOp.accountAddr || !isAddress(this.accountOp.accountAddr)) {
      return { title: invalidAccountOpError, code: 'INVALID_ACCOUNT_ADDRESS' }
    }
    if (!this.accountOp.chainId || typeof this.accountOp.chainId !== 'bigint') {
      return { title: invalidAccountOpError, code: 'INVALID_CHAIN_ID' }
    }
    if (!this.accountOp.calls || !this.accountOp.calls.length) {
      return { title: invalidAccountOpError, code: 'NO_CALLS' }
    }

    if (
      // todo<safe>: a way to alarm the user of this
      !this.account.safeCreation &&
      this.accountOp.calls.some(
        (c) =>
          isAddress(c.to) &&
          getAddress(c.to) === getAddress(this.accountOp.accountAddr) &&
          c.data !== '0x'
      )
    )
      return {
        title: 'A malicious transaction found in this batch.',
        code: 'CALL_TO_SELF'
      }

    const warnings: HumanizerWarning[] = this.humanization
      .map((h) => h.warnings)
      .filter((w): w is HumanizerWarning[] => !!w)
      .flat()

    if (warnings.some((w) => w.blocking))
      return {
        title: 'A malicious transaction found in this batch.',
        code: warnings.map((w) => w.code).join(', ')
      }

    let callError: SignAccountOpError | null = null

    for (let index = 0; index < this.accountOp.calls.length; index++) {
      const call = this.accountOp.calls[index]!

      if (!!call.data && !isBytesLike(call.data)) {
        callError = {
          title: 'Invalid bytes-like string in call data.',
          text: 'Please remove all invalid calls if you want to proceed.'
        }
        call.validationError = 'Invalid bytes-like string in call data'

        // Stop after the first invalid call
        break
      } else if (call.to && !isAddress(call.to)) {
        callError = {
          title: 'Invalid to address in call.',
          text: 'Please remove all invalid calls if you want to proceed.'
        }
        call.validationError = 'Invalid to address in call.'

        // Stop after the first invalid call
        break
      }
    }

    return callError
  }

  #load() {
    this.#setDefaults()
    this.humanize()
    this.learnTokens()
    void this.#updateFirstTimeRecipients()

    let lastEstimationStatus: EstimationStatus | null = null

    this.estimation.onUpdate(() => {
      this.update({ hasNewEstimation: true })
      // Retry asset discovery if the estimation managed to recover after failure
      // An example is doing an approval and a transaction immediately after - the second
      // transaction will fail before the approval txn is confirmed.
      if (
        lastEstimationStatus === EstimationStatus.Error &&
        this.estimation.status === EstimationStatus.Success
      ) {
        this.setDiscoveryStatus(TraceCallDiscoveryStatus.NotStarted)
        this.traceCall()
      }

      // Ignore the transient Loading status. estimate() emits Loading at its start,
      // so recording it here would overwrite a remembered Error before the following
      // Success is seen, and the Error -> Success recovery above would never be detected.
      if (this.estimation.status !== EstimationStatus.Loading)
        lastEstimationStatus = this.estimation.status
    })

    this.gasPrice.onUpdate(() => {
      // if gas prices are not set OR there's no bundler estimation,
      // use the gas prices from the controller.
      // otherwise, we're good as gas price also come from the bundlerEstimation
      const shouldUseControllerGasPrices =
        !this.gasPrices || !this.estimation.estimation?.bundlerEstimation
      const gasPrices = shouldUseControllerGasPrices ? this.gasPrice.gasPrices : undefined
      // set only with the rpcWithBundlerFallback strategy (see BaseAccount.getGasPriceFetchStrategy)
      const rpcGasPrices = this.gasPrice.rpcGasPrices
      if (!gasPrices && !rpcGasPrices) return

      this.update({ gasPrices, rpcGasPrices })
    })

    this.gasPrice.onError((error: ErrorRef) => {
      this.emitError(error)
    })

    this.#onDappsUpdateUnsubscribe = this.#dapps.onUpdate((forceEmit) => {
      this.propagateUpdate(forceEmit)
    }, 'sign-account-op-dapps-verification')

    // Unique, as unsubscribing removes every listener with the same id
    this.#onActivityUpdateUnsubscribe = this.#activity.onUpdate((forceEmit) => {
      const hasEarlierPendingChanged = this.#updateEarlierPendingAccountOp()
      const hasLeftReplaceMode = this.#leaveReplaceModeIfStale()
      if (!hasEarlierPendingChanged && !hasLeftReplaceMode) return
      this.updateStatus()
      this.propagateUpdate(forceEmit)
    }, `sign-account-op-earlier-pending-${generateUuid()}`)
    this.#updateEarlierPendingAccountOp()

    // A key can be removed (e.g. in Settings, in another window) while this op waits
    this.#onKeystoreUpdateUnsubscribe = this.#keystore.onUpdate(() => {
      this.#forgetRemovedKeys()
    }, `sign-account-op-removed-keys-${generateUuid()}`)

    this.#simulateAndEstimateOrSimulateInterval.start({
      runImmediately: true,
      timeout: ESTIMATE_UPDATE_INTERVAL
    })
    this.#gasPriceInterval.start({ runImmediately: true, timeout: GAS_PRICE_UPDATE_INTERVAL })

    // Started after the intervals, so they can be stopped if the pending transaction
    // was already processed while the request was opening
    this.#replacement?.watchReplacedTransaction(() => this.#onReplacedTransactionProcessed())
  }

  /**
   * The pending transaction that is being replaced may get processed before the replacement is
   * signed. Its place (nonce) is then taken, so there's nothing left to replace. A speed up or a
   * cancel has nothing left to sign, while a `newCalls` replacement goes back to a normal op.
   * Returns whether it's done with the replacement, so the activity no longer needs to be watched
   */
  #onReplacedTransactionProcessed(): boolean {
    // Signing is in progress or paused for the user to review a warning, so this is checked again
    // on the next activity update, or once the status goes back to ReadyToSign
    // (see #checkReplacementStillNeeded)
    if (
      this.status?.type === SigningStatus.InProgress ||
      this.status?.type === SigningStatus.WaitingForPaymaster ||
      this.status?.type === SigningStatus.UpdatesPaused
    )
      return false
    // Already broadcast or already stopped
    if (
      this.status?.type === SigningStatus.Done ||
      this.status?.type === SigningStatus.SpeedUpNotNeeded
    )
      return true

    if (this.#replacement?.kind === 'newCalls') {
      this.#leaveReplaceMode()
      this.#isReplacedPendingAccountOpProcessed = true
      this.update({ hasNewEstimation: true })
      return true
    }

    this.#stopIntervals()
    this.updateStatus(SigningStatus.SpeedUpNotNeeded)
    return true
  }

  /**
   * Goes back from sending in place of the earlier pending op (`newCalls`) to a normal op, which
   * the pending op holds back again. A Safe op that took the Safe nonce of the replaced op moves
   * to the next free one, unless an owner signed it. The caller updates the controller after it.
   */
  #leaveReplaceMode() {
    if (this.#replacement?.kind !== 'newCalls') return

    const wasReplacingOwnSafeOp =
      !!this.account.safeCreation && isSameAddr(this.#replacement.accountAddr, this.account.addr)
    this.#replacement.destroy()
    this.#replacement = undefined
    this.#updateAccountOp({ eoaNonce: undefined })
    // Back to a new Safe transaction, after the pending one, or after it once it's confirmed.
    // A signed one keeps its Safe nonce, as the signature is for it
    const accountState =
      this.#accounts.accountStates[this.account.addr]?.[this.#network.chainId.toString()]
    if (wasReplacingOwnSafeOp && !this.#isSignedBySafeOwner && accountState)
      this.#setCustomSafeNonce(this.#getAccountNextNonce(accountState.nonce))
    this.#updateEarlierPendingAccountOp()
  }

  /**
   * Leaves replace mode (`newCalls`) when the earlier pending op is no longer the one this op
   * replaces, or can't be replaced anymore. The op is gone when it got stuck or stopped holding
   * this op's nonces, and a different one holds them when it was sped up or cancelled, or a newer
   * one took over. Without fee options, replacing may only fail for a moment, so it stays. A
   * processed op is left to `#onReplacedTransactionProcessed`. Does nothing while the controller
   * can't update, as the nonce must not change under the user.
   * Returns whether it left, after it estimates again.
   */
  #leaveReplaceModeIfStale(): boolean {
    const replacement = this.#replacement
    if (replacement?.kind !== 'newCalls' || !this.canUpdate()) return false
    if (replacement.isReplacedTransactionProcessed()) return false

    const isReplacedOpHoldingThisOp =
      this.#earlierPending?.accountOp.id === replacement.replacedAccountOpId
    const canNoLongerReplace =
      !this.#earlierPending?.replacementAccountOp && this.estimation.availableFeeOptions.length > 0
    if (isReplacedOpHoldingThisOp && !canNoLongerReplace) return false

    this.#leaveReplaceMode()
    this.update({ hasNewEstimation: true })
    return true
  }

  /**
   * Checks again whether the transaction being replaced was processed or can't be replaced
   * anymore, once back to ReadyToSign. It may have been processed while signing, so the broadcast
   * fails as its place (nonce) is taken, and with nothing left pending the activity may never
   * update again
   */
  #checkReplacementStillNeeded() {
    if (this.status?.type !== SigningStatus.ReadyToSign) return

    this.#replacement?.checkReplacedTransaction()
    this.#leaveReplaceModeIfStale()
  }

  /**
   * Finds the earlier pending op that holds this op back, and whether this op can replace it.
   * A speed up or a cancel is never held back, as neither takes a new nonce.
   * Returns whether anything changed.
   */
  #updateEarlierPendingAccountOp(): boolean {
    const prev = this.earlierPendingAccountOp
    const reservations = this.isSpeedUpTransaction
      ? []
      : this.#activity.getPendingNonceReservations(
          this.#network.chainId,
          getNonceKeys({
            accountOp: this.accountOp,
            account: this.account,
            signsBundlerAuthorization: this.baseAccount.shouldSignAuthorization(
              BROADCAST_OPTIONS.byBundler
            )
          })
        )
    const pendingAccountOps = reservations.length
      ? Object.values(this.#activity.broadcastedButNotConfirmed).flat()
      : []
    const isSafe = !!this.account.safeCreation
    const earlierPendingAccountOp = reservations.length
      ? getEarlierPendingAccountOp({
          accountOp: this.accountOp,
          isSafe,
          reservations,
          pendingAccountOps
        })
      : null

    this.#earlierPending = earlierPendingAccountOp && {
      accountOp: earlierPendingAccountOp,
      replacementAccountOp: getEarlierPendingReplacementAccountOp({
        earlierPendingAccountOp,
        takesNoncesAfterReplaced:
          this.baseAccount.shouldBroadcastCallsSeparately(this.accountOp) ||
          // The authorization of a first-time delegation takes the nonce after the txn
          this.accountOp.gasFeePayment?.broadcastOption === BROADCAST_OPTIONS.delegation,
        reservations,
        pendingAccountOps,
        // Not only after a successful estimation, as the fee options stay while it reloads
        feeOptions: this.estimation.availableFeeOptions
      })
    }
    const next = this.earlierPendingAccountOp
    return prev?.id !== next?.id || prev?.canReplace !== next?.canReplace
  }

  /**
   * Sends this op in place of the earlier pending op: with its nonce and a fee high enough to
   * replace it. It is not a speed up. The calls are new, so a Safe would not reuse old
   * signatures, and Reject keeps its usual meaning. Activity links the two by the fee payer and
   * `eoaNonce` (see `getReplacementKey`) and marks the old one as replaced.
   */
  replacePendingAccountOp() {
    const replacementAccountOp = this.#earlierPending?.replacementAccountOp
    if (!replacementAccountOp || this.#replacement) return
    // Swapping the nonce while signing, or once signed, would send something other than what
    // was signed
    if (!this.canUpdate() || this.#isSignedBySafeOwner) return

    this.#replacement = new TxnReplacement({
      accountOp: replacementAccountOp,
      activity: this.#activity,
      withNewCalls: true
    })
    this.#isReplacedPendingAccountOpProcessed = false
    this.#updateAccountOp({ eoaNonce: replacementAccountOp.eoaNonce })
    // A Safe op only goes through in place of a pending op of the same Safe at its Safe nonce
    const replacedSafeNonce = getAccountOpNonce(replacementAccountOp)
    if (
      this.account.safeCreation &&
      isSameAddr(replacementAccountOp.accountAddr, this.account.addr) &&
      replacedSafeNonce !== null &&
      replacedSafeNonce !== getAccountOpNonce(this.accountOp)
    )
      this.#setCustomSafeNonce(replacedSafeNonce)
    this.#replacement.watchReplacedTransaction(() => this.#onReplacedTransactionProcessed())
    this.update({ hasNewEstimation: true })
  }

  /**
   * Stops sending in place of the earlier pending op, so this op is a normal one again and the
   * pending op holds it back, at the next free Safe nonce for a Safe. Does nothing when it is not
   * replacing, while signing, or once a Safe owner signed.
   */
  stopReplacingPendingAccountOp() {
    if (this.#replacement?.kind !== 'newCalls') return
    if (!this.canUpdate() || this.#isSignedBySafeOwner) return

    this.#leaveReplaceMode()
    this.update({ hasNewEstimation: true })
  }

  /** Whether an owner signed the Safe transaction, so its Safe nonce can't change anymore */
  get #isSignedBySafeOwner(): boolean {
    if (!this.account.safeCreation) return false
    return !!this.accountOp.signed?.length || !!this.accountOp.safeTx?.confirmations?.length
  }

  #withDecodedCalls(humanization: IrCall[]) {
    return withDecodedCalls(
      humanization,
      (data) => this.#contractInfo.decodeCallData(data),
      (data) => this.#callDatasWithPendingSelectors.has(data)
    )
  }

  #setHumanization(humanization: IrCall[], existingHumanizationId?: number) {
    this.#humanization = this.#withDecodedCalls(humanization)
    this.isHumanizing = false
    const currentHumanizationId = existingHumanizationId ?? this.createHumanizationId()
    this.humanizationId = currentHumanizationId

    if (this.#humanization.length) {
      const updateBlacklistedStatusPromise = this.#phishing
        .updateAddressesBlacklistedStatus(
          this.#humanization
            .flatMap((call) =>
              flattenHumanizerVisualizations(call.fullVisualization)
                .filter((v) => v.type === 'token' || v.type === 'address')
                .map((v) => v.address)
            )
            .filter((addr): addr is string => Boolean(addr)),
          (addressesStatus) => {
            if (!this.isCurrentHumanization(currentHumanizationId)) return

            for (const call of this.#humanization) {
              if (!call.fullVisualization) continue

              for (const vis of flattenHumanizerVisualizations(call.fullVisualization)) {
                if (
                  (vis.type === 'token' || vis.type === 'address') &&
                  vis.address &&
                  addressesStatus[vis.address]
                ) {
                  vis.verification = addressesStatus[vis.address]
                }
              }
            }
            this.emitUpdate()
          }
        )
        .finally(() => {
          if (this.#updateBlacklistedStatusPromise !== updateBlacklistedStatusPromise) return

          this.#updateBlacklistedStatusPromise = undefined
          this.updateStatus()
        })

      this.#updateBlacklistedStatusPromise = updateBlacklistedStatusPromise
    }
    this.emitUpdate()

    return currentHumanizationId
  }

  #startHumanization() {
    return this.startHumanization((humanizationId) => {
      this.isHumanizing = true
      this.humanizationId = humanizationId
    })
  }

  #setFallbackHumanization(humanizationId: number) {
    if (!this.isCurrentHumanization(humanizationId) || this.humanizationId !== humanizationId) {
      return false
    }

    this.#setHumanization(
      humanizeAccountOp(this.accountOp, {
        privacyPoolsAccountNames: this.#getPrivacyPoolsAccountNames()
      }),
      humanizationId
    )
    this.learnTokens()

    return true
  }

  #setErc7730Humanization(humanizationId: number, erc7730Descriptors: Erc7730CallDescriptors) {
    if (
      !this.isCurrentHumanization(humanizationId) ||
      this.humanizationId !== humanizationId ||
      !Object.keys(erc7730Descriptors).length
    ) {
      return false
    }

    const erc7730Humanization = humanizeAccountOp(this.accountOp, {
      erc7730Descriptors,
      nativeAssetSymbol: this.#network.nativeAssetSymbol,
      privacyPoolsAccountNames: this.#getPrivacyPoolsAccountNames()
    })
    if (
      !hasErc7730Humanization(erc7730Humanization) ||
      !this.isCurrentHumanization(humanizationId) ||
      this.humanizationId !== humanizationId
    ) {
      return false
    }

    this.#setHumanization(erc7730Humanization, humanizationId)
    this.learnTokens()

    return true
  }

  #clearSelectorLoading() {
    clearTimeout(this.#selectorLoadingTimeout)
    this.#selectorLoadingTimeout = undefined
    this.#callDatasWithPendingSelectors.clear()
  }

  #onCallDataSelectorsSettled(humanizationId: number, data: string) {
    if (!this.isCurrentHumanization(humanizationId)) return

    this.#callDatasWithPendingSelectors.delete(data)
    if (!this.#callDatasWithPendingSelectors.size) this.#clearSelectorLoading()
    this.#redecodeHumanization(humanizationId)
  }

  /**
   * Fetches the selectors of every call without holding back the humanization. Each call shows
   * as loading until its own selectors arrive, or until SELECTOR_LOADING_DEADLINE_MS passes, and
   * is decoded again once they do.
   */
  #fetchSelectorsForCalls(humanizationId: number) {
    this.#clearSelectorLoading()
    const callDatas = [...new Set(this.accountOp.calls.map(({ data }) => data))]
    callDatas.forEach((data) => this.#callDatasWithPendingSelectors.add(data))

    this.#selectorLoadingTimeout = setTimeout(() => {
      this.#selectorLoadingTimeout = undefined
      this.#callDatasWithPendingSelectors.clear()
      this.#redecodeHumanization(humanizationId)
    }, SELECTOR_LOADING_DEADLINE_MS)

    // Fetched one call data at a time so each call stops loading on its own. They still share
    // requests, since selectors asked for close together are batched.
    callDatas.forEach((data) => {
      this.#contractInfo
        .fetchSelectorsForCallDatas([data])
        .then(() => this.#onCallDataSelectorsSettled(humanizationId, data))
        .catch((error) => {
          this.emitError({
            level: 'silent',
            message: 'Could not show the details of this transaction.',
            error:
              error instanceof Error
                ? error
                : new Error('signAccountOp: decoding the calls with fetched selectors failed')
          })
        })
    })
  }

  async #applyDescriptorFirstHumanization(humanizationId: number) {
    // Started alongside the descriptors so the decoded fallback is ready for any call that turns
    // out to have no descriptor, without the descriptors ever waiting on it
    this.#fetchSelectorsForCalls(humanizationId)

    await this.applyDescriptorFirstHumanization({
      humanizationId,
      lookUpDescriptor: () => this.#erc7730.getDescriptorsForAccountOp(this.accountOp),
      applyDescriptorHumanization: (erc7730Descriptors, currentHumanizationId) =>
        this.#setErc7730Humanization(currentHumanizationId, erc7730Descriptors),
      applyFallbackHumanization: (currentHumanizationId) =>
        this.#setFallbackHumanization(currentHumanizationId)
    })
  }

  /**
   * Decodes the shown calls again for selectors that arrived after they were shown, or once they
   * stop loading, emitting only when that changed any of them.
   */
  #redecodeHumanization(humanizationId: number) {
    if (!this.isCurrentHumanization(humanizationId) || this.isHumanizing) return

    const humanization = this.#withDecodedCalls(this.#humanization)
    if (humanization === this.#humanization) return

    this.#humanization = humanization
    this.emitUpdate()
  }

  humanize() {
    const currentHumanizationId = this.#startHumanization()
    void this.#applyDescriptorFirstHumanization(currentHumanizationId)
  }

  learnTokens() {
    const additionalHints: GetOptions['additionalErc20Hints'] = this.humanization
      .map((call: any) =>
        !call.fullVisualization
          ? []
          : flattenHumanizerVisualizations(call.fullVisualization).map((vis: any) =>
              vis.address && isAddress(vis.address) ? getAddress(vis.address) : ''
            )
      )
      .flat()
      .filter((x: any) => isAddress(x))
    this.#portfolio.addTokensToBeLearned(additionalHints, this.#network.chainId)
  }

  get isInitialized(): boolean {
    return this.estimation && this.estimation.isInitialized()
  }

  #isNativeFeeOption(option: FeePaymentOption) {
    return option.token.address === ZERO_ADDRESS && !option.token.flags.onGasTank
  }

  #getPreferredFeeOption(options: FeePaymentOption[]) {
    const pref = this.feeTokenPreference[this.accountOp.chainId.toString()]

    if (pref) {
      // find the gas tank
      if (pref === 'gasTank') {
        return options.find((option) => option.token.flags.onGasTank)
      }

      // find the token/native
      return options.find(
        (option) =>
          !option.token.flags.onGasTank && option.token.address.toLowerCase() === pref.toLowerCase()
      )
    }

    return undefined
  }

  #getDefaultFeeOption(options: FeePaymentOption[], eoaOptions: FeePaymentOption[]) {
    let selectableOptions = options.concat(eoaOptions)
    const notDisabled = options.filter((option) => !this.#getIsFeeOptionDisabled(option))
    const notDisabledEoa = eoaOptions.filter((option) => !this.#getIsFeeOptionDisabled(option))

    // always try to select a not disabled option, with preference for account options
    if (notDisabled.length) {
      selectableOptions = notDisabled
    } else if (notDisabledEoa.length) {
      selectableOptions = notDisabledEoa
    }

    // if the preferred option is not disabled, select it
    const preferred = this.#getPreferredFeeOption(selectableOptions)
    if (preferred) return preferred

    return (
      selectableOptions.find((option) => this.#isNativeFeeOption(option)) ||
      selectableOptions.find((option) => option.token.flags.onGasTank) ||
      selectableOptions[0]
    )
  }

  #getFeeTokenPreference(feeToken: TokenResult) {
    const nextPreference: SignAccountOpFeeTokenPreference = {
      ...this.feeTokenPreference
    }
    nextPreference[this.accountOp.chainId.toString()] = feeToken.flags.onGasTank
      ? 'gasTank'
      : feeToken.address
    return nextPreference
  }

  #doesFeeTokenPreferenceMatchToken(
    preference: SignAccountOpFeeTokenPreference,
    feeToken: TokenResult
  ) {
    const chainId = this.accountOp.chainId.toString()

    const chainPreference = preference[chainId]
    if (!chainPreference) return false

    const isGasTank = feeToken.flags.onGasTank && chainPreference === 'gasTank'
    const isSelectedToken =
      !feeToken.flags.onGasTank && feeToken.address.toLowerCase() === chainPreference.toLowerCase()

    return isGasTank || isSelectedToken
  }

  async #persistPendingFeeTokenPreference() {
    if (!this.pendingFeeTokenPreference) return

    try {
      const nextFeeTokenPreference = this.pendingFeeTokenPreference
      await this.#signAccountOpPreference.setFeeTokenPreference(nextFeeTokenPreference)
      this.feeTokenPreference = nextFeeTokenPreference
      this.pendingFeeTokenPreference = null
      this.emitUpdate()
    } catch (error) {
      this.emitError({
        message: 'Error saving SignAccountOp fee token preference',
        error: error instanceof Error ? error : new Error(String(error)),
        level: 'silent'
      })
    }
  }

  #updateSafeFeePayerLinks() {
    if (!this.account.safeCreation) {
      this.safeFeePayerLinks = null
      return
    }

    // The owners can differ per chain, so the chain's state wins over the ones from the import.
    // A Safe that isn't deployed yet has no owners on chain, so the ones from the import are used
    const accountState =
      this.#accounts.accountStates[this.account.addr]?.[this.#network.chainId.toString()]
    const ownersSource = accountState?.isDeployed
      ? accountState.associatedKeys
      : this.account.associatedKeys
    const owners = ownersSource.map((addr) => addr.toLowerCase())
    // Ordered from the one that paid last
    const feePayers = this.#activity
      .getFeePayers(this.account.addr, this.#network.chainId)
      .map((addr) => addr.toLowerCase())
    const linked = feePayers.filter((addr) => !owners.includes(addr))

    this.safeFeePayerLinks = { owners, linked, lastUsed: feePayers[0] || null }
  }

  /** See getSafeFeePayerRank. Every payer ranks the same for accounts that aren't Safes */
  #getSafeFeePayerRank(paidBy: string): number {
    if (!this.safeFeePayerLinks) return 0

    return getSafeFeePayerRank(paidBy, this.safeFeePayerLinks)
  }

  #isUnlinkedSafeFeePayer(paidBy: string): boolean {
    if (!this.safeFeePayerLinks) return false

    return isUnlinkedSafeFeePayer(paidBy, this.account.addr, this.safeFeePayerLinks)
  }

  /**
   * A 1/1 Safe with its only key here executes right after signing. Not behind an earlier
   * pending transaction, where the owner only signs and executing waits for that one.
   */
  get #canSafeQuickBroadcast(): boolean {
    return (
      this.threshold === 1 &&
      this.accountKeyStoreKeys.length === 1 &&
      (!this.#earlierPending || this.#replacement?.kind === 'newCalls')
    )
  }

  /**
   * Whether signing only adds a Safe owner's signature and nothing gets executed. The signature
   * covers just the calls and the nonce, not who pays the fee, so no fee payment is needed for it.
   * A 1/1 Safe with its only key here executes right after signing, so it always needs one.
   */
  get isCollectingSafeSignatureOnly(): boolean {
    if (!this.account.safeCreation || this.accountOp.meta?.isSafeDeploy) return false
    if (this.canBroadcast) return false

    return !this.#canSafeQuickBroadcast && (this.accountOp.signed?.length || 0) < this.threshold
  }

  /**
   * Safes only: no payer is selected because the only default left would publicly link a new
   * EOA to the Safe, so the user has to choose one before executing.
   */
  get isSafeFeePayerChoiceRequired(): boolean {
    return (
      !!this.safeFeePayerLinks &&
      this.canBroadcast &&
      !this.isSponsored &&
      this.estimation.status === EstimationStatus.Success &&
      !!this.estimation.availableFeeOptions.length &&
      !this.#paidBy
    )
  }

  /**
   * Whether the selected fee payer would publicly link a new EOA to this Safe.
   * The Safe paying by itself (e.g. through the gas tank) links nothing.
   */
  get isFeePayerNotLinkedToSafe(): boolean {
    const paidBy = this.accountOp.gasFeePayment?.paidBy
    if (!paidBy) return false

    return this.#isUnlinkedSafeFeePayer(paidBy)
  }

  #setDefaults() {
    // Set the first signer as the default one.
    // If there are more available signers, the user will be able to select a different signer from the application.
    // The main benefit of having a default signer
    // is that it drastically simplifies the logic of determining whether the account is ready for signing.
    // For example, in the `sign` method and on the application screen, we can simply rely on the `this.readyToSign` flag.
    // Otherwise, if we don't have a default value, then `this.readyToSign` will always be false unless we set a signer.
    // In that case, on the application, we want the "Sign" button to be clickable/enabled,
    // and we have to check and expose the `SignAccountOp` controller's inner state to make this check possible.
    if (
      !this.accountOp.meta?.isSafeDeploy &&
      this.accountKeyStoreKeys.length &&
      (!this.accountOp.signingKeyAddr || !this.accountOp.signingKeyType)
    ) {
      // always try to select the hotkey, if any, as default
      // as the ui doesn't need to switch if the user doesn't need to
      const hotKey = this.accountKeyStoreKeys.find((k) => k.type === 'internal')
      const defaultKey = hotKey ?? this.accountKeyStoreKeys[0]!
      this.#updateAccountOp({
        signingKeyAddr: defaultKey.addr,
        signingKeyType: defaultKey.type
      })
    }

    if (this.estimation.status === EstimationStatus.Success && this.gasPrices) {
      this.#updateFeeSpeeds() // needed for the logic below

      const payOptionsPaidByUsOrGasTank = this.estimation.availableFeeOptions
        .filter((feeOption) => feeOption.paidBy === this.accountOp.accountAddr)
        .sort(this.#sortFeeOptions.bind(this))

      this.#updateSafeFeePayerLinks()

      // For Safes, the last payer and then the others that don't link a new EOA to the Safe
      // come first, so one of them becomes the default. The account's own options (e.g. the
      // gas tank) still win over them in #getDefaultFeeOption when they can pay
      const payOptionsPaidByEOA = this.estimation.availableFeeOptions
        .filter((feeOption) => feeOption.paidBy !== this.accountOp.accountAddr)
        .sort(
          (a, b) =>
            this.#getSafeFeePayerRank(a.paidBy) - this.#getSafeFeePayerRank(b.paidBy) ||
            this.#sortFeeOptions(a, b)
        )

      // Set default feeToken and paidBy
      if (!this.feeTokenResult && !this.#paidBy) {
        const selected = this.#getDefaultFeeOption(payOptionsPaidByUsOrGasTank, payOptionsPaidByEOA)
        // Linking a new EOA to the Safe is the user's call, so it's never made a default.
        // No payer is set and the user picks one, see isSafeFeePayerChoiceRequired
        const isPayerLeftToUser = !!selected && this.#isUnlinkedSafeFeePayer(selected.paidBy)

        if (!selected) {
          console.error(
            'Failed to set a default selected option. Perhaps native is not always returned for the account?'
          )
        } else if (!isPayerLeftToUser) {
          this.feeTokenResult = selected.token
          this.#paidBy = selected.paidBy
        }
      }
    }
  }

  #findFeeOption(paidBy: string, feeToken: TokenResult): FeePaymentOption | undefined {
    return this.estimation.availableFeeOptions.find(
      (option) =>
        option.paidBy === paidBy &&
        option.token.address === feeToken.address &&
        option.token.symbol.toLocaleLowerCase() === feeToken.symbol.toLocaleLowerCase() &&
        option.token.flags.onGasTank === feeToken.flags.onGasTank
    )
  }

  /**
   * The default fee option is picked only once, and when nothing can pay the fee it's one that
   * can't (e.g. the Safe's own native). Later estimations keep it, so when another option becomes
   * able to pay (e.g. the user funds an EOA), the default is picked again. Options that can still
   * pay are never replaced, and neither is the pending transaction's option of a replacement
   * (speed up, cancel or Replace), see #selectReplacedFeeOption.
   * With custom gas prices it's kept too, so the user can lower a price the option can't afford
   */
  #replaceUnusableFeeOption() {
    if (
      this.#replacement ||
      this.hasCustomGasPrices ||
      this.estimation.status !== EstimationStatus.Success ||
      !this.#paidBy ||
      !this.feeTokenResult
    )
      return

    const currentOption = this.#findFeeOption(this.#paidBy, this.feeTokenResult)
    if (!currentOption || !this.#getIsFeeOptionDisabled(currentOption)) return

    const hasUsableOption = this.estimation.availableFeeOptions.some(
      (option) => !this.#getIsFeeOptionDisabled(option)
    )
    if (!hasUsableOption) return

    // Also clears the selected option, so the speed is picked again for the new one (see
    // #setDefaultFeeSpeed), and the payment, as a Safe may end up with no payer (see
    // isSafeFeePayerChoiceRequired) and then #setGasFeePayment doesn't override the payment
    // of the unusable option. The fee speeds it clears are built again by #setDefaults
    this.#clearFeeSelection()
    this.#setDefaults()

    // Same as when the user switches the token: a default saved on signing is
    // only for the token the fee is paid with
    if (
      this.pendingFeeTokenPreference &&
      (!this.feeTokenResult ||
        !this.#doesFeeTokenPreferenceMatchToken(
          this.pendingFeeTokenPreference,
          this.feeTokenResult
        ))
    ) {
      this.pendingFeeTokenPreference = null
    }
  }

  #setGasFeePayment(paidByKeyType?: Key['type']) {
    if (
      this.isInitialized &&
      this.#paidBy &&
      this.selectedFeeSpeed &&
      this.feeTokenResult &&
      this.selectedOption
    ) {
      this.#updateAccountOp({
        gasFeePayment: this.#getGasFeePayment(paidByKeyType)
      })
    }
  }

  // check if speeds are set for the given identifier
  hasSpeeds(identifier: string) {
    return this.feeSpeeds[identifier] !== undefined && this.feeSpeeds[identifier].length
  }

  get errors(): SignAccountOpError[] {
    // no errors on a signed txn
    if (this.status?.type === SigningStatus.Queued) return []

    const accountOpValidationError = this.#validateAccountOp()

    if (accountOpValidationError) return [accountOpValidationError]

    const errors: SignAccountOpError[] = []

    const estimationErrors = this.estimation.errors
    if (estimationErrors.length) return estimationErrors

    const isAmbireV1 = isAmbireV1LinkedAccount(this.account?.creation?.factoryAddr)
    const isAmbireV1AndNetworkNotSupported = isAmbireV1 && !hasRelayerSupport(this.#network)

    // This must be the first error check!
    if (isAmbireV1AndNetworkNotSupported) {
      errors.push({
        title:
          'Ambire v1 accounts are not supported on this network. To interact with this network, please use an Ambire Smart Account or an EOA account. You can still use v1 accounts on any network that is natively integrated with the Ambire web and mobile wallets.'
      })

      // Don't show any other errors
      return errors
    }

    /**
     * A big block for logic separation
     * The above errors (estimation & ambireV1) are okay to be shown
     * even if isInitialized hasn't completed. Otherwise, do not load
     * any errors
     */
    if (!this.isInitialized) return []

    // A speed up must be paid the same way as the pending transaction it replaces. Paid any
    // other way, it's sent as a new transaction and the same calls could run twice. The other
    // fee errors would be about a way of paying that can't be used, so they are not shown.
    // Checked once the fee options are known, and not only after a successful estimation, as
    // the options are kept while the estimation reloads and the error must not flicker away
    if (
      this.canBroadcast &&
      this.estimation.availableFeeOptions.length > 0 &&
      this.status?.type !== SigningStatus.SpeedUpNotNeeded &&
      this.isSpeedUpTransaction &&
      this.#replacement?.isReplacedFeeOptionMissing(this.estimation.availableFeeOptions)
    ) {
      return [
        {
          title:
            "This transaction can't be sped up right now. The speed up has to be paid the same way as the original transaction, but that option isn't available anymore (for example, there isn't enough left to cover the fee). Add funds or wait for the original transaction to complete."
        }
      ]
    }

    const areGasPricesLoading = typeof this.gasPrices === 'undefined'

    if (!areGasPricesLoading && !this.gasPrices && this.canBroadcast) {
      errors.push({
        title:
          'Gas price information is currently unavailable. This may be due to network congestion or connectivity issues. Please try again in a few moments or check your internet connection.'
      })
    }

    // happens when the fee can be paid only by another wallet of the user (v1 accounts and
    // v2 accounts not yet switched over to ERC-4337) and none of them has enough funds
    if (!this.isSponsored && !this.estimation.availableFeeOptions.length && this.canBroadcast)
      errors.push({
        title: 'Insufficient funds to cover the fee.'
      })

    const accountState =
      this.#accounts.accountStates[this.account.addr]?.[this.#network.chainId.toString()]

    if (
      !!this.account.safeCreation &&
      accountState &&
      !accountState.isDeployed &&
      !this.accountOp.meta?.isSafeDeploy
    ) {
      errors.push({
        title: `Your Safe account isn't active on ${this.#network.name} yet. Activate it first, then try again.`
      })
    }

    // An active Safe always needs at least one signature, so a threshold of 0 (the threshold
    // getter's fallback) means its details couldn't be loaded and it's unknown how many it needs
    const isSafeThresholdUnknown =
      !accountState || (accountState.isDeployed && accountState.threshold < 1)
    if (
      !!this.account.safeCreation &&
      !this.accountOp.meta?.isSafeDeploy &&
      isSafeThresholdUnknown
    ) {
      errors.push({
        title: `We couldn't load the details of your Safe account on ${this.#network.name}, like how many of its owners have to sign. Please try again in a moment.`
      })
    }

    // It may occur, only if there are no available signer.
    if (
      !this.accountOp.meta?.isSafeDeploy &&
      !this.#canSafeProceedWithoutSigningKey &&
      (!this.accountOp.signingKeyType || !this.accountOp.signingKeyAddr)
    )
      errors.push({
        title: 'No keys available to sign this transaction.',
        code: 'NO_KEYS_AVAILABLE'
      })

    const currentPortfolio = this.#portfolio.getAccountPortfolioState(this.accountOp.accountAddr)
    const currentPortfolioNetwork = currentPortfolio[this.accountOp.chainId.toString()]

    const currentPortfolioNetworkNative = currentPortfolioNetwork?.result?.tokens.find(
      (token) => token.address === ZeroAddress
    )
    if (!this.isSponsored && !currentPortfolioNetworkNative && this.canBroadcast)
      errors.push({
        title:
          'Unable to estimate the transaction fee as fetching the latest price update for the network native token failed. Please try again later.'
      })

    // if there's no gasFeePayment calculate but there is: 1) feeTokenResult
    // 2) selectedOption and 3) gasSpeeds for selectedOption => return an error
    if (
      !this.isSponsored &&
      !this.accountOp.gasFeePayment &&
      this.feeTokenResult &&
      this.selectedOption &&
      this.canBroadcast
    ) {
      const identifier = getFeeSpeedIdentifier(this.selectedOption, this.accountOp.accountAddr)
      if (
        this.hasSpeeds(identifier) &&
        !this.#shouldSuppressTransferFeeSelectionError(this.selectedOption)
      )
        errors.push({
          title: 'Please select a token and an account for paying the gas fee.'
        })
    }

    if (
      !this.isSponsored &&
      this.selectedOption &&
      this.accountOp.gasFeePayment &&
      this.selectedOption.availableAmount < this.accountOp.gasFeePayment.amount &&
      !this.#shouldSuppressTransferFeeSelectionError(this.selectedOption) &&
      this.canBroadcast
    ) {
      const speedCoverage = []
      const identifier = getFeeSpeedIdentifier(this.selectedOption, this.accountOp.accountAddr)

      if (this.feeSpeeds[identifier]) {
        this.feeSpeeds[identifier].forEach((speed) => {
          if (this.selectedOption && this.selectedOption.availableAmount >= speed.amount)
            speedCoverage.push(speed.type)
        })
      }

      if (speedCoverage.length === 0 && !!this.account.safeCreation) {
        errors.push({
          title:
            this.selectedOption.paidBy === this.account.addr
              ? 'Broadcasting transactions is possible only using an external account. Import or create one to broadcast your Safe transactions'
              : ERRORS.eoaInsufficientFunds
        })
      } else if (speedCoverage.length === 0) {
        const isSA = isSmartAccount(this.account)
        const isUnableToCoverWithAllOtherTokens = this.estimation.availableFeeOptions.every(
          (option) => {
            if (option === this.selectedOption) return true
            const optionIdentifier = getFeeSpeedIdentifier(option, this.accountOp.accountAddr)

            const speedsThatCanCover = this.feeSpeeds[optionIdentifier]?.filter(
              (speed) => speed.amount <= option.availableAmount
            )

            return !speedsThatCanCover?.length
          }
        )
        if (isUnableToCoverWithAllOtherTokens) {
          // v1 acc handle
          const state =
            this.#accounts.accountStates[this.account.addr]?.[this.#network.chainId.toString()]
          const isV1 = this.account.creation && !state?.isV2
          if (isV1) {
            errors.push({
              title:
                'Broadcasting Ambire v1 transactions is possible only by using an EOA. Import or create one to broadcast your transactions.'
            })
          } else {
            let skippedTokensCount = 0
            const gasTokenNames = gasTankFeeTokens
              .filter(({ chainId, hiddenOnError }) => {
                if (chainId !== this.accountOp.chainId) return false

                if (hiddenOnError) {
                  skippedTokensCount++
                  return false
                }

                return true
              })
              .map(({ symbol }) => symbol.toUpperCase())
              .join(', ')

            errors.push({
              title: `${ERRORS.eoaInsufficientFunds}${
                isSA
                  ? ` Available fee options: USDC in Gas Tank, ${gasTokenNames}${
                      skippedTokensCount ? ' and others' : ''
                    }`
                  : ''
              }`
            })
          }
        } else {
          errors.push({
            title: isSA
              ? "Signing is not possible with the selected account's token as it doesn't have sufficient funds to cover the gas payment fee."
              : ERRORS.eoaInsufficientFunds
          })
        }
      } else {
        errors.push({
          title:
            'The selected speed is not available due to insufficient funds. Please select a slower speed.'
        })
      }
    }

    // The signing might fail, tell the user why but allow the user to retry signing,
    // @ts-expect-error fix TODO: type mismatch
    if (this.status?.type === SigningStatus.ReadyToSign && !!this.status.error) {
      // @ts-expect-error typescript complains, but the error being present gets checked above
      errors.push(this.status.error)
    }

    if (!this.isSponsored && !this.#feeSpeedsLoading && this.selectedOption && this.canBroadcast) {
      const identifier = getFeeSpeedIdentifier(this.selectedOption, this.accountOp.accountAddr)
      if (!this.hasSpeeds(identifier)) {
        if (!this.feeTokenResult?.priceIn.length) {
          errors.push({
            title: `Currently, ${this.feeTokenResult?.symbol} is unavailable as a fee token as we're experiencing troubles fetching its price. Please select another or contact support`
          })
        }
      }
    }

    // Sending behind a pending transaction is blocked for now. Blocks are fast and every account
    // type can batch, so the user waits or decides what to do with the pending one. Nodes also
    // refuse a second pending transaction from a delegated EOA. A Safe is held back in canBroadcast
    if (
      !this.account.safeCreation &&
      this.#earlierPending &&
      this.#replacement?.kind !== 'newCalls'
    ) {
      errors.push({
        title: 'A transaction you sent earlier is still waiting to be confirmed.',
        code: EARLIER_PENDING_TRANSACTION_ERROR_CODE
      })
    }

    // Safe txn, signed, with a nonce it can't be executed with now: display an error.
    // Not for a speed up, which keeps the nonce of the pending transaction it replaces on
    // purpose. If that transaction gets processed first, the speed up is stopped instead
    if (
      !!this.account.safeCreation &&
      !this.accountOp.meta?.isSafeDeploy &&
      !this.isSpeedUpTransaction &&
      accountState &&
      this.accountOp.nonce !== null &&
      this.#accountOp.signed &&
      this.#accountOp.signed.length >= this.threshold
    ) {
      // The earlier pending transaction box explains it, and a refresh would not help.
      // Not while replacing that transaction, as this one goes through in its place
      if (this.#earlierPending && this.#replacement?.kind !== 'newCalls') {
        errors.push({
          title: 'A transaction you sent earlier is still waiting to be confirmed.',
          code: EARLIER_PENDING_TRANSACTION_ERROR_CODE
        })
      } else if (this.accountOp.nonce < accountState.nonce) {
        // A past nonce was already used by a confirmed transaction, so this one can never go through
        errors.push({
          title:
            'Another transaction from this account was already confirmed in its place, so this one can no longer go through. You can reject it.'
        })
      } else if (this.#isSafeNonceAhead(this.accountOp.nonce, accountState.nonce)) {
        // A future nonce: the earlier transactions may be either not sent yet or sent and
        // still waiting to be confirmed
        errors.push({
          title:
            'Earlier transactions need to go through first. Send them, or wait for the ones already sent to be confirmed.',
          action: 'refetch-account-state'
        })
      }
    }

    return errors
  }

  get readyToSign() {
    return (
      !!this.status &&
      (this.status?.type === SigningStatus.ReadyToSign ||
        this.status?.type === SigningStatus.UpdatesPaused ||
        this.status?.type === SigningStatus.Queued ||
        this.status?.type === SigningStatus.SafeQuickBroadcastBundler)
    )
  }

  calculateWarnings() {
    if (!this.isInitialized) return

    const warnings: Warning[] = []

    const state = this.#portfolio.getAccountPortfolioState(this.accountOp.accountAddr)
    const unknownTokenWarnings = getUnknownTokenWarning(state, this.accountOp.chainId)

    if (this.selectedOption) {
      const identifier = getFeeSpeedIdentifier(this.selectedOption, this.accountOp.accountAddr)
      const feeTokenHasPrice = this.feeSpeeds[identifier]?.every((speed) => !!speed.amountUsd)
      const feeTokenPriceUnavailableWarning = getFeeTokenPriceUnavailableWarning(
        !!this.hasSpeeds(identifier),
        !!feeTokenHasPrice,
        this.#featureFlags.isFeatureEnabled('tokenPrices')
      )

      // push the warning only if the txn is not sponsored
      if (!this.isSponsored && feeTokenPriceUnavailableWarning)
        warnings.push(feeTokenPriceUnavailableWarning)
    }

    if (unknownTokenWarnings) warnings.push(unknownTokenWarnings)
    // Shown as a banner (see `banners`), but it's also in the warnings so the user has to confirm
    // it before signing (see its `promptBefore`)
    if (this.#safeTxNotShownAsCallsWarning) warnings.push(this.#safeTxNotShownAsCallsWarning)

    const accountState =
      this.#accounts.accountStates[this.account.addr]?.[this.#network.chainId.toString()]
    if (this.account.creation && !accountState?.isV2 && WARNINGS.v1Acc)
      warnings.push(WARNINGS.v1Acc)

    const estimationWarnings = this.estimation.calculateWarnings(this.account)

    this.warnings = warnings.concat(estimationWarnings)

    this.emitUpdate()
  }

  #isNetworkPortfolioOutdated() {
    const lastSuccessfulUpdate = this.#portfolio.getAccountPortfolioState(
      this.accountOp.accountAddr
    )?.[this.accountOp.chainId.toString()]?.lastSuccessfulUpdate

    return !lastSuccessfulUpdate || Date.now() - lastSuccessfulUpdate > ACCOUNT_DATA_REFRESH_AGE
  }

  /**
   * Updates the estimation and the portfolio simulation
   * for the current accountOp
   */
  async #simulateAndEstimate() {
    // Trace call the only if it hasn't been done yet for these calls
    const shouldTraceCall = this.traceCallDiscoveryStatus === TraceCallDiscoveryStatus.NotStarted
    // no simulation / estimation if we're in a signing state
    if (!this.canUpdate()) return

    if (shouldTraceCall) this.traceCall()

    // The first estimate reads the fee tokens from the portfolio, so it waits for the simulation
    // to refresh an outdated one. The fee options stay loading instead of changing later.
    if (this.estimation.status === EstimationStatus.Initial && this.#isNetworkPortfolioOutdated()) {
      await this.#portfolio.simulateAccountOp(this.accountOp)
      await this.estimation.estimate(this.accountOp).catch((e) => e)
    } else {
      await Promise.all([
        this.#portfolio.simulateAccountOp(this.accountOp),
        this.estimation.estimate(this.accountOp).catch((e) => e)
      ])
    }

    // calculate the warnings after the portfolio is fetched
    this.calculateWarnings()

    const estimation = this.estimation.estimation

    // estimation.flags.hasNonceDiscrepancy is a signal from the estimation
    // that we should update the portfolio to get a correct simulation.
    // canUpdate() is checked again, as signing may have set the nonce while this awaited
    if (
      this.canUpdate() &&
      estimation &&
      estimation.ambireEstimation &&
      estimation.flags.hasNonceDiscrepancy
    ) {
      this.#updateNonce(BigInt(estimation.ambireEstimation.ambireAccountNonce))
      await this.#portfolio.simulateAccountOp(this.accountOp)
    }

    // if the portfolio detects a nonce discrepancy and the estimation is a Success,
    // refetch the account state, resimulate and put the correct nonce in accountOp
    const portfolioState = this.#portfolio.getAccountPortfolioState(this.accountOp.accountAddr)
    const pendingPortfolioState = portfolioState
      ? portfolioState[this.accountOp.chainId.toString()]
      : null
    if (
      this.estimation.status === EstimationStatus.Success &&
      pendingPortfolioState &&
      pendingPortfolioState.criticalError?.simulationErrorMsg &&
      pendingPortfolioState.criticalError?.simulationErrorMsg.indexOf('nonce did not increment') !==
        -1
    ) {
      await this.#accounts.updateAccountState(
        this.accountOp.accountAddr,
        'pending',
        [this.accountOp.chainId],
        { force: true }
      )
      const pendingAccountState =
        this.#accounts.accountStates[this.accountOp.accountAddr]?.[
          this.accountOp.chainId.toString()
        ]
      if (pendingAccountState && this.canUpdate()) this.#updateNonce(pendingAccountState.nonce)
      await this.#portfolio.simulateAccountOp(this.accountOp)
    }

    // if there's an estimation error, override the pending results
    if (this.estimation.status === EstimationStatus.Error) {
      await this.#portfolio.overrideSimulationResults(this.accountOp)
    }

    // Not awaited, so nothing waiting for the simulation and estimation waits for the sale check
    // too: most transactions bring in no risky token. The check emits an update when it finds one
    this.#checkIncomingTokenSales().catch((error) => {
      // Without a result there's nothing to warn about, e.g. on an RPC without `eth_simulateV1`
      this.emitError({
        level: 'silent',
        message: 'Error in signAccountOp.checkIncomingTokenSales',
        error: error instanceof Error ? error : new Error(String(error))
      })
    })
  }

  /**
   * Checks whether the tokens the transaction adds to the account can be sold, from the latest
   * portfolio simulation. It runs once for each set of calls and incoming tokens, as the result
   * doesn't change between the re-estimations, and in the background, after the simulation and
   * estimation are done. Throws when the check can't start (e.g. the latest block can't be read).
   * See `checkIncomingTokenSales`
   */
  async #checkIncomingTokenSales() {
    if (!this.canUpdate()) return

    const portfolioNetworkState = this.#portfolio.getAccountPortfolioState(
      this.accountOp.accountAddr
    )?.[this.accountOp.chainId.toString()]
    const tokens =
      portfolioNetworkState?.result && !portfolioNetworkState.criticalError
        ? getIncomingTokensToCheckSales(portfolioNetworkState.result.tokens, this.accountOp.chainId)
        : []
    const checkKey = getIncomingTokenSalesCheckKey(this.accountOp, tokens)
    if (checkKey === this.#incomingTokenSalesCheckKey) return

    this.#incomingTokenSalesCheckKey = checkKey
    // The risks found for other calls or tokens don't apply anymore
    if (this.incomingTokenSaleRisks.length) {
      this.incomingTokenSaleRisks = []
      this.emitUpdate()
    }
    if (!tokens.length) return

    const { risks, error } = await checkIncomingTokenSales({
      provider: this.provider,
      accountOp: this.accountOp,
      tokens
    })
    // Some tokens weren't checked, so they have nothing to warn about. The rest still count
    if (error)
      this.emitError({
        level: 'silent',
        message: 'Error in signAccountOp.checkIncomingTokenSales',
        error
      })
    // The calls or the incoming tokens changed while the check ran
    if (checkKey !== this.#incomingTokenSalesCheckKey) return

    this.incomingTokenSaleRisks = risks
    if (risks.length) this.emitUpdate()
  }

  /**
   * Either simulates+estimates or just estimates based on #shouldSimulate.
   * This is needed because in some cases (one click transfer/swap) we don't
   * need to simulate, just estimate.
   */
  async #simulateAndEstimateOrEstimate() {
    if (this.#stopRefetching || !this.estimation) return

    // the first 10 times, reestimate once every 30s; then, slow down
    // the time as the user might just have closed the popup of the extension
    // in a ready-to-estimate state, resulting in meaningless requests
    const waitTime =
      this.#reestimateCounter < REESTIMATES_BEFORE_SLOWING_DOWN
        ? ESTIMATE_UPDATE_INTERVAL
        : SLOWED_DOWN_REESTIMATE_STEP * this.#reestimateCounter

    // Update the timeout for the next run
    this.#simulateAndEstimateOrSimulateInterval.updateTimeout({ timeout: waitTime })

    await (this.#shouldSimulate
      ? this.#simulateAndEstimate()
      : this.estimation.estimate(this.accountOp))

    // Asking again cannot change the outcome, so there is nothing left to wait
    // for. Changing the calls or hitting retry starts the loop over.
    if (this.estimation.hasPermanentFailure()) {
      this.#stopIntervals()
      return
    }

    if (this.#reestimateCounter >= MAX_REESTIMATES) {
      this.#stopIntervals()
    }

    this.#reestimateCounter += 1
  }

  #resetCustomGas() {
    if (!this.#hasCustomGas) return

    this.customGasPrices = undefined
    this.customGasLimit = undefined
  }

  /**
   * Keeps the network gas prices fresh. It runs with custom gas prices too, as they never
   * replace the network ones, and `networkFeeSpeeds` needs current prices to compare with
   */
  #startGasPriceInterval() {
    this.#gasPriceInterval.start({
      // Refetch immediately if the gas prices are stale
      runImmediately:
        !this.gasPrice.updatedAt || Date.now() - this.gasPrice.updatedAt > GAS_PRICE_UPDATE_INTERVAL
    })
  }

  /**
   * Refetches the gas price immediately and silently
   * (no errors emitted in case of failure). Also
   * restarts the gas price interval afterward.
   *
   * We can't simply restart the interval with runImmediately
   * because the interval is calling fetch() with a 'major' parameter
   */
  async #silentGasPriceUpdate() {
    this.#gasPriceInterval.stop()
    await this.gasPrice.fetch()
    this.#gasPriceInterval.restart()
  }

  #requestGasFeeChangedConfirmation() {
    if (this.selectedOption && this.selectedFeeSpeed) {
      const identifier = getFeeSpeedIdentifier(this.selectedOption, this.accountOp.accountAddr)
      const selectedFee = this.feeSpeeds[identifier]?.find(
        (fee) => fee.type === this.selectedFeeSpeed
      )

      this.previousFee = selectedFee ? { ...selectedFee } : null
    } else {
      this.previousFee = null
    }

    this.gasFeeChangedConfirmationRequired = true
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async retry(method: 'simulate' | 'estimate') {
    this.bundlerSwitcher.cleanUp()
    // Resuming instead of only restarting the interval, because refetching may
    // have been stopped by the give-up counter. A restart alone would be undone
    // by the interval's own #stopRefetching check on its first run.
    this.#resumeIntervals({ haveCallsChanged: true })
  }

  async enableErc4337AndReestimate() {
    await this.#featureFlags.setFeatureFlag('erc4337', true)
    this.#rebuildBaseAccount()
    this.#clearFeeSelection()
    this.bundlerSwitcher.cleanUp()
    this.gasPrice.areGasPricesUsedFromBundlerEstimation = false

    try {
      await this.estimation.estimate(this.accountOp)
      this.update({ hasNewEstimation: true })
    } catch {
      // @justInCase basically, this is a re-estimate with proper errro handling
      // if it blows up for some reason, it should also blow up in
      // its proper places. No need to propagate the error here
    }
  }

  update({
    gasPrices,
    rpcGasPrices,
    customGasPrices,
    customGasLimit,
    shouldResetCustomGas,
    feeToken,
    pendingFeeTokenPreference,
    paidBy,
    speed,
    shouldPersistSpeed,
    signingKeyAddr,
    signingKeyType,
    signedTransactionsCount,
    hasNewEstimation,
    paidByKeyType,
    accountOpData
  }: SignAccountOpUpdateProps) {
    try {
      const isSpeedUpTransaction = this.isSpeedUpTransaction

      // This must be at the top, otherwise it won't be updated because
      // most updates are frozen during the signing process
      if (typeof signedTransactionsCount !== 'undefined') {
        this.signedTransactionsCount = signedTransactionsCount
        // If we add other exclusions we should figure out a way to emitUpdate only once
        this.emitUpdate()
        return
      }

      // once the user commits to the things he sees on his screen,
      // we need to be sure nothing changes afterwards.
      // For example, signing can be slow if it's done by a hardware wallet.
      // The estimation gets refreshed on the other hand each 12 seconds (6 on optimism)
      // If we allow the estimation to affect the controller state during sign,
      // there could be discrepancy between what the user has agreed upon and what
      // we broadcast in the end
      if (this.status?.type && noStateUpdateStatuses.indexOf(this.status?.type) !== -1) {
        return
      }

      // Paying any other way would send a second transaction next to the pending one, so the
      // pending one blocks this op again. Checked once the fee options are known, and not only
      // after a successful estimation, as the options are kept while the estimation reloads
      if (
        this.#replacement?.kind === 'newCalls' &&
        this.estimation.availableFeeOptions.length > 0 &&
        this.#replacement.isReplacedFeeOptionMissing(this.estimation.availableFeeOptions)
      ) {
        this.#leaveReplaceMode()
        // The payer is gone, so a new default one is picked
        this.#paidBy = null
        this.feeTokenResult = null
        this.selectedOption = undefined
      }

      // Before the fee speeds are calculated below, so they use the network gas prices again
      const hasResetCustomGas = !!shouldResetCustomGas
      if (hasResetCustomGas) this.#resetCustomGas()

      if (this.estimation.status === EstimationStatus.Success) {
        // Start the gas price interval in case it was stopped earlier
        this.#startGasPriceInterval()

        const estimation = this.estimation.estimation as FullEstimationSummary
        if (estimation.ambireEstimation && !isSpeedUpTransaction) {
          this.#updateNonce(BigInt(estimation.ambireEstimation.ambireAccountNonce))
        }
      } else if (this.estimation.status === EstimationStatus.Error) {
        // No need to update gasPrices if the estimation failed
        this.#gasPriceInterval.stop()
      }
      // if there's a bundler estimation and the gasPrice for it has resolved, update the UI
      if (this.estimation.estimation) {
        if (this.estimation.estimation.bundlerGasPrices) {
          // by transforming and setting the bundler gas prices as this.gasPrices, we accomplish two things:
          // 1. we no longer need to wait for the gasPrice controller to complete in order to refresh the UI
          // 2. we make sure we give priority to the bundler prices as they are generally better
          this.gasPrices = this.estimation.estimation.bundlerGasPrices
          this.gasPrice.areGasPricesUsedFromBundlerEstimation = true
          // and we're stopping the gas price interval as
          // we will use the bundler gas prices, unless the account
          // also needs the RPC gas prices for its non-bundler broadcasts
          if (
            this.baseAccount.getGasPriceFetchStrategy(
              this.#featureFlags.isFeatureEnabled('erc4337')
            ) === 'rpcWithBundlerFallback'
          ) {
            this.#startGasPriceInterval()
          } else {
            this.#gasPriceInterval.stop()
          }
        } else {
          // if there's an estimate, but no bundlerGasPrices, resume the gas price
          // controller refetch as there's no other way to fetch gas prices
          this.#startGasPriceInterval()
          this.gasPrice.areGasPricesUsedFromBundlerEstimation = false
        }
      }

      // A speed up keeps the pending transaction as it is
      if (accountOpData && this.#isNewCancel) {
        // A cancel is new, so it takes the signatures other Safe owners add to it (see
        // RequestsController). Nothing else changes: its empty calls take the place of every
        // pending transaction, so removing one would let that transaction go through
        this.#addSafeCancelSignatures(accountOpData)
      } else if (accountOpData && !isSpeedUpTransaction) {
        const { calls, signature, ...rest } = accountOpData

        if (signature) this.#mergeSafeSignatures(signature)

        // update all properties except calls
        // calls are handled separately below
        this.#updateAccountOp(rest)

        if (Array.isArray(calls)) {
          // we should update if the arrays are with diff length
          let shouldUpdate = this.accountOp.calls.length !== calls.length

          if (!shouldUpdate) {
            // if they are with the same length, check if some of
            // their properties differ. If they do, we should update
            this.accountOp.calls.forEach((call, i) => {
              const newCall = calls[i]!
              if (
                call.to !== newCall?.to ||
                call.data !== newCall?.data ||
                call.value !== newCall?.value ||
                call.id !== newCall?.id
              )
                shouldUpdate = true
            })
          }

          // update only if there are differences in the calls array
          // we do this to prevent double estimation problems
          if (shouldUpdate) {
            const hasNewCalls = this.accountOp.calls.length < calls.length
            this.#updateAccountOp({ calls })
            this.humanize()

            if (hasNewCalls) {
              this.learnTokens()
              // Reset the discovery status when the calls change to allow
              // for rediscovery
              this.setDiscoveryStatus(TraceCallDiscoveryStatus.NotStarted)
            }
            this.#resumeIntervals({ haveCallsChanged: true })
          }
        }
      }

      if (customGasPrices) {
        this.customGasPrices = customGasPrices
      }

      if (gasPrices) {
        this.gasPrices = gasPrices
      }

      if (rpcGasPrices) {
        this.rpcGasPrices = rpcGasPrices
      }

      if (typeof customGasLimit !== 'undefined') {
        this.customGasLimit = customGasLimit
      }

      if (typeof pendingFeeTokenPreference !== 'undefined') {
        this.pendingFeeTokenPreference = pendingFeeTokenPreference
          ? this.#getFeeTokenPreference(pendingFeeTokenPreference)
          : null
      }

      // A replacement is paid the way the pending transaction was, see #selectReplacedFeeOption
      if (feeToken && paidBy && !this.#replacement) {
        this.#paidBy = paidBy
        this.feeTokenResult = feeToken
        if (
          this.pendingFeeTokenPreference &&
          !this.#doesFeeTokenPreferenceMatchToken(this.pendingFeeTokenPreference, feeToken)
        ) {
          this.pendingFeeTokenPreference = null
        }

        if (this.accountOp.gasFeePayment && this.accountOp.gasFeePayment.paidBy !== paidBy) {
          // Reset paidByKeyType if the payer has changed
          // A default value will be set in #setGasFeePayment
          this.accountOp.gasFeePayment.paidByKeyType = null
        }
      }

      if (speed && this.isInitialized) {
        this.selectedFeeSpeed = speed
        // Only an explicitly picked speed becomes the default for the network.
        // Speeds set while switching the fee token are a fallback, not a choice
        if (shouldPersistSpeed) {
          void this.#signAccountOpPreference.setFeeSpeedPreference({
            ...this.#signAccountOpPreference.feeSpeedPreference,
            [this.accountOp.chainId.toString()]: speed
          })
        }
      }

      // A speed up reuses the signatures of the pending transaction, so its signer can't change.
      // A cancel is signed again, so any of the account's keys (e.g. another Safe owner) can sign
      if (signingKeyAddr && signingKeyType && this.isInitialized && this.canChangeSigningKey) {
        this.#updateAccountOp({ signingKeyAddr, signingKeyType })

        // If the fee is paid by the signer, then we should set the fee payer
        // key type to the signing key type (so the user doesn't have to select
        // the same key type twice)
        if (this.accountOp.gasFeePayment?.paidBy === signingKeyAddr) {
          this.accountOp.gasFeePayment.paidByKeyType = signingKeyType
        }
      }

      // Set defaults, if some of the optional params are omitted
      this.#setDefaults()
      // After the defaults, so the default fee option gets replaced with the pending transaction's
      this.#selectReplacedFeeOption()
      // A fee option the user picks in this update is kept as it is
      if (!feeToken || !paidBy) this.#replaceUnusableFeeOption()

      if (
        this.estimation.status === EstimationStatus.Success &&
        this.#paidBy &&
        this.feeTokenResult
      ) {
        const selectedOption = this.#findFeeOption(this.#paidBy, this.feeTokenResult)
        // <Bobby>: trigger setting the real default speed just before
        // setting the first selectedOption. This way we know all the
        // necessary information like available amount for the selected
        // option so we could calculate the fee speed if he doesn't have
        // enough for fast but has enough for slow/medium
        if (selectedOption) this.#setDefaultFeeSpeed(selectedOption)
        this.selectedOption = selectedOption
      }

      if (
        this.estimation.estimation &&
        this.estimation.estimation.bundlerEstimation &&
        this.estimation.estimation.bundlerEstimation.paymaster
      ) {
        this.isSponsored = this.estimation.estimation.bundlerEstimation.paymaster.isSponsored()
        this.sponsor =
          this.estimation.estimation.bundlerEstimation.paymaster.getEstimationData()?.sponsor
      }

      // calculate the fee speeds if either there are no feeSpeeds
      // or any of properties for update is requested
      if (
        !Object.keys(this.feeSpeeds).length ||
        Array.isArray(accountOpData?.calls) ||
        gasPrices ||
        rpcGasPrices ||
        customGasPrices ||
        hasResetCustomGas ||
        typeof customGasLimit !== 'undefined' ||
        this.#paidBy ||
        this.feeTokenResult ||
        hasNewEstimation
      ) {
        this.#updateFeeSpeeds()
      }

      // Here, we expect to have most of the fields set, so we can safely set GasFeePayment
      this.#setGasFeePayment(paidByKeyType)
      // The fee payer decides which nonces the op takes
      this.#updateEarlierPendingAccountOp()
      // It estimates again by itself, which also takes care of the status and the warnings
      if (this.#leaveReplaceModeIfStale()) return
      this.updateStatus()
      this.calculateWarnings()
    } catch (e: any) {
      this.emitError({
        message: 'Error updating the SignAccountOpController',
        error: e,
        level: 'silent'
      })
    }
  }

  updateStatus(forceStatusChange?: SigningStatus, replacementFeeLow = false) {
    // final, the speed up can't go through anymore. Checked before the forced change too, as
    // a failed broadcast forces ReadyToSign, which would bring back a speed up that was stopped
    if (this.status?.type === SigningStatus.SpeedUpNotNeeded) return

    // use this to go back to ReadyToSign when a broadcasting error is emitted
    if (forceStatusChange) {
      this.status = { type: forceStatusChange }
      this.emitUpdate()
      this.#checkReplacementStillNeeded()
      return
    }

    // no status updates on these two
    const isInTheMiddleOfSigning =
      this.status?.type === SigningStatus.InProgress ||
      this.status?.type === SigningStatus.WaitingForPaymaster
    const isDone = this.status?.type === SigningStatus.Done

    if (isInTheMiddleOfSigning || isDone) return

    // Set to EstimationError if not retrying
    if (this.estimation.error && !this.estimation.isRetryingFailure()) {
      this.status = { type: SigningStatus.EstimationError }
      this.emitUpdate()
      return
    }

    if (this.errors.length) {
      this.status = { type: SigningStatus.UnableToSign }
      this.emitUpdate()
      return
    }

    // change the status to SigningStatus.Queued if there are no
    // available signers to sign. Only for a Safe that collects signatures (see the constructor)
    if (
      this.account.safeCreation &&
      !this.#isSignedSafeSpeedUp &&
      this.#accountOp.signature &&
      this.#accountOp.txnId
    ) {
      this.#accountOp.signed = getAlreadySignedOwners(
        this.#accountOp.signature,
        this.#accountOp.txnId,
        this.#accountOp.safeTx
      )
      const notSigned = getImportedSignersThatHaveNotSigned(this.#accountOp.signed, [
        ...this.accountKeyStoreKeys.map((k) => k.addr),
        ...this.#safeSmartAccountOwnersToApprove
      ])
      if (this.#accountOp.signed.length < this.threshold && !notSigned.length) {
        this.status = { type: SigningStatus.Queued }
        this.emitUpdate()
        return
      }
    }

    if (
      this.isInitialized &&
      (this.accountOp.meta?.isSafeDeploy ||
        this.#canSafeProceedWithoutSigningKey ||
        (this.accountOp.signingKeyAddr && this.accountOp.signingKeyType)) &&
      (this.accountOp.gasFeePayment || this.isCollectingSafeSignatureOnly)
    ) {
      this.status = { type: SigningStatus.ReadyToSign }

      // do not reset this once triggered
      if (replacementFeeLow) this.replacementFeeLow = replacementFeeLow
      this.emitUpdate()
      this.#checkReplacementStillNeeded()
      return
    }

    // reset the status if a valid state was not found
    this.status = null
    this.emitUpdate()
  }

  destroy() {
    super.destroy()
    this.#isDestroyed = true
    this.#destroySafeOwnerApproval()
    this.#safeOwnerApprovalWaits.forEach((approvalWait) => approvalWait.stop())
    // Stop intervals
    this.#simulateAndEstimateOrSimulateInterval.stop()
    this.#gasPriceInterval.stop()
    this.#stopRefetching = true
    this.stopHumanization()
    this.#clearSelectorLoading()
    // Destroy sub-controllers
    this.estimation.destroy()
    this.gasPrice.destroy()
    this.#onDappsUpdateUnsubscribe?.()
    this.#onDappsUpdateUnsubscribe = undefined
    this.#replacement?.destroy()
    this.#onActivityUpdateUnsubscribe?.()
    this.#onActivityUpdateUnsubscribe = undefined
    this.#onKeystoreUpdateUnsubscribe?.()
    this.#onKeystoreUpdateUnsubscribe = undefined
    // Other cleanup
    this.#hwCleanup()
    this.gasPrices = undefined
    this.rpcGasPrices = undefined
    this.customGasPrices = undefined
    this.gasFeeChangedConfirmationRequired = false
    this.previousFee = null
    this.selectedFeeSpeed = FeeSpeed.Medium
    this.#paidBy = null
    this.feeTokenResult = null
    this.pendingFeeTokenPreference = null
    this.status = null
    this.signedTransactionsCount = null
    this.isWaitingForPreviousTxn = false
    this.hardwareWalletSigningRequest = null
  }

  #getDappVerificationBanner(): SignAccountOpBanner | null {
    const dappUrls = this.accountOp.calls
      .map((call) => call.dapp?.url?.toLowerCase())
      .filter((url): url is string => !!url)

    if (!dappUrls.length) return null

    // Pass the session ID so getDappVerificationBanner can check the session's frame context
    // for danger (e.g. a phishing page hosting the dApp in an iframe).
    const sessionId = this.accountOp.dappSessionId

    const dappVerificationBanner = this.#dapps.getDappVerificationBanner(dappUrls, { sessionId })
    if (!dappVerificationBanner) return null

    const containsPermit2 = this.accountOp.calls.some((call) => {
      if (!call.to || !call.data) return false
      return isPermit2Interaction({ to: call.to, data: call.data })
    })

    // Show the "not in catalog" banner only for Permit2 interactions to reduce noise on lower-risk actions.
    if (
      !containsPermit2 &&
      dappVerificationBanner.id === DAPP_VERIFICATION_BANNER_IDS.NOT_IN_CATALOG
    ) {
      return null
    }

    return dappVerificationBanner
  }

  /**
   * Makes the signAccountOp controller inactive:
   * - Stops all refetching (estimation, gas price)
   * - Unregisters from the controller registry, which in turn stops all emit updates
   * to the UI
   * This is done so there is always only one signAccountOp controller active at a time,
   * and only one controller in the registry (so the UI listens to the active one only).
   */
  pause() {
    this.#stopIntervals()
    this.unregisterFromRegistry()
    this.safeOwnerApproval?.pause()
  }

  #stopIntervals() {
    this.#stopRefetching = true
    // GasPrice may be destroyed at this point if the request was rejected
    this.#gasPriceInterval.stop()
    this.#simulateAndEstimateOrSimulateInterval.stop()
  }

  /**
   * Resumes the intervals of the signAccountOp controller, which may be paused
   * due to user inactivity or the controller being paused altogether.
   *
   * Also used to restart the intervals when the calls have changed.
   * That is because they may be stopped (after inactivity).
   */
  #resumeIntervals(opts?: { haveCallsChanged?: boolean }) {
    // Nothing is left to estimate once the transaction being sped up was processed
    if (this.status?.type === SigningStatus.SpeedUpNotNeeded) return

    const { haveCallsChanged = false } = opts || {}

    // we want to restart the interval if signAccountOp is for a Safe.
    // the reason for this: there could be multiple Safe txns with
    // the same nonce waiting to be broadcast. The may want to check each
    // out in quick succession. If he does 1 -> 2 -> 1, calls would not
    // have changed on 1, but the simulation from 2 will persist as sadly,
    // the simulation is account based, not accountOp based
    const isSafe = !!this.account.safeCreation
    // Same for any account, once another op on this network was simulated meanwhile, e.g. a
    // speed up or a cancel of the earlier pending transaction, signed in its own request
    const simulatedAccountOps = this.#portfolio.getAccountPortfolioState(
      this.accountOp.accountAddr
    )?.[this.accountOp.chainId.toString()]?.accountOps
    const isAnotherOpSimulated =
      this.#shouldSimulate && !simulatedAccountOps?.some(({ id }) => id === this.accountOp.id)

    this.#stopRefetching = false
    this.#reestimateCounter = 0

    this.#gasPriceInterval.start({
      runImmediately:
        !this.gasPrice.updatedAt || Date.now() - this.gasPrice.updatedAt > GAS_PRICE_UPDATE_INTERVAL
    })

    if (haveCallsChanged || isSafe || isAnotherOpSimulated) {
      // The simulateAndEstimateOrSimulateInterval must be restarted if the calls have changed
      // as that forces an immediate reestimation. start() does nothing
      // if the interval is already running.
      this.#simulateAndEstimateOrSimulateInterval.restart({
        runImmediately: true,
        // This must be true. Otherwise a pending estimation
        // will prevent a new estimation from being made
        // which is a must since the calls have changed
        allowOverlap: true
      })
    } else {
      this.#simulateAndEstimateOrSimulateInterval.start({
        runImmediately:
          !this.estimation.estimation?.updatedAt ||
          Date.now() - this.estimation.estimation!.updatedAt > ESTIMATE_UPDATE_INTERVAL
      })
    }
  }

  /**
   * Resumes updates and intervals for the signAccountOp controller.
   *
   * Also registers the controller in the controller registry.
   */
  resume() {
    // controllers nested in another one (e.g. safeOwnerApproval) reach the UI through it
    if (this.#isRegistrable) this.registerInRegistry()
    this.#resumeIntervals()
    // a signed approval (e.g. one already sent) has nothing left to estimate. Not checked by
    // its broadcastStatus, as it goes back to INITIAL right after a successful broadcast
    if (this.safeOwnerApproval && this.safeOwnerApproval.status?.type !== SigningStatus.Done)
      this.safeOwnerApproval.resume()

    this.emitUpdate()
  }

  resetStatus() {
    // Final, the speed up can't go through anymore no matter what is reset
    if (this.status?.type === SigningStatus.SpeedUpNotNeeded) return

    this.status = null
    this.emitUpdate()
  }

  #sortFeeOptions(a: FeePaymentOption, b: FeePaymentOption) {
    const aId = getFeeSpeedIdentifier(a, this.accountOp.accountAddr)
    const aSlow = this.feeSpeeds[aId]?.find((speed) => speed.type === 'slow')
    if (!aSlow) return 1
    const aCanCoverFee = canFeeOptionCoverAmount(a, this.accountOp, aSlow.amount)

    const bId = getFeeSpeedIdentifier(b, this.accountOp.accountAddr)
    const bSlow = this.feeSpeeds[bId]?.find((speed) => speed.type === 'slow')
    if (!bSlow) return -1
    const bCanCoverFee = canFeeOptionCoverAmount(b, this.accountOp, bSlow.amount)

    if (aCanCoverFee && !bCanCoverFee) return -1
    if (!aCanCoverFee && bCanCoverFee) return 1

    // native first
    if (this.#isNativeFeeOption(a) && !this.#isNativeFeeOption(b)) return -1
    if (!this.#isNativeFeeOption(a) && this.#isNativeFeeOption(b)) return 1

    // gas tank second
    if (a.token.flags.onGasTank && !b.token.flags.onGasTank) return -1
    if (!a.token.flags.onGasTank && b.token.flags.onGasTank) return 1

    if (!a || !b) return 0

    const aPrice = a.token?.priceIn?.[0]?.price
    const bPrice = b.token?.priceIn?.[0]?.price
    if (aPrice && !bPrice) return -1
    if (!aPrice && bPrice) return 1

    return 0
  }

  #getIsFeeOptionDisabled(feeOption: FeePaymentOption): boolean {
    const id = getFeeSpeedIdentifier(feeOption, this.accountOp.accountAddr)
    const speeds = this.feeSpeeds[id] ?? []

    const coversSlow = speeds.some(
      (speed: SpeedCalc) =>
        speed.type === FeeSpeed.Slow &&
        canFeeOptionCoverAmount(feeOption, this.accountOp, speed.amount)
    )

    if (!coversSlow) return true

    const isExternal = this.accountKeyStoreKeys.some(
      (keyStoreKey) => keyStoreKey.addr === feeOption.paidBy && keyStoreKey.isExternallyStored
    )

    const canNotBecomeSmarter = !canBecomeSmarter(this.account, this.accountKeyStoreKeys)

    if (isExternal && canNotBecomeSmarter && feeOption.token.address !== ZERO_ADDRESS) return true

    // Custom gas prices can be set only for the native token, so the others are shown as unavailable
    if (this.hasCustomGasPrices && feeOption.token.address !== ZERO_ADDRESS) return true

    // disable native for safe accounts as it should be visible but not enabled
    if (
      this.account.safeCreation &&
      feeOption.paidBy === this.account.addr &&
      isNative(feeOption.token)
    ) {
      return true
    }

    return false
  }

  #shouldSuppressTransferFeeSelectionError(feeOption?: FeePaymentOption): boolean {
    if (
      this.#type !== 'one-click-transfer' ||
      !feeOption ||
      !isTransferredTokenFeeOption(feeOption, this.accountOp)
    )
      return false

    const feeAmount = this.accountOp.gasFeePayment?.amount
    if (!feeAmount) return true

    return canFeeOptionCoverAmount(feeOption, this.accountOp, feeAmount)
  }

  /**
   * Obtain the native token ratio in relation to a fee token.
   *
   * By knowing the USD value of the tokens in the portfolio,
   * we can calculate the ratio between a native token and a fee token.
   *
   * For example, 1 ETH = 8 BNB (ratio: 8).
   *
   * We require the ratio to be in a BigInt format since all the application values,
   * such as amount, gasLimit, etc., are also represented as BigInt numbers.
   */
  #getNativeToFeeTokenRatio(feeToken: TokenResult): bigint | null {
    const native = this.#portfolio
      .getAccountPortfolioState(this.accountOp.accountAddr)
      [
        this.accountOp.chainId.toString()
      ]?.result?.tokens.find((token) => token.address === ZeroAddress)
    if (!native) return null

    // In case the fee token is the native token we don't want to depend to priceIn, as it might not be available.
    if (native.address === feeToken.address && native.chainId === feeToken.chainId)
      return BigInt(1 * 1e18)

    const isUsd = (price: Price) => price.baseCurrency === 'usd'

    const nativePrice = native.priceIn.find(isUsd)?.price
    const feeTokenPrice = feeToken.priceIn.find(isUsd)?.price

    if (!nativePrice || !feeTokenPrice) return null

    const ratio = nativePrice / feeTokenPrice

    // Here we multiply it by 1e18, in order to keep the decimal precision.
    // Otherwise, passing the ratio to the BigInt constructor, we will lose the numbers after the decimal point.
    // Later, once we need to normalize this ratio, we should not forget to divide it by 1e18.
    const ratio1e18 = ratio * 1e18
    const toBigInt = ratio1e18 % 1 === 0 ? ratio1e18 : ratio1e18.toFixed(0)
    return BigInt(toBigInt)
  }

  private async traceCall() {
    if (this.traceCallDiscoveryStatus !== TraceCallDiscoveryStatus.NotStarted) {
      console.warn('Trace call already in progress')
      return
    }

    // clear the timeout on each new invoke
    if (this.traceCallTimeoutId) clearTimeout(this.traceCallTimeoutId)

    // Here, we also check the status because, in the case of re-estimation,
    // `traceCallDiscoveryStatus` is already set, and we don’t want to reset it to "InProgress".
    // This prevents the BalanceDecrease banner from flickering.
    if (this.traceCallDiscoveryStatus === TraceCallDiscoveryStatus.NotStarted)
      this.setDiscoveryStatus(TraceCallDiscoveryStatus.InProgress)

    const timeoutId = setTimeout(() => {
      // Prevent race conditions between multiple `traceCall` invocations
      if (
        this.traceCallDiscoveryStatus !== TraceCallDiscoveryStatus.InProgress ||
        this.traceCallTimeoutId !== timeoutId
      )
        return
    }, 2000)

    this.traceCallTimeoutId = timeoutId

    try {
      const discoveredAssets = await discoverTxnTokens({
        account: this.account,
        accountOp: this.accountOp,
        accountState:
          this.#accounts.accountStates[this.account.addr]?.[this.#network.chainId.toString()],
        baseAccount: this.baseAccount,
        network: this.#network,
        isCurrent: () => this.traceCallTimeoutId === timeoutId
      })
      if (!discoveredAssets) return

      const learnedNewTokens = this.#portfolio.addTokensToBeLearned(
        discoveredAssets.tokens,
        this.#network.chainId
      )
      const learnedNewNfts = this.#portfolio.addErc721sToBeLearned(
        discoveredAssets.nfts,
        this.account.addr,
        this.#network.chainId
      )

      if (
        this.canUpdate() &&
        (learnedNewTokens || learnedNewNfts) &&
        this.#onUpdateAfterTraceCallSuccess
      ) {
        await this.#onUpdateAfterTraceCallSuccess()
      }
      this.setDiscoveryStatus(TraceCallDiscoveryStatus.Done)
    } catch (e: any) {
      this.setDiscoveryStatus(TraceCallDiscoveryStatus.Failed)

      this.emitError({
        level: 'silent',
        message: 'Error in signAccountOp.traceCall',
        error: e
      })
    }

    this.traceCallTimeoutId = null
    clearTimeout(timeoutId)
  }

  #addExtra(gasInWei: bigint, percentageIncrease: bigint): Hex {
    const percent = 100n / percentageIncrease
    return toBeHex(gasInWei + gasInWei / percent) as Hex
  }

  /**
   * What is a good UX?
   * In the 4337 broadcast model, fee speeds don't make sense. That is
   * because it doesn't matter if you choose slow or fast, if the bundler
   * accepts the userOp, he is obliged to broadcast it as soon as possible.
   * Also, some bundlers return a single value for gas prices, meaning all
   * speed options should have the same cost
   *
   * But Ethereum UX doesn't work liket this.
   * Users expect to see a broadcast speed in the wallet itself and if
   * it's not present, they will find it strange.
   *
   * The soluiton here is to create the illusion of speeds in the 4337
   * broadcast model by increasing them only for the user payment but
   * using the original, bundler provided ones for broadcast.
   * That way we get a better bundler userOp acceptance rate and a
   * normal, intuitive UX
   */
  #getIncreasedPrices(gasPrices: GasSpeeds | undefined, areCustom: boolean): GasSpeeds | null {
    if (!gasPrices) return null

    // no increase if the user has set them
    if (areCustom) return gasPrices

    // no increase if there's no bundlerEstimation as this means
    // we're not using erc-4337 for broadcast
    if (!this.estimation.estimation?.bundlerEstimation) return gasPrices

    return {
      slow: {
        maxFeePerGas: gasPrices.slow.maxFeePerGas,
        maxPriorityFeePerGas: gasPrices.slow.maxPriorityFeePerGas
      },
      medium: {
        maxFeePerGas: this.#addExtra(BigInt(gasPrices.medium.maxFeePerGas), 5n),
        maxPriorityFeePerGas: this.#addExtra(BigInt(gasPrices.medium.maxPriorityFeePerGas), 5n)
      },
      fast: {
        maxFeePerGas: this.#addExtra(BigInt(gasPrices.fast.maxFeePerGas), 7n),
        maxPriorityFeePerGas: this.#addExtra(BigInt(gasPrices.fast.maxPriorityFeePerGas), 7n)
      },
      ape: {
        maxFeePerGas: this.#addExtra(BigInt(gasPrices.ape.maxFeePerGas), 10n),
        maxPriorityFeePerGas: this.#addExtra(BigInt(gasPrices.ape.maxPriorityFeePerGas), 10n)
      }
    }
  }

  /**
   * Whether the broadcast option should use the RPC gas prices instead of the
   * bundler ones. Applicable only with the `rpcWithBundlerFallback` strategy
   * (see BaseAccount.getGasPriceFetchStrategy). If the RPC gas prices are not
   * fetched yet, gasPrices are used as a fallback
   */
  #shouldUseRpcGasPrices(
    broadcastOption: string,
    hasCustomGasPrices: boolean = this.hasCustomGasPrices
  ): boolean {
    if (hasCustomGasPrices || !this.rpcGasPrices) return false
    if (
      this.baseAccount.getGasPriceFetchStrategy(this.#featureFlags.isFeatureEnabled('erc4337')) !==
      'rpcWithBundlerFallback'
    )
      return false

    return this.baseAccount.shouldUseRpcGasPrices(broadcastOption)
  }

  get #feeSpeedsLoading() {
    return !this.isInitialized || !this.gasPrices
  }

  #setDefaultFeeSpeed(feePaymentOption: FeePaymentOption) {
    // don't update if an option is already set
    if (this.selectedOption) return

    const identifier = getFeeSpeedIdentifier(feePaymentOption, this.account.addr)
    const speeds = this.feeSpeeds[identifier]
    if (!speeds) return

    const preferredSpeed =
      this.#signAccountOpPreference.feeSpeedPreference[this.accountOp.chainId.toString()]
    if (
      preferredSpeed &&
      speeds.find(({ type, disabled }) => type === preferredSpeed && !disabled)
    ) {
      this.selectedFeeSpeed = preferredSpeed
      return
    }

    // set medium if available
    if (speeds.find(({ type, disabled }) => type === FeeSpeed.Medium && !disabled)) {
      this.selectedFeeSpeed = FeeSpeed.Medium
      return
    }

    // set at least slow
    const fastestEnabledSpeed = [...speeds].reverse().find(({ disabled }) => !disabled)
    this.selectedFeeSpeed = fastestEnabledSpeed?.type || FeeSpeed.Slow
  }

  #updateFeeSpeeds() {
    if (this.estimation.status !== EstimationStatus.Success || !this.gasPrices) return

    this.networkFeeSpeeds = this.#calculateFeeSpeeds(this.gasPrices, {
      areCustomGasPrices: false
    })
    this.#customFeeSpeeds = this.#hasCustomGas
      ? this.#calculateFeeSpeeds(this.customGasPrices ?? this.gasPrices, {
          areCustomGasPrices: this.hasCustomGasPrices,
          customGasLimit: this.customGasLimit
        })
      : {}
  }

  #calculateFeeSpeeds(
    gasPricesToUse: GasSpeeds,
    { areCustomGasPrices, customGasLimit }: { areCustomGasPrices: boolean; customGasLimit?: bigint }
  ): { [identifier: string]: SpeedCalc[] } {
    const estimation = this.estimation.estimation as FullEstimationSummary
    const feeSpeeds: { [identifier: string]: SpeedCalc[] } = {}

    this.estimation.availableFeeOptions.forEach((option) => {
      // if a calculation has been made, do not make it again
      // EOA pays for SA is the most common case for this scenario
      const identifier = getFeeSpeedIdentifier(option, this.accountOp.accountAddr)
      if (feeSpeeds[identifier]?.length) {
        return
      }

      // each available fee option should declare its estimation method
      const broadcastOption = this.baseAccount.getBroadcastOption(option, {
        op: this.accountOp,
        isSponsored: this.isSponsored
      })

      const nativeRatio = this.#getNativeToFeeTokenRatio(option.token)
      const shouldUseRpcGasPrices = this.#shouldUseRpcGasPrices(broadcastOption, areCustomGasPrices)
      const gasPrices = this.#applyReplacementMinFees(
        shouldUseRpcGasPrices ? this.rpcGasPrices : gasPricesToUse
      )
      // the RPC gas prices are used only for broadcasts outside erc-4337,
      // so they should not be increased
      const increasedGasPrices = shouldUseRpcGasPrices
        ? gasPrices
        : this.#getIncreasedPrices(gasPrices, areCustomGasPrices)
      if (!nativeRatio || !gasPrices || !increasedGasPrices) {
        feeSpeeds[identifier] = []
        return
      }

      // get the gas used for each payment option
      const gasUsed = this.baseAccount.getGasUsed(estimation, {
        feeToken: option.token,
        op: this.accountOp
      })

      const speeds = ['slow', 'medium', 'fast', 'ape']
      for (let i = 0; i < speeds.length; i++) {
        // we have two prices:
        // receivedPrices, from old lib/bundler
        // and increasedPrices, which we use for the fee only on bundler
        // broadcasts. On broadcasts by an EOA, increasedPrices are also
        // signed in the txn, so the fee amount uses them as well
        const speed = speeds[i] as FeeSpeed
        const receivedPrices = gasPrices[speed]
        const increasedPrices = increasedGasPrices[speed]

        let amount
        let simulatedGasLimit: bigint
        let gasPrice
        let maxPriorityFeePerGas
        let amountGasPrice: bigint
        let usesPaymaster = false

        if (broadcastOption === BROADCAST_OPTIONS.byBundler) {
          if (!estimation.bundlerEstimation) return

          usesPaymaster = !!estimation.bundlerEstimation?.paymaster.isUsable()
          // no gas overhead for bundler broadcast
          simulatedGasLimit =
            BigInt(gasUsed) +
            BigInt(estimation.bundlerEstimation.preVerificationGas) +
            BigInt(option.gasUsed)
          amountGasPrice = BigInt(increasedPrices.maxFeePerGas)
          gasPrice = BigInt(receivedPrices.maxFeePerGas)
          maxPriorityFeePerGas = BigInt(receivedPrices.maxPriorityFeePerGas)
        } else if (
          // EOA OR 7702: pays with native by itself
          broadcastOption === BROADCAST_OPTIONS.bySelf ||
          broadcastOption === BROADCAST_OPTIONS.bySelf7702
        ) {
          simulatedGasLimit = getGasLimitWithOverheadForSelfEOA(gasUsed, this.accountOp.calls)
          gasPrice = BigInt(increasedPrices.maxFeePerGas)
          maxPriorityFeePerGas = BigInt(increasedPrices.maxPriorityFeePerGas)
          // the txn is signed with gasPrice as maxFeePerGas and the network requires
          // the sender to hold gasLimit * maxFeePerGas upfront, so the fee amount
          // (which is checked against the balance) must use the same price
          amountGasPrice = gasPrice

          this.accountOp.calls.forEach((call) => {
            if (call.to && getAddress(call.to) === SINGLETON) {
              simulatedGasLimit = getGasUsed(simulatedGasLimit)
            }
          })
        } else if (broadcastOption === BROADCAST_OPTIONS.byOtherEOA) {
          // Smart account, but EOA pays the fee
          // 7702, and it pays for the fee by itself
          simulatedGasLimit = getGasLimitWithOverhead(gasUsed)
          gasPrice = BigInt(increasedPrices.maxFeePerGas)
          maxPriorityFeePerGas = BigInt(increasedPrices.maxPriorityFeePerGas)
          // the paying EOA must hold gasLimit * maxFeePerGas upfront
          amountGasPrice = gasPrice
        } else {
          // Relayer
          simulatedGasLimit = gasUsed + option.gasUsed
          amountGasPrice = BigInt(increasedPrices.maxFeePerGas)
          gasPrice = BigInt(increasedPrices.maxFeePerGas)
          maxPriorityFeePerGas = BigInt(increasedPrices.maxPriorityFeePerGas)
        }

        if (typeof customGasLimit !== 'undefined') {
          simulatedGasLimit = customGasLimit
        }

        amount = calculateFeeAmount({
          broadcastOption,
          simulatedGasLimit,
          gasPrice: amountGasPrice,
          nativeRatio,
          feeTokenDecimals: option.token.decimals,
          addedNative: broadcastOption === BROADCAST_OPTIONS.byBundler ? 0n : option.addedNative,
          usesPaymaster,
          isAccountSafe: !!this.account.safeCreation,
          network: this.#network
        })

        const feeSpeed: SpeedCalc = {
          type: speed,
          simulatedGasLimit,
          amount,
          amountFormatted: formatUnits(amount, Number(option.token.decimals)),
          amountUsd: getTokenUsdAmount(option.token, amount),
          gasPrice,
          // undefined will switch the broadcast type to 0, legacy
          maxPriorityFeePerGas: maxPriorityFeePerGas > 0n ? maxPriorityFeePerGas : undefined,
          disabled: !canFeeOptionCoverAmount(option, this.accountOp, amount)
        }
        if (feeSpeeds[identifier] === undefined) feeSpeeds[identifier] = []
        feeSpeeds[identifier].push(feeSpeed)
      }
    })

    return feeSpeeds
  }

  #getGasFeePayment(paidByKeyType?: Key['type']): GasFeePayment | null {
    if (!this.isInitialized) {
      this.emitError({
        level: 'major',
        message:
          'Something went wrong while setting up the gas fee payment account and token. Please try again, selecting the account and token option. If the problem persists, contact support.',
        error: new Error(
          'SignAccountOpController: The controller is not initialized while we are trying to build GasFeePayment.'
        )
      })

      return null
    }
    if (!this.#paidBy) {
      this.emitError({
        level: 'silent',
        message: '',
        error: new Error('SignAccountOpController: paying account not selected')
      })

      return null
    }

    let updatedPaidByKeyType = this.accountOp.gasFeePayment?.paidByKeyType || null

    // Update only if it's not set or it's passed as an argument
    if (paidByKeyType || !updatedPaidByKeyType) {
      const key = this.#keystore.getFeePayerKey(
        this.accountOp.accountAddr,
        this.#paidBy,
        paidByKeyType
      )

      // If paidBy is not an EOA then there will be an error here, because
      // the key of SAs is not the same as the address of the account.
      // We don't care about this here, as the validation is done during broadcast
      if (key instanceof Error) {
        updatedPaidByKeyType = null
      } else {
        updatedPaidByKeyType = key.type
      }
    }

    if (!this.feeTokenResult) {
      this.emitError({
        level: 'silent',
        message: '',
        error: new Error('SignAccountOpController: fee token not selected')
      })

      return null
    }

    // if there are no availableFeeOptions, we don't have a gasFee
    // this is normal though as there are such cases:
    // - EOA paying in native but doesn't have any native
    // so no error should pop out because of this
    if (!this.estimation.availableFeeOptions.length) {
      return null
    }

    if (!this.selectedOption) {
      this.emitError({
        level: 'silent',
        message: '',
        error: new Error('SignAccountOpController: paying option not found')
      })

      return null
    }

    // if there are no fee speeds available for the option, it means
    // the nativeRatio could not be calculated. In that case, we do not
    // emit an error here but proceed and show an explanation to the user
    // in get errors()
    // check test: Signing [Relayer]: ... priceIn | native/Ratio
    const identifier = getFeeSpeedIdentifier(this.selectedOption, this.accountOp.accountAddr)
    if (!this.feeSpeeds[identifier] || !this.feeSpeeds[identifier].length) {
      return null
    }

    const chosenSpeed = this.feeSpeeds[identifier]?.find(
      (speed) => speed.type === this.selectedFeeSpeed
    )
    if (!chosenSpeed) {
      this.emitError({
        level: 'silent',
        message: '',
        error: new Error('SignAccountOpController: fee speed not selected')
      })

      return null
    }

    return {
      paidBy: this.#paidBy,
      paidByKeyType: updatedPaidByKeyType,
      isGasTank: this.feeTokenResult.flags.onGasTank,
      inToken: this.feeTokenResult.address,
      feeTokenChainId: this.feeTokenResult.chainId,
      amount: chosenSpeed.amount,
      simulatedGasLimit: this.customGasLimit ?? chosenSpeed.simulatedGasLimit,
      gasPrice: chosenSpeed.gasPrice,
      maxPriorityFeePerGas:
        'maxPriorityFeePerGas' in chosenSpeed ? chosenSpeed.maxPriorityFeePerGas : undefined,
      isCustomGasLimit: typeof this.customGasLimit !== 'undefined',
      broadcastOption: this.baseAccount.getBroadcastOption(this.selectedOption, {
        op: this.accountOp,
        isSponsored: this.isSponsored
      })
    }
  }

  get feeToken(): string | null {
    return this.accountOp.gasFeePayment?.inToken || null
  }

  get accountKeyStoreKeys(): Key[] {
    // we take signing keys from the state as Safe account signers
    // may be different per network.
    // if the account isn't a Safe, we return the associatedKeys from the
    // accountState - the hardcoded ones from the account itself, except for
    // v1 accounts, where they are filtered to the keys privileged on this network
    const state =
      this.#accounts.accountStates[this.account.addr]?.[this.#network.chainId.toString()]
    if (!state) return []
    if (this.account.safeCreation) return state.importedAccountKeys

    return this.#keystore.keys.filter((key) => state.associatedKeys.includes(key.addr))
  }

  /**
   * Safes only: the owners that are smart accounts imported in the wallet. They can't sign the
   * Safe transaction, so each of them approves it onchain instead, see initSafeOwnerApproval
   */
  get safeSmartAccountOwners(): string[] {
    // an approval is a transaction of its own, it doesn't take approvals itself
    if (this.#type === 'safe-owner-approval') return []
    if (!this.account.safeCreation || this.accountOp.meta?.isSafeDeploy) return []

    const state =
      this.#accounts.accountStates[this.account.addr]?.[this.#network.chainId.toString()]
    if (!state) return []

    return getSafeSmartAccountOwners(state.associatedKeys, this.#accounts.accounts)
  }

  /** The smart account owners that can still approve, i.e. haven't approved or sent one yet */
  get #safeSmartAccountOwnersToApprove(): string[] {
    return this.safeSmartAccountOwners.filter(
      (owner) => !this.pendingSafeOwnerApprovals.includes(owner)
    )
  }

  /**
   * A Safe transaction with all the signatures it needs, so no key of the Safe signs it anymore.
   * E.g. one approved only by smart account owners, as none of the Safe's keys is in the wallet
   */
  get #isSafeFullySigned(): boolean {
    // a threshold of 0 means the Safe's details aren't loaded, never that it needs no signatures
    return (
      !!this.account.safeCreation &&
      this.threshold > 0 &&
      (this.accountOp.signed?.length || 0) >= this.threshold
    )
  }

  /**
   * Safes only: whether it can go on without a signing key. That's when it has all the
   * signatures it needs, or when its only imported owners that can approve are smart accounts,
   * which approve with their own transaction instead of a key
   */
  get #canSafeProceedWithoutSigningKey(): boolean {
    if (!this.account.safeCreation || this.accountOp.meta?.isSafeDeploy) return false
    if (this.#isSafeFullySigned) return true

    return !this.accountKeyStoreKeys.length && this.safeSmartAccountOwners.length > 0
  }

  /**
   * Safes only: prepares the transaction of a smart account owner that approves this Safe
   * transaction onchain (safeOwnerApproval). The approval of the same owner is kept as long as
   * it's for the same Safe transaction; picking another owner replaces it.
   * Once done, successfully or not, `requestId` is set as safeOwnerApprovalRequestId
   */
  async initSafeOwnerApproval(ownerAddr: string, requestId?: string) {
    const initId = ++this.#safeOwnerApprovalInitId
    try {
      await this.#initSafeOwnerApproval(ownerAddr, initId)
    } catch (error: any) {
      if (initId !== this.#safeOwnerApprovalInitId) return

      this.emitError({
        level: 'major',
        message: 'Unable to prepare the approval. Please try again.',
        error
      })
    } finally {
      if (initId === this.#safeOwnerApprovalInitId) {
        this.safeOwnerApprovalRequestId = requestId ?? null
        this.emitUpdate()
      }
    }
  }

  async #initSafeOwnerApproval(ownerAddr: string, initId: number) {
    const owner = this.#accounts.accounts.find(
      (account) => account.addr.toLowerCase() === ownerAddr.toLowerCase()
    )
    if (!owner || !this.safeSmartAccountOwners.includes(owner.addr)) {
      this.emitError({
        level: 'major',
        message: "This account can't approve this transaction.",
        error: new Error(`initSafeOwnerApproval: ${ownerAddr} is not a smart account Safe owner`)
      })
      return
    }

    // already approved or on its way
    if (this.accountOp.signed?.includes(owner.addr)) return
    if (this.pendingSafeOwnerApprovals.includes(owner.addr)) return
    // the approval being sent is shown again; picking another owner has to wait for it
    if (this.safeOwnerApproval?.isSignAndBroadcastInProgress) {
      if (this.safeOwnerApproval.account.addr !== owner.addr) this.#refuseToReplaceSentApproval()
      return
    }

    const accountState = await this.#accounts.getOrFetchAccountOnChainState(
      this.account.addr,
      this.accountOp.chainId
    )
    if (initId !== this.#safeOwnerApprovalInitId) return
    if (!accountState) throw new Error('initSafeOwnerApproval: missing the Safe account state')

    const { safeTxnHash } = this.#getSafeSigningData(accountState)
    // e.g. approved before the window was closed, from the Safe app, or by an approval sent
    // from here that was confirmed only after the wallet stopped waiting for it
    const isAlreadyApproved = await this.#recordSafeOwnerApproval(owner.addr, safeTxnHash)
    if (isAlreadyApproved || initId !== this.#safeOwnerApprovalInitId) return

    if (this.#canReuseSafeOwnerApproval(owner.addr, safeTxnHash)) {
      this.emitUpdate()
      return
    }

    const ownerState = await this.#accounts.getOrFetchAccountOnChainState(
      owner.addr,
      this.accountOp.chainId
    )
    if (initId !== this.#safeOwnerApprovalInitId) return
    if (!ownerState) throw new Error('initSafeOwnerApproval: missing the owner account state')
    if (this.safeOwnerApproval?.isSignAndBroadcastInProgress) {
      this.#refuseToReplaceSentApproval()
      return
    }

    this.#destroySafeOwnerApproval()
    await this.#signAccountOpPreference.initialLoadPromise
    if (initId !== this.#safeOwnerApprovalInitId) return

    const approval = new SignAccountOpController({
      type: 'safe-owner-approval',
      callRelayer: this.#callRelayer,
      accounts: this.#accounts,
      networks: this.#networks,
      keystore: this.#keystore,
      portfolio: this.#portfolio,
      featureFlags: this.#featureFlags,
      platform: this.#platform,
      signAccountOpPreference: this.#signAccountOpPreference,
      externalSignerControllers: this.#externalSignerControllers,
      activity: this.#activity,
      account: owner,
      network: this.#network,
      provider: this.provider,
      phishing: this.#phishing,
      dapps: this.#dapps,
      erc7730: this.#erc7730,
      contractInfo: this.#contractInfo,
      privacyPools: this.#privacyPools,
      getMevProtectionClient: this.#getMevProtectionClient,
      // not a request of its own, so broadcasting it doesn't resolve any request
      fromRequestId: `${this.fromRequestId}-safe-owner-approval-${owner.addr}`,
      accountOp: getSafeOwnerApprovalAccountOp({
        ownerAddr: owner.addr,
        chainId: this.accountOp.chainId,
        nonce: ownerState.nonce,
        safeAddr: this.account.addr,
        safeTxnHash
      }),
      shouldSimulate: false,
      onBroadcastSuccess: async (props) => {
        await this.#onBroadcastSuccess(props)
        // this approval, even if another one took its place in the meantime
        this.#onSafeOwnerApprovalBroadcast(
          approval,
          owner.addr,
          safeTxnHash,
          props.submittedAccountOp
        )
      },
      onBroadcastFailed: this.#onBroadcastFailed
    })
    approval.onUpdate((forceEmit) => this.propagateUpdate(forceEmit), 'safeOwnerApproval')
    approval.onError((error) => this.emitError(error), 'safeOwnerApproval')

    this.safeOwnerApproval = approval
    this.#safeOwnerApprovalHash = safeTxnHash
    this.emitUpdate()
  }

  /**
   * Whether safeOwnerApproval is the approval of this owner for this Safe transaction that can
   * be shown again. A signed one can't be signed again (e.g. it was sent, but never confirmed),
   * so it's prepared anew, unless it's still being sent and is the one to wait for
   */
  #canReuseSafeOwnerApproval(ownerAddr: string, safeTxnHash: string): boolean {
    const approval = this.safeOwnerApproval
    if (!approval || approval.account.addr !== ownerAddr) return false
    if (this.#safeOwnerApprovalHash !== safeTxnHash) return false

    return approval.isSignAndBroadcastInProgress || approval.status?.type !== SigningStatus.Done
  }

  /**
   * safeOwnerApproval can't be replaced while it's being signed or sent, as its send goes on
   * regardless and would be left without the controller that tracks it
   */
  #refuseToReplaceSentApproval() {
    this.emitError({
      level: 'major',
      message: 'Wait until the approval in progress is sent, then try again.',
      error: new Error('initSafeOwnerApproval: the current approval is being signed or sent')
    })
  }

  #destroySafeOwnerApproval() {
    this.safeOwnerApproval?.destroy()
    this.safeOwnerApproval = null
    this.#safeOwnerApprovalHash = null
  }

  /** Lets the UI call the methods of safeOwnerApproval, like the ones of this controller */
  async callSafeOwnerApprovalMethod<M extends SafeOwnerApprovalUiMethod>(
    method: M,
    args: Parameters<SignAccountOpController[M]>
  ) {
    if (!this.safeOwnerApproval) return

    try {
      await (this.safeOwnerApproval[method] as (...a: unknown[]) => unknown)(...args)
    } catch (error: any) {
      this.emitError({
        level: 'major',
        message: 'Something went wrong with the approval. Please try again.',
        error
      })
    }
  }

  /**
   * Signs and broadcasts safeOwnerApproval, once it's certain it still approves this Safe
   * transaction. If the transaction changed in the meantime, the approval is prepared again
   */
  async signAndBroadcastSafeOwnerApproval() {
    const approval = this.safeOwnerApproval
    if (!approval) return

    let isForCurrentTxn: boolean
    try {
      const accountState = await this.#accounts.getOrFetchAccountOnChainState(
        this.account.addr,
        this.accountOp.chainId
      )
      isForCurrentTxn =
        !!accountState &&
        this.#getSafeSigningData(accountState).safeTxnHash === this.#safeOwnerApprovalHash
    } catch (error: any) {
      this.emitError({
        level: 'major',
        message: 'Unable to send the approval. Please try again.',
        error
      })
      return
    }
    if (isForCurrentTxn) {
      await approval.signAndBroadcast()
      return
    }

    const ownerAddr = approval.account.addr
    this.#destroySafeOwnerApproval()
    this.emitError({
      level: 'major',
      message: 'The transaction changed. Review the approval again before sending it.',
      error: new Error('signAndBroadcastSafeOwnerApproval: the Safe transaction hash changed')
    })
    // done for the UI request that sent it, so the UI closes the approval to review it again
    await this.initSafeOwnerApproval(ownerAddr, this.safeOwnerApprovalRequestId ?? undefined)
  }

  #onSafeOwnerApprovalBroadcast(
    approval: SignAccountOpController,
    ownerAddr: string,
    safeTxnHash: string,
    submittedAccountOp: SubmittedAccountOp
  ) {
    this.pendingSafeOwnerApprovals = [
      ...this.pendingSafeOwnerApprovals.filter((owner) => owner !== ownerAddr),
      ownerAddr
    ]
    // sent, so nothing is left to estimate
    approval.pause()
    this.emitUpdate()

    void this.#confirmSafeOwnerApproval(ownerAddr, safeTxnHash, submittedAccountOp).catch(
      (error: any) => {
        // never leave the owner pending, it couldn't approve again for this transaction
        this.pendingSafeOwnerApprovals = this.pendingSafeOwnerApprovals.filter(
          (owner) => owner !== ownerAddr
        )
        this.emitError({
          level: 'major',
          message:
            "The approval isn't confirmed yet. Check its status in your activity before approving again.",
          error
        })
        this.emitUpdate()
      }
    )
  }

  /**
   * Adds the approval as a signature of its owner once it's onchain. Asks the Safe itself, as
   * it's what checks the approval when it executes, and stops early if the approval failed
   */
  async #confirmSafeOwnerApproval(
    ownerAddr: string,
    safeTxnHash: string,
    submittedAccountOp: SubmittedAccountOp
  ) {
    const approvalWait = waitForSafeOwnerApproval({
      safeAddr: this.account.addr,
      ownerAddr,
      safeTxnHash,
      provider: this.provider,
      getSentApprovalStatus: () =>
        this.#activity.findByIdentifiedBy(
          submittedAccountOp.identifiedBy,
          submittedAccountOp.accountAddr,
          submittedAccountOp.chainId
        )?.status,
      onCheckError: (error) =>
        this.emitError({
          level: 'silent',
          message: 'Checking the Safe owner approval onchain failed',
          error
        })
    })
    this.#safeOwnerApprovalWaits.add(approvalWait)
    const { isApproved, hasFailed } = await approvalWait.result.finally(() =>
      this.#safeOwnerApprovalWaits.delete(approvalWait)
    )
    if (this.#isDestroyed) return

    let isRecorded = false
    if (isApproved) {
      try {
        isRecorded = await this.#recordSafeOwnerApproval(ownerAddr, safeTxnHash)
      } catch (error: any) {
        this.emitError({
          level: 'silent',
          message: 'Adding the Safe owner approval as a signature failed',
          error
        })
      }
    }
    if (this.#isDestroyed) return

    this.pendingSafeOwnerApprovals = this.pendingSafeOwnerApprovals.filter(
      (owner) => owner !== ownerAddr
    )
    if (!isRecorded) {
      this.emitError({
        level: 'major',
        message: getSafeOwnerApprovalFailureMessage({ isApproved, hasFailed }),
        error: new Error(
          `confirmSafeOwnerApproval: not recorded. Approved: ${isApproved}. Failed: ${hasFailed}`
        )
      })
    }
    this.emitUpdate()
  }

  /**
   * Adds the onchain approval of a smart account owner as its Safe signature, if the approval is
   * onchain and still for this Safe transaction. Returns whether the owner has signed now
   */
  async #recordSafeOwnerApproval(ownerAddr: string, safeTxnHash: string): Promise<boolean> {
    if (this.accountOp.signed?.includes(ownerAddr)) return true

    const isApproved = await isSafeHashApproved(
      this.account.addr,
      ownerAddr,
      safeTxnHash,
      this.provider
    )
    if (!isApproved || this.accountOp.signed?.includes(ownerAddr)) return isApproved

    const accountState = await this.#accounts.getOrFetchAccountOnChainState(
      this.account.addr,
      this.accountOp.chainId
    )
    if (!accountState) return false
    // the Safe transaction may have changed while the approval was being confirmed
    const { safeTxn, safeTxnHash: currentSafeTxnHash } = this.#getSafeSigningData(accountState)
    if (currentSafeTxnHash !== safeTxnHash) return false

    const signature = getSafeApprovedHashSignature(ownerAddr)
    await this.#shareSafeSignature({
      safeTxn,
      safeTxnHash,
      owner: ownerAddr as Hex,
      signature,
      shouldPropose: this.#shouldProposeSafeTxn(getSigs(this.accountOp.signature))
    })

    this.#addSafeOwnerSignature(ownerAddr, signature, safeTxnHash)
    this.updateStatus()
    return true
  }

  /**
   * Adds the signature of an owner to the ones the Safe transaction has now. They're read when
   * it's added, not before the owner signed, as another owner may have signed meanwhile (e.g. a
   * smart account approval got confirmed while a hardware wallet was signing). Otherwise that
   * signature would be lost while its owner still counts as signed
   */
  #addSafeOwnerSignature(owner: string, signature: Hex, safeTxnHash: string) {
    const signed = this.accountOp.signed || []
    if (signed.includes(owner)) return

    this.#updateAccountOp({
      signature: sortSigs(
        getSigs(this.accountOp.signature).concat([signature]),
        safeTxnHash,
        this.accountOp.safeTx?.confirmations
      ),
      signed: signed.concat([owner]),
      txnId: safeTxnHash
    })
  }

  /**
   * Whether the next owner signature proposes the Safe transaction to the Safe Transaction
   * Service. Not when it came from there, even if it has no signatures yet, e.g. one proposed
   * by a delegate - it exists already, so the signature is a confirmation
   */
  #shouldProposeSafeTxn(prevSignedSigs: Hex[]): boolean {
    return !prevSignedSigs.length && !this.accountOp.safeTx
  }

  /**
   * Sends an owner signature to the Safe Transaction Service, so the other owners see it.
   * With `shouldPropose` it proposes the Safe transaction. Failures don't stop signing
   */
  async #shareSafeSignature({
    safeTxn,
    safeTxnHash,
    owner,
    signature,
    shouldPropose
  }: {
    safeTxn: SafeTx
    safeTxnHash: string
    owner: Hex
    signature: Hex
    shouldPropose: boolean
  }) {
    // Opted out of the Safe API: the signature only stays here. Not a failure, as it's the
    // user's choice, so signing continues as if it was shared (e.g. sign and close closes).
    // Read once the flags are loaded, as until then they are the defaults
    await this.#featureFlags.initialLoadPromise
    if (!this.#featureFlags.isFeatureEnabled('safeApi')) return

    if (shouldPropose) {
      // propose the txn to Safe Global upon first entry
      await withTimeout(
        () =>
          propose(
            safeTxn,
            this.accountOp.chainId,
            this.account.addr as Hex,
            owner,
            signature,
            safeTxnHash
          ),
        {
          timeoutMs: SAFE_API_TIMEOUT_MS,
          message: `Safe API: propose transaction timed out after ${SAFE_API_TIMEOUT_MS}ms`
        }
      ).catch((e) => {
        this.hasSafeApiFailed = true
        console.log('Safe API: failed to propose txn', e)
      })
      return
    }

    // add extra confirmations
    await withTimeout(() => confirm(this.accountOp.chainId, signature, safeTxnHash), {
      timeoutMs: SAFE_API_TIMEOUT_MS,
      message: `Safe API: confirm transaction timed out after ${SAFE_API_TIMEOUT_MS}ms`
    }).catch((e) => {
      this.hasSafeApiFailed = true
      console.log('Safe API: failed to confirm txn', e)
    })
  }

  get feePayerKeyStoreKeys(): Key[] {
    const feePayer = this.#accounts.accounts.find(
      ({ addr }) => addr === this.accountOp.gasFeePayment?.paidBy
    )

    if (!feePayer) return []

    return this.#keystore.getAccountKeys(feePayer)
  }

  get speedOptions() {
    return Object.values(FeeSpeed) as string[]
  }

  get hasCustomGasPrices(): boolean {
    return !!this.customGasPrices
  }

  get #hasCustomGas(): boolean {
    return this.hasCustomGasPrices || typeof this.customGasLimit !== 'undefined'
  }

  /**
   * The fee speeds in effect. While the user has set custom gas, every speed costs the custom fee.
   * Otherwise these are the network fee speeds
   */
  get feeSpeeds(): { [identifier: string]: SpeedCalc[] } {
    return this.#hasCustomGas ? this.#customFeeSpeeds : this.networkFeeSpeeds
  }

  /**
   * The symbol of the network's native token when it has no USD price, e.g. on a network whose
   * token prices can't be read while the user is opted out of our price API. Every fee option
   * other than the native token itself (e.g. the Gas Tank) is then left without a fee amount, as
   * the fee is estimated in the native token and converted by price. Null when it is priced.
   */
  get unpricedNativeTokenSymbol(): string | null {
    const native = this.#portfolio
      .getAccountPortfolioState(this.accountOp.accountAddr)
      [
        this.accountOp.chainId.toString()
      ]?.result?.tokens.find((token) => token.address === ZeroAddress)
    if (!native || native.priceIn.some((price) => price.baseCurrency === 'usd')) return null

    return native.symbol
  }

  get gasSavedUSD(): number | null {
    if (!this.selectedOption?.token.flags.onGasTank) return null

    const identifier = getFeeSpeedIdentifier(this.selectedOption, this.accountOp.accountAddr)
    const selectedFeeSpeedData = this.feeSpeeds[identifier]?.find(
      (speed) => speed.type === this.selectedFeeSpeed
    )
    const gasPrice = selectedFeeSpeedData?.gasPrice
    if (!gasPrice) return null

    // get the native token from the portfolio to calculate prices
    const native = this.#portfolio
      .getAccountPortfolioState(this.accountOp.accountAddr)
      [
        this.accountOp.chainId.toString()
      ]?.result?.tokens.find((token) => token.address === ZeroAddress)
    if (!native) return null
    const nativePrice = native.priceIn.find((price) => price.baseCurrency === 'usd')?.price
    if (!nativePrice) return null

    // 4337 gasUsed is set to 0 in the estimation as we rely
    // on the bundler for the estimation entirely => use hardcode value
    const gasUsedSelectedOption =
      this.selectedOption.gasUsed > 0n ? this.selectedOption.gasUsed : GAS_TANK_TRANSFER_GAS_USED
    const isNativeSelected = this.selectedOption.token.address === ZeroAddress
    const gasUsedNative =
      this.estimation.availableFeeOptions.find(
        (option) => option.token.address === ZeroAddress && !option.token.flags.onGasTank
      )?.gasUsed || SA_NATIVE_TRANSFER_GAS_USED
    const gasUsedERC20 =
      this.estimation.availableFeeOptions.find(
        (option) => option.token.address !== ZeroAddress && !option.token.flags.onGasTank
      )?.gasUsed || SA_ERC20_TRANSFER_GAS_USED

    const gasUsedWithoutGasTank = isNativeSelected ? gasUsedNative : gasUsedERC20
    const gasSavedInNative = formatEther((gasUsedWithoutGasTank - gasUsedSelectedOption) * gasPrice)

    return Number(gasSavedInNative) * nativePrice
  }

  /**
   * A cancel in the app isn't shown. A rejection on the device is shown, but as the user's
   * choice (`expected`), not as a failure
   */
  #getSigningErrorLevel(isDeviceRejection: boolean): ErrorRef['level'] {
    if (this.#isSigningCancelledByUser) return 'silent'

    return isDeviceRejection ? 'expected' : 'major'
  }

  #emitSigningErrorAndResetToReadyToSign({
    message,
    sendCrashReport,
    isDeviceRejection = false,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    accountState
  }: {
    message: string
    sendCrashReport?: boolean
    isDeviceRejection?: boolean
    accountState?: AccountOnchainState
  }) {
    this.emitError({
      level: this.#getSigningErrorLevel(isDeviceRejection),
      message,
      error: new Error(message),
      sendCrashReport
    })
    this.status = { type: SigningStatus.ReadyToSign }

    this.emitUpdate()
    this.#checkReplacementStillNeeded()
  }

  #addFeePayment() {
    // In case of gas tank token fee payment, we need to include one more call to account op
    const abiCoder = new AbiCoder()

    if (this.isSponsored) {
      this.#updateAccountOp({
        feeCall: {
          to: FEE_COLLECTOR,
          value: 0n,
          data: abiCoder.encode(['string', 'uint256', 'string'], ['gasTank', 0n, 'USDC'])
        }
      })

      return
    }

    if (this.accountOp.gasFeePayment!.isGasTank) {
      this.#updateAccountOp({
        feeCall: {
          to: FEE_COLLECTOR,
          value: 0n,
          data: abiCoder.encode(
            ['string', 'uint256', 'string'],
            ['gasTank', this.accountOp.gasFeePayment!.amount, this.feeTokenResult?.symbol]
          )
        }
      })

      return
    }

    if (this.accountOp.gasFeePayment!.inToken === ZeroAddress) {
      // native payment
      this.#updateAccountOp({
        feeCall: {
          to: FEE_COLLECTOR,
          value: this.accountOp.gasFeePayment!.amount,
          data: '0x'
        }
      })
    } else {
      // token payment
      const ERC20Interface = new Interface(ERC20.abi)
      this.#updateAccountOp({
        feeCall: {
          to: this.accountOp.gasFeePayment!.inToken,
          value: 0n,
          data: ERC20Interface.encodeFunctionData('transfer', [
            FEE_COLLECTOR,
            this.accountOp.gasFeePayment!.amount
          ])
        }
      })
    }
  }

  async #getInitialUserOp(
    shouldReestimate: boolean,
    eip7702Auth?: EIP7702Auth,
    counter: number = 0
  ): Promise<UserOperation> {
    const gasFeePayment = this.accountOp.gasFeePayment!
    let erc4337Estimation = this.estimation.estimation!.bundlerEstimation as Erc4337GasLimits
    const accountState = await this.#accounts.getOrFetchAccountOnChainState(
      this.accountOp.accountAddr,
      this.accountOp.chainId
    )

    if (!accountState) {
      throw new EmittableError({
        message: `Missing mandatory transaction data (account state). ${RETRY_TO_INIT_ACCOUNT_OP_MSG}`,
        level: 'major'
      })
    }
    if (!this.gasPrices) {
      throw new EmittableError({
        message: `Missing mandatory transaction data (gas prices). ${RETRY_TO_INIT_ACCOUNT_OP_MSG}`,
        level: 'major'
      })
    }

    if (shouldReestimate) {
      const latestGasPricesResponse = await fetchBundlerGasPrice(
        this.baseAccount,
        this.#network,
        this.bundlerSwitcher
      )
      const latestGasPrices =
        latestGasPricesResponse instanceof Error ? this.gasPrices : latestGasPricesResponse
      const newEstimate = await bundlerEstimate(
        this.baseAccount,
        accountState,
        this.accountOp,
        this.#network,
        [this.selectedOption!.token],
        this.provider,
        latestGasPrices,
        this.bundlerSwitcher,
        eip7702Auth
      )

      if (newEstimate instanceof Error) {
        if (counter === 0) {
          await this.#accounts
            .updateAccountState(this.accountOp.accountAddr, 'pending', [this.accountOp.chainId], {
              force: true
            })

            .catch((e) => console.error(e))
          return this.#getInitialUserOp(true, eip7702Auth, 1)
        }

        throw newEstimate
      }

      // set the new estimation value
      erc4337Estimation = newEstimate as Erc4337GasLimits
      this.gasPrices = erc4337Estimation.gasPrice
      // A retry never replaces the fee the user set
      if (!this.hasCustomGasPrices) {
        gasFeePayment.gasPrice = BigInt(this.gasPrices[this.selectedFeeSpeed!].maxFeePerGas)
        gasFeePayment.maxPriorityFeePerGas = BigInt(
          this.gasPrices[this.selectedFeeSpeed!].maxPriorityFeePerGas
        )
      }
    }

    const userOperation = getUserOperation({
      account: this.account,
      accountState,
      accountOp: this.accountOp,
      bundler: this.bundlerSwitcher.getBundler().getName(),
      entryPointSig: this.accountOp.meta?.entryPointAuthorization,
      eip7702Auth,
      hasPendingUserOp: !!(this.#activity.broadcastedButNotConfirmed[this.account.addr] || []).find(
        (accOp) =>
          accOp.accountAddr === this.account.addr &&
          accOp.chainId === this.#network.chainId &&
          !!accOp.asUserOperation
      )
    })

    let callGasLimit = BigInt(erc4337Estimation.callGasLimit) + this.selectedOption!.gasUsed

    // add the extra gas estimates in case of a safe
    // re-estimation is not applied here
    if (!!this.account.safeCreation) {
      const gasUsed = this.baseAccount.getGasUsed(this.estimation.estimation!, {
        feeToken: this.selectedOption!.token,
        op: this.accountOp
      })
      callGasLimit = gasUsed + this.selectedOption!.gasUsed
    }

    userOperation.preVerificationGas = erc4337Estimation.preVerificationGas
    userOperation.callGasLimit = toBeHex(callGasLimit)
    userOperation.verificationGasLimit = erc4337Estimation.verificationGasLimit
    userOperation.maxFeePerGas = toBeHex(gasFeePayment.gasPrice)
    userOperation.maxPriorityFeePerGas = toBeHex(gasFeePayment.maxPriorityFeePerGas!)
    userOperation.callData = getUserOpCalldata(this.account, this.accountOp, accountState)

    return userOperation
  }

  async #getPaymasterUserOp(
    originalUserOp: UserOperation,
    paymaster: AbstractPaymaster,
    eip7702Auth?: EIP7702Auth,
    counter = 0
  ): Promise<{
    required: boolean
    success?: boolean
    userOp?: UserOperation
    errorResponse?: PaymasterErrorReponse
  }> {
    if (!paymaster.isUsable()) return { required: false }

    const localOp = { ...originalUserOp }

    // set the paymaster properties
    const erc4337Estimation = this.estimation.estimation!.bundlerEstimation as Erc4337GasLimits
    localOp.paymasterVerificationGasLimit = erc4337Estimation.paymasterVerificationGasLimit
    localOp.paymasterPostOpGasLimit = erc4337Estimation.paymasterPostOpGasLimit

    // some bundlers (etherspot) don't return values for paymaster gas limits
    // so we need to set them manually
    // other (gelato) may return below the min
    if (paymaster.isEstimateBelowMin(localOp)) {
      const estimationData = paymaster.getEstimationData()!
      localOp.paymasterVerificationGasLimit = estimationData.paymasterVerificationGasLimit
      localOp.paymasterPostOpGasLimit = estimationData.paymasterPostOpGasLimit
    }

    // persist the paymaster properties from the pm_stubData request if any
    if (paymaster.isSponsored() && paymaster.sponsorDataEstimation) {
      if (paymaster.sponsorDataEstimation.paymasterVerificationGasLimit) {
        localOp.paymasterVerificationGasLimit =
          paymaster.sponsorDataEstimation.paymasterVerificationGasLimit
      }
      if (paymaster.sponsorDataEstimation.paymasterPostOpGasLimit) {
        localOp.paymasterPostOpGasLimit = paymaster.sponsorDataEstimation.paymasterPostOpGasLimit
      }
    }
    const response = await paymaster.call(this.account, this.accountOp, localOp, this.#network)

    if (response.success) {
      const paymasterData = response as PaymasterSuccessReponse
      localOp.paymaster = paymasterData.paymaster
      localOp.paymasterData = paymasterData.paymasterData

      // if it's a safe account, add the SAFE_SIGNER signature
      if (this.account.safeCreation) {
        if (!paymasterData.signature) {
          const error = 'Gas tank is currently unavailable'
          return {
            required: true,
            success: false,
            errorResponse: {
              success: false,
              message: error,
              error: new Error(error)
            }
          }
        }

        localOp.signature = paymasterData.signature
      }

      return {
        userOp: localOp,
        required: true,
        success: true
      }
    }

    const errorResponse = response as PaymasterErrorReponse
    if (errorResponse.message.indexOf('invalid account nonce') !== -1) {
      // continue on error as this is an attempt for an UX improvement
      await this.#accounts
        .updateAccountState(this.accountOp.accountAddr, 'pending', [this.accountOp.chainId], {
          force: true
        })

        .catch((e) => console.error(e))
    }

    if (paymaster.isAmbire() && counter === 0 && !this.account.safeCreation) {
      const reestimatedUserOp = await this.#getInitialUserOp(true, eip7702Auth)
      return this.#getPaymasterUserOp(reestimatedUserOp, paymaster, eip7702Auth, counter + 1)
    }

    return {
      required: true,
      success: false,
      errorResponse
    }
  }

  async sign() {
    this.#isSigningCancelledByUser = false

    if (!this.readyToSign) {
      const message = `Unable to sign the transaction. During the preparation step, the necessary transaction data was not received. ${RETRY_TO_INIT_ACCOUNT_OP_MSG}`
      return this.#emitSigningErrorAndResetToReadyToSign({ message })
    }

    // when signing begings, we stop immediatelly state updates on the controller
    // by changing the status to InProgress. Check update() for more info
    this.status = { type: SigningStatus.InProgress }

    this.#hwCleanup()

    const isSafeDeploy = !!this.accountOp.meta?.isSafeDeploy
    const signingKeyAddr = this.accountOp.signingKeyAddr
    const signingKeyType = this.accountOp.signingKeyType

    if (!isSafeDeploy && !this.#isSafeFullySigned && (!signingKeyAddr || !signingKeyType)) {
      const message = `Unable to sign the transaction. During the preparation step, required signing key information was found missing. ${RETRY_TO_INIT_ACCOUNT_OP_MSG}`
      return this.#emitSigningErrorAndResetToReadyToSign({ message })
    }

    // E.g. a speed up, which can only be signed by the key of the transaction it replaces
    if (
      !isSafeDeploy &&
      !this.#isSafeFullySigned &&
      !!signingKeyAddr &&
      !!signingKeyType &&
      !this.#isKeyStored(signingKeyAddr, signingKeyType)
    ) {
      const message =
        'The key that has to sign this transaction was removed from the wallet. Import it again to sign.'
      return this.#emitSigningErrorAndResetToReadyToSign({ message })
    }

    const missingGasFeePaymentMessage = `Unable to sign the transaction. During the preparation step, required information about paying the gas fee was found missing. ${RETRY_TO_INIT_ACCOUNT_OP_MSG}`
    const hasGasFeePayment = !!this.accountOp.gasFeePayment && !!this.selectedOption
    if (!hasGasFeePayment && !this.isCollectingSafeSignatureOnly) {
      return this.#emitSigningErrorAndResetToReadyToSign({ message: missingGasFeePaymentMessage })
    }

    if (!this.estimation.estimation) {
      const message = `Unable to sign the transaction. During the preparation step, required account key information was found missing. ${RETRY_TO_INIT_ACCOUNT_OP_MSG}`
      return this.#emitSigningErrorAndResetToReadyToSign({ message })
    }

    await this.#persistPendingFeeTokenPreference()

    const estimation = this.estimation.estimation as FullEstimationSummary
    // Missing only while collecting a Safe signature, see isCollectingSafeSignatureOnly
    const broadcastOption = this.accountOp.gasFeePayment?.broadcastOption
    const isUsingPaymaster = !!estimation.bundlerEstimation?.paymaster.isUsable()
    const shouldSignDeployAuth =
      !!broadcastOption && this.baseAccount.shouldSignDeployAuth(broadcastOption)

    // tell the FE where we are
    if (shouldSignDeployAuth) {
      this.shouldSignAuth = {
        type: 'V2Deploy',
        text: 'Step 1/2 preparing account'
      }
    }

    // in Safe, you won't have to choose the signers, and they could be multiple
    // we need to take the signers from the account state
    // check which we have in the extension (they will be in keystore)
    // decide what to do from that point onwards

    const isExternalSignerInvolved =
      (!!this.accountOp.gasFeePayment &&
        this.accountOp.gasFeePayment.paidByKeyType !== 'internal') ||
      this.accountOp.signingKeyType !== 'internal'
    const isCollectingSafeSignature =
      !!this.account.safeCreation &&
      !isSafeDeploy &&
      !this.#isSignedSafeSpeedUp &&
      (this.accountOp.signed?.length || 0) < this.threshold
    const isImmediatelyWaitingForPaymaster =
      broadcastOption === BROADCAST_OPTIONS.byBundler &&
      isUsingPaymaster &&
      !shouldSignDeployAuth &&
      !this.baseAccount.shouldSignAuthorization(BROADCAST_OPTIONS.byBundler) &&
      !isCollectingSafeSignature

    if (isImmediatelyWaitingForPaymaster) this.status = { type: SigningStatus.WaitingForPaymaster }

    // we update the FE with the changed status (in progress) only after the checks
    // above confirm everything is okay to prevent two different state updates
    this.emitUpdate()

    // just in-case: before signing begins, we delete the feeCall;
    // if there's a need for it, it will be added later on in the code.
    // We need this precaution because this could happen:
    // - try to broadcast with the relayer
    // - the feel call gets added
    // - the relayer broadcast fails
    // - the user does another broadcast, this time with EOA pays for SA
    // - the fee call stays, causing a low gas limit revert
    delete this.#accountOp.feeCall

    // delete the activatorCall as a precaution that it won't be added twice
    delete this.#accountOp.activatorCall

    // @EntryPoint activation for SA
    if (
      this.accountOp.gasFeePayment &&
      this.baseAccount.shouldIncludeActivatorCall(this.accountOp.gasFeePayment.paidBy)
    ) {
      this.#accountOp.activatorCall = getActivatorCall(this.accountOp.accountAddr)
    }

    const accountState = await this.#accounts.getOrFetchAccountOnChainState(
      this.accountOp.accountAddr,
      this.accountOp.chainId
    )

    if (!accountState) {
      const message = `Unable to sign the transaction. During the preparation step, required transaction information was found missing (account state). ${RETRY_TO_INIT_ACCOUNT_OP_MSG}`
      return this.#emitSigningErrorAndResetToReadyToSign({ message, accountState })
    }

    try {
      if (isSafeDeploy) {
        this.#updateAccountOp({ signature: '0x' })
      } else if (
        this.account.safeCreation &&
        !isSafeDeploy &&
        (this.#isSignedSafeSpeedUp ||
          (!!this.#accountOp.signed && this.#accountOp.signed.length >= this.threshold)) &&
        broadcastOption !== BROADCAST_OPTIONS.byBundler
      ) {
        // all's good, proceed to broadcast
      } else if (
        this.account.safeCreation &&
        !isSafeDeploy &&
        (this.#accountOp.signed?.length || 0) < this.threshold
      ) {
        const safeSigner = await this.#keystore.getSigner(signingKeyAddr!, signingKeyType!)
        if (safeSigner.init) safeSigner.init(this.#externalSignerControllers[signingKeyType!])

        const { safeTxn, typedData, safeTxnHash, signingRequest } =
          this.#getSafeSigningData(accountState)
        const signature = (await this.#withHardwareWalletSigningRequest(
          signingRequest,
          () =>
            safeSigner.signTypedData(typedData, {
              chainId: this.#network.chainId,
              provider: this.provider
            }),
          safeSigner
        )) as Hex

        // The first free nonce, past this device's own pending txns, still goes out in one click.
        // So does a Replace, which takes the nonce of the pending txn to go through in its place
        const isReplacingWithPendingNonce =
          this.#replacement?.kind === 'newCalls' &&
          this.#customSafeNonce === this.#getReplacedAccountNonce()
        const isQuickBroadcast =
          this.#canSafeQuickBroadcast &&
          (!this.#customSafeNonce ||
            this.#customSafeNonce === this.#getAccountNextNonce(accountState.nonce) ||
            isReplacingWithPendingNonce)
        if (!isQuickBroadcast) {
          await this.#shareSafeSignature({
            safeTxn,
            safeTxnHash,
            owner: this.#accountOp.signingKeyAddr as Hex,
            signature,
            // read now, as another owner may have proposed it while this one was signing
            shouldPropose: this.#shouldProposeSafeTxn(getSigs(this.accountOp.signature))
          })

          this.status = { type: SigningStatus.Queued }
        }

        this.#addSafeOwnerSignature(signingKeyAddr!, signature, safeTxnHash)

        // change to quick broadcast mode so we could sign immediately
        // the userOp and broadcast it
        if (isQuickBroadcast && broadcastOption === BROADCAST_OPTIONS.byBundler) {
          this.status = { type: SigningStatus.SafeQuickBroadcastBundler }
        }
      } else if (!this.accountOp.gasFeePayment || !this.selectedOption) {
        // Only collecting a Safe signature goes without a fee payment, everything below pays it
        return this.#emitSigningErrorAndResetToReadyToSign({
          message: missingGasFeePaymentMessage,
          accountState
        })
      } else if (
        broadcastOption === BROADCAST_OPTIONS.bySelf ||
        broadcastOption === BROADCAST_OPTIONS.bySelf7702
      ) {
        // plain EOA
        // rawTxn, No SA signatures
        // or 7702, calling executeBySender(). No SA signatures
        this.#updateAccountOp({ signature: '0x' })
      } else if (broadcastOption === BROADCAST_OPTIONS.byOtherEOA) {
        // SA, EOA pays fee. execute() needs a signature
        // A speed up reuses the signature of the pending transaction, a cancel has new calls
        if (!this.isSpeedUpTransaction || this.#isNewCancel) {
          // fetch the nonce if needed. A cancel signs with the nonce of the pending transaction
          // it replaces, so only one of the two can go through
          const replacedNonce = this.#getReplacedAccountNonce()
          const nonce =
            replacedNonce ??
            // The op is sent right away, so it skips the nonces of the ops this device sent that
            // the RPC may not count yet
            this.#getAccountNextNonce(
              await this.baseAccount.getBroadcastNonce(
                this.#activity,
                this.accountOp,
                this.provider
              )
            )
          if (nonce !== this.accountOp.nonce) this.#updateNonce(nonce)

          const signer = await this.#getDefaultSigner()
          this.#updateAccountOp({
            signature: await this.#withHardwareWalletSigningRequest(
              getExecuteSigningRequest({
                accountOp: this.accountOp,
                accountState,
                network: this.#network
              }),
              () =>
                getExecuteSignature(
                  this.#network,
                  this.accountOp,
                  accountState,
                  signer,
                  this.provider
                ),
              signer
            )
          })
        }
      } else if (broadcastOption === BROADCAST_OPTIONS.delegation) {
        // a delegation request has been made
        if (!this.accountOp.meta) {
          this.#updateAccountOp({ meta: {} })
        }

        const contract =
          this.accountOp.meta?.setDelegation || this.accountOp.calls.length > 1
            ? getContractImplementation(this.#network.chainId, this.accountKeyStoreKeys)
            : (ZeroAddress as Hex)
        if (this.accountOp.meta) {
          if (isExternalSignerInvolved)
            this.shouldSignAuth = { type: '7702', text: 'Step 1/2 preparing account' }

          const signer = await this.#getDefaultSigner()
          // The broadcast sends the txn with this same nonce, so the authorization matches it.
          // Only a speed-up or a Replace keeps the nonce it already has
          const txnNonce =
            this.#replacement && typeof this.accountOp.eoaNonce === 'bigint'
              ? this.accountOp.eoaNonce
              : await this.#getEoaBroadcastNonce(this.accountOp.accountAddr)
          this.#updateAccountOp({ eoaNonce: txnNonce })
          const authorization = {
            chainId: this.#network.chainId,
            contract,
            // because we're broadcasting by ourselves, we need to add 1 to the nonce
            // as the sender nonce (the curr acc) gets incremented before the
            // authrorization validation
            nonce: txnNonce + 1n
          }
          this.accountOp.meta.delegation = get7702Sig(
            this.#network.chainId,
            authorization.nonce,
            contract,
            await this.#withHardwareWalletSigningRequest(
              get7702AuthorizationSigningRequest(authorization),
              () => signer.sign7702(authorization),
              signer
            )
          )
          if (isExternalSignerInvolved)
            this.shouldSignAuth = { type: '7702', text: 'Step 2/2 signing transaction' }
        }
        this.#updateAccountOp({ signature: '0x' })
      } else if (broadcastOption === BROADCAST_OPTIONS.byBundler) {
        const erc4337Estimation = estimation.bundlerEstimation as Erc4337GasLimits

        const paymaster = erc4337Estimation.paymaster
        if (paymaster.shouldIncludePayment()) this.#addFeePayment()

        // fix three problems:
        // 1) when we do eip7702Auth, initial estimation is not enough
        // 2) we estimate with the gas tank but if the user chooses
        // native, it could result in low gas limit => txn price too low.
        // In both cases, we re-estimate before broadcast
        // 3) some bundlers require a re-estimate before broadcast
        let shouldReestimate =
          (!this.account.safeCreation &&
            !!erc4337Estimation.feeCallType &&
            paymaster.getFeeCallType([this.selectedOption.token]) !==
              erc4337Estimation.feeCallType) ||
          this.bundlerSwitcher.getBundler().shouldReestimateBeforeBroadcast(this.#network)

        // sign the 7702 authorization if needed
        let eip7702Auth
        if (this.baseAccount.shouldSignAuthorization(BROADCAST_OPTIONS.byBundler)) {
          const signer = await this.#getDefaultSigner()
          if (isExternalSignerInvolved)
            this.shouldSignAuth = { type: '7702', text: 'Step 1/2 preparing account' }
          const contract = getContractImplementation(
            this.#network.chainId,
            this.accountKeyStoreKeys
          )
          // The bundler's own EOA sends the txn, so the authorization takes the next nonce of
          // this EOA. Read fresh, as a pending or just mined txn makes the cached one wrong
          const authorizationNonce = await this.#getEoaBroadcastNonce(this.accountOp.accountAddr)
          const authorization = {
            chainId: this.#network.chainId,
            contract,
            nonce: authorizationNonce
          }
          eip7702Auth = get7702Sig(
            this.#network.chainId,
            authorizationNonce,
            contract,
            await this.#withHardwareWalletSigningRequest(
              get7702AuthorizationSigningRequest(authorization),
              () => signer.sign7702(authorization),
              signer
            )
          )
          if (isExternalSignerInvolved)
            this.shouldSignAuth = { type: '7702', text: 'Step 2/2 signing transaction' }
          if (isUsingPaymaster) {
            this.status = { type: SigningStatus.WaitingForPaymaster }
            this.emitUpdate()
          }
          shouldReestimate = true
        }

        if (shouldSignDeployAuth) {
          const signer = await this.#getDefaultSigner()
          const epActivatorTypedData = await getEntryPointAuthorization(
            this.account.addr,
            this.#network.chainId,
            accountState.nonce
          )
          const epSignature = await this.#withHardwareWalletSigningRequest(
            getEIP712SigningRequest(epActivatorTypedData),
            () =>
              getEIP712Signature(
                epActivatorTypedData,
                this.account,
                accountState,
                signer,
                this.#network,
                false,
                undefined,
                true,
                this.provider
              ),
            signer
          )
          if (!this.accountOp.meta) {
            this.#updateAccountOp({ meta: {} })
          }
          if (this.accountOp.meta)
            this.accountOp.meta.entryPointAuthorization = adjustEntryPointAuthorization(
              epSignature.signature
            )

          // after signing is complete, go to paymaster mode
          if (isUsingPaymaster) {
            this.shouldSignAuth = {
              type: 'V2Deploy',
              text: 'Step 2/2 signing transaction'
            }
            this.status = { type: SigningStatus.WaitingForPaymaster }
            this.emitUpdate()
          }

          shouldReestimate = true
        }

        const initialUserOp = await this.#getInitialUserOp(shouldReestimate, eip7702Auth)
        const paymasterInfo = await this.#getPaymasterUserOp(initialUserOp, paymaster, eip7702Auth)
        if (paymasterInfo.required) {
          if (paymasterInfo.success) {
            this.accountOp.gasFeePayment.isSponsored = paymaster.isSponsored()
            this.status = { type: SigningStatus.InProgress }
            this.emitUpdate()
          } else {
            const errorResponse = paymasterInfo.errorResponse as PaymasterErrorReponse
            this.status = { type: SigningStatus.ReadyToSign }
            const isGasFeeUnderpriced = isUnderpriced(errorResponse.message)
            if (isGasFeeUnderpriced) this.#requestGasFeeChangedConfirmation()

            this.#simulateAndEstimateOrSimulateInterval.restart({ runImmediately: true })

            // if the paymaster has failed because the txn was underpriced, prompt
            // the user to accept the new price and continue quickly instead of
            // displaying an error
            if (!isGasFeeUnderpriced) {
              this.emitError({
                level: 'major',
                message: errorResponse.message,
                error: errorResponse.error
              })
            }

            this.emitUpdate()
            return
          }
        }

        // query the application state from memory to understand if the user
        // hasn't actually rejected the request while waiting for the
        // paymaster to respond
        if (this.#stopRefetching) return

        const userOperation = paymasterInfo.required ? paymasterInfo.userOp! : initialUserOp

        // safe accounts have their signature prepopulated
        if (!this.account.safeCreation) {
          const signer = await this.#getDefaultSigner()
          // Which signature format a 7702 EOA needs is dictated by the delegator
          // it points to, not by the key type: the Ambire 7702 account validates
          // the Ambire4337AccountOp typed data in unprotected mode, while the
          // GridPlus one expects the standard AmbireOperation wrapping that smart
          // accounts use. Getting this wrong fails the userOp with AA24.
          const delegator = getUserOpDelegator({
            eip7702Auth: userOperation.eip7702Auth,
            delegatedContract: accountState.delegatedContract,
            chainId: this.#network.chainId,
            accountKeys: this.accountKeyStoreKeys
          })
          const signsAsAmbire7702Eoa =
            accountState.isEOA && delegator.toLowerCase() === EIP_7702_AMBIRE_ACCOUNT.toLowerCase()
          if (!signsAsAmbire7702Eoa) {
            const typedData = getTypedData(
              this.#network.chainId,
              this.accountOp.accountAddr,
              getUserOpHash(userOperation, this.#network.chainId)
            )
            const signature = wrapStandard(
              await this.#withHardwareWalletSigningRequest(
                getEIP712SigningRequest(typedData),
                () =>
                  signer.signTypedData(typedData, {
                    chainId: this.#network.chainId,
                    provider: this.provider
                  }),
                signer
              )
            )
            userOperation.signature = signature
            this.#updateAccountOp({ signature })
          } else {
            const typedData = get7702UserOpTypedData(
              this.#network.chainId,
              getSignableCalls(this.accountOp),
              getPackedUserOp(userOperation),
              getUserOpHash(userOperation, this.#network.chainId)
            )
            const signature = wrapUnprotected(
              await this.#withHardwareWalletSigningRequest(
                getEIP712SigningRequest(typedData),
                () =>
                  signer.signTypedData(typedData, {
                    chainId: this.#network.chainId,
                    provider: this.provider
                  }),
                signer
              )
            )
            userOperation.signature = signature
            this.#updateAccountOp({ signature })
          }
        }

        this.#updateAccountOp({ asUserOperation: userOperation })
      } else {
        return this.#emitSigningErrorAndResetToReadyToSign({
          message: `Unable to sign the transaction because the selected way of paying the fee is not supported. ${RETRY_TO_INIT_ACCOUNT_OP_MSG}`,
          accountState
        })
      }

      if (
        !this.status ||
        (this.status.type !== SigningStatus.Queued &&
          this.status.type !== SigningStatus.SafeQuickBroadcastBundler)
      )
        this.status = { type: SigningStatus.Done }

      // Only a raw transaction broadcast asks for one more signature (from the fee payer).
      // Otherwise (Safe signature collected, bundler) no key is needed anymore
      const willBroadcastNeedSignature =
        this.status.type === SigningStatus.Done &&
        !!broadcastOption &&
        RAW_TXN_BROADCAST_OPTIONS.includes(broadcastOption)
      if (!willBroadcastNeedSignature) this.activeSigningKeyType = null

      this.emitUpdate()
    } catch (error: any) {
      const { message } = getHumanReadableBroadcastError(error)

      this.#emitSigningErrorAndResetToReadyToSign({
        message,
        sendCrashReport: error?.sendCrashReport,
        isDeviceRejection: isRejectedOnDevice(error),
        accountState
      })
    }
  }

  /**
   * The account nonce of the pending op that a new cancel or a Replace signs with, so only one
   * of the two can go through. Null for other ops, and for a Replace of another account's op.
   */
  #getReplacedAccountNonce(): bigint | null {
    const replacement = this.#replacement
    if (!replacement) return null
    if (this.#isNewCancel) return replacement.replacedNonce
    // Another account's op was replaced through the fee payer they share, see getReplacementKey
    if (replacement.kind !== 'newCalls' || replacement.accountAddr !== this.accountOp.accountAddr)
      return null
    return replacement.replacedNonce
  }

  /** The account nonce for a new op: `chainNonce`, raised past the nonces of the pending ops. */
  #getAccountNextNonce(chainNonce: bigint): bigint {
    return this.#activity.getNextNonce(
      this.accountOp.accountAddr,
      this.#network.chainId,
      'account',
      chainNonce
    )
  }

  /**
   * Whether `nonce` is past the next Safe nonce, so earlier Safe transactions must be executed
   * first. The chain nonce alone is not enough, as it lags for a few seconds after a
   * confirmation, while Activity already knows the nonce the confirmed transaction used.
   */
  #isSafeNonceAhead(nonce: bigint, chainNonce: bigint): boolean {
    // The chain nonce is checked first, so the Activity ops are read only when it's behind
    return nonce > chainNonce && nonce > this.#getAccountNextNonce(chainNonce)
  }

  /**
   * The txn nonce for a new txn of `senderAddr` (or a 7702 authorization it signs). Raised past
   * the nonces of the pending ops in Activity, as the RPC may not count them (yet).
   */
  async #getEoaBroadcastNonce(senderAddr: string): Promise<bigint> {
    const chainNonce = await this.provider.getTransactionCount(
      senderAddr,
      getPendingBlockTagIfSupported(this.#network)
    )
    return this.#activity.getNextNonce(
      senderAddr,
      this.#network.chainId,
      'sender',
      BigInt(chainNonce)
    )
  }

  /**
   * There are 3 ways to broadcast an AccountOp:
   *   1. For EOAs, there is only one way to do that. After
   *   signing the transaction, the serialized signed transaction object gets
   *   send to the network.
   *   2. For smart accounts, when EOA pays the fee. Two signatures are needed
   *   for this. The first one is the signature of the AccountOp itself. The
   *   second one is the signature of the transaction that will be executed
   *   by the smart account.
   *   3. For smart accounts that broadcast the ERC-4337 way.
   *
   */
  async #broadcast() {
    if (this.status?.type !== SigningStatus.Done) {
      this.throwBroadcastAccountOp({
        message: 'Pending broadcast. Please try again in a bit.'
      })
      return
    }
    const accountOp = this.accountOp
    const estimation = this.estimation.estimation
    const requestId = this.fromRequestId
    const bundlerSwitcher = this.bundlerSwitcher
    const contactSupportPrompt = 'Please try again or contact support if the problem persists.'

    if (
      !accountOp ||
      !estimation ||
      !requestId ||
      // a fully signed Safe transaction is sent by its fee payer, with no key of the Safe
      (!accountOp.meta?.isSafeDeploy &&
        !this.#isSafeFullySigned &&
        (!accountOp.signingKeyAddr || !accountOp.signingKeyType)) ||
      !accountOp.signature ||
      !bundlerSwitcher ||
      !accountOp.gasFeePayment
    ) {
      const message = `Missing mandatory transaction details. ${contactSupportPrompt}`
      return this.throwBroadcastAccountOp({ message })
    }

    const account = this.#accounts.accounts.find((acc) => acc.addr === accountOp.accountAddr)

    if (!this.provider) {
      const networkName = this.#network?.name || `network with id ${accountOp.chainId}`
      const message = `Provider for ${networkName} not found. ${contactSupportPrompt}`
      return this.throwBroadcastAccountOp({ message })
    }

    if (!account) {
      const addr = shortenAddress(accountOp.accountAddr, 13)
      const message = `Account with address ${addr} not found. ${contactSupportPrompt}`
      return this.throwBroadcastAccountOp({ message })
    }

    if (!this.#network) {
      const message = `Network with id ${accountOp.chainId} not found. ${contactSupportPrompt}`
      return this.throwBroadcastAccountOp({ message })
    }

    this.broadcastStatus = 'LOADING'
    await this.forceEmitUpdate()

    const accountState = await this.#accounts.getOrFetchAccountOnChainState(
      accountOp.accountAddr,
      accountOp.chainId
    )
    if (!accountState) {
      const message = `Missing mandatory transaction details (account state). ${contactSupportPrompt}`

      return this.throwBroadcastAccountOp({ message, accountState })
    }
    let transactionRes: {
      txnId?: string
      nonce: number
      identifiedBy: AccountOpIdentifiedBy
    } | null = null
    // broadcasting by EOA is quite the same:
    // 1) build a rawTxn 2) sign 3) broadcast
    // we have one handle, just a diff rawTxn for each case (RAW_TXN_BROADCAST_OPTIONS)
    let sentEoaNonce: bigint | undefined

    // PQ1 is a smart-contract-only signer that cannot produce a raw EOA
    // transaction. The signer packages the calls into a 4337 UserOperation,
    // signs on-device and submits via its own bundler (Pimlico). We
    // short-circuit the entire EOA + bundler tree below, but keep two of
    // its invariants:
    //   1. The user-approved `gasFeePayment` binds the broadcast — the fee
    //      fields of the UserOp are taken from it, and fee options the
    //      4337 pipeline cannot honor (gas tank, another payer, a non-
    //      native fee token) are refused up front instead of silently
    //      charging the wallet's native balance a different amount.
    //   2. Device interaction runs inside #withHardwareWalletSigningRequest
    //      so the "confirm on your device" UI shows while the PQ1 waits
    //      for its physical confirmation.
    // The UserOperation is sent from the PQ1 wallet itself, so an op for any
    // other account the PQ1 key can sign for (e.g. a Safe it is an owner of)
    // is refused up front as well, instead of running its calls from the PQ1
    // wallet. Both refusals come from `getPq1BroadcastBlocker`.
    if (accountOp.signingKeyType === 'pq1' && accountOp.signingKeyAddr) {
      try {
        const pq1BroadcastBlocker = getPq1BroadcastBlocker(accountOp)
        if (pq1BroadcastBlocker) {
          return this.throwBroadcastAccountOp({ message: pq1BroadcastBlocker, accountState })
        }
        const { gasFeePayment } = accountOp
        const signer = await this.#keystore.getSigner(
          accountOp.signingKeyAddr,
          accountOp.signingKeyType
        )
        if (signer.init) {
          signer.init(this.#externalSignerControllers[accountOp.signingKeyType])
        }
        if (!signer.broadcastAccountOp) {
          return this.throwBroadcastAccountOp({
            message: `Signer for key type ${accountOp.signingKeyType} does not implement broadcastAccountOp`,
            accountState
          })
        }
        const calls = accountOp.calls.map((c) => ({ to: c.to, value: c.value, data: c.data }))
        const { userOpHash, nonce } = await this.#withHardwareWalletSigningRequest(
          getRawTransactionSigningRequest({
            chainId: accountOp.chainId,
            from: accountOp.accountAddr,
            calls
          }),
          () =>
            signer.broadcastAccountOp!({
              chainId: accountOp.chainId,
              provider: this.provider!,
              calls,
              gasFeePayment: {
                gasPrice: gasFeePayment.gasPrice,
                maxPriorityFeePerGas: gasFeePayment.maxPriorityFeePerGas
              }
            }),
          signer
        )
        // Identified the same way as any other bundler broadcast: the
        // ActivityController resolves the tx hash and reads per-op success
        // from the UserOperationEvent log (so a UserOp whose inner
        // execution reverted is correctly reported as failed, and a
        // slow-but-included op is not misreported as a failed broadcast).
        transactionRes = {
          nonce: Number(nonce),
          identifiedBy: { type: 'UserOperation', identifier: userOpHash, bundler: PIMLICO }
        }
      } catch (error: any) {
        return this.throwBroadcastAccountOp({ error, accountState })
      }
    } else if (RAW_TXN_BROADCAST_OPTIONS.includes(accountOp.gasFeePayment.broadcastOption)) {
      const multipleTxnsBroadcastRes = []
      const senderAddr =
        accountOp.gasFeePayment.broadcastOption === BROADCAST_OPTIONS.byOtherEOA
          ? accountOp.gasFeePayment.paidBy
          : accountOp.accountAddr
      // A replacement only takes the place of the pending transaction when it comes from the
      // same sender, otherwise both would go through
      if (this.#replacement && !this.#replacement.isSentBySameAccountAsReplaced(senderAddr)) {
        return this.throwBroadcastAccountOp({
          message:
            "This transaction can't take the place of the earlier one, because it would be paid from a different account. Go back and try again.",
          accountState
        })
      }
      const senderNonce =
        accountOp.eoaNonce !== null && typeof accountOp.eoaNonce !== 'undefined'
          ? Number(accountOp.eoaNonce)
          : await this.#getEoaBroadcastNonce(senderAddr)
              .then(Number)
              .catch((e) => e)

      // @precaution
      if (senderNonce instanceof Error) {
        return this.throwBroadcastAccountOp({
          message: 'RPC error. Please try again',
          accountState
        })
      }

      const firstSentNonce = BigInt(senderNonce)

      try {
        const { gasFeePayment } = accountOp

        if (!gasFeePayment.paidBy || !gasFeePayment.paidByKeyType) {
          const message = `Missing gas fee payment details. ${contactSupportPrompt}`
          return this.throwBroadcastAccountOp({ message })
        }

        const signer = await this.#keystore.getSigner(
          gasFeePayment.paidBy,
          gasFeePayment.paidByKeyType
        )
        if (signer.init) {
          signer.init(this.#externalSignerControllers[gasFeePayment.paidByKeyType])
        }

        const txnLength = this.baseAccount.shouldBroadcastCallsSeparately(accountOp)
          ? accountOp.calls.length
          : 1
        this.#updateAccountOp({ eoaNonce: firstSentNonce })
        if (txnLength > 1) this.update({ signedTransactionsCount: 0 })
        // With an MEV protection service set up, the signed txns go only through it. Never
        // through the public RPC as a fallback, as that would expose what the user wants hidden
        const mevProtectionClient = this.#getMevProtectionClient?.()
        // This run's own promise, set by signAndBroadcast before the awaits above. A cancel
        // clears it and a new Sign replaces it, which is how a run knows it was cancelled
        const broadcastRun = this.broadcastPromise
        for (let i = 0; i < txnLength; i++) {
          const currentNonce = senderNonce + i
          // The next txn of the batch is estimated on top of the previous one, which the public
          // RPC only sees once it's confirmed, as the MEV protection service keeps it private
          if (mevProtectionClient && i > 0) {
            await waitForMevProtectedTxnToBeConfirmed({
              provider: this.provider,
              txnHash: multipleTxnsBroadcastRes[i - 1]!.hash,
              // Also when a new Sign started after the cancel, or the screen was closed, so
              // the rest of this batch is never signed and sent after all
              isCancelled: () => this.#isDestroyed || this.broadcastPromise !== broadcastRun,
              onWaitingChange: (isWaiting) => this.#setIsWaitingForPreviousTxn(isWaiting)
            })
          }
          const isDelegationBroadcast =
            gasFeePayment.broadcastOption === BROADCAST_OPTIONS.delegation
          const rawTxn = await buildRawTransaction(
            account,
            accountOp,
            accountState,
            this.provider,
            this.#network,
            currentNonce,
            gasFeePayment.broadcastOption,
            accountOp.calls[i]
          )
          const signedTxn = await this.#withHardwareWalletSigningRequest(
            getRawTransactionSigningRequest(rawTxn),
            () =>
              isDelegationBroadcast
                ? signer.signTransactionTypeFour({
                    txnRequest: rawTxn,
                    eip7702Auth: accountOp.meta!.delegation!
                  })
                : signer.signRawTransaction(rawTxn),
            signer
          )

          try {
            if (mevProtectionClient) {
              multipleTxnsBroadcastRes.push({
                hash: await sendRawTransactionWithMevProtection(
                  mevProtectionClient,
                  signedTxn as Hex
                )
              })
            } else if (isDelegationBroadcast) {
              multipleTxnsBroadcastRes.push({
                hash: await this.provider.send('eth_sendRawTransaction', [signedTxn])
              })
            } else {
              multipleTxnsBroadcastRes.push(
                await broadcastTransaction(this.provider, signedTxn, accountOp.chainId)
              )
            }
          } catch (sendError: unknown) {
            // The node already has this exact txn, so it went out
            if (!isTxnAlreadyKnown(sendError)) {
              throw mevProtectionClient ? toMevProtectionError(sendError) : sendError
            }
            multipleTxnsBroadcastRes.push({ hash: keccak256(signedTxn) })
          }
          if (txnLength > 1) this.update({ signedTransactionsCount: i + 1 })

          // record the EOA txn only if isErc4337Enabled as
          // we need this for the gas tank
          if (this.isErc4337Enabled) this.#recordEoaTxnForGasTank(accountOp.chainId, signedTxn)
        }

        sentEoaNonce = firstSentNonce
        transactionRes = {
          nonce:
            accountOp.gasFeePayment.broadcastOption === BROADCAST_OPTIONS.byOtherEOA
              ? Number(accountOp.nonce)
              : senderNonce,
          identifiedBy: {
            type: txnLength > 1 ? 'MultipleTxns' : 'Transaction',
            identifier: multipleTxnsBroadcastRes.map((res) => res.hash).join('-')
          },
          txnId: multipleTxnsBroadcastRes[multipleTxnsBroadcastRes.length - 1]?.hash
        }
      } catch (error: any) {
        console.error('Error broadcasting', error)

        // reset the eoaNonce on error, except for a speed-up or a Replace, which must keep the
        // nonce it replaces. A Replace that sent part of its batch leaves replace mode once
        // Activity knows the sent part (see cleanupAfterBroadcast)
        if (!this.#replacement) this.#updateAccountOp({ eoaNonce: undefined })

        // for multiple txn cases
        // if a batch of 5 txn is sent to Ledger for sign but the user reject
        // #3, #1 and #2 are already broadcast. Reduce the accountOp's call
        // to #1 and #2 and create a submittedAccountOp
        //
        // unless it's the build-in swap - we want to throw an error and
        // allow the user to retry in this case. The swap is told what was sent, so
        // the retry is built only after the sent txns are confirmed
        const sentTransactionRes = {
          nonce: senderNonce,
          identifiedBy: {
            type: 'MultipleTxns' as const,
            identifier: multipleTxnsBroadcastRes.map((res) => res.hash).join('-')
          },
          txnId: multipleTxnsBroadcastRes[multipleTxnsBroadcastRes.length - 1]?.hash
        }
        if (multipleTxnsBroadcastRes.length && this.#type !== 'one-click-swap-and-bridge') {
          transactionRes = sentTransactionRes
          // this.accountOp.eoaNonce may have been reset above, so keep the nonce of the sent part
          sentEoaNonce = firstSentNonce

          // The part that went out is reported as broadcast, so without saying this
          // the rest of the batch looks sent when it never was.
          const sentCount = multipleTxnsBroadcastRes.length
          const notSentCount = accountOp.calls.length - sentCount
          const reason = error?.message || 'the transaction could not be signed'
          this.emitError({
            level: 'major',
            message: `Only ${sentCount} of ${accountOp.calls.length} transactions in this batch ${
              sentCount === 1 ? 'was' : 'were'
            } sent. The remaining ${notSentCount === 1 ? 'one' : notSentCount} could not be sent: ${
              reason.endsWith('.') ? reason : `${reason}.`
            } You can send ${notSentCount === 1 ? 'it' : 'them'} again.`,
            error
          })
        } else {
          // The sent txns of the built-in swap can't be taken back, so they are reported.
          // Signing the whole batch again would send them twice (e.g. a second approval)
          if (multipleTxnsBroadcastRes.length && this.#onPartialBroadcast) {
            try {
              const sentAccountOp = this.#buildSubmittedAccountOp(
                accountOp,
                account,
                sentTransactionRes,
                firstSentNonce
              )
              await this.#onPartialBroadcast(sentAccountOp)
            } catch (e: any) {
              // Not reporting them must not hide the error that stopped the batch
              this.emitError({
                level: 'silent',
                message: 'Failed to report the sent part of a partly sent batch',
                error: e,
                sendCrashReport: true
              })
            }
          }
          // The sent part took the nonce of a Replace, so a retry must not reuse it
          if (multipleTxnsBroadcastRes.length) this.#leaveReplaceMode()

          return this.throwBroadcastAccountOp({ error, accountState })
        }
      } finally {
        this.update({ signedTransactionsCount: null })
      }
    }
    // Smart account, the ERC-4337 way
    else if (accountOp.gasFeePayment?.broadcastOption === BROADCAST_OPTIONS.byBundler) {
      const userOperation = accountOp.asUserOperation
      if (!userOperation) {
        const accAddr = shortenAddress(accountOp.accountAddr, 13)
        const message = `Trying to broadcast an ERC-4337 request but userOperation is not set for the account with address ${accAddr}`
        return this.throwBroadcastAccountOp({ message, accountState })
      }

      // broadcast through bundler's service
      let userOperationHash
      const bundler = bundlerSwitcher.getBundler()
      try {
        userOperationHash = await bundler.broadcast(userOperation, this.#network)
      } catch (e: any) {
        let retryMsg

        // if the signAccountOp is still active (it should be)
        // try to switch the bundler and ask the user to try again
        const switcher = this.bundlerSwitcher
        this.updateStatus(SigningStatus.ReadyToSign)

        if (switcher.canSwitch(this.baseAccount)) {
          switcher.switch()
          this.#simulateAndEstimateOrSimulateInterval.restart({ runImmediately: true })
          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          this.#silentGasPriceUpdate()
          retryMsg = 'Broadcast failed because bundler was down. Please try again'
        }

        return this.throwBroadcastAccountOp({
          error: e,
          accountState,
          provider: this.provider,
          network: this.#network,
          message: retryMsg
        })
      }
      if (!userOperationHash) {
        return this.throwBroadcastAccountOp({
          message: 'Bundler broadcast failed. Please try broadcasting by an EOA or contact support.'
        })
      }

      transactionRes = {
        nonce: Number(userOperation.nonce),
        identifiedBy: {
          type: 'UserOperation',
          identifier: userOperationHash,
          bundler: bundler.getName()
        }
      }
    }
    // Should not happen as every broadcast option is handled above
    else {
      return this.throwBroadcastAccountOp({
        message: `The selected way of paying the fee is not supported. ${contactSupportPrompt}`,
        accountState
      })
    }

    if (!transactionRes)
      return this.throwBroadcastAccountOp({
        message: 'No transaction response received after being broadcasted.'
      })

    const submittedAccountOp = this.#buildSubmittedAccountOp(
      accountOp,
      account,
      transactionRes,
      sentEoaNonce ?? this.accountOp.eoaNonce
    )

    await this.#onBroadcastSuccess({
      submittedAccountOp,
      accountOp: this.accountOp,
      type: this.#type,
      fromRequestId: this.fromRequestId
    })

    // Allow the user to broadcast a new transaction;
    // Important: Update broadcastStatus to SUCCESS/INITIAL only after the onBroadcastSuccess completes.
    // Otherwise, new calls could be added to a previously broadcast request that will resolve shortly,
    // leaving the new request 'orphaned' in the background without being attached to any action.
    this.broadcastStatus = 'SUCCESS'
    await this.forceEmitUpdate()
    this.broadcastStatus = 'INITIAL'
    await this.forceEmitUpdate()
    return Promise.resolve()
  }

  #buildSubmittedAccountOp(
    accountOp: AccountOp,
    account: Account,
    transactionRes: { txnId?: string; nonce: number; identifiedBy: AccountOpIdentifiedBy },
    eoaNonce: AccountOp['eoaNonce']
  ): SubmittedAccountOp {
    const submittedAccountOpMeta = { ...accountOp.meta }

    const submittedAccountOp: SubmittedAccountOp = {
      ...accountOp,
      eoaNonce,
      status: AccountOpStatus.BroadcastedButNotConfirmed,
      txnId: transactionRes.txnId,
      nonce: getSubmittedAccountOpNonce(
        getAccountOpNonce(accountOp),
        transactionRes.nonce,
        !!account.safeCreation
      ),
      identifiedBy: transactionRes.identifiedBy,
      timestamp: new Date().getTime(),
      isSingletonDeploy: !!accountOp.calls.find(
        (call) => call.to && getAddress(call.to) === SINGLETON
      )
    }
    if (Object.keys(submittedAccountOpMeta).length) submittedAccountOp.meta = submittedAccountOpMeta
    else delete submittedAccountOp.meta

    return submittedAccountOp
  }

  async signAndBroadcast() {
    if (this.signAndBroadcastPromise) {
      return this.emitError({
        level: 'major',
        message:
          'Please wait, the signing/broadcasting process of this transaction is already in progress.',
        error: new Error(
          `The signing/broadcasting process is already in progress. (signAndBroadcast func). Status: ${
            this.status
          }. BroadcastStatus: ${this.broadcastStatus}. Signing key: ${
            this.accountOp.signingKeyType
          }. Fee payer key: ${this.accountOp.gasFeePayment?.paidByKeyType}. Type: ${this.#type}.`
        )
      })
    }

    // A fresh attempt clears any pending "gas fee updated" confirmation, so a
    // stale flag from a previous failed broadcast doesn't reopen the modal.
    this.gasFeeChangedConfirmationRequired = false
    this.previousFee = null

    this.#beginPinSessions()

    this.signAndBroadcastPromise = (async () => {
      this.signPromise = this.sign().finally(() => {
        this.signPromise = undefined
      })
      await this.signPromise

      // call sign again if the status is SafeQuickBroadcastBundler
      // as we need to create the userOperation before broadcast
      if (this.status && this.status.type === SigningStatus.SafeQuickBroadcastBundler) {
        this.signPromise = this.sign().finally(() => {
          this.signPromise = undefined
        })
        await this.signPromise
      }

      if (this.status && this.status.type === SigningStatus.Done) {
        this.broadcastPromise = this.#broadcast().finally(() => {
          this.broadcastPromise = undefined
        })
        await this.broadcastPromise
      }
      // basically, the logic enters here when we're using a Safe account
      // with > 1 threshold and allows the user to broadcast
      if (
        this.status &&
        this.status.type === SigningStatus.Queued &&
        (this.accountOp.signed || []).length >= this.threshold
      ) {
        // Executing needs a payer, which the user may still have to pick
        // (see isSafeFeePayerChoiceRequired), so without one the status is worked out again
        if (this.accountOp.gasFeePayment) {
          this.status.type = SigningStatus.ReadyToSign
          this.emitUpdate()
        } else {
          this.updateStatus()
        }
      }
    })().finally(() => {
      this.signAndBroadcastPromise = undefined
      this.#endPinSessions()

      if (this.activeSigningKeyType) {
        this.activeSigningKeyType = null
        this.emitUpdate()
      }
    })

    await this.signAndBroadcastPromise
  }

  /**
   * Bookkeeping for the gas tank, which the broadcast does not depend on. It is
   * deliberately not awaited and never allowed to throw: it runs between the
   * transactions of a batch, where anything escaping it would stop the rest of the
   * batch from being sent - and the transactions before it cannot be taken back.
   */
  #recordEoaTxnForGasTank(chainId: bigint, rawTxn: string) {
    const onFailedToRecord = (e: any) => {
      console.log('failed to record EOA txn to relayer', chainId)

      console.log(e)
    }

    try {
      this.#callRelayer(`/v2/eoaSubmitTxn/${chainId}`, 'POST', { rawTxn }).catch(onFailedToRecord)
    } catch (e: any) {
      onFailedToRecord(e)
    }
  }

  #hwCleanup() {
    this.hardwareWalletSigningRequest = null
    this.activeSigningKeyType = null

    const paidByKeyType = this.accountOp.gasFeePayment?.paidByKeyType
    const uniqueSigningKeys = [...new Set([this.accountOp.signingKeyType, paidByKeyType])]

    // Call the cleanup method for each unique signing key type
    uniqueSigningKeys.forEach((keyType) => {
      if (!keyType || keyType === 'internal') return

      this.#externalSignerControllers[keyType]?.signingCleanup?.()
    })
  }

  /**
   * One account op can take several signatures from the same key, and a device that
   * unlocks with a PIN asks for it before each. Marking where the signing starts and
   * ends lets it keep the PIN for that long. Only the boundaries reach it, never the PIN.
   */
  #beginPinSessions() {
    Object.values(this.#externalSignerControllers).forEach((c) => c?.beginPinSession?.())
  }

  #endPinSessions() {
    Object.values(this.#externalSignerControllers).forEach((c) => c?.endPinSession?.())
  }

  get isSignInProgress() {
    return !!this.signPromise
  }

  get isBroadcastInProgress() {
    return !!this.broadcastPromise
  }

  get isSignAndBroadcastInProgress() {
    return !!this.signAndBroadcastPromise
  }

  throwBroadcastAccountOp({
    message: humanReadableMessage,
    error: _err,
    accountState,
    provider = undefined,
    network = undefined
  }: {
    message?: string
    error?: Error | EmittableError | ExternalSignerError
    accountState?: AccountOnchainState
    provider?: RPCProvider
    network?: Network
  }) {
    const originalMessage = _err?.message
    let message = humanReadableMessage
    let isReplacementFeeLow = false
    // When the broadcast fails only because the network fee changed and we
    // auto-updated the gas prices, we surface a soft confirmation modal instead
    // of a scary error toast (see gasFeeChangedConfirmationRequired).
    let softFeeUpdateConfirmation = false

    this.broadcastStatus = 'ERROR'
    this.forceEmitUpdate()
    this.broadcastStatus = 'INITIAL'
    this.forceEmitUpdate()

    const isRawTxnBroadcast = RAW_TXN_BROADCAST_OPTIONS.includes(
      this.accountOp.gasFeePayment?.broadcastOption ?? ''
    )

    if (originalMessage) {
      // Outside a speed-up, a txn this device doesn't know (e.g. from another app) holds the nonce.
      // The fee is left as is, as a higher one would replace that txn
      if (isRawTxnBroadcast && !this.#replacement && isReplacementRefused(_err)) {
        message =
          'Another transaction from this account is still waiting to be confirmed. Wait for it to finish, then try again.'
      } else if (originalMessage.includes('replacement fee too low')) {
        // if custom gas prices have been set, show the original error
        if (!this.hasCustomGasPrices) {
          message =
            'Replacement fee is insufficient. Fees have been automatically adjusted so please try submitting your transaction again.'
          isReplacementFeeLow = true
          this.#simulateAndEstimateOrSimulateInterval.restart({ runImmediately: true })
        }
      } else if (originalMessage.includes('INSUFFICIENT_PRIVILEGE')) {
        message = accountState?.isV2
          ? 'Broadcast failed because of a pending transaction. Please try again'
          : 'Signer key not supported on this network'
        this.#accounts
          .updateAccountState(this.accountOp.accountAddr, 'pending', [this.accountOp.chainId], {
            force: true
          })
          .then(() => this.#simulateAndEstimateOrSimulateInterval.restart({ runImmediately: true }))
          .catch((e) => e)
      } else if (isUnderpriced(getBroadcastServiceErrorMessage(_err))) {
        // Checked against the service's own message only, so a bundler error that merely
        // echoes the user operation (with its fee fields) isn't mistaken for a fee change
        // and the user isn't stuck in a "Gas fee updated" loop for an error a retry can't fix
        if (!this.hasCustomGasPrices) message = 'Transaction fees changed. Please try again'
        else message = originalMessage

        if (!this.hasCustomGasPrices) {
          this.#requestGasFeeChangedConfirmation()

          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          this.#silentGasPriceUpdate()

          this.#simulateAndEstimateOrSimulateInterval.restart({ runImmediately: true })

          // The fee was auto-updated, so don't alarm the user with a red error
          // toast. Ask them to confirm the new fee and continue instead.
          softFeeUpdateConfirmation = true
        }
      } else if (
        originalMessage.includes('INVALID_ACCOUNT_NONCE') ||
        originalMessage.includes('user nonce') ||
        isNonceTooLow(_err)
      ) {
        message = 'Pending transaction detected. Please try again in a few seconds'
        this.#accounts
          .updateAccountState(this.accountOp.accountAddr, 'pending', [this.accountOp.chainId], {
            force: true
          })
          .then(() => this.#simulateAndEstimateOrSimulateInterval.restart({ runImmediately: true }))
          .catch((e) => e)
      }
    }

    if (!message) {
      message = getHumanReadableBroadcastError(_err || new Error('')).message

      // if the message states that the paymaster doesn't have sufficient amount,
      // add it to the failedPaymasters to disable it until a top-up is made
      if (message.includes(insufficientPaymasterFunds) && provider && network) {
        failedPaymasters.addInsufficientFunds(provider, network).then(() => {
          this.#simulateAndEstimateOrSimulateInterval.restart({ runImmediately: true })
        })
      }
      if (message.includes('the selected fee is too low') && !this.hasCustomGasPrices) {
        this.#requestGasFeeChangedConfirmation()

        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        this.#silentGasPriceUpdate()
        this.#simulateAndEstimateOrSimulateInterval.restart({ runImmediately: true })
        softFeeUpdateConfirmation = true
        message = 'Transaction fees changed. Please try again'
      }
    }

    // To enable another try for signing in case of broadcast fail
    // broadcast is called in the FE only after successful signing
    this.updateStatus(SigningStatus.ReadyToSign, isReplacementFeeLow)
    // The transaction being sped up was processed meanwhile, which is why the broadcast failed.
    // The status already tells the user there's no need to speed up, so the error isn't shown
    const isSpeedUpNotNeeded = this.status?.type === SigningStatus.SpeedUpNotNeeded

    if (this.#onBroadcastFailed) {
      this.#onBroadcastFailed(this.#accountOp)
    }

    this.emitError({
      // Keep the report for Sentry/logging, but don't show a toast when we're
      // handling this softly via the "Gas fee updated" confirmation modal,
      // when the speed up is no longer needed, or when the user cancelled the signing
      // (the device's rejection that follows isn't an error to them).
      level:
        softFeeUpdateConfirmation || isSpeedUpNotNeeded
          ? 'silent'
          : this.#getSigningErrorLevel(isRejectedOnDevice(_err)),
      message,
      error: _err || new Error(message),
      sendCrashReport: _err && 'sendCrashReport' in _err ? _err.sendCrashReport : undefined
    })

    // signAndBroadcastPromise may clear before a debounced UI update is sent.
    // Force-emit so gasFeeChangedConfirmationRequired reliably reaches the UI.
    if (softFeeUpdateConfirmation) {
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      this.forceEmitUpdate()
    }

    throw new Error(message) // so that broadcast resolves with an error status
  }

  canUpdate(): boolean {
    return !this.status || noStateUpdateStatuses.indexOf(this.status.type) === -1
  }

  setDiscoveryStatus(status: TraceCallDiscoveryStatus) {
    this.traceCallDiscoveryStatus = status

    // emit an update on done/failed to sync&show the final banners
    if (status === TraceCallDiscoveryStatus.Done || status === TraceCallDiscoveryStatus.Failed) {
      this.emitUpdate()
    }
  }

  /**
   * Dismisses the soft "Gas fee updated" confirmation without retrying the
   * broadcast (e.g. when the user cancels the modal). The controller stays in
   * ReadyToSign so the user can still adjust and submit again manually.
   */
  dismissGasFeeChangedConfirmation() {
    if (!this.gasFeeChangedConfirmationRequired) return

    this.gasFeeChangedConfirmationRequired = false
    this.previousFee = null
    this.emitUpdate()
  }

  /**
   * Unbrick mechanism.
   * Use this only when you are sure there's no way to continue, or
   * a promise waiting to resolve that might change the state
   */
  #resetToReadyToSign() {
    this.signPromise = undefined
    this.broadcastPromise = undefined
    this.signAndBroadcastPromise = undefined
    this.status = { type: SigningStatus.ReadyToSign }
    this.#hwCleanup()
  }

  #setIsWaitingForPreviousTxn(isWaiting: boolean) {
    this.isWaitingForPreviousTxn = isWaiting
    this.emitUpdate()
  }

  cancelSignReq() {
    // Before the reset, as it rejects the request waiting on the device right away
    this.#isSigningCancelledByUser = true
    this.#resetToReadyToSign()
    this.emitUpdate()
    this.#checkReplacementStillNeeded()
  }

  /**
   * Winds a broadcast up. The calls that went out are done with, so only the ones left
   * unsigned stay on the op and the controller goes back to where it was before
   * signing, ready for them. Its status has to be put back first: while it is signing,
   * every update to the op is frozen and the calls would not go in.
   *
   * Returns the calls still waiting to be signed, so the caller can tell whether the
   * request is finished with or has to stay.
   */
  cleanupAfterBroadcast(sentCallIds: Call['id'][]): Call[] {
    const notSentCalls = this.accountOp.calls.filter((call) => !sentCallIds.includes(call.id))

    this.#resetToReadyToSign()

    if (!notSentCalls.length) {
      this.emitUpdate()

      return notSentCalls
    }

    // Part of a Replace went out, so Activity holds the nonce it took. Sending the rest with the
    // same nonce would collide with it, so the rest is a normal op held behind the sent part
    const hasSentPartOfReplace =
      this.#replacement?.kind === 'newCalls' && notSentCalls.length < this.accountOp.calls.length
    if (hasSentPartOfReplace) this.#leaveReplaceMode()

    this.update({ accountOpData: { calls: notSentCalls }, hasNewEstimation: hasSentPartOfReplace })

    return notSentCalls
  }

  get type() {
    return this.#type
  }

  get delegatedContract(): Hex | null {
    if (!this.#accounts.accountStates[this.account.addr]) return null
    if (!this.#accounts.accountStates[this.account.addr]![this.#network.chainId.toString()])
      return null
    return this.#accounts.accountStates[this.account.addr]![this.#network.chainId.toString()]!
      .delegatedContract
  }

  get banners(): SignAccountOpBanner[] {
    const banners: SignAccountOpBanner[] = []

    const visualizations = this.humanization.flatMap((call) =>
      flattenHumanizerVisualizations(call.fullVisualization)
    )

    // Keep only token/address types AND ensure uniqueness by address
    const addressVisualizations = Array.from(
      new Map(
        visualizations
          .filter((v) => (v.type === 'token' || v.type === 'address') && v.address)
          .map((v) => [v.address, v]) // key: address → value: visualization
      ).values()
    )

    const blacklistedItems = addressVisualizations.filter((v) => v.verification === 'BLACKLISTED')

    if (blacklistedItems.length) {
      banners.push({
        id: 'blacklisted-addresses-error-banner',
        type: 'error',
        title: 'Potentially harmful transaction',
        text: getScamDetectedText(blacklistedItems)
      })
    } else {
      const hasFailedToGet = visualizations.some(
        (v) => (v.type === 'token' || v.type === 'address') && v.verification === 'FAILED_TO_GET'
      )

      if (hasFailedToGet) {
        banners.push({
          id: 'blacklisted-addresses-warning-banner',
          type: 'warning',
          title: 'Safety check unavailable',
          text: "We couldn't check the addresses or tokens in this transaction for malicious activity. Proceed with caution."
        })
      }
    }

    const dappVerificationBanner = this.#getDappVerificationBanner()
    if (dappVerificationBanner) banners.push(dappVerificationBanner)

    // In the one-click transfer and swap & bridge flows the user entered the amount in the wallet
    // themselves, so the warning tells them nothing new. Bridging is also where it's least accurate
    const isOneClickFlow =
      this.#type === 'one-click-transfer' || this.#type === 'one-click-swap-and-bridge'
    const significantBalanceDecreaseWarning = isOneClickFlow
      ? null
      : getSignificantBalanceDecreaseWarning(
          this.#portfolio.getAccountPortfolioState(this.accountOp.accountAddr),
          this.accountOp.chainId,
          this.traceCallDiscoveryStatus
        )
    if (significantBalanceDecreaseWarning) {
      banners.push({
        id: significantBalanceDecreaseWarning.id,
        type: 'warning',
        title: significantBalanceDecreaseWarning.title,
        text: significantBalanceDecreaseWarning.text || significantBalanceDecreaseWarning.title,
        secondaryText: significantBalanceDecreaseWarning.secondaryText
      })
    }

    // Shown on the simulation's "Assets in" card, which marks the tokens they're about
    if (this.incomingTokenSaleRisks.some((risk) => risk.kind === 'cannot-sell')) {
      banners.push({
        id: WARNINGS.incomingTokenCannotBeSold.id,
        type: 'error',
        title: WARNINGS.incomingTokenCannotBeSold.title,
        text: WARNINGS.incomingTokenCannotBeSold.text || WARNINGS.incomingTokenCannotBeSold.title
      })
    }
    if (this.incomingTokenSaleRisks.some((risk) => risk.kind === 'high-sell-fee')) {
      banners.push({
        id: WARNINGS.incomingTokenHighSellFee.id,
        type: 'warning',
        title: WARNINGS.incomingTokenHighSellFee.title,
        text: WARNINGS.incomingTokenHighSellFee.text || WARNINGS.incomingTokenHighSellFee.title
      })
    }

    const safeDelegateCallWarning = getSafeDelegateCallWarning(this.accountOp)
    if (safeDelegateCallWarning) {
      banners.push({
        id: safeDelegateCallWarning.id,
        type: 'warning',
        title: safeDelegateCallWarning.title,
        text: safeDelegateCallWarning.text || safeDelegateCallWarning.title
      })
    }

    if (this.#safeTxNotShownAsCallsWarning) {
      banners.push({
        id: this.#safeTxNotShownAsCallsWarning.id,
        type: 'warning',
        title: this.#safeTxNotShownAsCallsWarning.title,
        text: this.#safeTxNotShownAsCallsWarning.text || this.#safeTxNotShownAsCallsWarning.title
      })
    }

    const safeGasRefundWarning = getSafeGasRefundWarning(this.accountOp)
    if (safeGasRefundWarning) {
      banners.push({
        id: safeGasRefundWarning.id,
        type: 'warning',
        title: safeGasRefundWarning.title,
        text: safeGasRefundWarning.text || safeGasRefundWarning.title
      })
    }

    return banners
  }

  get canAccountBroadcastByItself(): boolean {
    return this.baseAccount.canBroadcastByItself()
  }

  /**
   * The gas prices the custom fee options start from. They are the custom gas prices when the
   * user has set them. Otherwise they are the network gas prices of the selected fee option, which
   * differ from gasPrices only with the `rpcWithBundlerFallback` strategy
   * (see BaseAccount.getGasPriceFetchStrategy)
   */
  get selectedOptionGasPrices(): GasSpeeds | undefined {
    if (this.customGasPrices) return this.customGasPrices

    if (!this.selectedOption) return this.#applyReplacementMinFees(this.gasPrices)

    const broadcastOption = this.baseAccount.getBroadcastOption(this.selectedOption, {
      op: this.accountOp,
      isSponsored: this.isSponsored
    })

    // Raised like the fee speeds, so the advanced options don't start below the speed up minimum
    return this.#applyReplacementMinFees(
      this.#shouldUseRpcGasPrices(broadcastOption) ? this.rpcGasPrices : this.gasPrices
    )
  }

  get canSetCustomGasPrices(): boolean {
    if (!this.selectedOption) return false

    return this.baseAccount.canSetCustomGasPrices(this.selectedOption)
  }

  get canSetCustomGas(): boolean {
    if (!this.selectedOption) return false

    return this.baseAccount.canSetCustomGas(this.selectedOption, this.accountOp)
  }

  get isErc4337Enabled(): boolean {
    return this.#featureFlags.isFeatureEnabled('erc4337')
  }

  get canEnableErc4337(): boolean {
    return !this.isErc4337Enabled && this.baseAccount.canUseErc4337()
  }

  get threshold(): number {
    const accountState =
      this.#accounts.accountStates[this.account.addr]![this.#network.chainId.toString()]
    if (!accountState) return 0
    return accountState.threshold
  }

  get canBroadcast() {
    if (!this.account.safeCreation) return true
    if (this.accountOp.meta?.isSafeDeploy) return true
    // Fully signed already. It keeps the nonce of the transaction it replaces on purpose,
    // even if the account state has already moved past it
    if (this.#isSignedSafeSpeedUp) return true

    const accountState =
      this.#accounts.accountStates[this.account.addr]?.[this.#network.chainId.toString()]
    const { nonce } = this.accountOp
    if (
      nonce !== null &&
      (!accountState ||
        nonce < accountState.nonce ||
        this.#isSafeNonceAhead(nonce, accountState.nonce))
    )
      return false
    // The owners can still sign behind a pending transaction, only executing waits for it.
    // On Ethereum the state is read at the pending block, so the nonce check above can pass.
    // Not while replacing that transaction, as this one goes through in its place
    if (this.#earlierPending && this.#replacement?.kind !== 'newCalls') return false

    // if the threshold is 1 and there's only 1 imported key, allow quick broadcast
    if (this.#canSafeQuickBroadcast) return true

    return (this.accountOp.signed || []).length >= this.threshold
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      isInitialized: this.isInitialized,
      type: this.type,
      readyToSign: this.readyToSign,
      safetyChecksLoading: this.safetyChecksLoading,
      accountKeyStoreKeys: this.accountKeyStoreKeys,
      safeSmartAccountOwners: this.safeSmartAccountOwners,
      feePayerKeyStoreKeys: this.feePayerKeyStoreKeys,
      feeToken: this.feeToken,
      feeTokenPreference: this.feeTokenPreference,
      pendingFeeTokenPreference: this.pendingFeeTokenPreference,
      speedOptions: this.speedOptions,
      feeSpeeds: this.feeSpeeds,
      hasCustomGasPrices: this.hasCustomGasPrices,
      selectedOption: this.selectedOption,
      account: this.account,
      errors: this.errors,
      gasSavedUSD: this.gasSavedUSD,
      unpricedNativeTokenSymbol: this.unpricedNativeTokenSymbol,
      delegatedContract: this.delegatedContract,
      accountOp: this.accountOp,
      humanization: this.humanization,
      isSignInProgress: this.isSignInProgress,
      isBroadcastInProgress: this.isBroadcastInProgress,
      isSignAndBroadcastInProgress: this.isSignAndBroadcastInProgress,
      banners: this.banners,
      canAccountBroadcastByItself: this.canAccountBroadcastByItself,
      earlierPendingAccountOp: this.earlierPendingAccountOp,
      isReplacedPendingAccountOpProcessed: this.isReplacedPendingAccountOpProcessed,
      selectedOptionGasPrices: this.selectedOptionGasPrices,
      canSetCustomGasPrices: this.canSetCustomGasPrices,
      canSetCustomGas: this.canSetCustomGas,
      isErc4337Enabled: this.isErc4337Enabled,
      canEnableErc4337: this.canEnableErc4337,
      threshold: this.threshold,
      canBroadcast: this.canBroadcast,
      canChangeSigningKey: this.canChangeSigningKey,
      isFeePayerNotLinkedToSafe: this.isFeePayerNotLinkedToSafe,
      isSafeFeePayerChoiceRequired: this.isSafeFeePayerChoiceRequired,
      isCollectingSafeSignatureOnly: this.isCollectingSafeSignatureOnly,
      hasSafeApiFailed: this.hasSafeApiFailed,
      hardwareWalletSigningRequest: this.hardwareWalletSigningRequest,
      activeSigningKeyType: this.activeSigningKeyType,
      safeEip712Data: this.safeEip712Data,
      gasFeeChangedConfirmationRequired: this.gasFeeChangedConfirmationRequired,
      previousFee: this.previousFee,
      signingAuthRequirement: this.signingAuthRequirement
    }
  }
}
