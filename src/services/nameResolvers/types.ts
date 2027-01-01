import { RPCProvider } from '@/interfaces/provider'
import { NameExpiry, ReverseLookupResult } from '@/services/ensDomains/ensDomains'

export type NameServiceId = 'ens' | 'namoshi' | 'gns' | 'wns' | 'asi'

export type NetworkMode = 'mainnet' | 'testnet'

/** Resolved primary names for an address, keyed by name service. */
export type ResolvedNames = Partial<Record<NameServiceId, string | null>>

/** The name to display for an address, with the service that owns it. */
export type PrimaryName = { id: NameServiceId; name: string }

export type ResolveContext = {
  /**
   * Access to the app's RPC providers (owned by `ProvidersController`). A resolver picks the
   * chain(s) it needs and returns null/failed when a provider it needs is unavailable — it never
   * constructs a provider itself.
   */
  getProvider: (chainId: string) => RPCProvider | undefined
  networkMode: NetworkMode
  /**
   * Whether names stored offchain may resolve through the servers they point to
   * (EIP-3668). When false, nothing is sent to those servers.
   */
  ccipRead: boolean
}

export type ForwardResolution = {
  address: string
  avatar: string | null
  expiry: NameExpiry | null
}

export type ForwardResolutionOptions = {
  /** Skip avatar records and any remote metadata they may reference. */
  resolveAvatar?: boolean
}

/**
 * A name service the wallet can resolve names against. To add one, add a resolver class under
 * `resolvers/` and register it in `resolvers/index.ts`: services that expose an ENS-compatible
 * universal resolver extend `EnsCompatibleResolver`, while a genuinely different system (e.g.
 * Unstoppable, Lens) implements this contract directly.
 */
export interface NameResolver {
  readonly id: NameServiceId
  /** Human-readable service name shown to the user (e.g. 'ENS'). */
  readonly label: string
  /**
   * Exactly one resolver is the fallback (ENS): it handles any name not claimed by a more specific
   * service. `matches` is consulted for specific services first, the fallback last.
   */
  readonly isFallback?: boolean
  readonly capabilities: { reverse: boolean; avatar: boolean; expiry: boolean }
  matches(domain: string): boolean
  /**
   * Normalizes a name to this service's own canonical form. Returns null when the input isn't a valid
   * name for the service. Each service owns its own normalization rules (ENS-compatible services use
   * ENSIP-15); this keeps the controller and UI provider-agnostic rather than assuming ENS everywhere.
   */
  normalize(domain: string): string | null
  /**
   * The chain this service resolves on for the given network mode, or undefined for a chain-agnostic
   * service. Lets the controller (which owns the enabled-networks list) detect a disabled network
   * before attempting resolution, without learning anything provider-specific.
   */
  requiredChainId(networkMode: NetworkMode): string | undefined
  resolve(
    domain: string,
    ctx: ResolveContext,
    options?: ForwardResolutionOptions
  ): Promise<ForwardResolution | null>
  reverse(addresses: string[], ctx: ResolveContext): Promise<ReverseLookupResult>
  getAvatar(name: string, ctx: ResolveContext): Promise<string | null>
  getExpiry?(name: string, ctx: ResolveContext): Promise<NameExpiry | null>
  /**
   * Whether the cached expiry for `name` should be refetched. A service whose expiry can move
   * unexpectedly (ENS wrapped subnames) layers its own rule on top of the generic `isNameExpiryStale`.
   * Only meaningful when `capabilities.expiry` is true.
   */
  shouldRefetchExpiry?(name: string, cachedExpiry: NameExpiry | null | undefined): boolean
  /**
   * Whether the address still holds an expired name that it can renew. Only for a service whose names
   * stop resolving on their expiry date (WNS), where a lookup can't tell an expired name from a moved
   * one. Throws when the read fails.
   */
  isHeldInGracePeriod?(name: string, address: string, ctx: ResolveContext): Promise<boolean>
}
