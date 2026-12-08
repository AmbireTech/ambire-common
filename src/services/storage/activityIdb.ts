import {
  IActivityOpsBackend,
  InternalAccountsOps,
  StoredAccountOpKey
} from '../../interfaces/activity'
import { IStorageController as IStorageControllerType } from '../../interfaces/storage'
import { SubmittedAccountOp, SubmittedAccountOpLike } from '../../libs/accountOp/submittedAccountOp'
import { AccountOpStatus } from '../../libs/accountOp/types'
import {
  AmbireIdbDatabase,
  invalidateAmbireIdbConnection,
  isClosedConnectionError,
  openAmbireIdb
} from './idbDatabase'
import { IdbAccountOpRow } from './idbSchema'

// Finalized ops loaded per (account, chainId) at startup for the selected account; pending ops
// load in full on top.
export const STARTUP_RECENT_OPS_LIMIT = 20
/**
 * Finalized ops loaded per (account, chainId) at startup for every OTHER account. Not zero,
 * because several readers ask about accounts the user is not viewing and none of them can wait
 * on a read: swapAndBridge looks up the account op of each of its routes, wallet_getCallsStatus
 * serves whichever account the dapp is pinned to, and status polling compares EOA nonces against
 * confirmed ops for every account with something pending. Ten matches the widest of those
 * windows. swapAndBridge has no window: its routes aren't restored after a restart, so their
 * account ops were added since startup and are in memory regardless of this limit.
 */
const STARTUP_RECENT_OPS_LIMIT_OTHER = 10
/**
 * Hard cap on ops per (account, chainId) group. Enforced twice and the two MUST agree — the
 * controller trims memory, putSingleOp guards the rows — or memory drops ops that storage
 * keeps and every page load re-adds them.
 */
export const MAX_OPS_PER_GROUP = 1000

// The highest BMP Unicode character — used as a range upper bound to select all keys
// that start with a given prefix, without matching the prefix itself as a key.
const RANGE_HIGH = '\uffff'

/** Not yet final: still broadcast or queued, so a later write can still change its status. */
const isPendingStatus = (status: AccountOpStatus | undefined) =>
  status === AccountOpStatus.BroadcastedButNotConfirmed || status === AccountOpStatus.Pending

/** An op carrying every field the IDB row and its indexes require. */
type StorableOp = (SubmittedAccountOp | SubmittedAccountOpLike) & {
  id: string
  timestamp: number
  status: AccountOpStatus
}

/**
 * Bulk-write guard for ops from legacy blob storage, which may be missing timestamp or
 * status. Such a row cannot be sorted or indexed, so bulk writes drop it with a warning —
 * losing one unusable op beats failing the whole migration batch.
 *
 * putSingleOp does NOT use this: a live op missing these fields is a bug and must surface.
 */
function isStorableOp(op: SubmittedAccountOp | SubmittedAccountOpLike): op is StorableOp {
  if (typeof op.id !== 'string' || !op.id) {
    console.warn('[ActivityIdbStorage] Skipping op without a valid id', op)
    return false
  }

  if (typeof op.timestamp !== 'number') {
    console.warn(`[ActivityIdbStorage] Skipping op ${op.id} without a valid timestamp`)
    return false
  }

  if (op.status === undefined) {
    console.warn(`[ActivityIdbStorage] Skipping op ${op.id} without a valid status`)
    return false
  }

  return true
}

export class ActivityIdbStorage implements IActivityOpsBackend {
  // Startup reads STARTUP_RECENT_OPS_LIMIT finalized ops per group plus all pending ones.
  readonly loadsPartially = true

  #db: AmbireIdbDatabase

  // Literal, not from the manifest: idb needs it to resolve the row and index types.
  #storeName = 'accountsOps' as const

  #reconnect: () => Promise<AmbireIdbDatabase>

  /**
   * @param db        - The connection opened at startup.
   * @param reconnect - Obtains a fresh connection when the current one dies. The
   *                    default is the openAmbireIdb() singleton, which returns the
   *                    cached connection normally and reopens once blocking() or
   *                    terminated() has dropped it. Overridable for tests.
   */
  constructor(db: AmbireIdbDatabase, reconnect: () => Promise<AmbireIdbDatabase> = openAmbireIdb) {
    this.#db = db
    this.#reconnect = reconnect
  }

  /**
   * Open a transaction, reopening once if the handle turned out to be dead.
   *
   * The handle is captured at construction but can die later — blocking() closes it for an
   * upgrade, and the browser can terminate it. The database survives, so a reopen recovers
   * fully; without this, writes after such a close would be silently lost.
   */
  // Generic over the mode so the transaction keeps its precise type — a widened union makes
  // idb type the write methods as possibly-undefined.
  async #openTx<Mode extends 'readonly' | 'readwrite'>(mode: Mode) {
    try {
      return this.#db.transaction(this.#storeName, mode)
    } catch (error) {
      if (!isClosedConnectionError(error)) throw error

      console.warn('[ActivityIdbStorage] Connection was closed — reopening')
      // Invalidate before reconnecting. blocking()/terminated() drop the cached
      // connection when they fire, but a close can happen without either event —
      // and then openAmbireIdb() would hand back the same dead handle and this
      // retry would fail exactly like the original call.
      invalidateAmbireIdbConnection()
      this.#db = await this.#reconnect()

      return this.#db.transaction(this.#storeName, mode)
    }
  }

  // ──────────────────────────────────────────────────────────────────────────────
  // Public API
  // ──────────────────────────────────────────────────────────────────────────────

  /**
   * Migrate the legacy blob into IDB, once.
   *
   * Emptiness is checked against IDB, not the legacy key, so a completed migration is cheap
   * to skip and a wiped store recovers from the retained copy on the next restart.
   *
   * KNOWN LIMITATION: cannot tell "never migrated" from "wiped, then partially
   * repopulated" — one row written after a wipe looks migrated. Accepted deliberately; see
   * the IndexedDB section in src/controllers/AGENTS.md.
   */
  /**
   * Fold a legacy payload back in WITHOUT overwriting what IDB already holds.
   *
   * Deliberately not putMultiple(): that clears each (account, chain) range before inserting,
   * so a stale legacy copy — frozen at migration time — would wipe every row written to IDB
   * since, taking confirmed ops back to pending. A plain upsert is no better, because the
   * stale copy would still overwrite newer rows.
   *
   * So only ops IDB does not have are inserted. An op both sides hold is left alone, unless
   * IDB has it pending and the payload has it finalized — the fallback session may have been
   * the one that saw it confirm. MAX_OPS_PER_GROUP is enforced on the merged result, oldest
   * first, so recovery cannot grow a group past the cap.
   */
  async mergeGroups(ops: InternalAccountsOps): Promise<void> {
    const tx = await this.#openTx('readwrite')
    const store = tx.objectStore(this.#storeName)

    try {
      for (const [accountAddr, chainMap] of Object.entries(ops)) {
        for (const [chainIdStr, groupOps] of Object.entries(chainMap ?? {})) {
          const incoming = this.#dedupeOpsById(groupOps ?? [])
          if (!incoming.length) continue

          const range = IDBKeyRange.bound(
            [accountAddr, chainIdStr, ''],
            [accountAddr, chainIdStr, RANGE_HIGH]
          )

          const existingRows: IdbAccountOpRow[] = await store.getAll(range)
          const existingById = new Map(existingRows.map((row) => [row.id, row]))

          const toWrite = incoming.filter((op) => {
            const stored = existingById.get(op.id)
            if (!stored) return true

            // Both sides have it: the stored row wins, unless the payload saw it finalize.
            return isPendingStatus(stored.status) && !isPendingStatus(op.status)
          })
          if (!toWrite.length) continue

          // Newest survive the cap, counting the rows already stored and the ones being added.
          const survivors = new Map<string, number>(
            existingRows.map((row) => [row.id, row.timestamp])
          )
          toWrite.forEach((op) => survivors.set(op.id, op.timestamp))
          const kept = new Set(
            Array.from(survivors.entries())
              .sort(([, a], [, b]) => b - a)
              .slice(0, MAX_OPS_PER_GROUP)
              .map(([id]) => id)
          )

          for (const op of toWrite) {
            if (kept.has(op.id)) store.put(this.#opToRow(accountAddr, chainIdStr, op))
          }
          for (const row of existingRows) {
            if (!kept.has(row.id)) store.delete([accountAddr, chainIdStr, row.id])
          }
        }
      }
    } catch (error) {
      // Same reason as putMultiple: a half-applied recovery is worse than none.
      tx.abort()
      tx.done.catch(() => {})
      throw error
    }

    await tx.done
  }

  async ensureMigrated(
    getStoredOps: () => Promise<InternalAccountsOps>,
    removeStoredOps: () => Promise<void>
  ): Promise<void> {
    const empty = await this.isEmpty()
    if (!empty) return
    const storedOps = await getStoredOps()
    if (Object.keys(storedOps).length === 0) return
    await this.migrateFromStorage(storedOps)
    await removeStoredOps()
  }

  /**
   * Load minimal startup dataset: all pending ops for every account, plus a finalized window
   * per chain — STARTUP_RECENT_OPS_LIMIT for `fullWindowFor`, STARTUP_RECENT_OPS_LIMIT_OTHER
   * for everyone else. Omit `fullWindowFor` to give every account the full window.
   *
   * Pending ops are needed wallet-wide — broadcastedButNotConfirmed drives which accounts get
   * status polling, and the pending/failed banners are built per account. Finalized ops are
   * mostly rendered for the account being viewed, so the full window for every account costs
   * (accounts x chains x 20) deserialized rows that nothing reads — but the shorter window
   * cannot be zero, because the readers listed on STARTUP_RECENT_OPS_LIMIT_OTHER ask about
   * accounts that are not selected and are all synchronous.
   *
   * Two transactions: a key-only cursor enumerates the (account, chainId) groups, then all
   * per-group queries run in parallel inside one transaction. Every per-group request is fired
   * before any await resolves, keeping the tx open.
   */
  async loadStartupOps(fullWindowFor?: string): Promise<InternalAccountsOps> {
    // Step 1: enumerate (accountAddr, chainId) groups — key-only cursor, O(N_groups) reads
    const groups: [string, string][] = []
    {
      const tx = await this.#openTx('readonly')
      let cursor = await tx.objectStore(this.#storeName).openKeyCursor()
      while (cursor) {
        const [accountAddr, chainId] = cursor.primaryKey as [string, string, string]
        groups.push([accountAddr, chainId])
        cursor = await cursor.continue([accountAddr, chainId, RANGE_HIGH])
      }
    }

    if (groups.length === 0) return {}

    // Step 2: fetch per-group data — all groups run in parallel within one transaction.
    // Each group's async function fires its IDB requests (1 cursor + 2 getAlls) before
    // the first await resolves, so the transaction always has pending requests.
    const result: InternalAccountsOps = {}
    {
      const tx = await this.#openTx('readonly')
      const store = tx.objectStore(this.#storeName)
      const tsIndex = store.index('by-account-chain-timestamp')
      const statusIndex = store.index('by-account-chain-status')

      await Promise.all(
        groups.map(async ([accountAddr, chainId]) => {
          if (!result[accountAddr]) result[accountAddr] = {}
          if (!result[accountAddr]![chainId]) result[accountAddr]![chainId] = []
          const groupOps = result[accountAddr]![chainId]!

          const tsRange = IDBKeyRange.bound(
            [accountAddr, chainId, 0],
            [accountAddr, chainId, Number.MAX_SAFE_INTEGER]
          )

          const finalizedLimit =
            !fullWindowFor || accountAddr === fullWindowFor
              ? STARTUP_RECENT_OPS_LIMIT
              : STARTUP_RECENT_OPS_LIMIT_OTHER

          // Run timestamp cursor + 2 pending getAlls in parallel for this group.
          // The getAlls are fired synchronously (before any await), the cursor IIFE
          // fires its first request synchronously too — all 3 are pending at once.
          const [, pendingBroadcasted, pendingQueued] = await Promise.all([
            (async () => {
              let finalizedCount = 0
              let cur = await tsIndex.openCursor(tsRange, 'prev')
              while (cur && finalizedCount < finalizedLimit) {
                const row = cur.value
                const isPending =
                  row.status === AccountOpStatus.BroadcastedButNotConfirmed ||
                  row.status === AccountOpStatus.Pending
                if (!isPending) {
                  groupOps.push(row.op as SubmittedAccountOp)
                  finalizedCount++
                }
                cur = await cur.continue()
              }
            })(),
            statusIndex.getAll(
              IDBKeyRange.only([accountAddr, chainId, AccountOpStatus.BroadcastedButNotConfirmed])
            ),
            statusIndex.getAll(IDBKeyRange.only([accountAddr, chainId, AccountOpStatus.Pending]))
          ])

          for (const row of [...pendingBroadcasted, ...pendingQueued]) {
            groupOps.push(row.op as SubmittedAccountOp)
          }
        })
      )
    }

    // Sort each group descending by timestamp
    for (const chainMap of Object.values(result)) {
      for (const ops of Object.values(chainMap)) {
        ops.sort((a, b) => b.timestamp - a.timestamp)
      }
    }

    return result
  }

  /**
   * Write a single new op and optionally delete the op evicted by the in-memory trim.
   * O(1) IDB operations vs. the full-group rewrite of putMultiple.
   */
  async putSingleOp(
    accountAddr: string,
    chainId: bigint | string,
    op: SubmittedAccountOp,
    trimmedId?: string
  ): Promise<number> {
    const chainIdStr = typeof chainId === 'bigint' ? chainId.toString() : chainId
    const tx = await this.#openTx('readwrite')
    const store = tx.objectStore(this.#storeName)

    // Fire put before any await so the transaction has a pending request.
    // .catch(() => {}) suppresses unhandled-rejection warnings; tx.done still
    // rejects on failure and is awaited below.
    store.put(this.#opToRow(accountAddr, chainIdStr, op)).catch(() => {})

    // Net rows added: the put always adds one (the caller creates the op), minus any eviction.
    let delta = 1

    if (trimmedId) {
      // In-memory trim already identified the op to evict.
      store.delete([accountAddr, chainIdStr, trimmedId]).catch(() => {})
      delta = 0
    } else {
      // The in-memory group is within its cap, but IDB may have accumulated more
      // rows than the in-memory limit (e.g. after a startup that only loaded the
      // 20-op subset). Count after the put (IDB serializes requests within a tx)
      // and evict the oldest row when the group exceeds the hard cap.
      const groupRange = IDBKeyRange.bound(
        [accountAddr, chainIdStr, ''],
        [accountAddr, chainIdStr, RANGE_HIGH]
      )
      const count = await store.count(groupRange)
      if (count > MAX_OPS_PER_GROUP) {
        const tsIndex = store.index('by-account-chain-timestamp')
        const cursor = await tsIndex.openCursor(
          IDBKeyRange.bound(
            [accountAddr, chainIdStr, 0],
            [accountAddr, chainIdStr, Number.MAX_SAFE_INTEGER]
          )
        )
        if (cursor) {
          store.delete(cursor.primaryKey).catch(() => {})
          delta = 0
        }
      }
    }

    await tx.done

    return delta
  }

  /**
   * Update existing rows in place (status or balance-change updates).
   * Uses store.put() per op — no range-delete, only touched rows are written.
   */
  async updateOps(ops: SubmittedAccountOp[]): Promise<void> {
    if (ops.length === 0) return

    const tx = await this.#openTx('readwrite')
    const store = tx.objectStore(this.#storeName)

    try {
      for (const op of ops) {
        store.put(this.#opToRow(op.accountAddr, op.chainId.toString(), op)).catch(() => {})
      }
    } catch (error) {
      // Same reasoning as putMultiple: #opToRow throws on an op missing timestamp or
      // status, and without an abort the puts already queued would still commit,
      // leaving some ops updated and the rest silently skipped.
      tx.abort()
      tx.done.catch(() => {})
      throw error
    }

    await tx.done
  }

  /**
   * Batch write multiple (account, chainId) pairs in a single transaction.
   * Existing rows for each pair are deleted first, then the new ops inserted.
   */
  async putMultiple(
    records: Array<{
      accountAddr: string
      chainId: bigint | string
      ops: (SubmittedAccountOp | SubmittedAccountOpLike)[]
    }>
  ): Promise<void> {
    // Nothing to write — skip opening a transaction at all. Mirrors updateOps.
    if (records.length === 0) return

    const tx = await this.#openTx('readwrite')
    const store = tx.objectStore(this.#storeName)

    try {
      for (const { accountAddr, chainId, ops } of records) {
        const chainIdStr = typeof chainId === 'bigint' ? chainId.toString() : chainId
        this.#writeRecordToStore(store, accountAddr, chainIdStr, this.#dedupeOpsById(ops))
      }
    } catch (error) {
      // Without this abort, requests already queued in the loop would still
      // commit, leaving a partially written store. During migration that is
      // unrecoverable: isEmpty() would report false and the ensureMigrated guard
      // would skip the retry forever, stranding the rest of the user's history in
      // the legacy key. Aborting keeps the batch all-or-nothing.
      tx.abort()
      // tx.done rejects with the abort; nobody awaits it on this path.
      tx.done.catch(() => {})
      throw error
    }

    await tx.done
  }

  /**
   * Delete all ops for an account across all chains.
   */
  async deleteAccount(accountAddr: string): Promise<void> {
    const range = IDBKeyRange.bound([accountAddr, '', ''], [accountAddr, RANGE_HIGH, RANGE_HIGH])
    const tx = await this.#openTx('readwrite')
    await tx.objectStore(this.#storeName).delete(range)
    await tx.done
  }

  /** Delete single ops, in one transaction. */
  async deleteOps(ops: StoredAccountOpKey[]): Promise<void> {
    if (ops.length === 0) return

    const tx = await this.#openTx('readwrite')
    const store = tx.objectStore(this.#storeName)

    try {
      // .catch(() => {}) suppresses unhandled-rejection warnings; tx.done still rejects on failure
      ops.forEach(({ accountAddr, chainId, id }) => {
        store.delete([accountAddr, chainId.toString(), id]).catch(() => {})
      })
    } catch (error) {
      // A malformed key throws synchronously. Without an abort the deletes already queued would
      // still commit, leaving the batch half done
      tx.abort()
      tx.done.catch(() => {})
      throw error
    }

    await tx.done
  }

  /**
   * The newest `limit` ops for an account, newest first — across all chains, or one chain.
   *
   * This is what lets a caller serve a page without reading the whole history. The
   * cross-chain case needs by-account-timestamp; by-account-chain-timestamp cannot answer it.
   */
  async getRecentOps(
    accountAddr: string,
    limit: number,
    chainId: bigint | string
  ): Promise<SubmittedAccountOp[]> {
    const tx = await this.#openTx('readonly')
    const store = tx.objectStore(this.#storeName)

    // Walked backwards because IDB indexes only sort ascending; one round trip per row.
    const chainIdStr = chainId.toString()
    const range = IDBKeyRange.bound(
      [accountAddr, chainIdStr, 0],
      [accountAddr, chainIdStr, Number.MAX_SAFE_INTEGER]
    )

    const ops: SubmittedAccountOp[] = []
    let cursor = await store.index('by-account-chain-timestamp').openCursor(range, 'prev')
    while (cursor && ops.length < limit) {
      ops.push(cursor.value.op as SubmittedAccountOp)

      cursor = await cursor.continue()
    }

    return ops
  }

  /**
   * Walks the whole store with one cursor in one readonly transaction. `visit` must stay
   * synchronous: awaiting anything else between two cursor steps would let the transaction
   * auto-commit and the next step throw.
   */
  async forEachOp(
    visit: (accountAddr: string, op: SubmittedAccountOp | SubmittedAccountOpLike) => void
  ): Promise<void> {
    const tx = await this.#openTx('readonly')

    let cursor = await tx.objectStore(this.#storeName).openCursor()
    while (cursor) {
      visit(cursor.value.accountAddr, cursor.value.op)

      cursor = await cursor.continue()
    }
  }

  /**
   * Whether the account already stores an op carrying this txnId.
   *
   * A point lookup on by-txn-id, reading KEYS only: the primary key is
   * [accountAddr, chainId, id], so the account is checked without deserializing any record.
   * Compared case-insensitively, because IDB keys are exact but addresses are not canonical.
   */
  async hasOpWithTxnId(accountAddr: string, txnId: string): Promise<boolean> {
    const tx = await this.#openTx('readonly')
    const keys = await tx
      .objectStore(this.#storeName)
      .index('by-txn-id')
      .getAllKeys(IDBKeyRange.only(txnId.toLowerCase()))

    return keys.some((key) => String(key[0]).toLowerCase() === accountAddr.toLowerCase())
  }

  /**
   * Every row for an account — count() is served from the index without deserializing rows.
   */
  async countOpsForAccount(accountAddr: string, chainId?: bigint | string): Promise<number> {
    const range =
      chainId === undefined
        ? IDBKeyRange.bound([accountAddr, '', ''], [accountAddr, RANGE_HIGH, RANGE_HIGH])
        : IDBKeyRange.bound(
            [accountAddr, chainId.toString(), ''],
            [accountAddr, chainId.toString(), RANGE_HIGH]
          )
    const tx = await this.#openTx('readonly')

    return tx.objectStore(this.#storeName).count(range)
  }

  /**
   * One-time migration: import all ops from legacy blob storage into IDB.
   * After successful import, the caller should remove the key from legacy storage.
   */
  async migrateFromStorage(data: InternalAccountsOps): Promise<void> {
    const records = Object.entries(data).flatMap(([accountAddr, chainMap]) =>
      Object.entries(chainMap).map(([chainId, ops]) => ({ accountAddr, chainId, ops }))
    )
    return this.putMultiple(records)
  }

  /**
   * Check if IDB has any data (used to detect if migration is needed).
   */
  async isEmpty(): Promise<boolean> {
    const tx = await this.#openTx('readonly')
    const count = await tx.objectStore(this.#storeName).count()
    return count === 0
  }

  // ──────────────────────────────────────────────────────────────────────────────
  // Private helpers
  // ──────────────────────────────────────────────────────────────────────────────

  #writeRecordToStore(
    store: any,
    accountAddr: string,
    chainIdStr: string,
    ops: (SubmittedAccountOp | SubmittedAccountOpLike)[]
  ): void {
    // Delete existing rows for this (account, chain), then insert fresh ones
    store
      .delete(
        IDBKeyRange.bound([accountAddr, chainIdStr, ''], [accountAddr, chainIdStr, RANGE_HIGH])
      )
      .catch(() => {})
    for (const op of ops) {
      store.put(this.#opToRow(accountAddr, chainIdStr, op)).catch(() => {})
    }
  }

  // Drops ops that cannot be stored, then collapses duplicate ids keeping the
  // last occurrence. Runs before any write so a bad row never reaches #opToRow,
  // whose throw would abandon the batch mid-transaction.
  #dedupeOpsById(ops: (SubmittedAccountOp | SubmittedAccountOpLike)[]): StorableOp[] {
    const deduped = new Map<string, StorableOp>()

    for (const op of ops) {
      if (!isStorableOp(op)) continue

      deduped.set(op.id, op)
    }

    return Array.from(deduped.values())
  }

  #opToRow(
    accountAddr: string,
    chainIdStr: string,
    op: SubmittedAccountOp | SubmittedAccountOpLike
  ): IdbAccountOpRow {
    if (typeof op.id !== 'string' || !op.id) {
      throw new Error('[ActivityIdbStorage] Cannot store op without a valid id')
    }

    if (typeof op.timestamp !== 'number') {
      throw new Error(`[ActivityIdbStorage] Cannot store op ${op.id} without a valid timestamp`)
    }

    if (op.status === undefined) {
      throw new Error(`[ActivityIdbStorage] Cannot store op ${op.id} without a valid status`)
    }

    // Its own txnId plus one per call, so the MultipleTxns shape is matchable too.
    // Lowercased on write to match normalizeTxnId() in the controller — the index does exact
    // key matching, so a hash stored mixed-case would never match a lowercase lookup.
    const txnIds = [op.txnId, ...(op.calls ?? []).map((call) => call.txnId)]
      .filter((id): id is string => !!id)
      .map((id) => id.toLowerCase())

    return {
      accountAddr,
      chainId: chainIdStr,
      id: op.id,
      timestamp: op.timestamp,
      status: op.status,
      // Only set when non-empty — an undefined keyPath keeps the row out of by-txn-id.
      ...(txnIds.length ? { txnIds } : {}),
      op
    }
  }
}

/**
 * chrome.storage.local–backed persistence for AccountsOps.
 * Used in environments without IndexedDB support (mobile).
 * Writes the full in-memory ops blob on every mutation — no row-level granularity.
 */
export class ActivityKeyValueStorage implements IActivityOpsBackend {
  // One blob, read whole — there is no window to expand past.
  readonly loadsPartially = false

  #storage: IStorageControllerType
  #getOps: () => InternalAccountsOps

  /**
   * @param storage - The storage controller to read/write from.
   * @param getOps  - Returns the controller's current in-memory AccountsOps so
   *                  write methods can persist the full up-to-date blob.
   */
  constructor(storage: IStorageControllerType, getOps: () => InternalAccountsOps) {
    this.#storage = storage
    this.#getOps = getOps
  }

  // Migration is not needed for storage — data is already in storage.
  // Never reached: recovery only runs when the live backend is IDB.
  async mergeGroups(_ops: InternalAccountsOps): Promise<void> {}

  async ensureMigrated(_g: () => Promise<InternalAccountsOps>, _r: () => Promise<void>) {}

  // The blob is read whole, so there is no per-account slice to skip.
  async loadStartupOps(_fullWindowFor?: string): Promise<InternalAccountsOps> {
    return this.#storage.get('accountsOps', {})
  }

  async putSingleOp(
    _accountAddr: string,
    _chainId: bigint | string,
    _op: SubmittedAccountOp,
    _trimmedId?: string
  ): Promise<number> {
    await this.#storage.set('accountsOps', this.#getOps())

    // Ignored: the cache is the whole history here, so no stored count is kept.
    return 0
  }

  async updateOps(_ops: SubmittedAccountOp[]): Promise<void> {
    await this.#storage.set('accountsOps', this.#getOps())
  }

  async deleteAccount(_accountAddr: string): Promise<void> {
    await this.#storage.set('accountsOps', this.#getOps())
  }

  // Takes no ops: the caller already removed them from the cache, which is what gets written
  async deleteOps(): Promise<void> {
    await this.#storage.set('accountsOps', this.#getOps())
  }

  // The whole blob is in memory, so these are all served from it.
  async getRecentOps(
    accountAddr: string,
    limit: number,
    chainId: bigint | string
  ): Promise<SubmittedAccountOp[]> {
    const ops = this.#getOps()[accountAddr]?.[chainId.toString()] ?? []

    return [...ops].sort((a, b) => b.timestamp - a.timestamp).slice(0, limit)
  }

  /**
   * On this backend the in-memory blob IS the complete history, so summing the group
   * lengths is already the true total.
   */
  async hasOpWithTxnId(accountAddr: string, txnId: string): Promise<boolean> {
    const ops = this.#getOps()
    const key = Object.keys(ops).find((k) => k.toLowerCase() === accountAddr.toLowerCase())
    if (!key) return false

    // Compared case-insensitively, same as the IDB backend and normalizeTxnId().
    const wanted = txnId.toLowerCase()

    return Object.values(ops[key] ?? {}).some((group) =>
      (group ?? []).some((op) =>
        [op.txnId, ...(op.calls ?? []).map((call) => call.txnId)].some(
          (id) => id?.toLowerCase() === wanted
        )
      )
    )
  }

  // The cache is the whole history on this backend, so it is walked instead of the stored blob.
  async forEachOp(
    visit: (accountAddr: string, op: SubmittedAccountOp | SubmittedAccountOpLike) => void
  ): Promise<void> {
    Object.entries(this.#getOps()).forEach(([accountAddr, byChain]) =>
      Object.values(byChain).forEach((ops) => (ops ?? []).forEach((op) => visit(accountAddr, op)))
    )
  }

  async countOpsForAccount(accountAddr: string, chainId?: bigint | string): Promise<number> {
    const chainMap = this.#getOps()[accountAddr]
    if (!chainMap) return 0

    if (chainId !== undefined) return (chainMap[chainId.toString()] ?? []).length

    return Object.values(chainMap).reduce((total, ops) => total + (ops?.length ?? 0), 0)
  }
}
