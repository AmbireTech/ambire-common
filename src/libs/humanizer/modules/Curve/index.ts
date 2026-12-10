import { decodeFunctionData, parseAbi, toFunctionSelector, zeroAddress } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, IrCall } from '../../interfaces'
import {
  getAction,
  getLabel,
  getStructuredVisualization,
  getToken,
  HexIrCall,
  isHexCall
} from '../../utils'
import isSameAddr from '../../../../utils/isSameAddr'

const exchangeAbi = parseAbi([
  'function exchange(address[11] _route, uint256[5][5] _swap_params, uint256 _amount, uint256 _expected, address[5] _pools)'
])

const exchangeSelector = toFunctionSelector(exchangeAbi[0])

/**
 * The Curve routers of each network. Other contracts can have functions with the same selectors, so
 * the module describes only calls to these.
 */
const CURVE_ROUTERS = [
  // Router NG on each network, current and older versions
  '0x2191718CD32d02B8E60BAdFFeA33E4B5DD9A0A0D',
  '0xF0d4c12A5768D806021F80a262B4d39d26C58b8D',
  '0x0DCDED3545D565bA3B19E683431381007245d983',
  '0x4f37A9d177470499A2dD084621020b023fcffc1F',
  '0xd6681e74eEA20d196c15038C580f721EF2aB6320',
  '0x69522fb5337663d3B4dFB0030b881c1A750Adb4f',
  '0xA72C85C258A81761433B4e8da60505Fe3Dd551CC',
  '0x16C6521Dff6baB339122a0FE25a9116693265353',
  '0x45312ea0eFf7E09C83CBE249fa1d7598c4C8cd4e',
  '0x56C526b0159a258887e0d79ec3a80dfb940d0cD7',
  '0x9f2Fa7709B30c75047980a0d70A106728f0Ef2db',
  '0xC5898606BdB494a994578453B92e7910a90aA873',
  '0xBFab8ebc836E1c4D81837798FC076D219C9a1855',
  '0x7C915390e109CA66934f1eB285854375D1B127FA'
]

const curveModule: HumanizerCallModule = (_: AccountOp, call: IrCall) => {
  const { to } = call
  if (!to || !CURVE_ROUTERS.some((contract) => isSameAddr(contract, to))) return call
  const parseCurveNative = (address: string) =>
    address.toLowerCase() === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' ? zeroAddress : address

  const handleBasicSwap = (curveRoute: readonly string[], amountIn: bigint, amountOut: bigint) => {
    const route = curveRoute.filter((a: string) => a !== zeroAddress)
    const [inToken, outToken] = [route[0], route[route.length - 1]]
    return [
      getAction('Swap'),
      getToken(parseCurveNative(inToken!), amountIn),
      getLabel('for'),
      getToken(parseCurveNative(outToken!), amountOut)
    ]
  }

  const matcher: Record<string, (call: HexIrCall) => any> = {
    [exchangeSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: exchangeAbi, data: call.data })
      const [_route, , _amount, _expected] = args
      return handleBasicSwap(_route, _amount, _expected)
    }
  }

  const match = matcher[call.data.slice(0, 10)]
  if (call.fullVisualization || !isHexCall(call) || !match) return call
  return { ...call, fullVisualization: getStructuredVisualization(match(call)) }
}

export default curveModule
