import { JsonRpcProvider } from 'ethers'

import type { Keystore, Network, Storage } from '@kohaku-eth/plugins'
import type { EthereumProvider } from '@kohaku-eth/provider'

import { Fetch } from '../../interfaces/fetch'
import { Hex } from '../../interfaces/hex'
import { IStorageController } from '../../interfaces/storage'
import { fetchWithTimeout } from '../../utils/fetch'

/**
 * Adapters for the `Host` every `@kohaku-eth/*` plugin binds against. Keep them protocol-agnostic;
 * protocol-specific code belongs in that protocol's lib.
 */

/**
 * Backs a plugin's key-value storage with one cached blob in the wallet's store, since
 * `StorageProps` is a closed map and plugins invent keys at runtime.
 *
 * Writes are awaited, not debounced: Privacy Pools persists once per sync, and a lost write would
 * cost a full rescan.
 */
export const createKohakuStorage = ({
  storage,
  storageKey,
  isObsoleteKey = () => false,
  onError
}: {
  storage: IStorageController
  /** Which `StorageProps` entry holds this plugin's blob. */
  storageKey: 'privacyPoolsState'
  /** Picks the keys the plugin no longer reads, removed from the blob when it is first read. */
  isObsoleteKey?: (key: string) => boolean
  onError: (error: unknown, message?: string) => void
}): Storage => {
  let cache: Record<string, string> | null = null
  let hydratePromise: Promise<Record<string, string>> | null = null
  // Serializes writes: two chains can finish syncing at once, and `storage.set` must not overlap
  let writeQueue: Promise<void> = Promise.resolve()

  const persist = (blob: Record<string, string>) => {
    writeQueue = writeQueue
      .then(() => storage.set(storageKey, blob))
      .catch((error) => onError(error, 'Privacy Pools could not save its progress on this device.'))

    return writeQueue
  }

  /**
   * Not awaited by the read, and `persist` reports a failure itself: a failed removal only leaves
   * the keys for the next start.
   */
  const dropObsoleteKeys = (blob: Record<string, string>) => {
    const storedObsoleteKeys = Object.keys(blob).filter(isObsoleteKey)
    if (!storedObsoleteKeys.length) return

    storedObsoleteKeys.forEach((key) => delete blob[key])
    void persist(blob)
  }

  const hydrate = (): Promise<Record<string, string>> => {
    if (cache) return Promise.resolve(cache)

    if (!hydratePromise) {
      hydratePromise = storage
        .get(storageKey, {})
        .then((blob) => {
          // A concurrent hydrate may have set it already - keep that object, as writes mutate it
          if (!cache) {
            cache = blob
            dropObsoleteKeys(cache)
          }
          return cache
        })
        .catch((error) => {
          // Cleared so the next caller retries, or one transient failure would poison every call
          hydratePromise = null
          throw error
        })
    }

    return hydratePromise
  }

  return {
    _brand: 'Storage',
    async get(key: string) {
      const blob = await hydrate()

      return blob[key] ?? null
    },
    async set(key: string, value: string) {
      const blob = await hydrate()

      // The SDK re-saves its whole store every sync; skip rewriting a multi-MB blob when unchanged
      if (blob[key] === value) return

      blob[key] = value

      await persist(blob)
    }
  }
}

/**
 * Derives plugin keys without giving the plugin the recovery phrase, unlike the SDK's
 * `MnemonicKeystore`. `deriveKey` must whitelist its paths - see
 * `KeystoreController.derivePrivacyKey`.
 *
 * Cached because the SDK asks for its signing key on every note it signs, and each derivation is a
 * pbkdf2 over the seed. Cached as a promise, so chains syncing at once share one derivation, and
 * dropped on failure, so the next call retries. Dropped with the instance, so a lock or seed
 * change clears it.
 */
export const createKohakuKeystore = (deriveKey: (path: string) => Promise<Hex>): Keystore => {
  const cache = new Map<string, Promise<Hex>>()

  return {
    deriveAt(path: string) {
      const cached = cache.get(path)
      if (cached) return cached

      const key = deriveKey(path).catch((error) => {
        if (cache.get(path) === key) cache.delete(path)
        throw error
      })
      cache.set(path, key)

      return key
    }
  }
}

/** What a plugin reads from a response's `body` reader - the part of the Streams API it uses. */
type BodyReadResult = { done: true; value: undefined } | { done: false; value: Uint8Array }

/**
 * Gives a response a `body` reader when the platform's fetch has none (React Native's), as the
 * plugins read some responses through it, e.g. the Privacy Pools relayer client, and take a
 * missing one for an empty answer. The reader hands over the whole body as one chunk, so a size
 * limit the plugin checks per chunk is still checked, once the body is in. Reads the body only
 * when asked to, so a response read with `json()` or `text()` instead is left as it was.
 */
export const withBodyReader = (response: Response): Response => {
  if (response.body || typeof response.arrayBuffer !== 'function') return response

  let isDone = false
  const finish = async () => {
    isDone = true
  }
  const reader = {
    read: async (): Promise<BodyReadResult> => {
      if (isDone) return { done: true, value: undefined }

      isDone = true
      return { done: false, value: new Uint8Array(await response.arrayBuffer()) }
    },
    cancel: finish,
    releaseLock: () => {},
    closed: Promise.resolve(undefined)
  }

  // An own property, as the response's class has no `body` to set
  Object.defineProperty(response, 'body', {
    value: { locked: false, getReader: () => reader, cancel: finish },
    configurable: true
  })

  return response
}

/**
 * Gives plugins the app's own fetch, so platform wiring and interception stay in one place. A GET
 * to a URL, or a POST to one of `readPostUrls`, fails after `readTimeout` ms. Other requests have
 * no timeout, as they may broadcast and must not be given up on while they could still land.
 * Responses always have a `body` reader - see `withBodyReader`.
 */
export const createKohakuNetwork = (
  fetch: Fetch,
  readTimeout: number,
  /** URLs a POST to only asks for something, such as a relayer's quote, so it can be given up on. */
  readPostUrls: string[] = []
): Network => ({
  fetch: async (input, init) => {
    const isUrl = typeof input === 'string' || input instanceof URL
    const method = init?.method?.toUpperCase() ?? 'GET'
    const isRead =
      isUrl && (method === 'GET' || (method === 'POST' && readPostUrls.includes(input.toString())))
    const response: Response = isRead
      ? await fetchWithTimeout(fetch, input.toString(), init ?? {}, readTimeout)
      : ((await fetch(input as any, init as any)) as unknown as Response)

    return withBodyReader(response)
  }
})

/**
 * Adapts an ethers `JsonRpcProvider` to the plugins' `EthereumProvider`. Reimplements
 * `@kohaku-eth/provider/ethers`, which the app's `moduleResolution: "node"` cannot resolve.
 */
export const createKohakuProvider = (
  provider: JsonRpcProvider
): EthereumProvider<JsonRpcProvider> => ({
  _internal: provider,

  getChainId: async () => (await provider.getNetwork()).chainId,

  async getLogs(filter) {
    const logs = await provider.getLogs({
      address: filter.address as string | undefined,
      topics: filter.topics as (string | null)[] | undefined,
      fromBlock: filter.fromBlock === undefined ? undefined : Number(filter.fromBlock),
      toBlock: filter.toBlock === undefined ? undefined : Number(filter.toBlock)
    })

    return logs.map((log) => ({
      blockNumber: BigInt(log.blockNumber),
      topics: [...log.topics],
      data: log.data,
      address: log.address,
      logIndex: log.index,
      // Read by the plugin's history, which links each event to its transaction
      transactionHash: log.transactionHash
    }))
  },

  getBlockNumber: async () => BigInt(await provider.getBlockNumber()),

  async waitForTransaction(txHash: string) {
    await provider.waitForTransaction(txHash)
  },

  getBalance: (address: string) => provider.getBalance(address),

  getCode: (address: string) => provider.getCode(address),

  async getTransactionReceipt(txHash: string) {
    const receipt = await provider.getTransactionReceipt(txHash)
    if (!receipt) return null

    return {
      blockNumber: BigInt(receipt.blockNumber),
      status: BigInt(receipt.status ?? 0),
      gasUsed: receipt.gasUsed,
      logs: receipt.logs.map((log) => ({
        blockNumber: BigInt(log.blockNumber),
        topics: [...log.topics],
        data: log.data,
        address: log.address,
        logIndex: log.index,
        transactionHash: log.transactionHash
      }))
    }
  },

  request: ({ method, params }) => provider.send(method, (params as unknown[]) ?? []),

  call: async (call) =>
    (await provider.call({
      to: call.to,
      from: call.from,
      data: call.input,
      value: call.value === undefined ? undefined : BigInt(call.value)
    })) as `0x${string}`,

  estimateGas: (call) =>
    provider.estimateGas({
      to: call.to,
      from: call.from,
      data: call.input,
      value: call.value === undefined ? undefined : BigInt(call.value)
    }),

  getGasPrice: async () => (await provider.getFeeData()).gasPrice ?? 0n,

  getTransactionCount: (address: string, block?: number) =>
    provider.getTransactionCount(address, block)
})
