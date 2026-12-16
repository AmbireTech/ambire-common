import { Network } from '../../interfaces/network'

/** The settings of a network that tell whether it has a bundler. */
export type NetworkBundlerSettings = Pick<Network, 'erc4337' | 'customBundlerUrl'>

/**
 * Whether a bundler is available on the network, which smart accounts need to pay the fee
 * by themselves (ERC-4337). Without one, another account of the user pays it.
 * A bundler URL the user set for the network counts, whether our bundlers support the network
 * or not.
 * Custom networks saved before `hasBundlerSupport` existed don't have it, and the ones with
 * smart account support never get it filled in (see `#updateNetworkFeatures`), so `enabled`
 * decides for them, as it did before.
 * It doesn't look at the user's ERC-4337 opt-out: use `canUseBundler` to decide whether to send
 * through a bundler.
 */
export const isBundlerAvailable = (network: NetworkBundlerSettings): boolean => {
  if (network.customBundlerUrl?.trim()) return true

  return network.erc4337.hasBundlerSupport ?? network.erc4337.enabled
}

/**
 * Whether account ops on the network can go through a bundler (ERC-4337): the user hasn't
 * opted out of ERC-4337 (the `erc4337` feature flag) and the network has a bundler
 * (see `isBundlerAvailable`). Ask this instead of reading `hasBundlerSupport` or the flag alone.
 */
export const canUseBundler = (
  network: NetworkBundlerSettings,
  isErc4337Enabled: boolean
): boolean => isErc4337Enabled && isBundlerAvailable(network)
