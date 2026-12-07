import { ethers } from 'ethers'

import { describe, expect, jest, test } from '@jest/globals'

import { suppressConsole } from '../../../../test/helpers/console'
import {
  getTestErc7730DescriptorForCall,
  getTestErc7730Errors,
  getTestErc7730MessageDescriptor,
  SAFE_PROXY_V1_4_1_RUNTIME_CODE
} from '../../../controllers/erc7730/testDescriptors'
import { Message } from '../../../interfaces/userRequest'
import { AccountOp } from '../../accountOp/accountOp'
import { stringify } from '../../richJson/richJson'
import { humanizeMessage } from '..'
import { validateDescriptor } from './descriptor'
import { getEip712EncodeTypeHashFromString } from './eip712'
import { resolveErc7730Call, resolveErc7730Message, selectEip712DescriptorPath } from './registry'
import { EMPTY_ERC7730_KNOWN, Erc7730Registry } from './types'

describe('ERC-7730 registry', () => {
  test('does not crash while resolving a call without calldata', () => {
    const { descriptor } = resolveErc7730Call(
      {
        to: '0x1111111111111111111111111111111111111111',
        value: 0n,
        data: undefined
      } as any,
      1n as AccountOp['chainId'],
      EMPTY_ERC7730_KNOWN
    )

    expect(descriptor).toBe(null)
  })

  test('resolves a SafeTx descriptor by reading the Safe proxy singleton', async () => {
    const safeProxy = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
    const safeSingleton = '0x41675c099f32341bf84bfc5382af534df5c7461a'
    const registryPath = 'registry/safe/dynamic-safe-version.json'
    const registry: Erc7730Registry = {
      calldataIndex: {},
      eip712Index: {
        [`eip155:8453:${safeSingleton}`]: [registryPath]
      },
      descriptors: {
        [registryPath]: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe transaction',
                  fields: []
                }
            }
          }
        }
      }
    }
    const provider = {
      getCode: jest.fn(async () => SAFE_PROXY_V1_4_1_RUNTIME_CODE),
      getStorage: jest.fn(async (address: string, slot: bigint) => {
        expect(address).toBe(safeProxy)
        expect(slot).toBe(0n)

        return `0x000000000000000000000000${safeSingleton.slice(2)}`
      })
    }
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: '0x3333333333333333333333333333333333333333',
      content: {
        kind: 'typedMessage',
        types: {
          EIP712Domain: [
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          SafeTx: [
            { type: 'address', name: 'to' },
            { type: 'uint256', name: 'value' },
            { type: 'bytes', name: 'data' },
            { type: 'uint8', name: 'operation' },
            { type: 'uint256', name: 'safeTxGas' },
            { type: 'uint256', name: 'baseGas' },
            { type: 'uint256', name: 'gasPrice' },
            { type: 'address', name: 'gasToken' },
            { type: 'address', name: 'refundReceiver' },
            { type: 'uint256', name: 'nonce' }
          ]
        },
        domain: {
          verifyingContract: safeProxy,
          chainId: 8453
        },
        message: {
          to: '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf',
          value: '0',
          data: '0xa9059cbb000000000000000000000000a04d21b7ae298d8e4a61a507de2b7ceafd90ba010000000000000000000000000000000000000000000000000000000000000064',
          operation: 0,
          baseGas: '0',
          gasPrice: '0',
          gasToken: '0x0000000000000000000000000000000000000000',
          refundReceiver: '0x0000000000000000000000000000000000000000',
          nonce: 81,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const descriptor = await getTestErc7730MessageDescriptor(
      safeTxMessage as any,
      registry,
      provider as any
    )

    expect(descriptor?.path).toBe(registryPath)
    expect(descriptor?.innerCallDescriptors?.[0]?.path).toBe('built-in/erc20-transfer')
    expect(provider.getStorage).toHaveBeenCalledTimes(1)
  })

  test('resolves per-transaction descriptors for a SafeTx multisend', async () => {
    const safeProxy = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
    const safeSingleton = '0x41675c099f32341bf84bfc5382af534df5c7461a'
    const tokenAddress = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'
    const recipientOne = '0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01'
    const recipientTwo = '0xd8293ad21678c6f09da139b4b62d38e514a03b78'
    const registryPath = 'registry/safe/dynamic-safe-version.json'
    const transferDataOne = `0xa9059cbb000000000000000000000000${recipientOne.slice(
      2
    )}0000000000000000000000000000000000000000000000000000000000000064`
    const transferDataTwo = `0xa9059cbb000000000000000000000000${recipientTwo.slice(
      2
    )}00000000000000000000000000000000000000000000000000000000000000c8`
    const transactionsData = ethers.concat([
      ethers.solidityPacked(
        ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
        [0, tokenAddress, 0n, BigInt(ethers.getBytes(transferDataOne).length), transferDataOne]
      ),
      ethers.solidityPacked(
        ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
        [0, tokenAddress, 0n, BigInt(ethers.getBytes(transferDataTwo).length), transferDataTwo]
      )
    ])
    const multiSendData = new ethers.Interface([
      'function multiSend(bytes transactions)'
    ]).encodeFunctionData('multiSend', [transactionsData])
    const registry: Erc7730Registry = {
      calldataIndex: {},
      eip712Index: {
        [`eip155:8453:${safeSingleton}`]: [registryPath]
      },
      descriptors: {
        [registryPath]: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe transaction',
                  fields: []
                }
            }
          }
        }
      }
    }
    const provider = {
      getCode: jest.fn(async () => SAFE_PROXY_V1_4_1_RUNTIME_CODE),
      getStorage: jest.fn(async (address: string, slot: bigint) => {
        expect(address).toBe(safeProxy)
        expect(slot).toBe(0n)

        return `0x000000000000000000000000${safeSingleton.slice(2)}`
      })
    }
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: '0x3333333333333333333333333333333333333333',
      content: {
        kind: 'typedMessage',
        types: {
          EIP712Domain: [
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          SafeTx: [
            { type: 'address', name: 'to' },
            { type: 'uint256', name: 'value' },
            { type: 'bytes', name: 'data' },
            { type: 'uint8', name: 'operation' },
            { type: 'uint256', name: 'safeTxGas' },
            { type: 'uint256', name: 'baseGas' },
            { type: 'uint256', name: 'gasPrice' },
            { type: 'address', name: 'gasToken' },
            { type: 'address', name: 'refundReceiver' },
            { type: 'uint256', name: 'nonce' }
          ]
        },
        domain: {
          verifyingContract: safeProxy,
          chainId: 8453
        },
        message: {
          to: '0x9641d764fc13c8b624c04430c7356c1c7c8102e2',
          value: '0',
          data: multiSendData,
          operation: 1,
          baseGas: '0',
          gasPrice: '0',
          gasToken: '0x0000000000000000000000000000000000000000',
          refundReceiver: '0x0000000000000000000000000000000000000000',
          nonce: 81,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const descriptor = await getTestErc7730MessageDescriptor(
      safeTxMessage as any,
      registry,
      provider as any
    )

    expect(descriptor?.path).toBe(registryPath)
    expect(descriptor?.innerCallDescriptors?.[0]?.path).toBe('built-in/erc20-transfer')
    expect(descriptor?.innerCallDescriptors?.[1]?.path).toBe('built-in/erc20-transfer')
    expect(provider.getStorage).toHaveBeenCalledTimes(1)
  })

  test('does not keep a hanging Safe singleton promise cached', async () => {
    const { restore } = suppressConsole()
    const safeProxy = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
    const registry: Erc7730Registry = {
      calldataIndex: {},
      eip712Index: {},
      descriptors: {}
    }
    const provider = {
      getCode: jest.fn(async () => SAFE_PROXY_V1_4_1_RUNTIME_CODE),
      getStorage: jest.fn(() => new Promise(() => {}))
    }
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: '0x3333333333333333333333333333333333333333',
      content: {
        kind: 'typedMessage',
        types: {
          EIP712Domain: [
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          SafeTx: [
            { type: 'address', name: 'to' },
            { type: 'uint256', name: 'value' },
            { type: 'bytes', name: 'data' },
            { type: 'uint8', name: 'operation' },
            { type: 'uint256', name: 'safeTxGas' },
            { type: 'uint256', name: 'baseGas' },
            { type: 'uint256', name: 'gasPrice' },
            { type: 'address', name: 'gasToken' },
            { type: 'address', name: 'refundReceiver' },
            { type: 'uint256', name: 'nonce' }
          ]
        },
        domain: {
          verifyingContract: safeProxy,
          chainId: 8453
        },
        message: {
          to: '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf',
          value: '0',
          data: '0xa9059cbb000000000000000000000000a04d21b7ae298d8e4a61a507de2b7ceafd90ba010000000000000000000000000000000000000000000000000000000000000064',
          operation: 0,
          baseGas: '0',
          gasPrice: '0',
          gasToken: '0x0000000000000000000000000000000000000000',
          refundReceiver: '0x0000000000000000000000000000000000000000',
          nonce: 81,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    jest.useFakeTimers()

    try {
      const firstDescriptor = getTestErc7730MessageDescriptor(
        safeTxMessage as any,
        registry,
        provider as any
      )

      await jest.advanceTimersByTimeAsync(4000)
      await expect(firstDescriptor).resolves.toBe(null)
      expect(provider.getStorage).toHaveBeenCalledTimes(1)

      const secondDescriptor = getTestErc7730MessageDescriptor(
        safeTxMessage as any,
        registry,
        provider as any
      )

      await jest.advanceTimersByTimeAsync(4000)
      await expect(secondDescriptor).resolves.toBe(null)
      expect(provider.getStorage).toHaveBeenCalledTimes(2)
    } finally {
      jest.useRealTimers()
    }
    restore()
  })

  test('reports and ignores a malformed descriptor', async () => {
    const { restore } = suppressConsole()
    const verifyingContract = '0x6666666666666666666666666666666666666666'
    const registryPath = 'registry/test/malformed-descriptor.json'
    const registry: Erc7730Registry = {
      calldataIndex: {},
      eip712Index: {
        [`eip155:1:${verifyingContract}`]: [registryPath]
      },
      descriptors: {
        [registryPath]: {
          display: {
            formats: {
              'Permit(address owner,address spender,uint256 value)': {
                intent: 'Malformed descriptor',
                fields: 'not-an-array'
              }
            }
          }
        }
      }
    }
    const message = {
      fromRequestId: 1,
      accountAddr: '0x3333333333333333333333333333333333333333',
      content: {
        kind: 'typedMessage',
        domain: {
          name: 'Test Permit',
          chainId: 1,
          verifyingContract
        },
        types: {
          EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          Permit: [
            { name: 'owner', type: 'address' },
            { name: 'spender', type: 'address' },
            { name: 'value', type: 'uint256' }
          ]
        },
        primaryType: 'Permit',
        message: {
          owner: '0x3333333333333333333333333333333333333333',
          spender: '0x4444444444444444444444444444444444444444',
          value: 1n
        }
      },
      signature: null,
      chainId: 1n
    }

    const malformedDescriptor = await getTestErc7730MessageDescriptor(message as any, registry)

    expect(malformedDescriptor).toBe(null)
    expect(getTestErc7730Errors(registry)).toHaveLength(1)
    restore()
  })
})

describe('ERC-7730 test helpers', () => {
  test('a lookup without a provider does not take the provider away from a later one', async () => {
    const safeProxy = '0x2222222222222222222222222222222222222222'
    const safeSingleton = '0x41675c099f32341bf84bfc5382af534df5c7461a'
    const safePath = 'registry/safe/calldata-Safe-1.4.1.json'
    const registry: Erc7730Registry = {
      calldataIndex: { [`eip155:1:${safeSingleton}`]: safePath },
      eip712Index: {},
      descriptors: {
        [safePath]: { display: { formats: { 'test()': { intent: 'Safe test', fields: [] } } } }
      }
    }
    const provider = {
      getCode: jest.fn(async () => SAFE_PROXY_V1_4_1_RUNTIME_CODE),
      getStorage: jest.fn(async () => `0x000000000000000000000000${safeSingleton.slice(2)}`)
    }
    const call = { to: safeProxy, value: 0n, data: '0x12345678' }

    // Asking for the errors creates no controller, and the lookup without a provider gets one of
    // its own - so neither leaves a provider-less controller for the lookup with a provider
    expect(getTestErc7730Errors(registry, provider)).toEqual([])
    await expect(getTestErc7730DescriptorForCall(call, 1n, registry)).resolves.toBeNull()

    const descriptor = await getTestErc7730DescriptorForCall(call, 1n, registry, provider)

    expect(descriptor?.path).toBe(safePath)
    expect(provider.getCode).toHaveBeenCalledTimes(1)
  })
})

describe('validateDescriptor', () => {
  const withVisible = (visible: unknown) => ({
    display: {
      formats: { 'test(uint256 amount)': { fields: [{ path: 'amount', visible }] } }
    }
  })

  test.each([
    'always',
    { mustMatch: [0] },
    { mustBe: ['0'] },
    { ifNotIn: [] },
    { mustMatch: [0], ifNotIn: [1] }
  ])('accepts the visibility rule %j', (visible) => {
    expect(validateDescriptor(withVisible(visible))).toBe(true)
  })

  test.each([
    { mustMatch: 0 },
    { mustMatch: '0' },
    { mustBe: { 0: 0 } },
    { ifNotIn: null },
    { mustMatch: [0], ifNotIn: 1 }
  ])('refuses the visibility rule %j, whose values are not a list', (visible) => {
    expect(() => validateDescriptor(withVisible(visible))).toThrow('Invalid ERC-7730 registry data')
  })

  test('refuses a rule with values that are not a list in a nested field', () => {
    const descriptor = {
      display: {
        formats: {
          'test((uint256 amount) order)': {
            fields: [{ path: 'order', fields: [{ path: 'amount', visible: { mustMatch: 0 } }] }]
          }
        }
      }
    }

    expect(() => validateDescriptor(descriptor)).toThrow('Invalid ERC-7730 registry data')
  })
})

describe('selectEip712DescriptorPath', () => {
  const ORDER_V1 = 'Order(uint256 amount)'
  const ORDER_V2 = 'Order(uint256 amount,uint256 deadline)'
  const candidates = [
    { path: 'v1.json', formats: [ORDER_V1, 'Cancel(bytes uid)'] },
    { path: 'v2.json', formats: [ORDER_V2] },
    { path: 'permit.json', formats: ['Permit(address spender)'] }
  ]

  test('picks the descriptor with a format of the message type', () => {
    expect(
      selectEip712DescriptorPath(candidates, 'Order', getEip712EncodeTypeHashFromString(ORDER_V2))
    ).toBe('v2.json')
    expect(
      selectEip712DescriptorPath(candidates, 'Order', getEip712EncodeTypeHashFromString(ORDER_V1))
    ).toBe('v1.json')
  })

  test('picks none for a type no format has, or of another primary type', () => {
    expect(
      selectEip712DescriptorPath(
        candidates,
        'Order',
        getEip712EncodeTypeHashFromString('Order(uint256 price)')
      )
    ).toBe(null)
    expect(
      selectEip712DescriptorPath(candidates, 'Permit', getEip712EncodeTypeHashFromString(ORDER_V1))
    ).toBe(null)
  })

  test('without a type hash, picks only the sole descriptor of the primary type', () => {
    expect(selectEip712DescriptorPath(candidates, 'Permit', null)).toBe('permit.json')
    expect(selectEip712DescriptorPath(candidates, 'Order', null)).toBe(null)
  })
})

describe('ERC-7730 typed messages and the EIP712Domain type', () => {
  const token = '0x1111111111111111111111111111111111111111'
  const getPermit = (domainFields: { name: string; type: string }[]): Message => ({
    fromRequestId: 1,
    accountAddr: '0x3333333333333333333333333333333333333333',
    chainId: 1n,
    signature: null,
    content: {
      kind: 'typedMessage',
      types: {
        EIP712Domain: domainFields,
        Permit: [
          { name: 'owner', type: 'address' },
          { name: 'spender', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'nonce', type: 'uint256' },
          { name: 'deadline', type: 'uint256' }
        ]
      },
      domain: { chainId: 1, verifyingContract: token },
      message: {
        owner: '0x3333333333333333333333333333333333333333',
        spender: '0x2222222222222222222222222222222222222222',
        value: '1',
        nonce: 0,
        deadline: 1900000000
      },
      primaryType: 'Permit'
    }
  })
  const chainIdField = { name: 'chainId', type: 'uint256' }
  const declared = getPermit([chainIdField, { name: 'verifyingContract', type: 'address' }])
  const undeclared = getPermit([chainIdField])
  const { descriptor } = resolveErc7730Message(declared, EMPTY_ERC7730_KNOWN)

  test('looks up a descriptor only for a declared verifying contract', () => {
    expect(descriptor?.path).toBe('built-in/erc2612-permit')
    expect(resolveErc7730Message(undeclared, EMPTY_ERC7730_KNOWN)).toEqual({
      descriptor: null,
      wants: []
    })
  })

  test('humanizes without the undeclared fields and returns the original content', () => {
    const humanized = humanizeMessage(declared, { erc7730Descriptor: descriptor! })
    const humanizedUndeclared = humanizeMessage(undeclared, { erc7730Descriptor: descriptor! })

    expect(stringify(humanized.fullVisualization)).toContain(token)
    expect(stringify(humanizedUndeclared.fullVisualization)).not.toContain(token)
    expect(humanized.content).toEqual(declared.content)
    expect(humanizedUndeclared.content).toEqual(undeclared.content)
  })
})
