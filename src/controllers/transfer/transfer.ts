import { formatUnits, getAddress, isAddress, parseUnits } from 'ethers'

import { BindedRelayerCall } from '@/libs/relayerCall/relayerCall'

import EmittableError from '../../classes/EmittableError'
import { FEE_COLLECTOR } from '../../consts/addresses'
import { getPrivacyPoolsDepositAsset, getPrivacyPoolsTokenId } from '../../consts/privacyPools'
import { IAccountsController } from '../../interfaces/account'
import { IActivityController } from '../../interfaces/activity'
import { IAddressBookController } from '../../interfaces/addressBook'
import { IContractInfoController } from '../../interfaces/contractInfo'
import { IDappsController } from '../../interfaces/dapp'
import { AddressState, Domains } from '../../interfaces/domains'
import { IErc7730Controller } from '../../interfaces/erc7730'
import { IEventEmitterRegistryController } from '../../interfaces/eventEmitter'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { ExternalSignerControllers, IKeystoreController } from '../../interfaces/keystore'
import { INetworksController } from '../../interfaces/network'
import { IPhishingController } from '../../interfaces/phishing'
import { Platform } from '../../interfaces/platform'
import { IPortfolioController } from '../../interfaces/portfolio'
import {
  IPrivacyPoolsController,
  PrivacyPoolsDepositAssetConfig,
  PrivacyPoolsDepositPrivacy
} from '../../interfaces/privacyPools'
import { IProvidersController } from '../../interfaces/provider'
import { ISelectedAccountController } from '../../interfaces/selectedAccount'
import { ISignAccountOpController } from '../../interfaces/signAccountOp'
import { IStorageController } from '../../interfaces/storage'
import {
  AddressPoisoningMatch,
  AmountAdjustmentInfo,
  DomainTypoMatch,
  ITransferController,
  TransferNft,
  TransferUpdate
} from '../../interfaces/transfer'
import { isSidePanelView, IUiController, View } from '../../interfaces/ui'
import { getBaseAccount } from '../../libs/account/getBaseAccount'
import { AccountOp } from '../../libs/accountOp/accountOp'
import { Call } from '../../libs/accountOp/types'
import { AssetType } from '../../libs/defiPositions/types'
import { getAmbirePaymasterService } from '../../libs/erc7677/erc7677'
import { HumanizerMeta } from '../../libs/humanizer/interfaces'
import { randomId } from '../../libs/humanizer/utils'
import {
  getDepositAmountWithVettingFee,
  getMaxDepositPoolValue
} from '../../libs/privacyPools/entrypointAssetConfig'
import { TokenResult } from '../../libs/portfolio'
import {
  getCollectibleCacheKey,
  getTokenAmount,
  sortTokensByBalanceInUSD
} from '../../libs/portfolio/helpers'
import {
  getAmountAfterFeeReserve,
  getAmountAfterFeeSync,
  getSanitizedAmount
} from '../../libs/transfer/amount'
import { pickPoisoningMatchWithOwnAccounts } from '../../libs/transfer/address-poisoning'
import { getAddressBookDomains } from '../../libs/transfer/domain-typo'
import { getAmountsFromFieldValue } from '../../libs/transfer/fieldAmounts'
import { getNftParamsFromSearchParams } from '../../libs/transfer/nftSearchParams'
import {
  getNftTransferRequestParams,
  getTransferRequestParams
} from '../../libs/transfer/userRequest'
import {
  RecipientValidation,
  validateSendTransferAddress,
  validateSendTransferAmount,
  Validation
} from '../../services/validations'
import { getIsViewOnly, getSigningKeyAddrs } from '../../utils/accounts'
import { getAddressFromAddressState, getDomainFromAddressState } from '../../utils/domains'
import {
  convertTokenPriceToBigInt,
  getSafeAmountFromFieldValue
} from '../../utils/numbers/formatters'
import { generateUuid } from '../../utils/uuid'
import EventEmitter from '../eventEmitter/eventEmitter'
import { SignAccountOpController } from '../signAccountOp/signAccountOp'
import { OnBroadcastSuccess } from '../signAccountOp/types'
import { SignAccountOpPreferenceController } from '../signAccountOp/signAccountOpPreference'

const DEFAULT_ADDRESS_STATE: AddressState = {
  fieldValue: '',
  resolvedAddress: '',
  resolvedAddressType: null,
  isDomainResolving: false
}

const DEFAULT_VALIDATION_FORM_MSGS: {
  amount: Validation
  recipientAddress: RecipientValidation
} = {
  amount: {
    severity: 'error',
    message: ''
  },
  recipientAddress: {
    message: '',
    severity: 'error'
  }
}

const HARD_CODED_CURRENCY = 'usd'
const isTransfer = (route: string | undefined) => {
  return route === 'transfer' || route === 'top-up-gas-tank'
}

type SignAccountOpControllerMethods = {
  [K in keyof SignAccountOpController as SignAccountOpController[K] extends (...args: any) => any
    ? K
    : never]: SignAccountOpController[K]
}

export class TransferController extends EventEmitter implements ITransferController {
  #callRelayer: BindedRelayerCall

  #storage: IStorageController

  #signAccountOpPreference: SignAccountOpPreferenceController

  #featureFlags: IFeatureFlagsController

  #platform: Platform

  /** Reads the cached names of addresses, used to spot typos of Address Book names. */
  #getDomains: () => Domains

  #networks: INetworksController

  #addressBook: IAddressBookController

  #selectedToken: TokenResult | null = null

  /**
   * The NFT being sent. While it is set, the form is in "NFT mode": there is no
   * selected token and no amount, and the NFT itself is transferred.
   */
  selectedNft: TransferNft | null = null

  #selectedAccount: ISelectedAccountController

  #humanizerInfo: HumanizerMeta | null = null

  // session / debounce
  #currentTransferSessionId: string | null = null

  /**
   * The field value for the amount input. Not sanitized and can contain
   * invalid values. Use #getSafeAmountFromFieldValue() to get a formatted value.
   */
  amount = ''

  amountInFiat = ''

  /**
   * A counter used to trigger UI updates when a form values is
   * changed programmatically by the controller.
   */
  programmaticUpdateCounter = 0

  amountFieldMode: 'fiat' | 'token' = 'token'

  addressState: AddressState = { ...DEFAULT_ADDRESS_STATE }

  areDefaultsSet = false

  isRecipientAddressUnknown = false

  isRecipientAddressUnknownAgreed = false

  isRecipientHumanizerKnownTokenOrSmartContract = false

  isRecipientAddressViewOnly = false

  isTopUp: boolean = false

  /**
   * Seed id of the Privacy Pools account to deposit into, instead of an address. Exclusive with
   * `addressState`: setting either clears the other. Limits the tokens to what the pools accept.
   */
  privacyPoolsRecipient: string | null = null

  /** Whether the deposit calls are being built. The first build per account syncs its network. */
  isPreparingPrivacyPoolsDeposit = false

  /** Why the deposit cannot be prepared, in words for the user. */
  privacyPoolsDepositError: string | null = null

  /** Lets a newer deposit preparation discard the result of an older, slower one. */
  #privacyPoolsDepositPreparationId = 0

  #privacyPools: IPrivacyPoolsController

  #shouldSkipTransactionQueuedModal: boolean = false

  #isMaxAmountSelected: boolean = false

  #wasAmountAdjustedForFee: boolean = false

  #maxFeeReservation: { key: string; amount: bigint } | null = null

  #accounts: IAccountsController

  #keystore: IKeystoreController

  #portfolio: IPortfolioController

  #externalSignerControllers: ExternalSignerControllers

  #providers: IProvidersController

  #phishing: IPhishingController

  #dapps: IDappsController

  #erc7730: IErc7730Controller

  #contractInfo: IContractInfoController

  #relayerUrl: string

  isRecipientAddressFirstTimeSend: boolean = false

  lastSentToRecipientAt: Date | null = null

  // Set only for first-time sends when the recipient matches a known address
  // by both prefix and suffix, which may indicate address poisoning.
  addressPoisoningMatch: AddressPoisoningMatch | null = null

  /**
   * Set when the recipient is a domain (ENS/Namoshi) the user has sent to before, but it now resolves
   * to a DIFFERENT address than last time (possible expiry/snipe).
   */
  recipientDomainAddressChange: { previousAddress: string } | null = null

  /**
   * Set when the recipient is a domain the user has never sent to, but it is most likely a typo of
   * a domain they have sent to before, which points to another address.
   */
  recipientDomainTypoMatch: DomainTypoMatch | null = null

  signAccountOpController: ISignAccountOpController | null = null

  latestBroadcastedAccountOp: AccountOp | null = null

  latestBroadcastedToken: TokenResult | null = null

  latestBroadcastedNft: TransferNft | null = null

  hasProceeded: boolean = false

  // Holds the initial load promise, so that one can wait until it completes
  #initialLoadPromise?: Promise<void>

  #activity: IActivityController

  #onBroadcastSuccess: OnBroadcastSuccess

  #ui: IUiController

  #tokens: TokenResult[] = []

  #getHasAnotherTransferViewOpen() {
    const views = this.#ui.views.filter((view) => isTransfer(view.currentRoute))

    return views.length >= 1
  }

  constructor(
    callRelayer: BindedRelayerCall,
    storage: IStorageController,
    signAccountOpPreference: SignAccountOpPreferenceController,
    featureFlags: IFeatureFlagsController,
    humanizerInfo: HumanizerMeta,
    selectedAccount: ISelectedAccountController,
    networks: INetworksController,
    addressBook: IAddressBookController,
    accounts: IAccountsController,
    keystore: IKeystoreController,
    portfolio: IPortfolioController,
    activity: IActivityController,
    externalSignerControllers: ExternalSignerControllers,
    providers: IProvidersController,
    phishing: IPhishingController,
    dapps: IDappsController,
    relayerUrl: string,
    onBroadcastSuccess: OnBroadcastSuccess,
    ui: IUiController,
    erc7730: IErc7730Controller,
    contractInfo: IContractInfoController,
    platform: Platform,
    getDomains: () => Domains,
    privacyPools: IPrivacyPoolsController,
    eventEmitterRegistry?: IEventEmitterRegistryController
  ) {
    super(eventEmitterRegistry)

    this.#callRelayer = callRelayer
    this.#storage = storage
    this.#signAccountOpPreference = signAccountOpPreference
    this.#featureFlags = featureFlags
    this.#humanizerInfo = humanizerInfo
    this.#selectedAccount = selectedAccount
    this.#networks = networks
    this.#addressBook = addressBook

    this.#accounts = accounts
    this.#keystore = keystore
    this.#portfolio = portfolio
    this.#activity = activity
    this.#externalSignerControllers = externalSignerControllers
    this.#providers = providers
    this.#phishing = phishing
    this.#dapps = dapps
    this.#erc7730 = erc7730
    this.#privacyPools = privacyPools
    this.#contractInfo = contractInfo
    this.#relayerUrl = relayerUrl
    this.#onBroadcastSuccess = onBroadcastSuccess
    this.#ui = ui
    this.#platform = platform
    this.#getDomains = getDomains

    this.#initialLoadPromise = this.#load().finally(() => {
      this.#initialLoadPromise = undefined
    })

    this.#ui.uiEvent.on('updateView', (view: View) => {
      if (isTransfer(view.currentRoute)) {
        this.#enterTransfer(view)
      } else if (isTransfer(view.previousRoute) && !this.#getHasAnotherTransferViewOpen()) {
        // Update view is handled differently as it implies that the user has
        // navigated out to another route, thus state persistence is irrelevant
        this.unloadScreen(view.type, { isNavigateOut: true })
      }
    })

    this.#ui.uiEvent.on('removeView', (view: View) => {
      if (!isTransfer(view.currentRoute) || this.#getHasAnotherTransferViewOpen()) return

      this.unloadScreen(view.type)
    })

    this.#selectedAccount.onUpdate(async (forceEmit) => {
      // Don't update anything if the transfer screen is not open or
      // if the user has proceeded with the transfer and is about to sign/broadcast
      if (!this.#currentTransferSessionId || this.hasProceeded) return
      this.#setTokens()

      if (this.selectedNft) {
        this.#syncSelectedNftCollectionName()
      } else if (this.#selectedAccount.portfolio.isReadyToVisualize && !this.selectedToken) {
        this.#setDefaultSelectedToken()

        if (this.selectedToken || this.#selectedAccount.portfolio.isAllReady)
          this.areDefaultsSet = true
      }

      this.propagateUpdate(forceEmit)
    })

    // isRecipientAddressBlacklisted reads the phishing list, which loads from storage and refreshes
    // in the background, so the UI has to be told when the answer may have changed
    this.#phishing.onUpdate((forceEmit) => {
      if (!this.#currentTransferSessionId || !isAddress(this.recipientAddress)) return

      this.propagateUpdate(forceEmit)
    }, 'transfer-recipient-phishing-check')

    // Re-validates the amount once the entrypoint's deposit limits are read
    this.#privacyPools.onUpdate((forceEmit) => {
      if (!this.#currentTransferSessionId || !this.privacyPoolsRecipient) return

      this.propagateUpdate(forceEmit)
    }, 'transfer-privacy-pools-recipient')

    this.emitUpdate()
  }

  #enterTransfer(view: View) {
    this.#ensureTransferSessionId()

    const nextIsTopUp = view.currentRoute === 'top-up-gas-tank'
    const searchParams = view.searchParams

    const isFormInitialized = this.hasPersistedState && this.areDefaultsSet
    const isSameMode = this.isTopUp === nextIsTopUp
    const hasNoSearchParams = Object.keys(searchParams || {}).length === 0

    const shouldKeepExistingForm =
      isFormInitialized && isSameMode && hasNoSearchParams && !isSidePanelView(view)

    if (shouldKeepExistingForm) {
      if (!this.areDefaultsSet) {
        this.areDefaultsSet = true
        this.emitUpdate()
      }

      return
    }

    const tokenParams =
      searchParams && searchParams.address && searchParams.chainId
        ? {
            address: String(searchParams.address),
            chainId: String(searchParams.chainId)
          }
        : undefined

    // Top ups are always made with tokens
    const nftParams = nextIsTopUp ? null : getNftParamsFromSearchParams(searchParams)
    const prevChainId = this.selectedChainId
    const prevNftKey = this.#getSelectedNftKey()

    this.isTopUp = nextIsTopUp
    this.#setTokens()
    if (nftParams) {
      this.#selectNft(nftParams)
    } else if (!this.hasProceeded) {
      this.selectedNft = null
      this.#setDefaultSelectedToken(tokenParams)
    }

    const hasChainChanged = prevChainId !== undefined && prevChainId !== this.selectedChainId
    // Switching to another NFT, or between an NFT and a token, leaves the calls of the previous
    // asset in the controller until the form is valid again, so it's rebuilt instead
    const hasNftChanged = prevNftKey !== this.#getSelectedNftKey()
    if (hasChainChanged || hasNftChanged) {
      // The SignAccountOp controller is bound to the previous chain and calls
      this.destroySignAccountOp()
    }
    // The recipient may be validated against a chain it wasn't checked on yet
    this.#fetchRecipientAccountStateIfNeeded()

    this.areDefaultsSet = true
    this.emitUpdate()
  }

  /**
   * Switches the form to NFT mode. The selected token and the amount are cleared,
   * as they don't apply to NFTs.
   */
  #selectNft(nft: Pick<TransferNft, 'address' | 'chainId' | 'tokenId'>) {
    if (this.hasProceeded) return

    this.selectedToken = null
    this.selectedNft = { ...nft, collectionName: '' }
    this.#syncSelectedNftCollectionName()
  }

  #getSelectedNftKey() {
    if (!this.selectedNft) return null
    const { address, chainId, tokenId } = this.selectedNft

    return getCollectibleCacheKey(address, chainId, tokenId)
  }

  /** The collection of the selected NFT, but only if the account still owns the NFT */
  #getSelectedNftCollection() {
    if (!this.selectedNft) return null
    const { address, chainId, tokenId } = this.selectedNft

    return (
      this.#selectedAccount.portfolio.collections.find(
        (collection) =>
          collection.chainId === chainId &&
          collection.address.toLowerCase() === address.toLowerCase() &&
          collection.collectibles.includes(tokenId)
      ) || null
    )
  }

  // The collection name is shown in the UI, but the portfolio may not be loaded yet
  // when the NFT is selected, so it's filled in once the portfolio is available
  #syncSelectedNftCollectionName() {
    if (!this.selectedNft || this.selectedNft.collectionName) return

    const collection = this.#getSelectedNftCollection()
    if (!collection) return

    this.selectedNft = {
      ...this.selectedNft,
      collectionName: collection.name || collection.symbol
    }
  }

  /**
   * The chain of whatever is being sent - the selected NFT or the selected token.
   */
  get selectedChainId(): bigint | undefined {
    return this.selectedNft?.chainId ?? this.selectedToken?.chainId
  }

  get #isRecipientTheSelectedNftCollection() {
    if (!this.selectedNft || !isAddress(this.recipientAddress)) return false

    return this.recipientAddress.toLowerCase() === this.selectedNft.address.toLowerCase()
  }

  #validateSelectedNft(): Validation {
    const selectedNft = this.selectedNft
    const selectedNftCollection = this.#getSelectedNftCollection()
    if (!selectedNft || !selectedNftCollection) {
      // The NFT may still show up once the whole portfolio loads
      if (!this.#selectedAccount.portfolio.isAllReady) return { severity: 'error', message: '' }

      return {
        severity: 'error',
        message: "This NFT is no longer in your account, so it can't be sent."
      }
    }

    // e.g. queued in a batch that isn't signed yet - sending it again would fail
    if (selectedNftCollection.postSimulation?.sending?.includes(selectedNft.tokenId)) {
      return {
        severity: 'error',
        message: 'This NFT is already being sent in a pending transaction.'
      }
    }

    return { severity: 'success', message: '' }
  }

  #ensureTransferSessionId() {
    if (!this.#currentTransferSessionId) {
      this.#currentTransferSessionId = String(randomId())
    }
  }

  get transferSessionId() {
    return this.#currentTransferSessionId
  }

  #setTokens() {
    // Indexed once rather than scanned inside the filter below, which runs for every
    // token the account holds - a large portfolio runs to thousands of them.
    const networkByChainId = new Map(this.#networks.networks.map((n) => [n.chainId, n]))

    const tokens = this.#selectedAccount.portfolio.tokens.filter((token) => {
      const hasAmount = Number(getTokenAmount(token)) > 0
      const isVisible = !token.flags.isHidden

      if (this.privacyPoolsRecipient) {
        return (
          hasAmount &&
          isVisible &&
          !token.flags.onGasTank &&
          !token.flags.rewardsType &&
          token.flags.defiTokenType !== AssetType.Borrow &&
          this.#isPrivacyPoolsDepositToken(token)
        )
      }

      if (this.isTopUp) {
        const tokenNetwork = networkByChainId.get(token.chainId)

        return (
          hasAmount &&
          isVisible &&
          tokenNetwork?.erc4337.hasPaymaster &&
          token.flags.canTopUpGasTank &&
          !token.flags.onGasTank
        )
      }

      return (
        hasAmount &&
        isVisible &&
        !token.flags.onGasTank &&
        !token.flags.rewardsType &&
        token.flags.defiTokenType !== AssetType.Borrow
      )
    })

    this.#tokens = sortTokensByBalanceInUSD(tokens)

    if (this.selectedToken) {
      this.selectedToken =
        this.#tokens.find(
          (t) =>
            t.address === this.selectedToken?.address &&
            t.chainId === this.selectedToken?.chainId &&
            !t.flags.onGasTank
        ) ||
        this.#tokens[0] ||
        null
    }
  }

  /** Whether a Privacy Pools account can receive this token, and send it out again. */
  #isPrivacyPoolsDepositToken(token: TokenResult) {
    return (
      this.#privacyPools.supportedChainIds.includes(token.chainId.toString()) &&
      !!getPrivacyPoolsDepositAsset(token.chainId, token.address)
    )
  }

  #setDefaultSelectedToken(tokenData?: { address: string; chainId: string | number }) {
    if (!this.#tokens.length) return

    const tokenAddress = tokenData?.address.toLowerCase() || ''
    const tokenChainId = tokenData?.chainId.toString() || ''

    let newSelectedToken = null

    // 1. If a valid address is provided → try to match it
    if (tokenAddress) {
      newSelectedToken = this.#tokens.find(
        (t: TokenResult) =>
          t.address.toLowerCase() === tokenAddress &&
          tokenChainId === t.chainId.toString() &&
          t.flags.onGasTank === false
      )
    }

    // 2. If no valid address or no match → fallback to first token
    if (!newSelectedToken) newSelectedToken = this.#tokens[0]

    // 3. Only update if changed
    if (
      newSelectedToken &&
      (!this.selectedToken ||
        this.selectedToken.address !== newSelectedToken.address ||
        this.selectedToken.chainId !== newSelectedToken.chainId)
    ) {
      this.selectedToken = newSelectedToken
      // 4. Or if the user has no tokens
    } else if (!newSelectedToken) {
      this.selectedToken = null
      this.areDefaultsSet = true
    }
  }

  async #load() {
    this.#shouldSkipTransactionQueuedModal = await this.#storage.get(
      'shouldSkipTransactionQueuedModal',
      false
    )

    await this.#selectedAccount.initialLoadPromise
  }

  get shouldSkipTransactionQueuedModal() {
    return this.#shouldSkipTransactionQueuedModal
  }

  set shouldSkipTransactionQueuedModal(value: boolean) {
    this.#shouldSkipTransactionQueuedModal = value
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.#storage.set('shouldSkipTransactionQueuedModal', value)
    this.emitUpdate()
  }

  // every time when updating selectedToken update the amount and maxAmount of the form
  set selectedToken(token: TokenResult | null) {
    // Disallow the update of the selected token if the user has proceeded.
    // If we update it, latestBroadcastedToken may not correspond to the token that
    // is being sent in the latestBroadcastedAccountOp.
    if (this.hasProceeded) return

    if (!token || Number(getTokenAmount(token)) === 0) {
      this.#selectedToken = null
      this.#isMaxAmountSelected = false
      this.#wasAmountAdjustedForFee = false
      this.#resetMaxFeeReservation()
      this.#setAmountAndNotifyUI('')
      this.#setAmountInFiatAndNotifyUI('')
      this.amountFieldMode = 'token'
      return
    }

    const prevSelectedToken = { ...this.selectedToken }

    this.#selectedToken = token

    if (
      prevSelectedToken?.address !== token?.address ||
      prevSelectedToken?.chainId !== token?.chainId
    ) {
      this.#isMaxAmountSelected = false
      this.#wasAmountAdjustedForFee = false
      this.#resetMaxFeeReservation()
      if (!token.priceIn.length) this.amountFieldMode = 'token'
      this.#setAmountAndNotifyUI('')
      this.#setAmountInFiatAndNotifyUI('')
    }
  }

  get selectedToken() {
    return this.#selectedToken
  }

  get tokens() {
    return this.#tokens
  }

  get maxAmount(): string {
    if (!this.selectedToken || getTokenAmount(this.selectedToken) === 0n) return '0'

    return formatUnits(getTokenAmount(this.selectedToken), this.selectedToken.decimals)
  }

  get maxAmountInFiat(): string {
    if (!this.selectedToken || getTokenAmount(this.selectedToken) === 0n) return '0'

    const tokenPrice = this.selectedToken?.priceIn.find(
      (p) => p.baseCurrency === HARD_CODED_CURRENCY
    )?.price
    if (!tokenPrice || !Number(this.maxAmount)) return '0'

    const maxAmount = getTokenAmount(this.selectedToken)
    const { tokenPriceBigInt, tokenPriceDecimals } = convertTokenPriceToBigInt(tokenPrice)

    // Multiply the max amount by the token price. The calculation is done in big int to avoid precision loss
    return formatUnits(
      maxAmount * tokenPriceBigInt,
      // Shift the decimal point by the number of decimals in the token price
      this.selectedToken.decimals + tokenPriceDecimals
    )
  }

  resetForm(shouldDestroyAccountOp = true) {
    this.#isMaxAmountSelected = false
    this.#wasAmountAdjustedForFee = false
    this.amount = ''
    this.amountInFiat = ''
    this.amountFieldMode = 'token'
    this.addressState = { ...DEFAULT_ADDRESS_STATE }
    this.#onRecipientAddressChange()
    this.#clearPrivacyPoolsRecipient()
    // This MUST be incremented and not reset to zero, because the UI relies on
    // the change of this value. If the value was 0 and is reset to 0, the UI
    // would not detect a change.
    if (this.programmaticUpdateCounter === 0) {
      this.programmaticUpdateCounter += 1
    } else {
      this.programmaticUpdateCounter = 0
    }

    if (shouldDestroyAccountOp) {
      this.destroySignAccountOp()
    }

    // The NFT was sent (or queued), so the form goes back to sending tokens
    if (this.selectedNft) {
      this.selectedNft = null
      this.#setTokens()
      this.#setDefaultSelectedToken()
    }

    this.emitUpdate()
  }

  #fetchRecipientAccountStateIfNeeded() {
    if (!this.isInitialized) return

    const recipientAcc = this.#accounts.accounts.find((a) => a.addr === this.recipientAddress)
    const chainId = this.selectedChainId
    if (recipientAcc && chainId) {
      const state = this.#accounts.accountStates[recipientAcc.addr]?.[chainId.toString()]
      if (!state) {
        this.#accounts.getOrFetchAccountOnChainState(recipientAcc.addr, chainId).catch((e) => {
          console.log('Failed to get the account on chain state:', e)
        })
      }
    }
  }

  get validationFormMsgs() {
    if (!this.isInitialized) return DEFAULT_VALIDATION_FORM_MSGS

    // A copy, so a failed validation doesn't leak into the shared defaults (e.g. an "Insufficient
    // amount." error showing up later for an account with no tokens to select)
    const validationFormMsgsNew = { ...DEFAULT_VALIDATION_FORM_MSGS }

    if (this.privacyPoolsRecipient && this.selectedNft) {
      // Privacy Pools accounts hold tokens only
      validationFormMsgsNew.recipientAddress = {
        severity: 'error',
        message: "NFTs can't be sent to a Privacy Pools account. Choose a different recipient."
      }
    } else if (this.privacyPoolsRecipient) {
      // No address to check: the recipient is one of the wallet's own accounts
      validationFormMsgsNew.recipientAddress = { severity: 'success', message: '' }
    } else if (this.#humanizerInfo && this.#selectedAccount.account?.addr) {
      // if the recipientAcc is an account in the extension
      // & the account state is not fetched for it, fetch it
      // so that we could validate the account properly
      // example: Safe accounts may not be deployed on certain networks
      const recipientAcc = this.#accounts.accounts.find((a) => a.addr === this.recipientAddress)

      validationFormMsgsNew.recipientAddress = validateSendTransferAddress(
        this.recipientAddress,
        this.#selectedAccount.account.addr,
        this.isRecipientAddressUnknownAgreed,
        this.isRecipientAddressUnknown,
        this.isRecipientHumanizerKnownTokenOrSmartContract,
        this.addressState.isDomainResolving,
        this.#networks.networks,
        this.#accounts.accountStates,
        recipientAcc,
        this.selectedChainId,
        this.isRecipientAddressFirstTimeSend,
        this.lastSentToRecipientAt,
        this.addressPoisoningMatch,
        this.recipientDomainAddressChange,
        this.isRecipientAddressBlacklisted,
        this.isRecipientAddressViewOnly,
        this.recipientDomainTypoMatch
      )
    }

    // The shared message speaks of tokens being burned, which doesn't fit an NFT
    if (
      this.selectedNft &&
      this.isRecipientHumanizerKnownTokenOrSmartContract &&
      !this.isRecipientAddressBlacklisted &&
      validationFormMsgsNew.recipientAddress.severity === 'error'
    ) {
      validationFormMsgsNew.recipientAddress = {
        severity: 'error',
        message:
          'This address belongs to an app, not a wallet. An NFT sent to it would likely be lost.'
      }
    }

    if (this.#isRecipientTheSelectedNftCollection) {
      validationFormMsgsNew.recipientAddress = {
        severity: 'error',
        message: "This address is the NFT collection itself. NFTs sent to it can't be recovered."
      }
    }

    // Validate the amount. NFTs have no amount, so the NFT itself is validated instead
    if (this.selectedNft) {
      validationFormMsgsNew.amount = this.#validateSelectedNft()
    } else if (this.selectedToken) {
      validationFormMsgsNew.amount = validateSendTransferAmount(this.amount, this.selectedToken)
    }

    const privacyPoolsAmountError =
      validationFormMsgsNew.amount.severity === 'success' && this.#getPrivacyPoolsAmountError()
    if (privacyPoolsAmountError) {
      validationFormMsgsNew.amount = { severity: 'error', message: privacyPoolsAmountError }
    }

    return validationFormMsgsNew
  }

  /**
   * The privacy of the deposit into a Privacy Pools account the form has, with the common amounts
   * the balance can pay, also before an amount is typed. Rated `unchecked` until the pool's
   * deposits are read. Null for other transfers.
   */
  get privacyPoolsDepositPrivacy(): PrivacyPoolsDepositPrivacy | null {
    const token = this.selectedToken
    if (!this.privacyPoolsRecipient || !token) return null

    return this.#privacyPools.getDepositPrivacy({
      chainId: token.chainId.toString(),
      tokenAddress: token.address,
      amount: this.#getTypedTokenAmount(token),
      // `maxAmount` only caps the suggested amounts, so the full balance is used until the fee
      // is read
      maxAmount: this.privacyPoolsMaxAmount ?? getTokenAmount(token)
    })
  }

  /**
   * The most a deposit into a Privacy Pools account can put into the pool, as the pool's fee comes
   * on top. Null for other transfers, and until the fee is read.
   */
  get privacyPoolsMaxAmount(): bigint | null {
    const token = this.selectedToken
    const config = this.#getPrivacyPoolsDepositAssetConfig()
    if (!token || !config) return null

    return getMaxDepositPoolValue(getTokenAmount(token), config.vettingFeeBPS)
  }

  /**
   * The pool's fee a deposit into a Privacy Pools account pays on top of the typed amount. Null
   * for other transfers, and until the fee is read.
   */
  get privacyPoolsFeeAmount(): bigint | null {
    const token = this.selectedToken
    const config = this.#getPrivacyPoolsDepositAssetConfig()
    if (!token || !config) return null

    const amount = this.#getTypedTokenAmount(token)

    return getDepositAmountWithVettingFee(amount, config.vettingFeeBPS) - amount
  }

  #getTypedTokenAmount(token: TokenResult): bigint {
    return parseUnits(
      getSafeAmountFromFieldValue(this.amount, token.decimals) || '0',
      token.decimals
    )
  }

  /**
   * Checks the amount and the pool's fee on top of it against the balance, the configured maximum
   * and the entrypoint's minimum (the fee and minimum once read). Null when it passes or the
   * transfer is not to a Privacy Pools account.
   */
  #getPrivacyPoolsAmountError(): string | null {
    const token = this.selectedToken
    if (!this.privacyPoolsRecipient || !token) return null

    const asset = getPrivacyPoolsDepositAsset(token.chainId, token.address)
    if (!asset) return 'This token cannot be sent to a Privacy Pools account.'

    // What leaves the account: the pool's fee comes on top of the amount, once it is read
    const config = this.#getPrivacyPoolsDepositAssetConfig()
    const typedAmount = this.#getTypedTokenAmount(token)
    const amount = config
      ? getDepositAmountWithVettingFee(typedAmount, config.vettingFeeBPS)
      : typedAmount

    if (amount > getTokenAmount(token))
      return `You don't have enough ${asset.symbol} to also pay the Privacy Pools fee.`

    if (amount > asset.maxDeposit)
      return `A Privacy Pools account accepts at most ${formatUnits(
        asset.maxDeposit,
        asset.decimals
      )} ${asset.symbol} at a time.`

    if (config && amount < config.minimumDepositAmount)
      return `A Privacy Pools account accepts at least ${formatUnits(
        config.minimumDepositAmount,
        asset.decimals
      )} ${asset.symbol} at a time.`

    return null
  }

  get isFormValid() {
    if (!this.isInitialized) return false

    // if the amount is set, it's enough in topUp mode
    if (this.isTopUp) {
      return (
        this.selectedToken &&
        validateSendTransferAmount(this.amount, this.selectedToken).severity === 'success'
      )
    }

    // Sending an NFT to its own collection is blocked here, and not only in the UI,
    // so that a transaction is never prepared for it
    if (this.#isRecipientTheSelectedNftCollection) return false

    const areFormFieldsValid = this.validationFormMsgs.amount.severity === 'success'

    // No address to resolve; the amount check covers the pools' limits. NFTs can't go there.
    if (this.privacyPoolsRecipient)
      return !!this.selectedToken && !this.selectedNft && areFormFieldsValid

    return areFormFieldsValid && !this.addressState.isDomainResolving
  }

  get isInitialized() {
    return (
      !!this.#humanizerInfo &&
      !!this.#selectedAccount.account?.addr &&
      !!this.#networks.networks.length
    )
  }

  get recipientAddress() {
    return getAddressFromAddressState(this.addressState)
  }

  /**
   * Whether the recipient is in the locally stored phishing list. The list is kept up to date by
   * the PhishingController, so the lookup needs no network request.
   */
  get isRecipientAddressBlacklisted() {
    if (!isAddress(this.recipientAddress)) return false

    return this.#phishing.getAddressBlacklistedStatus(this.recipientAddress) === 'BLACKLISTED'
  }

  async update({
    humanizerInfo,
    selectedToken,
    amount,
    isAmountUpdateFromField,
    shouldSetMaxAmount,
    addressState,
    isRecipientAddressUnknownAgreed,
    amountFieldMode,
    privacyPoolsRecipient
  }: TransferUpdate) {
    if (humanizerInfo) {
      this.#humanizerInfo = humanizerInfo
    }

    if (amountFieldMode) {
      this.amountFieldMode = amountFieldMode
    }

    if (selectedToken) {
      if (this.selectedChainId !== undefined && selectedToken.chainId !== this.selectedChainId) {
        // The SignAccountOp controller is already initialized with the previous chainId and account operation.
        // When the chainId changes, we need to recreate the controller to correctly estimate for the new chain.
        // Here, we destroy it, and at the end of this update method, we initialize it again.
        this.destroySignAccountOp()
      }

      // Picking a token switches the form out of NFT mode
      if (!this.hasProceeded) this.selectedNft = null
      this.selectedToken = selectedToken
      this.#fetchRecipientAccountStateIfNeeded()
    }
    // If we do a regular check the value won't update if it's '' or '0'.
    // NFTs have no amount, so amount updates are ignored in NFT mode.
    if (typeof amount === 'string' && !this.selectedNft) {
      this.#isMaxAmountSelected = false
      this.#wasAmountAdjustedForFee = false
      this.#resetMaxFeeReservation()
      this.#setAmount(amount, !isAmountUpdateFromField)
    }

    if (shouldSetMaxAmount && !this.selectedNft) {
      const maxAmountAfterFeeReservation = this.#getMaxAmountAfterFeeReservation()
      if (!Number(maxAmountAfterFeeReservation)) return

      this.#isMaxAmountSelected = true
      this.#wasAmountAdjustedForFee = maxAmountAfterFeeReservation !== this.maxAmount
      this.#resetMaxFeeReservation()
      // Keeps the field in whichever mode the user picked - the max is still set from the exact
      // token balance, so fiat mode doesn't round it and leave dust behind.
      this.#setTokenAmount(maxAmountAfterFeeReservation, true)
    }

    if (privacyPoolsRecipient !== undefined) this.#setPrivacyPoolsRecipient(privacyPoolsRecipient)

    if (addressState) {
      this.addressState = {
        ...this.addressState,
        ...addressState
      }
      // Typing an address means sending to it instead
      if (this.addressState.fieldValue) this.#setPrivacyPoolsRecipient(null)
      if (this.isInitialized) {
        this.#onRecipientAddressChange()
      }
    }

    if (this.privacyPoolsRecipient && (selectedToken || privacyPoolsRecipient)) {
      this.#loadPrivacyPoolsDepositLimits()
    }
    // We can do a regular check here, because the property defines if it should be updated
    // and not the actual value
    if (isRecipientAddressUnknownAgreed) {
      this.isRecipientAddressUnknownAgreed = !this.isRecipientAddressUnknownAgreed
    }

    await this.#updateRecipientHistoryAndPoisoning()

    await this.syncSignAccountOp()
    this.emitUpdate()
  }

  /**
   * Switches between sending to a Privacy Pools account and to an address. Drops the account op
   * either way, as the calls and the tokens to choose from differ.
   */
  #setPrivacyPoolsRecipient(seedId: string | null) {
    if (this.privacyPoolsRecipient === seedId) return

    this.privacyPoolsRecipient = seedId
    this.privacyPoolsDepositError = null
    this.isPreparingPrivacyPoolsDeposit = false
    this.#privacyPoolsDepositPreparationId += 1

    if (seedId) {
      this.addressState = { ...DEFAULT_ADDRESS_STATE }
      this.#onRecipientAddressChange()
      // The address field may still hold the text typed to find the account; make the UI clear it
      this.programmaticUpdateCounter += 1
    }

    this.destroySignAccountOp()
    this.#setTokens()
    // An NFT stays selected, so the form can tell the user it can't go to a Privacy Pools account
    if (!this.selectedToken && !this.selectedNft) this.#setDefaultSelectedToken()
  }

  #clearPrivacyPoolsRecipient() {
    this.privacyPoolsRecipient = null
    this.privacyPoolsDepositError = null
    this.isPreparingPrivacyPoolsDeposit = false
    this.#privacyPoolsDepositPreparationId += 1
  }

  /** Loads the entrypoint's deposit limits for the selected token. */
  #loadPrivacyPoolsDepositLimits() {
    const token = this.selectedToken
    if (!token || !getPrivacyPoolsDepositAsset(token.chainId, token.address)) return

    this.#privacyPools
      .loadDepositAssetConfig(
        token.chainId.toString(),
        token.address,
        this.#currentTransferSessionId
      )
      .catch((error) => {
        // Not fatal: preparing the deposit checks the same limits
        this.emitError({
          level: 'silent',
          message: 'Could not read what Privacy Pools accepts for this token.',
          error: error instanceof Error ? error : new Error('transfer: deposit limits read failed')
        })
      })
  }

  checkIsRecipientAddressUnknown() {
    if (!isAddress(this.recipientAddress)) {
      this.isRecipientAddressUnknown = false
      this.isRecipientAddressUnknownAgreed = false

      this.emitUpdate()
      return
    }
    const isAddressInAddressBook = this.#addressBook.contacts.some(
      ({ address }) => address.toLowerCase() === this.recipientAddress.toLowerCase()
    )

    this.isRecipientAddressUnknown =
      !isAddressInAddressBook &&
      this.recipientAddress.toLowerCase() !== this.#selectedAccount.account?.addr.toLowerCase() &&
      this.recipientAddress.toLowerCase() !== FEE_COLLECTOR.toLowerCase()
    this.isRecipientAddressUnknownAgreed = false

    this.emitUpdate()
  }

  checkIsRecipientAddressViewOnly() {
    const recipientAccount = this.#accounts.accounts.find(
      ({ addr }) => addr.toLowerCase() === this.recipientAddress.toLowerCase()
    )

    if (recipientAccount) {
      const isViewOnly = getIsViewOnly(
        this.#keystore.keys,
        getSigningKeyAddrs(recipientAccount, this.#accounts.accountStates[recipientAccount.addr])
      )
      this.isRecipientAddressViewOnly = isViewOnly
    } else {
      this.isRecipientAddressViewOnly = false
    }
  }

  #onRecipientAddressChange() {
    if (!isAddress(this.recipientAddress)) {
      this.isRecipientAddressUnknown = false
      this.isRecipientAddressUnknownAgreed = false
      this.isRecipientHumanizerKnownTokenOrSmartContract = false
      this.isRecipientAddressFirstTimeSend = false
      this.lastSentToRecipientAt = null
      this.addressPoisoningMatch = null
      this.recipientDomainAddressChange = null
      this.recipientDomainTypoMatch = null
      this.isRecipientAddressViewOnly = false

      return
    }

    if (this.#humanizerInfo) {
      // @TODO: could fetch address code
      // The known addresses are keyed by their checksummed form, and a pasted address can be in
      // any letter case
      this.isRecipientHumanizerKnownTokenOrSmartContract =
        !!this.#humanizerInfo.knownAddresses[getAddress(this.recipientAddress)]?.isSC
    }

    this.checkIsRecipientAddressViewOnly()
    this.checkIsRecipientAddressUnknown()
    this.#fetchRecipientAccountStateIfNeeded()
  }

  #setAmountAndNotifyUI(amount: string) {
    this.amount = amount
    this.programmaticUpdateCounter += 1
  }

  #setAmountInFiatAndNotifyUI(amountInFiat: string) {
    this.amountInFiat = amountInFiat
    this.programmaticUpdateCounter += 1
  }

  #setAmount(fieldValue: string, isProgrammaticUpdate = false) {
    if (isProgrammaticUpdate) {
      // There is no problem in updating this first as there are no
      // emit updates in this method
      this.programmaticUpdateCounter += 1
    }

    const { amount, amountInFiat } = getAmountsFromFieldValue({
      fieldValue,
      fieldMode: this.amountFieldMode,
      price:
        this.selectedToken?.priceIn.find((p) => p.baseCurrency === HARD_CODED_CURRENCY)?.price ??
        null,
      // Unused without a token, as there is no price then
      decimals: this.selectedToken?.decimals ?? 0
    })
    this.amount = amount
    this.amountInFiat = amountInFiat
  }

  #setTokenAmount(amount: string, isProgrammaticUpdate = false) {
    const amountFieldMode = this.amountFieldMode

    this.amountFieldMode = 'token'
    this.#setAmount(amount, isProgrammaticUpdate)
    this.amountFieldMode = amountFieldMode
  }

  #getMaxAmountAfterFeeReservation() {
    if (!this.selectedToken) return this.maxAmount

    const totalTokenAmount = this.#getSpendableTokenAmount(this.selectedToken)
    const gasFeePayment = this.signAccountOpController?.accountOp.gasFeePayment

    if (!this.#shouldReserveFeeFromTransferredToken() || !gasFeePayment) {
      return formatUnits(totalTokenAmount, this.selectedToken.decimals)
    }

    return formatUnits(
      getAmountAfterFeeReserve(totalTokenAmount, gasFeePayment.amount),
      this.selectedToken.decimals
    )
  }

  /**
   * The part of the selected token's balance the typed amount can use. A deposit into a Privacy
   * Pools account pays the pool's fee on top, so it can use none until the fee is read.
   */
  #getSpendableTokenAmount(token: TokenResult): bigint {
    if (!this.privacyPoolsRecipient) return getTokenAmount(token)

    return this.privacyPoolsMaxAmount ?? 0n
  }

  /** The selected token's deposit requirements when sending to a Privacy Pools account, once read. */
  #getPrivacyPoolsDepositAssetConfig(): PrivacyPoolsDepositAssetConfig | null {
    const token = this.selectedToken
    if (!this.privacyPoolsRecipient || !token) return null

    return (
      this.#privacyPools.depositAssetConfigs[
        getPrivacyPoolsTokenId(token.chainId.toString(), token.address)
      ] ?? null
    )
  }

  #resetMaxFeeReservation() {
    this.#maxFeeReservation = null
  }

  /**
   * Get an unique key to know when to change the calculations
   */
  #getMaxFeeReservationKey() {
    const gasFeePayment = this.signAccountOpController?.accountOp.gasFeePayment
    const selectedFeeOption = this.signAccountOpController?.selectedOption
    const selectedToken = this.selectedToken

    if (!gasFeePayment || !selectedFeeOption || !selectedToken) return null

    return [
      selectedToken.chainId.toString(),
      selectedToken.address.toLowerCase(),
      selectedFeeOption.paidBy.toLowerCase(),
      selectedFeeOption.token.chainId.toString(),
      selectedFeeOption.token.address.toLowerCase(),
      selectedFeeOption.token.flags.onGasTank ? 'gas-tank' : 'account',
      this.signAccountOpController?.selectedFeeSpeed || '',
      gasFeePayment.broadcastOption
    ].join(':')
  }

  /**
   * The MAX amount you can set was reacting to every small fee estimate change.
   * When ARB was both the transfer token and fee token, that created a feedback cycle:
   * fee changes amount, amount re-estimates fee, repeat.
   * We're changing the MAX same-token fee reservation to keep the highest fee seen for
   * the current fee token/payer/speed, so the amount can decrease to remain safe
   * but won’t bounce back upward and retrigger the loop.
   */
  #getMaxReservedFeeAmount(feeAmount: bigint) {
    const key = this.#getMaxFeeReservationKey()
    if (!key) return feeAmount

    if (
      !this.#maxFeeReservation ||
      this.#maxFeeReservation.key !== key ||
      this.#maxFeeReservation.amount < feeAmount
    ) {
      this.#maxFeeReservation = {
        key,
        amount: feeAmount
      }
    }

    return this.#maxFeeReservation.amount
  }

  #shouldReserveFeeFromTransferredToken() {
    const gasFeePayment = this.signAccountOpController?.accountOp.gasFeePayment
    const selectedFeeOption = this.signAccountOpController?.selectedOption
    const selectedToken = this.selectedToken
    const accountAddr = this.#selectedAccount.account?.addr.toLowerCase()

    if (!accountAddr || !gasFeePayment || !selectedFeeOption || !selectedToken) return false
    if (selectedFeeOption.token.flags.onGasTank) return false
    if (selectedFeeOption.paidBy.toLowerCase() !== accountAddr) return false

    const selectedTokenAddress = selectedToken.address.toLowerCase()

    return (
      !!accountAddr &&
      !!gasFeePayment &&
      !!selectedFeeOption &&
      selectedFeeOption.paidBy.toLowerCase() === accountAddr &&
      selectedFeeOption.token.chainId === selectedToken.chainId &&
      selectedFeeOption.token.address.toLowerCase() === selectedTokenAddress &&
      gasFeePayment.inToken.toLowerCase() === selectedTokenAddress &&
      (!gasFeePayment.feeTokenChainId || gasFeePayment.feeTokenChainId === selectedToken.chainId)
    )
  }

  #syncAmountWithFeeReservation(forceEmit?: boolean) {
    if (!this.amount || !this.selectedToken || typeof this.selectedToken.decimals !== 'number')
      return false

    const totalTokenAmount = this.#getSpendableTokenAmount(this.selectedToken)
    const shouldReserveFee = this.#shouldReserveFeeFromTransferredToken()
    const gasFeePayment = this.signAccountOpController?.accountOp.gasFeePayment
    const fee = shouldReserveFee ? gasFeePayment?.amount || 0n : 0n
    const reservedFee =
      shouldReserveFee && this.#isMaxAmountSelected ? this.#getMaxReservedFeeAmount(fee) : fee

    if (!shouldReserveFee) {
      this.#wasAmountAdjustedForFee = false
      this.#resetMaxFeeReservation()
    }

    const currentAmount = this.amount
      ? parseUnits(
          getSafeAmountFromFieldValue(this.amount, this.selectedToken.decimals),
          this.selectedToken.decimals
        )
      : 0n
    const desiredAmount = getAmountAfterFeeSync({
      currentAmount,
      totalAmount: totalTokenAmount,
      fee,
      reservedFee,
      shouldReserveFee,
      isMaxAmountSelected: this.#isMaxAmountSelected
    })

    if (desiredAmount === 0n || currentAmount === desiredAmount) return false

    this.#wasAmountAdjustedForFee = shouldReserveFee
    this.#setTokenAmount(formatUnits(desiredAmount, this.selectedToken.decimals), true)
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.syncSignAccountOp()
    this.propagateUpdate(forceEmit)

    return true
  }

  /** Information needed by the UI when the transfer amount was reduced to leave funds for the fee. */
  get amountAdjustmentInfo(): AmountAdjustmentInfo | null {
    if (
      !this.amount ||
      !this.selectedToken ||
      !this.#wasAmountAdjustedForFee ||
      !this.#shouldReserveFeeFromTransferredToken()
    ) {
      return null
    }

    const currentAmount = parseUnits(
      getSafeAmountFromFieldValue(this.amount, this.selectedToken.decimals),
      this.selectedToken.decimals
    )
    const feeAmount = this.#getSpendableTokenAmount(this.selectedToken) - currentAmount

    if (feeAmount <= 0n) return null

    return {
      feeAmount: formatUnits(feeAmount, this.selectedToken.decimals),
      tokenSymbol: this.selectedToken.symbol
    }
  }

  /** Kept for clients that still render the previous validation-style adjustment message. */
  get amountAdjustmentWarning(): Validation | null {
    if (!this.amountAdjustmentInfo) return null

    return {
      severity: 'warning',
      message: 'Amount adjusted to cover network fees'
    }
  }

  async #updateRecipientHistoryAndPoisoning() {
    // Check if the address has been used previously for transactions
    let found = false
    let lastTransactionDate = null
    let addressPoisoningMatch = null

    if (isAddress(this.recipientAddress)) {
      const result = await this.#activity.hasAccountOpsSentTo(
        this.recipientAddress,
        this.#selectedAccount.account?.addr || ''
      )
      found = result.found
      lastTransactionDate = result.lastTransactionDate
      addressPoisoningMatch = result.addressPoisoningMatch
    }

    this.isRecipientAddressFirstTimeSend =
      !found &&
      !this.privacyPoolsRecipient &&
      this.recipientAddress.toLowerCase() !== FEE_COLLECTOR.toLowerCase()
    this.lastSentToRecipientAt = lastTransactionDate

    // View-only accounts are left out: the user didn't create them, so one could be a lookalike
    const ownAccounts = this.#accounts.accounts.filter(
      (account) =>
        !getIsViewOnly(
          this.#keystore.keys,
          getSigningKeyAddrs(account, this.#accounts.accountStates[account.addr])
        )
    )
    // Sending to your own account is safe, even if it looks like an address you sent to before
    const isRecipientOwnAccount = ownAccounts.some(
      ({ addr }) => addr.toLowerCase() === this.recipientAddress.toLowerCase()
    )

    const isRecipientNewToUser = this.isRecipientAddressFirstTimeSend && !isRecipientOwnAccount

    this.addressPoisoningMatch = isRecipientNewToUser
      ? pickPoisoningMatchWithOwnAccounts(this.recipientAddress, ownAccounts, addressPoisoningMatch)
      : null
    this.recipientDomainTypoMatch = isRecipientNewToUser
      ? this.#getRecipientDomainTypoMatch()
      : null

    this.#updateRecipientDomainAddressChange()
  }

  /**
   * When the recipient was typed as a domain the user has never sent to, finds a domain they have
   * sent to before that it most likely misspells, like `rnove.eth` instead of `move.eth`. Pasted or
   * picked addresses are not checked. Address Book names count too when the selected account has
   * sent to their address, since picking a recipient from the Address Book saves no domain with the
   * send.
   */
  #getRecipientDomainTypoMatch(): DomainTypoMatch | null {
    const { resolvedAddressType, resolvedAddress, fieldValue } = this.addressState
    if (!resolvedAddressType || !isAddress(resolvedAddress) || isAddress(fieldValue)) return null

    const addressBookDomains = getAddressBookDomains(
      this.#addressBook.contacts.map(({ address }) => address),
      this.#getDomains()
    )

    return this.#activity.getSentToDomainTypoMatch(
      fieldValue,
      resolvedAddress,
      this.#selectedAccount.account?.addr,
      addressBookDomains
    )
  }

  /**
   * When the recipient was entered as a domain (ENS/Namoshi) the user has sent to before, warn if it
   * now resolves to a different address than last time — the name may have expired and been re-pointed.
   */
  #updateRecipientDomainAddressChange() {
    const { resolvedAddressType, resolvedAddress, fieldValue } = this.addressState

    // Don't warn if the user is sending to the address directly
    if (!resolvedAddressType || !isAddress(resolvedAddress) || isAddress(fieldValue)) {
      this.recipientDomainAddressChange = null
      return
    }

    const previousAddress = this.#activity.getSentToDomainAddress(fieldValue)

    this.recipientDomainAddressChange =
      previousAddress && previousAddress.toLowerCase() !== resolvedAddress.toLowerCase()
        ? { previousAddress }
        : null
  }

  get hasPersistedState() {
    return !!(
      this.amount ||
      this.amountInFiat ||
      this.addressState.fieldValue ||
      this.privacyPoolsRecipient
    )
  }

  async syncSignAccountOp() {
    // shouldn't happen ever
    if (!this.#selectedAccount.account) return

    if (this.privacyPoolsRecipient) {
      await this.#syncPrivacyPoolsDeposit()
      return
    }

    const recipientAddress = this.isTopUp
      ? FEE_COLLECTOR
      : getAddressFromAddressState(this.addressState)

    const hasAssetToSend = !!this.selectedNft || (!!this.#selectedToken && !!this.amount)

    // form field validation
    if (!hasAssetToSend || !isAddress(recipientAddress) || !this.isFormValid) return

    const userRequestParams = this.#getUserRequestParams(
      this.#selectedAccount.account.addr,
      recipientAddress
    )

    if (!userRequestParams) {
      this.emitError({
        level: 'major',
        message: 'Unexpected error while building transfer request',
        error: new Error(
          'buildUserRequestFromTransferRequest: bad parameters passed to buildTransferUserRequest'
        )
      })

      return
    }

    // If SignAccountOpController is already initialized, we just update it.
    if (this.signAccountOpController) {
      this.signAccountOpController.update({
        accountOpData: {
          calls: userRequestParams.calls,
          meta: {
            ...(this.signAccountOpController.accountOp.meta || {}),
            topUpAmount: userRequestParams.meta.topUpAmount
          }
        }
      })

      return
    }

    await this.#initSignAccOp(userRequestParams.calls, userRequestParams.meta.topUpAmount)
  }

  #getUserRequestParams(selectedAccountAddr: string, recipientAddress: string) {
    const recipientDomain = getDomainFromAddressState(this.addressState)

    if (this.selectedNft) {
      return getNftTransferRequestParams({
        nft: this.selectedNft,
        selectedAccount: selectedAccountAddr,
        recipientAddress,
        recipientDomain
      })
    }

    if (!this.#selectedToken) return null

    const sanitizedFiat = getSanitizedAmount(this.amountInFiat, 6)
    const amountInFiatBigInt = sanitizedFiat ? parseUnits(sanitizedFiat, 6) : 0n

    return getTransferRequestParams({
      selectedAccount: selectedAccountAddr,
      amount: getSafeAmountFromFieldValue(this.amount, this.#selectedToken.decimals),
      selectedToken: this.#selectedToken,
      recipientAddress,
      amountInFiat: amountInFiatBigInt,
      recipientDomain
    })
  }

  /** Builds the deposit calls into a Privacy Pools account. May first sync its network (slow). */
  async buildPrivacyPoolsDepositCalls({
    seedId,
    selectedToken,
    amount
  }: {
    seedId: string
    selectedToken: TokenResult
    /** Already sanitized to the token's decimals. */
    amount: string
  }): Promise<Call[]> {
    if (!this.#selectedAccount.account)
      throw new EmittableError({
        message: 'Sending to a Privacy Pools account is not available here.',
        level: 'expected',
        error: new Error('transfer: no selected account')
      })

    return this.#privacyPools.buildDepositCalls({
      seedId,
      accountAddr: this.#selectedAccount.account.addr,
      chainId: selectedToken.chainId.toString(),
      tokenAddress: selectedToken.address,
      amount: parseUnits(amount, selectedToken.decimals)
    })
  }

  async #syncPrivacyPoolsDeposit() {
    const seedId = this.privacyPoolsRecipient
    const token = this.#selectedToken
    if (!seedId || !token || !this.amount || !this.isFormValid) return

    this.#privacyPoolsDepositPreparationId += 1
    const preparationId = this.#privacyPoolsDepositPreparationId
    const isCurrent = () => preparationId === this.#privacyPoolsDepositPreparationId

    this.isPreparingPrivacyPoolsDeposit = true
    this.privacyPoolsDepositError = null
    this.emitUpdate()

    let calls: Call[]
    try {
      calls = await this.buildPrivacyPoolsDepositCalls({
        seedId,
        selectedToken: token,
        amount: getSafeAmountFromFieldValue(this.amount, token.decimals)
      })
    } catch (error: any) {
      if (!isCurrent()) return

      this.isPreparingPrivacyPoolsDeposit = false
      // Shown in the form, not as a toast, which would pop up again on every keystroke
      this.privacyPoolsDepositError =
        error instanceof EmittableError
          ? error.message
          : 'Could not prepare the transfer to this Privacy Pools account. Please try again.'
      if (!(error instanceof EmittableError))
        this.emitError({
          level: 'silent',
          message: this.privacyPoolsDepositError,
          error: error instanceof Error ? error : new Error('transfer: deposit preparation failed')
        })
      this.emitUpdate()
      return
    }

    if (!isCurrent()) return

    this.isPreparingPrivacyPoolsDeposit = false

    if (this.signAccountOpController) {
      this.signAccountOpController.update({ accountOpData: { calls } })
      this.emitUpdate()
      return
    }

    await this.#initSignAccOp(calls)
    this.emitUpdate()
  }

  async #initSignAccOp(calls: Call[], topUpAmount?: bigint) {
    if (!this.#selectedAccount.account || this.signAccountOpController) return

    const network = this.#networks.networks.find((net) => net.chainId === this.selectedChainId)

    // shouldn't happen ever
    if (!network) return

    const provider = this.#providers.providers[network.chainId.toString()]!
    const accountState = await this.#accounts.getOrFetchAccountOnChainState(
      this.#selectedAccount.account.addr,
      network.chainId
    )

    if (!accountState) {
      const error = new Error(
        `Failed to fetch account onchain state for network with chainId ${network.chainId}`
      )

      this.emitError({
        level: 'major',
        message:
          'Unable to proceed with the transfer due to missing information (account state). Please try again later.',
        error
      })
      return
    }

    const baseAcc = getBaseAccount(
      this.#selectedAccount.account,
      accountState,
      network,
      this.#featureFlags.isFeatureEnabled('erc4337'),
      this.#featureFlags.isFeatureEnabled('eip7702')
    )
    const accountOp = {
      id: generateUuid(),
      accountAddr: this.#selectedAccount.account.addr,
      chainId: network.chainId,
      signingKeyAddr: null,
      signingKeyType: null,
      gasLimit: null,
      gasFeePayment: null,
      // A Safe transaction is queued after the ones this device sent that the RPC may not count
      // yet, instead of taking (and replacing) the nonce of one of them
      nonce: this.#selectedAccount.account.safeCreation
        ? this.#activity.getNextNonce(
            this.#selectedAccount.account.addr,
            network.chainId,
            'account',
            accountState.nonce
          )
        : accountState.nonce,
      signature: null,
      calls,
      meta: {
        paymasterService: getAmbirePaymasterService(baseAcc, this.#relayerUrl),
        topUpAmount,
        allowTransferFeeTokenSelfReserve: true
      }
    }

    await this.#updateRecipientHistoryAndPoisoning()
    await this.#signAccountOpPreference.initialLoadPromise
    this.signAccountOpController = new SignAccountOpController({
      type: 'one-click-transfer',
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
      account: this.#selectedAccount.account,
      network,
      provider,
      phishing: this.#phishing,
      dapps: this.#dapps,
      erc7730: this.#erc7730,
      contractInfo: this.#contractInfo,
      privacyPools: this.#privacyPools,
      getMevProtectionClient: () => this.#providers.getMevProtectionClient(network.chainId),
      fromRequestId: randomId(), // the account op and the request are fabricated,
      accountOp,
      shouldSimulate: false,
      onBroadcastSuccess: async (props) => {
        const { submittedAccountOp } = props
        void this.#portfolio.simulateAccountOp(props.accountOp).then(() => {
          this.#portfolio.markSimulationAsBroadcasted(accountOp.accountAddr, accountOp.chainId)
        })

        await this.#onBroadcastSuccess(props)

        if (this.transferSessionId) {
          this.latestBroadcastedToken = structuredClone(this.selectedToken)
          this.latestBroadcastedNft = structuredClone(this.selectedNft)
          this.latestBroadcastedAccountOp = submittedAccountOp
        } else {
          // Do a complete reset if there is no transfer session
          // as the user may have closed the transfer screen immediately after broadcasting
          // which means that we won't reset the form there.
          this.reset({ destroyAccountOp: true })
        }
      }
    })

    this.signAccountOpController.onUpdate((forceEmit) => {
      this.#syncAmountWithFeeReservation(forceEmit)

      this.propagateUpdate(forceEmit)

      if (this.signAccountOpController?.broadcastStatus === 'SUCCESS') {
        // Reset the form on the next tick so the FE receives the final
        // signAccountOpController update before resetForm destroys it
        setTimeout(() => {
          this.resetForm()
        }, 0)
      }
    }, 'transfer')

    this.signAccountOpController.onError(async (error) => {
      this.emitError(error)

      if (this.signAccountOpController)
        await this.#portfolio.overrideSimulationResults(this.signAccountOpController.accountOp)
    })
  }

  async callSignAccountOpMethod<M extends keyof SignAccountOpControllerMethods>(
    method: M,
    args: Parameters<SignAccountOpControllerMethods[M]>
  ) {
    if (!this.signAccountOpController) return

    await (this.signAccountOpController[method] as any)(...args)
  }

  setUserProceeded(hasProceeded: boolean) {
    this.hasProceeded = hasProceeded
    this.emitUpdate()
  }

  destroySignAccountOp() {
    if (this.signAccountOpController) {
      this.signAccountOpController.destroy()
      this.signAccountOpController = null
    }

    this.hasProceeded = false
  }

  destroyLatestBroadcastedAccountOp(skipUpdate: boolean = false) {
    this.latestBroadcastedAccountOp = null
    this.latestBroadcastedToken = null
    this.latestBroadcastedNft = null

    if (!skipUpdate) {
      this.emitUpdate()
    }
  }

  unloadScreen(viewType: View['type'], opts?: { isNavigateOut: boolean }) {
    const { isNavigateOut = false } = opts || {}

    // Always reset the session id
    this.#currentTransferSessionId = null

    // Popup keeps in-progress forms when closed; side panel should start fresh on reopen.
    if (this.hasPersistedState && !isNavigateOut && viewType === 'popup') return

    this.reset({ destroyAccountOp: true })
  }

  reset(opts?: { destroyAccountOp: boolean }) {
    const { destroyAccountOp = false } = opts || {}

    this.#tokens = []
    this.selectedToken = null
    // Cleared before resetForm, which would otherwise select a default token
    this.selectedNft = null
    this.areDefaultsSet = false

    this.destroyLatestBroadcastedAccountOp(true)
    this.resetForm(destroyAccountOp)
  }

  /**
   * Unbrick mechanism.
   * Use this only when you are sure there's no way to continue, or
   * a promise waiting to resolve that might change the state
   */
  cancelSignReq() {
    this.signAccountOpController?.cancelSignReq()
  }

  // includes the getters in the stringified instance
  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      transferSessionId: this.transferSessionId,
      validationFormMsgs: this.validationFormMsgs,
      isFormValid: this.isFormValid,
      isInitialized: this.isInitialized,
      selectedToken: this.selectedToken,
      selectedChainId: this.selectedChainId,
      tokens: this.tokens,
      maxAmount: this.maxAmount,
      maxAmountInFiat: this.maxAmountInFiat,
      shouldSkipTransactionQueuedModal: this.shouldSkipTransactionQueuedModal,
      hasPersistedState: this.hasPersistedState,
      isRecipientAddressViewOnly: this.isRecipientAddressViewOnly,
      isRecipientAddressBlacklisted: this.isRecipientAddressBlacklisted,
      amountAdjustmentInfo: this.amountAdjustmentInfo,
      privacyPoolsDepositPrivacy: this.privacyPoolsDepositPrivacy,
      privacyPoolsMaxAmount: this.privacyPoolsMaxAmount,
      privacyPoolsFeeAmount: this.privacyPoolsFeeAmount,
      amountAdjustmentWarning: this.amountAdjustmentWarning
    }
  }
}
