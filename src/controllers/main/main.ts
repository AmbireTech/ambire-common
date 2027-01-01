import { ethErrors } from 'eth-rpc-errors'

import EmittableError from '@/classes/EmittableError'
import { ACCOUNT_DATA_DISPLAY_MAX_AGE, ACCOUNT_DATA_REFRESH_AGE } from '@/consts/account'
import { CONFIRMED_BLOCK_WAIT_TIMEOUT_MS } from '@/consts/activity'
import { AMBIRE_ACCOUNT_FACTORY } from '@/consts/deploy'
import {
  BIP44_LEDGER_DERIVATION_TEMPLATE,
  BIP44_STANDARD_DERIVATION_TEMPLATE
} from '@/consts/derivation'
import { HARDWARE_WALLET_DEVICE_NAMES } from '@/consts/hardwareWallets'
import humanizerInfo from '@/consts/humanizer/humanizerInfo.json'
import { DEFAULT_MAIN_CONTROLLER_OPTIONS } from '@/consts/mainControllerOptions'
import { PRIVACY_POOLS_RAGEQUIT_DEPOSITOR_STATE_TIMEOUT_MS } from '@/consts/privacyPools'
import {
  AccountPickerController,
  PreparedAccounts
} from '@/controllers/accountPicker/accountPicker'
import { AccountsController } from '@/controllers/accounts/accounts'
import { ActivityController } from '@/controllers/activity/activity'
import { SignedMessage } from '@/controllers/activity/types'
import { AddressBookController } from '@/controllers/addressBook/addressBook'
import { AppDataSyncController } from '@/controllers/appDataSync/appDataSync'
import { AutoLoginController } from '@/controllers/autoLogin/autoLogin'
import { AccountData, BannerController } from '@/controllers/banner/banner'
import { ContinuousUpdatesController } from '@/controllers/continuousUpdates/continuousUpdates'
import { ContractInfoController } from '@/controllers/contractInfo/contractInfo'
import { ContractNamesController } from '@/controllers/contractNames/contractNames'
import { DappsController } from '@/controllers/dapps/dapps'
import { DebugController } from '@/controllers/debug/debug'
import { DomainsController } from '@/controllers/domains/domains'
import { EmailVaultController } from '@/controllers/emailVault/emailVault'
import { Erc7730Controller } from '@/controllers/erc7730/erc7730'
import { EstimationStatus } from '@/controllers/estimation/types'
import EventEmitter from '@/controllers/eventEmitter/eventEmitter'
import { FeatureFlagsController } from '@/controllers/featureFlags/featureFlags'
import { onFeatureFlagChange } from '@/controllers/featureFlags/onFeatureFlagChange'
import { InviteController } from '@/controllers/invite/invite'
import { KeystoreController } from '@/controllers/keystore/keystore'
import { NetworksController } from '@/controllers/networks/networks'
import { PhishingController } from '@/controllers/phishing/phishing'
import { PortfolioController } from '@/controllers/portfolio/portfolio'
import { privacyPoolsErrors } from '@/controllers/privacyPools/errors'
import { PrivacyPoolsController } from '@/controllers/privacyPools/privacyPools'
import { ProvidersController } from '@/controllers/providers/providers'
import { RequestsController } from '@/controllers/requests/requests'
import { SafeController } from '@/controllers/safe/safe'
import { SelectedAccountController } from '@/controllers/selectedAccount/selectedAccount'
import { SignAccountOpType } from '@/controllers/signAccountOp/helper'
import { SignAccountOpPreferenceController } from '@/controllers/signAccountOp/signAccountOpPreference'
import { OnBroadcastSuccessProps } from '@/controllers/signAccountOp/types'
import { SignMessageController } from '@/controllers/signMessage/signMessage'
import { StorageController } from '@/controllers/storage/storage'
import { SurveyController } from '@/controllers/survey/survey'
import { SwapAndBridgeController } from '@/controllers/swapAndBridge/swapAndBridge'
import { TokenPricesController } from '@/controllers/tokenPrices/tokenPrices'
import { TransactionManagerController } from '@/controllers/transaction/transactionManager'
import { TransferController } from '@/controllers/transfer/transfer'
import { TransfersScannerController } from '@/controllers/transfersScanner/transfersScanner'
import { UiController } from '@/controllers/ui/ui'
import { VerificationController } from '@/controllers/verification/verification'
import { WalletTokenController } from '@/controllers/walletToken/walletToken'
import { Account, IAccountsController } from '@/interfaces/account'
import { IAccountPickerController } from '@/interfaces/accountPicker'
import { IActivityController } from '@/interfaces/activity'
import { IAddressBookController } from '@/interfaces/addressBook'
import { IAppDataSyncController } from '@/interfaces/appDataSync'
import { IAutoLoginController } from '@/interfaces/autoLogin'
import { Banner, IBannerController } from '@/interfaces/banner'
import { IContractInfoController } from '@/interfaces/contractInfo'
import { IContractNamesController } from '@/interfaces/contractNames'
import { IDappsController } from '@/interfaces/dapp'
import { IDebugController } from '@/interfaces/debug'
import { IDomainsController } from '@/interfaces/domains'
import { IEmailVaultController } from '@/interfaces/emailVault'
import { IErc7730Controller } from '@/interfaces/erc7730'
import { ErrorRef, IEventEmitterRegistryController, Statuses } from '@/interfaces/eventEmitter'
import { IFeatureFlagsController } from '@/interfaces/featureFlags'
import { Fetch } from '@/interfaces/fetch'
import { Hex } from '@/interfaces/hex'
import { IInviteController } from '@/interfaces/invite'
import {
  ExternalSignerControllers,
  IKeystoreController,
  Key,
  KeystoreSignerType
} from '@/interfaces/keystore'
import { IMainController, MainControllerOptions, STATUS_WRAPPED_METHODS } from '@/interfaces/main'
import { AddNetworkRequestParams, INetworksController, Network } from '@/interfaces/network'
import { IPhishingController } from '@/interfaces/phishing'
import { Platform } from '@/interfaces/platform'
import { IPortfolioController } from '@/interfaces/portfolio'
import { IPrivacyPoolsController, PreparePrivacyPoolsAccount } from '@/interfaces/privacyPools'
import { IProvidersController } from '@/interfaces/provider'
import { IRequestsController } from '@/interfaces/requests'
import { ISafeController } from '@/interfaces/safe'
import { ISelectedAccountController } from '@/interfaces/selectedAccount'
import { ISignAccountOpController } from '@/interfaces/signAccountOp'
import { ISignMessageController, SignMessageStatus } from '@/interfaces/signMessage'
import { IStorageController, Storage } from '@/interfaces/storage'
import { ISurveyController } from '@/interfaces/survey'
import { ISwapAndBridgeController, SwapAndBridgeActiveRoute } from '@/interfaces/swapAndBridge'
import { ITransactionManagerController } from '@/interfaces/transactionManager'
import { ITransferController } from '@/interfaces/transfer'
import { ITransfersScannerController } from '@/interfaces/transferScanner'
import { isExtensionOverlayView, IUiController, UiManager, View } from '@/interfaces/ui'
import { BenzinUserRequest, CallsUserRequest, Message } from '@/interfaces/userRequest'
import { IVerificationController } from '@/interfaces/verification'
import { IWalletTokenController } from '@/interfaces/walletToken'
import { getDefaultSelectedAccount } from '@/libs/account/account'
import { AccountOp, isSameChainAndSender } from '@/libs/accountOp/accountOp'
import {
  getCallsWithTxnIds,
  getDappIdentifier,
  isIdentifiedByUserOpHash,
  SubmittedAccountOp
} from '@/libs/accountOp/submittedAccountOp'
import { AccountOpStatus } from '@/libs/accountOp/types'
import { HumanizerMeta } from '@/libs/humanizer/interfaces'
import { KeyIterator, MAX_BULK_PRIVATE_KEYS } from '@/libs/keyIterator/keyIterator'
import { getAccountKeysCount, getAccountRemovalKeys } from '@/libs/keys/keys'
import { ComputeSha256 } from '@/libs/phishingList/phishingList'
import { PrivacyPoolsProverFactory } from '@/libs/privacyPools/prover'
import { BindedRelayerCall, relayerCall } from '@/libs/relayerCall/relayerCall'
import { SafeResults, toCallsUserRequest, toSigMessageUserRequests } from '@/libs/safe/safe'
import { isNetworkReady } from '@/libs/selectedAccount/selectedAccount'
import { CowSwapAPI } from '@/services/cowswap/api'
import { LiFiAPI } from '@/services/lifi/api'
import { paymasterFactory } from '@/services/paymaster'
import { SocketV3API } from '@/services/socketv3/api'
import { AmbireIdbDatabase } from '@/services/storage/idbDatabase'
import { SwapProviderParallelExecutor } from '@/services/swapIntegrators/swapProviderParallelExecutor'
import { UniswapAPI } from '@/services/uniswap/api'
import { getIsViewOnly, getSigningKeyAddrs } from '@/utils/accounts'
import { getHdPathFromTemplate } from '@/utils/hdPath'
import { getReceiptBlockNumberByChainId } from '@/utils/nonce'
import { generateUuid } from '@/utils/uuid'
import wait from '@/utils/wait'
import { waitForBlockNumber } from '@/utils/waitForBlockNumber'
import { withTimeout } from '@/utils/with-timeout'

import type { MerkleTreeBuilder } from '@kohaku-eth/privacy-pools'

type AccountsUpdate = {
  accountsToAdd: Account[]
  accountAddressesToRemove: Account['addr'][]
}

export class MainController extends EventEmitter implements IMainController {
  #storageAPI: Storage

  #appVersion: string

  fetch: Fetch

  // Holds the initial load promise, so that one can wait until it completes
  initialLoadPromise?: Promise<void>

  callRelayer: BindedRelayerCall

  isReady: boolean = false

  /**
   * Hardware wallets (usually) need an additional (external signer) controller,
   * that is app-specific (web, mobile) and is used to interact with the device.
   * (example: LedgerController, TrezorController, LatticeController)
   */
  #externalSignerControllers: ExternalSignerControllers = {}

  // sub-controllers

  storage: IStorageController

  signAccountOpPreference: SignAccountOpPreferenceController

  featureFlags: IFeatureFlagsController

  debug: IDebugController

  invite: IInviteController

  keystore: IKeystoreController

  networks: INetworksController

  providers: IProvidersController

  verification: IVerificationController

  accountPicker: IAccountPickerController

  portfolio: IPortfolioController

  dapps: IDappsController

  phishing: IPhishingController

  emailVault?: IEmailVaultController

  signMessage: ISignMessageController

  swapAndBridge: ISwapAndBridgeController

  transactionManager?: ITransactionManagerController

  transfer: ITransferController

  signAccOpInitError: string | null = null

  activity: IActivityController

  transferScanner: ITransfersScannerController

  addressBook: IAddressBookController

  domains: IDomainsController

  erc7730: IErc7730Controller

  contractNames: IContractNamesController

  contractInfo: IContractInfoController

  walletToken: IWalletTokenController

  autoLogin: IAutoLoginController

  accounts: IAccountsController

  selectedAccount: ISelectedAccountController

  privacyPools: IPrivacyPoolsController

  requests: IRequestsController

  banner: IBannerController

  survey: ISurveyController

  appDataSync: IAppDataSyncController

  accountOpsToBeConfirmed: { [key: string]: { [key: string]: AccountOp } } = {}

  lastUpdate: Date = new Date()

  isOffline: boolean = false

  statuses: Statuses<keyof typeof STATUS_WRAPPED_METHODS> = STATUS_WRAPPED_METHODS

  ui: IUiController

  #continuousUpdates: ContinuousUpdatesController | undefined

  #fetchSafeTxnsPromise: Promise<void> | undefined

  /** Stop the listeners to the feature flags changes, see `destroy` */
  #featureFlagChangeUnsubscribes: (() => void)[] = []

  /** See `onAccountOpsFinalized` */
  #accountOpsFinalizedListeners = new Set<(accountOps: SubmittedAccountOp[]) => void>()

  safe: ISafeController

  get continuousUpdates() {
    return this.#continuousUpdates
  }

  constructor({
    eventEmitterRegistry,
    appVersion,
    platform,
    storageAPI,
    fetch,
    relayerUrl,
    velcroUrl,
    liFiApiKey,
    cowSwapApiKey,
    bungeeApiKey,
    uniswapApiKey,
    keystoreSigners,
    externalSignerControllers,
    uiManager,
    privacyPoolsCircuitsBaseUrl,
    privacyPoolsProverFactory,
    privacyPoolsMerkleTreeBuilder,
    idb,
    getBundledPhishingList,
    computeSha256,
    options
  }: {
    eventEmitterRegistry?: IEventEmitterRegistryController
    appVersion: string
    platform: Platform
    storageAPI: Storage
    fetch: Fetch
    relayerUrl: string
    velcroUrl: string
    liFiApiKey: string
    cowSwapApiKey: string
    bungeeApiKey: string
    uniswapApiKey: string
    keystoreSigners: Partial<{ [key in Key['type']]: KeystoreSignerType }>
    externalSignerControllers: ExternalSignerControllers
    uiManager: UiManager
    /** Base URL of the Privacy Pools circuit artifacts, a build asset only the platform knows. */
    privacyPoolsCircuitsBaseUrl: string
    /** Where to generate Privacy Pools proofs if not here - see `PrivacyPoolsController`. */
    privacyPoolsProverFactory?: PrivacyPoolsProverFactory
    /** Where to build Privacy Pools' large Merkle trees if not here - see `PrivacyPoolsController`. */
    privacyPoolsMerkleTreeBuilder?: MerkleTreeBuilder
    idb?: AmbireIdbDatabase
    /** Reads the phishing list file the app ships with, a build asset only the platform knows. */
    getBundledPhishingList: () => Promise<Uint8Array>
    /** A native SHA-256 for the phishing list lookups, where the JS one is slow - see `PhishingController`. */
    computeSha256?: ComputeSha256
    /** Overrides `DEFAULT_MAIN_CONTROLLER_OPTIONS` */
    options?: Partial<MainControllerOptions>
  }) {
    super(eventEmitterRegistry)
    const mainOptions: MainControllerOptions = { ...DEFAULT_MAIN_CONTROLLER_OPTIONS, ...options }
    this.#storageAPI = storageAPI
    this.#appVersion = appVersion
    this.fetch = fetch
    this.storage = new StorageController(this.#storageAPI, eventEmitterRegistry)
    // Constructed early so debug-log toggles are hydrated before other controllers start logging
    this.debug = new DebugController(this.storage, eventEmitterRegistry)
    this.signAccountOpPreference = new SignAccountOpPreferenceController({
      eventEmitterRegistry,
      storage: this.storage
    })
    this.featureFlags = new FeatureFlagsController(this.storage, eventEmitterRegistry)
    this.ui = new UiController({ eventEmitterRegistry, uiManager })
    this.invite = new InviteController({
      eventEmitterRegistry,
      relayerUrl,
      fetch,
      storage: this.storage
    })
    this.keystore = new KeystoreController(
      platform,
      this.storage,
      keystoreSigners,
      this.ui,
      eventEmitterRegistry
    )
    this.#externalSignerControllers = externalSignerControllers
    this.networks = new NetworksController({
      eventEmitterRegistry,
      defaultNetworksMode: mainOptions.testnetMode ? 'testnet' : 'mainnet',
      storage: this.storage,
      fetch,
      relayerUrl,
      useTempProvider: async (props, callback) => {
        await this.providers.useTempProvider(props, callback)
      },
      onAddOrUpdateNetworks: async (networks: Network[]) => {
        networks.forEach((n) => n.disabled && this.removeNetworkData(n.chainId))
        // Creates or updates the providers of the enabled networks and removes those of the
        // disabled ones, so that nothing calls the RPC of a network the user turned off
        await Promise.all(networks.map((n) => this.providers.syncProvider(n)))
        this.verification?.updateNetworks(networks)
        await this.reloadSelectedAccount({ chainIds: networks.map((n) => n.chainId) })
      },
      onReady: async () => {
        await this.providers.init({ networks: this.networks.allNetworks })
      },
      // Not during onboarding, see `#startDownloadsHeldDuringOnboarding`. The accounts load waits
      // for the networks one, so this is asked only once that is done.
      isRelayerSyncAllowed: async () => {
        await this.accounts.initialLoadPromise
        return !!this.accounts.accounts.length
      },
      featureFlags: this.featureFlags
    })

    // The only source of token prices, shared so that every feature reads one cache
    const tokenPrices = new TokenPricesController({
      fetch: this.fetch,
      isTokenPricesEnabled: () => this.featureFlags.isFeatureEnabled('tokenPrices'),
      // Read lazily, as the providers controller is created right after (and depends on this one).
      // A provider that isn't set up yet (e.g. right after startup) is waited for.
      getProvider: async (chainId) => {
        const chainKey = chainId.toString()
        if (!this.providers.providers[chainKey]) {
          const network = this.networks.allNetworks.find((n) => n.chainId === chainId)
          if (network) await this.providers.syncProvider(network)
        }

        return this.providers.providers[chainKey]
      }
    })
    // Switching the price source empties the price cache (see TokenPricesController), so the
    // portfolio is updated right away to show what the setting changed, instead of keeping the
    // other source's prices until the next scheduled update
    const unsubscribeTokenPricesChange = onFeatureFlagChange(
      this.featureFlags,
      'tokenPrices',
      () => {
        this.updateSelectedAccountPortfolio().catch((error) =>
          this.emitError({
            level: 'silent',
            message: 'Failed to update the portfolio after the token prices setting changed',
            error
          })
        )
      }
    )
    // Opting back in to the Safe API syncs the Safes right away, instead of on the next
    // time a view is opened or focused. Opting out is handled by the SafeController
    const unsubscribeSafeApiChange = onFeatureFlagChange(
      this.featureFlags,
      'safeApi',
      (isEnabled) => {
        if (!isEnabled) return
        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        this.#fetchAllSafesPending()
      }
    )
    // Turning auto discovery off must hide the DeFi positions found through the API, and turning
    // it on must bring them back. Every account is marked as outdated, as its data would otherwise
    // look fresh and its next update could be skipped (e.g. after switching to it), and the
    // selected account is updated right away instead of on the next scheduled update.
    // `defiMaxDataAgeMs: 0` is still needed for the selected account: an update that was already
    // running when the setting changed finishes first and saves its data as fresh again, so the
    // API call of this update could otherwise be skipped
    const unsubscribeAutoDiscoveryChange = onFeatureFlagChange(
      this.featureFlags,
      'tokenAndDefiAutoDiscovery',
      () => {
        this.portfolio.markAllAccountsAsOutdated()
        this.updateSelectedAccountPortfolio({ defiMaxDataAgeMs: 0 }).catch((error) =>
          this.emitError({
            level: 'silent',
            message: 'Failed to update the portfolio after the auto discovery setting changed',
            error
          })
        )
      }
    )
    this.#featureFlagChangeUnsubscribes = [
      unsubscribeTokenPricesChange,
      unsubscribeSafeApiChange,
      unsubscribeAutoDiscoveryChange
    ]
    this.providers = new ProvidersController({
      eventEmitterRegistry,
      storage: this.storage,
      getNetworks: () => this.networks.allNetworks,
      sendUiMessage: this.ui.message.sendUiMessage,
      tokenPrices
    })
    this.verification = new VerificationController({
      eventEmitterRegistry,
      networks: this.networks
    })
    this.accounts = new AccountsController(
      this.storage,
      this.providers,
      this.networks,
      this.keystore,
      async (accounts) => {
        // Every account of the wallet is among the added ones, so it had none before (or the user
        // added all of them again, which is harmless, as each download skips what is fresh)
        const addedAddrs = new Set(accounts.map(({ addr }) => addr))
        const isFirstAdd = this.accounts.accounts.every(({ addr }) => addedAddrs.has(addr))
        if (isFirstAdd) this.#startDownloadsHeldDuringOnboarding()
        const defaultSelectedAccount = getDefaultSelectedAccount(accounts)
        if (defaultSelectedAccount) {
          await this.#selectAccount(defaultSelectedAccount.addr)
        }
      },
      this.providers.updateProviderIsWorking.bind(this.providers),
      this.#updateIsOffline.bind(this),
      relayerUrl,
      this.fetch,
      eventEmitterRegistry,
      this.featureFlags,
      this.ui.message.sendUiMessage
    )
    this.autoLogin = new AutoLoginController(
      this.storage,
      this.keystore,
      this.providers,
      this.networks,
      this.accounts,
      this.#externalSignerControllers,
      this.invite,
      eventEmitterRegistry
    )
    this.safe = new SafeController({
      eventEmitterRegistry,
      networks: this.networks,
      providers: this.providers,
      storage: this.storage,
      accounts: this.accounts,
      keystore: this.keystore,
      featureFlags: this.featureFlags
    })

    this.survey = new SurveyController({
      fetch: this.fetch,
      relayerUrl,
      storage: this.storage,
      ui: this.ui,
      eventEmitterRegistry,
      dismissBanner: (bannerId: Banner['id']) => {
        this.banner.dismissBanner(bannerId)
      }
    })

    this.banner = new BannerController(
      this.storage,
      (): AccountData => {
        const currentSelectedAcc = this.selectedAccount.account
        if (!currentSelectedAcc) return { status: 'no-selected-account' }
        let totalUsdBalance = this.selectedAccount.portfolio.totalBalance
        // Not getAccountOpsForAccount().length — that returns the in-memory cache, which
        // on the IndexedDB backend holds only the bounded startup window, so a heavy
        // account would report ~20 per chain and match the wrong minTxnsTotal bucket.
        const numberOfTransactions = this.activity.getTotalOpsCountForAccount(
          currentSelectedAcc.addr
        )
        const hasKeys =
          getAccountKeysCount({
            accountAddr: currentSelectedAcc.addr,
            keys: this.keystore.keys,
            accounts: this.accounts.accounts,
            accountStates: this.accounts.accountStates
          }) > 0
        return {
          status: 'has-selected-account',
          numberOfTransactions,
          totalUsdBalance,
          hasKeys,
          address: currentSelectedAcc.addr,
          isBalanceReady: this.selectedAccount.portfolio.isAllReady
        }
      },
      this.survey,
      this.#appVersion,
      this.featureFlags,
      eventEmitterRegistry
    )
    this.selectedAccount = new SelectedAccountController({
      eventEmitterRegistry,
      storage: this.storage,
      accounts: this.accounts,
      autoLogin: this.autoLogin,
      banner: this.banner,
      ui: this.ui
    })

    this.privacyPools = new PrivacyPoolsController({
      eventEmitterRegistry,
      keystore: this.keystore,
      featureFlags: this.featureFlags,
      networks: this.networks,
      providers: this.providers,
      selectedAccount: this.selectedAccount,
      storage: this.storage,
      ui: this.ui,
      fetch: this.fetch,
      circuitsBaseUrl: privacyPoolsCircuitsBaseUrl,
      proverFactory: privacyPoolsProverFactory,
      merkleTreeBuilder: privacyPoolsMerkleTreeBuilder,
      onAccountsRemoved: (seedIds) => this.#onPrivacyPoolsAccountsRemoved(seedIds),
      getPendingAccountOps: () => this.getPendingAccountOps(),
      tokenPrices
    })

    this.portfolio = new PortfolioController(
      this.storage,
      this.fetch,
      this.providers,
      this.networks,
      this.accounts,
      this.keystore,
      relayerUrl,
      velcroUrl,
      this.banner,
      this.featureFlags,
      this.ui,
      tokenPrices,
      eventEmitterRegistry,
      this.verification,
      platform
    )
    if (mainOptions.withEmailVaultController) {
      this.emailVault = new EmailVaultController(
        this.storage,
        this.fetch,
        relayerUrl,
        this.keystore,
        undefined,
        eventEmitterRegistry,
        this.featureFlags
      )
    }
    this.accountPicker = new AccountPickerController({
      eventEmitterRegistry,
      accounts: this.accounts,
      keystore: this.keystore,
      networks: this.networks,
      providers: this.providers,
      externalSignerControllers: this.#externalSignerControllers,
      relayerUrl,
      fetch: this.fetch,
      featureFlags: this.featureFlags,
      sendUiMessage: this.ui.message.sendUiMessage,
      /**
       * callback that gets triggered as a finalization step of adding new
       * accounts via the AccountPickerController - for every flow, including the
       * ones without a key iterator (view-only, Safe, account JSON).
       */
      onAddPreparedAccounts: this.#onAccountPickerSuccess.bind(this),
      onPreparePrivacyPoolsAccount: this.#preparePrivacyPoolsAccount.bind(this)
    })
    this.addressBook = new AddressBookController(
      this.storage,
      this.accounts,
      this.selectedAccount,
      eventEmitterRegistry
    )
    this.phishing = new PhishingController({
      eventEmitterRegistry,
      fetch: this.fetch,
      storage: this.storage,
      accounts: this.accounts,
      ui: this.ui,
      featureFlags: this.featureFlags,
      getBundledPhishingList,
      computeSha256
    })
    this.dapps = new DappsController({
      eventEmitterRegistry,
      appVersion: this.#appVersion,
      fetch: this.fetch,
      storage: this.storage,
      networks: this.networks,
      phishing: this.phishing,
      providers: this.providers,
      ui: this.ui,
      selectedAccount: this.selectedAccount,
      featureFlags: this.featureFlags
    })
    this.callRelayer = relayerCall.bind({ url: relayerUrl, fetch: this.fetch })
    this.erc7730 = new Erc7730Controller({
      providers: this.providers,
      ui: this.ui,
      eventEmitterRegistry
    })
    this.contractInfo = new ContractInfoController({
      eventEmitterRegistry,
      fetch: this.fetch,
      storage: this.storage,
      featureFlags: this.featureFlags,
      ui: this.ui
    })
    this.signMessage = new SignMessageController(
      this.keystore,
      this.providers,
      this.networks,
      this.accounts,
      this.#externalSignerControllers,
      this.invite,
      eventEmitterRegistry,
      this.dapps,
      this.erc7730,
      platform,
      this.safe,
      this.phishing
    )

    this.activity = new ActivityController(
      this.storage,
      this.fetch,
      this.callRelayer,
      this.accounts,
      this.selectedAccount,
      this.providers,
      this.networks,
      this.portfolio,
      this.safe,
      this.featureFlags,
      async (network: Network) => {
        await this.setContractsDeployedToTrueIfDeployed(network)
      },
      eventEmitterRegistry,
      idb
    )
    this.walletToken = new WalletTokenController({
      eventEmitterRegistry,
      storage: this.storage,
      featureFlags: this.featureFlags,
      providers: this.providers,
      callRelayer: this.callRelayer,
      activity: this.activity
    })
    this.transferScanner = new TransfersScannerController({
      activity: this.activity,
      networks: this.networks,
      portfolio: this.portfolio,
      providers: this.providers,
      eventEmitterRegistry
    })
    const LiFiProvider = new LiFiAPI({
      fetch,
      apiKey: liFiApiKey,
      featureFlags: this.featureFlags
    })
    const SocketProvider = new SocketV3API({ fetch, apiKey: bungeeApiKey })
    const UniswapProvider = new UniswapAPI({ fetch, apiKey: uniswapApiKey })
    const CowSwapProvider = new CowSwapAPI({ fetch, apiKey: cowSwapApiKey })
    this.swapAndBridge = new SwapAndBridgeController({
      eventEmitterRegistry,
      callRelayer: this.callRelayer,
      fetch,
      accounts: this.accounts,
      keystore: this.keystore,
      portfolio: this.portfolio,
      externalSignerControllers: this.#externalSignerControllers,
      providers: this.providers,
      selectedAccount: this.selectedAccount,
      networks: this.networks,
      activity: this.activity,
      storage: this.storage,
      signAccountOpPreference: this.signAccountOpPreference,
      featureFlags: this.featureFlags,
      platform,
      phishing: this.phishing,
      dapps: this.dapps,
      erc7730: this.erc7730,
      contractInfo: this.contractInfo,
      privacyPools: this.privacyPools,
      swapProvider: new SwapProviderParallelExecutor(
        [LiFiProvider, SocketProvider, UniswapProvider, CowSwapProvider],
        () => this.networks.networks.map((network) => ({ chainId: Number(network.chainId) })),
        () => this.swapAndBridge?.getDisabledSwapProviderIds() ?? []
      ),
      relayerUrl,
      portfolioUpdate: (chainsToUpdate: Network['chainId'][]) => {
        if (chainsToUpdate.length) {
          const networks = chainsToUpdate
            ? this.networks.networks.filter((n) => chainsToUpdate.includes(n.chainId))
            : undefined

          this.updateSelectedAccountPortfolio({ networks })
        }
      },
      isCurrentSignAccountOpThrowingAnEstimationError: (
        fromChainId: number | null,
        toChainId: number | null
      ) => {
        const signAccountOp =
          this.requests.currentUserRequest?.kind === 'calls'
            ? this.requests.currentUserRequest.signAccountOp
            : undefined
        return (
          signAccountOp &&
          fromChainId &&
          toChainId &&
          signAccountOp.estimation.status === EstimationStatus.Error &&
          signAccountOp.accountOp.chainId === BigInt(fromChainId) &&
          fromChainId === toChainId
        )
      },
      getUserRequests: () => this.requests.userRequests || [],
      onBroadcastSuccess: this.commonHandlerForBroadcastSuccess.bind(this),
      onBroadcastFailed: this.#handleBroadcastFailed.bind(this),
      ui: this.ui
    })
    this.domains = new DomainsController({
      eventEmitterRegistry,
      providers: this.providers.providers,
      verification: this.verification,
      defaultNetworksMode: this.networks.defaultNetworksMode,
      storage: this.storage,
      featureFlags: this.featureFlags,
      getNetwork: (chainId: bigint) => this.networks.allNetworks.find((n) => n.chainId === chainId)
    })
    this.appDataSync = new AppDataSyncController({
      eventEmitterRegistry,
      keystore: this.keystore,
      accounts: this.accounts,
      accountPicker: this.accountPicker,
      networks: this.networks,
      addressBook: this.addressBook,
      featureFlags: this.featureFlags,
      swapAndBridge: this.swapAndBridge,
      domains: this.domains,
      ui: this.ui
    })
    this.transfer = new TransferController(
      this.callRelayer,
      this.storage,
      this.signAccountOpPreference,
      this.featureFlags,
      humanizerInfo as HumanizerMeta,
      this.selectedAccount,
      this.networks,
      this.addressBook,
      this.accounts,
      this.keystore,
      this.portfolio,
      this.activity,
      this.#externalSignerControllers,
      this.providers,
      this.phishing,
      this.dapps,
      relayerUrl,
      this.commonHandlerForBroadcastSuccess.bind(this),
      this.ui,
      this.erc7730,
      this.contractInfo,
      platform,
      // DomainsController is created after this one, so it is read only when needed
      () => this.domains.domains,
      this.privacyPools,
      eventEmitterRegistry
    )

    this.contractNames = new ContractNamesController({
      eventEmitterRegistry,
      fetch: this.fetch,
      featureFlags: this.featureFlags
    })

    if (mainOptions.withTransactionManagerController) {
      // TODO: [WIP] - The manager should be initialized with transfer and swap and bridge controller dependencies.
      this.transactionManager = new TransactionManagerController({
        eventEmitterRegistry,
        accounts: this.accounts,
        keystore: this.keystore,
        portfolio: this.portfolio,
        externalSignerControllers: this.#externalSignerControllers,
        providers: this.providers,
        selectedAccount: this.selectedAccount,
        networks: this.networks,
        activity: this.activity,
        invite: this.invite,
        // TODO<Bobby>: will need help configuring this once the plan forward is clear
        serviceProviderAPI: LiFiProvider,
        storage: this.storage,
        portfolioUpdate: this.updateSelectedAccountPortfolio.bind(this)
      })
    }

    this.requests = new RequestsController({
      eventEmitterRegistry,
      relayerUrl,
      callRelayer: this.callRelayer,
      portfolio: this.portfolio,
      externalSignerControllers: this.#externalSignerControllers,
      activity: this.activity,
      phishing: this.phishing,
      dapps: this.dapps,
      erc7730: this.erc7730,
      contractInfo: this.contractInfo,
      accounts: this.accounts,
      networks: this.networks,
      providers: this.providers,
      storage: this.storage,
      featureFlags: this.featureFlags,
      platform,
      signAccountOpPreference: this.signAccountOpPreference,
      selectedAccount: this.selectedAccount,
      keystore: this.keystore,
      transfer: this.transfer,
      swapAndBridge: this.swapAndBridge,
      ui: this.ui,
      safe: this.safe,
      transactionManager: this.transactionManager,
      autoLogin: this.autoLogin,
      getDapp: async (id) => {
        await this.dapps.initialLoadPromise
        return this.dapps.getDapp(id)
      },
      updateSelectedAccountPortfolio: async (networks) => {
        await this.updateSelectedAccountPortfolio({ networks })
      },
      addTokensToBeLearned: this.portfolio.addTokensToBeLearned.bind(this.portfolio),
      onSetCurrentUserRequest: (currentRequest) => {
        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        this.dapps.setDappToConnectIfNeeded(currentRequest)
      },
      onBroadcastSuccess: async (props) => {
        const { submittedAccountOp, fromRequestId } = props
        this.portfolio.markSimulationAsBroadcasted(
          submittedAccountOp.accountAddr,
          submittedAccountOp.chainId
        )
        await this.commonHandlerForBroadcastSuccess(props)
        // resolve dapp requests, open benzin and etc only if the main sign accountOp
        await this.resolveAccountOpRequest(submittedAccountOp, fromRequestId)
        this.transactionManager?.formState.resetForm() // TODO: the form should be reset in a success state in FE
      },
      onBroadcastFailed: this.#handleBroadcastFailed.bind(this),
      privacyPools: this.privacyPools
    })

    this.initialLoadPromise = this.#load().finally(() => {
      this.initialLoadPromise = undefined
    })

    if (mainOptions.withContinuousUpdatesController) {
      this.#continuousUpdates = new ContinuousUpdatesController({
        eventEmitterRegistry,
        // Pass a read-only proxy of the main instance to ContinuousUpdatesController.
        // This gives it full access to read main’s state and call its methods,
        // but prevents any direct modification to the main state.
        main: new Proxy(this, {
          get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver)
            if (typeof value === 'function') {
              return value.bind(target) // bind original instance to preserve `this`
            }
            return value
          },
          set() {
            throw new Error('Read-only')
          }
        })
      })
    }
    paymasterFactory.init(relayerUrl, fetch, (e: ErrorRef) => {
      if (this.requests.currentUserRequest?.kind !== 'calls') return
      this.emitError(e)
    })

    this.keystore.onUpdate(() => {
      if (this.keystore.statuses.unlockWithSecret === 'SUCCESS') {
        // Don't call syncViewRoutes here, because the status is set after
        // operations different than unlock too (change password, export key etc.)
        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        this.storage.associateAccountKeysWithLegacySavedSeedMigration(
          () =>
            new AccountPickerController({
              eventEmitterRegistry,
              accounts: this.accounts,
              keystore: this.keystore,
              networks: this.networks,
              providers: this.providers,
              externalSignerControllers: this.#externalSignerControllers,
              relayerUrl,
              fetch: this.fetch,
              featureFlags: this.featureFlags,
              sendUiMessage: this.ui.message.sendUiMessage,
              onAddPreparedAccounts: async () => {},
              onPreparePrivacyPoolsAccount: async () => {
                throw new Error('main: the legacy seed migration adds no Privacy Pools account')
              }
            }),
          this.keystore,
          async () => {
            await this.keystore.updateKeystoreKeys()
          }
        )
        // A view added or focused while the wallet was locked fetched nothing for the other
        // Safes. The other operations that set this status are cheap here, as recently
        // fetched Safes are skipped.
        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        this.#fetchAllSafesPending()
      }
    })

    this.ui.uiEvent.on('addView', async (view: View) => {
      if (this.keystore.isUnlocked) {
        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        this.#fetchAllSafesPending()
      }
      if (isExtensionOverlayView(view)) {
        await this.onPopupOpen(view.id)
        return
      }
      this.#refreshSelectedAccountOnOpen()
    })

    this.ui.uiEvent.on('viewFocus', (view: View) => {
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      this.#fetchAllSafesPending()
      // The mobile view is added once, so a return to the app refreshes here instead. The
      // extension refreshes when a popup is added, as its views get focus far more often
      if (view.type === 'mobile') this.#refreshSelectedAccountOnOpen()
    })
  }

  /**
   * - Updates the selected account's account state, portfolio and defi positions
   * - Calls batchReverseLookup for all accounts
   * - Marks the view as ready
   *
   * It's not a problem to call it many times consecutively as all methods have internal
   * caching mechanisms to prevent unnecessary calls.
   */
  async onPopupOpen(viewId: string) {
    this.#refreshSelectedAccountOnOpen()

    this.ui.updateView(viewId, { isReady: true })
  }

  /**
   * Refreshes what the user sees first when the wallet opens or an account is selected: the
   * selected account's account state, portfolio and defi positions, and the account names. Only
   * data older than ACCOUNT_DATA_REFRESH_AGE is fetched, so it's cheap to repeat. Runs also while
   * the wallet is locked, as the user opened it.
   */
  #refreshSelectedAccountOnOpen() {
    const selectedAccountAddr = this.selectedAccount.account?.addr

    if (selectedAccountAddr) {
      // Passively bulk-resolving ENS for all accounts links them together, so we
      // only do it when the user turns on `domainsLookupAllAccounts`. Otherwise accounts are
      // refreshed on interaction (see DomainsController).
      if (this.featureFlags.isFeatureEnabled('domainsLookupAllAccounts')) {
        this.domains.batchReverseLookup(
          this.accounts.accounts.map((a) => a.addr),
          this.selectedAccount.account ? [this.selectedAccount.account.addr] : []
        )
      } else {
        this.domains.reverseLookup(selectedAccountAddr, true, {
          privacyUpdateMode: 'whenStale',
          updateExpiry: true
        })
      }
      const THIRTY_MINUTES = 1000 * 60 * 30

      this.updateSelectedAccountPortfolio({
        maxDataAgeMs: ACCOUNT_DATA_REFRESH_AGE,
        maxDataAgeMsUnused: ACCOUNT_DATA_DISPLAY_MAX_AGE,
        defiMaxDataAgeMs: THIRTY_MINUTES
      })

      this.accounts.updateAccountState(selectedAccountAddr, 'latest', [], {
        maxDataAgeMs: ACCOUNT_DATA_REFRESH_AGE
      })
    }
  }

  /**
   * Nothing is downloaded during onboarding, as its privacy setup may turn the downloads off (e.g.
   * by picking max privacy). Each controller holds its downloads back until the user has an
   * account, and this starts them once the first one is added. Each skips what is still fresh.
   */
  #startDownloadsHeldDuringOnboarding() {
    // Does nothing before the app asks for the updates of the scam list (on mobile, on the
    // dashboard), as that downloads them
    this.phishing
      .continuouslyUpdatePhishing()
      .catch((error) =>
        this.emitError({ level: 'silent', message: 'Failed to update the scam list.', error })
      )
    this.portfolio
      .downloadListsIfNeeded()
      .catch((error) =>
        this.emitError({ level: 'silent', message: 'Failed to update the token lists.', error })
      )
    this.networks.synchronizeNetworks().catch((error) =>
      this.emitError({
        level: 'silent',
        message: 'Failed to refresh the networks configuration from the Relayer.',
        error
      })
    )
    this.swapAndBridge.fetchSupportedChainsIfNeeded(true).catch((error) =>
      this.emitError({
        level: 'silent',
        message: 'Failed to fetch the chains Swap & Bridge supports.',
        error
      })
    )
  }

  async #load(): Promise<void> {
    this.isReady = false
    // #load is called in the constructor which is synchronous
    // we await (1 ms/next tick) for the constructor to extend the EventEmitter class
    // and then we call it's methods
    await wait(1)
    this.emitUpdate()
    await this.networks.initialLoadPromise
    await this.providers.initialLoadPromise
    await this.accounts.initialLoadPromise
    await this.portfolio.initialLoadPromise
    await this.keystore.initialLoadPromise
    await this.contractInfo.initialLoadPromise
    await this.addressBook.initialLoadPromise

    this.selectedAccount.initControllers({
      portfolio: this.portfolio,
      networks: this.networks,
      providers: this.providers,
      domains: this.domains,
      swapAndBridge: this.swapAndBridge
    })

    await this.selectedAccount.initialLoadPromise
    await this.domains.init(this.addressBook.contacts)

    this.updateSelectedAccountPortfolio()
    // Only passively bulk-resolve ENS for all accounts when the user turns on
    // `domainsLookupAllAccounts` (see onPopupOpen and DomainsController for the default behaviour).
    if (this.featureFlags.isFeatureEnabled('domainsLookupAllAccounts')) {
      this.domains.batchReverseLookup(
        this.accounts.accounts.map((a) => a.addr),
        this.selectedAccount.account ? [this.selectedAccount.account.addr] : []
      )
    } else if (this.selectedAccount.account?.addr) {
      this.domains.reverseLookup(this.selectedAccount.account.addr, true, {
        privacyUpdateMode: 'whenStale',
        updateExpiry: true
      })
    }

    await this.survey.initialLoadPromise

    await this.privacyPools.initialLoadPromise
    // The restored Privacy Pools account may be gone, removed with its recovery phrase mid-load
    const { privacyPoolsAccountId } = this.selectedAccount
    if (privacyPoolsAccountId && !this.#hasPrivacyPoolsAccount(privacyPoolsAccountId)) {
      await this.#selectFallbackAccount()
    }

    this.isReady = true
    this.emitUpdate()
  }

  lock() {
    this.keystore.lock()
    // A prepared flow holds its keys (and a sync's recovery phrases) unencrypted until added,
    // so it ends with the lock. After unlocking, the personalize step has nothing to add.
    this.accountPicker.reset().catch((error) => {
      this.emitError({
        level: 'silent',
        message: 'Failed to reset the account picker on lock',
        error
      })
    })
    void this.ui.syncViewRoutes()
    this.emailVault?.cleanMagicAndSessionKeys()
    this.selectedAccount.setDashboardNetworkFilter(null)
  }

  async selectAccount(toAccountAddr: string) {
    await this.initialLoadPromise

    await this.withStatus('selectAccount', async () => this.#selectAccount(toAccountAddr), true)
  }

  async #selectAccount(toAccountAddr: string) {
    const accountToSelect = this.accounts.accounts.find((acc) => acc.addr === toAccountAddr)
    if (!accountToSelect) {
      console.error(`Account with address ${toAccountAddr} does not exist`)
      return
    }

    this.isOffline = false
    // A connect request isn't tied to an account - it connects whichever one is selected when
    // approved - so it stays open and the user can pick the account to connect with.
    await this.#leaveSelectedAccount({ keepsDappConnectRequest: true })
    await this.selectedAccount.select({ account: accountToSelect })
    this.#continuousUpdates?.onAccountSwitch()
    this.swapAndBridge.updateActiveRoutesInterval.restart({ runImmediately: true })
    this.swapAndBridge.reset()
    this.transfer.reset({ destroyAccountOp: true })

    // Don't await these as they're not critical for the account selection
    // and if the user decides to quickly change to another account withStatus
    // will block the UI until these are resolved.
    this.#refreshSelectedAccountOnOpen()
    this.fetchSafeTxns([], true).catch((e) => e) // we catch the error inside

    await this.#forceEmitSelectedAccountUpdates(toAccountAddr)
  }

  /** Pushes the selected account's getters to the UI. `accountAddr` is null for a Privacy Pools one. */
  async #forceEmitSelectedAccountUpdates(accountAddr: string | null) {
    const accountScopedUpdates = accountAddr
      ? [
          this.activity.onSelectedAccountChange(accountAddr),
          this.dapps.onSelectedAccountChange(accountAddr)
        ]
      : [this.activity.forceEmitUpdate()]

    // forceEmitUpdate to update the getters in the FE state of the ctrls
    await Promise.all([
      ...accountScopedUpdates,
      this.requests.forceEmitUpdate(),
      this.addressBook.forceEmitUpdate(),
      this.swapAndBridge.forceEmitUpdate(),
      this.forceEmitUpdate()
    ])
  }

  /** Cleans up after the selected account, before another one of either kind is selected. */
  async #leaveSelectedAccount({ keepsDappConnectRequest = false } = {}) {
    // call closeRequestWindow while still on the currently selected account to allow proper
    // state cleanup of the controllers like requestsCtrl, signAccountOpCtrl, signMessageCtrl...
    const currentRequestKind = this.requests.currentUserRequest?.kind
    const keepsCurrentRequest =
      currentRequestKind === 'switchAccount' ||
      (keepsDappConnectRequest && currentRequestKind === 'dappConnect')
    if (!keepsCurrentRequest) {
      // Switching accounts is the user acting on the wallet, not refusing the apps that
      // happened to be waiting, so it must not count towards the spam detection.
      await this.requests.closeRequestWindow({ isUserInitiated: false })
    }
    const swapAndBridgeSigningRequest = this.requests.visibleUserRequests.find(
      ({ kind }) => kind === 'swapAndBridge'
    )
    if (swapAndBridgeSigningRequest) {
      await this.requests.removeUserRequests([swapAndBridgeSigningRequest.id])
    }
  }

  #hasPrivacyPoolsAccount(seedId: string) {
    return this.privacyPools.accounts.some((account) => account.seedId === seedId)
  }

  /**
   * Prepares the Privacy Pools account a flow set up on the picker, for the personalize step:
   * checks its stored recovery phrase can have one, or generates a new phrase as the temp seed -
   * flagged as not backed up, so the UI asks for a backup: the only way to recover the funds.
   * Nothing is written until the user proceeds (`addPreparedPrivacyPoolsAccount`).
   */
  async #preparePrivacyPoolsAccount({
    seedId,
    extraEntropy,
    signal
  }: Parameters<PreparePrivacyPoolsAccount>[0]): ReturnType<PreparePrivacyPoolsAccount> {
    await this.privacyPools.initialLoadPromise
    const label = this.privacyPools.defaultAccountLabel

    if (seedId) {
      await this.privacyPools.assertCanAddAccount(seedId)
      return { isNewSeed: false, seedId, label }
    }

    // Left meanwhile - a phrase generated now could replace the temp seed of a flow started since
    if (signal.aborted) return null
    await this.keystore.generateTempSeed({ extraEntropy })
    return { isNewSeed: true, label }
  }

  /**
   * Adds the Privacy Pools account the personalize step shows, named `label`, and selects it -
   * storing its new recovery phrase first, if it has one, or the account's key, if its phrase
   * doesn't save its passphrase. Replies to `requestId` once done.
   */
  async addPreparedPrivacyPoolsAccount(label: string, requestId?: string) {
    let isAdded = false
    // Wrapped as a whole, so a refused account is shown to the user
    await this.withStatus(
      'selectAccount',
      async () => {
        await this.initialLoadPromise

        const toAdd = this.accountPicker.privacyPoolsAccountToAdd
        if (!toAdd)
          throw new EmittableError({
            message: 'There is no account to add. Please go back and try again.',
            level: 'major',
            error: new Error('main: no prepared Privacy Pools account to add')
          })

        // The temp seed is gone once the keystore locks
        const seedId = toAdd.isNewSeed ? await this.keystore.persistTempSeed() : toAdd.seedId
        if (!seedId)
          throw new EmittableError({
            message:
              'The new recovery phrase is no longer available. Please go back and try again.',
            level: 'major',
            error: new Error('main: the temp seed of the Privacy Pools account to add is gone')
          })
        if (toAdd.isNewSeed) this.accountPicker.onPrivacyPoolsAccountSeedStored(seedId)

        // Checked by the picker already, so a mismatch means the phrase changed meanwhile
        const seedPassphrase = this.accountPicker.getPrivacyPoolsSeedPassphrase()
        if (
          seedPassphrase &&
          !(await this.keystore.storePrivacyKey(seedId, 'privacyPools', seedPassphrase))
        )
          throw new EmittableError({
            message:
              'The passphrase no longer matches the recovery phrase. Please go back and try again.',
            level: 'major',
            error: new Error('main: the passphrase of the Privacy Pools account to add is wrong')
          })

        try {
          await this.privacyPools.addAccount(seedId, label.trim() || toAdd.label)
        } catch (error) {
          // Drops the key stored above, unless an account already uses it (a double submit)
          if (!this.#hasPrivacyPoolsAccount(seedId))
            await this.keystore.removePrivacyKey(seedId, 'privacyPools')
          throw error
        }
        await this.accountPicker.reset()
        await this.#selectPrivacyPoolsAccount(seedId)
        isAdded = true
      },
      true
    )

    this.#replyToRequest(requestId, isAdded ? undefined : 'Adding the account failed')
  }

  async selectPrivacyPoolsAccount(seedId: string) {
    await this.initialLoadPromise

    await this.withStatus(
      'selectAccount',
      async () => this.#selectPrivacyPoolsAccount(seedId),
      true
    )
  }

  /**
   * Selects a Privacy Pools account, leaving no regular account selected. Apps are not told: what
   * they should see then is undecided, so they keep their account.
   */
  async #selectPrivacyPoolsAccount(seedId: string) {
    if (!this.#hasPrivacyPoolsAccount(seedId)) {
      this.emitError({
        level: 'major',
        message: 'The account you selected could not be found. Please select another account.',
        error: new Error('main: the Privacy Pools account to select does not exist')
      })
      return
    }

    await this.#leaveSelectedAccount()
    await this.selectedAccount.select({ privacyPoolsSeedId: seedId })
    this.swapAndBridge.reset()
    this.transfer.reset({ destroyAccountOp: true })

    await this.#forceEmitSelectedAccountUpdates(null)
  }

  /**
   * Takes back a deposit of the selected Privacy Pools account that is still being verified:
   * publicly and in full, to the account that made it. Only that account can, so it is selected
   * and the call is added to its requests for the user to sign. If that call is already waiting
   * to be signed, its request is opened instead.
   */
  async privacyPoolsRagequit({ chainId, label }: { chainId: string; label: bigint }) {
    await this.initialLoadPromise

    await this.withStatus(
      'privacyPoolsRagequit',
      async () => {
        // Checked before proving, as a second call for the same deposit would make the whole
        // transaction fail
        const depositorAddr = this.privacyPools.getRagequitDepositorAddr({ chainId, label })
        const waitingRequest =
          depositorAddr &&
          this.requests.findPrivacyPoolsRagequitRequest({
            accountAddr: depositorAddr,
            chainId: BigInt(chainId),
            label
          })
        if (waitingRequest) {
          const { accountAddr: waitingAccountAddr } = waitingRequest.meta
          if (this.selectedAccount.account?.addr !== waitingAccountAddr)
            await this.#selectAccount(waitingAccountAddr)

          await this.requests.setCurrentUserRequestById(waitingRequest.id)
          return
        }

        const { accountAddr, calls } = await this.privacyPools.buildRagequitCalls({
          chainId,
          label
        })
        const depositor = this.accounts.accounts.find(
          ({ addr }) => addr.toLowerCase() === accountAddr.toLowerCase()
        )
        if (!depositor) throw privacyPoolsErrors.ragequitDepositorNotInWallet()
        const depositorKeyAddrs = getSigningKeyAddrs(
          depositor,
          this.accounts.accountStates[depositor.addr]
        )
        if (getIsViewOnly(this.keystore.keys, depositorKeyAddrs))
          throw privacyPoolsErrors.ragequitDepositorViewOnly()

        // What the request is built from, loaded before the account is switched, so a failure
        // leaves the user on the Privacy Pools account rather than on another one with nothing
        // to sign. Limited in time, as the fetch can wait behind other fetches of the account
        const network = this.networks.networks.find((net) => net.chainId === BigInt(chainId))
        const accountState =
          network &&
          (await withTimeout(
            () => this.accounts.getOrFetchAccountOnChainState(depositor.addr, network.chainId),
            {
              timeoutMs: PRIVACY_POOLS_RAGEQUIT_DEPOSITOR_STATE_TIMEOUT_MS,
              message: "privacyPools: loading the depositor's account state timed out"
            }
          ).catch((error: unknown) => {
            throw privacyPoolsErrors.ragequitDepositorStateLoadFailed(error)
          }))
        if (!accountState) throw privacyPoolsErrors.ragequitDepositorStateUnavailable()

        if (this.selectedAccount.account?.addr !== depositor.addr)
          await this.#selectAccount(depositor.addr)

        await this.requests.build({
          type: 'privacyPoolsRagequitRequest',
          params: { accountAddr: depositor.addr, chainId: BigInt(chainId), calls }
        })
      },
      // As `selectAccount`, which it runs
      true
    )
  }

  /**
   * Once the selected account is gone, selects the first regular account, else the first Privacy
   * Pools account, else nothing (signed out).
   */
  async #selectFallbackAccount() {
    const [firstAccount] = this.accounts.accounts
    if (firstAccount) {
      await this.#selectAccount(firstAccount.addr)
      return
    }

    const [firstPrivacyPoolsAccount] = this.privacyPools.accounts
    if (firstPrivacyPoolsAccount) {
      await this.#selectPrivacyPoolsAccount(firstPrivacyPoolsAccount.seedId)
      return
    }

    await this.selectedAccount.select(null)
    this.emitUpdate()
  }

  async #onPrivacyPoolsAccountsRemoved(seedIds: string[]) {
    const { privacyPoolsAccountId } = this.selectedAccount
    if (!privacyPoolsAccountId || !seedIds.includes(privacyPoolsAccountId)) return
    // Still loading: `#load` makes the same check once ready
    if (!this.isReady) return

    await this.#selectFallbackAccount()
  }

  /** Writes what the account picker prepared, once the user proceeds from the personalize step. */
  async #onAccountPickerSuccess({
    accounts,
    keys,
    seeds,
    accountsToRemove,
    hdPathTemplate
  }: PreparedAccounts) {
    if (this.keystore.isKeyIteratorInitializedWithTempSeed(this.accountPicker.keyIterator))
      await this.keystore.persistTempSeed()

    // A sync's keys point to the recovery phrases it brought, so those are stored first
    let internalKeys = seeds.length
      ? await this.keystore.addSyncedSeeds(seeds, keys.internal)
      : keys.internal
    const storedSeed = await this.keystore.getKeystoreSeed(this.accountPicker.keyIterator)
    if (storedSeed) {
      await this.keystore.updateSeed({ id: storedSeed.id, hdPathTemplate })

      internalKeys = internalKeys.map((key) => ({
        ...key,
        meta: { ...key.meta, fromSeedId: storedSeed.id }
      }))
    }

    // Should be separate (not combined in Promise.all, since firing multiple
    // keystore actions is not possible (the #wrapKeystoreAction listens for the
    // first one to finish and skips the parallel one, if one is requested).
    await this.keystore.addKeys(internalKeys)
    await this.keystore.addKeysExternallyStored(keys.external)

    await this.#updateAccounts({
      accountsToAdd: accounts,
      accountAddressesToRemove: accountsToRemove.map((account) => account.addr)
    })
  }

  async commonHandlerForBroadcastSuccess({
    submittedAccountOp,
    accountOp
  }: OnBroadcastSuccessProps) {
    // add the txnIds from each transaction to each Call from the accountOp
    // if identifiedBy is MultipleTxns
    const isBasicAccountBroadcastingMultiple =
      submittedAccountOp.identifiedBy.type === 'MultipleTxns'
    if (isBasicAccountBroadcastingMultiple) {
      submittedAccountOp.calls = getCallsWithTxnIds(submittedAccountOp)
    }

    if (accountOp.meta?.swapTxn) {
      // we need a quote to be able to add an active route
      const quote = accountOp.meta.quote || this.swapAndBridge.quote
      // and it must be the quote the swap was built from, e.g. not one the form refreshed
      // to in the meantime, otherwise the active route can't be matched to this transaction
      if (quote?.selectedRoute?.routeId === accountOp.meta.swapTxn.activeRouteId) {
        try {
          this.swapAndBridge.addActiveRoute({
            quote,
            userTxIndex: accountOp.meta?.swapTxn.userTxIndex,
            routeStatus: 'in-progress'
          })
          this.swapAndBridge.updateActiveRoute(quote.selectedRoute.routeId, {
            userTxHash: submittedAccountOp.txnId,
            identifiedBy: submittedAccountOp.identifiedBy
          })
        } catch (e) {
          console.log('failed to add an active route', e)
        }
      }

      // no need to keep it in storage. The submitted account op, which is the one stored
      // in the activity, has a shallow copy of the meta, so it has to be deleted there too
      delete accountOp.meta.quote
      delete submittedAccountOp.meta?.quote
    }

    this.swapAndBridge.handleUpdateActiveRouteOnSubmittedAccountOpStatusUpdate(submittedAccountOp)
    await this.activity.addAccountOp(submittedAccountOp)
    // Every deposit into a Privacy Pools account, however signed, is broadcast through here
    this.privacyPools.onAccountOpBroadcast(submittedAccountOp)
    await this.ui.notification.create({
      title:
        // different count can happen only on isBasicAccountBroadcastingMultiple
        submittedAccountOp.calls.length === accountOp.calls.length
          ? 'Done!'
          : 'Partially submitted',
      message: `${
        isBasicAccountBroadcastingMultiple
          ? `${submittedAccountOp.calls.length}/${accountOp.calls.length} transactions were`
          : 'The transaction was'
      } successfully signed and broadcast to the network.`
    })
  }

  async #handleBroadcastFailed(op: AccountOp) {
    // remove the active route on broadcast failure
    if (op.meta?.swapTxn) this.swapAndBridge.removeActiveRoute(op.meta.swapTxn.activeRouteId)
  }

  async handleSignAndBroadcastAccountOp(
    type: SignAccountOpType,
    fromRequestId: string | number,
    reviewedAccountOpId?: string
  ) {
    let signAccountOp: ISignAccountOpController | null = null
    // Only the dapp calls request path shares a mutable SignAccountOpController
    // that a second dapp request can append to before signing starts.
    let isDappCallsRequest = false
    // The Safe request whose smart account owner approval is being sent, see initSafeOwnerApproval
    let safeOwnerApprovalParent: ISignAccountOpController | null = null

    if (
      type === 'one-click-swap-and-bridge' &&
      this.swapAndBridge.signAccountOpController &&
      this.swapAndBridge.signAccountOpController.fromRequestId === fromRequestId
    ) {
      signAccountOp = this.swapAndBridge.signAccountOpController
    } else if (
      type === 'one-click-transfer' &&
      this.transfer.signAccountOpController &&
      this.transfer.signAccountOpController.fromRequestId === fromRequestId
    ) {
      signAccountOp = this.transfer.signAccountOpController
    } else if (
      type === 'safe-owner-approval' &&
      this.requests.currentUserRequest?.kind === 'calls' &&
      this.requests.currentUserRequest.signAccountOp.safeOwnerApprovals.approval?.fromRequestId ===
        fromRequestId
    ) {
      safeOwnerApprovalParent = this.requests.currentUserRequest.signAccountOp
      signAccountOp = safeOwnerApprovalParent.safeOwnerApprovals.approval
    } else if (
      this.requests.currentUserRequest?.kind === 'calls' &&
      this.requests.currentUserRequest.signAccountOp.fromRequestId === fromRequestId
    ) {
      signAccountOp = this.requests.currentUserRequest.signAccountOp
      isDappCallsRequest = true
    }

    if (!signAccountOp) {
      return this.emitError({
        level: 'major',
        message:
          'Internal error: The signing process was not initialized as expected. Please try again later or contact Ambire support if the issue persists.',
        error: new Error(
          'Error: signAccountOp controller not initialized while trying to sign and broadcast'
        )
      })
    }

    // Security: a dapp can append calls before signing starts. The accountOp id
    // changes on every calls change, so a mismatch with the reviewed id means the
    // live op differs from the screen - abort so the user re-reviews.
    if (
      isDappCallsRequest &&
      reviewedAccountOpId &&
      signAccountOp.accountOp.id !== reviewedAccountOpId
    ) {
      return this.emitError({
        level: 'major',
        message:
          'The transaction changed after you reviewed it. Please review the updated transaction and try again.',
        error: new Error(
          'handleSignAndBroadcastAccountOp: reviewed accountOp id does not match the live accountOp id; aborting to prevent signing unreviewed calls'
        )
      })
    }

    let isSignAndBroadcastInProgressOnThisAccountAndChain = false

    // All accounts are checked, as another account can share the fee payer of this op
    if (
      this.requests.userRequests.some(
        (r) =>
          r.kind === 'calls' &&
          isSameChainAndSender(r.signAccountOp.accountOp, signAccountOp.accountOp) &&
          r.signAccountOp.isSignAndBroadcastInProgress
      )
    ) {
      isSignAndBroadcastInProgressOnThisAccountAndChain = true
    } else if (
      type !== 'one-click-swap-and-bridge' &&
      this.swapAndBridge.signAccountOpController &&
      isSameChainAndSender(
        this.swapAndBridge.signAccountOpController.accountOp,
        signAccountOp.accountOp
      ) &&
      this.swapAndBridge.signAccountOpController.isSignAndBroadcastInProgress
    ) {
      isSignAndBroadcastInProgressOnThisAccountAndChain = true
    } else if (
      type !== 'one-click-transfer' &&
      this.transfer.signAccountOpController &&
      isSameChainAndSender(
        this.transfer.signAccountOpController.accountOp,
        signAccountOp.accountOp
      ) &&
      this.transfer.signAccountOpController.isSignAndBroadcastInProgress
    ) {
      isSignAndBroadcastInProgressOnThisAccountAndChain = true
    }

    if (isSignAndBroadcastInProgressOnThisAccountAndChain) {
      return this.emitError({
        level: 'major',
        message: 'Please wait while the previous transaction is being processed.',
        error: new Error(
          `The signing/broadcasting process is already in progress. (handleSignAndBroadcastAccountOp). Signing key: ${signAccountOp?.accountOp.signingKeyType}. Fee payer key: ${signAccountOp?.accountOp.gasFeePayment?.paidByKeyType}. Type: ${type}.`
        )
      })
    }

    // the Safe request checks its approval is still for the Safe transaction before sending it
    const signAndBroadcast = safeOwnerApprovalParent
      ? safeOwnerApprovalParent.signAndBroadcastSafeOwnerApproval()
      : signAccountOp.signAndBroadcast()
    await signAndBroadcast.catch(() => {
      // intentionally ignored - handled inside signAccountOp
    })
  }

  async resolveDappBroadcast(
    submittedAccountOp: SubmittedAccountOp,
    dappHandlers: {
      promise: {
        session: { name: string; origin: string; icon: string }
        resolve: (data: any) => void
        reject: (data: any) => void
      }
      txnId?: string
    }[]
  ) {
    // No need to fetch the transaction id when there are no dapp handlers
    if (!dappHandlers.length) return

    // this could take a while
    // return the txnId to the dapp once it's confirmed as return a txId
    // that could be front ran would cause bad UX on the dapp side
    const txnId = await this.activity.getConfirmedTxId(submittedAccountOp)
    dappHandlers.forEach((handler) => {
      if (txnId) {
        // for MultipleTxns, the correct txnId is passed to the handler;
        // otherwise, use the confirmed txnId
        const finalTxnId =
          submittedAccountOp.identifiedBy.type === 'MultipleTxns' ? handler.txnId || txnId : txnId

        handler.promise.resolve({ hash: finalTxnId })
      } else {
        handler.promise.reject(
          ethErrors.rpc.transactionRejected({
            message: 'Transaction rejected by the bundler'
          })
        )
      }
    })

    this.emitUpdate()
  }

  async #resolveSignMessage(signedMessage: SignedMessage) {
    // The user may sign an invalid siwe message. We don't want to create policies
    // for such messages
    if (
      signedMessage.content.kind === 'siwe' &&
      signedMessage.content.parsedMessage &&
      signedMessage.content.siweValidityStatus === 'valid'
    ) {
      await this.autoLogin.onSiweMessageSigned(
        signedMessage.content.parsedMessage,
        signedMessage.content.isAutoLoginEnabledByUser,
        signedMessage.content.autoLoginDuration
      )
    }

    // signing typed messages might trigger a txn
    if (signedMessage.content.kind === 'typedMessage') {
      this.transferScanner
        .startScanLogsLoop({
          accAddr: signedMessage.accountAddr,
          chainId: signedMessage.chainId
        })
        .catch((error) => {
          this.emitError({
            level: 'silent',
            message: `Failed to scan token transfer logs on network with id ${signedMessage.chainId}.`,
            error
          })
        })
    }

    // A signed message can let a dapp move the account's funds later (e.g. Monerium burning EURe
    // for a bank transfer), so the balances are refreshed once that dapp's transaction has landed.
    // Logins move no funds and would only spend the per-account cache bypass budget.
    if (signedMessage.content.kind !== 'siwe') {
      this.portfolio.scheduleUpdate({
        accountId: signedMessage.accountAddr,
        chainId: signedMessage.chainId,
        bypassServerSideCache: true
      })
    }

    await this.activity.addSignedMessage(signedMessage, signedMessage.accountAddr)

    await this.requests.resolveUserRequest(
      { hash: signedMessage.signature },
      signedMessage.fromRequestId
    )
  }

  /**
   * Signs the message the user approved on screen. Signs nothing and shows an error if
   * `fromRequestId` is not the current message.
   */
  async handleSignMessage(
    fromRequestId: Message['fromRequestId'],
    signers: { addr: Key['addr']; type: Key['type'] }[]
  ) {
    const approvedMessage = this.signMessage.messageToSign

    // Security: the approval is only for the message that was on screen
    if (approvedMessage?.fromRequestId !== fromRequestId) {
      return this.emitError({
        level: 'expected',
        message:
          'The message changed after you reviewed it. Please review the new message and try again.',
        error: new Error(
          'handleSignMessage: the approved request does not match the current message'
        )
      })
    }

    this.signMessage.setSigners(signers)

    const accountAddr = approvedMessage?.accountAddr
    const chainId = approvedMessage?.chainId

    // Could (rarely) happen if not even a single account state is fetched yet
    const shouldForceUpdateAndWaitForAccountState =
      accountAddr && chainId && !this.accounts.accountStates?.[accountAddr]?.[chainId.toString()]
    if (shouldForceUpdateAndWaitForAccountState) {
      await this.accounts.updateAccountState(accountAddr, 'latest', [chainId])
      // A request that replaced the message during the fetch was never approved
      if (this.signMessage.messageToSign !== approvedMessage) return
    }

    const isAccountStateStillMissing =
      !accountAddr || !chainId || !this.accounts.accountStates?.[accountAddr]?.[chainId.toString()]
    if (isAccountStateStillMissing) {
      const message =
        'Unable to sign the message. During the preparation step, required account data failed to get received. Please try again later or contact Ambire support.'
      const error = new Error(
        `The account state of ${accountAddr} is missing for the network with id ${chainId}.`
      )
      return this.emitError({ level: 'major', message, error })
    }

    await this.signMessage.sign()
    const signedMessage = this.signMessage.signedMessage
    // Error handling on the prev step will notify the user, it's fine to return here
    if (!signedMessage) return

    // some accounts may not resolve immediately, like a Safe acc
    if (this.signMessage.status === SignMessageStatus.Done) {
      await this.#resolveSignMessage(signedMessage)
    } else if (this.signMessage.status === SignMessageStatus.Partial) {
      // mark the request so it doesn't get removed on close
      this.requests.setPartiallyCompleteRequest(signedMessage.fromRequestId, {
        signed: this.signMessage.signed,
        hash: this.signMessage.hash
      })
    }

    await this.ui.notification.create({
      title: 'Done!',
      message: 'The Message was successfully signed.'
    })
  }

  async #handleAccountPickerInitLedger(
    LedgerKeyIterator: any // TODO: KeyIterator type mismatch
  ) {
    try {
      const ledgerCtrl = this.#externalSignerControllers.ledger
      if (!ledgerCtrl) {
        const message =
          'Could not initialize connection with your Ledger device. Please try again later or contact Ambire support.'
        throw new EmittableError({ message, level: 'major', error: new Error(message) })
      }

      // Once a session with the Ledger device gets initiated, the user might
      // use the device with another app. In this scenario, when coming back to
      // Ambire (the second time a connection gets requested onwards),
      // the Ledger device throws with "invalid channel" error.
      // To overcome this, always make sure to clean up before starting
      // a new session when retrieving keys, in case there already is one.
      if (ledgerCtrl.walletSDK && ledgerCtrl.cleanUp) await ledgerCtrl.cleanUp()

      const hdPathTemplate = BIP44_LEDGER_DERIVATION_TEMPLATE
      const pathToUnlock = getHdPathFromTemplate(hdPathTemplate, 0)
      if (ledgerCtrl.unlock) await ledgerCtrl.unlock(pathToUnlock)

      if (!ledgerCtrl.walletSDK) {
        const message = 'Could not establish connection with the Ledger device'
        throw new EmittableError({ message, level: 'major', error: new Error(message) })
      }

      const keyIterator = new LedgerKeyIterator({ controller: ledgerCtrl })
      await this.accountPicker.setInitParams({
        keyIterator,
        hdPathTemplate,
        pageSize: 5,
        shouldSelectNextAccountAutomatically: false
      })
    } catch (error: any) {
      const message = error?.message || 'Could not unlock the Ledger device. Please try again.'
      throw new EmittableError({ message, level: 'major', error })
    }
  }

  async handleAccountPickerInitLedger(
    LedgerKeyIterator: any /* TODO: KeyIterator type mismatch */,
    requestId?: string
  ) {
    await this.#setUpPickerForHardwareWallet(
      'handleAccountPickerInitLedger',
      () => this.#handleAccountPickerInitLedger(LedgerKeyIterator),
      requestId
    )
  }

  /**
   * Sets up the picker for the devices that run Trezor's firmware: a Trezor, and the
   * Ambire Ice, whose keys are of their own type (`ambire`), served by their own controller.
   */
  async #handleAccountPickerInitTrezor(
    TrezorKeyIterator: any /* TODO: KeyIterator type mismatch */,
    keyType: 'trezor' | 'ambire' = 'trezor'
  ) {
    const deviceName = HARDWARE_WALLET_DEVICE_NAMES[keyType]

    try {
      const trezorCtrl = this.#externalSignerControllers[keyType]

      if (!trezorCtrl) {
        const message = `Could not initialize connection with your ${deviceName} device. Please try again later or contact Ambire support.`
        throw new EmittableError({ message, level: 'major', error: new Error(message) })
      }

      const hdPathTemplate = BIP44_STANDARD_DERIVATION_TEMPLATE
      const { walletSDK } = trezorCtrl
      await this.accountPicker.setInitParams({
        keyIterator: new TrezorKeyIterator({ walletSDK, keyType }),
        hdPathTemplate,
        pageSize: 5,
        shouldSelectNextAccountAutomatically: false
      })
    } catch (error: any) {
      const message =
        error?.message || `Could not unlock the ${deviceName} device. Please try again.`
      throw new EmittableError({ message, level: 'major', error })
    }
  }

  async handleAccountPickerInitTrezor(
    TrezorKeyIterator: any /* TODO: KeyIterator type mismatch */,
    requestId?: string
  ) {
    await this.#setUpPickerForHardwareWallet(
      'handleAccountPickerInitTrezor',
      () => this.#handleAccountPickerInitTrezor(TrezorKeyIterator),
      requestId
    )
  }

  async handleAccountPickerInitAmbireIce(
    TrezorKeyIterator: any /* TODO: KeyIterator type mismatch */,
    requestId?: string
  ) {
    await this.#setUpPickerForHardwareWallet(
      'handleAccountPickerInitAmbireIce',
      () => this.#handleAccountPickerInitTrezor(TrezorKeyIterator, 'ambire'),
      requestId
    )
  }

  async #handleAccountPickerInitOneKey(
    OneKeyKeyIterator: any, // TODO: KeyIterator type mismatch
    preferredDeviceId?: string
  ) {
    try {
      const oneKeyCtrl = this.#externalSignerControllers.onekey

      if (!oneKeyCtrl?.connect) {
        const message =
          'Could not initialize connection with your OneKey device. Please try again later or contact Ambire support.'
        throw new EmittableError({ message, level: 'major', error: new Error(message) })
      }

      await oneKeyCtrl.connect(preferredDeviceId)

      const hdPathTemplate = BIP44_STANDARD_DERIVATION_TEMPLATE
      await this.accountPicker.setInitParams({
        keyIterator: new OneKeyKeyIterator({ controller: oneKeyCtrl }),
        hdPathTemplate,
        pageSize: 5,
        shouldSelectNextAccountAutomatically: false
      })
    } catch (error: any) {
      const message = error?.message || 'Could not unlock the OneKey device. Please try again.'
      throw new EmittableError({ message, level: 'major', error })
    }
  }

  async handleAccountPickerInitOneKey(
    OneKeyKeyIterator: any, // TODO: KeyIterator type mismatch
    preferredDeviceId?: string,
    requestId?: string
  ) {
    await this.#setUpPickerForHardwareWallet(
      'handleAccountPickerInitOneKey',
      () => this.#handleAccountPickerInitOneKey(OneKeyKeyIterator, preferredDeviceId),
      requestId
    )
  }

  async #handleAccountPickerInitLattice(
    LatticeKeyIterator: any /* TODO: KeyIterator type mismatch */
  ) {
    try {
      const latticeCtrl = this.#externalSignerControllers.lattice
      if (!latticeCtrl) {
        const message =
          'Could not initialize connection with your Lattice1 device. Please try again later or contact Ambire support.'
        throw new EmittableError({ message, level: 'major', error: new Error(message) })
      }

      const hdPathTemplate = BIP44_STANDARD_DERIVATION_TEMPLATE

      await this.accountPicker.setInitParams({
        keyIterator: new LatticeKeyIterator({ controller: latticeCtrl }),
        hdPathTemplate,
        pageSize: 5,
        shouldSelectNextAccountAutomatically: false
      })
    } catch (error: any) {
      const message = error?.message || 'Could not unlock the Lattice1 device. Please try again.'
      throw new EmittableError({ message, level: 'major', error })
    }
  }

  async handleAccountPickerInitLattice(
    LatticeKeyIterator: any /* TODO: KeyIterator type mismatch */,
    requestId?: string
  ) {
    await this.#setUpPickerForHardwareWallet(
      'handleAccountPickerInitLattice',
      () => this.#handleAccountPickerInitLattice(LatticeKeyIterator),
      requestId
    )
  }

  async #handleAccountPickerInitQr(
    QrKeyIterator: any, // TODO: KeyIterator type mismatch
    payload: string | Uint8Array
  ) {
    try {
      const qrCtrl = this.#externalSignerControllers.qr

      if (!qrCtrl) {
        const message =
          'Could not initialize connection with your QR hardware wallet. Please try again later or contact Ambire support.'
        throw new EmittableError({ message, level: 'major', error: new Error(message) })
      }

      const keyIterator = new QrKeyIterator({ controller: qrCtrl })
      // Initialize the QR iterator from payload before AccountPicker init.
      // This populates QR-specific iterator state (xpub, parsedAccount, hdPathTemplate)
      // that AccountPicker needs to configure derivation and retrieval.
      await keyIterator.initFromQrPayload(payload)

      const hdPathTemplate = keyIterator.hdPathTemplate
      if (!hdPathTemplate) {
        const message = 'Invalid QR hardware wallet payload. Please try again.'
        throw new EmittableError({
          message,
          level: 'major',
          error: new Error('Missing hdPathTemplate')
        })
      }

      // v1 accounts have never supported QR wallets.
      // In the rare case of migration (ledger -> qr -> has created a linked account),
      // The user should instead go to the web wallet and migrate his funds instead.
      // v1 accounts are generally deprecated and we don't encourage users to use them.
      await this.accountPicker.setInitParams({
        keyIterator,
        hdPathTemplate,
        pageSize: 5,
        shouldSelectNextAccountAutomatically: false,
        shouldSearchForLinkedAccounts: false
      })
    } catch (error: any) {
      const message =
        error?.message || 'Could not import the QR hardware wallet account. Please try again.'
      throw new EmittableError({ message, level: 'major', error })
    }
  }

  async handleAccountPickerInitQr(
    QrKeyIterator: any, // TODO: KeyIterator type mismatch
    payload: string | Uint8Array,
    requestId?: string
  ) {
    await this.#setUpPickerForHardwareWallet(
      'handleAccountPickerInitQr',
      () => this.#handleAccountPickerInitQr(QrKeyIterator, payload),
      requestId
    )
  }

  async #handleAccountPickerInitNfc(
    NfcKeyIterator: any, // TODO: KeyIterator type mismatch
    payload: { extendedPublicKey: string; hdPath: string }
  ) {
    try {
      const nfcCtrl = this.#externalSignerControllers.nfc

      if (!nfcCtrl) {
        const message =
          'Could not initialize connection with your card. Please try again later or contact Ambire support.'
        throw new EmittableError({ message, level: 'major', error: new Error(message) })
      }

      const keyIterator = new NfcKeyIterator({ controller: nfcCtrl })
      // Initialize the iterator from the extended public key exported by the card
      // before the AccountPicker init, so it can derive addresses on its own
      // (the card is tapped only once, not per address).
      keyIterator.initFromExportedKey(payload)

      // v1 accounts have never supported NFC cards, so there is nothing to look
      // for on the relayer (same reasoning as the QR flow).
      await this.accountPicker.setInitParams({
        keyIterator,
        hdPathTemplate: keyIterator.hdPathTemplate,
        pageSize: 5,
        shouldSelectNextAccountAutomatically: false,
        shouldSearchForLinkedAccounts: false
      })
    } catch (error: any) {
      const message = error?.message || 'Could not import the card account. Please try again.'
      throw new EmittableError({ message, level: 'major', error })
    }
  }

  async handleAccountPickerInitNfc(
    NfcKeyIterator: any, // TODO: KeyIterator type mismatch
    payload: { extendedPublicKey: string; hdPath: string },
    requestId?: string
  ) {
    await this.#setUpPickerForHardwareWallet(
      'handleAccountPickerInitNfc',
      () => this.#handleAccountPickerInitNfc(NfcKeyIterator, payload),
      requestId
    )
  }

  /**
   * Sets the account picker up for a hardware wallet under the method's status, and replies
   * to `requestId` once done, so the connect screen moves on only then - the status alone
   * is transient and can be missed.
   *
   * Runs alongside other actions, like the recovery phrase and private key set ups: it only
   * talks to the device and sets the picker up. Otherwise a background action (e.g. fetching
   * a Safe's pending transactions on every portfolio reload) makes it refuse the user's press,
   * which looks like the connect button doing nothing. A second set up of the same wallet is
   * still refused while the first one waits on the device.
   */
  async #setUpPickerForHardwareWallet(
    callName: keyof typeof STATUS_WRAPPED_METHODS,
    setUp: () => Promise<void>,
    requestId?: string
  ) {
    let isSetUp = false
    await this.withStatus(
      callName,
      async () => {
        await setUp()
        isSetUp = true
      },
      true
    )

    this.#replyToRequest(
      requestId,
      isSetUp ? undefined : 'The hardware wallet could not be connected'
    )
  }

  /**
   * The transactions the wallet has not finished with: broadcast but not confirmed, and the
   * request batch. For `PrivacyPoolsController`, which holds back a deposit while one is pending.
   */
  protected getPendingAccountOps() {
    // An unsigned deposit already holds the next precommitment, which stays the same until a sync
    // shows the deposit. A second deposit built meanwhile would reuse it and fail onchain.
    const requestedAccountOps = this.requests.userRequests.flatMap((request) =>
      request.kind === 'calls' ? [request.signAccountOp.accountOp] : []
    )

    return [
      ...Object.values(this.activity.broadcastedButNotConfirmed).flat(),
      ...requestedAccountOps
    ]
  }

  /**
   * Calls `listener` with the account ops that are no longer pending, each with its final status
   * (confirmed, failed, replaced, stuck...), e.g. to tell the user how they went. Returns the
   * function that unsubscribes it.
   */
  onAccountOpsFinalized(listener: (accountOps: SubmittedAccountOp[]) => void): () => void {
    this.#accountOpsFinalizedListeners.add(listener)
    return () => {
      this.#accountOpsFinalizedListeners.delete(listener)
    }
  }

  #emitAccountOpsFinalized(accountOps: SubmittedAccountOp[]) {
    this.#accountOpsFinalizedListeners.forEach((listener) => {
      try {
        listener(accountOps)
      } catch (error: any) {
        this.emitError({
          level: 'silent',
          message: 'Failed to handle the finished transactions.',
          error
        })
      }
    })
  }

  async updateAccountsOpsStatuses() {
    await this.initialLoadPromise

    const addressesWithPendingOps = Object.entries(this.activity.broadcastedButNotConfirmed)
      .filter(([, ops]) => ops.length > 0)
      .map(([addr]) => addr)

    const updatedAccountsOpsByAccount =
      await this.activity.updateAccountsOpsStatuses(addressesWithPendingOps)

    const safeDeployStatusUpdates: Promise<void>[] = []
    Object.values(updatedAccountsOpsByAccount).forEach(
      ({ updatedAccountsOps: accUpdatedAccountsOps }) => {
        accUpdatedAccountsOps.forEach((op) => {
          this.swapAndBridge.handleUpdateActiveRouteOnSubmittedAccountOpStatusUpdate(op)

          safeDeployStatusUpdates.push(this.requests.handleSafeDeployStatusUpdate(op))

          // we scan for logs only if Success & a dapp interaction has been made
          // because only a dapp interaction might have a receiving txn after;
          // receiving txns for inner bridges are handled in swapAndBridge.ts
          const shouldScanLogs =
            op.status === AccountOpStatus.Success && op.calls.some((call) => !!call.dapp)

          if (shouldScanLogs) {
            this.transferScanner
              .startScanLogsLoop({
                accAddr: op.accountAddr,
                chainId: op.chainId,
                fromBlock: op.blockNumber!
              })
              .catch((error) => {
                this.emitError({
                  level: 'silent',
                  message: `Failed to scan token transfer logs on network with id ${op.chainId}.`,
                  error
                })
              })
          }
        })
      }
    )
    await Promise.all(safeDeployStatusUpdates)

    Object.entries(updatedAccountsOpsByAccount).forEach(
      async ([
        accountAddr,
        {
          shouldEmitUpdate,
          chainsToUpdate,
          portfoliosToUpdate,
          shouldFetchSafeTxns,
          updatedAccountsOps
        }
      ]) => {
        if (shouldEmitUpdate) {
          this.emitUpdate()

          const finalizedAccountOps = updatedAccountsOps.filter(
            (op) =>
              op.status !== AccountOpStatus.Pending &&
              op.status !== AccountOpStatus.BroadcastedButNotConfirmed
          )
          if (finalizedAccountOps.length) this.#emitAccountOpsFinalized(finalizedAccountOps)
          const blockNumberByChainId = getReceiptBlockNumberByChainId(finalizedAccountOps)

          const networks = this.networks.networks.filter((n) => chainsToUpdate.includes(n.chainId))

          // Nothing awaits this callback, so a failure is reported here
          try {
            // A lagging RPC would return the balances and the nonce from before the confirmation
            await Promise.all(
              Object.entries(blockNumberByChainId).map(([chainId, blockNumber]) => {
                const provider = this.providers.providers[chainId]
                if (!provider) return undefined

                return waitForBlockNumber(provider, blockNumber, CONFIRMED_BLOCK_WAIT_TIMEOUT_MS)
              })
            )

            if (networks.length) {
              // The account state must be updated before the portfolio
              // as the portfolio has internal checks whether the nonce has changed
              // to decide if to force refetch certain data
              await this.accounts.updateAccountState(
                accountAddr,
                'latest',
                networks.map((net) => net.chainId),
                { force: true }
              )

              // Schedule an update that will refetch new defi positions (if any)
              chainsToUpdate.forEach((chainId) => {
                this.portfolio.scheduleUpdate({
                  accountId: accountAddr,
                  chainId,
                  bypassServerSideCache: true
                })
              })
            }

            const otherAccountsToUpdate = networks.length ? Object.entries(portfoliosToUpdate) : []

            // The other accounts have their own portfolio queues, so they don't wait for the
            // sender's read
            await Promise.all([
              // Discard the simulation (that also updates the portfolio, but doesn't force update defi).
              // Runs for every finalized op, as ops finalized without a receipt (replaced, rejected,
              // stuck) leave chainsToUpdate empty, yet their pending simulation must still leave the dashboard
              finalizedAccountOps.length
                ? this.portfolio.discardSimulation(finalizedAccountOps)
                : undefined,
              // Updates the Privacy Pools balances. Failed ops too, to remove their amounts
              finalizedAccountOps.length
                ? this.privacyPools.onAccountOpsFinalized(finalizedAccountOps)
                : undefined,
              ...otherAccountsToUpdate.map(async ([portfolioAccountAddr, chainIds]) => {
                // A fee payer has a new nonce and a recipient a new balance, and the
                // account state goes first for the same reason as above
                await this.accounts.updateAccountState(portfolioAccountAddr, 'latest', chainIds, {
                  force: true
                })
                await this.portfolio.updateSelectedAccount(
                  portfolioAccountAddr,
                  this.networks.networks.filter((n) => chainIds.includes(n.chainId))
                )
              })
            ])

            if (networks.length) {
              // Reports to Sentry if the portfolio was not updated after a confirmed AccountOp
              this.portfolio.reportMissedPortfolioUpdateAfterUpdatedAccountOp(
                accountAddr,
                updatedAccountsOps
              )
            }
          } catch (error) {
            this.emitError({
              level: 'silent',
              message: `Failed to refresh ${accountAddr} after its transactions were confirmed.`,
              error: error instanceof Error ? error : new Error(String(error))
            })
          }
        }

        if (shouldFetchSafeTxns) {
          this.fetchSafeTxns().catch((e) => e) // we catch the error inside
        }
      }
    )
  }

  // call this function after a call to the singleton has been made
  // it will check if the factory has been deployed and update the network settings if it has been
  async setContractsDeployedToTrueIfDeployed(network: Network) {
    await this.initialLoadPromise
    if (network.areContractsDeployed) return

    const provider = this.providers.providers[network.chainId.toString()]
    if (!provider) return

    const factoryCode = await provider.getCode(AMBIRE_ACCOUNT_FACTORY)
    if (factoryCode === '0x') return
    await this.networks.updateNetwork({ areContractsDeployed: true }, network.chainId)
  }

  // remove the keys no other account signs with, including the ones this device can't sign with
  async #removeAccountKeyData(address: Account['addr'], accountsToAdd: Account[]) {
    const account = this.accounts.accounts.find((acc) => acc.addr === address)
    if (!account) return

    const { keysToRemove } = getAccountRemovalKeys({
      account,
      // The accounts about to be added need their keys too
      accounts: [...this.accounts.accounts, ...accountsToAdd],
      accountStates: this.accounts.accountStates,
      keys: [...this.keystore.keys, ...this.keystore.unsupportedKeys]
    })
    if (!keysToRemove.length) return

    // One at a time, as each removal writes all keys to the storage
    for (const key of keysToRemove) {
      await this.keystore.removeKey(key.addr, key.type)
    }
    // the keystore doesn't update after key removals so we
    // force update it here. Main controller updates don't propagate
    // to the keystore
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.keystore.forceEmitUpdate()
  }

  async #removeAccount(address: Account['addr'], accountsToAdd: Account[] = []) {
    try {
      await this.#removeAccountKeyData(address, accountsToAdd)
      // Remove account data from sub-controllers
      this.accounts.removeAccountData(address)
      this.portfolio.removeAccountData(address)
      await this.activity.removeAccountData(address)
      this.requests.removeAccountData(address)
      this.signMessage.removeAccountData(address)
      this.dapps.removeAccountData(address)

      if (this.selectedAccount.account?.addr === address) {
        await this.#selectFallbackAccount()
      }

      this.emitUpdate()
    } catch (e: any) {
      throw new EmittableError({
        level: 'major',
        message: 'Failed to remove account',
        error: e || new Error('Failed to remove account')
      })
    }
  }

  async removeAccount(address: Account['addr']) {
    await this.withStatus('removeAccount', async () => this.#removeAccount(address))
  }

  /**
   * Removes a key on the user's request, from every account it signs for, and reloads those
   * accounts' state so signing and view-only checks stop counting it right away.
   * Resolves with, and replies to the UI request with, whether the key was removed (a failure is
   * emitted by the keystore).
   */
  async deleteKey(addr: Key['addr'], type: Key['type'], requestId?: string): Promise<boolean> {
    const accountsWithKey = this.accounts.accounts.filter((account) =>
      Object.values(this.accounts.accountStates[account.addr] || {}).some((state) =>
        state.importedAccountKeys.some((key) => key.addr === addr && key.type === type)
      )
    )

    const isStored = () =>
      [...this.keystore.keys, ...this.keystore.unsupportedKeys].some(
        (key) => key.addr === addr && key.type === type
      )
    const wasStored = isStored()

    await this.keystore.deleteKey(addr, type)

    const isRemoved = wasStored && !isStored()
    if (requestId) this.ui.message.sendUiMessage({ requestId, ok: true, res: isRemoved })
    if (!isRemoved) return false

    await Promise.all(
      // Forced, as a fetch that started before the removal would still count the key
      accountsWithKey.map((account) =>
        this.accounts.updateAccountState(account.addr, 'latest', [], { force: true })
      )
    )

    return true
  }

  async #updateAccounts({ accountsToAdd, accountAddressesToRemove }: AccountsUpdate) {
    const addressesToAdd = new Set(accountsToAdd.map((account) => account.addr.toLowerCase()))
    const importedAddresses = new Set(
      this.accounts.accounts.map((account) => account.addr.toLowerCase())
    )
    const uniqueAddressesToRemove = Array.from(
      new Map(accountAddressesToRemove.map((address) => [address.toLowerCase(), address])).values()
    )

    for (const address of uniqueAddressesToRemove) {
      const normalizedAddress = address.toLowerCase()
      if (!importedAddresses.has(normalizedAddress) || addressesToAdd.has(normalizedAddress))
        continue
      await this.#removeAccount(address, accountsToAdd)
    }

    // Add accounts as a final step, because some of the next steps check if accounts have keys.
    await this.accounts.addAccounts(accountsToAdd)
  }

  async updateAccounts(accountsUpdate: AccountsUpdate) {
    await this.withStatus('updateAccounts', async () => this.#updateAccounts(accountsUpdate))
  }

  async reloadSelectedAccount(options?: {
    chainIds?: bigint[]
    maxDataAgeMs?: number
    defiMaxDataAgeMs?: number
    maxDataAgeMsUnused?: number
    isManualReload?: boolean
  }) {
    const {
      chainIds,
      isManualReload = false,
      defiMaxDataAgeMs = 30 * 60 * 1000,
      maxDataAgeMsUnused,
      maxDataAgeMs
    } = options || {}
    const networksToUpdate = chainIds
      ? this.networks.networks.filter((n) => chainIds.includes(n.chainId))
      : undefined
    if (!this.selectedAccount.account) return

    if (isManualReload)
      this.selectedAccount.resetSelectedAccountPortfolio({ isManualUpdate: isManualReload })

    await Promise.all([
      // When we trigger `reloadSelectedAccount` (for instance, from Dashboard -> Refresh balance icon),
      // it's very likely that the account state is already in the process of being updated.
      // That fetch is reused, so this causes no extra fetch.
      this.accounts.updateAccountState(this.selectedAccount.account.addr, 'pending', chainIds),
      // `updateSelectedAccountPortfolio` doesn't rely on `withStatus` validation internally,
      // as the PortfolioController already exposes flags that are highly sufficient for the UX.
      // Additionally, if we trigger the portfolio update twice (i.e., running a long-living interval + force update from the Dashboard),
      // there won't be any error thrown, as all portfolio updates are queued and they don't use the `withStatus` helper.
      this.updateSelectedAccountPortfolio({
        networks: networksToUpdate,
        isManualUpdate: isManualReload,
        maxDataAgeMsUnused,
        defiMaxDataAgeMs,
        maxDataAgeMs
      })
    ])
    // Refetch only the chains the dashboard is filtered by, if it is filtered
    this.fetchSafeTxns(chainIds ?? [], true).catch((e) => e) // we catch the error inside
  }

  /**
   * Fetch Safe txns from Safe Global and make them user requests
   * if the selected account is a safe
   */
  async fetchSafeTxns(chainIds: bigint[] = [], forceRefetch = false) {
    // A forced fetch waits for the running one instead of taking its result, as that one may
    // have skipped the Safe API because the last fetch was recent
    if (this.#fetchSafeTxnsPromise && forceRefetch) await this.#fetchSafeTxnsPromise
    if (this.#fetchSafeTxnsPromise) return this.#fetchSafeTxnsPromise

    this.#fetchSafeTxnsPromise = this.#fetchSafeTxns(chainIds, forceRefetch).finally(() => {
      this.#fetchSafeTxnsPromise = undefined
    })

    return this.#fetchSafeTxnsPromise
  }

  /**
   * Fetches the pending txns of the selected Safe, and then the pending counts of the other
   * Safes, one after the other so they don't compete for the Safe API's rate limit.
   * Nothing is fetched while the wallet is locked, as unlocking fetches them again.
   */
  async #fetchAllSafesPending() {
    // do not make Safe requests if the wallet is locked
    if (!this.keystore.isUnlocked) return

    await this.fetchSafeTxns([]).catch((e) => e) // we catch the error inside

    // the wallet may have been locked while the selected Safe was fetched
    if (!this.keystore.isUnlocked) return

    // Caught here, as every caller fires this without awaiting it
    await this.safe
      .updateOtherSafesPendingCounts(this.selectedAccount.account?.addr)
      .catch((error) =>
        this.emitError({
          level: 'silent',
          message: 'Failed to update the pending transactions of the other Safe accounts',
          error
        })
      )
  }

  async refreshSafeTxns() {
    if (this.statuses.refreshSafeTxns === 'LOADING') return

    await this.withStatus('refreshSafeTxns', () => this.fetchSafeTxns([], true), true)
  }

  async #fetchSafeTxns(chainIds: bigint[] = [], forceRefetch = false) {
    // The flags are read once loaded, as until then they are the defaults. Awaited before the
    // checks below, as the selected account may change meanwhile
    await this.featureFlags.initialLoadPromise
    if (!this.selectedAccount?.account?.safeCreation) return
    // do not make Safe requests if the wallet is locked
    if (!this.keystore.isUnlocked) return
    // Opted out of the Safe API: nothing would be fetched, so don't show a fetch in progress
    if (!this.featureFlags.isFeatureEnabled('safeApi')) return
    // cache the addr here to prevent race conditions
    const safeAddr = this.selectedAccount?.account?.addr as Hex

    // skip if conditions are met
    const shouldFetch =
      !!chainIds.length || forceRefetch || !this.safe.shouldSkipFetchPending(safeAddr)
    if (!shouldFetch) return

    const accountState = await this.accounts.getOrFetchAccountStates(safeAddr)
    if (!accountState) return

    // fetch info only about deployed safes, and only on the passed chains if there are any.
    // A chain without an account state has no nonce to fetch the pending txns from either
    const networksAndThresholds = this.networks.networks.flatMap(({ chainId }) => {
      if (chainIds.length && !chainIds.includes(chainId)) return []

      const chainAccountState = accountState[chainId.toString()]
      if (!chainAccountState?.isDeployed) return []

      return [{ chainId, threshold: chainAccountState.threshold, nonce: chainAccountState.nonce }]
    })

    if (!networksAndThresholds.length) return

    await this.withStatus(
      'fetchSafeTxns',
      async () => {
        for (let i = 0; i < networksAndThresholds.length; i++) {
          // stop once the wallet gets locked, instead of pausing before each remaining chain.
          // If it gets locked during the pause below, `fetchPending` makes no request either
          if (!this.keystore.isUnlocked) break

          // wait a second to not hit 5 request per minute API limit
          if (i !== 0) await wait(600)

          const firstBatch = networksAndThresholds[i]!
          const res: SafeResults | null = await this.safe
            .fetchPending(safeAddr, [firstBatch])
            .catch((e) => {
              console.log(e)
              console.log('failed to retrieve pending Safe txns')
              return null
            })

          if (!res) continue

          // build txn requests
          const txnRequest = toCallsUserRequest(safeAddr, res)
          for (let i = 0; i < txnRequest.length; i++) {
            // build the requests only if the selected account hasn't changed
            if (this.selectedAccount?.account?.addr === safeAddr)
              await this.requests.build(txnRequest[i]!).catch((e) => e)
          }

          // build and resolve message requests
          const messageRequests = toSigMessageUserRequests(res)
          for (let i = 0; i < messageRequests.length; i++) {
            const req = messageRequests[i]!
            const userRequest = this.requests.userRequests.find(
              (u) =>
                u.meta.accountAddr === safeAddr &&
                u.meta.chainId === req.params.chainId &&
                (u.kind === 'typedMessage' || u.kind === 'message' || u.kind === 'siwe') &&
                u.meta.hash === req.params.messageHash
            )
            if (!userRequest && !req.isConfirmed) {
              // build the requests only if the selected account hasn't changed
              if (this.selectedAccount?.account?.addr === safeAddr)
                await this.requests.build(req).catch((e) => e)
            }
            if (userRequest && req.isConfirmed) {
              await this.requests.resolveUserRequest({ hash: req.params.signature }, userRequest.id)
            }
          }
        }
      },
      true
    )
  }

  #updateIsOffline() {
    const oldIsOffline = this.isOffline
    const accountAddr = this.selectedAccount.account?.addr

    if (!accountAddr) return

    // We have to make calculations based on the state of the portfolio
    // and not the selected account portfolio the flag isOffline
    // and the errors of the selected account portfolio should
    // come in the same tick. Otherwise the UI may flash the wrong error.
    const portfolioState = this.portfolio.getAccountPortfolioState(accountAddr)
    const portfolioStateKeys = Object.keys(portfolioState)
    const isAllLoaded = portfolioStateKeys.every((chainId) => {
      return isNetworkReady(portfolioState[chainId]) && !portfolioState[chainId]?.isLoading
    })

    // Set isOffline back to false if the portfolio is loading.
    // This is done to prevent the UI from flashing the offline error
    if (!portfolioStateKeys.length || !isAllLoaded) {
      // Skip unnecessary updates
      if (!this.isOffline) return

      this.isOffline = false
      this.emitUpdate()
      return
    }

    const allPortfolioNetworksHaveErrors = portfolioStateKeys.every((chainId) => {
      const state = portfolioState[chainId]

      return !!state?.criticalError
    })

    const allNetworkRpcsAreDown = Object.keys(this.providers.providers).every((chainId) => {
      const provider = this.providers.providers[chainId]
      const isWorking = provider?.isWorking

      return typeof isWorking === 'boolean' && !isWorking
    })

    // Update isOffline if either all portfolio networks have errors or we've failed to fetch
    // the account state for every account. This is because either update may fail first.
    this.isOffline = !!allNetworkRpcsAreDown || !!allPortfolioNetworksHaveErrors

    if (oldIsOffline !== this.isOffline) {
      this.emitUpdate()
    }
  }

  async updateSelectedAccountPortfolio(opts?: {
    networks?: Network[]
    isManualUpdate?: boolean
    defiMaxDataAgeMs?: number
    maxDataAgeMs?: number
    maxDataAgeMsUnused?: number
  }) {
    const { networks, maxDataAgeMs, defiMaxDataAgeMs, maxDataAgeMsUnused, isManualUpdate } =
      opts || {}

    await this.initialLoadPromise
    if (!this.selectedAccount.account) return
    let signAccountOp = null
    if (this.requests.currentUserRequest && this.requests.currentUserRequest.kind === 'calls') {
      signAccountOp = this.requests.currentUserRequest.signAccountOp
    }
    const canUpdateSignAccountOp = !signAccountOp || signAccountOp.canUpdate()
    if (!canUpdateSignAccountOp) return

    await this.portfolio.updateSelectedAccount(
      this.selectedAccount.account.addr,
      networks,
      undefined,
      { maxDataAgeMs, maxDataAgeMsUnused, defiMaxDataAgeMs, isManualUpdate }
    )
    this.#updateIsOffline()
  }

  async removeActiveRoute(activeRouteId: SwapAndBridgeActiveRoute['activeRouteId']) {
    const userRequest = this.requests.userRequests.find(
      (r) =>
        r.kind === 'calls' &&
        !!r.signAccountOp.accountOp.calls.find((c) => c.activeRouteId === activeRouteId)
    ) as CallsUserRequest | undefined

    if (userRequest) {
      await this.requests.rejectCalls({
        activeRouteIds: [activeRouteId],
        isUserInitiated: false
      })
    } else {
      this.swapAndBridge.removeActiveRoute(activeRouteId)
    }
  }

  async addNetwork(network: AddNetworkRequestParams) {
    await this.networks.addNetwork(network)

    const networkToUpdate = this.networks.networks.find((n) => n.chainId === network.chainId)

    await this.updateSelectedAccountPortfolio({
      networks: networkToUpdate ? [networkToUpdate] : undefined
    })
  }

  removeNetworkData(chainId: bigint) {
    this.portfolio.removeNetworkData(chainId)
    this.accountPicker.removeNetworkData(chainId)
    this.selectedAccount.removeNetworkData(chainId)
    // Don't remove user activity for now because removing networks
    // is no longer possible in the UI. Users can only disable networks
    // and it doesn't make sense to delete their activity
    // this.activity.removeNetworkData(chainId)
  }

  async resolveAccountOpRequest(
    submittedAccountOp: SubmittedAccountOp,
    requestId: CallsUserRequest['id'],
    openBenzin = true
  ) {
    const accountOpRequest = this.requests.userRequests.find((r) => r.id === requestId)
    if (!accountOpRequest) return

    const { signAccountOp, dappPromises } = accountOpRequest as CallsUserRequest
    const network = this.networks.networks.find(
      (n) => n.chainId === signAccountOp.accountOp.chainId
    )

    if (!network) return

    const meta: BenzinUserRequest['meta'] = {
      accountAddr: signAccountOp.accountOp.accountAddr,
      chainId: network.chainId,
      txnId: null,
      userOpHash: null
    }
    if (submittedAccountOp) {
      meta.txnId = submittedAccountOp.txnId
      meta.identifiedBy = submittedAccountOp.identifiedBy
      meta.submittedAccountOp = submittedAccountOp
      if (isIdentifiedByUserOpHash(submittedAccountOp.identifiedBy)) {
        meta.userOpHash = submittedAccountOp.identifiedBy.identifier
      }
    }

    if (openBenzin) {
      const benzinUserRequest: BenzinUserRequest = {
        id: generateUuid(),
        kind: 'benzin',
        meta,
        dappPromises: []
      }
      await this.requests.addUserRequests([benzinUserRequest], {
        position: 'first',
        skipFocus: true
      })
    }

    // upon resolving an account op, check all same nonce Safe requests and remove them
    const safeRequests = this.requests.getSameNonceSafeRequests(requestId).map((r) => r.id)

    if (safeRequests.length) {
      await this.requests.removeUserRequests(safeRequests, {
        shouldOpenNextRequest: false
      })
    }

    const dappHandlers: any[] = []

    // handle wallet_sendCalls before activity.getConfirmedTxId as 1) it's faster
    // 2) the identifier is different
    dappPromises.forEach((dappPromise) => {
      if (dappPromise.meta.isWalletSendCalls) {
        dappPromise.resolve({ hash: getDappIdentifier(submittedAccountOp) })
      } else {
        // if the submittedAccountOp identifier is MultipleTxns,
        // the txnId for the dappPromise will be in the call itself
        const submittedCall = submittedAccountOp.calls.find(
          (call) => call.dappPromiseId === dappPromise.id
        )

        dappHandlers.push({ promise: dappPromise, txnId: submittedCall?.txnId })
      }
    })

    // Calls that made it out are done with. Anything left was never signed, so the
    // request stays with those in it and the user can come back and sign them.
    const sentCallIds = submittedAccountOp.calls
      .filter((call) => call.status !== AccountOpStatus.Rejected)
      .map((call) => call.id)
    const notSentCalls = signAccountOp.cleanupAfterBroadcast(sentCallIds)

    if (notSentCalls.length) {
      // Their promises have just been answered, so the request must not hold them
      accountOpRequest.dappPromises = accountOpRequest.dappPromises.filter((promise) =>
        dappHandlers.every((handler) => handler.promise.id !== promise.id)
      )
    } else {
      await this.requests.removeUserRequests([accountOpRequest.id], {
        shouldRemoveSwapAndBridgeRoute: false,
        shouldOpenNextRequest: false
      })
    }

    this.resolveDappBroadcast(submittedAccountOp, dappHandlers)

    this.emitUpdate()
  }

  onOneClickSwapClose() {
    // Always unload the screen when the request window is closed
    this.swapAndBridge.unloadScreen('request-window', true)

    const signAccountOp = this.swapAndBridge.signAccountOpController

    if (!signAccountOp) return

    // Remove the active route if it exists
    if (signAccountOp.accountOp.meta?.swapTxn) {
      this.swapAndBridge.removeActiveRoute(signAccountOp.accountOp.meta.swapTxn.activeRouteId)
    }

    const network = this.networks.networks.find(
      (n) => n.chainId === signAccountOp.accountOp.chainId
    )

    this.updateSelectedAccountPortfolio({ networks: network ? [network] : undefined })
    this.emitUpdate()
  }

  onOneClickTransferClose() {
    // Always unload the screen when the request window is closed
    this.transfer.reset({ destroyAccountOp: true })

    const signAccountOp = this.transfer.signAccountOpController

    if (!signAccountOp) return

    const network = this.networks.networks.find(
      (n) => n.chainId === signAccountOp.accountOp.chainId
    )

    this.updateSelectedAccountPortfolio({
      networks: network ? [network] : undefined
    })
    this.emitUpdate()
  }

  /**
   * Sets the account picker up with a recovery phrase or private key, for the personalize
   * step to select and prepare its next account (`init`) - nothing is written yet. Replies
   * to `requestId` once set up.
   */
  async accountPickerSetInitParamsFromPrivateKeyOrSeedPhrase(
    {
      privKeyOrSeed,
      seedPassphrase
    }: {
      privKeyOrSeed: string
      seedPassphrase?: string | null
    },
    requestId?: string
  ) {
    const hdPathTemplate = BIP44_STANDARD_DERIVATION_TEMPLATE
    const keyIterator = new KeyIterator(privKeyOrSeed, seedPassphrase)
    await this.accountPicker.setInitParams({ keyIterator, hdPathTemplate })
    this.#replyToRequest(requestId)
  }

  /**
   * Sets the account picker up with a recovery phrase the user already saved, for the
   * personalize step to select and prepare its next account. One whose passphrase isn't saved
   * needs it from the user, and has it saved if they chose to. Replies to `requestId` once set up,
   * with `isWrongPassphrase` when the passphrase isn't the phrase's one.
   */
  async accountPickerSetInitParamsFromSavedSeed(
    {
      id,
      seedPassphrase,
      shouldSavePassphrase
    }: {
      id: string
      seedPassphrase?: string | null
      shouldSavePassphrase?: boolean
    },
    requestId?: string
  ) {
    let isSetUp = false
    let isWrongPassphrase = false
    await this.withStatus(
      'accountPickerSetInitParamsFromSavedSeed',
      async () => {
        const savedSeed = await this.keystore.getSavedSeed(id)
        const passphrase = savedSeed.seedPassphrase || seedPassphrase || null

        // Another passphrase would open other accounts, which this phrase's entry doesn't hold.
        // Saving it checks it too, so it isn't checked twice
        const isPassphraseCorrect =
          shouldSavePassphrase && passphrase && !savedSeed.seedPassphrase
            ? await this.keystore.saveSeedPassphrase(id, passphrase)
            : await this.keystore.isSeedPassphraseCorrect(id, passphrase)
        // Shown by the passphrase sheet, so not reported as an error
        if (!isPassphraseCorrect) {
          isWrongPassphrase = true
          return
        }

        await this.accountPicker.setInitParams({
          keyIterator: new KeyIterator(savedSeed.seed, passphrase),
          hdPathTemplate: savedSeed.hdPathTemplate
        })
        isSetUp = true
      },
      true
    )

    this.#replyToRequest(
      requestId,
      isSetUp || isWrongPassphrase ? undefined : 'Adding accounts from the recovery phrase failed',
      { isWrongPassphrase }
    )
  }

  async #accountPickerSetInitParamsFromPrivateKeys(privateKeys: string[]) {
    if (!privateKeys.length) {
      const message = 'Please enter at least one private key.'
      throw new EmittableError({ message, level: 'major', error: new Error(message) })
    }

    if (privateKeys.length > MAX_BULK_PRIVATE_KEYS) {
      const message = `You can import up to ${MAX_BULK_PRIVATE_KEYS} private keys at once. Please remove some and try again.`
      throw new EmittableError({ message, level: 'major', error: new Error(message) })
    }

    let keyIterator: KeyIterator
    try {
      // Trims the keys, strips the 0x prefix and drops duplicates before validating them
      keyIterator = new KeyIterator(privateKeys)
    } catch (error: any) {
      // The original error never includes the keys, so it is safe to report it
      const message =
        'One or more of the private keys you entered is not valid. Please check them and try again.'
      throw new EmittableError({ message, level: 'major', error })
    }

    await this.accountPicker.setInitParams({
      keyIterator,
      hdPathTemplate: BIP44_STANDARD_DERIVATION_TEMPLATE
    })
  }

  /**
   * Prepares the account picker with a list of private keys (bulk import). The key at position N
   * in the list is listed as the account at index N. Duplicates are dropped and the list is
   * limited to `MAX_BULK_PRIVATE_KEYS` keys. Replies to `requestId` once set up - the
   * personalize step selects and prepares every key's account.
   */
  async accountPickerSetInitParamsFromPrivateKeys(
    { privateKeys }: { privateKeys: string[] },
    requestId?: string
  ) {
    let isSetUp = false
    await this.withStatus(
      'accountPickerSetInitParamsFromPrivateKeys',
      async () => {
        await this.#accountPickerSetInitParamsFromPrivateKeys(privateKeys)
        isSetUp = true
      },
      true
    )

    this.#replyToRequest(requestId, isSetUp ? undefined : 'Importing the private keys failed')
  }

  /**
   * Creates a brand new recovery phrase and sets the account picker up with it, for the
   * personalize step to prepare its first account - nothing is written until the user
   * proceeds from there. The phrase is never sent to the UI - the user gets prompted to
   * write it down later, once the account holds funds.
   */
  async accountPickerSetInitParamsFromNewSeed(
    { extraEntropy }: { extraEntropy?: string },
    requestId?: string
  ) {
    let isSetUp = false
    await this.withStatus(
      'accountPickerSetInitParamsFromNewSeed',
      async () => {
        const tempSeed = await this.keystore.generateTempSeed({ extraEntropy })

        await this.accountPickerSetInitParamsFromPrivateKeyOrSeedPhrase({
          privKeyOrSeed: tempSeed.seed
        })
        isSetUp = true
      },
      true
    )

    // Replies to the UI directly: a screen that is not subscribed at that moment (e.g.
    // mid-transition on mobile) would miss the transient status and wait forever.
    this.#replyToRequest(requestId, isSetUp ? undefined : 'Creating the new account failed')
  }

  /**
   * Replies to the UI request behind a call (if there is one), so the UI can await it
   * instead of watching a transient status.
   */
  #replyToRequest(requestId?: string, error?: string, res?: unknown) {
    if (!requestId) return

    this.ui.message.sendUiMessage(
      error ? { requestId, ok: false, error } : { requestId, ok: true, res }
    )
  }

  /**
   * Turns max privacy on or off as a whole: the feature flags, the networks and the swap
   * providers. On leaves only Ethereum on and turns off every swap provider. Off turns on every
   * swap provider, but no network: a network that is off stays off until the user turns it on,
   * like any other. The RPCs the user picked stay as they are.
   */
  async setMaxPrivacy(isEnabled: boolean) {
    // Concurrent, as it changes nothing the other actions work with, so another action in
    // progress must not keep the user from changing their privacy
    await this.withStatus('setMaxPrivacy', () => this.#setMaxPrivacy(isEnabled), true)
  }

  async #setMaxPrivacy(isEnabled: boolean) {
    await this.swapAndBridge.initialLoadPromise

    const disabledSwapProviderIds = isEnabled
      ? this.swapAndBridge.swapProviders.map(({ id }) => id)
      : []
    // Without waiting for Swap & Bridge to refetch its chains, tokens and quote for the providers,
    // which is slow and is not part of changing the privacy
    await this.swapAndBridge.setDisabledSwapProviderIds(disabledSwapProviderIds, {
      shouldWaitForRefresh: false
    })
    if (isEnabled) await this.networks.disableAllNetworksExceptEthereum()
    // Last, so the UI sees max privacy on only once everything else is off
    await this.featureFlags.setMaxPrivacy(isEnabled)
  }

  destroy() {
    super.destroy()
    // Emptied as they're called, so a second call can't remove other listeners of the flags
    this.#featureFlagChangeUnsubscribes.splice(0).forEach((unsubscribe) => unsubscribe())
    this.#accountOpsFinalizedListeners.clear()
  }

  // includes the getters in the stringified instance
  toJSON() {
    return {
      ...this,
      ...super.toJSON()
    }
  }
}
