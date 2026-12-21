import { describe, expect, test } from '@jest/globals'

import { AccountOnchainState } from '../interfaces/account'
import { Key } from '../interfaces/keystore'
import { getNewSafeCreation } from '../libs/safe/safe'
import { canPayFeeForOtherAccounts, getSigningKeyAddrs } from './accounts'

const ACCOUNT_ADDR = '0x1111111111111111111111111111111111111111'
const OTHER_ADDR = '0x2222222222222222222222222222222222222222'

const keyOf = (type: Key['type'], addr = ACCOUNT_ADDR) => ({ addr, type }) as Key

describe('canPayFeeForOtherAccounts', () => {
  test('an account with a key that signs plain transactions can pay', () => {
    expect(canPayFeeForOtherAccounts([keyOf('internal')], [ACCOUNT_ADDR])).toBe(true)
    expect(canPayFeeForOtherAccounts([keyOf('ledger')], [ACCOUNT_ADDR])).toBe(true)
  })

  test('a view-only account cannot pay', () => {
    expect(canPayFeeForOtherAccounts([], [ACCOUNT_ADDR])).toBe(false)
    expect(canPayFeeForOtherAccounts([keyOf('internal', OTHER_ADDR)], [ACCOUNT_ADDR])).toBe(false)
  })

  test('a PQ1 account cannot pay: it sends only its own transactions', () => {
    expect(canPayFeeForOtherAccounts([keyOf('pq1')], [ACCOUNT_ADDR])).toBe(false)
  })
})

describe('getSigningKeyAddrs', () => {
  const OWNER_A = '0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa'
  const OWNER_B = '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB'
  const OWNER_C = '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC'
  const safe = {
    associatedKeys: [OWNER_A, OWNER_C],
    safeCreation: getNewSafeCreation([OWNER_A, OWNER_C], 1)
  }
  const deployedWith = (owners: string[]) =>
    ({ isDeployed: true, associatedKeys: owners }) as AccountOnchainState
  const notDeployed = { isDeployed: false, associatedKeys: [] } as unknown as AccountOnchainState

  test('a Safe signs with the owners it has on each network, not the ones it was created with', () => {
    expect(getSigningKeyAddrs(safe, { '1': deployedWith([OWNER_B, OWNER_C]) })).toEqual([
      OWNER_B,
      OWNER_C
    ])
  })

  test('a Safe signs with the owners of every network, each one once', () => {
    expect(
      getSigningKeyAddrs(safe, {
        '1': deployedWith([OWNER_B, OWNER_C]),
        '10': deployedWith([OWNER_A, OWNER_C])
      })
    ).toEqual([OWNER_B, OWNER_C, OWNER_A])
  })

  test('the owners a Safe was created with sign where it is not active yet', () => {
    expect(getSigningKeyAddrs(safe, { '1': deployedWith([OWNER_B]), '10': notDeployed })).toEqual([
      OWNER_B,
      OWNER_A,
      OWNER_C
    ])
  })

  test('the owners a Safe was created with stand in until its owners are read', () => {
    expect(getSigningKeyAddrs(safe, undefined)).toEqual(safe.associatedKeys)
    expect(getSigningKeyAddrs(safe, {})).toEqual(safe.associatedKeys)
  })

  test('other accounts sign with the keys their states give, e.g. an Ambire v1 account', () => {
    const v1Account = { associatedKeys: [OWNER_A, OWNER_B] }

    // Its keys are added and removed on each network on its own
    expect(
      getSigningKeyAddrs(v1Account, {
        '1': deployedWith([OWNER_A]),
        '137': deployedWith([OWNER_A, OWNER_B])
      })
    ).toEqual([OWNER_A, OWNER_B])
    // A key removed on every network no longer signs
    expect(getSigningKeyAddrs(v1Account, { '1': deployedWith([OWNER_A]) })).toEqual([OWNER_A])
  })

  test('other accounts sign with the keys their states give where they are not deployed', () => {
    const account = { associatedKeys: [OWNER_A] }
    const notDeployedWith = (keys: string[]) =>
      ({ isDeployed: false, associatedKeys: keys }) as AccountOnchainState

    expect(getSigningKeyAddrs(account, { '1': notDeployedWith([OWNER_B]) })).toEqual([OWNER_B])
  })

  test('the saved keys of other accounts stand in until their states are read', () => {
    const account = { associatedKeys: [OWNER_A] }

    expect(getSigningKeyAddrs(account, undefined)).toEqual([OWNER_A])
    expect(getSigningKeyAddrs(account, null)).toEqual([OWNER_A])
    expect(getSigningKeyAddrs(account, {})).toEqual([OWNER_A])
  })
})
