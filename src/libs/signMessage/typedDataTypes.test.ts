import { describe, expect, jest, test } from '@jest/globals'

import { Account, AccountOnchainState } from '../../interfaces/account'
import { KeystoreSignerInterface } from '../../interfaces/keystore'
import { Network } from '../../interfaces/network'
import { TypedMessageUserRequest } from '../../interfaces/userRequest'
import { getEIP712Signature } from './signMessage'
import { INVALID_TYPED_DATA_TYPES_MESSAGE, isValidTypedDataTypes } from './typedDataTypes'

const EIP712_DOMAIN = [
  { name: 'name', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' }
]

// The types of a UniswapX limit order, as Uniswap sends them
const LIMIT_ORDER_TYPES = {
  EIP712Domain: EIP712_DOMAIN,
  PermitWitnessTransferFrom: [
    { name: 'permitted', type: 'TokenPermissions' },
    { name: 'spender', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
    { name: 'witness', type: 'LimitOrder' }
  ],
  TokenPermissions: [
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint256' }
  ],
  LimitOrder: [
    { name: 'info', type: 'OrderInfo' },
    { name: 'inputToken', type: 'address' },
    { name: 'inputAmount', type: 'uint256' },
    { name: 'outputs', type: 'OutputToken[]' }
  ],
  OrderInfo: [
    { name: 'reactor', type: 'address' },
    { name: 'swapper', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
    { name: 'additionalValidationContract', type: 'address' },
    { name: 'additionalValidationData', type: 'bytes' }
  ],
  OutputToken: [
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'recipient', type: 'address' }
  ]
}

const withMembers = (members: unknown) => ({ EIP712Domain: EIP712_DOMAIN, Test: members })

describe('isValidTypedDataTypes', () => {
  test('accepts types declared the way EIP-712 defines them', () => {
    expect(isValidTypedDataTypes(LIMIT_ORDER_TYPES)).toBe(true)
    expect(
      isValidTypedDataTypes(
        withMembers([
          { name: '_under_score', type: 'bool' },
          { name: '$dollar', type: 'int8' },
          { name: 'value2', type: 'bytes32[2][]' },
          { name: 'data', type: 'bytes1' },
          { name: 'note', type: 'string' },
          { name: 'self', type: 'Test[]' }
        ])
      )
    ).toBe(true)
    expect(isValidTypedDataTypes({ EIP712Domain: [] })).toBe(true)
  })

  test.each([
    ['a member name with a comma', [{ name: 'spender,uint256 nonce', type: 'address' }]],
    ['a member name with brackets', [{ name: 'to)Other(address from', type: 'address' }]],
    ['a member name with a space', [{ name: 'my value', type: 'uint256' }]],
    ['a member name that starts with a digit', [{ name: '1value', type: 'uint256' }]],
    ['an empty member name', [{ name: '', type: 'uint256' }]],
    [
      'two members of the same name',
      [
        { name: 'value', type: 'uint256' },
        { name: 'value', type: 'address' }
      ]
    ],
    ['an undeclared struct', [{ name: 'value', type: 'Missing' }]],
    ['an integer without a size', [{ name: 'value', type: 'uint' }]],
    ['an integer of an invalid size', [{ name: 'value', type: 'uint7' }]],
    ['an integer larger than 256 bits', [{ name: 'value', type: 'int264' }]],
    ['bytes larger than 32', [{ name: 'value', type: 'bytes33' }]],
    ['bytes of size zero', [{ name: 'value', type: 'bytes0' }]],
    ['a size with a leading zero', [{ name: 'value', type: 'uint08' }]],
    ['an array of length zero', [{ name: 'value', type: 'uint256[0]' }]],
    ['an unclosed array', [{ name: 'value', type: 'uint256[' }]],
    ['an array with a length that is not a number', [{ name: 'value', type: 'uint256[a]' }]],
    ['a member type with a space', [{ name: 'value', type: 'uint256 value,address' }]],
    ['a member without a type', [{ name: 'value' }]],
    ['a member that is not an object', ['uint256 value']],
    ['members that are not a list', { name: 'value', type: 'uint256' }]
  ])('rejects %s', (_, members) => {
    expect(isValidTypedDataTypes(withMembers(members))).toBe(false)
  })

  test('rejects struct names that are not identifiers or are named as an atomic type', () => {
    const member = [{ name: 'value', type: 'uint256' }]

    expect(isValidTypedDataTypes({ 'Order,uint256 x': member })).toBe(false)
    expect(isValidTypedDataTypes({ 'Order(uint256 value)': member })).toBe(false)
    expect(isValidTypedDataTypes({ uint256: member })).toBe(false)
    expect(isValidTypedDataTypes({ address: member })).toBe(false)
    expect(isValidTypedDataTypes(null)).toBe(false)
    expect(isValidTypedDataTypes([member])).toBe(false)
  })
})

describe('getEIP712Signature', () => {
  test('refuses to sign typed data whose names are not identifiers, before asking the signer', async () => {
    const signTypedData = jest.fn(async () => '0x')
    const signer = { key: { addr: '0x' }, signTypedData } as unknown as KeystoreSignerInterface
    const account = { addr: '0x1111111111111111111111111111111111111111' } as Account
    const message = {
      types: {
        EIP712Domain: EIP712_DOMAIN,
        Mail: [{ name: 'from,address to', type: 'address' }]
      },
      domain: { name: 'Test', chainId: 1, verifyingContract: account.addr },
      message: {},
      primaryType: 'Mail'
    } as unknown as TypedMessageUserRequest['meta']['params']

    await expect(
      getEIP712Signature(message, account, {} as AccountOnchainState, signer, {
        chainId: 1n
      } as Network)
    ).rejects.toThrow(INVALID_TYPED_DATA_TYPES_MESSAGE)
    expect(signTypedData).not.toHaveBeenCalled()
  })
})
