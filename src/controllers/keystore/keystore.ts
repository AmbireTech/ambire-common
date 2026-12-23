import aes from 'aes-js'
import {
  decryptWithPrivateKey,
  Encrypted,
  encryptWithPublicKey,
  publicKeyByPrivateKey
} from 'eth-crypto'
import {
  computeAddress,
  concat,
  getBytes,
  HDNodeWallet,
  hexlify,
  keccak256,
  Mnemonic,
  toUtf8Bytes,
  toUtf8String,
  Wallet
} from 'ethers'

import {
  CIPHER,
  CIPHER_OLD,
  decryptMainKeyWithSecret,
  decryptStoredSeed,
  decryptSyncedMainKeyWithSecret,
  decryptWithKey,
  deriveSecret,
  encryptMainKeyWithSecret,
  encryptWithKey,
  extractEntropyFromSeed,
  getBytesForSecret,
  getNextPassphraseLabel,
  getSeedMasterNode,
  migrateStoredPayloadsToGCM,
  SCRYPT_PARAMS,
  tryParseGcmPayload,
  WrongSecretError
} from '@/libs/keystore/keystore'

import EmittableError from '../../classes/EmittableError'
import {
  BIP44_STANDARD_DERIVATION_TEMPLATE,
  DERIVATION_OPTIONS,
  HD_PATH_TEMPLATE_TYPE
} from '../../consts/derivation'
import { Account, AccountStates } from '../../interfaces/account'
import { IEventEmitterRegistryController, Statuses } from '../../interfaces/eventEmitter'
import { Hex } from '../../interfaces/hex'
import { KeyIterator } from '../../interfaces/keyIterator'
import {
  AESGCMEncrypted,
  ExternalKey,
  IKeystoreController,
  InternalKey,
  Key,
  KeyPreferences,
  KeystoreEncryptedPayload,
  KeystoreSeed,
  KeystoreSignerInterface,
  KeystoreSignerType,
  KeystoreTempSeed,
  MainKey,
  MainKeyEncryptedWithSecret,
  MainKeyOld,
  ReadyToAddKeys,
  SigningAuthResult,
  StoredDeviceSecret,
  StoredKey,
  StoredKeystoreSeed,
  StoredLatticeSession,
  SyncedSeed
} from '../../interfaces/keystore'
import { Platform } from '../../interfaces/platform'
import { PrivacyProviderId } from '../../interfaces/privateAccount'
import { IStorageController } from '../../interfaces/storage'
import { IUiController } from '../../interfaces/ui'
import { AppDataSyncPayload } from '../../libs/appDataSync/appDataSync'
import { EntropyGenerator } from '../../libs/entropyGenerator/entropyGenerator'
import { getDefaultKeyLabel, getKeySeedId } from '../../libs/keys/keys'
import {
  decodePrivacyKeyNode,
  encodePrivacyKeyMaterial,
  getPathBelow,
  getPrivacyKeyScope,
  isPrivacyProviderId,
  PrivacyKeyScope
} from '../../libs/privateAccount/privacyKeys'
import { ScryptAdapter } from '../../libs/scrypt/scryptAdapter'
import { getSigningKeyAddrs } from '../../utils/accounts'
import shortenAddress from '../../utils/shortenAddress'
import { generateUuid } from '../../utils/uuid'
import wait from '../../utils/wait'
import EventEmitter from '../eventEmitter/eventEmitter'

/**
 * A seed to store. One synced from another device without its passphrase brings the passphrase's
 * fingerprint instead.
 */
type SeedToAdd = KeystoreTempSeed & {
  id?: StoredKeystoreSeed['id']
  passphraseFingerprint?: string
  /** The passphrase's name on the device it is synced from, kept unless taken on this one */
  passphraseLabel?: StoredKeystoreSeed['passphraseLabel']
  /** Synced from another device, so a phrase this device already has keeps its saved state */
  isSynced?: boolean
}

/**
 * The fields of a stored phrase another device gets. Picked rather than spread, so a field added
 * later stays on this device unless it is listed here. Leaves out `privacyKeys`: private accounts
 * don't sync, and the other device stores their keys itself once the user adds them there.
 */
const getSyncedSeedFields = ({
  id,
  label,
  seed,
  seedPassphrase,
  passphraseFingerprint,
  passphraseLabel,
  hdPathTemplate,
  notBackedUp
}: StoredKeystoreSeed): StoredKeystoreSeed => ({
  id,
  label,
  seed,
  seedPassphrase,
  passphraseFingerprint,
  passphraseLabel,
  hdPathTemplate,
  notBackedUp
})

/** Tells apart the keystore's privacy key requests of each phrase and provider */
const getPrivacyRequestKey = (seedId: KeystoreSeed['id'], providerId: PrivacyProviderId) =>
  `${seedId}:${providerId}`

/** The `version` of a saved Lattice1 session (see `StoredLatticeSession`) this app writes and reads */
const LATTICE_SESSION_VERSION = 1

/**
 * The encrypted part of a saved Lattice1 session, or null when this app can't read the entry
 * (another version, or not a session at all). Throws when it looks encrypted but is malformed.
 */
const getLatticeSessionPayload = (stored: StoredLatticeSession): AESGCMEncrypted | null => {
  if (stored?.version !== LATTICE_SESSION_VERSION) return null

  return tryParseGcmPayload(stored.encrypted)
}

/** The `version` of a saved device secret (see `StoredDeviceSecret`) this app writes and reads */
const DEVICE_SECRET_VERSION = 1

/** A device secret saved before the first password is set, not encrypted yet */
type DeviceSecretToAdd = Pick<StoredDeviceSecret, 'keyType' | 'deviceId'> & { secret: string }

const isSameDevice = (
  a: Pick<StoredDeviceSecret, 'keyType' | 'deviceId'>,
  b: Pick<StoredDeviceSecret, 'keyType' | 'deviceId'>
) => a.keyType === b.keyType && a.deviceId === b.deviceId

const KEYSTORE_UNEXPECTED_ERROR_MESSAGE =
  'Keystore unexpected error. If the problem persists, please contact support.'

/** The device model hardware wallet controllers report before they know the real one */
const UNKNOWN_DEVICE_MODEL = 'unknown'

/**
 * The stored form of an external key. Picks its fields one by one, as the caller can hand over
 * more (e.g. `isExternallyStored`). The two branches are the same on purpose: narrowing on
 * `type` is what lets TypeScript check that each `meta` matches its `type`.
 */
const toStoredExternalKey = (key: ExternalKey): StoredKey => {
  const { addr, label, dedicatedToOneSA } = key
  if (key.type === 'pq1') {
    return { addr, type: key.type, label, dedicatedToOneSA, meta: key.meta, privKey: null }
  }

  return { addr, type: key.type, label, dedicatedToOneSA, meta: key.meta, privKey: null }
}

export const STATUS_WRAPPED_METHODS = {
  unlockWithSecret: 'INITIAL',
  verifySecret: 'INITIAL',
  addSecret: 'INITIAL',
  addSeed: 'INITIAL',
  updateSeed: 'INITIAL',
  deleteSeed: 'INITIAL',
  deleteKey: 'INITIAL',
  removeSecret: 'INITIAL',
  addKeys: 'INITIAL',
  addKeysExternallyStored: 'INITIAL',
  changeKeystorePassword: 'INITIAL',
  updateKeyPreferences: 'INITIAL'
} as const

/**
 * The KeystoreController is a class that manages a collection of encrypted keys.
 * It provides methods for adding, removing, and retrieving keys. The keys are
 * encrypted using a main key, which is itself encrypted using one or more secrets.
 *
 * Docs:
 *   - Secrets are strings that are used to encrypt the mainKey; the mainKey
 *     could be encrypted with many secrets
 *   - All individual keys are encrypted with the mainKey
 *   - The mainKey is kept in memory, but only for the unlockedTime
 * Design decisions:
 *   - decided to store all keys in the Keystore, even if the private key itself
 *     is not stored there; simply because it's called a Keystore and the name
 *     implies the functionality
 *   - handle HW wallets in it, so that we handle everything uniformly with a
 *     single API; also, it allows future flexibility to have the concept of
 *     optional unlocking built-in; if we have interactivity, we can add
 *     `keystore.signExtraInputRequired(key)` which returns what we need from the user
 *   - `signWithkey` is presumed to be non-interactive at least from `Keystore`
 *     point of view (requiring no extra user inputs). This could be wrong, if
 *     hardware wallets require extra input - they normally always do, but with
 *     the web SDKs we "outsource" this to the HW wallet software itself;
 *     this may not be true on mobile
 */
export class KeystoreController extends EventEmitter implements IKeystoreController {
  #mainKey: MainKey | null

  // Secrets are strings that are used to encrypt the mainKey.
  // The mainKey could be encrypted with many secrets.
  #keystoreSecrets: MainKeyEncryptedWithSecret[] = []

  #storage: IStorageController

  #keystoreSeeds: StoredKeystoreSeed[] = []

  /** The saved GridPlus Lattice1 session, still encrypted. Read through `getLatticeSession` */
  #latticeSession: StoredLatticeSession | null = null

  /**
   * Saving and removing the Lattice1 session, chained so they apply in the order they were
   * called: the SDK saves on every change without waiting, and a slower save finishing last
   * would otherwise bring back an older session
   */
  #latticeSessionChanges: Promise<void> = Promise.resolve()

  /** The saved device secrets, still encrypted. Read through `getDeviceSecrets` */
  #deviceSecrets: StoredDeviceSecret[] = []

  /**
   * The device secrets saved before the first password is set (on the first setup). Saved once
   * it is set (see `#addQueuedKeysAndSeeds`).
   */
  #deviceSecretsToAddOnKeystoreReady: DeviceSecretToAdd[] = []

  /**
   * The writes of `#deviceSecrets` to the storage, chained so that a slower write finishing
   * last can't bring back an older list
   */
  #deviceSecretWrites: Promise<void> = Promise.resolve()

  /**
   * Whether the stored recovery phrases have been read. False if reading failed, when `seeds` may
   * be wrongly empty, so nothing may be dropped for a phrase missing from it.
   */
  areSeedsLoaded = false

  #tempSeed: KeystoreTempSeed | null = null

  /**
   * The providers' nodes being read or stored, by `getPrivacyRequestKey`, so the SDK's concurrent
   * first requests of a phrase derive and store its node once. Dropped once settled.
   */
  #privacyNodeRequests = new Map<string, Promise<HDNodeWallet>>()

  /**
   * The stored privacy keys that failed to be read, by `getPrivacyRequestKey`. Kept in storage
   * rather than dropped, but no longer counted as available - see `isPrivacyKeyAvailable`.
   */
  #unreadablePrivacyKeys = new Set<string>()

  #keystoreSigners: Partial<{ [key in Key['type']]: KeystoreSignerType }>

  /**
   * The key types this device can sign with: the ones it registered a signer for. Keys of other
   * types (synced from a device that supports them) are kept, but left out of `keys`.
   */
  supportedKeyTypes: Key['type'][]

  #keystoreKeys: StoredKey[] = []

  #internalKeysToAddOnKeystoreReady: ReadyToAddKeys['internal'] = []

  #externalKeysToAddOnKeystoreReady: ReadyToAddKeys['external'] = []

  #seedsToAddOnKeystoreReady: SeedToAdd[] = []

  keyStoreUid: string | null

  #isReadyToStoreKeys: boolean = false

  errorMessage: string = ''

  /**
   * The outcome of the last `verifySecret` call. Unlike a status, it survives until the UI
   * resets it, so a re-authentication prompt can read the result no matter when it re-renders.
   */
  signingAuthResult: SigningAuthResult | null = null

  /**
   * Stamped on every `signingAuthResult` and read nowhere else. It only makes two identical
   * outcomes differ, so the UI's reconciled state still re-renders on the second one - keep it.
   */
  #signingAuthResultId = 0

  /** Set while `verifySecret` runs, so the shared unlock `errorMessage` is left alone. */
  #isVerifyingSecret = false

  statuses: Statuses<keyof typeof STATUS_WRAPPED_METHODS> = STATUS_WRAPPED_METHODS

  // Holds the initial load promise, so that one can wait until it completes
  initialLoadPromise?: Promise<void>

  #ui: IUiController

  #scryptAdapter: ScryptAdapter

  constructor(
    platform: Platform,
    _storage: IStorageController,
    _keystoreSigners: Partial<{ [key in Key['type']]: KeystoreSignerType }>,
    ui: IUiController,
    eventEmitterRegistry?: IEventEmitterRegistryController
  ) {
    super(eventEmitterRegistry)
    this.#storage = _storage
    this.#keystoreSigners = _keystoreSigners
    this.supportedKeyTypes = Object.keys(_keystoreSigners) as Key['type'][]
    this.#mainKey = null
    this.keyStoreUid = null
    this.#ui = ui
    this.#scryptAdapter = new ScryptAdapter(platform)
    this.initialLoadPromise = this.#load().finally(() => {
      this.initialLoadPromise = undefined
    })
  }

  async #load() {
    try {
      const [keystoreSeeds, keyStoreUid, keystoreKeys, latticeSession, deviceSecrets] =
        await Promise.all([
          this.#storage.get('keystoreSeeds', []),
          this.#storage.get('keyStoreUid', null),
          this.#storage.get('keystoreKeys', []),
          this.#storage.get('keystoreLatticeSession', null),
          this.#storage.get('keystoreDeviceSecrets', [])
        ])
      this.keyStoreUid = keyStoreUid
      this.#keystoreSeeds = keystoreSeeds.map((s) => {
        if (s.id) return s

        // Migrate the old seed structure to the new one for cases where the prev versions
        // of the extension supported only one saved seed which lacked id and label props.
        return { ...s, id: 'legacy-saved-seed', label: 'Recovery Phrase 1' }
      })
      this.areSeedsLoaded = true
      this.#keystoreKeys = keystoreKeys
      this.#latticeSession = latticeSession
      this.#deviceSecrets = deviceSecrets
    } catch (e: any) {
      this.emitError({
        message:
          'Something went wrong when loading the Keystore. Please try again or contact support if the problem persists.',
        level: 'major',
        error: e
      })
    }

    try {
      this.#keystoreSecrets = await this.#storage.get('keystoreSecrets', [])
      this.isReadyToStoreKeys = this.#keystoreSecrets.length > 0
    } catch (e) {
      this.emitError({
        message:
          'Something went wrong when initiating the Keystore. Please try again or contact support if the problem persists.',
        level: 'major',
        error: new Error('keystore: failed to getMainKeyEncryptedWithSecrets() from storage')
      })
    }

    this.emitUpdate()
  }

  lock() {
    this.#mainKey = null
    if (this.#tempSeed) this.deleteTempSeed(false)

    this.#seedsToAddOnKeystoreReady = []
    this.#internalKeysToAddOnKeystoreReady = []
    this.#deviceSecretsToAddOnKeystoreReady = []
    this.emitUpdate()
  }

  get isUnlocked() {
    return !!this.#mainKey
  }

  get hasTempSeed() {
    return !!this.#tempSeed
  }

  /** Whether the temp seed is a phrase the wallet generated (not one the user entered) */
  get isTempSeedNew() {
    return !!this.#tempSeed?.notBackedUp
  }

  get isReadyToStoreKeys() {
    return this.#isReadyToStoreKeys
  }

  set isReadyToStoreKeys(val) {
    this.#isReadyToStoreKeys = val
  }

  async getKeyStoreUid() {
    const uid = this.keyStoreUid
    if (!uid) throw new Error('keystore: adding secret before get uid')

    return uid
  }

  // @TODO time before unlocking
  async #unlockWithSecret(secretId: string, secret: string) {
    await this.initialLoadPromise

    // @TODO should we check if already locked? probably not cause this function can  be used in order to verify if a secret is correct
    if (!this.#keystoreSecrets.length) {
      throw new EmittableError({
        message:
          'Trying to unlock Ambire, but the lock mechanism was not fully configured yet. Please try again or contact support if the problem persists.',
        level: 'major',
        error: new Error('keystore: no secrets yet')
      })
    }

    const secretEntry = this.#keystoreSecrets.find((x) => x.id === secretId)
    if (!secretEntry) {
      throw new EmittableError({
        message:
          'Something went wrong when trying to unlock Ambire. Please try again or contact support if the problem persists.',
        level: 'major',
        error: new Error('keystore: secret not found')
      })
    }

    const { scryptParams, aesEncrypted } = secretEntry
    if (
      aesEncrypted.cipherType !== CIPHER &&
      aesEncrypted.cipherType !== CIPHER_OLD &&
      aesEncrypted.cipherType !== undefined
    ) {
      throw new EmittableError({
        message:
          'Something went wrong when trying to unlock Ambire. Please try again or contact support if the problem persists.',
        level: 'major',
        error: new Error(`keystore: unsupported cipherType ${aesEncrypted.cipherType}`)
      })
    }

    const secretKey = await deriveSecret(this.#scryptAdapter, secret, scryptParams)
    const isOldSecretCipher =
      aesEncrypted.cipherType === undefined || aesEncrypted.cipherType === CIPHER_OLD

    if (isOldSecretCipher) {
      // 1. Retrieve the main key using the old encryption method
      const mainKeyOld = this.#unlockWithSecretOld(secretKey, secretEntry)

      // Rebuild the new main key from the old one.
      // `mainKeyOld` is the previous 128-bit key (16 bytes), while the new encryption scheme
      // needs a 256-bit main key (32 bytes).
      // We cannot generate a new random key here, because the user may have more than one secret
      // and we need to be able to recreate the same main key again if another secret is migrated later.
      //
      // We simply concatenate `mainKeyOld.key` and `mainKeyOld.iv` (16 bytes each, 32 bytes total).
      this.#mainKey = await crypto.subtle.importKey(
        'raw',
        new Uint8Array(getBytes(concat([mainKeyOld.key, mainKeyOld.iv]))),
        { name: CIPHER },
        true,
        ['encrypt', 'decrypt']
      )

      // 3. Migrate the secret and all stored seeds/pks to use GCM, then persist everything
      // together once both migrations have completed.
      try {
        const migratedSecrets = await this.#migrateSecretToGCM(secretEntry.id, secretKey)
        const { migratedKeys, migratedSeeds, hasMigrated } =
          await this.#migrateStoredPayloadsToGCMIfNeeded()

        await this.#persistMigratedKeystoreData({
          secrets: migratedSecrets,
          keys: hasMigrated ? migratedKeys : undefined,
          seeds: hasMigrated ? migratedSeeds : undefined
        })
      } catch (e) {
        this.emitError({
          message: 'Keystore migration to GCM failed.',
          level: 'silent',
          error: e instanceof Error ? e : new Error('keystore: GCM migration failed')
        })
      }
    } else {
      await this.#unlockWithSecretGCM(secretKey, secretEntry)

      // The secret is already on GCM, but stored keys/seeds may still be on AES-CTR if a previous
      // migration was interrupted or partially failed. Retry here so the migration eventually
      // completes; it's a no-op when there is nothing left to migrate.
      try {
        const { migratedKeys, migratedSeeds, hasMigrated } =
          await this.#migrateStoredPayloadsToGCMIfNeeded()

        if (hasMigrated) {
          await this.#persistMigratedKeystoreData({ keys: migratedKeys, seeds: migratedSeeds })
        }
      } catch (e) {
        this.emitError({
          message: 'Keystore migration to GCM failed.',
          level: 'silent',
          error: e instanceof Error ? e : new Error('keystore: GCM migration failed')
        })
      }
    }

    // Unnamed passphrases are still listed, just without a number, so a failure doesn't block unlocking
    try {
      await this.#nameUnnamedPassphrases()
    } catch (e) {
      this.emitError({
        message: 'Naming the saved passphrases failed.',
        level: 'silent',
        error: e instanceof Error ? e : new Error('keystore: naming passphrases failed')
      })
    }
  }

  /**
   * Used only once to decrypt the main key with AES-CTR, in order to migrate the secrets and stored keys/seeds to AES-GCM.
   */
  #unlockWithSecretOld(secretKey: Uint8Array, secretEntry: MainKeyEncryptedWithSecret): MainKeyOld {
    const aesEncrypted = secretEntry.aesEncrypted
    if (aesEncrypted.cipherType !== undefined && aesEncrypted.cipherType !== CIPHER_OLD) {
      throw new Error('keystore: invalid old secret cipher type')
    }

    const iv = getBytes(aesEncrypted.iv)
    const derivedKey = secretKey.slice(0, 16)
    const macPrefix = secretKey.slice(16, 32)
    const counter = new aes.Counter(iv)
    const aesCtr = new aes.ModeOfOperation.ctr(derivedKey, counter)
    const mac = keccak256(concat([macPrefix, aesEncrypted.ciphertext]))

    if ('mac' in aesEncrypted && mac !== aesEncrypted.mac) {
      this.errorMessage = 'Incorrect password. Please try again.'
      this.emitUpdate()

      const error = new Error(this.errorMessage)
      throw new EmittableError({
        level: 'silent',
        message: this.errorMessage,
        error,
        sendCrashReport: false
      })
    }
    this.errorMessage = ''

    const decrypted = aesCtr.decrypt(getBytes(aesEncrypted.ciphertext))

    return {
      key: decrypted.slice(0, 16),
      iv: decrypted.slice(16, 32)
    }
  }

  /**
   * Used for all unlocks, unless the user hasn't unlocked and migrated the keystore since the AES-GCM migration was implemented.
   */
  async #unlockWithSecretGCM(
    secretKey: Uint8Array<ArrayBuffer>,
    secretEntry: MainKeyEncryptedWithSecret
  ) {
    if (secretEntry.aesEncrypted.cipherType !== CIPHER) {
      throw new Error('keystore: invalid gcm secret cipher type')
    }

    this.#mainKey = await this.#decryptMainKeyWithSecret(secretKey, secretEntry.aesEncrypted)

    this.errorMessage = ''
  }

  /**
   * Unwraps the main key of another device from a scanned app data sync payload, with the
   * same wrong password handling as unlocking this device.
   */
  async #unwrapSyncedMainKey(
    secretKey: Uint8Array<ArrayBuffer>,
    aesEncrypted: AESGCMEncrypted
  ): Promise<MainKey> {
    return this.#decryptMainKeyWithSecret(secretKey, aesEncrypted, decryptSyncedMainKeyWithSecret)
  }

  /**
   * Decrypts a main key wrapped with the provided secret, translating a wrong
   * secret into the user facing "Incorrect password" error. Used both when
   * unlocking this device and when importing keys synced from another device
   * (where the main key of the other device gets unwrapped with its password).
   */
  async #decryptMainKeyWithSecret(
    secretKey: Uint8Array<ArrayBuffer>,
    aesEncrypted: AESGCMEncrypted,
    decrypt: typeof decryptMainKeyWithSecret = decryptMainKeyWithSecret
  ): Promise<MainKey> {
    try {
      return await decrypt(secretKey, aesEncrypted)
    } catch (error) {
      // The unwrap marks the one failure the user can act on - the key not matching the ciphertext
      // - so a broken platform is no longer reported to them as a wrong password
      if (error instanceof WrongSecretError) {
        // A verification carries its outcome in `signingAuthResult`, so it must not write the
        // message the unlock screen reads
        if (!this.#isVerifyingSecret) {
          this.errorMessage = 'Incorrect password. Please try again.'
          this.emitUpdate()
        }

        throw new EmittableError({
          level: 'silent',
          message: 'Incorrect password. Please try again.',
          error: error.thrown instanceof Error ? error.thrown : error,
          sendCrashReport: false
        })
      }

      throw new EmittableError({
        level: 'major',
        message:
          'Something went wrong when trying to unlock. Please try again or contact support if the problem persists.',
        error:
          error instanceof Error ? error : new Error('keystore: unexpected error during GCM unlock')
      })
    }
  }

  /**
   * Finds the entry of the seed with its passphrase. When there is none, also returns the entries
   * of the same phrase with other passphrases (or none), whose name a new entry follows.
   * `getMasterNode` runs a PBKDF2, so it is called only when a fingerprint has to be compared.
   */
  async #findStoredSeed(
    seedToAdd: SeedToAdd,
    getMasterNode: () => HDNodeWallet
  ): Promise<{
    existingEntry: StoredKeystoreSeed | null
    entriesOfSamePhrase: StoredKeystoreSeed[]
  }> {
    const normalizedSeed = Mnemonic.fromPhrase(seedToAdd.seed).phrase
    const hasPassphrase = !!seedToAdd.seedPassphrase || !!seedToAdd.passphraseFingerprint
    const entriesOfSamePhrase: StoredKeystoreSeed[] = []

    for (const storedSeed of this.#keystoreSeeds) {
      const decryptedStoredSeed = await this.getSavedSeed(storedSeed.id)
      if (decryptedStoredSeed.seed !== normalizedSeed) continue

      entriesOfSamePhrase.push(storedSeed)

      const storedHasPassphrase =
        !!decryptedStoredSeed.seedPassphrase || !!storedSeed.passphraseFingerprint
      if (!hasPassphrase || !storedHasPassphrase) {
        if (hasPassphrase === storedHasPassphrase)
          return { existingEntry: storedSeed, entriesOfSamePhrase }
        continue
      }

      // Both passphrases at hand, so no fingerprint is needed
      if (seedToAdd.seedPassphrase && decryptedStoredSeed.seedPassphrase) {
        if (seedToAdd.seedPassphrase === decryptedStoredSeed.seedPassphrase)
          return { existingEntry: storedSeed, entriesOfSamePhrase }
        continue
      }

      const storedFingerprint =
        storedSeed.passphraseFingerprint ??
        getSeedMasterNode(normalizedSeed, decryptedStoredSeed.seedPassphrase).fingerprint
      const fingerprint = seedToAdd.passphraseFingerprint ?? getMasterNode().fingerprint
      if (storedFingerprint === fingerprint)
        return { existingEntry: storedSeed, entriesOfSamePhrase }
    }

    return { existingEntry: null, entriesOfSamePhrase }
  }

  /**
   * Names the passphrases saved before passphrases had names, numbering them per phrase. Safe to
   * re-run, as only the unnamed ones are touched.
   */
  async #nameUnnamedPassphrases() {
    if (!this.#keystoreSeeds.some((s) => !!s.seedPassphrase && !s.passphraseLabel)) return

    const phraseById: { [seedId: string]: string } = {}
    for (const storedSeed of this.#keystoreSeeds) {
      phraseById[storedSeed.id] = (await this.getSavedSeed(storedSeed.id)).seed
    }

    const namedSeeds = [...this.#keystoreSeeds]
    namedSeeds.forEach((storedSeed, index) => {
      if (!storedSeed.seedPassphrase || storedSeed.passphraseLabel) return

      const entriesOfSamePhrase = namedSeeds.filter(
        (other) => phraseById[other.id] === phraseById[storedSeed.id]
      )
      namedSeeds[index] = {
        ...storedSeed,
        passphraseLabel: getNextPassphraseLabel(entriesOfSamePhrase)
      }
    })

    // In memory first, with no await since the seeds were read, so a write made meanwhile isn't lost
    this.#keystoreSeeds = namedSeeds
    this.emitUpdate()
    await this.#storage.set('keystoreSeeds', namedSeeds)
  }

  /**
   * Used to migrate a specific secret to GCM. Secrets have to be migrated separately, because
   * they are encrypted with unique secrets, which we need from the user in order to be able to migrate them.
   *
   * At this point we have already validated that the provided secret is correct and we have the main key
   * decrypted in memory, so we just need to re-encrypt it with GCM using the secret
   */
  async #migrateSecretToGCM(
    secretId: string,
    secretKey: Uint8Array<ArrayBuffer>
  ): Promise<MainKeyEncryptedWithSecret[]> {
    return Promise.all(
      this.#keystoreSecrets.map(async (secret) => {
        if (secret.id !== secretId) return secret

        const encrypted = await encryptMainKeyWithSecret(this.#mainKey!, secretKey)

        return {
          ...secret,
          aesEncrypted: encrypted
        }
      })
    )
  }

  /**
   * Re-encrypts all AES-CTR stored keys and seeds to AES-GCM. It does not persist anything itself,
   * so the caller can persist the result together with the migrated secret in a single step.
   * `hasMigrated` indicates whether anything was actually re-encrypted, so the caller can skip
   * persisting (and avoid pointless storage writes) when there was nothing left to migrate.
   */
  async #migrateStoredPayloadsToGCMIfNeeded(): Promise<{
    migratedKeys: StoredKey[]
    migratedSeeds: StoredKeystoreSeed[]
    hasMigrated: boolean
  }> {
    if (!this.#mainKey) throw new Error('keystore: needs to be unlocked')

    const { migratedKeys, migratedSeeds, failedMigrations, hasMigrated } =
      await migrateStoredPayloadsToGCM(this.#mainKey, this.#keystoreKeys, this.#keystoreSeeds)

    if (failedMigrations.keyAddrs.length || failedMigrations.seedIds.length) {
      this.emitError({
        message: `Failed to migrate ${failedMigrations.keyAddrs.length} keys and ${failedMigrations.seedIds.length} seeds to AES-GCM encryption.`,
        level: 'silent',
        error: new Error(
          `keystore: failed to migrate ${failedMigrations.keyAddrs.length} keys and ${failedMigrations.seedIds.length} seeds to AES-GCM encryption`
        )
      })
    }

    return { migratedKeys, migratedSeeds, hasMigrated }
  }

  /**
   * Persists the migrated keystore data and updates the in-memory state in one place.
   * Only the provided slices are written, so callers persist exactly what they migrated.
   */
  async #persistMigratedKeystoreData({
    secrets,
    keys,
    seeds
  }: {
    secrets?: MainKeyEncryptedWithSecret[]
    keys?: StoredKey[]
    seeds?: StoredKeystoreSeed[]
  }) {
    if (secrets) {
      await this.#storage.set('keystoreSecrets', secrets)
      this.#keystoreSecrets = secrets
    }

    if (keys) {
      await this.#storage.set('keystoreKeys', keys)
      this.#keystoreKeys = keys
    }

    if (seeds) {
      await this.#storage.set('keystoreSeeds', seeds)
      this.#keystoreSeeds = seeds
    }
  }

  async unlockWithSecret(secretId: string, secret: string) {
    await this.withStatus('unlockWithSecret', () => this.#unlockWithSecret(secretId, secret), true)
  }

  /**
   * Re-checks a secret on an already unlocked keystore, so the user can prove their identity before
   * signing. Goes through the unlock path, which is a no-op for the lock state when unlocked.
   */
  async verifySecret(secretId: string, secret: string) {
    await this.withStatus(
      'verifySecret',
      async () => {
        this.signingAuthResult = null
        this.#signingAuthResultId += 1
        const id = this.#signingAuthResultId
        this.#isVerifyingSecret = true

        try {
          await this.#unlockWithSecret(secretId, secret)
          this.signingAuthResult = { status: 'success', error: null, id }
        } catch (e: any) {
          this.signingAuthResult = {
            status: 'failed',
            error: e?.message || 'Could not confirm your identity. Please try again.',
            id
          }
          // Re-thrown so a wrong secret keeps being reported the way unlocking reports it
          throw e
        } finally {
          this.#isVerifyingSecret = false
        }
      },
      true
    )
  }

  resetSigningAuthResult() {
    if (!this.signingAuthResult) return

    // Only the verification's own outcome is cleared - the shared `errorMessage` belongs to the
    // unlock screen, and wiping it here cleared an error the user had not read yet
    this.signingAuthResult = null
    this.emitUpdate()
  }

  async #addSecret(
    secretId: string,
    secret: string,
    extraEntropy: string = '',
    leaveUnlocked: boolean = false
  ) {
    await this.initialLoadPromise

    // @TODO test
    if (this.#keystoreSecrets.find((x) => x.id === secretId))
      throw new EmittableError({
        message: KEYSTORE_UNEXPECTED_ERROR_MESSAGE,
        level: 'major',
        error: new Error(`keystore: trying to add duplicate secret ${secretId}`)
      })

    let mainKey: MainKey | null = this.#mainKey

    // We are not unlocked
    if (!mainKey) {
      if (!this.#keystoreSecrets.length) {
        // Generate a new main key if this is the first secret being added
        const generatedMainKey = new EntropyGenerator().generateRandomBytes(32, extraEntropy)
        mainKey = await crypto.subtle.importKey(
          'raw',
          new Uint8Array(generatedMainKey),
          { name: CIPHER, length: 256 },
          true,
          ['encrypt', 'decrypt']
        )
      } else
        throw new EmittableError({
          message: KEYSTORE_UNEXPECTED_ERROR_MESSAGE,
          level: 'major',
          error: new Error('keystore: must unlock keystore before adding secret')
        })

      if (leaveUnlocked) {
        this.#mainKey = mainKey
      }
    }

    const entropyGenerator = new EntropyGenerator()
    const salt = entropyGenerator.generateRandomBytes(32, extraEntropy)
    const scryptParams = { salt: hexlify(salt), ...SCRYPT_PARAMS }
    const secretKey = await deriveSecret(this.#scryptAdapter, secret, scryptParams)
    const mainKeyEncryptedWithSecret = await encryptMainKeyWithSecret(mainKey, secretKey)

    this.#keystoreSecrets.push({
      id: secretId,
      scryptParams,
      aesEncrypted: mainKeyEncryptedWithSecret
    })

    // Persist the new secrets
    await this.#storage.set('keystoreSecrets', this.#keystoreSecrets)

    // produce uid if one doesn't exist (should be created when the first secret is added)
    if (!this.keyStoreUid) {
      const exportedMainKeyUint8Array = new Uint8Array(
        await crypto.subtle.exportKey('raw', mainKey!)
      )
      const privateKeyHex = hexlify(exportedMainKeyUint8Array)
      const uid = publicKeyByPrivateKey(privateKeyHex)
      this.keyStoreUid = uid
      await this.#storage.set('keyStoreUid', uid)
    }

    this.isReadyToStoreKeys = true

    // Awaited, so that the caller can rely on the synced keys being stored by the time
    // this resolves. Otherwise the accounts added by the sync stay without their keys
    // for a while
    await this.#addQueuedKeysAndSeeds()
  }

  async addSecret(secretId: string, secret: string, extraEntropy: string, leaveUnlocked: boolean) {
    await this.withStatus(
      'addSecret',
      () => this.#addSecret(secretId, secret, extraEntropy, leaveUnlocked),
      true
    )
  }

  async #removeSecret(secretId: string) {
    await this.initialLoadPromise

    if (!this.#keystoreSecrets.find((x) => x.id === secretId))
      throw new EmittableError({
        message: KEYSTORE_UNEXPECTED_ERROR_MESSAGE,
        level: 'major',
        error: new Error(`keystore: secret$ ${secretId} not found`)
      })

    this.#keystoreSecrets = this.#keystoreSecrets.filter((x) => x.id !== secretId)
    await this.#storage.set('keystoreSecrets', this.#keystoreSecrets)
  }

  async removeSecret(secretId: string) {
    await this.withStatus('removeSecret', () => this.#removeSecret(secretId))
  }

  /**
   * The keys this device can sign with. Keys of a type it has no signer for are in
   * `unsupportedKeys`, so everything that signs or tells whether an account is view-only skips them.
   */
  get keys(): Key[] {
    return this.#allKeys.filter((key) => this.supportedKeyTypes.includes(key.type))
  }

  /**
   * Keys of a type this device can't sign with, e.g. a GridPlus key synced from the extension
   * to mobile. They are stored (and synced back) like any other key, only never used to sign.
   */
  get unsupportedKeys(): Key[] {
    return this.#allKeys.filter((key) => !this.supportedKeyTypes.includes(key.type))
  }

  get #allKeys(): Key[] {
    return this.#keystoreKeys.map((key) => {
      const { addr, label, dedicatedToOneSA } = key
      // Written with these type guards (if) on purpose, because this way
      // TypeScript will be able to narrow down the types properly (each `meta`
      // matching its `type`) and infer the return type of the map function
      // correctly. The fields are picked one by one so `privKey` never leaves.
      if (key.type === 'internal') {
        return {
          addr,
          type: key.type,
          label,
          dedicatedToOneSA,
          meta: key.meta,
          isExternallyStored: false
        }
      }

      if (key.type === 'pq1') {
        return {
          addr,
          type: key.type,
          label,
          dedicatedToOneSA,
          meta: key.meta,
          isExternallyStored: true
        }
      }

      return {
        addr,
        type: key.type,
        label,
        dedicatedToOneSA,
        meta: key.meta,
        isExternallyStored: true
      }
    })
  }

  get seeds() {
    return this.#keystoreSeeds.map(
      ({
        id,
        label,
        hdPathTemplate,
        seedPassphrase,
        passphraseFingerprint,
        passphraseLabel,
        notBackedUp
      }) => ({
        id,
        label: label || 'Unnamed Recovery Seed',
        hdPathTemplate,
        withPassphrase: !!seedPassphrase || !!passphraseFingerprint,
        // Added with a passphrase that isn't saved, so the user has to enter it to use the phrase
        isPassphraseNeeded: !seedPassphrase && !!passphraseFingerprint,
        passphraseLabel,
        notBackedUp
      })
    )
  }

  async addTempSeed({
    seed,
    seedPassphrase,
    shouldSavePassphrase,
    hdPathTemplate,
    notBackedUp
  }: KeystoreTempSeed) {
    const validHdPath = DERIVATION_OPTIONS.some((o) => o.value === hdPathTemplate)
    if (!validHdPath)
      throw new EmittableError({
        message:
          'Incorrect derivation path when trying to update the temp seed. Please contact support',
        level: 'major',
        error: new Error('keystore: hd path to temp seed incorrect')
      })

    this.#tempSeed = { seed, seedPassphrase, shouldSavePassphrase, hdPathTemplate, notBackedUp }

    this.emitUpdate()
  }

  /**
   * Generates a brand new phrase without revealing it to the user. It is marked as
   * not backed up, so the app can prompt for a backup once the account holds funds.
   * Returns the generated temp seed, so the background can derive accounts from it
   * without the phrase ever reaching the UI.
   */
  async generateTempSeed({ extraEntropy }: { extraEntropy?: string }): Promise<KeystoreTempSeed> {
    this.#tempSeed = this.#generateNotBackedUpSeed(extraEntropy)

    this.emitUpdate()

    return this.#tempSeed
  }

  /**
   * Generates a new 12-word phrase on the standard derivation path, flagged as not backed up
   * since the user has not seen it yet.
   */
  #generateNotBackedUpSeed(extraEntropy?: string): KeystoreTempSeed {
    const seed = new EntropyGenerator().generateRandomMnemonic(12, extraEntropy || '').phrase

    return { seed, hdPathTemplate: BIP44_STANDARD_DERIVATION_TEMPLATE, notBackedUp: true }
  }

  deleteTempSeed(shouldUpdate = true) {
    this.#tempSeed = null
    if (shouldUpdate) this.emitUpdate()
  }

  /** Stores the temp seed and returns its id, or nothing when there is no temp seed. */
  async persistTempSeed(): Promise<StoredKeystoreSeed['id'] | undefined> {
    if (!this.#tempSeed) return

    const [seedId] = await this.#addSeeds([this.#tempSeed])
    this.#tempSeed = null
    this.emitUpdate()

    return seedId
  }

  /**
   * Adds seeds to the keystore in a single storage write and returns the ids they are
   * stored with, in the order they were passed. An `id` can be passed per seed to
   * preserve the id it already had on another device (app data sync), so that the
   * synced keys' `meta.fromSeedId` keeps pointing to it.
   */
  async #addSeeds(
    seedsToAdd: SeedToAdd[],
    shouldEmitUpdate: boolean = true
  ): Promise<StoredKeystoreSeed['id'][]> {
    await this.initialLoadPromise

    if (!seedsToAdd.length) return []

    if (this.#mainKey === null)
      throw new EmittableError({
        message: KEYSTORE_UNEXPECTED_ERROR_MESSAGE,
        level: 'major',
        error: new Error('keystore: needs to be unlocked')
      })

    if (seedsToAdd.some(({ seed }) => !Mnemonic.isValidMnemonic(seed))) {
      throw new EmittableError({
        message:
          'The provided seed phrase is invalid. Try again with a valid seed or contact support if you think this is a mistake.',
        level: 'expected',
        error: new Error('keystore: trying to add an invalid seed phrase')
      })
    }

    const mainKey = this.#mainKey
    const seedsBeforeAdd = [...this.#keystoreSeeds]
    const ids: StoredKeystoreSeed['id'][] = []

    try {
      // Entries are pushed as they are built, so that duplicates and labels are
      // resolved against the seeds added earlier in the same batch as well
      for (const seedToAdd of seedsToAdd) {
        const { seed, seedPassphrase, shouldSavePassphrase, hdPathTemplate, notBackedUp, id } =
          seedToAdd
        let masterNode: HDNodeWallet | undefined
        const getMasterNode = () => {
          // Without it, the phrase alone would derive keys of other accounts
          if (!seedPassphrase) throw new Error('keystore: no passphrase to derive with')

          masterNode ??= getSeedMasterNode(seed, seedPassphrase)
          return masterNode
        }
        const passphraseToSave = shouldSavePassphrase && seedPassphrase ? seedPassphrase : null
        const encryptPassphrase = (passphrase: string) =>
          encryptWithKey(mainKey, new TextEncoder().encode(passphrase))

        const { existingEntry, entriesOfSamePhrase } = await this.#findStoredSeed(
          seedToAdd,
          getMasterNode
        )
        if (existingEntry) {
          // The user entered a passphrase that isn't saved yet and chose to save it this time.
          // Not on sync: the other device's choice doesn't override this one's
          if (passphraseToSave && !existingEntry.seedPassphrase && !seedToAdd.isSynced) {
            const savedPassphrase = await encryptPassphrase(passphraseToSave)
            this.#keystoreSeeds = this.#keystoreSeeds.map((s) =>
              s.id === existingEntry.id ? { ...s, seedPassphrase: savedPassphrase } : s
            )
          }
          ids.push(existingEntry.id)
          continue
        }

        const newEntry: StoredKeystoreSeed = {
          id: id || generateUuid(),
          // The same phrase with another passphrase keeps the name the user knows the phrase by
          label:
            entriesOfSamePhrase[0]?.label ?? `Recovery Phrase ${this.#keystoreSeeds.length + 1}`,
          seed: await encryptWithKey(mainKey, extractEntropyFromSeed(seed)),
          seedPassphrase: passphraseToSave ? await encryptPassphrase(passphraseToSave) : null,
          hdPathTemplate,
          notBackedUp
        }

        if (seedPassphrase || seedToAdd.passphraseFingerprint) {
          newEntry.passphraseFingerprint =
            seedToAdd.passphraseFingerprint ?? getMasterNode().fingerprint
          // A synced name is numbered again only if another passphrase of the phrase has it here
          const isSyncedLabelTaken = entriesOfSamePhrase.some(
            (entry) => entry.passphraseLabel === seedToAdd.passphraseLabel
          )
          newEntry.passphraseLabel =
            seedToAdd.passphraseLabel && !isSyncedLabelTaken
              ? seedToAdd.passphraseLabel
              : getNextPassphraseLabel(entriesOfSamePhrase)
        }

        this.#keystoreSeeds.push(newEntry)
        ids.push(newEntry.id)
      }
    } catch (error) {
      // Nothing has been persisted yet, so the in-memory seeds are rolled back to
      // keep them in sync with storage
      this.#keystoreSeeds = seedsBeforeAdd
      throw error
    }

    await this.#storage.set('keystoreSeeds', this.#keystoreSeeds)

    if (shouldEmitUpdate) this.emitUpdate()

    return ids
  }

  async addSeed(keystoreSeed: KeystoreTempSeed) {
    await this.withStatus('addSeed', () => this.#addSeeds([keystoreSeed]), true)
  }

  /**
   * Adds the seeds and keys that were queued while the keystore was not ready to store
   * them yet (e.g. accounts synced from another device during onboarding, where the
   * device password is set afterwards).
   *
   * Everything runs sequentially, because internal and external keys are persisted
   * under the same storage key and would otherwise overwrite each other.
   */
  async #addQueuedKeysAndSeeds() {
    const hasQueuedData =
      !!this.#seedsToAddOnKeystoreReady.length ||
      !!this.#internalKeysToAddOnKeystoreReady.length ||
      !!this.#externalKeysToAddOnKeystoreReady.length ||
      !!this.#deviceSecretsToAddOnKeystoreReady.length

    if (!hasQueuedData) return

    const seedsToAdd = this.#seedsToAddOnKeystoreReady
    const internalKeysToAdd = this.#internalKeysToAddOnKeystoreReady
    const externalKeysToAdd = this.#externalKeysToAddOnKeystoreReady
    this.#seedsToAddOnKeystoreReady = []
    this.#internalKeysToAddOnKeystoreReady = []
    this.#externalKeysToAddOnKeystoreReady = []

    try {
      // Seeds first, so the keys can keep pointing to the seed they were derived from
      await this.#addSeeds(seedsToAdd, false)
      await this.#addKeys(internalKeysToAdd)
      await this.#addKeysExternallyStored(externalKeysToAdd)
      await this.#addQueuedDeviceSecrets()
    } catch (error: any) {
      this.emitError({
        level: 'major',
        message:
          'Something went wrong when saving your keys. Please try again or contact support if the problem persists.',
        error: error instanceof Error ? error : new Error('keystore: failed to add queued keys')
      })
    } finally {
      this.emitUpdate()
    }
  }

  async #updateSeed({
    id,
    label,
    passphraseLabel,
    hdPathTemplate,
    notBackedUp
  }: {
    id: KeystoreSeed['id']
    label?: KeystoreSeed['label']
    passphraseLabel?: KeystoreSeed['passphraseLabel']
    hdPathTemplate?: KeystoreSeed['hdPathTemplate']
    notBackedUp?: KeystoreSeed['notBackedUp']
  }) {
    if (!label && !passphraseLabel && !hdPathTemplate && notBackedUp === undefined) return

    const keystoreSeed = this.#keystoreSeeds.find((s) => s.id === id)
    if (!keystoreSeed) return

    if (label) keystoreSeed.label = label

    // Only a phrase added with a passphrase has one to name
    if (passphraseLabel && (keystoreSeed.seedPassphrase || keystoreSeed.passphraseFingerprint))
      keystoreSeed.passphraseLabel = passphraseLabel

    if (hdPathTemplate) keystoreSeed.hdPathTemplate = hdPathTemplate

    if (notBackedUp !== undefined) keystoreSeed.notBackedUp = notBackedUp

    const updatedKeystoreSeeds = this.#keystoreSeeds.map((s) =>
      s.id === keystoreSeed.id ? keystoreSeed : s
    )

    this.#keystoreSeeds = updatedKeystoreSeeds
    await this.#storage.set('keystoreSeeds', this.#keystoreSeeds)

    this.emitUpdate()
  }

  /**
   * With a `requestId`, replies once the change is stored, for a UI that waits for it and tells
   * the user about a failure itself.
   */
  async updateSeed(
    {
      id,
      label,
      passphraseLabel,
      hdPathTemplate,
      notBackedUp
    }: {
      id: KeystoreSeed['id']
      label?: KeystoreSeed['label']
      passphraseLabel?: KeystoreSeed['passphraseLabel']
      hdPathTemplate?: KeystoreSeed['hdPathTemplate']
      notBackedUp?: KeystoreSeed['notBackedUp']
    },
    requestId?: string
  ) {
    const update = () =>
      this.#updateSeed({ id, label, passphraseLabel, hdPathTemplate, notBackedUp })
    if (!requestId) {
      await this.withStatus('updateSeed', update, true)
      return
    }

    try {
      await update()
      this.#ui.message.sendUiMessage({ requestId, ok: true })
    } catch (error: any) {
      this.emitError({
        message: "Couldn't save the recovery phrase changes. Please try again.",
        level: 'silent',
        error: error instanceof Error ? error : new Error('keystore: updating the seed failed')
      })
      this.#ui.message.sendUiMessage({
        requestId,
        ok: false,
        error: error?.message || 'updateSeed failed'
      })
    }
  }

  /**
   * Whether it is the passphrase the phrase was added with (none for a phrase added without one).
   * Lets the user be told on the spot when they mistype a passphrase that isn't saved.
   */
  async isSeedPassphraseCorrect(id: KeystoreSeed['id'], seedPassphrase: string | null) {
    const savedSeed = await this.getSavedSeed(id)

    if (savedSeed.seedPassphrase) return savedSeed.seedPassphrase === seedPassphrase
    if (!savedSeed.passphraseFingerprint) return !seedPassphrase
    if (!seedPassphrase) return false

    return (
      getSeedMasterNode(savedSeed.seed, seedPassphrase).fingerprint ===
      savedSeed.passphraseFingerprint
    )
  }

  /**
   * Saves the passphrase of a phrase added without saving it, once the user chooses to. Returns
   * false, saving nothing, when it isn't the passphrase the phrase was added with.
   */
  async saveSeedPassphrase(id: KeystoreSeed['id'], seedPassphrase: string) {
    if (!(await this.isSeedPassphraseCorrect(id, seedPassphrase))) return false
    if (!this.#mainKey) throw new Error('keystore: not unlocked')

    const savedPassphrase = await encryptWithKey(
      this.#mainKey,
      new TextEncoder().encode(seedPassphrase)
    )
    this.#keystoreSeeds = this.#keystoreSeeds.map((s) =>
      s.id === id ? { ...s, seedPassphrase: savedPassphrase } : s
    )
    this.emitUpdate()

    await this.#storage.set('keystoreSeeds', this.#keystoreSeeds)
    return true
  }

  /**
   * Keeps a provider's key of a phrase whose passphrase isn't saved, derived with the one the user
   * entered, as the phrase alone can't derive it again. Called on adding its private account.
   * Any other phrase has it stored on first use instead - see `derivePrivacyKey`. Returns false,
   * storing nothing, when it isn't the passphrase the phrase was added with.
   */
  async storePrivacyKey(
    id: KeystoreSeed['id'],
    providerId: PrivacyProviderId,
    seedPassphrase: string
  ) {
    getPrivacyKeyScope(providerId)
    const { seed, passphraseFingerprint } = await this.getSavedSeed(id)
    // Derived once, as it is slow: its fingerprint checks the passphrase and the key comes from it
    const masterNode = getSeedMasterNode(seed, seedPassphrase)
    if (!passphraseFingerprint || masterNode.fingerprint !== passphraseFingerprint) return false

    await this.#storePrivacyNode(id, providerId, masterNode)
    return true
  }

  /**
   * Stores the provider's node (see `PrivacyKeyMaterial`), never the phrase's master node, which
   * would reach the user's EVM keys.
   */
  async #storePrivacyNode(
    id: KeystoreSeed['id'],
    providerId: PrivacyProviderId,
    masterNode: HDNodeWallet
  ) {
    if (!this.#mainKey) throw new Error('keystore: not unlocked')

    const material = encodePrivacyKeyMaterial(masterNode, getPrivacyKeyScope(providerId))
    const privacyKey = await encryptWithKey(this.#mainKey, material)
    material.fill(0)
    // In memory first, with no await since the seeds were read, so a write made meanwhile isn't lost
    this.#keystoreSeeds = this.#keystoreSeeds.map((s) =>
      s.id === id ? { ...s, privacyKeys: { ...s.privacyKeys, [providerId]: privacyKey } } : s
    )
    this.#unreadablePrivacyKeys.delete(getPrivacyRequestKey(id, providerId))

    await this.#storage.set('keystoreSeeds', this.#keystoreSeeds)
  }

  /**
   * Whether `derivePrivacyKey` can give the provider's keys of a phrase without asking the user:
   * its node is stored and readable, or the phrase derives it alone (no passphrase, or a saved
   * one). Otherwise the user has to add the account again with the passphrase. Reads no secret.
   */
  isPrivacyKeyAvailable(id: KeystoreSeed['id'], providerId: PrivacyProviderId): boolean {
    if (!isPrivacyProviderId(providerId)) return false

    const storedSeed = this.#keystoreSeeds.find((s) => s.id === id)
    if (!storedSeed) return false
    if (storedSeed.privacyKeys?.[providerId])
      return !this.#unreadablePrivacyKeys.has(getPrivacyRequestKey(id, providerId))

    return !storedSeed.passphraseFingerprint || !!storedSeed.seedPassphrase
  }

  /**
   * Drops a provider's stored key, once its account is removed - like a removed account's own
   * key. Re-adding the account asks for the passphrase again if it isn't saved.
   */
  async removePrivacyKey(id: KeystoreSeed['id'], providerId: PrivacyProviderId) {
    await this.initialLoadPromise
    getPrivacyKeyScope(providerId)
    this.#unreadablePrivacyKeys.delete(getPrivacyRequestKey(id, providerId))

    const hasStoredKey = (s: StoredKeystoreSeed) => s.id === id && !!s.privacyKeys?.[providerId]
    if (!this.#keystoreSeeds.some(hasStoredKey)) return

    this.#keystoreSeeds = this.#keystoreSeeds.map((s) => {
      if (!hasStoredKey(s)) return s

      const privacyKeys = { ...s.privacyKeys }
      delete privacyKeys[providerId]
      return { ...s, privacyKeys: Object.keys(privacyKeys).length ? privacyKeys : undefined }
    })

    await this.#storage.set('keystoreSeeds', this.#keystoreSeeds)
  }

  /**
   * Called once the user has gone through the reveal + confirm-words backup flow,
   * so the app stops prompting them to back this phrase up.
   */
  async markSeedAsBackedUp(id: KeystoreSeed['id']) {
    await this.updateSeed({ id, notBackedUp: false })
  }

  async deleteSeed(id: KeystoreSeed['id']) {
    await this.withStatus('deleteSeed', () => this.#deleteSeed(id))
  }

  async #deleteSeed(id: KeystoreSeed['id']) {
    await this.initialLoadPromise

    this.#keystoreSeeds = this.#keystoreSeeds.filter((s) => s.id !== id)
    await this.#storage.set('keystoreSeeds', this.#keystoreSeeds)

    this.emitUpdate()
  }

  async changeTempSeedHdPathTemplateIfNeeded(nextHdPathTemplate?: HD_PATH_TEMPLATE_TYPE) {
    if (!nextHdPathTemplate) return // should never happen

    await this.initialLoadPromise

    if (!this.isUnlocked) throw new Error('keystore: not unlocked')
    if (!this.#tempSeed) throw new Error('keystore: no temp seed at the moment')

    const isTheSameHdPathTemplate = this.#tempSeed.hdPathTemplate === nextHdPathTemplate
    if (isTheSameHdPathTemplate) return

    this.#tempSeed.hdPathTemplate = nextHdPathTemplate

    this.emitUpdate()
  }

  async #addKeysExternallyStored(keysToAdd: ExternalKey[]) {
    await this.initialLoadPromise

    if (!keysToAdd.length) return

    if (!this.isReadyToStoreKeys) {
      this.#externalKeysToAddOnKeystoreReady = [
        ...this.#externalKeysToAddOnKeystoreReady,
        ...keysToAdd
      ]

      return
    }

    // Strip out keys with duplicated private keys. One unique key is enough.
    const uniqueKeys: { addr: Key['addr']; type: Key['type'] }[] = []
    const uniqueKeysToAdd = keysToAdd.filter(({ addr, type }) => {
      if (uniqueKeys.some((x) => x.addr === addr && x.type === type)) {
        return false
      }

      uniqueKeys.push({ addr, type })
      return true
    })

    if (!uniqueKeysToAdd.length) return

    const keys = this.#keystoreKeys

    const newKeys = uniqueKeysToAdd
      .map(toStoredExternalKey)
      // No need to re-add keys that are already added (with the same type / device)
      .filter(({ addr, type }) => !keys.some((x) => x.addr === addr && x.type === type))

    if (!newKeys.length) return

    const nextKeys = [...keys, ...newKeys]

    this.#keystoreKeys = nextKeys
    await this.#storage.set('keystoreKeys', nextKeys)
  }

  async addKeysExternallyStored(keysToAdd: ExternalKey[]) {
    await this.withStatus(
      'addKeysExternallyStored',
      () => this.#addKeysExternallyStored(keysToAdd),
      true
    )
  }

  async #addKeys(keysToAdd: ReadyToAddKeys['internal']) {
    await this.initialLoadPromise
    if (!keysToAdd.length) return
    if (!this.isReadyToStoreKeys) {
      this.#internalKeysToAddOnKeystoreReady = [
        ...this.#internalKeysToAddOnKeystoreReady,
        ...keysToAdd
      ]
      return
    }

    if (this.#mainKey === null)
      throw new EmittableError({
        message: KEYSTORE_UNEXPECTED_ERROR_MESSAGE,
        level: 'major',
        error: new Error('keystore: needs to be unlocked')
      })

    // Strip out keys with duplicated private keys. One unique key is enough.
    const uniquePrivateKeysToAddSet = new Set()
    const uniqueKeysToAdd = keysToAdd.filter(({ privateKey }) => {
      if (!uniquePrivateKeysToAddSet.has(privateKey)) {
        uniquePrivateKeysToAddSet.add(privateKey)
        return true
      }
      return false
    })

    if (!uniqueKeysToAdd.length) return

    const keys = this.#keystoreKeys

    const newKeys: StoredKey[] = (
      await Promise.all(
        uniqueKeysToAdd.map(async ({ addr, type, label, privateKey, dedicatedToOneSA, meta }) => {
          privateKey = privateKey.substring(0, 2) === '0x' ? privateKey.substring(2) : privateKey

          // Set up the cipher
          return {
            addr,
            type,
            label,
            dedicatedToOneSA,
            privKey: await encryptWithKey(this.#mainKey!, aes.utils.hex.toBytes(privateKey)),
            meta
          }
        })
      )
    )
      // No need to re-add keys that are already added, private key never changes
      .filter(({ addr, type }) => !keys.some((x) => x.addr === addr && x.type === type))

    if (!newKeys.length) return

    const nextKeys = [...keys, ...newKeys]

    this.#keystoreKeys = nextKeys
    await this.#storage.set('keystoreKeys', nextKeys)
  }

  async addKeys(keysToAdd: ReadyToAddKeys['internal']) {
    await this.withStatus('addKeys', () => this.#addKeys(keysToAdd), true)
  }

  async removeKey(addr: Key['addr'], type: Key['type']) {
    await this.initialLoadPromise
    const removedKey = this.#removeKeyFromMemory(addr, type)
    await this.#storage.set('keystoreKeys', this.#keystoreKeys)
    await this.#removeUnusedDeviceSecret(removedKey)
  }

  /** Removes the key from memory only, and returns it */
  #removeKeyFromMemory(addr: Key['addr'], type: Key['type']): StoredKey {
    if (!this.isUnlocked)
      throw new EmittableError({
        message:
          'Extension not unlocked. Please try again or contact support if the problem persists.',
        level: 'major',
        error: new Error('keystore: not unlocked')
      })
    const keys = this.#keystoreKeys
    const keyToRemove = keys.find((x) => x.addr === addr && x.type === type)
    if (!keyToRemove)
      throw new EmittableError({
        message: KEYSTORE_UNEXPECTED_ERROR_MESSAGE,
        level: 'major',
        error: new Error(
          `keystore: trying to remove key that does not exist: address: ${addr}, type: ${type}`
        )
      })

    this.#keystoreKeys = keys.filter((key) => {
      const isMatching = key.addr === addr && key.type === type

      return !isMatching
    })

    return keyToRemove
  }

  /**
   * Removes a key on the user's request. The key is stored once for every account it signs
   * for, so they all lose it.
   */
  async deleteKey(addr: Key['addr'], type: Key['type']) {
    await this.withStatus('deleteKey', async () => {
      await this.initialLoadPromise
      const removedKey = this.#removeKeyFromMemory(addr, type)
      this.emitUpdate()
      await this.#storage.set('keystoreKeys', this.#keystoreKeys)
      await this.#removeUnusedDeviceSecret(removedKey)
    })
  }

  async exportKeyWithPasscode(keyAddress: Key['addr'], keyType: Key['type'], passphrase: string) {
    await this.initialLoadPromise
    if (this.#mainKey === null) throw new Error('keystore: needs to be unlocked')
    const keys = this.#keystoreKeys
    const storedKey = keys.find((x: StoredKey) => x.addr === keyAddress && x.type === keyType)

    if (!storedKey) throw new Error('keystore: key not found')
    if (storedKey.type !== 'internal') throw new Error('keystore: key does not have privateKey')

    const decryptedBytes = await decryptWithKey(this.#mainKey, storedKey.privKey)
    const decryptedPrivateKey = hexlify(decryptedBytes)
    const wallet = new Wallet(decryptedPrivateKey)
    const keyBackup = await wallet.encrypt(passphrase)
    return JSON.stringify(keyBackup)
  }

  async sendPrivateKeyToUi(keyAddress: string) {
    const decryptedPrivateKey = await this.#getPrivateKey(keyAddress)
    this.#ui.message.sendUiMessage({ privateKey: `0x${decryptedPrivateKey}` })
  }

  /**
   * Decrypt the private key encrypted with the main key,
   * encrypt it with a new salt and entropy to not leak the
   * main key's ones, and send it over with the salt and entropy
   * to the UI
   */
  async sendPasswordEncryptedPrivateKeyToUi(keyAddress: string, secret: string, entropy: string) {
    const decryptedPrivateKey = await this.#getPrivateKey(keyAddress)

    const entropyGenerator = new EntropyGenerator()
    const salt = entropyGenerator.generateRandomBytes(32, entropy)
    await wait(0) // a trick to prevent UI freeze while the CPU is busy
    const key = await this.#scryptAdapter.scrypt(getBytesForSecret(secret), salt, SCRYPT_PARAMS)
    await wait(0)
    const iv = entropyGenerator.generateRandomBytes(16, entropy)
    const derivedKey = key.slice(0, 16)
    const counter = new aes.Counter(iv)
    const aesCtr = new aes.ModeOfOperation.ctr(derivedKey, counter)
    const privateKey = aesCtr.encrypt(getBytes(`0x${decryptedPrivateKey}`))

    this.#ui.message.sendUiMessage({
      privateKey: hexlify(privateKey),
      salt: hexlify(salt),
      iv: hexlify(iv)
    })
  }

  /**
   * Decrypts an imported private key using the provided password (secret, salt, iv),
   * validates the decrypted key against the associated keys,
   * and sends the result to the UI.
   */
  async sendPasswordDecryptedPrivateKeyToUi(
    secret: string,
    key: string,
    salt: string,
    iv: string,
    associatedKeys: string[]
  ) {
    await this.initialLoadPromise
    const counter = new aes.Counter(getBytes(iv))
    const decryptKey = await this.#scryptAdapter.scrypt(
      getBytesForSecret(secret),
      getBytes(salt),
      SCRYPT_PARAMS
    )
    const derivedKey = decryptKey.slice(0, 16)
    const aesCtr = new aes.ModeOfOperation.ctr(derivedKey, counter)
    const decryptedBytes = aesCtr.decrypt(getBytes(key))
    const privateKey = `0x${aes.utils.hex.fromBytes(decryptedBytes)}`
    const addr = computeAddress(privateKey)

    if (!associatedKeys.includes(addr)) {
      this.errorMessage = 'Incorrect password. Please try again.'
      this.emitUpdate()
      return
    }

    this.#ui.message.sendUiMessage({ privateKey })
  }

  async sendSeedToUi(id: string) {
    const decrypted = await this.getSavedSeed(id)
    this.#ui.message.sendUiMessage({
      seed: decrypted.seed,
      seedPassphrase: decrypted.seedPassphrase
    })
  }

  async sendTempSeedToUi() {
    if (!this.#tempSeed) return

    this.#ui.message.sendUiMessage({ tempSeed: this.#tempSeed })
  }

  async #getPrivateKey(keyAddress: string): Promise<string> {
    await this.initialLoadPromise
    if (this.#mainKey === null) throw new Error('keystore: needs to be unlocked')
    const keys = this.#keystoreKeys

    const storedKey = keys.find((x: StoredKey) => x.addr === keyAddress && x.type === 'internal')
    if (!storedKey || storedKey.type !== 'internal' || !storedKey.privKey)
      throw new Error('keystore: key not found')

    const decryptedBytes = await decryptWithKey(this.#mainKey, storedKey.privKey)
    return aes.utils.hex.fromBytes(decryptedBytes)
  }

  /**
   * Export with public key encrypt
   *
   * @param keyAddress string - the address of the key you want to export
   * @param publicKey string - the public key, with which to asymmetrically encrypt it (used for key sync with other device's keystoreId)
   * @returns Encrypted
   */
  async exportKeyWithPublicKeyEncryption(
    keyAddress: string,
    publicKey: string
  ): Promise<Encrypted> {
    const decryptedPrivateKey = await this.#getPrivateKey(keyAddress)
    const result = await encryptWithPublicKey(publicKey, decryptedPrivateKey)

    return result
  }

  async importKeyWithPublicKeyEncryption(encryptedSk: Encrypted, dedicatedToOneSA: boolean) {
    if (this.#mainKey === null) throw new Error('keystore: needs to be unlocked')

    const exportedKey = await crypto.subtle.exportKey('raw', this.#mainKey)
    const privateKeyHex = hexlify(new Uint8Array(exportedKey))

    const privateKey: string = await decryptWithPrivateKey(privateKeyHex, encryptedSk)
    if (!privateKey) throw new Error('keystore: wrong encryptedSk or private key')

    const keyToAdd: {
      addr: Key['addr']
      label: string
      type: 'internal'
      privateKey: string
      dedicatedToOneSA: Key['dedicatedToOneSA']
      meta: InternalKey['meta']
    } = {
      addr: new Wallet(privateKey).address,
      privateKey,
      label: getDefaultKeyLabel(this.keys, 0),
      type: 'internal',
      dedicatedToOneSA,
      meta: {
        createdAt: new Date().getTime()
      }
    }

    await this.addKeys([keyToAdd])
  }

  /**
   * Collects everything another Ambire product needs in order to take over the given
   * keys: the keys themselves and the seeds they were derived from (still encrypted
   * with this device's main key), plus this device's main key wrapped with its password.
   * Nothing gets decrypted here, so this works even when the keystore is locked.
   *
   * `includeSeeds` is what the user chose on the confirmation screen: with it off the
   * keys still travel (so the accounts can sign on the other device), but the recovery
   * phrases they were derived from stay on this device.
   *
   * The main key goes along even when nothing encrypted is exported (hardware wallet keys
   * only, or no keys at all), so the other device always asks for this device's password.
   */
  async exportForSync(
    keyAddrs: Key['addr'][],
    includeSeeds: boolean = true
  ): Promise<Pick<AppDataSyncPayload, 'secret' | 'keys' | 'seeds'>> {
    await this.initialLoadPromise

    const secret = this.#keystoreSecrets.find((s) => s.id === 'password')
    if (!secret)
      throw new EmittableError({
        level: 'expected',
        message: 'Set a password for this device before syncing your accounts.',
        error: new Error('keystore: no password secret to sync with')
      })

    if (secret.aesEncrypted.cipherType !== CIPHER)
      throw new EmittableError({
        level: 'major',
        message:
          'Something went wrong when preparing your accounts for syncing. Please unlock the app again or contact support if the problem persists.',
        error: new Error('keystore: password secret not migrated to GCM yet')
      })

    const keys = this.#keystoreKeys.filter((key) => keyAddrs.includes(key.addr))
    const seedIds = new Set(keys.map(getKeySeedId).filter(Boolean))
    const seeds = includeSeeds
      ? this.#keystoreSeeds.filter((seed) => seedIds.has(seed.id)).map(getSyncedSeedFields)
      : []

    // Keys and seeds are migrated to GCM on unlock, so this should never happen. If it
    // does, fail here rather than on the other device, which would reject the payload
    const isEncryptedWithGCM = (payload: KeystoreEncryptedPayload) =>
      typeof payload !== 'string' && payload?.cipherType === CIPHER
    const hasNotMigratedPayload =
      keys.some((key) => key.type === 'internal' && !isEncryptedWithGCM(key.privKey)) ||
      seeds.some(
        (seed) =>
          !isEncryptedWithGCM(seed.seed) ||
          (!!seed.seedPassphrase && !isEncryptedWithGCM(seed.seedPassphrase))
      )

    if (hasNotMigratedPayload)
      throw new EmittableError({
        level: 'major',
        message: 'Something went wrong when preparing your accounts for syncing. Please try again.',
        error: new Error('keystore: keys or seeds not migrated to GCM yet')
      })

    return { secret, keys, seeds }
  }

  /**
   * Decrypts the keys and seeds exported by another Ambire product. The password of that
   * other device unwraps its main key, which is used only to decrypt the synced data in
   * memory. Nothing is stored here: the account picker holds what this returns until the
   * user adds the synced accounts, which stores it with this device's main key (see
   * `addSyncedSeeds`). The synced keys' `fromSeedId` point to the returned seeds' ids.
   *
   * Intentionally not wrapped in `withStatus` and lets errors propagate, because the
   * AppDataSyncController orchestrates the whole sync (and must not prepare the accounts if
   * this fails).
   *
   * The password is required even without anything encrypted in the payload (hardware
   * wallet keys only, or no keys at all), as unwrapping the main key is how the user
   * confirms the sync came from their other device.
   */
  async decryptSyncPayload(
    payload: AppDataSyncPayload,
    password: string
  ): Promise<{ keys: ReadyToAddKeys; seeds: SyncedSeed[] }> {
    await this.initialLoadPromise

    const { secret, keys, seeds } = payload
    if (secret.aesEncrypted.cipherType !== CIPHER)
      throw new Error('keystore: synced main key is not encrypted with GCM')

    const secretKey = await deriveSecret(this.#scryptAdapter, password, secret.scryptParams)
    // The exporting device's main key. Kept in this scope only, never persisted, and only
    // able to decrypt, so its bytes never reach this app.
    const exportedMainKey = await this.#unwrapSyncedMainKey(secretKey, secret.aesEncrypted)

    try {
      const syncedSeeds: SyncedSeed[] = []
      for (const seed of seeds) {
        const { seed: decryptedSeed, seedPassphrase } = await decryptStoredSeed(
          exportedMainKey,
          seed
        )

        syncedSeeds.push({
          id: seed.id,
          seed: decryptedSeed,
          seedPassphrase,
          // Saved on the other device, so it stays saved
          shouldSavePassphrase: !!seedPassphrase,
          // A passphrase that isn't saved doesn't travel, so its fingerprint comes instead
          passphraseFingerprint: seed.passphraseFingerprint,
          passphraseLabel: seed.passphraseLabel,
          hdPathTemplate: seed.hdPathTemplate,
          notBackedUp: seed.notBackedUp
        })
      }

      const syncedSeedIds = new Set(seeds.map(({ id }) => id))
      const internalKeys: ReadyToAddKeys['internal'] = []
      const externalKeys: ReadyToAddKeys['external'] = []

      for (const key of keys) {
        if (key.type !== 'internal') {
          externalKeys.push(key)
          continue
        }

        const { fromSeedId, ...restMeta } = key.meta

        internalKeys.push({
          addr: key.addr,
          type: 'internal',
          label: key.label,
          dedicatedToOneSA: key.dedicatedToOneSA,
          privateKey: hexlify(await decryptWithKey(exportedMainKey, key.privKey)),
          // Drop the reference if the seed didn't come along, so it doesn't dangle
          meta: fromSeedId && syncedSeedIds.has(fromSeedId) ? { ...restMeta, fromSeedId } : restMeta
        })
      }

      return { keys: { internal: internalKeys, external: externalKeys }, seeds: syncedSeeds }
    } finally {
      // Everything is decrypted by now, so the key derived from the other device's password
      // is of no further use and gets wiped. Its main key itself is a non-extractable handle
      // that goes out of scope with this method, so there are no bytes of it left to wipe
      secretKey.fill(0)
    }
  }

  /**
   * Stores the seeds a sync brought (see `decryptSyncPayload`) and returns the synced keys
   * linked to the ids the seeds are stored with, which differ from the other device's ones
   * when this device has a phrase already. Called before the keys are added, so the keys
   * can be linked to the seed they were derived from.
   */
  async addSyncedSeeds(
    seeds: SyncedSeed[],
    internalKeys: ReadyToAddKeys['internal']
  ): Promise<ReadyToAddKeys['internal']> {
    await this.initialLoadPromise

    const storedSeedIds: { [syncedSeedId: string]: StoredKeystoreSeed['id'] } = {}
    for (const seed of seeds) {
      storedSeedIds[seed.id] = await this.#storeSyncedSeed({ ...seed, isSynced: true })
    }
    this.emitUpdate()

    return internalKeys.map((key) => {
      const storedSeedId = key.meta.fromSeedId ? storedSeedIds[key.meta.fromSeedId] : undefined

      return storedSeedId ? { ...key, meta: { ...key.meta, fromSeedId: storedSeedId } } : key
    })
  }

  /**
   * Stores a synced seed, or queues it if the device password is not set yet
   * (onboarding). The keystore holds no seeds in that case, so the requested id is
   * guaranteed to be the one the seed ends up stored with.
   */
  async #storeSyncedSeed(
    seed: SeedToAdd & { id: StoredKeystoreSeed['id'] }
  ): Promise<StoredKeystoreSeed['id']> {
    if (!this.isReadyToStoreKeys || !this.#mainKey) {
      this.#seedsToAddOnKeystoreReady.push(seed)

      return seed.id
    }

    const [storedSeedId] = await this.#addSeeds([seed])

    return storedSeedId!
  }

  async getSigner(keyAddress: Key['addr'], keyType: Key['type']): Promise<KeystoreSignerInterface> {
    await this.initialLoadPromise
    const keys = this.#keystoreKeys
    const storedKey = keys.find((x: StoredKey) => x.addr === keyAddress && x.type === keyType)

    if (!storedKey) throw new Error('keystore: key not found')
    const { addr, type, label, dedicatedToOneSA, meta } = storedKey

    const key = {
      addr,
      type,
      label,
      dedicatedToOneSA,
      meta,
      isExternallyStored: type !== 'internal'
    }

    const SignerInitializer = this.#keystoreSigners[key.type]
    if (!SignerInitializer) throw new Error('keystore: unsupported signer type')

    if (key.type === 'internal') {
      if (!this.isUnlocked || !this.#mainKey) throw new Error('keystore: not unlocked')
      if (storedKey.type !== 'internal' || !storedKey.privKey)
        throw new Error('keystore: key does not have privateKey')

      const decryptedBytes = await decryptWithKey(this.#mainKey, storedKey.privKey)
      const decryptedPrivateKey = aes.utils.hex.fromBytes(decryptedBytes)

      // @ts-expect-error TODO: Figure out the correct type definition
      return new SignerInitializer(key, decryptedPrivateKey)
    }

    // @ts-expect-error TODO: Figure out the correct type definition
    return new SignerInitializer(key)
  }

  /**
   * Encrypts and saves the session of a paired GridPlus Lattice1 (the gridplus-sdk client
   * data), replacing the one saved before. It holds the key the Lattice was paired with, so it
   * stays encrypted and on this device - it is not part of the app data sync. Throws when
   * locked, for the Lattice controller to handle.
   */
  async saveLatticeSession(session: string) {
    await this.initialLoadPromise
    if (!session) throw new Error('keystore: no Lattice session to save')

    return this.#queueLatticeSessionChange(async () => {
      if (!this.isUnlocked || !this.#mainKey) throw new Error('keystore: not unlocked')

      const encrypted = await encryptWithKey(this.#mainKey, toUtf8Bytes(session))
      await this.#setLatticeSession({ version: LATTICE_SESSION_VERSION, encrypted })
    })
  }

  /**
   * The saved GridPlus Lattice1 session, decrypted, or null when there is none. A saved session
   * this app can't read (damaged, or saved by another version) is removed and reported, and
   * null is returned, so the user connects the Lattice again. Throws when locked.
   */
  async getLatticeSession(): Promise<string | null> {
    await this.initialLoadPromise
    // So a session that is being replaced or removed is never returned
    await this.#latticeSessionChanges
    if (!this.isUnlocked || !this.#mainKey) throw new Error('keystore: not unlocked')

    const storedSession = this.#latticeSession
    if (!storedSession) return null

    let failedStep = 'read the format of'
    try {
      const payload = getLatticeSessionPayload(storedSession)
      if (!payload) throw new Error('keystore: unsupported Lattice session format')

      failedStep = 'decrypt'
      const decrypted = await decryptWithKey(this.#mainKey, payload)
      failedStep = 'decode'
      return toUtf8String(decrypted)
    } catch {
      // The original error isn't reported, as the decoding ones can include the decrypted bytes
      this.emitError({
        level: 'silent',
        message: 'The saved Lattice1 connection could not be read, so it was removed.',
        error: new Error(`keystore: could not ${failedStep} the saved Lattice session`)
      })
      await this.#queueLatticeSessionChange(async () => {
        // A session saved meanwhile is a new one, not the one that couldn't be read
        if (this.#latticeSession !== storedSession) return

        await this.#setLatticeSession(null)
      })
      return null
    }
  }

  /**
   * Removes the saved GridPlus Lattice1 session, e.g. when the user connects another Lattice or
   * the pairing was removed on the device. Works when locked, as nothing gets decrypted.
   */
  async removeLatticeSession() {
    await this.initialLoadPromise

    return this.#queueLatticeSessionChange(() => this.#setLatticeSession(null))
  }

  /** Runs a change of the saved Lattice1 session after the ones called before it */
  #queueLatticeSessionChange(change: () => Promise<void>): Promise<void> {
    const result = this.#latticeSessionChanges.then(change)
    // The caller gets a failed change's error through `result`, while the queue moves on
    this.#latticeSessionChanges = result.catch(() => undefined)

    return result
  }

  async #setLatticeSession(session: StoredLatticeSession | null) {
    // In memory first, so a read made meanwhile already sees it
    this.#latticeSession = session

    if (!session) {
      await this.#storage.remove('keystoreLatticeSession')
      return
    }

    await this.#storage.set('keystoreLatticeSession', session)
  }

  /**
   * The key types that have a device secret saved, or waiting for the first password. E.g. the
   * Ambire Ice connect screen checks for `ambire` to know if it has to pair first.
   */
  get keyTypesWithDeviceSecrets(): ExternalKey['type'][] {
    const keyTypes = [...this.#deviceSecrets, ...this.#deviceSecretsToAddOnKeystoreReady].map(
      ({ keyType }) => keyType
    )

    return [...new Set(keyTypes)]
  }

  /**
   * Saves a secret a hardware wallet needs to stay connected to this app (e.g. the pairing of
   * an Ambire Ice), encrypted, in place of the one saved for that device before. The keystore
   * doesn't read it: the caller decides what's in it. Before the first password is set, it's
   * kept in memory and saved once the password is. Replies to `requestId` when the UI waits for
   * it. A failure is reported, and the caller then has to get the secret again.
   */
  async saveDeviceSecret(
    keyType: ExternalKey['type'],
    deviceId: string,
    secret: string,
    requestId?: string
  ) {
    try {
      await this.#saveDeviceSecret({ keyType, deviceId, secret })
      if (requestId) this.#ui.message.sendUiMessage({ requestId, ok: true })
    } catch (error: any) {
      const message = "Couldn't save the connection to your hardware wallet. Please try again."
      this.emitError({
        level: 'silent',
        message,
        error: error instanceof Error ? error : new Error('keystore: saving a device secret failed')
      })
      if (requestId) this.#ui.message.sendUiMessage({ requestId, ok: false, error: message })
    }
  }

  async #saveDeviceSecret(toAdd: DeviceSecretToAdd) {
    await this.initialLoadPromise
    if (!toAdd.keyType) throw new Error('keystore: no key type for the device secret')
    if (!toAdd.deviceId) throw new Error('keystore: no device id for the device secret')
    if (!toAdd.secret) throw new Error('keystore: no device secret to save')

    if (!this.isReadyToStoreKeys) {
      this.#deviceSecretsToAddOnKeystoreReady = [
        ...this.#deviceSecretsToAddOnKeystoreReady.filter((queued) => !isSameDevice(queued, toAdd)),
        toAdd
      ]
      this.emitUpdate()
      return
    }
    if (!this.#mainKey) throw new Error('keystore: not unlocked')

    const encrypted = await encryptWithKey(this.#mainKey, toUtf8Bytes(toAdd.secret))
    this.#deviceSecrets = [
      ...this.#deviceSecrets.filter((stored) => !isSameDevice(stored, toAdd)),
      {
        keyType: toAdd.keyType,
        deviceId: toAdd.deviceId,
        version: DEVICE_SECRET_VERSION,
        encrypted
      }
    ]
    this.emitUpdate()
    await this.#writeDeviceSecrets()
  }

  /**
   * The saved secrets of the devices of a key type, decrypted, and the ones waiting for the
   * first password. A saved secret this app can't read (damaged, or saved by another version)
   * is removed and reported, so that device has to be connected again. Throws when locked.
   */
  async getDeviceSecrets(keyType: ExternalKey['type']): Promise<string[]> {
    await this.initialLoadPromise
    const queuedSecrets = this.#deviceSecretsToAddOnKeystoreReady
      .filter((queued) => queued.keyType === keyType)
      .map(({ secret }) => secret)
    // Nothing can be saved before the first password, so only the queued ones exist
    if (!this.isReadyToStoreKeys) return queuedSecrets
    if (!this.#mainKey) throw new Error('keystore: not unlocked')

    const mainKey = this.#mainKey
    const secrets: string[] = []
    const unreadableEntries: StoredDeviceSecret[] = []
    for (const stored of this.#deviceSecrets.filter((entry) => entry.keyType === keyType)) {
      try {
        // `tryParseGcmPayload` throws when it looks encrypted but is malformed
        const payload =
          stored.version === DEVICE_SECRET_VERSION ? tryParseGcmPayload(stored.encrypted) : null
        if (!payload) throw new Error('keystore: unsupported device secret format')
        secrets.push(toUtf8String(await decryptWithKey(mainKey, payload)))
      } catch {
        // The original error isn't reported, as the decoding ones can include the decrypted bytes
        unreadableEntries.push(stored)
      }
    }

    if (unreadableEntries.length) {
      this.emitError({
        level: 'silent',
        message: 'A saved connection to your hardware wallet could not be read, so it was removed.',
        error: new Error('keystore: could not read a saved device secret')
      })
      // A secret saved meanwhile is a new entry, not the one that couldn't be read
      this.#deviceSecrets = this.#deviceSecrets.filter(
        (stored) => !unreadableEntries.includes(stored)
      )
      this.emitUpdate()
      await this.#writeDeviceSecrets()
    }

    return [...secrets, ...queuedSecrets]
  }

  /** Saves the device secrets saved before the first password was set */
  async #addQueuedDeviceSecrets() {
    for (const queued of this.#deviceSecretsToAddOnKeystoreReady) {
      await this.#saveDeviceSecret(queued)
      // Dropped from the queue only once saved, so it can be read all along. Unless a newer
      // secret was queued for that device meanwhile.
      this.#deviceSecretsToAddOnKeystoreReady = this.#deviceSecretsToAddOnKeystoreReady.filter(
        (entry) => entry !== queued
      )
    }
  }

  /**
   * Removes the secret of the device a removed key was on, once no key left is on that device.
   * A failure is only reported, as the key is removed anyway.
   */
  async #removeUnusedDeviceSecret(removedKey: StoredKey) {
    if (removedKey.type === 'internal') return

    const device = { keyType: removedKey.type, deviceId: removedKey.meta.deviceId }
    const isDeviceStillUsed = this.#keystoreKeys.some(
      (key) =>
        key.type !== 'internal' &&
        isSameDevice({ keyType: key.type, deviceId: key.meta.deviceId }, device)
    )
    if (isDeviceStillUsed) return

    await this.removeDeviceSecret(device.keyType, device.deviceId)
  }

  /**
   * Forgets the secret of a device, so it has to be connected from scratch next time (e.g. an
   * Ambire Ice is paired with a new code). Its keys stay. A failure is only reported.
   */
  async removeDeviceSecret(keyType: ExternalKey['type'], deviceId: string) {
    await this.initialLoadPromise
    const device = { keyType, deviceId }
    const isOtherDevice = (secret: Pick<StoredDeviceSecret, 'keyType' | 'deviceId'>) =>
      !isSameDevice(secret, device)
    const isSaved = !this.#deviceSecrets.every(isOtherDevice)
    if (!isSaved && this.#deviceSecretsToAddOnKeystoreReady.every(isOtherDevice)) return

    this.#deviceSecretsToAddOnKeystoreReady =
      this.#deviceSecretsToAddOnKeystoreReady.filter(isOtherDevice)
    this.#deviceSecrets = this.#deviceSecrets.filter(isOtherDevice)
    this.emitUpdate()
    if (!isSaved) return

    try {
      await this.#writeDeviceSecrets()
    } catch (error: any) {
      this.emitError({
        level: 'silent',
        message: 'Could not remove the saved connection to your hardware wallet.',
        error:
          error instanceof Error ? error : new Error('keystore: removing a device secret failed')
      })
    }
  }

  /** Stores `#deviceSecrets`, as it is once the writes called before are done */
  #writeDeviceSecrets(): Promise<void> {
    const result = this.#deviceSecretWrites.then(() =>
      this.#storage.set('keystoreDeviceSecrets', this.#deviceSecrets)
    )
    // The caller gets a failed write's error through `result`, while the queue moves on
    this.#deviceSecretWrites = result.catch(() => undefined)

    return result
  }

  async getSavedSeed(id: string): Promise<KeystoreSeed> {
    await this.initialLoadPromise

    if (!this.isUnlocked || !this.#mainKey) throw new Error('keystore: not unlocked')
    if (!this.#keystoreSeeds.length) throw new Error('keystore: no seed phrase added yet')

    const keystoreSeed = this.#keystoreSeeds.find((s) => s.id === id)

    if (!keystoreSeed) throw new Error(`keystore seed with id:${id} not found`)

    const { seed, seedPassphrase } = await decryptStoredSeed(this.#mainKey, keystoreSeed)
    const { label, passphraseFingerprint, passphraseLabel, hdPathTemplate, notBackedUp } =
      keystoreSeed

    // Picked rather than spread, so nothing else stored with the phrase (like `privacyKeys`)
    // travels further with it
    return {
      id,
      label,
      seed,
      seedPassphrase,
      passphraseFingerprint,
      passphraseLabel,
      hdPathTemplate,
      notBackedUp
    }
  }

  /**
   * Derives a recovery phrase's key for a privacy provider, so the phrase never reaches the
   * provider's SDK (e.g. `@kohaku-eth/privacy-pools`), whose bundled keystore would keep it.
   *
   * The path check is the security boundary: the SDK chooses the paths, so without it a bug or a
   * malicious bump could get the user's EVM keys. Only the provider's `isAllowedPath` passes.
   *
   * The keys always come from the provider's stored node, which a phrase that can derive it alone
   * (no passphrase, or a saved one) stores on first use - see `#getPrivacyNode`. A phrase whose
   * passphrase isn't saved has it stored on adding its account (see `storePrivacyKey`), as the
   * phrase alone can't derive it. Not cached here, so callers keep the key while unlocked - see
   * `createKohakuKeystore`.
   */
  async derivePrivacyKey(
    seedId: KeystoreSeed['id'],
    providerId: PrivacyProviderId,
    path: string
  ): Promise<Hex> {
    await this.initialLoadPromise

    if (!this.isUnlocked || !this.#mainKey) throw new Error('keystore: not unlocked')

    const scope = getPrivacyKeyScope(providerId)
    if (!scope.isAllowedPath(path))
      throw new Error(
        `keystore: refusing to derive a key outside the paths of ${providerId} (${path})`
      )

    const node = await this.#getPrivacyNode(seedId, providerId)
    return node.derivePath(getPathBelow(scope.rootPath, path)).privateKey as Hex
  }

  /** `#readOrStorePrivacyNode`, run once at a time per phrase and provider. */
  #getPrivacyNode(seedId: KeystoreSeed['id'], providerId: PrivacyProviderId) {
    const requestKey = getPrivacyRequestKey(seedId, providerId)
    const pending = this.#privacyNodeRequests.get(requestKey)
    if (pending) return pending

    const request = this.#readOrStorePrivacyNode(seedId, providerId).finally(() => {
      this.#privacyNodeRequests.delete(requestKey)
    })
    this.#privacyNodeRequests.set(requestKey, request)

    return request
  }

  /**
   * The provider's stored node of a phrase. Stored now when missing, for accounts added before
   * every phrase kept it, or when it can't be read - but only if the phrase derives it alone.
   * Otherwise the user adds the account again with the passphrase - see `isPrivacyKeyAvailable`.
   */
  async #readOrStorePrivacyNode(
    seedId: KeystoreSeed['id'],
    providerId: PrivacyProviderId
  ): Promise<HDNodeWallet> {
    const scope = getPrivacyKeyScope(providerId)
    const requestKey = getPrivacyRequestKey(seedId, providerId)
    const storedKey = this.#keystoreSeeds.find((s) => s.id === seedId)?.privacyKeys?.[providerId]
    if (storedKey && !this.#unreadablePrivacyKeys.has(requestKey)) {
      try {
        return await this.#readPrivacyNode(storedKey, scope)
      } catch (error: any) {
        // Fails the same however often it is read, so it isn't read again and the phrase stores
        // it again below, if it can
        this.#unreadablePrivacyKeys.add(requestKey)
        this.emitError({
          level: 'silent',
          message: 'Could not read the key of a private account.',
          error:
            error instanceof Error ? error : new Error('keystore: reading a privacy key failed')
        })
      }
    }

    const { seed, seedPassphrase, passphraseFingerprint } = await this.getSavedSeed(seedId)
    if (passphraseFingerprint && !seedPassphrase)
      throw new Error(
        `keystore: the passphrase is not saved and no readable ${providerId} key is stored`
      )

    const masterNode = getSeedMasterNode(seed, seedPassphrase)
    await this.#storePrivacyNode(seedId, providerId, masterNode)

    return masterNode.derivePath(scope.rootPath)
  }

  async #readPrivacyNode(storedKey: AESGCMEncrypted, scope: PrivacyKeyScope) {
    if (!this.#mainKey) throw new Error('keystore: not unlocked')
    // Never the legacy AES-CTR, which isn't authenticated: no privacy key was ever stored with it
    if (!tryParseGcmPayload(storedKey))
      throw new Error('keystore: the stored privacy key is not AES-GCM encrypted')

    const material = await decryptWithKey(this.#mainKey, storedKey)
    try {
      return decodePrivacyKeyNode(material, scope)
    } finally {
      material.fill(0)
    }
  }

  async #changeKeystorePassword(newSecret: string, oldSecret?: string, extraEntropy?: string) {
    await this.initialLoadPromise

    // In the case the user wants to change their device password,
    // they should also provide the previous password (oldSecret).
    //
    // However, in the case of KeyStore recovery, the user may have already forgotten the password,
    // but the Keystore is already unlocked with the recovery secret.
    // Therefore, in the last case, we can't provide the oldSecret, and we should not validate it.
    //
    // However, there is one problem if we leave it that way:
    //
    //     1. If the user recovers and unlocks the Keystore.
    //     2. But doesn't enter a new 'password' in the recovery flow (just closes the tab).
    //     3. And later decides to change the old password from Settings.
    //     4. Then they would not be able to do it because they don't know the old password.
    //
    // We are going to discuss it in the next meeting, but for now, we are leaving it as it is.
    // The long-term solution would be to refactor EmailVault recovery logic
    // and not unlock the Keystore with the recovery secret unless the user provides a new passphrase.
    if (oldSecret) await this.#unlockWithSecret('password', oldSecret)

    if (!this.isUnlocked)
      throw new EmittableError({
        message: 'App not unlocked. Please try again or contact support if the problem persists.',
        level: 'major',
        error: new Error('keystore: not unlocked')
      })

    await this.#removeSecret('password')
    await this.#addSecret('password', newSecret, extraEntropy, true)
  }

  async changeKeystorePassword(newSecret: string, oldSecret?: string, extraEntropy?: string) {
    await this.withStatus('changeKeystorePassword', () =>
      this.#changeKeystorePassword(newSecret, oldSecret, extraEntropy)
    )
  }

  async updateKeyPreferences(
    keys: { addr: Key['addr']; type: Key['type']; preferences: KeyPreferences }[]
  ) {
    await this.withStatus('updateKeyPreferences', async () => this.#updateKeyPreferences(keys))
  }

  async #updateKeyPreferences(
    keys: { addr: Key['addr']; type: Key['type']; preferences: KeyPreferences }[]
  ) {
    this.#keystoreKeys = this.#keystoreKeys.map((keystoreKey) => {
      const key = keys.find((k) => k.addr === keystoreKey.addr && k.type === keystoreKey.type)

      if (!key) return keystoreKey

      return { ...keystoreKey, ...key.preferences }
    })
    await this.#storage.set('keystoreKeys', this.#keystoreKeys)
    this.emitUpdate()
  }

  /**
   * Records the model of the hardware wallet a key is on, once the device confirmed it holds
   * the key. Only fills in a model that is missing or 'unknown' (e.g. Ledger keys imported on
   * mobile before it stored the model): a known one is kept, as the same seed can be on two devices.
   */
  async updateUnknownKeyDeviceModel({
    addr,
    type,
    deviceModel
  }: {
    addr: Key['addr']
    type: ExternalKey['type']
    deviceModel: string
  }) {
    try {
      await this.initialLoadPromise
      if (!deviceModel || deviceModel === UNKNOWN_DEVICE_MODEL) return

      const storedKey = this.#keystoreKeys.find((k) => k.addr === addr && k.type === type)
      if (!storedKey || storedKey.privKey !== null) return
      // A PQ1 key always stores its model ('pq1')
      if (storedKey.type === 'pq1') return
      if (storedKey.meta.deviceModel && storedKey.meta.deviceModel !== UNKNOWN_DEVICE_MODEL) return

      this.#keystoreKeys = this.#keystoreKeys.map((k) =>
        k === storedKey ? { ...storedKey, meta: { ...storedKey.meta, deviceModel } } : k
      )
      this.emitUpdate()
      await this.#storage.set('keystoreKeys', this.#keystoreKeys)
    } catch (error: any) {
      this.emitError({
        level: 'silent',
        message: 'Failed to update the device model of a hardware wallet key',
        error
      })
    }
  }

  resetErrorState() {
    this.errorMessage = ''
    this.emitUpdate()
  }

  get hasPasswordSecret() {
    return this.#keystoreSecrets.some((x) => x.id === 'password')
  }

  get hasBiometricsSecret() {
    return this.#keystoreSecrets.some((x) => x.id === 'biometrics')
  }

  /**
   * Whether the user must unlock with their password instead of biometrics, because the
   * password secret still awaits its AES-GCM migration. A secret can only be migrated by
   * unlocking with it, so unlocking with biometrics leaves the password secret on the legacy
   * cipher.
   */
  get isPasswordUnlockRequired() {
    if (!this.hasBiometricsSecret) return false

    const passwordSecret = this.#keystoreSecrets.find((x) => x.id === 'password')

    return !!passwordSecret && passwordSecret.aesEncrypted.cipherType !== CIPHER
  }

  get hasKeystoreTempSeed() {
    return !!this.#tempSeed
  }

  /**
   * The imported keys that sign for the account. Pass the account's states by network for a
   * Safe, as its owners can change after it's created, see `getSigningKeyAddrs`
   */
  getAccountKeys(acc: Account, accountNetworkStates?: AccountStates[string]): Key[] {
    const signingKeyAddrs = getSigningKeyAddrs(acc, accountNetworkStates)

    return this.keys.filter((key) => signingKeyAddrs.includes(key.addr))
  }

  getFeePayerKey(
    accountAddr: Account['addr'],
    paidByKeyAddr: Key['addr'],
    paidByKeyType?: Key['type']
  ): Key | Error {
    const feePayerKeys = this.keys.filter((key) => key.addr === paidByKeyAddr)
    // A private key pays on its own, so it is the default, like it is for signing
    let feePayerKey = feePayerKeys.find((key) => key.type === 'internal') ?? feePayerKeys[0]

    if (paidByKeyType) {
      feePayerKey = feePayerKeys.find((key) => key.type === paidByKeyType) || feePayerKey
    }

    if (!feePayerKey) {
      const missingKeyAddr = shortenAddress(paidByKeyAddr, 13)
      const accAddr = shortenAddress(accountAddr, 13)
      return new Error(
        `Key with address ${missingKeyAddr} for account with address ${accAddr} not found. 'Please try again or contact support if the problem persists.'`
      )
    }

    return feePayerKey
  }

  isKeyIteratorInitializedWithTempSeed(keyIterator?: KeyIterator | null) {
    if (!this.#tempSeed || !keyIterator || keyIterator.subType !== 'seed') return false

    return (
      !!keyIterator.isSeedMatching &&
      keyIterator.isSeedMatching(this.#tempSeed.seed, this.#tempSeed.seedPassphrase ?? null)
    )
  }

  async getKeystoreSeed(keyIterator?: KeyIterator | null): Promise<StoredKeystoreSeed | null> {
    if (!keyIterator || keyIterator.subType !== 'seed' || !keyIterator.isSeedMatching) return null

    for (const storedSeed of this.#keystoreSeeds) {
      const decryptedStoredSeed = await this.getSavedSeed(storedSeed.id)
      const { passphraseFingerprint } = storedSeed

      // A passphrase that isn't saved is known only by its fingerprint
      const isMatching =
        passphraseFingerprint && !decryptedStoredSeed.seedPassphrase
          ? !!keyIterator.isSeedMatchingFingerprint?.(
              decryptedStoredSeed.seed,
              passphraseFingerprint
            )
          : keyIterator.isSeedMatching(
              decryptedStoredSeed.seed,
              decryptedStoredSeed.seedPassphrase ?? null
            )
      if (!isMatching) continue

      return storedSeed
    }

    return null
  }

  async updateKeystoreKeys() {
    const keystoreKeys = await this.#storage.get('keystoreKeys', [])
    this.#keystoreKeys = keystoreKeys

    this.emitUpdate()
  }

  decryptMessage = async ({
    encryptedMessage,
    keyAddr,
    keyType
  }: {
    encryptedMessage: string
    keyAddr: Key['addr']
    keyType: Key['type']
  }) => {
    const signer = await this.getSigner(keyAddr, keyType)
    if (!signer.decrypt)
      throw new Error(
        `This account uses a key type (${keyType}) that does not support getting encryption public key.`
      )

    try {
      return signer.decrypt(encryptedMessage)
    } catch (e) {
      const message = `Failed to decrypt message. Error details: <${e}>`
      throw new EmittableError({ message, level: 'major', error: new Error(`keystore: ${e}`) })
    }
  }

  sendDecryptedMessageToUi = async ({
    encryptedMessage,
    keyAddr,
    keyType
  }: {
    encryptedMessage: string
    keyAddr: Key['addr']
    keyType: Key['type']
  }) => {
    const decryptedMessage = await this.decryptMessage({
      encryptedMessage,
      keyAddr,
      keyType
    })

    this.#ui.message.sendUiMessage({ decryptedMessage })
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      // includes the getters in the stringified instance
      isUnlocked: this.isUnlocked,
      keys: this.keys,
      unsupportedKeys: this.unsupportedKeys,
      seeds: this.seeds,
      hasPasswordSecret: this.hasPasswordSecret,
      hasBiometricsSecret: this.hasBiometricsSecret,
      isPasswordUnlockRequired: this.isPasswordUnlockRequired,
      hasKeystoreTempSeed: this.hasKeystoreTempSeed,
      hasTempSeed: this.hasTempSeed,
      isReadyToStoreKeys: this.isReadyToStoreKeys,
      keyTypesWithDeviceSecrets: this.keyTypesWithDeviceSecrets
    }
  }
}
