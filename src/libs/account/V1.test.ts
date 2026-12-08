import { describe, expect, test } from '@jest/globals'

import { Account, AccountOnchainState } from '../../interfaces/account'
import { Network } from '../../interfaces/network'
import { BaseAccount } from './BaseAccount'
import { USER_OP_SIGNING_NOT_SUPPORTED_MESSAGE } from './consts'
import { UserOpSigningDataParams } from './types'
import { V1 } from './V1'

const accountAddr = '0x2222222222222222222222222222222222222222'

const account = {
  addr: accountAddr,
  associatedKeys: ['0x1111111111111111111111111111111111111111'],
  initialPrivileges: [],
  creation: null,
  preferences: { label: 'Account', pfp: accountAddr }
} as Account

const network = { chainId: 1n } as Network

const accountState = { isEOA: false, isV2: false, isDeployed: true } as AccountOnchainState

describe('V1 getUserOpSigningData', () => {
  test('refuses to sign a userOp, as its fee is always paid by another wallet', () => {
    const v1: BaseAccount = new V1(account, network, accountState, true)

    expect(() => v1.getUserOpSigningData({} as UserOpSigningDataParams)).toThrow(
      USER_OP_SIGNING_NOT_SUPPORTED_MESSAGE
    )
  })
})
