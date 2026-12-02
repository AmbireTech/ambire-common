import { keccak256 } from 'ethers'

import { BUNDLED_ERC7730_REGISTRY } from '../../consts/erc7730'
import { KNOWN_SAFE_PROXY_CODE_HASHES, KNOWN_SAFE_SINGLETONS } from '../../consts/safe'
import { IEventEmitterRegistryController } from '../../interfaces/eventEmitter'
import { IProvidersController, RPCProvider } from '../../interfaces/provider'
import { IUiController } from '../../interfaces/ui'
import { Message } from '../../interfaces/userRequest'
import { AccountOp } from '../../libs/accountOp/accountOp'
import {
  ERC7730_DESCRIPTOR_WAIT_MS,
  SAFE_PROXY_SINGLETON_SLOT,
  SAFE_SINGLETON_CACHE_TTL_MS,
  SUPPORTED_ERC7730_SCHEMA_FILES
} from '../../libs/humanizer/erc7730/consts'
import {
  combineDescriptors,
  getIncludedPaths,
  getSchemaFileName,
  validateDescriptor
} from '../../libs/humanizer/erc7730/descriptor'
import {
  ERC7730_MAX_RESOLUTION_DEPTH,
  getAddressFromStorageSlot,
  planErc7730MessageWants,
  planErc7730Wants,
  resolveErc7730Descriptors,
  resolveErc7730MessageDescriptor,
  selectEip712DescriptorPath
} from '../../libs/humanizer/erc7730/registry'
import {
  EMPTY_ERC7730_KNOWN,
  Erc7730CallDescriptors,
  Erc7730Descriptor,
  Erc7730Known,
  Erc7730Registry,
  Erc7730RegistryIndexes,
  Erc7730ResolvedDescriptor,
  Erc7730Want
} from '../../libs/humanizer/erc7730/types'
import { getRegistryKey, getSafeSingletonKey } from '../../libs/humanizer/erc7730/utils'
import { withTimeout } from '../../utils/with-timeout'
import EventEmitter from '../eventEmitter/eventEmitter'

/** Reads a key of a lookup table, ignoring anything inherited from `Object.prototype` */
const getOwn = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined

/**
 * Owns ERC-7730 "clear signing" descriptors: looking them up in the registry the wallet ships with
 * (`BUNDLED_ERC7730_REGISTRY`), and reading which contract a Safe proxy delegates to.
 *
 * Descriptors are never fetched - the registry is bundled with the app and refreshed with every
 * release - so describing a transaction or a message sends nothing about it anywhere. The only
 * reads are the RPC reads for Safe proxies, from the network the transaction is on. The index and
 * each descriptor are loaded from the bundle the first time they are used, and each descriptor is
 * merged with what it includes once.
 *
 * The library in `libs/humanizer/erc7730` is entirely synchronous and performs no I/O. It reports
 * what it is *missing* as `Erc7730Want`s; this controller answers them and asks again, until
 * nothing is missing. Each round is one parallel batch, and each nesting level takes one round.
 */
export class Erc7730Controller extends EventEmitter {
  #registry: Erc7730Registry

  #ui: IUiController

  /** Reads a Safe proxy's singleton slot; undefined where no RPC access is available. */
  #providers: IProvidersController | undefined

  /** The indexes of the registry, loaded on the first lookup */
  #indexes: Promise<Erc7730RegistryIndexes> | null = null

  /**
   * The descriptors loaded so far, by their path in the registry, as their files have them: the
   * descriptor once it passed validation, or null if it is missing, unsupported or invalid
   */
  #descriptors = new Map<string, Promise<Erc7730Descriptor | null>>()

  /**
   * The descriptors used so far, by their path in the registry, with everything they include merged
   * into them, or null if any of them can't be used. Each is merged once, as the registry never
   * changes while the wallet runs
   */
  #mergedDescriptors = new Map<string, Promise<Erc7730Descriptor | null>>()

  #safeSingletons = new Map<string, { singleton: string | null; readAt: number }>()

  #safeSingletonReads = new Map<string, Promise<string | null>>()

  constructor({
    providers,
    ui,
    registry = BUNDLED_ERC7730_REGISTRY,
    eventEmitterRegistry
  }: {
    /** Omit where no RPC access is available. */
    providers?: IProvidersController
    ui: IUiController
    /** The registry descriptors are looked up in. Only tests pass one of their own. */
    registry?: Erc7730Registry
    eventEmitterRegistry?: IEventEmitterRegistryController
  }) {
    super(eventEmitterRegistry)

    this.#registry = registry
    this.#ui = ui
    this.#providers = providers
  }

  //
  // Answering wants
  //

  /**
   * Caches a load by its key until it fails, so that a load that failed (e.g. a part of the bundle
   * that could not be read) is tried again next time, instead of being cached as a failure
   */
  static #cacheUntilRejected<T>(
    cache: Map<string, Promise<T>>,
    key: string,
    load: () => Promise<T>
  ): Promise<T> {
    const cached = cache.get(key)
    if (cached) return cached

    const loading = load()
    cache.set(key, loading)
    loading.catch(() => {
      if (cache.get(key) === loading) cache.delete(key)
    })

    return loading
  }

  /** The indexes of the registry. Rejects if they could not be loaded */
  #getIndexes(): Promise<Erc7730RegistryIndexes> {
    if (!this.#indexes) {
      const loading = this.#registry.loadIndexes()
      this.#indexes = loading
      loading.catch(() => {
        if (this.#indexes === loading) this.#indexes = null
      })
    }

    return this.#indexes
  }

  /**
   * A descriptor as its file has it, checked. Throws if it isn't there (undefined), is of a version
   * of ERC-7730 the wallet doesn't support or isn't valid. The errors are reported, so they name no
   * descriptor path
   */
  static #checkDescriptor(descriptor: unknown): Erc7730Descriptor {
    if (descriptor === undefined) {
      throw new Error('An ERC-7730 descriptor is not in the registry')
    }
    // Checked before the shape, so that a newer version is reported as such, not as invalid
    const schemaFileName = getSchemaFileName(descriptor)
    if (!schemaFileName || !SUPPORTED_ERC7730_SCHEMA_FILES.has(schemaFileName)) {
      throw new Error(`Unsupported ERC-7730 schema: ${schemaFileName ?? 'none declared'}`)
    }
    // Throws if the descriptor is invalid
    if (!validateDescriptor(descriptor)) {
      throw new Error('An ERC-7730 descriptor is invalid')
    }

    return descriptor
  }

  /**
   * A descriptor by its path in the registry, loaded and validated the first time it is used, or
   * null if it isn't in the registry, isn't of a supported version or isn't valid. That is reported
   * only the first time, as the calls of an accountOp are humanized again on every update of it.
   * Rejects if the descriptor could not be loaded, which is not cached
   */
  #getDescriptor(registryPath: string): Promise<Erc7730Descriptor | null> {
    return Erc7730Controller.#cacheUntilRejected(this.#descriptors, registryPath, async () => {
      // Outside of the `try`: a descriptor that could not be loaded rejects, and is not cached
      const descriptor = await this.#registry.loadDescriptor(registryPath)
      try {
        return Erc7730Controller.#checkDescriptor(descriptor)
      } catch (error: any) {
        this.emitError({
          message:
            'Some transaction details could not be loaded. The transaction will still be readable, just with less detail.',
          level: 'silent',
          error
        })

        return null
      }
    })
  }

  /**
   * A descriptor with everything it includes, at any depth, merged into it, or null if any of them
   * can't be used. Loads a level of includes at a time, then merges each descriptor once (see
   * `getIncludedPaths`), also when several of them include it. Includes that loop are followed once
   */
  #getMergedDescriptor(registryPath: string): Promise<Erc7730Descriptor | null> {
    return Erc7730Controller.#cacheUntilRejected(
      this.#mergedDescriptors,
      registryPath,
      async () => {
        const { includes } = await this.#getIndexes()
        const getIncludesOf = (path: string) => getOwn(includes, path) ?? []
        const loaded = new Map<string, Erc7730Descriptor | null>()

        let level = [registryPath]
        while (level.length) {
          const descriptors = await Promise.all(level.map((path) => this.#getDescriptor(path)))
          level.forEach((path, index) => loaded.set(path, descriptors[index] ?? null))
          const nextLevel = level
            .filter((path) => loaded.get(path))
            .flatMap(getIncludesOf)
            .filter((path) => !loaded.has(path))
          level = [...new Set(nextLevel)]
        }

        const paths = getIncludedPaths(registryPath, (path) =>
          loaded.get(path) ? getIncludesOf(path) : null
        )
        if (!paths) return null

        return combineDescriptors(
          paths.flatMap((path) => {
            const descriptor = loaded.get(path)
            return descriptor ? [descriptor] : []
          })
        )
      }
    )
  }

  async #readSafeSingleton(provider: RPCProvider, safeAddress: string): Promise<string | null> {
    const [code, slotValue] = await withTimeout(
      () =>
        Promise.all([
          provider.getCode(safeAddress),
          provider.getStorage(safeAddress, SAFE_PROXY_SINGLETON_SLOT)
        ]),
      {
        timeoutMs: ERC7730_DESCRIPTOR_WAIT_MS,
        message: 'Timed out fetching a Safe singleton'
      }
    )

    // Any contract can put a registered address in slot 0 to borrow its descriptor, but only
    // a real SafeProxy forwards its calls to that address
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
  async #getSafeSingleton(chainId: bigint, safeAddress: string): Promise<string | null> {
    const provider = this.#providers?.providers[chainId.toString()]
    if (!provider) return null

    const key = getSafeSingletonKey(chainId, safeAddress)
    const cached = this.#safeSingletons.get(key)
    if (cached && Date.now() - cached.readAt < SAFE_SINGLETON_CACHE_TTL_MS) return cached.singleton

    const pending = this.#safeSingletonReads.get(key)
    if (pending) return pending

    const read = this.#readSafeSingleton(provider, safeAddress)
      .then((singleton) => {
        this.#safeSingletons.set(key, { singleton, readAt: Date.now() })

        return singleton
      })
      .catch((error: any) => {
        this.emitError({
          message:
            'Something went wrong while reading the details of a Safe account. Its transactions will still be readable, just with less detail.',
          level: 'silent',
          error
        })

        // A read that fails leaves the stale value in place rather than losing it
        return cached ? cached.singleton : null
      })
      .finally(() => {
        this.#safeSingletonReads.delete(key)
      })

    this.#safeSingletonReads.set(key, read)

    return read
  }

  /**
   * Answers one want, always recording something - a value, or a negative - so the planner stops
   * asking for it. A missing or invalid descriptor is recorded as a negative rather than thrown, so
   * one unusable descriptor degrades to the built-in humanization instead of losing the whole op;
   * anything unexpected that throws is reported and recorded as a negative too.
   */
  async #answer(want: Erc7730Want, known: Erc7730Known): Promise<void> {
    try {
      await this.#lookUpWant(want, known)
    } catch (error: any) {
      this.emitError({
        message:
          'Some transaction details could not be loaded. The transaction will still be readable, just with less detail.',
        level: 'silent',
        error
      })
      this.#recordUnavailable(want, known)
    }
  }

  #recordUnavailable(want: Erc7730Want, known: Erc7730Known) {
    switch (want.kind) {
      case 'safeSingleton':
        known.safeSingletons[getSafeSingletonKey(want.chainId, want.address)] = null
        break
      case 'contractDescriptor':
        known.contractDescriptors[getRegistryKey(want.chainId, want.address)] = null
        break
      case 'eip712Descriptor': {
        const registryKey = getRegistryKey(want.chainId, want.verifyingContract)
        known.eip712Descriptors[`${registryKey}:${want.primaryType}`] = null
        break
      }
      default: {
        // A new want kind that records nothing here would be re-asked on every round and then
        // silently dropped, so this makes adding one a compile error instead
        const unhandled: never = want
        throw new Error(`Unhandled ERC-7730 want: ${JSON.stringify(unhandled)}`)
      }
    }
  }

  async #lookUpWant(want: Erc7730Want, known: Erc7730Known): Promise<void> {
    if (want.kind === 'safeSingleton') {
      const singleton = await this.#getSafeSingleton(want.chainId, want.address)
      known.safeSingletons[getSafeSingletonKey(want.chainId, want.address)] = singleton

      return
    }

    const { calldataIndex, eip712Index } = await this.#getIndexes()

    if (want.kind === 'contractDescriptor') {
      const key = getRegistryKey(want.chainId, want.address)
      const path = getOwn(calldataIndex, key)
      // A contract whose descriptor can't be used is recorded as having none, the same as one
      // that isn't registered, so a Safe proxy pointing at it is still followed to its singleton
      const descriptor = path ? await this.#getMergedDescriptor(path) : null

      if (!path || !descriptor) {
        known.contractDescriptors[key] = null

        return
      }

      known.contractDescriptors[key] = { path }
      known.descriptorsByPath[path] = descriptor

      return
    }

    const registryKey = getRegistryKey(want.chainId, want.verifyingContract)
    const key = `${registryKey}:${want.primaryType}`
    // The index lists only the descriptors of a contract, and the format of a message is found
    // among these, with the formats of everything they include
    const candidates = await Promise.all(
      (getOwn(eip712Index, registryKey) ?? []).map(async (path) => {
        const descriptor = await this.#getMergedDescriptor(path)

        return { path, descriptor, formats: Object.keys(descriptor?.display?.formats ?? {}) }
      })
    )
    const path = selectEip712DescriptorPath(candidates, want.primaryType, want.encodeTypeHash)
    const descriptor = candidates.find((candidate) => candidate.path === path)?.descriptor

    if (!path || !descriptor) {
      known.eip712Descriptors[key] = null

      return
    }

    known.eip712Descriptors[key] = { path }
    known.descriptorsByPath[path] = descriptor
  }

  /**
   * Asks the library what it is missing, looks that batch up, and asks again - until it wants
   * nothing more. Each round uncovers the next nesting level, and terminates because nested
   * calldata is strictly shorter than its parent; the depth cap is a backstop.
   */
  async #gather(plan: (known: Erc7730Known) => Erc7730Want[]): Promise<Erc7730Known> {
    // Providers are constructed after their networks load, so a lookup before that settles would
    // find nothing and record a Safe as having no singleton
    await this.#providers?.initialLoadPromise

    const known: Erc7730Known = {
      contractDescriptors: { ...EMPTY_ERC7730_KNOWN.contractDescriptors },
      eip712Descriptors: { ...EMPTY_ERC7730_KNOWN.eip712Descriptors },
      descriptorsByPath: { ...EMPTY_ERC7730_KNOWN.descriptorsByPath },
      safeSingletons: { ...EMPTY_ERC7730_KNOWN.safeSingletons }
    }

    for (let round = 0; round < ERC7730_MAX_RESOLUTION_DEPTH; round++) {
      const wants = plan(known)
      if (!wants.length) break

      await Promise.all(wants.map((want) => this.#answer(want, known)))
    }

    return known
  }

  //
  // Descriptor lookups
  //

  async getDescriptorsForAccountOp(accountOp: AccountOp): Promise<Erc7730CallDescriptors> {
    try {
      const known = await this.#gather((state) => planErc7730Wants(accountOp, state))

      return resolveErc7730Descriptors(accountOp, known)
    } catch (error: any) {
      this.emitError({
        message:
          'Some transaction details could not be loaded. The transaction will still be readable, just with less detail.',
        level: 'silent',
        error
      })

      // Nothing usable was looked up, but built-in descriptors need no lookup at all
      return resolveErc7730Descriptors(accountOp, EMPTY_ERC7730_KNOWN)
    }
  }

  async getDescriptorForMessage(message: Message): Promise<Erc7730ResolvedDescriptor | null> {
    try {
      const known = await this.#gather((state) => planErc7730MessageWants(message, state))

      return resolveErc7730MessageDescriptor(message, known)
    } catch (error: any) {
      this.emitError({
        message:
          'Some details of this message could not be loaded. The message will still be readable, just with less detail.',
        level: 'silent',
        error
      })

      return null
    }
  }

  /**
   * The UI-facing counterpart of `getDescriptorsForAccountOp`, for screens that humanize an
   * accountOp themselves (transaction history, Benzin). Replies to the awaiting `dispatchAndWait`
   * rather than returning, since the UI and this controller are separate contexts in the extension.
   */
  async resolveDescriptorsForAccountOp(accountOp: AccountOp, requestId: string) {
    try {
      const descriptors = await this.getDescriptorsForAccountOp(accountOp)

      this.#ui.message.sendUiMessage({ requestId, ok: true, res: descriptors })
    } catch (error: any) {
      this.#ui.message.sendUiMessage({
        requestId,
        ok: false,
        error: error?.message || 'Failed to resolve the transaction details'
      })
    }
  }
}
