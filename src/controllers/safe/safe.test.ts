import { getAddress, Interface, keccak256, toUtf8Bytes, Wallet } from 'ethers'

import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'

import { suppressConsole } from '../../../test/helpers/console'
import {
  NOT_A_SAFE_ACCOUNT_MESSAGE,
  SAFE_API_TIMEOUT_MS,
  SAFE_INFO_FETCH_FAILED_MESSAGE
} from '../../consts/safe'
import { Hex } from '../../interfaces/hex'
import { SafeAccountByOwner } from '../../interfaces/safe'
import {
  addMessage,
  addMessageSignature,
  fetchAllPending,
  fetchExecutedTransactions,
  findDeployData,
  getApiKit,
  getMessage,
  getNewSafeCreation,
  getSafeAccountByOwner,
  getSafeApprovedHashSignature,
  isSafeContract,
  isSafeMessageHashValid,
  isSafeTxHashValid
} from '../../libs/safe/safe'
import { SafeController } from './safe'

jest.mock('../../libs/safe/safe', () => ({
  ...jest.requireActual<typeof import('../../libs/safe/safe')>('../../libs/safe/safe'),
  addMessage: jest.fn(),
  addMessageSignature: jest.fn(),
  fetchAllPending: jest.fn(),
  fetchExecutedTransactions: jest.fn(),
  findDeployData: jest.fn(),
  getApiKit: jest.fn(),
  getMessage: jest.fn(),
  getSafeAccountByOwner: jest.fn(),
  isSafeContract: jest.fn(),
  // the txns and messages in these tests are not real ones, the hash checks have their own tests
  isSafeTxHashValid: jest.fn(() => true),
  isSafeMessageHashValid: jest.fn(() => true)
}))

// The pause between requests to the Safe API is not what is tested
jest.mock('../../utils/wait', () => jest.fn(async () => {}))

const OWNER = '0xD8293ad21678c6F09Da139b4B62D38e514a03B78'
const OTHER_OWNER = '0x94b0080a00579c1307b0ef2c499ad98a8ce58e58'
const CREATION_OWNER: Hex = '0x1111111111111111111111111111111111111111'
const SAFE_A = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const SAFE_B = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const SAFE_C = '0x4200000000000000000000000000000000000006'
const SAFE_D = '0x0000000000000000000000000000000000000001'
const SAFE_E = '0x0000000000000000000000000000000000000002'
const SAFE_F = '0x0000000000000000000000000000000000000003'

// Opted in to the Safe API, unless a test opts out
let isSafeApiEnabled = true
const featureFlags = {
  isFeatureEnabled: () => isSafeApiEnabled,
  onUpdate: () => () => {}
} as any

const createApi = ({ safes = [] }: { safes?: string[] }) => ({
  getSafesByOwner: jest.fn(async () => ({ safes }))
})

const createController = (chainIds: bigint[], providers = {}) =>
  new SafeController({
    accounts: {
      accounts: [],
      accountStates: {},
      initialLoadPromise: Promise.resolve()
    } as any,
    networks: {
      initialLoadPromise: Promise.resolve(),
      networks: chainIds.map((chainId) => ({ chainId, name: `Network ${chainId.toString()}` }))
    } as any,
    providers: { providers } as any,
    storage: { get: jest.fn(async (_key: string, fallback: unknown) => fallback) } as any,
    keystore: { getAccountKeys: () => [] } as any,
    featureFlags
  })

const getOwnerSearch = (controller: SafeController, owner = OWNER) =>
  controller.safeOwnerSearches[getAddress(owner) as Hex]

describe('SafeController findSafe', () => {
  beforeEach(() => {
    jest.mocked(findDeployData).mockReset()
    jest.mocked(getApiKit).mockReset()
    jest.mocked(isSafeContract).mockReset()
  })

  const mockSafeApiFailure = () => {
    jest.mocked(getApiKit).mockReturnValue({
      getSafeInfo: jest.fn(async () => {
        throw new Error('Not Found')
      })
    } as any)
    jest.mocked(findDeployData).mockResolvedValue(new Error('Not Found'))
  }

  it('tells the user the address is not a Safe when the contract on chain is not one', async () => {
    const provider = { getCode: jest.fn(async () => '0x1234') }
    mockSafeApiFailure()
    jest.mocked(isSafeContract).mockResolvedValue(false)
    const controller = createController([1n], { '1': provider })

    await controller.findSafe(SAFE_A)

    expect(isSafeContract).toHaveBeenCalledWith(SAFE_A, provider)
    expect(controller.safeInfo).toBeUndefined()
    expect(controller.importError).toEqual({ address: SAFE_A, message: NOT_A_SAFE_ACCOUNT_MESSAGE })
  })

  it('asks the user to try again when the Safe API fails for a real Safe', async () => {
    const provider = { getCode: jest.fn(async () => '0x1234') }
    mockSafeApiFailure()
    jest.mocked(isSafeContract).mockResolvedValue(true)
    const controller = createController([1n], { '1': provider })

    await controller.findSafe(SAFE_A)

    expect(controller.safeInfo).toBeUndefined()
    expect(controller.importError).toEqual({
      address: SAFE_A,
      message: SAFE_INFO_FETCH_FAILED_MESSAGE
    })
  })

  it('asks the user to try again when it cannot check whether the contract is a Safe', async () => {
    const provider = { getCode: jest.fn(async () => '0x1234') }
    mockSafeApiFailure()
    jest.mocked(isSafeContract).mockRejectedValue(new Error('fetch failed'))
    const controller = createController([1n], { '1': provider })

    await controller.findSafe(SAFE_A)

    // a failed check must not be reported as "not a Safe" - the address may still be one
    expect(controller.importError).toEqual({
      address: SAFE_A,
      message: SAFE_INFO_FETCH_FAILED_MESSAGE
    })
  })

  it('does not check the contract on chain when the Safe API knows the Safe', async () => {
    const provider = { getCode: jest.fn(async () => '0x1234') }
    jest.mocked(getApiKit).mockReturnValue({
      getSafeInfo: jest.fn(async () => ({ address: SAFE_A, owners: [OWNER], version: '1.4.1' }))
    } as any)
    jest.mocked(findDeployData).mockResolvedValue({
      factoryAddr: '0x',
      singleton: '0x',
      setupData: '0x',
      saltNonce: '0x'
    })
    const controller = createController([1n], { '1': provider })

    await controller.findSafe(SAFE_A)

    expect(isSafeContract).not.toHaveBeenCalled()
    expect(controller.importError).toBeUndefined()
    // The setup data can't be read here, so the owners it has now stand in
    expect(controller.safeInfo?.owners).toEqual([OWNER])
  })

  it('saves the owners the Safe was created with, which can differ from the ones it has now', async () => {
    const provider = { getCode: jest.fn(async () => '0x1234') }
    jest.mocked(getApiKit).mockReturnValue({
      getSafeInfo: jest.fn(async () => ({ address: SAFE_A, owners: [OWNER], version: '1.4.1' }))
    } as any)
    jest.mocked(findDeployData).mockResolvedValue(getNewSafeCreation([CREATION_OWNER], 1))
    const controller = createController([1n], { '1': provider })

    await controller.findSafe(SAFE_A)

    expect(controller.safeInfo?.owners).toEqual([CREATION_OWNER])
  })

  describe('when a request never answers', () => {
    const never = <T>() => new Promise<T>(() => {})

    beforeEach(() => {
      jest.useFakeTimers()
    })

    afterEach(() => {
      jest.useRealTimers()
    })

    it('stops waiting for the on-chain Safe check and asks the user to try again', async () => {
      const provider = { getCode: jest.fn(async () => '0x1234') }
      mockSafeApiFailure()
      jest.mocked(isSafeContract).mockImplementation(() => never<boolean>())
      const controller = createController([1n], { '1': provider })

      const findSafePromise = controller.findSafe(SAFE_A)
      await jest.advanceTimersByTimeAsync(SAFE_API_TIMEOUT_MS)
      await findSafePromise

      expect(controller.statuses.findSafe).toBe('INITIAL')
      expect(controller.importError).toEqual({
        address: SAFE_A,
        message: SAFE_INFO_FETCH_FAILED_MESSAGE
      })
    })

    it('stops waiting for the Safe API and still tells a non-Safe address apart', async () => {
      const provider = { getCode: jest.fn(async () => '0x1234') }
      jest.mocked(getApiKit).mockReturnValue({
        getSafeInfo: jest.fn(() => never())
      } as any)
      jest.mocked(findDeployData).mockResolvedValue(new Error('Not Found'))
      jest.mocked(isSafeContract).mockResolvedValue(false)
      const controller = createController([1n], { '1': provider })

      const findSafePromise = controller.findSafe(SAFE_A)
      await jest.advanceTimersByTimeAsync(SAFE_API_TIMEOUT_MS)
      await findSafePromise

      expect(controller.statuses.findSafe).toBe('INITIAL')
      expect(controller.importError).toEqual({
        address: SAFE_A,
        message: NOT_A_SAFE_ACCOUNT_MESSAGE
      })
    })

    it('does not give up before the timeout', async () => {
      const provider = { getCode: jest.fn(async () => '0x1234') }
      mockSafeApiFailure()
      jest.mocked(isSafeContract).mockImplementation(() => never<boolean>())
      const controller = createController([1n], { '1': provider })

      const findSafePromise = controller.findSafe(SAFE_A)
      await jest.advanceTimersByTimeAsync(SAFE_API_TIMEOUT_MS - 1)

      expect(controller.statuses.findSafe).toBe('LOADING')
      expect(controller.importError).toBeUndefined()

      await jest.advanceTimersByTimeAsync(1)
      await findSafePromise
    })
  })

  it('uses recovered deployment data when importing a Safe', async () => {
    const provider = { getCode: jest.fn(async () => '0x1234') }
    const safeCreation = {
      factoryAddr: '0x1234567890123456789012345678901234567890' as Hex,
      singleton: '0x2345678901234567890123456789012345678901' as Hex,
      setupData: '0x1234' as Hex,
      saltNonce: `0x${'0'.repeat(63)}1` as Hex
    }
    const getSafeInfo = jest.fn(async () => ({
      address: SAFE_A,
      owners: [OWNER],
      version: '1.4.1'
    }))
    jest.mocked(getApiKit).mockReturnValue({ getSafeInfo } as any)
    jest.mocked(findDeployData).mockResolvedValue(safeCreation)
    const controller = createController([1n], { '1': provider })

    await controller.findSafe(SAFE_A)

    expect(findDeployData).toHaveBeenCalledWith(SAFE_A, 1n, provider)
    expect(controller.safeInfo).toMatchObject({
      ...safeCreation,
      address: SAFE_A,
      owners: [OWNER],
      deployedOn: [1n]
    })
    expect(controller.importError).toBeUndefined()
  })

  it('keeps partial deployment data', async () => {
    const provider = { getCode: jest.fn(async () => '0x1234') }
    const getSafeInfo = jest.fn(async () => ({
      address: SAFE_A,
      owners: [OWNER],
      version: '1.4.1'
    }))
    jest.mocked(getApiKit).mockReturnValue({ getSafeInfo } as any)
    jest.mocked(findDeployData).mockResolvedValue({
      factoryAddr: '0x',
      singleton: '0x',
      setupData: '0x',
      saltNonce: '0x'
    })
    const controller = createController([1n], { '1': provider })

    await controller.findSafe(SAFE_A)

    expect(controller.safeInfo).toMatchObject({
      factoryAddr: '0x',
      singleton: '0x',
      setupData: '0x',
      saltNonce: '0x'
    })
    // the Safe version is chain specific, so it's read in the account state instead
    expect(controller.safeInfo).not.toHaveProperty('version')
    expect(controller.importError).toBeUndefined()
  })
})

describe('SafeController findSafesByOwner', () => {
  beforeEach(() => {
    jest.mocked(getApiKit).mockReset()
    jest.mocked(getSafeAccountByOwner).mockReset()
    jest.mocked(getSafeAccountByOwner).mockImplementation(async (safeAddr, _owner, deployedOn) => ({
      account: {
        addr: getAddress(safeAddr),
        deployedOn
      } as SafeAccountByOwner,
      failed: false
    }))
  })

  it('searches supported networks in batches and emits each completed batch', async () => {
    const chainIds = [1n, 10n, 56n, 100n, 137n, 8453n]
    const apis = new Map<bigint, ReturnType<typeof createApi>>()
    chainIds.forEach((chainId) => apis.set(chainId, createApi({ safes: [] })))
    apis.set(1n, createApi({ safes: [SAFE_A] }))
    apis.set(10n, createApi({ safes: [SAFE_A] }))

    let resolveLastBatch!: (value: { safes: string[] }) => void
    const lastBatchPromise = new Promise<{ safes: string[] }>((resolve) => {
      resolveLastBatch = resolve
    })
    const lastApi = createApi({ safes: [] })
    lastApi.getSafesByOwner.mockImplementation(() => lastBatchPromise)
    apis.set(8453n, lastApi)
    jest.mocked(getApiKit).mockImplementation((chainId) => apis.get(chainId) as any)

    const controller = createController(chainIds)
    let resolveFirstBatch!: () => void
    const firstBatchEmitted = new Promise<void>((resolve) => {
      resolveFirstBatch = resolve
    })
    controller.onUpdate(() => {
      if (getOwnerSearch(controller)?.searchedNetworks.length === 4) resolveFirstBatch()
    })

    const searchPromise = controller.findSafesByOwner(OWNER)
    await firstBatchEmitted

    expect(getOwnerSearch(controller)?.accounts).toHaveLength(1)
    expect(getOwnerSearch(controller)?.accounts[0]?.deployedOn).toEqual([1n, 10n])

    resolveLastBatch({ safes: [SAFE_B] })
    await searchPromise

    expect(getOwnerSearch(controller)?.accounts.map((account) => account.addr)).toEqual([
      getAddress(SAFE_A),
      getAddress(SAFE_B)
    ])
    expect(getOwnerSearch(controller)?.searchedNetworks).toEqual(chainIds)
    expect(getOwnerSearch(controller)?.updatedAt).toBeGreaterThan(0)
  })

  it('emits each completed Safe account batch before completing its network batch', async () => {
    const safes = [SAFE_A, SAFE_B, SAFE_C, SAFE_D, SAFE_E, SAFE_F]
    jest.mocked(getApiKit).mockReturnValue(createApi({ safes }) as any)

    let resolveLastSafeBatch!: () => void
    const lastSafeBatchPromise = new Promise<void>((resolve) => {
      resolveLastSafeBatch = resolve
    })
    jest.mocked(getSafeAccountByOwner).mockImplementation(async (safeAddr, _owner, deployedOn) => {
      if (safeAddr === SAFE_E) await lastSafeBatchPromise

      return {
        account: {
          addr: getAddress(safeAddr),
          deployedOn
        } as SafeAccountByOwner,
        failed: false
      }
    })

    const controller = createController([1n])
    let resolveFirstSafeBatch!: () => void
    const firstSafeBatchEmitted = new Promise<void>((resolve) => {
      resolveFirstSafeBatch = resolve
    })
    controller.onUpdate(() => {
      if (getOwnerSearch(controller)?.accounts.length === 4) resolveFirstSafeBatch()
    })

    const searchPromise = controller.findSafesByOwner(OWNER)
    await firstSafeBatchEmitted

    expect(getOwnerSearch(controller)?.accounts.map((account) => account.addr)).toEqual(
      safes.slice(0, 4).map((safe) => getAddress(safe))
    )
    expect(getOwnerSearch(controller)?.searchedNetworks).toEqual([])
    expect(getOwnerSearch(controller)?.updatedAt).toBeGreaterThan(0)
    expect(getOwnerSearch(controller)?.status).toBe('LOADING')

    resolveLastSafeBatch()
    await searchPromise

    expect(getOwnerSearch(controller)?.accounts.map((account) => account.addr)).toEqual(
      safes.map((safe) => getAddress(safe))
    )
    expect(getOwnerSearch(controller)?.searchedNetworks).toEqual([1n])
    expect(getOwnerSearch(controller)?.updatedAt).toBeGreaterThan(0)
  })

  it('keeps results from successful networks and reports failed networks', async () => {
    const { restore } = suppressConsole()
    const mainnetApi = createApi({ safes: [SAFE_A] })
    const optimismApi = createApi({ safes: [] })
    optimismApi.getSafesByOwner.mockRejectedValue(new Error('Service unavailable'))
    jest
      .mocked(getApiKit)
      .mockImplementation((chainId) => (chainId === 1n ? mainnetApi : optimismApi) as any)
    const controller = createController([1n, 10n])

    await controller.findSafesByOwner(OWNER)

    expect(getOwnerSearch(controller)?.accounts).toHaveLength(1)
    expect(getOwnerSearch(controller)?.failedNetworks).toEqual([10n])
    expect(getOwnerSearch(controller)?.searchedNetworks).toEqual([1n, 10n])
    expect(getOwnerSearch(controller)?.updatedAt).toBeGreaterThan(0)
    restore()
  })

  it('keeps search results separate for each owner', async () => {
    const api = createApi({ safes: [] })
    api.getSafesByOwner
      .mockResolvedValueOnce({ safes: [SAFE_A] })
      .mockResolvedValueOnce({ safes: [SAFE_B] })
    jest.mocked(getApiKit).mockReturnValue(api as any)
    const controller = createController([1n])

    await controller.findSafesByOwner(OWNER)
    await controller.findSafesByOwner(OTHER_OWNER)

    expect(getOwnerSearch(controller)?.accounts.map((account) => account.addr)).toEqual([
      getAddress(SAFE_A)
    ])
    expect(getOwnerSearch(controller, OTHER_OWNER)?.owner).toBe(getAddress(OTHER_OWNER))
    expect(
      getOwnerSearch(controller, OTHER_OWNER)?.accounts.map((account) => account.addr)
    ).toEqual([getAddress(SAFE_B)])
  })

  it('replaces only the matching stale owner cache when searching again', async () => {
    const api = createApi({ safes: [] })
    api.getSafesByOwner
      .mockResolvedValueOnce({ safes: [SAFE_A] })
      .mockResolvedValueOnce({ safes: [SAFE_B] })
      .mockResolvedValueOnce({ safes: [SAFE_C] })
    jest.mocked(getApiKit).mockReturnValue(api as any)
    const controller = createController([1n])

    await controller.findSafesByOwner(OWNER)
    await controller.findSafesByOwner(OTHER_OWNER)
    getOwnerSearch(controller)!.updatedAt = 0
    await controller.findSafesByOwner(OWNER.toLowerCase())

    expect(Object.keys(controller.safeOwnerSearches)).toHaveLength(2)
    expect(getOwnerSearch(controller)?.accounts.map((account) => account.addr)).toEqual([
      getAddress(SAFE_C)
    ])
    expect(
      getOwnerSearch(controller, OTHER_OWNER)?.accounts.map((account) => account.addr)
    ).toEqual([getAddress(SAFE_B)])
  })

  it('does not cancel an active owner search when another owner search fails', async () => {
    const { restore } = suppressConsole()
    let resolveSearch!: (value: { safes: string[] }) => void
    let markSearchAsStarted!: () => void
    const searchStarted = new Promise<void>((resolve) => {
      markSearchAsStarted = resolve
    })
    const searchResponse = new Promise<{ safes: string[] }>((resolve) => {
      resolveSearch = resolve
    })
    const api = createApi({ safes: [] })
    api.getSafesByOwner
      .mockImplementationOnce(() => {
        markSearchAsStarted()
        return searchResponse
      })
      .mockRejectedValueOnce(new Error('Service unavailable'))
    jest.mocked(getApiKit).mockReturnValue(api as any)
    const controller = createController([1n])

    const ownerSearchPromise = controller.findSafesByOwner(OWNER)
    await searchStarted
    await controller.findSafesByOwner(OTHER_OWNER)
    resolveSearch({ safes: [SAFE_A] })
    await ownerSearchPromise

    expect(getOwnerSearch(controller)?.accounts.map((account) => account.addr)).toEqual([
      getAddress(SAFE_A)
    ])
    expect(getOwnerSearch(controller, OTHER_OWNER)?.failedNetworks).toEqual([1n])
    expect(getOwnerSearch(controller, OTHER_OWNER)?.status).toBe('DONE')
    restore()
  })

  it('debounces a repeated search for the same owner while loading', async () => {
    let resolveSearch!: (value: { safes: string[] }) => void
    let markSearchAsStarted!: () => void
    const searchStarted = new Promise<void>((resolve) => {
      markSearchAsStarted = resolve
    })
    const searchResponse = new Promise<{ safes: string[] }>((resolve) => {
      resolveSearch = resolve
    })
    const api = createApi({ safes: [] })
    api.getSafesByOwner.mockImplementation(() => {
      markSearchAsStarted()
      return searchResponse
    })
    jest.mocked(getApiKit).mockReturnValue(api as any)
    const controller = createController([1n])

    const ownerSearchPromise = controller.findSafesByOwner(OWNER)
    await searchStarted
    const repeatedSearchPromise = controller.findSafesByOwner(OWNER.toLowerCase())
    resolveSearch({ safes: [SAFE_A] })
    await Promise.all([ownerSearchPromise, repeatedSearchPromise])

    expect(api.getSafesByOwner).toHaveBeenCalledTimes(1)
    expect(getOwnerSearch(controller)?.accounts.map((account) => account.addr)).toEqual([
      getAddress(SAFE_A)
    ])
    expect(getOwnerSearch(controller)?.status).toBe('DONE')
  })
})

describe('SafeController pending counts', () => {
  const NOT_A_SAFE = '0x0000000000000000000000000000000000000004'
  const safeCreation = { factoryAddr: '0x', singleton: '0x', setupData: '0x', saltNonce: '0x' }
  const safeAccount = (addr: string) => ({ addr, safeCreation, associatedKeys: [OWNER] })

  type PendingCountsAccountStates = Record<
    string,
    Record<
      string,
      { isDeployed: boolean; threshold: number; nonce: bigint; associatedKeys?: string[] }
    >
  >

  const createPendingCountsController = ({
    accountStates,
    importedKeyAddrs = [OWNER],
    refreshedAccountStates = {},
    providers = {},
    loadingLater = []
  }: {
    accountStates: PendingCountsAccountStates
    importedKeyAddrs?: string[]
    // what a refresh of the account states returns, per Safe
    refreshedAccountStates?: PendingCountsAccountStates
    providers?: Record<string, unknown>
    // what is still loading from storage until `finishLoading` is called
    loadingLater?: ('accounts' | 'keys')[]
  }) => {
    const keystoreState = { isUnlocked: true }
    const allAccounts: {
      addr: string
      safeCreation?: typeof safeCreation
      associatedKeys: string[]
    }[] = [safeAccount(SAFE_A), safeAccount(SAFE_B), { addr: NOT_A_SAFE, associatedKeys: [] }]
    const areAccountsLoadingLater = loadingLater.includes('accounts')
    const areKeysLoadingLater = loadingLater.includes('keys')
    let loadedKeyAddrs = areKeysLoadingLater ? [] : importedKeyAddrs
    let finishLoadingFromStorage = () => {}
    const loadingFromStorage = new Promise<void>((resolve) => {
      finishLoadingFromStorage = resolve
    })
    const accounts = {
      accounts: areAccountsLoadingLater ? [] : allAccounts,
      accountStates,
      initialLoadPromise: areAccountsLoadingLater ? loadingFromStorage : Promise.resolve(),
      getOrFetchAccountStates: jest.fn(async (addr: string) => accountStates[addr]),
      updateAccountState: jest.fn(async (addr: string) => {
        const refreshed = refreshedAccountStates[addr]
        if (refreshed) accountStates[addr] = { ...accountStates[addr], ...refreshed }
      })
    }
    const controller = new SafeController({
      accounts: accounts as any,
      networks: {
        initialLoadPromise: Promise.resolve(),
        networks: [{ chainId: 1n }, { chainId: 10n }, { chainId: 8453n }]
      } as any,
      providers: { providers } as any,
      storage: { get: jest.fn(async (_key: string, fallback: unknown) => fallback) } as any,
      keystore: {
        get isUnlocked() {
          return keystoreState.isUnlocked
        },
        initialLoadPromise: areKeysLoadingLater ? loadingFromStorage : Promise.resolve(),
        getAccountKeys: ({ associatedKeys }: { associatedKeys: string[] }) =>
          loadedKeyAddrs
            .filter((addr) => associatedKeys.includes(addr))
            .map((addr) => ({ addr, type: 'internal' }))
      } as any,
      featureFlags
    })
    const finishLoading = () => {
      accounts.accounts = allAccounts
      loadedKeyAddrs = importedKeyAddrs
      finishLoadingFromStorage()
    }

    return { controller, accounts, importedKeyAddrs, keystoreState, finishLoading }
  }

  // The owners who sign the messages below, a different one for each confirmation
  const messageSigners = [1, 2, 3].map(
    (i) => new Wallet(keccak256(toUtf8Bytes(`message signer ${i}`)))
  )
  const pendingResponse = (
    chainId: bigint,
    txnsCount: number,
    confirmationsPerMessage: number[]
  ) => ({
    [chainId.toString()]: {
      txns: Array.from({ length: txnsCount }, (_, i) => ({ safeTxHash: `0x${i}` })),
      messages: confirmationsPerMessage.map((confirmations, i) => {
        const messageHash = keccak256(toUtf8Bytes(`message ${i}`))

        return {
          messageHash,
          created: new Date().toISOString(),
          confirmations: messageSigners.slice(0, confirmations).map((signer) => ({
            owner: signer.address,
            signature: signer.signingKey.sign(messageHash).serialized
          }))
        }
      })
    }
  })

  beforeEach(() => {
    jest.mocked(fetchAllPending).mockReset()
    jest
      .mocked(fetchAllPending)
      .mockImplementation(async (networks) => pendingResponse(networks[0]!.chainId, 1, []) as any)
  })

  it('counts the pending txns and the messages that still need signatures, per chain', async () => {
    const { controller } = createPendingCountsController({
      accountStates: { [SAFE_A]: { '1': { isDeployed: true, threshold: 2, nonce: 0n } } }
    })
    await controller.initialLoadPromise
    // the message with 2 of 2 confirmations is complete, so it's not pending
    jest.mocked(fetchAllPending).mockResolvedValueOnce(pendingResponse(1n, 2, [1, 2]) as any)

    await controller.fetchPending(SAFE_A as Hex, [{ chainId: 1n, threshold: 2, nonce: 0n }])

    expect(controller.pendingCountBySafe[SAFE_A]).toEqual({ '1': 3 })
  })

  it('leaves out of the unsigned count what the only owner key on this device signed, like its own proposal', async () => {
    const { controller, accounts, importedKeyAddrs } = createPendingCountsController({
      accountStates: { [SAFE_A]: { '1': { isDeployed: true, threshold: 3, nonce: 0n } } },
      importedKeyAddrs: []
    })
    // The second message signer's key is on this device, in another case than the signature's
    const deviceOwner = messageSigners[1]!.address.toLowerCase()
    accounts.accounts.find(({ addr }) => addr === SAFE_A)!.associatedKeys.push(deviceOwner)
    importedKeyAddrs.push(deviceOwner)
    await controller.initialLoadPromise
    // a txn without signatures, a message signed by another owner and one signed by this device
    jest.mocked(fetchAllPending).mockResolvedValueOnce(pendingResponse(1n, 1, [1, 2]) as any)

    await controller.fetchPending(SAFE_A as Hex, [{ chainId: 1n, threshold: 3, nonce: 0n }])

    expect(controller.pendingCountBySafe[SAFE_A]).toEqual({ '1': 3 })
    expect(controller.unsignedCountBySafe[SAFE_A]).toEqual({ '1': 2 })
  })

  it('counts what another owner key on this device can still sign after one of its keys signed', async () => {
    const { controller, accounts, importedKeyAddrs } = createPendingCountsController({
      accountStates: { [SAFE_A]: { '1': { isDeployed: true, threshold: 3, nonce: 0n } } }
    })
    // Both OWNER and the second message signer have their keys on this device
    const deviceOwner = messageSigners[1]!.address.toLowerCase()
    accounts.accounts.find(({ addr }) => addr === SAFE_A)!.associatedKeys.push(deviceOwner)
    importedKeyAddrs.push(deviceOwner)
    await controller.initialLoadPromise
    // a message signed by another owner and by the second key on this device, but not by OWNER
    jest.mocked(fetchAllPending).mockResolvedValueOnce(pendingResponse(1n, 0, [2]) as any)

    await controller.fetchPending(SAFE_A as Hex, [{ chainId: 1n, threshold: 3, nonce: 0n }])

    expect(controller.unsignedCountBySafe[SAFE_A]).toEqual({ '1': 1 })
  })

  it('leaves out of the unsigned count a txn that has all the signatures it needs', async () => {
    const { controller } = createPendingCountsController({
      accountStates: { [SAFE_A]: { '1': { isDeployed: true, threshold: 2, nonce: 0n } } }
    })
    await controller.initialLoadPromise
    const safeTxHash = keccak256(toUtf8Bytes('signed txn'))
    const confirmations = messageSigners.slice(0, 2).map((signer) => ({
      owner: signer.address,
      signature: signer.signingKey.sign(safeTxHash).serialized
    }))
    jest.mocked(fetchAllPending).mockResolvedValueOnce({
      '1': { txns: [{ safeTxHash, confirmations }], messages: [] }
    } as any)

    await controller.fetchPending(SAFE_A as Hex, [{ chainId: 1n, threshold: 2, nonce: 0n }])

    // waits for someone to execute it, while OWNER on this device has not signed it
    expect(controller.pendingCountBySafe[SAFE_A]).toEqual({ '1': 1 })
    expect(controller.unsignedCountBySafe[SAFE_A]).toEqual({ '1': 0 })
  })

  it('updates only the chain that was fetched and keeps the counts of the others', async () => {
    const { controller } = createPendingCountsController({
      accountStates: {
        [SAFE_A]: {
          '1': { isDeployed: true, threshold: 1, nonce: 0n },
          '10': { isDeployed: true, threshold: 1, nonce: 0n }
        }
      }
    })
    await controller.initialLoadPromise
    jest.mocked(fetchAllPending).mockResolvedValueOnce(pendingResponse(1n, 2, []) as any)
    await controller.fetchPending(SAFE_A as Hex, [{ chainId: 1n, threshold: 1, nonce: 0n }])
    jest.mocked(fetchAllPending).mockResolvedValueOnce(pendingResponse(10n, 0, []) as any)

    await controller.fetchPending(SAFE_A as Hex, [{ chainId: 10n, threshold: 1, nonce: 0n }])

    expect(controller.pendingCountBySafe[SAFE_A]).toEqual({ '1': 2, '10': 0 })
  })

  it('fetches the other Safes on their deployed chains only, from their on-chain nonce, skipping the selected one and non-Safes', async () => {
    const { controller } = createPendingCountsController({
      accountStates: {
        [SAFE_A]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } },
        [SAFE_B]: {
          '1': { isDeployed: true, threshold: 1, nonce: 5n },
          '10': { isDeployed: false, threshold: 0, nonce: 0n },
          '8453': { isDeployed: true, threshold: 2, nonce: 7n }
        }
      }
    })
    await controller.initialLoadPromise

    await controller.updateOtherSafesPendingCounts(SAFE_A)

    expect(jest.mocked(fetchAllPending).mock.calls).toEqual([
      [[{ chainId: 1n, threshold: 1, nonce: 5n }], SAFE_B],
      [[{ chainId: 8453n, threshold: 2, nonce: 7n }], SAFE_B]
    ])
    expect(controller.pendingCountBySafe).toEqual({ [SAFE_B]: { '1': 1, '8453': 1 } })
  })

  it('skips the Safes without an imported owner, as the user cannot sign what is pending', async () => {
    const { controller } = createPendingCountsController({
      accountStates: {
        [SAFE_A]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } },
        [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } }
      },
      importedKeyAddrs: [OTHER_OWNER]
    })
    await controller.initialLoadPromise

    await controller.updateOtherSafesPendingCounts()

    expect(fetchAllPending).not.toHaveBeenCalled()
    expect(controller.pendingCountBySafe).toEqual({})
  })

  it('clears the counts of a Safe whose owners were removed and fetches them again once one is back', async () => {
    const { controller, importedKeyAddrs } = createPendingCountsController({
      accountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } }
    })
    await controller.initialLoadPromise
    await controller.updateOtherSafesPendingCounts(SAFE_A)
    expect(controller.pendingCountBySafe[SAFE_B]).toEqual({ '1': 1 })

    importedKeyAddrs.splice(0)
    await controller.updateOtherSafesPendingCounts(SAFE_A)
    expect(controller.pendingCountBySafe).toEqual({})
    expect(controller.unsignedCountBySafe).toEqual({})
    expect(fetchAllPending).toHaveBeenCalledTimes(1)

    // Well within the 15 minutes, as the count was cleared rather than refreshed
    importedKeyAddrs.push(OWNER)
    await controller.updateOtherSafesPendingCounts(SAFE_A)
    expect(controller.pendingCountBySafe[SAFE_B]).toEqual({ '1': 1 })
    expect(fetchAllPending).toHaveBeenCalledTimes(2)
  })

  it('keeps the counts of the selected Safe without owners, as it is not refreshed from here', async () => {
    const { controller, importedKeyAddrs } = createPendingCountsController({ accountStates: {} })
    await controller.initialLoadPromise
    await controller.fetchPending(SAFE_A as Hex, [{ chainId: 1n, threshold: 1, nonce: 0n }])

    importedKeyAddrs.splice(0)
    await controller.updateOtherSafesPendingCounts(SAFE_A)

    expect(controller.pendingCountBySafe[SAFE_A]).toEqual({ '1': 1 })
  })

  it('skips a Safe whose counts are younger than 15 minutes and fetches it again after', async () => {
    const { controller } = createPendingCountsController({
      accountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } }
    })
    await controller.initialLoadPromise
    const now = Date.now()
    const dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(now)

    try {
      await controller.updateOtherSafesPendingCounts(SAFE_A)
      dateNowSpy.mockReturnValue(now + 15 * 60 * 1000 - 1)
      await controller.updateOtherSafesPendingCounts(SAFE_A)
      expect(fetchAllPending).toHaveBeenCalledTimes(1)

      dateNowSpy.mockReturnValue(now + 15 * 60 * 1000)
      await controller.updateOtherSafesPendingCounts(SAFE_A)
      expect(fetchAllPending).toHaveBeenCalledTimes(2)
    } finally {
      dateNowSpy.mockRestore()
    }
  })

  it('tracks when each Safe was fetched separately', async () => {
    const { controller } = createPendingCountsController({ accountStates: {} })
    await controller.initialLoadPromise

    await controller.fetchPending(SAFE_A as Hex, [{ chainId: 1n, threshold: 1, nonce: 0n }])

    expect(controller.shouldSkipFetchPending(SAFE_A)).toBe(true)
    expect(controller.shouldSkipFetchPending(SAFE_B)).toBe(false)
  })

  it('keeps the last counts and goes on with the next chain when a fetch fails', async () => {
    const { restore } = suppressConsole()
    const { controller } = createPendingCountsController({
      accountStates: {
        [SAFE_B]: {
          '1': { isDeployed: true, threshold: 1, nonce: 0n },
          '10': { isDeployed: true, threshold: 1, nonce: 0n }
        }
      }
    })
    await controller.initialLoadPromise
    jest.mocked(fetchAllPending).mockResolvedValueOnce(pendingResponse(1n, 4, []) as any)
    await controller.fetchPending(SAFE_B as Hex, [{ chainId: 1n, threshold: 1, nonce: 0n }])
    const onError = jest.fn()
    controller.onError(onError)
    jest
      .mocked(fetchAllPending)
      .mockRejectedValueOnce(new Error('Too many requests'))
      .mockResolvedValueOnce(pendingResponse(10n, 1, []) as any)
    const dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 15 * 60 * 1000)

    try {
      await controller.updateOtherSafesPendingCounts(SAFE_A)
    } finally {
      dateNowSpy.mockRestore()
    }

    expect(controller.pendingCountBySafe[SAFE_B]).toEqual({ '1': 4, '10': 1 })
    expect(onError).toHaveBeenCalledTimes(1)
    restore()
  })

  it('runs a single update at a time', async () => {
    const { controller, accounts } = createPendingCountsController({
      accountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } }
    })
    await controller.initialLoadPromise

    await Promise.all([
      controller.updateOtherSafesPendingCounts(SAFE_A),
      controller.updateOtherSafesPendingCounts(SAFE_A)
    ])

    expect(accounts.getOrFetchAccountStates).toHaveBeenCalledTimes(1)
    expect(fetchAllPending).toHaveBeenCalledTimes(1)
  })

  it('refreshes the stored state of another Safe on its deployed chains and counts from the fresh nonce', async () => {
    const { controller, accounts } = createPendingCountsController({
      accountStates: {
        [SAFE_B]: {
          '1': { isDeployed: true, threshold: 1, nonce: 2n },
          '10': { isDeployed: false, threshold: 0, nonce: 0n }
        }
      },
      refreshedAccountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 9n } } }
    })
    await controller.initialLoadPromise

    await controller.updateOtherSafesPendingCounts(SAFE_A)

    expect(accounts.updateAccountState).toHaveBeenCalledWith(SAFE_B, 'latest', [1n])
    expect(jest.mocked(fetchAllPending).mock.calls).toEqual([
      [[{ chainId: 1n, threshold: 1, nonce: 9n }], SAFE_B]
    ])
  })

  it('does not refresh a Safe state that was fetched just now', async () => {
    const accountStates: Record<
      string,
      Record<string, { isDeployed: boolean; threshold: number; nonce: bigint }>
    > = {}
    const { controller, accounts } = createPendingCountsController({ accountStates })
    accounts.getOrFetchAccountStates.mockImplementation(async (addr: string) => {
      accountStates[addr] = { '1': { isDeployed: true, threshold: 1, nonce: 4n } }
      return accountStates[addr]
    })
    await controller.initialLoadPromise

    await controller.updateOtherSafesPendingCounts(SAFE_A)

    expect(accounts.updateAccountState).not.toHaveBeenCalled()
    expect(jest.mocked(fetchAllPending).mock.calls).toEqual([
      [[{ chainId: 1n, threshold: 1, nonce: 4n }], SAFE_B]
    ])
  })

  it('counts from the stored nonce when refreshing the Safe state fails', async () => {
    // the accounts controller keeps the previous state when a refresh fails
    const { controller } = createPendingCountsController({
      accountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 3n } } }
    })
    await controller.initialLoadPromise

    await controller.updateOtherSafesPendingCounts(SAFE_A)

    expect(jest.mocked(fetchAllPending).mock.calls).toEqual([
      [[{ chainId: 1n, threshold: 1, nonce: 3n }], SAFE_B]
    ])
  })

  describe('refreshSafePendingCounts', () => {
    it('fetches only the passed Safe on its deployed chains, even when its counts are fresh', async () => {
      const { controller } = createPendingCountsController({
        accountStates: {
          [SAFE_A]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } },
          [SAFE_B]: {
            '1': { isDeployed: true, threshold: 1, nonce: 5n },
            '10': { isDeployed: false, threshold: 0, nonce: 0n },
            '8453': { isDeployed: true, threshold: 2, nonce: 7n }
          }
        }
      })
      await controller.initialLoadPromise
      await controller.updateOtherSafesPendingCounts(SAFE_A)
      jest.mocked(fetchAllPending).mockClear()

      await controller.refreshSafePendingCounts(SAFE_B)

      expect(jest.mocked(fetchAllPending).mock.calls).toEqual([
        [[{ chainId: 1n, threshold: 1, nonce: 5n }], SAFE_B],
        [[{ chainId: 8453n, threshold: 2, nonce: 7n }], SAFE_B]
      ])
    })

    it('updates the unsigned counts that tell about a new request', async () => {
      const { controller } = createPendingCountsController({
        accountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 2, nonce: 0n } } }
      })
      await controller.initialLoadPromise
      jest.mocked(fetchAllPending).mockResolvedValueOnce(pendingResponse(1n, 2, []) as any)

      await controller.refreshSafePendingCounts(SAFE_B)

      expect(controller.unsignedCountBySafe[SAFE_B]).toEqual({ '1': 2 })
    })

    it('runs while the wallet is locked, without making the next regular fetch skip the Safe', async () => {
      const { controller, keystoreState } = createPendingCountsController({
        accountStates: { [SAFE_A]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } }
      })
      await controller.initialLoadPromise
      keystoreState.isUnlocked = false

      await controller.refreshSafePendingCounts(SAFE_A)

      expect(fetchAllPending).toHaveBeenCalledTimes(1)
      expect(controller.pendingCountBySafe[SAFE_A]).toEqual({ '1': 1 })
      // the selected Safe's requests are still built by the next regular fetch
      expect(controller.shouldSkipFetchPending(SAFE_A)).toBe(false)
    })

    it('skips a Safe without an imported owner, as the user cannot sign what is pending', async () => {
      const { controller } = createPendingCountsController({
        accountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } },
        importedKeyAddrs: [OTHER_OWNER]
      })
      await controller.initialLoadPromise

      await controller.refreshSafePendingCounts(SAFE_B)

      expect(fetchAllPending).not.toHaveBeenCalled()
    })

    it("skips an address that is not one of the user's Safes", async () => {
      const { controller } = createPendingCountsController({
        accountStates: {
          [NOT_A_SAFE]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } },
          [SAFE_C]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } }
        }
      })
      await controller.initialLoadPromise

      await controller.refreshSafePendingCounts(NOT_A_SAFE)
      await controller.refreshSafePendingCounts(SAFE_C)

      expect(fetchAllPending).not.toHaveBeenCalled()
    })

    it('waits for the accounts and the keys to load before checking the Safe', async () => {
      const { controller, finishLoading } = createPendingCountsController({
        accountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } },
        loadingLater: ['accounts', 'keys']
      })

      const refresh = controller.refreshSafePendingCounts(SAFE_B)
      finishLoading()
      await refresh

      expect(jest.mocked(fetchAllPending).mock.calls).toEqual([
        [[{ chainId: 1n, threshold: 1, nonce: 0n }], SAFE_B]
      ])
    })
  })

  describe('while opted out of the Safe API', () => {
    afterEach(() => {
      isSafeApiEnabled = true
    })

    it('does not make any Safe API request', async () => {
      const { controller } = createPendingCountsController({
        accountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } }
      })
      await controller.initialLoadPromise
      jest.clearAllMocks()
      isSafeApiEnabled = false

      await controller.updateOtherSafesPendingCounts(SAFE_A)
      await controller.updateOtherSafesPendingCounts(undefined, { isBackgroundCheck: true })
      await controller.refreshSafePendingCounts(SAFE_B)
      await controller.fetchPending(SAFE_A as Hex, [{ chainId: 1n, threshold: 1, nonce: 0n }])
      await controller.fetchPending(SAFE_A as Hex, [{ chainId: 1n, threshold: 1, nonce: 0n }], {
        isBackgroundCheck: true
      })
      await controller.fetchExecuted(SAFE_A as Hex, [{ chainId: 1n, minNonce: 0 }])
      await controller.getMessagesByHash(SAFE_A as Hex, [
        { chainId: 1n, threshold: 1, messageHash: '0x01' }
      ])
      await controller.findSafesByOwner(OWNER)
      await controller.findSafe(SAFE_A)
      await controller.addMsgToSafeGlobal({
        chainId: 1n,
        safeAddr: SAFE_A as Hex,
        message: 'Sign in to the app',
        signature: '0x01'
      })
      await controller.addSigToSafeGlobal({ chainId: 1n, messageHash: '0x01', signature: '0x02' })

      expect(fetchAllPending).not.toHaveBeenCalled()
      expect(fetchExecutedTransactions).not.toHaveBeenCalled()
      expect(getMessage).not.toHaveBeenCalled()
      expect(getApiKit).not.toHaveBeenCalled()
      expect(getSafeAccountByOwner).not.toHaveBeenCalled()
      expect(addMessage).not.toHaveBeenCalled()
      expect(addMessageSignature).not.toHaveBeenCalled()
    })

    it('does not search for a Safe address', async () => {
      const provider = { getCode: jest.fn(async () => '0x1234') }
      const controller = createController([1n], { '1': provider })
      jest.clearAllMocks()
      isSafeApiEnabled = false

      await controller.findSafe(SAFE_A)

      expect(provider.getCode).not.toHaveBeenCalled()
      expect(getApiKit).not.toHaveBeenCalled()
      expect(findDeployData).not.toHaveBeenCalled()
    })

    it('stops searching for a Safe address when the user opts out during the search', async () => {
      // e.g. the setting is turned off in another window while the networks are checked
      const provider = {
        getCode: jest.fn(async () => {
          isSafeApiEnabled = false
          return '0x1234'
        })
      }
      const controller = createController([1n], { '1': provider })
      jest.clearAllMocks()

      await controller.findSafe(SAFE_A)

      expect(provider.getCode).toHaveBeenCalled()
      expect(getApiKit).not.toHaveBeenCalled()
      expect(findDeployData).not.toHaveBeenCalled()
      expect(controller.safeInfo).toBeUndefined()
    })

    it('stops an owner search when the user opts out during it, and drops its results', async () => {
      // two batches of networks, and the user opts out while the first is searched
      const chainIds = [1n, 10n, 56n, 100n, 137n]
      jest.mocked(getApiKit).mockReset()
      jest.mocked(getApiKit).mockImplementation(
        () =>
          ({
            getSafesByOwner: jest.fn(async () => {
              isSafeApiEnabled = false
              return { safes: [SAFE_A] }
            })
          }) as any
      )
      jest.mocked(getSafeAccountByOwner).mockClear()
      const controller = createController(chainIds)

      await controller.findSafesByOwner(OWNER)

      // only the first batch was on its way when the user opted out
      expect(getApiKit).toHaveBeenCalledTimes(4)
      expect(getSafeAccountByOwner).not.toHaveBeenCalled()
      expect(getOwnerSearch(controller)).toBeUndefined()
    })

    it('ignores the pending txns verified after the user opted out', async () => {
      const { controller } = createPendingCountsController({
        accountStates: { [SAFE_A]: { '1': { isDeployed: true, threshold: 2, nonce: 0n } } }
      })
      await controller.initialLoadPromise
      jest.mocked(fetchAllPending).mockResolvedValueOnce(pendingResponse(1n, 2, []) as any)
      // the user opts out while the txns are verified, after the answer arrived
      jest.mocked(isSafeTxHashValid).mockImplementationOnce(() => {
        isSafeApiEnabled = false
        return true
      })

      const result = await controller.fetchPending(SAFE_A as Hex, [
        { chainId: 1n, threshold: 2, nonce: 0n }
      ])

      expect(result).toBeNull()
      expect(controller.pendingCountBySafe[SAFE_A]).toBeUndefined()
    })

    it('waits for the opt-out to load from storage before asking the Safe API', async () => {
      const { controller } = createPendingCountsController({
        accountStates: { [SAFE_A]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } }
      })
      await controller.initialLoadPromise
      // Until the flags are loaded, they are the defaults, where the Safe API is on
      let finishLoadingFlags = () => {}
      featureFlags.initialLoadPromise = new Promise<void>((resolve) => {
        finishLoadingFlags = () => {
          isSafeApiEnabled = false
          featureFlags.initialLoadPromise = undefined
          resolve()
        }
      })

      const fetchPromise = controller.fetchPending(SAFE_A as Hex, [
        { chainId: 1n, threshold: 1, nonce: 0n }
      ])
      finishLoadingFlags()

      expect(await fetchPromise).toBeNull()
      expect(fetchAllPending).not.toHaveBeenCalled()
    })

    it('ignores the pending txns of a request that was on its way when the user opted out', async () => {
      const { controller } = createPendingCountsController({
        accountStates: { [SAFE_A]: { '1': { isDeployed: true, threshold: 2, nonce: 0n } } }
      })
      await controller.initialLoadPromise
      jest.mocked(fetchAllPending).mockImplementationOnce(async () => {
        isSafeApiEnabled = false
        return pendingResponse(1n, 2, []) as any
      })

      const result = await controller.fetchPending(SAFE_A as Hex, [
        { chainId: 1n, threshold: 2, nonce: 0n }
      ])

      expect(fetchAllPending).toHaveBeenCalledTimes(1)
      expect(result).toBeNull()
      expect(controller.pendingCountBySafe[SAFE_A]).toBeUndefined()
    })
  })

  describe('what the Safe API returns', () => {
    // The Safe transaction or message hash the owners sign
    const SIGNED_HASH = keccak256(toUtf8Bytes('safe transaction')) as Hex
    const owner = new Wallet(keccak256(toUtf8Bytes('owner key')))
    const ownerConfirmation = {
      owner: owner.address,
      signature: owner.signingKey.sign(SIGNED_HASH).serialized,
      signatureType: 'EOA',
      submissionDate: '2026-08-14T00:00:00Z'
    }
    // An approval the owner never made onchain, see the provider below
    const madeUpApproval = {
      owner: OWNER,
      signature: getSafeApprovedHashSignature(OWNER),
      signatureType: 'APPROVED_HASH',
      submissionDate: '2026-08-14T00:00:00Z'
    }
    const approvedHashesInterface = new Interface([
      'function approvedHashes(address, bytes32) view returns (uint256)'
    ])
    const provider = {
      call: jest.fn(async () =>
        approvedHashesInterface.encodeFunctionResult('approvedHashes', [0n])
      )
    }
    const accountStates = { [SAFE_A]: { '1': { isDeployed: true, threshold: 2, nonce: 0n } } }

    const pendingMessage = (messageHash: string, confirmations: unknown[]) => ({
      messageHash,
      message: 'Sign in to the app',
      created: new Date().toISOString(),
      confirmations,
      // what the Safe API says, worked out again from the verified confirmations
      isConfirmed: true,
      preparedSignature: '0x1234'
    })

    afterEach(() => {
      jest.mocked(isSafeTxHashValid).mockImplementation(() => true)
      jest.mocked(isSafeMessageHashValid).mockImplementation(() => true)
      // later tests check that these are not called
      jest.mocked(fetchExecutedTransactions).mockClear()
      jest.mocked(getMessage).mockClear()
    })

    it('leaves out the pending txns that do not match their hash', async () => {
      const { controller } = createPendingCountsController({ accountStates })
      await controller.initialLoadPromise
      jest.mocked(fetchAllPending).mockResolvedValueOnce(pendingResponse(1n, 2, []) as any)
      jest.mocked(isSafeTxHashValid).mockImplementation(({ safeTxHash }) => safeTxHash === '0x0')
      const errors: unknown[] = []
      controller.onError((error) => errors.push(error))

      const result = await controller.fetchPending(SAFE_A as Hex, [
        { chainId: 1n, threshold: 2, nonce: 0n }
      ])

      expect(result?.['1']?.txns.map(({ safeTxHash }) => safeTxHash)).toEqual(['0x0'])
      expect(controller.pendingCountBySafe[SAFE_A]).toEqual({ '1': 1 })
      expect(errors).toHaveLength(1)
    })

    it('keeps only the owner confirmations of pending txns that could be verified', async () => {
      const { controller } = createPendingCountsController({
        accountStates,
        providers: { '1': provider }
      })
      await controller.initialLoadPromise
      jest.mocked(fetchAllPending).mockResolvedValueOnce({
        '1': {
          txns: [{ safeTxHash: SIGNED_HASH, confirmations: [ownerConfirmation, madeUpApproval] }],
          messages: []
        }
      } as any)

      const result = await controller.fetchPending(SAFE_A as Hex, [
        { chainId: 1n, threshold: 2, nonce: 0n }
      ])

      expect(result?.['1']?.txns[0]?.confirmations).toEqual([ownerConfirmation])
    })

    it("leaves out the confirmations of addresses that aren't owners of the Safe", async () => {
      const notAnOwner = new Wallet(keccak256(toUtf8Bytes('not an owner key')))
      const notAnOwnerConfirmation = {
        ...ownerConfirmation,
        owner: notAnOwner.address,
        signature: notAnOwner.signingKey.sign(SIGNED_HASH).serialized
      }
      const confirmations = [ownerConfirmation, notAnOwnerConfirmation]
      // the owners come from the account state, where they're read onchain
      const { controller } = createPendingCountsController({
        accountStates: {
          [SAFE_A]: {
            '1': { isDeployed: true, threshold: 2, nonce: 0n, associatedKeys: [owner.address] }
          }
        },
        providers: { '1': provider }
      })
      await controller.initialLoadPromise
      jest.mocked(fetchAllPending).mockResolvedValueOnce({
        '1': {
          txns: [{ safeTxHash: SIGNED_HASH, confirmations }],
          messages: [pendingMessage(SIGNED_HASH, confirmations)]
        }
      } as any)

      const result = await controller.fetchPending(SAFE_A as Hex, [
        { chainId: 1n, threshold: 2, nonce: 0n }
      ])

      expect(result?.['1']?.txns[0]?.confirmations).toEqual([ownerConfirmation])
      expect(result?.['1']?.messages[0]?.confirmations).toEqual([ownerConfirmation])
      // so the message doesn't count as signed by enough owners
      expect(result?.['1']?.messages[0]?.isConfirmed).toBe(false)
    })

    it('keeps only the owner confirmations of fetched txns that could be verified', async () => {
      const { controller } = createPendingCountsController({
        accountStates,
        providers: { '1': provider }
      })
      await controller.initialLoadPromise
      jest.mocked(fetchExecutedTransactions).mockResolvedValueOnce([
        {
          chainId: 1n,
          safeTxnHash: SIGNED_HASH,
          nonce: '0',
          confirmations: [ownerConfirmation, madeUpApproval] as any
        }
      ])

      const result = await controller.fetchExecuted(SAFE_A as Hex, [{ chainId: 1n, minNonce: 0 }])

      expect(result[0]?.confirmations).toEqual([ownerConfirmation])
    })

    it('leaves out the pending messages that do not match their hash', async () => {
      const { controller } = createPendingCountsController({ accountStates })
      await controller.initialLoadPromise
      jest.mocked(fetchAllPending).mockResolvedValueOnce({
        '1': {
          txns: [],
          messages: [pendingMessage('0x01', []), pendingMessage('0x02', [])]
        }
      } as any)
      jest
        .mocked(isSafeMessageHashValid)
        .mockImplementation(({ messageHash }) => messageHash === '0x01')

      const result = await controller.fetchPending(SAFE_A as Hex, [
        { chainId: 1n, threshold: 2, nonce: 0n }
      ])

      expect(result?.['1']?.messages.map(({ messageHash }) => messageHash)).toEqual(['0x01'])
    })

    it('works out whether a pending message is signed from the verified confirmations only', async () => {
      const { controller } = createPendingCountsController({
        accountStates,
        providers: { '1': provider }
      })
      await controller.initialLoadPromise
      jest.mocked(fetchAllPending).mockResolvedValueOnce({
        '1': {
          txns: [],
          messages: [pendingMessage(SIGNED_HASH, [ownerConfirmation, madeUpApproval])]
        }
      } as any)

      const result = await controller.fetchPending(SAFE_A as Hex, [
        { chainId: 1n, threshold: 2, nonce: 0n }
      ])

      expect(result?.['1']?.messages[0]).toMatchObject({
        confirmations: [ownerConfirmation],
        isConfirmed: false,
        preparedSignature: ownerConfirmation.signature
      })
    })

    it('returns a fetched message only if it is the one asked for, with its verified confirmations', async () => {
      const { controller } = createPendingCountsController({
        accountStates,
        providers: { '1': provider }
      })
      await controller.initialLoadPromise
      jest
        .mocked(getMessage)
        .mockResolvedValueOnce(pendingMessage(SIGNED_HASH, [ownerConfirmation]) as any)
        .mockResolvedValueOnce(pendingMessage(`0x${'0'.repeat(64)}`, [ownerConfirmation]) as any)
      const entry = { chainId: 1n, threshold: 1, messageHash: SIGNED_HASH }

      const [verified] = await controller.getMessagesByHash(SAFE_A as Hex, [entry])
      const notAskedFor = await controller.getMessagesByHash(SAFE_A as Hex, [entry])

      expect(verified).toMatchObject({
        confirmations: [ownerConfirmation],
        isConfirmed: true,
        preparedSignature: ownerConfirmation.signature
      })
      expect(notAskedFor).toEqual([])
    })

    it('does not count a made-up approval towards the signatures of a fetched message', async () => {
      const { controller } = createPendingCountsController({
        accountStates,
        providers: { '1': provider }
      })
      await controller.initialLoadPromise
      jest
        .mocked(getMessage)
        .mockResolvedValueOnce(
          pendingMessage(SIGNED_HASH, [ownerConfirmation, madeUpApproval]) as any
        )

      const [message] = await controller.getMessagesByHash(SAFE_A as Hex, [
        { chainId: 1n, threshold: 2, messageHash: SIGNED_HASH }
      ])

      expect(message?.isConfirmed).toBe(false)
      expect(message?.confirmations).toEqual([ownerConfirmation])
    })
  })

  describe('while the wallet is locked', () => {
    it('does not update the other Safes', async () => {
      const { controller, accounts, keystoreState } = createPendingCountsController({
        accountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } }
      })
      await controller.initialLoadPromise
      keystoreState.isUnlocked = false

      await controller.updateOtherSafesPendingCounts(SAFE_A)

      expect(accounts.getOrFetchAccountStates).not.toHaveBeenCalled()
      expect(fetchAllPending).not.toHaveBeenCalled()
    })

    it('lets a background check fetch the pending counts of all Safes, the selected one included', async () => {
      const { controller, keystoreState } = createPendingCountsController({
        accountStates: {
          [SAFE_A]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } },
          [SAFE_B]: { '10': { isDeployed: true, threshold: 1, nonce: 3n } }
        }
      })
      await controller.initialLoadPromise
      keystoreState.isUnlocked = false

      await controller.updateOtherSafesPendingCounts(undefined, { isBackgroundCheck: true })

      expect(jest.mocked(fetchAllPending).mock.calls).toEqual([
        [[{ chainId: 1n, threshold: 1, nonce: 0n }], SAFE_A],
        [[{ chainId: 10n, threshold: 1, nonce: 3n }], SAFE_B]
      ])
      expect(controller.pendingCountBySafe).toEqual({
        [SAFE_A]: { '1': 1 },
        [SAFE_B]: { '10': 1 }
      })
    })

    it('runs a background check after a regular update that stopped because of the lock', async () => {
      const { controller, keystoreState } = createPendingCountsController({
        accountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } }
      })
      await controller.initialLoadPromise
      keystoreState.isUnlocked = false

      const regularUpdate = controller.updateOtherSafesPendingCounts(SAFE_A)
      const backgroundCheck = controller.updateOtherSafesPendingCounts(SAFE_A, {
        isBackgroundCheck: true
      })
      await Promise.all([regularUpdate, backgroundCheck])

      expect(fetchAllPending).toHaveBeenCalledTimes(1)
      expect(controller.pendingCountBySafe[SAFE_B]).toEqual({ '1': 1 })
    })

    it('lets a background check fetch the pending txns of a Safe to update its counts', async () => {
      const { controller, keystoreState } = createPendingCountsController({ accountStates: {} })
      await controller.initialLoadPromise
      keystoreState.isUnlocked = false

      await controller.fetchPending(SAFE_A as Hex, [{ chainId: 1n, threshold: 1, nonce: 0n }], {
        isBackgroundCheck: true
      })

      expect(fetchAllPending).toHaveBeenCalledTimes(1)
      expect(controller.pendingCountBySafe[SAFE_A]).toEqual({ '1': 1 })
    })

    it('BUG: lets background checks waiting for the same update share one run', async () => {
      const { controller, keystoreState } = createPendingCountsController({
        accountStates: { [SAFE_B]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } }
      })
      await controller.initialLoadPromise
      keystoreState.isUnlocked = false

      const regularUpdate = controller.updateOtherSafesPendingCounts(SAFE_A)
      const backgroundChecks = [1, 2].map(() =>
        controller.updateOtherSafesPendingCounts(SAFE_A, { isBackgroundCheck: true })
      )
      await Promise.all([regularUpdate, ...backgroundChecks])

      expect(fetchAllPending).toHaveBeenCalledTimes(1)
    })

    it.each([['accounts' as const], ['keys' as const]])(
      'BUG: lets a background check started before the %s load fetch all Safes once they load',
      async (loadingLater) => {
        const { controller, keystoreState, finishLoading } = createPendingCountsController({
          accountStates: {
            [SAFE_A]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } },
            [SAFE_B]: { '10': { isDeployed: true, threshold: 1, nonce: 3n } }
          },
          loadingLater: [loadingLater]
        })
        // the app starts locked when the system wakes it for a background check
        keystoreState.isUnlocked = false

        const backgroundCheck = controller.updateOtherSafesPendingCounts(undefined, {
          isBackgroundCheck: true
        })
        // gives the check time to pick the Safes, as it would while the storage is slow
        await new Promise((resolve) => {
          setTimeout(resolve, 0)
        })
        finishLoading()
        await backgroundCheck

        expect(controller.pendingCountBySafe).toEqual({
          [SAFE_A]: { '1': 1 },
          [SAFE_B]: { '10': 1 }
        })
      }
    )

    it('BUG: lets the selected Safe be fetched again right after a background check', async () => {
      const { controller, keystoreState } = createPendingCountsController({
        accountStates: { [SAFE_A]: { '1': { isDeployed: true, threshold: 1, nonce: 0n } } }
      })
      await controller.initialLoadPromise
      keystoreState.isUnlocked = false

      await controller.updateOtherSafesPendingCounts(undefined, { isBackgroundCheck: true })

      // a background check builds no requests, so unlocking must fetch the selected Safe again
      expect(controller.shouldSkipFetchPending(SAFE_A)).toBe(false)
      // the counts it got are still fresh for the other Safes' updates
      await controller.updateOtherSafesPendingCounts(undefined, { isBackgroundCheck: true })
      expect(fetchAllPending).toHaveBeenCalledTimes(1)
    })

    it('stops before the next Safe request when it gets locked midway', async () => {
      const { controller, keystoreState } = createPendingCountsController({
        accountStates: {
          [SAFE_B]: {
            '1': { isDeployed: true, threshold: 1, nonce: 0n },
            '10': { isDeployed: true, threshold: 1, nonce: 0n }
          }
        }
      })
      await controller.initialLoadPromise
      jest.mocked(fetchAllPending).mockImplementationOnce(async (networks) => {
        keystoreState.isUnlocked = false
        return pendingResponse(networks[0]!.chainId, 1, []) as any
      })

      await controller.updateOtherSafesPendingCounts(SAFE_A)

      expect(fetchAllPending).toHaveBeenCalledTimes(1)
    })

    it('does not fetch the pending txns and does not mark the Safe as fetched', async () => {
      const { controller, keystoreState } = createPendingCountsController({ accountStates: {} })
      await controller.initialLoadPromise
      keystoreState.isUnlocked = false

      const result = await controller.fetchPending(SAFE_A as Hex, [
        { chainId: 1n, threshold: 1, nonce: 0n }
      ])

      expect(result).toBe(null)
      expect(fetchAllPending).not.toHaveBeenCalled()
      // so the first fetch after unlocking is not skipped
      expect(controller.shouldSkipFetchPending(SAFE_A)).toBe(false)
    })

    it('does not fetch the executed txns or the messages', async () => {
      const { controller, keystoreState } = createPendingCountsController({ accountStates: {} })
      await controller.initialLoadPromise
      keystoreState.isUnlocked = false

      await expect(
        controller.fetchExecuted(SAFE_A as Hex, [{ chainId: 1n, minNonce: 0 }])
      ).resolves.toEqual([])
      await expect(
        controller.getMessagesByHash(SAFE_A as Hex, [
          { chainId: 1n, threshold: 1, messageHash: '0x01' }
        ])
      ).resolves.toEqual([])
      expect(fetchExecutedTransactions).not.toHaveBeenCalled()
      expect(getMessage).not.toHaveBeenCalled()
    })
  })
})

describe('SafeController sharing Safe message signatures', () => {
  beforeEach(() => {
    jest.mocked(addMessage).mockReset()
    jest.mocked(addMessageSignature).mockReset()
  })

  it('adds the message with its first signature to the Safe API', async () => {
    const controller = createController([1n])

    await controller.addMsgToSafeGlobal({
      chainId: 1n,
      safeAddr: SAFE_A as Hex,
      message: 'Sign in to the app',
      signature: '0x01',
      origin: 'app'
    })

    expect(addMessage).toHaveBeenCalledWith(1n, SAFE_A, 'Sign in to the app', '0x01', 'app')
  })

  it('adds another owner signature to the Safe API', async () => {
    const controller = createController([1n])

    await controller.addSigToSafeGlobal({ chainId: 1n, messageHash: '0x01', signature: '0x02' })

    expect(addMessageSignature).toHaveBeenCalledWith(1n, '0x01', '0x02')
  })

  it('resolves when adding a message to the Safe API times out', async () => {
    const controller = createController([1n])
    jest.useFakeTimers()
    jest.mocked(addMessage).mockImplementation(() => new Promise(() => undefined))
    const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined)

    try {
      const addMessagePromise = controller.addMsgToSafeGlobal({
        chainId: 1n,
        safeAddr: SAFE_A as Hex,
        message: 'Sign in to the app',
        signature: '0x01'
      })

      await jest.advanceTimersByTimeAsync(SAFE_API_TIMEOUT_MS)

      await expect(addMessagePromise).resolves.toBeUndefined()
      expect(consoleLogSpy).toHaveBeenCalledWith(
        'failed to send message to Safe Global: ',
        new Error(`Safe API: add message timed out after ${SAFE_API_TIMEOUT_MS}ms`)
      )
    } finally {
      consoleLogSpy.mockRestore()
      jest.useRealTimers()
    }
  })
})

describe('SafeController destroy', () => {
  it('stops listening to the Safe API setting, once only', () => {
    const unsubscribe = jest.fn()
    const onUpdateSpy = jest.spyOn(featureFlags, 'onUpdate').mockReturnValue(unsubscribe)

    try {
      const controller = createController([1n])

      controller.destroy()
      // a second call must not remove another listener of the feature flags
      controller.destroy()

      expect(unsubscribe).toHaveBeenCalledTimes(1)
    } finally {
      onUpdateSpy.mockRestore()
    }
  })
})
