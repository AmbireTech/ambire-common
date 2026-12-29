import { Interface, ZeroAddress } from 'ethers'
import { encodeFunctionData, parseAbi } from 'viem'

import { describe, expect, test } from '@jest/globals'

import OneInchModule from '.'
import humanizerInfo from '../../../../consts/humanizer/humanizerInfo.json'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerMeta } from '../../interfaces'
import { compareHumanizerVisualizations } from '../../testHelpers'
import {
  getAction,
  getLabel,
  getRecipientText,
  getRowLabel,
  getRowValues,
  getToken
} from '../../utils'

// @TODO
// https://github.com/AmbireTech/ambire-app/issues/2376
const transactions = [
  // cancel order
  {
    to: '0x111111125421cA6dc452d289314280a0f8842A65',
    value: 0n,
    data: '0xb68fb0208a000000000000000000000012540000000066719134000000000000000000008251f6b93acf78f5f41c61edfcfe708ea5c5068a1b9227001eafe3811e524471'
  },
  // unoswap2
  {
    to: '0x111111125421ca6dc452d289314280a0f8842a65',
    value: 0n,
    data: '0x8770ba91000000000000000000000000c3ec80343d2bae2f8e680fdadde7c17e71e114ea00000000000000000000000000000000000000000000000001aacac053770b47000000000000000000000000000000000000000000000000000000000001339008000000000000003b6d0340ff2bbcb399ad50bbd06debadd47d290933ae103800000000000000003b8b87c0bdd5e7d186ec062cc46c0fb52a48f52827baf941e26b9977'
  },
  // swap() pol for wmatc via swap
  {
    to: '0x111111125421ca6dc452d289314280a0f8842a65',
    value: 11021000000000000000n,
    data: '0x07ed2379000000000000000000000000e37e799d5077682fa0a244d46e5649f71457bd09000000000000000000000000eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee0000000000000000000000000d500b1d8e8ef31e21c99d1db9a6444d3adf1270000000000000000000000000e37e799d5077682fa0a244d46e5649f71457bd09000000000000000000000000d8da6bf26964af9d7eed9e03e53415d37aa9604500000000000000000000000000000000000000000000000098f2751bb5948000000000000000000000000000000000000000000000000000982eaf67173b70000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000012000000000000000000000000000000000000000000000000000000000000000b400000000000000000000000000000000000000000000009600006800001a40610d500b1d8e8ef31e21c99d1db9a6444d3adf1270d0e30db080206c4eca270d500b1d8e8ef31e21c99d1db9a6444d3adf1270111111125421ca6dc452d289314280a0f8842a6500000000000000000000000000000000000000000000000098f2751bb59480000020d6bdbf780d500b1d8e8ef31e21c99d1db9a6444d3adf1270111111125421ca6dc452d289314280a0f8842a65000000000000000000000000e26b9977'
  },
  // pol for usdc via ethUnoswap(uint256,uint256)
  {
    to: '0x111111125421ca6dc452d289314280a0f8842a65',
    value: 301049290996040n,
    data: '0xa76dfc3b00000000000000000000000000000000000000000000000000000000000000a200800000000000003b6d03406d9e8dbb2779853db00418d4dcf96f3987cfc9d2e26b9977'
  },
  // unoswap
  {
    to: '0x111111125421ca6dc452d289314280a0f8842a65',
    value: 0n,
    data: '0x83800a8e0000000000000000000000008f3cf7ad23cd3cadbd9735aff958023239c6a0630000000000000000000000000000000000000000000000000061a6eac6f128a100000000000000000000000000000000000000000000000000b16f2e7c0ae66a18000000000000003b6d0340eef611894ceae652979c9d0dae1deb597790c6ee2a6f45f2'
  },
  // unoswapTo swap USDC to DAI
  {
    to: '0x111111125421cA6dc452d289314280a0f8842A65',
    value: 0n,
    data: '0xe2c95c8200000000000000000000000075dca6377c1a3365c98e8c63abe36ced51546723000000000000000000000000c2132d05d31c914a87c6611c10748aeb04b58e8f00000000000000000000000000000000000000000000000000000000001e84800000000000000000000000000000000000000000000000001ba26140b741b88708000000000000003b6d034059153f27eefe07e5ece4f9304ebba1da6f53ca88e26b9977'
  },
  // unoswap3
  {
    to: '0x111111125421cA6dc452d289314280a0f8842A65',
    value: 0n,
    data: '0x193674720000000000000000000000008f3cf7ad23cd3cadbd9735aff958023239c6a06300000000000000000000000000000000000000000000001ab9bfd7f95b940000000000000000000000000000000000000000000000000001fecab348d039673748000300031000100a0000001d8b86e3d88cdb2d34688e87e72f388cb541b7c82000000000000000000000006b75f2189f0e11c52e814e09e280eb1a9a8a094a2080000000000000000000000a28c2f5e0e8463e047c203f00f649812ae67e4fddc5239b'
  }
]
const ZERO = '0x0000000000000000000000000000000000000000'
const OTHER = '0x1234567890123456789012345678901234567890'
const ACCOUNT = '0x6969174FD72466430a46e18234D0b530c9FD5f49'
const accountOp: AccountOp = {
  accountAddr: ACCOUNT,
  chainId: 42161n,
  // this may not be defined, in case the user has not picked a key yet
  signingKeyAddr: null,
  signingKeyType: null,
  // this may not be set in case we haven't set it yet
  nonce: null,
  calls: [],
  gasLimit: null,
  signature: null,
  gasFeePayment: null
  // This is fed into the humanizer to help visualize the accountOp
  // This can contain info like the value of specific share tokens at the time of signing,
  // or any other data that needs to otherwise be retrieved in an async manner and/or needs to be
  // "remembered" at the time of signing in order to visualize history properly
  // humanizerMeta: {}
}
describe('1Inch', () => {
  test('basic', () => {
    const [cancelOrder, , swap] = transactions
    const irCalls = [cancelOrder!, swap!].map((c) =>
      OneInchModule(accountOp, c, humanizerInfo as HumanizerMeta)
    )
    compareHumanizerVisualizations(irCalls, [
      [getAction('Cancel order'), getLabel('with order hash 0x825...471')],
      [
        getAction('Swap'),
        getToken('0x0000000000000000000000000000000000000000', 11021000000000000000n),
        getLabel('for'),
        getToken('0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270', 10965895000000000000n),
        ...getRecipientText(accountOp.accountAddr, '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045')
      ]
    ])
  })

  describe('swap with the zero address as receiver', () => {
    test('does not show a receiver for a V6 swap, because the router then pays the caller', () => {
      const swap = transactions[2]!
      const call = {
        ...swap,
        data: swap.data.replace('d8da6bf26964af9d7eed9e03e53415d37aa96045', '0'.repeat(40))
      }
      const irCall = OneInchModule(accountOp, call, humanizerInfo as HumanizerMeta)
      compareHumanizerVisualizations(
        [irCall],
        [
          [
            getAction('Swap'),
            getToken(ZeroAddress, 11021000000000000000n),
            getLabel('for'),
            getToken('0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270', 10965895000000000000n)
          ]
        ]
      )
    })

    describe('V5 swap', () => {
      const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
      const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
      const getV5SwapCall = (dstReceiver: `0x${string}`) => ({
        to: '0x1111111254EEB25477B68fb85Ed929f73A960582',
        value: 0n,
        data: encodeFunctionData({
          abi: parseAbi([
            'function swap(address executor, (address srcToken, address dstToken, address srcReceiver, address dstReceiver, uint256 amount, uint256 minReturnAmount, uint256 flags) desc, bytes permit, bytes data) payable returns (uint256 returnAmount, uint256 spentAmount)'
          ]),
          args: [
            '0x1234567890123456789012345678901234567890',
            {
              srcToken: USDC,
              dstToken: DAI,
              srcReceiver: '0x1234567890123456789012345678901234567890',
              dstReceiver,
              amount: 1000000n,
              minReturnAmount: 990000000000000000n,
              flags: 0n
            },
            '0x',
            '0x'
          ]
        })
      })
      const swapOnly = [
        getAction('Swap'),
        getToken(USDC, 1000000n),
        getLabel('for'),
        getToken(DAI, 990000000000000000n)
      ]

      test('does not show a receiver when it is the zero address', () => {
        const irCall = OneInchModule(accountOp, getV5SwapCall(ZERO), humanizerInfo as HumanizerMeta)
        compareHumanizerVisualizations([irCall], [swapOnly])
      })

      test('shows the receiver when it is another address', () => {
        const irCall = OneInchModule(
          accountOp,
          getV5SwapCall(OTHER),
          humanizerInfo as HumanizerMeta
        )
        compareHumanizerVisualizations(
          [irCall],
          [[...swapOnly, ...getRecipientText(accountOp.accountAddr, OTHER)]]
        )
      })
    })
  })

  describe('swaps that name no token for the received amount', () => {
    const ROUTERS = {
      V3: '0x11111112542D85B3EF69AE05771c2dCCff4fAa26',
      V4: '0x1111111254fb6c44bAC0beD2854e76F90643097d',
      V5: '0x1111111254EEB25477B68fb85Ed929f73A960582',
      V6: '0x111111125421cA6dc452d289314280a0f8842A65'
    }
    const USDT = '0xc2132d05d31c914a87c6611c10748aeb04b58e8f'
    const POOL = '0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640'
    // The routers read an address from the last 20 bytes and use the rest for flags
    const flagged = (address: string) => (1n << 200n) | BigInt(address)
    const POOLS = [1n, flagged(POOL)]
    const POOLS_AS_BYTES = [`0x${'0'.repeat(24)}${POOL.slice(2)}`]
    const AMOUNT = 2000000n
    const MIN_RETURN = 999n

    const getShown = (
      router: string,
      signature: string,
      args: unknown[],
      { value = 0n, chainId = 1n }: { value?: bigint; chainId?: bigint } = {}
    ) => {
      const irCall = OneInchModule(
        { ...accountOp, chainId },
        { to: router, value, data: new Interface([signature]).encodeFunctionData(signature, args) },
        humanizerInfo as HumanizerMeta
      )
      expect(irCall.fullVisualization?.intent.map(({ content }) => content)).toEqual(['Swap'])
      expect(irCall.preferredOverErc7730).toBe(true)

      const rows = irCall.fullVisualization!.fields.map((row) => {
        const part = getRowValues(row)[0]!
        const text = part.type === 'token' ? `${part.value} of ${part.address}` : part.address
        return `${getRowLabel(row)}: ${text ?? part.content}`
      })
      return { rows, warnings: irCall.warnings?.map(({ code }) => code) }
    }
    const getRows = (...params: Parameters<typeof getShown>) => {
      const { rows, warnings } = getShown(...params)
      expect(warnings).toEqual([])

      return rows
    }
    const rowsOf = (sent: string, recipient = ACCOUNT) => [
      `Amount to Send: ${sent}`,
      `Beneficiary: ${recipient.toLowerCase()}`,
      `Last pool: ${POOL}`
    ]

    type SwapCase = [version: keyof typeof ROUTERS, signature: string, args: unknown[]]
    const swapsToAccount: SwapCase[] = [
      [
        'V3',
        'unoswap(address,uint256,uint256,bytes32[])',
        [USDT, AMOUNT, MIN_RETURN, POOLS_AS_BYTES]
      ],
      [
        'V3',
        'unoswapWithPermit(address,uint256,uint256,bytes32[],bytes)',
        [USDT, AMOUNT, MIN_RETURN, POOLS_AS_BYTES, '0x12']
      ],
      [
        'V4',
        'unoswap(address,uint256,uint256,bytes32[])',
        [USDT, AMOUNT, MIN_RETURN, POOLS_AS_BYTES]
      ],
      ['V5', 'unoswap(address,uint256,uint256,uint256[])', [USDT, AMOUNT, MIN_RETURN, POOLS]],
      [
        'V6',
        'unoswap(uint256,uint256,uint256,uint256)',
        [flagged(USDT), AMOUNT, MIN_RETURN, flagged(POOL)]
      ],
      [
        'V6',
        'unoswap2(uint256,uint256,uint256,uint256,uint256)',
        [flagged(USDT), AMOUNT, MIN_RETURN, 1n, flagged(POOL)]
      ],
      [
        'V6',
        'unoswap3(uint256,uint256,uint256,uint256,uint256,uint256)',
        [flagged(USDT), AMOUNT, MIN_RETURN, 1n, 1n, flagged(POOL)]
      ]
    ]
    swapsToAccount.forEach(([version, signature, args]) => {
      test(`shows the sent token of ${version} ${signature}`, () => {
        expect(getRows(ROUTERS[version], `function ${signature}`, args)).toEqual(
          rowsOf(`${AMOUNT} of ${USDT}`)
        )
      })
    })

    const swapsToOther: SwapCase[] = [
      [
        'V5',
        'unoswapTo(address,address,uint256,uint256,uint256[])',
        [OTHER, USDT, AMOUNT, MIN_RETURN, POOLS]
      ],
      [
        'V5',
        'unoswapToWithPermit(address,address,uint256,uint256,uint256[],bytes)',
        [OTHER, USDT, AMOUNT, MIN_RETURN, POOLS, '0x12']
      ],
      [
        'V6',
        'unoswapTo(uint256,uint256,uint256,uint256,uint256)',
        [flagged(OTHER), flagged(USDT), AMOUNT, MIN_RETURN, flagged(POOL)]
      ],
      [
        'V6',
        'unoswapTo2(uint256,uint256,uint256,uint256,uint256,uint256)',
        [flagged(OTHER), flagged(USDT), AMOUNT, MIN_RETURN, 1n, flagged(POOL)]
      ],
      [
        'V6',
        'unoswapTo3(uint256,uint256,uint256,uint256,uint256,uint256,uint256)',
        [flagged(OTHER), flagged(USDT), AMOUNT, MIN_RETURN, 1n, 1n, flagged(POOL)]
      ]
    ]
    swapsToOther.forEach(([version, signature, args]) => {
      test(`shows the receiver of ${version} ${signature}`, () => {
        expect(getRows(ROUTERS[version], `function ${signature}`, args)).toEqual(
          rowsOf(`${AMOUNT} of ${USDT}`, OTHER)
        )
      })
    })

    test('shows the ETH that the call sends', () => {
      const ethCases: [string, string, unknown[], string][] = [
        [ROUTERS.V6, 'ethUnoswap(uint256,uint256)', [MIN_RETURN, flagged(POOL)], ACCOUNT],
        [
          ROUTERS.V6,
          'ethUnoswap2(uint256,uint256,uint256)',
          [MIN_RETURN, 1n, flagged(POOL)],
          ACCOUNT
        ],
        [
          ROUTERS.V6,
          'ethUnoswap3(uint256,uint256,uint256,uint256)',
          [MIN_RETURN, 1n, 1n, flagged(POOL)],
          ACCOUNT
        ],
        [
          ROUTERS.V6,
          'ethUnoswapTo(uint256,uint256,uint256)',
          [flagged(OTHER), MIN_RETURN, flagged(POOL)],
          OTHER
        ],
        [
          ROUTERS.V6,
          'ethUnoswapTo2(uint256,uint256,uint256,uint256)',
          [flagged(OTHER), MIN_RETURN, 1n, flagged(POOL)],
          OTHER
        ],
        [
          ROUTERS.V6,
          'ethUnoswapTo3(uint256,uint256,uint256,uint256,uint256)',
          [flagged(OTHER), MIN_RETURN, 1n, 1n, flagged(POOL)],
          OTHER
        ],
        [
          ROUTERS.V4,
          'uniswapV3Swap(uint256,uint256,uint256[])',
          [AMOUNT, MIN_RETURN, POOLS],
          ACCOUNT
        ],
        [
          ROUTERS.V5,
          'uniswapV3SwapTo(address,uint256,uint256,uint256[])',
          [OTHER, AMOUNT, MIN_RETURN, POOLS],
          OTHER
        ]
      ]
      ethCases.forEach(([router, signature, args, recipient]) =>
        expect(getRows(router, `function ${signature}`, args, { value: AMOUNT })).toEqual(
          rowsOf(`${AMOUNT} of ${ZERO}`, recipient)
        )
      )
    })

    test('shows an unknown sent token and warns when a Uniswap V3 pool decides it', () => {
      const v3Pool = (1n << 253n) | BigInt(POOL)
      const v3SwapToWithPermit =
        'uniswapV3SwapToWithPermit(address,address,uint256,uint256,uint256[],bytes)'
      const permitArgs = [OTHER, USDT, AMOUNT, MIN_RETURN, POOLS, '0x12']
      const cases: [...SwapCase, recipient?: string][] = [
        ['V4', 'uniswapV3Swap(uint256,uint256,uint256[])', [AMOUNT, MIN_RETURN, POOLS]],
        ['V5', 'uniswapV3Swap(uint256,uint256,uint256[])', [AMOUNT, MIN_RETURN, POOLS]],
        [
          'V5',
          'uniswapV3SwapTo(address,uint256,uint256,uint256[])',
          [OTHER, AMOUNT, MIN_RETURN, POOLS],
          OTHER
        ],
        ['V4', v3SwapToWithPermit, permitArgs, OTHER],
        ['V5', v3SwapToWithPermit, permitArgs, OTHER],
        ['V6', 'unoswap(uint256,uint256,uint256,uint256)', [USDT, AMOUNT, MIN_RETURN, v3Pool]],
        [
          'V6',
          'unoswapTo2(uint256,uint256,uint256,uint256,uint256,uint256)',
          [OTHER, USDT, AMOUNT, MIN_RETURN, v3Pool, flagged(POOL)],
          OTHER
        ]
      ]
      cases.forEach(([version, signature, args, recipient]) =>
        expect(getShown(ROUTERS[version], `function ${signature}`, args)).toEqual({
          rows: rowsOf(`${AMOUNT} units of an unknown token`, recipient),
          warnings: ['ONE_INCH_UNKNOWN_SENT_TOKEN']
        })
      )
    })

    test('shows the token that the call names when only a later pool is of Uniswap V3', () => {
      const args = [USDT, AMOUNT, MIN_RETURN, 1n, (1n << 253n) | BigInt(POOL)]
      const signature = 'function unoswap2(uint256,uint256,uint256,uint256,uint256)'
      expect(getRows(ROUTERS.V6, signature, args)).toEqual(rowsOf(`${AMOUNT} of ${USDT}`))
      // A first pool of Curve
      const curveArgs = [USDT, AMOUNT, MIN_RETURN, 2n << 253n, flagged(POOL)]
      expect(getRows(ROUTERS.V6, signature, curveArgs)).toEqual(rowsOf(`${AMOUNT} of ${USDT}`))
    })
  })

  describe('V5 clipperSwapTo', () => {
    const ROUTER_V5 = '0x1111111254EEB25477B68fb85Ed929f73A960582'
    const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
    const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
    const clipperSwapTo = (recipient: `0x${string}`) =>
      encodeFunctionData({
        abi: parseAbi([
          'function clipperSwapTo(address clipperExchange,address recipient,address srcToken,address dstToken,uint256 inputAmount,uint256 outputAmount,uint256 goodUntil,bytes32 r,bytes32 vs) payable returns (uint256)'
        ]),
        args: [
          OTHER,
          recipient,
          USDC,
          DAI,
          1000000n,
          990000000000000000n,
          1n,
          `0x${'0'.repeat(64)}`,
          `0x${'0'.repeat(64)}`
        ]
      })
    const clipperOnly = [
      getAction('Swap'),
      getToken(USDC, 1000000n),
      getLabel('for'),
      getToken(DAI, 990000000000000000n)
    ]
    const humanize = (data: `0x${string}`) =>
      OneInchModule(accountOp, { to: ROUTER_V5, value: 0n, data }, humanizerInfo as HumanizerMeta)

    test('show the receiver when it is another address', () => {
      const recipient = getRecipientText(accountOp.accountAddr, OTHER)
      compareHumanizerVisualizations(
        [humanize(clipperSwapTo(OTHER))],
        [[...clipperOnly, ...recipient]]
      )
    })

    test('do not show a receiver when it is the account', () => {
      compareHumanizerVisualizations([humanize(clipperSwapTo(ACCOUNT))], [clipperOnly])
    })
  })

  test('does not describe the calls when they go to another contract', () => {
    const irCalls = transactions.map((call) =>
      OneInchModule(
        accountOp,
        { ...call, to: '0x1234567890123456789012345678901234567890' },
        humanizerInfo as HumanizerMeta
      )
    )
    irCalls.forEach((irCall) => expect(irCall.fullVisualization).toBeUndefined())
  })

  test('describes the calls to the routers on zkSync', () => {
    const zkSyncRouters = [
      '0x6fd4383cB451173D5f9304F041C7BCBf27d561fF',
      '0x6e2B76966cbD9cF4cC2Fa0D76d24d5241E0ABC2F'
    ]
    zkSyncRouters.forEach((to) => {
      const irCalls = transactions.map((call) =>
        OneInchModule(
          { ...accountOp, chainId: 324n },
          { ...call, to },
          humanizerInfo as HumanizerMeta
        )
      )
      irCalls.forEach((irCall) => expect(irCall.fullVisualization).toBeDefined())
    })
  })

  test('does not describe the calls on a network where the address is another contract', () => {
    // On Base this address is not the Aggregation Router V4
    const irCall = OneInchModule(
      { ...accountOp, chainId: 8453n },
      {
        to: '0x1111111254fb6c44bAC0beD2854e76F90643097d',
        value: 0n,
        data: transactions[4]!.data
      },
      humanizerInfo as HumanizerMeta
    )
    expect(irCall.fullVisualization).toBeUndefined()
  })
})
