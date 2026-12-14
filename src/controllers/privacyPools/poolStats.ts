import type { PrivacyPoolsPluginFactory } from '../../libs/privacyPools/plugin'
import {
  createPrivacyPoolsChainPoolsReader,
  PrivacyPoolsChainPools,
  PrivacyPoolsPoolCover,
  PrivacyPoolsPoolCoversByToken
} from '../../libs/privacyPools/poolStats'
import { getPrivacyPoolsChainStateKey } from '../../libs/privacyPools/storeKeys'
import { getChainConfig, PrivacyPoolsContext } from './context'

/** Reads a chain's pools somewhere else - see `PrivacyPoolsPluginFactory.readPoolStats`. */
type PrivacyPoolsReadPoolStats = NonNullable<PrivacyPoolsPluginFactory['readPoolStats']>

/**
 * The numbers of the pools, the same for every account, from this device's copy of the pools'
 * history. Nothing is asked of the network, so they are as fresh as the last sync and nobody
 * learns which pool the user looks at.
 */
export class PrivacyPoolsPoolStatsReader {
  #ctx: PrivacyPoolsContext

  /** Absent, the pools are read in this context. */
  #readElsewhere: PrivacyPoolsReadPoolStats | undefined

  /** Kept for every read in this context, as it keeps the pools' labels. */
  #readChainPools = createPrivacyPoolsChainPoolsReader()

  /**
   * Per chain, each pool's deposits by its token's address in lowercase. Public data, the same for
   * every account, so it outlives a lock.
   */
  #poolCovers: { [chainId: string]: PrivacyPoolsPoolCoversByToken } = {}

  /**
   * Per chain, whether each depositor checked so far has a Kohaku client fingerprint, by its
   * address in lowercase. Kept after the wallet locks, as it is public data. Each sync checks only
   * the depositors that are new, so it grows only as the pools grow.
   */
  #fingerprints: { [chainId: string]: Map<string, boolean> } = {}

  constructor(ctx: PrivacyPoolsContext, readElsewhere?: PrivacyPoolsReadPoolStats) {
    this.#ctx = ctx
    this.#readElsewhere = readElsewhere
  }

  /** Replaces a chain's pool covers with ones read after its latest sync. */
  setPoolCovers(chainId: string, poolCovers: PrivacyPoolsPoolCoversByToken) {
    this.#poolCovers[chainId] = poolCovers
  }

  hasPoolCovers(chainId: string): boolean {
    return !!this.#poolCovers[chainId]
  }

  /** The deposits of a token's pool as of the chain's last sync. Null before the first one. */
  getPoolCover(chainId: string, tokenAddress: string): PrivacyPoolsPoolCover | null {
    return this.#poolCovers[chainId]?.[tokenAddress.toLowerCase()] ?? null
  }

  /**
   * Whether each depositor of a chain checked so far has a Kohaku client fingerprint, by its
   * address in lowercase. Null before any check of the chain succeeds.
   */
  getFingerprints(chainId: string): ReadonlyMap<string, boolean> | null {
    return this.#fingerprints[chainId] ?? null
  }

  /** Adds a check's results to the chain's depositors checked so far. */
  addFingerprints(chainId: string, checked: ReadonlyMap<string, boolean>) {
    const fingerprints = this.#fingerprints[chainId] ?? new Map<string, boolean>()
    this.#fingerprints[chainId] = fingerprints
    // A slower check of an older sync must not replace what a newer one already found
    checked.forEach((hasFingerprint, depositor) => {
      if (!fingerprints.has(depositor)) fingerprints.set(depositor, hasFingerprint)
    })
  }

  /**
   * The numbers and the cover of a chain's pools by their token's address in lowercase, as
   * of the chain's last sync. Null before the first one.
   */
  async read(chainId: string): Promise<PrivacyPoolsChainPools | null> {
    if (this.#readElsewhere) return this.#readElsewhere(chainId)

    const config = getChainConfig(chainId)
    const storedState = await this.#ctx.chainStorage.get(getPrivacyPoolsChainStateKey(config))
    if (!storedState) return null

    return this.#readChainPools(config, storedState)
  }
}
