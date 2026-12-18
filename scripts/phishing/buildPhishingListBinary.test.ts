import { describe, expect, test } from '@jest/globals'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'

// A CommonJS script, as the webpack config and the native builds run it with plain node
// eslint-disable-next-line @typescript-eslint/no-require-imports
const phishingListBuilder = require('./buildPhishingListBinary')

const { buildPhishingListBinary, buildPhishingListBinaryFile } = phishingListBuilder

const ADDRESS_A = '0x1111111111111111111111111111111111111111'
const ADDRESS_B = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd'

describe('buildPhishingListBinary', () => {
  test('gives the same bytes for the same list, whatever the order, case and duplicates', () => {
    const first: Buffer = buildPhishingListBinary({
      version: 23318,
      domains: ['b.com', 'a.com', 'a.com'],
      addresses: [ADDRESS_B, ADDRESS_A]
    })
    const second: Buffer = buildPhishingListBinary({
      version: 23318,
      domains: ['a.com', 'b.com'],
      addresses: [ADDRESS_A, ADDRESS_B.toUpperCase().replace('0X', '0x'), ADDRESS_A]
    })

    expect(first.equals(second)).toBe(true)
    expect(first.subarray(0, 4).toString('ascii')).toBe('AMPL')
    expect(first.readUInt8(4)).toBe(1)
    expect(first.readUInt32BE(8)).toBe(23318)
    expect(first.readUInt32BE(12)).toBe(2)
    expect(first.readUInt32BE(16)).toBe(2)
    expect(first.length).toBe(20 + 2 * 6 + 2 * 20)
  })

  test('refuses a snapshot that is not in the committed shape', () => {
    const valid = { version: 1, domains: ['a.com'], addresses: [ADDRESS_A] }
    ;[
      [null, 'not an object'],
      [{ ...valid, version: 0 }, 'invalid version'],
      [{ ...valid, version: 1.5 }, 'invalid version'],
      [{ ...valid, version: 2 ** 32 }, 'invalid version'],
      [{ ...valid, domains: ['a.com', 1] }, 'domains are not a list of strings'],
      [{ ...valid, addresses: 'x' }, 'addresses are not a list of strings'],
      [{ ...valid, addresses: [ADDRESS_A.slice(0, -1)] }, 'not 20 bytes'],
      [{ ...valid, addresses: [ADDRESS_A.slice(2)] }, 'not 20 bytes'],
      [{ ...valid, addresses: [`0x${'g'.repeat(40)}`] }, 'not hex']
    ].forEach(([snapshot, error]) => expect(() => buildPhishingListBinary(snapshot)).toThrow(error))
  })

  test('writes the file from a snapshot file, creating the folder', () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'phishing-list-'))
    try {
      const snapshotPath = path.join(folder, 'snapshot.json')
      const outputPath = path.join(folder, 'nested', 'phishing-list.bin')
      const snapshot = { version: 7, addresses: [ADDRESS_A], domains: ['a.com'] }
      writeFileSync(snapshotPath, JSON.stringify(snapshot))

      expect(buildPhishingListBinaryFile(snapshotPath, outputPath)).toEqual({
        version: 7,
        bytes: 20 + 6 + 20
      })
      expect(readFileSync(outputPath).equals(buildPhishingListBinary(snapshot))).toBe(true)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
