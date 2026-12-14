import { describe, expect, test } from '@jest/globals'

import { BIP44_STANDARD_DERIVATION_TEMPLATE } from '../../consts/derivation'
import { Account, AccountOnchainState } from '../../interfaces/account'
import { HdExternalKey, InternalKey, Pq1ExternalKey, StoredKey } from '../../interfaces/keystore'
import { getAccountRemovalKeys, getKeySeedId } from './keys'

const addr = '0x0000000000000000000000000000000000000001'

const internalKey = (meta: InternalKey['meta']): StoredKey => ({
  addr,
  type: 'internal',
  label: 'Key 1',
  dedicatedToOneSA: false,
  meta,
  privKey: 'encrypted'
})

const ledgerKey: HdExternalKey = {
  addr,
  type: 'ledger',
  label: 'Ledger Key 1',
  dedicatedToOneSA: false,
  meta: {
    deviceId: '',
    deviceModel: 'nanoX',
    hdPathTemplate: BIP44_STANDARD_DERIVATION_TEMPLATE,
    index: 0,
    createdAt: null
  }
}

const pq1Key: Pq1ExternalKey = {
  addr,
  type: 'pq1',
  label: 'PQ1 Key 1',
  dedicatedToOneSA: false,
  meta: { deviceId: 'c972799008cf', deviceModel: 'pq1', index: 3, createdAt: null }
}

describe('getKeySeedId', () => {
  test('returns the seed an internal key was derived from', () => {
    expect(getKeySeedId(internalKey({ createdAt: null, fromSeedId: 'seed-1' }))).toBe('seed-1')
  })

  test('returns nothing for an internal key imported on its own (a private key)', () => {
    expect(getKeySeedId(internalKey({ createdAt: null }))).toBeUndefined()
  })

  test('returns nothing for hardware wallet keys, which never come from a saved seed', () => {
    expect(getKeySeedId({ ...ledgerKey, isExternallyStored: true })).toBeUndefined()
    expect(getKeySeedId({ ...pq1Key, isExternallyStored: true })).toBeUndefined()
  })

  test('ignores a fromSeedId smuggled into a hardware wallet key', () => {
    const ledgerKeyClaimingASeed: HdExternalKey = {
      ...ledgerKey,
      meta: { ...ledgerKey.meta, fromSeedId: 'seed-1' }
    }

    // Otherwise the key would count towards the seed's accounts and its backup status
    expect(getKeySeedId({ ...ledgerKeyClaimingASeed, privKey: null })).toBeUndefined()
  })
})

describe('getAccountRemovalKeys', () => {
  const keyAddr = '0xAbCdEf0000000000000000000000000000000001'
  const notImportedKeyAddr = '0x0000000000000000000000000000000000000009'

  const getAccount = (accountAddr: string, associatedKeys: string[]): Account => ({
    addr: accountAddr,
    associatedKeys,
    initialPrivileges: [],
    creation: null,
    preferences: { label: accountAddr, pfp: accountAddr }
  })
  const smartAccount = getAccount('0x0000000000000000000000000000000000000002', [keyAddr])
  const safe = getAccount('0x0000000000000000000000000000000000000003', [notImportedKeyAddr])
  const otherSafe = getAccount('0x0000000000000000000000000000000000000004', [notImportedKeyAddr])

  test('keeps a key that another account lists only on chain and in another letter case', () => {
    const { keysToRemove, accountsSharingKeys } = getAccountRemovalKeys({
      account: smartAccount,
      accounts: [smartAccount, safe, otherSafe],
      accountStates: {
        [safe.addr]: {
          '1': { associatedKeys: [keyAddr.toLowerCase()] } as unknown as AccountOnchainState
        }
      },
      keys: [{ addr: keyAddr }]
    })

    expect(keysToRemove).toEqual([])
    // otherSafe shares only a key that isn't imported, so it keeps nothing
    expect(accountsSharingKeys.map(({ addr }) => addr)).toEqual([safe.addr])
  })

  test('removes the key once no other account signs with it', () => {
    const { keysToRemove, accountsSharingKeys } = getAccountRemovalKeys({
      account: smartAccount,
      accounts: [smartAccount, safe],
      accountStates: {},
      keys: [{ addr: keyAddr.toLowerCase() }]
    })

    expect(keysToRemove).toEqual([{ addr: keyAddr.toLowerCase() }])
    expect(accountsSharingKeys).toEqual([])
  })
})
