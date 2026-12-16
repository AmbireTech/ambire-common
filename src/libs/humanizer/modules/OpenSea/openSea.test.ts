import { encodeFunctionData, parseAbi, zeroHash } from 'viem'

import { openSeaModule } from '.'
import humanizerInfo from '../../../../consts/humanizer/humanizerInfo.json'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerMeta, IrCall } from '../../interfaces'
import { compareHumanizerVisualizations } from '../../testHelpers'
import { getAction, getDeadline, getLabel, getToken } from '../../utils'

const SEAPORT_1_6 = '0x0000000000000068F116a894984e2DB1123eB395'
const nftCollection = '0x1111111111111111111111111111111111111111'
const endTime = 1900000000n
const fulfillBasicOrderData = encodeFunctionData({
  abi: parseAbi([
    'function fulfillBasicOrder((address considerationToken, uint256 considerationIdentifier, uint256 considerationAmount, address offerer, address zone, address offerToken, uint256 offerIdentifier, uint256 offerAmount, uint8 basicOrderType, uint256 startTime, uint256 endTime, bytes32 zoneHash, uint256 salt, bytes32 offererConduitKey, bytes32 fulfillerConduitKey, uint256 totalOriginalAdditionalRecipients, (uint256 amount, address recipient)[] additionalRecipients, bytes signature) args) payable returns (bool fulfilled)'
  ]),
  args: [
    {
      considerationToken: '0x0000000000000000000000000000000000000000',
      considerationIdentifier: 0n,
      considerationAmount: 1000000000000000000n,
      offerer: '0x2222222222222222222222222222222222222222',
      zone: '0x0000000000000000000000000000000000000000',
      offerToken: nftCollection,
      offerIdentifier: 7n,
      offerAmount: 1n,
      basicOrderType: 0,
      startTime: 0n,
      endTime,
      zoneHash: zeroHash,
      salt: 0n,
      offererConduitKey: zeroHash,
      fulfillerConduitKey: zeroHash,
      totalOriginalAdditionalRecipients: 0n,
      additionalRecipients: [],
      signature: '0x'
    }
  ]
})

const accountOp: AccountOp = {
  accountAddr: '0x6969174FD72466430a46e18234D0b530c9FD5f49',
  chainId: 1n,
  signingKeyAddr: null,
  signingKeyType: null,
  nonce: null,
  calls: [],
  id: 'opensea-id',
  gasLimit: null,
  signature: null,
  gasFeePayment: null
}

describe('OpenSea', () => {
  test('describes an order filled on Seaport', () => {
    const call: IrCall = {
      to: SEAPORT_1_6,
      value: 1000000000000000000n,
      data: fulfillBasicOrderData
    }
    const irCall = openSeaModule(accountOp, call, humanizerInfo as HumanizerMeta)
    compareHumanizerVisualizations(
      [irCall],
      [
        [
          getAction('Buy'),
          getToken(nftCollection, 7n),
          getLabel('for'),
          getToken('0x0000000000000000000000000000000000000000', 1000000000000000000n),
          getDeadline(endTime)
        ]
      ]
    )
  })

  test('does not describe the same order when it goes to another contract', () => {
    const call: IrCall = {
      to: '0x1234567890123456789012345678901234567890',
      value: 1000000000000000000n,
      data: fulfillBasicOrderData
    }
    const irCall = openSeaModule(accountOp, call, humanizerInfo as HumanizerMeta)
    expect(irCall.fullVisualization).toBeUndefined()
  })
})
