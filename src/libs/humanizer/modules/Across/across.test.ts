import { ZeroAddress } from 'ethers'
import { encodeFunctionData, parseAbi } from 'viem'

import humanizerInfo from '../../../../consts/humanizer/humanizerInfo.json'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerMeta, IrCall } from '../../interfaces'
import { compareHumanizerVisualizations } from '../../testHelpers'
import {
  getAction,
  getAddressVisualization,
  getChain,
  getDeadline,
  getLabel,
  getRecipientText,
  getToken,
  getTokenWithChain
} from '../../utils'
import AcrossModule from './'

const transactions = [
  // bridge via depositV3
  {
    to: '0x9295ee1d8c5b022be115a2ad3c30c72e34e7f096',
    value: 0n,
    data: '0x7b9392320000000000000000000000006969174fd72466430a46e18234d0b530c9fd5f490000000000000000000000006969174fd72466430a46e18234d0b530c9fd5f490000000000000000000000003c499c542cef5e3811e1192ce70d8cc03d5c3359000000000000000000000000af88d065e77c8cc2239327c5edb3a432268e5831000000000000000000000000000000000000000000000000000000000001fe20000000000000000000000000000000000000000000000000000000000001a47f000000000000000000000000000000000000000000000000000000000000a4b100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000066704d77000000000000000000000000000000000000000000000000000000006670a23a0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000018000000000000000000000000000000000000000000000000000000000000000001dc0de0000'
  },
  // bridge via deposit (from Missing humanizations in ambire-common issue)
  {
    to: '0x6f26Bf09B1C792e3228e5467807a900A503c0281',
    value: 0n,
    data: '0x1186ec330000000000000000000000005f46a9f7e04d78fdb38de0c975d9ca07925fe5b000000000000000000000000094b008aa00579c1307b0ef2c499ad98a8ce58e580000000000000000000000000000000000000000000000000000000001312d00000000000000000000000000000000000000000000000000000000000000a4b1000000000000000000000000000000000000000000000000015723eff09016ee0000000000000000000000000000000000000000000000000000000065f2c0140000000000000000000000000000000000000000000000000000000000000100ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff0000000000000000000000000000000000000000000000000000000000000000'
  },
  // bridge native via deposit (live from the dapp)
  {
    to: '0xb4a8d45647445ea9fc3e1058096142390683dbc2',
    value: 11662072378005407n,
    data: '0xe0db3fcf0000000000000000000000005c7bcd6e7de5423a257d81b442095a1a6ced35c5000000000000000000000000d819a17345efa4f014f289b999d6f79215cff974000000000000000000000000c02aaa39b223fe8d0a0e5c4f27ead9083c756cc2000000000000000000000000000000000000000000000000002386f26fc10000000000000000000000000000000000000000000000000000000000000000a4b10000000000000000000000000000000000000000000000000001de78a7a5567c0000000000000000000000000000000000000000000000000000000066713d8f0000000000000000000000000000000000000000000000000000000000000120ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00000000000000000000000000000000000000000000000000000000000000001dc0de0000'
  },
  // bridge via depositV3 with extra bytes appended after the empty message
  {
    to: '0x6f26Bf09B1C792e3228e5467807a900A503c0281',
    value: 0n,
    data: '0x7b939232000000000000000000000000ae376b42699fdb0d80e9cee068a4f75ae6d70d85000000000000000000000000ae376b42699fdb0d80e9cee068a4f75ae6d70d850000000000000000000000004200000000000000000000000000000000000006000000000000000000000000c02aaa39b223fe8d0a0e5c4f27ead9083c756cc200000000000000000000000000000000000000000000000000054cfb71525561000000000000000000000000000000000000000000000000000530a20417a56c0000000000000000000000000000000000000000000000000000000000000001000000000000000000000000cad97616f91872c02ba3553db315db4015cbe850000000000000000000000000000000000000000000000000000000006a1c6237000000000000000000000000000000000000000000000000000000006a1c7e570000000000000000000000000000000000000000000000000000000000000012000000000000000000000000000000000000000000000000000000000000018000000000000000000000000000000000000000000000000000000000000000001dc0de0041a34de09e'
  }
]
const accountOp: AccountOp = {
  accountAddr: '0x6969174FD72466430a46e18234D0b530c9FD5f49',
  chainId: 42161n,
  // this may not be defined, in case the user has not picked a key yet
  signingKeyAddr: null,
  signingKeyType: null,
  // this may not be set in case we haven't set it yet
  nonce: null,
  calls: [],
  gasLimit: null,
  signature: null,
  gasFeePayment: null,
  id: 'across'
  // This is fed into the humanizer to help visualize the accountOp
  // This can contain info like the value of specific share tokens at the time of signing,
  // or any other data that needs to otherwise be retrieved in an async manner and/or needs to be
  // "remembered" at the time of signing in order to visualize history properly
  // humanizerMeta: {}
}
const ARBITRUM_CHAIN_ID = 42161n
const getDepositorText = (depositor: string) => [
  getLabel('and let'),
  getAddressVisualization(depositor),
  getLabel('change the receiver and the amount, or get the tokens back if the bridge fails')
]
describe('Across', () => {
  test('basic', () => {
    const expectedVisualization = [
      [
        getAction('Bridge'),
        getToken('0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', 130592n),
        getLabel('for'),
        getTokenWithChain('0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 107647n, ARBITRUM_CHAIN_ID),
        getLabel('to'),
        getChain(ARBITRUM_CHAIN_ID),
        getDeadline(1718657594n)
      ],
      [
        getAction('Bridge'),
        getToken('0x94b008aa00579c1307b0ef2c499ad98a8ce58e58', 20000000n),
        getLabel('to'),
        getChain(ARBITRUM_CHAIN_ID),
        ...getRecipientText('arbitrary address', '0x5f46a9f7e04d78fdb38de0c975d9ca07925fe5b0')
      ],
      [
        getAction('Bridge'),
        getToken('0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', 10000000000000000n),
        getLabel('to'),
        getChain(42161n),
        ...getRecipientText(ZeroAddress, '0xd819A17345efA4f014F289b999d6f79215cff974')
      ],
      [
        getAction('Bridge'),
        getToken('0x4200000000000000000000000000000000000006', 1492017705276769n),
        getLabel('for'),
        getTokenWithChain('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', 1460847295047020n, 1n),
        getLabel('to'),
        getChain(1n),
        getDeadline(1780252247n),
        ...getRecipientText(accountOp.accountAddr, '0xae376B42699fDB0D80e9ceE068A4f75ae6d70d85'),
        ...getDepositorText('0xae376B42699fDB0D80e9ceE068A4f75ae6d70d85')
      ]
    ]
    const irCalls = transactions.map((c) =>
      AcrossModule(accountOp, c, humanizerInfo as HumanizerMeta)
    )
    compareHumanizerVisualizations(irCalls, expectedVisualization)
  })

  describe('depositV3 depositor', () => {
    const depositV3 = transactions[0]!
    const bridgeOnly = [
      getAction('Bridge'),
      getToken('0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', 130592n),
      getLabel('for'),
      getTokenWithChain('0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 107647n, ARBITRUM_CHAIN_ID),
      getLabel('to'),
      getChain(ARBITRUM_CHAIN_ID),
      getDeadline(1718657594n)
    ]

    test('shows what the depositor can do when it is not the account', () => {
      // The depositor is the first argument, so this replaces only the depositor, not the recipient
      const call = {
        ...depositV3,
        data: depositV3.data.replace(
          '6969174fd72466430a46e18234d0b530c9fd5f49',
          '1234567890123456789012345678901234567890'
        )
      }
      const irCall = AcrossModule(accountOp, call, humanizerInfo as HumanizerMeta)
      compareHumanizerVisualizations(
        [irCall],
        [[...bridgeOnly, ...getDepositorText('0x1234567890123456789012345678901234567890')]]
      )
    })

    test('does not show the depositor when it is the account written in another letter case', () => {
      const lowerCaseAccountOp = { ...accountOp, accountAddr: accountOp.accountAddr.toLowerCase() }
      const irCall = AcrossModule(lowerCaseAccountOp, depositV3, humanizerInfo as HumanizerMeta)
      compareHumanizerVisualizations([irCall], [bridgeOnly])
    })
  })

  describe('deposit with bytes32 arguments', () => {
    const SPOKE_POOL = '0x5c7BCd6E7De5423a257D81B442095A1a6ced35C5'
    const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
    const OTHER = '0x1234567890123456789012345678901234567890'
    const toBytes32 = (address: string): `0x${string}` =>
      `0x${address.slice(2).toLowerCase().padStart(64, '0')}`
    const getDepositCall = (depositor: `0x${string}`, recipient: `0x${string}`) => ({
      to: SPOKE_POOL,
      value: 0n,
      data: encodeFunctionData({
        abi: parseAbi([
          'function deposit(bytes32 depositor,bytes32 recipient,bytes32 inputToken,bytes32 outputToken,uint256 inputAmount,uint256 outputAmount,uint256 destinationChainId,bytes32 exclusiveRelayer,uint32 quoteTimestamp,uint32 fillDeadline,uint32 exclusivityParameter,bytes message) payable'
        ]),
        args: [
          depositor,
          recipient,
          toBytes32(USDC),
          toBytes32('0xaf88d065e77c8cC2239327C5EDb3A432268e5831'),
          1000000n,
          990000n,
          ARBITRUM_CHAIN_ID,
          toBytes32(ZeroAddress),
          1718650000,
          1718657594,
          0,
          '0x'
        ]
      })
    })
    const bridgeOnly = [
      getAction('Bridge'),
      getToken(USDC, 1000000n),
      getLabel('for'),
      getTokenWithChain('0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 990000n, ARBITRUM_CHAIN_ID),
      getLabel('to'),
      getChain(ARBITRUM_CHAIN_ID),
      getDeadline(1718657594n)
    ]
    const humanize = (call: IrCall) => AcrossModule(accountOp, call, humanizerInfo as HumanizerMeta)

    test('describes the deposit like depositV3 when the account is the depositor and receiver', () => {
      const account = toBytes32(accountOp.accountAddr)
      compareHumanizerVisualizations([humanize(getDepositCall(account, account))], [bridgeOnly])
    })

    test('shows another receiver and another depositor', () => {
      const other = toBytes32(OTHER)
      compareHumanizerVisualizations(
        [humanize(getDepositCall(other, other))],
        [
          [
            ...bridgeOnly,
            ...getRecipientText(accountOp.accountAddr, OTHER),
            ...getDepositorText(OTHER)
          ]
        ]
      )
    })

    test('is not described when the receiver is not an EVM address, so no wrong address is shown', () => {
      const account = toBytes32(accountOp.accountAddr)
      const call = getDepositCall(account, `0xff${account.slice(4)}`)
      expect(humanize(call).fullVisualization).toBeUndefined()
    })
  })

  test('does not describe the calls when they go to another contract', () => {
    const irCalls = transactions.map((call) =>
      AcrossModule(
        accountOp,
        { ...call, to: '0x1234567890123456789012345678901234567890' },
        humanizerInfo as HumanizerMeta
      )
    )
    irCalls.forEach((irCall) => expect(irCall.fullVisualization).toBeUndefined())
  })

  test('does not describe a verifier deposit when the spokePool is another contract', () => {
    const verifierCall = transactions[2]!
    expect(
      AcrossModule(accountOp, verifierCall, humanizerInfo as HumanizerMeta).fullVisualization
    ).toBeDefined()
    const irCall = AcrossModule(
      accountOp,
      {
        ...verifierCall,
        data: verifierCall.data.replace(
          '5c7bcd6e7de5423a257d81b442095a1a6ced35c5',
          '1234567890123456789012345678901234567890'
        )
      },
      humanizerInfo as HumanizerMeta
    )
    expect(irCall.fullVisualization).toBeUndefined()
  })
})
