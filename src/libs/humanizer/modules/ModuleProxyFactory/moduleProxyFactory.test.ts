import { encodeFunctionData, parseAbi } from 'viem'

import ModuleProxyFactoryModule from '.'
import humanizerInfo from '../../../../consts/humanizer/humanizerInfo.json'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerMeta, IrCall } from '../../interfaces'
import { compareHumanizerVisualizations } from '../../testHelpers'
import { getAction, getAddressVisualization } from '../../utils'

const MODULE_PROXY_FACTORY = '0x000000000000aDdB49795b0f9bA5BC298cDda236'
const masterCopy = '0x1111111111111111111111111111111111111111'
const deployModuleData = encodeFunctionData({
  abi: parseAbi([
    'function deployModule(address masterCopy, bytes memory initializer, uint256 saltNonce)'
  ]),
  args: [masterCopy, '0x', 1n]
})

const accountOp: AccountOp = {
  accountAddr: '0x6969174FD72466430a46e18234D0b530c9FD5f49',
  chainId: 1n,
  signingKeyAddr: null,
  signingKeyType: null,
  nonce: null,
  calls: [],
  id: 'module-proxy-factory-id',
  gasLimit: null,
  signature: null,
  gasFeePayment: null
}

describe('Zodiac module proxy factory', () => {
  test('describes a call to the module proxy factory', () => {
    const call: IrCall = { to: MODULE_PROXY_FACTORY, value: 0n, data: deployModuleData }
    const irCall = ModuleProxyFactoryModule(accountOp, call, humanizerInfo as HumanizerMeta)
    compareHumanizerVisualizations(
      [irCall],
      [[getAction('Deploy module'), getAddressVisualization(masterCopy)]]
    )
  })

  test('does not describe the same call when it goes to another contract', () => {
    const call: IrCall = {
      to: '0x1234567890123456789012345678901234567890',
      value: 0n,
      data: deployModuleData
    }
    const irCall = ModuleProxyFactoryModule(accountOp, call, humanizerInfo as HumanizerMeta)
    expect(irCall.fullVisualization).toBeUndefined()
  })
})
