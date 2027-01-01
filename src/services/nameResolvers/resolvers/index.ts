import { NameResolver } from '../types'
import { AsiResolver } from './AsiResolver'
import { EnsResolver } from './EnsResolver'
import { GnsResolver } from './GnsResolver'
import { NamoshiResolver } from './NamoshiResolver'
import { WnsResolver } from './WnsResolver'

export * from './EnsCompatibleResolver'
export * from './EnsResolver'
export * from './NamoshiResolver'
export * from './GnsResolver'
export * from './WnsResolver'
export * from './AsiResolver'

/**
 * All name services the wallet resolves, in display-priority order (first match wins when an address
 * has names in several services). ENS is the fallback and the current primary.
 */
export const DEFAULT_RESOLVERS: NameResolver[] = [
  new EnsResolver(),
  new NamoshiResolver(),
  new GnsResolver(),
  new WnsResolver(),
  new AsiResolver()
]
