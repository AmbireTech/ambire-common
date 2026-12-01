import { Erc7730Registry } from '../../libs/humanizer/erc7730/types'
import registry from './registry.json'

/**
 * The ERC-7730 ("clear signing") registry the wallet ships with: the registry of
 * https://github.com/ethereum/clear-signing-erc7730-registry with Ambire's changes and own
 * descriptors applied (see `scripts/erc7730/amendments.ts`), built into `./registry.json` by
 * `npm run humanizer:update:erc7730Registry`. Descriptors are read only from here, never fetched.
 *
 * The humanizer reads it, so the few MB of descriptors are part of every bundle that humanizes,
 * the UI one too.
 */
export const BUNDLED_ERC7730_REGISTRY: Erc7730Registry = {
  calldataIndex: registry.calldataIndex,
  eip712Index: registry.eip712Index,
  descriptors: registry.descriptors
}
