import {
  Address,
  BaseError,
  ContractFunctionRevertedError,
  isAddress,
  labelhash,
  namehash,
  offchainLookupSignature
} from 'viem'
import { getEnsAddress, getEnsAvatar as viemGetEnsAvatar, getEnsName, normalize } from 'viem/ens'

import EmittableError from '@/classes/EmittableError'
import { RPCProvider } from '@/interfaces/provider'
import { fromDescriptor } from '@/libs/deployless/deployless'
import { getViemClientForProvider } from '@/services/provider'
import { paginate } from '@/utils/paginate'

import EnsGetter from '../../../contracts/compiled/EnsGetter.json'

const ADDRESS_ZERO = '0x0000000000000000000000000000000000000000'
export const ENS_UNIVERSAL_RESOLVER = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe'
export const ENS_EXPIRY_WARN_WINDOW_IN_MS = 60 * 24 * 60 * 60 * 1000
const LOCAL_BATCH_GATEWAY_URL = 'x-batch-gateway:true'

const ETHEREUM_COIN_TYPE = 60n
/** Most addresses sent in one batched reverse lookup call. */
export const REVERSE_LOOKUP_CHUNK_SIZE = 50

// .eth BaseRegistrar (mainnet and sepolia share the same address).
export const ENS_BASE_REGISTRAR = '0x57f1887a8BF19b14fC0dF6Fd9B2acc9Af147eA85'
// NameWrapper. Stores expiry for wrapped names, including subnames. For a wrapped `.eth` 2LD, its
// expiry already includes the grace-period offset, so no extra grace is added on that path.
export const ENS_NAME_WRAPPER = '0xD4416b13d2b3a9aBae7AcD5D6C2BbDBE25686401'
export const ENS_NAME_WRAPPER_SEPOLIA = '0x0635513f179D50A207757E05759CbD106d7dFcE8'

export type NameExpiry = {
  /** Registration expiry, in ms. Renewal is due at this point. */
  expiresAt: number
  /**
   * End of the grace period, in ms. The name can be sniped only after this.
   * If there isn't a grace window it matches `expiresAt`.
   *  */
  gracePeriodEndsAt: number
  updatedAt: number
}

export type ReverseLookupResult = {
  [address: string]: {
    name: string | null
    failed: boolean
  }
}

export function isCorrectAddress(address: string) {
  return !(ADDRESS_ZERO === address) && isAddress(address)
}

const hasOffchainLookupData = (error: unknown) => {
  const revertData =
    error instanceof ContractFunctionRevertedError ? error.raw : (error as { data?: unknown }).data

  return typeof revertData === 'string' && revertData.startsWith(offchainLookupSignature)
}

/**
 * Whether a viem error is the `OffchainLookup` revert (EIP-3668) that a client without CCIP read
 * throws for a name stored offchain, instead of contacting the server the name points to.
 */
export const isOffchainLookupError = (error: unknown) =>
  error instanceof BaseError && !!error.walk(hasOffchainLookupData)

/** A name stored offchain was not resolved, as the user does not allow requests to its server. */
export class OffchainNameError extends EmittableError {
  constructor(error?: Error) {
    super({
      level: 'silent',
      sendCrashReport: false,
      message:
        'This name needs a request to a third-party server, which can see your IP address and the name.',
      error
    })
    this.name = 'OffchainNameError'
  }
}

const throwOffchainNameError = (error: unknown): never => {
  if (!isOffchainLookupError(error)) throw error

  throw new OffchainNameError(error instanceof Error ? error : undefined)
}

const returnNullForOffchainName = (error: unknown): null => {
  if (!isOffchainLookupError(error)) throw error

  return null
}

/**
 * Resolves an ENS(-compatible) domain to an address, avatar and, for services that have an ENS
 * registrar/NameWrapper, its registration expiry. The universal resolver to query defaults to the
 * ENS one; ENS-compatible services (Namoshi, GNS) pass their own.
 *
 * With `ccipRead: false`, a name stored offchain throws an `OffchainNameError`, and its avatar is
 * null.
 */
async function resolveENSDomain({
  provider,
  domain,
  options
}: {
  provider: RPCProvider
  domain: string
  options?: {
    /** Whether to resolve the avatar record. Defaults to true. */
    resolveAvatar?: boolean
    /** Whether names stored offchain may contact their servers (EIP-3668). Defaults to true. */
    ccipRead?: boolean
    /** Universal resolver to query. Defaults to the ENS one. */
    universalResolverAddress?: Address
    /**
     * Registrar/NameWrapper config for reading the registration expiry. Omit to use the ENS
     * defaults; pass `null` for services without an ENS registrar (they have no expiry to read).
     */
    expiry?: { baseRegistrar?: string; nameWrapper?: string; registrarTld?: string } | null
  }
}): Promise<{
  address: string
  avatar: string | null
  expiry: NameExpiry | null
}> {
  const normalizedDomainName = normalize(domain)
  if (!normalizedDomainName) return { address: '', avatar: null, expiry: null }

  const client = getViemClientForProvider(provider, { ccipRead: options?.ccipRead })
  const universalResolverAddress = options?.universalResolverAddress ?? ENS_UNIVERSAL_RESOLVER
  const skipAvatar = options?.resolveAvatar === false
  const skipExpiry = options?.expiry === null

  const [address, avatar, expiry] = await Promise.all([
    getEnsAddress(client, { name: normalizedDomainName, universalResolverAddress }).catch(
      (error) => {
        if (options?.ccipRead !== false) throw error
        return throwOffchainNameError(error)
      }
    ),
    skipAvatar
      ? Promise.resolve(null)
      : viemGetEnsAvatar(client, { name: normalizedDomainName, universalResolverAddress }).catch(
          returnNullForOffchainName
        ),
    skipExpiry
      ? Promise.resolve(null)
      : getEnsExpiry(provider, {
          name: normalizedDomainName,
          addresses: {
            baseRegistrar: options?.expiry?.baseRegistrar,
            nameWrapper: options?.expiry?.nameWrapper
          },
          registrarTld: options?.expiry?.registrarTld
        })
  ])

  return {
    address: address || '',
    avatar,
    expiry
  }
}

/**
 * Batches the reverse lookup (address -> primary name) for many addresses into deployless.
 *
 * CCIP-read (EIP-3668) reverse records cannot be resolved inside a single `eth_call` (there is
 * no client-side gateway handling), so the contract flags them as `needsOffchainLookup` and we
 * fallback to viem's `getEnsName` for just those addresses. With `ccipRead: false` there is no
 * fallback, and those addresses get no name (not a failure, so they aren't retried).
 */
async function reverseLookupEns(
  addresses: string[],
  provider: RPCProvider,
  options?: {
    universalResolverAddress?: Address
    ccipRead?: boolean
  }
): Promise<ReverseLookupResult> {
  if (!addresses.length) return {}

  const universalResolverAddress = options?.universalResolverAddress ?? ENS_UNIVERSAL_RESOLVER

  const result: ReverseLookupResult = {}
  const offchainLookupAddresses: string[] = []

  const deploylessEnsGetter = fromDescriptor(provider, EnsGetter, true)

  const addressChunks = paginate(addresses, REVERSE_LOOKUP_CHUNK_SIZE)
  const chunkResults = await Promise.allSettled(
    addressChunks.map((addressChunk) =>
      deploylessEnsGetter.call('getNames', [
        universalResolverAddress,
        addressChunk,
        ETHEREUM_COIN_TYPE,
        [LOCAL_BATCH_GATEWAY_URL]
      ])
    )
  )

  addressChunks.forEach((addressChunk, chunkIndex) => {
    const chunkResult = chunkResults[chunkIndex]

    if (!chunkResult || chunkResult.status === 'rejected') {
      if (chunkResult?.status === 'rejected') {
        console.warn('batched reverse lookup chunk failed', chunkResult.reason)
      }
      addressChunk.forEach((address) => {
        result[address] = { name: null, failed: true }
      })
      return
    }

    addressChunk.forEach((address, index) => {
      if (!chunkResult.value) return

      const reverseResult = chunkResult.value[index] as
        | { resolvedName: string; hasName: boolean; needsOffchainLookup: boolean }
        | undefined

      if (reverseResult?.needsOffchainLookup) {
        offchainLookupAddresses.push(address)
        return
      }

      result[address] = {
        name: reverseResult?.hasName ? reverseResult.resolvedName || null : null,
        failed: false
      }
    })
  })

  if (offchainLookupAddresses.length && options?.ccipRead === false) {
    offchainLookupAddresses.forEach((address) => {
      result[address] = { name: null, failed: false }
    })
  } else if (offchainLookupAddresses.length) {
    const client = getViemClientForProvider(provider)

    await Promise.all(
      offchainLookupAddresses.map(async (address) => {
        try {
          const name = await getEnsName(client, {
            address: address as `0x${string}`,
            universalResolverAddress,
            coinType: ETHEREUM_COIN_TYPE
          })
          result[address] = { name: name || null, failed: false }
        } catch (e) {
          console.warn('CCIP-read reverse lookup failed for address', address, e)
          result[address] = { name: null, failed: true }
        }
      })
    )
  }

  return result
}

async function getEnsAvatar(
  name: string,
  provider: RPCProvider,
  options?: {
    universalResolverAddress?: Address
    ccipRead?: boolean
  }
) {
  const normalizedName = normalize(name)
  if (!normalizedName) return null

  const client = getViemClientForProvider(provider, { ccipRead: options?.ccipRead })

  return viemGetEnsAvatar(client, {
    name: normalizedName,
    universalResolverAddress: options?.universalResolverAddress ?? ENS_UNIVERSAL_RESOLVER
  }).catch(returnNullForOffchainName)
}

// Clamp to the max MS a JS Date
const MAX_SAFE_MS = 8_640_000_000_000_000

/** Converts an onchain timestamp in seconds to ms, clamped to the largest value a JS Date accepts. */
export const toMs = (seconds: bigint): number => {
  const ms = seconds * 1000n
  return ms > BigInt(MAX_SAFE_MS) ? MAX_SAFE_MS : Number(ms)
}

const isRegistrar2ld = (labels: string[], registrarTld: string): boolean =>
  labels.length === 2 && labels[1] === registrarTld

export type GetEnsExpiryParams = {
  /** The name, e.g. `name.eth`, `sub.name.eth`, `name.com`. */
  name: string
  /**
   * Force a specific source contract.
   * Omit to let the name shape decide (.eth 2LD -> registrar, else -> nameWrapper).
   */
  contract?: 'registrar' | 'nameWrapper'
  /** Override contract addresses (defaults are Ethereum mainnet). */
  addresses?: { baseRegistrar?: string; nameWrapper?: string }
  /** The TLD whose 2LDs are read from the registrar. Defaults to `eth`. */
  registrarTld?: string
}

/**
 * Returns the expiry of an ENS name.
 * Does two things depending on the name:
 *   - `.eth` 2LD (e.g. `name.eth`): read from the .eth BaseRegistrar, which gives the true
 *     registration expiry plus a separate GRACE_PERIOD. This holds whether or not the 2LD is wrapped.
 *     An ENS-compatible service with its own registrar passes its TLD as `registrarTld`.
 *   - everything else (subnames like `sub.name.eth`, wrapped DNS names like `name.com`): read from
 *     the NameWrapper via `getData`, which has no grace period, so `gracePeriodEndsAt === expiresAt`.
 */
async function getEnsExpiry(
  provider: RPCProvider,
  { name, contract, addresses, registrarTld = 'eth' }: GetEnsExpiryParams
): Promise<NameExpiry | null> {
  const normalized = normalize(name)
  const labels = normalized.split('.')
  const [firstLabel = ''] = labels

  const useRegistrar =
    contract === 'registrar' || (contract === undefined && isRegistrar2ld(labels, registrarTld))

  const baseRegistrar = addresses?.baseRegistrar ?? ENS_BASE_REGISTRAR
  const nameWrapper = addresses?.nameWrapper ?? ENS_NAME_WRAPPER

  // labelhash(first label) is the registrar token id; namehash(full name) is the wrapper node.
  const id = useRegistrar ? BigInt(labelhash(firstLabel)) : BigInt(namehash(normalized))

  const deploylessEnsGetter = fromDescriptor(provider, EnsGetter, true)
  const { expiry, gracePeriod, blockTimestamp } = (await deploylessEnsGetter.call('getExpiry', [
    useRegistrar,
    baseRegistrar,
    nameWrapper,
    id
  ])) as { expiry: bigint; gracePeriod: bigint; blockTimestamp: bigint }

  if (expiry === 0n) return null

  return {
    expiresAt: toMs(expiry),
    gracePeriodEndsAt: toMs(expiry + gracePeriod),
    updatedAt: toMs(blockTimestamp)
  }
}

export { resolveENSDomain, getEnsAvatar, reverseLookupEns, getEnsExpiry }
