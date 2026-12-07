import {
  computeAddress,
  concat,
  dataLength,
  dataSlice,
  getAddress,
  getBytes,
  HDNodeWallet,
  hexlify,
  id,
  Interface,
  isHexString,
  keccak256,
  randomBytes,
  SigningKey,
  toBeHex,
  toQuantity,
  zeroPadValue
} from 'ethers'

import {
  ERC5564_ANNOUNCER_ADDRESS,
  ERC6538_REGISTRY_ADDRESS,
  STEALTH_NATIVE_TOKEN_ADDRESS,
  STEALTH_NATIVE_TRANSFER_SELECTOR,
  STEALTH_SCHEME_ID,
  STEALTH_SPENDING_KEY_PATH,
  STEALTH_VIEWING_KEY_PATH
} from '../../consts/stealth'
import { Hex } from '../../interfaces/hex'
import { Call } from '../accountOp/types'

/** The ERC-5564 Announcer, which senders call to log a stealth payment. */
export const ERC5564_ANNOUNCER_INTERFACE = new Interface([
  'event Announcement(uint256 indexed schemeId, address indexed stealthAddress, address indexed caller, bytes ephemeralPubKey, bytes metadata)',
  'function announce(uint256 schemeId, address stealthAddress, bytes ephemeralPubKey, bytes metadata)'
])

/** `keccak256('Announcement(uint256,address,address,bytes,bytes)')`, the Announcer's only event. */
export const ERC5564_ANNOUNCEMENT_TOPIC = id('Announcement(uint256,address,address,bytes,bytes)')

/** The ERC-6538 Registry, which maps an account to its stealth meta-address. */
export const ERC6538_REGISTRY_INTERFACE = new Interface([
  'function registerKeys(uint256 schemeId, bytes stealthMetaAddress)',
  'function stealthMetaAddressOf(address registrant, uint256 schemeId) view returns (bytes)'
])

/** The order of the secp256k1 group. Private keys and the stealth offset are mod this. */
const SECP256K1_N = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141')

/** The prefix of the URI form of a meta-address, `st:<chain short name>:0x<spending><viewing>`. */
const META_ADDRESS_URI_SCHEME = 'st'

/** A recipient's two public keys. Senders derive a fresh stealth address from it for every payment. */
export type StealthMetaAddress = {
  /** Compressed, 33 bytes. Its private key is the only one that can spend. */
  spendingPublicKey: Hex
  /** Compressed, 33 bytes. Its private key finds the payments but can't spend them. */
  viewingPublicKey: Hex
}

/** The recipient's keys of a meta-address, from `deriveStealthKeys`. */
export type StealthKeys = StealthMetaAddress & {
  spendingPrivateKey: Hex
  viewingPrivateKey: Hex
}

/** What the sender needs to pay a meta-address: where to send, and what to announce. */
export type GeneratedStealthAddress = {
  stealthAddress: Hex
  /** Compressed, 33 bytes. Goes in the announcement so the recipient can find the payment. */
  ephemeralPublicKey: Hex
  /** The first byte of the shared secret's hash. Lets the recipient skip 255 of 256 others. */
  viewTag: number
}

/** A decoded `Announcement` log of the ERC-5564 Announcer. */
export type StealthAnnouncement = {
  schemeId: bigint
  stealthAddress: Hex
  /** Who called the Announcer. Public, so the sender of a payment is never hidden. */
  caller: Hex
  ephemeralPublicKey: Hex
  metadata: Hex
  /** The first byte of `metadata`. */
  viewTag: number
}

const isPrivateKeyInRange = (value: bigint) => value > 0n && value < SECP256K1_N

const toPrivateKeyHex = (value: bigint): Hex => {
  // A sum mod n that hits 0 has a 1 in 2^256 chance, but a 0 key must never be used
  if (!isPrivateKeyInRange(value)) throw new Error('stealth: the derived key is out of range')

  return toBeHex(value, 32) as Hex
}

/**
 * Whether `value` is a 33-byte compressed secp256k1 public key of a point on the curve. A type
 * guard, so meta-addresses and announcements from the chain or a link are checked before use.
 */
export const isCompressedPublicKey = (value: unknown): value is Hex => {
  if (typeof value !== 'string' || !isHexString(value, 33)) return false
  const prefix = value.slice(2, 4)
  if (prefix !== '02' && prefix !== '03') return false

  try {
    // Throws for an x that is not on the curve
    SigningKey.computePublicKey(value, true)
    return true
  } catch {
    return false
  }
}

/**
 * The raw 66-byte meta-address of a `st:<chain>:0x...` URI or of the bare hex. Explicit parsing,
 * so a value with more than one prefix or an empty chain name is refused.
 */
const getMetaAddressHex = (value: string): string => {
  const trimmed = value.trim()
  const parts = trimmed.split(':')
  if (parts.length === 1) return trimmed
  if (parts.length !== 3) throw new Error('stealth: not a stealth meta-address')

  const [scheme, chainShortName, hex] = parts
  if (scheme?.toLowerCase() !== META_ADDRESS_URI_SCHEME || !chainShortName || hex === undefined)
    throw new Error('stealth: not a stealth meta-address')

  return hex
}

/**
 * Parses a stealth meta-address, either `st:<chain>:0x<spending><viewing>` or the bare 66-byte hex
 * from the ERC-6538 Registry. Throws for anything else, including keys that are not on the curve.
 */
export const parseStealthMetaAddress = (value: string): StealthMetaAddress => {
  const hex = getMetaAddressHex(value)
  if (!isHexString(hex, 66)) throw new Error('stealth: not a stealth meta-address')

  const spendingPublicKey = dataSlice(hex, 0, 33).toLowerCase()
  const viewingPublicKey = dataSlice(hex, 33, 66).toLowerCase()
  if (!isCompressedPublicKey(spendingPublicKey) || !isCompressedPublicKey(viewingPublicKey))
    throw new Error('stealth: the meta-address has an invalid key')

  return { spendingPublicKey, viewingPublicKey }
}

/** The 66 bytes the ERC-6538 Registry stores for a meta-address: spending key, then viewing key. */
export const getStealthMetaAddressBytes = (metaAddress: StealthMetaAddress): Hex =>
  concat([metaAddress.spendingPublicKey, metaAddress.viewingPublicKey]) as Hex

/** The ERC-5564 URI of a meta-address, e.g. `st:eth:0x...`, to show or share with a sender. */
export const encodeStealthMetaAddress = (
  metaAddress: StealthMetaAddress,
  chainShortName = 'eth'
): string =>
  `${META_ADDRESS_URI_SCHEME}:${chainShortName}:${getStealthMetaAddressBytes(metaAddress)}`

/**
 * The stealth keys of a recovery phrase, at `STEALTH_SPENDING_KEY_PATH` and
 * `STEALTH_VIEWING_KEY_PATH`. `masterNode` is the phrase's node at `m`.
 */
export const deriveStealthKeys = (masterNode: HDNodeWallet): StealthKeys => {
  if (masterNode.depth !== 0) throw new Error('stealth: expected the master node of the phrase')

  const spending = masterNode.derivePath(STEALTH_SPENDING_KEY_PATH)
  const viewing = masterNode.derivePath(STEALTH_VIEWING_KEY_PATH)

  return {
    spendingPrivateKey: spending.privateKey as Hex,
    viewingPrivateKey: viewing.privateKey as Hex,
    spendingPublicKey: SigningKey.computePublicKey(spending.privateKey, true) as Hex,
    viewingPublicKey: SigningKey.computePublicKey(viewing.privateKey, true) as Hex
  }
}

/** `keccak256` of the compressed ECDH shared point, as ERC-5564 scheme 1 defines it. */
const getSharedSecretHash = (privateKey: Hex, publicKey: Hex): Hex => {
  // ethers returns the uncompressed point; scheme 1 hashes the compressed one
  const sharedPoint = new SigningKey(privateKey).computeSharedSecret(publicKey)

  return keccak256(SigningKey.computePublicKey(sharedPoint, true)) as Hex
}

/** The view tag in a shared secret's hash or in an announcement's metadata: their first byte. */
const getViewTag = (data: string): number => {
  const [viewTag] = getBytes(data)
  if (viewTag === undefined) throw new Error('stealth: no view tag in empty data')

  return viewTag
}

/** The stealth address: the address of `spendingPublicKey + G * sharedSecretHash`. */
const getStealthAddressOf = (spendingPublicKey: Hex, sharedSecretHash: Hex): Hex => {
  const offsetPublicKey = SigningKey.computePublicKey(
    toPrivateKeyHex(BigInt(sharedSecretHash) % SECP256K1_N),
    true
  )

  return computeAddress(SigningKey.addPoints(spendingPublicKey, offsetPublicKey)) as Hex
}

/** A random private key, drawn again in the 1 in 2^128 case that it is out of range. */
const getRandomPrivateKey = (): Hex => {
  for (;;) {
    const candidate = BigInt(hexlify(randomBytes(32)))
    if (isPrivateKeyInRange(candidate)) return toBeHex(candidate, 32) as Hex
  }
}

/**
 * Sender side: a fresh one-time address for a payment to `metaAddress`. Every call gives a new
 * address, as the ephemeral key is new. `ephemeralPrivateKey` is for tests only: reusing one
 * gives the same address twice, which links the payments.
 */
export const generateStealthAddress = (
  metaAddress: StealthMetaAddress,
  ephemeralPrivateKey: Hex = getRandomPrivateKey()
): GeneratedStealthAddress => {
  if (!isPrivateKeyInRange(BigInt(ephemeralPrivateKey)))
    throw new Error('stealth: invalid ephemeral key')

  const sharedSecretHash = getSharedSecretHash(ephemeralPrivateKey, metaAddress.viewingPublicKey)

  return {
    stealthAddress: getStealthAddressOf(metaAddress.spendingPublicKey, sharedSecretHash),
    ephemeralPublicKey: SigningKey.computePublicKey(ephemeralPrivateKey, true) as Hex,
    viewTag: getViewTag(sharedSecretHash)
  }
}

/**
 * Recipient side: whether `announcement` is a payment to this meta-address, with the viewing key
 * only. Null for a payment to someone else, another scheme or a malformed announcement, which
 * anyone can log. A match says the address is the user's, not that it holds funds: read its
 * balance before showing anything.
 */
export const checkStealthAddress = ({
  announcement,
  viewingPrivateKey,
  spendingPublicKey
}: {
  announcement: Pick<
    StealthAnnouncement,
    'schemeId' | 'stealthAddress' | 'ephemeralPublicKey' | 'viewTag'
  >
  viewingPrivateKey: Hex
  spendingPublicKey: Hex
}): Hex | null => {
  if (announcement.schemeId !== STEALTH_SCHEME_ID) return null
  if (!isCompressedPublicKey(announcement.ephemeralPublicKey)) return null
  if (!isHexString(announcement.stealthAddress, 20)) return null

  const sharedSecretHash = getSharedSecretHash(viewingPrivateKey, announcement.ephemeralPublicKey)
  // The cheap check first: it rules out 255 of 256 payments to others before the point math
  if (getViewTag(sharedSecretHash) !== announcement.viewTag) return null

  const stealthAddress = getStealthAddressOf(spendingPublicKey, sharedSecretHash)
  if (stealthAddress !== getAddress(announcement.stealthAddress)) return null

  return stealthAddress
}

/**
 * Recipient side: the private key of a stealth address that `checkStealthAddress` matched,
 * `spendingPrivateKey + sharedSecretHash mod n`. The only key that can move its funds.
 */
export const computeStealthPrivateKey = ({
  ephemeralPublicKey,
  viewingPrivateKey,
  spendingPrivateKey
}: {
  ephemeralPublicKey: Hex
  viewingPrivateKey: Hex
  spendingPrivateKey: Hex
}): Hex => {
  if (!isCompressedPublicKey(ephemeralPublicKey)) throw new Error('stealth: invalid ephemeral key')

  const sharedSecretHash = getSharedSecretHash(viewingPrivateKey, ephemeralPublicKey)

  return toPrivateKeyHex((BigInt(spendingPrivateKey) + BigInt(sharedSecretHash)) % SECP256K1_N)
}

/**
 * The metadata ERC-5564 recommends for a native token payment: the view tag, `0xeeeeeeee`, the
 * `0xEeee...EEeE` token and the amount as 32 bytes.
 */
export const getStealthNativeTransferMetadata = (viewTag: number, amount: bigint): Hex => {
  if (!Number.isInteger(viewTag) || viewTag < 0 || viewTag > 255)
    throw new Error('stealth: invalid view tag')
  if (amount < 0n) throw new Error('stealth: invalid amount')

  return concat([
    toBeHex(viewTag, 1),
    STEALTH_NATIVE_TRANSFER_SELECTOR,
    STEALTH_NATIVE_TOKEN_ADDRESS,
    zeroPadValue(toBeHex(amount), 32)
  ]) as Hex
}

/**
 * Decodes a log of the ERC-5564 Announcer. Null for a log of another contract or event, or one
 * without a view tag, as such a log can't be a scheme 1 payment.
 */
export const parseStealthAnnouncementLog = (log: {
  address: string
  topics: readonly string[]
  data: string
}): StealthAnnouncement | null => {
  if (!isHexString(log.address, 20)) return null
  if (getAddress(log.address) !== ERC5564_ANNOUNCER_ADDRESS) return null

  let parsed
  try {
    parsed = ERC5564_ANNOUNCER_INTERFACE.parseLog({ topics: [...log.topics], data: log.data })
  } catch {
    // Malformed data: anyone can call the Announcer, so a bad log is expected, not an error
    return null
  }
  if (!parsed || parsed.name !== 'Announcement') return null

  const metadata: string = parsed.args.metadata
  if (dataLength(metadata) < 1) return null

  return {
    schemeId: parsed.args.schemeId,
    stealthAddress: getAddress(parsed.args.stealthAddress) as Hex,
    caller: getAddress(parsed.args.caller) as Hex,
    ephemeralPublicKey: parsed.args.ephemeralPubKey,
    metadata: metadata as Hex,
    viewTag: getViewTag(metadata)
  }
}

/**
 * The `eth_getLogs` filter for scheme 1 announcements. The provider sees which blocks are read,
 * not which logs match, as the matching happens in the wallet.
 */
export const getStealthAnnouncementLogFilter = ({
  fromBlock,
  toBlock
}: {
  fromBlock: bigint
  toBlock: bigint | 'latest'
}) => ({
  address: ERC5564_ANNOUNCER_ADDRESS,
  topics: [ERC5564_ANNOUNCEMENT_TOPIC, zeroPadValue(toBeHex(STEALTH_SCHEME_ID), 32)],
  fromBlock: toQuantity(fromBlock),
  toBlock: toBlock === 'latest' ? toBlock : toQuantity(toBlock)
})

/**
 * The call that registers `metaAddress` in the ERC-6538 Registry for the account that makes it.
 * The Registry keys it by `msg.sender`, so a smart account registers itself with this call alone.
 */
export const getRegisterStealthMetaAddressCall = (metaAddress: StealthMetaAddress): Call => ({
  to: ERC6538_REGISTRY_ADDRESS,
  value: 0n,
  data: ERC6538_REGISTRY_INTERFACE.encodeFunctionData('registerKeys', [
    STEALTH_SCHEME_ID,
    getStealthMetaAddressBytes(metaAddress)
  ])
})

/** The call data that reads the meta-address `registrant` has in the ERC-6538 Registry. */
export const getStealthMetaAddressOfCallData = (registrant: string): Hex =>
  ERC6538_REGISTRY_INTERFACE.encodeFunctionData('stealthMetaAddressOf', [
    getAddress(registrant),
    STEALTH_SCHEME_ID
  ]) as Hex

/**
 * Decodes the result of `getStealthMetaAddressOfCallData`. Null when the account has not
 * registered one. Throws for a registered value that is not a valid meta-address, as anyone can
 * register any bytes and a sender must not pay to it.
 */
export const decodeStealthMetaAddressOfResult = (result: string): StealthMetaAddress | null => {
  const [registered] = ERC6538_REGISTRY_INTERFACE.decodeFunctionResult(
    'stealthMetaAddressOf',
    result
  )
  if (typeof registered !== 'string') throw new Error('stealth: unexpected registry result')
  if (dataLength(registered) === 0) return null

  return parseStealthMetaAddress(registered)
}

/**
 * The call that announces a payment to `stealthAddress` in the ERC-5564 Announcer, to batch with
 * the transfer. The account that makes it is logged as `caller`.
 */
export const getStealthAnnounceCall = ({
  stealthAddress,
  ephemeralPublicKey,
  metadata
}: {
  stealthAddress: Hex
  ephemeralPublicKey: Hex
  metadata: Hex
}): Call => ({
  to: ERC5564_ANNOUNCER_ADDRESS,
  value: 0n,
  data: ERC5564_ANNOUNCER_INTERFACE.encodeFunctionData('announce', [
    STEALTH_SCHEME_ID,
    getAddress(stealthAddress),
    ephemeralPublicKey,
    metadata
  ])
})
