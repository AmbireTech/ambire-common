import { NameExpiry } from '@/services/ensDomains/ensDomains'

import { EnsCompatibleResolver, ETHEREUM_CHAIN_ID } from './EnsCompatibleResolver'
import { isSubnameExpiryStale } from './EnsResolver'

// ASI Names universal resolver on Ethereum mainnet; ENS-compatible, so it reuses the ENS resolution
// path. There is no testnet deployment, so no name resolves in testnet mode.
const ASI_UNIVERSAL_RESOLVER = '0x862F5eca96515B9F53768800f03509987bf0caCA'
const ASI_BASE_REGISTRAR = '0x961a030ED67F52Ab0589C6E0F41c9B50D16e3e12'
const ASI_NAME_WRAPPER = '0xDbD333d657a56fA884Df3661B14460C8d9165b5E'

/**
 * ASI Names (.asi) resolved on Ethereum. A fork of the ENS v1 contracts with its own registry, so
 * names expire and have a grace period, like `.eth` names.
 */
export class AsiResolver extends EnsCompatibleResolver {
  constructor() {
    super({
      id: 'asi',
      label: 'ASI Names',
      universalResolver: ASI_UNIVERSAL_RESOLVER,
      chainId: ETHEREUM_CHAIN_ID,
      expiry: {
        baseRegistrar: ASI_BASE_REGISTRAR,
        nameWrapper: { mainnet: ASI_NAME_WRAPPER, testnet: ASI_NAME_WRAPPER },
        registrarTld: 'asi'
      }
    })
  }

  matches(domain: string): boolean {
    return domain.trim().toLowerCase().endsWith('.asi')
  }

  override shouldRefetchExpiry(name: string, cachedExpiry: NameExpiry | null | undefined): boolean {
    return isSubnameExpiryStale(name, cachedExpiry) || super.shouldRefetchExpiry(name, cachedExpiry)
  }
}
