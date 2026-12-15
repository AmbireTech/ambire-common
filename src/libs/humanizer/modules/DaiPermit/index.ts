import { MaxUint256 } from 'ethers'
import { decodeFunctionData, parseAbi, toFunctionSelector } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, IrCall } from '../../interfaces'
import {
  getAction,
  getAddressVisualization,
  getDeadline,
  getLabel,
  getOnBehalfOf,
  getStructuredVisualization,
  getToken,
  getUnlimitedApprovalWarning,
  isHexCall,
  mergeWarnings,
  padCallData
} from '../../utils'

// DAI predates EIP-2612, so its permit has no `value` param - only a boolean
// `allowed` that grants an unlimited allowance when true and revokes it when false
const daiPermitAbi = parseAbi([
  'function permit(address holder, address spender, uint256 nonce, uint256 expiry, bool allowed, uint8 v, bytes32 r, bytes32 s)'
])

const daiPermitSelector = toFunctionSelector(daiPermitAbi[0])

const daiPermitModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall): IrCall => {
  if (call.fullVisualization || !isHexCall(call) || !call.to) return call
  if (call.data.slice(0, 10) !== daiPermitSelector) return call

  const { args } = decodeFunctionData({ abi: daiPermitAbi, data: padCallData(call.data, 8) })
  const [holder, spender, , expiry, allowed] = args

  if (!allowed)
    return {
      ...call,
      fullVisualization: getStructuredVisualization([
        getAction('Revoke approval'),
        getToken(call.to, 0n),
        getLabel('for'),
        getAddressVisualization(spender),
        ...getOnBehalfOf(holder, accOp.accountAddr)
      ])
    }

  // This permit has no amount field at all - `allowed` is the whole decision, and granting it
  // always means an unlimited allowance. There is nothing to compare against a maximum.
  return {
    ...call,
    warnings: mergeWarnings(call.warnings, [getUnlimitedApprovalWarning(spender)]),
    fullVisualization: getStructuredVisualization([
      getAction('Grant approval'),
      getLabel('for'),
      getToken(call.to, MaxUint256),
      getLabel('to'),
      getAddressVisualization(spender),
      // an expiry of 0 means the permit never expires
      ...(expiry ? [getDeadline(expiry)] : []),
      ...getOnBehalfOf(holder, accOp.accountAddr)
    ])
  }
}

export default daiPermitModule
