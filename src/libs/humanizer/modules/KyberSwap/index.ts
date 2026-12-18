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
  isHexCall
} from '../../utils'
import isSameAddr from '../../../../utils/isSameAddr'

const swapAbi = parseAbi([
  'function swap((address callTarget,address approveTarget,bytes targetData,(address srcToken,address dstToken,address[] srcReceivers,uint256[] srcAmounts,address[] feeReceivers,uint256[] feeAmounts,address dstReceiver,uint256 amount,uint256 minReturnAmount,uint256 flags,bytes permit) desc,bytes clientData) execution) payable returns (uint256,uint256)'
])
const swapSimpleModeAbi = parseAbi([
  'function swapSimpleMode(address caller,(address srcToken,address dstToken,address[] srcReceivers,uint256[] srcAmounts,address[] feeReceivers,uint256[] feeAmounts,address dstReceiver,uint256 amount,uint256 minReturnAmount,uint256 flags,bytes permit) desc,bytes executorData,bytes clientData) returns (uint256,uint256)'
])

const swapSelector = toFunctionSelector(swapAbi[0])
const swapSimpleModeSelector = toFunctionSelector(swapSimpleModeAbi[0])

/**
 * The KyberSwap aggregator router. Other contracts can have functions with the same selectors, so
 * the module describes only calls to these. From the KyberSwap docs and their history.
 */
const KYBERSWAP_ROUTERS = [
  '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5', // MetaAggregationRouterV2
  '0x3F95eF3f2eAca871858dbE20A93c01daF6C2e923' // MetaAggregationRouterV2 on zkSync
]

const KyberModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall) => {
  const { to } = call
  if (!to || !KYBERSWAP_ROUTERS.some((contract) => isSameAddr(contract, to))) return call
  const matcher: Record<string, (call: HexIrCall) => any> = {
    [swapSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: swapAbi, data: call.data })
      const [execution] = args
      const { srcToken, dstToken, dstReceiver, amount, minReturnAmount } = execution.desc
      return [
        getAction('Swap'),
        getToken(eToNative(srcToken), amount),
        getLabel('for'),
        getToken(eToNative(dstToken), minReturnAmount),
        // The router sends the tokens to the caller when the receiver is the zero address
        ...(dstReceiver === zeroAddress ? [] : getRecipientText(accOp.accountAddr, dstReceiver))
      ]
    },
    [swapSimpleModeSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: swapSimpleModeAbi, data: call.data })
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
    }
  }
  const match = matcher[call.data.slice(0, 10)]
  if (call.fullVisualization || !isHexCall(call) || !match) return call
  return { ...call, fullVisualization: getStructuredVisualization(match(call)) }
}

export default KyberModule
