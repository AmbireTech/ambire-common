import { Account } from '@/interfaces/account'

import { suppressConsole } from '../../../test/helpers/console'
import { makeMainController } from '../../../test/helpers/mainController'
import { waitForFnToBeCalledAndExecuted } from '../../../test/recurringTimeout'
import {
  ACTIVE_EXTENSION_PORTFOLIO_UPDATE_INTERVAL,
  ACTIVITY_REFRESH_INTERVAL,
  INACTIVE_EXTENSION_PORTFOLIO_UPDATE_INTERVAL,
  SAFE_MESSAGES_RESOLVE_ACTIVE_INTERVAL,
  SAFE_RESOLVE_INACTIVE_INTERVAL,
  SAFE_RESOLVE_MAX_INACTIVE_INTERVAL,
  TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL,
  TRENDING_TOKENS_FAILED_UPDATE_INTERVAL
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

// `requestExploreDownloads: false` is the state before the dashboard first renders, e.g. during
// onboarding
const prepareTest = async ({ requestExploreDownloads = true } = {}) => {
  jest.spyOn(SwapProviderParallelExecutor.prototype, 'getSupportedChains').mockResolvedValue([])
  const { mainCtrl } = await makeMainController(
    async (storageCtrl) => {
      await storageCtrl.set('accounts', accounts)
      await storageCtrl.set('selectedAccount', '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8')
    },
    { skipContinuousUpdates: false, awaitInitialLoad: false, requestExploreDownloads }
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

/** Locks or unlocks the wallet and emits it, as the keystore does */
const setIsUnlocked = (mainCtrl: MainController, isUnlocked: boolean) => {
  jest.spyOn(mainCtrl.keystore, 'isUnlocked', 'get').mockReturnValue(isUnlocked)
  // @ts-expect-error emitUpdate is protected, and the emit must be synchronous here
  mainCtrl.keystore.emitUpdate()
}

const openView = async (mainCtrl: MainController, id = '1') => {
  mainCtrl.ui.addView({ id, type: 'popup', currentRoute: 'dashboard', isReady: true })
  await jest.advanceTimersByTimeAsync(0)
}

const closeView = async (mainCtrl: MainController, id = '1') => {
  mainCtrl.ui.removeView(id)
  await jest.advanceTimersByTimeAsync(0)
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

  test('runs the portfolio timer while the wallet is unlocked, more often while a window is open', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)
    await waitForAccountStatesInitialLoad(mainCtrl)
    const updatePortfolioInterval = mainCtrl.continuousUpdates!.getTimer('portfolio')

    // Locked: nothing runs, with or without a window
    expect(updatePortfolioInterval.running).toBe(false)

    setIsUnlocked(mainCtrl, true)
    await jest.advanceTimersByTimeAsync(0)
    expect(updatePortfolioInterval.running).toBe(true)
    expect(updatePortfolioInterval.currentTimeout).toBe(
      INACTIVE_EXTENSION_PORTFOLIO_UPDATE_INTERVAL
    )

    const executionsCount = updatePortfolioInterval.fnExecutionsCount
    await jest.advanceTimersByTimeAsync(INACTIVE_EXTENSION_PORTFOLIO_UPDATE_INTERVAL - 1000)
    expect(updatePortfolioInterval.fnExecutionsCount).toBe(executionsCount)
    await jest.advanceTimersByTimeAsync(2000)
    expect(updatePortfolioInterval.fnExecutionsCount).toBe(executionsCount + 1)
    expect(mainCtrl.updateSelectedAccountPortfolio).toHaveBeenCalled()

    // Opening a window switches the interval without an extra update at once
    await openView(mainCtrl)
    expect(updatePortfolioInterval.running).toBe(true)
    expect(updatePortfolioInterval.currentTimeout).toBe(ACTIVE_EXTENSION_PORTFOLIO_UPDATE_INTERVAL)
    expect(updatePortfolioInterval.fnExecutionsCount).toBe(executionsCount + 1)
    await jest.advanceTimersByTimeAsync(ACTIVE_EXTENSION_PORTFOLIO_UPDATE_INTERVAL + 1000)
    expect(updatePortfolioInterval.fnExecutionsCount).toBe(executionsCount + 2)

    await closeView(mainCtrl)
    expect(updatePortfolioInterval.running).toBe(true)
    expect(updatePortfolioInterval.currentTimeout).toBe(
      INACTIVE_EXTENSION_PORTFOLIO_UPDATE_INTERVAL
    )

    setIsUnlocked(mainCtrl, false)
    expect(updatePortfolioInterval.running).toBe(false)

    // Nothing runs later either
    const lockedExecutionsCount = updatePortfolioInterval.fnExecutionsCount
    await jest.advanceTimersByTimeAsync(INACTIVE_EXTENSION_PORTFOLIO_UPDATE_INTERVAL * 2)
    expect(updatePortfolioInterval.fnExecutionsCount).toBe(lockedExecutionsCount)
  })

  test('runs the account state timer only while the wallet is unlocked and a window is open', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)
    await waitForAccountStatesInitialLoad(mainCtrl)
    const accountStateLatestInterval = mainCtrl.continuousUpdates!.getTimer('accountState')

    // Locked: a window that opens refreshes its data, but the timer stays off
    await openView(mainCtrl)
    expect(accountStateLatestInterval.running).toBe(false)

    setIsUnlocked(mainCtrl, true)
    await jest.advanceTimersByTimeAsync(0)
    expect(accountStateLatestInterval.running).toBe(true)

    // Unlocked, but nobody uses the wallet
    await closeView(mainCtrl)
    expect(accountStateLatestInterval.running).toBe(false)

    await openView(mainCtrl)
    expect(accountStateLatestInterval.running).toBe(true)
    setIsUnlocked(mainCtrl, false)
    expect(accountStateLatestInterval.running).toBe(false)
  })

  test('should run accountsOpsStatusesInterval', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForMainCtrlReady(mainCtrl)

    jest.spyOn(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses'), 'start')
    jest.spyOn(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses'), 'stop')

    await mainCtrl.activity.addAccountOp(submittedAccountOp)
    await jest.advanceTimersByTimeAsync(0)

    const initialFnExecutionsCount =
      mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').fnExecutionsCount

    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').start).toHaveBeenCalled()
    await waitForFnToBeCalledAndExecuted(
      mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses')
    )
    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').fnExecutionsCount).toBe(
      initialFnExecutionsCount + 1
    )
    await waitForFnToBeCalledAndExecuted(
      mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses')
    )
    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').fnExecutionsCount).toBe(
      initialFnExecutionsCount + 2
    )
    jest
      .spyOn(mainCtrl.activity, 'broadcastedButNotConfirmed', 'get')
      .mockReturnValue(Object.fromEntries(mainCtrl.accounts.accounts.map((a) => [a.addr, []])))
    // @ts-expect-error no-desc
    mainCtrl.activity.emitUpdate()
    await jest.advanceTimersByTimeAsync(0)
    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').stop).toHaveBeenCalled()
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

    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').currentTimeout).toBe(500)

    await waitForFnToBeCalledAndExecuted(
      mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses')
    )
    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').currentTimeout).toBe(1500)

    await waitForFnToBeCalledAndExecuted(
      mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses')
    )
    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').currentTimeout).toBe(2500)

    await waitForFnToBeCalledAndExecuted(
      mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses')
    )
    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').currentTimeout).toBe(3500)

    await waitForFnToBeCalledAndExecuted(
      mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses')
    )
    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').currentTimeout).toBe(4500)

    await waitForFnToBeCalledAndExecuted(
      mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses')
    )
    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').currentTimeout).toBe(
      ACTIVITY_REFRESH_INTERVAL
    )

    await waitForFnToBeCalledAndExecuted(
      mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses')
    )
    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').currentTimeout).toBe(
      ACTIVITY_REFRESH_INTERVAL
    )

    // Once it stops, the next sent txn starts it again from the network refresh interval
    mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').stop()
    // @ts-expect-error emitUpdate is protected, and the emit must be synchronous here
    mainCtrl.activity.emitUpdate()
    await jest.advanceTimersByTimeAsync(0)
    expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').currentTimeout).toBe(500)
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

      expect(mainCtrl.continuousUpdates!.getTimer('accountsOpsStatuses').currentTimeout).toBe(
        ACTIVITY_REFRESH_INTERVAL
      )
    })
  })

  test('should sync the Privacy Pools accounts with the portfolio update while a view is open', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)
    await waitForAccountStatesInitialLoad(mainCtrl)
    const updatePortfolioInterval = mainCtrl.continuousUpdates!.getTimer('portfolio')
    const syncInBackground = jest
      .spyOn(mainCtrl.privacyPools, 'syncInBackground')
      .mockResolvedValue(undefined)
    setIsUnlocked(mainCtrl, true)

    // Only while a view is open
    await waitForFnToBeCalledAndExecuted(updatePortfolioInterval)
    expect(syncInBackground).not.toHaveBeenCalled()

    await openView(mainCtrl)
    await waitForFnToBeCalledAndExecuted(updatePortfolioInterval)
    expect(syncInBackground).toHaveBeenCalledTimes(1)
  })

  test('should run updateAccountStateLatest', async () => {
    const { mainCtrl } = await prepareTest()

    await waitForContinuousUpdatesCtrlReady(mainCtrl)
    setIsUnlocked(mainCtrl, true)
    await openView(mainCtrl)
    jest.spyOn(mainCtrl.continuousUpdates!.getTimer('accountState'), 'restart')

    const initialAccountStateLatestFnExecutionsCount =
      mainCtrl.continuousUpdates!.getTimer('accountState').fnExecutionsCount

    expect(mainCtrl.continuousUpdates!.getTimer('accountState').running).toBe(true)

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.getTimer('accountState'))
    expect(mainCtrl.continuousUpdates!.getTimer('accountState').fnExecutionsCount).toBe(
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
    expect(mainCtrl.continuousUpdates!.getTimer('accountState').restart).toHaveBeenCalledTimes(1)
    expect(mainCtrl.continuousUpdates!.getTimer('accountState').running).toBe(true)
  })

  test('should run fastAccountStateReFetchTimeout', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)
    await waitForAccountStatesInitialLoad(mainCtrl)

    jest.spyOn(mainCtrl.continuousUpdates!.getTimer('failedRpcReFetch'), 'start')
    mainCtrl.continuousUpdates!.getTimer('accountState').start = jest
      .fn()
      .mockResolvedValue(undefined)
    mainCtrl.continuousUpdates!.getTimer('accountState').restart = jest
      .fn()
      .mockResolvedValue(undefined)

    // ensure there is at least one provider that is not working
    mainCtrl.providers.providers[1]!.isWorking = false
    mainCtrl.providers.providers[137]!.isWorking = true
    setIsUnlocked(mainCtrl, true)
    mainCtrl.ui.addView({ id: '1', type: 'popup', currentRoute: 'dashboard', isReady: true })
    const initialFnExecutionsCount =
      mainCtrl.continuousUpdates!.getTimer('failedRpcReFetch').fnExecutionsCount
    expect(mainCtrl.continuousUpdates!.getTimer('failedRpcReFetch').start).toHaveBeenCalledTimes(1)
    expect(mainCtrl.continuousUpdates!.getTimer('failedRpcReFetch').fnExecutionsCount).toBe(
      initialFnExecutionsCount
    )
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.getTimer('failedRpcReFetch'))
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()

    expect(mainCtrl.continuousUpdates!.getTimer('failedRpcReFetch').fnExecutionsCount).toBe(
      initialFnExecutionsCount + 1
    )
    // @ts-expect-error no-desc no-desc
    mainCtrl.providers.emitUpdate()
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()
    // @ts-expect-error no-desc
    mainCtrl.providers.emitUpdate()

    await waitForFnToBeCalledAndExecuted(mainCtrl.continuousUpdates!.getTimer('failedRpcReFetch'))
    expect(mainCtrl.continuousUpdates!.getTimer('failedRpcReFetch').fnExecutionsCount).toBe(
      initialFnExecutionsCount + 2
    )
  })

  test('backs off the trending interval on failure and recovers on success', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)

    const interval = mainCtrl.continuousUpdates!.getTimer('trendingTokens')
    setIsUnlocked(mainCtrl, true)
    await openView(mainCtrl)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL)

    // Next fetch fails → back off to the 1-minute failed-retry cadence.
    ;(mainCtrl.dapps.updateTrendingTokens as jest.Mock).mockRejectedValueOnce(new Error('boom'))
    await waitForFnToBeCalledAndExecuted(interval)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_FAILED_UPDATE_INTERVAL)

    // The following fetch succeeds → recover the normal cadence.
    await waitForFnToBeCalledAndExecuted(interval)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL)
  })

  test('gives up on the fast trending retry cadence after too many consecutive failures', async () => {
    const { restore } = suppressConsole()
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)

    const interval = mainCtrl.continuousUpdates!.getTimer('trendingTokens')
    setIsUnlocked(mainCtrl, true)
    await openView(mainCtrl)
    const updateSpy = mainCtrl.dapps.updateTrendingTokens as jest.Mock
    updateSpy.mockRejectedValue(new Error('boom'))
    updateSpy.mockClear()

    // Failures below the max keep the 1-minute failed-retry cadence.
    for (let i = 0; i < MAX_TRENDING_TOKENS_FAILED_RETRIES - 1; i++) {
      await waitForFnToBeCalledAndExecuted(interval)
      expect(interval.currentTimeout).toBe(TRENDING_TOKENS_FAILED_UPDATE_INTERVAL)
    }

    // The last allowed retry fails too → stop hammering the API and fall back to the normal
    // cadence.
    await waitForFnToBeCalledAndExecuted(interval)
    expect(updateSpy).toHaveBeenCalledTimes(MAX_TRENDING_TOKENS_FAILED_RETRIES)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL)

    // A later success recovers the same normal cadence and resets the retry counter, so the fast
    // cadence is used again on the next failure.
    updateSpy.mockResolvedValueOnce(undefined)
    await waitForFnToBeCalledAndExecuted(interval)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL)
    await waitForFnToBeCalledAndExecuted(interval)
    expect(interval.currentTimeout).toBe(TRENDING_TOKENS_FAILED_UPDATE_INTERVAL)

    restore()
  })

  test('polls the trending tokens only while a view is open', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)

    const interval = mainCtrl.continuousUpdates!.getTimer('trendingTokens')
    setIsUnlocked(mainCtrl, true)
    expect(interval.running).toBe(false)

    jest.spyOn(interval, 'start')
    await openView(mainCtrl)
    expect(interval.start).toHaveBeenCalledWith({
      timeout: TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL,
      runImmediately: true
    })
    expect(interval.running).toBe(true)

    // A second view doesn't restart it
    await openView(mainCtrl, '2')
    expect(interval.start).toHaveBeenCalledTimes(1)

    await closeView(mainCtrl)
    expect(interval.running).toBe(true)
    await closeView(mainCtrl, '2')
    expect(interval.running).toBe(false)

    // Not while the wallet is locked, even with a view open
    await openView(mainCtrl)
    expect(interval.running).toBe(true)
    setIsUnlocked(mainCtrl, false)
    expect(interval.running).toBe(false)
  })

  test('does not poll the trending tokens before the app asks for the downloads of Explore', async () => {
    const { mainCtrl } = await prepareTest({ requestExploreDownloads: false })
    await waitForContinuousUpdatesCtrlReady(mainCtrl)

    const interval = mainCtrl.continuousUpdates!.getTimer('trendingTokens')
    const updateSpy = mainCtrl.dapps.updateTrendingTokens as jest.Mock
    updateSpy.mockClear()
    // An unlocked wallet with a view open, as during onboarding once the password is set
    setIsUnlocked(mainCtrl, true)
    await openView(mainCtrl)
    await openView(mainCtrl, '2')
    await jest.advanceTimersByTimeAsync(TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL)

    expect(interval.running).toBe(false)
    expect(updateSpy).not.toHaveBeenCalled()

    // The first render of the dashboard
    mainCtrl.dapps.startExploreDownloads()
    await jest.advanceTimersByTimeAsync(0)

    expect(interval.running).toBe(true)
    expect(updateSpy).toHaveBeenCalledTimes(1)

    // Asking again doesn't fetch again
    mainCtrl.dapps.startExploreDownloads()
    await jest.advanceTimersByTimeAsync(0)
    expect(updateSpy).toHaveBeenCalledTimes(1)
  })

  test('fetches trending tokens once when a view closes and opens again during a fetch', async () => {
    const { mainCtrl } = await prepareTest()
    const updateSpy = mainCtrl.dapps.updateTrendingTokens as jest.Mock
    // Slow enough for the view to close and open again while the first fetch still runs
    updateSpy.mockImplementation(() => wait(1000))
    await waitForContinuousUpdatesCtrlReady(mainCtrl)
    setIsUnlocked(mainCtrl, true)

    await openView(mainCtrl)
    expect(updateSpy).toHaveBeenCalledTimes(1)

    await closeView(mainCtrl)
    await openView(mainCtrl)
    await jest.advanceTimersByTimeAsync(2000)

    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(mainCtrl.continuousUpdates!.getTimer('trendingTokens').currentTimeout).toBe(
      TRENDING_TOKENS_ACTIVE_UPDATE_INTERVAL
    )
  })

  test('skips the trending fetch when the last update is still fresh', async () => {
    const { mainCtrl } = await prepareTest()
    await waitForContinuousUpdatesCtrlReady(mainCtrl)

    const interval = mainCtrl.continuousUpdates!.getTimer('trendingTokens')
    const updateSpy = mainCtrl.dapps.updateTrendingTokens as jest.Mock
    // Pretend trending was just refreshed. Resolved on every read, as the fake timers advance the
    // clock by the whole interval while waiting for the scheduled run below.
    jest
      .spyOn(mainCtrl.dapps, 'trendingTokensUpdatedAt', 'get')
      .mockImplementation(() => Date.now())
    updateSpy.mockClear()
    setIsUnlocked(mainCtrl, true)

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
      // @ts-expect-error emitUpdate is protected, and the emit must be synchronous here
      mainCtrl.keystore.emitUpdate()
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
        interval: mainCtrl.continuousUpdates!.getTimer('safeMessages'),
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

    test('does not push back the next check when the wallet window is focused again', async () => {
      const { mainCtrl, interval } = await prepareSafeMessageTest()
      await openView(mainCtrl)
      await waitForFnToBeCalledAndExecuted(interval)
      expect(interval.currentTimeout).toBe(SAFE_MESSAGES_RESOLVE_ACTIVE_INTERVAL)

      const restartSpy = jest.spyOn(interval, 'restart')
      mainCtrl.ui.uiEvent.emit('viewFocus', { id: '1', type: 'popup' })
      await jest.advanceTimersByTimeAsync(0)

      expect(restartSpy).not.toHaveBeenCalled()
    })

    test('stops the checks while the wallet is locked', async () => {
      const { mainCtrl, interval } = await prepareSafeMessageTest()
      await jest.advanceTimersByTimeAsync(0)
      expect(interval.running).toBe(true)

      setIsUnlocked(mainCtrl, false)

      expect(interval.running).toBe(false)
    })

    test('does not ask the Safe API about messages while the wallet is locked', async () => {
      const { interval, isUnlockedSpy, getMessagesByHashSpy } = await prepareSafeMessageTest()
      isUnlockedSpy.mockReturnValue(false)

      await waitForFnToBeCalledAndExecuted(interval)

      expect(getMessagesByHashSpy).not.toHaveBeenCalled()
    })
  })
})
