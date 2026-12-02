import { describe, expect, test } from '@jest/globals'

import {
  getChunkName,
  getDescriptorFilePaths,
  getDescriptorFiles,
  getLoadersSource,
  serializeIndex
} from './output'

const SCHEMA = '../../specs/erc7730-v2.schema.json'

describe('getDescriptorFilePaths', () => {
  test('keeps the registry path of each descriptor as the path of its file', () => {
    const paths = ['registry/a/calldata-A.json', 'ercs/calldata-erc20-tokens.json']

    expect([...getDescriptorFilePaths(paths)]).toEqual(paths.map((path) => [path, path]))
  })

  test('gives paths that differ only in case a hash of the path, the same in every build', () => {
    const upper = 'registry/morpho/calldata-gtUSDCc.json'
    const lower = 'registry/morpho/calldata-gtusdcc.json'

    const filePaths = getDescriptorFilePaths([upper, lower, 'registry/morpho/calldata-Other.json'])

    expect(filePaths.get(upper)).toMatch(/^registry\/morpho\/calldata-gtUSDCc\.[0-9a-f]{8}\.json$/)
    expect(filePaths.get(lower)).toMatch(/^registry\/morpho\/calldata-gtusdcc\.[0-9a-f]{8}\.json$/)
    expect(filePaths.get(upper)!.toLowerCase()).not.toBe(filePaths.get(lower)!.toLowerCase())
    expect(filePaths.get('registry/morpho/calldata-Other.json')).toBe(
      'registry/morpho/calldata-Other.json'
    )
    expect(getDescriptorFilePaths([lower, upper]).get(upper)).toBe(filePaths.get(upper))
  })
})

describe('getDescriptorFiles', () => {
  const upstreamText = `{\n  "$schema": "${SCHEMA}",\n  "includes": "../common.json",\n  "metadata": { "owner": "A" }\n}\n`
  const ownText = `{ "$schema": "${SCHEMA}", "metadata": { "owner": "Ambire" } }`
  const files = (descriptors: Record<string, Record<string, unknown>>, amended: string[] = []) =>
    getDescriptorFiles({
      descriptors,
      amended: new Set(amended),
      readUpstreamText: (path) => {
        if (path !== 'registry/a/calldata-A.json') throw new Error(`${path} is not upstream`)
        return upstreamText
      },
      ownTexts: { 'registry/b/calldata-B.json': ownText }
    })

  test("keeps the registry's and Ambire's files as they are, with the includes they have", () => {
    expect(
      files({
        // The build rewrites includes to paths. The file keeps the relative path of the registry
        'registry/a/calldata-A.json': {
          $schema: SCHEMA,
          includes: 'registry/common.json',
          metadata: { owner: 'A' }
        },
        'ambire/registry/b/calldata-B.json': { $schema: SCHEMA, metadata: { owner: 'Ambire' } }
      })
    ).toEqual({
      'registry/a/calldata-A.json': upstreamText,
      'ambire/registry/b/calldata-B.json': ownText
    })
  })

  test('writes an amended descriptor as JSON', () => {
    const amended = { $schema: SCHEMA, metadata: { owner: 'Amended' } }

    expect(
      files({ 'registry/a/calldata-A.json': amended }, ['registry/a/calldata-A.json'])
    ).toEqual({ 'registry/a/calldata-A.json': `${JSON.stringify(amended, null, 2)}\n` })
  })

  test('fails for a file that is not the descriptor the build checked', () => {
    expect(() =>
      files({ 'registry/a/calldata-A.json': { $schema: SCHEMA, metadata: { owner: 'B' } } })
    ).toThrow('The file of registry/a/calldata-A.json is not the descriptor the build checked')
    expect(() => files({ 'ambire/registry/c/calldata-C.json': { $schema: SCHEMA } })).toThrow(
      'The file of ambire/registry/c/calldata-C.json is not the descriptor the build checked'
    )
  })
})

describe('getChunkName', () => {
  test('names the chunk of a descriptor by its folder', () => {
    expect(getChunkName('registry/uniswap/calldata-X.json')).toBe('erc7730-registry-uniswap')
    expect(getChunkName('ambire/registry/cow-protocol/calldata-X.json')).toBe(
      'erc7730-ambire-registry-cow-protocol'
    )
  })

  test.each([
    'registry/a*/b/calldata-X.json',
    'registry/a"b/calldata-X.json',
    'registry/a b/x.json'
  ])(
    'fails for the folder of %s, which could break out of the comment of the chunk name',
    (path) => {
      expect(() => getChunkName(path)).toThrow('is in a folder with an unexpected name')
    }
  )
})

describe('getLoadersSource', () => {
  test('imports each descriptor from its file, by its registry path, in the chunk of its folder', () => {
    const source = getLoadersSource(
      new Map([
        ['registry/a/calldata-A.json', 'registry/a/calldata-A.json'],
        ['registry/a/calldata-gtUSDC.json', 'registry/a/calldata-gtUSDC.0123abcd.json']
      ])
    )

    expect(source).toContain('export const ERC7730_DESCRIPTOR_LOADERS')
    expect(source).toContain(
      '"registry/a/calldata-A.json": () => import(/* webpackChunkName: "erc7730-registry-a" */ "./descriptors/registry/a/calldata-A.json")'
    )
    expect(source).toContain(
      '"registry/a/calldata-gtUSDC.json": () => import(/* webpackChunkName: "erc7730-registry-a" */ "./descriptors/registry/a/calldata-gtUSDC.0123abcd.json")'
    )
  })
})

describe('serializeIndex', () => {
  test('writes each entry on a line of its own', () => {
    const serialized = serializeIndex({
      source: { repository: 'https://example.com', commit: 'abc', date: '2026-01-01' },
      calldataIndex: { 'eip155:1:0x1': 'registry/a/calldata-A.json' },
      eip712Index: {},
      includes: { 'registry/a/calldata-A.json': ['registry/common.json'] }
    })

    expect(JSON.parse(serialized).includes).toEqual({
      'registry/a/calldata-A.json': ['registry/common.json']
    })
    expect(serialized).toContain('\n    "registry/a/calldata-A.json": ["registry/common.json"]\n')
  })
})
