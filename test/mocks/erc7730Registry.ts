import { getIncludes } from '../../src/libs/humanizer/erc7730/descriptor'
import {
  Erc7730CalldataIndex,
  Erc7730Eip712Index,
  Erc7730Registry
} from '../../src/libs/humanizer/erc7730/types'

/**
 * A registry of a test, with its descriptors in memory. A descriptor's `includes` are the paths of
 * the descriptors it includes, as the registry script resolves them for the bundled registry
 */
export type Erc7730RegistryData = {
  /** `eip155:{chainId}:{address}` -> the path of the contract's descriptor */
  calldataIndex: Erc7730CalldataIndex
  /** `eip155:{chainId}:{verifyingContract}` -> the paths of the candidate descriptors */
  eip712Index: Erc7730Eip712Index
  /** The descriptors by their path */
  descriptors: Record<string, unknown>
}

/** A registry that serves the descriptors of a test the way the bundled registry serves its files */
export const createErc7730Registry = ({
  calldataIndex,
  eip712Index,
  descriptors
}: Erc7730RegistryData): Erc7730Registry => ({
  loadIndexes: async () => ({
    calldataIndex,
    eip712Index,
    includes: Object.fromEntries(
      Object.entries(descriptors).flatMap(([path, descriptor]) => {
        const includes = descriptor && typeof descriptor === 'object' ? getIncludes(descriptor) : []

        return includes.length ? [[path, includes] as const] : []
      })
    )
  }),
  loadDescriptor: async (path) =>
    Object.prototype.hasOwnProperty.call(descriptors, path) ? descriptors[path] : undefined
})

/**
 * A registry for the `Erc7730Controller` of tests that don't test ERC-7730 humanization. It has
 * no descriptors, so the controller falls back to the built-in humanization the way it does for a
 * transaction without one.
 *
 * Use it instead of the bundled registry, whose descriptors would change the humanization of any
 * real contract the test calls - and with it the test - whenever the registry is refreshed.
 */
export const EMPTY_ERC7730_REGISTRY: Erc7730RegistryData = {
  calldataIndex: {},
  eip712Index: {},
  descriptors: {}
}

/**
 * The registry with the supported `$schema` declared on every descriptor that declares none, so
 * that test descriptors don't each have to. A descriptor's own `$schema` is kept
 */
export const declareSupportedSchema = (registry: Erc7730RegistryData): Erc7730Registry =>
  createErc7730Registry({
    ...registry,
    descriptors: Object.fromEntries(
      Object.entries(registry.descriptors).map(([path, descriptor]) => [
        path,
        descriptor && typeof descriptor === 'object'
          ? { $schema: '../../specs/erc7730-v2.schema.json', ...descriptor }
          : descriptor
      ])
    )
  })
