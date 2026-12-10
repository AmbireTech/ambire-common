import EmittableError from '../../classes/EmittableError'
import { Domains } from '../../interfaces/domains'
import { getPrimaryName, NameServiceId, ResolvedNames } from '../../services/nameResolvers'

/**
 * Only an `EmittableError`'s message is safe to show the user verbatim; it flags a deliberate,
 * user-facing resolution failure (a resolution mismatch or a disabled network for the owning
 * service). Every other failure (RPC/timeout) is a plain Error and surfaces the generic message.
 */
export const getUserFacingResolutionError = (error: any) =>
  error instanceof EmittableError ? error.message : undefined

/**
 * Keep the cached expiry only while the primary name it belongs to is unchanged; otherwise drop it
 * so it refetches. Expiry tracks the primary name, so a change of primary (its name or the service
 * that owns it) invalidates the cached value regardless of which service is expirable.
 */
export const carryOverExpiry = (
  existing: Domains[string] | undefined,
  nextNames: ResolvedNames
) => {
  const previous = getPrimaryName(existing?.names ?? {})
  const next = getPrimaryName(nextNames)

  return previous?.id === next?.id && previous?.name === next?.name ? existing?.expiry : undefined
}

/**
 * Removes the names of the given services from a cached entry. Avatar and expiry track the primary
 * name, so they are dropped too when the primary name is removed.
 */
export const removeNamesOfServices = (
  entry: Domains[string],
  serviceIds: NameServiceId[]
): Domains[string] => {
  const previousPrimary = getPrimaryName(entry.names)
  const names: ResolvedNames = { ...entry.names }
  serviceIds.forEach((id) => {
    delete names[id]
  })

  const nextEntry: Domains[string] = { ...entry, names }
  const isPrimaryRemoved = !!previousPrimary && serviceIds.includes(previousPrimary.id)
  if (isPrimaryRemoved) {
    delete nextEntry.avatar
    delete nextEntry.expiry
  }

  return nextEntry
}

/**
 * Keeps the cached primary name when a lookup no longer returns it, but its owner can still renew it.
 * Some services (WNS) stop resolving a name on its expiry date, and the expiry banner needs the name
 * for the whole grace period.
 */
export const keepPrimaryNameInGracePeriod = (
  existing: Domains[string] | undefined,
  nextNames: ResolvedNames
): ResolvedNames => {
  const previous = getPrimaryName(existing?.names)
  const expiry = existing?.expiry
  // Only null means the service was asked and returned no name
  if (!previous || !expiry || nextNames[previous.id] !== null) return nextNames

  const now = Date.now()
  const isInGracePeriod = now > expiry.expiresAt && now <= expiry.gracePeriodEndsAt
  if (!isInGracePeriod) return nextNames

  return { ...nextNames, [previous.id]: previous.name }
}
