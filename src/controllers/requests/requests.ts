import { ethErrors } from 'eth-rpc-errors'
import {
  getAddress,
  getBigInt,
  hexlify,
  isAddress,
  TypedDataDomain,
  TypedDataField,
  ZeroAddress
} from 'ethers'
import { v4 as uuidv4 } from 'uuid'
import { hashTypedData, isHex } from 'viem'

import { BindedRelayerCall } from '@/libs/relayerCall/relayerCall'
import { SwapAndBridgeFormStatus } from '@/libs/swapAndBridge/constants'

import EmittableError from '../../classes/EmittableError'
import { isWcOriginUnverified } from '../../classes/session'
import SwapAndBridgeError from '../../classes/SwapAndBridgeError'
import { ACCOUNT_STATE_FETCH_FALLBACK_TIMEOUT_MS } from '../../consts/account'
import {
  SAFE_DEPLOYMENT_PREPARATION_FAILED_MESSAGE,
  SAFE_DEPLOYMENT_UNAVAILABLE_MESSAGE,
  SAFE_NETWORKS
} from '../../consts/safe'
import { MAX_DAPP_CALLS_PER_REQUEST } from '../../consts/safeguards/dappRequestSpam'
import { Account, IAccountsController, SafeAccountCreation } from '../../interfaces/account'
import { IActivityController } from '../../interfaces/activity'
import { AutoLoginStatus, IAutoLoginController } from '../../interfaces/autoLogin'
import { Banner } from '../../interfaces/banner'
import { IContractInfoController } from '../../interfaces/contractInfo'
import {
  Dapp,
  DAPP_VERIFICATION_BANNER_IDS,
  DappProviderRequest,
  DappVerificationBanner,
  IDappsController
} from '../../interfaces/dapp'
import { IErc7730Controller } from '../../interfaces/erc7730'
import { IEventEmitterRegistryController, Statuses } from '../../interfaces/eventEmitter'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { Hex } from '../../interfaces/hex'
import { ExternalSignerController, IKeystoreController } from '../../interfaces/keystore'
import { INetworksController, Network } from '../../interfaces/network'
import { IPhishingController } from '../../interfaces/phishing'
import { Platform } from '../../interfaces/platform'
import { IPortfolioController } from '../../interfaces/portfolio'
import { IPrivacyPoolsController } from '../../interfaces/privacyPools'
import { IProvidersController } from '../../interfaces/provider'
import { BuildRequest, IRequestsController } from '../../interfaces/requests'
import { ISafeController, SafeDeploymentRequestError } from '../../interfaces/safe'
import { ISelectedAccountController } from '../../interfaces/selectedAccount'
import { IStorageController } from '../../interfaces/storage'
import {
  ISwapAndBridgeController,
  SwapAndBridgeActiveRoute,
  SwapAndBridgeQuote,
  SwapAndBridgeSendTxRequest
} from '../../interfaces/swapAndBridge'
import { ITransactionManagerController } from '../../interfaces/transactionManager'
import { ITransferController, TransferNft } from '../../interfaces/transfer'
import {
  FocusWindowParams,
  IUiController,
  REQUEST_VIEW_TYPE,
  WindowProps
} from '../../interfaces/ui'
import {
  CallsUserRequest,
  CallsUserRequestParams,
  CallsWaitingAccountSwitch,
  DappCallsRequestParams,
  DappRequestQueueItem,
  HeldDappRequest,
  OpenRequestWindowParams,
  PendingDappPromise,
  PendingUserRequest,
  PlainTextMessageUserRequest,
  RequestExecutionType,
  RequestPosition,
  SignUserRequest,
  SiweMessageUserRequest,
  SwapAndBridgeRequest,
  SwitchAccountRequest,
  TransferRequest,
  TypedMessageUserRequest,
  UserRequest,
  UserRequestWaitingAccountSwitch,
  WalletAddEthereumChainRequest
} from '../../interfaces/userRequest'
import { BaseAccount } from '../../libs/account/BaseAccount'
import { getBaseAccount } from '../../libs/account/getBaseAccount'
import { AccountOp, getAccountOpNonce, isSafeRejectionCall } from '../../libs/accountOp/accountOp'
import { toCancelAccountOp } from '../../libs/accountOp/cancel'
import { AccountOpStatus } from '../../libs/accountOp/types'
import {
  getAccountOpBanners,
  getDappUserRequestsBanners,
  getSafeMessageRequestBanners
} from '../../libs/banners/banners'
import { getDappIdsFromUserRequest } from '../../libs/dapps/dappRequestSpam'
import { isAccountAllowedForDapp, isSigningAuthPlatform } from '../../libs/dapps/helpers'
import { getAmbirePaymasterService, getPaymasterService } from '../../libs/erc7677/erc7677'
import { getShouldSimulateInTheBackground } from '../../libs/main/main'
import { networkChainIdToHex } from '../../libs/networks/networks'
import { TokenResult } from '../../libs/portfolio'
import { PortfolioRewardsResult } from '../../libs/portfolio/interfaces'
import { readPrivacyPoolsRagequit } from '../../libs/privacyPools/ragequit'
import {
  buildSwitchAccountUserRequest,
  dappRequestMethodToRequestKind,
  getCallsUserRequestsByNetwork,
  isSignedSafeCallsRequest,
  isSignRequest,
  isWaitingForSafeDeployment,
  messageOnNewRequest
} from '../../libs/requests/requests'
import { parse } from '../../libs/richJson/richJson'
import { getSafeTxn, isSameSafeTx, toSafeTx } from '../../libs/safe/helpers'
import {
  findDeployData,
  getSafeDeploymentCall,
  hasCompleteSafeCreationData
} from '../../libs/safe/safe'
import {
  AMBIRE_OPERATION_SIGNING_NOT_ALLOWED_MESSAGE,
  isCallToSelfOrAmbireOp
} from '../../libs/signMessage/signMessage'
import { getSwapAndBridgeRequestParams } from '../../libs/swapAndBridge/swapAndBridge'
import {
  getClaimWalletRequestParams,
  getIntentRequestParams,
  getMintVestingRequestParams,
  getNftTransferRequestParams,
  getTransferRequestParams
} from '../../libs/transfer/userRequest'
import { generateUuid } from '../../utils/uuid'
import { AutoLoginController } from '../autoLogin/autoLogin'
import EventEmitter from '../eventEmitter/eventEmitter'
import { SignAccountOpController } from '../signAccountOp/signAccountOp'
import { SignAccountOpPreferenceController } from '../signAccountOp/signAccountOpPreference'
import { TxnReplacement } from '../signAccountOp/txnReplacement'

import type { EIP712TypedData, SafeMultisigTransactionResponse } from '@safe-global/types-kit'
import type { SubmittedAccountOp } from '../../libs/accountOp/submittedAccountOp'
import type { Call } from '../../libs/accountOp/types'
import type { OnBroadcastFailed, OnBroadcastSuccess } from '../signAccountOp/types'

const STATUS_WRAPPED_METHODS = {
  buildSwapAndBridgeUserRequest: 'INITIAL'
} as const

/** How long a resolved transitional request stays, so the app request it was blocking can arrive */
const TRANSITIONAL_REQUEST_REMOVAL_DELAY_MS = 300

/** Dapp requests whose screen warns about the app, without a signing controller doing it */
const DAPP_VERIFICATION_REQUEST_KINDS: UserRequest['kind'][] = [
  'walletAddEthereumChain',
  'walletWatchAsset',
  'ethGetEncryptionPublicKey',
  'ethDecrypt'
]

const SAFE_DEPLOYMENT_NOT_CONFIRMED_MESSAGE =
  'Your Safe account is still being activated on this network. Wait a moment, then try again.'
const SAFE_DEPLOYMENT_FAILED_MESSAGE =
  "Activating your Safe account failed, so this request can't be completed."
const SAFE_DEPLOYMENT_STUCK_MESSAGE =
  'Activating your Safe account is taking too long, so this transaction was cancelled. Please try again.'

const MESSAGE_ACCOUNT_NOT_IN_WALLET_ERROR =
  "This app asked to sign a message with an account that isn't in your wallet."

/**
 * The id a call gets when it's added to a request. Swap & bridge calls keep theirs, as it's made
 * from their active route ID and it's how each swap in a batch is tracked once the batch is sent.
 * Every other call gets a new one; dApps can't set `activeRouteId`, so theirs always do too.
 */
const getRequestCallId = (call: Call): string =>
  call.activeRouteId && call.id ? call.id : uuidv4()

/** Whether both lists make the same calls, ignoring the ids the wallet gives them */
const haveSameCalls = (calls: Call[], otherCalls: Call[]): boolean =>
  calls.length === otherCalls.length &&
  calls.every((call, i) => {
    const otherCall = otherCalls[i]!

    return (
      call.to?.toLowerCase() === otherCall.to?.toLowerCase() &&
      BigInt(call.value) === BigInt(otherCall.value) &&
      call.data.toLowerCase() === otherCall.data.toLowerCase()
    )
  })

type SafeDeploymentRequestResult =
  | { success: false; error: SafeDeploymentRequestError }
  | { success: true; alreadyDeployed: boolean }

/**
 * The RequestsController is responsible for building and managing different user request types (within a request window).
 * Prior to v2.66.0, all request logic resided in the MainController. To improve scalability, readability,
 * and testability, this logic was encapsulated in this dedicated controller.
 *
 * After being opened, the request window will remain visible to the user until all requests are resolved or rejected,
 * or until the user forcefully closes the window using the system close icon (X).
 * After the request window is closed all pending/unresolved requests will be removed except for the requests of type 'calls' to allow batching to an already existing ones.
 */
export class RequestsController extends EventEmitter implements IRequestsController {
  #eventEmitterRegistry?: IEventEmitterRegistryController

  #relayerUrl: string

  #callRelayer: BindedRelayerCall

  #portfolio: IPortfolioController

  #featureFlags: IFeatureFlagsController

  #platform: Platform

  #externalSignerControllers: Partial<{
    internal: ExternalSignerController
    trezor: ExternalSignerController
    ledger: ExternalSignerController
    lattice: ExternalSignerController
  }>

  #activity: IActivityController

  #phishing: IPhishingController

  #dapps: IDappsController

  #erc7730: IErc7730Controller

  #contractInfo: IContractInfoController

  #accounts: IAccountsController

  #networks: INetworksController

  #providers: IProvidersController

  #storage: IStorageController

  #signAccountOpPreference: SignAccountOpPreferenceController

  #selectedAccount: ISelectedAccountController

  #keystore: IKeystoreController

  #transfer: ITransferController

  #swapAndBridge: ISwapAndBridgeController

  #transactionManager?: ITransactionManagerController

  #ui: IUiController

  #safe: ISafeController

  #autoLogin: IAutoLoginController

  #getDapp: (id: string) => Promise<Dapp | undefined>

  #updateSelectedAccountPortfolio: (networks?: Network[]) => Promise<void>

  #addTokensToBeLearned: (tokenAddresses: string[], chainId: bigint) => void

  #onSetCurrentUserRequest: (currentUserRequest: UserRequest | null) => void

  #onBroadcastSuccess: OnBroadcastSuccess

  #onBroadcastFailed: OnBroadcastFailed

  #privacyPools: IPrivacyPoolsController

  userRequests: UserRequest[] = []

  userRequestsWaitingAccountSwitch: UserRequestWaitingAccountSwitch[] = []

  requestWindow: {
    windowProps: WindowProps
    openWindowPromise?: Promise<WindowProps>
    focusWindowPromise?: Promise<WindowProps>
    closeWindowPromise?: Promise<void>
    loaded: boolean
    pendingMessage: {
      message: string
      options?: {
        timeout?: number
        type?: 'error' | 'success' | 'info' | 'warning'
        sticky?: boolean
      }
    } | null
  } = {
    windowProps: null,
    loaded: false,
    pendingMessage: null
  }

  #currentUserRequest: UserRequest | null = null

  /**
   * App requests that would collide with one another, waiting their turn behind the one being
   * built, keyed by what they collide on.
   */
  #dappRequestQueues = new Map<string, DappRequestQueueItem[]>()

  #safeDeploymentRequestsInFlight = new Map<string, Promise<SafeDeploymentRequestResult>>()

  /**
   * Speed ups still being built, keyed by the chain and the pending transaction they replace.
   * Building one waits on the network, and it's in `userRequests` only once that's done, so
   * without this, pressing Speed up again meanwhile would build a second speed up
   */
  #speedUpsBeingBuilt = new Set<string>()

  /**
   * Requests that have been built and are about to be added. Prevents opening and closing
   * the request window in a quick succession.
   */
  #userRequestsBeingAdded = 0

  /**
   * Requests that can't be added yet, because building them needs async work first (an app's
   * transaction waits for the account state). The request window shows a loader for them. If the
   * user closes it meanwhile, the request is handled as closed once it is built.
   */
  #pendingUserRequests: PendingUserRequest[] = []

  /** Whether the request window shows a loader, as an app's transaction is still being built */
  get hasPendingUserRequest() {
    return this.#pendingUserRequests.some((p) => !p.isClosed)
  }

  /**
   * Set only while the wallet is closing a request window itself. Closing it fires
   * `windowRemoved`, which is the same event the user closing the window produces, so without
   * this the two are indistinguishable and the apps that were waiting look like they were
   * refused. Scoped to the close in flight - see `closeRequestWindow`.
   */
  #isWalletInitiatedClose = false

  /**
   * App requests for a disabled network, keyed by the id of the request asking the user to turn
   * it on. Kept unbuilt, as nothing can be built for a disabled network, and built once it is on.
   */
  #dappRequestsWaitingNetworkEnable = new Map<
    UserRequest['id'],
    { chainId: bigint; heldRequests: HeldDappRequest[] }
  >()

  private shouldSimulateAccountOps = true

  get currentUserRequest() {
    return this.#currentUserRequest
  }

  set currentUserRequest(val: UserRequest | null) {
    this.#currentUserRequest = val
    this.#onSetCurrentUserRequest(val)
  }

  /**
   * The first Safe nonce not taken by a transaction this device sent that the RPC may not count
   * yet, nor by another queued (not yet sent) request.
   */
  #getFirstFreeNonce(accountAddr: string, chainId: bigint, accountStateNonce: bigint): bigint {
    const startNonce = this.#activity.getNextNonce(
      accountAddr,
      chainId,
      'account',
      accountStateNonce
    )
    const queuedNonces = this.userRequests.reduce<bigint[]>((nonces, request) => {
      if (
        request.kind !== 'calls' ||
        request.meta.isSafeDeploy ||
        !request.signAccountOp.account.safeCreation ||
        request.signAccountOp.accountOp.accountAddr !== accountAddr ||
        request.signAccountOp.accountOp.chainId !== chainId
      )
        return nonces

      const nonce = getAccountOpNonce(request.signAccountOp.accountOp)
      if (nonce !== null) nonces.push(nonce)
      return nonces
    }, [])

    let firstFreeNonce = startNonce
    while (queuedNonces.includes(firstFreeNonce)) firstFreeNonce += 1n
    return firstFreeNonce
  }

  statuses: Statuses<keyof typeof STATUS_WRAPPED_METHODS> = STATUS_WRAPPED_METHODS

  // Holds the initial load promise, so that one can wait until it completes
  initialLoadPromise?: Promise<void>

  constructor({
    eventEmitterRegistry,
    relayerUrl,
    callRelayer,
    portfolio,
    featureFlags,
    platform,
    externalSignerControllers,
    activity,
    phishing,
    dapps,
    erc7730,
    contractInfo,
    accounts,
    networks,
    providers,
    storage,
    signAccountOpPreference,
    selectedAccount,
    keystore,
    transfer,
    swapAndBridge,
    transactionManager,
    safe,
    ui,
    autoLogin,
    getDapp,
    updateSelectedAccountPortfolio,
    addTokensToBeLearned,
    onSetCurrentUserRequest,
    onBroadcastSuccess,
    onBroadcastFailed,
    privacyPools,
    shouldSimulateAccountOps = true
  }: {
    eventEmitterRegistry?: IEventEmitterRegistryController
    relayerUrl: string
    callRelayer: BindedRelayerCall
    portfolio: IPortfolioController
    featureFlags: IFeatureFlagsController
    platform: Platform
    externalSignerControllers: Partial<{
      internal: ExternalSignerController
      trezor: ExternalSignerController
      ledger: ExternalSignerController
      lattice: ExternalSignerController
    }>
    activity: IActivityController
    phishing: IPhishingController
    dapps: IDappsController
    erc7730: IErc7730Controller
    contractInfo: IContractInfoController
    accounts: IAccountsController
    networks: INetworksController
    providers: IProvidersController
    storage: IStorageController
    signAccountOpPreference: SignAccountOpPreferenceController
    selectedAccount: ISelectedAccountController
    keystore: IKeystoreController
    transfer: ITransferController
    swapAndBridge: ISwapAndBridgeController
    transactionManager?: ITransactionManagerController
    ui: IUiController
    safe: ISafeController
    autoLogin: IAutoLoginController
    getDapp: (id: string) => Promise<Dapp | undefined>
    updateSelectedAccountPortfolio: (networks?: Network[]) => Promise<void>
    addTokensToBeLearned: (tokenAddresses: string[], chainId: bigint) => void
    onSetCurrentUserRequest: (currentUserRequest: UserRequest | null) => void
    onBroadcastSuccess: OnBroadcastSuccess
    onBroadcastFailed: OnBroadcastFailed
    privacyPools: IPrivacyPoolsController
    shouldSimulateAccountOps?: boolean
  }) {
    super(eventEmitterRegistry)

    this.#eventEmitterRegistry = eventEmitterRegistry
    this.#relayerUrl = relayerUrl
    this.#callRelayer = callRelayer
    this.#portfolio = portfolio
    this.#featureFlags = featureFlags
    this.#platform = platform
    this.#externalSignerControllers = externalSignerControllers
    this.#activity = activity
    this.#phishing = phishing
    this.#dapps = dapps
    this.#erc7730 = erc7730
    this.#contractInfo = contractInfo
    this.#accounts = accounts
    this.#networks = networks
    this.#providers = providers
    this.#storage = storage
    this.#signAccountOpPreference = signAccountOpPreference
    this.#selectedAccount = selectedAccount
    this.#keystore = keystore
    this.#transfer = transfer
    this.#swapAndBridge = swapAndBridge
    this.#transactionManager = transactionManager
    this.#ui = ui
    this.#safe = safe
    this.#autoLogin = autoLogin
    this.#getDapp = getDapp
    this.#updateSelectedAccountPortfolio = updateSelectedAccountPortfolio
    this.#addTokensToBeLearned = addTokensToBeLearned
    this.#onSetCurrentUserRequest = onSetCurrentUserRequest
    this.#onBroadcastSuccess = onBroadcastSuccess
    this.#onBroadcastFailed = onBroadcastFailed
    this.#privacyPools = privacyPools
    this.shouldSimulateAccountOps = shouldSimulateAccountOps

    // `currentRequestDappVerificationBanners` is derived from DappsController state (the dapp
    // verification status), so its updates must be propagated - otherwise a banner computed
    // before the status resolves would stay stale in the UI.
    // NOTE: No unsubscribe needed - both controllers are singletons living for the app lifetime.
    this.#dapps.onUpdate((forceEmit) => {
      if (this.#getCurrentRequestDappSessionForVerification()) this.propagateUpdate(forceEmit)
    }, 'requests-dapps-verification')

    this.#ui.window.event.on('windowRemoved', async (winId: number) => {
      // When windowManager.focus is called, it may close and reopen the request window as part of its fallback logic.
      // To avoid prematurely running the cleanup logic during that transition, we wait for focusWindowPromise to resolve.
      await this.requestWindow.focusWindowPromise
      // When the wallet closes the window itself, `closeRequestWindow` handles the close with the
      // requests it snapshotted when it started. The event can arrive before that close resolves
      // (on mobile it is dispatched in the same tick), and handling it here first would sweep in
      // the requests that arrived while the window was closing (e.g. connect, then sign message).
      await this.requestWindow.closeWindowPromise

      await this.#handleRequestWindowClose(winId)
    })

    this.#ui.window.event.on('windowFocusChange', async (winId: number) => {
      const props = this.requestWindow.windowProps
      if (!props) return

      const newIsFocused = props.id === winId
      if (newIsFocused === props.focused) return

      props.focused = newIsFocused
      this.emitUpdate()
    })

    this.initialLoadPromise = this.#load().finally(() => {
      this.initialLoadPromise = undefined
    })
  }

  async #load() {
    await this.#networks.initialLoadPromise
    await this.#providers.initialLoadPromise
    await this.#accounts.initialLoadPromise
    await this.#selectedAccount.initialLoadPromise
    await this.#keystore.initialLoadPromise
    await this.#safe.initialLoadPromise
    await this.#signAccountOpPreference.initialLoadPromise
  }

  /**
   * The requests that belong to the selected account, which is what the UI lists and what the
   * user can open by picking one. It includes signed Safe transactions waiting in the Safe
   * queue, so use `#autoTriggerUserRequests` to decide what the wallet opens (automatically) or keeps the
   * request window open for on its own.
   */
  get visibleUserRequests(): UserRequest[] {
    return this.userRequests.filter((r) => {
      if (r.kind === 'calls') {
        return r.signAccountOp.accountOp.accountAddr === this.#selectedAccount.account?.addr
      }
      if (
        r.kind === 'typedMessage' ||
        r.kind === 'message' ||
        r.kind === 'authorization-7702' ||
        r.kind === 'siwe' ||
        r.kind === 'benzin' ||
        r.kind === 'swapAndBridge' ||
        r.kind === 'transfer'
      ) {
        return r.meta.accountAddr === this.#selectedAccount.account?.addr
      }
      if (r.kind === 'switchAccount') {
        return r.meta.switchToAccountAddr !== this.#selectedAccount.account?.addr
      }

      return true
    })
  }

  /**
   * The visible requests the wallet may open, or keep the request window open for, without
   * the user picking them. Signed Safe transactions are left out because they wait in the
   * Safe queue and open only when the user picks one.
   */
  get #autoTriggerUserRequests(): UserRequest[] {
    return this.visibleUserRequests.filter((r) => !isSignedSafeCallsRequest(r))
  }

  async addUserRequests(
    reqs: UserRequest[],
    {
      position = 'last',
      executionType = 'open-request-window',
      skipFocus = false
    }: {
      position?: RequestPosition
      executionType?: RequestExecutionType
      skipFocus?: boolean
    } = {}
  ) {
    await this.initialLoadPromise
    const shouldSkipAddUserRequest = await this.#guardHWSigning(false)

    if (shouldSkipAddUserRequest) return

    let baseWindowId: number | undefined

    const userRequestsToAdd: UserRequest[] = []

    // If any of the requests is a dapp request, we know the source window ID,
    // so we set it as the baseWindowId. This will be used as the reference
    // for the request window that will be opened, making positioning and size
    // calculations more accurate.
    reqs.forEach((r) => {
      r.dappPromises.forEach((p) => {
        if (p.session.windowId && !baseWindowId) baseWindowId = p.session.windowId
      })
    })

    let hasTxInProgressErrorShown = false

    for (const req of reqs) {
      const { kind, meta, dappPromises } = req

      if (
        kind === 'typedMessage' &&
        isCallToSelfOrAmbireOp(
          (meta as TypedMessageUserRequest['meta']).params,
          this.#selectedAccount.account
        )
      ) {
        this.#rejectAmbireOperationTypedDataRequest(req as TypedMessageUserRequest)
        continue
      }

      if (kind === 'calls') {
        const accountOpRequest = this.userRequests.find(
          (r) => r.kind === 'calls' && r.id === `${meta.accountAddr}-${meta.chainId}`
        ) as CallsUserRequest | undefined
        // Prevent adding a new request if a signing or broadcasting process is already in progress for the same account and chain.
        //
        // Why? When a transaction is being signed and broadcast, its calls are still unresolved.
        // If a new request is added during this time, it gets incorrectly attached to the ongoing request.
        // The next time the user starts a transaction, both requests appear in the batch, which is confusing.
        // To avoid this, we block new requests until the current process is complete.
        //
        //  Main issue: https://github.com/AmbireTech/ambire-app/issues/4771
        if (accountOpRequest?.signAccountOp.signAndBroadcastPromise) {
          // Make sure to show the error once
          const errorMessage =
            'Please wait until the previous transaction is fully processed before adding a new one.'

          // Every request turned away here is answered, however many there are - the app is
          // waiting on a promise nobody else will ever settle. Only what the user sees is
          // shown once, so a batch of ten does not produce ten identical toasts.
          dappPromises.forEach((p) => {
            p.reject(ethErrors.rpc.transactionRejected({ message: errorMessage }))
          })

          if (!hasTxInProgressErrorShown) {
            this.emitError({
              level: 'major',
              message: errorMessage,
              error: new Error(
                'requestsController: Cannot add a new request (addUserRequests) while a signing or broadcasting process is still running.'
              )
            })

            await this.#ui.notification.create({ title: 'Rejected!', message: errorMessage })

            hasTxInProgressErrorShown = true
          }

          continue
        }

        const accountState = await this.#accounts.getOrFetchAccountOnChainState(
          meta.accountAddr,
          meta.chainId
        )

        if (!accountState) {
          const message =
            "Transaction couldn't be processed because required account data couldn't be retrieved. Please try again later or contact Ambire support."
          const error = new Error(
            `requestsController error: accountState for ${meta.accountAddr} is undefined on network with id ${meta.chainId}`
          )
          this.emitError({ level: 'major', message, error })

          req.dappPromises.forEach((p) => {
            p.reject(ethErrors.rpc.internal())
          })
          await this.#ui.notification.create({ title: "Couldn't Process Request", message })

          continue
        }

        const safeDeploymentRequest = meta.isSafeDeploy
          ? undefined
          : await this.#getSafeDeployRequestFor(req, executionType, accountState.isDeployed)
        // the Safe can't be deployed on this chain, so it can't send the transaction either
        if (safeDeploymentRequest === null) {
          await this.#dropRequestWithoutSafeDeployment(req)
          continue
        }
        if (safeDeploymentRequest) {
          // Keep the request idle until the deployment is broadcast and removed
          req.signAccountOp.pause()
          // the deployment goes first so it's the request that opens
          if (!userRequestsToAdd.includes(safeDeploymentRequest))
            userRequestsToAdd.push(safeDeploymentRequest)
        }

        userRequestsToAdd.push(req)

        // Even without an initialized SignAccountOpController or Screen, we should still update the portfolio and run the simulation.
        // It's necessary to continue operating with the token `amountPostSimulation` amount.
        if (this.shouldSimulateAccountOps) void this.#performSimulation(req)
      } else if (req.kind === 'typedMessage' || req.kind === 'message' || req.kind === 'siwe') {
        const existingMessageRequest = this.userRequests.find(
          (r) => r.kind === req.kind && r.meta.accountAddr === req.meta.accountAddr
        ) as PlainTextMessageUserRequest | TypedMessageUserRequest | undefined

        // remove the request only if it's not a Safe req
        if (existingMessageRequest && !this.#selectedAccount.account?.safeCreation) {
          existingMessageRequest.meta.accountAddr
          // Taking the old one out empties the view for as long as it takes to add the
          // replacement below, which is not a reason to close it
          this.#userRequestsBeingAdded += 1

          try {
            // The wallet supersedes the older request on its own, so this is not the user
            // refusing the app and must not count towards the spam detection.
            await this.rejectUserRequests(
              'User rejected the message request',
              [existingMessageRequest.id],
              { isUserInitiated: false }
            )
          } finally {
            this.#userRequestsBeingAdded -= 1
          }
        }

        const safeDeploymentRequest = await this.#getSafeDeployRequestFor(req, executionType)
        // the Safe can't be deployed on this chain, so it can't sign the message either
        if (safeDeploymentRequest === null) {
          await this.#dropRequestWithoutSafeDeployment(req)
          continue
        }
        // the deployment goes first so it's the request that opens
        if (safeDeploymentRequest && !userRequestsToAdd.includes(safeDeploymentRequest))
          userRequestsToAdd.push(safeDeploymentRequest)

        userRequestsToAdd.push(req)
      } else {
        userRequestsToAdd.push(req)
      }
    }

    this.userRequests = this.userRequests.filter((r) => {
      if (r.kind === 'benzin') return false

      if (r.kind === 'switchAccount') {
        return r.meta.switchToAccountAddr !== this.#selectedAccount.account?.addr
      }

      return true
    })

    if (
      this.currentUserRequest &&
      !this.userRequests.find((r) => r.id === this.currentUserRequest!.id)
    ) {
      await this.#setCurrentUserRequest(null)
    }

    // unshifting them one by one reverses their order, so start from the last one
    const orderedUserRequestsToAdd =
      position === 'first' ? [...userRequestsToAdd].reverse() : userRequestsToAdd

    orderedUserRequestsToAdd.forEach((newReq) => {
      const existingIndex = this.userRequests.findIndex((r) => r.id === newReq.id)

      if (existingIndex !== -1) {
        this.userRequests[existingIndex] = newReq
        if (executionType === 'open-request-window') {
          this.sendNewRequestMessage(newReq, 'updated')
        } else if (executionType === 'queue-but-open-request-window') {
          this.sendNewRequestMessage(newReq, 'queued')
        }
      } else if (position === 'first') {
        this.userRequests.unshift(newReq)
      } else {
        this.userRequests.push(newReq)
      }
    })

    // Every request in the batch was turned away above (an unsupported payload, a transaction
    // already being signed, an account state that could not be fetched), so there is nothing
    // to open a view for - the ones that were turned away have already been answered.
    if (!userRequestsToAdd.length) {
      this.emitUpdate()
      return
    }

    const nextRequest = userRequestsToAdd[0]!

    if (executionType !== 'queue') {
      let currentUserRequest = null
      if (executionType === 'open-request-window') {
        currentUserRequest = this.visibleUserRequests.find((r) => r.id === nextRequest.id) || null
      } else if (executionType === 'queue-but-open-request-window') {
        this.sendNewRequestMessage(nextRequest, 'queued')
        currentUserRequest = this.currentUserRequest || this.visibleUserRequests[0] || null
      }
      await this.#setCurrentUserRequest(currentUserRequest, { skipFocus, baseWindowId })
    } else {
      this.emitUpdate()
    }
  }

  async #performSimulation(curR: CallsUserRequest) {
    try {
      if (curR.meta.isSafeDeploy || isWaitingForSafeDeployment(curR, this.#accounts.accountStates))
        return

      // we don't perform a dashboard simulation on partially signed Safe txns
      // until they are opened on the SignAccountOp screen
      if (isSignedSafeCallsRequest(curR)) return

      this.#portfolio
        .simulateAccountOp(curR.signAccountOp.accountOp)
        .catch((e) => console.log('Failed to do simulateAccountOp', e))
    } catch (e) {
      console.log('Failed to do #performSimulation', e)
    }
  }

  async #awaitPendingPromises() {
    await this.requestWindow.closeWindowPromise
    await this.requestWindow.focusWindowPromise
    await this.requestWindow.openWindowPromise
  }

  /**
   * An open request that already speeds up (or cancels) the same pending transaction. Pressing
   * Speed up (or Cancel) again reopens it, as a second one would compete with it for the same
   * nonce. A speed up and a cancel of the same transaction are different requests, so pressing
   * Cancel never reopens a speed up and the other way around
   */
  #findOpenSpeedUpRequest(accountOp: AccountOp): CallsUserRequest | undefined {
    const replacedIdentifier = accountOp.meta?.speedUp?.replacedIdentifiedBy?.identifier
    if (!replacedIdentifier) return undefined
    const isCancel = TxnReplacement.isCancel(accountOp)

    return this.userRequests.find(
      (r): r is CallsUserRequest =>
        r.kind === 'calls' &&
        r.signAccountOp.isSpeedUpTransaction &&
        r.meta.chainId === accountOp.chainId &&
        r.signAccountOp.accountOp.meta?.speedUp?.replacedIdentifiedBy?.identifier ===
          replacedIdentifier &&
        TxnReplacement.isCancel(r.signAccountOp.accountOp) === isCancel
    )
  }

  /**
   * An open request that already turns the smart account upgrade on (or revokes it) for the
   * account on the chain. Pressing the button again reopens it instead of building another one
   */
  #findOpenDelegationRequest(meta: CallsUserRequestParams['meta']): CallsUserRequest | undefined {
    return this.userRequests.find(
      (r): r is CallsUserRequest =>
        r.kind === 'calls' &&
        r.meta.setDelegation === meta.setDelegation &&
        r.meta.accountAddr === meta.accountAddr &&
        r.meta.chainId === meta.chainId
    )
  }

  /**
   * An open request that already resends or cancels the same pending Safe transaction with a
   * Safe accountOp built in advance: same Safe nonce and same calls. Pressing the button again
   * reopens it, as a second one would compete with it for the same nonce. A cancel is an empty
   * call, so an open onchain rejection at that nonce is reopened for it too, as it's the same
   */
  #findOpenPrebuiltSafeRequest(accountOp: AccountOp): CallsUserRequest | undefined {
    const safeNonce = getAccountOpNonce(accountOp)
    if (safeNonce === null) return undefined

    return this.userRequests.find(
      (r): r is CallsUserRequest =>
        r.kind === 'calls' &&
        !r.signAccountOp.isSpeedUpTransaction &&
        r.meta.accountAddr === accountOp.accountAddr &&
        r.meta.chainId === accountOp.chainId &&
        getAccountOpNonce(r.signAccountOp.accountOp) === safeNonce &&
        haveSameCalls(r.signAccountOp.accountOp.calls, accountOp.calls)
    )
  }

  /**
   * An open Safe cancel (see `toCancelAccountOp`) of the Safe transaction with this hash. Other
   * owners sign it through the Safe API, so their signatures are added to it from there
   */
  #findOpenSafeCancelRequest(safeTxnHash: string): CallsUserRequest | undefined {
    return this.userRequests.find(
      (r): r is CallsUserRequest =>
        r.kind === 'calls' &&
        !!r.signAccountOp.account.safeCreation &&
        TxnReplacement.isCancel(r.signAccountOp.accountOp) &&
        r.signAccountOp.accountOp.txnId === safeTxnHash
    )
  }

  /**
   * A request of the account on the chain that already takes back the Privacy Pools deposit with
   * this label. Taking it back again in the same transaction would spend the deposit twice and make
   * the whole transaction fail, so this request is opened instead
   */
  findPrivacyPoolsRagequitRequest({
    accountAddr,
    chainId,
    label
  }: {
    accountAddr: string
    chainId: bigint
    label: bigint
  }): CallsUserRequest | undefined {
    return this.userRequests.find(
      (r): r is CallsUserRequest =>
        r.kind === 'calls' &&
        r.meta.chainId === chainId &&
        r.meta.accountAddr.toLowerCase() === accountAddr.toLowerCase() &&
        r.signAccountOp.accountOp.calls.some(
          ({ data }) => readPrivacyPoolsRagequit(data)?.label === label
        )
    )
  }

  /**
   * Identifies the pending transaction a speed up replaces, the same way as
   * `#findOpenSpeedUpRequest` does. Undefined for anything that isn't a speed up
   */
  #getSpeedUpKey(accountOp: AccountOp | undefined): string | undefined {
    if (!accountOp || !TxnReplacement.isSpeedUp(accountOp)) return undefined
    const replacedIdentifier = accountOp.meta?.speedUp?.replacedIdentifiedBy?.identifier
    if (!replacedIdentifier) return undefined
    const replacementType = TxnReplacement.isCancel(accountOp) ? 'cancel' : 'speedUp'

    return `${accountOp.chainId.toString()}:${replacedIdentifier}:${replacementType}`
  }

  /**
   * Whether a Safe transaction from the Safe API is already being sent: it's open as a speed up,
   * or it was broadcast and is waiting to get onchain. The Safe API keeps it pending until then,
   * so without this it would also show up in the queue as a transaction waiting to be signed.
   * Matched by the Safe nonce and the calls, as the Safe transaction hash isn't kept after
   * broadcasting. Another transaction on the same nonce (e.g. a rejection) still shows up
   */
  #isSafeTxnBeingSent(
    calls: Call[],
    { accountAddr, chainId }: CallsUserRequest['meta'],
    safeNonce: bigint
  ): boolean {
    const isSameSafeTxn = (accountOp: AccountOp) =>
      accountOp.chainId === chainId &&
      getAccountOpNonce(accountOp) === safeNonce &&
      haveSameCalls(accountOp.calls, calls)

    const isOpenAsSpeedUp = this.userRequests.some(
      (r) =>
        r.kind === 'calls' &&
        r.signAccountOp.isSpeedUpTransaction &&
        r.meta.accountAddr === accountAddr &&
        isSameSafeTxn(r.signAccountOp.accountOp)
    )
    if (isOpenAsSpeedUp) return true

    const broadcastOps = this.#activity.broadcastedButNotConfirmed[accountAddr] ?? []
    return broadcastOps.some(isSameSafeTxn)
  }

  /**
   * Whether a Safe nonce is already used: the account state says so, or a transaction this
   * device sent got onchain with that nonce (or a later one) before the account state was
   * refreshed. The Safe API keeps listing a confirmed transaction as pending for a moment, so
   * without the second check it would be queued again until the account state catches up
   */
  #isSafeNonceUsed(
    accountAddr: string,
    chainId: bigint,
    safeNonce: bigint,
    accountStateNonce: bigint
  ): boolean {
    if (safeNonce < accountStateNonce) return true

    return this.#activity.getAccountOpsForAccount({ accountAddr, sortAccOps: false }).some((op) => {
      // A Safe deploy only calls the factory, so it doesn't use the Safe nonce
      if (op.chainId !== chainId || op.status !== AccountOpStatus.Success || op.meta?.isSafeDeploy)
        return false

      const opNonce = getAccountOpNonce(op)
      return opNonce !== null && opNonce >= safeNonce
    })
  }

  #getSafeDeployRequest(accountAddr: string, chainId: bigint): CallsUserRequest | undefined {
    return this.userRequests.find(
      (r): r is CallsUserRequest =>
        r.kind === 'calls' &&
        !!r.meta.isSafeDeploy &&
        !!r.signAccountOp.account.safeCreation &&
        r.meta.accountAddr === accountAddr &&
        r.meta.chainId === chainId
    )
  }

  /**
   * Safs can't be opened until their Safe is deployed. If the known account state says the Safe
   * isn't deployed yet, it gets refreshed first, as the deployment may have just been confirmed.
   * Uses the 'latest' state, as a deployment that isn't mined yet can still fail.
   */
  async #confirmSafeDeploymentBeforeOpening(
    accountAddr: string,
    chainId: bigint
  ): Promise<boolean> {
    try {
      await this.#accounts.updateAccountState(accountAddr, 'latest', [chainId], { force: true })

      const accountState = this.#accounts.accountStates[accountAddr]?.[chainId.toString()]

      if (!accountState?.isDeployed) {
        this.emitError({
          level: 'expected',
          message: SAFE_DEPLOYMENT_NOT_CONFIRMED_MESSAGE,
          error: new Error(
            `Safe deployment not confirmed for ${accountAddr} on chain ${chainId.toString()}`
          )
        })
        return false
      }

      return true
    } catch (error) {
      this.emitError({
        level: 'major',
        message:
          "We couldn't check if your Safe account is active on this network. Wait a moment, then try again.",
        error: error instanceof Error ? error : new Error(String(error))
      })
      return false
    }
  }

  /** Tells the user that the transactions waiting to be opened stay in the queue. */
  async #notifyQueuedTransactions() {
    // Signed Safe transactions were already waiting in the queue, so they don't count as new
    const callsCount = this.#autoTriggerUserRequests.reduce((acc, request) => {
      if (request.kind !== 'calls') return acc

      return acc + (request.signAccountOp.accountOp.calls?.length || 0)
    }, 0)

    if (!callsCount) return

    await this.#ui.notification.create({
      title: callsCount > 1 ? `${callsCount} transactions queued` : 'Transaction queued',
      message: 'Queued pending transactions are available on your Dashboard.'
    })
  }

  /** Drops a request that is no longer pending. The loader window closes if nothing opened. */
  async #removePendingUserRequest(pending: PendingUserRequest) {
    this.#pendingUserRequests = this.#pendingUserRequests.filter((p) => p !== pending)
    this.emitUpdate()
    if (!this.currentUserRequest) await this.#setCurrentUserRequest(null)
  }

  async #setCurrentUserRequest(nextRequest: UserRequest | null, params?: OpenRequestWindowParams) {
    // Pause the previously active signAccountOp request
    if (
      this.currentUserRequest &&
      this.currentUserRequest.kind === 'calls' &&
      this.currentUserRequest.signAccountOp
    ) {
      if (!getShouldSimulateInTheBackground(this.currentUserRequest)) {
        void this.#portfolio.overrideSimulationResults(
          this.currentUserRequest.signAccountOp.accountOp
        )
      }
      this.currentUserRequest.signAccountOp.pause()
    }

    // Resume the signAccountOp of the incoming request
    if (nextRequest && nextRequest.kind === 'calls' && nextRequest.signAccountOp) {
      nextRequest.signAccountOp.resume()
    }

    this.currentUserRequest = nextRequest

    this.emitUpdate()

    if (nextRequest) {
      // Move the request window to the screen the new request needs before it is focused, so
      // switching between requests goes straight from one screen to the next.
      await this.#ui.syncViewRoutes(REQUEST_VIEW_TYPE)
      await this.openRequestWindow(params)
      return
    }

    // Don't close the request window if there are still requests to open automatically, if a
    // request is being added or if it shows the loader of a pending request. Signed Safe
    // transactions don't count, as they open only when picked.
    if (
      this.#autoTriggerUserRequests.length ||
      this.#userRequestsBeingAdded ||
      this.hasPendingUserRequest
    )
      return

    await this.closeRequestWindow()
  }

  async openRequestWindow(params?: OpenRequestWindowParams) {
    const { skipFocus, baseWindowId } = params || {}
    await this.#awaitPendingPromises()

    if (this.requestWindow.windowProps) {
      if (!skipFocus) {
        // Force-emitting here updates currentUserRequest on the FE before the window regains focus,
        // preventing the user from briefly seeing the previous request.
        await this.forceEmitUpdate()
        await this.focusRequestWindow()
      }
    } else {
      try {
        // Keep this right after the check above with no await in between, so a second request
        // arriving now finds the open already in progress instead of starting its own.
        this.requestWindow.openWindowPromise = this.#ui.requestView
          .open({ baseWindowId })
          .then((windowProps) => {
            // Stays null when the request is rendered in the panel instead of a window
            // Set here, not after the await below, so it is already recorded by the time
            // anyone waiting on this promise wakes up and looks for it.
            this.requestWindow.windowProps = windowProps

            return windowProps
          })
          .finally(() => {
            this.requestWindow.openWindowPromise = undefined
          })

        await this.requestWindow.openWindowPromise

        this.emitUpdate()
      } catch (err) {
        this.emitError({
          message:
            'Failed to open a new request window. Please restart your browser if the issue persists.',
          level: 'major',
          error: err as Error
        })
      }
    }
  }

  async focusRequestWindow(params?: FocusWindowParams) {
    await this.#awaitPendingPromises()

    if (
      !this.visibleUserRequests.length ||
      !this.currentUserRequest ||
      !this.requestWindow.windowProps
    )
      return

    // A window opened before the panel must not keep the request once the panel is open. Unless
    // the caller asked to leave it alone, as closing it mid-signing aborts the signing.
    if (this.#ui.panel?.isOpen() && params?.reopenIfNeeded !== false) {
      await this.#moveRequestWindowToPanel()
      return
    }

    try {
      this.requestWindow.focusWindowPromise = this.#ui.requestView
        .focus(this.requestWindow.windowProps, params)
        .finally(() => {
          this.requestWindow.focusWindowPromise = undefined
        })

      const newRequestWindowProps = await this.requestWindow.focusWindowPromise

      if (newRequestWindowProps) {
        this.requestWindow.windowProps = newRequestWindowProps
      }

      this.emitUpdate()
    } catch (err) {
      this.emitError({
        message:
          'Failed to focus the request window. Please restart your browser if the issue persists.',
        level: 'major',
        error: err as Error
      })
    }
  }

  /**
   * Closes the request window and leaves its requests to the panel. The window is forgotten
   * before it closes, so its `windowRemoved` is not taken for the user refusing the requests.
   */
  async #moveRequestWindowToPanel() {
    const { windowProps } = this.requestWindow
    if (!windowProps) return

    this.requestWindow.windowProps = null
    this.requestWindow.loaded = false
    this.requestWindow.pendingMessage = null
    this.emitUpdate()

    try {
      this.requestWindow.closeWindowPromise = this.#ui.requestView
        .close(windowProps.id)
        .finally(() => {
          this.requestWindow.closeWindowPromise = undefined
        })

      await this.requestWindow.closeWindowPromise
    } catch (err) {
      this.emitError({
        message: 'Failed to close the request window. Please close it manually.',
        level: 'minor',
        error: err as Error
      })
    }
  }

  /**
   * Closes the request view and refuses whatever was still waiting in it. Pass
   * `isUserInitiated: false` when the wallet is the one closing it (switching accounts, for
   * example) so the apps that lose their requests are not treated as having been refused.
   */
  async closeRequestWindow({ isUserInitiated = true }: { isUserInitiated?: boolean } = {}) {
    // Taken before waiting on the view, as a request can come up in the meantime that nobody
    // asked to close. Closing a window clears the current request and calls this method again,
    // and that call must not find the next request on screen and dismiss it.
    const requestShownAtCall = this.currentUserRequest
    const requestIdsAtCall = new Set(this.userRequests.map((r) => r.id))
    const pendingUserRequestsAtCall = [...this.#pendingUserRequests]

    await this.#awaitPendingPromises()

    if (!this.requestWindow.windowProps) {
      // Rendered inline (in the panel), so closing means dismissing the active request.
      // Guarded, because clearing the current request calls this method too, and because
      // another close may have dismissed it already.
      if (requestShownAtCall && this.userRequests.includes(requestShownAtCall)) {
        await this.#handleRequestWindowClose(undefined, {
          requestIdsSnapshot: requestIdsAtCall,
          pendingUserRequestsSnapshot: pendingUserRequestsAtCall,
          isUserInitiated
        })
      }

      return
    }

    // Snapshot before the close is dispatched, not after it completes. Closing the request
    // view is not instant on every platform (on mobile it is a bottom sheet with a ~250ms
    // close animation plus two bridge hops), and requests that arrive while it is closing
    // must not be swept into this close.
    const requestIdsSnapshotAtClose = new Set(this.userRequests.map((r) => r.id))

    this.#isWalletInitiatedClose = !isUserInitiated

    try {
      this.requestWindow.closeWindowPromise = this.#ui.requestView
        .close(this.requestWindow.windowProps.id)
        .finally(() => {
          this.requestWindow.closeWindowPromise = undefined
        })

      await this.requestWindow.closeWindowPromise

      if (!this.requestWindow.windowProps) return

      await this.#handleRequestWindowClose(this.requestWindow.windowProps.id, {
        requestIdsSnapshot: requestIdsSnapshotAtClose,
        pendingUserRequestsSnapshot: pendingUserRequestsAtCall,
        isUserInitiated
      })
    } finally {
      this.#isWalletInitiatedClose = false
    }
  }

  /**
   * `winId` is omitted when the request was rendered inline and had no window of its own.
   * `requestIdsSnapshot` is passed by `closeRequestWindow` so the requests to reject are the
   * ones that existed when the close started, not when the close animation finished. It is
   * omitted on the `windowRemoved` event path, where the close was not initiated here. The same
   * goes for `pendingUserRequestsSnapshot`, the loaders the close is meant for.
   * `isUserInitiated` is false when the wallet closed the view on its own behalf.
   */
  async #handleRequestWindowClose(
    winId?: number,
    // `isUserInitiated` is deliberately left without a default - undefined means "the caller
    // did not say", which is what lets the remembered flag below answer for the event path
    {
      requestIdsSnapshot,
      pendingUserRequestsSnapshot,
      isUserInitiated
    }: {
      requestIdsSnapshot?: Set<UserRequest['id']>
      pendingUserRequestsSnapshot?: PendingUserRequest[]
      isUserInitiated?: boolean
    } = {}
  ) {
    // The `windowRemoved` path has no caller to say who asked for the close, so it falls back
    // to what the wallet recorded when it started one.
    const isUserInitiatedClose = isUserInitiated ?? !this.#isWalletInitiatedClose

    const isInlineRequestClosed = winId === undefined && !this.requestWindow.windowProps

    if (
      isInlineRequestClosed ||
      winId === this.requestWindow.windowProps?.id ||
      (!this.visibleUserRequests.length &&
        this.currentUserRequest &&
        this.requestWindow.windowProps)
    ) {
      // Cleared only once the close is actually going ahead, so a `windowRemoved` that turns
      // out to be for a different window (the focus fallback swapping one) doesn't eat it.
      this.#isWalletInitiatedClose = false

      // Snapshot IDs synchronously before any awaits so requests that arrive
      // during async operations below are not incorrectly bulk-rejected.
      const requestIdsSnapshotAtClose =
        requestIdsSnapshot || new Set(this.userRequests.map((r) => r.id))

      this.requestWindow.windowProps = null
      this.requestWindow.loaded = false
      this.requestWindow.pendingMessage = null
      const closedPendingUserRequests = isUserInitiatedClose
        ? pendingUserRequestsSnapshot || this.#pendingUserRequests
        : []
      closedPendingUserRequests.forEach((p) => {
        p.isClosed = true
      })
      await this.#setCurrentUserRequest(null)

      // A closed loader notifies once its transaction is queued, and that count includes these
      if (!closedPendingUserRequests.length) await this.#notifyQueuedTransactions()

      for (const r of this.userRequests) {
        // A prompt holding app requests is rejected with the view instead, as are its requests
        if (
          r.kind === 'walletAddEthereumChain' &&
          !this.#dappRequestsWaitingNetworkEnable.has(r.id)
        ) {
          const chainId = r.meta.params[0].chainId

          if (!chainId) continue

          const network = this.#networks.networks.find((n) => n.chainId === BigInt(chainId))
          if (network && !network.disabled) await this.resolveUserRequest(null, r.id)
        }
      }

      const userRequestsToRejectOnWindowClose = this.userRequests.filter(
        (r) => r.kind !== 'calls' && !r.meta.keepRequestAlive && requestIdsSnapshotAtClose.has(r.id)
      )

      await this.rejectUserRequests(
        ethErrors.provider.userRejectedRequest().message,
        userRequestsToRejectOnWindowClose.map((r) => r.id),
        // If the user closes a window and non-calls user requests exist,
        // the window will reopen with the next request.
        // For example: if the user has both a sign message and sign account op request,
        // closing the window will reject the sign message request but immediately
        // reopen the window for the sign account op request.
        { shouldOpenNextRequest: false, isUserInitiated: isUserInitiatedClose }
      )

      this.userRequestsWaitingAccountSwitch = []

      // A request that is not in the snapshot arrived while the view was closing (a dapp
      // firing a follow-up right after the previous one resolved, e.g. connect then SIWE).
      // It survived the rejection above, but `#setCurrentUserRequest(null)` cleared it as the
      // current request, so reopen the view with it instead of leaving it without a view.
      const requestArrivedWhileClosing = this.#autoTriggerUserRequests.find(
        (r) => !requestIdsSnapshotAtClose.has(r.id)
      )

      if (requestArrivedWhileClosing) {
        await this.#setCurrentUserRequest(requestArrivedWhileClosing)
        return
      }

      this.emitUpdate()
    }
  }

  async rejectCalls({
    callIds = [],
    activeRouteIds: paramActiveRouteIds = [],
    errorMessage = 'User rejected the transaction request!',
    isUserInitiated = true
  }: {
    callIds?: Call['id'][]
    activeRouteIds?: string[]
    errorMessage?: string
    /**
     * Whether the user is removing the calls. False when the wallet tears them down itself,
     * such as when a swap and bridge route is cleaned up.
     */
    isUserInitiated?: boolean
  }) {
    if (!callIds.length && !paramActiveRouteIds.length) return

    const findRequestByCall = (predicate: (c: Call) => boolean) =>
      this.userRequests.find(
        (r) => r.kind === 'calls' && r.signAccountOp.accountOp.calls.some(predicate)
      ) as CallsUserRequest | undefined

    const rejectAndCleanup = async (request: CallsUserRequest, callIdsToRemove: Call['id'][]) => {
      request.signAccountOp.update({
        accountOpData: {
          calls: request.signAccountOp.accountOp.calls.filter((c) => {
            const shouldRemove = callIdsToRemove.some((id) => id === c.id)

            if (shouldRemove) {
              if (c.activeRouteId) this.#swapAndBridge.removeActiveRoute(c.activeRouteId)

              if (c.dappPromiseId) {
                request.dappPromises
                  .find((p) => p.id === c.dappPromiseId)
                  ?.reject(ethErrors.provider.userRejectedRequest<any>(errorMessage))
                request.dappPromises = request.dappPromises.filter((p) => p.id !== c.dappPromiseId)
              }
            }

            return !shouldRemove
          })
        }
      })

      if (!request.signAccountOp.accountOp.calls.length) {
        await this.rejectUserRequests('User rejected the transaction request.', [request.id], {
          shouldOpenNextRequest: true,
          isUserInitiated
        })
      } else {
        this.emitUpdate()
      }
    }

    const activeRouteIdsToRemove = [...paramActiveRouteIds]

    for (const callId of callIds) {
      const request = findRequestByCall((c) => c.id === callId)

      if (!request) continue

      const call = request.signAccountOp.accountOp.calls.find((c) => c.id === callId)

      if (call?.activeRouteId) {
        // What we are doing here is finding all calls for a swap
        // and removing them together if one of them is being removed.
        // Example: The user removes the approval call only,
        // and we also remove the actual swap call.
        if (!activeRouteIdsToRemove.includes(call.activeRouteId)) {
          activeRouteIdsToRemove.push(call.activeRouteId)
        }

        continue
      }

      if (!call) continue

      await rejectAndCleanup(request, [call.id])
    }

    for (const activeRouteId of activeRouteIdsToRemove) {
      const request = findRequestByCall((c) => c.activeRouteId === activeRouteId)

      if (!request) continue

      const callIdsToRemove = request.signAccountOp.accountOp.calls
        .filter((c) => c.activeRouteId === activeRouteId)
        .map((c) => c.id)
        .filter(Boolean) as string[]

      if (callIdsToRemove.length === 0) continue

      await rejectAndCleanup(request, callIdsToRemove)
    }
  }

  async removeUserRequests(
    ids: UserRequest['id'][],
    options?: {
      shouldRemoveSwapAndBridgeRoute?: boolean
      shouldOpenNextRequest?: boolean
      shouldSkipSafeQueueRequests?: boolean
    }
  ) {
    const {
      shouldRemoveSwapAndBridgeRoute = true,
      shouldOpenNextRequest = true,
      shouldSkipSafeQueueRequests = false
    } = options || {}

    const userRequestsToAdd: UserRequest[] = []
    const callsToAddAfterAccountSwitch: CallsWaitingAccountSwitch[] = []
    const safeRejectIds: string[] = []
    let didRemoveCurrentUserRequest = false
    let didRemoveSkipQueueRequest = false
    let switchBackRequest: SwitchAccountRequest | undefined

    ids.forEach((id) => {
      // A network prompt removed without being answered would otherwise leave its apps waiting
      this.#takeHeldDappRequests(id)?.forEach(({ dappPromise }) =>
        dappPromise.reject(ethErrors.provider.userRejectedRequest<any>())
      )

      const req = this.userRequests.find((uReq) => uReq.id === id)

      if (!req) return

      this.userRequests.splice(this.userRequests.indexOf(req), 1)
      if (this.currentUserRequest?.id === req.id) didRemoveCurrentUserRequest = true

      // finishing other requests should not automatically open Safe Queue requests
      if (req.kind !== 'calls') didRemoveSkipQueueRequest = true

      // update the pending stuff to be signed
      const { kind, meta } = req
      if (kind === 'calls') {
        const account = this.#accounts.accounts.find((x) => x.addr === meta.accountAddr)
        if (!account)
          throw new Error(
            `removeUserRequests: tried to run for non-existent account ${meta.accountAddr}`
          )

        if (this.#swapAndBridge.activeRoutes.length && shouldRemoveSwapAndBridgeRoute) {
          req.signAccountOp.accountOp.calls.forEach((c) => {
            if (c.activeRouteId) this.#swapAndBridge.removeActiveRoute(c.activeRouteId)
          })
        }

        req.signAccountOp.destroy()

        switchBackRequest ??= this.#buildSwitchBackRequest(meta)
      }
      if (kind === 'switchAccount') {
        const requestsToAddOrRemove = this.userRequestsWaitingAccountSwitch.filter(
          (r) => r.meta.accountAddr === this.#selectedAccount.account?.addr
        )

        requestsToAddOrRemove.forEach((r) => {
          this.userRequestsWaitingAccountSwitch.splice(
            this.userRequestsWaitingAccountSwitch.indexOf(r),
            1
          )

          if (
            r.kind === 'typedMessage' &&
            isCallToSelfOrAmbireOp(
              (r as TypedMessageUserRequest).meta.params,
              this.#selectedAccount.account
            )
          ) {
            this.#rejectAmbireOperationTypedDataRequest(r as TypedMessageUserRequest)
            return
          }

          if (r.kind === 'calls') {
            callsToAddAfterAccountSwitch.push(r)
            return
          }

          userRequestsToAdd.push(r)
        })
      }
      if (kind === 'message' || kind === 'siwe' || kind === 'typedMessage') {
        const account = this.#accounts.accounts.find((x) => x.addr === meta.accountAddr)
        if (!account || !account.safeCreation) return

        safeRejectIds.push(`${meta.hash}`)
      }
    })

    // Added straight to the list because `addUserRequests` drops the benzin request, which has
    // to stay open when this removal comes from a sent transaction
    if (switchBackRequest) this.userRequests.push(switchBackRequest)

    // reject all Safe txns so they do not appear by accident again
    if (safeRejectIds.length) await this.#safe.rejectTxnId(safeRejectIds)

    await this.#resumeRequestsWaitingAccountSwitch(userRequestsToAdd, callsToAddAfterAccountSwitch)

    if (!this.visibleUserRequests.length) {
      await this.#setCurrentUserRequest(null)
    } else if (shouldOpenNextRequest) {
      const shouldSkipSignedSafeCalls = didRemoveSkipQueueRequest || shouldSkipSafeQueueRequests
      const nextRequest = shouldSkipSignedSafeCalls
        ? this.#autoTriggerUserRequests[0]
        : this.visibleUserRequests[0]

      await this.#setCurrentUserRequest(nextRequest || null, {
        skipFocus: true
      })
    } else if (didRemoveCurrentUserRequest) {
      await this.#setCurrentUserRequest(null)
    } else {
      this.emitUpdate()
    }
  }

  /**
   * The request that takes the user back to the account they came from, once a request that made
   * the wallet switch accounts is done. Undefined when there is none to go back to. The user may
   * have picked another account in the meantime, or removed the one they came from, and neither
   * is overridden.
   */
  #buildSwitchBackRequest({
    accountAddr,
    switchBackToAccountAddr
  }: CallsUserRequest['meta']): SwitchAccountRequest | undefined {
    if (!switchBackToAccountAddr) return undefined
    if (this.#selectedAccount.account?.addr !== accountAddr) return undefined
    if (!this.#accounts.accounts.some((a) => a.addr === switchBackToAccountAddr)) return undefined

    const isAlreadyQueued = this.userRequests.some(
      (r) => r.kind === 'switchAccount' && r.meta.switchToAccountAddr === switchBackToAccountAddr
    )
    if (isAlreadyQueued) return undefined

    const hasCallsWaiting = this.userRequests.some(
      (r) => r.kind === 'calls' && r.meta.accountAddr === switchBackToAccountAddr
    )

    return buildSwitchAccountUserRequest({
      switchToAccountAddr: switchBackToAccountAddr,
      nextRequestKind: hasCallsWaiting ? 'calls' : undefined,
      dappPromises: []
    })
  }

  async resolveUserRequest(data: any, requestId: UserRequest['id']) {
    const userRequest = this.userRequests.find((r) => r.id === requestId)
    if (!userRequest) return // TODO: emit error
    // Already resolved and only waiting to be removed, so resolving it again changes nothing
    if (userRequest.meta.pendingToRemove) return

    const { kind, meta, dappPromises } = userRequest

    // if the request was a isSafeDeploy, confirm that the account state is
    // refreshed and the account really is deployed before continuing
    if (kind === 'benzin' && meta.submittedAccountOp?.meta?.isSafeDeploy) {
      const pendingSafeRequests = this.#getSameChainNotSignedSafeRequestIds(
        meta.accountAddr,
        meta.chainId
      )

      if (
        pendingSafeRequests.length &&
        !(await this.#confirmSafeDeploymentBeforeOpening(
          userRequest.meta.accountAddr,
          userRequest.meta.chainId
        ))
      )
        return
    }

    getDappIdsFromUserRequest(userRequest).forEach((dappId) =>
      this.#dapps.clearDappRejections(dappId)
    )

    dappPromises.forEach((p) => {
      // WE SHOULD NEVER RESOLVE THE PROMISE. It should only be rejected if the user rejects the request
      // as that destroys the next request
      if (userRequest.kind === 'switchAccount') return

      p.resolve(data)
    })

    const heldForChainId = this.#dappRequestsWaitingNetworkEnable.get(requestId)?.chainId
    const heldDappRequests = this.#takeHeldDappRequests(requestId)

    // These requests are transitionary initiated internally (not dApp requests) that block dApp requests
    // before being resolved. The timeout prevents the request-window from closing before the actual dApp request arrives
    if (kind === 'unlock' || kind === 'dappConnect') {
      meta.pendingToRemove = true

      setTimeout(async () => {
        await this.removeUserRequests([requestId])
        this.emitUpdate()
      }, TRANSITIONAL_REQUEST_REMOVAL_DELAY_MS)
    } else if (heldDappRequests) {
      // The network is on now, so the requests held for it can be built. The prompt stays until
      // they are, so the view moves straight to them instead of closing and reopening for them.
      meta.pendingToRemove = true

      await Promise.all(
        heldDappRequests.map(({ request, dappPromise }) =>
          this.#buildDappProviderRequest(request, dappPromise, heldForChainId).catch((error: any) =>
            dappPromise.reject(error)
          )
        )
      )

      // A built request takes the view over, so the prompt opens the next one only if it is
      // still shown - e.g. when nothing was built
      const isPromptShown = this.currentUserRequest?.id === requestId
      await this.removeUserRequests([requestId], { shouldOpenNextRequest: isPromptShown })
    } else {
      await this.removeUserRequests([requestId])
      this.emitUpdate()
    }
  }

  /**
   * Counts one refusal against every app that had something in the requests the user just
   * rejected. Deduplicated on purpose: one press of Reject is one refusal, however many
   * requests it clears and however many promises each of them holds.
   */
  #recordDappRejections(userRequests: UserRequest[]) {
    const dappIds = new Set(userRequests.flatMap((r) => getDappIdsFromUserRequest(r)))

    dappIds.forEach((dappId) => this.#dapps.recordDappRejection(dappId))
  }

  /** The app whose request is on screen, or null when the wallet raised the request itself. */
  get #currentRequestDappId(): string | null {
    if (!this.currentUserRequest) return null

    return getDappIdsFromUserRequest(this.currentUserRequest)[0] ?? null
  }

  #getVisibleRequestsFromDapp(dappId: string): UserRequest[] {
    return this.visibleUserRequests.filter((r) => getDappIdsFromUserRequest(r).includes(dappId))
  }

  /**
   * What the user can do about the app behind the open request, beyond refusing it: how many
   * of its requests are queued, and whether it has been refused enough to be worth silencing.
   * Null when the request didn't come from an app.
   */
  /**
   * The dapp session of the current request, when it is one of the dapp requests whose screen
   * shows the dapp verification banners from `currentRequestDappVerificationBanners`. Signing
   * requests are left out, as their own controllers (SignMessage, SignAccountOp) compute them.
   */
  #getCurrentRequestDappSessionForVerification(): DappProviderRequest['session'] | null {
    const request = this.currentUserRequest
    if (!request) return null
    if (!DAPP_VERIFICATION_REQUEST_KINDS.includes(request.kind)) return null

    return request.dappPromises[0]?.session || null
  }

  /**
   * Scam checker warnings for the app behind the current add network, add token, get encryption
   * public key or decrypt request. Empty for any other request, or when no warning applies.
   */
  get currentRequestDappVerificationBanners(): DappVerificationBanner[] {
    const session = this.#getCurrentRequestDappSessionForVerification()
    if (!session?.origin) return []

    const banner = this.#dapps.getDappVerificationBanner([session.origin], {
      includeDappNamesInText: false,
      sessionId: session.sessionId
    })
    if (!banner) return []
    // Same as in the SignMessage flow - "not in catalog" is too noisy and not actionable on its own.
    if (banner.id === DAPP_VERIFICATION_BANNER_IDS.NOT_IN_CATALOG) return []

    return [banner]
  }

  get currentRequestRejectOptions(): {
    dappRequestsCount: number
    canSilenceDapp: boolean
  } | null {
    const dappId = this.#currentRequestDappId
    if (!dappId) return null

    return {
      dappRequestsCount: this.#getVisibleRequestsFromDapp(dappId).length,
      canSilenceDapp: this.#dapps.shouldOfferToSilenceDapp(dappId)
    }
  }

  /**
   * Clears everything the app behind the open request is waiting on, and optionally ignores
   * whatever it sends for the next minute. A transaction batch that also holds calls from
   * another app keeps those - only this app's are dropped.
   */
  async rejectAllRequestsFromCurrentDapp(
    err: string,
    { shouldSilenceDapp = false }: { shouldSilenceDapp?: boolean } = {}
  ) {
    const dappId = this.#currentRequestDappId
    if (!dappId) return

    if (shouldSilenceDapp) this.#dapps.silenceDapp(dappId)

    const requestsFromDapp = this.#getVisibleRequestsFromDapp(dappId)
    const requestIdsToReject: UserRequest['id'][] = []
    const callIdsToReject: Call['id'][] = []

    requestsFromDapp.forEach((r) => {
      if (r.kind !== 'calls') {
        requestIdsToReject.push(r.id)
        return
      }

      // Matched through the promise each call was raised for, the same link `rejectCalls`
      // follows, rather than the dapp record on the call - that one is missing for an app
      // the catalog doesn't know.
      const promiseIdsFromDapp = new Set(
        r.dappPromises.filter((p) => p.session?.id === dappId).map((p) => p.id)
      )
      const { calls } = r.signAccountOp.accountOp
      const callIdsFromDapp = calls
        .filter((c) => !!c.dappPromiseId && promiseIdsFromDapp.has(c.dappPromiseId))
        .map((c) => c.id)

      if (callIdsFromDapp.length === calls.length) requestIdsToReject.push(r.id)
      else callIdsToReject.push(...callIdsFromDapp)
    })

    // Everything below is one refusal by the user, so it is counted once, here, rather than
    // once per request the rejections underneath happen to clear.
    this.#recordDappRejections(requestsFromDapp)

    if (callIdsToReject.length)
      await this.rejectCalls({
        callIds: callIdsToReject,
        errorMessage: err,
        isUserInitiated: false
      })

    if (requestIdsToReject.length)
      await this.rejectUserRequests(err, requestIdsToReject, { isUserInitiated: false })
  }

  async rejectUserRequests(
    err: string,
    requestIds: UserRequest['id'][],
    options?: {
      shouldRemoveSwapAndBridgeRoute?: boolean
      shouldOpenNextRequest?: boolean
      /**
       * Whether the user is the one refusing, which is what counts against the app as spam.
       * On by default because nearly every caller is a Reject button. Pass false wherever the
       * wallet rejects on its own behalf - those must never make a legitimate app look hostile.
       */
      isUserInitiated?: boolean
    }
  ) {
    const { isUserInitiated = true, ...removeOptions } = options || {}

    // rejecting a Safe deployment request rejects all other calls request
    // on the same chain that are not signed
    const rejectedSafeDeployRequest = this.userRequests.find(
      (r): r is CallsUserRequest =>
        requestIds.includes(r.id) && r.kind === 'calls' && !!r.meta.isSafeDeploy
    )
    const safeIdsToReject = !rejectedSafeDeployRequest
      ? []
      : this.#getSameChainNotSignedSafeRequestIds(
          rejectedSafeDeployRequest.meta.accountAddr,
          rejectedSafeDeployRequest.meta.chainId
        )
    const requestIdsToReject = [...new Set([...requestIds, ...safeIdsToReject])]
    const userRequestsToReject = this.userRequests.filter((r) => requestIdsToReject.includes(r.id))
    const rejectedSwitchAccountRequestIds = userRequestsToReject
      .filter((r) => r.kind === 'switchAccount')
      .map((r) => r.id)
    const waitingUserRequestsToReject = this.userRequestsWaitingAccountSwitch.filter((r) =>
      rejectedSwitchAccountRequestIds.includes(r.meta.switchAccountRequestId)
    )

    if (isUserInitiated) this.#recordDappRejections(userRequestsToReject)

    userRequestsToReject.forEach((r) => {
      r.dappPromises.forEach((p) => p.reject(ethErrors.provider.userRejectedRequest<any>(err)))
    })

    const callsUserRequestsToReject = userRequestsToReject.filter(
      (r): r is CallsUserRequest => r.kind === 'calls'
    )

    // do not await overrideSimulationResults as the Reject handle becomes slow
    void Promise.all(
      callsUserRequestsToReject.map((r) =>
        this.#portfolio.overrideSimulationResults(r.signAccountOp.accountOp)
      )
    )

    this.userRequestsWaitingAccountSwitch = this.userRequestsWaitingAccountSwitch.filter(
      (r) => !waitingUserRequestsToReject.includes(r)
    )

    await this.removeUserRequests(requestIdsToReject, {
      ...removeOptions,
      shouldSkipSafeQueueRequests: true
    })
  }

  /**
   * The not-yet-signed transaction and message requests of a Safe on the specified chain,
   * which are the ones that wait for its deployment there.
   */
  #getSameChainNotSignedSafeRequestIds(accountAddr: string, chainId: bigint) {
    return this.userRequests
      .filter((request) => {
        if (request.kind === 'calls') {
          return (
            request.meta.accountAddr === accountAddr &&
            request.meta.chainId === chainId &&
            !request.signAccountOp.accountOp.signed?.length
          )
        }

        if (
          request.kind === 'message' ||
          request.kind === 'typedMessage' ||
          request.kind === 'siwe'
        ) {
          return (
            request.meta.accountAddr === accountAddr &&
            request.meta.chainId === chainId &&
            !request.meta.signed?.length
          )
        }

        return false
      })
      .map((request) => request.id)
  }

  /** Rejects every not-yet-signed transaction and message request of the specified Safe on the specified chain. */
  async rejectSameChainNotSignedSafeRequest(
    accountAddr: string,
    chainId: bigint,
    errorMessage: string
  ) {
    const requestIds = this.#getSameChainNotSignedSafeRequestIds(accountAddr, chainId)
    if (!requestIds.length) return

    await this.rejectUserRequests(errorMessage, requestIds, {
      isUserInitiated: false,
      shouldOpenNextRequest: false
    })
  }

  /**
   * Rejects the not-yet-signed requests of a Safe that were waiting for its deployment
   * once the deployment op is finalized without a success.
   *
   * `Failure` and `Rejected` mean the Safe was definitely not deployed. `UnknownButPastNonce`
   * (the op was replaced - by a cancel or by a speed-up that may have succeeded) and
   * `BroadcastButStuck` (no receipt in time, but it may still get mined) don't tell us that,
   * so for them the on-chain state is checked first and the requests are kept if the Safe is deployed.
   */
  async handleSafeDeployStatusUpdate(op: SubmittedAccountOp) {
    if (!op.meta?.isSafeDeploy) return

    const isDefinitelyNotDeployed =
      op.status === AccountOpStatus.Failure || op.status === AccountOpStatus.Rejected
    const isMaybeDeployed =
      op.status === AccountOpStatus.UnknownButPastNonce ||
      op.status === AccountOpStatus.BroadcastButStuck
    if (!isDefinitelyNotDeployed && !isMaybeDeployed) return

    try {
      if (isMaybeDeployed && (await this.#isSafeDeployedOnChain(op.accountAddr, op.chainId, true)))
        return

      const errorMessage =
        op.status === AccountOpStatus.BroadcastButStuck
          ? SAFE_DEPLOYMENT_STUCK_MESSAGE
          : SAFE_DEPLOYMENT_FAILED_MESSAGE
      await this.rejectSameChainNotSignedSafeRequest(op.accountAddr, op.chainId, errorMessage)
    } catch (error) {
      this.emitError({
        level: 'silent',
        message: `Failed to handle the Safe deployment status update on network with id ${op.chainId}.`,
        error: error instanceof Error ? error : new Error(String(error))
      })
    }
  }

  /**
   * Refreshes the account state and checks if the Safe is deployed.
   * If the check fails, the Safe is treated as not deployed, so the requests
   * waiting for it don't hang forever (the deployment op is no longer tracked).
   * Pass `force` when the deployment status may have just changed. Uses the 'latest' state, so a
   * deployment that isn't mined yet counts as not deployed.
   */
  async #isSafeDeployedOnChain(
    accountAddr: string,
    chainId: bigint,
    force = false
  ): Promise<boolean> {
    try {
      await this.#accounts.updateAccountState(accountAddr, 'latest', [chainId], { force })
    } catch (error) {
      this.emitError({
        level: 'silent',
        message: `Failed to check if the Safe is deployed on network with id ${chainId}.`,
        error: error instanceof Error ? error : new Error(String(error))
      })
      return false
    }

    return !!this.#accounts.accountStates[accountAddr]?.[chainId.toString()]?.isDeployed
  }

  async build({ type, params }: BuildRequest) {
    await this.initialLoadPromise

    if (type === 'dappRequest') {
      await this.#buildDappProviderRequest(params.request, params.dappPromise)
    }

    if (type === 'calls') {
      const { userRequestParams, ...addOptions } = params
      await this.#addCallsUserRequest(userRequestParams, addOptions)
    }

    if (type === 'transferRequest') {
      await this.#buildTransferUserRequest(params)
    }

    if (type === 'nftTransferRequest') {
      await this.#buildNftTransferUserRequest(params)
    }

    if (type === 'swapAndBridgeRequest') {
      await this.#buildSwapAndBridgeUserRequest(params)
    }

    if (type === 'privacyPoolsRagequitRequest') {
      await this.#buildPrivacyPoolsRagequitUserRequest(params)
    }

    if (type === 'claimWalletRequest') {
      await this.#buildClaimWalletUserRequest(params)
    }

    if (type === 'mintVestingRequest') {
      await this.#buildMintVestingUserRequest(params)
    }

    if (type === 'intentRequest') {
      await this.#buildIntentUserRequest(params)
    }

    if (type === 'safeSignMessageRequest') {
      await this.#buildSafeSignMessageUserRequest(params)
    }

    if (type === 'onchainSafeRejection') {
      await this.#buildOnchainSafeRejection(params.requestId)
    }
  }

  #replyToSafeDeploymentRequest(
    uiRequestId: string | undefined,
    result: SafeDeploymentRequestResult
  ) {
    if (!uiRequestId) return

    this.#ui.message.sendUiMessage(
      result.success
        ? {
            requestId: uiRequestId,
            ok: true,
            res: { alreadyDeployed: result.alreadyDeployed }
          }
        : {
            requestId: uiRequestId,
            ok: false,
            error: result.error
          }
    )
  }

  /**
   * Builds a standalone Safe deployment request from the account's saved creation data.
   * Replies to the requesting UI so Deploy settings can show preparation failures in the
   * affected network row instead of closing without an explanation.
   */
  async buildSafeDeploymentRequest(
    accountAddr: Account['addr'],
    chainId: bigint,
    uiRequestId?: string
  ) {
    await this.initialLoadPromise

    const inFlightKey = `${accountAddr.toLowerCase()}:${chainId.toString()}`
    let requestInFlight = this.#safeDeploymentRequestsInFlight.get(inFlightKey)

    if (!requestInFlight) {
      requestInFlight = this.#prepareSafeDeploymentRequest(accountAddr, chainId).finally(() => {
        this.#safeDeploymentRequestsInFlight.delete(inFlightKey)
      })
      this.#safeDeploymentRequestsInFlight.set(inFlightKey, requestInFlight)
    }

    const result = await requestInFlight
    this.#replyToSafeDeploymentRequest(uiRequestId, result)

    return result.success
  }

  async #prepareSafeDeploymentRequest(
    accountAddr: Account['addr'],
    chainId: bigint
  ): Promise<SafeDeploymentRequestResult> {
    try {
      let account = this.#accounts.accounts.find((candidate) => candidate.addr === accountAddr)
      const network = this.#networks.networks.find((candidate) => candidate.chainId === chainId)
      const provider = this.#providers.providers[chainId.toString()]

      if (!account?.safeCreation || !network || !provider) {
        this.emitError({
          level: 'silent',
          message: SAFE_DEPLOYMENT_UNAVAILABLE_MESSAGE,
          error: new Error(
            `buildSafeDeploymentRequest: missing Safe account (${!account?.safeCreation}), network (${!network}) or provider (${!provider}) for ${accountAddr} on chain ${chainId.toString()}`
          )
        })
        return { success: false, error: 'unavailable' }
      }

      // 'pending' also counts a deployment that isn't mined yet, so a second one isn't sent
      await this.#accounts.updateAccountState(accountAddr, 'pending', [chainId])
      const accountState = this.#accounts.accountStates[accountAddr]?.[chainId.toString()]
      if (!accountState) {
        return { success: false, error: 'preparation-failed' }
      }
      if (accountState.isDeployed) {
        return { success: true, alreadyDeployed: true }
      }

      if (await this.#focusPendingSafeDeployment(accountAddr, chainId)) {
        return { success: true, alreadyDeployed: false }
      }

      if (!hasCompleteSafeCreationData(account.safeCreation)) {
        const safeCreation = await this.#recoverSafeCreation(
          account,
          this.#getPossibleSafeDeploymentSourceNetworks(accountAddr)
        )
        if (safeCreation) account = { ...account, safeCreation }
      }

      if (!hasCompleteSafeCreationData(account.safeCreation)) {
        return { success: false, error: 'unavailable' }
      }

      const deploymentCall = await getSafeDeploymentCall(account, provider)
      if (!deploymentCall) {
        return { success: false, error: 'unavailable' }
      }

      // An app or the wallet may have queued the deployment while this one was being prepared.
      // Checked right before creating the request, with no await in between, as adding a
      // second deployment of the same Safe to the transaction would make it fail
      if (await this.#focusPendingSafeDeployment(accountAddr, chainId)) {
        return { success: true, alreadyDeployed: false }
      }

      const deploymentParams: CallsUserRequestParams = {
        calls: [deploymentCall],
        meta: { accountAddr, chainId, isSafeDeploy: true }
      }

      // The deployment of an account other than the selected one waits, unbuilt, behind
      // a request to switch to it
      if (accountAddr !== this.#selectedAccount.account?.addr) {
        await this.#addCallsUserRequest(deploymentParams, { allowAccountSwitch: true })
        return { success: true, alreadyDeployed: false }
      }

      const deploymentRequest = await this.#createOrUpdateCallsUserRequest(deploymentParams)

      if (!deploymentRequest) {
        return { success: false, error: 'preparation-failed' }
      }

      const isDeploymentRequestAdded = () =>
        this.userRequests.some((request) => request.id === deploymentRequest.id)

      try {
        await this.addUserRequests([deploymentRequest])
      } catch (error) {
        if (!isDeploymentRequestAdded()) deploymentRequest.signAccountOp.destroy()
        throw error
      }

      if (!isDeploymentRequestAdded()) {
        deploymentRequest.signAccountOp.destroy()
        return { success: false, error: 'preparation-failed' }
      }

      return { success: true, alreadyDeployed: false }
    } catch (error) {
      // Most likely a temporary failure (e.g. the network didn't respond), so the user is
      // asked to try again instead of being sent to the Safe app
      this.emitError({
        level: 'silent',
        message: SAFE_DEPLOYMENT_PREPARATION_FAILED_MESSAGE,
        error: error instanceof Error ? error : new Error(String(error)),
        sendCrashReport: true
      })
      return { success: false, error: 'preparation-failed' }
    }
  }

  /**
   * Brings to the front the pending deployment of the Safe on the specified chain, or the
   * request to switch to the Safe if the deployment is waiting for it.
   * Returns whether there is a pending deployment.
   */
  async #focusPendingSafeDeployment(accountAddr: Account['addr'], chainId: bigint) {
    const deploymentWaitingAccountSwitch = this.userRequestsWaitingAccountSwitch.find(
      (request) =>
        request.kind === 'calls' &&
        !!request.meta.isSafeDeploy &&
        request.meta.accountAddr === accountAddr &&
        request.meta.chainId === chainId
    )
    if (deploymentWaitingAccountSwitch) {
      const switchAccountRequest = this.userRequests.find(
        (request) => request.id === deploymentWaitingAccountSwitch.meta.switchAccountRequestId
      )
      if (switchAccountRequest) await this.#focusUserRequestIfVisible(switchAccountRequest)
      return true
    }

    const pendingDeploymentRequest = this.#getSafeDeployRequest(accountAddr, chainId)
    if (!pendingDeploymentRequest) return false

    await this.#focusUserRequestIfVisible(pendingDeploymentRequest)
    return true
  }

  /**
   * Brings a request to the front, (re)opening the request window if the user closed it.
   * Requests of an account other than the selected one stay where they are.
   */
  async #focusUserRequestIfVisible(request: UserRequest) {
    if (!this.visibleUserRequests.includes(request)) return

    await this.#setCurrentUserRequest(request)
  }

  /** Builds or focuses a Safe transaction that rejects another transaction onchain. */
  async #buildOnchainSafeRejection(requestId: UserRequest['id']) {
    const request = this.userRequests.find((userRequest) => userRequest.id === requestId)
    if (!request || request.kind !== 'calls') return

    const { account, accountOp } = request.signAccountOp
    const nonce = getAccountOpNonce(accountOp)
    if (!account.safeCreation || nonce === null) return

    try {
      const existingSafeRejectionRequest = this.visibleUserRequests.find(
        (userRequest) =>
          userRequest.id !== request.id &&
          userRequest.kind === 'calls' &&
          !!userRequest.signAccountOp.account.safeCreation &&
          userRequest.meta.accountAddr === accountOp.accountAddr &&
          userRequest.meta.chainId === accountOp.chainId &&
          getAccountOpNonce(userRequest.signAccountOp.accountOp) === nonce &&
          isSafeRejectionCall(
            userRequest.signAccountOp.accountOp.calls,
            userRequest.signAccountOp.accountOp.accountAddr
          )
      )

      if (existingSafeRejectionRequest) {
        if (this.currentUserRequest?.id !== existingSafeRejectionRequest.id) {
          await this.#setCurrentUserRequest(existingSafeRejectionRequest)
        }
        return
      }

      const rejectionRequest = await this.#createOrUpdateCallsUserRequest(
        {
          calls: [{ to: ZeroAddress, value: 0n, data: '0x' }],
          meta: {
            accountAddr: accountOp.accountAddr,
            chainId: accountOp.chainId
          }
        },
        'open-request-window',
        { accountOpNonce: nonce }
      )

      if (rejectionRequest) {
        await this.addUserRequests([rejectionRequest], { executionType: 'open-request-window' })
      }
    } catch (e) {
      this.emitError({
        level: 'major',
        message: 'Could not prepare the transaction rejection. Please try again.',
        error: e instanceof Error ? e : new Error('Failed to build an onchain Safe rejection')
      })
    }
  }

  /** Builds an app request and tells the user when that fails. Rethrows, so the app hears why. */
  async #buildDappProviderRequest(
    request: DappProviderRequest,
    dappPromise: PendingDappPromise,
    heldForChainId?: bigint
  ) {
    try {
      await this.#processDappRequest(request, dappPromise, heldForChainId)
    } catch (e: any) {
      this.emitError({
        error: e,
        message: `Error processing app request${e.message ? `: ${e.message}` : '.'}`,
        level: 'major'
      })
      throw e
    }
  }

  /**
   * The one place every app request passes through, whatever brought it in - the injected
   * provider, the mobile WebView or WalletConnect. Requests that would collide with one another
   * are queued behind the one being built and built together; everything else builds straight
   * through. Resolves once the request has been added (or answered on the spot), and rejects
   * with what the app should be told, which is what `rpcFlow` turns into the RPC error.
   * `heldForChainId` is the network a request waited on to be turned on. The request is built
   * on it even when the app has moved to another network since.
   */
  async #processDappRequest(
    request: DappProviderRequest,
    dappPromise: PendingDappPromise,
    heldForChainId?: bigint
  ) {
    await this.initialLoadPromise

    if (this.#dapps.isDappSilenced(request.session.id)) {
      dappPromise.reject(ethErrors.provider.userRejectedRequest<any>('User rejected the request.'))
      return
    }

    await this.#guardHWSigning(true)

    const currentDapp = (await this.#getDapp(request.session.id)) || null
    const dapp =
      currentDapp && heldForChainId !== undefined
        ? { ...currentDapp, chainId: Number(heldForChainId) }
        : currentDapp

    const disabledNetwork = this.#getDisabledNetworkOfDappRequest(request, dapp)
    if (disabledNetwork) {
      await this.#holdUntilNetworkEnabled(disabledNetwork, { request, dappPromise })
      return
    }

    const key = this.#getDappRequestKey(request, dapp)

    if (!key) {
      await this.#buildDappRequest({ request, dappPromise, dapp })
      return
    }

    await this.#enqueueDappRequest(key, { request, dappPromise, dapp })
  }

  /** The disabled network an app's sign request is for, if it is for one */
  #getDisabledNetworkOfDappRequest(
    request: DappProviderRequest,
    dapp: Dapp | null
  ): Network | undefined {
    const kind = dappRequestMethodToRequestKind(request.method)
    if (!isSignRequest(kind)) return undefined

    const chainId = kind === 'calls' ? this.#getDappCallsChainId(request, dapp) : dapp?.chainId

    return this.#networks.disabledNetworks.find((n) => Number(n.chainId) === Number(chainId))
  }

  /**
   * Holds an app request for a disabled network behind a prompt to turn that network on, like an
   * account switch holds one for another account. Requests arriving for the same network join the
   * prompt already there instead of each opening their own.
   */
  async #holdUntilNetworkEnabled(network: Network, heldRequest: HeldDappRequest) {
    // Looked up and set with no await in between, so a request arriving meanwhile finds the prompt
    const existingPrompt = [...this.#dappRequestsWaitingNetworkEnable.values()].find(
      (prompt) => prompt.chainId === network.chainId
    )
    if (existingPrompt) {
      existingPrompt.heldRequests.push(heldRequest)
      return
    }

    const promptId = generateUuid()
    this.#dappRequestsWaitingNetworkEnable.set(promptId, {
      chainId: network.chainId,
      heldRequests: [heldRequest]
    })

    try {
      await this.#addBuiltDappRequest({
        id: promptId,
        kind: 'walletAddEthereumChain',
        meta: {
          params: [
            {
              chainId: networkChainIdToHex(network.chainId),
              chainName: network.name,
              rpcUrls: network.rpcUrls,
              nativeCurrency: { name: network.nativeAssetName, symbol: network.nativeAssetSymbol }
            }
          ],
          hasNextRequest: true
        },
        dappPromises: [
          {
            id: generateUuid(),
            session: heldRequest.request.session,
            meta: {},
            // Turning the network on is all it asks for - `resolveUserRequest` builds what it held
            resolve: () => {},
            // Rejected with the prompt, whether by the user or by the view closing
            reject: (error: any) =>
              this.#takeHeldDappRequests(promptId)?.forEach(({ dappPromise }) =>
                dappPromise.reject(error)
              )
          }
        ]
      } as WalletAddEthereumChainRequest)
    } finally {
      // Never added, e.g. turned away by a pending swap, so nothing would ever answer its apps
      if (!this.userRequests.some((r) => r.id === promptId)) {
        this.#takeHeldDappRequests(promptId)?.forEach(({ dappPromise }) =>
          dappPromise.reject(ethErrors.rpc.internal())
        )
      }
    }
  }

  /** Hands over the app requests a network prompt holds, and stops holding them */
  #takeHeldDappRequests(promptId: UserRequest['id']): HeldDappRequest[] | undefined {
    const heldRequests = this.#dappRequestsWaitingNetworkEnable.get(promptId)?.heldRequests
    this.#dappRequestsWaitingNetworkEnable.delete(promptId)

    return heldRequests
  }

  /**
   * What two app requests arriving at once would collide over, or null for the ones that can
   * always be built side by side (connecting, adding a chain, watching an asset). Transactions
   * collapse into one batch per account and chain; messages supersede one another per account.
   * Derived from the raw payload rather than a built request, so it never throws on a malformed
   * one - the payload is validated later, per request.
   */
  #getDappRequestKey(request: DappProviderRequest, dapp: Dapp | null): string | null {
    const kind = dappRequestMethodToRequestKind(request.method)

    // Always keyed, malformed payloads included, so every transaction goes through the batch
    // and its params are validated in the one place that knows how to answer only its own app
    if (kind === 'calls') {
      const params = request.params?.[0]
      const chainId = params?.calls && params.chainId ? Number(params.chainId) : dapp?.chainId

      return `calls:${String(params?.from).toLowerCase()}:${chainId}`
    }

    if (kind === 'message' || kind === 'typedMessage') {
      const accountAddr = kind === 'message' ? request.params?.[1] : request.params?.[0]
      if (!accountAddr) return null

      return `${kind}:${String(accountAddr).toLowerCase()}`
    }

    return null
  }

  /**
   * Puts the request in line behind the ones it would collide with and returns when its turn
   * has been served. The first request in also starts the drain, so a queue is never left
   * standing with nobody working it off.
   */
  #enqueueDappRequest(
    key: string,
    item: Pick<DappRequestQueueItem, 'request' | 'dappPromise' | 'dapp'>
  ): Promise<void> {
    const queue = this.#dappRequestQueues.get(key)

    return new Promise<void>((resolve, reject) => {
      const queueItem: DappRequestQueueItem = { ...item, settle: resolve, fail: reject }

      if (queue) {
        queue.push(queueItem)
        return
      }

      this.#dappRequestQueues.set(key, [queueItem])
      void this.#drainDappRequestQueue(key)
    })
  }

  /**
   * Works one queue off in batches, taking everything that has piled up while the previous
   * batch was building. Nothing awaits between finding the queue empty and dropping it, so a
   * request arriving at any point either joins the batch being built or starts a fresh queue.
   */
  async #drainDappRequestQueue(key: string) {
    const queue = this.#dappRequestQueues.get(key)
    if (!queue) return

    try {
      while (queue.length) {
        const batch = queue.splice(0)

        try {
          // Must never throw
          await this.#buildDappRequestBatch(batch)
        } catch (error) {
          // Just in case
          batch.forEach(({ fail }) => fail(error))
        }
      }
    } finally {
      // Just in case, should never happen - a queue left in the map is never drained again,
      // so everything the app sends on this key afterwards waits forever. On the normal path
      // the queue is already empty here and there is nothing left to answer.
      this.#dappRequestQueues.delete(key)
      queue.splice(0).forEach(({ fail }) => fail(ethErrors.rpc.internal()))
    }
  }

  async #buildDappRequestBatch(batch: DappRequestQueueItem[]) {
    // Everything in a batch is the same kind of request, so the first one decides where the
    // whole batch goes. The guard is only here to satisfy the type - a batch is never empty.
    const [first] = batch
    if (!first) return

    if (dappRequestMethodToRequestKind(first.request.method) === 'calls') {
      await this.#buildDappCallsBatch(batch)
      return
    }

    // Only the newest message is ever shown, so the older ones are turned down here. Not via
    // `rejectUserRequests` - that needs built requests, and these were never built.
    const superseded = batch.slice(0, -1)
    superseded.forEach(({ dappPromise, settle }) => {
      dappPromise.reject(
        ethErrors.provider.userRejectedRequest<any>('User rejected the message request')
      )
      settle()
    })

    const last = batch[batch.length - 1]!

    try {
      await this.#buildDappRequest(last)
      last.settle()
    } catch (error) {
      last.fail(error)
    }
  }

  /**
   * Builds every transaction in the batch into a single request, so ten fired at once cost one
   * estimation and one simulation instead of ten. A payload that doesn't validate costs only
   * its own app the request - the rest of the batch is built without it.
   */
  async #buildDappCallsBatch(batch: DappRequestQueueItem[]) {
    const [{ request: firstRequest, dapp }] = batch as [DappRequestQueueItem]

    try {
      if (!this.#selectedAccount.account) throw ethErrors.rpc.internal()

      // Every item in the batch is for the same chain by construction - that is what they were
      // keyed on - so the network and the account state are resolved once for all of them.
      const requestChainId = this.#getDappCallsChainId(firstRequest, dapp)
      const network = this.#networks.networks.find(
        (n) => Number(n.chainId) === Number(requestChainId)
      )
      if (!network) {
        throw ethErrors.provider.chainDisconnected('Transaction failed - unknown network')
      }

      // The batch shares an account as well, which is the one the transactions are prepared
      // for, selected or not. When it isn't in the wallet or the app isn't connected to it,
      // every item is turned away while it is validated, so each app still hears about its own
      // payload first.
      const requestAccount = this.#findDappAccount(firstRequest.params?.[0]?.from, dapp)
      let baseAcc: BaseAccount | null = null

      if (requestAccount) {
        const accountState = await this.#accounts.getOrFetchAccountOnChainState(
          requestAccount.addr,
          network.chainId
        )

        if (!accountState) {
          throw ethErrors.rpc.internal(
            'Transaction failed - unable to fetch account state for the requested account'
          )
        }

        baseAcc = getBaseAccount(
          requestAccount,
          accountState,
          network,
          this.#featureFlags.isFeatureEnabled('erc4337'),
          this.#featureFlags.isFeatureEnabled('eip7702')
        )
      }

      const built: { item: DappRequestQueueItem; params: DappCallsRequestParams }[] = []

      batch.forEach((item) => {
        try {
          built.push({ item, params: this.#normalizeDappCallsRequest(item, network, baseAcc) })
        } catch (error) {
          item.fail(error)
        }
      })

      if (!built.length) return

      const last = built[built.length - 1]!

      // The window opens with a loader only from here, so a payload that is turned away never
      // flashes it
      await this.#addCallsUserRequest(
        {
          calls: built.flatMap(({ params }) => params.calls),
          // The batch shares an account and a chain; of what is left, the newest request wins,
          // which is what merging them one by one used to end up with.
          meta: last.params.meta,
          dappPromises: built.map(({ params }) => params.dappPromise),
          dappSessionId: last.item.request.session.sessionId
        },
        { allowAccountSwitch: true, baseWindowId: firstRequest.session.windowId }
      )

      built.forEach(({ item }) => item.settle())
    } catch (error) {
      // Nothing was built, so every app in the batch is told the same thing
      batch.forEach((item) => item.fail(error))
    }
  }

  /**
   * The chain a transaction request is for. `wallet_sendCalls` (ERC-5792) carries its own,
   * everything else goes on the chain the app is connected to. Reads the payload the same
   * defensive way the key does, so a malformed one falls back to the app's chain instead of
   * throwing and taking the rest of the batch down with it.
   */
  #getDappCallsChainId(request: DappProviderRequest, dapp: Dapp | null) {
    const params = request.params?.[0]

    return params?.calls && params.chainId ? Number(params.chainId) : dapp?.chainId
  }

  /**
   * The wallet account an app request is for, or undefined when the address is missing, isn't
   * an account in the wallet or isn't one the app is connected to. The app is told the same in
   * every case, so it can't learn which accounts the wallet holds. Matched regardless of letter
   * case, the same way the batch key reads it.
   */
  #findDappAccount(address: unknown, dapp: Dapp | null): Account | undefined {
    const normalizedAddr = String(address).toLowerCase()
    const account = this.#accounts.accounts.find((a) => a.addr.toLowerCase() === normalizedAddr)

    if (!account || !isAccountAllowedForDapp(dapp?.accountPreferences, account.addr))
      return undefined

    return account
  }

  /**
   * Validates one transaction request and turns it into the calls and meta a user request is
   * built from. Throws the RPC error the app should be told when the payload doesn't hold up.
   */
  #normalizeDappCallsRequest(
    { request, dappPromise, dapp }: DappRequestQueueItem,
    network: Network,
    baseAcc: BaseAccount | null
  ): DappCallsRequestParams {
    if (!request.params?.[0])
      throw ethErrors.rpc.invalidParams('The transaction request has no parameters.')

    const isWalletSendCalls = !!request.params[0].calls
    const accountAddr = getAddress(request.params[0].from)

    if (!baseAcc)
      throw ethErrors.provider.unauthorized(
        "This app asked to send a transaction from an account that isn't in your wallet."
      )

    if (isWalletSendCalls && !request.params[0].calls.length)
      throw ethErrors.provider.unsupportedMethod({
        message: 'Request rejected - empty calls array not allowed!'
      })

    const calls: AccountOp['calls'] = isWalletSendCalls
      ? request.params[0].calls
      : [request.params[0]]

    if (calls.some(({ data }) => data && data.length % 2 === 1))
      throw ethErrors.rpc.invalidParams('A call has uneven number of character in the hex data.')
    if (calls.some(({ data }) => data && !isHex(data)))
      throw ethErrors.rpc.invalidParams('A call has invalid data.')

    // we are checking if to exists, because if it does not the call is a
    // valid contract  deployment
    if (calls.some(({ to }) => to && !isAddress(to)))
      throw ethErrors.rpc.invalidParams('A call has invalid "to" field ')

    const isDappOriginUnverified = isWcOriginUnverified(request.session)

    const paymasterService =
      isWalletSendCalls && !!request.params[0].capabilities?.paymasterService
        ? getPaymasterService(network.chainId, request.params[0].capabilities)
        : getAmbirePaymasterService(baseAcc, this.#relayerUrl)

    return {
      // Only the fields a dApp is meant to send are copied. Spreading the whole object would let a
      // dApp set internal fields of the call (e.g. `fullVisualization`, `isFallback`, `status`)
      // and the humanizer would later trust them as its own output.
      calls: calls.map((c) => ({
        to: c.to,
        data: c.data?.toLowerCase() || '0x',
        value: c.value ? getBigInt(c.value) : 0n,
        dapp: dapp ?? undefined,
        ...(isDappOriginUnverified && { isDappOriginUnverified }),
        dappPromiseId: dappPromise.id
      })),
      meta: {
        accountAddr,
        chainId: network.chainId,
        walletSendCallsVersion: isWalletSendCalls
          ? (request.params[0].version ?? '1.0.0')
          : undefined,
        paymasterService
      },
      dappPromise: { ...dappPromise, meta: { isWalletSendCalls } }
    }
  }

  /**
   * Builds one app request that isn't a transaction and hands it on. Resolves without adding
   * anything when the wallet answered the app itself, which is what auto-login does.
   */
  async #buildDappRequest({
    request,
    dappPromise,
    dapp
  }: Pick<DappRequestQueueItem, 'request' | 'dappPromise' | 'dapp'>) {
    const kind = dappRequestMethodToRequestKind(request.method)
    let userRequest: UserRequest | null = null

    if (kind === 'message') {
      userRequest = await this.#buildDappMessageRequest(request, dappPromise, dapp)
    } else if (kind === 'typedMessage') {
      userRequest = this.#buildDappTypedMessageRequest(request, dappPromise, dapp)
    } else {
      // Transactions never reach this point - they are always keyed and always batched
      userRequest = {
        id: generateUuid(),
        kind,
        meta: { params: request.params },
        dappPromises: [{ ...dappPromise, session: request.session, meta: {} }]
      } as UserRequest
    }

    if (!userRequest) return

    await this.#addBuiltDappRequest(userRequest)
  }

  /**
   * Whether the scam checker flags the app, or the page embedding it, as unsafe. Auto-login signs
   * without showing anything, so a flagged app must go through the regular sign-in prompt instead,
   * where the user sees the warning.
   */
  async #isDappFlaggedAsUnsafe(session: DappProviderRequest['session']): Promise<boolean> {
    // While the dApps are still loading from storage, a blacklisted dApp would read as LOADING
    await this.#dapps.initialLoadPromise

    return this.#dapps.isDappFlaggedAsUnsafe(session.origin, session.sessionId)
  }

  /**
   * A `personal_sign` request as either a plain message or a SIWE one. Returns null when the
   * message was signed by auto-login and the app already has its answer.
   */
  async #buildDappMessageRequest(
    request: DappProviderRequest,
    dappPromise: PendingDappPromise,
    dapp: Dapp | null
  ): Promise<UserRequest | null> {
    if (!this.#selectedAccount.account) throw ethErrors.rpc.internal()

    const msg = request.params
    if (!msg) {
      throw ethErrors.rpc.invalidRequest('No msg request to sign')
    }
    const msgAddress = getAddress(msg?.[1])

    if (!this.#findDappAccount(msgAddress, dapp))
      throw ethErrors.provider.unauthorized(MESSAGE_ACCOUNT_NOT_IN_WALLET_ERROR)

    const network = this.#networks.networks.find((n) => Number(n.chainId) === Number(dapp?.chainId))

    if (!network) {
      throw ethErrors.provider.chainDisconnected('Transaction failed - unknown network')
    }

    const userRequest = {
      id: generateUuid(),
      kind: 'message',
      meta: { params: { message: msg[0] }, accountAddr: msgAddress, chainId: network.chainId },
      dappPromises: [
        {
          ...dappPromise,
          session: request.session,
          meta: {}
        }
      ]
    } as PlainTextMessageUserRequest

    // SIWE
    const rawMessage = typeof msg[0] === 'string' ? msg[0] : ''
    const parsedSiweAndStatus = AutoLoginController.getParsedSiweMessage(
      rawMessage,
      request.session.origin
    )

    // Handle valid and invalid SIWE messages
    // If it's valid we want to try to auto-login the user
    // If it's not we want to flag it to the UI to inform the user
    if (!rawMessage || !parsedSiweAndStatus) return userRequest

    const { parsedSiwe, status } = parsedSiweAndStatus
    let autoLoginStatus: AutoLoginStatus = 'no-policy'

    if (parsedSiwe.address?.toLowerCase() !== msgAddress.toLowerCase()) {
      throw ethErrors.rpc.invalidRequest(
        'SIWE message address does not match the requested signing address'
      )
    }

    // A WalletConnect app that could not be confirmed to be the website it claims to be must not
    // use that website's auto-login, nor be offered one for it
    const isAutoLoginAllowedForOrigin =
      AutoLoginController.isAutoLoginAllowedForOrigin(parsedSiwe, request.session.origin) &&
      !isWcOriginUnverified(request.session)
    if (!isAutoLoginAllowedForOrigin) autoLoginStatus = 'unsupported'

    // Try to auto-login
    if (status === 'valid' && parsedSiwe && isAutoLoginAllowedForOrigin) {
      try {
        autoLoginStatus = this.#autoLogin.getAutoLoginStatus(parsedSiwe)

        // The signing authentication is mobile only, so elsewhere no app is ever confirmed for
        if (
          autoLoginStatus === 'active' &&
          (!isSigningAuthPlatform(this.#platform) || dapp?.signingAuthenticated) &&
          !(await this.#isDappFlaggedAsUnsafe(request.session))
        ) {
          // Sign and respond
          const signedMessage = await this.#autoLogin.autoLogin({
            message: rawMessage as `0x${string}`,
            chainId: network.chainId,
            accountAddr: msgAddress
          })

          if (!signedMessage) {
            throw new EmittableError({
              message: 'Auto-login failed. Please sign the message manually.',
              level: 'major',
              error: new Error('SIWE autologin - signedMessage is null')
            })
          }

          this.debugLog(
            'autoLogin',
            `SIWE auto-login with dapp ${request.session.origin} and account ${msgAddress} succeeded.`
          )

          dappPromise.resolve({ hash: signedMessage.signature })
          return null
        }
      } catch (e: any) {
        this.emitError({
          error: e,
          message: 'Auto-login failed. Please sign the message manually.',
          level: 'major'
        })
      }
    }

    return {
      ...userRequest,
      kind: 'siwe',
      meta: {
        ...userRequest.meta,
        params: {
          ...userRequest.meta.params,
          parsedMessage: parsedSiwe,
          autoLoginStatus,
          siweValidityStatus: status,
          isAutoLoginEnabledByUser: isAutoLoginAllowedForOrigin && this.#autoLogin.settings.enabled,
          autoLoginDuration: this.#autoLogin.settings.duration
        }
      }
    } as SiweMessageUserRequest
  }

  #buildDappTypedMessageRequest(
    request: DappProviderRequest,
    dappPromise: PendingDappPromise,
    dapp: Dapp | null
  ): UserRequest {
    if (!this.#selectedAccount.account) throw ethErrors.rpc.internal()

    const msg = request.params
    if (!msg) {
      throw ethErrors.rpc.invalidRequest('No msg request to sign')
    }
    const msgAddress = getAddress(msg?.[0])

    if (!this.#findDappAccount(msgAddress, dapp))
      throw ethErrors.provider.unauthorized(MESSAGE_ACCOUNT_NOT_IN_WALLET_ERROR)

    const network = this.#networks.networks.find((n) => Number(n.chainId) === Number(dapp?.chainId))

    if (!network) {
      throw ethErrors.provider.chainDisconnected('Transaction failed - unknown network')
    }

    let typedData = msg?.[1]

    try {
      typedData = parse(typedData)
    } catch (error) {
      console.error('Failed to parse typed data', error)
      throw ethErrors.rpc.invalidRequest('Invalid typedData provided')
    }

    if (!typedData?.types || !typedData?.domain || !typedData?.message || !typedData?.primaryType) {
      throw ethErrors.rpc.methodNotSupported(
        'Invalid typedData format - only typedData v4 is supported'
      )
    }

    const domainChainId = BigInt(typedData.domain.chainId || 0)
    if (domainChainId !== 0n && domainChainId !== network.chainId)
      throw ethErrors.rpc.invalidRequest(
        `The domain chainId (${typedData.domain.chainId}) does not match the current network chainId (${network.chainId})`
      )
    typedData.domain.chainId = network.chainId

    if (!typedData.types[typedData.primaryType])
      throw ethErrors.rpc.invalidParams('The primary data type is missing from the provided types')
    try {
      // we ignore the result because we only care if the func will fail
      hashTypedData({
        types: typedData.types,
        primaryType: typedData.primaryType,
        message: typedData.message,
        domain: typedData.domain
      })
    } catch (e) {
      console.error(e)
      throw ethErrors.rpc.invalidParams('The message contents did not match the provided types.')
    }

    if (isCallToSelfOrAmbireOp(typedData, this.#selectedAccount.account)) {
      throw ethErrors.rpc.methodNotSupported(AMBIRE_OPERATION_SIGNING_NOT_ALLOWED_MESSAGE)
    }

    return {
      id: generateUuid(),
      kind: 'typedMessage',
      meta: {
        params: {
          types: typedData.types,
          domain: typedData.domain,
          message: typedData.message,
          primaryType: typedData.primaryType
        },
        accountAddr: msgAddress,
        chainId: typedData.domain.chainId
      },
      dappPromises: [{ ...dappPromise, session: request.session, meta: {} }]
    } as TypedMessageUserRequest
  }

  /**
   * Puts a built app request that isn't a transaction in front of the user, or behind an
   * account switch if it needs one. Transactions go through `#addCallsUserRequest` instead.
   */
  async #addBuiltDappRequest(userRequest: UserRequest) {
    const [firstDappPromise] = userRequest.dappPromises

    let position: RequestPosition = 'last'

    const otherUserRequestFromSameDapp = this.userRequests.find((r) =>
      r.dappPromises.some((p) =>
        userRequest.dappPromises.map((promise) => promise.session.origin).includes(p.session.origin)
      )
    )

    if (!otherUserRequestFromSameDapp && !!firstDappPromise?.session.origin) {
      position = 'first'
    }

    const isASignOperationRequestedForAnotherAccount =
      isSignRequest(userRequest.kind) &&
      (userRequest as SignUserRequest).meta.accountAddr !== this.#selectedAccount.account?.addr

    // We can simply add the user request if it's not a sign operation
    // for another account
    if (!isASignOperationRequestedForAnotherAccount) {
      await this.addUserRequests([userRequest], {
        position,
        // A new request always takes focus, so the one the app just sent is what the user sees
        executionType: 'open-request-window'
      })
      return
    }

    await this.#addSwitchAccountUserRequest(userRequest as UserRequestWaitingAccountSwitch)
  }

  async #buildIntentUserRequest({
    recipientAddress,
    selectedToken,
    executionType = 'open-request-window'
  }: {
    amount: string
    recipientAddress: string
    selectedToken: TokenResult
    executionType: RequestExecutionType
  }) {
    await this.initialLoadPromise
    if (!this.#selectedAccount.account) return

    if (!this.#transactionManager) {
      this.emitError({
        error: new Error('Error: TransactionManagerController feature is not enabled'),
        message: 'This feature is currently disabled',
        level: 'major'
      })
      return
    }

    const accountState = await this.#accounts.getOrFetchAccountOnChainState(
      this.#selectedAccount.account.addr,
      selectedToken.chainId
    )

    if (!accountState) {
      this.emitError({
        level: 'major',
        message:
          "Transaction couldn't be processed because required account data couldn't be retrieved. Please try again later or contact Ambire support.",
        error: new Error(
          `requestsController error: accountState for ${
            this.#selectedAccount.account?.addr
          } is undefined on network with id ${selectedToken.chainId}`
        )
      })
      return
    }

    const baseAcc = getBaseAccount(
      this.#selectedAccount.account,
      accountState,
      this.#networks.networks.find((net) => net.chainId === selectedToken.chainId)!,
      this.#featureFlags.isFeatureEnabled('erc4337'),
      this.#featureFlags.isFeatureEnabled('eip7702')
    )

    const requestParams = getIntentRequestParams({
      selectedAccount: this.#selectedAccount.account.addr,
      selectedToken,
      recipientAddress,
      paymasterService: getAmbirePaymasterService(baseAcc, this.#relayerUrl),
      transactions: this.#transactionManager.intent?.transactions
    })

    if (!requestParams) {
      this.emitError({
        level: 'major',
        message: 'Unexpected error while building intent request',
        error: new Error(
          'buildUserRequestFromIntentRequest: bad parameters passed to buildIntentUserRequest'
        )
      })
      return
    }

    const userRequest = await this.#createOrUpdateCallsUserRequest(
      {
        ...requestParams,
        dappPromises: []
      },
      executionType
    )
    if (userRequest) await this.addUserRequests([userRequest], { executionType, position: 'last' })
  }

  async #buildSafeSignMessageUserRequest({
    chainId,
    signed,
    message,
    messageHash,
    created,
    signatures,
    dappName,
    dappUrl
  }: {
    chainId: bigint
    signed: string[]
    message: Hex | EIP712TypedData
    messageHash: Hex
    created: number
    signatures: Hex[]
    dappName?: string
    dappUrl?: string
  }) {
    await this.initialLoadPromise
    if (!this.#selectedAccount.account) return

    // plain text
    if (typeof message === 'string') {
      const req: PlainTextMessageUserRequest = {
        id: uuidv4(),
        kind: 'message',
        dappPromises: [],
        meta: {
          params: { message: message as Hex },
          accountAddr: this.#selectedAccount.account.addr,
          chainId,
          keepRequestAlive: true,
          signed,
          hash: messageHash,
          created,
          signatures,
          dappName,
          dappUrl
        }
      }
      await this.addUserRequests([req], { position: 'last', executionType: 'queue' })
      return
    }

    const typedData = message as EIP712TypedData
    if (typedData.domain.salt && typeof typedData.domain.salt !== 'string') {
      typedData.domain.salt = hexlify(new Uint8Array(typedData.domain.salt))
    }

    // eip-712
    const req: TypedMessageUserRequest = {
      id: uuidv4(),
      kind: 'typedMessage',
      dappPromises: [],
      meta: {
        // basically, it's the same eip-712 message but one is coming
        // from Safe with the Safe typehints, and other is ethers
        params: typedData as {
          domain: TypedDataDomain
          types: Record<string, Array<TypedDataField>>
          message: Record<string, any>
          primaryType: keyof Record<string, Array<TypedDataField>>
        },
        accountAddr: this.#selectedAccount.account.addr,
        chainId,
        keepRequestAlive: true,
        signed,
        hash: messageHash,
        created,
        signatures,
        dappName,
        dappUrl
      }
    }
    await this.addUserRequests([req], { position: 'last', executionType: 'queue' })
  }

  /**
   * The base account of the selected account on the given chain, needed to pick the paymaster
   * of a transfer. Emits an error and returns `null` when the account data can't be retrieved.
   */
  async #getTransferBaseAccount(chainId: bigint) {
    if (!this.#selectedAccount.account) return null

    const accountState = await this.#accounts.getOrFetchAccountOnChainState(
      this.#selectedAccount.account.addr,
      chainId
    )

    if (!accountState) {
      this.emitError({
        level: 'major',
        message:
          "Transaction couldn't be processed because required account data couldn't be retrieved. Please try again later or contact Ambire support.",
        error: new Error(
          `requestsController error: accountState for ${
            this.#selectedAccount.account?.addr
          } is undefined on network with id ${chainId}`
        )
      })
      return null
    }

    return getBaseAccount(
      this.#selectedAccount.account,
      accountState,
      this.#networks.networks.find((net) => net.chainId === chainId)!,
      this.#featureFlags.isFeatureEnabled('erc4337'),
      this.#featureFlags.isFeatureEnabled('eip7702')
    )
  }

  async #buildTransferUserRequest({
    amount,
    amountInFiat,
    recipientAddress,
    recipientDomain,
    selectedToken,
    executionType = 'open-request-window',
    privacyPoolsSeedId
  }: {
    amount: string
    amountInFiat: bigint
    recipientAddress: string
    recipientDomain: string | undefined
    selectedToken: TokenResult
    executionType: RequestExecutionType
    privacyPoolsSeedId?: string
  }) {
    await this.initialLoadPromise
    if (!this.#selectedAccount.account) return

    const baseAcc = await this.#getTransferBaseAccount(selectedToken.chainId)
    if (!baseAcc) return

    const paymasterService = getAmbirePaymasterService(baseAcc, this.#relayerUrl)
    // A transfer to a Privacy Pools account is a deposit
    const callsRequestParams = privacyPoolsSeedId
      ? {
          calls: await this.#transfer.buildPrivacyPoolsDepositCalls({
            seedId: privacyPoolsSeedId,
            selectedToken,
            amount
          }),
          meta: {
            chainId: selectedToken.chainId,
            accountAddr: this.#selectedAccount.account.addr,
            paymasterService
          }
        }
      : getTransferRequestParams({
          selectedAccount: this.#selectedAccount.account.addr,
          amount,
          amountInFiat,
          selectedToken,
          recipientAddress,
          paymasterService,
          recipientDomain
        })

    if (!callsRequestParams) {
      this.emitError({
        level: 'major',
        message: 'Unexpected error while building transfer request',
        error: new Error(
          'buildUserRequestFromTransferRequest: bad parameters passed to buildTransferUserRequest'
        )
      })
      return
    }

    const userRequest = await this.#createOrUpdateCallsUserRequest(
      callsRequestParams,
      executionType
    )
    if (userRequest) await this.addUserRequests([userRequest], { position: 'last', executionType })
    this.#transfer.resetForm() // reset the transfer form after adding a req
  }

  async #buildNftTransferUserRequest({
    nft,
    recipientAddress,
    recipientDomain,
    executionType = 'open-request-window'
  }: {
    nft: TransferNft
    recipientAddress: string
    recipientDomain: string | undefined
    executionType: RequestExecutionType
  }) {
    await this.initialLoadPromise
    if (!this.#selectedAccount.account) return

    const baseAcc = await this.#getTransferBaseAccount(nft.chainId)
    if (!baseAcc) return

    const callsRequestParams = getNftTransferRequestParams({
      nft,
      selectedAccount: this.#selectedAccount.account.addr,
      recipientAddress,
      recipientDomain,
      paymasterService: getAmbirePaymasterService(baseAcc, this.#relayerUrl)
    })

    if (!callsRequestParams) {
      this.emitError({
        level: 'major',
        message: "We couldn't prepare the NFT transfer. Please check the recipient and try again.",
        error: new Error(
          'buildNftTransferUserRequest: bad parameters passed to getNftTransferRequestParams'
        )
      })
      return
    }

    const userRequest = await this.#createOrUpdateCallsUserRequest(
      callsRequestParams,
      executionType
    )
    if (userRequest) await this.addUserRequests([userRequest], { position: 'last', executionType })
    this.#transfer.resetForm() // reset the transfer form after adding a req
  }

  async #buildSwapAndBridgeUserRequest({
    openActionWindow,
    activeRouteId,
    quote
  }: {
    openActionWindow: boolean
    activeRouteId?: SwapAndBridgeActiveRoute['activeRouteId']
    quote?: SwapAndBridgeQuote
  }) {
    await this.withStatus(
      'buildSwapAndBridgeUserRequest',
      async () => {
        const transaction: SwapAndBridgeSendTxRequest | undefined =
          this.#swapAndBridge.signAccountOpController?.accountOp.meta?.swapTxn

        if (!this.#selectedAccount.account || !transaction) {
          const errorDetails = `missing ${
            this.#selectedAccount.account ? 'selected account' : 'transaction'
          } info`
          const error = new SwapAndBridgeError(
            `Something went wrong when preparing your request. Please try again later or contact Ambire support. Error details: <${errorDetails}>`
          )
          throw new EmittableError({ message: error.message, level: 'major', error })
        }

        // Read before anything is awaited: the form can be reset while the request is being
        // built (e.g. the user leaves the "Added to batch" screen), which would otherwise skip
        // adding the active route and leave the swap untracked once the batch is sent.
        // The quote must also be the one the transaction was built from
        const quoteForActiveRoute =
          this.#swapAndBridge.formStatus === SwapAndBridgeFormStatus.ReadyToSubmit &&
          this.#swapAndBridge.quote?.selectedRoute?.routeId === transaction.activeRouteId
            ? this.#swapAndBridge.quote
            : null

        // The user selected another route and its transaction is still being prepared. The form
        // is not ready to submit then, but the screen may not show that yet. Adding it now would
        // add the previously selected route instead of the one the user picked
        if (
          !activeRouteId &&
          this.#swapAndBridge.quote?.selectedRoute?.routeId !== transaction.activeRouteId
        ) {
          const message = 'The selected route is still loading. Please try again in a moment.'
          throw new EmittableError({
            message,
            level: 'major',
            error: new SwapAndBridgeError(message)
          })
        }

        // learn the receiving token
        if (this.#swapAndBridge.toSelectedToken && this.#swapAndBridge.toChainId) {
          this.#addTokensToBeLearned(
            [this.#swapAndBridge.toSelectedToken.address],
            BigInt(this.#swapAndBridge.toChainId)
          )
        }

        const network = this.#networks.networks.find(
          (n) => Number(n.chainId) === transaction!.chainId
        )!

        const accountState = await this.#accounts.getOrFetchAccountOnChainState(
          this.#selectedAccount.account.addr,
          network.chainId
        )

        if (!accountState) {
          const error = new SwapAndBridgeError(
            "Required account data couldn't be retrieved. Please try again later or contact Ambire support."
          )
          throw new EmittableError({ message: error.message, level: 'major', error })
        }

        const baseAcc = getBaseAccount(
          this.#selectedAccount.account,
          accountState,
          network,
          this.#featureFlags.isFeatureEnabled('erc4337'),
          this.#featureFlags.isFeatureEnabled('eip7702')
        )
        const swapAndBridgeRequestParams = await getSwapAndBridgeRequestParams(
          transaction,
          network.chainId,
          this.#selectedAccount.account,
          this.#providers.providers[network.chainId.toString()]!,
          accountState,
          getAmbirePaymasterService(baseAcc, this.#relayerUrl),
          quote
        )

        const userRequest = await this.#createOrUpdateCallsUserRequest(
          swapAndBridgeRequestParams,
          openActionWindow ? 'open-request-window' : 'queue'
        )
        if (userRequest) {
          await this.addUserRequests([userRequest], {
            position: 'last',
            executionType: openActionWindow ? 'open-request-window' : 'queue'
          })
        }

        if (quoteForActiveRoute) {
          this.#swapAndBridge.addActiveRoute({
            quote: quoteForActiveRoute,
            userTxIndex: transaction.userTxIndex
          })
        }

        if (activeRouteId) {
          this.#swapAndBridge.updateActiveRoute(
            activeRouteId,
            {
              userTxIndex: transaction.userTxIndex,
              userTxHash: null
            },
            true
          )
        }

        this.#swapAndBridge.resetForm()
        if (openActionWindow) {
          this.#swapAndBridge.unloadScreen('popup', true)
        }
      },
      true
    )
  }

  async #buildClaimWalletUserRequest({ token }: { token: TokenResult }) {
    if (!this.#selectedAccount.account) return

    const claimableRewardsData = (
      this.#selectedAccount.portfolio.portfolioState.rewards?.result as PortfolioRewardsResult
    )?.claimableRewardsData

    if (!claimableRewardsData) return

    const userRequestParams = getClaimWalletRequestParams({
      selectedAccount: this.#selectedAccount.account.addr,
      selectedToken: token,
      claimableRewardsData
    })
    const userRequest = await this.#createOrUpdateCallsUserRequest(userRequestParams)
    if (userRequest) await this.addUserRequests([userRequest])
  }

  async #buildPrivacyPoolsRagequitUserRequest({
    accountAddr,
    chainId,
    calls
  }: {
    accountAddr: string
    chainId: bigint
    calls: Call[]
  }) {
    const { account } = this.#selectedAccount
    // Selected first by the caller, as the call only works from the account that deposited.
    // Thrown rather than emitted, so the caller's status does not report it as done
    if (account?.addr !== accountAddr) {
      throw new EmittableError({
        level: 'major',
        message: 'Could not prepare taking back this deposit. Please try again.',
        error: new Error('requestsController: the ragequit depositor is not the selected account')
      })
    }

    const accountState = await this.#accounts.getOrFetchAccountOnChainState(accountAddr, chainId)
    const network = this.#networks.networks.find((net) => net.chainId === chainId)
    if (!accountState || !network) {
      throw new EmittableError({
        level: 'major',
        message:
          "Transaction couldn't be processed because required account data couldn't be retrieved. Please try again later or contact Ambire support.",
        error: new Error(
          `requestsController error: accountState for ${accountAddr} is undefined on network with id ${chainId}`
        )
      })
    }

    const baseAcc = getBaseAccount(
      account,
      accountState,
      network,
      this.#featureFlags.isFeatureEnabled('erc4337'),
      this.#featureFlags.isFeatureEnabled('eip7702')
    )
    const userRequest = await this.#createOrUpdateCallsUserRequest({
      calls,
      meta: {
        chainId,
        accountAddr,
        paymasterService: getAmbirePaymasterService(baseAcc, this.#relayerUrl)
      }
    })
    if (userRequest) await this.addUserRequests([userRequest], { position: 'last' })
  }

  async #buildMintVestingUserRequest({ token }: { token: TokenResult }) {
    if (!this.#selectedAccount.account) return

    const addrVestingData = (
      this.#selectedAccount.portfolio.portfolioState.rewards?.result as PortfolioRewardsResult
    )?.addrVestingData

    if (!addrVestingData) return
    const userRequestParams = getMintVestingRequestParams({
      selectedAccount: this.#selectedAccount.account.addr,
      selectedToken: token,
      addrVestingData
    })
    const userRequest = await this.#createOrUpdateCallsUserRequest(userRequestParams)
    if (userRequest) await this.addUserRequests([userRequest])
  }

  #rejectAmbireOperationTypedDataRequest(req: TypedMessageUserRequest) {
    req.dappPromises.forEach((p) => {
      p.reject(ethErrors.rpc.methodNotSupported(AMBIRE_OPERATION_SIGNING_NOT_ALLOWED_MESSAGE))
    })
  }

  async #addSwitchAccountUserRequest(req: UserRequestWaitingAccountSwitch) {
    // A request the wallet builds (e.g. one per network for the same change) waits for the
    // switch the user is already asked for, so they are asked to switch only once. An app's
    // request keeps a switch of its own, as refusing it must answer only that app
    const sharedSwitchAccountRequestId = !req.dappPromises.length
      ? this.userRequestsWaitingAccountSwitch.find(
          (waitingRequest) =>
            waitingRequest.meta.accountAddr === req.meta.accountAddr &&
            !waitingRequest.dappPromises.length &&
            !!waitingRequest.meta.switchAccountRequestId
        )?.meta.switchAccountRequestId
      : undefined
    if (sharedSwitchAccountRequestId) {
      req.meta.switchAccountRequestId = sharedSwitchAccountRequestId
      this.userRequestsWaitingAccountSwitch.push(req)
      this.emitUpdate()
      return
    }

    const switchAccountUserRequest = buildSwitchAccountUserRequest({
      switchToAccountAddr: req.meta.accountAddr,
      nextRequestKind: req.kind,
      dappPromises: req.dappPromises
    })
    req.meta.switchAccountRequestId = switchAccountUserRequest.id
    this.userRequestsWaitingAccountSwitch.push(req)
    await this.addUserRequests([switchAccountUserRequest], {
      position: 'last',
      executionType: 'open-request-window'
    })
  }

  /** Adds back the requests a switch request held, once the user is on the account they are for. */
  async #resumeRequestsWaitingAccountSwitch(
    userRequests: UserRequest[],
    callsParams: CallsWaitingAccountSwitch[]
  ) {
    if (!userRequests.length && !callsParams.length) return

    // The switch request is already gone, so the view is empty until these are back, which is
    // not a reason to close it. Closing it would also refuse the app whose request is coming back.
    this.#userRequestsBeingAdded += 1

    try {
      if (userRequests.length) {
        try {
          await this.addUserRequests(userRequests, { skipFocus: true })
        } catch (error) {
          this.#failResumedRequest(
            userRequests.flatMap((r) => r.dappPromises),
            error
          )
        }
      }

      // One at a time, so calls for the same account and chain join one batch (including the one
      // the account may already have) instead of replacing each other. A failure costs only its
      // own apps the request, the rest are still added.
      for (const calls of callsParams) {
        try {
          await this.#addCallsUserRequest(calls, { skipFocus: true })
        } catch (error) {
          this.#failResumedRequest(calls.dappPromises, error)
        }
      }
    } finally {
      this.#userRequestsBeingAdded -= 1
    }
  }

  /**
   * Tells the apps that a request held behind a switch couldn't be added back. Nothing else
   * would ever answer them.
   */
  #failResumedRequest(dappPromises: UserRequest['dappPromises'], error: unknown) {
    this.emitError({
      level: 'major',
      message: "The request couldn't be opened after switching accounts. Please try again.",
      error: error as Error
    })

    dappPromises.forEach((p) => p.reject(ethErrors.rpc.internal()))
  }

  // ! IMPORTANT !
  // Banners that depend on async data from sub-controllers should be implemented
  // in the sub-controllers themselves. This is because updates in the sub-controllers
  // will not trigger emitUpdate in the MainController, therefore the banners will
  // remain the same until a subsequent update in the MainController.
  get banners(): Banner[] {
    if (!this.#selectedAccount.account || !this.#networks.isInitialized) return []

    return [
      ...getAccountOpBanners({
        callsUserRequestsByNetwork: getCallsUserRequestsByNetwork(
          this.#selectedAccount.account.addr,
          this.userRequests
        ),
        selectedAccount: this.#selectedAccount.account,
        networks: this.#networks.networks
      }),
      ...getDappUserRequestsBanners(this.#selectedAccount.account, this.visibleUserRequests),
      ...getSafeMessageRequestBanners(this.#selectedAccount.account, this.userRequests)
    ]
  }

  #getPossibleSafeDeploymentSourceNetworks(accountAddr: Account['addr']): Network[] {
    return this.#networks.networks.filter(
      ({ chainId }) =>
        SAFE_NETWORKS.includes(Number(chainId)) &&
        !!this.#providers.providers[chainId.toString()] &&
        !!this.#accounts.accountStates[accountAddr]?.[chainId.toString()]?.isDeployed
    )
  }

  async #recoverSafeCreation(
    account: Account,
    sourceNetworks: Network[]
  ): Promise<SafeAccountCreation | null> {
    // The creation data comes from the Safe API, which the user opted out of. The request is
    // turned away, asking the user to activate the Safe on this network in the Safe app instead.
    // Read once the flags are loaded, as until then they are the defaults (e.g. a dapp request
    // right after the background restarted)
    await this.#featureFlags.initialLoadPromise
    if (!this.#featureFlags.isFeatureEnabled('safeApi')) return null

    for (const network of sourceNetworks) {
      const provider = this.#providers.providers[network.chainId.toString()]
      if (!provider) return null

      const safeCreation = await findDeployData(account.addr, network.chainId, provider)
      if (safeCreation instanceof Error) return null

      // always updaate with the latest info found
      const error = await this.#accounts
        .updateSafeCreation(account.addr, safeCreation)
        .catch((e: Error) => e)
      if (error) return null
      return safeCreation
    }

    return null
  }

  /**
   * Builds the call that deploys the Safe on the specified chain. If a property needed for the
   * deploy is missing, it's recovered first from a chain the Safe is already deployed on.
   * Returns null if the deployment can't be built.
   */
  async #buildSafeDeploymentCall(
    account: Account,
    chainId: bigint
  ): Promise<{ account: Account; safeDeploymentCall: Call } | null> {
    let accountWithCreation = account

    if (!hasCompleteSafeCreationData(account.safeCreation)) {
      const safeCreation: SafeAccountCreation | null = await this.#recoverSafeCreation(
        account,
        this.#getPossibleSafeDeploymentSourceNetworks(account.addr)
      )
      if (!safeCreation) return null

      accountWithCreation = { ...account, safeCreation }
    }

    const provider = this.#providers.providers[chainId.toString()]
    if (!provider) {
      this.emitError({
        level: 'expected',
        message: `Network with id ${chainId.toString()} is not enabled`,
        error: new Error(`Network with id ${chainId.toString()} is not enabled`)
      })
      return null
    }

    const safeDeploymentCall = await getSafeDeploymentCall(accountWithCreation, provider)
    if (!safeDeploymentCall) {
      this.emitError({
        level: 'expected',
        message: SAFE_DEPLOYMENT_UNAVAILABLE_MESSAGE,
        error: new Error(
          `Safe deployment data does not derive account ${account.addr} on chain ${chainId.toString()}`
        )
      })
      return null
    }

    return { account: accountWithCreation, safeDeploymentCall }
  }

  /**
   * Returns the pending request that deploys the Safe on the specified chain, or creates one
   * with the passed deployment call if there isn't one yet.
   */
  async #getOrCreateSafeDeployRequest(
    accountAddr: Account['addr'],
    chainId: bigint,
    safeDeploymentCall: Call,
    executionType: RequestExecutionType
  ): Promise<CallsUserRequest | undefined> {
    // A deployment for this Safe is already pending - the new request waits for it as well
    const existingSafeDeploymentRequest = this.#getSafeDeployRequest(accountAddr, chainId)
    if (existingSafeDeploymentRequest) return existingSafeDeploymentRequest

    return this.#createOrUpdateCallsUserRequest(
      {
        calls: [safeDeploymentCall],
        meta: { accountAddr, chainId, isSafeDeploy: true }
      },
      executionType
    )
  }

  /**
   * A Safe can send transactions and sign messages only on chains it's deployed on, so a
   * request for a chain where it isn't gets a request that deploys it first.
   * `isDeployed` is the freshly fetched state, if the caller has it. Otherwise the known one is
   * used and confirmed onchain when it says the Safe isn't deployed, as it may be outdated.
   * Resolves with:
   * - `undefined` if no deployment is needed (not a Safe or already deployed)
   * - the deployment request (the pending one, if there is one)
   * - `null` if the deployment can't be done
   */
  async #getSafeDeployRequestFor(
    req:
      | CallsUserRequest
      | PlainTextMessageUserRequest
      | TypedMessageUserRequest
      | SiweMessageUserRequest,
    executionType: RequestExecutionType,
    isDeployed?: boolean
  ): Promise<CallsUserRequest | undefined | null> {
    const { accountAddr, chainId } = req.meta
    const account = this.#accounts.accounts.find((acc) => acc.addr === accountAddr)
    if (!account?.safeCreation) return undefined

    const pendingSafeDeploymentRequest = this.#getSafeDeployRequest(accountAddr, chainId)
    if (pendingSafeDeploymentRequest) return pendingSafeDeploymentRequest

    if (isDeployed !== undefined) {
      if (isDeployed) return undefined
    } else {
      const isKnownAsDeployed =
        !!this.#accounts.accountStates[accountAddr]?.[chainId.toString()]?.isDeployed
      if (isKnownAsDeployed || (await this.#isSafeDeployedOnChain(accountAddr, chainId)))
        return undefined
    }

    const safeDeployment = await this.#buildSafeDeploymentCall(account, chainId)
    if (!safeDeployment) return null

    const safeDeploymentRequest = await this.#getOrCreateSafeDeployRequest(
      accountAddr,
      chainId,
      safeDeployment.safeDeploymentCall,
      executionType
    )

    return safeDeploymentRequest ?? null
  }

  /**
   * Turns away a request whose Safe can't be deployed on its chain, as the Safe can't
   * send or sign it there.
   */
  async #dropRequestWithoutSafeDeployment(req: UserRequest) {
    req.dappPromises.forEach((promise) => {
      promise.reject(
        ethErrors.rpc.transactionRejected({
          message: SAFE_DEPLOYMENT_UNAVAILABLE_MESSAGE
        })
      )
    })

    if (!this.userRequests.includes(req)) {
      if (req.kind === 'calls') req.signAccountOp.destroy()
      return
    }

    // Only possible for a transaction already waiting in the batch. Taking it out empties
    // the view for as long as the rest of the batch is added, which is not a reason to close it
    this.#userRequestsBeingAdded += 1
    try {
      await this.removeUserRequests([req.id], { shouldOpenNextRequest: false })
    } finally {
      this.#userRequestsBeingAdded -= 1
    }
  }

  /**
   * Adds the calls to the batch of the account they are for, creating one if it has none. With
   * `allowAccountSwitch`, calls for an account other than the selected one wait behind a
   * request to switch to it instead, so they never join a batch the user isn't looking at.
   */
  async #addCallsUserRequest(
    requestParams: CallsUserRequestParams,
    {
      executionType,
      allowAccountSwitch = false,
      ...addOptions
    }: {
      executionType?: RequestExecutionType
      allowAccountSwitch?: boolean
      baseWindowId?: number
      position?: RequestPosition
      skipFocus?: boolean
    } = {}
  ) {
    // A cancel comes in as the pending transaction it replaces. Its calls are swapped for empty
    // ones here, whatever calls it came with, so a cancel never runs anything
    const cancelAccountOp =
      requestParams.accountOp && TxnReplacement.isCancel(requestParams.accountOp)
        ? toCancelAccountOp(requestParams.accountOp)
        : undefined
    const params: CallsUserRequestParams = cancelAccountOp
      ? { ...requestParams, calls: cancelAccountOp.calls, accountOp: cancelAccountOp }
      : requestParams

    if (allowAccountSwitch && params.meta.accountAddr !== this.#selectedAccount.account?.addr) {
      // Checked again against the batch they join once the user switches, but a request that
      // is over the cap on its own is turned away now rather than after the user has switched
      if (this.#rejectDappCallsOverCap(params.calls.length, params.dappPromises ?? [])) return

      // A speed up or cancel is started from the account that has the pending alert, so the user
      // is taken back there once it is done. Other requests are what the user came to switch for
      const startingAccountAddr = this.#selectedAccount.account?.addr
      const shouldSwitchBack =
        !!startingAccountAddr && !!params.accountOp && TxnReplacement.isSpeedUp(params.accountOp)

      await this.#addSwitchAccountUserRequest({
        ...params,
        meta: shouldSwitchBack
          ? { ...params.meta, switchBackToAccountAddr: startingAccountAddr }
          : params.meta,
        kind: 'calls',
        dappPromises: params.dappPromises ?? []
      })
      return
    }

    // The speed up being built opens once it's ready, so pressing Speed up again meanwhile
    // has nothing to add
    const speedUpKey = this.#getSpeedUpKey(params.accountOp)
    if (speedUpKey && this.#speedUpsBeingBuilt.has(speedUpKey)) return
    if (speedUpKey) this.#speedUpsBeingBuilt.add(speedUpKey)

    // An app's transaction waits for the account state, so its window opens with a loader now
    let pending: PendingUserRequest | undefined
    if (params.dappPromises?.length) {
      pending = { isClosed: false }
      this.#pendingUserRequests.push(pending)
      this.emitUpdate()
      void this.openRequestWindow({
        baseWindowId: addOptions.baseWindowId,
        skipFocus: addOptions.skipFocus
      })
    }

    try {
      const userRequest = await this.#createOrUpdateCallsUserRequest(params, executionType)
      if (!userRequest) return

      // Closing the loader keeps the request in the queue, as closing its window would
      let addExecutionType = executionType
      if (pending?.isClosed) {
        userRequest.signAccountOp.pause()
        addExecutionType = 'queue'
      }
      await this.addUserRequests([userRequest], { executionType: addExecutionType, ...addOptions })
    } finally {
      if (speedUpKey) this.#speedUpsBeingBuilt.delete(speedUpKey)
      if (pending) await this.#removePendingUserRequest(pending)
      // Sent once, after the last closed loader is done, even when its transaction failed to build
      const isLastClosedPendingUserRequest =
        pending?.isClosed && !this.#pendingUserRequests.some((p) => p.isClosed)
      if (isLastClosedPendingUserRequest) await this.#notifyQueuedTransactions()
    }
  }

  /**
   * Turns the apps away when a batch would hold more than `MAX_DAPP_CALLS_PER_REQUEST` calls,
   * and tells the user why. Returns whether it did. Calls the wallet adds on its own (no app
   * promises) are never capped.
   */
  #rejectDappCallsOverCap(
    callsCount: number,
    dappPromises: CallsUserRequest['dappPromises']
  ): boolean {
    if (!dappPromises.length || callsCount <= MAX_DAPP_CALLS_PER_REQUEST) return false

    const errorMessage = `This app tried to send too many transactions at once. Up to ${MAX_DAPP_CALLS_PER_REQUEST} can wait for your approval at a time.`

    this.emitError({
      level: 'major',
      message: errorMessage,
      error: new Error(
        `requestsController: an app asked for ${callsCount} calls on one request, over the ${MAX_DAPP_CALLS_PER_REQUEST} cap`
      )
    })

    dappPromises.forEach((p) => p.reject(ethErrors.rpc.limitExceeded({ message: errorMessage })))

    return true
  }

  /**
   * Whether the Safe txn from the Safe API is the one the open request signs, so it only
   * brings the signatures of more owners. What the user reviews and what gets signed must
   * stay the same, so a different one is reported, and the caller must ignore it. The same
   * Safe txn hash can't belong to another txn (see SafeController.fetchPending)
   */
  #isSameSafeTxAsOpen(request: CallsUserRequest, safeTx?: SafeMultisigTransactionResponse) {
    if (!safeTx) return true

    const { accountOp } = request.signAccountOp
    const accountState =
      this.#accounts.accountStates[accountOp.accountAddr]?.[accountOp.chainId.toString()]

    let isSame = false
    try {
      isSame = !!accountState && isSameSafeTx(toSafeTx(safeTx), getSafeTxn(accountOp, accountState))
    } catch {
      // Malformed details (e.g. a value that isn't a number) can't be the open txn
    }

    if (!isSame) {
      this.emitError({
        level: 'silent',
        message: 'Ignored an update that changes an open Safe transaction',
        error: new Error(
          `requestsController: the Safe API returned other details for the open Safe txn ${safeTx.safeTxHash} on chain ${accountOp.chainId}`
        )
      })
    }

    return isSame
  }

  async #createOrUpdateCallsUserRequest(
    {
      calls: rawCalls,
      meta,
      accountOp: providedAccountOp,
      dappPromises = [],
      dappSessionId
    }: CallsUserRequestParams,
    executionType: RequestExecutionType = 'open-request-window',
    { accountOpNonce }: { accountOpNonce?: bigint } = {}
  ) {
    // Every transaction request (app calls, queued Safe transactions, the wallet's own calls)
    // comes through here. Hex is case-insensitive onchain, so the same bytes can arrive in upper
    // or mixed case. Lower-case it once, so every check below and every consumer of the account
    // op (humanizer, selector decoding, simulation) compares the same text. The bytes, the
    // transaction hash and the safeTxHash do not change.
    const calls = rawCalls.map((call) =>
      call.data && isHex(call.data) ? { ...call, data: call.data.toLowerCase() } : call
    )

    let callUserRequest: CallsUserRequest | undefined
    const isSafeAccount = !!this.#accounts.accounts.find((a) => a.addr === meta.accountAddr)
      ?.safeCreation
    // A speed up replaces one pending transaction as it is, so it's always a request of its own:
    // it's never added to a batch and nothing gets added to it. Otherwise its calls would be
    // sent again as a new transaction instead of replacing the pending one. A speed up of the
    // same transaction that is already open is reopened instead of building another one
    const isSpeedUpRequest = !!providedAccountOp && TxnReplacement.isSpeedUp(providedAccountOp)

    // The smart account upgrade (or its revoke) is always a request of its own too: it's never
    // added to a batch and nothing gets added to it. The sign screen shows only the upgrade.
    const isDelegationRequest = meta.setDelegation !== undefined

    // A Safe accountOp built in advance (e.g. resending an already sent transaction or cancelling
    // it) is pinned to that transaction's nonce, so it must always be a request of its own instead
    // of getting its calls merged into whatever request is already open. One that already
    // resends or cancels the same transaction is reopened instead of building another one
    const isPrebuiltSafeAccountOp = isSafeAccount && !!providedAccountOp

    const openSafeCancelRequest =
      meta.safeTxnProps && this.#findOpenSafeCancelRequest(meta.safeTxnProps.txnId)
    if (meta.safeTxnProps && openSafeCancelRequest) {
      // The Safe txn of the cancel the user reviews is never replaced
      if (!this.#isSameSafeTxAsOpen(openSafeCancelRequest, meta.safeTx)) return

      // The rest is the same Safe transaction (same hash). The cancel takes the signatures of
      // owners who haven't signed it yet, compared by owner rather than by signature length
      openSafeCancelRequest.signAccountOp.update({
        accountOpData: { signature: meta.safeTxnProps.signature, safeTx: meta.safeTx }
      })
      return
    }

    if (meta.safeTxnProps && this.#isSafeTxnBeingSent(calls, meta, meta.safeTxnProps.nonce)) return

    // A speed up / cancel or a Safe accountOp built in advance replaces one pending transaction
    const findOpenReplacementRequest = (accountOp: AccountOp) =>
      isSpeedUpRequest
        ? this.#findOpenSpeedUpRequest(accountOp)
        : this.#findOpenPrebuiltSafeRequest(accountOp)
    const findExistingUserRequest = () => {
      if ((isSpeedUpRequest || isPrebuiltSafeAccountOp) && providedAccountOp)
        return findOpenReplacementRequest(providedAccountOp)
      if (isDelegationRequest) return this.#findOpenDelegationRequest(meta)

      return this.userRequests.find(
        (r) =>
          r.kind === 'calls' &&
          !r.signAccountOp.isSpeedUpTransaction &&
          r.meta.setDelegation === undefined &&
          // done like this so 1) a safe onchain rejection tx is not bundled with a normal batch
          // 2) a fetched rejection is bundled with the current local present rejection.
          // Only for Safes - any other account would get a second request under the same id as
          // its batch, which replaces the batch and drops what was in it
          (!isSafeAccount ||
            isSafeRejectionCall(calls, meta.accountAddr) ===
              isSafeRejectionCall(r.signAccountOp.accountOp.calls, meta.accountAddr)) &&
          !!r.meta.isSafeDeploy === !!meta.isSafeDeploy &&
          r.meta.accountAddr === meta.accountAddr &&
          r.meta.chainId === meta.chainId &&
          (accountOpNonce === undefined ||
            (!r.signAccountOp.accountOp.signature &&
              getAccountOpNonce(r.signAccountOp.accountOp) === accountOpNonce)) &&
          // find an accountOp with no txnId, if the meta does not have a Safe
          // txnId. If it has, it should not get the existingUserRequest
          ((!meta.safeTxnProps?.txnId && !r.signAccountOp.accountOp.txnId) ||
            // if meta has txnId, the accountOp should have the same txnId
            (meta.safeTxnProps?.txnId &&
              r.signAccountOp.accountOp.txnId &&
              meta.safeTxnProps?.txnId === r.signAccountOp.accountOp.txnId))
      ) as CallsUserRequest | undefined
    }
    const existingUserRequest = findExistingUserRequest()

    // A Safe is deployed once per chain, so a pending deployment is reused as it is. Adding
    // the deployment to it a second time would make the whole transaction fail
    if (meta.isSafeDeploy && existingUserRequest) {
      // Being signed or broadcast already - there is nothing to add it to
      if (existingUserRequest.signAccountOp.signAndBroadcastPromise) return
      return existingUserRequest
    }

    // Cap just in case an app decides to send a lot of requests at once
    const callsAlreadyWaiting = existingUserRequest?.signAccountOp.accountOp.calls.length ?? 0

    if (this.#rejectDappCallsOverCap(callsAlreadyWaiting + calls.length, dappPromises)) return

    if (existingUserRequest) {
      // Prevent updating the signAccountOp if a signing or broadcasting process is already in progress for the same account and chain.
      if (existingUserRequest.signAccountOp.signAndBroadcastPromise) {
        // if the update is coming from Safe Global, just ignore it
        if (meta.safeTxnProps) return

        const errorMessage =
          'Please wait until the previous transaction is fully processed before adding a new one.'

        this.emitError({
          level: 'major',
          message: errorMessage,
          error: new Error(
            'requestsController: Cannot add a new request (addUserRequests) while a signing or broadcasting process is still running.'
          )
        })

        dappPromises.forEach((p) => {
          p.reject(ethErrors.rpc.transactionRejected({ message: errorMessage }))
        })

        if (dappPromises.length) {
          await this.#ui.notification.create({ title: 'Rejected!', message: errorMessage })
        }
      } else {
        if (accountOpNonce !== undefined) {
          existingUserRequest.signAccountOp.setSafeNonce(accountOpNonce)
        }

        // we're allowing updates only on the signature field for
        // already signed accountOps
        if (meta.safeTxnProps) {
          // The Safe txn of an open request is never replaced, only its signatures are added
          if (!this.#isSameSafeTxAsOpen(existingUserRequest, meta.safeTx)) return

          const safeGlobalSig = meta.safeTxnProps.signature
          const accOpSig = existingUserRequest.signAccountOp.accountOp.signature
          if ((accOpSig?.length || 0) < safeGlobalSig.length) {
            existingUserRequest.signAccountOp.update({
              accountOpData: {
                signature: safeGlobalSig,
                txnId: meta.safeTxnProps.txnId,
                nonce: meta.safeTxnProps.nonce,
                safeTx: meta.safeTx
              }
            })
          }

          // if we're updating a signAccountOp with external data (txnId / signature),
          // we do not wish to continue any further down as race conditions may happen
          return
        } else if (
          !existingUserRequest.signAccountOp.isSpeedUpTransaction &&
          !isPrebuiltSafeAccountOp &&
          !isDelegationRequest
        ) {
          existingUserRequest.signAccountOp.update({
            accountOpData: {
              calls: [
                ...existingUserRequest.signAccountOp.accountOp.calls,
                ...calls.map((call) => ({
                  ...call,
                  id: getRequestCallId(call),
                  // `to` is falsy in contract deployment transactions
                  to: !!call.to ? getAddress(call.to) : call.to,
                  data: call.data || '0x',
                  value: call.value ? getBigInt(call.value) : 0n
                }))
              ],
              meta: {
                ...existingUserRequest.signAccountOp.accountOp.meta,
                ...meta
              }
            }
          })
        }
        existingUserRequest.dappPromises = [...existingUserRequest.dappPromises, ...dappPromises]
      }

      // the batch waits for a pending Safe deployment, so the deployment is the one to open
      const safeDeploymentRequest = this.#getSafeDeployRequest(meta.accountAddr, meta.chainId)
      let currentUserRequest = null
      if (executionType === 'open-request-window') {
        currentUserRequest =
          safeDeploymentRequest ||
          this.visibleUserRequests.find((r) => r.id === existingUserRequest.id) ||
          this.currentUserRequest
      } else if (executionType === 'queue-but-open-request-window') {
        this.sendNewRequestMessage(existingUserRequest, 'queued')
        currentUserRequest = this.currentUserRequest || this.visibleUserRequests[0] || null
      }

      // Otherwise we will reset the currentUserRequest when a new request is added to the batch
      if (executionType !== 'queue') {
        await this.#setCurrentUserRequest(currentUserRequest)
      } else {
        this.emitUpdate()
      }
    } else {
      const account = this.#accounts.accounts.find((x) => x.addr === meta.accountAddr)!

      // Always fetched, to start with the latest nonce, but without blocking the UI for too long
      // when the RPC is slow. With no saved state, it waits for the fetch however long it takes.
      const accountState = await this.#accounts.getOrFetchAccountOnChainState(
        meta.accountAddr,
        meta.chainId,
        {
          blockTag: 'pending',
          maxDataAgeMs: 0,
          fallbackAfterMs: ACCOUNT_STATE_FETCH_FALLBACK_TIMEOUT_MS
        }
      )

      if (!accountState) {
        this.emitError({
          level: 'major',
          message:
            "Transaction couldn't be processed because required account data couldn't be retrieved. Please try again later or contact Ambire support.",
          error: new Error(
            `requestsController error: accountState for ${meta.accountAddr} is undefined on network with id ${meta.chainId}`
          )
        })
        dappPromises.forEach((p) => p.reject(ethErrors.rpc.internal()))
        return
      }

      // do not build requests for expired Safe txns
      if (
        meta.safeTxnProps &&
        this.#isSafeNonceUsed(
          meta.accountAddr,
          meta.chainId,
          meta.safeTxnProps.nonce,
          accountState.nonce
        )
      )
        return

      const network = this.#networks.networks.find((n) => n.chainId === meta.chainId)!

      const baseRequestId = `${meta.accountAddr}-${meta.chainId}${meta.safeTxnProps?.txnId ? `-${meta.safeTxnProps.txnId}` : ''}`
      // add a unique id for safe, speed up and smart account upgrade requests as we want to make
      // sure new requests do not replace already existing ones (e.g. the batch on the same chain)
      const requestId =
        !!account.safeCreation || isSpeedUpRequest || isDelegationRequest
          ? `${baseRequestId}-${generateUuid()}`
          : baseRequestId
      // A Safe accountOp built in advance (a speed up, a cancel or a resend) keeps the Safe nonce
      // of the transaction it replaces: the Safe transaction is built from it and its signatures,
      // if reused, are for that nonce.
      // Other accounts don't put the account nonce in the broadcast (the EOA nonce, eoaNonce,
      // is kept separately), and their simulation runs on the pending block, where the replaced
      // transaction has already raised the nonce. Keeping the old one there makes it fail
      const prebuiltSafeNonce =
        isSafeAccount && providedAccountOp && providedAccountOp.nonce !== null
          ? providedAccountOp.nonce
          : undefined
      const pinnedNonce = prebuiltSafeNonce ?? accountOpNonce
      const initialNonce =
        account.safeCreation && !meta.safeTxnProps && pinnedNonce === undefined
          ? this.#getFirstFreeNonce(meta.accountAddr, meta.chainId, accountState.nonce)
          : (pinnedNonce ?? meta.safeTxnProps?.nonce ?? accountState.nonce)
      await this.#signAccountOpPreference.initialLoadPromise
      callUserRequest = {
        id: requestId,
        kind: 'calls',
        meta,
        signAccountOp: new SignAccountOpController({
          eventEmitterRegistry: this.#eventEmitterRegistry,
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
          account,
          network,
          provider: this.#providers.providers[network.chainId.toString()]!,
          phishing: this.#phishing,
          dapps: this.#dapps,
          erc7730: this.#erc7730,
          contractInfo: this.#contractInfo,
          privacyPools: this.#privacyPools,
          getMevProtectionClient: () => this.#providers.getMevProtectionClient(network.chainId),
          fromRequestId: requestId,
          accountOp: providedAccountOp
            ? {
                ...providedAccountOp,
                // A speed up is a transaction of its own, so it gets its own id. The activity
                // stores account ops by id, so a shared one would overwrite the replaced one
                ...(isSpeedUpRequest && { id: generateUuid() }),
                nonce: initialNonce
              }
            : {
                id: generateUuid(),
                accountAddr: meta.accountAddr,
                chainId: meta.chainId,
                signingKeyAddr: null,
                signingKeyType: null,
                gasLimit: null,
                gasFeePayment: null,
                nonce: initialNonce,
                signature: meta.safeTxnProps?.signature ?? null,
                txnId: meta.safeTxnProps?.txnId ?? undefined,
                calls: [
                  ...calls.map((call) => ({
                    ...call,
                    id: getRequestCallId(call),
                    // `to` is falsy in contract deployment transactions
                    to: !!call.to ? getAddress(call.to) : call.to,
                    data: call.data || '0x',
                    value: call.value ? getBigInt(call.value) : 0n
                  }))
                ],
                safeTx: meta.safeTx,
                meta,
                dappSessionId
              },
          shouldSimulate: this.shouldSimulateAccountOps,
          onUpdateAfterTraceCallSuccess: async () => {
            await this.#portfolio.updateSelectedAccount(account.addr, [network])
          },
          onBroadcastSuccess: this.#onBroadcastSuccess,
          onBroadcastFailed: this.#onBroadcastFailed,
          replacement:
            providedAccountOp && isSpeedUpRequest
              ? new TxnReplacement({ accountOp: providedAccountOp, activity: this.#activity })
              : undefined
        }),

        dappPromises
      } as CallsUserRequest

      if (accountOpNonce !== undefined) callUserRequest.signAccountOp.setSafeNonce(accountOpNonce)

      // disable automatic changes to the Safe nonce if a higher one is set
      // unless the user changes it manually
      if (account.safeCreation && initialNonce && initialNonce > accountState.nonce)
        callUserRequest.signAccountOp.setSafeNonce(initialNonce)

      if (executionType !== 'open-request-window') {
        // If the request doesn't open immediately we shouldn't
        // update the estimation and gasPrice in the background,
        // thus we pause the controller until the user opens the request window
        callUserRequest.signAccountOp.pause()
      }

      let lastSafeSignature = callUserRequest.signAccountOp.accountOp.signature
      let lastHumanization = callUserRequest.signAccountOp.humanization

      callUserRequest.signAccountOp.onUpdate((forceEmit) => {
        const callsReq = this.userRequests.find(
          (r) => r.kind === 'calls' && r.signAccountOp.fromRequestId === requestId
        ) as CallsUserRequest | undefined

        if (!callsReq) return

        const safeSignature = callsReq.signAccountOp.accountOp.signature
        const humanization = callsReq.signAccountOp.humanization
        const hasSafeQueueStateChanged =
          !!callsReq.signAccountOp.account.safeCreation &&
          (safeSignature !== lastSafeSignature || humanization !== lastHumanization)

        lastSafeSignature = safeSignature
        lastHumanization = humanization

        if (
          callsReq.signAccountOp.isSignAndBroadcastInProgress ||
          callsReq.signAccountOp.gasFeeChangedConfirmationRequired ||
          hasSafeQueueStateChanged
        ) {
          this.propagateUpdate(forceEmit)
        }
      }, 'requests-ctrl')
    }

    return callUserRequest
  }

  /**
   * Don't allow the user to open new request windows
   * if there's a pending to sign action (swap and bridge or transfer)
   * with a hardware wallet (аpplies to Trezor only, since it doesn't work in a pop-up and must be opened in an request window).
   * This is done to prevent complications with the signing process- e.g. a new request
   * being sent to the hardware wallet while the swap and bridge (or transfer) is still pending.
   * @returns {boolean} - true if an error was thrown
   * @throws {Error} - if throwRpcError is true
   */
  async #guardHWSigning(throwRpcError = false): Promise<boolean> {
    const pendingRequest = this.visibleUserRequests.find(
      ({ kind }) => kind === 'swapAndBridge' || kind === 'transfer'
    ) as SwapAndBridgeRequest | TransferRequest | undefined

    if (!pendingRequest) return false

    const isSigningOrBroadcasting = this.visibleUserRequests.some(
      (r) => r.kind === 'calls' && r.signAccountOp.isSignAndBroadcastInProgress
    )

    // The swap and bridge or transfer is done/forgotten so we can remove the request
    if (!isSigningOrBroadcasting) {
      await this.removeUserRequests([pendingRequest.id])

      if (pendingRequest.kind === 'swapAndBridge') {
        this.#swapAndBridge.reset()
      } else {
        this.#transfer.resetForm()
      }

      return false
    }

    const errors = {
      swapAndBridge: {
        message: 'Please complete the pending swap action.',
        error: 'Pending swap action',
        rpcError: 'You have a pending swap action. Please complete it before signing.'
      },
      transfer: {
        message: 'Please complete the pending transfer action.',
        error: 'Pending transfer action',
        rpcError: 'You have a pending transfer action. Please complete it before signing.'
      }
    }

    const error = errors[pendingRequest.kind as keyof typeof errors]

    // Don't reopen the request window if focusing it fails
    // because closing it will abort the signing process
    await this.focusRequestWindow({ reopenIfNeeded: false })
    this.emitError({
      level: 'expected',
      message: error.message,
      error: new Error(error.error)
    })

    if (throwRpcError) {
      throw ethErrors.rpc.transactionRejected({
        message: error.rpcError
      })
    }

    return true
  }

  async setCurrentUserRequestById(requestId: UserRequest['id'], params?: OpenRequestWindowParams) {
    const request = this.visibleUserRequests.find((r) => r.id === requestId)
    if (!request)
      throw new EmittableError({
        message:
          'Failed to open request window. If the issue persists, please reject the request and try again.',
        level: 'major',
        error: new Error(`UserRequest not found. Id: ${requestId}`)
      })
    await this.#setCurrentUserRequest(request, params)
  }

  async setCurrentUserRequestByIndex(requestIndex: number, params?: OpenRequestWindowParams) {
    const request = this.visibleUserRequests[requestIndex]
    if (!request)
      throw new EmittableError({
        message:
          'Failed to open request window. If the issue persists, please reject the request and try again.',
        level: 'major',
        error: new Error(`UserRequest not found. Index: ${requestIndex}`)
      })
    await this.#setCurrentUserRequest(request, params)
  }

  sendNewRequestMessage(newRequest: UserRequest, type: 'queued' | 'updated') {
    if (this.visibleUserRequests.length > 1 && newRequest.kind !== 'benzin') {
      if (this.requestWindow.loaded) {
        // When the request window is loaded, we don't show messages for dappRequest requests
        // if the current request is also a dappRequest and is pending to be removed
        if (
          this.currentUserRequest &&
          !isSignRequest(this.currentUserRequest.kind) &&
          this.currentUserRequest?.meta?.pendingToRemove
        )
          return

        const message = messageOnNewRequest(newRequest, type)
        if (message) this.#ui.message.sendToastMessage(message, { type: 'success' })
      } else {
        const message = messageOnNewRequest(newRequest, type)
        if (message) this.requestWindow.pendingMessage = { message, options: { type: 'success' } }
      }
    }
  }

  setWindowLoaded() {
    if (!this.requestWindow.windowProps) return
    this.requestWindow.loaded = true

    if (this.requestWindow.pendingMessage) {
      this.#ui.message.sendToastMessage(
        this.requestWindow.pendingMessage.message,
        this.requestWindow.pendingMessage.options
      )
      this.requestWindow.pendingMessage = null
    }
    this.emitUpdate()
  }

  removeAccountData(address: Account['addr']) {
    this.userRequests = this.userRequests.filter((r) => {
      if (r.kind === 'calls') {
        const shouldRemove = r.signAccountOp.accountOp.accountAddr === address
        if (shouldRemove) r.signAccountOp.destroy()

        return !shouldRemove
      }
      if (
        r.kind === 'message' ||
        r.kind === 'typedMessage' ||
        r.kind === 'authorization-7702' ||
        r.kind === 'siwe'
      ) {
        return r.meta.accountAddr !== address
      }
      if (r.kind === 'benzin') {
        return r.meta.accountAddr !== address
      }
      if (r.kind === 'switchAccount') {
        return r.meta.switchToAccountAddr !== address
      }
      if (r.kind === 'swapAndBridge') {
        return r.meta.accountAddr !== address
      }

      return true
    })
    this.emitUpdate()
  }

  getSameNonceSafeRequests(requestId: UserRequest['id']): UserRequest[] {
    const req = this.userRequests.find((uReq) => uReq.id === requestId)
    if (
      !req ||
      req.kind !== 'calls' ||
      !req.signAccountOp.account.safeCreation ||
      req.meta.isSafeDeploy
    )
      return []

    const broadcastAccountOp = req.signAccountOp.accountOp
    const broadcastNonce = getAccountOpNonce(broadcastAccountOp)
    if (broadcastNonce === null) return []

    return this.userRequests.filter(
      (r) =>
        r.kind === 'calls' &&
        !!r.signAccountOp.account.safeCreation &&
        !r.meta.isSafeDeploy &&
        r.signAccountOp.accountOp.accountAddr === broadcastAccountOp.accountAddr &&
        r.signAccountOp.accountOp.chainId === broadcastAccountOp.chainId &&
        getAccountOpNonce(r.signAccountOp.accountOp) === broadcastNonce &&
        r.id !== requestId
    )
  }

  /**
   * Keeps a Safe message request that still needs other owners' signatures alive and
   * records who signed it and its Safe message hash, which is what matches it to the
   * Safe API message once the other owners sign, so the app gets the final signature.
   */
  setPartiallyCompleteRequest(
    requestId: UserRequest['id'],
    meta?: { signed?: string[]; hash?: Hex }
  ): void {
    const req = this.userRequests.find((uReq) => uReq.id === requestId)
    if (!req || (req.kind !== 'message' && req.kind !== 'typedMessage' && req.kind !== 'siwe'))
      return

    req.meta.keepRequestAlive = true
    if (meta?.signed) req.meta.signed = meta.signed
    if (meta?.hash) req.meta.hash = meta.hash
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      banners: this.banners,
      visibleUserRequests: this.visibleUserRequests,
      currentUserRequest: this.currentUserRequest,
      hasPendingUserRequest: this.hasPendingUserRequest,
      currentRequestDappVerificationBanners: this.currentRequestDappVerificationBanners,
      currentRequestRejectOptions: this.currentRequestRejectOptions
    }
  }
}
