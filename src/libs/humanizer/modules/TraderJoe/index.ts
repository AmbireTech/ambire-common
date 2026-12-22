import { decodeFunctionData, parseAbi, toFunctionSelector, zeroAddress } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, IrCall } from '../../interfaces'
import {
  getAction,
  getDeadline,
  getLabel,
  getRecipientText,
  getStructuredVisualization,
  getToken,
  HexIrCall,
  isHexCall
} from '../../utils'
import isSameAddr from '../../../../utils/isSameAddr'

// @TODO limit order manager
// @TODO those use AVAX in the function method
// https://snowtrace.io/address/0x60aE616a2155Ee3d9A68541Ba4544862310933d4
// https://arbiscan.io/address/0xbeE5c10Cf6E4F68f831E11C1D9E59B43560B3642
// https://arbiscan.io/address/0x7BFd7192E76D950832c77BB412aaE841049D8D9B

const swapExactNATIVEForTokensAbi = parseAbi([
  'function swapExactNATIVEForTokens(uint256 amountOutMin,(uint256[],uint8[],address[]) path,address to,uint256 deadline) payable returns (uint256)'
])
const swapNATIVEForExactTokensAbi = parseAbi([
  'function swapNATIVEForExactTokens(uint256 amountOut,(uint256[],uint8[],address[]) path,address to,uint256 deadline) payable returns (uint256[])'
])
const swapExactTokensForNATIVEAbi = parseAbi([
  'function swapExactTokensForNATIVE(uint256 amountIn,uint256 amountOutMinNATIVE,(uint256[],uint8[],address[]) path,address to,uint256 deadline) returns (uint256)'
])
const swapTokensForExactNATIVEAbi = parseAbi([
  'function swapTokensForExactNATIVE(uint256 amountNATIVEOut,uint256 amountInMax,(uint256[],uint8[],address[]) path,address to,uint256 deadline) returns (uint256[])'
])
const swapExactTokensForTokensAbi = parseAbi([
  'function swapExactTokensForTokens(uint256 amountIn,uint256 amountOutMin,(uint256[],uint8[],address[]) path,address to,uint256 deadline) returns (uint256)'
])
const swapTokensForExactTokensAbi = parseAbi([
  'function swapTokensForExactTokens(uint256 amountOut,uint256 amountInMax,(uint256[],uint8[],address[]) path,address to,uint256 deadline) returns (uint256[])'
])

const swapExactNATIVEForTokensSelector = toFunctionSelector(swapExactNATIVEForTokensAbi[0])
const swapNATIVEForExactTokensSelector = toFunctionSelector(swapNATIVEForExactTokensAbi[0])
const swapExactTokensForNATIVESelector = toFunctionSelector(swapExactTokensForNATIVEAbi[0])
const swapTokensForExactNATIVESelector = toFunctionSelector(swapTokensForExactNATIVEAbi[0])
const swapExactTokensForTokensSelector = toFunctionSelector(swapExactTokensForTokensAbi[0])
const swapTokensForExactTokensSelector = toFunctionSelector(swapTokensForExactTokensAbi[0])

/**
 * The Trader Joe (LFJ) Liquidity Book routers V2.1 and V2.2, which take the swap path as a struct.
 * Other contracts can have functions with the same selectors, so the module describes only calls to
 * these. From the Trader Joe SDK (`@traderjoe-xyz/sdk-v2`).
 */
const TRADER_JOE_ROUTERS = [
  '0xb4315e873dBcf96Ffd0acd8EA43f689D8c20fB30', // LBRouter V2.1 on Avalanche and BNB Chain
  '0x9A93a421b74F1c5755b83dD2C211614dC419C44b', // LBRouter V2.1 on Ethereum
  '0xA6598A0160f6392950C7759371b6daC8EeC4F6A2', // LBRouter V2.1 on Arbitrum
  '0x18556DA13313f3532c54711497A8FedAC273220E', // LBRouter V2.2 on Avalanche and Monad
  '0x013e138EF6008ae5FDFDE29700e3f2Bc61d21E3a', // LBRouter V2.2 on Arbitrum
  '0xAFb85a12Babfafabfe1a518594492d5a830e782a' // LBRouter V2.2 on Mantle
]

const traderJoeModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall) => {
  const { to } = call
  if (!to || !TRADER_JOE_ROUTERS.some((contract) => isSameAddr(contract, to))) return call
  const matcher = {
    [swapExactNATIVEForTokensSelector]: (call: HexIrCall) => {
      const { args } = decodeFunctionData({
        abi: swapExactNATIVEForTokensAbi,
        data: call.data
      })
      const [amountOutMin, path, to, deadline] = args
      if (!path[2]) throw new Error('Traderjoe module: Missing path[2]')
      const tokenOut = path[2].at(-1)
      if (!tokenOut) throw new Error('Traderjoe module: missing tokenOut')
      return [
        getAction('Swap'),
        getToken(zeroAddress, call.value),
        getLabel('for at least'),
        getToken(tokenOut, amountOutMin),
        ...getRecipientText(accOp.accountAddr, to),
        getDeadline(deadline)
      ]
    },
    [swapNATIVEForExactTokensSelector]: (call: HexIrCall) => {
      const { args } = decodeFunctionData({
        abi: swapNATIVEForExactTokensAbi,
        data: call.data
      })
      const [amountOut, path, to, deadline] = args
      if (!path[2]) throw new Error('Traderjoe module: Missing path[2]')
      const tokenOut = path[2].at(-1)
      if (!tokenOut) throw new Error('Traderjoe module: missing tokenOut')
      return [
        getAction('Swap up to'),
        getToken(zeroAddress, call.value),
        getLabel('for'),
        getToken(tokenOut, amountOut),
        ...getRecipientText(accOp.accountAddr, to),
        getDeadline(deadline)
      ]
    },
    [swapExactTokensForNATIVESelector]: (call: HexIrCall) => {
      const { args } = decodeFunctionData({
        abi: swapExactTokensForNATIVEAbi,
        data: call.data
      })
      const [amountIn, amountOutMinNATIVE, path, to, deadline] = args
      if (!path[2]) throw new Error('Traderjoe module: Missing path[2]')
      const tokenIn = path[2][0]
      if (!tokenIn) throw new Error('Traderjoe module: missing tokenOut')

      return [
        getAction('Swap'),
        getToken(tokenIn, amountIn),
        getLabel('for at least'),
        getToken(zeroAddress, amountOutMinNATIVE),
        ...getRecipientText(accOp.accountAddr, to),
        getDeadline(deadline)
      ]
    },
    [swapTokensForExactNATIVESelector]: (call: HexIrCall) => {
      const { args } = decodeFunctionData({
        abi: swapTokensForExactNATIVEAbi,
        data: call.data
      })
      const [amountNATIVEOut, amountInMax, path, to, deadline] = args
      if (!path[2]) throw new Error('Traderjoe module: Missing path[2]')
      const tokenIn = path[2][0]
      if (!tokenIn) throw new Error('Traderjoe module: missing tokenIn')

      return [
        getAction('Swap up to'),
        getToken(tokenIn, amountInMax),
        getLabel('for'),
        getToken(zeroAddress, amountNATIVEOut),
        ...getRecipientText(accOp.accountAddr, to),
        getDeadline(deadline)
      ]
    },
    [swapExactTokensForTokensSelector]: (call: HexIrCall) => {
      const { args } = decodeFunctionData({
        abi: swapExactTokensForTokensAbi,
        data: call.data
      })
      const [amountIn, amountOutMin, path, to, deadline] = args
      if (!path[2]) throw new Error('Traderjoe module: Missing path[2]')
      const tokenOut = path[2].at(-1)
      const tokenIn = path[2][0]
      if (!tokenOut || !tokenIn) throw new Error('Traderjoe module: missing tokenOut or tokenIn')
      return [
        getAction('Swap'),
        getToken(tokenIn, amountIn),
        getLabel('for at least'),
        getToken(tokenOut, amountOutMin),
        ...getRecipientText(accOp.accountAddr, to),
        getDeadline(deadline)
      ]
    },
    [swapTokensForExactTokensSelector]: (call: HexIrCall) => {
      const { args } = decodeFunctionData({
        abi: swapTokensForExactTokensAbi,
        data: call.data
      })
      const [amountOut, amountInMax, path, to, deadline] = args
      if (!path[2]) throw new Error('Traderjoe module: Missing path[2]')
      const tokenOut = path[2].at(-1)
      const tokenIn = path[2][0]
      if (!tokenOut || !tokenIn) throw new Error('Traderjoe module: missing tokenOut or tokenIn')
      return [
        getAction('Swap up to'),
        getToken(tokenIn, amountInMax),
        getLabel('for'),
        getToken(tokenOut, amountOut),
        ...getRecipientText(accOp.accountAddr, to),
        getDeadline(deadline)
      ]
    }
  }

  if (!isHexCall(call)) return call
  const selector = call.data.slice(0, 10)
  if (call.fullVisualization || !matcher[selector]) return call
  return { ...call, fullVisualization: getStructuredVisualization(matcher[selector](call)) }
}

export default traderJoeModule
