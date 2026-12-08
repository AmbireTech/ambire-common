import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { AMBIRE_ACCOUNT_FACTORY } from '../../consts/deploy'
import { Account, AccountOnchainState } from '../../interfaces/account'
import { Network } from '../../interfaces/network'
import { RPCProvider } from '../../interfaces/provider'
import { BundlerSwitcher } from '../../services/bundlers/bundlerSwitcher'
import { BaseAccount } from '../account/BaseAccount'
import { AccountOp } from '../accountOp/accountOp'
import { ambireEstimateGas } from './ambireEstimation'
import {
  getEstimation,
  getV1AccountCannotBeSetUpError,
  V1_ACCOUNT_CANNOT_BE_SET_UP_ERROR_MESSAGE,
  V1_FACTORY_CODE_TIMEOUT_MS
} from './estimate'
import { FullEstimation } from './interfaces'
import { providerEstimateGas } from './providerEstimateGas'

jest.mock('./ambireEstimation', () => ({ ambireEstimateGas: jest.fn() }))
jest.mock('./providerEstimateGas', () => ({ providerEstimateGas: jest.fn() }))

const V1_FACTORY = '0xBf07a0Df119Ca234634588fbDb5625594E2a5BCA'
const FACTORY_CODE = '0x6080604052'

const getAccount = (factoryAddr: string | null): Account => ({
  addr: '0x1111111111111111111111111111111111111111',
  associatedKeys: [],
  initialPrivileges: [],
  creation: factoryAddr ? { factoryAddr, bytecode: '0x00', salt: `0x${'0'.repeat(64)}` } : null,
  preferences: { label: 'Account', pfp: '0x1111111111111111111111111111111111111111' }
})

const v1Account = getAccount(V1_FACTORY)
const v2Account = getAccount(AMBIRE_ACCOUNT_FACTORY)
const eoaAccount = getAccount(null)

const notDeployedState = { isDeployed: false } as AccountOnchainState
const deployedState = { isDeployed: true } as AccountOnchainState

const getProvider = (getCode: () => Promise<string>) => {
  const getCodeMock = jest.fn<(address: string) => Promise<string>>(getCode)
  return { provider: { getCode: getCodeMock } as unknown as RPCProvider, getCodeMock }
}

describe('getV1AccountCannotBeSetUpError', () => {
  test('returns an error for a v1 account that is not deployed on a network without the v1 factory', async () => {
    const { provider, getCodeMock } = getProvider(async () => '0x')

    const error = await getV1AccountCannotBeSetUpError(v1Account, notDeployedState, provider)

    expect(error?.message).toBe(V1_ACCOUNT_CANNOT_BE_SET_UP_ERROR_MESSAGE)
    expect(getCodeMock).toHaveBeenCalledWith(V1_FACTORY)
  })

  test('allows a v1 account that is not deployed when the network has the v1 factory', async () => {
    const { provider } = getProvider(async () => FACTORY_CODE)

    expect(await getV1AccountCannotBeSetUpError(v1Account, notDeployedState, provider)).toBeNull()
  })

  test('allows a deployed v1 account without checking the factory', async () => {
    const { provider, getCodeMock } = getProvider(async () => '0x')

    expect(await getV1AccountCannotBeSetUpError(v1Account, deployedState, provider)).toBeNull()
    expect(getCodeMock).not.toHaveBeenCalled()
  })

  test('ignores v2 accounts, even when their factory has no code', async () => {
    const { provider, getCodeMock } = getProvider(async () => '0x')

    expect(await getV1AccountCannotBeSetUpError(v2Account, notDeployedState, provider)).toBeNull()
    expect(getCodeMock).not.toHaveBeenCalled()
  })

  test('ignores EOAs', async () => {
    const { provider, getCodeMock } = getProvider(async () => '0x')

    expect(await getV1AccountCannotBeSetUpError(eoaAccount, notDeployedState, provider)).toBeNull()
    expect(getCodeMock).not.toHaveBeenCalled()
  })

  test('lets the user proceed and logs the failure when the factory code cannot be read', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const { provider } = getProvider(async () => {
      throw new Error('RPC unavailable')
    })

    expect(await getV1AccountCannotBeSetUpError(v1Account, notDeployedState, provider)).toBeNull()
    expect(consoleErrorSpy).toHaveBeenCalled()

    consoleErrorSpy.mockRestore()
  })

  test('lets the user proceed when reading the factory code takes too long', async () => {
    jest.useFakeTimers()
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const { provider } = getProvider(() => new Promise<string>(() => {}))

    try {
      const resultPromise = getV1AccountCannotBeSetUpError(v1Account, notDeployedState, provider)
      await jest.advanceTimersByTimeAsync(V1_FACTORY_CODE_TIMEOUT_MS)

      expect(await resultPromise).toBeNull()
      expect(consoleErrorSpy).toHaveBeenCalled()
    } finally {
      consoleErrorSpy.mockRestore()
      jest.useRealTimers()
    }
  })

  test('still blocks when the factory code arrives just before the timeout', async () => {
    jest.useFakeTimers()
    const { provider } = getProvider(
      () =>
        new Promise<string>((resolve) => {
          setTimeout(() => resolve('0x'), V1_FACTORY_CODE_TIMEOUT_MS - 1)
        })
    )

    try {
      const resultPromise = getV1AccountCannotBeSetUpError(v1Account, notDeployedState, provider)
      await jest.advanceTimersByTimeAsync(V1_FACTORY_CODE_TIMEOUT_MS - 1)

      expect((await resultPromise)?.message).toBe(V1_ACCOUNT_CANNOT_BE_SET_UP_ERROR_MESSAGE)
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('getEstimation and the v1 set up check', () => {
  const op = { accountAddr: v1Account.addr, chainId: 1n, calls: [] } as unknown as AccountOp
  const estimationNetwork = {
    chainId: 1n,
    erc4337: { enabled: true, hasPaymaster: true, hasBundlerSupport: true }
  } as Network
  const getBaseAcc = (account: Account) =>
    ({
      getAccount: () => account,
      supportsBundlerEstimation: () => false,
      getEstimationCriticalError: (estimation: FullEstimation) =>
        estimation.ambire instanceof Error ? estimation.ambire : null
    }) as unknown as BaseAccount
  const estimate = (account: Account, provider: RPCProvider) =>
    getEstimation(
      getBaseAcc(account),
      notDeployedState,
      op,
      estimationNetwork,
      provider,
      [],
      [],
      {} as BundlerSwitcher
    )

  beforeEach(() => {
    jest.mocked(ambireEstimateGas).mockResolvedValue(new Error('unclear estimation error'))
    jest.mocked(providerEstimateGas).mockResolvedValue(null)
  })

  afterEach(() => {
    jest.mocked(ambireEstimateGas).mockReset()
    jest.mocked(providerEstimateGas).mockReset()
  })

  test('replaces the unclear estimation error with the v1 set up error', async () => {
    const { provider } = getProvider(async () => '0x')

    const estimation = await estimate(v1Account, provider)

    expect(estimation.criticalError?.message).toBe(V1_ACCOUNT_CANNOT_BE_SET_UP_ERROR_MESSAGE)
    expect(estimation.bundler).toBeNull()
    expect(estimation.provider).toBeNull()
  })

  test('starts the estimations without waiting for the v1 check', async () => {
    let resolveFactoryCode: (code: string) => void = () => {}
    const { provider } = getProvider(
      () =>
        new Promise<string>((resolve) => {
          resolveFactoryCode = resolve
        })
    )

    const estimationPromise = estimate(v1Account, provider)

    expect(ambireEstimateGas).toHaveBeenCalled()
    expect(providerEstimateGas).toHaveBeenCalled()

    resolveFactoryCode('0x')
    expect((await estimationPromise).criticalError?.message).toBe(
      V1_ACCOUNT_CANNOT_BE_SET_UP_ERROR_MESSAGE
    )
  })

  test('keeps the estimation error for a v1 account on a network with the v1 factory', async () => {
    const { provider } = getProvider(async () => FACTORY_CODE)

    const estimation = await estimate(v1Account, provider)

    expect(estimation.criticalError?.message).toBe('unclear estimation error')
  })

  test('keeps the estimation error for a v2 account', async () => {
    const { provider, getCodeMock } = getProvider(async () => '0x')

    const estimation = await estimate(v2Account, provider)

    expect(estimation.criticalError?.message).toBe('unclear estimation error')
    expect(getCodeMock).not.toHaveBeenCalled()
  })
})
