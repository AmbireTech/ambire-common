import { decodeFunctionData, isHex, parseAbi, toFunctionSelector, zeroAddress } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, HumanizerRow, HumanizerWarning, IrCall } from '../../interfaces'
import {
  eToNative,
  getAction,
  getAddressVisualization,
  getLabel,
  getRecipientText,
  getRowValues,
  getStructuredVisualization,
  getText,
  getToken,
  getWarning,
  HexIrCall,
  isHexCall,
  toBigIntOrNull,
  uintToAddress
} from '../../utils'
import { getOneInchContractName } from './contracts'
import { getOneInchFill, getOneInchNativeOrder, getOneInchRow, OneInchOrder } from './orders'

/** The code of the warning shown when a swap does not tell which token the account pays */
export const ONE_INCH_UNKNOWN_SENT_TOKEN_WARNING_CODE = 'ONE_INCH_UNKNOWN_SENT_TOKEN'

const cancelOrderAbi = parseAbi(['function cancelOrder(uint256 makerTraits, bytes32 orderHash)'])
const swapAbi = parseAbi([
  'function swap(address executor, (address srcToken, address dstToken, address srcReceiver, address dstReceiver, uint256 amount, uint256 minReturnAmount, uint256 flags) desc, bytes data) payable returns (uint256, uint256)'
])
// Aggregation Router V5
const clipperSwapToAbi = parseAbi([
  'function clipperSwapTo(address clipperExchange,address recipient,address srcToken,address dstToken,uint256 inputAmount,uint256 outputAmount,uint256 goodUntil,bytes32 r,bytes32 vs) payable returns (uint256)'
])
const swapWithPermitAbi = parseAbi([
  'function swap(address executor, (address srcToken, address dstToken, address srcReceiver, address dstReceiver, uint256 amount, uint256 minReturnAmount, uint256 flags) desc, bytes permit, bytes data) payable returns (uint256 returnAmount, uint256 spentAmount)'
])

const cancelOrderSelector = toFunctionSelector(cancelOrderAbi[0])
const swapSelector = toFunctionSelector(swapAbi[0])
const clipperSwapToSelector = toFunctionSelector(clipperSwapToAbi[0])
const swapWithPermitSelector = toFunctionSelector(swapWithPermitAbi[0])

const SWAPS_WITHOUT_RECEIVED_TOKEN = parseAbi([
  // Aggregation Router V3 and V4
  'function unoswap(address srcToken, uint256 amount, uint256 minReturn, bytes32[] pools)',
  'function unoswapWithPermit(address srcToken, uint256 amount, uint256 minReturn, bytes32[] pools, bytes permit)',
  // Aggregation Router V4 and V5
  'function uniswapV3Swap(uint256 amount, uint256 minReturn, uint256[] pools)',
  'function uniswapV3SwapTo(address recipient, uint256 amount, uint256 minReturn, uint256[] pools)',
  'function uniswapV3SwapToWithPermit(address recipient, address srcToken, uint256 amount, uint256 minReturn, uint256[] pools, bytes permit)',
  // Aggregation Router V5
  'function unoswap(address srcToken, uint256 amount, uint256 minReturn, uint256[] pools)',
  'function unoswapTo(address recipient, address srcToken, uint256 amount, uint256 minReturn, uint256[] pools)',
  'function unoswapToWithPermit(address recipient, address srcToken, uint256 amount, uint256 minReturn, uint256[] pools, bytes permit)',
  // Aggregation Router V6
  'function unoswap(uint256 token, uint256 amount, uint256 minReturn, uint256 dex)',
  'function unoswap2(uint256 token, uint256 amount, uint256 minReturn, uint256 dex, uint256 dex2)',
  'function unoswap3(uint256 token, uint256 amount, uint256 minReturn, uint256 dex, uint256 dex2, uint256 dex3)',
  'function unoswapTo(uint256 to, uint256 token, uint256 amount, uint256 minReturn, uint256 dex)',
  'function unoswapTo2(uint256 to, uint256 token, uint256 amount, uint256 minReturn, uint256 dex, uint256 dex2)',
  'function unoswapTo3(uint256 to, uint256 token, uint256 amount, uint256 minReturn, uint256 dex, uint256 dex2, uint256 dex3)',
  'function ethUnoswap(uint256 minReturn, uint256 dex)',
  'function ethUnoswap2(uint256 minReturn, uint256 dex, uint256 dex2)',
  'function ethUnoswap3(uint256 minReturn, uint256 dex, uint256 dex2, uint256 dex3)',
  'function ethUnoswapTo(uint256 to, uint256 minReturn, uint256 dex)',
  'function ethUnoswapTo2(uint256 to, uint256 minReturn, uint256 dex, uint256 dex2)',
  'function ethUnoswapTo3(uint256 to, uint256 minReturn, uint256 dex, uint256 dex2, uint256 dex3)'
])

const ORDER_STRUCT =
  'struct Order { uint256 salt; uint256 maker; uint256 receiver; uint256 makerAsset; uint256 takerAsset; uint256 makingAmount; uint256 takingAmount; uint256 makerTraits; }'
const fillsAbi = parseAbi([
  ORDER_STRUCT,
  'function fillOrder(Order order, bytes32 r, bytes32 vs, uint256 amount, uint256 takerTraits)',
  'function fillOrderArgs(Order order, bytes32 r, bytes32 vs, uint256 amount, uint256 takerTraits, bytes args)',
  'function fillContractOrder(Order order, bytes signature, uint256 amount, uint256 takerTraits)',
  'function fillContractOrderArgs(Order order, bytes signature, uint256 amount, uint256 takerTraits, bytes args)'
])
const createOrderAbi = parseAbi([ORDER_STRUCT, 'function create(Order makerOrder) payable'])
const createOrderSelector = toFunctionSelector(createOrderAbi[0])

/** The rows and the warnings of a call that is shown better than by its ERC-7730 descriptor */
type OneInchCallRows = { action: string; fields: HumanizerRow[]; warnings?: HumanizerWarning[] }

/** An address that 1inch passes as an address, or in the last 20 bytes of a number or 32 bytes */
const toAddress = (value: unknown): string | null => {
  if (typeof value === 'bigint') return eToNative(uintToAddress(value))
  if (typeof value === 'string' && isHex(value) && value.length >= 42)
    return eToNative(`0x${value.slice(-40)}`)

  return null
}

/** The value of the highest 3 bits of a pool of the router V6 (`ProtocolLib`) for Uniswap V3 */
const UNISWAP_V3_PROTOCOL = 1n

/**
 * Whether the first pool of the swap decides which token the account pays, and not the call. The
 * routers do that for Uniswap V3 pools.
 */
const isSentTokenFromPool = (functionName: string, firstPool: unknown): boolean =>
  functionName.startsWith('uniswapV3') ||
  (typeof firstPool === 'bigint' && firstPool >> 253n === UNISWAP_V3_PROTOCOL)

/**
 * A swap that names no token for the amount that the account receives. Its `minReturn` is left out:
 * the user cannot tell what a number without a token means.
 */
const getSwapRows = (accOp: AccountOp, call: HexIrCall): OneInchCallRows | null => {
  const abiItem = SWAPS_WITHOUT_RECEIVED_TOKEN.find(
    (item) => toFunctionSelector(item) === call.data.slice(0, 10)
  )
  if (!abiItem) return null

  const { args } = decodeFunctionData({ abi: [abiItem], data: call.data })
  const values: Record<string, unknown> = Object.fromEntries(
    abiItem.inputs.map(({ name }, index) => [name, args[index]])
  )
  // Only the functions that swap the native token sent with the call have no amount
  const amount = toBigIntOrNull(values.amount) ?? call.value
  const namedToken = toAddress(values.token ?? values.srcToken)
  // Without a token, the router takes it from the pool, or takes the native token when the call
  // sends it
  const isNative = !namedToken && call.value === amount
  const isTokenUnknown = !isNative && isSentTokenFromPool(abiItem.name, values.dex)
  const pool = toAddress(
    Array.isArray(values.pools) ? values.pools.at(-1) : (values.dex3 ?? values.dex2 ?? values.dex)
  )

  return {
    action: 'Swap',
    fields: [
      getOneInchRow(
        'Amount to Send',
        isTokenUnknown
          ? getText(`${amount} units of an unknown token`)
          : getToken(namedToken ?? zeroAddress, amount, accOp.chainId)
      ),
      getOneInchRow(
        'Beneficiary',
        getAddressVisualization(toAddress(values.to ?? values.recipient) ?? accOp.accountAddr)
      ),
      ...(pool ? [getOneInchRow('Last pool', getAddressVisualization(pool))] : [])
    ],
    warnings: isTokenUnknown
      ? [
          getWarning(
            "We can't tell which token you pay in this swap. Only continue if the balance changes show the token you expect.",
            ONE_INCH_UNKNOWN_SENT_TOKEN_WARNING_CODE
          )
        ]
      : []
  }
}

const toOneInchOrder = (order: {
  receiver: bigint
  makerAsset: bigint
  takerAsset: bigint
  makingAmount: bigint
  takingAmount: bigint
  makerTraits: bigint
}): OneInchOrder => ({
  receiver: uintToAddress(order.receiver),
  makerAsset: uintToAddress(order.makerAsset),
  takerAsset: uintToAddress(order.takerAsset),
  makingAmount: order.makingAmount,
  takingAmount: order.takingAmount,
  makerTraits: order.makerTraits
})

const getFillRows = (accOp: AccountOp, call: HexIrCall): OneInchCallRows | null => {
  if (!fillsAbi.some((item) => toFunctionSelector(item) === call.data.slice(0, 10))) return null

  const { functionName, args } = decodeFunctionData({ abi: fillsAbi, data: call.data })
  // The orders of contracts have one `signature` in place of `r` and `vs`
  const isContractOrder =
    functionName === 'fillContractOrder' || functionName === 'fillContractOrderArgs'
  const [fillAmount, takerTraits, fillArgs] = isContractOrder ? args.slice(2) : args.slice(3)
  if (typeof fillAmount !== 'bigint' || typeof takerTraits !== 'bigint') return null

  return {
    action: 'Fill order',
    ...getOneInchFill({
      order: toOneInchOrder(args[0]),
      fillAmount,
      takerTraits,
      args: typeof fillArgs === 'string' ? fillArgs : undefined,
      nativeValue: call.value,
      accountAddr: accOp.accountAddr,
      chainId: accOp.chainId
    })
  }
}

const getCreateOrderRows = (accOp: AccountOp, call: HexIrCall): OneInchCallRows | null => {
  if (call.data.slice(0, 10) !== createOrderSelector) return null

  const { args } = decodeFunctionData({ abi: createOrderAbi, data: call.data })
  return {
    action: 'Create order',
    ...getOneInchNativeOrder({
      order: toOneInchOrder(args[0]),
      nativeValue: call.value,
      accountAddr: accOp.accountAddr,
      chainId: accOp.chainId
    })
  }
}

/** A row for the native token that the call sends, when no other row shows it */
const getSentNativeRows = (fields: HumanizerRow[], accOp: AccountOp, call: HexIrCall) => {
  const isShown = fields
    .flatMap(getRowValues)
    .some(
      (part) => part.type === 'token' && part.address === zeroAddress && part.value === call.value
    )

  return !call.value || isShown
    ? []
    : [getOneInchRow('Send', getToken(zeroAddress, call.value, accOp.chainId))]
}

const OneInchModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall) => {
  const { to } = call
  const contractName = getOneInchContractName(accOp.chainId, to)
  if (!contractName) return call
  const matcher: Record<string, (call: HexIrCall) => any> = {
    [cancelOrderSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: cancelOrderAbi, data: call.data })
      const [, orderHash] = args
      return [
        getAction('Cancel order'),
        getLabel(`with order hash ${orderHash.slice(0, 5)}...${orderHash.slice(63, 66)}`)
      ]
    },
    [swapSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: swapAbi, data: call.data })
      const [, desc] = args
      const { srcToken, dstToken, dstReceiver, amount, minReturnAmount } = desc
      return [
        getAction('Swap'),
        getToken(eToNative(srcToken), amount),
        getLabel('for'),
        getToken(eToNative(dstToken), minReturnAmount),
        // The router sends the tokens to the caller when the receiver is the zero address
        ...(dstReceiver === zeroAddress ? [] : getRecipientText(accOp.accountAddr, dstReceiver))
      ]
    },
    [clipperSwapToSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: clipperSwapToAbi, data: call.data })
      const [, recipient, srcToken, dstToken, inputAmount, outputAmount] = args
      return [
        getAction('Swap'),
        getToken(eToNative(srcToken), inputAmount),
        getLabel('for'),
        getToken(eToNative(dstToken), outputAmount),
        ...getRecipientText(accOp.accountAddr, recipient)
      ]
    },
    [swapWithPermitSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: swapWithPermitAbi, data: call.data })
      const [, desc] = args
      const { srcToken, dstToken, dstReceiver, amount, minReturnAmount } = desc
      return [
        getAction('Swap'),
        getToken(srcToken, amount),
        getLabel('for'),
        getToken(dstToken, minReturnAmount),
        // The router sends the tokens to the caller when the receiver is the zero address
        ...(dstReceiver === zeroAddress ? [] : getRecipientText(accOp.accountAddr, dstReceiver))
      ]
    }
  }
  if (call.fullVisualization || !isHexCall(call)) return call

  const rows =
    contractName === 'nativeOrderFactory'
      ? getCreateOrderRows(accOp, call)
      : (getSwapRows(accOp, call) ?? getFillRows(accOp, call))
  if (rows) {
    const { action, fields, warnings } = rows
    return {
      ...call,
      fullVisualization: getStructuredVisualization(
        [getAction(action)],
        [...fields, ...getSentNativeRows(fields, accOp, call)],
        call.dapp
      ),
      warnings: [...(call.warnings ?? []), ...(warnings ?? [])],
      preferredOverErc7730: true,
      showsCallValue: true
    }
  }

  const match = matcher[call.data.slice(0, 10)]
  if (!match) return call
  return { ...call, fullVisualization: getStructuredVisualization(match(call)) }
}

export default OneInchModule
