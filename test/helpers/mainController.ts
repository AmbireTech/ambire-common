import fetch from 'node-fetch'

import { EventEmitterRegistryController } from '@/controllers/eventEmitterRegistry/eventEmitterRegistry'

import { networks as predefinedNetworks } from '../../src/consts/networks'
import { AccountsController } from '../../src/controllers/accounts/accounts'
import { DappsController } from '../../src/controllers/dapps/dapps'
import { MainController } from '../../src/controllers/main/main'
import { NetworksController } from '../../src/controllers/networks/networks'
import { PhishingController } from '../../src/controllers/phishing/phishing'
import { PortfolioController } from '../../src/controllers/portfolio/portfolio'
import { StorageController } from '../../src/controllers/storage/storage'
import { KeystoreSigner } from '../../src/libs/keystoreSigner/keystoreSigner'
import { ComputeSha256 } from '../../src/libs/phishingList/phishingList'
import { LiFiAPI } from '../../src/services/lifi/api'
import { SocketV3API } from '../../src/services/socketv3/api'
import wait from '../../src/utils/wait'
import { relayerUrl, velcroUrl } from '../config'
import { produceMemoryStore } from '../helpers'
import { makeBundledPhishingListLoader } from './phishing'
import { mockUiManager } from './ui'

import type { FeatureFlags } from '../../src/consts/featureFlags'
import type {
  ExternalSignerControllers,
  Key,
  KeystoreSignerType
} from '../../src/interfaces/keystore'
import type { MainControllerOptions } from '../../src/interfaces/main'
import type { Platform } from '../../src/interfaces/platform'
import type { Storage } from '../../src/interfaces/storage'
export interface MakeMainControllerOpts {
  /** Mock `getAccountState` to return `[]`, skipping real RPC calls. Default: `true`. */
  skipAccountStateLoad?: boolean
  /** Don't instantiate `ContinuousUpdatesController`, avoiding lingering timers. Default: `true`. */
  skipContinuousUpdates?: boolean
  /**
   * Await `mainCtrl.initialLoadPromise` before returning. Set to `false` when
   * using fake timers so you can apply post-construction mocks first. Default: `true`.
   */
  awaitInitialLoad?: boolean
  /** Mock `portfolio.updateSelectedAccount` to a no-op, preventing real network calls on load. Default: `true`. */
  skipPortfolioUpdateOnLoad?: boolean
  /** Mock `domains.reverseLookup` to a no-op, preventing real domain resolution on load. Default: `true`. */
  skipDomainsResolveOnLoad?: boolean
  /** Don't update the app catalog on load. Default: `true`. */
  skipAppsFetchOnLoad?: boolean
  /** Don't fetch the portfolio blacklist on load. Default: `true`. */
  skipPortfolioFetchBlacklistOnLoad?: boolean
  /**
   * Mock the Swap & Bridge providers that fetch their supported chains over the network
   * (LiFi and Socket), returning the predefined networks instead. Default: `true`.
   */
  skipSwapSupportedChainsFetch?: boolean
  /**
   * Don't call `init()` on the dapps and phishing controllers, which load their data
   * lazily. Set to `true` only when the test asserts on the pre-init state. Default: `false`.
   */
  skipDappsAndPhishingInit?: boolean
  /**
   * Ask the dapps controller for the downloads of Explore (the app catalog and the trending tokens)
   * before its `init()`, as the app does on the first render of the dashboard. Set to `false` to
   * test the state before that. Default: `true`.
   */
  requestExploreDownloads?: boolean
  /** Override any `MainController` constructor params. */
  overrides?: {
    appVersion?: string
    platform?: Platform
    /** Saved as the choices of the user before the controller is created */
    featureFlags?: Partial<FeatureFlags>
    options?: Partial<MainControllerOptions>
    liFiApiKey?: string
    cowSwapApiKey?: string
    bungeeApiKey?: string
    uniswapApiKey?: string
    externalSignerControllers?: ExternalSignerControllers
    keystoreSigners?: Partial<{ [key in Key['type']]: KeystoreSignerType }>
    relayerUrl?: string
    velcroUrl?: string
    fetch?: any
    /** The phishing list the test app ships with. Default: an empty list. */
    getBundledPhishingList?: () => Promise<Uint8Array>
    /** The SHA-256 for the phishing list lookups. Default: the JS one. */
    computeSha256?: ComputeSha256
  }
}

export interface MakeMainControllerResult {
  mainCtrl: MainController
  storage: Storage
  /** The `StorageController` passed to `initialSetStorage`. Note: `mainCtrl.storage` is a separate instance wrapping the same underlying map. */
  storageCtrl: StorageController
  eventEmitterRegistry: EventEmitterRegistryController
  eventEmitter: ReturnType<typeof mockUiManager>['eventEmitter']
  getWindowId: ReturnType<typeof mockUiManager>['getWindowId']
}

export const makeMainController = async (
  initialSetStorage?: (storageCtrl: StorageController) => Promise<void> | void,
  opts: MakeMainControllerOpts = {}
): Promise<MakeMainControllerResult> => {
  const {
    skipAccountStateLoad = true,
    skipContinuousUpdates = true,
    awaitInitialLoad = true,
    skipPortfolioUpdateOnLoad = true,
    skipDomainsResolveOnLoad = true,
    skipAppsFetchOnLoad = true,
    skipPortfolioFetchBlacklistOnLoad = true,
    skipSwapSupportedChainsFetch = true,
    skipDappsAndPhishingInit = false,
    requestExploreDownloads = true,
    overrides = {}
  } = opts
  const eventEmitterRegistry = new EventEmitterRegistryController(() => null)

  const storage: Storage = produceMemoryStore()

  // Wrap in StorageController so the caller can pre-seed data via the high-level API.
  // We pass the same raw instance to MainController so both see the same data.
  const storageCtrl = new StorageController(storage)
  if (initialSetStorage) await initialSetStorage(storageCtrl)

  // Must be set up before MainController is constructed
  let accountStateSpy: jest.SpyInstance | undefined
  if (skipAccountStateLoad) {
    accountStateSpy = jest
      // @ts-expect-error
      .spyOn(AccountsController.prototype, 'updateAccountStates')
      .mockImplementation(async () => {
        await wait(1)
      })
  }

  // Stop all continuous updates to prevent interference with tests and avoid lingering timers after tests complete

  jest
    .spyOn(AccountsController.prototype, 'setViewOnlyAccountIdentitiesIfNeeded')
    .mockImplementation(async () => {
      await wait(1)
    })

  jest
    .spyOn(AccountsController.prototype, 'createSmartAccountIdentitiesIfNeeded')
    .mockImplementation(async () => {
      await wait(1)
    })

  jest.spyOn(PortfolioController.prototype, 'updateExchangeList').mockImplementation(async () => {
    await wait(1)
  })

  if (skipPortfolioFetchBlacklistOnLoad) {
    // @ts-expect-error
    jest.spyOn(PortfolioController.prototype, 'fetchBlacklist').mockImplementation(async () => {
      await wait(1)
    })
  }

  if (skipAppsFetchOnLoad) {
    jest.spyOn(DappsController.prototype, 'fetchAndUpdateDapps').mockImplementation(async () => {
      await wait(1)
    })
  }

  if (skipSwapSupportedChainsFetch) {
    // Uniswap and CoW Swap return a hardcoded list, so they don't need mocking
    const supportedChains = predefinedNetworks.map(({ chainId }) => ({ chainId: Number(chainId) }))
    jest.spyOn(LiFiAPI.prototype, 'getSupportedChains').mockImplementation(async function (
      this: LiFiAPI
    ) {
      this.supportedChains = supportedChains
      return supportedChains
    })
    jest.spyOn(SocketV3API.prototype, 'getSupportedChains').mockImplementation(async function (
      this: SocketV3API
    ) {
      this.supportedChains = supportedChains
      return supportedChains
    })
  }

  jest.spyOn(NetworksController.prototype, 'synchronizeNetworks').mockImplementation(async () => {
    await wait(1)
  })

  jest
    .spyOn(PhishingController.prototype, 'continuouslyUpdatePhishing')
    .mockImplementation(async () => {
      await wait(1)
    })

  // MainController takes no flags from its callers: like in the apps, the flags are the saved
  // choices of the user. Flags that a test saved itself win
  if (overrides.featureFlags) {
    const savedFlags = await storageCtrl.get('flags', {})
    await storageCtrl.set('flags', { ...overrides.featureFlags, ...savedFlags })
  }

  const { uiManager, eventEmitter, getWindowId } = mockUiManager()
  const mainCtrl = new MainController({
    appVersion: overrides.appVersion ?? '1.0.0',
    platform: overrides.platform ?? 'browser-webkit',
    storageAPI: storage,
    fetch: overrides.fetch ?? fetch,
    relayerUrl: overrides.relayerUrl ?? relayerUrl,
    velcroUrl: overrides.velcroUrl ?? velcroUrl,
    liFiApiKey: overrides.liFiApiKey ?? '',
    cowSwapApiKey: overrides.cowSwapApiKey ?? '',
    bungeeApiKey: overrides.bungeeApiKey ?? '',
    uniswapApiKey: overrides.uniswapApiKey ?? '',
    keystoreSigners: overrides.keystoreSigners ?? { internal: KeystoreSigner },
    externalSignerControllers: overrides.externalSignerControllers ?? {},
    uiManager,
    eventEmitterRegistry,
    privacyPoolsCircuitsBaseUrl: '',
    getBundledPhishingList: overrides.getBundledPhishingList ?? makeBundledPhishingListLoader(),
    computeSha256: overrides.computeSha256,
    options: {
      withContinuousUpdatesController: !skipContinuousUpdates,
      ...overrides.options
    }
  })

  // Disable simulation in requests' signAccountOps
  // @ts-expect-error
  mainCtrl.requests.shouldSimulateAccountOps = false

  // Applied synchronously before any async callbacks run, so the initial load
  // will use the mocked versions.
  if (skipPortfolioUpdateOnLoad) {
    mainCtrl.updateSelectedAccountPortfolio = jest.fn().mockResolvedValue(undefined)
  }
  if (skipDomainsResolveOnLoad) {
    mainCtrl.domains.reverseLookup = jest.fn().mockResolvedValue(undefined)
    mainCtrl.domains.batchReverseLookup = jest.fn().mockResolvedValue(undefined)
  }

  if (awaitInitialLoad) {
    await mainCtrl.initialLoadPromise
  }

  await mainCtrl.accounts.accountStateInitialLoadPromise
  accountStateSpy?.mockRestore()

  // Before the stored apps load, it only lets the load download the catalog, and lets the
  // trending tokens timer start
  if (requestExploreDownloads) mainCtrl.dapps.startExploreDownloads()

  if (!skipDappsAndPhishingInit) {
    await Promise.all([mainCtrl.dapps.init(), mainCtrl.phishing.init()])
  }

  return {
    mainCtrl,
    storage,
    storageCtrl,
    eventEmitterRegistry,
    eventEmitter,
    getWindowId
  }
}
