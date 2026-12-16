import { networks } from '../../src/consts/networks'

const TEST_NETWORK_CHAIN_IDS = [1n, 10n, 56n, 137n, 5000n, 8453n, 42161n, 43114n, 534352n]

/**
 * The predefined networks for tests that read the state of their accounts on every network: the
 * ones a fresh install started with before every network of the Relayer config was predefined.
 * Not all of them, as some predefined networks have public RPCs that limit how often they can be
 * called, and testnets that may be down.
 */
export const testNetworks = networks.filter(({ chainId }) =>
  TEST_NETWORK_CHAIN_IDS.includes(chainId)
)
