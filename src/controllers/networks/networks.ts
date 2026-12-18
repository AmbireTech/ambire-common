import EmittableError from '../../classes/EmittableError'
import {
  IRecurringTimeout,
  RecurringTimeout
} from '../../classes/recurringTimeout/recurringTimeout'
import { NETWORKS_UPDATE_INTERVAL } from '../../consts/intervals'
import { ETHEREUM_CHAIN_ID, networks as predefinedNetworks } from '../../consts/networks'
import { testnetNetworks as predefinedTestnetNetworks } from '../../consts/testnetNetworks'
import { IEventEmitterRegistryController, Statuses } from '../../interfaces/eventEmitter'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { Fetch } from '../../interfaces/fetch'
import {
  AddNetworkRequestParams,
  ChainId,
  INetworksController,
  Network,
  NetworkInfo,
  NetworkInfoLoading,
  RelayerNetworkConfigResponse
} from '../../interfaces/network'
import { RPCProvider } from '../../interfaces/provider'
import { IStorageController } from '../../interfaces/storage'
import {
  fetchNetworkPriceIds,
  getFeaturesByNetworkProperties,
  getLoadingNetworkInfo,
  getNetworkInfo,
  getNetworksUpdatedWithRelayerNetworks,
  getValidNetworks,
  is4337Enabled,
  isNetworkInfoPending,
  omitInvalidExplorerUrl
} from '../../libs/networks/networks'
import { relayerCall } from '../../libs/relayerCall/relayerCall'
import { Bundler } from '../../services/bundlers/bundler'
import EventEmitter from '../eventEmitter/eventEmitter'
import { onFeatureFlagChange } from '../featureFlags/onFeatureFlagChange'

export const STATUS_WRAPPED_METHODS = {
  addNetwork: 'INITIAL',
  updateNetwork: 'INITIAL'
} as const

/**
 * The networks a fresh install starts with: the predefined ones of the mode, the ones the Relayer
 * config has as `disabledByDefault` turned off.
 */
const getInitialNetworks = (mode: 'mainnet' | 'testnet'): Network[] =>
  (mode === 'mainnet' ? predefinedNetworks : predefinedTestnetNetworks).map(
    ({ disabledByDefault, ...network }) => ({ ...network, disabled: !!disabledByDefault })
  )

/**
 * Thrown when an update targets a chainId that isn't among the networks. Saving it anyway
 * would store a network without a chainId and features, which breaks every following update.
 * The chainId type and the updated fields are reported, so the crash report shows the caller.
 */
const getUnknownNetworkError = (chainId: ChainId, networkUpdate: Partial<Network>) => {
  const updatedFields = Object.keys(networkUpdate).join(', ')

  return new EmittableError({
    message: "We couldn't find this network, so its settings were not saved.",
    level: 'major',
    error: new Error(
      `settings: update of an unknown network, chainId: ${chainId} (${typeof chainId}), fields: ${updatedFields}`
    )
  })
}

/**
 * The NetworksController is responsible for managing networks. It handles both predefined networks and those
 * that users can add either through a dApp request or manually via the UI. This controller provides functions
 * for adding, updating, and removing networks.
 */
export class NetworksController extends EventEmitter implements INetworksController {
  // To enable testnet-only mode, pass defaultNetworksMode = 'testnet' when constructing the NetworksController in the MainController.
  // On a fresh installation of the extension, the testnetNetworks constants will be used to initialize the NetworksController.
  // Adding custom networks remains possible in testnet mode, as no network filtering is applied.
  defaultNetworksMode: 'mainnet' | 'testnet' = 'mainnet'

  #storage: IStorageController

  #fetch: Fetch

  #callRelayer: Function

  #featureFlags?: IFeatureFlagsController

  #featureFlagChangeUnsubscribes: (() => void)[] = []

  // Prevents race conditions in #refetchMissingPriceIds
  #priceIdsRefetchId = 0

  // Prevents race conditions in #refetchMissingBundlerSupport
  #bundlerSupportRefetchId = 0

  #networks: { [key: string]: Network } = {}

  statuses: Statuses<keyof typeof STATUS_WRAPPED_METHODS> = STATUS_WRAPPED_METHODS

  networkToAddOrUpdate: {
    chainId: Network['chainId']
    rpcUrl: string
    info?: NetworkInfoLoading<NetworkInfo>
  } | null = null

  // Prevents race conditions in setNetworkToAddOrUpdate
  #networkToAddOrUpdateRequestId = 0

  areNetworksFetchingFromRelayer: boolean = false

  #useTempProvider: (
    props: {
      rpcUrl: string
      chainId: bigint
    },
    callback: (provider: RPCProvider) => Promise<void>
  ) => Promise<void>

  /** Callback that gets called when adding or updating network */
  #onAddOrUpdateNetworks: (networks: Network[]) => void | Promise<void>

  #onReady: () => Promise<void>

  #isRelayerSyncAllowed?: () => Promise<boolean>

  // Holds the initial load promise, so that one can wait until it completes
  initialLoadPromise?: Promise<void>

  #updateWithRelayerNetworksInterval: IRecurringTimeout

  constructor({
    eventEmitterRegistry,
    defaultNetworksMode,
    storage,
    fetch,
    relayerUrl,
    useTempProvider,
    onAddOrUpdateNetworks,
    onReady,
    isRelayerSyncAllowed,
    featureFlags
  }: {
    eventEmitterRegistry?: IEventEmitterRegistryController
    defaultNetworksMode?: 'mainnet' | 'testnet'
    storage: IStorageController
    fetch: Fetch
    relayerUrl: string
    useTempProvider: (
      props: {
        rpcUrl: string
        chainId: bigint
      },
      callback: (provider: RPCProvider) => Promise<void>
    ) => Promise<void>
    onAddOrUpdateNetworks: (networks: Network[]) => void | Promise<void>
    onReady: () => Promise<void>
    /**
     * Whether the networks may be synced with the Relayer now. Lets the `MainController` hold the
     * sync back during onboarding, where the user may still turn it off. Allowed when left out.
     */
    isRelayerSyncAllowed?: () => Promise<boolean>
    featureFlags?: IFeatureFlagsController
  }) {
    super(eventEmitterRegistry)
    if (defaultNetworksMode) this.defaultNetworksMode = defaultNetworksMode
    this.#storage = storage
    this.#fetch = fetch
    this.#callRelayer = relayerCall.bind({ url: relayerUrl, fetch })
    this.#useTempProvider = useTempProvider
    this.#onAddOrUpdateNetworks = onAddOrUpdateNetworks
    this.#onReady = onReady
    this.#isRelayerSyncAllowed = isRelayerSyncAllowed
    this.#featureFlags = featureFlags
    if (featureFlags) {
      this.#featureFlagChangeUnsubscribes = [
        onFeatureFlagChange(featureFlags, 'tokenPrices', (isEnabled) =>
          this.#onTokenPricesFlagChange(isEnabled)
        ),
        onFeatureFlagChange(featureFlags, 'erc4337', (isEnabled) =>
          this.#onErc4337FlagChange(isEnabled)
        )
      ]
    }

    this.initialLoadPromise = this.#load().finally(() => {
      this.initialLoadPromise = undefined
    })

    /**
     * Schedules periodic network synchronization.
     *
     * This function ensures that the `synchronizeNetworks` method runs every 8 hours
     * to periodically refetch networks in case there are updates,
     * since the extension relies on the config from relayer.
     */
    this.#updateWithRelayerNetworksInterval = new RecurringTimeout(
      this.synchronizeNetworks.bind(this),
      NETWORKS_UPDATE_INTERVAL,
      this.emitError.bind(this)
    )
    if (this.defaultNetworksMode === 'mainnet') {
      this.#updateWithRelayerNetworksInterval.start()
    }
  }

  #isTokenPricesEnabled(): boolean {
    return this.#featureFlags?.isFeatureEnabled('tokenPrices') !== false
  }

  #isErc4337Enabled(): boolean {
    return this.#featureFlags?.isFeatureEnabled('erc4337') !== false
  }

  #onTokenPricesFlagChange(areTokenPricesEnabled: boolean) {
    // The "Token prices" feature of every network depends on the opt-out
    this.emitUpdate()

    if (!areTokenPricesEnabled) return

    this.#refetchMissingPriceIds().catch((error) =>
      this.emitError({
        level: 'silent',
        message: 'Failed to fetch the token price details of the custom networks.',
        error
      })
    )
  }

  #onErc4337FlagChange(isErc4337Enabled: boolean) {
    if (!isErc4337Enabled) return

    this.#refetchMissingBundlerSupport().catch((error) =>
      this.emitError({
        level: 'silent',
        message: 'Failed to check the bundler support of the custom networks.',
        error
      })
    )
  }

  /**
   * Custom networks added (or refreshed) while the user had opted out of ERC-4337 are left
   * without knowing whether a bundler supports them, as the bundler isn't asked then (see
   * `getNetworkInfo`). Asks it once the user opts back in, so that smart accounts can pay their
   * fees by themselves on these networks without having to re-add them.
   * Custom networks saved before bundler support was stored are asked too.
   */
  async #refetchMissingBundlerSupport() {
    await this.initialLoadPromise

    this.#bundlerSupportRefetchId += 1
    const refetchId = this.#bundlerSupportRefetchId

    // Predefined networks get it from the network config instead
    const networksWithoutBundlerSupport = Object.values(this.#networks).filter(
      (network) => !network.predefined && network.erc4337.hasBundlerSupport === undefined
    )
    if (!networksWithoutBundlerSupport.length) return

    const results = await Promise.all(
      networksWithoutBundlerSupport.map(async ({ chainId }) => ({
        chainId,
        hasBundlerSupport: await Bundler.isNetworkSupported(this.#fetch, chainId).catch((error) => {
          this.emitError({
            level: 'silent',
            message: `Failed to check the bundler support of network ${chainId}.`,
            error
          })
          return null
        })
      }))
    )

    // Opted out again or a newer refetch has started in the meantime
    if (refetchId !== this.#bundlerSupportRefetchId || !this.#isErc4337Enabled()) return

    const updatedNetworks = results.flatMap(({ chainId, hasBundlerSupport }) => {
      const stringChainId = chainId.toString()
      const storedNetwork = this.#networks[stringChainId]
      // The request failed, the network got removed or it got its bundler support meanwhile
      // (e.g. its RPC was checked)
      if (
        hasBundlerSupport === null ||
        !storedNetwork ||
        storedNetwork.erc4337.hasBundlerSupport !== undefined
      )
        return []

      const updatedNetwork: Network = {
        ...storedNetwork,
        erc4337: {
          ...storedNetwork.erc4337,
          enabled: is4337Enabled(hasBundlerSupport, storedNetwork),
          hasBundlerSupport
        }
      }
      this.#networks[stringChainId] = updatedNetwork

      return [updatedNetwork]
    })
    if (!updatedNetworks.length) return

    this.emitUpdate()
    await this.#storage.set('networks', this.#networks)
  }

  /**
   * Custom networks added (or refreshed) while the user had opted out of token prices
   * are left without the ids our price API looks them up by. Fetches them once the
   * user opts back in, so that the token prices on these networks start showing
   * without having to re-add the network.
   */
  async #refetchMissingPriceIds() {
    await this.initialLoadPromise

    this.#priceIdsRefetchId += 1
    const refetchId = this.#priceIdsRefetchId

    // Predefined networks get their ids from the network config instead
    const networksWithoutPriceIds = Object.values(this.#networks).filter(
      (network) => !network.predefined && (!network.platformId || !network.nativeAssetId)
    )
    if (!networksWithoutPriceIds.length) return

    const results = await Promise.all(
      networksWithoutPriceIds.map(async ({ chainId }) => ({
        chainId,
        priceIds: await fetchNetworkPriceIds(this.#fetch, chainId)
      }))
    )

    // Opted out again or a newer refetch has started in the meantime
    if (refetchId !== this.#priceIdsRefetchId || !this.#isTokenPricesEnabled()) return

    const updatedNetworks = results.flatMap(({ chainId, priceIds }) => {
      const stringChainId = chainId.toString()
      const storedNetwork = this.#networks[stringChainId]
      // Not supported by the price API, the request failed or the network got removed
      if (!priceIds || !storedNetwork) return []

      const updatedNetwork = { ...storedNetwork, ...priceIds }
      this.#networks[stringChainId] = updatedNetwork

      return [updatedNetwork]
    })
    if (!updatedNetworks.length) return

    this.emitUpdate()
    await this.#storage.set('networks', this.#networks)

    // Reloads the portfolio on these networks, so that their token prices show up
    // right away. Disabled networks are left out, because for them this callback
    // removes the network data instead.
    const enabledUpdatedNetworks = updatedNetworks.filter((network) => !network.disabled)
    if (enabledUpdatedNetworks.length) await this.#onAddOrUpdateNetworks(enabledUpdatedNetworks)
  }

  get isInitialized(): boolean {
    return !!Object.keys(this.#networks).length
  }

  get allNetworks(): Network[] {
    if (!Object.keys(this.#networks).length) {
      return getInitialNetworks(this.defaultNetworksMode)
    }

    const uniqueNetworksByChainId = Object.values(this.#networks)
      .sort((a, b) => +b.predefined - +a.predefined) // first predefined
      .filter((item, index, self) => self.findIndex((i) => i.chainId === item.chainId) === index) // unique by chainId (predefined with priority)

    // Read after the flags are loaded from storage, as `#load` awaits them before any network is set
    const areTokenPricesEnabled = this.#isTokenPricesEnabled()

    return uniqueNetworksByChainId.map((network) => {
      network.features = getFeaturesByNetworkProperties(
        {
          isSAEnabled: network.isSAEnabled,
          isOptimistic: network.isOptimistic ?? false,
          rpcNoStateOverride: network.rpcNoStateOverride,
          erc4337: network.erc4337,
          areContractsDeployed: network.areContractsDeployed,
          feeOptions: network.feeOptions,
          platformId: network.platformId,
          nativeAssetId: network.nativeAssetId,
          flagged: network.flagged ?? false,
          chainId: network.chainId,
          hasSingleton: network.hasSingleton
        },
        network,
        areTokenPricesEnabled
      )
      return network
    })
  }

  get networks(): Network[] {
    return this.allNetworks.filter((network) => !network.disabled)
  }

  get disabledNetworks(): Network[] {
    return this.allNetworks.filter((network) => network.disabled)
  }

  async getNetworksInStorage(): Promise<{ [key: string]: Network }> {
    const rawNetworksInStorage: { [key: string]: Network } = await this.#storage.get('networks', {})

    return getValidNetworks(rawNetworksInStorage)
  }

  /**
   * Loads the network configurations for the initial load.
   *
   * This method performs the following steps:
   * 1. Retrieves the latest network configurations from storage.
   * 2. Seeds the networks from storage, or from the predefined networks on a fresh
   *    install (instantiating the RPC providers via `#onReady` in that case).
   * 3. Persists the seeded networks and updates network features asynchronously.
   * 4. Triggers `synchronizeNetworks` in the BACKGROUND (not awaited) to merge the
   *    latest configuration from the Relayer.
   *
   * The relayer merge is intentionally not awaited so that `initialLoadPromise`
   * resolves with the stored networks immediately — keeping the relayer fetch off
   * the critical path of controllers that gate the mobile splash hide. The merge,
   * provider swap and portfolio reload for any changed networks all happen in
   * `synchronizeNetworks`.
   */
  async #load() {
    await this.#featureFlags?.initialLoadPromise

    // Step 1. Get latest storage (networksInStorage) and validate/normalize
    const networksInStorage = await this.getNetworksInStorage()

    // Step 2. Seed the networks from storage (or predefined on a fresh install).
    // The relayer refresh is intentionally NOT awaited here (see Step 4) so that
    // the initial load resolves immediately with the stored networks. This keeps
    // the relayer fetch (/v2/config/networks, up to a 5s timeout) off the critical
    // path of controllers that await `initialLoadPromise` (accounts →
    // selectedAccount), which on mobile gate the splash hide.
    if (!Object.keys(networksInStorage).length) {
      this.#networks = getInitialNetworks(this.defaultNetworksMode).reduce(
        (acc, network) => {
          acc[network.chainId.toString()] = network
          return acc
        },
        {} as { [key: string]: Network }
      )
      // Instantiate the RPC providers from the seeded networks before resolving.
      await this.#onReady()
    } else {
      // Only https explorer URLs are kept, as links are built from them
      this.#networks = Object.fromEntries(
        Object.values(networksInStorage).map((network) => [
          network.chainId.toString(),
          omitInvalidExplorerUrl(network)
        ])
      )
    }

    this.emitUpdate()
    await this.#storage.set('networks', this.#networks)

    // Step 3: Update networks features asynchronously
    this.#updateNetworkFeatures(this.#networks)

    // Step 4: Refresh from the Relayer in the background (RPC URLs may have
    // changed). `synchronizeNetworks` merges the relayer config, swaps providers
    // and reloads the portfolio for any changed networks, and toggles
    // `areNetworksFetchingFromRelayer` so the dashboard can hold the balance in a
    // loading state until the fresh data lands. Not awaited so `initialLoadPromise`
    // resolves now. (Skipped in testnet mode by `synchronizeNetworks` itself.)
    this.synchronizeNetworks().catch((error) =>
      this.emitError({
        level: 'silent',
        message: 'Failed to refresh the networks configuration from the Relayer.',
        error
      })
    )
  }

  /**
   * Processes network updates, finalizes changes, and updates network features asynchronously.
   * Used for periodically network synchronization. Skipped while `isRelayerSyncAllowed` says no,
   * e.g. during onboarding, which keeps the predefined networks until then.
   */
  async synchronizeNetworks() {
    if (this.defaultNetworksMode === 'testnet') return
    if (this.#featureFlags?.isFeatureEnabled('networkConfig') === false) return

    this.areNetworksFetchingFromRelayer = true
    this.emitUpdate()

    try {
      // Checked after the flag is set, as the UI holds the balance back from the start of a sync
      if (this.#isRelayerSyncAllowed && !(await this.#isRelayerSyncAllowed())) return

      // Process updates (merge Relayer data and apply rules)
      const { mergedNetworks, updatedNetworkChainIds } = await this.mergeRelayerNetworks(
        this.#networks
      )

      // Finalize updates
      this.#networks = mergedNetworks
      this.emitUpdate()
      await this.#storage.set('networks', this.#networks)

      // We must call this after merging the local networks with the ones from the Relayer
      // to ensure that RPC providers of newly enabled networks are instantiated.
      // Awaited so `areNetworksFetchingFromRelayer` stays true until the portfolio
      // reload triggered by the updated RPCs has finished — otherwise the flag would
      // flip to false before the reload re-enters its loading state, briefly exposing
      // a balance (and warnings) computed from the old RPCs that were potentially being replaced.
      if (updatedNetworkChainIds.length) {
        await this.#onAddOrUpdateNetworks(
          this.allNetworks.filter((n) => updatedNetworkChainIds.includes(n.chainId))
        )
      }
      // Asynchronously update network features
      this.#updateNetworkFeatures(mergedNetworks)
    } finally {
      this.areNetworksFetchingFromRelayer = false
      this.emitUpdate()
    }
  }

  /**
   * Merges locally stored networks with those fetched from the Relayer.
   *
   * This function ensures that networks retrieved from the Relayer are properly merged
   * with existing stored networks, keeping track of configuration versions and handling
   * predefined networks appropriately. It also ensures that the latest RPC URLs are
   * maintained and applies special-case handling where needed.
   *
   * ### Functionality:
   * 1. Fetches the latest network configurations from the Relayer.
   * 2. Maps and merges the fetched networks with those stored locally.
   * 3. If a network does not exist in storage, it is added from the Relayer.
   * 4. If a network is predefined but has an outdated configuration, it is updated.
   * 5. Ensures RPC URLs are combined uniquely across sources.
   * 6. Removes predefined flags if a predefined network is removed by the Relayer.
   * 7. Applies special handling for networks like Odyssey.
   *
   */
  async mergeRelayerNetworks(currentNetworks: { [key: string]: Network }): Promise<{
    mergedNetworks: { [key: string]: Network }
    updatedNetworkChainIds: Network['chainId'][]
  }> {
    if (this.#featureFlags?.isFeatureEnabled('networkConfig') === false) {
      return { mergedNetworks: currentNetworks, updatedNetworkChainIds: [] }
    }

    let relayerNetworks: RelayerNetworkConfigResponse = {}
    try {
      const res = await Promise.race([
        this.#callRelayer('/v2/config/networks'),
        new Promise((_, reject) => {
          setTimeout(
            () => reject(new Error('Relayer call to /v2/config/networks timed out after 5000ms')),
            5000
          )
        })
      ])
      relayerNetworks = res.data.extensionConfigNetworks

      return getNetworksUpdatedWithRelayerNetworks(currentNetworks, relayerNetworks)
    } catch (e: any) {
      console.error('Failed to fetch networks from the Relayer', e)
    }

    return {
      mergedNetworks: currentNetworks,
      updatedNetworkChainIds: []
    }
  }

  /**
   * Updates network features asynchronously if needed.
   */
  async #updateNetworkFeatures(finalNetworks: { [key: string]: Network }) {
    const updatePromises = Object.values(finalNetworks).map(async (network) => {
      // The RPC of a network the user turned off must not be called. Once it's enabled
      // again, its info is refreshed on the next run (on load or after the Relayer sync)
      if (network.disabled) return
      if (network.isSAEnabled) return

      if (
        network.lastUpdatedNetworkInfo &&
        Date.now() - network.lastUpdatedNetworkInfo <= 24 * 60 * 60 * 1000
      )
        return

      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      this.#useTempProvider(
        {
          chainId: network.chainId,
          rpcUrl: network.selectedRpcUrl
        },
        async (provider) => {
          await getNetworkInfo(
            this.#fetch,
            network.chainId,
            provider,
            async (info) => {
              if (isNetworkInfoPending(info)) return

              // If RPC is flagged there might be an issue with the RPC
              // this information will fail to return
              // and we dont want to update lastUpdatedNetworkInfo
              const chainId = network.chainId.toString()
              if (info.flagged || !this.#networks[chainId]) return
              this.#networks[chainId] = {
                ...this.#networks[chainId],
                ...(info as NetworkInfo),
                lastUpdatedNetworkInfo: Date.now()
              }

              await this.#storage.set('networks', this.#networks)

              this.emitUpdate()
            },
            network,
            this.#isTokenPricesEnabled(),
            this.#isErc4337Enabled()
          )
        }
      )
    })

    await Promise.all(updatePromises)
  }

  async setNetworkToAddOrUpdate(
    networkToAddOrUpdate: {
      chainId: Network['chainId']
      rpcUrl: string
    } | null = null
  ) {
    this.#networkToAddOrUpdateRequestId += 1
    const requestId = this.#networkToAddOrUpdateRequestId

    if (!networkToAddOrUpdate) {
      this.networkToAddOrUpdate = null
      this.emitUpdate()
      return
    }

    // Seeded so the very first emission already carries the loading shape, instead of the
    // UI rendering a frame of "?" rows before the probes report in.
    this.networkToAddOrUpdate = {
      ...networkToAddOrUpdate,
      info: getLoadingNetworkInfo(networkToAddOrUpdate.chainId)
    }
    this.emitUpdate()

    await this.initialLoadPromise

    await this.#useTempProvider(
      { chainId: networkToAddOrUpdate.chainId, rpcUrl: networkToAddOrUpdate.rpcUrl },
      async (provider) => {
        await getNetworkInfo(
          this.#fetch,
          networkToAddOrUpdate.chainId,
          provider,
          (info) => {
            if (requestId !== this.#networkToAddOrUpdateRequestId) return
            if (!this.networkToAddOrUpdate) return

            this.networkToAddOrUpdate = { ...this.networkToAddOrUpdate, info }
            this.emitUpdate()
          },
          this.#networks[networkToAddOrUpdate.chainId.toString()],
          this.#isTokenPricesEnabled(),
          this.#isErc4337Enabled()
        )
      }
    )
  }

  async #addNetwork(network: AddNetworkRequestParams) {
    await this.initialLoadPromise
    // The redundant-looking `info` check is what narrows `networkToAddOrUpdate` below
    if (!this.networkToAddOrUpdate?.info || isNetworkInfoPending(this.networkToAddOrUpdate.info)) {
      throw new EmittableError({
        message: "We're still checking this network. Please wait a moment and try again.",
        level: 'expected',
        error: new Error('settings: addNetwork called before the network info was resolved')
      })
    }

    const chainIds = this.allNetworks.map((net) => net.chainId)
    // make sure the id and chainId of the network are unique
    if (chainIds.indexOf(BigInt(network.chainId)) !== -1) {
      throw new EmittableError({
        message: 'The network you are trying to add has already been added.',
        level: 'expected',
        error: new Error('settings: addNetwork chain already added (duplicate id/chainId)')
      })
    }

    const info = { ...(this.networkToAddOrUpdate.info as NetworkInfo) }
    const { feeOptions } = info

    // @ts-expect-error delete is ok
    delete info.feeOptions
    this.#networks[network.chainId.toString()] = omitInvalidExplorerUrl({
      ...network,
      ...info,
      feeOptions,
      features: getFeaturesByNetworkProperties(info, undefined, this.#isTokenPricesEnabled()),
      predefined: false,
      has7702: false
    })

    void this.#onAddOrUpdateNetworks([this.#networks[network.chainId.toString()]!])

    await this.#storage.set('networks', this.#networks)
    this.networkToAddOrUpdate = null
    this.emitUpdate()
  }

  async addNetwork(network: AddNetworkRequestParams) {
    await this.withStatus('addNetwork', () => this.#addNetwork(network))
  }

  /**
   * Rejects an update of a network that doesn't exist. Like a finished update, it clears
   * `networkToAddOrUpdate`, so the info fetched for this update isn't left for a later one.
   */
  #rejectUnknownNetwork(chainId: ChainId, networkUpdate: Partial<Network>): never {
    this.networkToAddOrUpdate = null
    throw getUnknownNetworkError(chainId, networkUpdate)
  }

  async #updateNetwork(network: Partial<Network>, chainId: ChainId, skipUpdate?: boolean) {
    await this.initialLoadPromise

    if (!Object.keys(network).length) return

    const networkData = this.allNetworks.find((n) => n.chainId === chainId)
    if (!networkData) this.#rejectUnknownNetwork(chainId, network)

    const changedNetwork: Network = Object.keys(network).reduce((acc, key) => {
      // No need to save unchanged networks. Here we filter the networks that are the same as the ones in the storage.
      if (network[key as keyof Network] === networkData[key as keyof Network]) return acc

      return { ...acc, [key]: network[key as keyof Network] }
    }, {} as Network)

    // Update the networks with the incoming new values. An empty explorer URL removes the explorer.
    const updatedNetwork = omitInvalidExplorerUrl({ ...networkData, ...changedNetwork })
    // The RPCs the user removed are no longer theirs to show. Anything but a list (e.g. from
    // another device's data) would break every later update of the network, so it's dropped
    if (!Array.isArray(updatedNetwork.userRpcUrls)) {
      delete updatedNetwork.userRpcUrls
    } else {
      updatedNetwork.userRpcUrls = updatedNetwork.userRpcUrls.filter((rpcUrl) =>
        updatedNetwork.rpcUrls.includes(rpcUrl)
      )
    }
    this.#networks[chainId.toString()] = updatedNetwork

    await this.#storage.set('networks', this.#networks)

    if (!skipUpdate) void this.#onAddOrUpdateNetworks([this.#networks[chainId.toString()]!])

    const checkRPC = async (
      networkToAddOrUpdate: {
        chainId: bigint
        rpcUrl: string
        info?: NetworkInfoLoading<NetworkInfo> | undefined
      } | null
    ) => {
      if (changedNetwork.selectedRpcUrl) {
        const stringChainId = chainId.toString()
        if (!this.#networks[stringChainId]) return

        // The info may be left over from another network's update, or from another RPC of this
        // network (e.g. one entered in the network settings and not saved), so it's applied
        // only when it was fetched through the RPC being selected
        if (
          networkToAddOrUpdate?.chainId === chainId &&
          networkToAddOrUpdate.rpcUrl === changedNetwork.selectedRpcUrl &&
          networkToAddOrUpdate.info &&
          Object.values(networkToAddOrUpdate.info).every((prop) => prop !== 'LOADING')
        ) {
          const info = { ...(networkToAddOrUpdate.info as NetworkInfo) }
          const { feeOptions } = info

          delete (info as any).feeOptions
          this.#networks[stringChainId] = {
            ...this.#networks[stringChainId],
            ...info,
            ...feeOptions
          }

          await this.#storage.set('networks', this.#networks)

          this.emitUpdate()
          return
        }

        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        this.#useTempProvider(
          {
            chainId,
            rpcUrl: changedNetwork.selectedRpcUrl
          },
          async (provider) => {
            await getNetworkInfo(
              this.#fetch,
              chainId,
              provider,
              async (info) => {
                if (isNetworkInfoPending(info)) return

                const { feeOptions } = info as NetworkInfo

                delete (info as any).feeOptions
                this.#networks[stringChainId] = {
                  ...(this.#networks[stringChainId] as Network),
                  ...(info as NetworkInfo),
                  ...feeOptions
                }

                await this.#storage.set('networks', this.#networks)

                this.emitUpdate()
              },
              this.#networks[stringChainId],
              this.#isTokenPricesEnabled(),
              this.#isErc4337Enabled()
            )
          }
        )
      }
    }

    // Do not wait the rpc validation in order to complete the execution of updateNetwork
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    checkRPC(this.networkToAddOrUpdate)
    this.networkToAddOrUpdate = null

    if (!skipUpdate) this.emitUpdate()
  }

  async updateNetwork(network: Partial<Network>, chainId: ChainId) {
    await this.withStatus('updateNetwork', () => this.#updateNetwork(network, chainId))
  }

  async #updateNetworks(network: Partial<Network>, chainIds: ChainId[]) {
    // `allNetworks` falls back to the predefined networks until the stored ones are loaded
    await this.initialLoadPromise

    // Validated upfront, as the networks below are updated in parallel and an unknown
    // chainId would leave the others saved, but without RPC providers and a UI update
    const knownChainIds = new Set(this.allNetworks.map((n) => n.chainId))
    const unknownChainId = chainIds.find((chainId) => !knownChainIds.has(chainId))
    if (unknownChainId !== undefined) this.#rejectUnknownNetwork(unknownChainId, network)

    await Promise.all(chainIds.map((chainId) => this.#updateNetwork(network, chainId, true)))
    void this.#onAddOrUpdateNetworks(this.allNetworks.filter((n) => chainIds.includes(n.chainId)))
    this.emitUpdate()
  }

  async updateNetworks(network: Partial<Network>, chainIds: ChainId[]) {
    await this.withStatus('updateNetwork', () => this.#updateNetworks(network, chainIds))
  }

  /**
   * Turns off every network but Ethereum, and turns Ethereum on if it's off (for max privacy).
   * Does nothing when there is no Ethereum (in testnet mode), as the wallet can't work without
   * any network.
   *
   * Not wrapped in `withStatus`: it's a step of `MainController.setMaxPrivacy`, which tracks its
   * own status, and `withStatus` would skip it while another change of the networks is running,
   * leaving max privacy on with the other networks still on.
   */
  async disableAllNetworksExceptEthereum() {
    await this.initialLoadPromise

    const ethereum = this.allNetworks.find(({ chainId }) => chainId === ETHEREUM_CHAIN_ID)
    if (!ethereum) return

    if (ethereum.disabled) await this.#updateNetwork({ disabled: false }, ETHEREUM_CHAIN_ID)

    const chainIdsToDisable = this.networks
      .filter(({ chainId }) => chainId !== ETHEREUM_CHAIN_ID)
      .map(({ chainId }) => chainId)
    if (chainIdsToDisable.length) await this.#updateNetworks({ disabled: true }, chainIdsToDisable)
  }

  /**
   * Bulk-adds networks coming from another device. A network whose chainId is already
   * here gets overridden, the rest of the networks stay untouched. The Colibri
   * setting is not synced, each device keeps its own.
   */
  async mergeNetworks(networks: Network[]) {
    await this.initialLoadPromise

    if (!networks.length) return

    networks.forEach((network) => {
      const chainId = network.chainId.toString()
      this.#networks[chainId] = omitInvalidExplorerUrl({
        ...network,
        isColibriEnabled: this.#networks[chainId]?.isColibriEnabled
      })
    })

    await this.#storage.set('networks', this.#networks)

    const mergedChainIds = networks.map((network) => network.chainId)
    void this.#onAddOrUpdateNetworks(
      this.allNetworks.filter((network) => mergedChainIds.includes(network.chainId))
    )
    this.emitUpdate()
  }

  /**
   * @deprecated - users can no longer remove networks from the UI
   */
  async removeNetwork(chainId: ChainId) {
    await this.initialLoadPromise

    if (!this.#networks[chainId.toString()]) return
    delete this.#networks[chainId.toString()]
    await this.#storage.set('networks', this.#networks)
    this.emitUpdate()
  }

  destroy() {
    super.destroy()
    this.#featureFlagChangeUnsubscribes.forEach((unsubscribe) => unsubscribe())
    this.#featureFlagChangeUnsubscribes = []
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      isInitialized: this.isInitialized,
      networks: this.networks,
      disabledNetworks: this.disabledNetworks,
      allNetworks: this.allNetworks
    }
  }
}
