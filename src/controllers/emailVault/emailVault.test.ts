import { expect, jest } from '@jest/globals'

import { relayerUrl } from '../../../test/config'
import { fetchWithAppVersion as fetch, produceMemoryStore } from '../../../test/helpers'
import { suppressConsoleBeforeEach } from '../../../test/helpers/console'
import { makeFeatureFlagsWithSavedFlags } from '../../../test/helpers/featureFlags'
import { mockUiManager } from '../../../test/helpers/ui'
import { InternalSigner } from '../../../test/keystore'
import { CustomResponse, Fetch } from '../../interfaces/fetch'
import { IKeystoreController } from '../../interfaces/keystore'
import { IStorageController, Storage } from '../../interfaces/storage'
import { EmailVault } from '../../libs/emailVault/emailVault'
import { requestMagicLink } from '../../libs/magicLink/magicLink'
import { KeystoreController } from '../keystore/keystore'
import { StorageController } from '../storage/storage'
import { UiController } from '../ui/ui'
import { EmailVaultController, EmailVaultState } from './emailVault'

const keystoreSigners = { internal: InternalSigner }

const getRandomEmail = () => {
  return `unufri+${Math.random().toString().slice(2)}@ambire.com`
}
let storage: Storage
let storageCtrl: IStorageController
let keystore: IKeystoreController
let email: string
const testingOptions = { autoConfirmMagicLink: true }

const { uiManager } = mockUiManager()
const uiCtrl = new UiController({ uiManager })

// Most tests here expect emitted errors, and each one logs the controller's whole error history
suppressConsoleBeforeEach()

describe.skip('happy cases', () => {
  beforeEach(() => {
    email = getRandomEmail()
    storage = produceMemoryStore()
    storageCtrl = new StorageController(storage)
    keystore = new KeystoreController('default', storageCtrl, keystoreSigners, uiCtrl)
  })
  test('login first time', async () => {
    const ev = new EmailVaultController(storageCtrl, fetch, relayerUrl, keystore, testingOptions)
    await ev.getEmailVaultInfo(email)

    expect(ev.emailVaultStates.email[email]).toMatchObject({
      email,
      recoveryKey: expect.stringContaining('0x'),
      availableSecrets: expect.anything(),
      availableAccounts: {},
      operations: []
    })
  })
  test('login into existing', async () => {
    const evLib = new EmailVault(fetch, relayerUrl)
    const ev = new EmailVaultController(storageCtrl, fetch, relayerUrl, keystore, testingOptions)
    const keys = await requestMagicLink(email, relayerUrl, fetch)
    await fetch(`${relayerUrl}/email-vault/confirm-key/${email}/${keys.key}/${keys.secret}`)
    // createing
    await evLib.getEmailVaultInfo(email, keys.key)
    // not logged in
    expect(ev.emailVaultStates.email[email]).toBeUndefined()
    await ev.getEmailVaultInfo(email)
    // after successfuly logged in
    expect(ev.emailVaultStates.email[email]).toMatchObject({
      email,
      recoveryKey: expect.stringContaining('0x'),
      availableSecrets: expect.anything(),
      availableAccounts: {},
      operations: []
    })
  })
  test('upload keystore secret', async () => {
    const ev = new EmailVaultController(storageCtrl, fetch, relayerUrl, keystore, testingOptions)
    await ev.getEmailVaultInfo(email)
    expect(Object.keys(ev.emailVaultStates.email[email]!.availableSecrets).length).toBe(1)
    await ev.uploadKeyStoreSecret(email)
    const newSecrets = ev.emailVaultStates.email[email]!.availableSecrets
    expect(Object.keys(newSecrets).length).toBe(2)
    const key = Object.keys(newSecrets).find((k) => newSecrets[k]?.type === 'keyStore')
    expect(key).toBeTruthy()
    expect(newSecrets[key!]).toMatchObject({ key, type: 'keyStore' })
  })
  test('recoverKeyStore', async () => {
    const ev = new EmailVaultController(storageCtrl, fetch, relayerUrl, keystore, testingOptions)
    await ev.getEmailVaultInfo(email)
    expect(Object.keys(ev.emailVaultStates.email[email]!.availableSecrets).length).toBe(1)
    await ev.uploadKeyStoreSecret(email)
    expect(Object.keys(ev.emailVaultStates.email[email]!.availableSecrets).length).toBe(2)

    expect(keystore.isUnlocked).toBeFalsy()
    await ev.recoverKeyStore(email, 'new_password')
    await keystore.unlockWithSecret('password', 'new_password')

    expect(keystore.isUnlocked).toBeTruthy()
  })

  // @NOTE this test is supposed to fail because we have a new route for pulling the fulfilled operations
  // once the staging-relayer is updated we can continue with this.
  // (updating the staging would break the old version of the controller, we have to migrate both common and relayer at the same time)
  test('full keystore sync', async () => {
    const storage2 = produceMemoryStore()
    const storageCtrl2 = new StorageController(storage2)
    const keystore2 = new KeystoreController('default', storageCtrl2, keystoreSigners, uiCtrl)

    const keys = [
      {
        address: '0xDba1BA86e823FB82ee6181af6c32811000Ea7139',
        privateKey: '37f5be94ab09ab022f088f02049e3accfe5e451b9a16f0f51da9586244cd5e76'
      },
      {
        address: '0x4076170D9fc785a31452cC5b544B43b3bf5f97E2',
        privateKey: '75331017632eba0405f640655109a5233ac11714577ce95badab22fb63ce6d83'
      }
    ]
    // ev 1
    const ev = new EmailVaultController(storageCtrl2, fetch, relayerUrl, keystore, testingOptions)
    await ev.getEmailVaultInfo(email)
    // used to add keystore uid
    await keystore.addSecret('smth', 'secret', '', false)
    await keystore.unlockWithSecret('smth', 'secret')
    await keystore.addKeys([
      {
        addr: keys[0]!.address,
        type: 'internal',
        label: 'Key 1',
        privateKey: keys[0]!.privateKey,
        dedicatedToOneSA: false,
        meta: {
          createdAt: new Date().getTime()
        }
      }
    ])
    await keystore.addKeys([
      {
        addr: keys[1]!.address,
        type: 'internal',
        label: 'Key 2',
        privateKey: keys[1]!.privateKey,
        dedicatedToOneSA: false,
        meta: {
          createdAt: new Date().getTime()
        }
      }
    ])

    // ev 2
    const ev2 = new EmailVaultController(storageCtrl2, fetch, relayerUrl, keystore2, testingOptions)
    await ev2.getEmailVaultInfo(email)
    await keystore2.addSecret('smth2', 'secret2', '', false)
    await keystore2.unlockWithSecret('smth2', 'secret2')

    // make two sync requests
    await ev2.requestKeysSync(
      email,
      keys.map((k) => k.address)
    )
    expect(ev2.emailVaultStates.email[email]!.operations.length).toBe(2)

    await ev.fulfillSyncRequests(email, 'password')
    expect(ev.emailVaultStates.email[email]!.operations.length).toBe(2)
    await ev2.finalizeSyncKeys(
      email,
      keys.map((k) => k.address),
      'password'
    )
    expect(keystore2.keys.length).toBe(2)
  })

  test('cancel login attempt', async () => {
    const ev = new EmailVaultController(storageCtrl, fetch, relayerUrl, keystore)

    const waitingForConfirmation = new Promise<void>((resolve) => {
      const unsub = ev.onUpdate(() => {
        if (ev.currentState === EmailVaultState.WaitingEmailConfirmation) {
          unsub()
          resolve()
        }
      })
    })
    void ev.handleMagicLinkKey(email, () => {})
    await waitingForConfirmation

    expect(ev.currentState).toBe(EmailVaultState.WaitingEmailConfirmation)
    ev.cancelEmailConfirmation()
    expect(ev.currentState).toBe(EmailVaultState.Ready)
    expect(Object.keys(ev.emailVaultStates.email).length).toBe(0)
  })
  test('remove keyStoreSecret', async () => {
    const ev = new EmailVaultController(storageCtrl, fetch, relayerUrl, keystore, testingOptions)
    await ev.getEmailVaultInfo(email)
    await ev.uploadKeyStoreSecret(email)
    expect(Object.keys(ev.emailVaultStates.email[email]!.availableSecrets).length).toBe(2)

    // hacky way to get the secret so we can make sure the keystore cannot be decoded
    // later with that secret
    const uid = await keystore.getKeyStoreUid()
    const evLib = new EmailVault(fetch, relayerUrl)
    const key = ev.getMagicLinkKeyByEmail(email)?.key || ''
    const recoverySecret = await evLib.retrieveKeyStoreSecret(email, key, uid)

    await ev.removeKeyStoreSecret(email)
    expect(Object.keys(ev.emailVaultStates.email[email]!.availableSecrets).length).toBe(1)
    const remainingSecret = Object.values(ev.emailVaultStates.email[email]!.availableSecrets)[0]
    expect(remainingSecret?.type).toBe('recoveryKey')

    // attempt to unlock keystore with previous secret
    await keystore.unlockWithSecret('EmailVaultRecoverySecret', recoverySecret.value!)
    expect(keystore.isUnlocked).toBeFalsy()

    expect(ev.keystoreRecoveryEmail).toBeFalsy()
    expect(ev.hasKeystoreRecovery).toBeFalsy()
  })
  test('remove non-existing keyStoreSecret', async () => {
    const ev = new EmailVaultController(storageCtrl, fetch, relayerUrl, keystore, testingOptions)
    await ev.getEmailVaultInfo(email)
    await ev.removeKeyStoreSecret(email)
    expect(ev.emittedErrors.length).toBeGreaterThan(0)
  })
})

describe('removeKeyStoreSecret without a confirmed email', () => {
  const vaultEmail = 'unconfirmed@ambire.com'

  const jsonResponse = (status: number, body: object) =>
    ({ status, text: async () => JSON.stringify(body) }) as unknown as CustomResponse

  // The email is never confirmed, so the relayer keeps answering 401 while we poll
  const unconfirmedEmailFetch: Fetch = async (url) => {
    if (String(url).includes('/email-vault/request-key/')) {
      return jsonResponse(200, {
        success: true,
        data: { key: 'magic-link-key', expiry: Date.now() + 60000 }
      })
    }
    return jsonResponse(401, { success: false, message: 'Email not confirmed' })
  }

  const createController = async (fetchFn: Fetch) => {
    const memoryStorage = produceMemoryStore()
    const memoryStorageCtrl = new StorageController(memoryStorage)
    // The device already has email recovery enabled
    await memoryStorage.set('emailVault', {
      email: {
        [vaultEmail]: {
          email: vaultEmail,
          recoveryKey: '0x',
          availableAccounts: {},
          availableSecrets: {},
          operations: []
        }
      }
    })
    const keystoreCtrl = new KeystoreController(
      'default',
      memoryStorageCtrl,
      keystoreSigners,
      uiCtrl
    )
    const ev = new EmailVaultController(memoryStorageCtrl, fetchFn, relayerUrl, keystoreCtrl)
    const removeStatuses: string[] = []
    ev.onUpdate(() => removeStatuses.push(ev.statuses.removeKeyStoreSecret))

    return { ev, removeStatuses }
  }

  const waitForEmailConfirmation = (ev: EmailVaultController) =>
    new Promise<void>((resolve) => {
      const unsub = ev.onUpdate(() => {
        if (ev.currentState !== EmailVaultState.WaitingEmailConfirmation) return
        unsub()
        resolve()
      })
    })

  const removeAndCancel = async (ev: EmailVaultController) => {
    const waitingForConfirmation = waitForEmailConfirmation(ev)
    const removing = ev.removeKeyStoreSecret(vaultEmail)
    await waitingForConfirmation
    ev.cancelEmailConfirmation()
    await removing
  }

  test('cancelling the email confirmation ends with ERROR and no error toast', async () => {
    const { ev, removeStatuses } = await createController(unconfirmedEmailFetch)

    await removeAndCancel(ev)

    expect(removeStatuses).toContain('ERROR')
    expect(removeStatuses).not.toContain('SUCCESS')
    expect(ev.emittedErrors).toHaveLength(0)
    expect(ev.statuses.removeKeyStoreSecret).toBe('INITIAL')
  })

  test('retrying after a cancel asks for email confirmation again', async () => {
    const { ev, removeStatuses } = await createController(unconfirmedEmailFetch)

    await removeAndCancel(ev)
    await removeAndCancel(ev)

    expect(removeStatuses.filter((status) => status === 'ERROR')).toHaveLength(2)
    expect(removeStatuses).not.toContain('SUCCESS')
  })

  test('failing to send the email ends with ERROR and a single error toast', async () => {
    const relayerDownFetch: Fetch = async () =>
      jsonResponse(500, { success: false, message: 'Internal error' })
    const { ev, removeStatuses } = await createController(relayerDownFetch)

    await ev.removeKeyStoreSecret(vaultEmail)

    expect(removeStatuses).toContain('ERROR')
    expect(removeStatuses).not.toContain('SUCCESS')
    expect(ev.emittedErrors).toHaveLength(1)
  })
})

describe('with Email Vault turned off', () => {
  const vaultEmail = 'turned-off@ambire.com'

  const relayerDownResponse = async () =>
    ({
      status: 500,
      text: async () => JSON.stringify({ success: false, message: 'Internal error' })
    }) as unknown as CustomResponse

  const createController = async (
    isEmailVaultOn: boolean,
    respond: Fetch = relayerDownResponse
  ) => {
    const memoryStorageCtrl = new StorageController(produceMemoryStore())
    const keystoreCtrl = new KeystoreController(
      'default',
      memoryStorageCtrl,
      keystoreSigners,
      uiCtrl
    )
    const featureFlags = await makeFeatureFlagsWithSavedFlags(
      { emailVault: isEmailVaultOn },
      memoryStorageCtrl
    )
    const fetchFn = jest.fn<Fetch>(respond)
    const ev = new EmailVaultController(
      memoryStorageCtrl,
      fetchFn,
      relayerUrl,
      keystoreCtrl,
      undefined,
      undefined,
      featureFlags
    )

    return { ev, fetchFn, featureFlags }
  }

  test('the status-wrapped actions end with ERROR and send nothing to the relayer', async () => {
    const { ev, fetchFn } = await createController(false)
    const statuses: string[] = []
    ev.onUpdate(() => statuses.push(...Object.values(ev.statuses)))

    await ev.recoverKeyStore(vaultEmail, 'new-password')
    await ev.removeKeyStoreSecret(vaultEmail)
    await ev.getEmailVaultInfo(vaultEmail)
    await ev.uploadKeyStoreSecret(vaultEmail)
    await ev.requestKeysSync(vaultEmail, ['0x1'])
    await ev.finalizeSyncKeys(vaultEmail, [], 'password')

    expect(fetchFn).not.toHaveBeenCalled()
    expect(statuses).toContain('ERROR')
    expect(statuses).not.toContain('SUCCESS')
    expect(ev.emittedErrors).toHaveLength(6)
    expect(ev.emittedErrors.every((e) => e.level === 'expected')).toBe(true)
  })

  test('requesting a magic link or fulfilling sync requests sends nothing', async () => {
    const { ev, fetchFn } = await createController(false)

    await ev.handleMagicLinkKey(vaultEmail)
    await ev.fulfillSyncRequests(vaultEmail, 'password')

    expect(fetchFn).not.toHaveBeenCalled()
    expect(ev.currentState).not.toBe(EmailVaultState.WaitingEmailConfirmation)
    expect(ev.emittedErrors).toHaveLength(2)
  })

  test('requests a magic link when Email Vault is on', async () => {
    const { ev, fetchFn } = await createController(true)

    await ev.handleMagicLinkKey(vaultEmail)

    expect(fetchFn).toHaveBeenCalled()
  })

  test('turning Email Vault off stops waiting for the email confirmation', async () => {
    // The magic link is sent, but the email is never confirmed, so the relayer keeps answering 401
    const unconfirmedEmailFetch: Fetch = async (url) =>
      ({
        status: String(url).includes('/email-vault/request-key/') ? 200 : 401,
        text: async () =>
          JSON.stringify(
            String(url).includes('/email-vault/request-key/')
              ? { success: true, data: { key: 'magic-link-key', expiry: Date.now() + 60000 } }
              : { success: false, message: 'Email not confirmed' }
          )
      }) as unknown as CustomResponse
    const { ev, fetchFn, featureFlags } = await createController(true, unconfirmedEmailFetch)
    const waitingForConfirmation = new Promise<void>((resolve) => {
      const unsub = ev.onUpdate(() => {
        if (ev.currentState !== EmailVaultState.WaitingEmailConfirmation) return
        unsub()
        resolve()
      })
    })

    const requesting = ev.handleMagicLinkKey(vaultEmail)
    await waitingForConfirmation
    await featureFlags.setFeatureFlags({ emailVault: false })
    const callsWhenTurnedOff = fetchFn.mock.calls.length
    await requesting

    // At most the one check already on its way when the setting changed
    expect(fetchFn.mock.calls.length).toBeLessThanOrEqual(callsWhenTurnedOff + 1)
    expect(ev.currentState).not.toBe(EmailVaultState.WaitingEmailConfirmation)
    expect(ev.emittedErrors).toHaveLength(0)
  })
})
