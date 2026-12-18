/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Builds the binary phishing list the apps ship with, from the committed snapshot
 * (`src/consts/phishing/snapshot.json`). Runs at build time: the extension's webpack config and the
 * mobile native builds call it, so it is plain CommonJS with Node's own crypto and no TypeScript
 * step.
 *
 * The same snapshot always gives the same bytes, so the build stays reproducible.
 *
 * Format (all numbers big-endian):
 * - bytes 0-3: the magic "AMPL"
 * - byte 4: the format version (1)
 * - bytes 5-7: zero
 * - bytes 8-11: the list version, the relayer version the snapshot was taken at
 * - bytes 12-15: the number of domain keys
 * - bytes 16-19: the number of addresses
 * - then the domain keys: the first 6 bytes of the SHA-256 of each domain, sorted, no duplicates
 * - then the addresses: 20 bytes each, sorted, no duplicates
 *
 * `src/libs/phishingList/phishingList.ts` reads this format. Keep the two in step: the tests build a
 * file here and read it there.
 *
 * Usage: node buildPhishingListBinary.js <snapshot.json> <output.bin>
 */
const { createHash } = require('crypto')
const { mkdirSync, readFileSync, writeFileSync } = require('fs')
const path = require('path')

const MAGIC = 'AMPL'
const FORMAT_VERSION = 1
const HEADER_BYTES = 20
const DOMAIN_KEY_BYTES = 6
const ADDRESS_BYTES = 20
const MAX_UINT32 = 0xffffffff

const HEX_CHARACTERS = '0123456789abcdef'

/** The lookup key of a domain: the first 6 bytes of the SHA-256 of its UTF-8 bytes. */
const getDomainKey = (domain) =>
  createHash('sha256').update(domain, 'utf8').digest().subarray(0, DOMAIN_KEY_BYTES)

/** The 20 bytes of an address written as `0x` and 40 hex characters, in any case. */
const getAddressBytes = (address) => {
  const lowercase = address.toLowerCase()
  if (lowercase.length !== 2 + ADDRESS_BYTES * 2 || !lowercase.startsWith('0x'))
    throw new Error(`The phishing snapshot holds an address that is not 20 bytes: ${address}`)

  const hex = lowercase.slice(2)
  for (const character of hex) {
    if (!HEX_CHARACTERS.includes(character))
      throw new Error(`The phishing snapshot holds an address that is not hex: ${address}`)
  }

  return Buffer.from(hex, 'hex')
}

/** Sorts the keys byte by byte and drops duplicates. */
const toSortedUniqueKeys = (keys) => {
  const sorted = [...keys].sort(Buffer.compare)

  return sorted.filter((key, index) => index === 0 || !key.equals(sorted[index - 1]))
}

const assertSnapshotShape = (snapshot) => {
  if (!snapshot || typeof snapshot !== 'object')
    throw new Error('The phishing snapshot is not an object')
  const { version, domains, addresses } = snapshot
  if (!Number.isInteger(version) || version <= 0 || version > MAX_UINT32)
    throw new Error(`The phishing snapshot has an invalid version: ${version}`)
  if (!Array.isArray(domains) || domains.some((domain) => typeof domain !== 'string'))
    throw new Error('The phishing snapshot domains are not a list of strings')
  if (!Array.isArray(addresses) || addresses.some((address) => typeof address !== 'string'))
    throw new Error('The phishing snapshot addresses are not a list of strings')
}

/**
 * Builds the binary list from a parsed snapshot (`{ version, addresses, domains }`). Two domains
 * whose keys are the same are both listed, so one key is enough for them.
 */
const buildPhishingListBinary = (snapshot) => {
  assertSnapshotShape(snapshot)

  const domainKeys = toSortedUniqueKeys(snapshot.domains.map(getDomainKey))
  const addresses = toSortedUniqueKeys(snapshot.addresses.map(getAddressBytes))

  const header = Buffer.alloc(HEADER_BYTES)
  header.write(MAGIC, 0, 'ascii')
  header.writeUInt8(FORMAT_VERSION, 4)
  header.writeUInt32BE(snapshot.version, 8)
  header.writeUInt32BE(domainKeys.length, 12)
  header.writeUInt32BE(addresses.length, 16)

  return Buffer.concat([header, ...domainKeys, ...addresses])
}

/** Reads the snapshot file, builds the binary list and writes it, creating the folder if needed. */
const buildPhishingListBinaryFile = (snapshotPath, outputPath) => {
  const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'))
  const binary = buildPhishingListBinary(snapshot)
  mkdirSync(path.dirname(outputPath), { recursive: true })
  writeFileSync(outputPath, binary)

  return { version: snapshot.version, bytes: binary.length }
}

if (require.main === module) {
  const [snapshotPath, outputPath] = process.argv.slice(2)
  if (!snapshotPath || !outputPath) {
    console.error('Usage: node buildPhishingListBinary.js <snapshot.json> <output.bin>')
    process.exit(1)
  }
  const { version, bytes } = buildPhishingListBinaryFile(snapshotPath, outputPath)
  console.log(`Built the phishing list ${outputPath} (version ${version}, ${bytes} bytes)`)
}

module.exports = {
  ADDRESS_BYTES,
  DOMAIN_KEY_BYTES,
  FORMAT_VERSION,
  HEADER_BYTES,
  MAGIC,
  buildPhishingListBinary,
  buildPhishingListBinaryFile,
  getDomainKey
}
