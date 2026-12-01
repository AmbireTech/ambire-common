import { MainControllerOptions } from '../../interfaces/main'
import { CallsUserRequest } from '../../interfaces/userRequest'
import { DEFAULT_RESOLVERS, NameResolver, NameServiceId } from '../../services/nameResolvers'

export const ACCOUNT_SWITCH_USER_REQUEST = 'ACCOUNT_SWITCH_USER_REQUEST'

/**
 * Whether to simulate account ops if the request window is closed or the current
 * request is different.
 */
export const getShouldSimulateInTheBackground = (currentReq: CallsUserRequest) => {
  // simulations should get persisted for all non-Safe accounts
  if (!currentReq.signAccountOp.account.safeCreation) return true

  // A Safe request that is being broadcast is no longer waiting in the queue, so its
  // simulation should stay on the dashboard until the transaction is confirmed
  if (currentReq.signAccountOp.broadcastStatus === 'LOADING') return true

  // we are simulating on the dashboard only pending Safe requests
  return (currentReq.signAccountOp.accountOp.signed || []).length === 0
}

/** The name services the options turn on, in the order of `DEFAULT_RESOLVERS` */
export const getEnabledResolvers = (options: MainControllerOptions): NameResolver[] => {
  const isNameServiceEnabled: Record<NameServiceId, boolean> = {
    ens: true,
    namoshi: options.namoshiDomains,
    gns: options.gnsDomains
  }

  return DEFAULT_RESOLVERS.filter((resolver) => isNameServiceEnabled[resolver.id])
}
