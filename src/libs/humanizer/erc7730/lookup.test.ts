import { describe, expect, jest, test } from '@jest/globals'

import { declareSupportedSchema } from '../../../../test/mocks/erc7730Registry'
import { Message } from '../../../interfaces/userRequest'
import { AccountOp } from '../../accountOp/accountOp'
import { readSafeSingletons } from '../../safe/readSafeSingletons'
import { loadSafeSingletons } from '../../safe/singletonLookup'
import { ERC7730_DESCRIPTOR_WAIT_MS } from './consts'
import { resolveErc7730Descriptors, resolveErc7730MessageDescriptor } from './registry'
import { SAFE_PROXY_V1_4_1_RUNTIME_CODE } from './testDescriptors'
import { Erc7730ErrorHandler, Erc7730Registry } from './types'
import { getUnknownSafesForAccountOp, getUnknownSafesForMessage } from './unknownSafes'

const CONTRACT_ADDRESS = '0x1111111111111111111111111111111111111111'
const VERIFYING_CONTRACT = '0x3333333333333333333333333333333333333333'
const REGISTRY_PATH = 'registry/test/controller.json'
const INCLUDED_PATH = 'registry/test/common.json'
const EIP712_PATH = 'registry/test/eip712.json'

const CONTRACT_DESCRIPTOR = {
  display: { formats: { 'test()': { intent: 'Controller test', fields: [] } } }
}

const makeRegistry = (overrides: Partial<Erc7730Registry> = {}): Erc7730Registry => ({
  calldataIndex: { [`eip155:1:${CONTRACT_ADDRESS}`]: REGISTRY_PATH },
  eip712Index: {},
  descriptors: { [REGISTRY_PATH]: CONTRACT_DESCRIPTOR },
  ...overrides
})

const accountOp = {
  chainId: 1n,
  calls: [{ to: CONTRACT_ADDRESS, value: 0n, data: '0x12345678' }]
} as AccountOp

/** Describes accountOps and messages with a registry, collecting the errors reported */
const makeLookup = (registry: Erc7730Registry, providers?: any) => {
  const emittedErrors: Parameters<Erc7730ErrorHandler>[0][] = []
  const options = {
    registry,
    onError: ((details) => emittedErrors.push(details)) as Erc7730ErrorHandler,
    getProvider: (chainId: bigint) => providers?.providers[chainId.toString()]
  }

  return {
    emittedErrors,
    async getDescriptorsForAccountOp(op: AccountOp) {
      const safeSingletons = await loadSafeSingletons(
        (known) => getUnknownSafesForAccountOp(op, { ...options, safeSingletons: known }),
        (safes) => readSafeSingletons(safes, options)
      )

      return resolveErc7730Descriptors(op, { ...options, safeSingletons })
    },
    async getDescriptorForMessage(message: Message) {
      const safeSingletons = await loadSafeSingletons(
        (known) => getUnknownSafesForMessage(message, { ...options, safeSingletons: known }),
        (safes) => readSafeSingletons(safes, options)
      )

      return resolveErc7730MessageDescriptor(message, { ...options, safeSingletons })
    }
  }
}

const makeController = (registry: Erc7730Registry, providers?: any) =>
  makeLookup(declareSupportedSchema(registry), providers)

describe('ERC-7730 lookup', () => {
  test('describes a call with the descriptor the registry has for its contract', async () => {
    const controller = makeController(makeRegistry())

    const descriptors = await controller.getDescriptorsForAccountOp(accountOp)

    expect(descriptors[0]?.path).toBe(REGISTRY_PATH)
    expect(descriptors[0]?.descriptor.display?.formats?.['test()']?.intent).toBe('Controller test')
    expect(controller.emittedErrors).toEqual([])
  })

  test('returns no descriptor for a contract the registry does not have', async () => {
    const controller = makeController(makeRegistry({ calldataIndex: {} }))

    await expect(controller.getDescriptorsForAccountOp(accountOp)).resolves.toEqual({})
    expect(controller.emittedErrors).toEqual([])
  })

  test('merges the descriptors a descriptor includes', async () => {
    const controller = makeController(
      makeRegistry({
        descriptors: {
          [REGISTRY_PATH]: { ...CONTRACT_DESCRIPTOR, includes: INCLUDED_PATH },
          [INCLUDED_PATH]: { metadata: { owner: 'Included owner' } }
        }
      })
    )

    const descriptors = await controller.getDescriptorsForAccountOp(accountOp)

    expect(descriptors[0]?.descriptor.metadata?.owner).toBe('Included owner')
    expect(descriptors[0]?.descriptor.display?.formats?.['test()']?.intent).toBe('Controller test')
  })

  describe('includes', () => {
    /** A registry whose descriptor includes a chain of `levels` descriptors */
    const withIncludeChain = (levels: number) => {
      const descriptors: Erc7730Registry['descriptors'] = {
        [REGISTRY_PATH]: { ...CONTRACT_DESCRIPTOR, includes: 'registry/test/level-1.json' }
      }
      for (let level = 1; level <= levels; level += 1) {
        descriptors[`registry/test/level-${level}.json`] =
          level < levels
            ? { includes: `registry/test/level-${level + 1}.json` }
            : { metadata: { owner: 'Deepest include' } }
      }
      return makeRegistry({ descriptors })
    }

    test.each([5, 8])('merges a chain of %i includes', async (levels) => {
      const controller = makeController(withIncludeChain(levels))

      const descriptors = await controller.getDescriptorsForAccountOp(accountOp)

      expect(descriptors[0]?.descriptor.metadata?.owner).toBe('Deepest include')
      expect(descriptors[0]?.descriptor.display?.formats?.['test()']?.intent).toBe(
        'Controller test'
      )
      expect(controller.emittedErrors).toEqual([])
    })

    test.each([
      ['the descriptor itself', { [REGISTRY_PATH]: { includes: REGISTRY_PATH } }],
      [
        'each other',
        {
          [REGISTRY_PATH]: { includes: INCLUDED_PATH },
          [INCLUDED_PATH]: { includes: REGISTRY_PATH, metadata: { owner: 'Included owner' } }
        }
      ],
      [
        'further down',
        {
          [REGISTRY_PATH]: { includes: INCLUDED_PATH },
          [INCLUDED_PATH]: { includes: EIP712_PATH, metadata: { owner: 'Included owner' } },
          [EIP712_PATH]: { includes: INCLUDED_PATH }
        }
      ]
    ])(
      'merges includes that loop, each once: %s',
      async (_, descriptors: Record<string, object>) => {
        const controller = makeController(
          makeRegistry({
            descriptors: {
              ...descriptors,
              [REGISTRY_PATH]: { ...CONTRACT_DESCRIPTOR, ...descriptors[REGISTRY_PATH] }
            }
          })
        )

        const found = await controller.getDescriptorsForAccountOp(accountOp)

        expect(found[0]?.descriptor.display?.formats?.['test()']?.intent).toBe('Controller test')
        if (INCLUDED_PATH in descriptors) {
          expect(found[0]?.descriptor.metadata?.owner).toBe('Included owner')
        }
        expect(controller.emittedErrors).toEqual([])
      }
    )

    test('does not use a descriptor whose looping includes reach a missing file', async () => {
      const controller = makeController(
        makeRegistry({
          descriptors: {
            [REGISTRY_PATH]: { ...CONTRACT_DESCRIPTOR, includes: INCLUDED_PATH },
            [INCLUDED_PATH]: { includes: [REGISTRY_PATH, EIP712_PATH] }
          }
        })
      )

      await expect(controller.getDescriptorsForAccountOp(accountOp)).resolves.toEqual({})
      expect(controller.emittedErrors.map(({ error }) => error.message)).toEqual([
        'An ERC-7730 descriptor is not in the registry'
      ])
    })

    // Both of the descriptor's includes include the shared one, and only the first changes it
    test.each([
      ['first', [INCLUDED_PATH, EIP712_PATH]],
      ['last', [EIP712_PATH, INCLUDED_PATH]]
    ])('keeps what a descriptor changes of a shared include, listed %s', async (_, includes) => {
      const SHARED_PATH = 'registry/test/shared.json'
      const controller = makeController(
        makeRegistry({
          descriptors: {
            [REGISTRY_PATH]: { ...CONTRACT_DESCRIPTOR, includes },
            [INCLUDED_PATH]: { includes: SHARED_PATH, metadata: { owner: 'Changed' } },
            [EIP712_PATH]: { includes: SHARED_PATH },
            [SHARED_PATH]: { metadata: { owner: 'Shared', contractName: 'Shared name' } }
          }
        })
      )

      const found = await controller.getDescriptorsForAccountOp(accountOp)

      expect(found[0]?.descriptor.metadata).toEqual({
        owner: 'Changed',
        contractName: 'Shared name'
      })
    })

    test('keeps the rest of a format that the descriptor changes part of', async () => {
      const fields = [{ path: 'amount', label: 'Amount', format: 'raw' }]
      const controller = makeController(
        makeRegistry({
          descriptors: {
            [REGISTRY_PATH]: {
              includes: INCLUDED_PATH,
              display: { formats: { 'test()': { intent: 'Own intent' } } }
            },
            [INCLUDED_PATH]: { display: { formats: { 'test()': { intent: 'Shared', fields } } } }
          }
        })
      )

      const found = await controller.getDescriptorsForAccountOp(accountOp)

      expect(found[0]?.descriptor.display?.formats?.['test()']).toEqual({
        intent: 'Own intent',
        fields
      })
    })

    // 2 to the 40th paths lead to the last descriptor, so this only ends if each is merged once
    const LEVELS = 40
    const levelPath = (level: number, side: string) => `registry/test/level-${level}${side}.json`
    const sharedIncludes = {
      'each level lists the next twice': (level: number) => [
        levelPath(level + 1, 'a'),
        levelPath(level + 1, 'a')
      ],
      'two descriptors of each level include both of the next': (level: number) => [
        levelPath(level + 1, 'a'),
        levelPath(level + 1, 'b')
      ]
    }

    test.each(Object.entries(sharedIncludes))(
      'merges includes that many paths lead to: %s',
      async (_, getIncludesOfLevel) => {
        const format = 'Order(uint256 amount)'
        const descriptors: Erc7730Registry['descriptors'] = {
          [REGISTRY_PATH]: { ...CONTRACT_DESCRIPTOR, includes: getIncludesOfLevel(0) }
        }
        for (let level = 1; level <= LEVELS; level += 1) {
          ;['a', 'b'].forEach((side) => {
            descriptors[levelPath(level, side)] =
              level < LEVELS
                ? { includes: getIncludesOfLevel(level) }
                : { display: { formats: { [format]: { intent: 'Place order', fields: [] } } } }
          })
        }
        const controller = makeController(
          makeRegistry({
            eip712Index: { [`eip155:1:${VERIFYING_CONTRACT}`]: [REGISTRY_PATH] },
            descriptors
          })
        )

        const found = await controller.getDescriptorsForAccountOp(accountOp)
        const forMessage = await controller.getDescriptorForMessage({
          content: {
            kind: 'typedMessage',
            types: { Order: [{ name: 'amount', type: 'uint256' }] },
            domain: { chainId: 1, verifyingContract: VERIFYING_CONTRACT },
            message: { amount: '1' },
            primaryType: 'Order'
          },
          chainId: 1n
        } as unknown as Message)

        expect(found[0]?.descriptor.display?.formats?.[format]?.intent).toBe('Place order')
        expect(forMessage?.path).toBe(REGISTRY_PATH)
        expect(controller.emittedErrors).toEqual([])
      }
    )
  })

  test('describes a typed message with a format of an included descriptor', async () => {
    const controller = makeController(
      makeRegistry({
        eip712Index: { [`eip155:1:${VERIFYING_CONTRACT}`]: [EIP712_PATH] },
        descriptors: {
          [EIP712_PATH]: { includes: INCLUDED_PATH },
          [INCLUDED_PATH]: {
            display: { formats: { 'Order(uint256 amount)': { intent: 'Place order', fields: [] } } }
          }
        }
      })
    )

    const descriptor = await controller.getDescriptorForMessage({
      content: {
        kind: 'typedMessage',
        types: { Order: [{ name: 'amount', type: 'uint256' }] },
        domain: { chainId: 1, verifyingContract: VERIFYING_CONTRACT },
        message: { amount: '1' },
        primaryType: 'Order'
      },
      chainId: 1n
    } as unknown as Message)

    expect(descriptor?.path).toBe(EIP712_PATH)
    expect(descriptor?.descriptor.display?.formats?.['Order(uint256 amount)']?.intent).toBe(
      'Place order'
    )
  })

  describe('versions of ERC-7730', () => {
    // These build the controller directly, so that no schema is declared for them
    const describeCall = async (descriptors: Erc7730Registry['descriptors']) => {
      const controller = makeLookup(makeRegistry({ descriptors }))
      const found = await controller.getDescriptorsForAccountOp(accountOp)

      return { found, errors: controller.emittedErrors.map(({ error }) => error.message) }
    }
    const declaring = ($schema: unknown) => ({ $schema, ...CONTRACT_DESCRIPTOR })

    test.each([
      '../../specs/erc7730-v2.schema.json',
      'https://eips.ethereum.org/assets/eip-7730/erc7730-v2.schema.json'
    ])('uses a descriptor that declares %s', async ($schema) => {
      const { found, errors } = await describeCall({ [REGISTRY_PATH]: declaring($schema) })

      expect(found[0]?.path).toBe(REGISTRY_PATH)
      expect(errors).toEqual([])
    })

    test.each([
      ['a newer version', '../../specs/erc7730-v3.schema.json', 'erc7730-v3.schema.json'],
      ['an older version', '../../specs/erc7730-v1.schema.json', 'erc7730-v1.schema.json'],
      [
        'a supported name only as a folder',
        'https://example.com/erc7730-v2.schema.json/erc7730-v3.schema.json',
        'erc7730-v3.schema.json'
      ],
      ['an empty schema', '', 'none declared'],
      ['a schema that is not a text', 2, 'none declared'],
      ['no schema', undefined, 'none declared']
    ])('does not use a descriptor with %s, and reports it', async (_, $schema, reported) => {
      const { found, errors } = await describeCall({ [REGISTRY_PATH]: declaring($schema) })

      expect(found).toEqual({})
      expect(errors).toEqual([`Unsupported ERC-7730 schema: ${reported}`])
    })

    test('reports a newer version as unsupported even when its shape changed', async () => {
      const { errors } = await describeCall({
        [REGISTRY_PATH]: {
          $schema: '../../specs/erc7730-v3.schema.json',
          display: { formats: 'a new shape' }
        }
      })

      expect(errors).toEqual(['Unsupported ERC-7730 schema: erc7730-v3.schema.json'])
    })

    test('does not use a descriptor that includes a file of an unsupported version', async () => {
      const { found, errors } = await describeCall({
        [REGISTRY_PATH]: {
          ...declaring('../../specs/erc7730-v2.schema.json'),
          includes: INCLUDED_PATH
        },
        [INCLUDED_PATH]: { $schema: '../../specs/erc7730-v3.schema.json' }
      })

      expect(found).toEqual({})
      expect(errors).toEqual(['Unsupported ERC-7730 schema: erc7730-v3.schema.json'])
    })
  })

  test('reports and skips an index entry whose descriptor is not in the registry', async () => {
    const controller = makeController(makeRegistry({ descriptors: {} }))

    await expect(controller.getDescriptorsForAccountOp(accountOp)).resolves.toEqual({})
    expect(controller.emittedErrors).toHaveLength(1)
    expect(controller.emittedErrors[0]?.error.message).toBe(
      'An ERC-7730 descriptor is not in the registry'
    )
  })

  test.each([
    ['is missing', {}],
    ['is invalid', { [REGISTRY_PATH]: { display: { formats: 'not formats' } } }],
    ['is not an object', { [REGISTRY_PATH]: 'not a descriptor' }],
    [
      'includes a missing file',
      { [REGISTRY_PATH]: { ...CONTRACT_DESCRIPTOR, includes: INCLUDED_PATH } }
    ]
  ])('does not name a descriptor that %s in the errors it reports', async (_, descriptors) => {
    const controller = makeController(makeRegistry({ descriptors }))

    await controller.getDescriptorsForAccountOp(accountOp)

    expect(controller.emittedErrors.length).toBeGreaterThan(0)
    controller.emittedErrors.forEach(({ message, error }) => {
      expect(`${message} ${error.message}`).not.toContain('registry/test')
    })
  })

  test('reports and skips an invalid descriptor instead of using it', async () => {
    const controller = makeController(
      makeRegistry({ descriptors: { [REGISTRY_PATH]: { display: { formats: 'not formats' } } } })
    )

    await expect(controller.getDescriptorsForAccountOp(accountOp)).resolves.toEqual({})
    expect(controller.emittedErrors).toHaveLength(1)
  })

  // An accountOp is humanized again on every update of it
  test('reports an invalid descriptor only the first time it is looked up', async () => {
    const controller = makeController(
      makeRegistry({ descriptors: { [REGISTRY_PATH]: { display: { formats: 'not formats' } } } })
    )

    await controller.getDescriptorsForAccountOp(accountOp)
    await controller.getDescriptorsForAccountOp(accountOp)

    await expect(controller.getDescriptorsForAccountOp(accountOp)).resolves.toEqual({})
    expect(controller.emittedErrors).toHaveLength(1)
  })

  test('reports a missing descriptor only the first time it is looked up', async () => {
    const controller = makeController(makeRegistry({ descriptors: {} }))

    await controller.getDescriptorsForAccountOp(accountOp)
    await controller.getDescriptorsForAccountOp(accountOp)

    await expect(controller.getDescriptorsForAccountOp(accountOp)).resolves.toEqual({})
    expect(controller.emittedErrors).toHaveLength(1)
  })

  test('still follows a Safe proxy whose own descriptor is invalid', async () => {
    const SAFE_SINGLETON = '0x41675c099f32341bf84bfc5382af534df5c7461a'
    const SAFE_PATH = 'registry/safe/calldata-Safe-1.4.1.json'
    const provider = {
      getCode: jest.fn(async () => SAFE_PROXY_V1_4_1_RUNTIME_CODE),
      getStorage: jest.fn(async () => `0x000000000000000000000000${SAFE_SINGLETON.slice(2)}`)
    }
    const controller = makeController(
      makeRegistry({
        calldataIndex: {
          [`eip155:1:${CONTRACT_ADDRESS}`]: REGISTRY_PATH,
          [`eip155:1:${SAFE_SINGLETON}`]: SAFE_PATH
        },
        descriptors: {
          [REGISTRY_PATH]: { display: { formats: 'not formats' } },
          [SAFE_PATH]: CONTRACT_DESCRIPTOR
        }
      }),
      { providers: { '1': provider }, initialLoadPromise: undefined }
    )

    const descriptors = await controller.getDescriptorsForAccountOp(accountOp)

    expect(descriptors[0]?.path).toBe(SAFE_PATH)
    expect(controller.emittedErrors).toHaveLength(1)
  })

  // `constructor` and `toString` exist on every object through its prototype
  test('does not take what an object inherits for the descriptor of a contract', async () => {
    const controller = makeController(
      makeRegistry({ calldataIndex: { [`eip155:1:${CONTRACT_ADDRESS}`]: 'constructor' } })
    )

    await expect(controller.getDescriptorsForAccountOp(accountOp)).resolves.toEqual({})
    expect(controller.emittedErrors).toHaveLength(1)
  })

  test('does not take what an object inherits for an included descriptor', async () => {
    const controller = makeController(
      makeRegistry({
        descriptors: { [REGISTRY_PATH]: { ...CONTRACT_DESCRIPTOR, includes: 'toString' } }
      })
    )

    await expect(controller.getDescriptorsForAccountOp(accountOp)).resolves.toEqual({})
    expect(controller.emittedErrors).toHaveLength(1)
  })

  test('describes a typed message with the descriptor matching its primary type', async () => {
    const controller = makeController(
      makeRegistry({
        eip712Index: {
          [`eip155:1:${VERIFYING_CONTRACT}`]: [EIP712_PATH]
        },
        descriptors: {
          [EIP712_PATH]: {
            display: {
              formats: {
                'Order(uint256 amount)': {
                  intent: 'Place order',
                  fields: [{ path: 'amount', label: 'Amount', visible: 'always' }]
                }
              }
            }
          }
        }
      })
    )
    const message = {
      content: {
        kind: 'typedMessage',
        types: { Order: [{ name: 'amount', type: 'uint256' }] },
        domain: { chainId: 1, verifyingContract: VERIFYING_CONTRACT },
        message: { amount: '1' },
        primaryType: 'Order'
      },
      chainId: 1n
    } as unknown as Message

    const descriptor = await controller.getDescriptorForMessage(message)

    expect(descriptor?.path).toBe(EIP712_PATH)
    expect(controller.emittedErrors).toEqual([])
  })

  test.each([
    ['first', ['A', 'B']],
    ['second', ['B', 'A']]
  ])(
    'finds the format of a typed message in an include that loops, with A read %s',
    async (_, order) => {
      const OTHER_CONTRACT = '0x4444444444444444444444444444444444444444'
      const LOOP_A = 'registry/test/eip712-LoopA.json'
      const LOOP_B = 'registry/test/eip712-LoopB.json'
      const contracts = { A: VERIFYING_CONTRACT, B: OTHER_CONTRACT }
      const controller = makeController(
        makeRegistry({
          eip712Index: {
            [`eip155:1:${VERIFYING_CONTRACT}`]: [LOOP_A],
            [`eip155:1:${OTHER_CONTRACT}`]: [LOOP_B]
          },
          descriptors: {
            // A includes B, and B includes A: only A has the format
            [LOOP_A]: {
              includes: LOOP_B,
              display: {
                formats: { 'Order(uint256 amount)': { intent: 'Place order', fields: [] } }
              }
            },
            [LOOP_B]: { includes: LOOP_A }
          }
        })
      )

      const found: Record<string, string | undefined> = {}
      for (const name of order as (keyof typeof contracts)[]) {
        const descriptor = await controller.getDescriptorForMessage({
          content: {
            kind: 'typedMessage',
            types: { Order: [{ name: 'amount', type: 'uint256' }] },
            domain: { chainId: 1, verifyingContract: contracts[name] },
            message: { amount: '1' },
            primaryType: 'Order'
          },
          chainId: 1n
        } as unknown as Message)
        found[name] = descriptor?.path
      }

      expect(found).toEqual({ A: LOOP_A, B: LOOP_B })
    }
  )

  test('returns no descriptor for a typed message the registry does not have', async () => {
    const controller = makeController(makeRegistry())
    const message = {
      content: {
        kind: 'typedMessage',
        types: { Order: [{ name: 'amount', type: 'uint256' }] },
        domain: { chainId: 1, verifyingContract: VERIFYING_CONTRACT },
        message: { amount: '1' },
        primaryType: 'Order'
      },
      chainId: 1n
    } as unknown as Message

    await expect(controller.getDescriptorForMessage(message)).resolves.toBeNull()
  })

  describe('Safe singleton lookup', () => {
    const PROXY_ADDRESS = '0x2222222222222222222222222222222222222222'
    const LIFI_DIAMOND = '0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae'
    const SAFE_SINGLETON = '0x41675c099f32341bf84bfc5382af534df5c7461a'
    const LIFI_PATH = 'registry/lifi/calldata-LIFIDiamond.json'
    const SAFE_PATH = 'registry/safe/calldata-Safe-1.4.1.json'
    // Any contract that is not a SafeProxy, e.g. one deployed to impersonate a registered protocol
    const SPOOF_CODE = '0x6080604052600080fdfea164736f6c6343000818000a'

    const proxyRegistry: Erc7730Registry = {
      calldataIndex: {
        [`eip155:1:${LIFI_DIAMOND}`]: LIFI_PATH,
        [`eip155:1:${SAFE_SINGLETON}`]: SAFE_PATH
      },
      eip712Index: {},
      descriptors: {
        [LIFI_PATH]: { display: { formats: { 'test()': { intent: 'Proxy test', fields: [] } } } },
        [SAFE_PATH]: { display: { formats: { 'test()': { intent: 'Proxy test', fields: [] } } } }
      }
    }
    const proxyAccountOp = {
      chainId: 1n,
      calls: [{ to: PROXY_ADDRESS, value: 0n, data: '0x12345678' }]
    } as AccountOp

    const makeProvider = (code: string, singleton: string) => ({
      getCode: jest.fn(async () => code),
      getStorage: jest.fn(async () => `0x000000000000000000000000${singleton.slice(2)}`)
    })

    const resolveProxyCall = async (code: string, singleton: string) => {
      const provider = makeProvider(code, singleton)
      const controller = makeController(proxyRegistry, {
        providers: { '1': provider },
        initialLoadPromise: undefined
      })

      const descriptors = await controller.getDescriptorsForAccountOp(proxyAccountOp)

      return { descriptors, provider }
    }

    test('does not lend a registered protocol descriptor to a contract pointing at it from slot 0', async () => {
      const { descriptors, provider } = await resolveProxyCall(SPOOF_CODE, LIFI_DIAMOND)

      expect(descriptors).toEqual({})
      expect(provider.getCode).toHaveBeenCalledTimes(1)
    })

    test('does not treat a non-SafeProxy contract as a Safe even if slot 0 holds a Safe singleton', async () => {
      const { descriptors } = await resolveProxyCall(SPOOF_CODE, SAFE_SINGLETON)

      expect(descriptors).toEqual({})
    })

    test('does not follow a SafeProxy to a singleton that is not a known Safe', async () => {
      const { descriptors } = await resolveProxyCall(SAFE_PROXY_V1_4_1_RUNTIME_CODE, LIFI_DIAMOND)

      expect(descriptors).toEqual({})
    })

    test('follows a SafeProxy to a known Safe singleton', async () => {
      const { descriptors } = await resolveProxyCall(SAFE_PROXY_V1_4_1_RUNTIME_CODE, SAFE_SINGLETON)

      expect(descriptors[0]?.path).toBe(SAFE_PATH)
    })

    test('merges every include of the Safe singleton descriptor', async () => {
      const descriptors: Erc7730Registry['descriptors'] = {
        ...proxyRegistry.descriptors,
        [SAFE_PATH]: {
          display: { formats: { 'test()': { intent: 'Proxy test', fields: [] } } },
          includes: 'registry/safe/level-1.json'
        }
      }
      for (let level = 1; level <= 6; level += 1) {
        descriptors[`registry/safe/level-${level}.json`] =
          level < 6
            ? { includes: `registry/safe/level-${level + 1}.json` }
            : { metadata: { owner: 'Deepest include' } }
      }
      const controller = makeController(
        { ...proxyRegistry, descriptors },
        {
          providers: { '1': makeProvider(SAFE_PROXY_V1_4_1_RUNTIME_CODE, SAFE_SINGLETON) },
          initialLoadPromise: undefined
        }
      )

      const found = await controller.getDescriptorsForAccountOp(proxyAccountOp)

      expect(found[0]?.path).toBe(SAFE_PATH)
      expect(found[0]?.descriptor.metadata?.owner).toBe('Deepest include')
    })

    test('reads a Safe proxy once for concurrent and later lookups', async () => {
      const provider = makeProvider(SAFE_PROXY_V1_4_1_RUNTIME_CODE, SAFE_SINGLETON)
      const controller = makeController(proxyRegistry, {
        providers: { '1': provider },
        initialLoadPromise: undefined
      })

      await Promise.all([
        controller.getDescriptorsForAccountOp(proxyAccountOp),
        controller.getDescriptorsForAccountOp(proxyAccountOp)
      ])
      const descriptors = await controller.getDescriptorsForAccountOp(proxyAccountOp)

      expect(descriptors[0]?.path).toBe(SAFE_PATH)
      expect(provider.getCode).toHaveBeenCalledTimes(1)
      expect(provider.getStorage).toHaveBeenCalledTimes(1)
    })

    test('reports a failed read and describes the call without the proxy', async () => {
      const provider = {
        getCode: jest.fn(async () => {
          throw new Error('RPC unavailable')
        }),
        getStorage: jest.fn(async () => '0x')
      }
      const controller = makeController(proxyRegistry, {
        providers: { '1': provider },
        initialLoadPromise: undefined
      })

      await expect(controller.getDescriptorsForAccountOp(proxyAccountOp)).resolves.toEqual({})
      expect(controller.emittedErrors).toHaveLength(1)
    })

    test.each([
      [
        'fails',
        async () => {
          throw new Error('RPC unavailable')
        }
      ],
      // Never settles, so the read times out
      ['times out', () => new Promise<string>(() => {})]
    ])(
      'does not name the Safe address in the error it reports when a read %s',
      async (_, getCode) => {
        jest.useFakeTimers()
        try {
          const provider = { getCode: jest.fn(getCode), getStorage: jest.fn(async () => '0x') }
          const controller = makeController(proxyRegistry, {
            providers: { '1': provider },
            initialLoadPromise: undefined
          })

          const lookup = controller.getDescriptorsForAccountOp(proxyAccountOp)
          await jest.advanceTimersByTimeAsync(ERC7730_DESCRIPTOR_WAIT_MS)
          await lookup

          expect(controller.emittedErrors.length).toBeGreaterThan(0)
          controller.emittedErrors.forEach(({ message, error }) => {
            expect(`${message} ${error.message}`.toLowerCase()).not.toContain(
              PROXY_ADDRESS.slice(2)
            )
          })
        } finally {
          jest.useRealTimers()
        }
      }
    )

    test('does not read the chain when no provider is available', async () => {
      const controller = makeController(proxyRegistry)

      await expect(controller.getDescriptorsForAccountOp(proxyAccountOp)).resolves.toEqual({})
      expect(controller.emittedErrors).toEqual([])
    })
  })
})
