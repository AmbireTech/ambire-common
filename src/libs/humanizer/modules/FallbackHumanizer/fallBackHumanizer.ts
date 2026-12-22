import { ZeroAddress } from 'ethers'

import humanizerInfo from '../../../../consts/humanizer/humanizerInfo.json'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, HumanizerMeta, IrCall } from '../../interfaces'
import {
  getAction,
  getAddressVisualization,
  getKnownFunctionName,
  getLabel,
  getStructuredVisualization,
  getToken
} from '../../utils'

export const fallbackHumanizer: HumanizerCallModule = (
  accountOp: AccountOp,
  call: IrCall
): IrCall => {
  const dataKey = !call.data || call.data === '0x' ? 'no-data' : 'has-data'
  const valueKey = call.value ? 'has-value' : 'no-value'
  const toKey = call.to ? 'has-to' : 'no-to'

  switch (`${toKey}:${valueKey}:${dataKey}`) {
    case 'no-to:no-value:no-data':
    case 'no-to:no-value:has-data':
      return {
        ...call,
        fullVisualization: getStructuredVisualization([getAction('Deploy'), getLabel('contract')])
      }
    case 'no-to:has-value:no-data':
    case 'no-to:has-value:has-data':
      return {
        ...call,
        fullVisualization: getStructuredVisualization([
          getAction('Deploy'),
          getLabel('contract'),
          getLabel('and'),
          getAction('Burn', { warning: true }),
          getToken(ZeroAddress, call.value)
        ])
      }
    case 'has-to:no-value:no-data':
      // preserve a visualization already set by an earlier, more specific module (e.g. a
      // Safe{WALLET} "cancel queued transaction" call) instead of unconditionally overwriting
      // it with a generic "Empty call to" label below
      if (call.fullVisualization) return call
      return {
        ...call,
        fullVisualization: getStructuredVisualization([
          getAction('Empty call to'),
          getAddressVisualization(call.to!)
        ])
      }
    case 'has-to:has-value:no-data':
      return {
        ...call,
        fullVisualization: getStructuredVisualization([
          getAction('Send'),
          getToken(ZeroAddress, call.value),
          getLabel('to'),
          getAddressVisualization(call.to!)
        ])
      }
    case 'has-to:no-value:has-data':
    case 'has-to:has-value:has-data':
      const knownFunctionName = getKnownFunctionName(
        humanizerInfo as HumanizerMeta,
        call.data.slice(0, 10)
      )
      const capitalizedFunctionName = knownFunctionName
        ? `${knownFunctionName.charAt(0).toUpperCase()}${knownFunctionName.slice(1)}`
        : undefined
      let fullVisualization =
        call.fullVisualization ||
        getStructuredVisualization(
          capitalizedFunctionName
            ? [
                getAction(capitalizedFunctionName),
                getLabel('on'),
                getAddressVisualization(call.to!)
              ]
            : [getAction('Interacting'), getLabel('with'), getAddressVisualization(call.to!)]
        )
      // A module that writes one of these action names shows the sent amount itself. A name that
      // the fallback takes from the function signature shows no amount, so it gets the sent amount
      const moduleShowsCallValue =
        !!call.fullVisualization &&
        ['Swap', 'Bridge', 'Swap/Bridge', 'Supply', 'Deposit', 'Supply to vault', 'Wrap'].includes(
          call.fullVisualization.intent[0]?.content || ''
        )
      if (call.value && !call.showsCallValue && !moduleShowsCallValue) {
        fullVisualization = {
          ...fullVisualization,
          intent: [
            getAction('Send'),
            getToken(ZeroAddress, call.value),
            getLabel('and'),
            ...fullVisualization.intent
          ]
        }
      }
      return {
        ...call,
        isFallback: !call.fullVisualization,
        fullVisualization
      }
    default:
      return { ...call, fullVisualization: getStructuredVisualization([getAction('Empty call')]) }
  }
}
