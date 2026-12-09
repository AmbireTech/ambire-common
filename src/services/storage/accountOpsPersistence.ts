import {
  IActivityOpsBackend,
  InternalAccountsOps,
  StoredAccountOpKey
} from '../../interfaces/activity'
import { IStorageController, StorageProps } from '../../interfaces/storage'
import { SubmittedAccountOp, SubmittedAccountOpLike } from '../../libs/accountOp/submittedAccountOp'
import { ActivityIdbStorage, ActivityKeyValueStorage } from './activityIdb'
import { AmbireIdbDatabase } from './idbDatabase'
import { ReportPersistenceError, toPersistenceError } from './persistenceError'

/**
 * Removes `ops` from `groups` in place. Account keys are matched ignoring case, as the legacy
 * blob may not store them the way IDB does.
 * @returns whether anything was removed
 */
function removeOpsFromGroups(groups: InternalAccountsOps, ops: StoredAccountOpKey[]): boolean {
  let hasRemoved = false

  ops.forEach(({ accountAddr, chainId, id }) => {
    const accountKey = Object.keys(groups).find(
      (key) => key.toLowerCase() === accountAddr.toLowerCase()
    )
    const opsByChain = accountKey ? groups[accountKey] : undefined
    const chainOps = opsByChain?.[chainId.toString()]
    if (!opsByChain || !chainOps) return

    const remaining = chainOps.filter((op) => op.id !== id)
    if (remaining.length === chainOps.length) return

    opsByChain[chainId.toString()] = remaining
    hasRemoved = true
  })

  return hasRemoved
}

interface AccountOpsPersistenceParams {
  storage: IStorageController
  /** The connection opened at startup, or undefined where IDB does not exist (mobile). */
  idb?: AmbireIdbDatabase
  /**
   * The controller's live in-memory ops. Expansion writes merged groups back into it, and
   * the key-value adapter serializes it on every write.
   */
  getCache: () => InternalAccountsOps
  /** Reported instead of thrown — every method here degrades rather than failing a caller. */
  onError: ReportPersistenceError
}

/**
 * Owns everything about *where* account ops live, so ActivityController does not have to.
 *
 * Picks a storage adapter from what it is given, runs the one-time data migration, falls
 * back when that fails, and keeps the in-memory cache coherent with a partially-loaded
 * backend. The controller calls plain methods and never branches on the backend.
 *
 * Adding a service (e.g. expo-sqlite on mobile) means writing an IActivityOpsBackend
 * adapter and selecting it in #pickAdapter — nothing else here or in the controller changes.
 *
 * No method rejects. This runs behind ActivityController's #initialLoadPromise, which every
 * public method awaits, so a single failure escaping here would break the controller for the
 * whole session.
 */
export class AccountOpsPersistence {
  #adapter: IActivityOpsBackend

  #storage: IStorageController

  #getCache: () => InternalAccountsOps

  #onError: ReportPersistenceError

  // Only used with a partially-loading adapter; otherwise the cache is summed live.
  #totalOpsCount = new Map<string, number>()

  /**
   * How many ops of each `account:chain` group the cache already holds, so a re-render of the
   * same page does not read it again. Infinity once a read came back short, which means the
   * whole group is in memory and no depth can miss.
   */
  #loadedDepth = new Map<string, number>()

  /** Stored count per `account:chain`, so a re-render does not re-count either. */
  #chainCounts = new Map<string, number>()

  constructor({ storage, idb, getCache, onError }: AccountOpsPersistenceParams) {
    this.#storage = storage
    this.#getCache = getCache
    this.#onError = onError
    this.#adapter = this.#pickAdapter(idb)
  }

  #activeBackend: StorageProps['activityStorageBackend'] = 'keyValue'

  /**
   * Whether this session runs on the key-value copy although the history already moved to IDB
   * (e.g. IDB did not open in time on a cold browser start). That copy is frozen at migration
   * time, so it is not the whole history. Captured in init(), because finalizeInit() records the
   * key-value backend as the active one right after.
   */
  #readsFrozenCopy = false

  #pickAdapter(idb?: AmbireIdbDatabase): IActivityOpsBackend {
    if (idb) {
      this.#activeBackend = 'idb'

      return new ActivityIdbStorage(idb)
    }

    return new ActivityKeyValueStorage(this.#storage, this.#getCache)
  }

  /** Migrate if needed, then return the startup dataset. Bookkeeping is in finalizeInit(). */
  async init(fullWindowFor?: string): Promise<InternalAccountsOps> {
    // Read before #migrate(), which can record a new one. Guarded: nothing in init() may
    // reject — it runs behind the controller's #initialLoadPromise, so a throw here would
    // break the controller for the whole session. A failed read just skips the recovery.
    const previousBackend = await this.#readActiveBackend().catch(() => null)
    const migrated = await this.#migrate()

    // Reads AND writes must both go to the legacy key. Writing to IDB while reading the blob
    // would put a row in the empty store, making isEmpty() skip the retry forever.
    if (!migrated) this.#fallBackToKeyValue()
    else await this.#recoverFallbackWrites(previousBackend)

    // After the fallback above, so the adapter is final
    this.#readsFrozenCopy = previousBackend === 'idb' && this.#activeBackend === 'keyValue'

    return this.#loadStartupOps(fullWindowFor)
  }

  /**
   * Re-merges the legacy key after a session that ran on key-value because IDB was
   * unavailable.
   *
   * Such a session writes its ops into the legacy blob, and ensureMigrated() will not pick
   * them up on the next run because the store is no longer empty — so without this they are
   * simply lost. The merge is an upsert, so ops IDB already has are rewritten unchanged.
   */
  async #recoverFallbackWrites(previousBackend: StorageProps['activityStorageBackend'] | null) {
    if (previousBackend !== 'keyValue' || this.#activeBackend !== 'idb') return

    try {
      const legacy = await this.#storage.get('accountsOps', {})
      if (!Object.keys(legacy).length) return

      await this.#adapter.mergeGroups(legacy)
      // Row counts changed by an unknown amount, so nothing cached about them survives.
      this.#chainCounts.clear()
      this.#loadedDepth.clear()
    } catch (error) {
      this.#report(
        'Transactions made while your history was unavailable could not be restored.',
        error,
        'recover fallback writes'
      )
    }
  }

  /** Bookkeeping nothing renders, so the caller can paint before paying for it. */
  async finalizeInit(ops: InternalAccountsOps): Promise<void> {
    await this.#recordActiveBackend(ops)
    await this.#refreshAllCounts(ops)
  }

  /**
   * Merge each chain's newest `limit` ops into the cache, so one page costs one read per chain.
   */
  async ensureRecentLoaded(
    accountAddr: string,
    limit: number,
    chainIds: (bigint | string)[]
  ): Promise<void> {
    if (!this.#adapter.loadsPartially) return

    await Promise.all(
      chainIds.map(async (chainId) => {
        const key = `${accountAddr}:${chainId.toString()}`
        // Already holding at least this many — syncFilteredAccountsOps re-renders every open
        // session on every status update, so without this each one re-reads the same page.
        if ((this.#loadedDepth.get(key) ?? 0) >= limit) return

        try {
          const ops = await this.#adapter.getRecentOps(accountAddr, limit, chainId)
          if (ops.length) this.#mergeIntoCache(accountAddr, chainId.toString(), ops)
          // A short read means there was nothing more to give, so the group is now complete.
          this.#loadedDepth.set(key, ops.length < limit ? Infinity : limit)
        } catch (error) {
          this.#report('Older transactions could not be loaded.', error, 'load a page')
        }
      })
    )
  }

  /**
   * Whether the account already stores an op carrying this txnId.
   *
   * @returns true when the lookup fails, so a caller guarding against duplicates treats
   *          "unknown" as "present" — a stored duplicate is permanent, a skipped op is not.
   */
  async hasOpWithTxnId(accountAddr: string, txnId: string): Promise<boolean> {
    try {
      return await this.#adapter.hasOpWithTxnId(accountAddr, txnId)
    } catch (error) {
      this.#report('Your transaction history could not be checked.', error, 'look up a txn id')

      return true
    }
  }

  /** Persist one new op, and delete the op the caller's in-memory trim evicted. */
  async addOp(
    accountAddr: string,
    chainId: bigint | string,
    op: SubmittedAccountOp,
    trimmedId?: string
  ): Promise<void> {
    let delta = 0

    try {
      delta = await this.#adapter.putSingleOp(accountAddr, chainId, op, trimmedId)
    } catch (error) {
      // Left at 0: a rejected write means the transaction aborted, so no row was committed.
      this.#report('Your latest transaction could not be saved to your history.', error, 'add op')
    }

    // Adjusted by the delta the write reports, so adding an op costs no extra read. Only when
    // a count is already cached — otherwise getTotalOpsCount falls back to the cache sum.
    const cached = this.#totalOpsCount.get(accountAddr)
    if (delta && cached !== undefined) this.#totalOpsCount.set(accountAddr, cached + delta)

    // The group gained a row, so both per-chain caches move with it.
    const key = `${accountAddr}:${chainId.toString()}`
    const cachedChainCount = this.#chainCounts.get(key)
    if (delta && cachedChainCount !== undefined) {
      this.#chainCounts.set(key, cachedChainCount + delta)
    }
    const depth = this.#loadedDepth.get(key)
    if (delta && depth !== undefined && depth !== Infinity)
      this.#loadedDepth.set(key, depth + delta)
  }

  async updateOps(ops: SubmittedAccountOp[]): Promise<void> {
    try {
      await this.#adapter.updateOps(ops)
    } catch (error) {
      this.#report('Some transaction updates could not be saved.', error, 'update ops')
    }
  }

  /** Drop an account's rows and every marker keyed to it. */
  async removeAccount(accountAddr: string): Promise<void> {
    this.#totalOpsCount.delete(accountAddr)

    const prefix = `${accountAddr}:`
    ;[...this.#loadedDepth.keys()].forEach((key) => {
      if (key.startsWith(prefix)) this.#loadedDepth.delete(key)
    })
    ;[...this.#chainCounts.keys()].forEach((key) => {
      if (key.startsWith(prefix)) this.#chainCounts.delete(key)
    })

    // Also dropped from the retained legacy copy, or #recoverFallbackWrites() would merge the
    // removed account straight back in — the copy is frozen at migration time and still holds it.
    try {
      const legacy = await this.#storage.get('accountsOps', {})
      const legacyKey = Object.keys(legacy).find(
        (key) => key.toLowerCase() === accountAddr.toLowerCase()
      )
      if (legacyKey) {
        delete legacy[legacyKey]
        await this.#storage.set('accountsOps', legacy)
      }
    } catch (error) {
      this.#report(
        "The removed account's safety-net copy could not be cleared.",
        error,
        'clear legacy'
      )
    }

    try {
      await this.#adapter.deleteAccount(accountAddr)
    } catch (error) {
      this.#report(
        "Some of the removed account's transaction history could not be deleted.",
        error,
        'delete account'
      )
    }
  }

  /**
   * Delete single ops, from the cache and the store. Never rejects: returns false when any part
   * of the delete failed, so the caller can retry it on a later start.
   */
  async deleteOps(ops: StoredAccountOpKey[]): Promise<boolean> {
    if (!ops.length) return true

    let hasDeletedEverywhere = true

    // First, as the key-value adapter writes the cache
    removeOpsFromGroups(this.#getCache(), ops)

    // Also dropped from the retained legacy copy, or #recoverFallbackWrites() would merge the
    // deleted ops straight back in — the copy is frozen at migration time and still holds them.
    // On key-value the legacy key is the store itself, which the adapter writes below.
    if (this.#activeBackend === 'idb') {
      try {
        const legacy = await this.#storage.get('accountsOps', {})
        if (removeOpsFromGroups(legacy, ops)) await this.#storage.set('accountsOps', legacy)
      } catch (error) {
        hasDeletedEverywhere = false
        this.#report(
          'The safety-net copy of your transaction history could not be updated.',
          error,
          'delete legacy ops'
        )
      }
    }

    try {
      await this.#adapter.deleteOps(ops)
    } catch (error) {
      hasDeletedEverywhere = false
      this.#report('Some transactions could not be deleted from your history.', error, 'delete ops')
    }

    // Row counts changed, so nothing cached about them survives. Cleared whole, as callers may
    // key them by another spelling of the account address than the store does
    this.#chainCounts.clear()
    this.#loadedDepth.clear()
    await Promise.all([...this.#totalOpsCount.keys()].map((addr) => this.#refreshCount(addr)))

    return hasDeletedEverywhere
  }

  /** Total ops ever. Synchronous because BannerController evaluates inside a sync callback. */
  getTotalOpsCount(accountAddr: string): number {
    // The cache IS the whole history here, so a stored count could only ever be staler.
    if (!this.#adapter.loadsPartially) return this.#countInCache(accountAddr)

    return this.#totalOpsCount.get(accountAddr) ?? this.#countInCache(accountAddr)
  }

  // ──────────────────────────────────────────────────────────────────────────────
  // Internals
  // ──────────────────────────────────────────────────────────────────────────────

  /** @returns false only on failure, meaning the target is empty and must not be read. */
  async #migrate(): Promise<boolean> {
    try {
      await this.#adapter.ensureMigrated(
        () => this.#storage.get('accountsOps', {}),
        // Deliberately a no-op: the legacy key is kept as a safety-net copy.
        async () => {}
      )

      return true
    } catch (error) {
      // Non-fatal: the legacy key is intact and the next startup retries.
      this.#report(
        'Your transaction history could not be moved to its new location.',
        error,
        'migrate to IDB'
      )

      return false
    }
  }

  #fallBackToKeyValue(): void {
    if (!this.#adapter.loadsPartially) return

    this.#activeBackend = 'keyValue'
    this.#adapter = new ActivityKeyValueStorage(this.#storage, this.#getCache)
  }

  async #loadStartupOps(fullWindowFor?: string): Promise<InternalAccountsOps> {
    try {
      return await this.#adapter.loadStartupOps(fullWindowFor)
    } catch (error) {
      // Degrading to empty keeps the controller usable; the data is untouched on disk.
      this.#report('Your transaction history could not be loaded.', error, 'read startup ops')

      return {}
    }
  }

  /** Record which backend holds the history — only recordable while that backend works. */
  async #recordActiveBackend(ops: InternalAccountsOps): Promise<void> {
    // Only once there is history to lose. Recording a backend for an empty wallet would make
    // the stranded check below fire at a user who never had a transaction.
    if (!Object.keys(ops).length) return

    try {
      // Defaulted to null, not to the current backend — otherwise the comparison below is
      // always equal on a first run and the value never gets written.
      const previous = await this.#readActiveBackend()

      // Written to IndexedDB last session, key-value this one: the history is in a store this
      // session cannot open. The retained legacy blob keeps the wallet usable, but it is
      // frozen at migration time, so what the user sees is missing everything written since.
      if (previous === 'idb' && this.#activeBackend === 'keyValue') {
        this.#report(
          'Some of your recent transactions could not be loaded.',
          new Error('AccountOpsPersistence: IDB unavailable after history was written to it'),
          'reach the transaction history'
        )
      }

      if (previous !== this.#activeBackend) {
        await this.#storage.set('activityStorageBackend', this.#activeBackend)
      }
    } catch (error) {
      this.#report('Your transaction history could not be checked.', error, 'record the backend')
    }
  }

  /** Merge, not replace: the cache holds unwritten ops and objects in-flight work still mutates. */
  #mergeIntoCache(accountAddr: string, chainId: string, fetched: SubmittedAccountOp[]): void {
    const cache = this.#getCache()
    if (!cache[accountAddr]) cache[accountAddr] = {}

    const cached = cache[accountAddr]![chainId]
    if (!cached?.length) {
      cache[accountAddr]![chainId] = [...fetched]

      return
    }

    const byId = new Map<string, SubmittedAccountOp>()
    for (const op of fetched) byId.set(op.id, op)
    for (const op of cached) byId.set(op.id, op)

    cache[accountAddr]![chainId] = Array.from(byId.values()).sort(
      (a, b) => b.timestamp - a.timestamp
    )
  }

  #countInCache(accountAddr: string): number {
    return Object.values(this.#getCache()[accountAddr] ?? {}).reduce(
      (total, ops) => total + (ops?.length ?? 0),
      0
    )
  }

  /** Startup accounts only — loadStartupOps() lists every non-empty group, so absent means zero. */
  async #refreshAllCounts(ops: InternalAccountsOps): Promise<void> {
    if (!this.#adapter.loadsPartially) return

    await Promise.all(Object.keys(ops).map((addr) => this.#refreshCount(addr)))
  }

  /**
   * Exact stored count, scoped to the chains the caller renders so the pager cannot overshoot.
   */
  async countOps(accountAddr: string, chainIds: (bigint | string)[]): Promise<number> {
    try {
      const counts = await Promise.all(
        chainIds.map(async (chainId) => {
          const key = `${accountAddr}:${chainId.toString()}`
          const cached = this.#chainCounts.get(key)
          if (cached !== undefined) return cached

          const count = await this.#adapter.countOpsForAccount(accountAddr, chainId)
          this.#chainCounts.set(key, count)

          return count
        })
      )

      return counts.reduce((total, count) => total + count, 0)
    } catch (error) {
      this.#report('Your transaction history could not be counted.', error, 'count ops')

      return 0
    }
  }

  async #refreshCount(accountAddr: string): Promise<void> {
    // Nothing to store when the cache is already the whole history.
    if (!this.#adapter.loadsPartially) return

    try {
      this.#totalOpsCount.set(accountAddr, await this.#adapter.countOpsForAccount(accountAddr))
    } catch (error) {
      // Leave the previous value; getTotalOpsCount falls back to the cache sum if unset.
      this.#report('The transaction count could not be refreshed.', error, 'count ops')
    }
  }

  /**
   * Calls `visit` once for every stored op, from whichever backend is active. Reads the whole
   * history, so only for one-time passes over it. Never rejects: returns false when the read
   * failed, or when this session can only see the frozen key-value copy (see #readsFrozenCopy),
   * so the caller can retry the pass on a later start that reaches the whole history.
   */
  async forEachStoredOp(
    visit: (accountAddr: string, op: SubmittedAccountOp | SubmittedAccountOpLike) => void
  ): Promise<boolean> {
    // The legacy copy is frozen at migration time, so walking it is not the whole history
    if (this.#readsFrozenCopy) return false

    try {
      await this.#adapter.forEachOp(visit)
      return true
    } catch (error) {
      this.#report('Your transaction history could not be read.', error, 'read every stored op')
      return false
    }
  }

  #readActiveBackend(): Promise<StorageProps['activityStorageBackend'] | null> {
    return this.#storage.get('activityStorageBackend', null)
  }

  #report(message: string, error: unknown, what: string): void {
    this.#onError(toPersistenceError(message, error, `AccountOpsPersistence: failed to ${what}`))
  }
}
