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

const getTransferCall = (to: `0x${string}`): IrCall => ({
  to: ALLOWANCE_MODULE,
  value: 0n,
  data: encodeFunctionData({
    abi: parseAbi([
      'function executeAllowanceTransfer(address safe, address token, address to, uint96 amount, address paymentToken, uint96 payment, address delegate, bytes memory signature)'
    ]),
    args: [safe, USDC, to, 1000000n, USDC, 0n, delegate, '0x']
  })
})

const getExpectedVisualization = (to: string) => [
  getAction('Execute allowance for'),
  getAddressVisualization(delegate),
  getLabel('for'),
  getToken(USDC, 1000000n),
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
})
