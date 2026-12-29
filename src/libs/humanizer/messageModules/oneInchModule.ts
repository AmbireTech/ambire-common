import { concat, isAddress, numberToHex, toFunctionSelector, zeroAddress } from 'viem'

import isSameAddr from '../../../utils/isSameAddr'
import { HumanizerMessageResult, HumanizerRow, HumanizerTypedMessageFunction } from '../interfaces'
import { getOneInchContractName } from '../modules/1Inch/contracts'
import {
  getOneInchOrderAmountWarning,
  getOneInchOtherRecipientWarning,
  getOneInchReceivedRow,
  getOneInchReceivedTokenWarnings,
  getOneInchRow,
  getOneInchTokenRow,
  hasOneInchExtension
} from '../modules/1Inch/orders'
import {
  ExpectedTypedData,
  getAction,
  getAddressVisualization,
  getStructuredVisualization,
  getText,
  getToken,
  isExactTypedData,
  toBigIntOrNull
} from '../utils'

type OrderHumanizer = (
  message: Parameters<HumanizerTypedMessageFunction>[0],
  chainId: bigint
) => HumanizerMessageResult | null

/** An order of the Aggregation Router V6 (Limit Order Protocol V4) */
const ORDER_V6_TYPED_DATA: ExpectedTypedData = {
  primaryType: 'Order',
  types: {
    Order: [
      { name: 'salt', type: 'uint256' },
      { name: 'maker', type: 'address' },
      { name: 'receiver', type: 'address' },
      { name: 'makerAsset', type: 'address' },
      { name: 'takerAsset', type: 'address' },
      { name: 'makingAmount', type: 'uint256' },
      { name: 'takingAmount', type: 'uint256' },
      { name: 'makerTraits', type: 'uint256' }
    ]
  }
}

/** An order of the Limit Order Protocol V2 */
const ORDER_V2_TYPED_DATA: ExpectedTypedData = {
  primaryType: 'Order',
  types: {
    Order: [
      { name: 'salt', type: 'uint256' },
      { name: 'makerAsset', type: 'address' },
      { name: 'takerAsset', type: 'address' },
      { name: 'maker', type: 'address' },
      { name: 'receiver', type: 'address' },
      { name: 'allowedSender', type: 'address' },
      { name: 'makingAmount', type: 'uint256' },
      { name: 'takingAmount', type: 'uint256' },
      { name: 'makerAssetData', type: 'bytes' },
      { name: 'takerAssetData', type: 'bytes' },
      { name: 'getMakerAmount', type: 'bytes' },
      { name: 'getTakerAmount', type: 'bytes' },
      { name: 'predicate', type: 'bytes' },
      { name: 'permit', type: 'bytes' },
      { name: 'interaction', type: 'bytes' }
    ]
  }
}

/** The bytes of a Limit Order Protocol V2 order, with the labels they are shown with */
const ORDER_V2_DATA_LABELS = {
  makerAssetData: 'Maker asset data',
  takerAssetData: 'Taker asset data',
  getMakerAmount: 'Maker amount getter',
  getTakerAmount: 'Taker amount getter',
  predicate: 'Predicate',
  permit: 'Permit',
  interaction: 'Interaction'
} as const

/**
 * The functions of the Limit Order Protocol V2 that keep the amounts in proportion to the ones in the
 * order
 */
const PROPORTIONAL_AMOUNT_SELECTORS = {
  getMakerAmount: toFunctionSelector('function getMakerAmount(uint256,uint256,uint256)'),
  getTakerAmount: toFunctionSelector('function getTakerAmount(uint256,uint256,uint256)')
} as const

/** The values of an order that are the same in every version of the protocol, or null if unreadable */
const parseOrder = (order: Record<string, unknown>) => {
  const { maker, receiver, makerAsset, takerAsset } = order
  const makingAmount = toBigIntOrNull(order.makingAmount)
  const takingAmount = toBigIntOrNull(order.takingAmount)
  const isAnyCaseAddress = (value: unknown): value is string =>
    typeof value === 'string' && isAddress(value, { strict: false })
  if (
    !isAnyCaseAddress(maker) ||
    !isAnyCaseAddress(receiver) ||
    !isAnyCaseAddress(makerAsset) ||
    !isAnyCaseAddress(takerAsset) ||
    makingAmount === null ||
    takingAmount === null
  )
    return null

  return { maker, receiver, makerAsset, takerAsset, makingAmount, takingAmount }
}

type ParsedOrder = NonNullable<ReturnType<typeof parseOrder>>

/** Whether the order sends the tokens it buys to an address other than its maker and the account */
const isPaidToOther = ({ maker, receiver }: ParsedOrder, accountAddr: string): boolean =>
  ![zeroAddress, maker, accountAddr].some((address) => isSameAddr(address, receiver))

/** Every row of an order except for the amount that it asks for */
const getOrderRows = (order: ParsedOrder, receivedRow: HumanizerRow, chainId: bigint) => [
  getOneInchRow('From', getAddressVisualization(order.maker)),
  getOneInchRow('Send', getToken(order.makerAsset, order.makingAmount, chainId)),
  receivedRow,
  ...(isSameAddr(order.receiver, zeroAddress)
    ? []
    : [getOneInchRow('To', getAddressVisualization(order.receiver))])
]

const humanizeOrderV6: OrderHumanizer = (message, chainId) => {
  const { message: values } = message.content
  const order = parseOrder(values)
  const makerTraits = toBigIntOrNull(values.makerTraits)
  if (!order || makerTraits === null) return null

  const tokenWarnings = getOneInchReceivedTokenWarnings(order.takerAsset)
  // The extension is not a part of the signed message, only its hash is, so there is no way to tell
  // what it does
  if (hasOneInchExtension(makerTraits))
    return {
      fullVisualization: getStructuredVisualization(
        [getAction('1inch Order')],
        getOrderRows(
          order,
          getOneInchReceivedRow('Token to Receive', order.takerAsset, chainId),
          chainId
        )
      ),
      warnings: [...tokenWarnings, getOneInchOrderAmountWarning()],
      canHideDropdownArrow: true,
      preferredOverErc7730: true
    }

  return {
    fullVisualization: getStructuredVisualization(
      [getAction('1inch Order')],
      getOrderRows(
        order,
        getOneInchReceivedRow('Receive minimum', order.takerAsset, chainId, order.takingAmount),
        chainId
      )
    ),
    warnings: [
      ...tokenWarnings,
      ...(isPaidToOther(order, message.accountAddr) ? [getOneInchOtherRecipientWarning()] : [])
    ],
    canHideDropdownArrow: true,
    preferredOverErc7730: true
  }
}

/**
 * Whether the order takes its amounts from the order itself. An order with no function for an amount
 * can be filled only as a whole. Any other function can return any amount.
 */
const hasProportionalAmounts = (
  values: Record<string, unknown>,
  { makingAmount, takingAmount }: ParsedOrder
): boolean =>
  (['getMakerAmount', 'getTakerAmount'] as const).every((name) => {
    const value = values[name]
    if (typeof value !== 'string') return false

    const proportional = concat([
      PROPORTIONAL_AMOUNT_SELECTORS[name],
      numberToHex(makingAmount, { size: 32 }),
      numberToHex(takingAmount, { size: 32 })
    ])
    return value === '0x' || value.toLowerCase() === proportional
  })

const humanizeOrderV2: OrderHumanizer = (message, chainId) => {
  const { message: values } = message.content
  const order = parseOrder(values)
  if (!order) return null

  // The ERC-7730 descriptor shows these orders correctly
  if (hasProportionalAmounts(values, order))
    return isPaidToOther(order, message.accountAddr)
      ? { warnings: [getOneInchOtherRecipientWarning()] }
      : null

  const allowedSender = String(values.allowedSender)
  return {
    fullVisualization: getStructuredVisualization(
      [getAction('1inch Order')],
      [
        ...getOrderRows(
          order,
          getOneInchTokenRow('Token to Receive', order.takerAsset, chainId),
          chainId
        ),
        ...(isSameAddr(allowedSender, zeroAddress)
          ? []
          : [getOneInchRow('Allowed sender', getAddressVisualization(allowedSender))]),
        ...Object.entries(ORDER_V2_DATA_LABELS)
          .filter(([name]) => values[name] !== '0x')
          .map(([name, label]) => getOneInchRow(label, getText(String(values[name]))))
      ]
    ),
    warnings: [getOneInchOrderAmountWarning()],
    canHideDropdownArrow: true,
    preferredOverErc7730: true
  }
}

/** Humanizes the orders that 1inch limit orders and Fusion swaps ask the account to sign */
export const humanizeOneInchOrder: HumanizerTypedMessageFunction = (message) => {
  const { domain } = message.content
  const chainId = toBigIntOrNull(domain.chainId) ?? message.chainId
  const contractName = getOneInchContractName(chainId, domain.verifyingContract)

  if (
    contractName === 'routerV6' &&
    domain.name === '1inch Aggregation Router' &&
    domain.version === '6' &&
    isExactTypedData(message.content, ORDER_V6_TYPED_DATA)
  )
    return humanizeOrderV6(message, chainId)

  if (
    contractName === 'limitOrderProtocolV2' &&
    isExactTypedData(message.content, ORDER_V2_TYPED_DATA)
  )
    return humanizeOrderV2(message, chainId)

  return null
}
