import { Interface, ZeroAddress, ZeroHash } from 'ethers'

import { describe, expect, test } from '@jest/globals'

import { BUNDLED_ERC7730_REGISTRY } from '../../../../consts/erc7730'
import {
  getTestErc7730Descriptors,
  getTestErc7730MessageDescriptor
} from '../../../../controllers/erc7730/testDescriptors'
import { Message } from '../../../../interfaces/userRequest'
import { AccountOp } from '../../../accountOp/accountOp'
import { getErc7730RegistryPath } from '../../erc7730/consts'
import { humanizeAccountOp, humanizeMessage } from '../../index'
import { HumanizerRow, HumanizerStructuredVisualization, HumanizerWarning } from '../../interfaces'
import { getRowCall, getRowLabel, getRowValues } from '../../utils'
import { getOneInchContractName } from './contracts'

const ACCOUNT = '0x6969174fd72466430a46e18234d0b530c9fd5f49'
const OTHER = '0x1234567890123456789012345678901234567890'
const ROUTER = '0x111111125421ca6dc452d289314280a0f8842a65'
const NATIVE_ORDER_FACTORY = '0xe12e0f117d23a5ccc57f8935cd8c4e80cd91ff01'
const LIMIT_ORDER_PROTOCOL_V2 = '0x119c71d3bbac22029622cbaec24854d3d32d2828'
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'

/** `makerTraits` flags */
const HAS_EXTENSION = 1n << 249n
const POST_INTERACTION = 1n << 251n
const NO_PARTIAL_FILLS = 1n << 255n
/** `takerTraits` flags */
const MAKING_AMOUNT = 1n << 255n
const UNWRAP = 1n << 254n
const HAS_TARGET = 1n << 251n

const USDC_AMOUNT = 1000_000000n
const WETH_AMOUNT = 300000000000000000n

const ORDER_AMOUNT_WARNING = 'ONE_INCH_ORDER_AMOUNT_NOT_GUARANTEED'
const FILL_AMOUNT_WARNING = 'ONE_INCH_FILL_AMOUNT_NOT_GUARANTEED'
const OTHER_RECIPIENT_WARNING = 'ONE_INCH_OTHER_RECIPIENT'
const NO_TOKEN_WARNING = 'ONE_INCH_NO_RECEIVED_TOKEN'

const getRowText = (row: HumanizerRow): string => {
  const part = getRowValues(row)[0]!
  const label = getRowLabel(row)
  if (part.type !== 'token') return `${label}: ${part.address ?? part.content}`

  return part.isTickerOnly
    ? `${label}: ${part.address}`
    : `${label}: ${part.value} of ${part.address}`
}
const getShown = (result: {
  fullVisualization?: HumanizerStructuredVisualization
  warnings?: HumanizerWarning[]
}) => ({
  title: result.fullVisualization?.intent.map(({ content }) => content).join(' '),
  rows: result.fullVisualization?.fields.map(getRowText),
  warnings: result.warnings?.map(({ code }) => code) ?? []
})

const humanizeCall = async (
  call: { to: string; value?: bigint; data: string },
  accountAddr = ACCOUNT
) => {
  const accountOp = {
    accountAddr,
    chainId: 1n,
    calls: [{ value: 0n, ...call }]
  } as AccountOp
  const erc7730Descriptors = await getTestErc7730Descriptors(accountOp, BUNDLED_ERC7730_REGISTRY)
  // Every call here has a descriptor, so the module is what decides that it is not used
  expect(erc7730Descriptors[0]).toBeDefined()

  return humanizeAccountOp(accountOp, { erc7730Descriptors }).calls[0]!
}

test('knows every 1inch contract that the ERC-7730 registry describes', () => {
  const { calldataIndex, eip712Index } = BUNDLED_ERC7730_REGISTRY
  const unknownKeys = [...Object.entries(calldataIndex), ...Object.entries(eip712Index)]
    .filter(([, paths]) =>
      [paths].flat().some((path) => getErc7730RegistryPath(path).startsWith('registry/1inch/'))
    )
    .map(([key]) => key)
    .filter((key) => {
      const [, chainId, address] = key.split(':')
      return !getOneInchContractName(BigInt(chainId!), address)
    })

  // Without the module, the descriptor shows amounts that an order does not guarantee. Check the
  // new contract, then add it to `contracts.ts`
  expect(unknownKeys).toEqual([])
})

describe('signing a 1inch order', () => {
  const EIP712Domain = [
    { name: 'name', type: 'string' },
    { name: 'version', type: 'string' },
    { name: 'chainId', type: 'uint256' },
    { name: 'verifyingContract', type: 'address' }
  ]
  const humanizeOrder = async (
    domain: { name: string; version: string; verifyingContract: string },
    fields: [name: string, type: string, value: string][]
  ) => {
    const message = {
      fromRequestId: 1,
      accountAddr: ACCOUNT,
      chainId: 1n,
      signature: null,
      content: {
        kind: 'typedMessage',
        types: { EIP712Domain, Order: fields.map(([name, type]) => ({ name, type })) },
        domain: { ...domain, chainId: '1' },
        primaryType: 'Order',
        message: Object.fromEntries(fields.map(([name, , value]) => [name, value]))
      }
    } as unknown as Message
    const erc7730Descriptor = await getTestErc7730MessageDescriptor(
      message,
      BUNDLED_ERC7730_REGISTRY
    )
    expect(erc7730Descriptor).not.toBeNull()

    return getShown(humanizeMessage(message, { erc7730Descriptor: erc7730Descriptor! }))
  }

  describe('of the Aggregation Router V6', () => {
    const humanizeV6Order = (makerTraits: bigint, receiver = ZeroAddress, takerAsset = WETH) =>
      humanizeOrder({ name: '1inch Aggregation Router', version: '6', verifyingContract: ROUTER }, [
        ['salt', 'uint256', '7'],
        ['maker', 'address', ACCOUNT],
        ['receiver', 'address', receiver],
        ['makerAsset', 'address', USDC],
        ['takerAsset', 'address', takerAsset],
        ['makingAmount', 'uint256', USDC_AMOUNT.toString()],
        ['takingAmount', 'uint256', WETH_AMOUNT.toString()],
        ['makerTraits', 'uint256', makerTraits.toString()]
      ])

    // Without an extension, a call after the fill goes to the maker and cannot change the amounts
    test.each([
      ['no flags', 0n],
      ['a flag that does not change the amounts', NO_PARTIAL_FILLS],
      ['a call to the maker after the fill', POST_INTERACTION]
    ])('shows the amount it asks for with %s', async (_, makerTraits) => {
      expect(await humanizeV6Order(makerTraits)).toEqual({
        title: '1inch Order',
        rows: [
          `From: ${ACCOUNT}`,
          `Send: ${USDC_AMOUNT} of ${USDC}`,
          `Receive minimum: ${WETH_AMOUNT} of ${WETH}`
        ],
        warnings: []
      })
    })

    test('shows no received amount and warns when it has an extension', async () => {
      expect(await humanizeV6Order(HAS_EXTENSION | POST_INTERACTION, OTHER)).toEqual({
        title: '1inch Order',
        rows: [
          `From: ${ACCOUNT}`,
          `Send: ${USDC_AMOUNT} of ${USDC}`,
          `Token to Receive: ${WETH}`,
          `To: ${OTHER}`
        ],
        warnings: [ORDER_AMOUNT_WARNING]
      })
    })

    test('warns when another address gets the tokens', async () => {
      const shown = await humanizeV6Order(0n, OTHER)
      expect(shown.rows).toContain(`To: ${OTHER}`)
      expect(shown.warnings).toEqual([OTHER_RECIPIENT_WARNING])
      expect((await humanizeV6Order(0n, ACCOUNT)).warnings).toEqual([])
    })

    test('does not show the zero address as ETH to receive, and warns', async () => {
      const rows = [`From: ${ACCOUNT}`, `Send: ${USDC_AMOUNT} of ${USDC}`, 'Token to Receive: None']
      expect(await humanizeV6Order(0n, ZeroAddress, ZeroAddress)).toEqual({
        title: '1inch Order',
        rows,
        warnings: [NO_TOKEN_WARNING]
      })
      expect(await humanizeV6Order(HAS_EXTENSION, ZeroAddress, ZeroAddress)).toEqual({
        title: '1inch Order',
        rows,
        warnings: [NO_TOKEN_WARNING, ORDER_AMOUNT_WARNING]
      })
    })
  })

  describe('of the Limit Order Protocol V2', () => {
    const amountsAbi = new Interface([
      'function getMakerAmount(uint256,uint256,uint256)',
      'function getTakerAmount(uint256,uint256,uint256)',
      'function arbitraryStaticCall(address,bytes)'
    ])
    // The protocol adds the last argument when the order is filled
    const getAmountCall = (name: string, amounts: bigint[]) =>
      amountsAbi.encodeFunctionData(name, [...amounts, 0n]).slice(0, -64)
    const PROPORTIONAL = {
      getMakerAmount: getAmountCall('getMakerAmount', [USDC_AMOUNT, WETH_AMOUNT]),
      getTakerAmount: getAmountCall('getTakerAmount', [USDC_AMOUNT, WETH_AMOUNT])
    }
    const humanizeV2Order = ({
      receiver = ZeroAddress,
      getMakerAmount = PROPORTIONAL.getMakerAmount,
      getTakerAmount = PROPORTIONAL.getTakerAmount
    }: { receiver?: string; getMakerAmount?: string; getTakerAmount?: string } = {}) =>
      humanizeOrder(
        {
          name: '1inch Limit Order Protocol',
          version: '2',
          verifyingContract: LIMIT_ORDER_PROTOCOL_V2
        },
        [
          ['salt', 'uint256', '7'],
          ['makerAsset', 'address', USDC],
          ['takerAsset', 'address', WETH],
          ['maker', 'address', ACCOUNT],
          ['receiver', 'address', receiver],
          ['allowedSender', 'address', ZeroAddress],
          ['makingAmount', 'uint256', USDC_AMOUNT.toString()],
          ['takingAmount', 'uint256', WETH_AMOUNT.toString()],
          ['makerAssetData', 'bytes', '0x'],
          ['takerAssetData', 'bytes', '0x'],
          ['getMakerAmount', 'bytes', getMakerAmount],
          ['getTakerAmount', 'bytes', getTakerAmount],
          ['predicate', 'bytes', '0x'],
          ['permit', 'bytes', '0x'],
          ['interaction', 'bytes', '0x']
        ]
      )

    test('is left to the descriptor when the amounts are in proportion or fixed', async () => {
      const orders = await Promise.all([
        humanizeV2Order(),
        humanizeV2Order({ getMakerAmount: '0x', getTakerAmount: '0x' })
      ])
      orders.forEach(({ rows, warnings }) => {
        expect(rows).toContain(`Receive minimum: ${WETH_AMOUNT} of ${WETH}`)
        expect(warnings).toEqual([])
      })
    })

    test('warns when another address gets the tokens', async () => {
      expect((await humanizeV2Order({ receiver: OTHER })).warnings).toEqual([
        OTHER_RECIPIENT_WARNING
      ])
    })

    test.each([
      [
        'calls another contract',
        amountsAbi.encodeFunctionData('arbitraryStaticCall', [OTHER, '0x'])
      ],
      ['uses other amounts', getAmountCall('getTakerAmount', [USDC_AMOUNT, 1n])],
      ['uses the function of the other amount', PROPORTIONAL.getMakerAmount]
    ])('shows no received amount and warns when an amount %s', async (_, getTakerAmount) => {
      expect(await humanizeV2Order({ getTakerAmount })).toEqual({
        title: '1inch Order',
        rows: [
          `From: ${ACCOUNT}`,
          `Send: ${USDC_AMOUNT} of ${USDC}`,
          `Token to Receive: ${WETH}`,
          `Maker amount getter: ${PROPORTIONAL.getMakerAmount}`,
          `Taker amount getter: ${getTakerAmount}`
        ],
        warnings: [ORDER_AMOUNT_WARNING]
      })
      // The amount that the taker gets decides the price too
      expect((await humanizeV2Order({ getMakerAmount: '0x12345678' })).warnings).toEqual([
        ORDER_AMOUNT_WARNING
      ])
    })
  })
})

const ORDER =
  '(uint256 salt,uint256 maker,uint256 receiver,uint256 makerAsset,uint256 takerAsset,uint256 makingAmount,uint256 takingAmount,uint256 makerTraits)'

describe('filling a 1inch order', () => {
  const router = new Interface([
    `function fillOrder(${ORDER} order,bytes32 r,bytes32 vs,uint256 amount,uint256 takerTraits)`,
    `function fillOrderArgs(${ORDER} order,bytes32 r,bytes32 vs,uint256 amount,uint256 takerTraits,bytes args)`,
    `function fillContractOrder(${ORDER} order,bytes signature,uint256 amount,uint256 takerTraits)`,
    `function fillContractOrderArgs(${ORDER} order,bytes signature,uint256 amount,uint256 takerTraits,bytes args)`
  ])
  type FillName = 'fillOrder' | 'fillOrderArgs' | 'fillContractOrder' | 'fillContractOrderArgs'
  type Fill = {
    name?: FillName
    maker?: string
    makerAsset?: string
    makingAmount?: bigint
    takingAmount?: bigint
    makerTraits?: bigint
    amount?: bigint
    takerTraits?: bigint
    args?: string
  }
  /** By default, the account pays 1,000 USDC for the whole order of 0.3 WETH of another address */
  const getFillData = ({
    name = 'fillOrder',
    maker = OTHER,
    makerAsset = WETH,
    makingAmount = WETH_AMOUNT,
    takingAmount = USDC_AMOUNT,
    makerTraits = 0n,
    amount = USDC_AMOUNT,
    takerTraits = 0n,
    args = '0x'
  }: Fill) =>
    router.encodeFunctionData(name, [
      [7n, maker, 0n, makerAsset, USDC, makingAmount, takingAmount, makerTraits],
      ...(name.startsWith('fillContract') ? ['0x1234'] : [ZeroHash, ZeroHash]),
      amount,
      takerTraits,
      ...(name.endsWith('Args') ? [args] : [])
    ])
  const humanizeFill = async (fill: Fill) =>
    getShown(await humanizeCall({ to: ROUTER, data: getFillData(fill) }))

  test('shows what the account sends and receives in every fill function', async () => {
    const names: FillName[] = [
      'fillOrder',
      'fillOrderArgs',
      'fillContractOrder',
      'fillContractOrderArgs'
    ]
    const shownFills = await Promise.all(names.map((name) => humanizeFill({ name })))
    shownFills.forEach((shown) =>
      expect(shown).toEqual({
        title: 'Fill order',
        rows: [
          `Amount to Send: ${USDC_AMOUNT} of ${USDC}`,
          `Amount to Receive: ${WETH_AMOUNT} of ${WETH}`
        ],
        warnings: []
      })
    )
  })

  test('shows the amounts of the filled part, not of the whole order', async () => {
    const { rows } = await humanizeFill({ takingAmount: USDC_AMOUNT * WETH_AMOUNT })
    expect(rows).toEqual([
      `Amount to Send: ${USDC_AMOUNT} of ${USDC}`,
      `Amount to Receive: 1 of ${WETH}`
    ])
  })

  test('counts the amount in the token that the order gives when the fill says so', async () => {
    const amount = WETH_AMOUNT / 3n + 1n
    const { rows } = await humanizeFill({ amount, takerTraits: MAKING_AMOUNT })
    // Rounded up, as the router does
    expect(rows).toEqual([
      `Amount to Send: 333333334 of ${USDC}`,
      `Amount to Receive: ${amount} of ${WETH}`
    ])
  })

  test('shows at most the amounts of the whole order', async () => {
    const wholeOrder = [
      `Amount to Send: ${USDC_AMOUNT} of ${USDC}`,
      `Amount to Receive: ${WETH_AMOUNT} of ${WETH}`
    ]
    expect((await humanizeFill({ amount: 5n * USDC_AMOUNT })).rows).toEqual(wholeOrder)
    expect(
      (await humanizeFill({ amount: 5n * WETH_AMOUNT, takerTraits: MAKING_AMOUNT })).rows
    ).toEqual(wholeOrder)
  })

  test('shows all that the account pays when it is not enough for more than the whole order', async () => {
    const order = { makingAmount: 1n, takingAmount: USDC_AMOUNT }
    expect((await humanizeFill({ ...order, amount: 2n * USDC_AMOUNT - 1n })).rows).toEqual([
      `Amount to Send: ${2n * USDC_AMOUNT - 1n} of ${USDC}`,
      `Amount to Receive: 1 of ${WETH}`
    ])
    expect((await humanizeFill({ ...order, amount: 2n * USDC_AMOUNT })).rows).toEqual([
      `Amount to Send: ${USDC_AMOUNT} of ${USDC}`,
      `Amount to Receive: 1 of ${WETH}`
    ])
  })

  test('shows the account as the one that pays, also when it is the maker', async () => {
    expect((await humanizeFill({ maker: ACCOUNT })).rows).toEqual((await humanizeFill({})).rows)
  })

  test('shows ETH as the sent token when the call sends it for WETH', async () => {
    const data = router.encodeFunctionData('fillOrder', [
      [7n, OTHER, 0n, USDC, WETH, USDC_AMOUNT, WETH_AMOUNT, 0n],
      ZeroHash,
      ZeroHash,
      WETH_AMOUNT,
      0n
    ])
    expect(getShown(await humanizeCall({ to: ROUTER, value: WETH_AMOUNT, data })).rows).toEqual([
      `Amount to Send: ${WETH_AMOUNT} of ${ZeroAddress}`,
      `Amount to Receive: ${USDC_AMOUNT} of ${USDC}`
    ])
  })

  test('does not show the zero address as ETH to receive, and warns', async () => {
    const fill = { makerAsset: ZeroAddress, name: 'fillOrderArgs' } as const
    const sent = `Amount to Send: ${USDC_AMOUNT} of ${USDC}`
    const received = 'Token to Receive: None'
    const extension = { ...fill, makerTraits: HAS_EXTENSION }

    expect(await humanizeFill(fill)).toEqual({
      title: 'Fill order',
      rows: [sent, received],
      warnings: [NO_TOKEN_WARNING]
    })
    expect(await humanizeFill({ ...extension, takerTraits: 5n })).toEqual({
      title: 'Fill order',
      rows: [sent, received],
      warnings: [NO_TOKEN_WARNING]
    })
    expect(await humanizeFill(extension)).toEqual({
      title: 'Fill order',
      rows: [sent, received],
      warnings: [NO_TOKEN_WARNING, FILL_AMOUNT_WARNING]
    })
    expect(await humanizeFill({ ...extension, takerTraits: MAKING_AMOUNT | 5n })).toEqual({
      title: 'Fill order',
      rows: [`Maximum to Send: 5 of ${USDC}`, received],
      warnings: [NO_TOKEN_WARNING]
    })
  })

  test('shows the address that gets the tokens and warns when it is not the account', async () => {
    const fill = { name: 'fillOrderArgs', takerTraits: HAS_TARGET | UNWRAP } as const
    const toOther = await humanizeFill({ ...fill, args: OTHER })
    expect(toOther.rows?.slice(2)).toEqual([`Beneficiary: ${OTHER}`, 'Additional action: Unwrap'])
    expect(toOther.warnings).toEqual([OTHER_RECIPIENT_WARNING])

    const toAccount = await humanizeFill({ ...fill, args: ACCOUNT })
    expect(toAccount.rows?.slice(2)).toEqual(['Additional action: Unwrap'])
    expect(toAccount.warnings).toEqual([])
  })

  describe('with an extension', () => {
    const fill = {
      name: 'fillOrderArgs',
      makerTraits: HAS_EXTENSION,
      args: '0x1234'
    } as const

    test('shows the limit that the router enforces', async () => {
      expect(await humanizeFill({ ...fill, takerTraits: WETH_AMOUNT - 1n })).toEqual({
        title: 'Fill order',
        rows: [
          `Amount to Send: ${USDC_AMOUNT} of ${USDC}`,
          `Minimum to Receive: ${WETH_AMOUNT - 1n} of ${WETH}`
        ],
        warnings: []
      })
      expect(
        await humanizeFill({
          ...fill,
          amount: WETH_AMOUNT,
          takerTraits: MAKING_AMOUNT | (USDC_AMOUNT + 1n)
        })
      ).toEqual({
        title: 'Fill order',
        rows: [
          `Maximum to Send: ${USDC_AMOUNT + 1n} of ${USDC}`,
          `Amount to Receive: ${WETH_AMOUNT} of ${WETH}`
        ],
        warnings: []
      })
    })

    // The router reads the limit from the low 184 bits, so the 185th one is not a limit
    test.each([
      ['no limit', 0n],
      ['a bit that the router ignores', 1n << 184n]
    ])('shows no amount that is not enforced and warns with %s', async (_, limit) => {
      expect(await humanizeFill({ ...fill, takerTraits: limit })).toEqual({
        title: 'Fill order',
        rows: [`Amount to Send: ${USDC_AMOUNT} of ${USDC}`, `Token to Receive: ${WETH}`],
        warnings: [FILL_AMOUNT_WARNING]
      })
      expect(
        await humanizeFill({ ...fill, amount: WETH_AMOUNT, takerTraits: MAKING_AMOUNT | limit })
      ).toEqual({
        title: 'Fill order',
        rows: [`Token to Send: ${USDC}`, `Amount to Receive: ${WETH_AMOUNT} of ${WETH}`],
        warnings: [FILL_AMOUNT_WARNING]
      })
    })
  })

  test('shows a fill inside of a Safe transaction as one that is not nested', async () => {
    const safe = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
    const data = new Interface([
      'function execTransaction(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,bytes signatures)'
    ]).encodeFunctionData('execTransaction', [
      ROUTER,
      0n,
      getFillData({ name: 'fillOrderArgs', makerTraits: HAS_EXTENSION }),
      0,
      0n,
      0n,
      0n,
      ZeroAddress,
      ZeroAddress,
      '0x'
    ])
    const accountOp = {
      accountAddr: ACCOUNT,
      chainId: 1n,
      calls: [{ to: safe, value: 0n, data }]
    } as AccountOp
    const fillDescriptors = await getTestErc7730Descriptors(
      { ...accountOp, calls: [{ to: ROUTER, value: 0n, data: getFillData({}) }] },
      BUNDLED_ERC7730_REGISTRY
    )
    const irCall = humanizeAccountOp(accountOp, {
      erc7730Descriptors: {
        0: {
          descriptor: {},
          innerCalls: [
            { to: ROUTER, value: 0n, data: getFillData({ makerTraits: HAS_EXTENSION }) }
          ],
          innerCallDescriptors: { 0: fillDescriptors[0]! }
        }
      }
    }).calls[0]!
    const nestedFill = irCall.fullVisualization?.fields
      .map(getRowCall)
      .find((call) => call?.intent[0]?.content === 'Fill order')

    expect(nestedFill?.fields.map(getRowText)).toEqual([
      `Amount to Send: ${USDC_AMOUNT} of ${USDC}`,
      `Token to Receive: ${WETH}`
    ])
    expect(irCall.warnings?.map(({ code }) => code)).toContain(FILL_AMOUNT_WARNING)
  })
})

describe('creating a 1inch order that sells ETH', () => {
  const humanizeCreate = async (makerTraits: bigint, receiver: string, takerAsset = USDC) =>
    getShown(
      await humanizeCall({
        to: NATIVE_ORDER_FACTORY,
        value: WETH_AMOUNT,
        data: new Interface([`function create(${ORDER} makerOrder)`]).encodeFunctionData('create', [
          [7n, ACCOUNT, receiver, WETH, takerAsset, WETH_AMOUNT, USDC_AMOUNT, makerTraits]
        ])
      })
    )
  const sendRow = `Amount to Send: ${WETH_AMOUNT} of ${ZeroAddress}`

  test('shows the amount it asks for, and warns only when another address gets it', async () => {
    const shown = {
      title: 'Create order',
      rows: [sendRow, `Receive amount: ${USDC_AMOUNT} of ${USDC}`, `Beneficiary: ${ACCOUNT}`],
      warnings: []
    }
    expect(await humanizeCreate(0n, ACCOUNT)).toEqual(shown)
    expect((await humanizeCreate(0n, OTHER)).warnings).toEqual([OTHER_RECIPIENT_WARNING])
  })

  test('does not show the zero address as ETH to receive, and warns', async () => {
    const rows = [sendRow, 'Token to Receive: None', `Beneficiary: ${ACCOUNT}`]
    expect(await humanizeCreate(0n, ACCOUNT, ZeroAddress)).toEqual({
      title: 'Create order',
      rows,
      warnings: [NO_TOKEN_WARNING]
    })
    expect(await humanizeCreate(HAS_EXTENSION, ACCOUNT, ZeroAddress)).toEqual({
      title: 'Create order',
      rows,
      warnings: [NO_TOKEN_WARNING, ORDER_AMOUNT_WARNING]
    })
  })

  test('shows no received amount and warns when it has an extension', async () => {
    expect(await humanizeCreate(HAS_EXTENSION, OTHER)).toEqual({
      title: 'Create order',
      rows: [sendRow, `Token to Receive: ${USDC}`, `Beneficiary: ${OTHER}`],
      warnings: [ORDER_AMOUNT_WARNING]
    })
  })
})
