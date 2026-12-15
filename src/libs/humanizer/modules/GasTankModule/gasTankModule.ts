import { AbiCoder, ZeroAddress } from 'ethers'

import { FEE_COLLECTOR } from '../../../../consts/addresses'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, IrCall } from '../../interfaces'
import { getAction, getStructuredVisualization, getToken } from '../../utils'

export const gasTankModule: HumanizerCallModule = (_: AccountOp, call: IrCall) => {
  // @TODO fix those upper/lowercase
  if (call.to && call.to.toLowerCase() === FEE_COLLECTOR.toLowerCase()) {
    if (call.value > 0n) {
      return {
        ...call,
        fullVisualization: getStructuredVisualization([
          getAction('Fuel gas tank with'),
          getToken(ZeroAddress, call.value)
        ])
      }
    }
    try {
      const [text] = new AbiCoder().decode(['string', 'uint256', 'string'], call.data)
      // mostly useful for filtering out call in benzin
      if (text === 'gasTank')
        return {
          ...call,
          fullVisualization: getStructuredVisualization([getAction('Pay fee with gas tank')])
        }
    } catch (e) {
      // do nothing
    }
  }

  const [action, token, label, recipient] = call.fullVisualization?.intent || []
  if (
    action?.content === 'Send' &&
    token?.type === 'token' &&
    label?.content === 'to' &&
    recipient?.type === 'address' &&
    recipient.address!.toLowerCase() === FEE_COLLECTOR.toLowerCase()
  )
    return {
      ...call,
      fullVisualization: getStructuredVisualization([getAction('Fuel gas tank with'), token])
    }
  return call
}
