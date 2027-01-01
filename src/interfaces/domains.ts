import { NameExpiry } from '../services/ensDomains/ensDomains'
import { NameServiceId, PrimaryName, ResolvedNames } from '../services/nameResolvers'
import { ControllerInterface } from './controller'

export type IDomainsController = ControllerInterface<
  InstanceType<typeof import('../controllers/domains/domains').DomainsController>
>

export type Domains = {
  [address: string]: {
    /**
     * Resolved primary names keyed by service. ENS-compatible services share the ENS resolution
     * path with a different universal resolver and TLDs (Namoshi: .btc/.citrea, GNS: .gwei, ASI
     * Names: .asi).
     */
    names: ResolvedNames
    /**
     * Avatar of the primary name (ENS, Namoshi, GNS and ASI Names all expose one).
     */
    avatar?: string | null
    createdAt?: number
    updatedAt?: number
    updateFailedAt?: number
    /**
     * Registration expiry of the primary name (only ENS, WNS and ASI names have one today):
     * - undefined: not fetched yet
     * - a value: fetched; the name has a registration expiry
     * - null: fetched, but not relevant (no expirable primary name / unregistered)
     */
    expiry?: NameExpiry | null
  }
}

/** Why a name did not resolve, for the failures the user can fix from the address field. */
export type ResolveDomainErrorId = 'name_stored_offchain'

/** A resolution failure as shown to the user. */
export type ResolveDomainFailure = { message: string; id?: ResolveDomainErrorId }

export type ResolvedReverseEntry =
  | { address: string; failed: true }
  | {
      address: string
      failed: false
      names: ResolvedNames
      /** Services whose lookup failed. Their names in `names` are the cached ones. */
      failedServiceIds: NameServiceId[]
    }

export type ExtraReverseData = {
  avatar: string | null
  expiry: NameExpiry | null | undefined
  /** An expired name that the address still holds and can renew, though it no longer resolves */
  heldName: PrimaryName | null
}

type ReverseLookupOptions = {
  /**
   * Decides when a reverse lookup is allowed to hit the network. Ignored when
   * the `domainsLookupAllAccounts` flag is on, which forces `whenStale` everywhere.
   * whenStale - Refresh once the cached value is older than the TTL.
   * never - Never trigger a lookup; serve from cache only (used for address lists to avoid linking accounts)
   */
  privacyUpdateMode: 'whenStale' | 'never'
  updateExpiry?: boolean
}

type AddressState = {
  /**
   * fieldValue can contain a domain name. Keep in mind that it IS NOT normalized
   */
  fieldValue: string
  resolvedAddress: string
  resolvedAddressType: NameServiceId | null
  isDomainResolving: boolean
}

type AddressStateOptional = {
  fieldValue?: AddressState['fieldValue']
  resolvedAddress?: AddressState['resolvedAddress']
  resolvedAddressType?: AddressState['resolvedAddressType']
  isDomainResolving?: AddressState['isDomainResolving']
}

export type { AddressState, AddressStateOptional, ReverseLookupOptions }
