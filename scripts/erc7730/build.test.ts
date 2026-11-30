import { describe, expect, test } from '@jest/globals'

import { getEip712EncodeTypeHashFromString } from '../../src/libs/humanizer/erc7730/eip712'
import {
  buildRegistry,
  isIndexedDescriptorPath,
  RegistryBuildError,
  resolveIncludePath,
  UpstreamFiles
} from './build'

const SCHEMA = '../../specs/erc7730-v2.schema.json'
const KEY = 'eip155:1:0x1111111111111111111111111111111111111111'
const OTHER_KEY = 'eip155:10:0x2222222222222222222222222222222222222222'

const descriptor = (extra: Record<string, unknown> = {}) => ({
  $schema: SCHEMA,
  display: { formats: { 'transfer(address to,uint256 amount)': { intent: 'Send', fields: [] } } },
  ...extra
})

const PERMIT_FORMAT =
  'Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)'
const PERMIT_HASH = getEip712EncodeTypeHashFromString(PERMIT_FORMAT)
const permitDescriptor = (extra: Record<string, unknown> = {}) => ({
  $schema: SCHEMA,
  display: { formats: { [PERMIT_FORMAT]: { intent: 'Permit', fields: [] } } },
  ...extra
})

/** Upstream files from a map of path -> parsed JSON */
const upstreamOf = (files: Record<string, unknown>): UpstreamFiles => ({
  paths: new Set(Object.keys(files)),
  read: (path) => structuredClone(files[path])
})

/** Upstream files, with the keys of the indexes written into the deployments of their descriptors */
const withIndexes = (
  files: Record<string, unknown>,
  calldataIndex: Record<string, string> = {},
  eip712Index: Record<string, Record<string, { path: string; encodeTypeHashes?: string[] }[]>> = {}
) => {
  const withDeployments: Record<string, any> = structuredClone(files)
  const addDeployment = (path: string, kind: 'contract' | 'eip712', key: string) => {
    const descriptor = withDeployments[path]
    if (!descriptor || typeof descriptor !== 'object') return
    const [, chainId, address] = key.split(':')
    descriptor.context ??= {}
    descriptor.context[kind] ??= { deployments: [] }
    descriptor.context[kind].deployments.push({ chainId: Number(chainId), address })
  }
  Object.entries(calldataIndex).forEach(([key, path]) => addDeployment(path, 'contract', key))
  Object.entries(eip712Index).forEach(([key, entriesByPrimaryType]) =>
    Object.values(entriesByPrimaryType)
      .flat()
      .forEach(({ path }) => addDeployment(path, 'eip712', key))
  )

  return upstreamOf(withDeployments)
}

/** The problems a build reports, or [] if it succeeds */
const getProblems = (upstream: UpstreamFiles): string[] => {
  try {
    buildRegistry(upstream)
    return []
  } catch (error) {
    if (error instanceof RegistryBuildError) return error.problems
    throw error
  }
}

describe('buildRegistry', () => {
  test('bundles the indexed descriptors and what they include', () => {
    const upstream = withIndexes(
      {
        'registry/a/calldata-A.json': descriptor({ includes: 'common-A.json' }),
        'registry/a/common-A.json': { $schema: SCHEMA, metadata: { owner: 'A' } },
        'registry/b/eip712-B.json': { $schema: SCHEMA, includes: '../../ercs/eip712-permit.json' },
        'ercs/eip712-permit.json': permitDescriptor(),
        'registry/unused/common-Unused.json': descriptor(),
        'index.calldata.json': { [OTHER_KEY]: 'registry/unused/common-Unused.json' }
      },
      { [KEY]: 'registry/a/calldata-A.json' },
      {
        [OTHER_KEY]: {
          Permit: [{ path: 'registry/b/eip712-B.json', encodeTypeHashes: [PERMIT_HASH] }]
        }
      }
    )

    const registry = buildRegistry(upstream)

    expect(Object.keys(registry.descriptors)).toEqual([
      'ercs/eip712-permit.json',
      'registry/a/calldata-A.json',
      'registry/a/common-A.json',
      'registry/b/eip712-B.json'
    ])
    expect(registry.calldataIndex).toEqual({ [KEY]: 'registry/a/calldata-A.json' })
    expect(registry.eip712Index[OTHER_KEY]).toEqual({ Permit: ['registry/b/eip712-B.json'] })
    // Includes are rewritten to the paths of the descriptors they point at, keeping their shape
    expect(registry.descriptors['registry/a/calldata-A.json']?.includes).toBe(
      'registry/a/common-A.json'
    )
    expect(registry.descriptors['registry/b/eip712-B.json']?.includes).toBe(
      'ercs/eip712-permit.json'
    )
  })

  test.each([
    ['registry/a/calldata-A.json', true],
    ['registry/a/eip712-A.json', true],
    ['registry/a/common-A.json', false],
    ['registry/a/tests/calldata-A.tests.json', false],
    ['registry/a/testsv2/calldata-A.tests.json', false],
    ['registry/a/sigs/calldata-A.eip155-1-0x11.json', false],
    ['ercs/calldata-erc20-tokens.json', false],
    ['index.calldata.json', false]
  ])('indexes %s: %s', (path, isIndexed) => {
    expect(isIndexedDescriptorPath(path)).toBe(isIndexed)
  })

  test('fails for a file of registry/ in a place the registry does not use', () => {
    const upstream = withIndexes(
      {
        'registry/a/calldata-A.json': descriptor(),
        'registry/a/b/calldata-B.json': descriptor(),
        'registry/calldata-C.json': descriptor(),
        'registry/a/README.md': '# A'
      },
      { [KEY]: 'registry/a/calldata-A.json' }
    )

    expect(getProblems(upstream)).toEqual([
      'registry/a/README.md is not where the registry keeps its descriptors',
      'registry/a/b/calldata-B.json is not where the registry keeps its descriptors',
      'registry/calldata-C.json is not where the registry keeps its descriptors'
    ])
  })

  test('fails when a descriptor includes one that is not in the registry', () => {
    const upstream = withIndexes(
      {
        'registry/a/calldata-A.json': descriptor({ includes: ['common-A.json', 'common-B.json'] })
      },
      { [KEY]: 'registry/a/calldata-A.json' }
    )

    expect(getProblems(upstream)).toEqual([
      'registry/a/calldata-A.json (includes) points at registry/a/common-A.json, which is not in the registry',
      'registry/a/calldata-A.json (includes) points at registry/a/common-B.json, which is not in the registry'
    ])
  })

  test('fails for a descriptor of an unsupported version of ERC-7730, or of none', () => {
    const upstream = withIndexes(
      {
        'registry/a/calldata-V3.json': descriptor({
          $schema: '../../specs/erc7730-v3.schema.json'
        }),
        'registry/a/calldata-None.json': descriptor({ $schema: undefined })
      },
      { [KEY]: 'registry/a/calldata-V3.json', [OTHER_KEY]: 'registry/a/calldata-None.json' }
    )

    expect(getProblems(upstream)).toEqual([
      'registry/a/calldata-None.json: its version of ERC-7730 is not supported: it declares none',
      'registry/a/calldata-V3.json: its version of ERC-7730 is not supported: erc7730-v3.schema.json'
    ])
  })

  test('fails for an included descriptor of an unsupported version', () => {
    const upstream = withIndexes(
      {
        'registry/a/calldata-A.json': descriptor({ includes: 'common-A.json' }),
        'registry/a/common-A.json': { $schema: 'erc7730-v1.schema.json' }
      },
      { [KEY]: 'registry/a/calldata-A.json' }
    )

    expect(getProblems(upstream)).toEqual([
      'registry/a/common-A.json: its version of ERC-7730 is not supported: erc7730-v1.schema.json'
    ])
  })

  test('fails for invalid descriptors and files that are not JSON', () => {
    const upstream: UpstreamFiles = {
      ...withIndexes(
        {
          'registry/a/calldata-Invalid.json': descriptor({ display: { formats: [] } }),
          'registry/a/calldata-Broken.json': null
        },
        {
          [KEY]: 'registry/a/calldata-Invalid.json',
          [OTHER_KEY]: 'registry/a/calldata-Broken.json'
        }
      )
    }
    const { read } = upstream
    upstream.read = (path) => {
      if (path === 'registry/a/calldata-Broken.json') throw new Error('Unexpected token')
      return read(path)
    }

    expect(getProblems(upstream)).toEqual([
      "registry/a/calldata-Broken.json can't be read: Unexpected token",
      'registry/a/calldata-Invalid.json: it is not a valid descriptor'
    ])
  })

  test.each([
    ['not a list', {}, 'it is not a list'],
    ['a chain id written as text', [{ chainId: '1', address: KEY.slice(9) }], 'the chain id "1"'],
    ['a chain id of 0', [{ chainId: 0, address: KEY.slice(9) }], 'the chain id 0'],
    ['a short address', [{ chainId: 1, address: '0x12' }], 'the address "0x12"'],
    ['an entry that is not an object', ['eip155:1'], 'the chain id undefined']
  ])('fails for deployments with %s', (_, deployments, problem) => {
    const upstream = upstreamOf({
      'registry/a/calldata-A.json': descriptor({ context: { contract: { deployments } } })
    })

    expect(getProblems(upstream)).toEqual([
      expect.stringContaining(
        `registry/a/calldata-A.json: context.contract.deployments: ${problem}`
      )
    ])
  })

  test('indexes addresses written in any letter case in lowercase', () => {
    const upstream = withIndexes(
      { 'registry/a/calldata-A.json': descriptor() },
      { 'eip155:1:0xAbCdEf1111111111111111111111111111111111': 'registry/a/calldata-A.json' }
    )

    expect(buildRegistry(upstream).calldataIndex).toEqual({
      'eip155:1:0xabcdef1111111111111111111111111111111111': 'registry/a/calldata-A.json'
    })
  })

  test('fails for a contract in the deployments of two calldata descriptors', () => {
    const deployments = [{ chainId: 1, address: KEY.slice(9) }]
    const upstream = upstreamOf({
      'registry/a/calldata-A.json': descriptor({ context: { contract: { deployments } } }),
      'registry/b/calldata-B.json': descriptor({ context: { contract: { deployments } } })
    })

    expect(getProblems(upstream)).toEqual([
      `${KEY} is in the deployments of both registry/a/calldata-A.json and registry/b/calldata-B.json`
    ])
  })

  test('fails for a descriptor with both contract and typed message deployments', () => {
    const upstream = withIndexes(
      { 'registry/a/calldata-A.json': permitDescriptor() },
      { [KEY]: 'registry/a/calldata-A.json' },
      { [KEY]: { Permit: [{ path: 'registry/a/calldata-A.json' }] } }
    )

    expect(getProblems(upstream)).toEqual([
      'registry/a/calldata-A.json: it has both contract and typed message deployments'
    ])
  })

  test('lists every problem, not only the first', () => {
    const upstream = withIndexes(
      {
        'registry/a/calldata-A.json': descriptor({ includes: 'https://example.com/common.json' }),
        'registry/b/calldata-B.json': descriptor({ includes: 'common-Missing.json' })
      },
      { [KEY]: 'registry/a/calldata-A.json', [OTHER_KEY]: 'registry/b/calldata-B.json' }
    )

    expect(getProblems(upstream)).toHaveLength(2)
  })

  test('bundles includes of any depth', () => {
    const files: Record<string, unknown> = {}
    for (let level = 0; level < 8; level += 1) {
      files[`registry/a/${level ? 'common' : 'calldata'}-${level}.json`] = descriptor(
        level < 7 ? { includes: `common-${level + 1}.json` } : {}
      )
    }

    const registry = buildRegistry(withIndexes(files, { [KEY]: 'registry/a/calldata-0.json' }))

    expect(Object.keys(registry.descriptors)).toHaveLength(8)
  })

  test('reads includes that many descriptors share once, and fails for includes that loop', () => {
    // Each level includes the next one twice: read again for every path, that is 2^40 reads
    const files: Record<string, unknown> = {}
    for (let level = 0; level < 40; level += 1) {
      const next = `common-${level + 1}.json`
      files[`registry/a/${level ? 'common' : 'calldata'}-${level}.json`] = descriptor({
        includes: [next, next]
      })
    }
    files['registry/a/common-40.json'] = descriptor()
    const start = Date.now()

    expect(getProblems(withIndexes(files, { [KEY]: 'registry/a/calldata-0.json' }))).toEqual([])
    expect(Date.now() - start).toBeLessThan(5000)

    files['registry/a/common-40.json'] = descriptor({ includes: 'common-1.json' })
    expect(getProblems(withIndexes(files, { [KEY]: 'registry/a/calldata-0.json' }))).toEqual([
      'registry/a/common-1.json: its includes loop back to it'
    ])
  })

  describe('typed message descriptors', () => {
    const PATH = 'registry/b/eip712-B.json'
    const OTHER_PATH = 'registry/c/eip712-C.json'

    test('indexes descriptors with other formats of the same type', () => {
      const otherPermit = descriptor({
        display: { formats: { 'Permit(address owner)': { fields: [] } } }
      })
      const upstream = withIndexes(
        { [PATH]: permitDescriptor(), [OTHER_PATH]: otherPermit },
        {},
        { [KEY]: { Permit: [{ path: PATH }, { path: OTHER_PATH }] } }
      )

      expect(buildRegistry(upstream).eip712Index).toEqual({
        [KEY]: { Permit: [PATH, OTHER_PATH] }
      })
    })

    test('fails for two descriptors with the same format for a contract', () => {
      const upstream = withIndexes(
        { [PATH]: permitDescriptor(), [OTHER_PATH]: permitDescriptor() },
        {},
        { [KEY]: { Permit: [{ path: PATH }, { path: OTHER_PATH }] } }
      )

      expect(getProblems(upstream)).toEqual([
        `${KEY}: both ${PATH} and ${OTHER_PATH} describe ${PERMIT_FORMAT}`
      ])
    })

    test.each([
      ['no format', { formats: {} }],
      ['a format not written as `Type(...)`', { formats: { Permit: { fields: [] } } }]
    ])('fails for %s', (_, display) => {
      const upstream = withIndexes(
        { [PATH]: permitDescriptor({ display }) },
        {},
        { [KEY]: { Permit: [{ path: PATH }] } }
      )

      expect(getProblems(upstream)).toEqual([
        `${PATH}: its typed message formats are missing or not written as \`Type(...)\``
      ])
    })

    test('keeps a primary type named `__proto__` as an entry, not as the prototype', () => {
      const upstream = withIndexes(
        {
          [PATH]: permitDescriptor({
            display: { formats: { '__proto__(uint256 a)': { fields: [] } } }
          })
        },
        {},
        { [KEY]: { Permit: [{ path: PATH }] } }
      )
      const entry = buildRegistry(upstream).eip712Index[KEY]!

      expect(Object.keys(entry)).toEqual(['__proto__'])
      expect(Object.getPrototypeOf(entry)).toBe(null)
    })
  })

  test.each([[''], [['']]])(
    'fails for a descriptor that includes an empty path (%j)',
    (includes) => {
      const upstream = withIndexes(
        { 'registry/a/calldata-A.json': descriptor({ includes }) },
        { [KEY]: 'registry/a/calldata-A.json' }
      )

      expect(getProblems(upstream)).toEqual([
        'registry/a/calldata-A.json: it includes an empty path'
      ])
    }
  )

  test('fails when the registry has no descriptors', () => {
    expect(getProblems(upstreamOf({ 'index.calldata.json': {} }))).toEqual([
      'The registry has no descriptors'
    ])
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
