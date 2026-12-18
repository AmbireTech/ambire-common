import {
  MerkleTreeBuilder,
  OxBowAspService,
  PrivacyPoolsV1Protocol,
  SignatureSecretManager
} from '@kohaku-eth/privacy-pools'
import type { Host, Storage } from '@kohaku-eth/plugins'

import { getPrivacyPoolsBundlerUrl, PRIVACY_POOLS_ACCOUNT_INDEX } from '../../consts/privacyPools'
import { PrivacyPoolsChainConfig } from '../../interfaces/privacyPools'
import { createPrivacyPoolsDataService } from './dataService'
import type { PrivacyPoolsChainPools } from './poolStats'
import { PrivacyPoolsProverFactory } from './prover'

/** The SDK's prover factory type, which it does not export. */
type SdkProverFactory = NonNullable<
  ConstructorParameters<typeof PrivacyPoolsV1Protocol>[1]['proverFactory']
>

/**
 * What the wallet calls on a Privacy Pools plugin. Narrower than the SDK's class, so a platform
 * can run the plugin elsewhere (the mobile app runs it in a hidden WebView) and hand back an object
 * that forwards these calls to it.
 */
export type PrivacyPoolsPlugin = Pick<
  PrivacyPoolsV1Protocol,
  'notes' | 'history' | 'prepareShield' | 'prepareUnshield' | 'estimateUnshield' | 'ragequit'
>

/** The methods of `PrivacyPoolsPlugin`, for a platform that forwards them. */
export const PRIVACY_POOLS_PLUGIN_METHODS = [
  'notes',
  'history',
  'prepareShield',
  'prepareUnshield',
  'estimateUnshield',
  'ragequit'
] as const satisfies readonly (keyof PrivacyPoolsPlugin)[]

export type PrivacyPoolsPluginMethod = (typeof PRIVACY_POOLS_PLUGIN_METHODS)[number]

/** What a plugin is built from: one chain, bound to one recovery phrase through `host`. */
export type PrivacyPoolsPluginParams = {
  config: PrivacyPoolsChainConfig
  /** The phrase's keystore and the chain's provider, network and storage. */
  host: Host
  /** Whether to read the chain's history from the CDN, as nothing of it is stored yet. */
  canUseSaga: boolean
  /** Called when the CDN cannot be read and the provider is read instead, which is far slower. */
  onSagaUnavailable: (error: unknown) => void
}

/**
 * Thrown by a platform's factory when its plugins cannot run until the app is updated, e.g. the
 * mobile app's engine page, shipped with the app, was built with another SDK than the app's
 * updated code. Its message is for the user.
 */
export class PrivacyPoolsAppUpdateNeededError extends Error {
  constructor() {
    super('Privacy Pools need the latest version of the app. Please update it.')
    this.name = 'PrivacyPoolsAppUpdateNeededError'
  }
}

/** A plugin built by a `PrivacyPoolsPluginFactory`. */
export type PrivacyPoolsPluginHandle = {
  plugin: PrivacyPoolsPlugin
  /** Whether it reads the chain's history from the CDN. */
  isSagaHydrated: boolean
  /** False once the plugin can no longer be called, e.g. the page it ran in has closed. */
  isUsable?: () => boolean
  /**
   * Frees what the plugin holds, failing any call still running on it. Called only once nothing
   * may use it any more: its phrase is forgotten or the wallet locks. A plugin the registry drops
   * for another reason may still be in use (see `markChainSynced`), so the factory frees it itself.
   */
  dispose?: () => void
}

/** Builds the plugins. Each platform may run them elsewhere - see `PrivacyPoolsPlugin`. */
export type PrivacyPoolsPluginFactory = ((
  params: PrivacyPoolsPluginParams
) => Promise<PrivacyPoolsPluginHandle>) & {
  /**
   * Called on lock, once every plugin is disposed: frees what is left where they ran, e.g. the
   * page whose memory still holds the keys they derived.
   */
  clear?: () => void
  /**
   * Reads the numbers and the covers of a chain's pools where the plugins run, from the chain's
   * state there, so this context never parses the whole state (megabytes) nor derives the pools'
   * labels. Null before the chain's first sync. Absent, they are read in this context.
   */
  readPoolStats?: (config: PrivacyPoolsChainConfig) => Promise<PrivacyPoolsChainPools | null>
}

/**
 * Makes a platform's `PrivacyPoolsPluginFactory`, given the storage of the chains' state, which
 * every plugin it builds then shares (see `createPrivacyPoolsPlugin`). Called once, before the
 * factory is used, so even the pools' numbers can be read before any plugin is built.
 */
export type CreatePrivacyPoolsPluginFactory = (chainStorage: Storage) => PrivacyPoolsPluginFactory

/**
 * A plugin of the Privacy Pools SDK for one chain, with the wallet's choices for it. The same
 * however it runs, so every platform derives the same notes from a phrase.
 */
export const createPrivacyPoolsPlugin = ({
  config,
  host,
  chainStorage,
  dataService,
  proverFactory,
  merkleTreeBuilder
}: {
  config: PrivacyPoolsChainConfig
  host: Host
  /**
   * The same object for every plugin, so the phrases share one copy of the chain's state. Safe to
   * share, as the SDK requires, since every phrase reads the chain through the same provider.
   */
  chainStorage: Storage
  dataService: ConstructorParameters<typeof PrivacyPoolsV1Protocol>[1]['dataService']
  proverFactory: PrivacyPoolsProverFactory
  /** Absent, the SDK's own builder. One for all plugins, as the SDK caches its trees per builder. */
  merkleTreeBuilder?: MerkleTreeBuilder
}): PrivacyPoolsV1Protocol =>
  new PrivacyPoolsV1Protocol(host, {
    accountIndex: PRIVACY_POOLS_ACCOUNT_INDEX,
    // Pinned rather than the SDK's default: the schemes derive different notes, so a default that
    // changes in a bump would hide every note made before it
    secretManager: SignatureSecretManager,
    chainStorage,
    dataService,
    // No `initialState`: the SDK starts a chain with nothing stored at `deploymentBlock` itself,
    // instead of block zero (22M blocks of `eth_getLogs` before the first event)
    entrypoint: {
      address: BigInt(config.entrypointAddress),
      deploymentBlock: config.deploymentBlock
    },
    // The SDK types it as the circuits package's whole `Prover`, but only ever calls `prove`
    proverFactory: proverFactory as SdkProverFactory,
    merkleTreeBuilder,
    // Not the SDK's IPFS default, which needs ipfs.io up and the last root update's CID pinned
    aspServiceFactory: () => new OxBowAspService({ network: host.network, aspUrl: config.aspUrl }),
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

/**
 * Builds the plugins in this context, reading the chain through `host.provider` and, for a cold
 * chain, the CDN.
 */
export const createInProcessPrivacyPoolsPluginFactory = ({
  chainStorage,
  proverFactory,
  merkleTreeBuilder
}: {
  /** Shared by every plugin - see `createPrivacyPoolsPlugin`. */
  chainStorage: Storage
  proverFactory: PrivacyPoolsProverFactory
  /** Absent, the SDK's own builder. One for all plugins, as the SDK caches its trees per builder. */
  merkleTreeBuilder?: MerkleTreeBuilder
}): PrivacyPoolsPluginFactory => {
  return async ({ config, host, canUseSaga, onSagaUnavailable }) => {
    const { dataService, isSagaHydrated } = await createPrivacyPoolsDataService({
      provider: host.provider,
      ...(canUseSaga && config.sagaSyncUrl
        ? { saga: { sourceUrl: config.sagaSyncUrl, chainId: config.chainId } }
        : {}),
      onSagaUnavailable
    })

    return {
      plugin: createPrivacyPoolsPlugin({
        config,
        host,
        chainStorage,
        dataService,
        proverFactory,
        merkleTreeBuilder
      }),
      isSagaHydrated
    }
  }
}
