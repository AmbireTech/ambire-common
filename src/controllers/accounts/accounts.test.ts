import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { mockInternalKeys, produceMemoryStore } from '../../../test/helpers'
import { suppressConsole } from '../../../test/helpers/console'
import { makeStorageWithSlowFlags } from '../../../test/helpers/featureFlags'
import { makeMainController } from '../../../test/helpers/mainController'
import { ACCOUNT_DATA_REFRESH_AGE, DEFAULT_ACCOUNT_LABEL } from '../../consts/account'
import { networks } from '../../consts/networks'
import {
  Account,
  AccountOnchainState,
  IAccountsController,
  SafeAccountCreation
} from '../../interfaces/account'
import { ErrorRef } from '../../interfaces/eventEmitter'
import { Fetch } from '../../interfaces/fetch'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { IKeystoreController } from '../../interfaces/keystore'
import { INetworksController } from '../../interfaces/network'
import { IProvidersController } from '../../interfaces/provider'
import { UiManager } from '../../interfaces/ui'
import * as accountStateLib from '../../libs/accountState/accountState'
import { FeatureFlagsController } from '../featureFlags/featureFlags'
import { StorageController } from '../storage/storage'
import { AccountsController } from './accounts'

const accounts = [
  {
    addr: '0xAa0e9a1E2D2CcF2B867fda047bb5394BEF1883E0',
    associatedKeys: ['0xAa0e9a1E2D2CcF2B867fda047bb5394BEF1883E0'],
    initialPrivileges: [],
    creation: null,
    preferences: {
      label: DEFAULT_ACCOUNT_LABEL,
      pfp: '0xAa0e9a1E2D2CcF2B867fda047bb5394BEF1883E0'
    }
  },
  {
    addr: '0x71c3D24a627f0416db45107353d8d0A5ae0401ae',
    associatedKeys: ['0x71c3D24a627f0416db45107353d8d0A5ae0401ae'],
    initialPrivileges: [],
    creation: null,
    preferences: {
      label: DEFAULT_ACCOUNT_LABEL,
      pfp: '0x71c3D24a627f0416db45107353d8d0A5ae0401ae'
    }
  }
]

describe('AccountsController', () => {
  let accountsCtrl: IAccountsController

  test('should init AccountsController', async () => {
    const mockKeys = mockInternalKeys(accounts)
    const { mainCtrl } = await makeMainController(
      async (storageCtrl) => {
        await storageCtrl.set('accounts', accounts)
        await storageCtrl.set('selectedAccount', accounts[0]!.addr)
        await storageCtrl.set('keystoreKeys', mockKeys)
      },
      { skipAccountStateLoad: false }
    )

    accountsCtrl = mainCtrl.accounts

    expect(accountsCtrl).toBeDefined()

    expect(accountsCtrl.areAccountStatesLoading).toBe(false)
  })
  test('update account preferences', async () => {
    await accountsCtrl.updateAccountPreferences([
      {
        addr: '0xAa0e9a1E2D2CcF2B867fda047bb5394BEF1883E0',
        preferences: {
          label: 'new-label',
          pfp: 'predefined-image'
        }
      }
    ])

    const acc = accountsCtrl.accounts.find(
      (a) => a.addr === '0xAa0e9a1E2D2CcF2B867fda047bb5394BEF1883E0'
    )
    expect(acc?.preferences.label).toEqual('new-label')
    expect(acc?.preferences.pfp).toEqual('predefined-image')
  })
  test('removeAccountData', async () => {
    await accountsCtrl.updateAccountState(accounts[0]!.addr)
    expect(accountsCtrl.accounts.length).toBeGreaterThan(0)
    expect(Object.keys(accountsCtrl.accountStates).length).toBeGreaterThan(0)
    expect(accountsCtrl.areAccountStatesLoading).toBe(false)

    accountsCtrl.removeAccountData('0xAa0e9a1E2D2CcF2B867fda047bb5394BEF1883E0')

    accountsCtrl.removeAccountData('0x71c3D24a627f0416db45107353d8d0A5ae0401ae')

    expect(accountsCtrl.accounts.length).toEqual(0)
    expect(Object.keys(accountsCtrl.accountStates).length).toEqual(0)
  })
})

type AccountStateFetch = {
  chainId: bigint
  addrs: string[]
  accounts: Account[]
  blockTag: string | number | undefined
  resolve: (states: AccountOnchainState[]) => void
  reject: (error: Error) => void
}

const ETHEREUM = networks.find(({ chainId }) => chainId === 1n)!
const BASE = networks.find(({ chainId }) => chainId === 8453n)!
const [ADDR_A, ADDR_B] = [accounts[0]!.addr, accounts[1]!.addr]

const flushPromises = () => new Promise((resolve) => setImmediate(resolve))

const makeAccountState = (accountAddr: string, currentBlock: bigint): AccountOnchainState => ({
  accountAddr,
  isDeployed: false,
  eoaNonce: currentBlock,
  nonce: currentBlock,
  erc4337Nonce: 0n,
  associatedKeys: [],
  importedAccountKeys: [],
  balance: 0n,
  isEOA: true,
  isErc4337Enabled: false,
  isErc4337Nonce: false,
  isV2: false,
  currentBlock,
  isSmarterEoa: false,
  delegatedContract: null,
  delegatedContractName: null,
  threshold: 1,
  safeVersion: null,
  updatedAt: Date.now()
})

/** Tracks a promise, so a test can tell if it settled without awaiting it. */
const track = (promise: Promise<unknown>) => {
  const tracked = { isSettled: false, promise }
  // eslint-disable-next-line @typescript-eslint/no-floating-promises
  promise.finally(() => {
    tracked.isSettled = true
  })
  return tracked
}

/**
 * Builds an AccountsController with stubbed dependencies and no RPC access.
 * `fetches` lists every `getAccountState` call, which the test settles by hand.
 */
const makeAccountsController = async ({
  sendUiMessage,
  featureFlags = {
    initialLoadPromise: Promise.resolve(),
    // Disabled smart accounts stop the identity intervals, so no Relayer calls run
    isFeatureEnabled: () => false
  } as unknown as IFeatureFlagsController,
  awaitInitialLoad = true,
  fetch = jest.fn<any>()
}: {
  sendUiMessage?: UiManager['message']['sendUiMessage']
  featureFlags?: IFeatureFlagsController
  /** Answers the Relayer calls */
  fetch?: Fetch
  /** Set to `false` to check the controller while it is still loading */
  awaitInitialLoad?: boolean
} = {}) => {
  const fetches: AccountStateFetch[] = []
  jest
    .spyOn(accountStateLib, 'getAccountState')
    .mockImplementation((_provider, network, accountsToFetch, _keys, blockTag) => {
      return new Promise((resolve, reject) => {
        fetches.push({
          chainId: network.chainId,
          addrs: accountsToFetch.map(({ addr }) => addr),
          accounts: accountsToFetch,
          blockTag,
          resolve,
          reject
        })
      })
    })

  const storage = new StorageController(produceMemoryStore())
  await storage.set('accounts', accounts)
  const updateProviderIsWorking = jest.fn()
  const accountsCtrl = new AccountsController(
    storage,
    {
      initialLoadPromise: Promise.resolve(),
      providers: { [ETHEREUM.chainId.toString()]: {}, [BASE.chainId.toString()]: {} }
    } as unknown as IProvidersController,
    {
      initialLoadPromise: Promise.resolve(),
      networks: [ETHEREUM, BASE]
    } as unknown as INetworksController,
    { keys: [], getAccountKeys: () => [] } as unknown as IKeystoreController,
    () => {},
    updateProviderIsWorking,
    () => {},
    'https://relayer.test',
    fetch,
    undefined,
    featureFlags,
    sendUiMessage
  )
  if (awaitInitialLoad) {
    await accountsCtrl.initialLoadPromise
    await accountsCtrl.accountStateInitialLoadPromise
  }
  const errors: string[] = []
  accountsCtrl.onError((error) => errors.push(error.message))

  return { accountsCtrl, storage, fetches, errors, updateProviderIsWorking }
}

describe('AccountsController account state fetching', () => {
  let ctrl: Awaited<ReturnType<typeof makeAccountsController>>

  beforeEach(async () => {
    ctrl = await makeAccountsController()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('a call for another account on the same chain does not wait for the running fetch', async () => {
    const { accountsCtrl, fetches } = ctrl
    const updateA = track(accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId]))
    await flushPromises()
    const updateB = accountsCtrl.updateAccountState(ADDR_B, 'latest', [BASE.chainId])
    await flushPromises()

    expect(fetches.map(({ addrs }) => addrs)).toEqual([[ADDR_A], [ADDR_B]])
    fetches[1]!.resolve([makeAccountState(ADDR_B, 10n)])
    await updateB

    expect(updateA.isSettled).toBe(false)
    expect(accountsCtrl.accountStates[ADDR_B]?.[BASE.chainId.toString()]?.currentBlock).toBe(10n)
  })

  test('a pending call on Ethereum is not covered by a running latest fetch', async () => {
    const { accountsCtrl, fetches } = ctrl
    const updateLatest = accountsCtrl.updateAccountState(ADDR_A, 'latest', [ETHEREUM.chainId])
    await flushPromises()
    const updatePending = accountsCtrl.updateAccountState(ADDR_A, 'pending', [ETHEREUM.chainId])
    await flushPromises()
    fetches[0]!.resolve([makeAccountState(ADDR_A, 10n)])
    await updateLatest
    await flushPromises()

    expect(fetches.map(({ blockTag }) => blockTag)).toEqual(['latest', 'pending'])
    fetches[1]!.resolve([makeAccountState(ADDR_A, 11n)])
    await updatePending
    expect(accountsCtrl.accountStates[ADDR_A]?.[ETHEREUM.chainId.toString()]?.currentBlock).toBe(
      11n
    )
  })

  test('a pending call on a chain without pending support uses the running latest fetch', async () => {
    const { accountsCtrl, fetches } = ctrl
    const updateLatest = accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId])
    await flushPromises()
    const updatePending = accountsCtrl.updateAccountState(ADDR_A, 'pending', [BASE.chainId])
    await flushPromises()
    fetches[0]!.resolve([makeAccountState(ADDR_A, 10n)])
    await Promise.all([updateLatest, updatePending])

    expect(fetches).toHaveLength(1)
  })

  test('calls without force use the running fetch', async () => {
    const { accountsCtrl, fetches } = ctrl
    const running = accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId])
    await flushPromises()
    const calls = Array.from({ length: 5 }, () =>
      accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId])
    )
    await flushPromises()
    fetches[0]!.resolve([makeAccountState(ADDR_A, 10n)])
    await Promise.all([running, ...calls])

    expect(fetches).toHaveLength(1)
  })

  test('forced calls wait for one fetch that starts after them', async () => {
    const { accountsCtrl, fetches } = ctrl
    const running = accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId])
    await flushPromises()
    const forcedCalls = Array.from({ length: 5 }, () =>
      track(accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId], { force: true }))
    )
    await flushPromises()
    fetches[0]!.resolve([makeAccountState(ADDR_A, 10n)])
    await running
    await flushPromises()

    expect(fetches).toHaveLength(2)
    expect(forcedCalls.filter(({ isSettled }) => isSettled)).toHaveLength(0)
    fetches[1]!.resolve([makeAccountState(ADDR_A, 11n)])
    await Promise.all(forcedCalls.map(({ promise }) => promise))

    expect(fetches).toHaveLength(2)
    expect(accountsCtrl.accountStates[ADDR_A]?.[BASE.chainId.toString()]?.currentBlock).toBe(11n)
  })

  test('a forced call still fetches when the running fetch fails', async () => {
    const { restore } = suppressConsole()
    const { accountsCtrl, fetches, errors } = ctrl
    const running = accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId])
    await flushPromises()
    const forced = accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId], {
      force: true
    })
    await flushPromises()
    fetches[0]!.reject(new Error('RPC is down'))
    await running
    await flushPromises()

    expect(errors).toEqual([`Failed to update account state for ${BASE.name}`])
    expect(fetches).toHaveLength(2)
    fetches[1]!.resolve([makeAccountState(ADDR_A, 11n)])
    await forced
    expect(accountsCtrl.accountStates[ADDR_A]?.[BASE.chainId.toString()]?.currentBlock).toBe(11n)
    restore()
  })

  test('a failed forced fetch resolves every forced call it covers without another fetch', async () => {
    const { restore } = suppressConsole()
    const { accountsCtrl, fetches, updateProviderIsWorking } = ctrl
    const running = accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId])
    await flushPromises()
    const forcedCalls = Array.from({ length: 3 }, () =>
      accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId], { force: true })
    )
    await flushPromises()
    fetches[0]!.resolve([makeAccountState(ADDR_A, 10n)])
    await running
    await flushPromises()
    fetches[1]!.reject(new Error('RPC is down'))
    await Promise.all(forcedCalls)

    expect(fetches).toHaveLength(2)
    expect(updateProviderIsWorking).toHaveBeenLastCalledWith(BASE.chainId, false)
    expect(accountsCtrl.accountStates[ADDR_A]?.[BASE.chainId.toString()]?.currentBlock).toBe(10n)
    restore()
  })

  test('a pending result from an older block does not replace the stored state', async () => {
    const { accountsCtrl, fetches } = ctrl
    const updateLatest = accountsCtrl.updateAccountState(ADDR_A, 'latest', [ETHEREUM.chainId])
    await flushPromises()
    fetches[0]!.resolve([makeAccountState(ADDR_A, 100n)])
    await updateLatest
    const updatePending = accountsCtrl.updateAccountState(ADDR_A, 'pending', [ETHEREUM.chainId])
    await flushPromises()
    fetches[1]!.resolve([makeAccountState(ADDR_A, 99n)])
    await updatePending

    expect(accountsCtrl.accountStates[ADDR_A]?.[ETHEREUM.chainId.toString()]?.currentBlock).toBe(
      100n
    )
  })

  test('a pending result from the same block replaces the stored state', async () => {
    const { accountsCtrl, fetches } = ctrl
    const updateFirst = accountsCtrl.updateAccountState(ADDR_A, 'pending', [ETHEREUM.chainId])
    await flushPromises()
    fetches[0]!.resolve([makeAccountState(ADDR_A, 100n)])
    await updateFirst
    const updateSecond = accountsCtrl.updateAccountState(ADDR_A, 'pending', [ETHEREUM.chainId])
    await flushPromises()
    fetches[1]!.resolve([{ ...makeAccountState(ADDR_A, 100n), nonce: 101n }])
    await updateSecond

    expect(accountsCtrl.accountStates[ADDR_A]?.[ETHEREUM.chainId.toString()]?.nonce).toBe(101n)
  })

  test('a removed account is not written back by a running fetch', async () => {
    const { accountsCtrl, fetches } = ctrl
    const update = accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId])
    await flushPromises()
    accountsCtrl.removeAccountData(ADDR_A)
    fetches[0]!.resolve([makeAccountState(ADDR_A, 10n)])
    await update

    expect(accountsCtrl.accountStates[ADDR_A]).toBeUndefined()
  })

  test('a queued fetch uses the Safe data saved while it waited', async () => {
    const { accountsCtrl, fetches } = ctrl
    const safeCreation: SafeAccountCreation = {
      factoryAddr: '0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67',
      singleton: '0x29fcB43b46531BcA003ddC8FCB67FFE91900C762',
      saltNonce: '0x01',
      setupData: '0x'
    }
    const running = accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId])
    await flushPromises()
    const forced = accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId], {
      force: true
    })
    await flushPromises()
    await accountsCtrl.updateSafeCreation(ADDR_A, safeCreation)
    fetches[0]!.resolve([makeAccountState(ADDR_A, 10n)])
    await running
    await flushPromises()

    expect(fetches[1]?.accounts[0]?.safeCreation).toEqual(safeCreation)
    fetches[1]!.resolve([makeAccountState(ADDR_A, 11n)])
    await forced
  })

  test('fetches the states of an account again once it gets new keys', async () => {
    const { accountsCtrl, fetches } = ctrl
    const accountA = accountsCtrl.accounts.find(({ addr }) => addr === ADDR_A)!
    const newKey = '0x7777777777777777777777777777777777777777'
    const fetchesBefore = fetches.length

    await accountsCtrl.addAccounts([
      { ...accountA, associatedKeys: [...accountA.associatedKeys, newKey] }
    ])
    await flushPromises()

    const newFetches = fetches.slice(fetchesBefore)
    expect(newFetches.map(({ chainId }) => chainId).sort()).toEqual(
      [ETHEREUM.chainId, BASE.chainId].sort()
    )
    newFetches.forEach(({ accounts: fetchedAccounts }) =>
      expect(fetchedAccounts[0]?.associatedKeys).toContain(newKey)
    )
  })

  test('fetches the states of an account again once the Relayer gives it other keys', async () => {
    jest.restoreAllMocks()
    let areSmartAccountsEnabled = false
    const relayerKey = '0x7777777777777777777777777777777777777777'
    const relayerFetch = jest.fn<any>(async (url: string) => ({
      status: url.endsWith(ADDR_A) ? 200 : 404,
      text: async () =>
        JSON.stringify(url.endsWith(ADDR_A) ? { associatedKeys: { [relayerKey]: '0x01' } } : {})
    }))
    const { accountsCtrl, fetches } = await makeAccountsController({
      fetch: relayerFetch,
      // Enabled only once loaded, so the identity is fetched only when the test asks for it
      featureFlags: {
        initialLoadPromise: Promise.resolve(),
        isFeatureEnabled: () => areSmartAccountsEnabled
      } as unknown as IFeatureFlagsController
    })
    const fetchesBefore = fetches.length

    areSmartAccountsEnabled = true
    await accountsCtrl.setViewOnlyAccountIdentitiesIfNeeded()
    await flushPromises()

    expect(accountsCtrl.accounts.find(({ addr }) => addr === ADDR_A)?.associatedKeys).toEqual([
      relayerKey
    ])
    const newFetches = fetches.slice(fetchesBefore)
    expect(newFetches.map(({ chainId }) => chainId).sort()).toEqual(
      [ETHEREUM.chainId, BASE.chainId].sort()
    )
    newFetches.forEach(({ accounts: fetchedAccounts }) =>
      expect(fetchedAccounts.map(({ addr }) => addr)).toEqual([ADDR_A])
    )
  })

  test('does not fetch the states of an account added again with the same keys', async () => {
    const { accountsCtrl, fetches } = ctrl
    const accountA = accountsCtrl.accounts.find(({ addr }) => addr === ADDR_A)!
    const fetchesBefore = fetches.length

    await accountsCtrl.addAccounts([accountA])
    await flushPromises()

    expect(fetches.length).toBe(fetchesBefore)
  })

  test('the last update after the jobs end reports that nothing is loading', async () => {
    const { accountsCtrl, fetches } = ctrl
    const loadingStates: boolean[] = []
    accountsCtrl.onUpdate(() => loadingStates.push(accountsCtrl.areAccountStatesLoading))
    const update = accountsCtrl.updateAccountState(ADDR_A, 'latest', [BASE.chainId])
    await flushPromises()

    expect(loadingStates).toEqual([true])
    fetches[0]!.resolve([makeAccountState(ADDR_A, 10n)])
    await update
    expect(loadingStates.at(-1)).toBe(false)
  })

  describe('updateAccountState with maxDataAgeMs', () => {
    const setStateAge = (chainId: bigint, age: number) => {
      const { accountsCtrl } = ctrl
      accountsCtrl.accountStates[ADDR_A] = {
        ...accountsCtrl.accountStates[ADDR_A],
        [chainId.toString()]: { ...makeAccountState(ADDR_A, 10n), updatedAt: Date.now() - age }
      }
    }

    test('fetches only the networks whose state is missing or outdated', async () => {
      const { accountsCtrl, fetches } = ctrl
      accountsCtrl.accountStates[ADDR_A] = {}
      setStateAge(ETHEREUM.chainId, ACCOUNT_DATA_REFRESH_AGE - 1000)

      const update = accountsCtrl.updateAccountState(ADDR_A, 'latest', [], {
        maxDataAgeMs: ACCOUNT_DATA_REFRESH_AGE
      })
      await flushPromises()
      expect(fetches.map(({ chainId }) => chainId)).toEqual([BASE.chainId])
      fetches[0]!.resolve([makeAccountState(ADDR_A, 11n)])
      await update

      setStateAge(ETHEREUM.chainId, ACCOUNT_DATA_REFRESH_AGE + 1000)
      const secondUpdate = accountsCtrl.updateAccountState(ADDR_A, 'latest', [], {
        maxDataAgeMs: ACCOUNT_DATA_REFRESH_AGE
      })
      await flushPromises()
      expect(fetches.slice(1).map(({ chainId }) => chainId)).toEqual([ETHEREUM.chainId])
      fetches[1]!.resolve([makeAccountState(ADDR_A, 11n)])
      await secondUpdate
    })

    test('fetches nothing when every requested state is fresh', async () => {
      const { accountsCtrl, fetches } = ctrl
      setStateAge(ETHEREUM.chainId, 0)
      setStateAge(BASE.chainId, ACCOUNT_DATA_REFRESH_AGE + 1000)

      // An empty list of networks would fetch every network, so the outdated Base must stay out
      await accountsCtrl.updateAccountState(ADDR_A, 'latest', [ETHEREUM.chainId], {
        maxDataAgeMs: ACCOUNT_DATA_REFRESH_AGE
      })
      expect(fetches).toHaveLength(0)
    })
  })

  describe('getOrFetchAccountOnChainState with maxDataAgeMs', () => {
    const setSavedState = (age: number) => {
      ctrl.accountsCtrl.accountStates[ADDR_A] = {
        [BASE.chainId.toString()]: { ...makeAccountState(ADDR_A, 10n), updatedAt: Date.now() - age }
      }
    }

    test('refetches and returns a saved state that is older than maxDataAgeMs', async () => {
      const { accountsCtrl, fetches } = ctrl
      setSavedState(ACCOUNT_DATA_REFRESH_AGE + 1000)

      const read = accountsCtrl.getOrFetchAccountOnChainState(ADDR_A, BASE.chainId, {
        maxDataAgeMs: ACCOUNT_DATA_REFRESH_AGE
      })
      await flushPromises()
      expect(fetches.map(({ chainId }) => chainId)).toEqual([BASE.chainId])
      fetches[0]!.resolve([makeAccountState(ADDR_A, 11n)])

      expect((await read)?.currentBlock).toBe(11n)
    })

    test('returns the saved state when the fetch is slower than fallbackAfterMs', async () => {
      const { accountsCtrl, fetches } = ctrl
      setSavedState(ACCOUNT_DATA_REFRESH_AGE + 1000)

      const read = accountsCtrl.getOrFetchAccountOnChainState(ADDR_A, BASE.chainId, {
        maxDataAgeMs: ACCOUNT_DATA_REFRESH_AGE,
        fallbackAfterMs: 10
      })
      expect((await read)?.currentBlock).toBe(10n)
      expect(fetches).toHaveLength(1)

      // The slow fetch keeps going, and a later read joins it instead of starting another
      const nextRead = accountsCtrl.getOrFetchAccountOnChainState(ADDR_A, BASE.chainId, {
        maxDataAgeMs: ACCOUNT_DATA_REFRESH_AGE
      })
      fetches[0]!.resolve([makeAccountState(ADDR_A, 11n)])
      expect((await nextRead)?.currentBlock).toBe(11n)
      expect(fetches).toHaveLength(1)
    })
  })

  describe('getLatestAccountNonce', () => {
    test('reads the nonce on the latest block, not from the saved states', async () => {
      const { accountsCtrl, fetches } = ctrl
      // A pending state counts txns that are not mined, so it must not answer for the latest one
      const updatePending = accountsCtrl.updateAccountState(ADDR_A, 'pending', [ETHEREUM.chainId])
      await flushPromises()
      fetches[0]!.resolve([makeAccountState(ADDR_A, 11n)])
      await updatePending

      const nonce = accountsCtrl.getLatestAccountNonce(ADDR_A, ETHEREUM.chainId)
      await flushPromises()
      expect(fetches[1]?.blockTag).toBe('latest')
      fetches[1]!.resolve([makeAccountState(ADDR_A, 10n)])

      expect(await nonce).toBe(10n)
      // Only a state fetch of its own saves a state
      expect(accountsCtrl.accountStates[ADDR_A]?.[ETHEREUM.chainId.toString()]?.nonce).toBe(11n)
    })

    test('is null, with a silent error, when the RPC fails', async () => {
      const { accountsCtrl, fetches, errors } = ctrl
      const nonce = accountsCtrl.getLatestAccountNonce(ADDR_A, BASE.chainId)
      await flushPromises()
      fetches[0]!.reject(new Error('RPC is down'))

      expect(await nonce).toBeNull()
      expect(errors).toEqual([`Failed to read the account nonce on ${BASE.name}.`])
    })

    test('is null for an account that is not in the wallet or a network that is not enabled', async () => {
      const { accountsCtrl, fetches } = ctrl

      expect(await accountsCtrl.getLatestAccountNonce(ADDR_A, 12345n)).toBeNull()
      expect(
        await accountsCtrl.getLatestAccountNonce(
          '0x0000000000000000000000000000000000000001',
          BASE.chainId
        )
      ).toBeNull()
      expect(fetches).toHaveLength(0)
    })
  })
})

describe('AccountsController updateAccountPreferences replies', () => {
  const ADDR = accounts[0]!.addr
  const preferences = { label: 'Savings', pfp: ADDR }

  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('replies with success once the preferences are saved', async () => {
    const sendUiMessage = jest.fn()
    const { accountsCtrl, storage } = await makeAccountsController({ sendUiMessage })

    await accountsCtrl.updateAccountPreferences([{ addr: ADDR, preferences }], 'request-1')

    const savedAccounts: Account[] = await storage.get('accounts', [])
    expect(savedAccounts.find((a) => a.addr === ADDR)?.preferences.label).toBe('Savings')
    expect(sendUiMessage).toHaveBeenCalledTimes(1)
    expect(sendUiMessage).toHaveBeenCalledWith({ requestId: 'request-1', ok: true })
  })

  test('does not reply when called without a request id', async () => {
    const sendUiMessage = jest.fn()
    const { accountsCtrl } = await makeAccountsController({ sendUiMessage })

    await accountsCtrl.updateAccountPreferences([{ addr: ADDR, preferences }])

    expect(accountsCtrl.accounts.find((a) => a.addr === ADDR)?.preferences.label).toBe('Savings')
    expect(sendUiMessage).not.toHaveBeenCalled()
  })

  const getLabel = (ctrl: { accounts: Account[] }) =>
    ctrl.accounts.find((a) => a.addr === ADDR)?.preferences.label

  test('replies with the error and emits it silently when saving fails', async () => {
    const { restore } = suppressConsole()
    const sendUiMessage = jest.fn()
    const { accountsCtrl, storage } = await makeAccountsController({ sendUiMessage })
    const emittedErrors: ErrorRef[] = []
    accountsCtrl.onError((error) => emittedErrors.push(error))
    jest.spyOn(storage, 'set').mockRejectedValueOnce(new Error('Storage is full'))

    await expect(
      accountsCtrl.updateAccountPreferences([{ addr: ADDR, preferences }], 'request-2')
    ).resolves.toBeUndefined()

    expect(sendUiMessage).toHaveBeenCalledTimes(1)
    expect(sendUiMessage).toHaveBeenCalledWith({
      requestId: 'request-2',
      ok: false,
      error: 'Storage is full'
    })
    // Silent, as the UI that asked tells the user itself
    expect(emittedErrors).toHaveLength(1)
    expect(emittedErrors[0]!.level).toBe('silent')
    expect(emittedErrors[0]!.error.message).toBe('Storage is full')
    restore()
  })

  test('restores the previous preferences when saving fails', async () => {
    const { restore } = suppressConsole()
    const { accountsCtrl, storage } = await makeAccountsController({ sendUiMessage: jest.fn() })
    const otherAddr = accounts[1]!.addr
    jest.spyOn(storage, 'set').mockRejectedValueOnce(new Error('Storage is full'))

    await accountsCtrl.updateAccountPreferences([{ addr: ADDR, preferences }], 'request-5')

    expect(getLabel(accountsCtrl)).toBe(DEFAULT_ACCOUNT_LABEL)
    // Accounts that weren't part of the update are left as they are
    expect(accountsCtrl.accounts.find((a) => a.addr === otherAddr)?.preferences.label).toBe(
      DEFAULT_ACCOUNT_LABEL
    )
    restore()
  })

  test('shows the error when saving fails and there is no request to reply to', async () => {
    const { restore } = suppressConsole()
    const sendUiMessage = jest.fn()
    const { accountsCtrl, storage } = await makeAccountsController({ sendUiMessage })
    const emittedErrors: ErrorRef[] = []
    accountsCtrl.onError((error) => emittedErrors.push(error))
    jest.spyOn(storage, 'set').mockRejectedValueOnce(new Error('Storage is full'))

    await expect(
      accountsCtrl.updateAccountPreferences([{ addr: ADDR, preferences }])
    ).resolves.toBeUndefined()

    expect(sendUiMessage).not.toHaveBeenCalled()
    expect(getLabel(accountsCtrl)).toBe(DEFAULT_ACCOUNT_LABEL)
    expect(emittedErrors).toHaveLength(1)
    expect(emittedErrors[0]!.level).toBe('major')
    restore()
  })

  test('shows the error when saving fails and there is no way to reply', async () => {
    const { restore } = suppressConsole()
    const { accountsCtrl, storage } = await makeAccountsController()
    const emittedErrors: ErrorRef[] = []
    accountsCtrl.onError((error) => emittedErrors.push(error))
    jest.spyOn(storage, 'set').mockRejectedValueOnce(new Error('Storage is full'))

    await expect(
      accountsCtrl.updateAccountPreferences([{ addr: ADDR, preferences }], 'request-4')
    ).resolves.toBeUndefined()

    expect(getLabel(accountsCtrl)).toBe(DEFAULT_ACCOUNT_LABEL)
    expect(emittedErrors).toHaveLength(1)
    expect(emittedErrors[0]!.level).toBe('major')
    restore()
  })

  test('saves without replying when no way to reply was given', async () => {
    const { accountsCtrl } = await makeAccountsController()

    await expect(
      accountsCtrl.updateAccountPreferences([{ addr: ADDR, preferences }], 'request-3')
    ).resolves.toBeUndefined()
    expect(accountsCtrl.accounts.find((a) => a.addr === ADDR)?.preferences.label).toBe('Savings')
  })
})

describe('AccountsController feature flags', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  // The routes of the app wait for the accounts to load. This wait is what keeps the app from
  // starting with the default flags, so it must not be removed.
  test('does not finish loading until the saved feature flags load', async () => {
    const { storage, releaseRead } = makeStorageWithSlowFlags({ ambireSmartAccounts: false })
    const featureFlags = new FeatureFlagsController(storage)
    const { accountsCtrl } = await makeAccountsController({ featureFlags, awaitInitialLoad: false })
    const load = track(accountsCtrl.initialLoadPromise!)
    await flushPromises()

    expect(load.isSettled).toBe(false)
    expect(accountsCtrl.accounts).toEqual([])

    releaseRead()
    await load.promise

    expect(accountsCtrl.accounts.map(({ addr }) => addr)).toEqual([ADDR_A, ADDR_B])
    expect(featureFlags.isFeatureEnabled('ambireSmartAccounts')).toBe(false)
  })
})
