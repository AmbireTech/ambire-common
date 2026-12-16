import { normalize as ensNormalize } from 'viem/ens'

import { NameExpiry, ReverseLookupResult } from '@/services/ensDomains/ensDomains'
import {
  getWnsAvatar,
  getWnsExpiry,
  isWnsNameHeldInGracePeriod,
  resolveWnsDomain,
  reverseLookupWns
} from '@/services/wnsDomains/wnsDomains'

import { isNameExpiryStale } from '../expiry'
import {
  ForwardResolution,
  ForwardResolutionOptions,
  NameResolver,
  NetworkMode,
  ResolveContext
} from '../types'

const WNS_TLD = '.wei'
const WNS_CHAIN_ID = '1'

/**
 * Wei Name Service names (.wei), resolved on Ethereum mainnet. WNS has no testnet deployment, so in
 * testnet mode every name and address resolves to nothing.
 */
export class WnsResolver implements NameResolver {
  readonly id = 'wns' as const

  readonly label = 'WNS'

  readonly capabilities = { reverse: true, avatar: true, expiry: true }

  matches(domain: string): boolean {
    return domain.trim().toLowerCase().endsWith(WNS_TLD)
  }

  /** ENSIP-15, which WNS itself does not enforce, so look-alike names are rejected here. */
  normalize(domain: string): string | null {
    try {
      const normalized = ensNormalize(domain.trim())
      if (!normalized.endsWith(WNS_TLD)) return null
      if (normalized.length === WNS_TLD.length) return null
      return normalized
    } catch {
      return null
    }
  }

  requiredChainId(networkMode: NetworkMode): string | undefined {
    return networkMode === 'mainnet' ? WNS_CHAIN_ID : undefined
  }

  #providerFor(ctx: ResolveContext) {
    if (ctx.networkMode !== 'mainnet') return undefined
    return ctx.getProvider(WNS_CHAIN_ID)
  }

  async resolve(
    domain: string,
    ctx: ResolveContext,
    options?: ForwardResolutionOptions
  ): Promise<ForwardResolution | null> {
    const provider = this.#providerFor(ctx)
    if (!provider) return null

    return resolveWnsDomain({
      provider,
      domain,
      options: { resolveAvatar: options?.resolveAvatar, ccipRead: ctx.ccipRead }
    })
  }

  async reverse(addresses: string[], ctx: ResolveContext): Promise<ReverseLookupResult> {
    // The service does not exist on testnets, so there is nothing to look up or retry
    if (ctx.networkMode !== 'mainnet')
      return Object.fromEntries(addresses.map((a) => [a, { name: null, failed: false }]))

    const provider = this.#providerFor(ctx)
    // A missing provider is transient/config-dependent, so flag the batch as failed (the controller
    // retries on failure) rather than caching a "no name" result.
    if (!provider)
      return Object.fromEntries(addresses.map((a) => [a, { name: null, failed: true }]))

    return reverseLookupWns(addresses, provider)
  }

  async getAvatar(name: string, ctx: ResolveContext): Promise<string | null> {
    const provider = this.#providerFor(ctx)
    if (!provider) return null

    return getWnsAvatar(name, provider, { ccipRead: ctx.ccipRead })
  }

  async getExpiry(name: string, ctx: ResolveContext): Promise<NameExpiry | null> {
    const provider = this.#providerFor(ctx)
    if (!provider) return null

    return getWnsExpiry(name, provider)
  }

  async isHeldInGracePeriod(name: string, address: string, ctx: ResolveContext): Promise<boolean> {
    const provider = this.#providerFor(ctx)
    if (!provider) return false

    return isWnsNameHeldInGracePeriod(name, address, provider)
  }

  shouldRefetchExpiry(_name: string, cachedExpiry: NameExpiry | null | undefined): boolean {
    return isNameExpiryStale(cachedExpiry)
  }
}
