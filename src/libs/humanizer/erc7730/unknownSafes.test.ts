import { describe, expect, test } from '@jest/globals'

import { declareSupportedSchema } from '../../../../test/mocks/erc7730Registry'
import { AccountOp } from '../../accountOp/accountOp'
import { getUnknownSafesForAccountOp, getUnknownSafesForMessage } from './unknownSafes'

const REGISTERED = '0x1111111111111111111111111111111111111111'
const UNREGISTERED = '0x2222222222222222222222222222222222222222'

const registry = declareSupportedSchema({
  calldataIndex: { [`eip155:1:${REGISTERED}`]: 'registry/test/calldata.json' },
  eip712Index: {},
  descriptors: {
    'registry/test/calldata.json': {
      display: { formats: { 'test()': { intent: 'Test', fields: [] } } }
    }
  }
})

const makeAccountOp = (...targets: string[]) =>
  ({
    chainId: 1n,
    calls: targets.map((to) => ({ to, value: 0n, data: '0x12345678' }))
  }) as unknown as AccountOp

describe('unknown Safes', () => {
  test('lists each address it needs to know about once', () => {
    expect(
      getUnknownSafesForAccountOp(makeAccountOp(UNREGISTERED, REGISTERED, UNREGISTERED), {
        registry
      })
    ).toEqual([{ chainId: 1n, address: UNREGISTERED }])
  })

  test.each([
    ['is a Safe', '0x41675c099f32341bf84bfc5382af534df5c7461a'],
    ['is not a Safe', null]
  ])('does not ask again about an address that is known: it %s', (_, singleton) => {
    expect(
      getUnknownSafesForAccountOp(makeAccountOp(UNREGISTERED), {
        registry,
        safeSingletons: { [`1:${UNREGISTERED}`]: singleton }
      })
    ).toEqual([])
  })

  test('asks about the contract of a Safe transaction message', () => {
    const message = {
      content: {
        kind: 'typedMessage',
        types: { SafeTx: [{ name: 'to', type: 'address' }] },
        domain: { chainId: 1, verifyingContract: UNREGISTERED },
        message: { to: REGISTERED },
        primaryType: 'SafeTx'
      },
      chainId: 1n
    } as any

    expect(getUnknownSafesForMessage(message, { registry })).toEqual([
      { chainId: 1n, address: UNREGISTERED }
    ])
  })
})
