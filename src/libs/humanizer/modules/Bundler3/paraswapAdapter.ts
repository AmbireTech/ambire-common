import {
  decodeFunctionData,
  Hex,
  hexToBigInt,
  parseAbi,
  size,
  slice,
  toFunctionSelector
} from 'viem'

import { HumanizerVisualization, IrCall } from '../../interfaces'
import {
  getAction,
  getBreak,
  getLabel,
  getStructuredVisualization,
  getToken,
  HexIrCall,
  isHexCall
} from '../../utils'
import {
  decodeGeneralAdapterCall,
  erc20TransferAbi,
  getOtherAddressVisualization,
  getWarnings,
  nativeTransferAbi
} from './generalAdapter'

export const paraswapSellAbi = parseAbi([
  'function sell(address augustus, bytes callData, address srcToken, address destToken, bool sellEntireBalance, (uint256 exactAmount, uint256 limitAmount, uint256 quotedAmount) offsets, address receiver)'
])
export const paraswapBuyAbi = parseAbi([
  'function buy(address augustus, bytes callData, address srcToken, address destToken, uint256 newDestAmount, (uint256 exactAmount, uint256 limitAmount, uint256 quotedAmount) offsets, address receiver)'
])
export const paraswapBuyMorphoDebtAbi = parseAbi([
  'function buyMorphoDebt(address augustus, bytes callData, address srcToken, (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams, (uint256 exactAmount, uint256 limitAmount, uint256 quotedAmount) offsets, address onBehalf, address receiver)'
])

/**
 * Reads an amount of the ParaSwap calldata at the byte offset that the step gives for it, the same
 * way ParaswapAdapter does. Returns null when the offset is out of the calldata: the adapter
 * reverts then.
 */
const readAmountAt = (callData: Hex, offset: bigint): bigint | null => {
  if (offset + 32n > BigInt(size(callData))) return null
  return hexToBigInt(slice(callData, Number(offset), Number(offset) + 32))
}

/** A token with its amount, or only its symbol when the amount is not known before the step runs */
const getTokenWithAmount = (token: string, amount: bigint | null): HumanizerVisualization =>
  amount === null ? getToken(token, 0n, undefined, { isTickerOnly: true }) : getToken(token, amount)

/**
 * The most that a `buy` step pays. A non-zero newDestAmount replaces the amount to buy, and the
 * adapter scales the quoted maximum to it, rounding up.
 */
const getMaxSrcAmount = (
  newDestAmount: bigint,
  quotedDestAmount: bigint | null,
  quotedMaxSrcAmount: bigint | null
): bigint | null => {
  if (!newDestAmount) return quotedMaxSrcAmount
  if (!quotedDestAmount || quotedMaxSrcAmount === null) return null
  return (quotedMaxSrcAmount * newDestAmount + quotedDestAmount - 1n) / quotedDestAmount
}

const matcher: Record<string, (accAddr: string, call: HexIrCall) => IrCall> = {
  [toFunctionSelector(paraswapSellAbi[0])]: (accAddr, call) => {
    const { args } = decodeFunctionData({ abi: paraswapSellAbi, data: call.data })
    const [, callData, srcToken, destToken, sellEntireBalance, offsets, receiver] = args
    // with sellEntireBalance the adapter sells all it holds of srcToken and scales the minimum it
    // accepts to it, so both amounts are known only when the step runs
    const srcAmount = sellEntireBalance ? null : readAmountAt(callData, offsets.exactAmount)
    const minDestAmount = sellEntireBalance ? null : readAmountAt(callData, offsets.limitAmount)
    const fullVisualization = [
      getBreak(),
      getAction('Swap'),
      ...(sellEntireBalance ? [getLabel('all')] : []),
      getTokenWithAmount(srcToken, srcAmount),
      getLabel(minDestAmount === null ? 'for' : 'for at least'),
      getTokenWithAmount(destToken, minDestAmount),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(paraswapBuyAbi[0])]: (accAddr, call) => {
    const { args } = decodeFunctionData({ abi: paraswapBuyAbi, data: call.data })
    const [, callData, srcToken, destToken, newDestAmount, offsets, receiver] = args
    const quotedDestAmount = readAmountAt(callData, offsets.exactAmount)
    const quotedMaxSrcAmount = readAmountAt(callData, offsets.limitAmount)
    const destAmount = newDestAmount || quotedDestAmount
    const maxSrcAmount = getMaxSrcAmount(newDestAmount, quotedDestAmount, quotedMaxSrcAmount)
    const fullVisualization = [
      getBreak(),
      getAction('Buy'),
      getTokenWithAmount(destToken, destAmount),
      getLabel(maxSrcAmount === null ? 'with' : 'for at most'),
      getTokenWithAmount(srcToken, maxSrcAmount),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(paraswapBuyMorphoDebtAbi[0])]: (accAddr, call) => {
    const { args } = decodeFunctionData({ abi: paraswapBuyMorphoDebtAbi, data: call.data })
    const [, , srcToken, marketParams, , onBehalf, receiver] = args
    // the adapter buys exactly the loan of onBehalf, so the amounts are known only when it runs
    const fullVisualization = [
      getBreak(),
      getAction('Buy'),
      getTokenWithAmount(marketParams.loanToken, null),
      getLabel('to repay the loan'),
      ...getOtherAddressVisualization(accAddr, onBehalf, 'For'),
      getLabel('with'),
      getTokenWithAmount(srcToken, null),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  }
}

/** The functions that ParaswapAdapter has from Morpho's CoreAdapter, the same as GeneralAdapter1's */
const coreAdapterSelectors: string[] = [
  toFunctionSelector(erc20TransferAbi[0]),
  toFunctionSelector(nativeTransferAbi[0])
]

/**
 * Decodes a Bundler3 step that calls ParaswapAdapter. Returns the call unchanged for a function
 * that the adapter does not have, so that the step shows as one that can't be decoded.
 */
export const decodeParaswapAdapterCall = (accAddr: string, call: IrCall): IrCall => {
  if (!isHexCall(call)) return call
  const selector = call.data.slice(0, 10)
  if (coreAdapterSelectors.includes(selector)) return decodeGeneralAdapterCall(accAddr, call)
  const match = matcher[selector]
  if (!match) return call

  try {
    return match(accAddr, call)
  } catch (error) {
    console.error('Failed to decode ParaswapAdapter calldata', error)
    return call
  }
}
