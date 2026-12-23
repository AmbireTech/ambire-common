import { encodeAbiParameters, encodeErrorResult, parseAbi, toFunctionSelector } from 'viem'

import { expect, jest } from '@jest/globals'

import { suppressConsole } from '../../../test/helpers/console'
import { networks } from '../../consts/networks'
import { RPCProvider } from '../../interfaces/provider'
import * as deploylessModule from '../../libs/deployless/deployless'
import { WnsResolver } from '../nameResolvers/resolvers/WnsResolver'
import * as providerModule from '../provider'
import {
  getWnsExpiry,
  resolveWnsDomain,
  reverseLookupWns,
  WNS_GRACE_PERIOD_IN_MS
} from './wnsDomains'

const STUB_PROVIDER = {} as RPCProvider

const ethereumProvider = providerModule.getRpcProvider(
  networks.find((n) => n.chainId === 1n)!.rpcUrls,
  1n
)

const ROSS = { address: '0x1C0Aa8cCD568d90d61659F060D1bFb1e6f855A20', name: 'ross.wei' }
const VITALIK_ADDRESS = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const NO_NAMES_ADDRESS = '0x1b9B9813C5805A60184091956F8b36E752272a93'

const makeAddress = (index: number) => `0x${(index + 1).toString(16).padStart(40, '0')}`

const mockDeploylessCall = (
  impl: (method: string, args: any[]) => Promise<any>
): jest.Mock<(method: string, args: any[]) => Promise<any>> => {
  const callMock = jest.fn<(method: string, args: any[]) => Promise<any>>().mockImplementation(impl)
  jest
    .spyOn(deploylessModule, 'fromDescriptor')
    .mockReturnValue({ call: callMock } as unknown as deploylessModule.Deployless)
  return callMock
}

describe('WNS (mainnet)', () => {
  it('resolves vitalik.wei to its address', async () => {
    const result = await resolveWnsDomain({
      provider: ethereumProvider,
      domain: 'vitalik.wei',
      options: { resolveAvatar: false }
    })

    expect(result.address.toLowerCase()).toBe(VITALIK_ADDRESS.toLowerCase())
  })

  it('reverse resolves the primary name, and null for addresses without one', async () => {
    const result = await reverseLookupWns(
      [ROSS.address, NO_NAMES_ADDRESS, VITALIK_ADDRESS],
      ethereumProvider
    )

    expect(result).toEqual({
      [ROSS.address]: { name: ROSS.name, failed: false },
      [NO_NAMES_ADDRESS]: { name: null, failed: false },
      // Owns vitalik.wei but has not set it as the primary name
      [VITALIK_ADDRESS]: { name: null, failed: false }
    })
  })

  it('reads the expiry with the 90-day grace period added', async () => {
    const expiry = await getWnsExpiry(ROSS.name, ethereumProvider)

    expect(expiry).not.toBeNull()
    expect(expiry!.expiresAt).toBeGreaterThan(0)
    expect(expiry!.gracePeriodEndsAt - expiry!.expiresAt).toBe(WNS_GRACE_PERIOD_IN_MS)
    expect(expiry!.gracePeriodEndsAt).toBe(expiry!.expiresAt + 90 * 24 * 60 * 60 * 1000)
  })
})

describe('reverseLookupWns (batched)', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('splits 120 addresses into 3 batched calls', async () => {
    const callMock = mockDeploylessCall(async (_method, args) =>
      (args[1] as string[]).map(() => ({ resolvedName: '', failed: false }))
    )
    const addresses = Array.from({ length: 120 }, (_, i) => makeAddress(i))

    const result = await reverseLookupWns(addresses, STUB_PROVIDER)

    expect(callMock.mock.calls.map(([, args]) => (args[1] as string[]).length)).toEqual([
      50, 50, 20
    ])
    expect(Object.keys(result).length).toBe(120)
  })

  it('marks the addresses of a failed chunk as failed, not as having no name', async () => {
    const { restore } = suppressConsole(true)
    mockDeploylessCall(async (_method, args) => {
      const chunk = args[1] as string[]
      if (chunk.length === 50) throw new Error('rpc down')
      return chunk.map(() => ({ resolvedName: 'ok.wei', failed: false }))
    })
    const addresses = Array.from({ length: 60 }, (_, i) => makeAddress(i))

    const result = await reverseLookupWns(addresses, STUB_PROVIDER)

    expect(result[addresses[0]!]).toEqual({ name: null, failed: true })
    expect(result[addresses[55]!]).toEqual({ name: 'ok.wei', failed: false })
    restore()
  })

  it('marks one address failed when only its call reverted inside the batch', async () => {
    mockDeploylessCall(async () => [
      { resolvedName: '', failed: true },
      { resolvedName: 'ok.wei', failed: false }
    ])
    const [first, second] = [makeAddress(0), makeAddress(1)]

    const result = await reverseLookupWns([first, second], STUB_PROVIDER)

    expect(result).toEqual({
      [first]: { name: null, failed: true },
      [second]: { name: 'ok.wei', failed: false }
    })
  })

  it('drops a returned name that is not normalized (look-alike or uppercase)', async () => {
    const names = ['vіtalik.wei', 'Ross.wei', 'ross.wei']
    mockDeploylessCall(async () => names.map((resolvedName) => ({ resolvedName, failed: false })))
    const addresses = names.map((_, i) => makeAddress(i))

    const result = await reverseLookupWns(addresses, STUB_PROVIDER)

    expect(addresses.map((a) => result[a])).toEqual([
      { name: null, failed: false },
      { name: null, failed: false },
      { name: 'ross.wei', failed: false }
    ])
  })
})

describe('WnsResolver', () => {
  const resolver = new WnsResolver()

  it('rejects a look-alike name with a Cyrillic letter', () => {
    expect(resolver.normalize('vіtalik.wei')).toBeNull()
  })

  it('normalizes a valid name and rejects names outside .wei or without a label', () => {
    expect(resolver.normalize('  Ross.WEI ')).toBe('ross.wei')
    expect(resolver.normalize('.wei')).toBeNull()
    expect(resolver.normalize('ross.eth')).toBeNull()
  })

  it('resolves nothing on testnets, without marking reverse lookups as failed', async () => {
    const getProvider = jest.fn(() => STUB_PROVIDER)
    const ctx = { getProvider, networkMode: 'testnet' as const, ccipRead: true }

    expect(await resolver.resolve('ross.wei', ctx)).toBeNull()
    expect(await resolver.reverse([ROSS.address], ctx)).toEqual({
      [ROSS.address]: { name: null, failed: false }
    })
    expect(getProvider).not.toHaveBeenCalled()
  })

  it('marks reverse lookups failed when the Ethereum provider is missing, so they retry', async () => {
    const ctx = { getProvider: () => undefined, networkMode: 'mainnet' as const, ccipRead: true }

    expect(await resolver.reverse([ROSS.address], ctx)).toEqual({
      [ROSS.address]: { name: null, failed: true }
    })
    expect(await resolver.resolve('ross.wei', ctx)).toBeNull()
  })

  it('contacts the server of an offchain avatar only when external requests are allowed', async () => {
    const NFT = '0x1111111111111111111111111111111111111111'
    const textSelector = toFunctionSelector('text(bytes32,string)')
    const offchainLookupRevert = encodeErrorResult({
      abi: parseAbi([
        'error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)'
      ]),
      args: [NFT, ['https://offchain.example/{sender}/{data}'], '0x', '0x00000000', '0x']
    })
    const makeProvider = () =>
      ({
        send: async (_method: string, [{ data }]: [{ data: string }]) => {
          if (data.startsWith(textSelector))
            return encodeAbiParameters([{ type: 'string' }], [`eip155:1/erc721:${NFT}/1`])

          throw Object.assign(new Error('execution reverted'), {
            code: 3,
            data: offchainLookupRevert
          })
        }
      }) as unknown as RPCProvider
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('{}', { status: 500 }))
    const getAvatar = (ccipRead: boolean) => {
      const provider = makeProvider()
      return resolver.getAvatar('ross.wei', {
        getProvider: () => provider,
        networkMode: 'mainnet',
        ccipRead
      })
    }

    expect(await getAvatar(false)).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()

    await getAvatar(true)
    expect(fetchSpy).toHaveBeenCalled()
    fetchSpy.mockRestore()
  })
})
