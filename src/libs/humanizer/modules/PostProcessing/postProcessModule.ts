import { ZeroAddress } from 'ethers'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, HumanizerVisualization, IrCall } from '../../interfaces'

const withNativeTokenAddress = (part: HumanizerVisualization): HumanizerVisualization =>
  part.type === 'token' && part.address.toLowerCase() === '0x'.padEnd(42, 'e')
    ? { ...part, address: ZeroAddress }
    : part

export const postProcessing: HumanizerCallModule = (_: AccountOp, call: IrCall) => {
  if (!call.fullVisualization) return call

  return {
    ...call,
    fullVisualization: {
      ...call.fullVisualization,
      intent: call.fullVisualization.intent.map(withNativeTokenAddress)
    }
  }
}
