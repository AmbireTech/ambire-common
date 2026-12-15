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

  describe('getMevProtectionClient', () => {
    const FLASHBOTS_URL = 'https://rpc.flashbots.net/fast'
    const PERSONAL_URL =
      'https://rpc.flashbots.net/fast?refund=0x000000000000000000000000000000000000dEaD:90'

    const setup = async (initial: Partial<Network>) => {
      let current = { chainId: 1n, name: 'Ethereum', ...initial } as Network
      const providersController = new ProvidersController({
        storage,
        getNetworks: () => [current],
        sendUiMessage: jest.fn()
      })
      await providersController.initialLoadPromise
      const setNetwork = (update: Partial<Network>) => {
        current = { ...current, ...update }
      }

      return { providersController, setNetwork }
    }

    test('has no client when no MEV protection service is set up', async () => {
      const { providersController } = await setup({})

      expect(providersController.getMevProtectionClient(1n)).toBeUndefined()
    })

    test('creates one client for the URL and reuses it', async () => {
      const { providersController } = await setup({ mevProtectionRpcUrl: FLASHBOTS_URL })

      const client = providersController.getMevProtectionClient(1n)
      expect(client).toBeDefined()
      expect(providersController.getMevProtectionClient(1n)).toBe(client)
    })

    test('replaces the client when the URL changes', async () => {
      const { providersController, setNetwork } = await setup({
        mevProtectionRpcUrl: FLASHBOTS_URL
      })
      const first = providersController.getMevProtectionClient(1n)

      setNetwork({ mevProtectionRpcUrl: PERSONAL_URL })

      expect(providersController.getMevProtectionClient(1n)).not.toBe(first)
    })

    test('has no client once the service is turned off', async () => {
      const { providersController, setNetwork } = await setup({
        mevProtectionRpcUrl: FLASHBOTS_URL
      })
      expect(providersController.getMevProtectionClient(1n)).toBeDefined()

      // The UI turns it off with an empty string
      setNetwork({ mevProtectionRpcUrl: '' })

      expect(providersController.getMevProtectionClient(1n)).toBeUndefined()
    })

    test('has no client for a disabled network, as its RPCs must not be called', async () => {
      const { providersController } = await setup({
        mevProtectionRpcUrl: FLASHBOTS_URL,
        disabled: true
      })

      expect(providersController.getMevProtectionClient(1n)).toBeUndefined()
    })

    test('has a client on BNB Chain, which has no preset but is offered', async () => {
      const { providersController } = await setup({
        chainId: 56n,
        mevProtectionRpcUrl: 'https://bnb.example.com/protect'
      })

      expect(providersController.getMevProtectionClient(56n)).toBeDefined()
    })

    test('has no client on a network it is not offered on, even with a URL saved', async () => {
      const { providersController } = await setup({
        chainId: 8453n,
        mevProtectionRpcUrl: FLASHBOTS_URL
      })

      expect(providersController.getMevProtectionClient(8453n)).toBeUndefined()
    })

    test('has no client for an unknown network', async () => {
      const { providersController } = await setup({ mevProtectionRpcUrl: FLASHBOTS_URL })

      expect(providersController.getMevProtectionClient(8453n)).toBeUndefined()
    })

    test('never puts the URL into the public state', async () => {
      const { providersController } = await setup({ mevProtectionRpcUrl: PERSONAL_URL })
      providersController.getMevProtectionClient(1n)

      expect(
        JSON.stringify(providersController.toJSON(), (_key, value) =>
          typeof value === 'bigint' ? value.toString() : value
        )
      ).not.toContain('refund')
    })
  })
})
