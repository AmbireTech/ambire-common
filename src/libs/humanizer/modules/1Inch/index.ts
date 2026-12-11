import { decodeFunctionData, parseAbi, toFunctionSelector, zeroAddress } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, IrCall } from '../../interfaces'
import {
  eToNative,
  getAction,
  getLabel,
  getRecipientText,
  getStructuredVisualization,
  getToken,
  HexIrCall,
  isHexCall,
  uintToAddress
} from '../../utils'

const cancelOrderAbi = parseAbi(['function cancelOrder(uint256 makerTraits, bytes32 orderHash)'])
const unoswap2Abi = parseAbi([
  'function unoswap2(uint256 token, uint256 amount, uint256 minReturn, uint256 dex, uint256 dex2)'
])
const swapAbi = parseAbi([
  'function swap(address executor, (address srcToken, address dstToken, address srcReceiver, address dstReceiver, uint256 amount, uint256 minReturnAmount, uint256 flags) desc, bytes data) payable returns (uint256, uint256)'
])
const ethUnoswapAbi = parseAbi(['function ethUnoswap(uint256, uint256) payable returns (uint256)'])
const unoswapAbi = parseAbi([
  'function unoswap(uint256 token,uint256 amount,uint256 minReturn,uint256 dex) returns (uint256)'
])
const unoswapToAbi = parseAbi([
  'function unoswapTo(uint256 to,uint256 token,uint256 amount,uint256 minReturn,uint256 dex) returns (uint256)'
])
const unoswapTo2Abi = parseAbi([
  'function unoswapTo2(uint256 to,uint256 token,uint256 amount,uint256 minReturn,uint256 dex,uint256 dex2) returns (uint256)'
])
const unoswapTo3Abi = parseAbi([
  'function unoswapTo3(uint256 to,uint256 token,uint256 amount,uint256 minReturn,uint256 dex,uint256 dex2,uint256 dex3) returns (uint256)'
])
const ethUnoswapToAbi = parseAbi([
  'function ethUnoswapTo(uint256 to,uint256 minReturn,uint256 dex) payable returns (uint256)'
])
const ethUnoswapTo2Abi = parseAbi([
  'function ethUnoswapTo2(uint256 to,uint256 minReturn,uint256 dex,uint256 dex2) payable returns (uint256)'
])
const ethUnoswapTo3Abi = parseAbi([
  'function ethUnoswapTo3(uint256 to,uint256 minReturn,uint256 dex,uint256 dex2,uint256 dex3) payable returns (uint256)'
])
// Aggregation Router V5
const unoswapToV5Abi = parseAbi([
  'function unoswapTo(address recipient,address srcToken,uint256 amount,uint256 minReturn,uint256[] pools) payable returns (uint256)'
])
const clipperSwapToAbi = parseAbi([
  'function clipperSwapTo(address clipperExchange,address recipient,address srcToken,address dstToken,uint256 inputAmount,uint256 outputAmount,uint256 goodUntil,bytes32 r,bytes32 vs) payable returns (uint256)'
])
const unoswap3Abi = parseAbi([
  'function unoswap3(uint256 token,uint256 amount,uint256 minReturn,uint256 dex,uint256 dex2,uint256 dex3) returns (uint256)'
])
const swapWithPermitAbi = parseAbi([
  'function swap(address executor, (address srcToken, address dstToken, address srcReceiver, address dstReceiver, uint256 amount, uint256 minReturnAmount, uint256 flags) desc, bytes permit, bytes data) payable returns (uint256 returnAmount, uint256 spentAmount)'
])

const cancelOrderSelector = toFunctionSelector(cancelOrderAbi[0])
const unoswap2Selector = toFunctionSelector(unoswap2Abi[0])
const swapSelector = toFunctionSelector(swapAbi[0])
const ethUnoswapSelector = toFunctionSelector(ethUnoswapAbi[0])
const unoswapSelector = toFunctionSelector(unoswapAbi[0])
const unoswapToSelector = toFunctionSelector(unoswapToAbi[0])
const unoswap3Selector = toFunctionSelector(unoswap3Abi[0])
const unoswapTo2Selector = toFunctionSelector(unoswapTo2Abi[0])
const unoswapTo3Selector = toFunctionSelector(unoswapTo3Abi[0])
const ethUnoswapToSelector = toFunctionSelector(ethUnoswapToAbi[0])
const ethUnoswapTo2Selector = toFunctionSelector(ethUnoswapTo2Abi[0])
const ethUnoswapTo3Selector = toFunctionSelector(ethUnoswapTo3Abi[0])
const unoswapToV5Selector = toFunctionSelector(unoswapToV5Abi[0])
const clipperSwapToSelector = toFunctionSelector(clipperSwapToAbi[0])
const swapWithPermitSelector = toFunctionSelector(swapWithPermitAbi[0])

const OneInchModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall) => {
  const matcher: Record<string, (call: HexIrCall) => any> = {
    [cancelOrderSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: cancelOrderAbi, data: call.data })
      const [, orderHash] = args
      return [
        getAction('Cancel order'),
        getLabel(`with order hash ${orderHash.slice(0, 5)}...${orderHash.slice(63, 66)}`)
      ]
    },
    [unoswap2Selector]: (call) => {
      const { args } = decodeFunctionData({ abi: unoswap2Abi, data: call.data })
      const [tokenArg, amount] = args
      const token = uintToAddress(tokenArg)
      return [getAction('Swap'), getToken(eToNative(token), amount)]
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
    [ethUnoswapSelector]: (call) => {
      return [getAction('Swap'), getToken(zeroAddress, call.value)]
    },
    [unoswapSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: unoswapAbi, data: call.data })
      const [tokenArg, amount] = args
      const token = uintToAddress(tokenArg)
      return [getAction('Swap'), getToken(eToNative(token), amount)]
    },
    [unoswapToSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: unoswapToAbi, data: call.data })
      const [toArg, tokenArg, amount] = args
      const token = uintToAddress(tokenArg)
      return [
        getAction('Swap'),
        getToken(eToNative(token), amount),
        ...getRecipientText(accOp.accountAddr, uintToAddress(toArg))
      ]
    },
    [unoswapTo2Selector]: (call) => {
      const { args } = decodeFunctionData({ abi: unoswapTo2Abi, data: call.data })
      const [toArg, tokenArg, amount] = args
      const token = uintToAddress(tokenArg)
      return [
        getAction('Swap'),
        getToken(eToNative(token), amount),
        ...getRecipientText(accOp.accountAddr, uintToAddress(toArg))
      ]
    },
    [unoswapTo3Selector]: (call) => {
      const { args } = decodeFunctionData({ abi: unoswapTo3Abi, data: call.data })
      const [toArg, tokenArg, amount] = args
      const token = uintToAddress(tokenArg)
      return [
        getAction('Swap'),
        getToken(eToNative(token), amount),
        ...getRecipientText(accOp.accountAddr, uintToAddress(toArg))
      ]
    },
    [ethUnoswapToSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: ethUnoswapToAbi, data: call.data })
      const [toArg] = args
      return [
        getAction('Swap'),
        getToken(zeroAddress, call.value),
        ...getRecipientText(accOp.accountAddr, uintToAddress(toArg))
      ]
    },
    [ethUnoswapTo2Selector]: (call) => {
      const { args } = decodeFunctionData({ abi: ethUnoswapTo2Abi, data: call.data })
      const [toArg] = args
      return [
        getAction('Swap'),
        getToken(zeroAddress, call.value),
        ...getRecipientText(accOp.accountAddr, uintToAddress(toArg))
      ]
    },
    [ethUnoswapTo3Selector]: (call) => {
      const { args } = decodeFunctionData({ abi: ethUnoswapTo3Abi, data: call.data })
      const [toArg] = args
      return [
        getAction('Swap'),
        getToken(zeroAddress, call.value),
        ...getRecipientText(accOp.accountAddr, uintToAddress(toArg))
      ]
    },
    [unoswapToV5Selector]: (call) => {
      const { args } = decodeFunctionData({ abi: unoswapToV5Abi, data: call.data })
      const [recipient, srcToken, amount] = args
      return [
        getAction('Swap'),
        getToken(eToNative(srcToken), amount),
        ...getRecipientText(accOp.accountAddr, recipient)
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
    [unoswap3Selector]: (call) => {
      const { args } = decodeFunctionData({ abi: unoswap3Abi, data: call.data })
      const [tokenArg, amount] = args
      const token = uintToAddress(tokenArg)
      return [getAction('Swap'), getToken(eToNative(token), amount)]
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
  const match = matcher[call.data.slice(0, 10)]
  if (call.fullVisualization || !isHexCall(call) || !match) return call
  return { ...call, fullVisualization: getStructuredVisualization(match(call)) }
}

export default OneInchModule
