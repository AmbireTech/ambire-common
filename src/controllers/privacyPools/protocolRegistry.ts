import { JsonRpcProvider } from 'ethers'

import {
  MerkleTreeBuilder,
  OxBowAspService,
  PrivacyPoolsV1Protocol,
  SignatureSecretManager
} from '@kohaku-eth/privacy-pools'
import type { Host, Keystore } from '@kohaku-eth/plugins'

import {
  getPrivacyPoolsBundlerUrl,
  PRIVACY_POOLS_ACCOUNT_INDEX,
  PRIVACY_POOLS_READ_TIMEOUT
} from '../../consts/privacyPools'
import { PrivacyPoolsChainConfig } from '../../interfaces/privacyPools'
import {
  createKohakuKeystore,
  createKohakuNetwork,
  createKohakuProvider
} from '../../libs/kohaku/host'
import { createPrivacyPoolsDataService } from '../../libs/privacyPools/dataService'
import { PrivacyPoolsProverFactory } from '../../libs/privacyPools/prover'
import { getPrivacyPoolsChainStateKey } from '../../libs/privacyPools/storeKeys'
import {
  traceKohakuNetwork,
  traceKohakuProvider,
  tracePrivacyPools,
  tracePrivacyPoolsEvent
} from '../../libs/privacyPools/trace'
import {
  getChainConfig,
  getChainProvider,
  PhraseScopedModule,
  PrivacyPoolsContext
} from './context'

/** The SDK's prover factory type, which it does not export. */
type SdkProverFactory = NonNullable<
  ConstructorParameters<typeof PrivacyPoolsV1Protocol>[1]['proverFactory']
>

/** A plugin: it binds one chain's provider to one phrase's secrets. */
type ProtocolEntry = {
  chainId: string
  seedId: string
  protocol: PrivacyPoolsV1Protocol
  /** The provider it was built against, so a provider swap can invalidate it. */
  provider: JsonRpcProvider
  /** Whether it reads pool history from the CDN. See `markChainSynced`. */
  isSagaHydrated: boolean
}

const toEntryKey = (chainId: string, seedId: string) => `${chainId}:${seedId}`

/** The Privacy Pools plugins, one per chain and recovery phrase, and what they are built from. */
export class PrivacyPoolsProtocolRegistry implements PhraseScopedModule {
  #ctx: PrivacyPoolsContext

  #proverFactory: PrivacyPoolsProverFactory

  /** Absent, the SDK's own builder. One for all plugins, as the SDK caches its trees per builder. */
  #merkleTreeBuilder?: MerkleTreeBuilder

  /** Per `${chainId}:${seedId}`. */
  #entries = new Map<string, ProtocolEntry>()

  /** Per phrase, outliving its plugins, so a rebuilt plugin skips re-deriving keys (pbkdf2). */
  #kohakuKeystores = new Map<string, Keystore>()

  constructor(
    ctx: PrivacyPoolsContext,
    proverFactory: PrivacyPoolsProverFactory,
    merkleTreeBuilder?: MerkleTreeBuilder
  ) {
    this.#ctx = ctx
    this.#proverFactory = proverFactory
    this.#merkleTreeBuilder = merkleTreeBuilder
  }

  getHost(chainId: string, seedId: string): Host {
    return this.#createHost(chainId, getChainProvider(this.#ctx.providers, chainId), seedId)
  }

  /**
   * Kept when another phrase syncs the chain: the plugins share the chain's state, so that sync
   * updates it for this one too.
   */
  async getProtocol(chainId: string, seedId: string): Promise<PrivacyPoolsV1Protocol> {
    const key = toEntryKey(chainId, seedId)
    const existing = this.#entries.get(key)
    if (existing) return existing.protocol

    const config = getChainConfig(chainId)
    const provider = getChainProvider(this.#ctx.providers, chainId)
    const host = this.#createHost(chainId, provider, seedId)
    const { dataService, isSagaHydrated } = await this.#getDataService(config, host.provider)
    tracePrivacyPoolsEvent('registry.pluginCreated', { chainId, isSagaHydrated })

    const protocol = new PrivacyPoolsV1Protocol(host, {
      accountIndex: PRIVACY_POOLS_ACCOUNT_INDEX,
      // Pinned rather than the SDK's default: the schemes derive different notes, so a default that
      // changes in a bump would hide every note made before it
      secretManager: SignatureSecretManager,
      // The same object for every plugin, so the phrases share one copy of the chain's state. Safe
      // to share, as the SDK requires, since every phrase reads the chain through the same provider.
      chainStorage: this.#ctx.chainStorage,
      dataService,
      // No `initialState`: the SDK starts a chain with nothing stored at `deploymentBlock` itself,
      // instead of block zero (22M blocks of `eth_getLogs` before the first event)
      entrypoint: {
        address: BigInt(config.entrypointAddress),
        deploymentBlock: config.deploymentBlock
      },
      // The SDK types it as the circuits package's whole `Prover`, but only ever calls `prove`
      proverFactory: this.#proverFactory as SdkProverFactory,
      merkleTreeBuilder: this.#merkleTreeBuilder,
      // Not the SDK's IPFS default, which needs ipfs.io up and the last root update's CID pinned
      aspServiceFactory: () =>
        new OxBowAspService({ network: host.network, aspUrl: config.aspUrl }),
      // Empty without relayers, so the SDK refuses a relayed withdrawal rather than guess one
      relayersList: config.relayers ?? {},
      // Not the SDK's built-in table: withdrawals are built with the adapters
      // `readPaymasterWithdrawal` checks, and reach the bundler with our key. Empty without a
      // paymaster, so the SDK refuses rather than falls back to its table.
      paymasterConfig: config.paymaster
        ? {
            [Number(config.chainId)]: {
              bundlerUrl: getPrivacyPoolsBundlerUrl(config.chainId),
              entryPointAddress: config.paymaster.entryPointAddress,
              paymasterAddress: config.paymaster.paymasterAddress,
              poolsAccountsMap: config.paymaster.poolAdapters
            }
          }
        : {}
    })

    this.#entries.set(key, { chainId, seedId, protocol, provider, isSagaHydrated })

    return protocol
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
   * the new blocks, from the provider.
   */
  markChainSynced(chainId: string) {
    this.#dropWhere((entry) => entry.chainId === chainId && entry.isSagaHydrated)
  }

  /** Drops the plugins built against a provider that has since been replaced. */
  dropStaleProviders() {
    this.#dropWhere((entry) => this.#ctx.providers.providers[entry.chainId] !== entry.provider)
  }

  hasPhraseDerivedState(): boolean {
    return !!this.#entries.size || !!this.#kohakuKeystores.size
  }

  forgetSeed(seedId: string) {
    this.#dropWhere((entry) => entry.seedId === seedId)
    this.#kohakuKeystores.delete(seedId)
  }

  clear() {
    this.#entries.clear()
    this.#kohakuKeystores.clear()
  }

  #createHost(chainId: string, provider: JsonRpcProvider, seedId: string): Host {
    // The SDK asks every relayer for a quote at once and waits for all of them, so one that never
    // answers would hold the transfer forever. Only asking, so safe to give up on
    const relayerQuoteUrls = Object.values(getChainConfig(chainId).relayers ?? {}).map(
      (relayerUrl) => `${relayerUrl}/quote`
    )

    return {
      network: traceKohakuNetwork(
        createKohakuNetwork(this.#ctx.fetch, PRIVACY_POOLS_READ_TIMEOUT, relayerQuoteUrls)
      ),
      // Required by `Host`, but not read: the SDK stores nothing per account, and the chain's
      // state in `chainStorage`
      storage: this.#ctx.chainStorage,
      keystore: this.#getKohakuKeystore(seedId),
      provider: traceKohakuProvider(createKohakuProvider(provider), BigInt(chainId))
    }
  }

  #getKohakuKeystore(seedId: string): Keystore {
    const existing = this.#kohakuKeystores.get(seedId)
    if (existing) return existing

    // Traced by time only: neither the path nor the key is reported
    const keystore = createKohakuKeystore((path) =>
      tracePrivacyPools('keystore.deriveKey', () =>
        this.#ctx.keystore.derivePrivacyKey(seedId, 'privacyPools', path)
      )
    )
    this.#kohakuKeystores.set(seedId, keystore)

    return keystore
  }

  /**
   * The CDN only for a cold chain: its reader replays a pool's whole history on every call,
   * ignoring the start block. A warm chain reads new blocks from the provider. See
   * `markChainSynced`.
   */
  async #getDataService(config: PrivacyPoolsChainConfig, provider: Host['provider']) {
    const canUseSaga = !!config.sagaSyncUrl && (await this.isChainCold(config))

    return tracePrivacyPools(
      'registry.createDataService',
      () => this.#createDataService(config, provider, canUseSaga),
      {
        details: { chainId: config.chainId.toString(), canUseSaga },
        describe: ({ isSagaHydrated }) => ({ isSagaHydrated })
      }
    )
  }

  #createDataService(
    config: PrivacyPoolsChainConfig,
    provider: Host['provider'],
    canUseSaga: boolean
  ) {
    return createPrivacyPoolsDataService({
      provider,
      chainId: config.chainId,
      ...(canUseSaga
        ? { saga: { sourceUrl: config.sagaSyncUrl as string, chainId: config.chainId } }
        : {}),
      onSagaUnavailable: (error) =>
        this.#ctx.emitError({
          message:
            'Loading your Privacy Pools history is taking the slow route on this network. It will still finish.',
          level: 'silent',
          error:
            error instanceof Error ? error : new Error('privacyPools: saga hydration unavailable')
        })
    })
  }

  #dropWhere(shouldDrop: (entry: ProtocolEntry) => boolean) {
    this.#entries.forEach((entry, key) => {
      if (shouldDrop(entry)) this.#entries.delete(key)
    })
  }
}
