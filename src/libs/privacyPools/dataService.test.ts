import { afterEach, describe, expect, jest, test } from '@jest/globals'
import { createSagaLogSource } from '@kohaku-eth/privacy-pools'
import type { EthereumProvider, TxLog } from '@kohaku-eth/provider'

import { PRIVACY_POOLS_SAGA_READ_TIMEOUT } from '../../consts/privacyPools'
import { createPrivacyPoolsDataService } from './dataService'

/** Keeps the log source each data service is built with, so a test can read through it. */
jest.mock('@kohaku-eth/privacy-pools', () => ({
  createSagaLogSource: jest.fn(),
  DataService: class {
    getLogs: unknown

    constructor({ getLogs }: { getLogs: unknown }) {
      this.getLogs = getLogs
    }
  }
}))

const POOL_ADDRESS = '0xf241d57c6debae225c0f2e6ea1529373c9a9c9fb'
const RPC_LOG: TxLog = { blockNumber: 1n, topics: [], data: '0x', address: POOL_ADDRESS }
const SAGA_LOG: TxLog = { blockNumber: 2n, topics: [], data: '0x', address: POOL_ADDRESS }

/** Keeps the thread busy, as checking and decoding a large history does on a slow phone. */
const blockThread = (ms: number) => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    // busy
  }
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
const LOGS_PARAMS = { address: POOL_ADDRESS, fromBlock: 0n, toBlock: 0n }

/** A CDN read that was accepted and never answers. */
const hang = () => new Promise<never>(() => {})

const createService = (getProviderLogs = jest.fn(async () => [RPC_LOG])) => {
  const provider = {
    getLogs: getProviderLogs,
    getBlockNumber: async () => 0n
  } as unknown as EthereumProvider
  const onSagaUnavailable = jest.fn()
  const servicePromise = createPrivacyPoolsDataService({
    provider,
    chainId: 1n,
    saga: { sourceUrl: 'https://saga.example/v2', chainId: 1n },
    onSagaUnavailable
  })

  return { servicePromise, onSagaUnavailable }
}

const getLogsOf = (dataService: unknown) =>
  (dataService as { getLogs: (params: typeof LOGS_PARAMS) => Promise<TxLog[]> }).getLogs

describe('createPrivacyPoolsDataService', () => {
  afterEach(() => jest.useRealTimers())

  test('reads from the provider when the CDN manifest gets no answer', async () => {
    jest.useFakeTimers()
    jest.mocked(createSagaLogSource).mockImplementation(hang)
    const { servicePromise, onSagaUnavailable } = createService()

    await jest.advanceTimersByTimeAsync(PRIVACY_POOLS_SAGA_READ_TIMEOUT)
    const { dataService, isSagaHydrated } = await servicePromise

    expect(isSagaHydrated).toBe(false)
    expect(onSagaUnavailable).toHaveBeenCalledTimes(1)
    await expect(getLogsOf(dataService)(LOGS_PARAMS)).resolves.toEqual([RPC_LOG])
  })

  test('moves to the provider for good once a CDN read gets no answer', async () => {
    jest.useFakeTimers()
    const sagaLogs = jest.fn(hang)
    jest.mocked(createSagaLogSource).mockResolvedValue(sagaLogs as any)
    const { servicePromise, onSagaUnavailable } = createService()
    const getLogs = getLogsOf((await servicePromise).dataService)

    const reading = getLogs(LOGS_PARAMS)
    await jest.advanceTimersByTimeAsync(PRIVACY_POOLS_SAGA_READ_TIMEOUT)

    await expect(reading).resolves.toEqual([RPC_LOG])
    await expect(getLogs(LOGS_PARAMS)).resolves.toEqual([RPC_LOG])
    expect(sagaLogs).toHaveBeenCalledTimes(1)
    expect(onSagaUnavailable).toHaveBeenCalledTimes(1)
  })

  test('stays on the CDN when reading it keeps the thread busy for longer than the timeout', async () => {
    // A shorter timeout, so the thread can stay busy past it in real time. Loaded on its own, with
    // the SDK mock of that module registry
    const shortTimeout = 2000
    let isolated: {
      createService: typeof createPrivacyPoolsDataService
      createSagaLogSource: jest.Mock
    } | null = null
    jest.isolateModules(() => {
      jest.doMock('../../consts/privacyPools', () => ({
        ...jest.requireActual<object>('../../consts/privacyPools'),
        PRIVACY_POOLS_SAGA_READ_TIMEOUT: shortTimeout
      }))
      isolated = {
        // A fresh module registry is reached only through require
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        createService: require('./dataService').createPrivacyPoolsDataService,
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        createSagaLogSource: require('@kohaku-eth/privacy-pools').createSagaLogSource
      }
    })
    const sagaLogs = jest.fn(async () => {
      await wait(10)
      blockThread(shortTimeout + 500)
      await wait(200)
      return [SAGA_LOG]
    })
    isolated!.createSagaLogSource.mockResolvedValue(sagaLogs as never)
    const onSagaUnavailable = jest.fn()
    const { dataService } = await isolated!.createService({
      provider: { getLogs: async () => [RPC_LOG], getBlockNumber: async () => 0n } as never,
      chainId: 1n,
      saga: { sourceUrl: 'https://saga.example/v2', chainId: 1n },
      onSagaUnavailable
    })
    const getLogs = getLogsOf(dataService)

    await expect(getLogs(LOGS_PARAMS)).resolves.toEqual([SAGA_LOG])
    expect(onSagaUnavailable).not.toHaveBeenCalled()
  })

  test('stays on the CDN when the provider fails on the blocks the CDN has not indexed', async () => {
    jest.useFakeTimers()
    const rpcError = new Error('RPC unavailable')
    let failuresLeft = 4
    const getProviderLogs = jest.fn(async () => {
      if (failuresLeft > 0) {
        failuresLeft -= 1
        throw rpcError
      }
      return [RPC_LOG]
    })
    // Like the SDK's reader, it hands the newest blocks to the provider
    const sagaLogs = jest.fn()
    jest.mocked(createSagaLogSource).mockImplementation(async ({ fallback }) => {
      sagaLogs.mockImplementation((params) => fallback(params as typeof LOGS_PARAMS))
      return sagaLogs as any
    })
    const { servicePromise, onSagaUnavailable } = createService(getProviderLogs)
    const getLogs = getLogsOf((await servicePromise).dataService)

    const reading = getLogs(LOGS_PARAMS)
    const failed = expect(reading).rejects.toBe(rpcError)
    await jest.advanceTimersByTimeAsync(PRIVACY_POOLS_SAGA_READ_TIMEOUT / 2)
    await failed

    await expect(getLogs(LOGS_PARAMS)).resolves.toEqual([RPC_LOG])
    expect(sagaLogs).toHaveBeenCalledTimes(2)
    expect(onSagaUnavailable).not.toHaveBeenCalled()
  })

  describe('a manifest that names a file the CDN no longer has', () => {
    // As the saga client throws it for a file its manifest names and the CDN answers with a 404
    const missingFileError = () =>
      Object.assign(new Error('chunk file not found: stale.hot.jsonl.gz'), {
        name: 'ChunkNotFoundError'
      })
    const staleSagaLogs = () => jest.fn(async () => Promise.reject(missingFileError()))

    test('reads with a fresh manifest, reopened once for the reads that hit it together', async () => {
      const staleLogs = staleSagaLogs()
      const freshLogs = jest.fn(async () => [SAGA_LOG])
      const openSaga = jest
        .mocked(createSagaLogSource)
        .mockReset()
        .mockResolvedValueOnce(staleLogs as any)
        .mockResolvedValueOnce(freshLogs as any)
      const getProviderLogs = jest.fn(async () => [RPC_LOG])
      const { servicePromise, onSagaUnavailable } = createService(getProviderLogs)
      const getLogs = getLogsOf((await servicePromise).dataService)

      await expect(Promise.all([getLogs(LOGS_PARAMS), getLogs(LOGS_PARAMS)])).resolves.toEqual([
        [SAGA_LOG],
        [SAGA_LOG]
      ])

      expect(openSaga).toHaveBeenCalledTimes(2)
      expect(staleLogs).toHaveBeenCalledTimes(2)
      expect(freshLogs).toHaveBeenCalledTimes(2)
      expect(getProviderLogs).not.toHaveBeenCalled()
      expect(onSagaUnavailable).not.toHaveBeenCalled()
    })

    test('moves to the provider when the reopened manifest names a missing file too', async () => {
      const openSaga = jest
        .mocked(createSagaLogSource)
        .mockReset()
        .mockImplementation(async () => staleSagaLogs() as any)
      const { servicePromise, onSagaUnavailable } = createService()
      const getLogs = getLogsOf((await servicePromise).dataService)

      await expect(getLogs(LOGS_PARAMS)).resolves.toEqual([RPC_LOG])
      await expect(getLogs(LOGS_PARAMS)).resolves.toEqual([RPC_LOG])

      // Opened, then reopened once: a sync does not keep refetching the manifest
      expect(openSaga).toHaveBeenCalledTimes(2)
      expect(onSagaUnavailable).toHaveBeenCalledTimes(1)
    })

    test('does not reopen the CDN for a read that failed for another reason', async () => {
      const sagaLogs = jest.fn(async () => Promise.reject(new Error('digest mismatch')))
      const openSaga = jest
        .mocked(createSagaLogSource)
        .mockReset()
        .mockResolvedValue(sagaLogs as any)
      const { servicePromise, onSagaUnavailable } = createService()
      const getLogs = getLogsOf((await servicePromise).dataService)

      await expect(getLogs(LOGS_PARAMS)).resolves.toEqual([RPC_LOG])

      expect(openSaga).toHaveBeenCalledTimes(1)
      expect(onSagaUnavailable).toHaveBeenCalledTimes(1)
    })

    test('reads from the provider when reopening the CDN fails', async () => {
      const openError = new Error('manifest signature does not match')
      jest
        .mocked(createSagaLogSource)
        .mockReset()
        .mockResolvedValueOnce(staleSagaLogs() as any)
        .mockRejectedValueOnce(openError)
      const { servicePromise, onSagaUnavailable } = createService()
      const getLogs = getLogsOf((await servicePromise).dataService)

      await expect(getLogs(LOGS_PARAMS)).resolves.toEqual([RPC_LOG])

      expect(onSagaUnavailable).toHaveBeenCalledWith(openError)
    })
  })
})
