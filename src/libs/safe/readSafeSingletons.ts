import { getAddress, isHexString, keccak256, ZeroAddress } from 'ethers'

import {
  KNOWN_SAFE_PROXY_CODE_HASHES,
  KNOWN_SAFE_SINGLETONS,
  SAFE_PROXY_SINGLETON_SLOT,
  SAFE_SINGLETON_CACHE_TTL_MS,
  SAFE_SINGLETON_READ_TIMEOUT_MS
} from '../../consts/safe'
import { RPCProvider } from '../../interfaces/provider'
import { SafeAddress, SafeSingletons } from '../../interfaces/safe'
import { withTimeout } from '../../utils/with-timeout'
import { getSafeSingletonKey } from './singletonLookup'

// Reads from the chain which contract a Safe proxy delegates to

type ReadSafeSingletonsOptions = {
  /** The provider of a chain, or undefined where there is no RPC access to it */
  getProvider: (chainId: bigint) => RPCProvider | undefined
  /** Receives a read that failed. `message` is safe to show to users */
  onError?: (details: { message: string; error: Error }) => void
}

type ProviderCache = {
  singletons: Map<string, { singleton: string | null; readAt: number }>
  pending: Map<string, Promise<string | null>>
}

// By provider, so that a network whose provider is replaced is read again
const cacheByProvider = new WeakMap<RPCProvider, ProviderCache>()

const getProviderCache = (provider: RPCProvider): ProviderCache => {
  let cache = cacheByProvider.get(provider)
  if (!cache) {
    cache = { singletons: new Map(), pending: new Map() }
    cacheByProvider.set(provider, cache)
  }

  return cache
}

const getAddressFromStorageSlot = (slotValue: string): string | null => {
  if (!isHexString(slotValue) || slotValue.length !== 66) return null

  const address = getAddress(`0x${slotValue.slice(-40)}`)
  return address.toLowerCase() === ZeroAddress ? null : address
}

const readSingletonFromChain = async (
  provider: RPCProvider,
  safeAddress: string
): Promise<string | null> => {
  const [code, slotValue] = await withTimeout(
    () =>
      Promise.all([
        provider.getCode(safeAddress),
        provider.getStorage(safeAddress, SAFE_PROXY_SINGLETON_SLOT)
      ]),
    {
      timeoutMs: SAFE_SINGLETON_READ_TIMEOUT_MS,
      message: 'Timed out fetching a Safe singleton'
    }
  )

  // Any contract can put a known address in slot 0 to pass for a Safe, but only a real
  // SafeProxy forwards its calls to that address
  if (!KNOWN_SAFE_PROXY_CODE_HASHES.has(keccak256(code))) return null

  const singleton = getAddressFromStorageSlot(slotValue)
  if (!singleton || !KNOWN_SAFE_SINGLETONS.has(singleton.toLowerCase())) return null

  return singleton
}

/**
 * The singleton a Safe proxy delegates to, or null if the address isn't a Safe proxy (or it
 * can't be read). Cached, as people don't change their singleton on a whim, and deduped.
 * Nothing may await between finding no read in flight and storing this one, or concurrent
 * callers all miss that check and each reads the chain.
 */
const readSafeSingleton = async (
  { chainId, address }: SafeAddress,
  { getProvider, onError }: ReadSafeSingletonsOptions
): Promise<string | null> => {
  const provider = getProvider(chainId)
  if (!provider) return null

  const key = getSafeSingletonKey(chainId, address)
  const { singletons, pending } = getProviderCache(provider)
  const cached = singletons.get(key)
  if (cached && Date.now() - cached.readAt < SAFE_SINGLETON_CACHE_TTL_MS) return cached.singleton

  const pendingRead = pending.get(key)
  if (pendingRead) return pendingRead

  const read = readSingletonFromChain(provider, address)
    .then((singleton) => {
      singletons.set(key, { singleton, readAt: Date.now() })

      return singleton
    })
    .catch((error: any) => {
      const details = {
        message:
          'Something went wrong while reading the details of a Safe account. Its transactions will still be readable, just with less detail.',
        error
      }
      if (onError) onError(details)
      else console.error(details.message, error)

      // A read that fails leaves the stale value in place rather than losing it
      return cached ? cached.singleton : null
    })
    .finally(() => {
      pending.delete(key)
    })

  pending.set(key, read)

  return read
}

/**
 * The singleton of each address that is a Safe proxy, and null for each one that isn't or can't be
 * read, keyed by `getSafeSingletonKey`
 */
export const readSafeSingletons = async (
  safes: SafeAddress[],
  options: ReadSafeSingletonsOptions
): Promise<SafeSingletons> =>
  Object.fromEntries(
    await Promise.all(
      safes.map(
        async (safe) =>
          [
            getSafeSingletonKey(safe.chainId, safe.address),
            await readSafeSingleton(safe, options)
          ] as const
      )
    )
  )
