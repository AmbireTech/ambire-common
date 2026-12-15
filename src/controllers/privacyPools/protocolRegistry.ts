import { JsonRpcProvider } from 'ethers'

import type { Host, Keystore } from '@kohaku-eth/plugins'

import { PRIVACY_POOLS_READ_TIMEOUT } from '../../consts/privacyPools'
import { PrivacyPoolsChainConfig } from '../../interfaces/privacyPools'
import {
  createKohakuKeystore,
  createKohakuNetwork,
  createKohakuProvider
} from '../../libs/kohaku/host'
import {
  PrivacyPoolsPlugin,
  PrivacyPoolsPluginFactory,
  PrivacyPoolsPluginHandle
} from '../../libs/privacyPools/plugin'
import { getPrivacyPoolsChainStateKey } from '../../libs/privacyPools/storeKeys'
import {
  getChainConfig,
  getChainProvider,
  PhraseScopedModule,
  PrivacyPoolsContext
} from './context'

/** A plugin: it binds one chain's provider to one phrase's secrets. */
type ProtocolEntry = {
  chainId: string
  seedId: string
  handle: PrivacyPoolsPluginHandle
  /** The provider it was built against, so a provider swap can invalidate it. */
  provider: JsonRpcProvider
}

/** A plugin being built, so a second caller waits for it instead of building another. */
type PendingBuild = {
  seedId: string
  promise: Promise<PrivacyPoolsPlugin>
  /** Set when its phrase is forgotten or the wallet locks while it builds: it is then freed. */
  isDropped: boolean
}

const toEntryKey = (chainId: string, seedId: string) => `${chainId}:${seedId}`

/** The Privacy Pools plugins, one per chain and recovery phrase, and what they are built from. */
export class PrivacyPoolsProtocolRegistry implements PhraseScopedModule {
  #ctx: PrivacyPoolsContext

  /** Builds the plugins, in this context or wherever the platform runs them. */
  #pluginFactory: PrivacyPoolsPluginFactory

  /** Per `${chainId}:${seedId}`. */
  #entries = new Map<string, ProtocolEntry>()

  /** Per `${chainId}:${seedId}`, the plugin being built. */
  #pendingBuilds = new Map<string, PendingBuild>()

  /** Per phrase, outliving its plugins, so a rebuilt plugin skips re-deriving keys (pbkdf2). */
  #kohakuKeystores = new Map<string, Keystore>()

  constructor(ctx: PrivacyPoolsContext, pluginFactory: PrivacyPoolsPluginFactory) {
    this.#ctx = ctx
    this.#pluginFactory = pluginFactory
  }

  getHost(chainId: string, seedId: string): Host {
    return this.#createHost(chainId, getChainProvider(this.#ctx.providers, chainId), seedId)
  }

  /**
   * Kept when another phrase syncs the chain: the plugins share the chain's state, so that sync
   * updates it for this one too.
   */
  async getProtocol(chainId: string, seedId: string): Promise<PrivacyPoolsPlugin> {
    const key = toEntryKey(chainId, seedId)
    const existing = this.#entries.get(key)
    // One that can no longer be called (its page closed) is built again from the stored state
    if (existing && existing.handle.isUsable?.() !== false) return existing.handle.plugin
    if (existing) this.#dropWhere((entry) => entry === existing, { shouldFree: true })

    // Another caller is building it: a second plugin would be kept by the engine, unused
    const pendingBuild = this.#pendingBuilds.get(key)
    if (pendingBuild) return pendingBuild.promise

    // Its promise is set right below, as the build needs the object to see a drop
    const build = { seedId, isDropped: false } as PendingBuild
    build.promise = this.#build(chainId, seedId, build).finally(() => {
      if (this.#pendingBuilds.get(key) === build) this.#pendingBuilds.delete(key)
    })
    this.#pendingBuilds.set(key, build)

    return build.promise
  }

  async #build(chainId: string, seedId: string, build: PendingBuild): Promise<PrivacyPoolsPlugin> {
    const config = getChainConfig(chainId)
    const provider = getChainProvider(this.#ctx.providers, chainId)
    const host = this.#createHost(chainId, provider, seedId)
    const handle = await this.#pluginFactory({
      config,
      host,
      chainStorage: this.#ctx.chainStorage,
      // The CDN only for a cold chain: its reader replays a pool's whole history on every call,
      // ignoring the start block. A warm chain reads new blocks from the provider. See
      // `markChainSynced`.
      canUseSaga: !!config.sagaSyncUrl && (await this.isChainCold(config)),
      onSagaUnavailable: (error) =>
        this.#ctx.emitError({
          message:
            'Loading your Privacy Pools history is taking the slow route on this network. It will still finish.',
          level: 'silent',
          error:
            error instanceof Error ? error : new Error('privacyPools: saga hydration unavailable')
        })
    })
    // Nothing derived from the phrase may outlive a lock or its account
    if (build.isDropped) {
      handle.dispose?.()
      throw new Error('privacyPools: the plugin was dropped while it was built')
    }
    this.#entries.set(toEntryKey(chainId, seedId), { chainId, seedId, handle, provider })

    return handle.plugin
  }

  /** Whether the plugin has stored nothing for this chain yet. */
  async isChainCold(config: PrivacyPoolsChainConfig): Promise<boolean> {
    try {
      // The shared adapter, not the raw store, so another phrase's in-flight save counts
      return !(await this.#ctx.chainStorage.get(getPrivacyPoolsChainStateKey(config)))
    } catch {
      // Treated as cold: reading from the CDN is the cheaper way to be wrong
      return true
    }
  }

  /**
   * After a sync stored the chain's state: drops the plugins that hydrated the chain from the CDN,
   * whose reader would re-download the whole history on every sync. Their replacements read only
   * the new blocks, from the provider. Not freed: the sync that called this still reads the
   * account's history from its plugin.
   */
  markChainSynced(chainId: string) {
    this.#dropWhere((entry) => entry.chainId === chainId && entry.handle.isSagaHydrated, {
      shouldFree: false
    })
  }

  /**
   * Drops the plugins built against a provider that has since been replaced. Not freed, as a call
   * may still be running on them.
   */
  dropStaleProviders() {
    this.#dropWhere((entry) => this.#ctx.providers.providers[entry.chainId] !== entry.provider, {
      shouldFree: false
    })
  }

  hasPhraseDerivedState(): boolean {
    return !!this.#entries.size || !!this.#pendingBuilds.size || !!this.#kohakuKeystores.size
  }

  forgetSeed(seedId: string) {
    this.#dropPendingBuildsWhere((build) => build.seedId === seedId)
    this.#dropWhere((entry) => entry.seedId === seedId, { shouldFree: true })
    this.#kohakuKeystores.delete(seedId)
  }

  clear() {
    this.#dropPendingBuildsWhere(() => true)
    this.#dropWhere(() => true, { shouldFree: true })
    this.#kohakuKeystores.clear()
    this.#pluginFactory.clear?.()
  }

  #createHost(chainId: string, provider: JsonRpcProvider, seedId: string): Host {
    // The SDK asks every relayer for a quote at once and waits for all of them, so one that never
    // answers would hold the transfer forever. Only asking, so safe to give up on
    const relayerQuoteUrls = Object.values(getChainConfig(chainId).relayers ?? {}).map(
      (relayerUrl) => `${relayerUrl}/quote`
    )

    return {
      network: createKohakuNetwork(this.#ctx.fetch, PRIVACY_POOLS_READ_TIMEOUT, relayerQuoteUrls),
      // Required by `Host`, but not read: the SDK stores nothing per account, and the chain's
      // state in `chainStorage`
      storage: this.#ctx.chainStorage,
      keystore: this.#getKohakuKeystore(seedId),
      provider: createKohakuProvider(provider)
    }
  }

  #getKohakuKeystore(seedId: string): Keystore {
    const existing = this.#kohakuKeystores.get(seedId)
    if (existing) return existing

    const keystore = createKohakuKeystore((path) =>
      this.#ctx.keystore.derivePrivacyKey(seedId, 'privacyPools', path)
    )
    this.#kohakuKeystores.set(seedId, keystore)

    return keystore
  }

  /** The builds still running free their plugin once built, and the next caller builds anew. */
  #dropPendingBuildsWhere(shouldDrop: (build: PendingBuild) => boolean) {
    this.#pendingBuilds.forEach((build, key) => {
      if (!shouldDrop(build)) return

      build.isDropped = true
      this.#pendingBuilds.delete(key)
    })
  }

  /**
   * `shouldFree` frees the plugins too (`dispose`), which fails any call still running on them:
   * only for what nothing may use any more. Others are freed by the factory itself, e.g. when its
   * page closes as idle.
   */
  #dropWhere(
    shouldDrop: (entry: ProtocolEntry) => boolean,
    { shouldFree }: { shouldFree: boolean }
  ) {
    this.#entries.forEach((entry, key) => {
      if (!shouldDrop(entry)) return

      this.#entries.delete(key)
      if (shouldFree) entry.handle.dispose?.()
    })
  }
}
