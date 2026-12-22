import { Contract } from 'ethers'

import { IEventEmitterRegistryController, Statuses } from '../../interfaces/eventEmitter'
import { Network } from '../../interfaces/network'
import { IProvidersController, RPCProvider, RPCProviders } from '../../interfaces/provider'
import { IStorageController } from '../../interfaces/storage'
import { ITokenPricesController } from '../../interfaces/tokenPrices'
import { getAccountOpBalanceChanges } from '../../libs/accountOp/balanceChanges'
import { isMevProtectionSupported } from '../../libs/mevProtection/mevProtection'
import { getProviderBatchMaxCount } from '../../libs/networks/networks'
import { GetOptions, Portfolio, TokenResult } from '../../libs/portfolio'
import {
  WALLET_STAKING_CHAIN_ID,
  xWalletShareValueCache
} from '../../libs/walletStaking/shareValue'
import {
  createMevProtectionClient,
  getProviderConnectionUrl,
  getRpcProvider,
  MevProtectionClient
} from '../../services/provider'
import { getDebugTraceTransaction } from '../../utils/debugTransaction'
import EventEmitter from '../eventEmitter/eventEmitter'

import type { BalanceChangesReceipt } from '../../libs/accountOp/balanceChanges'
const STATUS_WRAPPED_METHODS = {
  toggleBatching: 'INITIAL'
} as const

const RANDOM_ADDRESS = '0x0000000000000000000000000000000000000001'

const batchMaxSize = 24576

/**
 * The ProvidersController manages RPC providers, enabling the extension to communicate with the blockchain.
 * Each enabled network requires an initialized JsonRpcProvider, and the provider must be reinitialized whenever network.selectedRpcUrl changes.
 * Disabled networks never get a provider, so nothing that reads `providers` can call their RPC.
 */
export class ProvidersController extends EventEmitter implements IProvidersController {
  #storage: IStorageController

  #getNetworks: () => Network[]

  #sendUiMessage: (params: {}) => void

  #tokenPrices?: ITokenPricesController

  #providers: RPCProviders = {}

  #providersProxy: RPCProviders

  /**
   * Send-only clients of the networks that have an MEV protection service set up
   * (`network.mevProtectionRpcUrl`). Kept private, as their URLs may carry the user's own settings
   */
  #mevProtectionClients: {
    [chainId: string]: { rpcUrl: string; client: MevProtectionClient } | undefined
  } = {}

  #providerInitPromises: {
    [chainId: string]:
      | {
          connectionUrl: string
          promise: Promise<void>
        }
      | undefined
  } = {}

  #scheduledResolveAssetInfoActions: {
    [chainId: string]:
      | {
          promise: Promise<any>
          data: { callback: Function; address: string }[]
        }
      | undefined
  } = {}

  // Holds the initial load promise, so that one can wait until it completes
  initialLoadPromise?: Promise<void>

  isBatchingEnabled = true

  statuses: Statuses<keyof typeof STATUS_WRAPPED_METHODS> = STATUS_WRAPPED_METHODS

  constructor({
    storage,
    getNetworks,
    sendUiMessage,
    eventEmitterRegistry,
    tokenPrices
  }: {
    storage: IStorageController
    getNetworks: () => Network[]
    sendUiMessage: (params: {}) => void
    eventEmitterRegistry?: IEventEmitterRegistryController
    /** Prices the tokens whose info is looked up; without it they are left unpriced */
    tokenPrices?: ITokenPricesController
  }) {
    super(eventEmitterRegistry)
    this.#storage = storage
    this.#getNetworks = getNetworks
    this.#sendUiMessage = sendUiMessage
    this.#tokenPrices = tokenPrices

    /**
     * Proxy over the providers map that:
     * - Lazily initializes a provider when the chainId of an enabled network is accessed
     * - Removes and destroys providers for networks no longer in allNetworks
     * - Emits updates only when the providers set actually changes
     */
    this.#providersProxy = new Proxy(this.#providers, {
      get: (target, prop, receiver) => {
        try {
          // Handle only numeric chainIds for temporary providers.
          // Any other property (e.g. toJSON) is forwarded to the target without triggering proxy logic.
          if (isNaN(Number(prop))) return Reflect.get(target, prop, receiver)
          // forwarded to the target without triggering proxy logic while ctrl is still loading.
          if (!!this.initialLoadPromise) return Reflect.get(target, prop, receiver)

          if (prop in target) {
            return Reflect.get(target, prop, receiver)
          }

          const chainId = BigInt(prop.toString())
          const network = getNetworks().find((n) => n.chainId === chainId)
          if (network && !network.disabled) void this.#autoInitProvider(chainId)
        } catch (error) {
          console.error(`Failed to auto set provider for chainId: ${prop.toString()}`, error)
        }

        return Reflect.get(target, prop, receiver)
      },

      set: (target, prop, value, receiver) => {
        return Reflect.set(target, prop, value, receiver)
      },

      deleteProperty: (target, prop) => {
        return Reflect.deleteProperty(target, prop)
      },

      has: (target, prop) => {
        return Reflect.has(target, prop)
      },

      ownKeys: (target) => {
        return Reflect.ownKeys(target)
      },

      getOwnPropertyDescriptor: (target, prop) => {
        return Reflect.getOwnPropertyDescriptor(target, prop)
      }
    })

    this.initialLoadPromise = this.#load().finally(() => {
      this.initialLoadPromise = undefined
    })
  }

  get providers(): RPCProviders {
    return this.#providersProxy
  }

  async #load() {
    const storageIsBatchingEnabled = await this.#storage.get(
      'isBatchingEnabled',
      this.isBatchingEnabled
    )

    this.isBatchingEnabled = storageIsBatchingEnabled
    this.emitUpdate()
  }

  async init({ networks }: { networks: Network[] }) {
    await this.initialLoadPromise

    await Promise.all(networks.filter((n) => !n.disabled).map((n) => this.syncProvider(n)))
    this.emitUpdate()
  }

  async #autoInitProvider(chainId: bigint, rpcUrl?: string) {
    const network = this.#getNetworks().find((n) => n.chainId === chainId)

    if (network) {
      await this.syncProvider(network)
    } else if (rpcUrl) {
      this.#providers[chainId.toString()] = getRpcProvider([rpcUrl], chainId, rpcUrl)
    }

    this.emitUpdate()
  }

  /**
   * Creates the provider of the network, or replaces it if its RPC url changed. A disabled
   * network gets its provider removed instead, as its RPC must not be called.
   */
  async syncProvider(network: Network, opts?: { forceUpdate: boolean }) {
    const { forceUpdate = false } = opts || {}
    const stringChainId = network.chainId.toString()

    if (network.disabled) {
      // A provider that is still being created would otherwise be added after the removal
      await this.#providerInitPromises[stringChainId]?.promise.catch(() => {})
      this.removeProvider(network.chainId)
      return
    }

    const provider = this.#providers[stringChainId]
    const providerConnectionUrl = getProviderConnectionUrl(network)
    const isRpcUrlChanged = provider?._getConnection().url !== providerConnectionUrl

    if (provider && !isRpcUrlChanged && !forceUpdate) return

    const initPromise = this.#providerInitPromises[stringChainId]
    if (initPromise) {
      await initPromise.promise.catch(() => {})

      const initializedProvider = this.#providers[stringChainId]
      if (
        initializedProvider &&
        initializedProvider._getConnection().url === providerConnectionUrl &&
        !forceUpdate
      ) {
        return
      }
    }

    const nextInitPromise = (async () => {
      const oldRPC = this.#providers[stringChainId]
      const batchMaxCount = this.isBatchingEnabled
        ? getProviderBatchMaxCount(network, network.selectedRpcUrl)
        : 1

      let nextProvider: RPCProvider

      try {
        if (oldRPC) oldRPC.destroy()
        delete this.#providers[stringChainId]
      } catch (error: any) {
        if (error?.message !== 'provider destroyed; cancelled request') {
          this.emitError({ error, message: error.message, level: 'silent', sendCrashReport: true })
        }
      }

      try {
        nextProvider = getRpcProvider(network.rpcUrls, network.chainId, network.selectedRpcUrl, {
          batchMaxCount,
          batchMaxSize: network.rpcNoStateOverride ? batchMaxSize : undefined
        })
      } catch (error: any) {
        this.emitError({
          error,
          message: `Failed to initialize provider for ${network.name}`,
          level: 'major',
          sendCrashReport: true
        })
        nextProvider = getRpcProvider(network.rpcUrls, network.chainId, network.selectedRpcUrl, {
          batchMaxCount,
          batchMaxSize: network.rpcNoStateOverride ? batchMaxSize : undefined
        })
      }

      this.#providers[stringChainId] = nextProvider
      this.#providers[stringChainId].isWorking = true
      this.#providers[stringChainId]!.batchMaxCount = batchMaxCount
    })()

    this.#providerInitPromises[stringChainId] = {
      connectionUrl: providerConnectionUrl,
      promise: nextInitPromise
    }

    try {
      await nextInitPromise
    } finally {
      if (this.#providerInitPromises[stringChainId]?.promise === nextInitPromise) {
        delete this.#providerInitPromises[stringChainId]
      }
    }
  }

  updateProviderIsWorking(chainId: bigint, isWorking: boolean) {
    const provider = this.providers[chainId.toString()]
    if (!provider) return
    if (provider.isWorking === isWorking) return

    provider.isWorking = isWorking
    this.emitUpdate()
  }

  removeProvider(chainId: bigint) {
    delete this.#mevProtectionClients[chainId.toString()]
    if (!this.#providers[chainId.toString()]) return

    this.#providers[chainId.toString()]?.destroy()
    delete this.#providers[chainId.toString()]
    this.emitUpdate()
  }

  /**
   * The client to send signed raw transactions through, when the network has a private
   * sending service set up. Created on first use and replaced when its URL changes.
   * Only `eth_sendRawTransaction` (and checks around it) should go through it: MEV protection
   * services may refuse every other request, e.g. `eth_call`.
   */
  getMevProtectionClient(chainId: bigint): MevProtectionClient | undefined {
    const stringChainId = chainId.toString()
    const network = this.#getNetworks().find((n) => n.chainId === chainId)
    // Not applied on networks it isn't offered on, as the user can't see or turn it off there
    const isApplied = !!network && !network.disabled && isMevProtectionSupported(chainId)
    const mevProtectionRpcUrl = isApplied ? network.mevProtectionRpcUrl : undefined

    if (!mevProtectionRpcUrl) {
      delete this.#mevProtectionClients[stringChainId]
      return undefined
    }

    const existing = this.#mevProtectionClients[stringChainId]
    if (existing && existing.rpcUrl === mevProtectionRpcUrl) return existing.client

    const client = createMevProtectionClient(mevProtectionRpcUrl)
    this.#mevProtectionClients[stringChainId] = { rpcUrl: mevProtectionRpcUrl, client }

    return client
  }

  toggleBatching() {
    return this.withStatus('toggleBatching', async () => {
      this.isBatchingEnabled = !this.isBatchingEnabled
      await this.#storage.set('isBatchingEnabled', this.isBatchingEnabled)

      await Promise.all(this.#getNetworks().map((n) => this.syncProvider(n, { forceUpdate: true })))
      this.emitUpdate()
    })
  }

  async useTempProvider(
    {
      rpcUrl,
      chainId
    }: {
      rpcUrl: string
      chainId: bigint
    },
    callback: (provider: RPCProvider) => Promise<void>
  ) {
    const network = this.#getNetworks().find((n) => n.chainId === chainId)
    const batchMaxCount =
      this.isBatchingEnabled && network
        ? getProviderBatchMaxCount(network, network.selectedRpcUrl)
        : 1

    const provider: RPCProvider = getRpcProvider([rpcUrl], chainId, rpcUrl, {
      batchMaxCount,
      batchMaxSize: network?.rpcNoStateOverride ? batchMaxSize : undefined
    })
    provider.isWorking = true
    provider.batchMaxCount = batchMaxCount

    await callback(provider)
    try {
      provider.destroy()
    } catch (error: any) {
      // Ignore errors — the provider have already been destroyed inside the callback.
    }
  }

  async callProviderAndSendResToUi(
    {
      chainId,
      method,
      args
    }: {
      chainId: bigint
      method: keyof RPCProvider
      args: unknown[]
    },
    requestId: string
  ) {
    const network = this.#getNetworks().find((n) => n.chainId === chainId)
    // Expected, as disabled networks have no provider, so it isn't reported as an error
    if (network?.disabled) {
      return this.#sendUiMessage({
        requestId,
        ok: false,
        error: `${network.name} is turned off`
      })
    }

    const provider = this.providers[chainId.toString()]
    if (!provider) {
      this.emitError({
        error: new Error('callProviderAndSendResToUi: provider not found'),
        message: 'Provider not found',
        level: 'silent'
      })

      return this.#sendUiMessage({
        requestId,
        ok: false,
        error: 'Provider not found'
      })
    }

    const fn = provider[method]

    if (typeof fn !== 'function') {
      this.emitError({
        error: new Error('callProviderAndSendResToUi: not a valid provider method'),
        message: `${method} is not a valid JsonRpcProvider method`,
        level: 'silent'
      })

      return this.#sendUiMessage({
        requestId,
        ok: false,
        error: `${method} is not a valid JsonRpcProvider method`
      })
    }

    try {
      const result = await (fn as Function).apply(provider, args)

      this.#sendUiMessage({
        requestId,
        ok: true,
        res: result
      })
    } catch (error: any) {
      this.emitError({ error, message: error.message, level: 'major' })
      this.#sendUiMessage({
        requestId,
        ok: false,
        error: error.message
      })
    }
  }

  async callContractAndSendResToUi(
    {
      chainId,
      address,
      abi,
      method,
      args
    }: {
      chainId: bigint
      address: string
      abi: string
      method: keyof Contract
      args: unknown[]
    },
    requestId: string
  ) {
    const network = this.#getNetworks().find((n) => n.chainId === chainId)
    if (!network) {
      this.emitError({
        error: new Error('callContractAndSendResToUi: network not found'),
        message: `Network with chainId: ${chainId} not found`,
        level: 'silent'
      })
      return this.#sendUiMessage({
        requestId,
        ok: false,
        error: `Network with chainId: ${chainId} not found`
      })
    }

    // Expected, as disabled networks have no provider, so it isn't reported as an error
    if (network.disabled) {
      return this.#sendUiMessage({
        requestId,
        ok: false,
        error: `${network.name} is turned off`
      })
    }

    const provider = this.providers[network.chainId.toString()]
    if (!provider) {
      this.emitError({
        error: new Error('callContractAndSendResToUi: provider not found'),
        message: 'Provider not found',
        level: 'silent'
      })
      return this.#sendUiMessage({ requestId, ok: false, error: 'Provider not found' })
    }

    const contract = new Contract(address, [abi], provider)

    if (typeof contract[method] !== 'function') {
      this.emitError({
        error: new Error('callContractAndSendResToUi: not a valid Contract method'),
        message: `${method.toString()} is not a valid Contract method`,
        level: 'silent'
      })

      return this.#sendUiMessage({
        requestId,
        ok: false,
        error: `${method.toString()} is not a valid Contract method`
      })
    }

    try {
      const result = await contract[method](...args)

      this.#sendUiMessage({
        requestId,
        ok: true,
        res: result ?? undefined
      })
    } catch (error: any) {
      this.emitError({ error, message: error.message, level: 'silent' })
      this.#sendUiMessage({
        requestId,
        ok: false,
        error: error.message
      })
    }
  }

  async getXWalletShareValueAndSendResToUi(requestId: string) {
    const provider = this.providers[WALLET_STAKING_CHAIN_ID.toString()]
    if (!provider) {
      const error = new Error('The Ethereum provider is unavailable.')
      this.emitError({ error, message: error.message, level: 'silent' })
      return this.#sendUiMessage({ requestId, ok: false, error: error.message })
    }

    try {
      const { shareValue, refreshError } = await xWalletShareValueCache.get(provider)

      if (refreshError) {
        this.emitError({
          error: refreshError,
          message: 'Unable to refresh the WALLET staking conversion rate.',
          level: 'silent'
        })
      }

      this.#sendUiMessage({ requestId, ok: true, res: shareValue })
    } catch (error) {
      const shareValueError =
        error instanceof Error
          ? error
          : new Error('Unable to load the WALLET staking conversion rate.')
      this.emitError({ error: shareValueError, message: shareValueError.message, level: 'silent' })
      this.#sendUiMessage({ requestId, ok: false, error: shareValueError.message })
    }
  }

  /**
   * Use this to communicate balanche changes for a transaction
   * to the external benzin
   */
  async getTokenBalancesOnBlockAndSendResToUi(
    {
      accountId,
      chainId,
      tokenAddrs,
      blockTag,
      accountAddr,
      receipts
    }: {
      accountId: string
      chainId: bigint
      tokenAddrs: string[]
      blockTag: number
      accountAddr?: string
      receipts?: BalanceChangesReceipt[]
    },
    requestId: string
  ) {
    const network = this.#getNetworks().find((n) => n.chainId === chainId)

    if (!network) {
      return this.#sendUiMessage({
        requestId,
        ok: false,
        error: `Network with chainId: ${chainId} not found`
      })
    }

    const provider = this.providers[network.chainId.toString()]!

    if (!provider) {
      return this.#sendUiMessage({
        requestId,
        ok: false,
        error: `Provider for chainId: ${chainId} not found`
      })
    }

    try {
      // Only the balances are read, so no token is priced
      const portfolio = new Portfolio(provider, network)

      // create a wrapper function so that we could pass it correctly
      // to the required type for getAccountOpBalanceChanges.
      // the final goal is just calling portfolio.getTokensByAddresses
      const getTokenBalancesOnBlock = (
        portfolioAccountId: string,
        _chainId: bigint,
        portfolioTokenAddrs: string[],
        portfolioBlockTag: GetOptions['blockTag'],
        portfolioAccountAddr?: string
      ) =>
        portfolio.getTokensByAddresses(
          portfolioAccountAddr || portfolioAccountId,
          portfolioTokenAddrs,
          { blockTag: portfolioBlockTag }
        )

      const result = await getAccountOpBalanceChanges({
        accountAddr: accountAddr || accountId,
        chainId,
        tokenAddrs,
        receiptBlockNumber: blockTag,
        getTokenBalancesOnBlock,
        receipts,
        debugTraceTransaction: getDebugTraceTransaction(chainId, provider)
      })

      return this.#sendUiMessage({
        requestId,
        ok: true,
        res: result
      })
    } catch (error: any) {
      return this.#sendUiMessage({
        requestId,
        ok: false,
        error: error?.message || 'Failed to get token balances on block'
      })
    }
  }

  async #executeBatchedFetch(network: Network): Promise<void> {
    const allAddresses =
      Array.from(
        new Set(
          this.#scheduledResolveAssetInfoActions[network.chainId.toString()]?.data.map(
            (i) => i.address
          )
        )
      ) || []
    // The lookup may be for a network that has no provider yet (e.g. a gas tank fee on Ethereum
    // for a transaction on another network), and the providers proxy only starts creating one
    // in the background, so it's created here and waited for. An existing provider is never
    // replaced, even if the passed network carries another RPC url.
    const chainKey = network.chainId.toString()
    if (!this.#providers[chainKey]) await this.syncProvider(network)
    const provider = this.#providers[chainKey]
    if (!provider) throw new Error(`No provider for ${network.name} (${network.chainId})`)

    const portfolio = new Portfolio(provider, network, this.#tokenPrices)
    const options: Partial<GetOptions> = {
      additionalErc20Hints: allAddresses,
      additionalErc721Hints: Object.fromEntries(allAddresses.map((i) => [i, [1n]])),
      // Only the looked up tokens are needed
      fetchPinned: false
    }
    const portfolioResponse = await portfolio.get(RANDOM_ADDRESS, options)

    this.#scheduledResolveAssetInfoActions[network.chainId.toString()]?.data.forEach((i) => {
      const tokenInfo =
        (i.address,
        portfolioResponse.tokens.find(
          (t) => t.address.toLocaleLowerCase() === i.address.toLowerCase()
        ))
      const nftInfo =
        (i.address,
        portfolioResponse.collections.find(
          (t) => t.address.toLocaleLowerCase() === i.address.toLowerCase()
        ))

      i.callback({ tokenInfo, nftInfo })
    })
  }

  /**
   * Resolves symbol and decimals for tokens or name for nfts.
   */
  async resolveAssetInfo(
    address: string,
    network: Network,
    callback: (arg: { tokenInfo?: TokenResult; nftInfo?: { name: string } }) => void
  ): Promise<void> {
    if (!this.#scheduledResolveAssetInfoActions[network.chainId.toString()]?.data?.length) {
      this.#scheduledResolveAssetInfoActions[network.chainId.toString()] = {
        promise: new Promise((resolve, reject) => {
          setTimeout(async () => {
            await this.#executeBatchedFetch(network).catch(reject)
            this.#scheduledResolveAssetInfoActions[network.chainId.toString()] = undefined
            resolve(0)
          }, 500)
        }),
        data: [{ address, callback }]
      }
    } else {
      this.#scheduledResolveAssetInfoActions[network.chainId.toString()]?.data.push({
        address,
        callback
      })
    }
    // we are returning a promise so we can await the full execution
    return this.#scheduledResolveAssetInfoActions[network.chainId.toString()]?.promise
  }

  /**
   * `resolveAssetInfo` for the UI, through `dispatchAndWait`. The tokens are priced through the
   * price controller this controller was given, if any (e.g. Benzin's fee in USD).
   */
  // TODO: Use it in TokenOrNft too once all controllers from the MainController are shared
  // across Benzin, Legends, Extension, and Mobile
  // TODO: remove src/services/assetInfo/assetInfo.ts
  async resolveAssetInfoAndSendResToUi(
    {
      address,
      network
    }: {
      address: string
      network: Network
    },
    requestId: string
  ) {
    this.resolveAssetInfo(address, network, (_assetInfo: any) => {
      this.#sendUiMessage({
        type: 'ResolveAssetInfo',
        requestId,
        ok: true,
        res: _assetInfo ?? undefined
      })
    }).catch((e) => {
      this.#sendUiMessage({
        type: 'ResolveAssetInfo',
        requestId,
        ok: false,
        error: e.message
      })
    })
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      providers: this.providers
    }
  }
}
