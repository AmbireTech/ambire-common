import { namehash, parseAbi, zeroAddress } from 'viem'
import { normalize, parseAvatarRecord } from 'viem/ens'

import { RPCProvider } from '@/interfaces/provider'
import { fromDescriptor } from '@/libs/deployless/deployless'
import {
  NameExpiry,
  REVERSE_LOOKUP_CHUNK_SIZE,
  ReverseLookupResult,
  toMs
} from '@/services/ensDomains/ensDomains'
import { getViemClientForProvider } from '@/services/provider'
import { paginate } from '@/utils/paginate'

import WnsGetter from '../../../contracts/compiled/WnsGetter.json'

/** Wei Name Service (.wei) registry and resolver. Deployed on Ethereum mainnet only. */
export const WNS_CONTRACT = '0x0000000000696760E15f265e828DB644A0c242EB'

/**
 * Renewal window after a .wei name expires, before someone else can register it. The name stops
 * resolving at expiry, so this only marks when the owner can lose it.
 */
export const WNS_GRACE_PERIOD_IN_MS = 90 * 24 * 60 * 60 * 1000

/** The WNS resolver functions the wallet reads directly (plain eth_call, so they can be verified). */
export const WNS_RESOLVER_ABI = parseAbi([
  'function addr(bytes32 node) view returns (address)',
  'function text(bytes32 node, string key) view returns (string)'
])

const AVATAR_TEXT_KEY = 'avatar'

/** The name as stored by WNS, or null when it is not in its ENSIP-15 normalized form. */
const getNormalizedNameOrNull = (name: string): string | null => {
  try {
    return normalize(name) === name ? name : null
  } catch {
    return null
  }
}

/**
 * Batches the reverse lookup (address -> primary .wei name) for many addresses into deployless.
 * A failed chunk marks its addresses as failed, so the caller retries instead of caching "no name".
 * A name that is not ENSIP-15 normalized (e.g. a look-alike) is treated as no name.
 */
async function reverseLookupWns(
  addresses: string[],
  provider: RPCProvider
): Promise<ReverseLookupResult> {
  if (!addresses.length) return {}

  const result: ReverseLookupResult = {}
  const deploylessWnsGetter = fromDescriptor(provider, WnsGetter, true)

  const addressChunks = paginate(addresses, REVERSE_LOOKUP_CHUNK_SIZE)
  const chunkResults = await Promise.allSettled(
    addressChunks.map((addressChunk) =>
      deploylessWnsGetter.call('getNames', [WNS_CONTRACT, addressChunk])
    )
  )

  addressChunks.forEach((addressChunk, chunkIndex) => {
    const chunkResult = chunkResults[chunkIndex]

    if (!chunkResult || chunkResult.status === 'rejected') {
      if (chunkResult?.status === 'rejected') {
        console.warn('batched WNS reverse lookup chunk failed', chunkResult.reason)
      }
      addressChunk.forEach((address) => {
        result[address] = { name: null, failed: true }
      })
      return
    }

    addressChunk.forEach((address, index) => {
      const reverseResult = chunkResult.value?.[index] as
        | { resolvedName: string; failed: boolean }
        | undefined

      if (!reverseResult || reverseResult.failed) {
        result[address] = { name: null, failed: true }
        return
      }

      result[address] = {
        name: reverseResult.resolvedName
          ? getNormalizedNameOrNull(reverseResult.resolvedName)
          : null,
        failed: false
      }
    })
  })

  return result
}

/**
 * Reads the avatar text record of a .wei name and resolves it like an ENS avatar. Null when unset, or
 * when it is stored offchain and `ccipRead` is false.
 */
async function getWnsAvatar(
  name: string,
  provider: RPCProvider,
  options?: { ccipRead?: boolean }
): Promise<string | null> {
  const normalizedName = normalize(name)
  const client = getViemClientForProvider(provider, { ccipRead: options?.ccipRead })

  const record = await client.readContract({
    address: WNS_CONTRACT,
    abi: WNS_RESOLVER_ABI,
    functionName: 'text',
    args: [namehash(normalizedName), AVATAR_TEXT_KEY]
  })
  if (!record) return null

  try {
    return await parseAvatarRecord(client, { record })
  } catch (e) {
    // Same as ENS avatars: a record that points to missing or broken metadata means no avatar
    console.warn('WNS avatar record could not be parsed', name, e)
    return null
  }
}

/** Expiry of a .wei name. Null when the name is not registered. */
async function getWnsExpiry(name: string, provider: RPCProvider): Promise<NameExpiry | null> {
  const id = BigInt(namehash(normalize(name)))

  const deploylessWnsGetter = fromDescriptor(provider, WnsGetter, true)
  const { expiry, blockTimestamp } = (await deploylessWnsGetter.call('getExpiry', [
    WNS_CONTRACT,
    id
  ])) as { expiry: bigint; blockTimestamp: bigint }

  if (expiry === 0n) return null

  const expiresAt = toMs(expiry)
  return {
    expiresAt,
    gracePeriodEndsAt: expiresAt + WNS_GRACE_PERIOD_IN_MS,
    updatedAt: toMs(blockTimestamp)
  }
}

/**
 * Whether an expired .wei name can still be renewed, and the address still owns it and has it as its
 * primary name. Throws when the read fails.
 */
async function isWnsNameHeldInGracePeriod(
  name: string,
  address: string,
  provider: RPCProvider
): Promise<boolean> {
  const id = BigInt(namehash(normalize(name)))

  return fromDescriptor(provider, WnsGetter, true).call('isHeldInGracePeriod', [
    WNS_CONTRACT,
    id,
    address
  ])
}

/** Resolves a .wei name to its address, avatar and expiry. The address is '' when it has none. */
async function resolveWnsDomain({
  provider,
  domain,
  options
}: {
  provider: RPCProvider
  domain: string
  options?: {
    /** Whether to resolve the avatar record. Defaults to true. */
    resolveAvatar?: boolean
    /** Whether an avatar stored offchain may contact its server (EIP-3668). Defaults to true. */
    ccipRead?: boolean
  }
}): Promise<{ address: string; avatar: string | null; expiry: NameExpiry | null }> {
  const normalizedName = normalize(domain)
  const client = getViemClientForProvider(provider)
  const skipAvatar = options?.resolveAvatar === false

  const [address, avatar, expiry] = await Promise.all([
    client.readContract({
      address: WNS_CONTRACT,
      abi: WNS_RESOLVER_ABI,
      functionName: 'addr',
      args: [namehash(normalizedName)]
    }),
    skipAvatar
      ? Promise.resolve(null)
      : getWnsAvatar(normalizedName, provider, { ccipRead: options?.ccipRead }),
    getWnsExpiry(normalizedName, provider)
  ])

  return {
    address: address === zeroAddress ? '' : address,
    avatar,
    expiry
  }
}

export {
  getWnsAvatar,
  getWnsExpiry,
  isWnsNameHeldInGracePeriod,
  resolveWnsDomain,
  reverseLookupWns
}
