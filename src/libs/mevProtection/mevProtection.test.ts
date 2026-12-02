import {
  HttpRequestError,
  InternalRpcError,
  InvalidParamsRpcError,
  MethodNotFoundRpcError,
  RpcRequestError,
  TimeoutError
} from 'viem'

import {
  checkMevProtectionRpc,
  findMevProtectionService,
  getMevProtectionServices,
  getRpcErrorReply,
  isMevProtectionSupported,
  MEV_PROTECTION_SERVICES,
  UNSENDABLE_RAW_TXN
} from './mevProtection'

const SERVICE_URL = 'https://rpc.flashbots.net/fast'
const body = { method: 'eth_sendRawTransaction', params: [UNSENDABLE_RAW_TXN] }

/**
 * The errors viem throws for a JSON-RPC error the service answered with, mapped by its code
 * the way viem's buildRequest maps them. viem builds the same ones when the answer came with
 * an HTTP error status, as with Flashbots (400)
 */
const rpcReply = (code: number, message: string) => {
  const rpcRequestError = new RpcRequestError({ body, error: { code, message }, url: SERVICE_URL })
  if (code === -32601) return new MethodNotFoundRpcError(rpcRequestError)
  if (code === -32602) return new InvalidParamsRpcError(rpcRequestError)
  if (code === -32603) return new InternalRpcError(rpcRequestError)

  return rpcRequestError
}

/** A client that answers eth_chainId with the given chain and eth_sendRawTransaction as told */
const mockClient = ({
  chainId = '0x1',
  chainIdError,
  sendError
}: {
  chainId?: string
  chainIdError?: unknown
  sendError?: unknown
}) => {
  const request = jest.fn(async ({ method, params }: { method: string; params?: unknown }) => {
    if (method === 'eth_chainId') {
      if (chainIdError) throw chainIdError
      return chainId
    }
    if (method === 'eth_sendRawTransaction') {
      expect(params).toEqual([UNSENDABLE_RAW_TXN])
      if (sendError) throw sendError
      return '0x1234'
    }
    throw new Error(`unexpected method ${method}`)
  })

  return { request } as any
}

describe('getRpcErrorReply', () => {
  test('finds the reply of the service behind the mapped viem error', () => {
    expect(getRpcErrorReply(rpcReply(-32602, 'typed transaction too short'))).toEqual({
      code: -32602,
      message: 'typed transaction too short'
    })
    expect(getRpcErrorReply(rpcReply(-32000, 'nonce too low'))).toEqual({
      code: -32000,
      message: 'nonce too low'
    })
  })

  test('finds no reply when the service did not answer with JSON-RPC', () => {
    expect(
      getRpcErrorReply(
        new HttpRequestError({
          body,
          details: 'Service Unavailable',
          status: 503,
          url: SERVICE_URL
        })
      )
    ).toBeUndefined()
    expect(getRpcErrorReply(new TimeoutError({ body, url: SERVICE_URL }))).toBeUndefined()
  })

  test('finds no reply in something that is not a viem error', () => {
    expect(getRpcErrorReply(new Error('nonce too low'))).toBeUndefined()
    expect(getRpcErrorReply({ code: -32000, message: 'nonce too low' })).toBeUndefined()
    expect(getRpcErrorReply(undefined)).toBeUndefined()
  })
})

describe('checkMevProtectionRpc', () => {
  test('is ready when the RPC takes transactions (refuses only the broken test one)', async () => {
    const client = mockClient({ sendError: rpcReply(-32602, 'typed transaction too short') })

    expect(await checkMevProtectionRpc(client, 1n)).toBe('ready')
  })

  test('is ready when the RPC refuses the test transaction with another code', async () => {
    const client = mockClient({
      sendError: rpcReply(-32000, 'rlp: value size exceeds available input length')
    })

    expect(await checkMevProtectionRpc(client, 1n)).toBe('ready')
  })

  test('is ready when the RPC answers the test transaction with a result', async () => {
    expect(await checkMevProtectionRpc(mockClient({}), 1n)).toBe('ready')
  })

  test('is wrong network when the RPC serves another chain, and sends nothing', async () => {
    const client = mockClient({ chainId: '0x2105' })

    expect(await checkMevProtectionRpc(client, 1n)).toBe('wrongNetwork')
    expect(client.request).toHaveBeenCalledTimes(1)
  })

  test('is unreachable when the RPC does not answer', async () => {
    const client = mockClient({ chainIdError: new TimeoutError({ body, url: SERVICE_URL }) })

    expect(await checkMevProtectionRpc(client, 1n)).toBe('unreachable')
  })

  test('is unreachable when the RPC stops answering on the test transaction', async () => {
    const client = mockClient({
      sendError: new HttpRequestError({
        body,
        details: 'Bad Gateway',
        status: 502,
        url: SERVICE_URL
      })
    })

    expect(await checkMevProtectionRpc(client, 1n)).toBe('unreachable')
  })

  test('cannot send when the RPC refuses the method, by its code', async () => {
    const client = mockClient({ sendError: rpcReply(-32601, 'rpc method is not whitelisted') })

    expect(await checkMevProtectionRpc(client, 1n)).toBe('cannotSend')
  })

  test('cannot send when the RPC says the method is not supported, by its message', async () => {
    const client = mockClient({ sendError: rpcReply(-32000, 'Method NOT supported on this node') })

    expect(await checkMevProtectionRpc(client, 1n)).toBe('cannotSend')
  })
})

describe('isMevProtectionSupported', () => {
  test('is offered on Ethereum and BNB Chain, which have a public waiting room', () => {
    expect(isMevProtectionSupported(1n)).toBe(true)
    expect(isMevProtectionSupported(56n)).toBe(true)
  })

  test('is not offered on networks run by a single operator', () => {
    expect(isMevProtectionSupported(8453n)).toBe(false) // Base
    expect(isMevProtectionSupported(42161n)).toBe(false) // Arbitrum
    expect(isMevProtectionSupported(10n)).toBe(false) // Optimism
  })

  test('offers every preset service only on a network it is offered on', () => {
    MEV_PROTECTION_SERVICES.forEach((service) => {
      service.chainIds.forEach((chainId) => expect(isMevProtectionSupported(chainId)).toBe(true))
    })
  })
})

describe('getMevProtectionServices', () => {
  test('offers Flashbots and MEV Blocker on Ethereum', () => {
    expect(getMevProtectionServices(1n).map((service) => service.id)).toEqual([
      'flashbots',
      'mevBlocker'
    ])
  })

  test('offers nothing on networks without a known service', () => {
    expect(getMevProtectionServices(8453n)).toEqual([])
    // Offered there, but only with the user's own service for now
    expect(getMevProtectionServices(56n)).toEqual([])
  })

  test('only offers https URLs', () => {
    MEV_PROTECTION_SERVICES.forEach((service) => {
      expect(new URL(service.rpcUrl).protocol).toBe('https:')
    })
  })
})

describe('findMevProtectionService', () => {
  test('finds the service of its default URL', () => {
    expect(findMevProtectionService('https://rpc.flashbots.net/fast')?.id).toBe('flashbots')
    expect(findMevProtectionService('https://rpc.mevblocker.io')?.id).toBe('mevBlocker')
  })

  test('finds the service of a personal URL with the user settings', () => {
    expect(
      findMevProtectionService(
        'https://rpc.flashbots.net/fast?hint=hash&refund=0x000000000000000000000000000000000000dEaD:90'
      )?.id
    ).toBe('flashbots')
  })

  test('finds nothing for another host, even one that looks alike', () => {
    expect(findMevProtectionService('https://rpc.flashbots.net.example.com')).toBeUndefined()
    expect(findMevProtectionService('https://example.com/rpc.flashbots.net')).toBeUndefined()
  })

  test('finds nothing for something that is not a URL', () => {
    expect(findMevProtectionService('not a url')).toBeUndefined()
    expect(findMevProtectionService('')).toBeUndefined()
  })
})
