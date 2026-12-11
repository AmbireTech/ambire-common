import { encodeFunctionData, parseAbi } from 'viem'

import AllowanceModule from '.'
import humanizerInfo from '../../../../consts/humanizer/humanizerInfo.json'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerMeta, IrCall } from '../../interfaces'
import { compareHumanizerVisualizations } from '../../testHelpers'
import {
  getAction,
  getAddressVisualization,
  getLabel,
  getToken,
  RECIPIENT_LABEL
} from '../../utils'

const ALLOWANCE_MODULE = '0xAA46724893dedD72658219405185Fb0Fc91e091C'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const safe = '0x000000000000000000000000000000000000dEaD'
const delegate = '0xa04D21b7ae298D8e4a61A507DE2b7CeafD90Ba01'
const otherAddress = '0x1234567890123456789012345678901234567890'
const account = '0x6969174FD72466430a46e18234D0b530c9FD5f49'

const accountOp: AccountOp = {
  accountAddr: account,
  chainId: 1n,
  signingKeyAddr: null,
  signingKeyType: null,
  nonce: null,
  calls: [],
  id: 'allowance-transfer-id',
  gasLimit: null,
  signature: null,
  gasFeePayment: null
}

const addDelegateData = encodeFunctionData({
  abi: parseAbi(['function addDelegate(address delegate)']),
  args: [delegate]
})

const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F'

const getTransferCall = (
  to: `0x${string}`,
  paymentToken: `0x${string}` = USDC,
  payment = 0n
): IrCall => ({
  to: ALLOWANCE_MODULE,
  value: 0n,
  data: encodeFunctionData({
    abi: parseAbi([
      'function executeAllowanceTransfer(address safe, address token, address to, uint96 amount, address paymentToken, uint96 payment, address delegate, bytes memory signature)'
    ]),
    args: [safe, USDC, to, 1000000n, paymentToken, payment, delegate, '0x']
  })
})

const getExpectedVisualization = (to: string) => [
  getAction('Execute allowance for'),
  getAddressVisualization(delegate),
  getLabel('for'),
  getToken(USDC, 1000000n),
  getLabel('from'),
  getAddressVisualization(safe),
  getLabel(RECIPIENT_LABEL),
  getAddressVisualization(to)
]

describe('Safe allowance module: executeAllowanceTransfer', () => {
  test('shows who receives the tokens', () => {
    const irCall = AllowanceModule(
      accountOp,
      getTransferCall(otherAddress),
      humanizerInfo as HumanizerMeta
    )
    compareHumanizerVisualizations([irCall], [getExpectedVisualization(otherAddress)])
  })

  test('shows the receiver also when it is the account, because the tokens come from the Safe', () => {
    const irCall = AllowanceModule(
      accountOp,
      getTransferCall(account),
      humanizerInfo as HumanizerMeta
    )
    compareHumanizerVisualizations([irCall], [getExpectedVisualization(account)])
  })

  test('shows the fee and that the wallet that submits the transaction gets it', () => {
    const irCall = AllowanceModule(
      accountOp,
      getTransferCall(otherAddress, DAI, 50000000000000000n),
      humanizerInfo as HumanizerMeta
    )
    compareHumanizerVisualizations(
      [irCall],
      [
        [
          ...getExpectedVisualization(otherAddress),
          getLabel('and pay a fee of'),
          getToken(DAI, 50000000000000000n),
          getLabel('to the wallet that submits this transaction')
        ]
      ]
    )
  })

  test('does not show a fee when it is 0, whatever the fee token', () => {
    const irCall = AllowanceModule(
      accountOp,
      getTransferCall(otherAddress, DAI, 0n),
      humanizerInfo as HumanizerMeta
    )
    compareHumanizerVisualizations([irCall], [getExpectedVisualization(otherAddress)])
  })
})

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
