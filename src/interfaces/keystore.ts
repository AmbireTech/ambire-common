import { JsonRpcProvider, Transaction, TypedDataField } from 'ethers'

import { EIP7702Auth } from '../consts/7702'
import { HD_PATH_TEMPLATE_TYPE } from '../consts/derivation'
// TODO: Handle better to prevent dep cycle
import { GasFeePayment } from '../libs/accountOp/accountOp'
// TODO: Handle better to prevent dep cycle
import { Call } from '../libs/accountOp/types'
import { getHdPathFromTemplate } from '../utils/hdPath'
import { Account } from './account'
import { ControllerInterface } from './controller'
import { Hex } from './hex'
import { Network } from './network'
import { PrivacyProviderId } from './privateAccount'
import { EIP7702Signature } from './signatures'
// TODO: Handle better to prevent dep cycle
import { TypedMessageUserRequest } from './userRequest'

export type IKeystoreController = ControllerInterface<
  InstanceType<typeof import('../controllers/keystore/keystore').KeystoreController>
>

/**
 * The ExternalSignerController interface defines the structure for controllers
 * that interact with hardware wallets. Each hardware wallet type (Ledger,
 * Trezor, Lattice) will have its own implementation of this interface.
 * The interface includes methods for unlocking the device, checking if it's
 * unlocked, and cleaning up after use. It also includes properties specific to
 * each type of hardware wallet, such as the device model and ID, the path to
 * the unlocked device, and any necessary credentials.
 */
export interface ExternalSignerController {
  type: string
  deviceModel: string
  deviceId: string
  isUnlocked?: (path?: string, expectedKeyOnThisPath?: string) => boolean
  unlock?: (
    path: ReturnType<typeof getHdPathFromTemplate>,
    expectedKeyOnThisPath?: string
  ) => Promise<'ALREADY_UNLOCKED' | 'JUST_UNLOCKED'>
  unlockedPath?: string
  unlockedPathKeyAddr?: string
  walletSDK?: any // Either the wallet own SDK or its session, each wallet having specifics
  cleanUp?: () => void // Trezor and Ledger specific
  signingCleanup?: () => Promise<void> // Trezor and Ledger specific
  isInitiated?: boolean // Trezor specific
  initialLoadPromise?: Promise<void> // Trezor specific
  retrieveAddresses?: (paths: string[]) => Promise<string[]> // Ledger specific
  connect?: (preferredDeviceId?: string) => Promise<void> // OneKey specific
  // TODO: Refine the rest of the props
  isWebHID?: boolean // Ledger specific
  singerEth?: any // Ledger specific
  appName?: string // Lattice specific
  network?: any // Lattice specific
  masterFingerprint?: string // Optional for some wallets, but can be used for additional info
  currentRequest?: QrRequest | null // Qr based specific
  signingStep?: string //Qr based specific
  moveToResponseScan?: () => void //Qr based specific
  submitSignatureResponse?: (payload: string | Uint8Array) => void //Qr based specific
  parseAndSetAccountFromQR?: (payload: string | Uint8Array) => Promise<ParsedQrAccount> //Qr based specific
  nfcWalletType?: NfcWalletType // NFC (tap-to-sign card) specific
  // Mark the start and the end of one account op's signing, so a device that unlocks
  // with a PIN can keep it for that long and ask for it once instead of once per
  // signature. NFC (tap-to-sign card) specific.
  beginPinSession?: () => Promise<void>
  endPinSession?: () => Promise<void>
}
export type ExternalSignerControllers = Partial<{ [key in Key['type']]: ExternalSignerController }>

export interface TxnRequest {
  to: Call['to']
  value?: Call['value']
  data: Call['data']
  chainId: Network['chainId']
  nonce: number
  gasLimit: GasFeePayment['simulatedGasLimit']
  gasPrice?: bigint
  maxFeePerGas?: bigint
  maxPriorityFeePerGas?: bigint
  type?: number
}

/**
 * Per-request context passed to {@link KeystoreSignerInterface.signMessage}
 * and {@link KeystoreSignerInterface.signTypedData}.
 *
 * EOA-style signers (Ledger, Trezor, Lattice, QR, internal keystore) can
 * ignore this entirely — their output is chain-agnostic (ECDSA over the
 * EIP-191 / EIP-712 hash). Smart-account signers whose signatures are
 * verified on-chain via ERC-1271 / ERC-6492 (currently PQ1) need to know
 * which chain the verifier will run on so they can:
 *   1) decide whether to emit a bare ERC-1271 wrapper or an ERC-6492
 *      deploy-and-verify blob (based on `eth_getCode(sender)`), and
 *   2) tell the device which chainId the signed message is bound to.
 */
export interface SignMessageContext {
  chainId: bigint
  provider: JsonRpcProvider
}

export interface KeystoreSignerInterface {
  key: Key
  init?: (externalSignerController?: ExternalSignerController) => void
  signRawTransaction: (txnRequest: TxnRequest) => Promise<Transaction['serialized']>
  signTypedData: (
    typedMessage: TypedMessageUserRequest['meta']['params'],
    ctx?: SignMessageContext
  ) => Promise<string>
  signMessage: (hex: string, ctx?: SignMessageContext) => Promise<string>
  sign7702: ({
    chainId,
    contract,
    nonce
  }: {
    chainId: bigint
    contract: Hex
    nonce: bigint
  }) => Promise<EIP7702Signature>
  signTransactionTypeFour: ({
    txnRequest,
    eip7702Auth
  }: {
    txnRequest: TxnRequest
    eip7702Auth: EIP7702Auth
  }) => Promise<Hex>
  getEncryptionPublicKey?: () => Promise<string> // base64 string
  decrypt?: (encryptedData: string) => string // plain text
  signingCleanup?: () => Promise<void>
  /**
   * Smart-contract-account-only signers (currently PQ1) cannot produce a
   * raw EOA transaction. Instead they take the AccountOp's calls list,
   * package them into the signer's native transaction shape (e.g. an
   * ERC-4337 UserOperation), sign on-device, and broadcast — returning the
   * resulting userOpHash + the nonce the op was submitted with, so the
   * caller can track inclusion and per-op success the same way as any
   * other bundler broadcast (`identifiedBy: { type: 'UserOperation' }`).
   * Implementations bypass Ambire's relayer/bundler stack entirely, but
   * MUST bind the broadcast fees to the user-approved `gasFeePayment` —
   * the user pays what the fee UI showed, not what the signer's own
   * pipeline would pick.
   */
  broadcastAccountOp?: (params: {
    chainId: bigint
    provider: JsonRpcProvider
    calls: { to: Call['to']; value: Call['value']; data: Call['data'] }[]
    gasFeePayment: { gasPrice: bigint; maxPriorityFeePerGas?: bigint }
  }) => Promise<{ userOpHash: Hex; nonce: bigint }>
}

export type ScryptParams = {
  salt: string
  N: number
  r: number
  p: number
  dkLen: number
}

export type AESEncryptedOld = {
  cipherType?: 'aes-128-ctr'
  ciphertext: string
  iv: string
  mac: string
}

export type AESGCMEncrypted = {
  cipherType: 'AES-GCM'
  ciphertext: string
  iv: string
}

export type KeystoreEncryptedPayload = string | AESGCMEncrypted

/**
 * The saved session of a paired GridPlus Lattice1 (the gridplus-sdk client data), encrypted
 * with the main key. It holds the key the Lattice was paired with, so it stays on this device:
 * it is stored apart from the keys and seeds and never synced. `version` changes when the
 * stored shape does, so an entry this app can't read is recognized and removed.
 */
export type StoredLatticeSession = {
  version: number
  encrypted: AESGCMEncrypted
}

/**
 * A secret a hardware wallet needs to stay connected to this app (e.g. the pairing of an Ambire
 * Ice: the host key and the credential the device issued for it), one per key type and device
 * id (the `meta.deviceId` of its keys). The keystore doesn't read it, the app that saved it
 * does. It is encrypted with the main key, stored apart from the keys and seeds and never
 * synced. `version` changes when the stored shape does, as in `StoredLatticeSession`.
 */
export type StoredDeviceSecret = {
  keyType: ExternalKey['type']
  deviceId: string
  version: number
  encrypted: AESGCMEncrypted
}

export type MainKeyEncryptedWithSecret = {
  id: string
  scryptParams: ScryptParams
  aesEncrypted: AESEncryptedOld | AESGCMEncrypted
}

export type MainKeyOld = {
  key: Uint8Array
  iv: Uint8Array
}

export type MainKey = CryptoKey

export type Key = (InternalKey | ExternalKey) & { isExternallyStored: boolean }

export const standardSigningOnlyPriv =
  '0x0000000000000000000000000000000000000000000000000000000000000001'
export const dedicatedToOneSAPriv =
  '0x0000000000000000000000000000000000000000000000000000000000000002'

export type InternalKey = {
  addr: Account['addr']
  type: 'internal'
  label: string
  dedicatedToOneSA: boolean
  meta: {
    createdAt: number | null
    fromSeedId?: string
    [key: string]: any
  }
}

export type QrWalletType = 'keystone' | 'imtoken' | 'keycard' // We can add more supported QR wallets here in the future, and they will be handled by the QrProtocolAdapter implementations, which are specific to each wallet type
export type QrProtocolType = 'ur' | 'airgap'

export type NfcWalletType = 'keycard' // We can add more supported NFC (tap-to-sign) cards here in the future

type ExternalKeyBase = {
  addr: Account['addr']
  label: string
  dedicatedToOneSA: boolean
}

/** A key on a hardware wallet that derives it on a BIP-32 path (`hdPathTemplate` + `index`). */
export type HdExternalKey = ExternalKeyBase & {
  /**
   * The maker (or the protocol, for `qr` and `nfc`), the model is in `meta.deviceModel`.
   * `ambire` keys (the Ambire Ice) are signed for through the Trezor flows, as the Ambire Ice
   * runs Trezor's firmware, but by their own device, so they're a type of their own
   */
  type: 'trezor' | 'ambire' | 'onekey' | 'ledger' | 'lattice' | 'qr' | 'nfc'
  meta: {
    deviceId: string
    deviceModel: string
    hdPathTemplate: HD_PATH_TEMPLATE_TYPE
    index: number
    createdAt: number | null

    qrWalletType?: QrWalletType
    qrProtocol?: QrProtocolType
    masterFingerprint?: string // BIP32 root fingerprint used to identify/verify the originating hardware wallet account set in QR flows
    nfcWalletType?: NfcWalletType
    [key: string]: any
  }
}

/**
 * A key on a PQ1 (post-quantum) hardware wallet. PQ1 has no BIP-32 derivation, so the key has
 * no HD path: the device holds 256 numbered accounts, and `index` is the account's number.
 * Its `meta` deliberately has no catch-all `[key: string]: any`, so code that reads
 * `meta.hdPathTemplate` off any external key fails to compile until it handles PQ1 keys.
 */
export type Pq1ExternalKey = ExternalKeyBase & {
  type: 'pq1'
  meta: {
    deviceId: string
    deviceModel: string
    /** The account's number on the device (0-255), which the device signs with */
    index: number
    createdAt: number | null
  }
}

export type ExternalKey = HdExternalKey | Pq1ExternalKey

export type StoredKey =
  | (InternalKey & { privKey: KeystoreEncryptedPayload })
  | (ExternalKey & { privKey: null })

export type KeystoreSeed = {
  id: string
  label: string
  seed: string
  /** Set only when the user chose to save the passphrase on this device */
  seedPassphrase?: string | null
  /**
   * The BIP32 master fingerprint of the phrase with its passphrase, set for phrases added with
   * a passphrase since it became optional to save. Tells the passphrase apart without storing it.
   */
  passphraseFingerprint?: string
  /** What follows "Passphrase" in the name of a phrase added with a passphrase, e.g. "1" */
  passphraseLabel?: string
  hdPathTemplate: HD_PATH_TEMPLATE_TYPE
  notBackedUp?: boolean
}

export type StoredKeystoreSeed = Omit<KeystoreSeed, 'seed' | 'seedPassphrase'> & {
  /**
   * We store the seed entropy (not the seed phrase string) as an encrypted payload
   */
  seed: KeystoreEncryptedPayload
  seedPassphrase?: KeystoreEncryptedPayload | null
  /**
   * Per privacy provider, the key its accounts derive from (a `PrivacyKeyMaterial`), the only
   * source of their keys. Stored on adding the provider's account when the passphrase isn't saved,
   * as it can't be derived again without it, and on first use otherwise. Dropped when the account
   * is removed, and never synced. AES-GCM only, as the legacy AES-CTR payloads aren't authenticated.
   */
  privacyKeys?: Partial<Record<PrivacyProviderId, AESGCMEncrypted>>
}

/**
 * What a `privacyKeys` entry decrypts to: the HD node at the provider's root path, so all its
 * keys derive from it and none outside it. A provider with another key scheme adds a kind.
 */
export type PrivacyKeyMaterial = {
  kind: 'bip32Node'
  /** Where `xprv` was derived, checked against the provider's root path on reading it */
  path: string
  /** The node's extended private key: its key and chain code, so the paths below it derive */
  xprv: string
}

export type KeystoreTempSeed = {
  seed: string
  seedPassphrase?: string | null
  /** Saves `seedPassphrase` on this device. Off unless the user turns it on */
  shouldSavePassphrase?: boolean
  hdPathTemplate: HD_PATH_TEMPLATE_TYPE
  notBackedUp?: boolean
}

/**
 * A recovery phrase decrypted from a sync, held until the synced accounts are added. `id` is
 * its id on the other device, which the synced keys' `fromSeedId` point to.
 */
export type SyncedSeed = KeystoreTempSeed & {
  id: StoredKeystoreSeed['id']
  /** Brought instead of a passphrase that the other device doesn't save */
  passphraseFingerprint?: string
  passphraseLabel?: StoredKeystoreSeed['passphraseLabel']
}

export type KeystoreSignerType = {
  new (key: Key, privateKey?: string): KeystoreSignerInterface
}

/**
 * The keys that are ready to be added to the user's keystore (by the Main Controller).
 * They are needed as an intermediate step during the accounts import flow
 * (for the accounts that were just imported by the AccountPicker Controller).
 */
export type ReadyToAddKeys = {
  internal: {
    addr: InternalKey['addr']
    label: string
    type: InternalKey['type']
    privateKey: string
    dedicatedToOneSA: InternalKey['dedicatedToOneSA']
    meta: InternalKey['meta']
  }[]
  // The whole union, rather than each field's, so a key's `meta` always matches its `type`
  external: ExternalKey[]
}

export type KeyPreferences = {
  label: string
}

export type EIP712Types = Record<string, TypedDataField[]>

export type ParsedQrImportedAccount = {
  addr?: string
  xpub?: string
  index?: number
  hdPath?: string
}

export type ParsedQrAccount = {
  masterFingerprint?: string
  walletType?: QrWalletType
  deviceModel?: string
  deviceId?: string
  hdPath?: string // For wallets that don't provide the hdPath on each account, but only a general one for the whole export (like Keystone)
  /**
   * The path the wallet says its addresses sit at, relative to the exported key and
   * with a `*` where the address index goes (e.g. `0/*` for the BIP44 standard chain,
   * `*` for the Ledger Legacy path). Optional in the QR payload - a wallet that omits
   * it leaves no way to tell which of the two it exported.
   */
  childrenPath?: string
  accounts: ParsedQrImportedAccount[]
}

export type QrRequestType =
  | 'sign-message'
  | 'sign-typed-data'
  | 'sign-transaction'
  | 'import-account'

export type QrRequest = {
  type: QrRequestType
  requestId?: string
  urType?: string
  urCborHex?: any
}

/**
 * The outcome of re-checking a keystore secret without changing the lock state, used by the
 * signing authentication prompt.
 */
export type SigningAuthResult = {
  status: 'success' | 'failed'
  /** The user facing reason the check failed, `null` on success. */
  error: string | null
  /**
   * Counts up per check. Two checks in a row otherwise produce an identical result, which the
   * UI's reconciled state hands back as the same reference - so the second one goes unnoticed.
   */
  id: number
}
