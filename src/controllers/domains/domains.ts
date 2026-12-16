import { getAddress, isAddress } from 'ethers'

import { Contacts } from '@/interfaces/addressBook'

import EmittableError from '../../classes/EmittableError'
import {
  PERSIST_DOMAIN_FOR_FAILED_LOOKUP_IN_MS,
  PERSIST_DOMAIN_FOR_IN_MS,
  RESOLUTION_VERIFY_TIMEOUT_MS,
  REVERSE_LOOKUP_TIMEOUT_MS
} from '../../consts/domains'
import {
  Domains,
  ExtraReverseData,
  IDomainsController,
  ResolveDomainFailure,
  ResolvedReverseEntry,
  ReverseLookupOptions
} from '../../interfaces/domains'
import { IEventEmitterRegistryController } from '../../interfaces/eventEmitter'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { Network } from '../../interfaces/network'
import { RPCProviders } from '../../interfaces/provider'
import { IStorageController } from '../../interfaces/storage'
import { IVerificationController } from '../../interfaces/verification'
import {
  carryOverExpiry,
  getMissingNameInGracePeriod,
  getUserFacingResolutionError,
  removeNamesOfServices
} from '../../libs/domains/domains'
// Import directly from ensDomains.ts, not the barrel (./index.ts). With tslib 2,
// `export *` re-exports become getter-only bindings that jest.spyOn cannot override,
// so domains.test.ts must spy on this same direct-file module instance.
import { NameExpiry, ReverseLookupResult } from '../../services/ensDomains/ensDomains'
import {
  DEFAULT_RESOLVERS,
  getPrimaryName,
  isNameExpiryStale,
  matchNameResolver,
  NameResolver,
  NameServiceId,
  PrimaryName,
  ResolveContext,
  ResolvedNames
} from '../../services/nameResolvers'
import { withTimeout } from '../../utils/with-timeout'
import EventEmitter from '../eventEmitter/eventEmitter'
import { onFeatureFlagChange } from '../featureFlags/onFeatureFlagChange'

/**
 * Domains controller- responsible for handling the reverse lookup of addresses to names across
 * every name service the user has not turned off.
 * Resolved names are saved in `domains` for a short period of time(15 minutes) to avoid unnecessary lookups.
 */
export class DomainsController extends EventEmitter implements IDomainsController {
  #providers: RPCProviders = {}

  #verification?: IVerificationController

  #defaultNetworksMode: 'mainnet' | 'testnet' = 'mainnet'

  #storage?: IStorageController

  #featureFlags?: IFeatureFlagsController

  /**
   * Every name service the controller knows. Defaults to the built-in set; overridable for tests.
   * The ones in `disabledNameServiceIds` are skipped.
   */
  #resolvers: NameResolver[]

  #getNetwork: (chainId: bigint) => Network | undefined

  /** Stores ENS names, avatars, and metadata (timestamps) indexed by account address */
  domains: Domains = {}

  /** Maps domain names to account addresses; necessary because the 'domains' state
   * only indexes by address, making getting an address for an existing domain name inefficient.
   * And is also problematic if a domain name that has been resolved doesn't have a corresponding address
   * (because no one owns it). We don't want to keep trying to resolve it every time.
   */
  domainToAddresses: {
    [domain: string]: {
      address: string | undefined
      type: NameServiceId
    }
  } = {}

  /** Name services the user turned off. Their names are neither resolved nor shown. */
  disabledNameServiceIds: NameServiceId[] = []

  /** Loads `disabledNameServiceIds`. Lookups wait for it, so a service turned off is never asked. */
  #initialLoadPromise: Promise<void>

  loadingAddresses: string[] = []

  resolveDomainsStatus: { [domain: string]: 'LOADING' | 'RESOLVED' | 'FAILED' | undefined } = {}

  resolveDomainsErrors: { [domain: string]: ResolveDomainFailure | undefined } = {}

  verifiedDomainsStatus: { [domain: string]: 'VERIFIED' | undefined } = {}

  #reverseLookupPromises: { [address: string]: Promise<void> | undefined } = {}

  #persisting = false

  #persistScheduled = false

  constructor({
    eventEmitterRegistry,
    providers,
    verification,
    defaultNetworksMode,
    storage,
    featureFlags,
    resolvers,
    getNetwork
  }: {
    eventEmitterRegistry?: IEventEmitterRegistryController
    providers: RPCProviders
    verification?: IVerificationController
    defaultNetworksMode?: 'mainnet' | 'testnet'
    // Not needed for rewards/benzin as they are used for persistence and privacy opt-outs,
    // which are not relevant there
    storage?: IStorageController
    featureFlags?: IFeatureFlagsController
    resolvers?: NameResolver[]
    getNetwork: (chainId: bigint) => Network | undefined
  }) {
    super(eventEmitterRegistry)

    this.#providers = providers
    this.#verification = verification
    if (defaultNetworksMode) this.#defaultNetworksMode = defaultNetworksMode
    this.#storage = storage
    this.#featureFlags = featureFlags
    this.#resolvers = resolvers ?? DEFAULT_RESOLVERS
    this.#getNetwork = getNetwork
    this.#initialLoadPromise = this.#loadDisabledNameServiceIds()

    if (this.#featureFlags)
      onFeatureFlagChange(this.#featureFlags, 'domainsAvatars', (isEnabled) => {
        if (isEnabled) void this.#refetchAvatarsOnNextLookup()
      })
  }

  async #loadDisabledNameServiceIds() {
    if (!this.#storage) return

    try {
      const storedDisabledIds = await this.#storage.get('disabledNameServiceIds', [])
      this.disabledNameServiceIds = this.#filterKnownServiceIds(storedDisabledIds)
    } catch (error: any) {
      this.emitError({
        message: 'Something went wrong when loading your name service settings.',
        level: 'silent',
        error
      })
    }
  }

  #isNetworkEnabled(chainId: bigint): boolean {
    const network = this.#getNetwork(chainId)
    return !!network && !network.disabled
  }

  /**
   * Initializes the controller with the data persisted in storage
   * As the domains in storage may be from one time requests in sign message/sign account op, we don't want
   * to load them all in a public variable which will be sent to the UI. Instead, we filter only the domains
   * that are in the address book, which includes accounts and address book contacts
   */
  async init(contacts: Contacts) {
    if (!this.#storage) return

    await this.#initialLoadPromise

    let domainsFromStorage: Domains = {}

    try {
      // The stored shape is normalized to the current one by a StorageController migration.
      domainsFromStorage = await this.#storage.get('domainsCache', {})
    } catch (error: any) {
      this.emitError({
        message:
          'Something went wrong when loading the Domains cache. Please try again or contact support if the problem persists.',
        level: 'silent',
        error
      })
    }

    const domains: Domains = {}

    for (const [addressInDomains, data] of Object.entries(domainsFromStorage)) {
      if (!data) continue

      const isExpired = data.expiry && data.expiry.gracePeriodEndsAt < Date.now()
      // Expiry tracks the primary name, so that is the name that expired
      const expiredPrimary = isExpired ? getPrimaryName(data.names) : null

      if (isExpired) {
        // Drop the expired primary name (but keep names from other services)
        if (expiredPrimary) data.names[expiredPrimary.id] = null
        delete data.avatar
        delete data.expiry
        // If we don't delete it the update may be skipped if it's within the TTL
        delete data.updatedAt
      }

      const isInContacts = contacts.some(({ address }) => address === addressInDomains)
      if (isInContacts)
        domains[addressInDomains] = removeNamesOfServices(data, this.disabledNameServiceIds)
    }

    this.domains = domains

    this.emitUpdate()
  }

  get #shouldLookupAllAccounts() {
    return !!this.#featureFlags?.isFeatureEnabled('domainsLookupAllAccounts')
  }

  /** Standalone apps without privacy controls preserve their existing avatar behavior. */
  get #shouldResolveAvatars() {
    return !this.#featureFlags || this.#featureFlags.isFeatureEnabled('domainsAvatars')
  }

  /** Standalone apps without privacy controls keep resolving the names stored offchain. */
  get #shouldUseCcipRead() {
    return !this.#featureFlags || this.#featureFlags.isFeatureEnabled('domainsCcipRead')
  }

  #context(): ResolveContext {
    return {
      getProvider: (chainId: string) =>
        this.#isNetworkEnabled(BigInt(chainId)) ? this.#providers[chainId] : undefined,
      networkMode: this.#defaultNetworksMode,
      ccipRead: this.#shouldUseCcipRead
    }
  }

  #resolverById(id: NameServiceId): NameResolver | undefined {
    return this.#resolvers.find((resolver) => resolver.id === id)
  }

  #isNameServiceDisabled(id: NameServiceId): boolean {
    return this.disabledNameServiceIds.includes(id)
  }

  #getNameServiceTurnedOffError(resolver: NameResolver) {
    return new EmittableError({
      level: 'silent',
      message: `${resolver.label} names are turned off. You can turn them on in Settings > General > Name services.`
    })
  }

  /** Drops duplicates and ids of services this controller does not know (e.g. from an older or newer app). */
  #filterKnownServiceIds(ids: unknown[]): NameServiceId[] {
    const knownIds = this.#resolvers.map((resolver) => resolver.id)
    return knownIds.filter((id) => ids.includes(id))
  }

  /** Turns one name service on or off. Unknown ids are ignored. */
  async setNameServiceEnabled(id: NameServiceId, isEnabled: boolean) {
    if (!this.#resolverById(id)) return
    await this.#initialLoadPromise

    const isDisabled = this.#isNameServiceDisabled(id)
    if (isEnabled === !isDisabled) return

    await this.#setDisabledNameServiceIds(
      isEnabled
        ? this.disabledNameServiceIds.filter((disabledId) => disabledId !== id)
        : [...this.disabledNameServiceIds, id]
    )
  }

  /** Replaces the name services the user turned off (used by app data sync). Unknown ids are dropped. */
  async setDisabledNameServiceIds(ids: string[]) {
    await this.#initialLoadPromise
    await this.#setDisabledNameServiceIds(this.#filterKnownServiceIds(ids))
  }

  async #setDisabledNameServiceIds(ids: NameServiceId[]) {
    const isSame =
      ids.length === this.disabledNameServiceIds.length &&
      ids.every((id) => this.#isNameServiceDisabled(id))
    if (isSame) return

    const newlyDisabledIds = ids.filter((id) => !this.#isNameServiceDisabled(id))
    const hasNewlyEnabled = this.disabledNameServiceIds.some((id) => !ids.includes(id))
    this.disabledNameServiceIds = ids

    this.#hideNamesOfServices(newlyDisabledIds)
    // Refetch on the next lookup instead of right away, so turning a service on sends no requests by itself
    if (hasNewlyEnabled) this.#markAllDomainsStale()

    this.emitUpdate()

    try {
      await this.#storage?.set('disabledNameServiceIds', this.disabledNameServiceIds)
    } catch (error: any) {
      this.emitError({
        error,
        level: 'silent',
        message: 'Unable to save your name service settings.'
      })
    }

    await this.#persistDomains()
  }

  #hideNamesOfServices(serviceIds: NameServiceId[]) {
    if (!serviceIds.length) return

    Object.entries(this.domains).forEach(([address, entry]) => {
      if (!entry) return
      this.domains[address] = removeNamesOfServices(entry, serviceIds)
    })

    Object.entries(this.domainToAddresses).forEach(([domain, { type }]) => {
      if (serviceIds.includes(type)) delete this.domainToAddresses[domain]
    })
  }

  /** The names saved while avatars were off have none. Turning avatars on sends no requests by itself. */
  async #refetchAvatarsOnNextLookup() {
    this.#markAllDomainsStale()
    this.emitUpdate()
    await this.#persistDomains()
  }

  #markAllDomainsStale() {
    Object.values(this.domains).forEach((entry) => {
      if (!entry) return
      delete entry.updatedAt
      delete entry.updateFailedAt
    })
  }

  /**
   * Persists domains in storage. Writing in storage concurrently is not a good practice,
   * but using a full-blown queue is overkill and not applicable for the domains controller as we
   * are always storing this.domains. That's why this method awaits the running call (if any), skips
   * any intermediary calls, and queues the last one (e.g., if 5 calls are made, the running one is awaited and only
   * the fifth one is executed afterwards)
   */
  async #persistDomains() {
    if (!this.#storage) return

    if (this.#persisting) {
      this.#persistScheduled = true
      return
    }

    this.#persisting = true
    try {
      await this.#storage.set('domainsCache', this.domains)
    } catch (e) {
      console.warn('domains: failed to persist domains cache', e)
    } finally {
      this.#persisting = false
      if (this.#persistScheduled) {
        this.#persistScheduled = false
        void this.#persistDomains()
      }
    }
  }

  /**
   * A resolve context backed by the Colibri verifier providers instead of the app's RPC providers.
   * Resolving a domain through it re-runs the exact same service against Colibri's proven state.
   * A service whose chain has no ready verifier (e.g. Namoshi on Citrea) gets `undefined` here, so
   * its `resolve` returns null and verification is skipped rather than special-cased per service.
   */
  #verificationContext(): ResolveContext {
    return {
      getProvider: (chainId: string) =>
        this.#verification?.getReadyProvider(BigInt(chainId)) ?? undefined,
      networkMode: this.#defaultNetworksMode,
      ccipRead: this.#shouldUseCcipRead
    }
  }

  /**
   * Cross-checks an RPC-resolved address by re-resolving the domain through the same service against
   * Colibri's proven state. Returns true on a match, false when no ready verifier exists for the
   * service's chain (verification is skipped), and throws a user-facing error on a genuine mismatch.
   */
  async #verifyResolvedAddress(resolver: NameResolver, domain: string, address: string) {
    const verified = await withTimeout(
      () => resolver.resolve(domain, this.#verificationContext(), { resolveAvatar: false }),
      { timeoutMs: RESOLUTION_VERIFY_TIMEOUT_MS }
    )

    if (!verified) return false

    if (!verified.address && !address) return false
    if (verified.address && address && getAddress(verified.address) === getAddress(address)) {
      return true
    }

    throw new EmittableError({
      level: 'silent',
      message: `${resolver.label} resolution mismatch for ${domain}: RPC returned ${address}, Colibri returned ${verified.address}`
    })
  }

  async #setResolveDomainFailure(domain: string, error: any) {
    const failure = getUserFacingResolutionError(error)

    if (failure) {
      this.resolveDomainsErrors = {
        ...this.resolveDomainsErrors,
        [domain]: failure
      }
    } else {
      delete this.resolveDomainsErrors[domain]
    }
    this.resolveDomainsStatus[domain] = 'FAILED'
    await this.forceEmitUpdate()
    this.resolveDomainsStatus[domain] = undefined
  }

  async batchReverseLookup(addresses: string[], updateExpiryForAddresses?: string[]) {
    const normalizedAddresses = this.#normalizeAddresses(addresses)
    const addressesToLookup = this.#getAddressesToLookup(normalizedAddresses)

    if (addressesToLookup.length) {
      const batchPromise = this.#reverseLookup(
        addressesToLookup,
        false,
        updateExpiryForAddresses
      ).finally(() => {
        addressesToLookup.forEach((address) => {
          this.#reverseLookupPromises[address] = undefined
        })
      })

      addressesToLookup.forEach((address) => {
        this.#reverseLookupPromises[address] = batchPromise
      })
    }

    // Await both the freshly started lookups and any lookups for the requested
    // addresses that are already in flight (e.g. from an earlier batch or a
    // single reverseLookup), so callers never resolve before the data is ready.
    const pendingPromises = normalizedAddresses
      .map((address) => this.#reverseLookupPromises[address])
      .filter((promise): promise is Promise<void> => !!promise)

    if (!pendingPromises.length) return

    await Promise.all(pendingPromises)

    this.emitUpdate()
  }

  /**
   * Resolves a domain and persists it to state only if resolution succeeds.
   */
  async resolveDomain({ domain }: { domain: string }) {
    // Matched over every service, so a name of a turned-off service never falls through to ENS
    const resolver = matchNameResolver(this.#resolvers, domain)

    // No service owns this domain (unsupported TLD). Mark it
    // failed and emit so a UI awaiting this resolution settles instead of hanging forever. With the
    // default resolvers this never happens (ENS is the always-active fallback), but a resolver set
    // without a fallback would otherwise leave the caller's promise unresolved.

    // @TODO: Consider persisting a "no owner" result to avoid repeated lookups for unsupported domains, but only if the domain is valid (e.g., not a random string). Otherwise, we could end up caching a lot of junk.
    if (!resolver) {
      await this.#setResolveDomainFailure(domain, new Error(`No resolver for ${domain}`))
      return
    }

    await this.#initialLoadPromise
    if (this.#isNameServiceDisabled(resolver.id)) {
      await this.#setResolveDomainFailure(domain, this.#getNameServiceTurnedOffError(resolver))
      return
    }

    const name = resolver.normalize(domain)
    if (!name) {
      await this.#setResolveDomainFailure(domain, new Error(`Invalid domain name: ${domain}`))
      return
    }

    if (
      this.resolveDomainsStatus[domain] === 'LOADING' ||
      this.resolveDomainsStatus[domain] === 'RESOLVED'
    ) {
      return
    }

    this.resolveDomainsStatus[domain] = 'LOADING'
    delete this.resolveDomainsErrors[domain]
    delete this.verifiedDomainsStatus[domain]
    await this.forceEmitUpdate()

    // A fresh resolution needs the owning service's network.
    const requiredChainId = resolver.requiredChainId(this.#defaultNetworksMode)
    if (requiredChainId && !this.#isNetworkEnabled(BigInt(requiredChainId))) {
      const network = this.#getNetwork(BigInt(requiredChainId))
      await this.#setResolveDomainFailure(
        domain,
        new EmittableError({
          level: 'silent',
          message: `${network?.name ?? 'The required network'} is disabled. Enable it to resolve ${
            resolver.label
          } domains.`
        })
      )
      return
    }

    await resolver
      .resolve(name, this.#context(), { resolveAvatar: this.#shouldResolveAvatars })
      .then(async (result) => {
        if (result?.address) {
          // Verify before caching, so a mismatch throws into the catch and nothing bad is persisted.
          const isVerified = await this.#verifyResolvedAddress(resolver, name, result.address)
          // The user may have turned the service off while it was resolving
          if (this.#isNameServiceDisabled(resolver.id)) {
            await this.#setResolveDomainFailure(
              domain,
              this.#getNameServiceTurnedOffError(resolver)
            )
            return
          }
          if (isVerified) this.verifiedDomainsStatus[domain] = 'VERIFIED'

          this.domainToAddresses[domain] = {
            address: getAddress(result.address),
            type: resolver.id
          }
          this.#saveResolvedDomain({
            address: result.address,
            avatar: this.#shouldResolveAvatars ? result.avatar : null,
            expiry: result.expiry,
            domain: name,
            type: resolver.id
          })
        } else {
          // The name may have expired or lost its address since it was last resolved
          delete this.domainToAddresses[domain]
        }
        this.resolveDomainsStatus[domain] = 'RESOLVED'
        delete this.resolveDomainsErrors[domain]
        await this.forceEmitUpdate()
        this.resolveDomainsStatus[domain] = undefined

        // Do it after updating the status to not slow down the UI
        if (result?.address) {
          await this.#persistDomains()
        }
      })
      .catch(async (e) => {
        console.error(`Failed to resolve domain: ${domain}`, e)
        this.emitError({
          error: e,
          message: `${resolver.label} resolution failed for ${domain}: ${e?.message || e}`,
          level: 'silent',
          sendCrashReport: e instanceof EmittableError ? e.sendCrashReport : undefined
        })
        await this.#setResolveDomainFailure(domain, e)
      })
  }

  /**
   * Saves an already resolved name for an address. Avatar and expiry track the primary name, so they
   * are only overwritten when the just-resolved service is the primary one.
   */
  #saveResolvedDomain({
    address,
    avatar,
    expiry,
    domain,
    type
  }: {
    address: string
    domain: string
    avatar: string | null
    expiry?: NameExpiry | null
    type: NameServiceId
  }) {
    const checksummedAddress = getAddress(address)
    const existing = this.domains[checksummedAddress]
    const now = Date.now()

    const names: ResolvedNames = { ...existing?.names, [type]: domain }
    const primary = getPrimaryName(names)
    const isPrimary = primary?.id === type

    this.domains[checksummedAddress] = {
      names,
      avatar: isPrimary ? avatar : (existing?.avatar ?? null),
      expiry: isPrimary
        ? expiry !== undefined
          ? expiry
          : carryOverExpiry(existing, names)
        : (existing?.expiry ?? undefined),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
  }

  async reverseLookup(address: string, emitUpdate = true, opts?: ReverseLookupOptions) {
    if (!isAddress(address)) return

    const checksummedAddress = getAddress(address)

    // If a lookup for this address is already in flight (e.g. via
    // batchReverseLookup or a concurrent reverseLookup), await it instead of
    // starting a duplicate, so the caller resolves only once the data is ready.
    const inFlightPromise = this.#reverseLookupPromises[checksummedAddress]
    if (inFlightPromise) {
      await inFlightPromise
      return
    }

    const addressToLookup = this.#getAddressesToLookup([checksummedAddress], opts)[0]

    if (!addressToLookup) return

    this.#reverseLookupPromises[addressToLookup] = this.#reverseLookup(
      [addressToLookup],
      emitUpdate,
      opts?.updateExpiry ? [addressToLookup] : undefined
    ).finally(() => {
      this.#reverseLookupPromises[addressToLookup] = undefined
    })

    await this.#reverseLookupPromises[addressToLookup]
  }

  #normalizeAddresses(addresses: string[]) {
    return [
      ...new Set(
        addresses
          .map((address) => {
            try {
              return getAddress(address)
            } catch {
              return undefined
            }
          })
          .filter((v): v is string => !!v)
      )
    ]
  }

  #isPastTtl(entry: Domains[string] | undefined) {
    if (!entry) return true

    if (entry?.updateFailedAt)
      return Date.now() - entry.updateFailedAt > PERSIST_DOMAIN_FOR_FAILED_LOOKUP_IN_MS

    return Date.now() - (entry?.updatedAt ?? 0) > PERSIST_DOMAIN_FOR_IN_MS
  }

  #getAddressesToLookup(addresses: string[], opts?: ReverseLookupOptions) {
    // The `domainsLookupAllAccounts` flag (off by default = privacy) forces TTL
    // refreshes everywhere; otherwise the per-call mode decides, defaulting to `whenStale`.
    const mode = this.#shouldLookupAllAccounts
      ? 'whenStale'
      : (opts?.privacyUpdateMode ?? 'whenStale')

    if (mode === 'never') return []

    return this.#normalizeAddresses(addresses).filter((checksummedAddress) => {
      const existing = this.domains[checksummedAddress]

      return (
        this.#isPastTtl(existing) &&
        !this.loadingAddresses.includes(checksummedAddress) &&
        !this.#reverseLookupPromises[checksummedAddress]
      )
    })
  }

  #setLookupFailure(address: string) {
    const hasBeenResolvedOnce = !!this.domains[address]?.createdAt

    if (hasBeenResolvedOnce) {
      this.domains[address]!.updateFailedAt = Date.now()
    } else {
      this.domains[address] = { names: {}, updateFailedAt: Date.now() }
    }
  }

  /**
   * Records a lookup that had no service to ask (all are off, or their networks are), so the UI
   * shows the address instead of loading forever. Cached names stay.
   */
  #setLookedUpWithoutService(addresses: string[]) {
    const now = Date.now()

    addresses.forEach((address) => {
      const existing = this.domains[address]
      const nextEntry: Domains[string] = {
        ...existing,
        names: existing?.names ?? {},
        createdAt: existing?.createdAt ?? now,
        updatedAt: now
      }
      delete nextEntry.updateFailedAt
      this.domains[address] = nextEntry
    })
  }

  /**
   * Resolves names for one or multiple addresses across every enabled service.
   */
  async #reverseLookup(
    addressesToLookup: string[],
    emitUpdate = true,
    updateExpiryForAddresses?: string[]
  ) {
    if (!addressesToLookup.length) return

    await this.#initialLoadPromise
    const ctx = this.#context()
    // Skip a service whose network is disabled: without a provider its batch would only fail and
    // retry forever. Dropping it silently lets the other services resolve (reverse lookup has no
    // user-facing error).
    const reverseResolvers = this.#resolvers.filter((resolver) => {
      if (!resolver.capabilities.reverse) return false
      if (this.#isNameServiceDisabled(resolver.id)) return false
      const requiredChainId = resolver.requiredChainId(this.#defaultNetworksMode)
      return !requiredChainId || this.#isNetworkEnabled(BigInt(requiredChainId))
    })
    if (!reverseResolvers.length) {
      this.#setLookedUpWithoutService(addressesToLookup)
      if (emitUpdate) this.emitUpdate()
      await this.#persistDomains()
      return
    }

    this.loadingAddresses.push(...addressesToLookup)
    this.emitUpdate()

    try {
      // One batched reverse lookup per active service; each resolver uses its own chain/provider.
      const byResolver = await Promise.all(
        reverseResolvers.map((resolver) =>
          withTimeout(() => resolver.reverse(addressesToLookup, ctx), {
            timeoutMs: REVERSE_LOOKUP_TIMEOUT_MS
          })
            .then((result) => ({ resolver, result: result ?? {} }))
            .catch(
              () =>
                ({
                  resolver,
                  result: Object.fromEntries(
                    addressesToLookup.map((address) => [address, { name: null, failed: true }])
                  )
                }) as { resolver: NameResolver; result: ReverseLookupResult }
            )
        )
      )

      const resolved: ResolvedReverseEntry[] = addressesToLookup.map((address) => {
        // One unavailable service must not block the names of the others
        const hasEveryServiceFailed = byResolver.every(
          ({ result }) => result[address]?.failed ?? true
        )
        if (hasEveryServiceFailed) return { address, failed: true as const }

        const names: ResolvedNames = {}
        const failedServiceIds: NameServiceId[] = []
        byResolver.forEach(({ resolver, result }) => {
          // The user may have turned the service off while the lookup was running. Skipped here so
          // its avatar and expiry are not fetched
          if (this.#isNameServiceDisabled(resolver.id)) return
          const entry = result[address]
          if (entry && !entry.failed) {
            names[resolver.id] = entry.name
            return
          }

          failedServiceIds.push(resolver.id)
          const cachedName = this.domains[address]?.names[resolver.id]
          if (cachedName !== undefined) names[resolver.id] = cachedName
        })

        return { address, failed: false as const, names, failedServiceIds }
      })

      // Avatars (and, for the selected account, the ENS expiry) can't be resolved in the reverse-lookup
      // batch - avatars need extra NFT/ipfs handling, expiry needs a separate registrar read. Resolve
      // them per address here. It's not a big deal, since most accounts won't have names.
      const extraDataByAddress = Object.fromEntries(
        await Promise.all(
          resolved.map(
            async (entry) =>
              [
                entry.address,
                await this.#resolveExtraData(
                  entry,
                  ctx,
                  !!updateExpiryForAddresses?.includes(entry.address)
                )
              ] as const
          )
        )
      )

      for (const entry of resolved) {
        if (entry.failed) {
          this.#setLookupFailure(entry.address)
          continue
        }

        const { address } = entry
        const now = Date.now()
        const existing = this.domains[address]
        const extra = extraDataByAddress[address]
        const heldName = extra?.heldName
        const names = heldName ? { ...entry.names, [heldName.id]: heldName.name } : entry.names
        // A service without a provider can't succeed on a retry
        const shouldRetrySooner = entry.failedServiceIds.some((id) => {
          const requiredChainId = this.#resolverById(id)?.requiredChainId(this.#defaultNetworksMode)
          return !requiredChainId || !!ctx.getProvider(requiredChainId)
        })
        // Checked again, as the user may have turned a service off while its avatar or expiry loaded
        const nextEntry = removeNamesOfServices(
          {
            names,
            avatar: extra?.avatar ?? null,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
            // Retries sooner, to get the names of the services that failed
            ...(shouldRetrySooner && { updateFailedAt: now }),
            expiry: extra?.expiry ?? carryOverExpiry(existing, names)
          },
          this.disabledNameServiceIds
        )
        this.domains[address] = nextEntry

        // A name kept for its grace period no longer resolves, and a name of a failed service was not
        // confirmed, so neither is mapped to the address
        const primary = getPrimaryName(nextEntry.names)
        const isPrimaryConfirmed =
          !!primary &&
          entry.names[primary.id] === primary.name &&
          !entry.failedServiceIds.includes(primary.id)
        if (isPrimaryConfirmed) this.domainToAddresses[primary.name] = { address, type: primary.id }
      }
    } catch (e: any) {
      console.warn('reverse name lookup failed', e)

      addressesToLookup.forEach((address) => this.#setLookupFailure(address))
    } finally {
      this.loadingAddresses = this.loadingAddresses.filter(
        (loadingAddress) => !addressesToLookup.includes(loadingAddress)
      )

      if (emitUpdate) this.emitUpdate()

      // Don't slow down the UI
      await this.#persistDomains()
    }
  }

  /**
   * Resolves the avatar (and, when requested, the expiry) for the primary name of a reverse-lookup
   * result, using that name's own service. Also confirms an expired name the lookup did not return.
   */
  async #resolveExtraData(
    entry: ResolvedReverseEntry,
    ctx: ResolveContext,
    updateExpiry: boolean
  ): Promise<ExtraReverseData> {
    if (entry.failed) return { avatar: null, expiry: undefined, heldName: null }

    const heldNamePromise = this.#getHeldNameInGracePeriod(entry.address, entry.names, ctx)
    const primary = getPrimaryName(entry.names)
    const resolver = primary && this.#resolverById(primary.id)
    if (!resolver) return { avatar: null, expiry: undefined, heldName: await heldNamePromise }

    // The service is unavailable, so the cached avatar stays with the cached name
    if (entry.failedServiceIds.includes(primary.id)) {
      const existing = this.domains[entry.address]
      const isSamePrimary = getPrimaryName(existing?.names)?.id === primary.id

      return {
        avatar: (isSamePrimary && existing?.avatar) || null,
        expiry: undefined,
        heldName: await heldNamePromise
      }
    }

    const [avatar, expiry, heldName] = await Promise.all([
      this.#shouldResolveAvatars && resolver.capabilities.avatar
        ? withTimeout(() => resolver.getAvatar(primary.name, ctx), {
            timeoutMs: REVERSE_LOOKUP_TIMEOUT_MS
          }).catch(() => null)
        : Promise.resolve(null),
      updateExpiry && resolver.capabilities.expiry
        ? this.#fetchExpiryIfStale(entry.address, primary.name, resolver, ctx)
        : Promise.resolve(undefined),
      heldNamePromise
    ])

    return { avatar, expiry, heldName }
  }

  /**
   * The cached name that expired and no longer resolves, if the address still holds it and can renew
   * it. The expiry banner needs the name for the whole grace period. Null when the name is gone.
   */
  async #getHeldNameInGracePeriod(
    address: string,
    nextNames: ResolvedNames,
    ctx: ResolveContext
  ): Promise<PrimaryName | null> {
    const missingName = getMissingNameInGracePeriod(this.domains[address], nextNames)
    if (!missingName) return null

    const resolver = this.#resolverById(missingName.id)
    if (!resolver?.isHeldInGracePeriod) return null

    try {
      const isHeld = await withTimeout(
        async () => resolver.isHeldInGracePeriod?.(missingName.name, address, ctx),
        { timeoutMs: REVERSE_LOOKUP_TIMEOUT_MS }
      )

      return isHeld ? missingName : null
    } catch (e) {
      this.emitError({
        error: e as Error,
        message: `Failed to check who holds the expired name ${missingName.name}`,
        level: 'silent'
      })

      // Unknown is not the same as gone. The next lookup checks again
      return missingName
    }
  }

  /**
   * Fetches a name's expiry only when the cached value is missing or stale, per the resolver's own
   * refresh policy. Returns `undefined` when the cache is still good or the read fails, so the caller keeps the cached value.
   */
  async #fetchExpiryIfStale(
    checksummedAddress: string,
    name: string,
    resolver: NameResolver,
    ctx: ResolveContext
  ): Promise<NameExpiry | null | undefined> {
    if (!resolver.getExpiry) return undefined

    const cachedExpiry = this.domains[checksummedAddress]?.expiry
    const shouldRefetch = resolver.shouldRefetchExpiry
      ? resolver.shouldRefetchExpiry(name, cachedExpiry)
      : isNameExpiryStale(cachedExpiry)
    if (!shouldRefetch) return undefined

    try {
      return await resolver.getExpiry(name, ctx)
    } catch (e) {
      this.emitError({
        error: e as Error,
        message: `Failed to fetch expiry for ${name}`,
        level: 'silent'
      })

      return undefined
    }
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON()
    }
  }
}
