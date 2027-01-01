import { decodeFunctionData, parseAbi, toFunctionSelector } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { stringify } from '../../../richJson/richJson'
import { HumanizerCallModule, IrCall } from '../../interfaces'
import {
  getAction,
  getAddressVisualization,
  getDeadline,
  getLabel,
  getStructuredVisualization,
  getToken,
  isHexCall
} from '../../utils'
import isSameAddr from '../../../../utils/isSameAddr'

const fulfillBasicOrderEfficientAbi = parseAbi([
  'function fulfillBasicOrder_efficient_6GL6yc((address considerationToken, uint256 considerationIdentifier, uint256 considerationAmount, address offerer, address zone, address offerToken, uint256 offerIdentifier, uint256 offerAmount, uint8 basicOrderType, uint256 startTime, uint256 endTime, bytes32 zoneHash, uint256 salt, bytes32 offererConduitKey, bytes32 fulfillerConduitKey, uint256 totalOriginalAdditionalRecipients, (uint256 amount, address recipient)[] additionalRecipients, bytes signature) args) payable returns (bool fulfilled)'
] as const)
const fulfillBasicOrderAbi = parseAbi([
  'function fulfillBasicOrder((address considerationToken, uint256 considerationIdentifier, uint256 considerationAmount, address offerer, address zone, address offerToken, uint256 offerIdentifier, uint256 offerAmount, uint8 basicOrderType, uint256 startTime, uint256 endTime, bytes32 zoneHash, uint256 salt, bytes32 offererConduitKey, bytes32 fulfillerConduitKey, uint256 totalOriginalAdditionalRecipients, (uint256 amount, address recipient)[] additionalRecipients, bytes signature) args) payable returns (bool fulfilled)'
])

// using the abi as json here because otherwise viem is not able to determine the type of the first param
const fulfillAvailableAdvancedOrdersAbi = [
  {
    name: 'fulfillAvailableAdvancedOrders',
    type: 'function',
    stateMutability: 'payable',
    inputs: [
      {
        name: 'advancedOrders',
        type: 'tuple[]',
        components: [
          {
            name: 'parameters',
            type: 'tuple',
            components: [
              { name: 'offerer', type: 'address' },
              { name: 'zone', type: 'address' },
              {
                name: 'offer',
                type: 'tuple[]',
                components: [
                  { name: 'itemType', type: 'uint8' },
                  { name: 'token', type: 'address' },
                  { name: 'identifierOrCriteria', type: 'uint256' },
                  { name: 'startAmount', type: 'uint256' },
                  { name: 'endAmount', type: 'uint256' }
                ]
              },
              {
                name: 'consideration',
                type: 'tuple[]',
                components: [
                  { name: 'itemType', type: 'uint8' },
                  { name: 'token', type: 'address' },
                  { name: 'identifierOrCriteria', type: 'uint256' },
                  { name: 'startAmount', type: 'uint256' },
                  { name: 'endAmount', type: 'uint256' },
                  { name: 'recipient', type: 'address' }
                ]
              },
              { name: 'orderType', type: 'uint8' },
              { name: 'startTime', type: 'uint256' },
              { name: 'endTime', type: 'uint256' },
              { name: 'zoneHash', type: 'bytes32' },
              { name: 'salt', type: 'uint256' },
              { name: 'conduitKey', type: 'bytes32' },
              { name: 'totalOriginalConsiderationItems', type: 'uint256' }
            ]
          },
          { name: 'numerator', type: 'uint120' },
          { name: 'denominator', type: 'uint120' },
          { name: 'signature', type: 'bytes' },
          { name: 'extraData', type: 'bytes' }
        ]
      },
      {
        name: 'criteriaResolvers',
        type: 'tuple[]',
        components: [
          { name: 'orderIndex', type: 'uint256' },
          { name: 'side', type: 'uint8' },
          { name: 'index', type: 'uint256' },
          { name: 'identifier', type: 'uint256' },
          { name: 'criteriaProof', type: 'bytes32[]' }
        ]
      },
      {
        name: 'offerFulfillments',
        type: 'tuple[][]',
        components: [
          { name: 'orderIndex', type: 'uint256' },
          { name: 'itemIndex', type: 'uint256' }
        ]
      },
      {
        name: 'considerationFulfillments',
        type: 'tuple[][]',
        components: [
          { name: 'orderIndex', type: 'uint256' },
          { name: 'itemIndex', type: 'uint256' }
        ]
      },
      { name: 'fulfillerConduitKey', type: 'bytes32' },
      { name: 'recipient', type: 'address' },
      { name: 'maximumFulfilled', type: 'uint256' }
    ],
    outputs: [
      { name: 'availableOrders', type: 'bool[]' },
      {
        name: 'executions',
        type: 'tuple[]',
        components: [
          {
            name: 'item',
            type: 'tuple',
            components: [
              { name: 'itemType', type: 'uint8' },
              { name: 'token', type: 'address' },
              { name: 'identifier', type: 'uint256' },
              { name: 'amount', type: 'uint256' },
              { name: 'recipient', type: 'address' }
            ]
          },
          { name: 'offerer', type: 'address' },
          { name: 'conduitKey', type: 'bytes32' }
        ]
      }
    ]
  }
] as const

const fulfillAdvancedOrderAbi = parseAbi([
  'function fulfillAdvancedOrder(((address offerer, address zone, (uint8 itemType, address token, uint256 identifierOrCriteria, uint256 startAmount, uint256 endAmount)[] offer, (uint8 itemType, address token, uint256 identifierOrCriteria, uint256 startAmount, uint256 endAmount, address recipient)[] consideration, uint8 orderType, uint256 startTime, uint256 endTime, bytes32 zoneHash, uint256 salt, bytes32 conduitKey, uint256 totalOriginalConsiderationItems) parameters, uint120 numerator, uint120 denominator, bytes signature, bytes extraData), (uint256 orderIndex, uint8 side, uint256 index, uint256 identifier, bytes32[] criteriaProof)[], bytes32 fulfillerConduitKey, address recipient) payable returns (bool fulfilled)'
])

interface Asset {
  address: string
  isNft: boolean
  id: bigint
  amount: bigint
}
interface Order {
  items: Asset[]
  payment: Asset[]
  end: bigint
}
type CriteriaResolver = { orderIndex: bigint; side: number; index: bigint; identifier: bigint }

/** Seaport item types: 0 native, 1 ERC-20, 2 and 3 NFTs, 4 and 5 any NFT that fits a criteria */
const FIRST_NFT_ITEM_TYPE = 2
/** From this type on, a basic order is an ERC-20 offer for an NFT of the user */
const FIRST_BASIC_OFFER_ORDER_TYPE = 16
const OFFER_SIDE = 0
const CONSIDERATION_SIDE = 1

const parsePrice = (price: bigint, numerator: bigint, denumerator: bigint): bigint =>
  BigInt((price * numerator) / denumerator)
const parseOrder = (
  order: any,
  orderIndex: number,
  criteriaResolvers: readonly CriteriaResolver[]
): Order => {
  const { parameters: params, numerator: num, denominator: denum } = order
  const { offer: offers, consideration, endTime } = params
  // An offer can be for any NFT of a collection. Which one is given is in the resolvers then
  const getNftId = (side: number, index: number, identifierOrCriteria: bigint) =>
    criteriaResolvers.find(
      (r) => Number(r.orderIndex) === orderIndex && r.side === side && Number(r.index) === index
    )?.identifier ?? identifierOrCriteria

  const items = offers.map((o: any, index: number): Asset => {
    const { itemType, token: address, identifierOrCriteria, startAmount, endAmount } = o
    const isNft = Number(itemType) >= FIRST_NFT_ITEM_TYPE
    // Amounts can change over time, so what the user gets is at least the lower one
    const amount = !isNft && endAmount < startAmount ? endAmount : startAmount
    return {
      address,
      isNft,
      id: getNftId(OFFER_SIDE, index, identifierOrCriteria),
      amount: parsePrice(amount, num, denum)
    }
  })
  const payment: Asset[] = []
  const tokenPayments: { [addr: string]: bigint } = {}
  consideration.forEach((o: any, index: number) => {
    const { itemType, token, identifierOrCriteria, startAmount, endAmount } = o
    // and what the user gives is up to the higher one
    const amount = parsePrice(startAmount > endAmount ? startAmount : endAmount, num, denum)
    if (Number(itemType) >= FIRST_NFT_ITEM_TYPE) {
      const id = getNftId(CONSIDERATION_SIDE, index, identifierOrCriteria)
      payment.push({ address: token, isNft: true, id, amount })
    } else {
      tokenPayments[token] = (tokenPayments[token] || 0n) + amount
    }
  })
  Object.entries(tokenPayments).forEach(([address, amount]) => {
    payment.push({ address, isNft: false, id: 0n, amount })
  })
  return { items, payment, end: BigInt(endTime) }
}

const dedupe1155Orders = (orders: Order[]): Order[] => {
  if (!orders[0] || orders.length <= 30) return orders
  const uniqueOrders = [...new Set(orders.map((o) => stringify(o)))]
  if (uniqueOrders.length > 1) return orders
  if (orders[0].items.length > 1) return orders
  if (orders[0].payment.length > 1) return orders
  // if (uniqueOrders.items.length > 1) return orders
  const correctNumberOfOrders = BigInt(orders.length - 30)
  const finalOrder = orders[0]
  if (!finalOrder.items[0]) return orders
  if (!finalOrder.payment[0]) return orders
  finalOrder.items[0].amount *= correctNumberOfOrders
  finalOrder.payment[0].amount *= correctNumberOfOrders
  return [finalOrder]
}
const humanizeAsset = ({ address, isNft, id, amount }: Asset) => {
  if (!isNft) return [getToken(address, amount)]
  if (amount === 1n) return [getToken(address, id)]
  return [getLabel(amount.toString(), true), getToken(address, id)]
}
const humanizerOrder = ({ items, payment, end }: Order) => {
  const nftsToGive = payment.filter(({ isNft }) => isNft)
  const isOfferForNfts = !!nftsToGive.length && items.every(({ isNft }) => !isNft)

  if (isOfferForNfts) {
    const fees = payment.filter(({ isNft }) => !isNft)
    return [
      getAction('Sell'),
      ...nftsToGive.flatMap(humanizeAsset),
      getLabel('for at least'),
      ...items.flatMap(humanizeAsset),
      ...(fees.length ? [getLabel('and pay fees of up to'), ...fees.flatMap(humanizeAsset)] : []),
      getDeadline(end)
    ]
  }

  return [
    getAction('Buy'),
    ...items.flatMap(humanizeAsset),
    getLabel('for up to'),
    ...payment.flatMap(humanizeAsset),
    getDeadline(end)
  ]
}

const fulfillBasicOrderEfficientSelector = toFunctionSelector(fulfillBasicOrderEfficientAbi[0])
const fulfillBasicOrderSelector = toFunctionSelector(fulfillBasicOrderAbi[0])
const fulfillAvailableAdvancedOrdersSelector = toFunctionSelector(
  fulfillAvailableAdvancedOrdersAbi[0]
)
const fulfillAdvancedOrderSelector = toFunctionSelector(fulfillAdvancedOrderAbi[0])

/**
 * The Seaport versions that OpenSea uses. Other contracts can have functions with the same
 * selectors, so the module describes only calls to these. From the Seaport deployments page.
 */
const SEAPORT_CONTRACTS = [
  '0x00000000006c3852cbEf3e08E8dF289169EdE581', // Seaport 1.1
  '0x00000000000006c7676171937C444f6BDe3D6282', // Seaport 1.2
  '0x0000000000000aD24e80fd803C6ac37206a45f15', // Seaport 1.3
  '0x00000000000001ad428e4906aE43D8F9852d0dD6', // Seaport 1.4
  '0x00000000000000ADc04C56Bf30aC9d3c0aAF14dC', // Seaport 1.5
  '0x0000000000000068F116a894984e2DB1123eB395' // Seaport 1.6
]

export const openSeaModule: HumanizerCallModule = (accountOp: AccountOp, call: IrCall) => {
  const { to } = call
  if (!to || !SEAPORT_CONTRACTS.some((contract) => isSameAddr(contract, to))) return call
  if (!isHexCall(call)) return call
  if (
    [fulfillBasicOrderEfficientSelector, fulfillBasicOrderSelector].some((sel) =>
      call.data.startsWith(sel)
    )
  ) {
    let argsParam: any
    if (call.data.startsWith(fulfillBasicOrderSelector)) {
      const { args } = decodeFunctionData({ abi: fulfillBasicOrderAbi, data: call.data })
      argsParam = args[0]
    } else {
      const { args } = decodeFunctionData({
        abi: fulfillBasicOrderEfficientAbi,
        data: call.data
      })
      argsParam = args[0]
    }

    const {
      considerationToken,
      considerationIdentifier,
      considerationAmount,
      offerToken,
      offerIdentifier,
      offerAmount,
      basicOrderType,
      additionalRecipients,
      endTime
    } = argsParam
    // The marketplace and creator fees, paid on top of what the other party gets
    const fees: bigint = additionalRecipients.reduce(
      (sum: bigint, { amount }: { amount: bigint }) => sum + amount,
      0n
    )

    if (basicOrderType >= FIRST_BASIC_OFFER_ORDER_TYPE) {
      const nft: Asset = {
        address: considerationToken,
        isNft: true,
        id: considerationIdentifier,
        amount: considerationAmount
      }
      const offer: Asset = { address: offerToken, isNft: false, id: 0n, amount: offerAmount }
      const payment = fees ? [nft, { ...offer, amount: fees }] : [nft]

      return {
        ...call,
        fullVisualization: getStructuredVisualization(
          humanizerOrder({ items: [offer], payment, end: endTime })
        )
      }
    }

    return {
      ...call,
      fullVisualization: getStructuredVisualization([
        getAction('Buy'),
        getToken(offerToken, offerIdentifier),
        getLabel('for'),
        getToken(considerationToken, considerationAmount + fees),
        getDeadline(endTime)
      ])
    }
  }

  if (call.data.startsWith(fulfillAvailableAdvancedOrdersSelector)) {
    const { args } = decodeFunctionData({
      abi: fulfillAvailableAdvancedOrdersAbi,
      data: call.data
    })
    const [orders, criteriaResolvers] = args

    let totalOrders: Order[] = orders.map((o, index) => parseOrder(o, index, criteriaResolvers))
    // opensea allows batch buy of 30 items at most
    // if we detect more than 30 orders, that means the dapp attempts to
    // execute n-30 EIP1155 orders that are being deduplicated accordingly on a contract level
    // dedupe1155Orders removes 30 repeating orders and merges the remaining n orders
    if (totalOrders.length > 30) totalOrders = dedupe1155Orders(totalOrders)
    // still not deduped
    if (totalOrders.length > 30)
      return {
        ...call,
        fullVisualization: getStructuredVisualization([
          getAction('Buy NFTs'),
          getLabel('from'),
          getAddressVisualization(to)
        ])
      }
    const fullVisualization = totalOrders.map(humanizerOrder).flat()
    return { ...call, fullVisualization: getStructuredVisualization(fullVisualization) }
  }
  if (call.data.startsWith(fulfillAdvancedOrderSelector)) {
    const { args } = decodeFunctionData({
      abi: fulfillAdvancedOrderAbi,
      data: call.data
    })
    const [order, criteriaResolvers] = args
    const parsedOrder: Order = parseOrder(order, 0, criteriaResolvers)
    const fullVisualization = humanizerOrder(parsedOrder)
    return { ...call, fullVisualization: getStructuredVisualization(fullVisualization) }
  }

  return call
}
