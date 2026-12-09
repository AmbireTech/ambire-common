/**
 * ActivityController #load() — migration and startup-read behaviour.
 *
 * These cover the wiring rather than the storage primitives (those live in
 * services/storage/activityIdb.test.ts):
 *   - the legacy blob migrates into IDB before the first read
 *   - the legacy key is kept as a safety-net copy and the completion flag recorded
 *   - a restart skips migration and reads IDB
 *   - IDB going missing after a completed migration degrades to the legacy blob
 *     quietly, without breaking the controller
 *
 * The controller dependencies are stubbed rather than built through
 * makeMainController: #load() only touches storage, the persistence backend, and
 * the two initialLoadPromise gates, so a full MainController would add seconds of
 * RPC mocking without covering anything extra.
 */

import { getAddress } from 'ethers'

import 'fake-indexeddb/auto'

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { suppressConsole } from '../../../test/helpers/console'
import { IStorageController } from '../../interfaces/storage'
import { AccountOpStatus } from '../../libs/accountOp/types'
import {
  ActivityIdbStorage,
  ActivityKeyValueStorage,
  MAX_OPS_PER_GROUP
} from '../../services/storage/activityIdb'
import {
  AmbireIdbDatabase,
  openAmbireIdb,
  resetAmbireIdbForTesting
} from '../../services/storage/idbDatabase'
import { StorageController } from '../storage/storage'
import { ActivityController } from './activity'

import { produceMemoryStore } from '../../../test/helpers'

const ACC = '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5'
const CHAIN_1 = 1n
const PROBE_ADDRESS = '0x0000000000000000000000000000000000000001'

function makeOp(id: string, timestamp: number, status = AccountOpStatus.Success) {
  return {
    id,
    accountAddr: ACC,
    chainId: CHAIN_1,
    calls: [] as { to: string; value: bigint; data: string }[],
    gasFeePayment: null,
    status,
    timestamp,
    identifiedBy: { type: 'Transaction', identifier: `0x${id}` }
  }
}

/** An op that sends to `to`, so it registers as a recipient in the history scan. */
function makeOpTo(id: string, timestamp: number, to: string) {
  return {
    ...makeOp(id, timestamp),
    // Non-zero: v2's getRecipientFromCall counts a plain transfer as sending to someone only
    // when it moves value, so a 0-value call with no data has no recipient at all.
    calls: [{ to, value: 1n, data: '0x' }]
  }
}

/** A legacy accountsOps blob holding a single chain group for ACC. */
function legacyBlob(ops: ReturnType<typeof makeOp>[]) {
  return { [ACC]: { '1': ops } }
}

const alreadyLoaded = { initialLoadPromise: Promise.resolve() } as any

// filterAccountsOps reads #networks.networks, so anything exercising the filtered
// views needs real-looking chain ids here.
const networksStub = { networks: [{ chainId: CHAIN_1 }, { chainId: 137n }] } as any

/** Minimal providers stub, for the few tests that run past #addExternalAccountOp's RPC work. */
const providersStub = {
  providers: {
    '1': { getTransaction: async () => null, getBlock: async () => null }
  }
} as any

function makeController(
  storage: IStorageController,
  idb?: AmbireIdbDatabase,
  providers: any = {},
  accounts: object[] = [{ addr: ACC }]
) {
  return new ActivityController(
    storage,
    (() => {}) as any,
    (() => {}) as any,
    { ...alreadyLoaded, accounts } as any, // accounts
    alreadyLoaded, // selectedAccount
    providers,
    networksStub, // networks
    {} as any, // portfolio
    {} as any, // safe
    { isFeatureEnabled: () => undefined } as any, // featureFlags
    async () => {},
    undefined, // eventEmitterRegistry
    idb
  )
}

/**
 * Awaits the controller's private #initialLoadPromise. hasAccountOpsSentTo is the
 * cheapest public method that gates on it — everything it does afterwards is
 * in-memory, so it needs none of the stubbed dependencies.
 */
async function awaitLoad(controller: ActivityController) {
  await controller.hasAccountOpsSentTo(PROBE_ADDRESS, ACC)
}

/**
 * Awaits the load promise WITHOUT expanding anything. hasAccountOpsSentTo used to pull the
 * full history in as a side effect, which hid the very gaps some of these tests check.
 */
const awaitLoadOnly = (controller: ActivityController) => controller.findMessage(ACC, () => true)

/** Which backend the history was last written to — see StorageProps.activityStorageBackend. */
function getActiveBackend(storageToRead: IStorageController) {
  return storageToRead.get('activityStorageBackend', 'keyValue')
}

let db: AmbireIdbDatabase

/**
 * Everything stored for one (account, chain), newest first — or undefined for an empty group.
 * Read straight from the store, so a test checks what was written, not a reader of it.
 */
async function storedGroup(accountAddr: string, chainId: bigint | string) {
  const chainIdStr = chainId.toString()
  const rows = await db.getAll(
    'accountsOps',
    IDBKeyRange.bound([accountAddr, chainIdStr, ''], [accountAddr, chainIdStr, '\uffff'])
  )
  if (!rows.length) return undefined

  return rows.sort((a, b) => b.timestamp - a.timestamp).map((row) => row.op)
}
let storage: IStorageController
let rawStore: ReturnType<typeof produceMemoryStore>

beforeEach(async () => {
  resetAmbireIdbForTesting()
  global.indexedDB = new IDBFactory()
  global.IDBKeyRange = IDBKeyRange

  db = await openAmbireIdb()
  rawStore = produceMemoryStore()
  storage = new StorageController(rawStore)
})

/**
 * Seeds the legacy blob and rebuilds StorageController, so its sentToHistory migration sees
 * the history. Production reads the blob off disk before construction, which tests cannot.
 */
async function seedLegacyOps(ops: unknown) {
  await rawStore.set('accountsOps', ops as any)
  storage = new StorageController(rawStore)
  await storage.get('accountsOps', {})
}

// A test whose assertion throws never reaches its own spy.mockRestore(), which used to leave
// a prototype mock installed and cascade failures into every test below it.
afterEach(() => {
  jest.restoreAllMocks()
})

describe('ActivityController — IDB migration on load', () => {
  test('migrates the legacy accountsOps blob into IDB before the first read', async () => {
    await storage.set('accountsOps', legacyBlob([makeOp('legacy-1', 1000)]) as any)

    await awaitLoad(makeController(storage, db))

    const rows = await storedGroup(ACC, '1')
    expect(rows).toHaveLength(1)
    expect(rows?.[0]?.id).toBe('legacy-1')
  })

  test('keeps the legacy key as a safety-net copy and records the active backend', async () => {
    // The legacy key is intentionally NOT removed for now — it is the fallback copy.
    await storage.set('accountsOps', legacyBlob([makeOp('legacy-1', 1000)]) as any)

    await awaitLoad(makeController(storage, db))

    expect(await storage.get('accountsOps', {})).not.toEqual({})
    expect(await getActiveBackend(storage)).toBe('idb')
  })

  test('a restart skips migration and keeps reading IDB, ignoring later legacy writes', async () => {
    await storage.set('accountsOps', legacyBlob([makeOp('migrated', 1000)]) as any)
    await awaitLoad(makeController(storage, db))

    // Something writes the legacy key again after the migration completed. IDB is
    // non-empty now, so it must be ignored rather than re-imported.
    await storage.set('accountsOps', legacyBlob([makeOp('stale', 9000)]) as any)

    await awaitLoad(makeController(storage, db))

    const ids = (await storedGroup(ACC, '1'))?.map((op) => op.id)
    expect(ids).toEqual(['migrated'])
    expect(ids).not.toContain('stale')
  })

  test('does nothing when there is no legacy data — no backend recorded, no error', async () => {
    const controller = makeController(storage, db)
    await awaitLoad(controller)

    expect(await new ActivityIdbStorage(db).isEmpty()).toBe(true)
    expect(await getActiveBackend(storage)).toBe('keyValue')
    expect(controller.emittedErrors).toHaveLength(0)
  })

  test('an unusable legacy op does not block the rest of the history', async () => {
    const { restore } = suppressConsole(true)
    await seedLegacyOps({
      [ACC]: {
        '1': [
          makeOp('good-1', 1000),
          // Row from an older app version with no timestamp
          { id: 'broken', accountAddr: ACC, chainId: CHAIN_1, status: 'success' },
          makeOp('good-2', 3000)
        ]
      }
    } as any)

    await awaitLoad(makeController(storage, db))

    const ids = (await storedGroup(ACC, '1'))?.map((op) => op.id)
    expect(ids).toEqual(['good-2', 'good-1'])
    // Migration completed despite the bad row, so the flag is recorded
    expect(await getActiveBackend(storage)).toBe('idb')
    restore()
  })

  test('a failed migration keeps the legacy key so the next start can retry', async () => {
    const { restore } = suppressConsole()
    await storage.set('accountsOps', legacyBlob([makeOp('legacy-1', 1000)]) as any)

    // Break the legacy read so ensureMigrated rejects before writing anything
    const failing: IStorageController = Object.create(storage)
    failing.get = (async (key: string, defaultValue?: any) => {
      if (key === 'accountsOps') throw new Error('storage read failed')
      return (storage.get as any)(key, defaultValue)
    }) as IStorageController['get']

    const controller = makeController(failing, db)
    await awaitLoad(controller)

    // Init still completed, the failure was reported, and nothing was migrated
    expect(controller.emittedErrors.length).toBeGreaterThan(0)
    expect(await new ActivityIdbStorage(db).isEmpty()).toBe(true)
    expect(await storage.get('accountsOps', {})).not.toEqual({})
    expect(await getActiveBackend(storage)).toBe('keyValue')
    restore()
  })

  test('a failed migration still shows history, read from the retained legacy blob', async () => {
    // The IDB write fails, so IDB is left empty. Reading the startup set from IDB
    // would show an empty history for the whole session even though the legacy copy
    // is intact — the fallback is what keeping that copy is for.
    const { restore } = suppressConsole()
    const RECIPIENT = '0xF0cD725D2195b1D3f4BD038c3786005B793237DB'
    await seedLegacyOps(legacyBlob([makeOpTo('legacy-op', 1000, RECIPIENT)]))

    const spy = jest
      .spyOn(ActivityIdbStorage.prototype, 'migrateFromStorage')
      .mockRejectedValue(new Error('idb write failed') as never)

    const controller = makeController(storage, db)
    const result = await controller.hasAccountOpsSentTo(RECIPIENT, ACC)

    expect(result.found).toBe(true)
    expect(await new ActivityIdbStorage(db).isEmpty()).toBe(true)
    // Reported silently — the user still sees their history, so there is nothing
    // for them to act on
    expect(controller.emittedErrors.map((e) => e.level)).toContain('silent')

    spy.mockRestore()
    restore()
  })

  test('a failed startup read leaves the controller usable rather than rejecting forever', async () => {
    // #load() runs from the constructor and is assigned to #initialLoadPromise,
    // which every public method awaits. If it rejects, the controller is bricked
    // for the session and the rejection is unhandled.
    const { restore } = suppressConsole()
    const spy = jest
      .spyOn(ActivityIdbStorage.prototype, 'loadStartupOps')
      .mockRejectedValue(new Error('idb read failed') as never)

    const controller = makeController(storage, db)

    await expect(awaitLoad(controller)).resolves.toBeUndefined()
    expect(controller.emittedErrors.length).toBeGreaterThan(0)

    spy.mockRestore()
    restore()
  })

  test('init survives when both the migration and the fallback read fail', async () => {
    // The legacy read itself is what broke, so the fallback throws too. Init must
    // still complete rather than leaving the controller permanently unloaded.
    const { restore } = suppressConsole()
    const failing: IStorageController = Object.create(storage)
    failing.get = (async (key: string, defaultValue?: any) => {
      if (key === 'accountsOps') throw new Error('storage read failed')
      return (storage.get as any)(key, defaultValue)
    }) as IStorageController['get']

    const controller = makeController(failing, db)

    await expect(awaitLoad(controller)).resolves.toBeUndefined()
    expect(controller.emittedErrors.length).toBeGreaterThan(0)
    restore()
  })
})

describe('ActivityController — key-value path (no IDB)', () => {
  test('never migrates and never sets the flag', async () => {
    await storage.set('accountsOps', legacyBlob([makeOp('kv-1', 1000)]) as any)

    const controller = makeController(storage, undefined)
    await awaitLoad(controller)

    // The blob stays exactly where it is — it is already the source of truth here
    expect(await storage.get('accountsOps', {})).not.toEqual({})
    expect(await getActiveBackend(storage)).toBe('keyValue')
    expect(controller.emittedErrors).toHaveLength(0)
  })

  test('reports stranded history when IDB is missing after it was written to', async () => {
    // A previous session wrote to IDB; this one cannot open it, so everything written since
    // the migration is unreachable and the retained legacy blob is frozen at migration time.
    const { restore } = suppressConsole()
    await storage.set('activityStorageBackend', 'idb')
    await storage.set('accountsOps', legacyBlob([makeOp('kv-1', 1000)]) as any)

    const controller = makeController(storage, undefined)
    await awaitLoad(controller)

    // Still usable: the legacy blob is read rather than starting a divergent history
    expect(controller.getAccountOpsForAccount({ accountAddr: ACC }).map((op) => op.id)).toEqual([
      'kv-1'
    ])
    // ...but the user is told, because what they see is missing everything written since
    expect(controller.emittedErrors.length).toBeGreaterThan(0)
    restore()
  })

  test('stays quiet when IDB is missing and no migration ever ran', async () => {
    const controller = makeController(storage, undefined)
    await awaitLoad(controller)

    expect(controller.emittedErrors).toHaveLength(0)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Recipient backfill
//
// hasAccountOpsSentTo answers "have I ever sent here" and the address-poisoning match from
// sentToHistory.recipients. The startup read is only a window, so the map has to be seeded
// from existing history once — otherwise known recipients read as first-time.
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Fee payer backfill
//
// getFeePayers answers from feePayersHistory plus the ops in memory. The index is only written
// on broadcast and the startup read is only a window, so a payer that paid before the index
// existed, outside that window, would read as "not linked yet" without the one-time backfill.
// ─────────────────────────────────────────────────────────────────────────────

describe('ActivityController — fee payers backfilled from the whole history', () => {
  const OLD_PAYER = '0x1111111111111111111111111111111111111111'
  const RECENT_PAYER = '0x2222222222222222222222222222222222222222'
  const REJECTED_PAYER = '0x3333333333333333333333333333333333333333'

  const makePaidOp = (id: string, timestamp: number, paidBy: string, status?: AccountOpStatus) => ({
    ...makeOp(id, timestamp, status),
    gasFeePayment: { paidBy } as any
  })

  const STUCK_PAYER = '0x4444444444444444444444444444444444444444'

  // The oldest op is the only one OLD_PAYER paid for, and it is well outside the startup window.
  // The rejected, stuck and unknown ones never confirmed on-chain, so their payers are not linked.
  const history = () => [
    makePaidOp('old', 1000, OLD_PAYER),
    makePaidOp('rejected', 1500, REJECTED_PAYER, AccountOpStatus.Rejected),
    makePaidOp('stuck', 1600, STUCK_PAYER, AccountOpStatus.BroadcastButStuck),
    makePaidOp('unknown', 1700, STUCK_PAYER, AccountOpStatus.UnknownButPastNonce),
    ...Array.from({ length: 30 }, (_, i) => makePaidOp(`recent-${i}`, 2000 + i, RECENT_PAYER))
  ]

  test('IDB: a payer outside the startup window is indexed, once, and the flag is set', async () => {
    await new ActivityIdbStorage(db).migrateFromStorage(legacyBlob(history()) as any)
    await storage.set('activityStorageBackend', 'idb')

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    // The startup window does not reach the oldest op, so only the backfill can know OLD_PAYER
    expect(
      controller.getAccountOpsForAccount({ accountAddr: ACC }).map((op) => op.id)
    ).not.toContain('old')
    expect(controller.getFeePayers(ACC, CHAIN_1)).toEqual([RECENT_PAYER, OLD_PAYER])
    expect(await storage.get('feePayersHistory', {})).toEqual({
      [ACC]: { '1': { [RECENT_PAYER]: 2029, [OLD_PAYER]: 1000 } }
    })
    expect(await storage.get('feePayersHistoryBackfilled', false)).toBe(true)
  })

  test('IDB: does not run again once the flag is set', async () => {
    await new ActivityIdbStorage(db).migrateFromStorage(legacyBlob(history()) as any)
    await storage.set('activityStorageBackend', 'idb')
    await storage.set('feePayersHistoryBackfilled', true)
    // The other one-time pass over the whole history, so forEachOp is called by the backfill only
    await storage.set('safeOpsWithBundlerNonceDeleted', true)
    const forEachOpSpy = jest.spyOn(ActivityIdbStorage.prototype, 'forEachOp')

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    expect(forEachOpSpy).not.toHaveBeenCalled()
    expect(controller.getFeePayers(ACC, CHAIN_1)).toEqual([RECENT_PAYER])
  })

  test('IDB: a failed read leaves the flag unset, so the pass is retried on the next start', async () => {
    await new ActivityIdbStorage(db).migrateFromStorage(legacyBlob(history()) as any)
    await storage.set('activityStorageBackend', 'idb')
    // The other one-time pass over the whole history, so the failed read hits the backfill
    await storage.set('safeOpsWithBundlerNonceDeleted', true)
    jest
      .spyOn(ActivityIdbStorage.prototype, 'forEachOp')
      .mockRejectedValueOnce(new Error('read failed'))

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    expect(await storage.get('feePayersHistoryBackfilled', false)).toBe(false)
    expect(controller.emittedErrors.length).toBeGreaterThan(0)
    // Still answers from the ops in memory
    expect(controller.getFeePayers(ACC, CHAIN_1)).toEqual([RECENT_PAYER])

    const retried = makeController(storage, db)
    await awaitLoadOnly(retried)

    expect(retried.getFeePayers(ACC, CHAIN_1)).toEqual([RECENT_PAYER, OLD_PAYER])
    expect(await storage.get('feePayersHistoryBackfilled', false)).toBe(true)
  })

  test('a payer is linked once its op is confirmed, not when it is broadcast', async () => {
    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    const pendingOp = makePaidOp(
      'pending',
      3000,
      OLD_PAYER,
      AccountOpStatus.BroadcastedButNotConfirmed
    ) as any
    await controller.addAccountOp(pendingOp)

    expect(controller.getFeePayers(ACC, CHAIN_1)).toEqual([])
    expect(await storage.get('feePayersHistory', {})).toEqual({})

    // What a status update does: mutate the op in memory, then persist the changed ops
    const opInMemory = controller
      .getAccountOpsForAccount({ accountAddr: ACC })
      .find((op) => op.id === 'pending')!
    opInMemory.status = AccountOpStatus.Success
    await (controller as any).persistAccountsOps([opInMemory])

    expect(controller.getFeePayers(ACC, CHAIN_1)).toEqual([OLD_PAYER])
    expect(await storage.get('feePayersHistory', {})).toEqual({
      [ACC]: { '1': { [OLD_PAYER]: 3000 } }
    })
  })

  // A cold browser start can leave IDB unopened after the history already moved there. The
  // key-value copy is frozen at that move, so indexing it and setting the flag would skip the
  // payers that only exist in IDB for good.
  test('the frozen key-value copy is not treated as the whole history', async () => {
    await new ActivityIdbStorage(db).migrateFromStorage(legacyBlob(history()) as any)
    await storage.set('activityStorageBackend', 'idb')
    // The frozen copy only holds part of what IDB has
    await storage.set(
      'accountsOps',
      legacyBlob([makePaidOp('recent-0', 2000, RECENT_PAYER)]) as any
    )

    const withoutIdb = makeController(storage, undefined)
    await awaitLoadOnly(withoutIdb)

    expect(await storage.get('feePayersHistoryBackfilled', false)).toBe(false)
    expect(await storage.get('feePayersHistory', {})).toEqual({})

    // The next session reaches IDB (the recorded backend is 'keyValue' now, as the session above
    // left it) and runs the pass over the whole history
    expect(await getActiveBackend(storage)).toBe('keyValue')
    const withIdb = makeController(storage, db)
    await awaitLoadOnly(withIdb)

    expect(withIdb.getFeePayers(ACC, CHAIN_1)).toEqual([RECENT_PAYER, OLD_PAYER])
    expect(await storage.get('feePayersHistoryBackfilled', false)).toBe(true)
  })

  test('key-value: the payers of the whole stored history are indexed', async () => {
    await storage.set('accountsOps', legacyBlob(history()) as any)

    const controller = makeController(storage, undefined)
    await awaitLoadOnly(controller)

    expect(await storage.get('feePayersHistory', {})).toEqual({
      [ACC]: { '1': { [RECENT_PAYER]: 2029, [OLD_PAYER]: 1000 } }
    })
    expect(await storage.get('feePayersHistoryBackfilled', false)).toBe(true)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Safe ops stored with the bundler's nonce
//
// Safe ops sent through a bundler used to be stored with the bundler's nonce instead of the
// Safe nonce. That nonce is far above any real Safe nonce, so every new Safe nonce read as used
// and the account's pending Safe transactions were hidden. They are deleted once, from the
// whole history.
// ─────────────────────────────────────────────────────────────────────────────

describe('ActivityController — Safe ops stored with the bundler nonce deleted', () => {
  const SAFE_ACCOUNT = { addr: ACC, safeCreation: { factoryAddr: '0x', bytecode: '0x' } }
  // What a Safe bundler operation uses: a random 24-byte key and a zero 8-byte sequence
  const BUNDLER_NONCE_HEX = `0x${'ab'.repeat(24)}${'00'.repeat(8)}`
  // What a bundler broadcast stored before the fix: the nonce passed through Number()
  const STORED_BUNDLER_NONCE = BigInt(Number(BUNDLER_NONCE_HEX))

  const makeBundlerOp = (
    id: string,
    timestamp: number,
    nonce: bigint,
    status = AccountOpStatus.Success,
    meta?: object
  ) => ({
    ...makeOp(id, timestamp, status),
    nonce,
    identifiedBy: { type: 'UserOperation', identifier: `0x${id}` },
    asUserOperation: { nonce: BUNDLER_NONCE_HEX },
    ...(meta && { meta })
  })

  // 'old' is well outside the startup window, 'recent-29' inside it. 'safe-nonce' was stored
  // with its Safe nonce, 'pending' is still waiting and 'deploy' has no Safe nonce, so none of
  // them is deleted.
  const history = () => [
    makeBundlerOp('old', 1000, STORED_BUNDLER_NONCE),
    makeBundlerOp('safe-nonce', 1500, 7n),
    makeBundlerOp(
      'pending',
      1600,
      STORED_BUNDLER_NONCE,
      AccountOpStatus.BroadcastedButNotConfirmed
    ),
    makeBundlerOp('deploy', 1700, STORED_BUNDLER_NONCE, AccountOpStatus.Success, {
      accountAddr: ACC,
      chainId: CHAIN_1,
      isSafeDeploy: true
    }),
    ...Array.from({ length: 28 }, (_, i) => makeOp(`recent-${i}`, 2000 + i)),
    makeBundlerOp('recent-29', 2029, STORED_BUNDLER_NONCE)
  ]
  const KEPT_COUNT = history().length - 2

  const idsOf = (ops: { id: string }[] | undefined) => (ops ?? []).map((op) => op.id)

  const expectOnlyBundlerNonceOpsDeleted = (ids: string[]) => {
    expect(ids).not.toContain('old')
    expect(ids).not.toContain('recent-29')
    expect(ids).toContain('safe-nonce')
    expect(ids).toContain('pending')
    expect(ids).toContain('deploy')
    expect(ids).toHaveLength(KEPT_COUNT)
  }

  const seedIdb = async () => {
    await new ActivityIdbStorage(db).migrateFromStorage(legacyBlob(history() as any) as any)
    await storage.set('activityStorageBackend', 'idb')
  }

  test('IDB: deletes them from the store, memory and the legacy copy, and sets the flag', async () => {
    await seedIdb()
    // The retained legacy copy, which a later fallback would merge back into IDB
    await storage.set('accountsOps', legacyBlob(history() as any) as any)

    const controller = makeController(storage, db, {}, [SAFE_ACCOUNT])
    await awaitLoadOnly(controller)

    expectOnlyBundlerNonceOpsDeleted(idsOf(await storedGroup(ACC, CHAIN_1)))
    expectOnlyBundlerNonceOpsDeleted(idsOf((await storage.get('accountsOps', {}))[ACC]?.['1']))

    const inMemory = idsOf(controller.getAccountOpsForAccount({ accountAddr: ACC }))
    expect(inMemory).not.toContain('recent-29')
    expect(inMemory).toContain('pending')
    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(KEPT_COUNT)

    expect(await storage.get('safeOpsWithBundlerNonceDeleted', false)).toBe(true)
  })

  test('key-value: deletes them from the stored blob and memory', async () => {
    await storage.set('accountsOps', legacyBlob(history() as any) as any)

    const controller = makeController(storage, undefined, {}, [SAFE_ACCOUNT])
    await awaitLoadOnly(controller)

    expectOnlyBundlerNonceOpsDeleted(idsOf((await storage.get('accountsOps', {}))[ACC]?.['1']))
    expectOnlyBundlerNonceOpsDeleted(
      idsOf(controller.getAccountOpsForAccount({ accountAddr: ACC }))
    )
    expect(await storage.get('safeOpsWithBundlerNonceDeleted', false)).toBe(true)
  })

  // Other smart accounts store the bundler nonce on purpose
  test('keeps the ops of accounts that are not a Safe', async () => {
    await seedIdb()

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    expect(await storedGroup(ACC, CHAIN_1)).toHaveLength(history().length)
    expect(await storage.get('safeOpsWithBundlerNonceDeleted', false)).toBe(true)
  })

  test('does not run again once the flag is set', async () => {
    await seedIdb()
    await storage.set('safeOpsWithBundlerNonceDeleted', true)
    const deleteOpsSpy = jest.spyOn(ActivityIdbStorage.prototype, 'deleteOps')

    const controller = makeController(storage, db, {}, [SAFE_ACCOUNT])
    await awaitLoadOnly(controller)

    expect(deleteOpsSpy).not.toHaveBeenCalled()
    expect(await storedGroup(ACC, CHAIN_1)).toHaveLength(history().length)
  })

  test('a failed delete leaves the flag unset, so the pass is retried on the next start', async () => {
    await seedIdb()
    jest
      .spyOn(ActivityIdbStorage.prototype, 'deleteOps')
      .mockRejectedValueOnce(new Error('delete failed'))

    const controller = makeController(storage, db, {}, [SAFE_ACCOUNT])
    await awaitLoadOnly(controller)

    expect(await storage.get('safeOpsWithBundlerNonceDeleted', false)).toBe(false)
    expect(controller.emittedErrors.length).toBeGreaterThan(0)
    expect(await storedGroup(ACC, CHAIN_1)).toHaveLength(history().length)

    const retried = makeController(storage, db, {}, [SAFE_ACCOUNT])
    await awaitLoadOnly(retried)

    expectOnlyBundlerNonceOpsDeleted(idsOf(await storedGroup(ACC, CHAIN_1)))
    expect(await storage.get('safeOpsWithBundlerNonceDeleted', false)).toBe(true)
  })

  // The key-value copy is frozen at the move to IDB, so deleting from it and setting the flag
  // would keep the ops that only exist in IDB for good
  test('the frozen key-value copy is not treated as the whole history', async () => {
    await seedIdb()

    const withoutIdb = makeController(storage, undefined, {}, [SAFE_ACCOUNT])
    await awaitLoadOnly(withoutIdb)

    expect(await storage.get('safeOpsWithBundlerNonceDeleted', false)).toBe(false)

    const withIdb = makeController(storage, db, {}, [SAFE_ACCOUNT])
    await awaitLoadOnly(withIdb)

    expectOnlyBundlerNonceOpsDeleted(idsOf(await storedGroup(ACC, CHAIN_1)))
    expect(await storage.get('safeOpsWithBundlerNonceDeleted', false)).toBe(true)
  })
})

describe('ActivityController — recipients indexed by the storage migration', () => {
  const OLD_RECIPIENT = '0xF0cD725D2195b1D3f4BD038c3786005B793237DB'

  /** Seeds IDB with `count` ops; the OLDEST one sends to OLD_RECIPIENT. */
  // Seeds the legacy blob, so the storage migration indexes the recipients and the controller
  // then moves the ops into IDB — the path a real upgrading user takes.
  async function seedBeyondStartupWindow(count: number) {
    const ops = [
      makeOpTo('oldest', 1, OLD_RECIPIENT),
      ...Array.from({ length: count - 1 }, (_, i) => makeOp(`recent-${i}`, 1000 + i))
    ]
    await seedLegacyOps({ [ACC]: { '1': ops } })
  }

  test('finds a recipient from an op older than the startup window', async () => {
    // 25 ops, so the oldest falls outside the 20 finalized loaded at startup.
    // Answered from sentToHistory.recipients, not the loaded window — without the index this
    // reports found=false, and a lookalike of OLD_RECIPIENT would raise no warning.
    await seedBeyondStartupWindow(25)

    const controller = makeController(storage, db)
    const result = await controller.hasAccountOpsSentTo(OLD_RECIPIENT, ACC)

    expect(result.found).toBe(true)
  })

  test('answers nothing without an accountId, rather than from another account', async () => {
    // TransferController passes `selectedAccount.account?.addr || ''`, so an empty id reaches
    // here whenever no account is selected. Falling back to every account would report a
    // different account's recipients as this user's own history, and match poisoning against
    // addresses they have never sent to.
    await seedBeyondStartupWindow(25)

    const controller = makeController(storage, db)
    const result = await controller.hasAccountOpsSentTo(OLD_RECIPIENT, '')

    expect(result).toEqual({
      found: false,
      lastTransactionDate: null,
      addressPoisoningMatch: null
    })
    // ...and the same address IS found for the account that actually sent to it
    expect((await controller.hasAccountOpsSentTo(OLD_RECIPIENT, ACC)).found).toBe(true)
  })

  test('reads no history at all, however many times it is called', async () => {
    // The whole point of the backfill: this used to load every op of every account into
    // memory on the first first-time-recipient check, and keep it there for the session.
    await seedBeyondStartupWindow(25)

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    // The two adapter methods that read history rows.
    const pageRead = jest.spyOn(ActivityIdbStorage.prototype, 'getRecentOps')
    const startupRead = jest.spyOn(ActivityIdbStorage.prototype, 'loadStartupOps')
    await controller.hasAccountOpsSentTo(OLD_RECIPIENT, ACC)
    await controller.hasAccountOpsSentTo(OLD_RECIPIENT, ACC)
    await controller.hasAccountOpsSentTo(OLD_RECIPIENT, '')

    expect(pageRead).not.toHaveBeenCalled()
    expect(startupRead).not.toHaveBeenCalled()
  })

  test('does not touch IDB on the key-value path', async () => {
    await seedLegacyOps(legacyBlob([makeOpTo('kv', 1, OLD_RECIPIENT)]))
    const pageRead = jest.spyOn(ActivityIdbStorage.prototype, 'getRecentOps')
    const startupRead = jest.spyOn(ActivityIdbStorage.prototype, 'loadStartupOps')

    const controller = makeController(storage, undefined)
    const result = await controller.hasAccountOpsSentTo(OLD_RECIPIENT, ACC)

    // The key-value startup read already returns the full blob
    expect(result.found).toBe(true)
    expect(pageRead).not.toHaveBeenCalled()
    expect(startupRead).not.toHaveBeenCalled()
    pageRead.mockRestore()
    startupRead.mockRestore()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Interactions between controller methods
//
// Each method below was already covered in isolation. These cover the SEQUENCES,
// which is where the real bugs were: a green suite of per-method tests missed all
// of them because none of them exercised two paths touching #accountsOps together.
// ─────────────────────────────────────────────────────────────────────────────

describe('ActivityController — method interactions', () => {
  const RECIPIENT = '0xF0cD725D2195b1D3f4BD038c3786005B793237DB'

  test('a new op is not dropped by a lazy-load triggered from the same call', async () => {
    // Regression: with an active chain-filtered session and a group inside the startup
    // window, addAccountOp's syncFilteredAccountsOps() lazy-loaded from IDB and
    // REPLACED the in-memory group, discarding the op that had just been unshifted.
    // The op reached disk but vanished from memory, so it was never polled to
    // confirmation.
    //
    // This asserts the OUTCOME, not a mechanism, so it needs both defects present to
    // fail: the per-group loaded flag (which stops the repeat lazy-load) and
    // the persistence-layer merge (which keeps memory-only ops) each independently prevent it.
    // Verified by restoring both the old length heuristic and replace-not-merge.
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOp('existing', 1000) as any] }
    ])

    const controller = makeController(storage, db)
    // Open a chain-filtered session, exactly as the history screen does
    await controller.filterAccountsOps('session-1', { account: ACC, chainId: CHAIN_1 })

    await controller.addAccountOp(makeOp('brand-new', 9000) as any)

    const ids = controller.getAccountOpsForAccount({ accountAddr: ACC }).map((op) => op.id)
    expect(ids).toContain('brand-new')
    expect(ids).toContain('existing')
  })

  test('a failed migration keeps writes out of IDB so the guard can retry', async () => {
    // Regression: on migration failure the session read the legacy blob but kept the
    // IDB backend, so the first write put one row into the empty store. isEmpty() was
    // then false forever and the real history was stranded permanently.
    const { restore } = suppressConsole()
    await storage.set('accountsOps', legacyBlob([makeOp('legacy-1', 1000)]) as any)

    const spy = jest
      .spyOn(ActivityIdbStorage.prototype, 'migrateFromStorage')
      .mockRejectedValue(new Error('idb write failed') as never)

    const controller = makeController(storage, db)
    await awaitLoad(controller)
    await controller.addAccountOp(makeOp('written-after-failure', 9000) as any)

    // IDB must still be empty, so the next startup retries the migration
    expect(await new ActivityIdbStorage(db).isEmpty()).toBe(true)
    // ...and the op went to the legacy blob instead, so it is not lost
    const blob: any = await storage.get('accountsOps', {})
    const blobIds = Object.values(blob[ACC] ?? {})
      .flat()
      .map((op: any) => op.id)
    expect(blobIds).toContain('written-after-failure')

    spy.mockRestore()
    restore()
  })

  test('pending ops pushing a group past the window do not block the lazy-load', async () => {
    // Pending ops are exempt from the startup cap, so a group can arrive longer than the
    // window without holding the whole history. Paging must never be gated on the in-memory
    // length, or it silently stops at the window.
    const pending = Array.from({ length: 5 }, (_, i) =>
      makeOp(`pending-${i}`, 5000 + i, AccountOpStatus.BroadcastedButNotConfirmed)
    )
    const finalized = Array.from({ length: 30 }, (_, i) => makeOp(`final-${i}`, 1000 + i))
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [...pending, ...finalized] as any }
    ])

    const controller = makeController(storage, db)
    await awaitLoad(controller)

    // The pager must report all 35 even though only a page is loaded, and paging to the last
    // page must reach the oldest op.
    await controller.filterAccountsOps('session-1', { account: ACC, chainId: CHAIN_1 })
    expect(controller.accountsOps['session-1']!.result.itemsTotal).toBe(35)

    await controller.filterAccountsOps(
      'session-1',
      { account: ACC, chainId: CHAIN_1 },
      { fromPage: 3, itemsPerPage: 10 }
    )
    const ids = controller.accountsOps['session-1']!.result.items.map((op) => op.id)
    expect(ids).toContain('final-0')
  })

  test('an IDB user with no legacy blob records idb as the active backend', async () => {
    // Regression: ensureMigrated only set the flag after moving a legacy blob, which
    // never happens for someone who installed after IDB became the default. The safety
    // net therefore never armed for new users: a later IDB failure showed an empty
    // history with no error at all.
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOp('idb-native', 1000) as any] }
    ])
    expect(await getActiveBackend(storage)).toBe('keyValue')

    await awaitLoad(makeController(storage, db))

    expect(await getActiveBackend(storage)).toBe('idb')
  })

  test('a brand-new wallet with no ops records no backend', async () => {
    // The flag means "history lives in IDB". With no history there is nothing to warn
    // about, so a fresh wallet must not be told it lost something.
    await awaitLoad(makeController(storage, db))

    expect(await getActiveBackend(storage)).toBe('keyValue')
  })

  test('init survives the post-load history checks throwing', async () => {
    // Recording the active backend was awaited unguarded at the end of #load, so a storage
    // failure there rejected #initialLoadPromise for the whole session.
    //
    // IDB must have ops for this to bite: #recordActiveBackend returns early on an empty
    // store, so without seeding, the key is never read and the guard is never exercised.
    const { restore } = suppressConsole()
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOp('some-op', 1000) as any] }
    ])

    const failing: IStorageController = Object.create(storage)
    failing.get = (async (key: string, defaultValue?: any) => {
      if (key === 'activityStorageBackend') throw new Error('backend read failed')
      return (storage.get as any)(key, defaultValue)
    }) as IStorageController['get']

    const controller = makeController(failing, db)

    await expect(awaitLoad(controller)).resolves.toBeUndefined()
    expect(controller.emittedErrors.length).toBeGreaterThan(0)
    restore()
  })

  test('a failed startup read does not permanently stop later page loads', async () => {
    // Regression: an account with no chains in memory was treated as fully loaded. After a
    // failed startup read that is every account, so the poisoning scan silently had nothing
    // to search for the rest of the session
    // even though IDB held the full history.
    const { restore } = suppressConsole()
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOpTo('old-recipient', 1, RECIPIENT) as any] }
    ])

    const spy = jest
      .spyOn(ActivityIdbStorage.prototype, 'loadStartupOps')
      .mockRejectedValueOnce(new Error('idb read failed') as never)

    const controller = makeController(storage, db)
    await awaitLoad(controller)
    spy.mockRestore()

    // The startup read failed, so nothing is cached — but a later page load must still be
    // attempted rather than short-circuited.
    await controller.filterAccountsOps('session-1', { account: ACC, chainId: CHAIN_1 })
    const ids = controller.getAccountOpsForAccount({ accountAddr: ACC }).map((op) => op.id)
    expect(ids).toContain('old-recipient')
    restore()
  })
})

describe('ActivityController — merge-not-replace on lazy-load', () => {
  /**
   * Awaits #initialLoadPromise WITHOUT expanding history. awaitLoad() goes through
   * hasAccountOpsSentTo, which expands every group and marks it fully loaded — that
   * would stop filterAccountsOps from lazy-loading at all, so these tests would pass
   * whether or not the merge works. findMessage only touches #signedMessages.
   */

  test('an op that failed to persist still survives a later lazy-load', async () => {
    // Isolates the persistence-layer merge. If persisting fails the op exists ONLY in memory,
    // so a lazy-load that replaced the group with IDB content would erase it from the
    // UI on top of having failed to save it.
    const { restore } = suppressConsole()
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOp('persisted', 1000) as any] }
    ])

    const spy = jest
      .spyOn(ActivityIdbStorage.prototype, 'putSingleOp')
      .mockRejectedValue(new Error('write failed') as never)

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    await controller.addAccountOp(makeOp('memory-only', 9000) as any)
    spy.mockRestore()

    // First lazy-load of this group, so the merge is what decides the outcome
    await controller.filterAccountsOps('session-1', { account: ACC, chainId: CHAIN_1 })

    const ids = controller.getAccountOpsForAccount({ accountAddr: ACC }).map((op) => op.id)
    expect(ids).toContain('memory-only')
    expect(ids).toContain('persisted')
    restore()
  })

  test('merging keeps in-memory object identity so in-flight mutations stick', async () => {
    // updateAccountsOpsStatuses mutates op objects in place across long provider
    // awaits. A concurrent lazy-load that swapped in fresh objects from IDB would send
    // those mutations to detached copies, leaving the UI on stale state — so the
    // cached object has to win on an id collision.
    await new ActivityIdbStorage(db).putMultiple([
      {
        accountAddr: ACC,
        chainId: CHAIN_1,
        ops: [makeOp('shared', 1000, AccountOpStatus.BroadcastedButNotConfirmed) as any]
      }
    ])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    const before = controller
      .getAccountOpsForAccount({ accountAddr: ACC })
      .find((op) => op.id === 'shared')!
    expect(before).toBeDefined()
    // Mutate in place, exactly as the status poller does
    before.status = AccountOpStatus.Success

    await controller.filterAccountsOps('session-1', { account: ACC, chainId: CHAIN_1 })

    const after = controller
      .getAccountOpsForAccount({ accountAddr: ACC })
      .find((op) => op.id === 'shared')!
    // Same object, so the mutation survived instead of being overwritten by the
    // still-pending row IDB returned
    expect(after).toBe(before)
    expect(after.status).toBe(AccountOpStatus.Success)
  })
})

describe('ActivityController — in-memory eviction reaches persistence', () => {
  test('the op trim() pops is the id forwarded to persistence', async () => {
    // Tested on the key-value backend, where the cache IS the whole history so trim() actually
    // fires. On IDB the cache holds a page, so the in-memory cap is rarely reached and the
    // backend's own MAX_OPS_PER_GROUP check does the eviction instead.
    // Newest first, which is how the controller maintains the blob (it unshifts) and therefore
    // how the key-value backend reads it back — trim() pops from the end.
    const ops = Array.from({ length: MAX_OPS_PER_GROUP }, (_, i) =>
      makeOp(`op-${i}`, 1000 + i)
    ).reverse()
    await seedLegacyOps({ [ACC]: { '1': ops } })

    const controller = makeController(storage, undefined)
    await awaitLoadOnly(controller)
    expect(controller.getAccountOpsForAccount({ accountAddr: ACC })).toHaveLength(MAX_OPS_PER_GROUP)

    const putSingleOp = jest.spyOn(ActivityKeyValueStorage.prototype, 'putSingleOp')
    await controller.addAccountOp(makeOp('newest', 9_000_000) as any)

    // op-0 is the oldest by timestamp, so it is the one trim() popped
    expect(putSingleOp).toHaveBeenCalledTimes(1)
    expect(putSingleOp.mock.calls[0]![3]).toBe('op-0')
  })
})

describe('ActivityController — the recorded backend is read, not just written', () => {
  test('reports when history was written to IDB but this session cannot reach it', async () => {
    // The value earns its place here: 'idb' recorded last session and key-value this one means
    // the history is in a store we cannot open, and the retained blob is frozen at migration
    // time — so what renders is missing everything written since.
    const { restore } = suppressConsole()
    await storage.set('activityStorageBackend', 'idb')
    await seedLegacyOps(legacyBlob([makeOp('kv-1', 1000)]))

    const controller = makeController(storage, undefined)
    await awaitLoadOnly(controller)

    expect(controller.emittedErrors.some((e) => e.level === 'silent')).toBe(true)
    expect(await getActiveBackend(storage)).toBe('keyValue')
    restore()
  })

  test('stays quiet when the backend has not changed', async () => {
    await storage.set('activityStorageBackend', 'keyValue')
    await seedLegacyOps(legacyBlob([makeOp('kv-1', 1000)]))

    const controller = makeController(storage, undefined)
    await awaitLoadOnly(controller)

    expect(controller.emittedErrors).toHaveLength(0)
  })
})

describe('ActivityController — recovering writes made on the key-value fallback', () => {
  /**
   * Sets up the state #recoverFallbackWrites exists for: IDB already holds history, the last
   * session ran on key-value, and the legacy blob is the frozen migration copy plus whatever
   * that session wrote.
   */
  async function seedAfterFallbackSession(legacy: unknown, stored: any[]) {
    await storage.set('activityStorageBackend', 'keyValue')
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: stored }
    ])
    await seedLegacyOps(legacy)
  }

  const storedIds = async () => ((await storedGroup(ACC, CHAIN_1)) ?? []).map((op) => op.id)

  test('an op written only on the fallback is folded back in', async () => {
    await seedAfterFallbackSession(legacyBlob([makeOp('idb-1', 1000), makeOp('kv-only', 2000)]), [
      makeOp('idb-1', 1000)
    ])

    await awaitLoadOnly(makeController(storage, db))

    expect(await storedIds()).toEqual(expect.arrayContaining(['idb-1', 'kv-only']))
  })

  test('BUG-GUARD: the frozen blob does not wipe rows IDB gained after the migration', async () => {
    // The blob is a snapshot from migration time, so it knows nothing about idb-new. A write
    // that clears the group before inserting — as putMultiple does — would delete it.
    await seedAfterFallbackSession(legacyBlob([makeOp('idb-1', 1000)]), [
      makeOp('idb-1', 1000),
      makeOp('idb-new', 3000)
    ])

    await awaitLoadOnly(makeController(storage, db))

    expect(await storedIds()).toContain('idb-new')
  })

  test('BUG-GUARD: a stale pending copy does not un-confirm an op IDB has finalized', async () => {
    await seedAfterFallbackSession(
      legacyBlob([makeOp('op-1', 1000, AccountOpStatus.BroadcastedButNotConfirmed)]),
      [makeOp('op-1', 1000, AccountOpStatus.Success)]
    )

    await awaitLoadOnly(makeController(storage, db))

    const ops = (await storedGroup(ACC, CHAIN_1)) ?? []
    expect(ops.find((op) => op.id === 'op-1')?.status).toBe(AccountOpStatus.Success)
  })

  test('a status the fallback session saw finalize IS carried over', async () => {
    // The mirror case: the fallback session is the one that watched it confirm, so its copy
    // is the newer of the two and the stored pending row must give way.
    await seedAfterFallbackSession(legacyBlob([makeOp('op-1', 1000, AccountOpStatus.Success)]), [
      makeOp('op-1', 1000, AccountOpStatus.BroadcastedButNotConfirmed)
    ])

    await awaitLoadOnly(makeController(storage, db))

    const ops = (await storedGroup(ACC, CHAIN_1)) ?? []
    expect(ops.find((op) => op.id === 'op-1')?.status).toBe(AccountOpStatus.Success)
  })

  test('the merged group still respects the per-chain cap', async () => {
    const stored = Array.from({ length: MAX_OPS_PER_GROUP }, (_, i) => makeOp(`idb-${i}`, i + 1))
    await seedAfterFallbackSession(legacyBlob([makeOp('kv-newest', 999999)]), stored)

    await awaitLoadOnly(makeController(storage, db))

    const ids = await storedIds()
    expect(ids).toHaveLength(MAX_OPS_PER_GROUP)
    expect(ids).toContain('kv-newest')
    // The oldest stored row is the one that made room.
    expect(ids).not.toContain('idb-0')
  })

  test('nothing is recovered when the last session already ran on IDB', async () => {
    await storage.set('activityStorageBackend', 'idb')
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOp('idb-1', 1000)] }
    ])
    await seedLegacyOps(legacyBlob([makeOp('stale-only', 500)]))

    await awaitLoadOnly(makeController(storage, db))

    expect(await storedIds()).not.toContain('stale-only')
  })
})

describe('ActivityController — the startup read covers every account', () => {
  const OTHER = '0xa07D75aacEFd11b425AF7181958F0F85c312f143'

  /** The selected account gets a deeper window, but no account is left without one. */
  function makeControllerWithSelected(selectedAddr: string) {
    return new ActivityController(
      storage,
      (() => {}) as any,
      (() => {}) as any,
      { ...alreadyLoaded, accounts: [{ addr: ACC }, { addr: OTHER }] } as any,
      { ...alreadyLoaded, account: { addr: selectedAddr } } as any,
      {} as any,
      networksStub,
      {} as any,
      {} as any,
      { isFeatureEnabled: () => undefined } as any, // featureFlags
      async () => {},
      undefined,
      db
    )
  }

  /** Seeds a finalized op and a pending one for both ACC (selected) and OTHER. */
  async function seedTwoAccounts() {
    const store = new ActivityIdbStorage(db)
    await store.putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOp('mine-final', 1000) as any] },
      {
        accountAddr: OTHER,
        chainId: CHAIN_1,
        ops: [
          { ...makeOp('other-final', 2000), accountAddr: OTHER } as any,
          {
            ...makeOp('other-pending', 3000, AccountOpStatus.BroadcastedButNotConfirmed),
            accountAddr: OTHER
          } as any
        ]
      }
    ])
  }

  test('a non-selected account has its finalized ops in memory, not just its pending ones', async () => {
    // #accountsOps has SYNCHRONOUS readers that ask about accounts other than the selected
    // one — swapAndBridge, wallet_getCallsStatus, and the same-EOA-nonce check in status
    // polling. They cannot load on demand, and onSelectedAccountChange only deepens the
    // account being switched TO, so an empty window here left them reading an empty history.
    await seedTwoAccounts()

    const controller = makeControllerWithSelected(ACC)
    await awaitLoadOnly(controller)

    const otherIds = controller.getAccountOpsForAccount({ accountAddr: OTHER }).map((op) => op.id)

    expect(otherIds).toContain('other-pending')
    expect(otherIds).toContain('other-final')
  })

  test('opening Activity for that account pages in the rest of its history', async () => {
    await seedTwoAccounts()

    const controller = makeControllerWithSelected(ACC)
    await awaitLoadOnly(controller)
    await controller.filterAccountsOps('session-other', { account: OTHER })

    const otherIds = controller.getAccountOpsForAccount({ accountAddr: OTHER }).map((op) => op.id)

    expect(otherIds).toContain('other-final')
  })

  test('the startup read is never repeated when opening Activity', async () => {
    await seedTwoAccounts()

    const controller = makeControllerWithSelected(ACC)
    await awaitLoadOnly(controller)

    const spy = jest.spyOn(ActivityIdbStorage.prototype, 'loadStartupOps')
    await controller.filterAccountsOps('session-mine', { account: ACC })

    expect(spy).not.toHaveBeenCalled()
  })

  test('each load asks for a page, never the whole history', async () => {
    await seedTwoAccounts()

    const controller = makeControllerWithSelected(ACC)
    await awaitLoadOnly(controller)

    const spy = jest.spyOn(ActivityIdbStorage.prototype, 'getRecentOps')
    await controller.filterAccountsOps('session-other', { account: OTHER })
    await controller.filterAccountsOps('session-other', { account: OTHER })
    await controller.filterAccountsOps('session-other', { account: OTHER })

    // Bounded reads are cheap and idempotent, so they are not deduplicated — what matters is
    // that each one asks for a page, not the whole history.
    expect(spy.mock.calls.every(([, limit]) => limit <= 10)).toBe(true)
  })
})

describe('ActivityController — the startup window is deeper for the selected account', () => {
  const OTHER = '0xa07D75aacEFd11b425AF7181958F0F85c312f143'

  function makeControllerWithSelected(selectedAddr: string) {
    return new ActivityController(
      storage,
      (() => {}) as any,
      (() => {}) as any,
      { ...alreadyLoaded, accounts: [{ addr: ACC }, { addr: OTHER }] } as any,
      { ...alreadyLoaded, account: { addr: selectedAddr } } as any,
      {} as any,
      networksStub,
      {} as any,
      {} as any,
      { isFeatureEnabled: () => undefined } as any, // featureFlags
      async () => {},
      undefined,
      db
    )
  }

  /** 25 finalized ops each, so both windows (20 and 10) cut into the history. */
  async function seedDeepHistories() {
    const store = new ActivityIdbStorage(db)
    const ops = (addr: string, prefix: string) =>
      Array.from({ length: 25 }, (_, i) => ({
        ...makeOp(`${prefix}-${i}`, 1000 + i),
        accountAddr: addr
      })) as any[]

    await store.putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: ops(ACC, 'mine') },
      { accountAddr: OTHER, chainId: CHAIN_1, ops: ops(OTHER, 'other') }
    ])
  }

  const loadedCount = (controller: ActivityController, accountAddr: string) =>
    controller.getAccountOpsForAccount({ accountAddr }).length

  test('the selected account gets the full window, the other a shorter one', async () => {
    await seedDeepHistories()

    const controller = makeControllerWithSelected(ACC)
    await awaitLoadOnly(controller)

    expect(loadedCount(controller, ACC)).toBe(20)
    expect(loadedCount(controller, OTHER)).toBe(10)
  })

  test('the shorter window still holds enough for the synchronous readers', async () => {
    // swapAndBridge asks its sender for 10, which is the widest of the windows those readers
    // use — so the non-selected account must carry at least that many.
    await seedDeepHistories()

    const controller = makeControllerWithSelected(ACC)
    await awaitLoadOnly(controller)

    const newestFirst = controller
      .getAccountOpsForAccount({ accountAddr: OTHER })
      .map((op) => op.id)

    expect(newestFirst[0]).toBe('other-24')
    expect(newestFirst).toHaveLength(10)
  })

  test('selecting the other account tops it up to the full window', async () => {
    await seedDeepHistories()

    const controller = makeControllerWithSelected(ACC)
    await awaitLoadOnly(controller)
    await controller.onSelectedAccountChange(OTHER)

    expect(loadedCount(controller, OTHER)).toBe(20)
  })

  test('the top-up never rejects, so selectAccount cannot be broken by a failed read', async () => {
    const { restore } = suppressConsole()
    await seedDeepHistories()

    const controller = makeControllerWithSelected(ACC)
    await awaitLoadOnly(controller)

    jest
      .spyOn(ActivityIdbStorage.prototype, 'getRecentOps')
      .mockRejectedValue(new Error('read failed'))

    await expect(controller.onSelectedAccountChange(OTHER)).resolves.toBeUndefined()
    // The short window survives, so the readers are no worse off than before the switch.
    expect(loadedCount(controller, OTHER)).toBe(10)
    restore()
  })
})

describe('ActivityController — paginated reads', () => {
  test('serves a page without reading the whole history', async () => {
    const ops = Array.from({ length: 200 }, (_, i) => makeOp(`op-${i}`, 1000 + i) as any)
    await new ActivityIdbStorage(db).putMultiple([{ accountAddr: ACC, chainId: CHAIN_1, ops }])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    const spy = jest.spyOn(ActivityIdbStorage.prototype, 'getRecentOps')
    await controller.filterAccountsOps('s', { account: ACC, chainId: CHAIN_1 })

    // Asked for one page, not 200
    expect(spy.mock.calls[0]![1]).toBe(10)
    const result = controller.accountsOps.s!.result
    expect(result.items).toHaveLength(10)
    // ...but the pager still knows the true size, which is what gates navigation
    expect(result.itemsTotal).toBe(200)
    expect(result.maxPages).toBe(20)
  })

  test('a page ignores chains the user has disabled, in both its items and its total', async () => {
    // 999 is absent from networksStub, so nothing on it may reach the rendered page. It also
    // holds the NEWEST ops, which is what makes an account-wide fetch spend the whole page
    // budget on rows that are then dropped.
    const disabledChainOps = Array.from({ length: 10 }, (_, i) => ({
      ...makeOp(`disabled-${i}`, 9000 + i),
      chainId: 999n
    }))
    const enabledChainOps = Array.from({ length: 40 }, (_, i) => makeOp(`enabled-${i}`, 1000 + i))
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: enabledChainOps as any },
      { accountAddr: ACC, chainId: 999n, ops: disabledChainOps as any }
    ])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    // Page 2 on purpose: the startup window already covers the first two pages, so only a
    // page beyond it is actually served by the paginated fetch.
    await controller.filterAccountsOps('s', { account: ACC }, { fromPage: 2, itemsPerPage: 10 })

    const result = controller.accountsOps.s!.result
    // A full page of enabled-chain ops. An account-wide fetch would spend 10 of its 30-row
    // budget on the disabled chain, leaving this page empty.
    expect(result.items).toHaveLength(10)
    expect(result.items.every((op) => op.chainId === CHAIN_1)).toBe(true)
    // The total counts only reachable ops, so it cannot offer a page that renders empty
    expect(result.itemsTotal).toBe(40)
    expect(result.maxPages).toBe(4)
  })

  test('the total counts externals after dedup, so it cannot offer an empty page', async () => {
    // The duplicate is dropped from filteredItems at the merge. Counting externals before that
    // filter makes itemsTotal exceed what can render, so the pager offers a page with nothing
    // on it and hasMoreTxnToLoad never goes false.
    const txnId = `0x${'c'.repeat(64)}`
    await new ActivityIdbStorage(db).putMultiple([
      {
        accountAddr: ACC,
        chainId: CHAIN_1,
        ops: [{ ...makeOp('internal', 1000), txnId }] as any
      }
    ])
    // Seeded directly: today's write guard rejects this, so it can only be pre-existing data
    await storage.set('externalAccountOps', {
      [ACC]: { '1': [{ ...makeOp('external-dup', 1000), txnId }] }
    } as any)

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    await controller.filterAccountsOps('s', { account: ACC })

    const result = controller.accountsOps.s!.result
    // One transaction, recorded twice — the page shows it once, so the total must say one
    expect(result.items).toHaveLength(1)
    expect(result.itemsTotal).toBe(1)
    expect(result.maxPages).toBe(1)
  })

  test('the duplicate check reads no ops at all, at any history size', async () => {
    // by-txn-id makes it a point lookup: no group is walked and no record is deserialized,
    // so the cost does not grow with history. The guard runs twice per op (once before the
    // RPC work, once after) and neither call touches a record.
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOp('unrelated', 1000)] as any }
    ])

    const controller = makeController(storage, db, providersStub)
    await awaitLoadOnly(controller)

    const groupRead = jest.spyOn(ActivityIdbStorage.prototype, 'getRecentOps')
    const pointLookup = jest.spyOn(ActivityIdbStorage.prototype, 'hasOpWithTxnId')
    await controller.addExternalAccountOp({
      accountAddr: ACC,
      chainId: CHAIN_1,
      txnId: `0x${'9'.repeat(64)}`,
      receipt: { status: 1, blockNumber: 1, blockHash: '0x', gasUsed: 1n, logs: [] } as any
    })

    expect(groupRead).not.toHaveBeenCalled()
    // And the guard did run — through the index, not a row read. Without this the test would
    // pass just as well if the guard were skipped entirely.
    expect(pointLookup).toHaveBeenCalled()
    groupRead.mockRestore()
    pointLookup.mockRestore()
  })

  test('a failed lookup skips the op rather than risking a stored duplicate', async () => {
    // Absence cannot be proven when the read fails, and the two outcomes are not symmetric:
    // a stored duplicate is permanent, while a skipped op is re-offered on the next scan.
    const { restore } = suppressConsole()
    const spy = jest
      .spyOn(ActivityIdbStorage.prototype, 'hasOpWithTxnId')
      .mockRejectedValue(new Error('idb unavailable') as never)

    const controller = makeController(storage, db, providersStub)
    await awaitLoadOnly(controller)
    await controller.addExternalAccountOp({
      accountAddr: ACC,
      chainId: CHAIN_1,
      txnId: `0x${'8'.repeat(64)}`,
      receipt: { status: 1, blockNumber: 1, blockHash: '0x', gasUsed: 1n, logs: [] } as any
    })

    expect(await storage.get('externalAccountOps', {})).toEqual({})
    expect(controller.emittedErrors.length).toBeGreaterThan(0)
    spy.mockRestore()
    restore()
  })

  test('the lookup matches the account case-insensitively', async () => {
    // Rows are keyed on the address exactly as written, but callers do not always pass the
    // same casing. The primary key carries the account, so the comparison is ours to make.
    const txnId = `0x${'7'.repeat(64)}`
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [{ ...makeOp('stored', 1000), txnId }] as any }
    ])

    const controller = makeController(storage, db, providersStub)
    await awaitLoadOnly(controller)
    await controller.addExternalAccountOp({
      accountAddr: ACC.toLowerCase(),
      chainId: CHAIN_1,
      txnId,
      receipt: { status: 1, blockNumber: 1, blockHash: '0x', gasUsed: 1n, logs: [] } as any
    })

    // Recognised as the op already stored under the checksummed address
    expect(await storage.get('externalAccountOps', {})).toEqual({})
  })

  test('an external op duplicating a per-call txnId of a stored internal op is rejected', async () => {
    // The MultipleTxns case: the internal op carries no top-level txnId, only one per call.
    // A txnId index on the row could never match this — it indexes op.txnId alone. Reading the
    // group and applying the same predicate the render uses does catch it.
    // Placed oldest of 30 so it sits outside the startup window, forcing the stored read.
    const txnId = `0x${'b'.repeat(64)}`
    const internalMultiTxn = {
      ...makeOp('internal-multi-txn', 1),
      txnId: undefined,
      calls: [{ to: PROBE_ADDRESS, value: 1n, data: '0x', txnId }]
    }
    await new ActivityIdbStorage(db).putMultiple([
      {
        accountAddr: ACC,
        chainId: CHAIN_1,
        ops: [
          internalMultiTxn,
          ...Array.from({ length: 29 }, (_, i) => makeOp(`recent-${i}`, 1000 + i))
        ] as any
      }
    ])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    await controller.addExternalAccountOp({
      accountAddr: ACC,
      chainId: CHAIN_1,
      txnId,
      receipt: { status: 1, blockNumber: 1, blockHash: '0x', gasUsed: 1n, logs: [] } as any
    })

    expect(await storage.get('externalAccountOps', {})).toEqual({})
  })

  test('an external op duplicating an internal one is rejected at write time', async () => {
    // This is what keeps itemsTotal exact: overlap between the two stores is zero by
    // construction, so the total is a stored count plus an in-memory count.
    // The duplicate must sit OUTSIDE the startup window, or the in-memory check catches it and
    // the store lookup is never exercised. The oldest of 30 is well past the 20-op window.
    const txnId = `0x${'a'.repeat(64)}`
    const ops = [
      { ...makeOp('internal-oldest', 1), txnId },
      ...Array.from({ length: 29 }, (_, i) => makeOp(`recent-${i}`, 1000 + i))
    ]
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: ops as any }
    ])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    await controller.addExternalAccountOp({
      accountAddr: ACC,
      chainId: CHAIN_1,
      txnId,
      receipt: { status: 1, blockNumber: 1, blockHash: '0x', gasUsed: 1n, logs: [] } as any
    })

    expect(await storage.get('externalAccountOps', {})).toEqual({})
  })
})

describe('ActivityController — total transaction count', () => {
  test('adding an op adjusts the cached count without re-reading it', async () => {
    const ops = Array.from({ length: 30 }, (_, i) => makeOp(`op-${i}`, 1000 + i))
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: ops as any }
    ])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(30)

    const countSpy = jest.spyOn(ActivityIdbStorage.prototype, 'countOpsForAccount')
    await controller.addAccountOp(makeOp('brand-new', 9_000_000) as any)

    // The write reports what it changed, so no count query is needed
    expect(countSpy).not.toHaveBeenCalled()
    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(31)
    countSpy.mockRestore()
  })

  test('an op that evicts another leaves the count unchanged', async () => {
    // At the cap, so the write deletes a row as it adds one — a net-zero change that a
    // blind increment would get wrong.
    const ops = Array.from({ length: MAX_OPS_PER_GROUP }, (_, i) => makeOp(`op-${i}`, 1000 + i))
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: ops as any }
    ])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(MAX_OPS_PER_GROUP)

    await controller.addAccountOp(makeOp('brand-new', 9_000_000) as any)

    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(MAX_OPS_PER_GROUP)
    // ...and the store really is still at the cap, not just the cached number
    expect(await new ActivityIdbStorage(db).countOpsForAccount(ACC)).toBe(MAX_OPS_PER_GROUP)
  })

  // BannerController gates marketing banners on minTxnsTotal/maxTxnsTotal through a
  // SYNCHRONOUS callback (see the AccountData callback in main.ts), so the count has to
  // be cached. Using the in-memory group lengths instead reports the startup window and
  // puts heavy accounts in the wrong targeting bucket.
  // Comfortably more than the startup read returns. The toBeLessThan assertions below fail
  // loudly if the window ever grows past this, so it cannot drift silently.
  const OVER_WINDOW = 35

  // hasAccountOpsSentTo (what awaitLoad uses) expands the full history as a side effect,
  // which would hide the very gap these tests are about. findMessage only awaits the
  // load promise.

  test('reports the full persisted count, not the bounded startup window', async () => {
    const ops = Array.from({ length: OVER_WINDOW }, (_, i) => makeOp(`op-${i}`, 1000 + i) as any)
    await new ActivityIdbStorage(db).putMultiple([{ accountAddr: ACC, chainId: CHAIN_1, ops }])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    // The startup read deliberately holds fewer than this in memory
    expect(controller.getAccountOpsForAccount({ accountAddr: ACC }).length).toBeLessThan(
      OVER_WINDOW
    )
    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(OVER_WINDOW)
  })

  test('the op counts are warmed after the first update, not before it', async () => {
    // finalizeInit() exists so counting (one backend query per account) cannot delay the
    // first paint of the history. Folding it back into init() would reintroduce that.
    const ops = Array.from({ length: OVER_WINDOW }, (_, i) => makeOp(`op-${i}`, 1000 + i) as any)
    await new ActivityIdbStorage(db).putMultiple([{ accountAddr: ACC, chainId: CHAIN_1, ops }])

    const controller = makeController(storage, db)
    const countsAtFirstUpdate: number[] = []
    controller.onUpdate(() => countsAtFirstUpdate.push(controller.getTotalOpsCountForAccount(ACC)))

    await awaitLoadOnly(controller)

    // The first update fires with the count still unwarmed (the in-memory lower bound)
    expect(countsAtFirstUpdate[0]).toBeLessThan(OVER_WINDOW)
    // ...and the warm count is available once load settles
    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(OVER_WINDOW)
  })

  test('an account with no history reports zero', async () => {
    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(0)
  })

  test('the count is exact on the key-value backend too', async () => {
    await storage.set(
      'accountsOps',
      legacyBlob([makeOp('kv-1', 1000), makeOp('kv-2', 2000)]) as any
    )

    const controller = makeController(storage, undefined)
    await awaitLoadOnly(controller)

    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(2)
  })

  test('BUGFIX: the backfill keeps the most recent address for a domain', async () => {
    // The backfill walks stored history in arbitrary order, and within a group newest-first.
    // #recordRecipient used to overwrite sentToHistory.domains unconditionally, so an older op
    // processed after a newer one left the domain pointing at the OLD address.
    //
    // getSentToDomainAddress feeds the "this domain used to resolve elsewhere" warning in
    // TransferController, so a stale entry either cries wolf or silently suppresses a real
    // warning when the domain has since moved to that very address.
    const OLD_ADDR = '0x1111111111111111111111111111111111111111'
    const NEW_ADDR = '0x2222222222222222222222222222222222222222'

    // Stored newest-first, exactly how a group comes back from the backend
    await seedLegacyOps({
      [ACC]: {
        '1': [
          {
            ...makeOpTo('newer', 9000, NEW_ADDR),
            calls: [{ to: NEW_ADDR, value: 1n, data: '0x', recipientDomain: 'alice.eth' }]
          },
          {
            ...makeOpTo('older', 1000, OLD_ADDR),
            calls: [{ to: OLD_ADDR, value: 1n, data: '0x', recipientDomain: 'alice.eth' }]
          }
        ]
      }
    } as any)

    const controller = makeController(storage, undefined)
    await awaitLoadOnly(controller)

    expect(controller.getSentToDomainAddress('alice.eth')).toBe(getAddress(NEW_ADDR))
  })

  test('the mobile count reflects a newly added op with no refresh in between', async () => {
    // On the key-value backend #accountsOps IS the whole history, so the count reads it
    // live and the count refresh is skipped entirely — mobile does no extra work.
    //
    // NOTE: this asserts the observable guarantee, not the guard that provides it. The
    // loadsPartially check in AccountOpsPersistence.getTotalOpsCount is defensive: because the refresh
    // is gated too, the cache is always empty on this backend, so removing that check
    // still leaves the test passing. It earns its place by keeping the property true if
    // the refresh is ever un-gated.
    await storage.set('accountsOps', legacyBlob([makeOp('kv-1', 1000)]) as any)

    const controller = makeController(storage, undefined)
    await awaitLoadOnly(controller)
    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(1)

    await controller.addAccountOp(makeOp('kv-2', 2000) as any)

    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(2)
  })

  test('removing an account drops its cached count', async () => {
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOp('gone', 1000) as any] }
    ])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(1)

    await controller.removeAccountData(ACC)

    // A stale cached count would keep reporting the removed account's transactions
    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(0)
  })
})

describe('ActivityController — the cap is per chain, not per account', () => {
  test('two chains of one account each hold MAX_OPS_PER_GROUP', async () => {
    const fill = (prefix: string, chainId: bigint) =>
      Array.from({ length: MAX_OPS_PER_GROUP }, (_, i) => ({
        ...makeOp(`${prefix}-${i}`, 1000 + i),
        chainId
      }))
    const store = new ActivityIdbStorage(db)
    await store.putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: fill('c1', CHAIN_1) as any },
      { accountAddr: ACC, chainId: 137n, ops: fill('c137', 137n) as any }
    ])

    expect(await store.countOpsForAccount(ACC, CHAIN_1)).toBe(MAX_OPS_PER_GROUP)
    expect(await store.countOpsForAccount(ACC, 137n)).toBe(MAX_OPS_PER_GROUP)
    // The cap bounds a group, so the account holds both groups in full
    expect(await store.countOpsForAccount(ACC)).toBe(MAX_OPS_PER_GROUP * 2)
  })
})

describe('ActivityController — counts with a partly loaded history', () => {
  test('an account with ops on two chains reports the sum', async () => {
    await new ActivityIdbStorage(db).putMultiple([
      {
        accountAddr: ACC,
        chainId: CHAIN_1,
        ops: Array.from({ length: 7 }, (_, i) => makeOp(`c1-${i}`, 1000 + i)) as any
      },
      {
        accountAddr: ACC,
        chainId: 137n,
        ops: Array.from({ length: 5 }, (_, i) => ({
          ...makeOp(`c137-${i}`, 2000 + i),
          chainId: 137n
        })) as any
      }
    ])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(12)
  })

  test('the count is right when the startup read loaded less than is stored', async () => {
    // 30 per chain, but the startup window is 20 — the count must come from the backend,
    // not from what happens to be in memory.
    await new ActivityIdbStorage(db).putMultiple([
      {
        accountAddr: ACC,
        chainId: CHAIN_1,
        ops: Array.from({ length: 30 }, (_, i) => makeOp(`c1-${i}`, 1000 + i)) as any
      },
      {
        accountAddr: ACC,
        chainId: 137n,
        ops: Array.from({ length: 30 }, (_, i) => ({
          ...makeOp(`c137-${i}`, 2000 + i),
          chainId: 137n
        })) as any
      }
    ])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    expect(controller.getTotalOpsCountForAccount(ACC)).toBe(60)
    // ...and it is genuinely more than the cache holds
    expect(controller.getAccountOpsForAccount({ accountAddr: ACC }).length).toBeLessThan(60)
  })
})

describe('ActivityController — internal and external totals', () => {
  const EXT = (id: string, timestamp: number, chainId = CHAIN_1) => ({
    ...makeOp(id, timestamp),
    chainId,
    txnId: `0x${id.padEnd(64, '0')}`
  })

  test('external only — itemsTotal equals the external count', async () => {
    await storage.set('externalAccountOps', {
      [ACC]: { '1': [EXT('ext-a', 1000), EXT('ext-b', 2000)] }
    } as any)

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    await controller.filterAccountsOps('s', { account: ACC })

    const result = controller.accountsOps.s!.result
    expect(result.items).toHaveLength(2)
    expect(result.itemsTotal).toBe(2)
  })

  test('mixed — itemsTotal equals internal plus external', async () => {
    await new ActivityIdbStorage(db).putMultiple([
      {
        accountAddr: ACC,
        chainId: CHAIN_1,
        ops: Array.from({ length: 3 }, (_, i) => makeOp(`int-${i}`, 1000 + i)) as any
      }
    ])
    await storage.set('externalAccountOps', {
      [ACC]: { '1': [EXT('ext-a', 5000), EXT('ext-b', 5001)] }
    } as any)

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    await controller.filterAccountsOps('s', { account: ACC })

    expect(controller.accountsOps.s!.result.itemsTotal).toBe(5)
  })

  test('external ops on a disabled chain are in neither items nor itemsTotal', async () => {
    // 999 is absent from networksStub
    await storage.set('externalAccountOps', {
      [ACC]: { '1': [EXT('ext-enabled', 1000)], '999': [EXT('ext-disabled', 2000, 999n)] }
    } as any)

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    await controller.filterAccountsOps('s', { account: ACC })

    const result = controller.accountsOps.s!.result
    expect(result.items.map((op) => op.id)).toEqual(['ext-enabled'])
    expect(result.itemsTotal).toBe(1)
  })

  test('with an identifiedBy filter itemsTotal is just the matched items', async () => {
    await new ActivityIdbStorage(db).putMultiple([
      {
        accountAddr: ACC,
        chainId: CHAIN_1,
        ops: Array.from({ length: 12 }, (_, i) => makeOp(`int-${i}`, 1000 + i)) as any
      }
    ])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    await controller.filterAccountsOps('s', {
      account: ACC,
      identifiedBy: { type: 'Transaction', identifier: '0xint-3' } as any
    })

    const result = controller.accountsOps.s!.result
    expect(result.items).toHaveLength(1)
    expect(result.itemsTotal).toBe(1)
    expect(result.maxPages).toBe(1)
  })

  test('external ops keyed lowercase are found for a checksummed filters.account', async () => {
    await storage.set('externalAccountOps', {
      [ACC.toLowerCase()]: { '1': [EXT('ext-lower', 1000)] }
    } as any)

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    await controller.filterAccountsOps('s', { account: ACC })

    const result = controller.accountsOps.s!.result
    expect(result.items.map((op) => op.id)).toEqual(['ext-lower'])
    expect(result.itemsTotal).toBe(1)
  })
})

describe('ActivityController — account keys differing only in casing', () => {
  test('signed messages keyed lowercase are found for a checksummed filters.account', async () => {
    await storage.set('signedMessages', {
      [ACC.toLowerCase()]: [{ content: { kind: 'message' }, timestamp: 1000 } as any]
    } as any)

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    await controller.filterSignedMessages('s', { account: ACC })

    expect(controller.signedMessages.s!.result.items).toHaveLength(1)
  })

  test('removing an account clears data stored under a different casing', async () => {
    await new ActivityIdbStorage(db).putMultiple([
      {
        accountAddr: ACC.toLowerCase(),
        chainId: CHAIN_1,
        ops: [{ ...makeOp('stored-lower', 1000), accountAddr: ACC.toLowerCase() }] as any
      }
    ])
    await storage.set('signedMessages', {
      [ACC.toLowerCase()]: [{ content: { kind: 'message' }, timestamp: 1000 } as any]
    } as any)

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)
    // Removal is driven by the checksummed address the accounts list holds
    await controller.removeAccountData(ACC)

    // Nothing left in memory, in key-value, or in IDB
    expect(controller.getAccountOpsForAccount({ accountAddr: ACC })).toHaveLength(0)
    expect(await storage.get('signedMessages', {})).toEqual({})
    expect(await new ActivityIdbStorage(db).countOpsForAccount(ACC.toLowerCase())).toBe(0)
  })

  test('recipients recorded under one casing answer a query in another', async () => {
    await storage.set('sentToHistory', {
      domains: {},
      recipients: { [ACC.toLowerCase()]: { [PROBE_ADDRESS]: 1000 } }
    } as any)

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    expect((await controller.hasAccountOpsSentTo(PROBE_ADDRESS, ACC)).found).toBe(true)
  })
})

describe('ActivityController — empty and edge groups', () => {
  test('removing an account clears its cached count so a re-add re-reads IDB', async () => {
    // A stale cached count would survive the removal and report the old account's total for
    // the re-added one.
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOp('first-life', 1000) as any] }
    ])

    const controller = makeController(storage, db)
    // Expands chain 1 and marks it fully loaded
    await controller.hasAccountOpsSentTo(PROBE_ADDRESS, ACC)

    await controller.removeAccountData(ACC)

    // The account comes back with fresh history in IDB
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOp('second-life', 2000) as any] }
    ])
    await controller.filterAccountsOps('session-1', { account: ACC, chainId: CHAIN_1 })

    const ids = controller.getAccountOpsForAccount({ accountAddr: ACC }).map((op) => op.id)
    expect(ids).toContain('second-life')
  })

  test('a chain the account never used returns an empty page without error', async () => {
    // A chain with no rows reads back empty. Marking the group loaded only on a non-empty
    // result left every never-transacted-on chain unmarked,
    // so it was re-queried on each filterAccountsOps call — which runs on every
    // emitUpdate path.
    await new ActivityIdbStorage(db).putMultiple([
      { accountAddr: ACC, chainId: CHAIN_1, ops: [makeOp('on-chain-1', 1000) as any] }
    ])

    const controller = makeController(storage, db)
    await awaitLoadOnly(controller)

    // Chain 137 is in the networks stub but the account has never used it
    await controller.filterAccountsOps('session-empty', { account: ACC, chainId: 137n })

    const result = controller.accountsOps['session-empty']!.result
    expect(result.items).toHaveLength(0)
    expect(result.itemsTotal).toBe(0)
    expect(result.maxPages).toBe(0)
    expect(controller.emittedErrors).toHaveLength(0)
  })

  // NOTE: there is deliberately no test asserting that persistence happens before
  // syncFilteredAccountsOps(). It must NOT — on the key-value backend putSingleOp
  // rewrites the whole blob, so awaiting it before emitUpdate would block the UI on a
  // full serialization of the history. the persistence-layer merge is what protects the new op,
  // and 'a new op is not dropped by a lazy-load triggered from the same call' plus the
  // merge tests cover that.
})
