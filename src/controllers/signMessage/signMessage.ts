import { toUtf8String } from 'ethers'

import EmittableError from '../../classes/EmittableError'
import ExternalSignerError, { isRejectedOnDevice } from '../../classes/ExternalSignerError'
import { isWcOriginUnverified } from '../../classes/session'
import {
  ACCOUNT_DATA_REFRESH_AGE,
  ACCOUNT_STATE_FETCH_FALLBACK_TIMEOUT_MS
} from '../../consts/account'
import { Account, IAccountsController } from '../../interfaces/account'
import {
  DAPP_VERIFICATION_BANNER_IDS,
  DappVerificationBanner,
  IDappsController
} from '../../interfaces/dapp'
import { IErc7730Controller } from '../../interfaces/erc7730'
import { IEventEmitterRegistryController, Statuses } from '../../interfaces/eventEmitter'
import { Hex } from '../../interfaces/hex'
import { IInviteController } from '../../interfaces/invite'
import {
  ExternalSignerControllers,
  IKeystoreController,
  Key,
  KeystoreSignerInterface
} from '../../interfaces/keystore'
import { INetworksController, Network } from '../../interfaces/network'
import { BlacklistedStatus, IPhishingController } from '../../interfaces/phishing'
import { Platform } from '../../interfaces/platform'
import { IProvidersController } from '../../interfaces/provider'
import { ISafeController } from '../../interfaces/safe'
import { SigningAuthRequirement } from '../../interfaces/signingAuth'
import {
  ISignMessageController,
  SignMessageStatus,
  SignMessageUpdateParams
} from '../../interfaces/signMessage'
import { AuthorizationUserRequest, Message } from '../../interfaces/userRequest'
import { getScamCheckableVisualizations, getScamCheckBanners } from '../../libs/banners/banners'
import {
  getDappIdFromUrl,
  getDappForSigningAuth,
  getUnauthenticatedDapps,
  isSigningAuthPlatform
} from '../../libs/dapps/helpers'
import { humanizeMessage } from '../../libs/humanizer'
import { flattenHumanizerVisualizations, getAddressVisualization } from '../../libs/humanizer/utils'
import { buildSafeMessageOrigin } from '../../libs/safe/helpers'
import {
  canHotOwnersMeetSafeThreshold,
  getImportedSignersThatHaveNotSigned,
  sortSigs
} from '../../libs/safe/safe'
import {
  getEIP712SigningRequest,
  getSigningRequestDisplayData
} from '../../libs/signingRequest/signingRequest'
import {
  AMBIRE_OPERATION_SIGNING_NOT_ALLOWED_MESSAGE,
  getAppFormatted,
  getEIP712Hash,
  getEIP712Signature,
  getPlainTextSignature,
  getSafeMessageTypedData,
  getVerifyMessageSignature,
  getTypedMessageAddresses,
  isCallToSelfOrAmbireOp
} from '../../libs/signMessage/signMessage'
import { verifyMessage } from '../../libs/signMessage/verifyMessage'
import hexStringToUint8Array from '../../utils/hexStringToUint8Array'
import { SignedMessage } from '../activity/types'
import HumanizationController from '../humanization/humanization'

import type { EIP712TypedData } from '@safe-global/types-kit'

import type { HardwareWalletSigningRequest } from '../../interfaces/signAccountOp'
import type { HumanizerVisualization, IrMessage } from '../../libs/humanizer/interfaces'
/** The internal key if any, as it signs without a device, otherwise the first one */
const getDefaultSigner = (keys: Key[]) => keys.find((k) => k.type === 'internal') || keys[0]

const STATUS_WRAPPED_METHODS = {
  sign: 'INITIAL'
} as const

export class SignMessageController
  extends HumanizationController
  implements ISignMessageController
{
  #keystore: IKeystoreController

  #providers: IProvidersController

  networks: INetworksController

  #externalSignerControllers: ExternalSignerControllers

  #accounts: IAccountsController

  #invite: IInviteController

  #dapps?: IDappsController

  #erc7730?: IErc7730Controller

  #platform?: Platform

  /**
   * Shares the signatures of Safe messages with the other owners. Not passed where Safe messages
   * aren't signed (e.g. the auto login), so nothing can reach the Safe API from there
   */
  #safe?: ISafeController

  #phishing?: IPhishingController

  // Bumped when init() starts and whenever reset() is called; async operations
  // capture it and re-check after each await, so obsolete requests can't update
  // controller state or be signed under a previous approval.
  #signingGeneration = 0

  /**
   * Bumped when the user cancels the signing. Each `sign()` captures it, like
   * `#signingGeneration`: a signing whose value no longer matches stops at its next step, drops a
   * signature the device gives after the cancel, and only logs its error. A counter, not a flag,
   * so a signing started right after the cancel can't clear it for the cancelled one
   */
  #signingAttempt = 0

  // Kept private, because external signers hold their device controller (and
  // its SDK), which must not be serialized and sent to the UI
  #signer?: KeystoreSignerInterface

  /** The type of the key that signs the message, set once signing starts. */
  signingKeyType?: Key['type']

  isInitialized: boolean = false

  statuses: Statuses<keyof typeof STATUS_WRAPPED_METHODS> = STATUS_WRAPPED_METHODS

  dapp: {
    name: string
    icon: string
    url?: string
    sessionId?: string
  } | null = null

  messageToSign: Message | null = null

  humanizedMessage?: IrMessage

  isHumanizing = false

  /**
   * The scam check result of each address in the message, by lowercase address. Covers the
   * addresses that the humanized message doesn't show too
   */
  addressesStatus: Record<string, BlacklistedStatus> = {}

  /** The visualizations the scam check results are set on. Replaced by every new check */
  #checkedVisualizations: HumanizerVisualization[] = []

  #updateBlacklistedStatusPromise?: Promise<void>

  safeEip712Data: unknown | null = null

  hardwareWalletSigningRequest: HardwareWalletSigningRequest | null = null

  signedMessage: SignedMessage | null = null

  #account?: Account

  network?: Network

  // who are the signers that already signed this message
  // applicable on Safe message
  signed: string[] = []

  // the already signed signatures
  // applicable on Safe message
  signatures: Hex[] = []

  signers?: { addr: Key['addr']; type: Key['type'] }[]

  /**
   * the signed hash
   */
  hash?: Hex

  status: SignMessageStatus

  constructor(
    keystore: IKeystoreController,
    providers: IProvidersController,
    networks: INetworksController,
    accounts: IAccountsController,
    externalSignerControllers: ExternalSignerControllers,
    invite: IInviteController,
    eventEmitterRegistry?: IEventEmitterRegistryController,
    dapps?: IDappsController,
    erc7730?: IErc7730Controller,
    platform?: Platform,
    safe?: ISafeController,
    phishing?: IPhishingController
  ) {
    super(eventEmitterRegistry)

    this.#keystore = keystore
    this.#providers = providers
    this.networks = networks
    this.#externalSignerControllers = externalSignerControllers
    this.#accounts = accounts
    this.#invite = invite
    this.#dapps = dapps
    this.#erc7730 = erc7730
    this.#platform = platform
    this.#safe = safe
    this.#phishing = phishing
    this.status = SignMessageStatus.Initial

    // `banners` is derived from DappsController state (the dapp verification status), so its
    // updates must be propagated - otherwise a banner computed before the status resolves
    // (e.g. right after a service worker restart) would stay stale in the UI until this
    // controller happens to emit for another reason.
    // NOTE: No unsubscribe needed - both controllers are singletons living for the app lifetime.
    this.#dapps?.onUpdate((forceEmit) => {
      if (this.dapp?.url) this.propagateUpdate(forceEmit)
    }, 'sign-message-dapps-verification')

    // A key can be removed (e.g. in Settings, in another window) while a message waits.
    // NOTE: No unsubscribe needed, for the same reason as above
    this.#keystore.onUpdate(() => this.#forgetRemovedSigners(), 'sign-message-removed-keys')
  }

  #isKeyStored({ addr, type }: { addr: Key['addr']; type: Key['type'] }) {
    return this.#keystore.keys.some((key) => key.addr === addr && key.type === type)
  }

  /**
   * Forgets the picked signers whose key was removed, so the user never signs with a key that is
   * gone. Without any left, the default one is picked again, like in `init`. Never while signing
   */
  #forgetRemovedSigners() {
    if (!this.signers?.length || this.statuses.sign === 'LOADING') return
    if (this.signers.every((signer) => this.#isKeyStored(signer))) return

    const signers = this.signers.filter((signer) => this.#isKeyStored(signer))
    if (signers.length) {
      this.signers = signers
    } else {
      this.signers = this.#getDefaultSigners()
    }
    this.emitUpdate()
  }

  /** A Safe's signer is picked by the user, any other account signs with its imported key */
  #getDefaultSigners() {
    if (!this.#account || !this.network || this.#account.safeCreation) return undefined

    const importedKeys =
      this.#accounts.accountStates[this.#account.addr]?.[this.network.chainId.toString()]
        ?.importedAccountKeys || []
    const defaultSigner = getDefaultSigner(importedKeys.filter((key) => this.#isKeyStored(key)))
    return defaultSigner ? [defaultSigner] : undefined
  }

  async init({
    dapp,
    messageToSign,
    signed,
    hash,
    signatures
  }: {
    dapp?: { name: string; icon: string; url?: string; sessionId?: string }
    messageToSign: Message
    // who are the signers that already signed this message
    // applicable on Safe message
    signed?: string[]
    hash?: Hex
    signatures?: Hex[]
  }) {
    // In the unlikely case that the signMessage controller was already
    // initialized, but not reset, force reset it to prevent misleadingly
    // displaying the prev sign message request.
    if (this.isInitialized) this.reset()

    const initializationGeneration = ++this.#signingGeneration

    await this.#accounts.initialLoadPromise
    if (this.#signingGeneration !== initializationGeneration) return

    if (
      ['message', 'typedMessage', 'authorization-7702', 'siwe'].includes(messageToSign.content.kind)
    ) {
      if (dapp) this.dapp = dapp
      this.messageToSign = messageToSign
      this.signed = signed || []
      this.signatures = signatures || []
      this.isInitialized = true

      this.#account = this.#accounts.accounts.find(
        (acc) => acc.addr === this.messageToSign?.accountAddr
      )
      if (!this.#account) {
        throw new Error(
          'Account details needed for the signing mechanism are not found. Please try again, re-import your account or contact support if nothing else helps.'
        )
      }
      this.network = this.networks.networks.find(
        (n: Network) => n.chainId === this.messageToSign!.chainId
      )
      if (!this.network) {
        throw new Error('Network not supported on Ambire. Please contract support.')
      }

      const accountState = await this.#accounts.getOrFetchAccountOnChainState(
        this.#account.addr,
        this.network.chainId,
        {
          maxDataAgeMs: ACCOUNT_DATA_REFRESH_AGE,
          fallbackAfterMs: ACCOUNT_STATE_FETCH_FALLBACK_TIMEOUT_MS
        }
      )
      if (this.#signingGeneration !== initializationGeneration) return

      if (!accountState) {
        if (this.network.disabled) {
          throw new Error(
            `Please enable ${this.network.name} from settings -> networks to sign messages on it`
          )
        }
        throw new Error(`Account details missing. Please try again`)
      }

      if (this.#account.safeCreation) {
        this.#updateSafeEip712Data()
        const notSigned = getImportedSignersThatHaveNotSigned(
          this.signed,
          accountState.importedAccountKeys.map((k) => k.addr)
        )
        if (this.signed.length && notSigned.length === 0) this.status = SignMessageStatus.Partial
        this.hash = hash
      } else {
        // if the account is not safe & view only, set a default signer
        // the default signer should be the internal key if any
        const defaultSigner = getDefaultSigner(accountState.importedAccountKeys || [])
        this.signers = defaultSigner ? [defaultSigner] : undefined
      }

      this.emitUpdate()
      this.humanize()
    } else {
      this.emitError({
        level: 'major',
        message:
          'Ambire does not support this request format for signing messages. Please contact support if you believe could be a glitch.',
        error: new Error(
          `The ${messageToSign.content.kind} signing method is not supported by signMessageController.`
        )
      })
    }
  }

  reset() {
    this.#signingGeneration += 1
    this.stopHumanization()
    if (!this.isInitialized) return

    this.#onAbortOperation()
    this.isInitialized = false
    this.dapp = null
    this.messageToSign = null
    this.humanizedMessage = undefined
    this.isHumanizing = false
    this.addressesStatus = {}
    this.#checkedVisualizations = []
    this.#updateBlacklistedStatusPromise = undefined
    this.safeEip712Data = null
    this.hardwareWalletSigningRequest = null
    this.signedMessage = null
    this.#account = undefined
    this.network = undefined
    this.signed = []
    this.signatures = []
    this.signers = undefined
    this.#signer = undefined
    this.signingKeyType = undefined
    this.status = SignMessageStatus.Initial
    this.emitUpdate()
  }

  #updateSafeEip712Data() {
    if (!this.#account?.safeCreation || !this.messageToSign || !this.network) {
      this.safeEip712Data = null
      return
    }

    const { content } = this.messageToSign

    try {
      const message = content.kind === 'typedMessage' ? content : content.message
      const typedData = getSafeMessageTypedData(
        message,
        this.network.chainId,
        this.#account.addr as Hex
      )
      const safeMessageHash = getEIP712Hash(typedData)

      this.safeEip712Data = getSigningRequestDisplayData(
        getEIP712SigningRequest({ ...typedData, safeMessageHash })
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

  async #withHardwareWalletSigningRequest<T>(
    request: HardwareWalletSigningRequest,
    sign: () => Promise<T>
  ) {
    // The message is always signed by this controller's signer
    this.#setHardwareWalletSigningRequest({ ...request, signerAddr: this.#signer?.key.addr })

    try {
      return await sign()
    } finally {
      this.#setHardwareWalletSigningRequest(null)
    }
  }

  #startHumanization() {
    return this.startHumanization(() => {
      this.isHumanizing = true
      this.humanizedMessage = undefined
    })
  }

  #setHumanizedMessage(humanizedMessage: IrMessage, humanizationId: number) {
    if (!this.isCurrentHumanization(humanizationId)) return false

    this.humanizedMessage = humanizedMessage
    this.isHumanizing = false
    this.#checkAddresses()
    this.emitUpdate()

    return true
  }

  /**
   * Checks the addresses of the message against the local scam list. They are also taken from the
   * raw message, as the humanized one may leave some out or be missing altogether
   */
  #checkAddresses() {
    if (!this.#phishing || !this.messageToSign) return

    const { content, accountAddr } = this.messageToSign
    const rawAddresses = content.kind === 'typedMessage' ? getTypedMessageAddresses(content) : []
    const visualizations = getScamCheckableVisualizations(
      [
        ...rawAddresses.map(getAddressVisualization),
        // Last, so that the banners call an address a token when the humanized message does
        ...flattenHumanizerVisualizations(this.humanizedMessage?.fullVisualization)
      ],
      accountAddr
    )

    this.#checkedVisualizations = visualizations
    this.#updateBlacklistedStatusPromise = undefined
    if (!visualizations.length) return

    const updateBlacklistedStatusPromise = this.#phishing
      .updateAddressesBlacklistedStatus(
        visualizations.map(({ address }) => address.toLowerCase()),
        (addressesStatus) => {
          // The message was replaced, closed or humanized again
          if (this.#checkedVisualizations !== visualizations) return

          this.addressesStatus = addressesStatus
          visualizations.forEach((visualization) => {
            visualization.verification = addressesStatus[visualization.address.toLowerCase()]
          })
          this.emitUpdate()
        }
      )
      .finally(() => {
        if (this.#updateBlacklistedStatusPromise !== updateBlacklistedStatusPromise) return

        this.#updateBlacklistedStatusPromise = undefined
        this.emitUpdate()
      })
    this.#updateBlacklistedStatusPromise = updateBlacklistedStatusPromise
  }

  /** Whether the addresses in the message are still being checked against the scam list */
  get safetyChecksLoading() {
    return !!this.#updateBlacklistedStatusPromise
  }

  #setFallbackHumanization(humanizationId: number) {
    if (!this.messageToSign) return false

    return this.#setHumanizedMessage(humanizeMessage(this.messageToSign), humanizationId)
  }

  async #applyDescriptorFirstHumanization(humanizationId: number) {
    const messageToSign = this.messageToSign
    const erc7730 = this.#erc7730

    if (!messageToSign) return
    // `Erc7730Controller` is the only route to a descriptor (it owns the bundled registry and the
    // Safe proxy reads), so its absence means clear signing is simply not available here - as in
    // the auto-login flow, which builds this controller without one.
    if (messageToSign.content.kind !== 'typedMessage' || !erc7730) {
      this.#setFallbackHumanization(humanizationId)
      return
    }

    await this.applyDescriptorFirstHumanization({
      humanizationId,
      lookUpDescriptor: async () => erc7730.getDescriptorForMessage(messageToSign),
      applyDescriptorHumanization: (erc7730Descriptor, currentHumanizationId) => {
        if (!erc7730Descriptor) return false

        const erc7730Humanization = humanizeMessage(messageToSign, { erc7730Descriptor })

        return this.#setHumanizedMessage(erc7730Humanization, currentHumanizationId)
      },
      applyFallbackHumanization: (currentHumanizationId) =>
        this.#setFallbackHumanization(currentHumanizationId)
    })
  }

  humanize() {
    if (!this.messageToSign) return

    if (this.messageToSign.content.kind !== 'typedMessage' || !this.#erc7730) {
      const currentHumanizationId = this.#startHumanization()
      this.#setFallbackHumanization(currentHumanizationId)
      return
    }

    const currentHumanizationId = this.#startHumanization()
    void this.#applyDescriptorFirstHumanization(currentHumanizationId)
  }

  update({ isAutoLoginEnabledByUser, autoLoginDuration }: SignMessageUpdateParams) {
    if (!this.isInitialized) {
      this.emitError({
        level: 'major',
        message: 'There was an error while updating the sign message request. Please try again.',
        error: new Error('signMessage: controller not initialized')
      })
      return
    }

    if (this.messageToSign && this.messageToSign.content.kind === 'siwe') {
      if (typeof isAutoLoginEnabledByUser === 'boolean') {
        this.messageToSign.content.isAutoLoginEnabledByUser = !!isAutoLoginEnabledByUser
      }
      if (typeof autoLoginDuration === 'number') {
        this.messageToSign.content.autoLoginDuration = autoLoginDuration
      }
    }
    this.emitUpdate()
  }

  setSigners(signers: { addr: Key['addr']; type: Key['type'] }[]) {
    this.signers = signers
    this.emitUpdate()
  }

  /**
   * Checks if the signing operation is still valid after each async step, to guard
   * against a race condition where the operation is reset or the installed message is
   * replaced before the async operation is completed. The `signingGeneration` captured
   * at the start of the operation must still match, otherwise a same-kind request that
   * called init() mid-signing would get its payload signed under the previous approval.
   * The `signingAttempt` must still match too, otherwise the user cancelled this signing.
   */
  #isSigningOperationValidAfterAsyncOperation(signingGeneration: number, signingAttempt: number) {
    return (
      this.isInitialized &&
      !!this.messageToSign &&
      this.#signingGeneration === signingGeneration &&
      this.#signingAttempt === signingAttempt
    )
  }

  /**
   * Shares the first owner signature of a Safe message with the other owners, see
   * SafeController.addMsgToSafeGlobal. Never without a SafeController (e.g. the auto login's)
   */
  async #addMsgToSafeGlobal(sig: string, message: string | EIP712TypedData) {
    if (!this.#safe) return
    const network = this.network
    const account = this.#account
    if (!network || !account) return

    // Attach the requesting dapp's name and url so the other owners can see the
    // request context when co-signing on a different device (see buildSafeMessageOrigin)
    const origin = buildSafeMessageOrigin(this.dapp)

    // send only to Safe Global if it doesn't already exists and if the threshold is not met
    await this.#safe.addMsgToSafeGlobal({
      chainId: network.chainId,
      safeAddr: account.addr as Hex,
      message,
      signature: sig,
      origin
    })
  }

  /**
   * Shares another owner signature of a Safe message with the other owners, see
   * SafeController.addSigToSafeGlobal. Never without a SafeController (e.g. the auto login's)
   */
  async #addSigToSafeGlobal(sig: string, hash: string) {
    if (!this.#safe) return
    const network = this.network
    if (!network) return

    await this.#safe.addSigToSafeGlobal({
      chainId: network.chainId,
      messageHash: hash,
      signature: sig
    })
  }

  /*
   * ⚠️ IMPORTANT: If you make changes here and they involve async operations,
   * make sure to check `isSigningOperationValidAfterAsyncOperation` (through
   * `isSigningStillValid`) afterwards to ensure you’re not acting on obsolete data.
   */
  async #sign(signingGeneration: number, signingAttempt: number) {
    // The message was replaced or reset before signing started, so the approval was not for it
    if (this.#signingGeneration !== signingGeneration) return
    // Cancelled while `withStatus` was starting it
    if (this.#signingAttempt !== signingAttempt) return
    const isSigningStillValid = () =>
      this.#isSigningOperationValidAfterAsyncOperation(signingGeneration, signingAttempt)

    if (!this.isInitialized) {
      return SignMessageController.#throwNotInitialized()
    }

    if (!this.messageToSign) {
      return SignMessageController.#throwMissingMessage()
    }

    if (!this.signers?.length) {
      return SignMessageController.#throwMissingSigningKey()
    }

    // we're always signing with the first signer
    // the goal was to have an array of signers that sign simultaneously
    // but it was too confusing, so we threw it away
    // the array of signers should be changed back to a single signer
    const signerKey = this.signers[0]!
    let signer: KeystoreSignerInterface
    try {
      signer = await this.#keystore.getSigner(signerKey.addr, signerKey.type)
    } catch (error: any) {
      // The UI picks from the account state, which still lists a removed key until it reloads
      if (this.#isKeyStored(signerKey)) throw error
      const message =
        'The key picked to sign this message was removed from the wallet. Pick another key, or import it again to sign.'
      return Promise.reject(new EmittableError({ level: 'major', message, error }))
    }
    // Checked before the signer is set: a signing cancelled or replaced meanwhile would replace
    // the signer of the signing started after it
    if (!isSigningStillValid()) return
    if (signer.init) {
      signer.init(this.#externalSignerControllers[signerKey.type])
    }
    this.#signer = signer
    this.signingKeyType = signerKey.type
    this.emitUpdate() // pass the signing key type to the UI

    try {
      if (!this.#account) {
        throw new Error(
          'Account details needed for the signing mechanism are not found. Please try again, re-import your account or contact support if nothing else helps.'
        )
      }
      if (!this.network) {
        throw new Error('Network not supported on Ambire. Please contract support.')
      }

      const accountState = await this.#accounts.getOrFetchAccountOnChainState(
        this.#account.addr,
        this.network.chainId,
        {
          maxDataAgeMs: ACCOUNT_DATA_REFRESH_AGE,
          fallbackAfterMs: ACCOUNT_STATE_FETCH_FALLBACK_TIMEOUT_MS
        }
      )
      if (!isSigningStillValid()) return
      if (!accountState) {
        throw new Error(`Account details missing. Please try again`)
      }

      const provider = this.#providers.providers[this.network.chainId.toString()]
      if (!provider) throw new Error(`Network details missing. Please try again`)

      let signature

      try {
        if (
          this.messageToSign.content.kind === 'message' ||
          this.messageToSign.content.kind === 'siwe'
        ) {
          const signed = await getPlainTextSignature(
            this.messageToSign.content.message,
            this.network,
            this.#account,
            accountState,
            signer,
            this.#invite.isOG,
            (request, sign) => this.#withHardwareWalletSigningRequest(request, sign),
            provider
          )
          // Check before the push, as `signatures` and `signed` are shared with the message that
          // replaced this one, which would then resolve with this (wrong) signature
          if (!isSigningStillValid()) return
          this.signatures.push(signed.signature)
          this.signed.push(signerKey.addr)

          if (accountState.threshold > 1) {
            if (!!this.#account.safeCreation && signed.hash) {
              this.hash = signed.hash
              if (this.signed.length === 1) {
                await this.#addMsgToSafeGlobal(
                  signed.signature,
                  toUtf8String(this.messageToSign.content.message)
                )
              } else {
                await this.#addSigToSafeGlobal(signed.signature, signed.hash)
              }
            }
          }

          if (!isSigningStillValid()) return

          // get the final signature
          signature =
            this.signatures.length === 1 || !signed.hash
              ? this.signatures[0]!
              : sortSigs(this.signatures, signed.hash)
        }

        if (this.messageToSign.content.kind === 'typedMessage') {
          if (isCallToSelfOrAmbireOp(this.messageToSign.content, this.#account)) {
            throw new Error(AMBIRE_OPERATION_SIGNING_NOT_ALLOWED_MESSAGE)
          }

          if (this.#account.creation && this.messageToSign.content.primaryType === 'Permit') {
            throw new Error(
              'It looks like that this app doesn\'t detect Smart Account wallets, and requested incompatible approval type. Please, go back to the app and change the approval type to "Transaction", which is supported by Smart Account wallets.'
            )
          }

          const signed = await getEIP712Signature(
            this.messageToSign.content,
            this.#account,
            accountState,
            signer,
            this.network,
            this.#invite.isOG,
            (request, sign) => this.#withHardwareWalletSigningRequest(request, sign),
            false,
            provider
          )
          // Check before the push, as `signatures` and `signed` are shared with the message that
          // replaced this one, which would then resolve with this (wrong) signature
          if (!isSigningStillValid()) return
          this.signatures.push(signed.signature)
          this.signed.push(signerKey.addr)

          if (accountState.threshold > 1) {
            if (!!this.#account.safeCreation && signed.hash) {
              this.hash = signed.hash
              if (this.signed.length === 1) {
                await this.#addMsgToSafeGlobal(
                  signed.signature,
                  this.messageToSign.content as EIP712TypedData
                )
              } else {
                await this.#addSigToSafeGlobal(signed.signature, signed.hash)
              }
            }
          }

          if (!isSigningStillValid()) return

          signature =
            this.signatures.length === 1 || !signed.hash
              ? this.signatures[0]!
              : sortSigs(this.signatures, signed.hash)
        }

        if (this.messageToSign.content.kind === 'authorization-7702') {
          // TODO: Deprecated. Sync with the latest sign7702 method changes if used
          // signature = this.#signer.sign7702(this.messageToSign.content.message)
          throw new ExternalSignerError(
            'Signing EIP-7702 authorization via this flow is not implemented',
            { sendCrashReport: true }
          )
        }
      } catch (error: any) {
        throw new ExternalSignerError(
          error?.message ||
            'Something went wrong while signing the message. Please try again later or contact support if the problem persists.',
          {
            sendCrashReport: error?.sendCrashReport,
            isRejectedOnDevice: isRejectedOnDevice(error)
          }
        )
      }

      if (!signature) {
        throw new Error(
          'Ambire was not able to retrieve the signature. Please try again or contact support if the problem persists.'
        )
      }

      // skip the message verification for safe accounts & EOAs. Reasons:
      // * for EOAs: bcz it's a privacy issue
      // * for Safes: bcz the Safe API will return an error on invalid sig
      if (!this.#account.safeCreation && !accountState.isEOA) {
        const verifyMessageParams = {
          provider,
          // the signer is always the account even if the actual
          // signature is from a key that has privs to the account
          signer: this.messageToSign.accountAddr,
          signature: getVerifyMessageSignature(signature, this.#account, accountState),

          ...(this.messageToSign.content.kind === 'message' ||
          this.messageToSign.content.kind === 'siwe'
            ? { message: hexStringToUint8Array(this.messageToSign.content.message) }
            : this.messageToSign.content.kind === 'typedMessage'
              ? {
                  typedData: {
                    domain: this.messageToSign.content.domain,
                    types: this.messageToSign.content.types,
                    message: this.messageToSign.content.message,
                    primaryType: this.messageToSign.content.primaryType
                  }
                }
              : {
                  authorization: (
                    this.messageToSign.content as AuthorizationUserRequest['meta']['params'] & {
                      kind: AuthorizationUserRequest['kind']
                    }
                  ).message
                })
        }
        const isValidSignature = await verifyMessage(verifyMessageParams)
        if (!isSigningStillValid()) return

        if (!isValidSignature) {
          throw new Error(
            'Ambire failed to validate the signature. Please make sure you are signing with the correct key or device. If the problem persists, please contact Ambire support.'
          )
        }
      }

      // A flagged app never gets an auto-login policy, whatever the toggle was left at
      if (this.messageToSign.content.kind === 'siwe' && this.isAutoLoginBlockedByScamChecker) {
        this.messageToSign.content.isAutoLoginEnabledByUser = false
      }

      this.signedMessage = {
        ...this.messageToSign,
        timestamp: new Date().getTime(),
        // todo: configure
        signature: getAppFormatted(signature, this.#account, accountState),
        dapp: this.dapp
      }

      // update the status to Partial if signing has not concluded
      this.status =
        this.signed.length >= accountState.threshold
          ? SignMessageStatus.Done
          : SignMessageStatus.Partial

      return this.signedMessage
    } catch (e: any) {
      const error = e instanceof Error ? e : new Error(`Signing failed. Error details: ${e}`)

      // E.g. the device rejected the request when the user cancelled it, or when the message
      // was closed or replaced (`reset` and `init` clean the device up). Nothing waits for this
      // signature anymore, so its error is neither shown nor reported as a crash
      if (
        this.#signingAttempt !== signingAttempt ||
        this.#signingGeneration !== signingGeneration
      ) {
        this.emitError({
          level: 'silent',
          message: 'The cancelled signing ended.',
          error,
          sendCrashReport: false
        })
        return
      }

      const message =
        e?.message || 'Something went wrong while signing the message. Please try again.'

      return Promise.reject(
        new EmittableError({
          // A rejection on the device is shown, but as the user's choice, not as a failure
          level: isRejectedOnDevice(e) ? 'expected' : 'major',
          message,
          error,
          sendCrashReport: e?.sendCrashReport
        })
      )
    }
  }

  async sign() {
    // Bind this op to the current message before the first await, as `withStatus` waits before
    // it runs the op. If init() replaces the message during any await, the op aborts.
    // Same for the attempt, which a cancel bumps
    const signingGeneration = this.#signingGeneration
    const signingAttempt = this.#signingAttempt
    await this.withStatus('sign', async () => this.#sign(signingGeneration, signingAttempt))
  }

  removeAccountData(address: Account['addr']) {
    if (this.messageToSign?.accountAddr.toLowerCase() === address.toLowerCase()) {
      this.reset()
    }
  }

  /**
   * Unbrick mechanism.
   * Use this only when you are sure there's no way to continue, or
   * a promise waiting to resolve that might change the state.
   * Also stops the signer's request waiting on the device (e.g. a Lattice1 waiting to be
   * connected), so the next signature doesn't find it still waiting. A signing that hasn't
   * reached the signer yet (e.g. still loading the account state) stops before it does.
   */
  cancelSignReq() {
    // Before the cleanup, which rejects the request waiting on the device
    this.#signingAttempt += 1
    this.#onAbortOperation()
    this.statuses.sign = 'INITIAL'
    this.hardwareWalletSigningRequest = null
    this.emitUpdate()
  }

  #onAbortOperation() {
    if (this.#signer?.signingCleanup) {
      void this.#signer.signingCleanup()
    }
  }

  static #throwNotInitialized() {
    const message =
      'Looks like there is an error while processing your sign message. Please retry, or contact support if issue persists.'
    const error = new Error('signMessage: controller not initialized')

    return Promise.reject(new EmittableError({ level: 'major', message, error }))
  }

  static #throwMissingMessage() {
    const message =
      'Looks like there is an error while processing your sign message. Please retry, or contact support if issue persists.'
    const error = new Error('signMessage: missing message to sign')

    return Promise.reject(new EmittableError({ level: 'major', message, error }))
  }

  static #throwMissingSigningKey() {
    const message = 'Please select a signer.'
    const error = new Error('signMessage: missing selected signer')

    return Promise.reject(new EmittableError({ level: 'major', message, error }))
  }

  #getDappVerificationBanner(): DappVerificationBanner | null {
    if (!this.#dapps || !this.dapp?.url) return null

    const banner = this.#dapps.getDappVerificationBanner([this.dapp.url.toLowerCase()], {
      // SignMessage operates on a single dApp, and the request window already shows it,
      // so repeating the dApp name in the banner text adds noise.
      includeDappNamesInText: false,
      sessionId: this.dapp.sessionId
    })
    if (!banner) return null
    // In the SignMessage flow, "not in catalog" is too noisy and not actionable enough on its own.
    if (banner.id === DAPP_VERIFICATION_BANNER_IDS.NOT_IN_CATALOG) return null

    return banner
  }

  get banners(): DappVerificationBanner[] {
    const banners: DappVerificationBanner[] = getScamCheckBanners(
      this.#checkedVisualizations,
      'message'
    )
    const dappVerificationBanner = this.#getDappVerificationBanner()
    if (dappVerificationBanner) banners.push(dappVerificationBanner)

    return banners
  }

  /**
   * Whether auto-login can't be turned on for the requesting app, because the scam checker flags
   * it as unsafe. Clears as soon as the user trusts the app from the warning.
   */
  get isAutoLoginBlockedByScamChecker(): boolean {
    if (!this.#dapps || !this.dapp?.url) return false

    return this.#dapps.isDappFlaggedAsUnsafe(this.dapp.url.toLowerCase(), this.dapp.sessionId)
  }

  /**
   * Why this message needs the password/biometrics confirmation, or `null` when it does not. Only
   * a dapp the catalog knows can require it - elsewhere the confirmation cannot be remembered.
   * Mobile only. A Safe needs it only when its hot owners can meet the threshold on their own.
   */
  get signingAuthRequirement(): SigningAuthRequirement | null {
    const dapps = this.#dapps
    if (!isSigningAuthPlatform(this.#platform) || !dapps || !this.dapp?.url) return null

    if (this.#account?.safeCreation && this.messageToSign) {
      const accountState =
        this.#accounts.accountStates[this.#account.addr]?.[this.messageToSign.chainId.toString()]
      // A state that is not loaded yet falls through to the dapp check, so it never skips the prompt
      if (
        accountState &&
        !canHotOwnersMeetSafeThreshold(accountState.importedAccountKeys, accountState.threshold)
      )
        return null
    }

    // Looked up by dapp id, which is what dapps are stored under - looking up by the registrable
    // domain silently found nothing for every dapp on a subdomain
    // A WalletConnect app that could not be confirmed to be this website is asked every time
    const session = this.dapp.sessionId ? dapps.dappSessions[this.dapp.sessionId] : undefined
    const unauthenticatedDapps = getUnauthenticatedDapps([
      getDappForSigningAuth(
        dapps.getDapp(getDappIdFromUrl(this.dapp.url)),
        !!session && isWcOriginUnverified(session)
      )
    ])
    if (!unauthenticatedDapps.length) return null

    return { firstTimeRecipients: [], unauthenticatedDapps }
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      banners: this.banners,
      safetyChecksLoading: this.safetyChecksLoading,
      isAutoLoginBlockedByScamChecker: this.isAutoLoginBlockedByScamChecker,
      signingAuthRequirement: this.signingAuthRequirement
    }
  }
}
