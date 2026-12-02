import { Erc7730Registry } from '../../libs/humanizer/erc7730/types'
import { ERC7730_DESCRIPTOR_LOADERS } from './descriptorLoaders'

/**
 * The ERC-7730 ("clear signing") registry the wallet ships with: the registry of
 * https://github.com/ethereum/clear-signing-erc7730-registry with Ambire's changes and own
 * descriptors applied (see `scripts/erc7730/amendments.ts`), built into `./registryIndex.json` and
 * `./descriptors/` by `npm run humanizer:update:erc7730Registry`. Descriptors are read only from
 * here, never fetched.
 *
 * The index and each descriptor are dynamic imports, loaded the first time they are used, so the
 * few MB of descriptors are not all loaded at start. Import it only where descriptors are looked
 * up (`Erc7730Controller`), so they don't end up in the UI bundle either.
 */
export const BUNDLED_ERC7730_REGISTRY: Erc7730Registry = {
  loadIndexes: async () => {
    const { default: index } = await import(
      /* webpackChunkName: "erc7730-index" */ './registryIndex.json'
    )

    return {
      calldataIndex: index.calldataIndex,
      eip712Index: index.eip712Index,
      includes: index.includes
    }
  },
  loadDescriptor: async (path) => {
    // An own property only: a path such as `toString` must not read what every object inherits
    if (!Object.prototype.hasOwnProperty.call(ERC7730_DESCRIPTOR_LOADERS, path)) return undefined

    const { default: descriptor } = await ERC7730_DESCRIPTOR_LOADERS[path]!()

    return descriptor
  }
}
