import { decodeFunctionData, Hex, parseAbi, toFunctionSelector } from 'viem'

import isSameAddr from '../../../../utils/isSameAddr'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, HumanizerVisualization, IrCall } from '../../interfaces'
import {
  getAction,
  getAddressVisualization,
  getChain,
  getDeadline,
  getLabel,
  getRecipientText,
  getStructuredVisualization,
  getToken,
  getTokenWithChain,
  HexIrCall,
  isHexCall,
  uintToAddress
} from '../../utils'

const depositV3Abi = parseAbi([
  'function depositV3(address depositor,address recipient,address inputToken,address outputToken,uint256 inputAmount,uint256 outputAmount,uint256 destinationChainId,address exclusiveRelayer,uint32 quoteTimestamp,uint32 fillDeadline,uint32 exclusivityDeadline,bytes calldata message) payable'
])
const depositBytes32Abi = parseAbi([
  'function deposit(bytes32 depositor,bytes32 recipient,bytes32 inputToken,bytes32 outputToken,uint256 inputAmount,uint256 outputAmount,uint256 destinationChainId,bytes32 exclusiveRelayer,uint32 quoteTimestamp,uint32 fillDeadline,uint32 exclusivityParameter,bytes message) payable'
])
const depositAbi = parseAbi([
  'function deposit(address recipient,address originToken,uint256 amount,uint256 destinationChainId,int64 relayerFeePct,uint32 quoteTimestamp,bytes memory message,uint256 maxCount) payable'
])
const depositWithSpokePoolAbi = parseAbi([
  'function deposit(address spokePool,address recipient,address originToken,uint256 amount,uint256 destinationChainId,int64 relayerFeePct,uint32 quoteTimestamp,bytes message,uint256 maxCount) payable'
])

const depositV3Selector = toFunctionSelector(depositV3Abi[0])
const depositBytes32Selector = toFunctionSelector(depositBytes32Abi[0])
const depositSelector = toFunctionSelector(depositAbi[0])

/**
 * The address in the low 20 bytes of a bytes32 argument, read the same way as the SpokePool does.
 * Null when the high 12 bytes are not 0, e.g. for an address on a chain that is not EVM-based.
 */
const getAddressFromBytes32 = (value: Hex): string | null =>
  BigInt(value) >> 160n === 0n ? uintToAddress(BigInt(value)) : null

/** The text of a `depositV3` or a `deposit` with bytes32 arguments. */
const getDepositV3Visualization = (
  accountAddr: string,
  deposit: {
    depositor: string
    recipient: string
    inputToken: string
    outputToken: string
    inputAmount: bigint
    outputAmount: bigint
    destinationChainId: bigint
    fillDeadline: number
  }
): HumanizerVisualization[] => [
  getAction('Bridge'),
  getToken(deposit.inputToken, deposit.inputAmount),
  getLabel('for'),
  getTokenWithChain(deposit.outputToken, deposit.outputAmount, deposit.destinationChainId),
  getLabel('to'),
  getChain(deposit.destinationChainId),
  getDeadline(deposit.fillDeadline),
  ...getRecipientText(accountAddr, deposit.recipient),
  // The depositor can sign a new receiver and a new amount for the deposit, and gets the tokens
  // back when the bridge does not complete before the deadline
  ...(isSameAddr(deposit.depositor, accountAddr)
    ? []
    : [
        getLabel('and let'),
        getAddressVisualization(deposit.depositor),
        getLabel('change the receiver and the amount, or get the tokens back if the bridge fails')
      ])
]
const depositWithSpokePoolSelector = toFunctionSelector(depositWithSpokePoolAbi[0])

const AcrossModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall) => {
  const matcher: Record<string, (call: HexIrCall) => any> = {
    [depositV3Selector]: (call) => {
      const { args } = decodeFunctionData({ abi: depositV3Abi, data: call.data })
      const [
        depositor,
        recipient,
        inputToken,
        outputToken,
        inputAmount,
        outputAmount,
        destinationChainId,
        ,
        ,
        fillDeadline
      ] = args
      return getDepositV3Visualization(accOp.accountAddr, {
        depositor,
        recipient,
        inputToken,
        outputToken,
        inputAmount,
        outputAmount,
        destinationChainId,
        fillDeadline
      })
    },
    [depositBytes32Selector]: (call) => {
      const { args } = decodeFunctionData({ abi: depositBytes32Abi, data: call.data })
      const [
        depositorArg,
        recipientArg,
        inputTokenArg,
        outputTokenArg,
        inputAmount,
        outputAmount,
        destinationChainId,
        ,
        ,
        fillDeadline
      ] = args
      const depositor = getAddressFromBytes32(depositorArg)
      const recipient = getAddressFromBytes32(recipientArg)
      const inputToken = getAddressFromBytes32(inputTokenArg)
      const outputToken = getAddressFromBytes32(outputTokenArg)
      // A receiver or a token on a chain that is not EVM-based is not shown as a wrong address
      if (!depositor || !recipient || !inputToken || !outputToken) return null
      return getDepositV3Visualization(accOp.accountAddr, {
        depositor,
        recipient,
        inputToken,
        outputToken,
        inputAmount,
        outputAmount,
        destinationChainId,
        fillDeadline
      })
    },
    [depositSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: depositAbi, data: call.data })
      const [recipient, originToken, amount, destinationChainId] = args
      return [
        getAction('Bridge'),
        getToken(originToken, amount),
        getLabel('to'),
        getChain(destinationChainId),
        ...getRecipientText(accOp.accountAddr, recipient)
      ]
    },
    [depositWithSpokePoolSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: depositWithSpokePoolAbi, data: call.data })
      const [, recipient, originToken, amount, destinationChainId] = args

      return [
        getAction('Bridge'),
        getToken(originToken, amount),
        getLabel('to'),
        getChain(destinationChainId),
        ...getRecipientText(accOp.accountAddr, recipient)
      ]
    }
  }
  const selector = call.data.slice(0, 10)
  if (call.fullVisualization || !isHexCall(call) || !matcher[selector]) return call
  const visualization = matcher[selector](call)
  if (!visualization) return call
  return { ...call, fullVisualization: getStructuredVisualization(visualization) }
}

export default AcrossModule
