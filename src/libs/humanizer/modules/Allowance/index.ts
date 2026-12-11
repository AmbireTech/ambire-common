import { decodeFunctionData, parseAbi, toFunctionSelector } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, IrCall } from '../../interfaces'
import {
  getAction,
  getAddressVisualization,
  getLabel,
  getStructuredVisualization,
  getToken,
  HexIrCall,
  isHexCall,
  RECIPIENT_LABEL
} from '../../utils'
import isSameAddr from '../../../../utils/isSameAddr'

const setAllowanceAbi = parseAbi([
  'function setAllowance(address delegate, address token, uint96 allowanceAmount, uint16 resetTimeMin, uint32 resetBaseMin)'
])
const deleteAllowanceAbi = parseAbi(['function deleteAllowance(address delegate, address token)'])
const executeAllowanceTransferAbi = parseAbi([
  'function executeAllowanceTransfer(address safe, address token, address to, uint96 amount, address paymentToken, uint96 payment, address delegate, bytes memory signature)'
])
const addDelegateAbi = parseAbi(['function addDelegate(address delegate)'])
const removeDelegateAbi = parseAbi([
  'function removeDelegate(address delegate, bool removeAllowances)'
])

export const getAllowanceResetText = (resetTimeMin: bigint): string => {
  if (resetTimeMin === 0n) return 'No reset'
  if (resetTimeMin === 1440n) return 'Daily'
  if (resetTimeMin === 10080n) return 'Weekly'
  if (resetTimeMin === 20160n) return 'Biweekly'
  if (resetTimeMin === 43200n) return 'Monthly'
  return `Every ${resetTimeMin.toString()} minutes`
}

const setAllowanceSelector = toFunctionSelector(setAllowanceAbi[0])
const addDelegateSelector = toFunctionSelector(addDelegateAbi[0])
const removeDelegateSelector = toFunctionSelector(removeDelegateAbi[0])
const deleteAllowanceSelector = toFunctionSelector(deleteAllowanceAbi[0])
const executeAllowanceTransferSelector = toFunctionSelector(executeAllowanceTransferAbi[0])

export const getSetAllowanceResetText = (call: IrCall): string | null => {
  if (!isHexCall(call)) return null
  if (call.data.slice(0, 10) !== setAllowanceSelector) return null

  const { args } = decodeFunctionData({ abi: setAllowanceAbi, data: call.data })
  const [, , , resetTimeMin] = args

  return getAllowanceResetText(BigInt(resetTimeMin))
}

/**
 * The Safe allowance module versions. Other contracts can have functions with the same selectors,
 * so the module describes only calls to these. From safe-modules-deployments.
 */
const ALLOWANCE_MODULES = [
  '0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134', // AllowanceModule 0.1.0
  '0x1Fb403834C911eB98d56E74F5182b0d64C3b3b4D', // AllowanceModule 0.1.0
  '0xAA46724893dedD72658219405185Fb0Fc91e091C' // AllowanceModule 0.1.1
]

const AllowanceModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall): IrCall => {
  const { to } = call
  if (!to || !ALLOWANCE_MODULES.some((contract) => isSameAddr(contract, to))) return call
  const matcher: Record<string, (call: HexIrCall) => IrCall | undefined> = {
    [setAllowanceSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: setAllowanceAbi, data: call.data })
      const [delegate, token, allowanceAmount, resetTimeMin] = args

      const fullVisualization = [
        getAction('Allow'),
        getAddressVisualization(delegate),
        getLabel('to spend'),
        getToken(token, allowanceAmount),
        getLabel(getAllowanceResetText(BigInt(resetTimeMin)))
      ]

      return { ...call, fullVisualization: getStructuredVisualization(fullVisualization) }
    },
    [addDelegateSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: addDelegateAbi, data: call.data })
      const [delegate] = args

      const fullVisualization = [getAction('Add delegate'), getAddressVisualization(delegate)]

      return { ...call, fullVisualization: getStructuredVisualization(fullVisualization) }
    },
    [removeDelegateSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: removeDelegateAbi, data: call.data })
      const [delegate, removeAllowances] = args

      const fullVisualization = [getAction('Remove delegate'), getAddressVisualization(delegate)]
      if (removeAllowances) fullVisualization.push(getLabel('and set allowance to 0'))

      return { ...call, fullVisualization: getStructuredVisualization(fullVisualization) }
    },
    [deleteAllowanceSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: deleteAllowanceAbi, data: call.data })
      const [delegate, token] = args

      const fullVisualization = [
        getAction('Remove allowance for'),
        getAddressVisualization(delegate),
        getToken(token, 0n)
      ]

      return { ...call, fullVisualization: getStructuredVisualization(fullVisualization) }
    },
    [executeAllowanceTransferSelector]: (call) => {
      const { args } = decodeFunctionData({
        abi: executeAllowanceTransferAbi,
        data: call.data
      })
      const [safe, token, to, amount, paymentToken, payment, delegate] = args

      const fullVisualization = [
        getAction('Execute allowance for'),
        getAddressVisualization(delegate),
        getLabel('for'),
        getToken(token, amount),
        getLabel('from'),
        getAddressVisualization(safe),
        // The tokens leave the Safe, not the account that sends this call, so the receiver is
        // always shown
        getLabel(RECIPIENT_LABEL),
        getAddressVisualization(to)
      ]
      // The module pays the fee from the Safe to the wallet that submits the transaction (`tx.origin`)
      if (payment > 0n)
        fullVisualization.push(
          getLabel('and pay a fee of'),
          getToken(paymentToken, payment),
          getLabel('to the wallet that submits this transaction')
        )

      return { ...call, fullVisualization: getStructuredVisualization(fullVisualization) }
    }
  }
  if (call.fullVisualization || !isHexCall(call)) return call
  const match = matcher[call.data.slice(0, 10)]
  if (!match) return call
  const newCall = match(call)
  if (!newCall) return call
  return newCall
}

export default AllowanceModule
