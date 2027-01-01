import { Interface } from 'ethers'
import { encodeFunctionData, parseAbi, zeroAddress, zeroHash } from 'viem'

import { openSeaModule } from '.'
import humanizerInfo from '../../../../consts/humanizer/humanizerInfo.json'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerMeta, HumanizerVisualization, IrCall } from '../../interfaces'
import { compareHumanizerVisualizations } from '../../testHelpers'
import { getAction, getDeadline, getLabel, getToken } from '../../utils'

const SEAPORT_1_6 = '0x0000000000000068F116a894984e2DB1123eB395'
const nftCollection = '0x1111111111111111111111111111111111111111'
const weth = '0x4200000000000000000000000000000000000006'
const endTime = 1900000000n
const fulfillBasicOrderAbi = parseAbi([
  'function fulfillBasicOrder((address considerationToken, uint256 considerationIdentifier, uint256 considerationAmount, address offerer, address zone, address offerToken, uint256 offerIdentifier, uint256 offerAmount, uint8 basicOrderType, uint256 startTime, uint256 endTime, bytes32 zoneHash, uint256 salt, bytes32 offererConduitKey, bytes32 fulfillerConduitKey, uint256 totalOriginalAdditionalRecipients, (uint256 amount, address recipient)[] additionalRecipients, bytes signature) args) payable returns (bool fulfilled)'
])
const basicOrder = {
  considerationToken: zeroAddress,
  considerationIdentifier: 0n,
  considerationAmount: 1000000000000000000n,
  offerer: '0x2222222222222222222222222222222222222222',
  zone: zeroAddress,
  offerToken: nftCollection,
  offerIdentifier: 7n,
  offerAmount: 1n,
  basicOrderType: 0,
  startTime: 0n,
  endTime,
  zoneHash: zeroHash,
  salt: 0n,
  offererConduitKey: zeroHash,
  fulfillerConduitKey: zeroHash,
  totalOriginalAdditionalRecipients: 0n,
  additionalRecipients: [],
  signature: '0x'
} as const
const fulfillBasicOrderData = encodeFunctionData({
  abi: fulfillBasicOrderAbi,
  args: [basicOrder]
})

const orderType =
  '((address offerer, address zone, (uint8 itemType, address token, uint256 identifierOrCriteria, uint256 startAmount, uint256 endAmount)[] offer, (uint8 itemType, address token, uint256 identifierOrCriteria, uint256 startAmount, uint256 endAmount, address recipient)[] consideration, uint8 orderType, uint256 startTime, uint256 endTime, bytes32 zoneHash, uint256 salt, bytes32 conduitKey, uint256 totalOriginalConsiderationItems) parameters, uint120 numerator, uint120 denominator, bytes signature, bytes extraData)'
const resolverType =
  '(uint256 orderIndex, uint8 side, uint256 index, uint256 identifier, bytes32[] criteriaProof)'
const advancedOrdersInterface = new Interface([
  `function fulfillAdvancedOrder(${orderType} advancedOrder, ${resolverType}[] criteriaResolvers, bytes32 fulfillerConduitKey, address recipient)`,
  `function fulfillAvailableAdvancedOrders(${orderType}[] advancedOrders, ${resolverType}[] criteriaResolvers, (uint256 orderIndex, uint256 itemIndex)[][] offerFulfillments, (uint256 orderIndex, uint256 itemIndex)[][] considerationFulfillments, bytes32 fulfillerConduitKey, address recipient, uint256 maximumFulfilled)`
])

type Item = { itemType: number; token: string; id?: bigint; startAmount: bigint; endAmount: bigint }
const getOrder = (offer: Item[], consideration: Item[]) => {
  const toSeaportItem = ({ itemType, token, id = 0n, startAmount, endAmount }: Item) => [
    itemType,
    token,
    id,
    startAmount,
    endAmount
  ]
  return [
    [
      basicOrder.offerer,
      zeroAddress,
      offer.map(toSeaportItem),
      consideration.map((item) => [...toSeaportItem(item), basicOrder.offerer]),
      0,
      0n,
      endTime,
      zeroHash,
      0n,
      zeroHash,
      consideration.length
    ],
    1n,
    1n,
    '0x',
    '0x'
  ]
}

const accountOp: AccountOp = {
  accountAddr: '0x6969174FD72466430a46e18234D0b530c9FD5f49',
  chainId: 1n,
  signingKeyAddr: null,
  signingKeyType: null,
  nonce: null,
  calls: [],
  id: 'opensea-id',
  gasLimit: null,
  signature: null,
  gasFeePayment: null
}

describe('OpenSea', () => {
  test('describes an order filled on Seaport', () => {
    const call: IrCall = {
      to: SEAPORT_1_6,
      value: 1000000000000000000n,
      data: fulfillBasicOrderData
    }
    const irCall = openSeaModule(accountOp, call, humanizerInfo as HumanizerMeta)
    compareHumanizerVisualizations(
      [irCall],
      [
        [
          getAction('Buy'),
          getToken(nftCollection, 7n),
          getLabel('for'),
          getToken('0x0000000000000000000000000000000000000000', 1000000000000000000n),
          getDeadline(endTime)
        ]
      ]
    )
  })

  test('does not describe the same order when it goes to another contract', () => {
    const call: IrCall = {
      to: '0x1234567890123456789012345678901234567890',
      value: 1000000000000000000n,
      data: fulfillBasicOrderData
    }
    const irCall = openSeaModule(accountOp, call, humanizerInfo as HumanizerMeta)
    expect(irCall.fullVisualization).toBeUndefined()
  })

  const humanize = (data: string) =>
    openSeaModule(accountOp, { to: SEAPORT_1_6, value: 0n, data }, humanizerInfo as HumanizerMeta)
  const nft: Item = { itemType: 2, token: nftCollection, id: 7n, startAmount: 1n, endAmount: 1n }

  test('BUG: includes the fees in the price of a basic order', () => {
    const additionalRecipients = [
      { amount: 50n, recipient: basicOrder.offerer },
      { amount: 25n, recipient: basicOrder.offerer }
    ]
    const data = encodeFunctionData({
      abi: fulfillBasicOrderAbi,
      args: [{ ...basicOrder, considerationAmount: 1000n, additionalRecipients }]
    })

    compareHumanizerVisualizations(
      [humanize(data)],
      [
        [
          getAction('Buy'),
          getToken(nftCollection, 7n),
          getLabel('for'),
          getToken(zeroAddress, 1075n),
          getDeadline(endTime)
        ]
      ]
    )
  })

  test('BUG: describes accepting an offer as selling the NFT', () => {
    const offer = { itemType: 1, token: weth, startAmount: 1000n, endAmount: 1000n }
    const fee = { itemType: 1, token: weth, startAmount: 25n, endAmount: 25n }
    // An offer for the whole collection, so the NFT to give is only in the criteria resolvers
    const anyNft = { ...nft, itemType: 4, id: 0n }
    const basicOffer = {
      ...basicOrder,
      considerationToken: nftCollection,
      considerationIdentifier: 7n,
      considerationAmount: 1n,
      offerToken: weth,
      offerIdentifier: 0n,
      offerAmount: 1000n,
      basicOrderType: 16
    } as const
    const getSale = (id: bigint, fees: HumanizerVisualization[]) => [
      getAction('Sell'),
      getToken(nftCollection, id),
      getLabel('for at least'),
      getToken(weth, 1000n),
      ...fees,
      getDeadline(endTime)
    ]
    const fees = [getLabel('and pay fees of up to'), getToken(weth, 25n)]

    compareHumanizerVisualizations(
      [
        humanize(encodeFunctionData({ abi: fulfillBasicOrderAbi, args: [basicOffer] })),
        humanize(
          encodeFunctionData({
            abi: fulfillBasicOrderAbi,
            args: [
              {
                ...basicOffer,
                additionalRecipients: [{ amount: 25n, recipient: basicOrder.offerer }]
              }
            ]
          })
        ),
        humanize(
          advancedOrdersInterface.encodeFunctionData('fulfillAdvancedOrder', [
            getOrder([offer], [anyNft, fee]),
            [[0, 1, 0, 9n, []]],
            zeroHash,
            accountOp.accountAddr
          ])
        ),
        humanize(
          advancedOrdersInterface.encodeFunctionData('fulfillAvailableAdvancedOrders', [
            [getOrder([offer], [nft]), getOrder([offer], [anyNft, fee])],
            [[1, 1, 0, 9n, []]],
            [],
            [],
            zeroHash,
            accountOp.accountAddr,
            2
          ])
        )
      ],
      [
        getSale(7n, []),
        getSale(7n, fees),
        getSale(9n, fees),
        [...getSale(7n, []), ...getSale(9n, fees)]
      ]
    )
  })

  test('BUG: shows the least the user gets and the most they give when the amounts change over time', () => {
    const encode = (offer: Item[], consideration: Item[]) =>
      advancedOrdersInterface.encodeFunctionData('fulfillAdvancedOrder', [
        getOrder(offer, consideration),
        [],
        zeroHash,
        accountOp.accountAddr
      ])

    compareHumanizerVisualizations(
      [
        humanize(encode([{ itemType: 1, token: weth, startAmount: 5n, endAmount: 1000n }], [nft])),
        humanize(
          encode([nft], [{ itemType: 0, token: zeroAddress, startAmount: 1000n, endAmount: 5n }])
        )
      ],
      [
        [
          getAction('Sell'),
          getToken(nftCollection, 7n),
          getLabel('for at least'),
          getToken(weth, 5n),
          getDeadline(endTime)
        ],
        [
          getAction('Buy'),
          getToken(nftCollection, 7n),
          getLabel('for up to'),
          getToken(zeroAddress, 1000n),
          getDeadline(endTime)
        ]
      ]
    )
  })

  test('merges a batch of the same ERC-1155 order that OpenSea sends with 30 extra copies', () => {
    const price = { itemType: 0, token: zeroAddress, startAmount: 10n, endAmount: 10n }
    const orders = Array.from({ length: 40 }, () => getOrder([{ ...nft, itemType: 3 }], [price]))

    compareHumanizerVisualizations(
      [
        humanize(
          advancedOrdersInterface.encodeFunctionData('fulfillAvailableAdvancedOrders', [
            orders,
            [],
            [],
            [],
            zeroHash,
            accountOp.accountAddr,
            40
          ])
        )
      ],
      [
        [
          getAction('Buy'),
          getLabel('10', true),
          getToken(nftCollection, 7n),
          getLabel('for up to'),
          getToken(zeroAddress, 100n),
          getDeadline(endTime)
        ]
      ]
    )
  })
})
