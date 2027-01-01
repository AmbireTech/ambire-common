import { encodeFunctionData, parseAbi, zeroAddress, zeroHash } from 'viem'

import { describe, test } from '@jest/globals'

import { ensModule } from '.'
import humanizerInfo from '../../../../consts/humanizer/humanizerInfo.json'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerMeta } from '../../interfaces'
import { compareHumanizerVisualizations } from '../../testHelpers'
import { getAction, getAddressVisualization, getLabel } from '../../utils'

const ENS_CONTROLLER = '0x253553366Da8546fC250F225fe3d25d0C782303b'
const BULK_RENEWAL = '0xa12159e5131b1eEf6B4857EEE3e1954744b5033A'
const OTHER_OWNER = '0x1234567890123456789012345678901234567890'
const DAY = 60n * 60n * 24n
const YEAR = DAY * 365n

const abi = parseAbi([
  'function register(string name,address owner, uint256 duration, bytes32 secret, address resolver, bytes[] data, bool reverseRecord, uint16 ownerControlledFuses)',
  'function renew(string id,uint256 duration)',
  'function renewAll(string[] names, uint256 duration)'
])

const accountOp: AccountOp = {
  id: 'ens-id',
  accountAddr: '0x6969174FD72466430a46e18234D0b530c9FD5f49',
  chainId: 1n,
  signingKeyAddr: null,
  signingKeyType: null,
  nonce: null,
  calls: [],
  gasLimit: null,
  signature: null,
  gasFeePayment: null
}

const humanize = (to: string, data: `0x${string}`) =>
  ensModule(accountOp, { to, value: 0n, data }, humanizerInfo as HumanizerMeta)

const register = (owner: `0x${string}`) =>
  humanize(
    ENS_CONTROLLER,
    encodeFunctionData({
      abi,
      functionName: 'register',
      args: ['ambire', owner, YEAR, zeroHash, zeroAddress, [], false, 0]
    })
  )

describe('ENS', () => {
  test('BUG: shows the registered name with its .eth ending', () => {
    compareHumanizerVisualizations(
      [register(accountOp.accountAddr as `0x${string}`), register(OTHER_OWNER)],
      [
        [
          getAction('Register'),
          getLabel('ambire.eth', true),
          getLabel('for'),
          getLabel('1 year', true)
        ],
        [
          getAction('Register'),
          getLabel('ambire.eth', true),
          getLabel('to'),
          getAddressVisualization(OTHER_OWNER),
          getLabel('for'),
          getLabel('1 year', true)
        ]
      ]
    )
  })

  test('BUG: shows the days of a renewal that is not in whole years', () => {
    const durations: [bigint, string][] = [
      [60n * 60n, 'less than 1 day'],
      [DAY, '1 day'],
      [28n * DAY, '28 days'],
      [YEAR, '1 year'],
      [YEAR + DAY, '1 year and 1 day'],
      [2n * YEAR, '2 years'],
      [2n * YEAR + 180n * DAY, '2 years and 180 days']
    ]

    compareHumanizerVisualizations(
      durations.map(([duration]) =>
        humanize(
          ENS_CONTROLLER,
          encodeFunctionData({ abi, functionName: 'renew', args: ['ambire', duration] })
        )
      ),
      durations.map(([, durationText]) => [
        getAction('Renew'),
        getLabel('ambire.eth'),
        getLabel('for'),
        getLabel(durationText, true)
      ])
    )

    compareHumanizerVisualizations(
      [
        humanize(
          BULK_RENEWAL,
          encodeFunctionData({
            abi,
            functionName: 'renewAll',
            args: [['ambire', 'wallet'], 90n * DAY]
          })
        )
      ],
      [
        [
          getAction('Renew'),
          getLabel('ambire.eth', true),
          getLabel('wallet.eth', true),
          getLabel('for'),
          getLabel('90 days', true)
        ]
      ]
    )
  })
})
