import { declareSupportedSchema } from '../../../../test/mocks/erc7730Registry'
import { Message } from '../../../interfaces/userRequest'
import { AccountOp } from '../../accountOp/accountOp'
import { readSafeSingletons } from '../../safe/readSafeSingletons'
import { loadSafeSingletons } from '../../safe/singletonLookup'
import { resolveErc7730Descriptors, resolveErc7730MessageDescriptor } from './registry'
import { getUnknownSafesForAccountOp, getUnknownSafesForMessage } from './unknownSafes'
import {
  Erc7730CallDescriptors,
  Erc7730ErrorHandler,
  Erc7730Registry,
  Erc7730ResolvedDescriptor
} from './types'

/** Runtime code of a real SafeProxy v1.4.1, so a mocked provider looks like a deployed Safe.
 * The proxy version is fixed here on purpose: its keccak256 must match a hash in
 * KNOWN_SAFE_PROXY_CODE_HASHES (consts/safe.ts) for the Safe singleton lookup to follow it. */
export const SAFE_PROXY_V1_4_1_RUNTIME_CODE =
  '0x608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e0000000000000000000000000000000000000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e60008114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82cb4c0f917f31441364736f6c63430007060033'

type TestSetup = {
  /** The registry with a supported schema, one object so that its descriptors are cached */
  registry: Erc7730Registry
  errors: Parameters<Erc7730ErrorHandler>[0][]
}

/**
 * The setups by registry, then by the provider Safe proxies are read with. Keyed by both, so
 * separate lookups of one test share their cached descriptors and reported errors, while separate
 * tests, which each build their own registry, stay isolated.
 */
const setupsByRegistry = new WeakMap<Erc7730Registry, Map<unknown, TestSetup>>()

const getTestSetup = (registry: Erc7730Registry, provider?: any) => {
  let setupsByProvider = setupsByRegistry.get(registry)
  if (!setupsByProvider) {
    setupsByProvider = new Map()
    setupsByRegistry.set(registry, setupsByProvider)
  }

  let setup = setupsByProvider.get(provider)
  if (!setup) {
    setup = { registry: declareSupportedSchema(registry), errors: [] }
    setupsByProvider.set(provider, setup)
  }
  const { errors } = setup

  return {
    registry: setup.registry,
    onError: ((details) => errors.push(details)) as Erc7730ErrorHandler,
    /** Answers every chainId with the same provider, which is all these tests ever pass in. */
    getProvider: () => provider
  }
}

/**
 * The errors reported for this registry - pass the `provider` the lookups were made with, as each
 * provider gets a setup of its own. Descriptor lookups never throw - a failure degrades to the
 * built-in humanization - so this is how a test asserts that a missing or invalid descriptor was
 * actually reported rather than silently swallowed.
 */
export const getTestErc7730Errors = (registry: Erc7730Registry, provider?: any) =>
  setupsByRegistry.get(registry)?.get(provider)?.errors ?? []

/** Answers the questions about Safes and resolves, as a controller that signs does */
export const getTestErc7730Descriptors = async (
  accountOp: AccountOp,
  registry: Erc7730Registry,
  provider?: any
): Promise<Erc7730CallDescriptors> => {
  const setup = getTestSetup(registry, provider)
  const safeSingletons = await loadSafeSingletons(
    (known) => getUnknownSafesForAccountOp(accountOp, { ...setup, safeSingletons: known }),
    (safes) => readSafeSingletons(safes, setup)
  )

  return resolveErc7730Descriptors(accountOp, { ...setup, safeSingletons })
}

/** A single call, wrapped as a one-call accountOp. */
export const getTestErc7730DescriptorForCall = async (
  call: AccountOp['calls'][number],
  chainId: bigint,
  registry: Erc7730Registry,
  provider?: any
): Promise<Erc7730ResolvedDescriptor | null> => {
  const descriptors = await getTestErc7730Descriptors(
    { chainId, calls: [call] } as AccountOp,
    registry,
    provider
  )

  return descriptors[0] ?? null
}

export const getTestErc7730MessageDescriptor = async (
  message: Message,
  registry: Erc7730Registry,
  provider?: any
): Promise<Erc7730ResolvedDescriptor | null> => {
  const setup = getTestSetup(registry, provider)
  const safeSingletons = await loadSafeSingletons(
    (known) => getUnknownSafesForMessage(message, { ...setup, safeSingletons: known }),
    (safes) => readSafeSingletons(safes, setup)
  )

  return resolveErc7730MessageDescriptor(message, { ...setup, safeSingletons })
}
