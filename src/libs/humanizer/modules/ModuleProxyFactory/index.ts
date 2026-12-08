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

const deployModuleAbi = parseAbi([
  'function deployModule(address masterCopy, bytes memory initializer, uint256 saltNonce)'
])

const deployModuleSelector = toFunctionSelector(deployModuleAbi[0])

const ModuleProxyFactoryModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall): IrCall => {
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
