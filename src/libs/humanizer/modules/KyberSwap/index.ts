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

const swapAbi = parseAbi([
  'function swap((address callTarget,address approveTarget,bytes targetData,(address srcToken,address dstToken,address[] srcReceivers,uint256[] srcAmounts,address[] feeReceivers,uint256[] feeAmounts,address dstReceiver,uint256 amount,uint256 minReturnAmount,uint256 flags,bytes permit) desc,bytes clientData) execution) payable returns (uint256,uint256)'
])
const swapSimpleModeAbi = parseAbi([
  'function swapSimpleMode(address caller,(address srcToken,address dstToken,address[] srcReceivers,uint256[] srcAmounts,address[] feeReceivers,uint256[] feeAmounts,address dstReceiver,uint256 amount,uint256 minReturnAmount,uint256 flags,bytes permit) desc,bytes executorData,bytes clientData) returns (uint256,uint256)'
])

const swapSelector = toFunctionSelector(swapAbi[0])
const swapSimpleModeSelector = toFunctionSelector(swapSimpleModeAbi[0])

const KyberModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall) => {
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
