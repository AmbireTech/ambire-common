import {
  getCreate2Address,
  hexlify,
  isAddress,
  isHexString,
  keccak256,
  toUtf8Bytes,
  toUtf8String
} from 'ethers'
import { gzip, Inflate } from 'pako'

import { FeatureFlags } from '../../consts/featureFlags'
import { Account } from '../../interfaces/account'
import { Contacts } from '../../interfaces/addressBook'
import {
  MainKeyEncryptedWithSecret,
  StoredKey,
  StoredKeystoreSeed
} from '../../interfaces/keystore'
import { Network } from '../../interfaces/network'
import { CIPHER, SCRYPT_PARAMS, tryParseGcmPayload } from '../keystore/keystore'
import { sanityCheckImportantNetworkProperties } from '../networks/networks'
import { parse, stringify } from '../richJson/richJson'

/**
 * The UR type used to transport the app data sync payload over animated QR codes.
 * Kept from when only accounts were synced, so that older app versions can still read it.
 */
export const APP_DATA_SYNC_UR_TYPE = 'ambire-account-sync'

/**
 * 3 may carry a recovery phrase whose passphrase is not saved, known by its fingerprint, which an
 * older app would take for a phrase without a passphrase. Used only when such a phrase is synced,
 * so an older app keeps syncing everything else - see `getAppDataSyncPayloadVersion`.
 */
export const APP_DATA_SYNC_PAYLOAD_VERSION = 3
/**
 * 2 added the settings, networks and contacts and allowed syncing no accounts at all. An older
 * app rejects it rather than taking the accounts and silently dropping the rest.
 */
const SAVED_PASSPHRASES_ONLY_PAYLOAD_VERSION = 2
/** Accounts and their keys only, which every version of the payload still holds the same way */
const ACCOUNTS_ONLY_PAYLOAD_VERSION = 1

/** Thrown for a payload exported by a newer app, so the user can be told to update this one */
export class AppDataSyncNewerVersionError extends Error {
  constructor(version: number) {
    super(`appDataSync: payload version ${version} is newer than this app supports`)
    this.name = 'AppDataSyncNewerVersionError'
  }
}

/**
 * Settings that the products share: the privacy opt-outs kept in ambire-common and the
 * ones each app keeps on its own (like the theme), which the app applies itself.
 */
export type AppDataSyncSettings = {
  featureFlags: Partial<FeatureFlags>
  /**
   * Whether the features added in later versions start off
   * (`FeatureFlagsController.newFeaturesOff`), under the name the older versions read: they had
   * it and max privacy as one setting. Missing in the payloads of the versions before it was synced
   */
  maxPrivacy?: boolean
  /**
   * Whether max privacy is on (`FeatureFlagsController.maxPrivacy`). Missing in the payloads of the
   * versions that had it and the new features as one setting, which have it in `maxPrivacy`
   */
  isMaxPrivacyOn?: boolean
  disabledSwapProviderIds: string[]
  /** Name services turned off (`DomainsController.disabledNameServiceIds`). Missing in older payloads */
  disabledNameServiceIds?: string[]
  app: { [key: string]: string | boolean }
}

/** What else, besides the selected accounts, the user chose to send to the other product */
export type AppDataSyncExportOptions = {
  includeSeeds: boolean
  /** The app's own settings, present only when the user chose to sync the settings */
  appSettings?: AppDataSyncSettings['app']
  includeNetworks: boolean
  includeContacts: boolean
}

/**
 * Everything needed to move accounts (and the keys controlling them) from one
 * Ambire product to another. Sensitive data travels exactly as it is stored:
 * private keys and seeds stay encrypted with the exporting device's main key,
 * which itself travels wrapped with the exporting device's password (`secret`).
 * The importing device unwraps the main key with that password, decrypts and
 * re-encrypts everything with its own main key.
 */
export type AppDataSyncPayload = {
  v:
    | typeof APP_DATA_SYNC_PAYLOAD_VERSION
    | typeof SAVED_PASSPHRASES_ONLY_PAYLOAD_VERSION
    | typeof ACCOUNTS_ONLY_PAYLOAD_VERSION
  /**
   * Always present, even with nothing encrypted to sync, because unlocking it is how the
   * importing device confirms the user knows the exporting device's password
   */
  secret: MainKeyEncryptedWithSecret
  /** Empty when the user synced only the settings, networks or Address Book */
  accounts: Account[]
  keys: StoredKey[]
  seeds: StoredKeystoreSeed[]
  /** Missing when the user did not choose to sync the settings */
  settings?: AppDataSyncSettings
  /** Missing when the user did not choose to sync the networks */
  networks?: Network[]
  /** The manually added contacts. Missing when the user did not choose to sync them */
  contacts?: Contacts
}

/**
 * The keys that travel along with the selected accounts. A Safe's owners are accounts
 * of their own, so their keys travel only if the user selected those accounts as well.
 */
export const getAppDataSyncKeyAddrs = (accounts: Account[]): Account['associatedKeys'] =>
  Array.from(
    new Set(
      accounts
        .filter((account) => !account.safeCreation)
        .flatMap((account) => account.associatedKeys)
    )
  )

const requireGcmPayload = (payload: any, what: string) => {
  if (!tryParseGcmPayload(payload))
    throw new Error(`appDataSync: ${what} is not encrypted with ${CIPHER}`)
}

const validateSecret = (secret: any) => {
  if (!secret || secret.id !== 'password')
    throw new Error('appDataSync: missing the password protected main key')

  // Deriving the key allocates 128 * N * r bytes, so the scanned params are pinned to the
  // ones every Ambire product uses, instead of letting a hostile QR code ask for gigabytes
  const { salt, N, r, p, dkLen } = secret.scryptParams || {}
  const hasValidScryptParams =
    typeof salt === 'string' &&
    N === SCRYPT_PARAMS.N &&
    r === SCRYPT_PARAMS.r &&
    p === SCRYPT_PARAMS.p &&
    dkLen === SCRYPT_PARAMS.dkLen
  if (!hasValidScryptParams) throw new Error('appDataSync: invalid scrypt params')

  requireGcmPayload(secret.aesEncrypted, 'the main key')
}

/**
 * Recomputes the address the factory deploys for the scanned bytecode, the same way the
 * AccountPicker does for linked accounts, so a scanned account cannot claim to be an
 * address it isn't. Safe accounts are left out, because deriving their address needs the
 * factory's proxy creation code, which is only available over an RPC call.
 */
const validateAccountCreation = (account: any) => {
  const { factoryAddr, bytecode, salt } = account.creation
  if (!isAddress(factoryAddr) || !isHexString(bytecode) || !isHexString(salt, 32))
    throw new Error(`appDataSync: invalid creation data for account ${account.addr}`)

  if (
    getCreate2Address(factoryAddr, salt, keccak256(bytecode)).toLowerCase() !==
    account.addr.toLowerCase()
  )
    throw new Error(`appDataSync: account ${account.addr} does not match its creation data`)
}

const isPrivilege = (privilege: any) =>
  Array.isArray(privilege) && isAddress(privilege[0]) && isHexString(privilege[1])

const validateAccounts = (accounts: any) => {
  if (!Array.isArray(accounts)) throw new Error('appDataSync: invalid accounts')

  accounts.forEach((account) => {
    if (!account || !isAddress(account.addr)) throw new Error('appDataSync: invalid account addr')
    if (!Array.isArray(account.associatedKeys) || !account.associatedKeys.every(isAddress))
      throw new Error('appDataSync: invalid account associatedKeys')
    if (!Array.isArray(account.initialPrivileges) || !account.initialPrivileges.every(isPrivilege))
      throw new Error('appDataSync: invalid account initialPrivileges')
    if (!account.preferences?.label) throw new Error('appDataSync: invalid account preferences')

    if (account.creation) return validateAccountCreation(account)

    // An EOA is controlled by its own address only, so anything else means the scanned
    // account was tampered with. Safe accounts have no `creation`, but do list their owners
    if (
      !account.safeCreation &&
      (account.associatedKeys.length !== 1 ||
        account.associatedKeys[0].toLowerCase() !== account.addr.toLowerCase())
    )
      throw new Error(`appDataSync: account ${account.addr} has unexpected associatedKeys`)
  })
}

const validateKeys = (keys: any) => {
  if (!Array.isArray(keys)) throw new Error('appDataSync: invalid keys')

  keys.forEach((key) => {
    if (!key || !isAddress(key.addr)) throw new Error('appDataSync: invalid key addr')
    if (typeof key.type !== 'string') throw new Error('appDataSync: invalid key type')

    if (key.type === 'internal') return requireGcmPayload(key.privKey, `key ${key.addr}`)
    // External keys are stored on the hardware device, so there is nothing to encrypt
    if (key.privKey !== null) throw new Error(`appDataSync: external key ${key.addr} has a privKey`)
  })
}

const validateSeeds = (seeds: any) => {
  if (!Array.isArray(seeds)) throw new Error('appDataSync: invalid seeds')

  seeds.forEach((seed) => {
    if (!seed?.id) throw new Error('appDataSync: invalid seed id')
    requireGcmPayload(seed.seed, `seed ${seed.id}`)
    if (seed.seedPassphrase) requireGcmPayload(seed.seedPassphrase, `seed passphrase ${seed.id}`)

    if (seed.passphraseFingerprint === undefined) return
    // A BIP32 fingerprint is 4 bytes
    if (!isHexString(seed.passphraseFingerprint, 4))
      throw new Error(`appDataSync: invalid passphrase fingerprint of seed ${seed.id}`)
  })
}

const isPlainObject = (value: any) => !!value && typeof value === 'object' && !Array.isArray(value)

const validateSettings = (settings: any) => {
  if (settings === undefined) return
  if (!isPlainObject(settings)) throw new Error('appDataSync: invalid settings')

  const {
    featureFlags,
    maxPrivacy,
    isMaxPrivacyOn,
    disabledSwapProviderIds,
    disabledNameServiceIds,
    app
  } = settings
  if (
    !isPlainObject(featureFlags) ||
    !Object.values(featureFlags).every((v) => typeof v === 'boolean')
  )
    throw new Error('appDataSync: invalid feature flags')
  if (maxPrivacy !== undefined && typeof maxPrivacy !== 'boolean')
    throw new Error('appDataSync: invalid max privacy')
  if (isMaxPrivacyOn !== undefined && typeof isMaxPrivacyOn !== 'boolean')
    throw new Error('appDataSync: invalid max privacy state')
  if (
    !Array.isArray(disabledSwapProviderIds) ||
    !disabledSwapProviderIds.every((id) => typeof id === 'string')
  )
    throw new Error('appDataSync: invalid disabled swap providers')
  if (
    disabledNameServiceIds !== undefined &&
    (!Array.isArray(disabledNameServiceIds) ||
      !disabledNameServiceIds.every((id) => typeof id === 'string'))
  )
    throw new Error('appDataSync: invalid disabled name services')
  if (
    !isPlainObject(app) ||
    !Object.values(app).every((v) => typeof v === 'string' || typeof v === 'boolean')
  )
    throw new Error('appDataSync: invalid app settings')
}

const validateNetworks = (networks: any) => {
  if (networks === undefined) return
  if (!Array.isArray(networks) || !networks.every(sanityCheckImportantNetworkProperties))
    throw new Error('appDataSync: invalid networks')
}

const validateContacts = (contacts: any) => {
  if (contacts === undefined) return
  if (!Array.isArray(contacts)) throw new Error('appDataSync: invalid contacts')

  contacts.forEach((contact) => {
    if (!contact || !isAddress(contact.address))
      throw new Error('appDataSync: invalid contact address')
    if (typeof contact.name !== 'string' || !contact.name.trim())
      throw new Error(`appDataSync: invalid name of contact ${contact.address}`)
  })
}

/**
 * A payload takes a few hundred bytes per account, so this leaves room for far more
 * accounts than anyone holds, while keeping a hostile QR code from inflating into
 * gigabytes of memory in the background.
 */
const MAX_DECOMPRESSED_PAYLOAD_SIZE = 2 * 1024 * 1024

/**
 * Inflates the scanned bytes, giving up as soon as they expand past what a sync payload
 * could ever be, instead of allocating whatever the compressed data asks for.
 */
const decompress = (bytes: Uint8Array): Uint8Array => {
  const inflate = new Inflate()
  const chunks: Uint8Array[] = []
  let size = 0

  // pako has no way to abort a stream, so oversized chunks are counted and dropped
  // (which keeps the memory flat) and the whole stream is rejected afterwards
  inflate.onData = (chunk: Uint8Array) => {
    size += chunk.length
    if (size <= MAX_DECOMPRESSED_PAYLOAD_SIZE) chunks.push(chunk)
  }

  inflate.push(bytes, true)

  if (inflate.err) throw new Error(`appDataSync: failed to decompress the payload: ${inflate.msg}`)
  if (size > MAX_DECOMPRESSED_PAYLOAD_SIZE)
    throw new Error('appDataSync: the payload is too large to be a sync payload')

  const decompressed = new Uint8Array(size)
  let offset = 0
  chunks.forEach((chunk) => {
    decompressed.set(chunk, offset)
    offset += chunk.length
  })

  return decompressed
}

/** The lowest version that holds the synced seeds, so that older apps can still read the rest */
export const getAppDataSyncPayloadVersion = (
  seeds: Pick<StoredKeystoreSeed, 'seedPassphrase' | 'passphraseFingerprint'>[]
): AppDataSyncPayload['v'] =>
  seeds.some((seed) => !!seed.passphraseFingerprint && !seed.seedPassphrase)
    ? APP_DATA_SYNC_PAYLOAD_VERSION
    : SAVED_PASSPHRASES_ONLY_PAYLOAD_VERSION

/**
 * Serializes the payload to the hex encoded bytes carried by the animated QR codes.
 * Gzipped first, because JSON full of hex strings compresses 3x or better, and every
 * byte saved is one less QR frame the other device has to catch. Rich JSON, because
 * the networks hold bigints.
 */
export const serializeAppDataSyncPayload = (payload: AppDataSyncPayload): string => {
  // Older app versions reject the whole payload if a network has no explorer URL string
  const networks = payload.networks?.map((network) => ({
    ...network,
    explorerUrl: network.explorerUrl ?? ''
  }))

  return hexlify(gzip(toUtf8Bytes(stringify({ ...payload, ...(networks && { networks }) }))))
}

/**
 * Parses and validates the bytes assembled from the scanned animated QR codes.
 * Throws if the payload is incomplete, tampered with or produced by an
 * incompatible (newer) app version.
 */
export const parseAppDataSyncPayload = (bytes: Uint8Array): AppDataSyncPayload => {
  // Left to throw on its own, so that a corrupt stream and an oversized one stay
  // distinguishable from data that decompressed fine but isn't a sync payload
  const decompressed = decompress(bytes)

  let payload: any
  try {
    payload = parse(toUtf8String(decompressed))
  } catch {
    throw new Error('appDataSync: the scanned data is not a valid sync payload')
  }

  if (Number.isInteger(payload?.v) && payload.v > APP_DATA_SYNC_PAYLOAD_VERSION)
    throw new AppDataSyncNewerVersionError(payload.v)
  if (
    payload?.v !== APP_DATA_SYNC_PAYLOAD_VERSION &&
    payload?.v !== SAVED_PASSPHRASES_ONLY_PAYLOAD_VERSION &&
    payload?.v !== ACCOUNTS_ONLY_PAYLOAD_VERSION
  )
    throw new Error(`appDataSync: unsupported payload version ${payload?.v}`)

  validateAccounts(payload.accounts)
  validateKeys(payload.keys)
  validateSeeds(payload.seeds)
  validateSecret(payload.secret)
  validateSettings(payload.settings)
  validateNetworks(payload.networks)
  validateContacts(payload.contacts)

  const hasSomethingToSync =
    !!payload.accounts.length || !!payload.settings || !!payload.networks || !!payload.contacts
  if (!hasSomethingToSync) throw new Error('appDataSync: nothing to sync in the payload')

  return payload
}
