import { encodeFunctionData, parseAbi } from 'viem'

import AllowanceModule from '.'
import humanizerInfo from '../../../../consts/humanizer/humanizerInfo.json'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerMeta, IrCall } from '../../interfaces'
import { compareHumanizerVisualizations } from '../../testHelpers'
import { getAction, getAddressVisualization } from '../../utils'

const ALLOWANCE_MODULE = '0xAA46724893dedD72658219405185Fb0Fc91e091C'
const delegate = '0xa04D21b7ae298D8e4a61A507DE2b7CeafD90Ba01'
const addDelegateData = encodeFunctionData({
  abi: parseAbi(['function addDelegate(address delegate)']),
  args: [delegate]
})

const accountOp: AccountOp = {
  accountAddr: '0x6969174FD72466430a46e18234D0b530c9FD5f49',
  chainId: 1n,
  signingKeyAddr: null,
  signingKeyType: null,
  nonce: null,
  calls: [],
  id: 'allowance-id',
  gasLimit: null,
  signature: null,
  gasFeePayment: null
}

describe('Safe allowance module', () => {
  test('describes a call to the allowance module', () => {
    const call: IrCall = { to: ALLOWANCE_MODULE, value: 0n, data: addDelegateData }
    const irCall = AllowanceModule(accountOp, call, humanizerInfo as HumanizerMeta)
    compareHumanizerVisualizations(
      [irCall],
      [[getAction('Add delegate'), getAddressVisualization(delegate)]]
    )
  })

  test('does not describe the same call when it goes to another contract', () => {
    const call: IrCall = {
      to: '0x1234567890123456789012345678901234567890',
      value: 0n,
      data: addDelegateData
    }
    const irCall = AllowanceModule(accountOp, call, humanizerInfo as HumanizerMeta)
    expect(irCall.fullVisualization).toBeUndefined()
  })
})
