import { ZeroAddress } from 'ethers'

import isSameAddr from '../../../../utils/isSameAddr'
import { HumanizerRow, HumanizerVisualization, HumanizerWarning } from '../../interfaces'
import { getAddressVisualization, getText, getToken, getWarning, uintToAddress } from '../../utils'

/** The code of the warning shown when the amount an order asks for can change after it is signed */
export const ONE_INCH_ORDER_AMOUNT_WARNING_CODE = 'ONE_INCH_ORDER_AMOUNT_NOT_GUARANTEED'

/** The code of the warning shown when a fill does not limit an amount that another contract sets */
export const ONE_INCH_FILL_AMOUNT_WARNING_CODE = 'ONE_INCH_FILL_AMOUNT_NOT_GUARANTEED'

/** The code of the warning shown when the tokens of an order go to another address */
export const ONE_INCH_OTHER_RECIPIENT_WARNING_CODE = 'ONE_INCH_OTHER_RECIPIENT'

/** The code of the warning shown when an order names no token to receive */
export const ONE_INCH_NO_RECEIVED_TOKEN_WARNING_CODE = 'ONE_INCH_NO_RECEIVED_TOKEN'

/**
 * The flag in the `makerTraits` of an order (`MakerTraitsLib`) for an extension: data outside of the
 * order that can name contracts which set the amounts when the order is filled. Without it, the
 * amounts are always in proportion to the ones in the order.
 */
const HAS_EXTENSION_FLAG = 1n << 249n

/** The flags and values in the `takerTraits` of a fill (`TakerTraitsLib`) */
const TAKER_TRAITS = {
  /** The fill amount is in the token that the order gives. Otherwise it is in the one it takes */
  isMakingAmountFlag: 1n << 255n,
  /** The taker gets the native token instead of its wrapped token */
  unwrapFlag: 1n << 254n,
  /** `args` starts with the address that gets the tokens */
  hasTargetFlag: 1n << 251n,
  /**
   * The limit that the router enforces: the least that the taker gets or, for a fill amount in the
   * token that the order gives, the most that it pays. 0 is no limit. The comment in
   * `TakerTraitsLib` says 185 bits, but its code reads 184.
   */
  limitMask: (1n << 184n) - 1n
} as const

/** The fields of a 1inch order (Aggregation Router V6) that decide what the user sees */
export type OneInchOrder = {
  receiver: string
  makerAsset: string
  takerAsset: string
  makingAmount: bigint
  takingAmount: bigint
  makerTraits: bigint
}

/** Whether other contracts can set the amounts of the order when it is filled */
export const hasOneInchExtension = (makerTraits: bigint): boolean =>
  (makerTraits & HAS_EXTENSION_FLAG) !== 0n

/** A row with a label and one value */
export const getOneInchRow = (label: string, value: HumanizerVisualization): HumanizerRow => ({
  content: { type: 'single', label, value }
})

/** A row with a token and no amount, for an amount that is not known when the user signs */
export const getOneInchTokenRow = (label: string, token: string, chainId: bigint): HumanizerRow =>
  getOneInchRow(label, getToken(token, 0n, chainId, { isTickerOnly: true }))

/**
 * A row with the token that the account receives, without an amount when it is not known. The zero
 * address is not the native token here: the router pays nothing for it. An order that pays the native
 * token names its wrapped token.
 */
export const getOneInchReceivedRow = (
  label: string,
  token: string,
  chainId: bigint,
  amount?: bigint
): HumanizerRow => {
  if (isSameAddr(token, ZeroAddress)) return getOneInchRow('Token to Receive', getText('None'))
  if (amount === undefined) return getOneInchTokenRow(label, token, chainId)

  return getOneInchRow(label, getToken(token, amount, chainId))
}

/** The warning for an order that names no token to receive, see `getOneInchReceivedRow` */
export const getOneInchReceivedTokenWarnings = (token: string): HumanizerWarning[] =>
  isSameAddr(token, ZeroAddress)
    ? [
        getWarning(
          'You would pay for this order and receive nothing: it does not name a token to pay you with. Do not continue.',
          ONE_INCH_NO_RECEIVED_TOKEN_WARNING_CODE
        )
      ]
    : []

export const getOneInchOrderAmountWarning = (): HumanizerWarning =>
  getWarning(
    'The amount you would receive for this order is not guaranteed: it can be decided by the other side when the order is filled, and it can be far less than you expect. Only continue on a site you fully trust.',
    ONE_INCH_ORDER_AMOUNT_WARNING_CODE
  )

export const getOneInchOtherRecipientWarning = (): HumanizerWarning =>
  getWarning(
    'You pay for this order, but the tokens you buy go to another address. Only continue if you know this address.',
    ONE_INCH_OTHER_RECIPIENT_WARNING_CODE
  )

/** The amounts of a fill of an order whose amounts no other contract can set (`OrderMixin._fill`) */
const getProportionalAmounts = (
  order: OneInchOrder,
  fillAmount: bigint,
  isMakingAmount: boolean
) => {
  const { makingAmount, takingAmount } = order
  // The router does not fill an order without amounts
  if (!makingAmount || !takingAmount) return { sendAmount: 0n, receiveAmount: 0n }

  const wholeOrder = { sendAmount: takingAmount, receiveAmount: makingAmount }
  // Rounded as `AmountCalculatorLib`: up for what the taker pays, down for what it gets
  if (isMakingAmount)
    return fillAmount >= makingAmount
      ? wholeOrder
      : {
          sendAmount: (fillAmount * takingAmount + makingAmount - 1n) / makingAmount,
          receiveAmount: fillAmount
        }

  // The router lowers what the taker pays only when it is enough for more than the whole order
  const receiveAmount = (fillAmount * makingAmount) / takingAmount
  return receiveAmount > makingAmount ? wholeOrder : { sendAmount: fillAmount, receiveAmount }
}

/** The rows and the warnings for the amounts of a fill of an order with an extension */
const getExtensionFillAmounts = (
  fillAmount: bigint,
  limit: bigint,
  isMakingAmount: boolean,
  {
    sentToken,
    receivedToken,
    chainId
  }: { sentToken: string; receivedToken: string; chainId: bigint }
): { fields: HumanizerRow[]; warnings: HumanizerWarning[] } => {
  if (isMakingAmount) {
    const receiveRow = getOneInchReceivedRow(
      'Amount to Receive',
      receivedToken,
      chainId,
      fillAmount
    )
    if (limit)
      return {
        fields: [getOneInchRow('Maximum to Send', getToken(sentToken, limit, chainId)), receiveRow],
        warnings: []
      }

    return {
      fields: [getOneInchTokenRow('Token to Send', sentToken, chainId), receiveRow],
      warnings: [
        getWarning(
          'There is no limit on how much you would pay for this order: the other side can decide the amount. Only continue on a site you fully trust.',
          ONE_INCH_FILL_AMOUNT_WARNING_CODE
        )
      ]
    }
  }

  const sendRow = getOneInchRow('Amount to Send', getToken(sentToken, fillAmount, chainId))
  if (limit)
    return {
      fields: [sendRow, getOneInchReceivedRow('Minimum to Receive', receivedToken, chainId, limit)],
      warnings: []
    }

  return {
    fields: [sendRow, getOneInchReceivedRow('Token to Receive', receivedToken, chainId)],
    warnings: [
      getWarning(
        'The amount you would receive is not guaranteed: the other side can decide it, and it can be far less than you expect. Only continue on a site you fully trust.',
        ONE_INCH_FILL_AMOUNT_WARNING_CODE
      )
    ]
  }
}

/**
 * What the account sends and receives when it fills a 1inch order, worked out as the router does. The
 * account that fills an order is always the taker: it pays `takerAsset` and gets `makerAsset`.
 */
export const getOneInchFill = ({
  order,
  fillAmount,
  takerTraits,
  args = '0x',
  nativeValue,
  accountAddr,
  chainId
}: {
  order: OneInchOrder
  fillAmount: bigint
  takerTraits: bigint
  args?: string
  nativeValue: bigint
  accountAddr: string
  chainId: bigint
}): { fields: HumanizerRow[]; warnings: HumanizerWarning[] } => {
  const isMakingAmount = (takerTraits & TAKER_TRAITS.isMakingAmountFlag) !== 0n
  // The router accepts the native token only as payment for its wrapped token
  const sentToken = nativeValue > 0n ? ZeroAddress : order.takerAsset
  const receivedToken = order.makerAsset

  const getAmounts = () => {
    if (hasOneInchExtension(order.makerTraits))
      return getExtensionFillAmounts(
        fillAmount,
        takerTraits & TAKER_TRAITS.limitMask,
        isMakingAmount,
        { sentToken, receivedToken, chainId }
      )

    const { sendAmount, receiveAmount } = getProportionalAmounts(order, fillAmount, isMakingAmount)
    return {
      fields: [
        getOneInchRow('Amount to Send', getToken(sentToken, sendAmount, chainId)),
        getOneInchReceivedRow('Amount to Receive', receivedToken, chainId, receiveAmount)
      ],
      warnings: []
    }
  }

  const amounts = getAmounts()
  const hasTarget = (takerTraits & TAKER_TRAITS.hasTargetFlag) !== 0n && args.length >= 42
  const recipient = hasTarget ? uintToAddress(BigInt(args.slice(0, 42))) : accountAddr
  const isOtherRecipient = !isSameAddr(recipient, accountAddr)

  return {
    fields: [
      ...amounts.fields,
      ...(isOtherRecipient
        ? [getOneInchRow('Beneficiary', getAddressVisualization(recipient))]
        : []),
      ...((takerTraits & TAKER_TRAITS.unwrapFlag) !== 0n
        ? [getOneInchRow('Additional action', getText('Unwrap'))]
        : [])
    ],
    warnings: [
      ...getOneInchReceivedTokenWarnings(receivedToken),
      ...amounts.warnings,
      ...(isOtherRecipient ? [getOneInchOtherRecipientWarning()] : [])
    ]
  }
}

/**
 * What the account sends and receives with an order that the Native Order Factory creates for the
 * native token sent with the call
 */
export const getOneInchNativeOrder = ({
  order,
  nativeValue,
  accountAddr,
  chainId
}: {
  order: OneInchOrder
  nativeValue: bigint
  accountAddr: string
  chainId: bigint
}): { fields: HumanizerRow[]; warnings: HumanizerWarning[] } => {
  const sendRow = getOneInchRow('Amount to Send', getToken(ZeroAddress, nativeValue, chainId))
  const recipientRow = getOneInchRow('Beneficiary', getAddressVisualization(order.receiver))
  const tokenWarnings = getOneInchReceivedTokenWarnings(order.takerAsset)
  if (hasOneInchExtension(order.makerTraits))
    return {
      fields: [
        sendRow,
        getOneInchReceivedRow('Token to Receive', order.takerAsset, chainId),
        recipientRow
      ],
      warnings: [...tokenWarnings, getOneInchOrderAmountWarning()]
    }

  return {
    fields: [
      sendRow,
      getOneInchReceivedRow('Receive amount', order.takerAsset, chainId, order.takingAmount),
      recipientRow
    ],
    warnings: [
      ...tokenWarnings,
      ...(isSameAddr(order.receiver, accountAddr) ? [] : [getOneInchOtherRecipientWarning()])
    ]
  }
}
