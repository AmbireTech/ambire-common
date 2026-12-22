import { isHexString, toUtf8String } from 'ethers'
import { isAddress, zeroAddress } from 'viem'

import {
  HumanizerPlainTextMessageModule,
  HumanizerRow,
  HumanizerTypedMessageFunction,
  HumanizerVisualization,
  HumanizerWarning
} from '../interfaces'
import {
  getStructuredVisualization,
  ExpectedTypedData,
  getAction,
  getAddressVisualization,
  getDeadline,
  getLabel,
  getText,
  getToken,
  getWarning,
  isExactTypedData,
  toBigIntOrNull,
  TypedDataField
} from '../utils'

/** Seaport `OfferItem` and `ConsiderationItem` share these fields */
const SEAPORT_ITEM_FIELDS: TypedDataField[] = [
  { name: 'itemType', type: 'uint8' },
  { name: 'token', type: 'address' },
  { name: 'identifierOrCriteria', type: 'uint256' },
  { name: 'startAmount', type: 'uint256' },
  { name: 'endAmount', type: 'uint256' }
]

/** A single Seaport order, as seaport-js signs it (`EIP_712_ORDER_TYPE`) */
const SEAPORT_ORDER_TYPED_DATA: ExpectedTypedData = {
  primaryType: 'OrderComponents',
  types: {
    OrderComponents: [
      { name: 'offerer', type: 'address' },
      { name: 'zone', type: 'address' },
      { name: 'offer', type: 'OfferItem[]' },
      { name: 'consideration', type: 'ConsiderationItem[]' },
      { name: 'orderType', type: 'uint8' },
      { name: 'startTime', type: 'uint256' },
      { name: 'endTime', type: 'uint256' },
      { name: 'zoneHash', type: 'bytes32' },
      { name: 'salt', type: 'uint256' },
      { name: 'conduitKey', type: 'bytes32' },
      { name: 'counter', type: 'uint256' }
    ],
    OfferItem: SEAPORT_ITEM_FIELDS,
    ConsiderationItem: [...SEAPORT_ITEM_FIELDS, { name: 'recipient', type: 'address' }]
  }
}

/**
 * The Seaport contracts, each with the EIP-712 domain version that it signs with (read on-chain with
 * `information()`). The addresses are the same on every network. Keys are lower case.
 */
const SEAPORT_VERSION_BY_ADDRESS: Readonly<Record<string, string>> = {
  '0x0000000000000068f116a894984e2db1123eb395': '1.6',
  '0x00000000000000adc04c56bf30ac9d3c0aaf14dc': '1.5',
  '0x00000000006c3852cbef3e08e8df289169ede581': '1.1'
}

/** Seaport `ItemType` values, from `ConsiderationEnums.sol` */
const ITEM_TYPE = {
  native: 0n,
  erc20: 1n,
  erc721: 2n,
  erc1155: 3n,
  erc721WithCriteria: 4n,
  erc1155WithCriteria: 5n
} as const

/** The code of the warning shown when the amounts of a Seaport order change over time */
export const SEAPORT_CHANGING_AMOUNTS_WARNING_CODE = 'SEAPORT_CHANGING_AMOUNTS'

/** The code of the warning shown when the other party chooses an item that the account gives */
export const SEAPORT_OTHER_PARTY_CHOOSES_WARNING_CODE = 'SEAPORT_OTHER_PARTY_CHOOSES'

/** The code of the warning shown when a Seaport order gives items of another address */
export const SEAPORT_OFFERER_NOT_ACCOUNT_WARNING_CODE = 'SEAPORT_OFFERER_NOT_ACCOUNT'

/** The code of the warning shown when the account gives items and gets nothing back */
export const SEAPORT_NOTHING_IN_RETURN_WARNING_CODE = 'SEAPORT_NOTHING_IN_RETURN'

/** The labels of the row of an item: one for an item the order names, one for a criteria item */
type ItemLabels = { named: string; criteria: string }

const OFFER_ITEM_LABELS: ItemLabels = {
  named: 'You give',
  criteria: 'Other party can take any item from'
}
/** For the offer items of an order whose offerer is not the account */
const OTHER_OFFERER_ITEM_LABELS: ItemLabels = {
  named: 'Offerer gives',
  criteria: 'Other party can take any item from'
}
const ACCOUNT_ITEM_LABELS: ItemLabels = {
  named: 'You receive',
  criteria: 'You receive any NFT from'
}
const OTHERS_ITEM_LABELS: ItemLabels = {
  named: 'Others receive',
  criteria: 'Others receive any NFT from'
}

/** A Seaport offer or consideration item, read from the signed message */
type SeaportItem = {
  itemType: bigint
  token: string
  identifierOrCriteria: bigint
  /**
   * The amount that is worst for the account: the highest it can give for an offer item, the
   * lowest the other party must pay for a consideration item
   */
  amount: bigint
  /** `startAmount` and `endAmount` differ, so the amount changes from `startTime` to `endTime` */
  hasChangingAmount: boolean
}

type SeaportConsiderationItem = SeaportItem & { recipient: string }

/**
 * Reads an unsigned integer of the message. Signers accept a number, a decimal or hex string and
 * a bigint for the same value, so all of them are read. Null for any other value.
 */
const toUintOrNull = (value: unknown): bigint | null => {
  const uint = toBigIntOrNull(value)

  return uint !== null && uint >= 0n ? uint : null
}

const getHigher = (first: bigint, second: bigint): bigint => (first > second ? first : second)
const getLower = (first: bigint, second: bigint): bigint => (first < second ? first : second)

const isAnyCaseAddress = (value: unknown): value is string =>
  typeof value === 'string' && isAddress(value, { strict: false })

/**
 * Reads an offer or consideration item. Returns null when a value cannot be read or the item type
 * is not a Seaport one, so that the whole order is not humanized instead of the item being left out.
 */
const parseSeaportItem = (
  item: Record<string, unknown>,
  getWorstAmount: (startAmount: bigint, endAmount: bigint) => bigint
): SeaportItem | null => {
  const itemType = toUintOrNull(item.itemType)
  const identifierOrCriteria = toUintOrNull(item.identifierOrCriteria)
  const startAmount = toUintOrNull(item.startAmount)
  const endAmount = toUintOrNull(item.endAmount)
  if (itemType === null || itemType > ITEM_TYPE.erc1155WithCriteria) return null
  if (identifierOrCriteria === null || startAmount === null || endAmount === null) return null
  if (!isAnyCaseAddress(item.token)) return null

  return {
    itemType,
    token: item.token,
    identifierOrCriteria,
    amount: getWorstAmount(startAmount, endAmount),
    hasChangingAmount: startAmount !== endAmount
  }
}

const parseConsiderationItem = (item: Record<string, unknown>): SeaportConsiderationItem | null => {
  const parsedItem = parseSeaportItem(item, getLower)
  if (!parsedItem || !isAnyCaseAddress(item.recipient)) return null

  return { ...parsedItem, recipient: item.recipient }
}

const isParsedItem = <T>(item: T | null): item is T => item !== null

const isCriteriaItem = ({ itemType }: SeaportItem): boolean =>
  itemType === ITEM_TYPE.erc721WithCriteria || itemType === ITEM_TYPE.erc1155WithCriteria

const isErc1155Item = ({ itemType }: SeaportItem): boolean =>
  itemType === ITEM_TYPE.erc1155 || itemType === ITEM_TYPE.erc1155WithCriteria

/** What an item moves: an amount of a coin or token, one NFT, or an NFT of a collection */
const getItemValue = (item: SeaportItem): HumanizerVisualization => {
  // Seaport pays this item type in the native coin of the network and does not use the token address
  if (item.itemType === ITEM_TYPE.native) return getToken(zeroAddress, item.amount)
  if (item.itemType === ITEM_TYPE.erc20) return getToken(item.token, item.amount)
  // The other party chooses the item, so only the address of the token or collection is known
  if (isCriteriaItem(item)) return getAddressVisualization(item.token)

  return getToken(item.token, item.identifierOrCriteria)
}

/** The rows of one item: what moves, the quantity of an ERC-1155 token and who gets it */
const getItemRows = (labels: ItemLabels, item: SeaportItem, recipient?: string): HumanizerRow[] => {
  const rows: HumanizerRow[] = [
    {
      content: {
        type: 'single',
        label: isCriteriaItem(item) ? labels.criteria : labels.named,
        value: getItemValue(item)
      }
    }
  ]
  if (isErc1155Item(item))
    rows.push({
      content: { type: 'single', label: 'Quantity', value: getText(item.amount.toString()) }
    })
  if (recipient)
    rows.push({
      content: { type: 'single', label: 'Recipient', value: getAddressVisualization(recipient) }
    })

  return rows
}

/**
 * Warns that the other party chooses what the account gives from `token`. Seaport does not check
 * that the address is an NFT collection, so the warning also covers a token. It has to be
 * confirmed before signing.
 */
const getOtherPartyChoosesWarning = (token: string): HumanizerWarning => ({
  ...getWarning(
    'The other party chooses what they take from this token or collection. If it is a token and not an NFT collection, they can take any amount of it. Sign only if you trust this app.',
    SEAPORT_OTHER_PARTY_CHOOSES_WARNING_CODE,
    false,
    token
  ),
  title: 'The other party chooses what you give',
  promptBefore: ['sign']
})

/**
 * Warns that the order gives items of `offerer`, which is not the account. It has to be confirmed
 * before signing.
 */
const getOffererNotAccountWarning = (offerer: string): HumanizerWarning => ({
  ...getWarning(
    'This order gives away items of another address, not of your account. Sign only if you control that address and trust this app.',
    SEAPORT_OFFERER_NOT_ACCOUNT_WARNING_CODE,
    false,
    offerer.toLowerCase()
  ),
  title: 'The items are not from your account',
  promptBefore: ['sign']
})

/**
 * Warns that the account gives items and gets nothing back. It has to be confirmed before signing.
 */
const getNothingInReturnWarning = (): HumanizerWarning => ({
  ...getWarning(
    'You give items with this order and get nothing back. Scam sites use orders like this to take NFTs and tokens. Sign only if you want to give these items away.',
    SEAPORT_NOTHING_IN_RETURN_WARNING_CODE
  ),
  title: 'You get nothing in return',
  promptBefore: ['sign']
})

/** The date and time of a Unix timestamp in seconds, or the number when it is not a valid date */
const getDateText = (seconds: bigint): string => {
  const date = new Date(Number(seconds) * 1000)

  return Number.isNaN(date.getTime()) ? seconds.toString() : date.toLocaleString()
}

/** Humanizes the OpenSea and OpenSea Pro log in and terms of service messages */
export const openseaLoginMessageModule: HumanizerPlainTextMessageModule = (message) => {
  if (typeof message.content.message === 'string') {
    let messageAsText: string = message.content.message
    if (isHexString(message.content.message) && message.content.message.length % 2 === 0) {
      try {
        messageAsText = toUtf8String(message.content.message)
      } catch (e) {
        console.log("open sea module: couldn't do toUtf8String on message")
        return null
      }
    }
    const OPENSEA_LOGIN_MESSAGE_PREFIX = 'Welcome to OpenSea!'
    if (
      messageAsText.includes(OPENSEA_LOGIN_MESSAGE_PREFIX) &&
      messageAsText.toLowerCase().includes(message.accountAddr.toLowerCase())
    ) {
      return {
        fullVisualization: getStructuredVisualization([
          getAction('Log in'),
          getLabel('OpenSea', true)
        ])
      }
    }
    const OPENSEA_PRO_LOGIN_MESSAGE_PREFIX = 'Sign in to OpenSea Pro'
    if (
      messageAsText.includes(OPENSEA_PRO_LOGIN_MESSAGE_PREFIX) &&
      messageAsText.toLowerCase().includes(message.accountAddr.toLowerCase())
    ) {
      return {
        fullVisualization: getStructuredVisualization([
          getAction('Log in'),
          getLabel('OpenSea Pro', true)
        ])
      }
    }
    const OPENSEA_TOS = 'OpenSea Terms of Service'

    if (
      messageAsText.includes(OPENSEA_TOS) &&
      messageAsText.toLowerCase().includes(message.accountAddr.toLowerCase())
    ) {
      return {
        fullVisualization: getStructuredVisualization([
          getAction('Accept'),
          getLabel('OpenSea Terms Terms of Service', true)
        ])
      }
    }
  }
  return null
}

/**
 * Humanizes a single Seaport order (primary type `OrderComponents`). Other Seaport
 * primary types (e.g. `BulkOrder`) sign different fields, so they are not shown here.
 *
 * Every item is shown: what the account gives, what it gets and what other recipients get. When
 * an item cannot be read, the order is not humanized at all, so that no item is left out.
 */
export const humanizeSeaportOrder: HumanizerTypedMessageFunction = (message) => {
  const { domain, message: order } = message.content
  const verifyingContract = domain.verifyingContract?.toLowerCase() ?? ''
  if (
    domain.name !== 'Seaport' ||
    !Object.hasOwn(SEAPORT_VERSION_BY_ADDRESS, verifyingContract) ||
    domain.version !== SEAPORT_VERSION_BY_ADDRESS[verifyingContract] ||
    !isExactTypedData(message.content, SEAPORT_ORDER_TYPED_DATA)
  )
    return null

  const offerItems: (SeaportItem | null)[] = order.offer.map((item: Record<string, unknown>) =>
    parseSeaportItem(item, getHigher)
  )
  const considerationItems: (SeaportConsiderationItem | null)[] =
    order.consideration.map(parseConsiderationItem)
  const startTime = toUintOrNull(order.startTime)
  const endTime = toUintOrNull(order.endTime)
  if (
    !isAnyCaseAddress(order.offerer) ||
    !offerItems.every(isParsedItem) ||
    !considerationItems.every(isParsedItem) ||
    startTime === null ||
    endTime === null
  )
    return null

  const accountAddress = message.accountAddr.toLowerCase()
  const isOffererAccount = order.offerer.toLowerCase() === accountAddress
  const itemsToAccount = considerationItems.filter(
    ({ recipient }) => recipient.toLowerCase() === accountAddress
  )
  const itemsToOthers = considerationItems.filter(
    ({ recipient }) => recipient.toLowerCase() !== accountAddress
  )
  const hasChangingAmount = [...offerItems, ...considerationItems].some(
    (item) => item.hasChangingAmount
  )
  // An item counts only when it can be more than 0, e.g. not an amount that goes down to 0
  const getsNothingInReturn =
    isOffererAccount && offerItems.length > 0 && !itemsToAccount.some(({ amount }) => amount > 0n)
  const offererRows: HumanizerRow[] = isOffererAccount
    ? []
    : [
        {
          content: {
            type: 'single',
            label: 'Offerer',
            value: getAddressVisualization(order.offerer)
          }
        }
      ]
  const criteriaOfferTokens = new Set(
    offerItems.filter(isCriteriaItem).map(({ token }) => token.toLowerCase())
  )

  return {
    fullVisualization: getStructuredVisualization(
      [getAction('Make offer to swap')],
      [
        ...offererRows,
        ...offerItems.flatMap((item) =>
          getItemRows(isOffererAccount ? OFFER_ITEM_LABELS : OTHER_OFFERER_ITEM_LABELS, item)
        ),
        ...itemsToAccount.flatMap((item) => getItemRows(ACCOUNT_ITEM_LABELS, item)),
        ...itemsToOthers.flatMap((item) => getItemRows(OTHERS_ITEM_LABELS, item, item.recipient)),
        {
          content: { type: 'single', label: 'Valid from', value: getText(getDateText(startTime)) }
        },
        { content: { type: 'single', label: 'Expires', value: getDeadline(endTime) } }
      ]
    ),
    warnings: [
      ...(isOffererAccount ? [] : [getOffererNotAccountWarning(order.offerer)]),
      ...(getsNothingInReturn ? [getNothingInReturnWarning()] : []),
      ...[...criteriaOfferTokens].map(getOtherPartyChoosesWarning),
      ...(hasChangingAmount
        ? [
            getWarning(
              'The amounts in this order change over time. You see the most that you can give and the least that the other party must pay.',
              SEAPORT_CHANGING_AMOUNTS_WARNING_CODE
            )
          ]
        : [])
    ]
  }
}
