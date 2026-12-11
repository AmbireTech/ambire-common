import { JsonRpcApiProviderOptions, Network } from 'ethers'
import { createPublicClient, custom } from 'viem'

import { Network as NetworkInterface } from '../../interfaces/network'
import { RPCProvider } from '../../interfaces/provider'
import getRootDomain from '../../utils/getRootDomain'
import { FetchJsonRpcProvider } from './fetchJsonRpcProvider'

import type { PublicClient } from 'viem'

const RPC_BATCH_CONFIG: Record<string, number> = {
  'drpc.org': 3, // batch of more than 3 requests are not allowed on free tier (response 500 with internal code 31)
  '1rpc.io': 3, // batch of more than 3 requests are not allowed on free tier (response 500 with internal code 31)
  'roninchain.com': 3 // batch of more than 3 results in response 400 with "too many requests"
  // Keep tatum.io config disabled - if restricted to 1 it hits their limit of 5 requests per minute anyways
  // 'tatum.io': 1 // batch calls are available for paid plans only (response 402)
}

const viemClientByProvider = new WeakMap<RPCProvider, PublicClient>()
// A second cache only for the CCIP read option is a bit dirty. It goes away once we finally
// migrate from the ethers providers to viem ones.
const viemClientWithoutCcipReadByProvider = new WeakMap<RPCProvider, PublicClient>()

/** Some RPCs limit batching which causes immediate failures on our end, so configure the known ones */
const getBatchCountFromUrl = (rpcUrl: string): number | undefined => {
  try {
    const rootDomain = getRootDomain(rpcUrl)
    return RPC_BATCH_CONFIG[rootDomain]
  } catch {
    return undefined
  }
}

const getRpcProvider = (
  rpcUrls: NetworkInterface['rpcUrls'],
  chainId?: bigint | number,
  selectedRpcUrl?: string,
  options?: JsonRpcApiProviderOptions
) => {
  if (!rpcUrls.length) {
    throw new Error('rpcUrls must be a non-empty array')
  }

  let rpcUrl = rpcUrls[0]

  if (selectedRpcUrl) {
    const prefUrl = rpcUrls.find((u) => u === selectedRpcUrl)
    if (prefUrl) rpcUrl = prefUrl
  }

  if (!rpcUrl) {
    throw new Error('Invalid RPC URL provided')
  }

  const batchMaxCount = getBatchCountFromUrl(rpcUrl)
  const providerOptions = batchMaxCount ? { ...options, batchMaxCount } : options

  if (chainId) {
    const staticNetwork = Network.from(Number(chainId))

    if (staticNetwork) {
      return new FetchJsonRpcProvider(rpcUrl, staticNetwork, { staticNetwork, ...providerOptions })
    }
  }

  return new FetchJsonRpcProvider(rpcUrl, undefined, providerOptions)
}

const getProviderConnectionUrl = (network: NetworkInterface) => {
  return network.selectedRpcUrl
}

/**
 * A cached viem client that sends its requests through the given provider. With `ccipRead: false`
 * the client never contacts the offchain servers (EIP-3668) a contract points to, and the calls
 * that need them revert instead.
 */
const getViemClientForProvider = (
  provider: RPCProvider,
  { ccipRead = true }: { ccipRead?: boolean } = {}
): PublicClient => {
  const clients = ccipRead ? viemClientByProvider : viemClientWithoutCcipReadByProvider
  const cached = clients.get(provider)
  if (cached) return cached

  const client = createPublicClient({
    transport: custom({
      request: ({ method, params }) => provider.send(method, params || [])
    }),
    ...(!ccipRead && { ccipRead: false as const })
  })

  clients.set(provider, client)
  return client
}

/**
 * Asks the RPC which chain it serves. Providers created with a chain id never ask this
 * themselves (ethers trusts the given chain id), so this is the way to make sure an RPC really
 * is for the chain it's used for. An RPC of another chain answers every request for that chain.
 */
const fetchRpcChainId = async (provider: Pick<RPCProvider, 'send'>): Promise<bigint> =>
  BigInt(await provider.send('eth_chainId', []))

export { fetchRpcChainId, getProviderConnectionUrl, getRpcProvider, getViemClientForProvider }
