import { describe, expect, test } from '@jest/globals'

import { Account, AccountOnchainState } from '../../interfaces/account'
import { Network } from '../../interfaces/network'
import { EOA } from './EOA'
import { EOA7702 } from './EOA7702'
import { getBaseAccount } from './getBaseAccount'
import { V2 } from './V2'

const accountAddr = '0x1111111111111111111111111111111111111111'

const account = {
  addr: accountAddr,
  associatedKeys: [accountAddr],
  initialPrivileges: [],
  creation: null,
  preferences: { label: 'Account', pfp: accountAddr }
} as Account

const network = {
  chainId: 1n,
  has7702: true
} as Network

const accountState = {
  isEOA: true,
  isSmarterEoa: false,
  importedAccountKeys: [
    {
      addr: accountAddr,
      type: 'internal',
      label: 'Account key',
      dedicatedToOneSA: false,
      isExternallyStored: false,
      meta: { createdAt: null }
    }
  ]
} as AccountOnchainState

const ledgerAccountState = {
  ...accountState,
  importedAccountKeys: [{ ...accountState.importedAccountKeys[0]!, type: 'ledger' }]
} as AccountOnchainState

describe('getBaseAccount', () => {
  test('returns an EOA7702 when the account is eligible and ERC-7702 is enabled', () => {
    expect(getBaseAccount(account, accountState, network, true, true)).toBeInstanceOf(EOA7702)
  })

  test('keeps ERC-7702 enabled when the setting has not been provided yet', () => {
    expect(getBaseAccount(account, accountState, network, true, true)).toBeInstanceOf(EOA7702)
  })

  test('returns an EOA when the account is eligible but ERC-7702 is disabled', () => {
    expect(getBaseAccount(account, accountState, network, true, false)).toBeInstanceOf(EOA)
  })

  test('returns an EOA for an existing onchain delegation when ERC-7702 is disabled', () => {
    const delegatedAccountState = { ...accountState, isSmarterEoa: true }

    expect(getBaseAccount(account, delegatedAccountState, network, true, false)).toBeInstanceOf(EOA)
  })

  test('does not upgrade a Ledger-only account on its own', () => {
    expect(getBaseAccount(account, ledgerAccountState, network, true, true)).toBeInstanceOf(EOA)
  })

  test('keeps an already upgraded Ledger-only account smart', () => {
    const delegatedLedgerAccountState = { ...ledgerAccountState, isSmarterEoa: true }

    expect(
      getBaseAccount(account, delegatedLedgerAccountState, network, true, true)
    ).toBeInstanceOf(EOA7702)
  })

  test('upgrades a Ledger account on its own when another key type can sign it', () => {
    const mixedKeysAccountState = {
      ...accountState,
      importedAccountKeys: [
        ...accountState.importedAccountKeys,
        ...ledgerAccountState.importedAccountKeys
      ]
    } as AccountOnchainState

    expect(getBaseAccount(account, mixedKeysAccountState, network, true, true)).toBeInstanceOf(
      EOA7702
    )
  })

  test('returns an EOA when the network does not support ERC-7702', () => {
    const networkWithout7702 = { ...network, has7702: false }

    expect(getBaseAccount(account, accountState, networkWithout7702, true, true)).toBeInstanceOf(
      EOA
    )
  })
})

describe('getBaseAccount for an Ambire v2 smart account', () => {
  const v2AccountState = {
    isEOA: false,
    isV2: true,
    isDeployed: true,
    isErc4337Enabled: true
  } as AccountOnchainState

  const getV2 = (erc4337Network: Network, isErc4337Enabled: boolean) => {
    const baseAccount = getBaseAccount(
      account,
      v2AccountState,
      erc4337Network,
      isErc4337Enabled,
      true
    )
    expect(baseAccount).toBeInstanceOf(V2)
    return baseAccount
  }

  const networkWithBundler = {
    ...network,
    erc4337: { enabled: true, hasPaymaster: true, hasBundlerSupport: true }
  } as Network
  const networkWithoutBundler = {
    ...network,
    erc4337: { enabled: false, hasPaymaster: false, hasBundlerSupport: false }
  } as Network

  test('pays the fee by itself where a bundler is available', () => {
    expect(getV2(networkWithBundler, true).canBroadcastByItself()).toBe(true)
  })

  test('pays the fee by itself with the default bundler when the network lists none', () => {
    const networkWithoutBundlerList = {
      ...network,
      erc4337: { ...networkWithBundler.erc4337, bundlers: [] }
    } as Network

    expect(getV2(networkWithoutBundlerList, true).canBroadcastByItself()).toBe(true)
  })

  test('pays the fee by itself through a bundler URL the user set, where our bundlers do not support the network', () => {
    const networkWithCustomBundler = {
      ...networkWithoutBundler,
      customBundlerUrl: 'https://bundler.example.com'
    } as Network

    expect(getV2(networkWithCustomBundler, true).canBroadcastByItself()).toBe(true)
  })

  test('decides by `enabled` on a network saved without the bundler support', () => {
    const savedWithBundler = {
      ...network,
      erc4337: { enabled: true, hasPaymaster: false }
    } as Network
    const savedWithoutBundler = {
      ...network,
      erc4337: { enabled: false, hasPaymaster: false }
    } as Network

    expect(getV2(savedWithBundler, true).canBroadcastByItself()).toBe(true)
    expect(getV2(savedWithoutBundler, true).canBroadcastByItself()).toBe(false)
  })

  test('needs another account to pay the fee on a network without a bundler', () => {
    expect(getV2(networkWithoutBundler, true).canBroadcastByItself()).toBe(false)
  })

  test('needs another account to pay the fee when ERC-4337 is turned off', () => {
    const networkWithCustomBundler = {
      ...networkWithBundler,
      customBundlerUrl: 'https://bundler.example.com'
    } as Network

    expect(getV2(networkWithBundler, false).canBroadcastByItself()).toBe(false)
    expect(getV2(networkWithCustomBundler, false).canBroadcastByItself()).toBe(false)
  })
})
