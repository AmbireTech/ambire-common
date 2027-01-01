import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'

import { describe, expect, jest, test } from '@jest/globals'

import {
  buildPhishingListBinary,
  getDomainKey
} from '../../../scripts/phishing/buildPhishingListBinary'
import {
  applyPhishingListDelta,
  BundledPhishingList,
  fromStoredPhishingListChanges,
  getNoPhishingListChanges,
  getPhishingDomainKey,
  isPhishingAddressListed,
  isPhishingDomainListed,
  parseBundledPhishingList,
  PHISHING_ADDRESS_BYTES,
  PHISHING_DOMAIN_KEY_BYTES,
  PhishingListDelta,
  toStoredPhishingListChanges
} from './phishingList'

const ADDRESS_A = '0x1111111111111111111111111111111111111111'
const ADDRESS_B = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd'
const ADDRESS_C = '0x2222222222222222222222222222222222222222'

const BUNDLED_DOMAINS = [
  'evil.com',
  'phish.io',
  'sites.google.com/view/fake-wallet/home',
  'xn--e1afmkfd.com'
]

const buildBundle = (
  domains: string[] = BUNDLED_DOMAINS,
  addresses: string[] = [ADDRESS_A, ADDRESS_B.toUpperCase().replace('0X', '0x')],
  version = 100
): BundledPhishingList =>
  parseBundledPhishingList(new Uint8Array(buildPhishingListBinary({ version, domains, addresses })))

/** Repeatable random numbers, so a failure can be replayed. */
const createRandom = (seed: number) => {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

describe('phishingList', () => {
  test('reads a built list: finds every listed domain and address, in any address case, and nothing else', () => {
    const bundle = buildBundle()
    const changes = getNoPhishingListChanges(bundle)

    expect(bundle.version).toBe(100)
    expect(bundle.domainKeys.length / PHISHING_DOMAIN_KEY_BYTES).toBe(4)
    expect(bundle.addresses.length / PHISHING_ADDRESS_BYTES).toBe(2)
    BUNDLED_DOMAINS.forEach((domain) =>
      expect(isPhishingDomainListed(bundle, changes, domain)).toBe(true)
    )
    ;['evil.co', 'EVIL.COM', 'evil.com.', 'www.evil.com', 'еvil.com', 'uniswap.org', ''].forEach(
      (domain) => expect(isPhishingDomainListed(bundle, changes, domain)).toBe(false)
    )
    ;[ADDRESS_A, ADDRESS_B, ADDRESS_B.toUpperCase().replace('0X', '0x')].forEach((address) =>
      expect(isPhishingAddressListed(bundle, changes, address)).toBe(true)
    )
    ;[
      ADDRESS_C,
      ADDRESS_A.slice(0, -1),
      `${ADDRESS_A}0`,
      ADDRESS_A.slice(2),
      `0x${'g'.repeat(40)}`,
      ''
    ].forEach((address) => expect(isPhishingAddressListed(bundle, changes, address)).toBe(false))
  })

  test('the build and the app compute the same domain key, also for non-ASCII text', () => {
    ;['evil.com', 'ёvil.com', '😈.com', 'sites.google.com/view/a%e8/home'].forEach((domain) =>
      expect(Buffer.from(getPhishingDomainKey(domain)).toString('hex')).toBe(
        getDomainKey(domain).toString('hex')
      )
    )
  })

  test('looks up the bundled list with the SHA-256 it is given, and the changes with none', () => {
    const bundle = buildBundle()
    const { changes } = applyPhishingListDelta(bundle, getNoPhishingListChanges(bundle), {
      toVersion: 101,
      domains: [{ op: 'add', domain: 'new-scam.xyz' }],
      addresses: []
    })
    const nodeSha256 = jest.fn((text: string) => createHash('sha256').update(text, 'utf8').digest())

    BUNDLED_DOMAINS.forEach((domain) =>
      expect(isPhishingDomainListed(bundle, changes, domain, nodeSha256)).toBe(true)
    )
    expect(isPhishingDomainListed(bundle, changes, 'uniswap.org', nodeSha256)).toBe(false)
    expect(nodeSha256).toHaveBeenCalledTimes(BUNDLED_DOMAINS.length + 1)
    // A domain the changes answer for is not hashed
    nodeSha256.mockClear()
    expect(isPhishingDomainListed(bundle, changes, 'new-scam.xyz', nodeSha256)).toBe(true)
    expect(nodeSha256).not.toHaveBeenCalled()
    // A SHA-256 that gives other bytes finds nothing, so the one given is the one used
    const wrongSha256 = () => new Uint8Array(32)
    expect(isPhishingDomainListed(bundle, changes, 'evil.com', wrongSha256)).toBe(false)
  })

  test('rejects bytes that are not a list in the expected format', () => {
    const bytes = new Uint8Array(
      buildPhishingListBinary({ version: 1, domains: ['a.com'], addresses: [] })
    )
    expect(() => parseBundledPhishingList(bytes.subarray(0, 10))).toThrow('too short')
    expect(() => parseBundledPhishingList(Uint8Array.from([0, ...bytes.subarray(1)]))).toThrow(
      'expected marker'
    )
    const otherFormat = bytes.slice()
    otherFormat[4] = 2
    expect(() => parseBundledPhishingList(otherFormat)).toThrow('unknown format version')
    expect(() => parseBundledPhishingList(bytes.subarray(0, bytes.length - 1))).toThrow(
      'its header says'
    )
  })

  test('a delta lists and unlists domains and addresses, and the last operation of an entry wins', () => {
    const bundle = buildBundle()
    const noChanges = getNoPhishingListChanges(bundle)
    const delta: PhishingListDelta = {
      toVersion: 105,
      domains: [
        { op: 'add', domain: 'new-scam.xyz' },
        { op: 'remove', domain: 'phish.io' },
        { op: 'add', domain: 'evil.com' }, // already listed: stays listed
        { op: 'remove', domain: 'never-listed.com' }, // not listed: stays unlisted
        { op: 'add', domain: 'short-lived.com' },
        { op: 'remove', domain: 'short-lived.com' } // the last operation of a domain wins
      ],
      addresses: [
        { op: 'add', address: ADDRESS_C.toUpperCase().replace('0X', '0x') },
        { op: 'remove', address: ADDRESS_A },
        { op: 'add', address: 'not-an-address' }
      ]
    }

    const { changes, skippedAddressCount } = applyPhishingListDelta(bundle, noChanges, delta)

    expect(changes.version).toBe(105)
    expect(changes.baseVersion).toBe(100)
    expect(skippedAddressCount).toBe(1)
    expect(isPhishingDomainListed(bundle, changes, 'new-scam.xyz')).toBe(true)
    expect(isPhishingDomainListed(bundle, changes, 'NEW-SCAM.XYZ')).toBe(false)
    expect(isPhishingDomainListed(bundle, changes, 'phish.io')).toBe(false)
    expect(isPhishingDomainListed(bundle, changes, 'evil.com')).toBe(true)
    expect(isPhishingDomainListed(bundle, changes, 'never-listed.com')).toBe(false)
    expect(isPhishingDomainListed(bundle, changes, 'short-lived.com')).toBe(false)
    expect(isPhishingAddressListed(bundle, changes, ADDRESS_C)).toBe(true)
    expect(isPhishingAddressListed(bundle, changes, ADDRESS_A)).toBe(false)
    // The bundle is not consulted, so no hash is computed for an operation
    expect(changes.addedDomains).toEqual(new Set(['new-scam.xyz', 'evil.com']))
    expect(changes.removedDomains).toEqual(
      new Set(['phish.io', 'never-listed.com', 'short-lived.com'])
    )
    expect(changes.addedAddresses).toEqual(new Set([ADDRESS_C]))
    expect(changes.removedAddresses).toEqual(new Set([ADDRESS_A]))
    // The changes it was given are not touched
    expect(noChanges.addedDomains.size + noChanges.removedDomains.size).toBe(0)

    // Re-listing what was unlisted, and unlisting what was added, gives the bundle's answers again
    const { changes: undone } = applyPhishingListDelta(bundle, changes, {
      toVersion: 106,
      domains: [
        { op: 'add', domain: 'phish.io' },
        { op: 'remove', domain: 'new-scam.xyz' }
      ],
      addresses: [
        { op: 'add', address: ADDRESS_A },
        { op: 'remove', address: ADDRESS_C }
      ]
    })
    expect(isPhishingDomainListed(bundle, undone, 'phish.io')).toBe(true)
    expect(isPhishingDomainListed(bundle, undone, 'new-scam.xyz')).toBe(false)
    expect(isPhishingAddressListed(bundle, undone, ADDRESS_A)).toBe(true)
    expect(isPhishingAddressListed(bundle, undone, ADDRESS_C)).toBe(false)
    // An entry is never in both sets
    expect([...undone.addedDomains].filter((domain) => undone.removedDomains.has(domain))).toEqual(
      []
    )
  })

  test('random deltas give the same answers as replaying them on a Set', () => {
    const random = createRandom(11)
    const pool = Array.from({ length: 60 }, (_, index) => `domain-${index}.com`)
    const bundledDomains = pool.filter(() => random() < 0.5)
    const bundle = buildBundle(bundledDomains, [], 1)
    const model = new Set(bundledDomains)
    let changes = getNoPhishingListChanges(bundle)

    for (let version = 2; version < 80; version++) {
      const domains = Array.from({ length: Math.floor(random() * 6) }, () => ({
        op: random() < 0.5 ? ('add' as const) : ('remove' as const),
        domain: pool[Math.floor(random() * pool.length)]!
      }))
      changes = applyPhishingListDelta(bundle, changes, {
        toVersion: version,
        domains,
        addresses: []
      }).changes
      domains.forEach(({ op, domain }) => (op === 'add' ? model.add(domain) : model.delete(domain)))

      pool.forEach((domain) =>
        expect(isPhishingDomainListed(bundle, changes, domain)).toBe(model.has(domain))
      )
    }
  })

  test('refuses changes made for another bundled version', () => {
    const bundle = buildBundle()
    const otherBundle = buildBundle(BUNDLED_DOMAINS, [], 200)
    expect(() =>
      applyPhishingListDelta(otherBundle, getNoPhishingListChanges(bundle), {
        toVersion: 201,
        domains: [],
        addresses: []
      })
    ).toThrow('for version 100, not the bundled 200')
  })

  test('stored changes read back the same, and damaged ones are refused', () => {
    const bundle = buildBundle()
    const { changes } = applyPhishingListDelta(bundle, getNoPhishingListChanges(bundle), {
      toVersion: 101,
      domains: [
        { op: 'add', domain: 'a.com' },
        { op: 'remove', domain: 'evil.com' }
      ],
      addresses: [{ op: 'add', address: ADDRESS_C }]
    })
    const stored = toStoredPhishingListChanges(changes)

    expect(fromStoredPhishingListChanges(JSON.parse(JSON.stringify(stored)))).toEqual(changes)
    ;[
      null,
      'changes',
      { ...stored, version: undefined },
      { ...stored, version: 99 },
      { ...stored, addedDomains: 'a.com' },
      { ...stored, addedDomains: ['a.com', 1] },
      { ...stored, removedAddresses: null },
      // The same entry both added and removed
      { ...stored, removedDomains: [...stored.addedDomains] }
    ].forEach((damaged) => expect(() => fromStoredPhishingListChanges(damaged)).toThrow())
  })

  test('the list built from the committed snapshot has every one of its domains and addresses', () => {
    const snapshot = JSON.parse(
      readFileSync(join(__dirname, '../../consts/phishing/snapshot.json'), 'utf8')
    )
    const binary = readFileSync(join(__dirname, '../../consts/phishing/bundled/phishing-list.bin'))
    // The file the apps ship with was built from the snapshot, and not edited or left behind
    expect(binary.equals(buildPhishingListBinary(snapshot))).toBe(true)

    const bundle = parseBundledPhishingList(new Uint8Array(binary))
    const changes = getNoPhishingListChanges(bundle)

    expect(bundle.version).toBe(snapshot.version)
    // No two domains share a key, so no listed domain stands in for another
    expect(bundle.domainKeys.length / PHISHING_DOMAIN_KEY_BYTES).toBe(snapshot.domains.length)
    expect(bundle.addresses.length / PHISHING_ADDRESS_BYTES).toBe(snapshot.addresses.length)
    const missingDomains = snapshot.domains.filter(
      (domain: string) => !isPhishingDomainListed(bundle, changes, domain)
    )
    const missingAddresses = snapshot.addresses.filter(
      (address: string) => !isPhishingAddressListed(bundle, changes, address)
    )
    expect(missingDomains).toEqual([])
    expect(missingAddresses).toEqual([])
  })
})
