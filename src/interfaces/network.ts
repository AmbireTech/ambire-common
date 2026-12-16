import { BUNDLER } from '../consts/bundlers'
import { ControllerInterface } from './controller'

export type INetworksController = ControllerInterface<
  InstanceType<typeof import('../controllers/networks/networks').NetworksController>
>

export type ChainId = bigint

export interface Erc4337settings {
  /**
   * Not used to decide anything anymore, except as a fallback for networks saved without
   * `hasBundlerSupport` (see `isBundlerAvailable`). Use `hasBundlerSupport` instead.
   */
  enabled: boolean
  hasPaymaster: boolean
  /** Whether a bundler is available on the network, which is how smart accounts send. */
  hasBundlerSupport?: boolean
  bundlers?: BUNDLER[]
  defaultBundler?: BUNDLER
  // increase the bundler estimation & gas price by a percent so we get
  // "txn underpriced" errors less often
  increasePreVerGas?: number
}

interface FeeOptions {
  is1559: boolean
  minBaseFee?: bigint
  elasticityMultiplier?: bigint
  baseFeeMaxChangeDenominator?: bigint
  // transactions on Base get stuck on slow as we lower the baseFee a lot
  // so we make the minBaseFee the same as the last block one
  minBaseFeeEqualToLastBlock?: boolean
}

/** Current network configuration and statuses, which may change over time */
export interface NetworkInfo {
  chainId: bigint
  isSAEnabled: boolean
  hasSingleton: boolean
  isOptimistic: boolean
  rpcNoStateOverride: boolean
  erc4337: Erc4337settings
  areContractsDeployed: boolean
  feeOptions: FeeOptions
  platformId: string
  nativeAssetId: string
  flagged: boolean
}

export type NetworkInfoLoading<T> = {
  [K in keyof T]: T[K] | 'LOADING'
}

export interface NetworkFeature {
  id: string
  title: string
  msg?: string
  level: 'success' | 'danger' | 'warning' | 'loading' | 'initial'
}

/**
 * If you add a new mandatory property, make sure to adjust accordingly
 * `sanityCheckImportantNetworkProperties` function, if needed
 */
export interface Network {
  chainId: bigint
  name: string
  nativeAssetSymbol: string
  nativeAssetName: string
  rpcUrls: string[]
  /**
   * The ones of `rpcUrls` that the user added themselves. The rest came with the network's
   * config, from Ambire or from the app that added the network. Missing for the networks saved
   * before this was tracked, so the RPCs the user added before then count as not theirs.
   */
  userRpcUrls?: string[]
  explorerUrl?: string
  /**
   * The currently selected RPC URL for this network.
   */
  selectedRpcUrl: string
  /**
   * The selectedRpcUrl from the relayer network config.
   * Used to detected whether the user has changed it to a custom one.
   */
  suggestedRpcUrl?: string
  /**
   * selectedRpcBatchCount from the relayer network config.
   * Used to configure the max batch count for rpcs if the selected rpc
   * matches the suggestedRpcUrl.
   */
  suggestedRpcBatchCount?: number
  erc4337: NetworkInfo['erc4337']
  rpcNoStateOverride: NetworkInfo['rpcNoStateOverride']
  feeOptions: NetworkInfo['feeOptions']
  isSAEnabled: NetworkInfo['isSAEnabled']
  areContractsDeployed: NetworkInfo['areContractsDeployed']
  features: NetworkFeature[]
  hasSingleton: NetworkInfo['hasSingleton']
  /**
   * The coingecko id of the network
   */
  platformId: NetworkInfo['platformId']
  /**
   * The coingecko id of the native asset
   */
  nativeAssetId: NetworkInfo['nativeAssetId']
  iconUrls?: string[]
  isOptimistic?: NetworkInfo['isOptimistic']
  flagged?: NetworkInfo['flagged']
  predefined: boolean
  wrappedAddr?: string
  blockGasLimit?: bigint
  oldNativeAssetSymbols?: string[]
  disableEstimateGas?: boolean
  /**
   * Mechanism to merge relayer config with user storage.
   */
  predefinedConfigVersion?: number
  // Last time the network details were updated from the rpc for custom and no SA networks
  lastUpdatedNetworkInfo?: number
  has7702: boolean
  allowForce4337?: boolean
  disabled?: boolean
  /**
   * From the Relayer config: whether the network starts off for a new user. Only in the
   * predefined networks (`consts/networks`), as a fresh install turns it into `disabled`.
   */
  disabledByDefault?: boolean
  customBundlerUrl?: string
  isColibriEnabled?: boolean
  /**
   * Initial polling interval for pending account operation statuses.
   */
  refreshInterval?: number
  /**
   * The RPC of an MEV protection service (e.g. Flashbots). When set, signed raw
   * transactions are sent only through it, so they skip the public waiting room (mempool).
   * Every other request keeps going to `selectedRpcUrl`. Unset or empty means sending the
   * usual way (empty is how the UI turns it off, as undefined doesn't survive the messaging).
   *
   * It can carry the user's own settings, such as their refund address, so it must never be
   * logged or reported.
   */
  mevProtectionRpcUrl?: string
}

export interface SupportedNetworks extends Network {
  isNotSupported?: boolean
  notSupportedReason?: string
}

export interface AddNetworkRequestParams {
  name: Network['name']
  rpcUrls: Network['rpcUrls']
  userRpcUrls?: Network['userRpcUrls']
  selectedRpcUrl: Network['selectedRpcUrl']
  chainId: Network['chainId']
  nativeAssetSymbol: Network['nativeAssetSymbol']
  nativeAssetName: Network['nativeAssetName']
  explorerUrl?: Network['explorerUrl']
  iconUrls: Network['iconUrls']
  customBundlerUrl?: Network['customBundlerUrl']
  isColibriEnabled?: Network['isColibriEnabled']
}

export interface ChainlistNetwork {
  name: string
  chain: string
  icon: string
  rpc: string[]
  features: {
    name: string
  }[]
  faucets: string[]
  nativeCurrency: {
    name: string
    symbol: string
    decimals: number
  }
  infoURL: string
  shortName: string
  chainId: number
  networkId: number
  slip44: number
  ens: {
    registry: string
  }
  explorers: {
    name: string
    url: string
    standard: string
    icon?: string
  }[]
}

export type RelayerNetwork = {
  /**
   * Mechanism to merge incoming config with user storage. If versions match -
   * prioritize user changed values. If incoming config version is higher, override user config.
   */
  predefinedConfigVersion: number
  ambireId: string
  platformId: string
  chainId: number
  name: string
  iconUrls: string[]
  explorerUrl: string
  rpcUrls: string[]
  selectedRpcUrl: string
  selectedRpcBatchCount?: number
  rpcNoStateOverride?: boolean
  native: {
    symbol: string
    name: string
    coingeckoId: string
    decimals: number
    wrapped: {
      address: string
      symbol: string
      name: string
      coingeckoId: string
      decimals: number
    }
    oldNativeAssetSymbols?: string[]
  }
  isOptimistic: boolean
  disableEstimateGas: boolean
  feeOptions: {
    is1559: boolean
    elasticityMultiplier?: number
    baseFeeMaxChangeDenominator?: number
    minBaseFee?: number
    minBaseFeeEqualToLastBlock?: boolean
  }
  has7702?: boolean
  smartAccounts?: {
    erc4337: {
      enabled: boolean
      hasPaymaster: boolean
      hasBundlerSupport?: boolean
      bundlers?: [bundler: BUNDLER]
      defaultBundler?: BUNDLER
      increasePreVerGas?: number
    }
  }
  disabledByDefault?: boolean
  /**
   * Initial polling interval for pending account operation statuses.
   */
  refreshInterval?: number
}

export type RelayerNetworkConfigResponse = { [chainId: string]: RelayerNetwork }
