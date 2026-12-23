import { getBytes, Wallet } from 'ethers'

import { describe, expect, jest, test } from '@jest/globals'

import { suppressConsoleBeforeEach } from '../../../test/helpers/console'
import { LedgerSigner } from '../../../test/keystore'
import { makeMainController } from '../../../test/helpers/mainController'
import { DEFAULT_ACCOUNT_LABEL } from '../../consts/account'
import { BIP44_STANDARD_DERIVATION_TEMPLATE } from '../../consts/derivation'
import { FEATURE_FLAG_NAMES } from '../../consts/featureFlags'
import {
  APP_DATA_SYNC_PAYLOAD_VERSION,
  AppDataSyncExportOptions,
  parseAppDataSyncPayload,
  serializeAppDataSyncPayload
} from '../../libs/appDataSync/appDataSync'
import { KeystoreSigner } from '../../libs/keystoreSigner/keystoreSigner'
import { MainController } from '../main/main'

const EXPORTING_PASS = 'exportingDevicePass'
const IMPORTING_PASS = 'importingDevicePass'

const firstWallet = Wallet.createRandom()
const secondWallet = Wallet.createRandom()

const toAccount = (addr: string, label: string) => ({
  addr,
  associatedKeys: [addr],
  initialPrivileges: [],
  creation: null,
  preferences: { label, pfp: addr }
})

const VIEW_ONLY_ADDR = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const RENAMED_CONTACT_ADDR = '0x64c5f3c58E024170166F85aFE6e291088a2c2968'
const NEW_CONTACT_ADDR = '0x085f8A348f6fBc6F8d8FC3f1e427473436506D65'
const UNTOUCHED_CONTACT_ADDR = '0x8DC9b3e1F5b0Dc9F6b2e0d3D0Ba0A5a32B0E7C4B'
const LEDGER_ADDR = '0x1A2C3802A9eC12725678dAF23DbFD13134e5893A'

const accounts = [
  toAccount(firstWallet.address, 'Account 1'),
  toAccount(secondWallet.address, DEFAULT_ACCOUNT_LABEL),
  toAccount(VIEW_ONLY_ADDR, 'Watched account'),
  toAccount(LEDGER_ADDR, 'Ledger account')
]

/** A device that can sign with private keys and a Ledger, like both apps can */
const SIGNERS_WITH_LEDGER = { internal: KeystoreSigner, ledger: LedgerSigner }

const makeExportingDevice = async () => {
  const { mainCtrl } = await makeMainController(
    async (storageCtrl) => {
      await storageCtrl.set('accounts', accounts)
      await storageCtrl.set('selectedAccount', accounts[0]!.addr)
    },
    { overrides: { keystoreSigners: SIGNERS_WITH_LEDGER } }
  )

  await mainCtrl.keystore.addSecret('password', EXPORTING_PASS, '', true)
  await mainCtrl.keystore.addKeys(
    [firstWallet, secondWallet].map((wallet, i) => ({
      addr: wallet.address,
      label: `Key ${i + 1}`,
      type: 'internal' as const,
      privateKey: wallet.privateKey,
      dedicatedToOneSA: false,
      meta: { createdAt: new Date().getTime() }
    }))
  )
  await mainCtrl.keystore.addKeysExternallyStored([
    {
      addr: LEDGER_ADDR,
      label: 'Ledger Key 1',
      type: 'ledger',
      dedicatedToOneSA: false,
      meta: {
        deviceId: '1',
        deviceModel: 'nanoX',
        hdPathTemplate: BIP44_STANDARD_DERIVATION_TEMPLATE,
        index: 0,
        createdAt: new Date().getTime()
      }
    }
  ])

  return mainCtrl
}

const makeImportingDevice = async ({
  withPassword,
  keystoreSigners = SIGNERS_WITH_LEDGER
}: {
  withPassword: boolean
  keystoreSigners?: Parameters<typeof makeMainController>[1]['overrides']['keystoreSigners']
}) => {
  const { mainCtrl } = await makeMainController(undefined, { overrides: { keystoreSigners } })

  if (withPassword) await mainCtrl.keystore.addSecret('password', IMPORTING_PASS, '', true)

  return mainCtrl
}

const ACCOUNTS_ONLY: AppDataSyncExportOptions = {
  includeSeeds: true,
  includeNetworks: false,
  includeContacts: false
}

const exportPayload = async (
  mainCtrl: MainController,
  addrs: string[],
  options: AppDataSyncExportOptions = ACCOUNTS_ONLY
) => {
  const sendUiMessage = jest.spyOn(mainCtrl.ui.message, 'sendUiMessage')

  await mainCtrl.appDataSync.exportData(addrs, options, 'request-1')

  const response = (sendUiMessage.mock.calls[0]?.[0] || {}) as { ok?: boolean; res?: string }
  sendUiMessage.mockRestore()

  expect(response.ok).toBe(true)

  return response.res as string
}

/** Syncs the payload and adds the synced accounts, as proceeding on the personalize step does */
const syncAndAdd = async (mainCtrl: MainController, payload: string) => {
  await mainCtrl.appDataSync.importData({ payload, password: EXPORTING_PASS })
  await mainCtrl.accountPicker.addPreparedAccounts()
}

describe('AppDataSyncController', () => {
  test('exports only the selected accounts and imports them on the other device', async () => {
    const exportingDevice = await makeExportingDevice()
    const payload = await exportPayload(exportingDevice, [accounts[0]!.addr])

    const importingDevice = await makeImportingDevice({ withPassword: true })
    await syncAndAdd(importingDevice, payload)

    expect(importingDevice.accounts.accounts.map((a) => a.addr)).toEqual([accounts[0]!.addr])
    // Preferences travel along, so the account looks the same on both devices
    expect(importingDevice.accounts.accounts[0]!.preferences.label).toBe('Account 1')
    // The key is re-encrypted with the importing device's main key, so it can sign
    const signer = await importingDevice.keystore.getSigner(accounts[0]!.addr, 'internal')
    expect(signer.key.addr).toBe(accounts[0]!.addr)
  })

  test('adds the accounts, their keys and the contacts only once the user adds them', async () => {
    const exportingDevice = await makeExportingDevice()
    await exportingDevice.addressBook.addContact('Bob', NEW_CONTACT_ADDR)
    const payload = await exportPayload(exportingDevice, [accounts[0]!.addr], {
      includeSeeds: true,
      includeNetworks: false,
      includeContacts: true
    })

    const importingDevice = await makeImportingDevice({ withPassword: true })
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })

    // Prepared for the personalize step, nothing written yet
    expect(importingDevice.accountPicker.readyToAddAccounts.map((a) => a.addr)).toEqual([
      accounts[0]!.addr
    ])
    expect(importingDevice.accounts.accounts).toHaveLength(0)
    expect(importingDevice.keystore.keys).toHaveLength(0)
    expect(await importingDevice.storage.get('contacts', [])).toEqual([])

    await importingDevice.accountPicker.addPreparedAccounts()

    expect(importingDevice.accounts.accounts.map((a) => a.addr)).toEqual([accounts[0]!.addr])
    expect(importingDevice.keystore.keys.map((k) => k.addr)).toEqual([accounts[0]!.addr])
    expect(await importingDevice.storage.get('contacts', [])).toEqual([
      expect.objectContaining({ name: 'Bob', address: NEW_CONTACT_ADDR })
    ])
  })

  test('adds nothing when the user goes back from the personalize step', async () => {
    const exportingDevice = await makeExportingDevice()
    await exportingDevice.addressBook.addContact('Bob', NEW_CONTACT_ADDR)
    const payload = await exportPayload(exportingDevice, [accounts[0]!.addr], {
      includeSeeds: true,
      includeNetworks: false,
      includeContacts: true
    })

    const importingDevice = await makeImportingDevice({ withPassword: true })
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })
    await importingDevice.accountPicker.reset()

    expect(importingDevice.accountPicker.readyToAddAccounts).toHaveLength(0)
    expect(importingDevice.accounts.accounts).toHaveLength(0)
    expect(importingDevice.keystore.keys).toHaveLength(0)
    expect(await importingDevice.storage.get('contacts', [])).toEqual([])
  })

  test('imports accounts scanned before the device password was set (onboarding)', async () => {
    const exportingDevice = await makeExportingDevice()
    const payload = await exportPayload(
      exportingDevice,
      accounts.map((a) => a.addr)
    )

    const importingDevice = await makeImportingDevice({ withPassword: false })
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })

    // Prepared without a main key, as the password is set before the personalize step
    expect(importingDevice.accountPicker.readyToAddAccounts).toHaveLength(accounts.length)
    await importingDevice.keystore.addSecret('password', IMPORTING_PASS, '', true)
    await importingDevice.accountPicker.addPreparedAccounts()

    expect(importingDevice.accounts.accounts).toHaveLength(accounts.length)

    // Every account that has a key on the other device can sign on this one as well
    expect(importingDevice.keystore.keys.map((k) => k.addr)).toEqual([
      firstWallet.address,
      secondWallet.address,
      LEDGER_ADDR
    ])
  })

  test('syncs an account that has no keys at all', async () => {
    const exportingDevice = await makeExportingDevice()
    const payload = await exportPayload(exportingDevice, [VIEW_ONLY_ADDR])

    const importingDevice = await makeImportingDevice({ withPassword: true })
    await syncAndAdd(importingDevice, payload)

    expect(importingDevice.accounts.accounts.map((a) => a.addr)).toEqual([VIEW_ONLY_ADDR])
    // It stays a watched account on this device too
    expect(importingDevice.keystore.keys).toHaveLength(0)
  })

  test('syncs an account controlled by a hardware wallet, without a private key to move', async () => {
    const exportingDevice = await makeExportingDevice()
    const payload = await exportPayload(exportingDevice, [LEDGER_ADDR])

    const importingDevice = await makeImportingDevice({ withPassword: true })
    await syncAndAdd(importingDevice, payload)

    expect(importingDevice.accounts.accounts.map((a) => a.addr)).toEqual([LEDGER_ADDR])
    expect(importingDevice.keystore.keys).toEqual([
      expect.objectContaining({ addr: LEDGER_ADDR, type: 'ledger', isExternallyStored: true })
    ])
  })

  test('keeps a key this device cannot sign with, as unsupported, and syncs it back', async () => {
    const exportingDevice = await makeExportingDevice()
    const payload = await exportPayload(exportingDevice, [LEDGER_ADDR])

    // A device without a Ledger signer, like the mobile app is for GridPlus
    const importingDevice = await makeImportingDevice({
      withPassword: true,
      keystoreSigners: { internal: KeystoreSigner }
    })
    await syncAndAdd(importingDevice, payload)

    expect(importingDevice.keystore.supportedKeyTypes).toEqual(['internal'])
    // The account is view-only here, as nothing on this device can sign for it
    expect(importingDevice.keystore.keys).toHaveLength(0)
    expect(importingDevice.keystore.unsupportedKeys).toEqual([
      expect.objectContaining({ addr: LEDGER_ADDR, type: 'ledger' })
    ])
    await expect(importingDevice.keystore.getSigner(LEDGER_ADDR, 'ledger')).rejects.toThrow(
      'keystore: unsupported signer type'
    )

    // Syncing back to a device that supports it hands the key over again
    const { keys } = await importingDevice.keystore.exportForSync([LEDGER_ADDR])
    expect(keys).toEqual([expect.objectContaining({ addr: LEDGER_ADDR, type: 'ledger' })])
  })

  test('renames an account this device has to its name on the other device', async () => {
    const exportingDevice = await makeExportingDevice()
    const payload = await exportPayload(exportingDevice, [accounts[0]!.addr, accounts[1]!.addr])

    const importingDevice = await makeImportingDevice({ withPassword: true })
    await importingDevice.accounts.addAccounts([
      { ...accounts[0]!, preferences: { ...accounts[0]!.preferences, label: 'Name here' } }
    ])
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })

    // The personalize step shows the synced name already
    expect(
      importingDevice.accountPicker.readyToAddAccounts.map((a) => a.preferences.label)
    ).toEqual(['Account 1', DEFAULT_ACCOUNT_LABEL])

    await importingDevice.accountPicker.addPreparedAccounts()

    expect(importingDevice.accounts.accounts.map((a) => a.preferences.label)).toEqual([
      'Account 1',
      DEFAULT_ACCOUNT_LABEL
    ])
  })

  test('keeps the name the user gives a synced account on the personalize step', async () => {
    const exportingDevice = await makeExportingDevice()
    const payload = await exportPayload(exportingDevice, [accounts[0]!.addr])

    const importingDevice = await makeImportingDevice({ withPassword: true })
    await importingDevice.accounts.addAccounts([
      { ...accounts[0]!, preferences: { ...accounts[0]!.preferences, label: 'Name here' } }
    ])
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })
    await importingDevice.accountPicker.addPreparedAccounts([
      { addr: accounts[0]!.addr, preferences: { ...accounts[0]!.preferences, label: 'Renamed' } }
    ])

    expect(importingDevice.accounts.accounts[0]!.preferences.label).toBe('Renamed')
  })

  test('does not duplicate an account the other device already has', async () => {
    const exportingDevice = await makeExportingDevice()
    const payload = await exportPayload(exportingDevice, [accounts[0]!.addr])

    const importingDevice = await makeImportingDevice({ withPassword: true })
    await syncAndAdd(importingDevice, payload)
    await syncAndAdd(importingDevice, payload)

    expect(importingDevice.accounts.accounts).toHaveLength(1)
    expect(importingDevice.keystore.keys).toHaveLength(1)
  })

  test('merges the settings, networks and contacts the user chose to sync', async () => {
    const exportingDevice = await makeExportingDevice()
    const [ethereum, otherNetwork] = exportingDevice.networks.allNetworks
    await exportingDevice.networks.mergeNetworks([
      { ...ethereum!, rpcUrls: [...ethereum!.rpcUrls, 'https://synced.example'] },
      { ...otherNetwork!, disabled: false }
    ])
    await exportingDevice.featureFlags.setFeatureFlags({
      gasTank: false,
      erc4337: false,
      tokenPrices: false,
      ledgerSigningReports: true
    })
    await exportingDevice.addressBook.addContact('New name', RENAMED_CONTACT_ADDR)
    await exportingDevice.addressBook.addContact('Bob', NEW_CONTACT_ADDR)

    const payload = await exportPayload(exportingDevice, [accounts[0]!.addr], {
      includeSeeds: true,
      appSettings: { themeType: 'dark' },
      includeNetworks: true,
      includeContacts: true
    })

    const importingDevice = await makeImportingDevice({ withPassword: true })
    await importingDevice.networks.mergeNetworks([{ ...otherNetwork!, disabled: true }])
    // The Address Book has no contacts without a selected account
    await importingDevice.accounts.addAccounts([accounts[3]!])
    await importingDevice.selectedAccount.select({ account: importingDevice.accounts.accounts[0]! })
    await importingDevice.addressBook.addContact('Old name', RENAMED_CONTACT_ADDR)
    await importingDevice.addressBook.addContact('Carol', UNTOUCHED_CONTACT_ADDR)

    await syncAndAdd(importingDevice, payload)

    const findNetwork = (chainId: bigint) =>
      importingDevice.networks.allNetworks.find((n) => n.chainId === chainId)
    expect(findNetwork(ethereum!.chainId)?.rpcUrls).toContain('https://synced.example')
    // The exporting device has it enabled, so the synced copy overrides this one
    expect(findNetwork(otherNetwork!.chainId)?.disabled).toBeFalsy()

    expect(importingDevice.featureFlags.flags).toMatchObject({
      gasTank: false,
      erc4337: false,
      tokenPrices: false,
      ledgerSigningReports: true
    })

    const contactNames = Object.fromEntries(
      importingDevice.addressBook.contacts
        .filter((c) => !c.isWalletAccount)
        .map((c) => [c.address, c.name])
    )
    expect(contactNames).toEqual({
      [RENAMED_CONTACT_ADDR]: 'New name',
      [NEW_CONTACT_ADDR]: 'Bob',
      [UNTOUCHED_CONTACT_ADDR]: 'Carol'
    })
  })

  test('syncs the settings, networks and contacts without any accounts', async () => {
    const exportingDevice = await makeExportingDevice()
    await exportingDevice.featureFlags.setFeatureFlags({ ledgerSigningReports: true })
    await exportingDevice.addressBook.addContact('Bob', NEW_CONTACT_ADDR)
    const payload = await exportPayload(exportingDevice, [], {
      includeSeeds: true,
      appSettings: { themeType: 'dark' },
      includeNetworks: true,
      includeContacts: true
    })

    // A device still on the get started screen: no accounts and no password yet
    const importingDevice = await makeImportingDevice({ withPassword: false })
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })

    expect(importingDevice.appDataSync.statuses.importData).toBe('INITIAL')
    expect(importingDevice.appDataSync.emittedErrors).toHaveLength(0)
    expect(importingDevice.accounts.accounts).toHaveLength(0)
    expect(importingDevice.keystore.keys).toHaveLength(0)
    expect(importingDevice.featureFlags.flags.ledgerSigningReports).toBe(true)
    // The Address Book lists nothing without a selected account, so this reads storage
    expect(await importingDevice.storage.get('contacts', [])).toEqual([
      expect.objectContaining({ name: 'Bob', address: NEW_CONTACT_ADDR })
    ])
  })

  test('syncs a hardware wallet account with the password of the other device', async () => {
    const exportingDevice = await makeExportingDevice()
    const payload = await exportPayload(exportingDevice, [LEDGER_ADDR])

    const importingDevice = await makeImportingDevice({ withPassword: true })
    await syncAndAdd(importingDevice, payload)

    expect(importingDevice.accounts.accounts.map((a) => a.addr)).toEqual([LEDGER_ADDR])
    expect(importingDevice.keystore.keys.map((k) => k.addr)).toEqual([LEDGER_ADDR])
  })

  test('syncs only the feature flags the user controls', async () => {
    const exportingDevice = await makeExportingDevice()
    const payload = await exportPayload(exportingDevice, [], {
      includeSeeds: true,
      appSettings: { themeType: 'dark' },
      includeNetworks: false,
      includeContacts: false
    })

    const { settings } = parseAppDataSyncPayload(getBytes(payload))

    expect(Object.keys(settings!.featureFlags).sort()).toEqual([...FEATURE_FLAG_NAMES].sort())
  })

  test('syncs whether the features added later start off', async () => {
    const exportingDevice = await makeExportingDevice()
    await exportingDevice.featureFlags.setNewFeaturesOff(true)
    const payload = await exportPayload(exportingDevice, [], {
      includeSeeds: true,
      appSettings: { themeType: 'dark' },
      includeNetworks: false,
      includeContacts: false
    })

    const importingDevice = await makeImportingDevice({ withPassword: false })
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })

    expect(importingDevice.featureFlags.newFeaturesOff).toBe(true)
    expect(importingDevice.featureFlags.maxPrivacy).toBe(false)
    // The features that are on stay on, only the ones added later start off
    expect(importingDevice.featureFlags.flags).toEqual(exportingDevice.featureFlags.flags)
  })

  test('syncs the name services the user turned off', async () => {
    const exportingDevice = await makeExportingDevice()
    await exportingDevice.domains.setNameServiceEnabled('wns', false)
    const payload = await exportPayload(exportingDevice, [], {
      includeSeeds: true,
      appSettings: { themeType: 'dark' },
      includeNetworks: false,
      includeContacts: false
    })

    const importingDevice = await makeImportingDevice({ withPassword: false })
    await importingDevice.domains.setNameServiceEnabled('gns', false)
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })

    expect(importingDevice.domains.disabledNameServiceIds).toEqual(['wns'])
  })

  test('syncs max privacy with the features turned back on as exceptions', async () => {
    const exportingDevice = await makeExportingDevice()
    await exportingDevice.featureFlags.setMaxPrivacy(true)
    await exportingDevice.featureFlags.setFeatureFlag('safeApi', true)
    const payload = await exportPayload(exportingDevice, [], {
      includeSeeds: true,
      appSettings: { themeType: 'dark' },
      includeNetworks: false,
      includeContacts: false
    })

    const importingDevice = await makeImportingDevice({ withPassword: false })
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })

    expect(importingDevice.featureFlags.maxPrivacy).toBe(true)
    expect(importingDevice.featureFlags.newFeaturesOff).toBe(true)
    expect(importingDevice.featureFlags.flags).toEqual(exportingDevice.featureFlags.flags)
    expect(importingDevice.featureFlags.isFeatureEnabled('safeApi')).toBe(true)
  })

  test('sends the new features off under the name the older versions read', async () => {
    const exportingDevice = await makeExportingDevice()
    await exportingDevice.featureFlags.setMaxPrivacy(true)
    // Leaving max privacy one option at a time keeps the new features off
    await exportingDevice.featureFlags.leaveMaxPrivacy()
    const payload = await exportPayload(exportingDevice, [], {
      includeSeeds: true,
      appSettings: { themeType: 'dark' },
      includeNetworks: false,
      includeContacts: false
    })

    const { settings } = parseAppDataSyncPayload(getBytes(payload))

    // An older version sets its one setting from `maxPrivacy`, so it keeps the new features off
    expect(settings!.maxPrivacy).toBe(true)
    expect(settings!.isMaxPrivacyOn).toBe(false)
  })

  test('takes the new features off without max privacy from a newer version', async () => {
    const exportingDevice = await makeExportingDevice()
    await exportingDevice.featureFlags.setMaxPrivacy(true)
    await exportingDevice.featureFlags.leaveMaxPrivacy()
    const payload = await exportPayload(exportingDevice, [], {
      includeSeeds: true,
      appSettings: { themeType: 'dark' },
      includeNetworks: false,
      includeContacts: false
    })

    const importingDevice = await makeImportingDevice({ withPassword: false })
    await importingDevice.featureFlags.setMaxPrivacy(true)
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })

    expect(importingDevice.featureFlags.maxPrivacy).toBe(false)
    expect(importingDevice.featureFlags.newFeaturesOff).toBe(true)
  })

  test('takes max privacy from an older version, which had the new features in it', async () => {
    const exportingDevice = await makeExportingDevice()
    await exportingDevice.featureFlags.setMaxPrivacy(true)
    const exported = parseAppDataSyncPayload(
      getBytes(
        await exportPayload(exportingDevice, [], {
          includeSeeds: true,
          appSettings: { themeType: 'dark' },
          includeNetworks: false,
          includeContacts: false
        })
      )
    )
    // As if the other device's version had max privacy and the new features as one setting
    delete exported.settings!.isMaxPrivacyOn
    delete exported.settings!.featureFlags.tokenPrices
    const payload = serializeAppDataSyncPayload(exported)

    const importingDevice = await makeImportingDevice({ withPassword: false })
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })

    expect(importingDevice.featureFlags.maxPrivacy).toBe(true)
    expect(importingDevice.featureFlags.newFeaturesOff).toBe(true)
    expect(importingDevice.featureFlags.isFeatureEnabled('tokenPrices')).toBe(false)
  })

  test('with the new features off, turns off the flags the other device does not know', async () => {
    const exportingDevice = await makeExportingDevice()
    await exportingDevice.featureFlags.setNewFeaturesOff(true)
    const exported = parseAppDataSyncPayload(
      getBytes(
        await exportPayload(exportingDevice, [], {
          includeSeeds: true,
          appSettings: { themeType: 'dark' },
          includeNetworks: false,
          includeContacts: false
        })
      )
    )
    // As if the other device's version had no `tokenPrices` flag yet
    delete exported.settings!.featureFlags.tokenPrices
    const payload = serializeAppDataSyncPayload(exported)

    const importingDevice = await makeImportingDevice({ withPassword: false })
    expect(importingDevice.featureFlags.isFeatureEnabled('tokenPrices')).toBe(true)
    await importingDevice.appDataSync.importData({ payload, password: EXPORTING_PASS })

    expect(importingDevice.featureFlags.isFeatureEnabled('tokenPrices')).toBe(false)
    // The flags it does know keep their synced values
    expect(importingDevice.featureFlags.isFeatureEnabled('gasTank')).toBe(
      exportingDevice.featureFlags.isFeatureEnabled('gasTank')
    )
  })

  test('sends no settings, networks or contacts unless the user chose them', async () => {
    const exportingDevice = await makeExportingDevice()
    await exportingDevice.featureFlags.setFeatureFlags({ ledgerSigningReports: true })
    await exportingDevice.addressBook.addContact('Bob', NEW_CONTACT_ADDR)
    const payload = await exportPayload(exportingDevice, [accounts[0]!.addr])

    const importingDevice = await makeImportingDevice({ withPassword: true })
    await syncAndAdd(importingDevice, payload)

    expect(importingDevice.featureFlags.flags.ledgerSigningReports).toBe(false)
    expect(importingDevice.addressBook.contacts.filter((c) => !c.isWalletAccount)).toEqual([])
  })

  describe('Negative cases', () => {
    suppressConsoleBeforeEach()

    test('adds the accounts and reports the contacts alone when saving the contacts fails', async () => {
      const exportingDevice = await makeExportingDevice()
      await exportingDevice.addressBook.addContact('Bob', NEW_CONTACT_ADDR)
      const payload = await exportPayload(exportingDevice, [accounts[0]!.addr], {
        includeSeeds: true,
        includeNetworks: false,
        includeContacts: true
      })

      const importingDevice = await makeImportingDevice({ withPassword: true })
      jest
        .spyOn(importingDevice.addressBook, 'mergeContacts')
        .mockRejectedValueOnce(new Error('storage failure'))
      await syncAndAdd(importingDevice, payload)

      expect(importingDevice.accountPicker.emittedErrors).toHaveLength(0)
      expect(importingDevice.accounts.accounts.map((a) => a.addr)).toEqual([accounts[0]!.addr])
      expect(importingDevice.keystore.keys.map((k) => k.addr)).toEqual([accounts[0]!.addr])
      expect(importingDevice.appDataSync.emittedErrors.at(-1)?.message).toBe(
        'Your accounts were added, but the contacts from your other device could not be saved. Please sync again to add them.'
      )
    })

    test('adds no accounts when the password of the other device is wrong', async () => {
      const exportingDevice = await makeExportingDevice()
      const payload = await exportPayload(exportingDevice, [accounts[0]!.addr])

      const importingDevice = await makeImportingDevice({ withPassword: true })
      await importingDevice.appDataSync.importData({ payload, password: 'wrongPass' })

      expect(importingDevice.appDataSync.emittedErrors.at(-1)?.message).toBe(
        'Incorrect password. Please try again.'
      )
      expect(importingDevice.accountPicker.readyToAddAccounts).toHaveLength(0)
      expect(importingDevice.accounts.accounts).toHaveLength(0)
      expect(importingDevice.keystore.keys).toHaveLength(0)
    })

    test('syncs no settings, networks or contacts when the password of the other device is wrong', async () => {
      const exportingDevice = await makeExportingDevice()
      await exportingDevice.featureFlags.setFeatureFlags({ ledgerSigningReports: true })
      await exportingDevice.addressBook.addContact('Bob', NEW_CONTACT_ADDR)
      const payload = await exportPayload(exportingDevice, [], {
        includeSeeds: true,
        appSettings: { themeType: 'dark' },
        includeNetworks: true,
        includeContacts: true
      })

      const importingDevice = await makeImportingDevice({ withPassword: false })
      const networksBefore = importingDevice.networks.allNetworks
      await importingDevice.appDataSync.importData({ payload, password: 'wrongPass' })

      expect(importingDevice.appDataSync.emittedErrors.at(-1)?.message).toBe(
        'Incorrect password. Please try again.'
      )
      expect(importingDevice.featureFlags.flags.ledgerSigningReports).toBe(false)
      expect(importingDevice.networks.allNetworks).toEqual(networksBefore)
      expect(await importingDevice.storage.get('contacts', [])).toEqual([])
    })

    test('adds no accounts when the scanned data is not a sync payload', async () => {
      const importingDevice = await makeImportingDevice({ withPassword: true })

      await importingDevice.appDataSync.importData({
        payload: '0x010203',
        password: IMPORTING_PASS
      })

      expect(importingDevice.appDataSync.emittedErrors.at(-1)?.message).toContain(
        'do not contain Ambire accounts'
      )
      expect(importingDevice.accounts.accounts).toHaveLength(0)
    })

    test('asks the user to update when the QR codes come from a newer app', async () => {
      const importingDevice = await makeImportingDevice({ withPassword: true })

      await importingDevice.appDataSync.importData({
        payload: serializeAppDataSyncPayload({ v: APP_DATA_SYNC_PAYLOAD_VERSION + 1 } as any),
        password: IMPORTING_PASS
      })

      expect(importingDevice.appDataSync.emittedErrors.at(-1)?.message).toContain(
        'newer version of Ambire'
      )
      expect(importingDevice.accounts.accounts).toHaveLength(0)
    })

    test('exports nothing when nothing is selected', async () => {
      const exportingDevice = await makeExportingDevice()
      const sendUiMessage = jest.spyOn(exportingDevice.ui.message, 'sendUiMessage')

      await exportingDevice.appDataSync.exportData([], ACCOUNTS_ONLY, 'request-1')

      expect(exportingDevice.appDataSync.emittedErrors.at(-1)?.message).toBe(
        'Select what you want to sync.'
      )
      expect(sendUiMessage).toHaveBeenCalledWith({
        requestId: 'request-1',
        ok: false,
        error: 'Select what you want to sync.'
      })
    })
  })
})
