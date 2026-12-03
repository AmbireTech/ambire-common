import { Account } from '@/interfaces/account'

import { suppressConsole } from '../../../test/helpers/console'
import { makeMainController } from '../../../test/helpers/mainController'
import { waitForFnToBeCalledAndExecuted } from '../../../test/recurringTimeout'
import {
  ACTIVITY_REFRESH_INTERVAL,
  SAFE_MESSAGES_RESOLVE_ACTIVE_INTERVAL,
  SAFE_RESOLVE_INACTIVE_INTERVAL,
  SAFE_RESOLVE_MAX_INACTIVE_INTERVAL,
  TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL,
  TRENDING_TOKENS_FAILED_UPDATE_INTERVAL,
  TRENDING_TOKENS_INACTIVE_UPDATE_INTERVAL
} from '../../consts/intervals'
import { SubmittedAccountOp } from '../../libs/accountOp/submittedAccountOp'
import { SwapProviderParallelExecutor } from '../../services/swapIntegrators/swapProviderParallelExecutor'
import wait from '../../utils/wait'
import EventEmitter from '../eventEmitter/eventEmitter'
import { MainController } from '../main/main'
import { MAX_TRENDING_TOKENS_FAILED_RETRIES } from './continuousUpdates'

const accounts: Account[] = [
  {
    addr: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
    associatedKeys: ['0xd6e371526cdaeE04cd8AF225D42e37Bc14688D9E'],
    creation: {
      factoryAddr: '0xBf07a0Df119Ca234634588fbDb5625594E2a5BCA',
      bytecode:
        '0x7f28d4ea8f825adb036e9b306b2269570e63d2aa5bd10751437d98ed83551ba1cd7fa57498058891e98f45f8abb85dafbcd30f3d8b3ab586dfae2e0228bbb1de7018553d602d80604d3d3981f3363d3d373d3d3d363d732a2b85eb1054d6f0c6c2e37da05ed3e5fea684ef5af43d82803e903d91602b57fd5bf3',
      salt: '0x0000000000000000000000000000000000000000000000000000000000000001'
    },
    initialPrivileges: [],
    preferences: {
      label: '',
      pfp: ''
    }
  },
  {
    addr: '0x6C0937c7a04487573673a47F22E4Af9e96b91ecd',
    associatedKeys: ['0xfF3f6D14DF43c112aB98834Ee1F82083E07c26BF'],
    creation: {
      factoryAddr: '0xBf07a0Df119Ca234634588fbDb5625594E2a5BCA',
      bytecode:
        '0x7f1e7646e4695bead8bb0596679b0caf3a7ff6c4e04d2ad79103c8fa61fb6337f47fa57498058891e98f45f8abb85dafbcd30f3d8b3ab586dfae2e0228bbb1de7018553d602d80604d3d3981f3363d3d373d3d3d363d732a2b85eb1054d6f0c6c2e37da05ed3e5fea684ef5af43d82803e903d91602b57fd5bf3',
      salt: '0x0000000000000000000000000000000000000000000000000000000000000001'
    },
    initialPrivileges: [],
    preferences: {
      label: '',
      pfp: ''
    }
  },
  {
    addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
    associatedKeys: [],
    creation: {
      factoryAddr: '0xBf07a0Df119Ca234634588fbDb5625594E2a5BCA',
      bytecode:
        '0x7f00000000000000000000000000000000000000000000000000000000000000017f02c94ba85f2ea274a3869293a0a9bf447d073c83c617963b0be7c862ec2ee44e553d602d80604d3d3981f3363d3d373d3d3d363d732a2b85eb1054d6f0c6c2e37da05ed3e5fea684ef5af43d82803e903d91602b57fd5bf3',
      salt: '0x2ee01d932ede47b0b2fb1b6af48868de9f86bfc9a5be2f0b42c0111cf261d04c'
    },
    initialPrivileges: [],
    preferences: {
      label: '',
      pfp: ''
    }
  }
]

const submittedAccountOp = {
  accountAddr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
  signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
  gasLimit: null,
  gasFeePayment: {
    isGasTank: false,
    paidBy: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
    inToken: '0x0000000000000000000000000000000000000000',
    amount: 1n,
    simulatedGasLimit: 1n,
    gasPrice: 1n
  },
  chainId: 1n,
  nonce: 225n,
  signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
  calls: [
    {
      to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
      value: BigInt(0),
      data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
    }
  ],
  txnId: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb',
  status: 'broadcasted-but-not-confirmed',
  identifiedBy: {
    type: 'Transaction',
    identifier: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb'
  }
} as SubmittedAccountOp

const prepareTest = async () => {
  jest.spyOn(SwapProviderParallelExecutor.prototype, 'getSupportedChains').mockResolvedValue([])
  const { mainCtrl } = await makeMainController(
    async (storageCtrl) => {
      await storageCtrl.set('accounts', accounts)
      await storageCtrl.set('selectedAccount', '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8')
    },
    { skipContinuousUpdates: false, awaitInitialLoad: false }
  )
  mainCtrl.portfolio.updateSelectedAccount = jest.fn().mockResolvedValue(undefined)
  mainCtrl.updateSelectedAccountPortfolio = jest.fn().mockImplementation(async () => {
    await wait(500)
  })
  mainCtrl.domains.reverseLookup = jest.fn().mockResolvedValue(undefined)
  mainCtrl.accounts.updateAccountState = jest.fn().mockImplementation(async () => {
    await wait(500)
  })
  mainCtrl.updateAccountsOpsStatuses = jest.fn().mockResolvedValue({ newestOpTimestamp: 0 })
  mainCtrl.dapps.updateTrendingTokens = jest.fn().mockResolvedValue(undefined)

  return { mainCtrl }
}

const waitForMainCtrlReady = async (mainCtrl: MainController) => {
  await jest.advanceTimersByTimeAsync(0)

  while (!mainCtrl.isReady) {
    await jest.advanceTimersByTimeAsync(20)
  }
}

const waitForContinuousUpdatesCtrlReady = async (mainCtrl: MainController) => {
  await jest.advanceTimersByTimeAsync(0)

  while (mainCtrl.continuousUpdates!.initialLoadPromise) {
    await jest.advanceTimersByTimeAsync(20)
  }
}

const waitForAccountStatesInitialLoad = async (mainCtrl: MainController) => {
  await jest.advanceTimersByTimeAsync(0)

  while (mainCtrl.accounts.accountStateInitialLoadPromise) {
    await jest.advanceTimersByTimeAsync(20)
  }
}

describe('ContinuousUpdatesController intervals', () => {
  let restoreFunc: any
  beforeEach(() => {
    jest.useFakeTimers()
    const { restore } = suppressConsole()

    restoreFunc = restore
  })
  afterEach(() => {
    jest.clearAllTimers()
    jest.useRealTimers()
    restoreFunc()
  })

  test('should run updatePortfolioInterval', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)
    await waitForAccountStatesInitialLoad(mainCtrl)

    jest.spyOn(mainCtrl.continuousUpdates!.updatePortfolioInterval, 'restart')
    mainCtrl.ui.addView({ id: '1', type: 'popup', currentRoute: 'dashboard', isReady: true })
    await jest.advanceTimersByTimeAsync(0)
    expect(mainCtrl.continuousUpdates!.updatePortfolioInterval.restart).toHaveBeenCalled()
    const updateSelectedAccountPortfolioSpy = jest.spyOn(mainCtrl, 'updateSelectedAccountPortfolio')
    const initialFnExecutionsCount =
      mainCtrl.continuousUpdates!.updatePortfolioInterval.fnExecutionsCount
    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.updatePortfolioInterval)
    expect(mainCtrl.continuousUpdates!.updatePortfolioInterval.fnExecutionsCount).toBe(
      initialFnExecutionsCount + 1
    )
    const updateSelectedAccountCalledTimes = updateSelectedAccountPortfolioSpy.mock.calls.length
    expect(mainCtrl.continuousUpdates!.updatePortfolioInterval.fnExecutionsCount).toBe(
      initialFnExecutionsCount + 1
    )
    expect(updateSelectedAccountPortfolioSpy).toHaveBeenCalledTimes(
      updateSelectedAccountCalledTimes
    ) // tests the branching in the updatePortfolio func
    mainCtrl.ui.removeView('1')
    await jest.advanceTimersByTimeAsync(0)
    // Only once because the extension is locked
    expect(mainCtrl.continuousUpdates!.updatePortfolioInterval.restart).toHaveBeenCalledTimes(1)
    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.updatePortfolioInterval)
    expect(mainCtrl.continuousUpdates!.updatePortfolioInterval.fnExecutionsCount).toBe(
      initialFnExecutionsCount + 2
    )
    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.updatePortfolioInterval)
    expect(mainCtrl.continuousUpdates!.updatePortfolioInterval.fnExecutionsCount).toBe(
      initialFnExecutionsCount + 3
    )
  })

  test('should run accountsOpsStatusesInterval', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForMainCtrlReady(mainCtrl)

    jest.spyOn(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval, 'start')
    jest.spyOn(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval, 'stop')

    await mainCtrl.activity.addAccountOp(submittedAccountOp)
    await jest.advanceTimersByTimeAsync(0)

    const initialFnExecutionsCount =
      mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.fnExecutionsCount

    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.start).toHaveBeenCalled()
    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval)
    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.fnExecutionsCount).toBe(
      initialFnExecutionsCount + 1
    )
    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval)
    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.fnExecutionsCount).toBe(
      initialFnExecutionsCount + 2
    )
    jest
      .spyOn(mainCtrl.activity, 'broadcastedButNotConfirmed', 'get')
      .mockReturnValue(Object.fromEntries(mainCtrl.accounts.accounts.map((a) => [a.addr, []])))
    // @ts-expect-error no-desc
    mainCtrl.activity.emitUpdate()
    await jest.advanceTimersByTimeAsync(0)
    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.stop).toHaveBeenCalled()
  })

  test('should gradually slow accountsOpsStatusesInterval from the network refresh interval', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForMainCtrlReady(mainCtrl)

    const network = mainCtrl.networks.networks.find(
      ({ chainId }) => chainId === submittedAccountOp.chainId
    )!
    network.refreshInterval = 500

    await mainCtrl.activity.addAccountOp(submittedAccountOp)
    await jest.advanceTimersByTimeAsync(0)

    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.currentTimeout).toBe(500)

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval)
    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.currentTimeout).toBe(1500)

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval)
    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.currentTimeout).toBe(2500)

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval)
    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.currentTimeout).toBe(3500)

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval)
    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.currentTimeout).toBe(4500)

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval)
    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.currentTimeout).toBe(
      ACTIVITY_REFRESH_INTERVAL
    )

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval)
    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.currentTimeout).toBe(
      ACTIVITY_REFRESH_INTERVAL
    )

    mainCtrl.continuousUpdates!.restartAccountsOpsStatusesInterval()
    await jest.advanceTimersByTimeAsync(0)
    expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.currentTimeout).toBe(500)
  })
  ;[undefined, 0, -1, ACTIVITY_REFRESH_INTERVAL + 1000].forEach((refreshInterval) => {
    test(`should use ACTIVITY_REFRESH_INTERVAL for an invalid or too large network refresh interval: ${refreshInterval}`, async () => {
      const { mainCtrl } = await prepareTest()
      await waitForMainCtrlReady(mainCtrl)

      const network = mainCtrl.networks.networks.find(
        ({ chainId }) => chainId === submittedAccountOp.chainId
      )!
      network.refreshInterval = refreshInterval

      await mainCtrl.activity.addAccountOp(submittedAccountOp)
      await jest.advanceTimersByTimeAsync(0)

      expect(mainCtrl.continuousUpdates!.accountsOpsStatusesInterval.currentTimeout).toBe(
        ACTIVITY_REFRESH_INTERVAL
      )
    })
  })

  test('should sync the Privacy Pools accounts with the portfolio update only while a view is open', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)
    await waitForAccountStatesInitialLoad(mainCtrl)
    const { updatePortfolioInterval } = mainCtrl.continuousUpdates!
    const syncInBackground = jest
      .spyOn(mainCtrl.privacyPools, 'syncInBackground')
      .mockResolvedValue(undefined)

    mainCtrl.ui.addView({ id: '1', type: 'popup', currentRoute: 'dashboard', isReady: true })
    await jest.advanceTimersByTimeAsync(0)
    await waitForFnToBeCalledAndExecuted(updatePortfolioInterval)
    expect(syncInBackground).toHaveBeenCalledTimes(1)

    // The interval goes on with the last view closed, but a sync is much heavier than a portfolio
    // update, so it is not run then
    mainCtrl.ui.removeView('1')
    await jest.advanceTimersByTimeAsync(0)
    const executionsCount = updatePortfolioInterval.fnExecutionsCount
    await waitForFnToBeCalledAndExecuted(updatePortfolioInterval)
    expect(updatePortfolioInterval.fnExecutionsCount).toBe(executionsCount + 1)
    expect(syncInBackground).toHaveBeenCalledTimes(1)
  })

  test('should run updateAccountStateLatest', async () => {
    const { mainCtrl } = await prepareTest()

    jest.spyOn(mainCtrl.continuousUpdates!.accountStateLatestInterval, 'restart')

    await waitForContinuousUpdatesCtrlReady(mainCtrl)

    const initialAccountStateLatestFnExecutionsCount =
      mainCtrl.continuousUpdates!.accountStateLatestInterval.fnExecutionsCount

    expect(mainCtrl.continuousUpdates!.accountStateLatestInterval.running).toBe(true)

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.accountStateLatestInterval)
    expect(mainCtrl.continuousUpdates!.accountStateLatestInterval.fnExecutionsCount).toBe(
      initialAccountStateLatestFnExecutionsCount + 1
    )
    const mockAccountOp = new EventEmitter() as any
    mockAccountOp.signAndBroadcastPromise = new Promise(() => {})
    mockAccountOp.broadcastStatus = 'SUCCESS'
    jest.spyOn(mainCtrl.requests, 'currentUserRequest', 'get').mockReturnValue({
      kind: 'calls',
      signAccountOp: mockAccountOp
    } as any)
    // @ts-expect-error — need synchronous emit here; forceEmitUpdate is async and won't resolve with fake timers
    mainCtrl.requests.emitUpdate()
    mockAccountOp.emitUpdate()
    await jest.advanceTimersByTimeAsync(0)
    expect(mainCtrl.continuousUpdates!.accountStateLatestInterval.restart).toHaveBeenCalledTimes(1)
    expect(mainCtrl.continuousUpdates!.accountStateLatestInterval.running).toBe(true)
  })

  test('should run fastAccountStateReFetchTimeout', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)
    await waitForAccountStatesInitialLoad(mainCtrl)

    jest.spyOn(mainCtrl.continuousUpdates!.fastAccountStateReFetchTimeout, 'start')
    mainCtrl.continuousUpdates!.accountStateLatestInterval.start = jest
      .fn()
      .mockResolvedValue(undefined)
    mainCtrl.continuousUpdates!.accountStateLatestInterval.restart = jest
      .fn()
      .mockResolvedValue(undefined)

    // ensure there is at least one provider that is not working
    mainCtrl.providers.providers[1]!.isWorking = false
    mainCtrl.providers.providers[137]!.isWorking = true
    mainCtrl.ui.addView({ id: '1', type: 'popup', currentRoute: 'dashboard', isReady: true })
    const initialFnExecutionsCount =
      mainCtrl.continuousUpdates!.fastAccountStateReFetchTimeout.fnExecutionsCount
    expect(mainCtrl.continuousUpdates!.fastAccountStateReFetchTimeout.start).toHaveBeenCalledTimes(
      1
    )
    expect(mainCtrl.continuousUpdates!.fastAccountStateReFetchTimeout.fnExecutionsCount).toBe(
      initialFnExecutionsCount
    )
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.fastAccountStateReFetchTimeout)
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()

    expect(mainCtrl.continuousUpdates!.fastAccountStateReFetchTimeout.fnExecutionsCount).toBe(
      initialFnExecutionsCount + 1
    )
    // @ts-expect-error no-desc no-desc
    mainCtrl.providers.emitUpdate()
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.fastAccountStateReFetchTimeout)
    expect(mainCtrl.continuousUpdates!.fastAccountStateReFetchTimeout.fnExecutionsCount).toBe(
      initialFnExecutionsCount + 2
    )
  })

  test('backs off the trending interval on failure and recovers on success', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)

    const interval = mainCtrl.continuousUpdates!.updateTrendingTokensInterval
    // No view is open, so the interval runs at the inactive cadence.
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_INACTIVE_UPDATE_INTERVAL)

    // Next fetch fails → back off to the 1-minute failed-retry cadence.
    ;(mainCtrl.dapps.updateTrendingTokens as jest.Mock).mockRejectedValueOnce(new Error('boom'))
    await waitForFnToBeCalledAndExecuted(interval)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_FAILED_UPDATE_INTERVAL)

    // The following fetch succeeds → recover the inactive cadence (still no view open).
    await waitForFnToBeCalledAndExecuted(interval)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_INACTIVE_UPDATE_INTERVAL)
  })

  test('gives up on the fast trending retry cadence after too many consecutive failures', async () => {
    const { restore } = suppressConsole()
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)

    const interval = mainCtrl.continuousUpdates!.updateTrendingTokensInterval
    const updateSpy = mainCtrl.dapps.updateTrendingTokens as jest.Mock
    updateSpy.mockRejectedValue(new Error('boom'))
    updateSpy.mockClear()

    // Failures below the max keep the 1-minute failed-retry cadence.
    for (let i = 0; i < MAX_TRENDING_TOKENS_FAILED_RETRIES - 1; i++) {
      await waitForFnToBeCalledAndExecuted(interval)
      expect(interval.currentTimeout).toBe(TRENDING_TOKENS_FAILED_UPDATE_INTERVAL)
    }

    // The last allowed retry fails too → stop hammering the API and fall back to the normal
    // (inactive, as no view is open) cadence.
    await waitForFnToBeCalledAndExecuted(interval)
    expect(updateSpy).toHaveBeenCalledTimes(MAX_TRENDING_TOKENS_FAILED_RETRIES)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_INACTIVE_UPDATE_INTERVAL)

    // A later success recovers the same normal cadence and resets the retry counter, so the fast
    // cadence is used again on the next failure.
    updateSpy.mockResolvedValueOnce(undefined)
    await waitForFnToBeCalledAndExecuted(interval)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_INACTIVE_UPDATE_INTERVAL)
    await waitForFnToBeCalledAndExecuted(interval)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_FAILED_UPDATE_INTERVAL)

    restore()
  })

  test('switches the trending interval to the active cadence while a view is open', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)

    const interval = mainCtrl.continuousUpdates!.updateTrendingTokensInterval
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_INACTIVE_UPDATE_INTERVAL)

    jest.spyOn(interval, 'restart')
    mainCtrl.ui.addView({ id: '1', type: 'popup', currentRoute: 'dashboard', isReady: true })
    await jest.advanceTimersByTimeAsync(0)
    expect(interval.restart).toHaveBeenCalledWith({
      timeout: TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL,
      runImmediately: true
    })
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL)

    mainCtrl.ui.removeView('1')
    await jest.advanceTimersByTimeAsync(0)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_INACTIVE_UPDATE_INTERVAL)
  })

  test('fetches trending tokens once when the first view opens while the first fetch still runs', async () => {
    const { mainCtrl } = await prepareTest()
    const updateSpy = mainCtrl.dapps.updateTrendingTokens as jest.Mock
    // Slow enough for the view to open while the fetch from the initial load still runs
    updateSpy.mockImplementation(() => wait(1000))
    await waitForContinuousUpdatesCtrlReady(mainCtrl)
    await jest.advanceTimersByTimeAsync(100)
    expect(updateSpy).toHaveBeenCalledTimes(1)

    mainCtrl.ui.addView({ id: '1', type: 'popup', currentRoute: 'dashboard', isReady: true })
    await jest.advanceTimersByTimeAsync(2000)

    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(mainCtrl.continuousUpdates!.updateTrendingTokensInterval.currentTimeout).toBe(
      TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL
    )
  })

  test('skips the trending fetch when the last update is still fresh', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)

    const interval = mainCtrl.continuousUpdates!.updateTrendingTokensInterval
    const updateSpy = mainCtrl.dapps.updateTrendingTokens as jest.Mock
    // Pretend trending was just refreshed. Resolved on every read, as the fake timers advance the
    // clock by the whole interval while waiting for the scheduled run below.
    jest
      .spyOn(mainCtrl.dapps, 'trendingTokensUpdatedAt', 'get')
      .mockImplementation(() => Date.now())
    updateSpy.mockClear()

    // Becoming active triggers an immediate refresh, but the freshness guard skips the fetch.
    mainCtrl.ui.addView({ id: '1', type: 'popup', currentRoute: 'dashboard', isReady: true })
    await waitForFnToBeCalledAndExecuted(interval)
    expect(updateSpy).not.toHaveBeenCalled()
  })

  describe('Safe message checks', () => {
    const SAFE_ADDR = accounts[2]!.addr
    const safeCreation = {
      factoryAddr: '0x',
      singleton: '0x',
      setupData: '0x',
      saltNonce: '0x'
    } as const

    const prepareSafeMessageTest = async () => {
      const { mainCtrl } = await prepareTest()
      await waitForContinuousUpdatesCtrlReady(mainCtrl)

      const safeAccount = { ...accounts[2]!, safeCreation }
      // The stored account is made a Safe too, as every accounts update replaces the selected
      // account with the stored one, which would stop the checks after the first one
      mainCtrl.accounts.accounts = mainCtrl.accounts.accounts.map((account) =>
        account.addr === SAFE_ADDR ? safeAccount : account
      )
      mainCtrl.selectedAccount.account = safeAccount
      // opening a view fetches the pending Safe txns too, which is not under test here
      jest.spyOn(mainCtrl, 'fetchSafeTxns').mockResolvedValue()
      const isUnlockedSpy = jest.spyOn(mainCtrl.keystore, 'isUnlocked', 'get').mockReturnValue(true)
      jest
        .spyOn(mainCtrl.accounts, 'getOrFetchAccountStates')
        .mockResolvedValue({ '1': { isDeployed: true, threshold: 3, nonce: 0n } } as any)
      mainCtrl.requests.userRequests = [
        {
          id: 'safe-message-request',
          kind: 'message',
          dappPromises: [],
          meta: { accountAddr: SAFE_ADDR, chainId: 1n, hash: '0x01', signed: [SAFE_ADDR] }
        } as any
      ]
      const getMessagesByHashSpy = jest
        .spyOn(mainCtrl.safe, 'getMessagesByHash')
        .mockResolvedValue([
          { messageHash: '0x01', confirmations: [{}], isConfirmed: false } as any
        ])

      return {
        mainCtrl,
        interval: mainCtrl.continuousUpdates!.safeGlobalMessageInterval,
        isUnlockedSpy,
        getMessagesByHashSpy
      }
    }

    test('keeps checking while no wallet window is open, slower, and slows down further while nothing changes', async () => {
      const { interval, getMessagesByHashSpy } = await prepareSafeMessageTest()

      const timeoutsAfterEachCheck: number[] = []
      for (let i = 0; i < 6; i++) {
        await waitForFnToBeCalledAndExecuted(interval)
        timeoutsAfterEachCheck.push(interval.currentTimeout)
      }

      expect(getMessagesByHashSpy).toHaveBeenCalledTimes(6)
      expect(timeoutsAfterEachCheck).toEqual([
        SAFE_RESOLVE_INACTIVE_INTERVAL,
        SAFE_RESOLVE_INACTIVE_INTERVAL,
        SAFE_RESOLVE_INACTIVE_INTERVAL,
        SAFE_RESOLVE_INACTIVE_INTERVAL * 2,
        SAFE_RESOLVE_INACTIVE_INTERVAL * 4,
        SAFE_RESOLVE_MAX_INACTIVE_INTERVAL
      ])
    })

    test('goes back to the base interval once another owner signs', async () => {
      const { interval, getMessagesByHashSpy } = await prepareSafeMessageTest()
      for (let i = 0; i < 5; i++) await waitForFnToBeCalledAndExecuted(interval)
      expect(interval.currentTimeout).toBeGreaterThan(SAFE_RESOLVE_INACTIVE_INTERVAL)

      getMessagesByHashSpy.mockResolvedValue([
        { messageHash: '0x01', confirmations: [{}, {}], isConfirmed: false } as any
      ])
      await waitForFnToBeCalledAndExecuted(interval)

      expect(interval.currentTimeout).toBe(SAFE_RESOLVE_INACTIVE_INTERVAL)
    })

    test('goes back to the fast interval when a wallet window opens', async () => {
      const { mainCtrl, interval } = await prepareSafeMessageTest()
      for (let i = 0; i < 5; i++) await waitForFnToBeCalledAndExecuted(interval)
      expect(interval.currentTimeout).toBeGreaterThan(SAFE_MESSAGES_RESOLVE_ACTIVE_INTERVAL)

      mainCtrl.ui.addView({ id: '1', type: 'popup', currentRoute: 'dashboard', isReady: true })
      await jest.advanceTimersByTimeAsync(0)
      expect(interval.currentTimeout).toBe(SAFE_MESSAGES_RESOLVE_ACTIVE_INTERVAL)

      await waitForFnToBeCalledAndExecuted(interval)
      // with a window open, it stays on the fast interval until checks keep finding nothing new
      expect(interval.currentTimeout).toBe(SAFE_MESSAGES_RESOLVE_ACTIVE_INTERVAL)
    })

    test('does not restart a check that is still running when a wallet window opens', async () => {
      const { mainCtrl, interval, getMessagesByHashSpy } = await prepareSafeMessageTest()
      for (let i = 0; i < 5; i++) await waitForFnToBeCalledAndExecuted(interval)
      expect(interval.currentTimeout).toBeGreaterThan(SAFE_MESSAGES_RESOLVE_ACTIVE_INTERVAL)

      let finishCheck: (() => void) | undefined
      getMessagesByHashSpy.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishCheck = () =>
              resolve([{ messageHash: '0x01', confirmations: [{}], isConfirmed: false } as any])
          })
      )
      const restartSpy = jest.spyOn(interval, 'restart')
      await jest.advanceTimersByTimeAsync(interval.currentTimeout)
      expect(interval.promise).toBeDefined()

      mainCtrl.ui.addView({ id: '1', type: 'popup', currentRoute: 'dashboard', isReady: true })
      await jest.advanceTimersByTimeAsync(0)
      // a restart would let the next check start while this one is still running
      expect(restartSpy).not.toHaveBeenCalled()

      if (!finishCheck) throw new Error('The Safe message check did not start')
      finishCheck()
      while (interval.promise) await jest.advanceTimersByTimeAsync(1)

      // the check that was running picks the fast interval by itself
      expect(interval.currentTimeout).toBe(SAFE_MESSAGES_RESOLVE_ACTIVE_INTERVAL)
      expect(getMessagesByHashSpy).toHaveBeenCalledTimes(6)
    })

    test('does not ask the Safe API about messages while the wallet is locked', async () => {
      const { interval, isUnlockedSpy, getMessagesByHashSpy } = await prepareSafeMessageTest()
      isUnlockedSpy.mockReturnValue(false)

      await waitForFnToBeCalledAndExecuted(interval)

      expect(getMessagesByHashSpy).not.toHaveBeenCalled()
    })
  })
})
