import { describe, expect, jest, test } from '@jest/globals'

import { AccountOp } from '../../accountOp/accountOp'
import { humanizeAccountOp, humanizeMessage } from '../index'

const CONTRACT = '0x1111111111111111111111111111111111111111'
const PROXY = '0x2222222222222222222222222222222222222222'

jest.mock('../../../consts/erc7730', () => {
  const contract = '0x1111111111111111111111111111111111111111'
  const descriptor = (intent: string, format: string) => ({
    $schema: '../../specs/erc7730-v2.schema.json',
    display: { formats: { [format]: { intent, fields: [] } } }
  })

  return {
    BUNDLED_ERC7730_REGISTRY: {
      calldataIndex: { [`eip155:1:${contract}`]: 'registry/test/calldata.json' },
      eip712Index: { [`eip155:1:${contract}`]: ['registry/test/eip712.json'] },
      descriptors: {
        'registry/test/calldata.json': descriptor('From the registry', 'test()'),
        'registry/test/eip712.json': descriptor('Place order', 'Order(uint256 amount)')
      }
    }
  }
})

const makeAccountOp = (to: string) =>
  ({
    chainId: 1n,
    accountAddr: '0x3333333333333333333333333333333333333333',
    calls: [{ to, value: 0n, data: '0xf8a8fd6d' }]
  }) as unknown as AccountOp

const intentOf = (visualization: any) => visualization?.[0]?.intent?.[0]?.content

describe('humanizing with the bundled ERC-7730 registry', () => {
  test('describes a call with no descriptors passed in', () => {
    const [call] = humanizeAccountOp(makeAccountOp(CONTRACT))

    expect(intentOf(call?.fullVisualization)).toBe('From the registry')
  })

  test('describes a typed message with no descriptor passed in', () => {
    const message = humanizeMessage({
      accountAddr: '0x3333333333333333333333333333333333333333',
      chainId: 1n,
      content: {
        kind: 'typedMessage',
        types: { Order: [{ name: 'amount', type: 'uint256' }] },
        domain: { chainId: 1, verifyingContract: CONTRACT },
        message: { amount: '1' },
        primaryType: 'Order'
      }
    } as any)

    expect(intentOf(message.fullVisualization)).toBe('Place order')
  })

  test('describes a call to a Safe proxy only when its singleton is given', () => {
    const accountOp = makeAccountOp(PROXY)

    const [unknown] = humanizeAccountOp(accountOp)
    const [known] = humanizeAccountOp(accountOp, {
      safeSingletons: { [`1:${PROXY}`]: CONTRACT }
    })

    expect(intentOf(unknown?.fullVisualization)).not.toBe('From the registry')
    expect(intentOf(known?.fullVisualization)).toBe('From the registry')
  })
})
