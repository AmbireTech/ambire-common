import { decodeFunctionData, parseAbi, toFunctionSelector } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, IrCall } from '../../interfaces'
import {
  getAction,
  getAddressVisualization,
  getStructuredVisualization,
  HexIrCall,
  isHexCall
} from '../../utils'
import isSameAddr from '../../../../utils/isSameAddr'

const deployModuleAbi = parseAbi([
  'function deployModule(address masterCopy, bytes memory initializer, uint256 saltNonce)'
])

const deployModuleSelector = toFunctionSelector(deployModuleAbi[0])

/**
 * The Zodiac module proxy factory versions. Other contracts can have functions with the same
 * selectors, so the module describes only calls to these. From the Zodiac mastercopies.
 */
const MODULE_PROXY_FACTORIES = [
  '0x00000000062c52e29e8029Dc2413172f6D619d85', // ModuleProxyFactory 1.0.0
  '0x00000000000DC7F163742Eb4aBEf650037b1f588', // ModuleProxyFactory 1.1.0
  '0x000000000000aDdB49795b0f9bA5BC298cDda236' // ModuleProxyFactory 1.2.0
]

const ModuleProxyFactoryModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall): IrCall => {
  const { to } = call
  if (!to || !MODULE_PROXY_FACTORIES.some((contract) => isSameAddr(contract, to))) return call
  const matcher: Record<string, (call: HexIrCall) => IrCall | undefined> = {
    [deployModuleSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: deployModuleAbi, data: call.data })
      const [masterCopy] = args
      const fullVisualization = [getAction('Deploy module'), getAddressVisualization(masterCopy)]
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

export default ModuleProxyFactoryModule
