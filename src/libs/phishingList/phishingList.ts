import { sha256 } from '@noble/hashes/sha2'
import { hexToBytes } from '@noble/hashes/utils'

import { includesKey } from '../sortedKeys/sortedKeys'

/**
 * The phishing list the apps ship with, and the changes downloaded since.
 *
 * The bundled list is a binary file built from the committed snapshot by
 * `scripts/phishing/buildPhishingListBinary.js` (the format is described there). Domains are kept
 * as the first 6 bytes of their SHA-256, so the ~470k listed domains are ~2.8 MB instead of tens of
 * MB of strings. With ~470k keys among 2^48, an unlisted domain matches a listed key with a chance of
 * about 1 in 600 million. Addresses are kept whole.
 *
 * The changes the relayer reported since the bundled version are kept apart from the bundled list,
 * as plain strings, not hashes: two sets per kind, what the relayer listed and what it unlisted since
 * the bundle. So an update costs no hashing and writes only those, never the whole list. Each release
 * ships a new bundle and drops the changes, so they only grow for an app that is not updated.
 */

/** Bytes of a domain key: the first 6 bytes of the SHA-256 of the domain. */
export const PHISHING_DOMAIN_KEY_BYTES = 6

/** Bytes of an address. */
export const PHISHING_ADDRESS_BYTES = 20

const MAGIC = [0x41, 0x4d, 0x50, 0x4c] // "AMPL"
const FORMAT_VERSION = 1
const HEADER_BYTES = 20
const HEX_CHARACTERS = '0123456789abcdef'

/** The bundled list, read from the binary file. The key lists are views into the file's bytes. */
export type BundledPhishingList = {
  /** The relayer version the snapshot was taken at. */
  version: number
  domainKeys: Uint8Array
  addresses: Uint8Array
}

/**
 * The changes since the bundled list: for each domain or address, the last operation of the relayer
 * since the bundled version. The bundle is not consulted when an update is applied, so a domain the
 * bundle already holds can be in `added`, and one it lacks in `removed`; a check gives the same
 * answer. A string is never in both sets of a kind.
 */
export type PhishingListChanges = {
  /** The bundled version these changes apply to. They mean nothing on top of another bundle. */
  baseVersion: number
  /** The relayer version the bundle plus these changes are at. */
  version: number
  addedDomains: ReadonlySet<string>
  removedDomains: ReadonlySet<string>
  /** Addresses in lowercase. */
  addedAddresses: ReadonlySet<string>
  removedAddresses: ReadonlySet<string>
}

/** `PhishingListChanges` as stored: the sets as lists, since storage holds JSON. */
export type StoredPhishingListChanges = {
  baseVersion: number
  version: number
  addedDomains: string[]
  removedDomains: string[]
  addedAddresses: string[]
  removedAddresses: string[]
}

/** A relayer update: the operations between the version it was asked for and `toVersion`. */
export type PhishingListDelta = {
  toVersion: number
  domains: readonly { op: 'add' | 'remove'; domain: string }[]
  addresses: readonly { op: 'add' | 'remove'; address: string }[]
}

/** Reads the bundled list. Throws when the bytes are not a list in the expected format. */
export const parseBundledPhishingList = (bytes: Uint8Array): BundledPhishingList => {
  if (bytes.length < HEADER_BYTES)
    throw new Error(`The bundled phishing list is too short (${bytes.length} bytes)`)
  if (MAGIC.some((byte, index) => bytes[index] !== byte))
    throw new Error('The bundled phishing list does not start with the expected marker')
  if (bytes[4] !== FORMAT_VERSION)
    throw new Error(`The bundled phishing list has an unknown format version (${bytes[4]})`)

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const version = view.getUint32(8)
  const domainCount = view.getUint32(12)
  const addressCount = view.getUint32(16)
  const domainsEnd = HEADER_BYTES + domainCount * PHISHING_DOMAIN_KEY_BYTES
  const expectedLength = domainsEnd + addressCount * PHISHING_ADDRESS_BYTES
  if (bytes.length !== expectedLength)
    throw new Error(
      `The bundled phishing list is ${bytes.length} bytes, but its header says ${expectedLength}`
    )

  return {
    version,
    domainKeys: bytes.subarray(HEADER_BYTES, domainsEnd),
    addresses: bytes.subarray(domainsEnd)
  }
}

/**
 * Computes the SHA-256 of the UTF-8 bytes of a text. The default is the JS one of `@noble/hashes`;
 * an app can pass a native one, which must give the same bytes.
 */
export type ComputeSha256 = (text: string) => Uint8Array

/** The lookup key of a domain: the first 6 bytes of the SHA-256 of its UTF-8 bytes. */
export const getPhishingDomainKey = (
  domain: string,
  computeSha256: ComputeSha256 = sha256
): Uint8Array => computeSha256(domain).subarray(0, PHISHING_DOMAIN_KEY_BYTES)

/**
 * The 20 bytes of an address written as `0x` and 40 hex characters, in any case, or `null` when
 * it is not one. Such a string is never on the list: the list holds only real addresses.
 */
export const getPhishingAddressBytes = (address: string): Uint8Array | null => {
  const lowercase = address.toLowerCase()
  if (lowercase.length !== 2 + PHISHING_ADDRESS_BYTES * 2 || !lowercase.startsWith('0x'))
    return null

  const hex = lowercase.slice(2)
  for (let i = 0; i < hex.length; i++) {
    if (!HEX_CHARACTERS.includes(hex[i]!)) return null
  }

  return hexToBytes(hex)
}

/** No changes: the list is the bundled one. */
export const getNoPhishingListChanges = (bundle: BundledPhishingList): PhishingListChanges => ({
  baseVersion: bundle.version,
  version: bundle.version,
  addedDomains: new Set(),
  removedDomains: new Set(),
  addedAddresses: new Set(),
  removedAddresses: new Set()
})

/**
 * Whether the domain is listed now: the last operation of the relayer on it, if there was one since
 * the bundle, else the bundled list. A domain is matched exactly as written, so normalize it first.
 * The bundled list is looked up by the domain's key, computed with `computeSha256`.
 */
export const isPhishingDomainListed = (
  bundle: BundledPhishingList,
  changes: PhishingListChanges,
  domain: string,
  computeSha256?: ComputeSha256
): boolean => {
  if (changes.removedDomains.has(domain)) return false
  if (changes.addedDomains.has(domain)) return true

  return includesKey(
    bundle.domainKeys,
    PHISHING_DOMAIN_KEY_BYTES,
    getPhishingDomainKey(domain, computeSha256)
  )
}

/** Whether the address is listed now. Any casing; a string that is not an address never is. */
export const isPhishingAddressListed = (
  bundle: BundledPhishingList,
  changes: PhishingListChanges,
  address: string
): boolean => {
  const addressBytes = getPhishingAddressBytes(address)
  if (!addressBytes) return false

  const lowercaseAddress = address.toLowerCase()
  if (changes.removedAddresses.has(lowercaseAddress)) return false
  if (changes.addedAddresses.has(lowercaseAddress)) return true

  return includesKey(bundle.addresses, PHISHING_ADDRESS_BYTES, addressBytes)
}

type Operation = { op: 'add' | 'remove'; entry: string }

/**
 * Applies the operations in order to the changes of one kind, so the last operation of an entry wins.
 * Returns new sets; the given ones are not changed.
 */
const applyOperations = (
  added: ReadonlySet<string>,
  removed: ReadonlySet<string>,
  operations: readonly Operation[]
): { added: Set<string>; removed: Set<string> } => {
  const nextAdded = new Set(added)
  const nextRemoved = new Set(removed)
  operations.forEach(({ op, entry }) => {
    if (op === 'add') {
      nextRemoved.delete(entry)
      nextAdded.add(entry)
      return
    }

    nextAdded.delete(entry)
    nextRemoved.add(entry)
  })

  return { added: nextAdded, removed: nextRemoved }
}

/**
 * The changes after a relayer update. `changes` must belong to `bundle` (same `baseVersion`) and
 * be at the version the update was asked from. The operations are applied in order, so the last
 * one of an entry wins. An address entry that is not an address is skipped, as it can never match an
 * address lookup; the number skipped is returned so the caller can report it.
 */
export const applyPhishingListDelta = (
  bundle: BundledPhishingList,
  changes: PhishingListChanges,
  delta: PhishingListDelta
): { changes: PhishingListChanges; skippedAddressCount: number } => {
  if (changes.baseVersion !== bundle.version)
    throw new Error(
      `The phishing list changes are for version ${changes.baseVersion}, not the bundled ${bundle.version}`
    )

  const domainOperations = delta.domains.map(({ op, domain }) => ({ op, entry: domain }))
  const addressOperations: Operation[] = []
  let skippedAddressCount = 0
  delta.addresses.forEach(({ op, address }) => {
    if (!getPhishingAddressBytes(address)) {
      skippedAddressCount += 1
      return
    }
    addressOperations.push({ op, entry: address.toLowerCase() })
  })

  const domains = applyOperations(changes.addedDomains, changes.removedDomains, domainOperations)
  const addresses = applyOperations(
    changes.addedAddresses,
    changes.removedAddresses,
    addressOperations
  )

  return {
    changes: {
      baseVersion: changes.baseVersion,
      version: delta.toVersion,
      addedDomains: domains.added,
      removedDomains: domains.removed,
      addedAddresses: addresses.added,
      removedAddresses: addresses.removed
    },
    skippedAddressCount
  }
}

/** The changes in the shape they are stored in. */
export const toStoredPhishingListChanges = (
  changes: PhishingListChanges
): StoredPhishingListChanges => ({
  baseVersion: changes.baseVersion,
  version: changes.version,
  addedDomains: [...changes.addedDomains],
  removedDomains: [...changes.removedDomains],
  addedAddresses: [...changes.addedAddresses],
  removedAddresses: [...changes.removedAddresses]
})

const readStoredEntries = (entries: unknown, name: string): Set<string> => {
  if (!Array.isArray(entries) || entries.some((entry) => typeof entry !== 'string'))
    throw new Error(`The stored phishing list ${name} are not a list of text`)

  return new Set(entries)
}

const assertNoEntryInBoth = (added: Set<string>, removed: Set<string>, name: string) => {
  if ([...added].some((entry) => removed.has(entry)))
    throw new Error(`The stored phishing list ${name} are both added and removed`)
}

/**
 * Reads the stored changes back. Throws when they are not in the stored shape, e.g. written by a
 * future version or damaged; the caller then drops them and starts again from the bundled list.
 */
export const fromStoredPhishingListChanges = (stored: unknown): PhishingListChanges => {
  if (!stored || typeof stored !== 'object')
    throw new Error('The stored phishing list changes are not an object')

  const { baseVersion, version, addedDomains, removedDomains, addedAddresses, removedAddresses } =
    stored as Record<keyof StoredPhishingListChanges, unknown>
  if (typeof baseVersion !== 'number' || typeof version !== 'number' || version < baseVersion)
    throw new Error('The stored phishing list changes have no valid versions')

  const changes = {
    baseVersion,
    version,
    addedDomains: readStoredEntries(addedDomains, 'added domains'),
    removedDomains: readStoredEntries(removedDomains, 'removed domains'),
    addedAddresses: readStoredEntries(addedAddresses, 'added addresses'),
    removedAddresses: readStoredEntries(removedAddresses, 'removed addresses')
  }
  assertNoEntryInBoth(changes.addedDomains, changes.removedDomains, 'domains')
  assertNoEntryInBoth(changes.addedAddresses, changes.removedAddresses, 'addresses')

  return changes
}
