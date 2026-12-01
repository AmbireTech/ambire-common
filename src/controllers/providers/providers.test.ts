import { Interface } from 'ethers'

import { expect, jest } from '@jest/globals'

import { IStorageController } from '../../interfaces/storage'
import { RPCProvider } from '../../interfaces/provider'
import {
  WALLET_STAKING_CHAIN_ID,
  X_WALLET_SHARE_VALUE_RPC_TIMEOUT_MS
} from '../../libs/walletStaking/shareValue'
import { suppressConsoleBeforeEach } from '../../../test/helpers/console'
import { Network } from '../../interfaces/network'
import { SAFE_PROXY_V1_4_1_RUNTIME_CODE } from '../../libs/humanizer/erc7730/testDescriptors'
import { Portfolio } from '../../libs/portfolio/portfolio'
import { ProvidersController } from './providers'

const chainId = 10n
const address = '0x4200000000000000000000000000000000000006'
const requestId = 'request-id'
const network = { chainId } as Network
const storage = {
  get: jest.fn(async (_key: string, defaultValue: unknown) => defaultValue)
} as unknown as IStorageController

async function getProvidersController(call: RPCProvider['call'], targetNetwork = network) {
  const sendUiMessage = jest.fn()
  const providersController = new ProvidersController({
    storage,
    getNetworks: () => [targetNetwork],
    sendUiMessage
  })
  await providersController.initialLoadPromise
  providersController.providers[targetNetwork.chainId.toString()] = { call } as RPCProvider

  return { providersController, sendUiMessage }
}

suppressConsoleBeforeEach()

describe('ProvidersController', () => {
  afterEach(() => jest.useRealTimers())

  test('callContractAndSendResToUi sends successful falsy contract results to the UI', async () => {
    const abi = 'function isSupported() view returns(bool)'
    const iface = new Interface([abi])
    const { providersController, sendUiMessage } = await getProvidersController(
      jest.fn(async () => iface.encodeFunctionResult('isSupported', [false]))
    )

    await providersController.callContractAndSendResToUi(
      { chainId, address, abi, method: 'isSupported', args: [] },
      requestId
    )

    expect(sendUiMessage).toHaveBeenCalledWith({ requestId, ok: true, res: false })
  })

  test('callContractAndSendResToUi sends successful truthy contract results to the UI', async () => {
    const abi = 'function name() view returns(string)'
    const iface = new Interface([abi])
    const { providersController, sendUiMessage } = await getProvidersController(
      jest.fn(async () => iface.encodeFunctionResult('name', ['Wrapped Ether']))
    )

    await providersController.callContractAndSendResToUi(
      { chainId, address, abi, method: 'name', args: [] },
      requestId
    )

    expect(sendUiMessage).toHaveBeenCalledWith({ requestId, ok: true, res: 'Wrapped Ether' })
  })

  test('callContractAndSendResToUi sends rejected contract reads to the UI', async () => {
    const { providersController, sendUiMessage } = await getProvidersController(
      jest.fn(async () => {
        throw new Error('execution reverted')
      })
    )

    await providersController.callContractAndSendResToUi(
      {
        chainId,
        address,
        abi: 'function name() view returns(string)',
        method: 'name',
        args: []
      },
      requestId
    )

    expect(sendUiMessage).toHaveBeenCalledWith({
      requestId,
      ok: false,
      error: 'execution reverted'
    })
    expect(providersController.emittedErrors).toMatchObject([
      { message: 'execution reverted', level: 'silent' }
    ])
  })

  test('getXWalletShareValueAndSendResToUi responds when the contract read does not settle', async () => {
    const ethereum = { chainId: WALLET_STAKING_CHAIN_ID } as Network
    const { providersController, sendUiMessage } = await getProvidersController(
      jest.fn<RPCProvider['call']>(() => new Promise(() => {})),
      ethereum
    )
    jest.useFakeTimers()

    const request = providersController.getXWalletShareValueAndSendResToUi(requestId)
    await jest.advanceTimersByTimeAsync(X_WALLET_SHARE_VALUE_RPC_TIMEOUT_MS)
    await request

    expect(sendUiMessage).toHaveBeenCalledWith({
      requestId,
      ok: false,
      error: 'The WALLET staking conversion rate took too long to load.'
    })
  })

  describe('resolveAssetInfoAndSendResToUi', () => {
    const WETH = '0x4200000000000000000000000000000000000006'
    const resolvedToken = { address: WETH, symbol: 'WETH', decimals: 18, priceIn: [] }

    const mockPortfolioLookup = () =>
      jest
        .spyOn(Portfolio.prototype, 'get')
        .mockResolvedValue({ tokens: [resolvedToken], collections: [] } as any)

    test('replies to the request id that dispatchAndWait appends as the last argument', async () => {
      mockPortfolioLookup()
      const { providersController, sendUiMessage } = await getProvidersController(jest.fn() as any)

      await providersController.resolveAssetInfoAndSendResToUi(
        { address: WETH, network },
        requestId
      )
      await new Promise((resolve) => {
        setTimeout(resolve, 600)
      })

      expect(sendUiMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId,
          ok: true,
          res: expect.objectContaining({ tokenInfo: resolvedToken })
        })
      )
    })

    test('creates the provider of a network that has none yet before looking the token up', async () => {
      mockPortfolioLookup()
      const otherNetwork = { chainId: 1n, name: 'Ethereum' } as Network
      const { providersController, sendUiMessage } = await getProvidersController(jest.fn() as any)
      const syncProviderSpy = jest
        .spyOn(providersController, 'syncProvider')
        .mockImplementation(async (networkToSet) => {
          providersController.providers[networkToSet.chainId.toString()] = {} as RPCProvider
        })

      await providersController.resolveAssetInfoAndSendResToUi(
        { address: WETH, network: otherNetwork },
        requestId
      )
      await new Promise((resolve) => {
        setTimeout(resolve, 600)
      })

      expect(syncProviderSpy).toHaveBeenCalledWith(otherNetwork)
      expect(sendUiMessage).toHaveBeenCalledWith(expect.objectContaining({ requestId, ok: true }))
    })

    test('keeps the existing provider of the network', async () => {
      mockPortfolioLookup()
      const { providersController } = await getProvidersController(jest.fn() as any)
      const syncProviderSpy = jest.spyOn(providersController, 'syncProvider')

      await providersController.resolveAssetInfoAndSendResToUi(
        { address: WETH, network },
        requestId
      )
      await new Promise((resolve) => {
        setTimeout(resolve, 600)
      })

      expect(syncProviderSpy).not.toHaveBeenCalled()
    })
  })

  describe('disabled networks', () => {
    const rpcUrl = 'https://rpc.example.com'
    const enabledNetwork = {
      chainId: 10n,
      name: 'OP Mainnet',
      rpcUrls: [rpcUrl],
      selectedRpcUrl: rpcUrl
    } as Network
    const disabledNetwork = {
      chainId: 8453n,
      name: 'Base',
      rpcUrls: [rpcUrl],
      selectedRpcUrl: rpcUrl,
      disabled: true
    } as Network

    async function getController(networks: Network[]) {
      const sendUiMessage = jest.fn()
      const providersController = new ProvidersController({
        storage,
        getNetworks: () => networks,
        sendUiMessage
      })
      await providersController.initialLoadPromise

      return { providersController, sendUiMessage }
    }

    test('init creates providers only for the enabled networks', async () => {
      const { providersController } = await getController([enabledNetwork, disabledNetwork])

      await providersController.init({ networks: [enabledNetwork, disabledNetwork] })

      expect(providersController.providers['10']).toBeDefined()
      expect(providersController.providers['8453']).toBeUndefined()
    })

    test('reading the providers does not create one for a disabled network', async () => {
      const { providersController } = await getController([disabledNetwork])
      const syncProviderSpy = jest.spyOn(providersController, 'syncProvider')

      expect(providersController.providers['8453']).toBeUndefined()
      // The proxy would create it in the background, so let that run
      await new Promise((resolve) => {
        setTimeout(resolve, 0)
      })

      expect(syncProviderSpy).not.toHaveBeenCalled()
      expect(providersController.providers['8453']).toBeUndefined()
    })

    test('reading the providers still creates one for an enabled network', async () => {
      const { providersController } = await getController([enabledNetwork])
      const syncProviderSpy = jest.spyOn(providersController, 'syncProvider')

      // eslint-disable-next-line @typescript-eslint/no-unused-expressions
      providersController.providers['10']
      await new Promise((resolve) => {
        setTimeout(resolve, 0)
      })

      expect(syncProviderSpy).toHaveBeenCalledWith(enabledNetwork)
      expect(providersController.providers['10']).toBeDefined()
    })

    test('syncProvider removes and destroys the provider of a disabled network', async () => {
      const networks = [enabledNetwork]
      const { providersController } = await getController(networks)
      await providersController.syncProvider(enabledNetwork)
      const provider = providersController.providers['10']!
      const destroySpy = jest.spyOn(provider, 'destroy')

      // As in the app, the network list is updated before the provider is
      networks[0] = { ...enabledNetwork, disabled: true }
      await providersController.syncProvider(networks[0])

      expect(destroySpy).toHaveBeenCalled()
      expect(providersController.providers['10']).toBeUndefined()
    })

    test('syncProvider creates no provider for a disabled network, even when forced', async () => {
      const { providersController } = await getController([disabledNetwork])

      await providersController.syncProvider(disabledNetwork, { forceUpdate: true })

      expect(providersController.providers['8453']).toBeUndefined()
    })

    test('syncProvider creates the provider again once the network is enabled', async () => {
      const networks: Network[] = [{ ...enabledNetwork, disabled: true }]
      const { providersController } = await getController(networks)
      await providersController.syncProvider(networks[0]!)

      networks[0] = enabledNetwork
      await providersController.syncProvider(enabledNetwork)

      expect(providersController.providers['10']).toBeDefined()
    })

    test('a network disabled while its provider is being created ends up without one', async () => {
      const networks = [enabledNetwork]
      const { providersController } = await getController(networks)
      const nowDisabledNetwork = { ...enabledNetwork, disabled: true }

      // The provider is still being created for the enabled network when the list says it's disabled
      const creation = providersController.syncProvider(enabledNetwork)
      networks[0] = nowDisabledNetwork
      await Promise.all([creation, providersController.syncProvider(nowDisabledNetwork)])

      expect(providersController.providers['10']).toBeUndefined()
    })

    test('callProviderAndSendResToUi answers that a disabled network is turned off, without reporting an error', async () => {
      const { providersController, sendUiMessage } = await getController([disabledNetwork])

      await providersController.callProviderAndSendResToUi(
        { chainId: disabledNetwork.chainId, method: 'getCode', args: [address] },
        requestId
      )

      expect(sendUiMessage).toHaveBeenCalledWith({
        requestId,
        ok: false,
        error: 'Base is turned off'
      })
      expect(providersController.emittedErrors).toEqual([])
      expect(providersController.providers['8453']).toBeUndefined()
    })

    test('callContractAndSendResToUi answers that a disabled network is turned off, without reporting an error', async () => {
      const { providersController, sendUiMessage } = await getController([disabledNetwork])

      await providersController.callContractAndSendResToUi(
        {
          chainId: disabledNetwork.chainId,
          address,
          abi: 'function name() view returns(string)',
          method: 'name',
          args: []
        },
        requestId
      )

      expect(sendUiMessage).toHaveBeenCalledWith({
        requestId,
        ok: false,
        error: 'Base is turned off'
      })
      expect(providersController.emittedErrors).toEqual([])
    })

    test('callContractAndSendResToUi reports an enabled network that has no provider yet', async () => {
      const sendUiMessage = jest.fn()
      // Not awaiting the initial load, as until then the providers aren't created on read
      const providersController = new ProvidersController({
        storage,
        getNetworks: () => [enabledNetwork],
        sendUiMessage
      })

      await providersController.callContractAndSendResToUi(
        {
          chainId: enabledNetwork.chainId,
          address,
          abi: 'function name() view returns(string)',
          method: 'name',
          args: []
        },
        requestId
      )

      expect(sendUiMessage).toHaveBeenCalledWith({
        requestId,
        ok: false,
        error: 'Provider not found'
      })
      expect(providersController.emittedErrors).toMatchObject([
        { message: 'Provider not found', level: 'silent' }
      ])
    })

    test('looking up a token on a disabled network fails without creating its provider', async () => {
      const { providersController } = await getController([disabledNetwork])
      // The spy may already be installed by an earlier test, with its calls
      const portfolioSpy = jest.spyOn(Portfolio.prototype, 'get')
      portfolioSpy.mockClear()

      await expect(
        providersController.resolveAssetInfo(address, disabledNetwork, () => {})
      ).rejects.toThrow('No provider for Base')

      expect(portfolioSpy).not.toHaveBeenCalled()
      expect(providersController.providers['8453']).toBeUndefined()
    })
  })
})

describe('ProvidersController resolveSafeSingletonsAndSendResToUi', () => {
  const proxy = '0x2222222222222222222222222222222222222222'
  const singleton = '0x41675c099f32341bf84bfc5382af534df5c7461a'
  const key = `${chainId}:${proxy}`

  const resolveWith = async (provider: Partial<RPCProvider>, safeChainId = chainId) => {
    const { providersController, sendUiMessage } = await getProvidersController(
      jest.fn(async () => '0x')
    )
    providersController.providers[chainId.toString()] = provider as RPCProvider

    await providersController.resolveSafeSingletonsAndSendResToUi(
      [{ chainId: safeChainId, address: proxy }],
      requestId
    )

    return { providersController, sendUiMessage }
  }

  test('tells the UI the singleton of a Safe proxy', async () => {
    const { sendUiMessage } = await resolveWith({
      getCode: jest.fn(async () => SAFE_PROXY_V1_4_1_RUNTIME_CODE),
      getStorage: jest.fn(async () => `0x000000000000000000000000${singleton.slice(2)}`)
    })

    expect(sendUiMessage).toHaveBeenCalledWith({
      requestId,
      ok: true,
      res: { [key]: expect.stringMatching(new RegExp(singleton, 'i')) }
    })
  })

  test('answers that a contract with other code is not a Safe', async () => {
    const { sendUiMessage } = await resolveWith({
      getCode: jest.fn(async () => '0x6080604052600080fdfe'),
      getStorage: jest.fn(async () => `0x000000000000000000000000${singleton.slice(2)}`)
    })

    expect(sendUiMessage).toHaveBeenCalledWith({ requestId, ok: true, res: { [key]: null } })
  })

  test('reports a failed read silently and answers that it is not a Safe', async () => {
    const { providersController, sendUiMessage } = await resolveWith({
      getCode: jest.fn(async () => {
        throw new Error('RPC unavailable')
      }),
      getStorage: jest.fn(async () => '0x')
    })

    expect(sendUiMessage).toHaveBeenCalledWith({ requestId, ok: true, res: { [key]: null } })
    expect(providersController.emittedErrors.map(({ level }) => level)).toEqual(['silent'])
  })

  test('answers that it is not a Safe on a network without a provider', async () => {
    const { sendUiMessage } = await resolveWith({}, 999999n)

    expect(sendUiMessage).toHaveBeenCalledWith({
      requestId,
      ok: true,
      res: { [`999999:${proxy}`]: null }
    })
  })
})
