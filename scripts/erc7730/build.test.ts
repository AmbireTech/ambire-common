import { describe, expect, test } from '@jest/globals'

import {
  buildRegistry,
  getRegistryFileKind,
  RegistryBuildError,
  resolveIncludePath,
  UpstreamFiles
} from './build'

const SCHEMA = '../../specs/erc7730-v2.schema.json'
const KEY = 'eip155:1:0x1111111111111111111111111111111111111111'
const OTHER_KEY = 'eip155:10:0x2222222222222222222222222222222222222222'

/** The `deployments` list of registry keys */
const deploymentsOf = (...keys: string[]) =>
  keys.map((key) => {
    const [, chainId, address] = key.split(':')
    return { chainId: Number(chainId), address }
  })

const TRANSFER_FORMATS = {
  'transfer(address to,uint256 amount)': { intent: 'Send', fields: [] }
}
/** A calldata descriptor for the contracts of `keys` */
const calldataDescriptor = (keys: string[], extra: Record<string, unknown> = {}) => ({
  $schema: SCHEMA,
  context: { contract: { deployments: deploymentsOf(...keys) } },
  display: { formats: TRANSFER_FORMATS },
  ...extra
})

const PERMIT_FORMAT =
  'Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)'
/** A typed message descriptor for the contracts of `keys` */
const eip712Descriptor = (
  keys: string[],
  formats: string[] = [PERMIT_FORMAT],
  extra: Record<string, unknown> = {}
) => ({
  $schema: SCHEMA,
  context: { eip712: { deployments: deploymentsOf(...keys) } },
  display: {
    formats: Object.fromEntries(formats.map((format) => [format, { intent: 'Sign', fields: [] }]))
  },
  ...extra
})

/** Upstream files from a map of path -> parsed JSON */
const upstreamOf = (files: Record<string, unknown>): UpstreamFiles => ({
  paths: new Set(Object.keys(files)),
  read: (path) => structuredClone(files[path])
})

/** The problems a build reports, or [] if it succeeds */
const getProblems = (files: Record<string, unknown> | UpstreamFiles): string[] => {
  try {
    buildRegistry(files.paths instanceof Set ? (files as UpstreamFiles) : upstreamOf(files))
    return []
  } catch (error) {
    if (error instanceof RegistryBuildError) return error.problems
    throw error
  }
}

describe('buildRegistry', () => {
  test('indexes the descriptors by their deployments and bundles what they include', () => {
    const registry = buildRegistry(
      upstreamOf({
        'registry/a/calldata-A.json': calldataDescriptor([KEY], { includes: 'common-A.json' }),
        'registry/a/common-A.json': { $schema: SCHEMA, metadata: { owner: 'A' } },
        'registry/b/eip712-B.json': {
          ...eip712Descriptor([OTHER_KEY]),
          includes: '../../ercs/eip712-common.json'
        },
        'ercs/eip712-common.json': { $schema: SCHEMA, metadata: { owner: 'ERC' } },
        // Nothing includes it, and it has no deployments: checked, but not bundled
        'registry/c/common-Unused.json': { $schema: SCHEMA },
        'registry/c/calldata-NoDeployments.json': { $schema: SCHEMA, display: {} },
        'ercs/calldata-erc20-tokens.json': { $schema: SCHEMA },
        'index.calldata.json': { [OTHER_KEY]: 'registry/a/calldata-A.json' }
      })
    )

    expect(registry.calldataIndex).toEqual({ [KEY]: 'registry/a/calldata-A.json' })
    expect(registry.eip712Index).toEqual({ [OTHER_KEY]: { Permit: ['registry/b/eip712-B.json'] } })
    expect(Object.keys(registry.descriptors)).toEqual([
      'ercs/eip712-common.json',
      'registry/a/calldata-A.json',
      'registry/a/common-A.json',
      'registry/b/eip712-B.json'
    ])
    // Includes are rewritten to the paths of the descriptors they point at, keeping their shape
    expect(registry.descriptors['registry/a/calldata-A.json']?.includes).toBe(
      'registry/a/common-A.json'
    )
    expect(registry.descriptors['registry/b/eip712-B.json']?.includes).toBe(
      'ercs/eip712-common.json'
    )
  })

  test('does not read the index files of the registry', () => {
    const registry = buildRegistry(
      upstreamOf({
        'registry/a/calldata-A.json': calldataDescriptor([KEY]),
        'index.calldata.json': { [OTHER_KEY]: 'registry/a/calldata-A.json' },
        'index.eip712.json': 'not an index'
      })
    )

    expect(registry.calldataIndex).toEqual({ [KEY]: 'registry/a/calldata-A.json' })
  })

  test('reads the deployments and formats of a descriptor from what it includes', () => {
    const registry = buildRegistry(
      upstreamOf({
        'registry/a/calldata-A.json': { $schema: SCHEMA, includes: 'common-A.json' },
        'registry/a/common-A.json': calldataDescriptor([KEY]),
        'registry/b/eip712-B.json': {
          $schema: SCHEMA,
          includes: 'common-B.json',
          context: { eip712: { deployments: deploymentsOf(OTHER_KEY) } }
        },
        'registry/b/common-B.json': { ...eip712Descriptor([]), context: undefined }
      })
    )

    expect(registry.calldataIndex).toEqual({ [KEY]: 'registry/a/calldata-A.json' })
    expect(registry.eip712Index).toEqual({ [OTHER_KEY]: { Permit: ['registry/b/eip712-B.json'] } })
  })

  test('indexes only calldata-* and eip712-* files, as the others are only included', () => {
    const registry = buildRegistry(
      upstreamOf({
        'registry/a/calldata-A.json': calldataDescriptor([OTHER_KEY]),
        'registry/a/common-A.json': calldataDescriptor([KEY])
      })
    )

    expect(registry.calldataIndex).toEqual({ [OTHER_KEY]: 'registry/a/calldata-A.json' })
  })

  describe('where the files are', () => {
    test.each([
      ['registry/a/calldata-A.json', 'indexed'],
      ['registry/a/eip712-A.json', 'indexed'],
      ['registry/a/common-A.json', 'included'],
      ['registry/a/tests/calldata-A.tests.json', 'ignored'],
      ['registry/a/testsv2/calldata-A.tests.json', 'ignored'],
      ['registry/a/sigs/calldata-A.eip155-1-0x11.json', 'ignored'],
      ['ercs/calldata-erc20-tokens.json', 'ignored'],
      ['index.calldata.json', 'ignored'],
      ['registry/a/b/calldata-A.json', 'unexpected'],
      ['registry/a/tests/b/calldata-A.tests.json', 'unexpected'],
      ['registry/calldata-A.json', 'unexpected'],
      ['registry/a/README.md', 'unexpected'],
      ['registry/a/tests', 'unexpected']
    ])('%s is %s', (path, kind) => {
      expect(getRegistryFileKind(path)).toBe(kind)
    })

    test('ignores test cases and attestations, also ones that are not descriptors', () => {
      expect(
        getProblems({
          'registry/a/calldata-A.json': calldataDescriptor([KEY]),
          'registry/a/tests/calldata-A.tests.json': { not: 'a descriptor' },
          'registry/a/sigs/calldata-A.eip155-1-0x11.json': null
        })
      ).toEqual([])
    })

    test('fails for a file in a place the registry does not use', () => {
      expect(
        getProblems({
          'registry/a/calldata-A.json': calldataDescriptor([KEY]),
          'registry/a/b/calldata-B.json': calldataDescriptor([OTHER_KEY]),
          'registry/a/README.md': '# A'
        })
      ).toEqual([
        'registry/a/README.md is not where the registry keeps its files (`registry/<project>/<file>.json`, or tests, testsv2, sigs in a project folder)',
        'registry/a/b/calldata-B.json is not where the registry keeps its files (`registry/<project>/<file>.json`, or tests, testsv2, sigs in a project folder)'
      ])
    })

    test('fails when the registry has no descriptors', () => {
      expect(getProblems({ 'index.calldata.json': {} })).toEqual([
        'The registry has no descriptors in registry/'
      ])
    })
  })

  test('fails when a descriptor includes one that is not in the registry', () => {
    expect(
      getProblems({
        'registry/a/calldata-A.json': calldataDescriptor([KEY], {
          includes: ['common-A.json', 'common-B.json']
        })
      })
    ).toEqual([
      'registry/a/calldata-A.json (includes) points at registry/a/common-A.json, which is not in the registry',
      'registry/a/calldata-A.json (includes) points at registry/a/common-B.json, which is not in the registry'
    ])
  })

  test('fails for a descriptor of an unsupported version of ERC-7730, or of none', () => {
    expect(
      getProblems({
        'registry/a/calldata-None.json': calldataDescriptor([OTHER_KEY], { $schema: undefined }),
        'registry/a/calldata-V3.json': calldataDescriptor([KEY], {
          $schema: '../../specs/erc7730-v3.schema.json'
        }),
        'registry/a/common-V1.json': { $schema: 'erc7730-v1.schema.json' }
      })
    ).toEqual([
      'registry/a/calldata-None.json: its version of ERC-7730 is not supported: it declares none',
      'registry/a/calldata-V3.json: its version of ERC-7730 is not supported: erc7730-v3.schema.json',
      'registry/a/common-V1.json: its version of ERC-7730 is not supported: erc7730-v1.schema.json'
    ])
  })

  test('fails for invalid descriptors and files that are not JSON, also ones nothing uses', () => {
    const upstream = upstreamOf({
      'registry/a/calldata-Broken.json': null,
      'registry/a/calldata-Invalid.json': calldataDescriptor([KEY], { display: { formats: [] } }),
      'registry/a/common-Invalid.json': { $schema: SCHEMA, display: 'not a display' }
    })
    const { read } = upstream
    upstream.read = (path) => {
      if (path === 'registry/a/calldata-Broken.json') throw new Error('Unexpected token')
      return read(path)
    }

    expect(getProblems(upstream)).toEqual([
      "registry/a/calldata-Broken.json can't be read: Unexpected token",
      'registry/a/calldata-Invalid.json: it is not a valid descriptor',
      'registry/a/common-Invalid.json: it is not a valid descriptor'
    ])
  })

  describe('deployments', () => {
    test.each([
      ['not a list', { chainId: 1, address: KEY.split(':')[2] }, 'it is not a list'],
      ['an entry that is not an object', ['eip155:1'], 'an entry is not a JSON object'],
      [
        'a chain id written as text',
        [{ chainId: '1', address: KEY.split(':')[2] }],
        'the chain id "1" is not a positive whole number'
      ],
      [
        'a chain id of 0',
        [{ chainId: 0, address: KEY.split(':')[2] }],
        'the chain id 0 is not a positive whole number'
      ],
      [
        'a chain id that is not whole',
        [{ chainId: 1.5, address: KEY.split(':')[2] }],
        'the chain id 1.5 is not a positive whole number'
      ],
      [
        'a short address',
        [{ chainId: 1, address: '0x1234' }],
        'the address "0x1234" is not 20 bytes of hex'
      ],
      ['no address', [{ chainId: 1 }], 'the address undefined is not 20 bytes of hex']
    ])('fails for %s', (_, deployments, problem) => {
      expect(
        getProblems({
          'registry/a/calldata-A.json': calldataDescriptor([], {
            context: { contract: { deployments } }
          })
        })
      ).toEqual([`registry/a/calldata-A.json: context.contract.deployments: ${problem}`])
    })

    test('names the typed message list when it is not written as expected', () => {
      expect(
        getProblems({
          'registry/a/eip712-A.json': eip712Descriptor([], [PERMIT_FORMAT], {
            context: { eip712: { deployments: {} } }
          })
        })
      ).toEqual(['registry/a/eip712-A.json: context.eip712.deployments: it is not a list'])
    })

    test('writes the keys of addresses in any letter case in lowercase', () => {
      const registry = buildRegistry(
        upstreamOf({
          'registry/a/calldata-A.json': calldataDescriptor([], {
            context: {
              contract: {
                deployments: [{ chainId: 1, address: '0xABCDEF1111111111111111111111111111111111' }]
              }
            }
          })
        })
      )

      expect(registry.calldataIndex).toEqual({
        'eip155:1:0xabcdef1111111111111111111111111111111111': 'registry/a/calldata-A.json'
      })
    })

    test('fails for a descriptor with both contract and typed message deployments', () => {
      expect(
        getProblems({
          'registry/a/calldata-A.json': calldataDescriptor([KEY], {
            context: {
              contract: { deployments: deploymentsOf(KEY) },
              eip712: { deployments: deploymentsOf(KEY) }
            }
          })
        })
      ).toEqual(['registry/a/calldata-A.json: it has both contract and typed message deployments'])
    })
  })

  describe('contracts claimed by more than one descriptor', () => {
    test('fails for a contract in the deployments of two calldata descriptors', () => {
      expect(
        getProblems({
          'registry/a/calldata-A.json': calldataDescriptor([KEY]),
          'registry/b/calldata-B.json': calldataDescriptor([OTHER_KEY, KEY])
        })
      ).toEqual([
        `${KEY} is in the deployments of both registry/a/calldata-A.json and registry/b/calldata-B.json`
      ])
    })

    test('accepts a contract a descriptor lists twice', () => {
      const registry = buildRegistry(
        upstreamOf({ 'registry/a/calldata-A.json': calldataDescriptor([KEY, KEY]) })
      )

      expect(registry.calldataIndex).toEqual({ [KEY]: 'registry/a/calldata-A.json' })
    })

    test('fails for two typed message descriptors with the same format for a contract', () => {
      expect(
        getProblems({
          'registry/a/eip712-A.json': eip712Descriptor([KEY]),
          'registry/b/eip712-B.json': eip712Descriptor([KEY])
        })
      ).toEqual([
        `${KEY}: both registry/a/eip712-A.json and registry/b/eip712-B.json describe ${JSON.stringify(PERMIT_FORMAT)}`
      ])
    })

    test('indexes typed message descriptors with other formats of the same type', () => {
      const OTHER_PERMIT_FORMAT = 'Permit(address owner,address spender,uint256 value)'
      const registry = buildRegistry(
        upstreamOf({
          'registry/a/eip712-A.json': eip712Descriptor([KEY]),
          'registry/b/eip712-B.json': eip712Descriptor([KEY, OTHER_KEY], [OTHER_PERMIT_FORMAT]),
          'registry/c/eip712-C.json': eip712Descriptor([KEY], ['Order(uint256 amount)'])
        })
      )

      expect(registry.eip712Index).toEqual({
        [KEY]: {
          Order: ['registry/c/eip712-C.json'],
          Permit: ['registry/a/eip712-A.json', 'registry/b/eip712-B.json']
        },
        [OTHER_KEY]: { Permit: ['registry/b/eip712-B.json'] }
      })
    })

    test('accepts the same typed message format for different contracts', () => {
      expect(
        getProblems({
          'registry/a/eip712-A.json': eip712Descriptor([KEY]),
          'registry/b/eip712-B.json': eip712Descriptor([OTHER_KEY])
        })
      ).toEqual([])
    })
  })

  describe('typed message formats', () => {
    test('fails for typed message deployments without a format', () => {
      expect(getProblems({ 'registry/a/eip712-A.json': eip712Descriptor([KEY], []) })).toEqual([
        'registry/a/eip712-A.json: it has typed message deployments but no format'
      ])
    })

    test('fails for a format not written as `Type(...)`', () => {
      expect(
        getProblems({ 'registry/a/eip712-A.json': eip712Descriptor([KEY], ['Permit']) })
      ).toEqual([
        'registry/a/eip712-A.json: its typed message formats "Permit" are not written as `Type(...)`'
      ])
    })

    test('names a format with control characters escaped', () => {
      const problems = getProblems({
        'registry/a/eip712-A.json': eip712Descriptor([KEY], ['\u001b[2KPermit'])
      })

      expect(problems).toEqual([
        'registry/a/eip712-A.json: its typed message formats "\\u001b[2KPermit" are not written as `Type(...)`'
      ])
      expect(problems.join('')).not.toContain('\u001b')
    })

    test('keeps a primary type named `__proto__` as an entry, not as the prototype', () => {
      const registry = buildRegistry(
        upstreamOf({
          'registry/a/eip712-A.json': eip712Descriptor([KEY], ['__proto__(uint256 a)'])
        })
      )
      const entry = registry.eip712Index[KEY]!

      expect(Object.getPrototypeOf(entry)).toBe(Object.prototype)
      expect(Object.keys(entry)).toEqual(['__proto__'])
    })
  })

  describe('includes', () => {
    test('bundles includes of any depth', () => {
      const files: Record<string, unknown> = {
        'registry/a/calldata-A.json': calldataDescriptor([KEY], { includes: 'common-0.json' })
      }
      for (let level = 0; level < 8; level += 1) {
        files[`registry/a/common-${level}.json`] = {
          $schema: SCHEMA,
          ...(level < 7 ? { includes: `common-${level + 1}.json` } : {})
        }
      }

      expect(Object.keys(buildRegistry(upstreamOf(files)).descriptors)).toHaveLength(9)
    })

    test('fails for includes that loop', () => {
      expect(
        getProblems({
          'registry/a/calldata-A.json': calldataDescriptor([KEY], { includes: 'common-A.json' }),
          'registry/a/common-A.json': { $schema: SCHEMA, includes: 'common-B.json' },
          'registry/a/common-B.json': { $schema: SCHEMA, includes: 'common-A.json' }
        })
      ).toEqual(['registry/a/common-A.json: its includes loop back to it'])
    })

    test('reads includes that many descriptors share once', () => {
      // Each level includes the next one twice: read again for every path, that is 2^40 reads
      const files: Record<string, unknown> = {
        'registry/a/calldata-A.json': calldataDescriptor([KEY], {
          includes: ['common-0.json', 'common-0.json']
        })
      }
      for (let level = 0; level < 40; level += 1) {
        const next = `common-${level + 1}.json`
        files[`registry/a/common-${level}.json`] = { $schema: SCHEMA, includes: [next, next] }
      }
      files['registry/a/common-40.json'] = { $schema: SCHEMA }

      const start = Date.now()
      expect(getProblems(files)).toEqual([])
      expect(Date.now() - start).toBeLessThan(5000)
    })

    test.each([[''], [['']]])(
      'fails for a descriptor that includes an empty path (%j)',
      (includes) => {
        expect(
          getProblems({ 'registry/a/calldata-A.json': calldataDescriptor([KEY], { includes }) })
        ).toEqual(['registry/a/calldata-A.json: it includes an empty path'])
      }
    )

    test('lists every problem, not only the first', () => {
      expect(
        getProblems({
          'registry/a/calldata-A.json': calldataDescriptor([KEY], {
            includes: 'https://example.com/common.json'
          }),
          'registry/a/calldata-B.json': calldataDescriptor([OTHER_KEY], {
            includes: 'common-Missing.json'
          })
        })
      ).toHaveLength(2)
    })
  })
})

describe('resolveIncludePath', () => {
  const PARENT_PATH = 'registry/morpho/calldata-vault.json'

  test('resolves paths relative to the folder of the descriptor that includes them', () => {
    expect(resolveIncludePath('common.json', PARENT_PATH)).toBe('registry/morpho/common.json')
    expect(resolveIncludePath('./common.json', PARENT_PATH)).toBe('registry/morpho/common.json')
    expect(resolveIncludePath('../../ercs/permit.json', PARENT_PATH)).toBe('ercs/permit.json')
    expect(resolveIncludePath('/ercs/tokens.json', PARENT_PATH)).toBe('ercs/tokens.json')
    expect(resolveIncludePath('common a#1?.json', PARENT_PATH)).toBe(
      'registry/morpho/common a#1?.json'
    )
  })

  test('refuses URLs, paths outside the registry and files that are not JSON', () => {
    expect(() => resolveIncludePath('https://example.com/common.json', PARENT_PATH)).toThrow('URL')
    expect(() => resolveIncludePath('../../../outside.json', PARENT_PATH)).toThrow('outside')
    expect(() => resolveIncludePath('common.yaml', PARENT_PATH)).toThrow('not JSON')
  })
})
