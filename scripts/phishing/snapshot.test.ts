import { describe, expect, test } from '@jest/globals'

import {
  assertCanReplace,
  buildPhishingSnapshot,
  getAddressProblem,
  getDomainProblem,
  getPhishingSnapshotSummary,
  MAX_SHRINK_SHARE,
  parsePhishingSnapshot,
  PhishingSnapshot,
  serializePhishingSnapshot
} from './snapshot'

const ADDRESS_A = `0x${'a'.repeat(40)}`
const ADDRESS_B = `0x${'b'.repeat(40)}`
const ADDRESS_1 = `0x${'1'.repeat(40)}`

/** A snapshot with `domainCount` and `addressCount` distinct entries */
const snapshotOf = (version: number, domainCount: number, addressCount = 0): PhishingSnapshot => ({
  version,
  domains: Array.from({ length: domainCount }, (_, index) => `scam${index}.com`),
  addresses: Array.from(
    { length: addressCount },
    (_, index) => `0x${index.toString(16).padStart(40, '0')}`
  )
})

/** The error `run` throws, or `undefined` if it does not throw */
const getError = (run: () => unknown): string | undefined => {
  try {
    run()
    return undefined
  } catch (error: any) {
    return error.message
  }
}

describe('parsePhishingSnapshot', () => {
  test('reads the version and the lists of a valid response', () => {
    expect(
      parsePhishingSnapshot(
        { version: 7, addresses: [ADDRESS_A], domains: ['a.com'], extra: true },
        'The response'
      )
    ).toEqual({ version: 7, addresses: [ADDRESS_A], domains: ['a.com'] })
  })

  test('fails on a response that is not an object, or has no valid version or lists', () => {
    const lists = { addresses: [], domains: [] }

    expect(getError(() => parsePhishingSnapshot(null, 'The response'))).toBe(
      'The response is not a JSON object'
    )
    expect(getError(() => parsePhishingSnapshot([], 'The response'))).toBe(
      'The response is not a JSON object'
    )
    expect(getError(() => parsePhishingSnapshot(lists, 'The response'))).toBe(
      'The response has no valid version: undefined'
    )
    ;[0, -1, 1.5, '7', Number.MAX_SAFE_INTEGER + 1].forEach((version) => {
      expect(getError(() => parsePhishingSnapshot({ ...lists, version }, 'The response'))).toMatch(
        'The response has no valid version'
      )
    })
    expect(getError(() => parsePhishingSnapshot({ version: 7, domains: [] }, 'The response'))).toBe(
      'The response has no list of addresses (strings)'
    )
    expect(
      getError(() =>
        parsePhishingSnapshot({ version: 7, addresses: [], domains: ['a.com', 1] }, 'The response')
      )
    ).toBe('The response has no list of domains (strings)')
  })
})

describe('getAddressProblem', () => {
  test('accepts 0x and 40 hexadecimal characters in any case', () => {
    expect(getAddressProblem(ADDRESS_A)).toBeUndefined()
    expect(getAddressProblem(`0x${'AbCdEf0123'.repeat(4)}`)).toBeUndefined()
  })

  test('rejects any other value', () => {
    expect(getAddressProblem(ADDRESS_A.slice(0, -1))).toBe('has 41 characters instead of 42')
    expect(getAddressProblem('')).toBe('has 0 characters instead of 42')
    expect(getAddressProblem(`0X${'a'.repeat(40)}`)).toBe('does not start with 0x')
    expect(getAddressProblem(`00${'a'.repeat(40)}`)).toBe('does not start with 0x')
    expect(getAddressProblem(`0x${'a'.repeat(39)}g`)).toBe(
      'has a character that is not hexadecimal'
    )
    expect(getAddressProblem(`0x${'a'.repeat(39)} `)).toBe(
      'has a character that is not hexadecimal'
    )
  })
})

describe('getDomainProblem', () => {
  test('accepts canonical hostnames, also with a path or a port', () => {
    ;[
      'example.com',
      'sub.example-site.co.uk',
      'xn--80ak6aa92e.com',
      'wwwexample.com',
      'example.com/www.page',
      'sites.google.com/view/x/home',
      'example.top:448',
      'example.com/path.'
    ].forEach((domain) => expect(getDomainProblem(domain)).toBeUndefined())
  })

  test('rejects a domain that is not canonical', () => {
    expect(getDomainProblem('')).toBe('is empty')
    expect(getDomainProblem('Example.com')).toBe('has an uppercase letter')
    expect(getDomainProblem('example.com/View')).toBe('has an uppercase letter')
    expect(getDomainProblem('exämple.com')).toBe('has a character that is not ASCII')
    // A non-breaking space is not ASCII either
    expect(getDomainProblem('example.com\u00a0')).toBe('has a character that is not ASCII')
    expect(getDomainProblem('example .com')).toBe('has a space or a control character')
    expect(getDomainProblem('example.com\n')).toBe('has a space or a control character')
    expect(getDomainProblem('\texample.com')).toBe('has a space or a control character')
    expect(getDomainProblem('example.com\u007f')).toBe('has a space or a control character')
    expect(getDomainProblem('example.com.')).toBe('has a trailing dot')
    expect(getDomainProblem('example.com./path')).toBe('has a trailing dot')
    expect(getDomainProblem('example.com.:443')).toBe('has a trailing dot')
    expect(getDomainProblem('www.example.com')).toBe('starts with www.')
    expect(getDomainProblem('www.example.com/path')).toBe('starts with www.')
    expect(getDomainProblem('/path')).toBe('has no hostname')
    expect(getDomainProblem(':443')).toBe('has no hostname')
  })
})

describe('buildPhishingSnapshot', () => {
  test('lowercases the addresses, and sorts both lists without duplicates', () => {
    const domains = ['b.com', 'a.com/x', 'a.com', 'a-b.com', '1.com', 'b.com', 'a.com:8080']
    const snapshot = buildPhishingSnapshot({
      version: 7,
      addresses: [ADDRESS_B, ADDRESS_A.toUpperCase().replace('0X', '0x'), ADDRESS_1, ADDRESS_A],
      domains
    })

    expect(snapshot).toEqual({
      version: 7,
      addresses: [ADDRESS_1, ADDRESS_A, ADDRESS_B],
      // Default JS string order: '-' < '.' < '/' < ':'
      domains: ['1.com', 'a-b.com', 'a.com', 'a.com/x', 'a.com:8080', 'b.com']
    })
    // The response is not changed
    expect(domains[0]).toBe('b.com')
  })

  test('fails with the first invalid entries', () => {
    const invalidDomains = ['A.com', 'B.com', 'C.com', 'D.com', 'E.com', 'F.com', 'G.com']

    expect(
      getError(() =>
        buildPhishingSnapshot({
          version: 7,
          addresses: [],
          domains: ['ok.com', ...invalidDomains, 'www.ok.com']
        })
      )
    ).toBe(
      [
        "The relayer's list of domains has entries that are not valid (8):",
        '- "A.com" has an uppercase letter',
        '- "B.com" has an uppercase letter',
        '- "C.com" has an uppercase letter',
        '- "D.com" has an uppercase letter',
        '- "E.com" has an uppercase letter',
        '- ...and 3 more'
      ].join('\n')
    )
    expect(
      getError(() => buildPhishingSnapshot({ version: 7, addresses: ['0x1'], domains: [] }))
    ).toBe(
      [
        "The relayer's list of addresses has entries that are not valid (1):",
        '- "0x1" has 3 characters instead of 42'
      ].join('\n')
    )
  })
})

describe('assertCanReplace', () => {
  const PREVIOUS = snapshotOf(100, 1000, 100)
  const assertReplaces = (next: PhishingSnapshot, previous = PREVIOUS, allowShrink = false) =>
    getError(() => assertCanReplace(previous, next, { allowShrink }))

  test('allows a first snapshot, the same version, and up to 5% fewer entries', () => {
    expect(MAX_SHRINK_SHARE).toBe(0.05)
    expect(getError(() => assertCanReplace(null, snapshotOf(1, 0), { allowShrink: false }))).toBe(
      undefined
    )
    expect(assertReplaces(PREVIOUS)).toBeUndefined()
    expect(assertReplaces(snapshotOf(101, 950, 95))).toBeUndefined()
    expect(assertReplaces(snapshotOf(101, 2000, 200))).toBeUndefined()
    // A committed list with no entries can't shrink
    expect(assertReplaces(snapshotOf(101, 0, 0), snapshotOf(100, 0, 0))).toBeUndefined()
  })

  test('fails when the domains or the addresses shrink by more than 5%, unless allowed', () => {
    expect(assertReplaces(snapshotOf(101, 949, 100))).toBe(
      'The relayer sent 949 domains, more than 5% fewer than the 1000 of the committed snapshot. Check the list of the relayer, and if they really were removed, run again with PHISHING_SNAPSHOT_ALLOW_SHRINK=true'
    )
    expect(assertReplaces(snapshotOf(101, 1000, 94))).toMatch(
      'The relayer sent 94 addresses, more than 5% fewer than the 100 of the committed snapshot'
    )
    expect(assertReplaces(snapshotOf(101, 0, 0), PREVIOUS, true)).toBeUndefined()
  })

  test('fails when the version is lower, even when shrinking is allowed', () => {
    const expected =
      'The relayer sent version 99, which is lower than 100, the version of the committed snapshot'

    expect(assertReplaces(snapshotOf(99, 1000, 100))).toBe(expected)
    expect(assertReplaces(snapshotOf(99, 1000, 100), PREVIOUS, true)).toBe(expected)
  })

  test('fails when the same version has other domains or addresses, even when shrinking is allowed', () => {
    const expected =
      'The relayer sent version 100 again, but its domains or addresses are not the same as in the committed snapshot of that version. A version must always give the same list, so check the relayer'

    // One domain less, one more, and one address less
    expect(assertReplaces(snapshotOf(100, 999, 100))).toBe(expected)
    expect(assertReplaces(snapshotOf(100, 1001, 100))).toBe(expected)
    expect(assertReplaces(snapshotOf(100, 1000, 99), PREVIOUS, true)).toBe(expected)
    // Same size, other entry
    const other = snapshotOf(100, 1000, 100)
    expect(
      assertReplaces({ ...other, domains: [...other.domains.slice(1), 'other.example'] })
    ).toBe(expected)
  })
})

describe('serializePhishingSnapshot', () => {
  test('writes one entry per line, in the order of the file, and the same bytes every time', () => {
    // The keys in another order than the file's
    const snapshot = { domains: ['a.com', 'b.com/x'], addresses: [ADDRESS_A], version: 23318 }
    const serialized = serializePhishingSnapshot(snapshot)

    expect(serialized).toBe(
      [
        '{',
        '  "version": 23318,',
        '  "addresses": [',
        `    "${ADDRESS_A}"`,
        '  ],',
        '  "domains": [',
        '    "a.com",',
        '    "b.com/x"',
        '  ]',
        '}',
        ''
      ].join('\n')
    )
    expect(serializePhishingSnapshot(parsePhishingSnapshot(JSON.parse(serialized), 'File'))).toBe(
      serialized
    )
    expect(serializePhishingSnapshot({ version: 1, addresses: [], domains: [] })).toBe(
      '{\n  "version": 1,\n  "addresses": [],\n  "domains": []\n}\n'
    )
  })
})

describe('getPhishingSnapshotSummary', () => {
  test('describes the version and counts the added and removed entries', () => {
    const previous = { version: 5, addresses: [ADDRESS_A], domains: ['a.com', 'b.com', 'c.com'] }
    const next = { version: 6, addresses: [ADDRESS_A, ADDRESS_B], domains: ['b.com', 'd.com'] }

    expect(getPhishingSnapshotSummary(previous, next)).toBe(
      [
        'The phishing list snapshot moves from version 5 to 6.',
        '',
        '- Domains: 2 (1 added, 2 removed)',
        '- Addresses: 2 (1 added, 0 removed)'
      ].join('\n')
    )
    expect(getPhishingSnapshotSummary(previous, previous).split('\n')).toEqual([
      'The phishing list snapshot stays at version 5.',
      '',
      '- Domains: 3 (0 added, 0 removed)',
      '- Addresses: 1 (0 added, 0 removed)'
    ])
    expect(getPhishingSnapshotSummary(null, next).split('\n')).toEqual([
      'The phishing list snapshot is created at version 6.',
      '',
      '- Domains: 2 (2 added, 0 removed)',
      '- Addresses: 2 (2 added, 0 removed)'
    ])
  })
})
