import { decodeFunctionData, parseAbi, toFunctionSelector } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import {
  HumanizerCallModule,
  HumanizerVisualization,
  HumanizerWarning,
  IrCall
} from '../../interfaces'
import {
  getAction,
  getAddressVisualization,
  getDeadline,
  getLabel,
  getStructuredVisualization,
  getToken,
  getUnlimitedApprovalWarning,
  HexIrCall,
  isHexCall,
  isUnlimitedAmount,
  mergeWarnings,
  padCallData
} from '../../utils'
import isSameAddr from '../../../../utils/isSameAddr'

// This is the Permit2 `approve`, which Pancake's permit contract shares. Permit2 keeps the
// allowance itself instead of the token contract, so the token is an argument rather than the
// call target, and the amount is a uint160 - its "no limit" value is smaller than the uint256
// one an ERC-20 approval uses.
const approveAbi = parseAbi([
  'function approve(address token, address spender, uint160 amount, uint48 expiration)'
])

const approveSelector = toFunctionSelector(approveAbi[0])

/**
 * The Permit2 contracts of Uniswap and PancakeSwap. Other contracts can have functions with the
 * same selectors, so the module describes only calls to these. From the Uniswap and PancakeSwap
 * Permit2 SDKs.
 */
const PERMIT2_CONTRACTS = [
  '0x000000000022D473030F116dDEE9F6B43aC78BA3', // Permit2 (Uniswap)
  '0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768', // Permit2 (PancakeSwap)
  '0x0000000000225e31D15943971F47aD3022F714Fa', // Permit2 (Uniswap) on zkSync
  '0x686FD50007EaA636F01154d660b96110B6bFe351', // Permit2 (PancakeSwap) on zkSync
  '0xDca6Dd86A5E305dB99A15eaEB2a6ecfc7F579778' // Permit2 (PancakeSwap) on Monad
]

const PancakeModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall) => {
  const { to } = call
  if (!to || !PERMIT2_CONTRACTS.some((contract) => isSameAddr(contract, to))) return call
  const matcher: Record<
    string,
    (call: HexIrCall) => { visualizations: HumanizerVisualization[]; warning?: HumanizerWarning }
  > = {
    [approveSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: approveAbi, data: padCallData(call.data, 4) })
      const [token, spender, amount, expiration] = args
      const expirationHumanization = expiration > 0 ? getDeadline(expiration) : getLabel('now')

      if (amount === 0n)
        return {
          visualizations: [
            getAction('Revoke approval'),
            getToken(token, amount),
            getLabel('for'),
            getAddressVisualization(spender)
          ]
        }

      return {
        visualizations: [
          getAction('Approve'),
          getAddressVisualization(spender),
          getLabel('to use'),
          getToken(token, amount),
          expirationHumanization
        ],
        warning: isUnlimitedAmount(amount, 160) ? getUnlimitedApprovalWarning(spender) : undefined
      }
    }
  }
  const selector = call.data.slice(0, 10)
  if (call.fullVisualization || !isHexCall(call) || !matcher[selector]) return call

  const { visualizations, warning } = matcher[selector](call)

  return {
    ...call,
    fullVisualization: getStructuredVisualization(visualizations),
    warnings: mergeWarnings(call.warnings, warning ? [warning] : [])
  }
}

export default PancakeModule
