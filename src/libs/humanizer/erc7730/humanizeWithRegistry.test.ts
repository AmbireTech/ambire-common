import { describe, expect, jest, test } from '@jest/globals'

import { declareSupportedSchema } from '../../../../test/mocks/erc7730Registry'
import { AccountOp } from '../../accountOp/accountOp'
import { humanizeAccountOp, humanizeMessage } from '../index'

// The bundled registry is a few MB, so only code that passes it in may import it, never the
// humanizer: the UI imports the humanizer too
jest.mock('../../../consts/erc7730', () => {
  throw new Error('The humanizer imports the bundled ERC-7730 registry')
})

const CONTRACT = '0x1111111111111111111111111111111111111111'
const PROXY = '0x2222222222222222222222222222222222222222'
const ACCOUNT = '0x3333333333333333333333333333333333333333'
const SPENDER = '000000000000000000000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

const descriptor = (intent: string, format: string) => ({
  display: { formats: { [format]: { intent, fields: [] } } }
})

const erc7730Registry = declareSupportedSchema({
  calldataIndex: { [`eip155:1:${CONTRACT}`]: 'registry/test/calldata.json' },
  eip712Index: { [`eip155:1:${CONTRACT}`]: ['registry/test/eip712.json'] },
  descriptors: {
    'registry/test/calldata.json': descriptor('From the registry', 'test()'),
    'registry/test/eip712.json': descriptor('Place order', 'Order(uint256 amount)')
  }
})

const makeAccountOp = (to: string, data = '0xf8a8fd6d') =>
  ({
    chainId: 1n,
    accountAddr: ACCOUNT,
    calls: [{ to, value: 0n, data }]
  }) as unknown as AccountOp

const orderMessage = {
  accountAddr: ACCOUNT,
  chainId: 1n,
  content: {
    kind: 'typedMessage',
    types: { Order: [{ name: 'amount', type: 'uint256' }] },
    domain: { chainId: 1, verifyingContract: CONTRACT },
    message: { amount: '1' },
    primaryType: 'Order'
  }
} as any

const intentOf = (visualization: any) => visualization?.[0]?.intent?.[0]?.content

const isErc7730 = (visualization: any) => !!visualization?.some((v: any) => v.type === 'erc7730')

describe('humanizing with an ERC-7730 registry', () => {
  test('describes a call with the registry passed in', () => {
    const [call] = humanizeAccountOp(makeAccountOp(CONTRACT), { erc7730Registry })

    expect(intentOf(call?.fullVisualization)).toBe('From the registry')
  })

  test('describes a typed message with the registry passed in', () => {
    const message = humanizeMessage(orderMessage, { erc7730Registry })

    expect(intentOf(message.fullVisualization)).toBe('Place order')
  })

  test('describes a call to a Safe proxy only when its singleton is given', () => {
    const accountOp = makeAccountOp(PROXY)

    const [unknown] = humanizeAccountOp(accountOp, { erc7730Registry })
    const [known] = humanizeAccountOp(accountOp, {
      erc7730Registry,
      safeSingletons: { [`1:${PROXY}`]: CONTRACT }
    })

    expect(intentOf(unknown?.fullVisualization)).not.toBe('From the registry')
    expect(intentOf(known?.fullVisualization)).toBe('From the registry')
  })

  // An ERC-20 approve and a Permit have built-in descriptors, which need no registry entry
  test('applies no ERC-7730 at all without a registry, not even to a call with a built-in', () => {
    const approve = makeAccountOp(CONTRACT, `0x095ea7b3${SPENDER}${'0'.repeat(63)}5`)

    const [withRegistry] = humanizeAccountOp(approve, { erc7730Registry })
    const [without] = humanizeAccountOp(approve)

    expect(isErc7730(withRegistry?.fullVisualization)).toBe(true)
    expect(isErc7730(without?.fullVisualization)).toBe(false)
  })

  test('applies no ERC-7730 at all to a message without a registry', () => {
    const permit = {
      ...orderMessage,
      content: {
        ...orderMessage.content,
        types: {
          Permit: [
            { name: 'owner', type: 'address' },
            { name: 'spender', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'nonce', type: 'uint256' },
            { name: 'deadline', type: 'uint256' }
          ]
        },
        message: { owner: ACCOUNT, spender: PROXY, value: '1', nonce: '0', deadline: '1' },
        primaryType: 'Permit'
      }
    }

    expect(isErc7730(humanizeMessage(permit, { erc7730Registry }).fullVisualization)).toBe(true)
    expect(isErc7730(humanizeMessage(permit).fullVisualization)).toBe(false)
    expect(isErc7730(humanizeMessage(orderMessage).fullVisualization)).toBe(false)
  })
})
