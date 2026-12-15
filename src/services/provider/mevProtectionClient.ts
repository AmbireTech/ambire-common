import { createClient, http } from 'viem'

import type { Client, Hash, Hex } from 'viem'

/** How long one request to an MEV protection service may take */
const MEV_PROTECTION_TIMEOUT_MS = 15_000

/**
 * A viem client that talks to an MEV protection service (e.g. Flashbots Protect). It is only
 * for sending signed raw transactions (and the checks around it): MEV protection services
 * may refuse every other request, e.g. `eth_call`.
 */
export type MevProtectionClient = Pick<Client, 'request'>

/**
 * Creates the client of an MEV protection service. Construct it only through the
 * ProvidersController, or for a one-off check of a URL before it is saved.
 *
 * Its errors carry the URL, which may hold the user's own settings (e.g. their refund
 * address), so they must never be logged or reported as they are.
 */
export const createMevProtectionClient = (rpcUrl: string): MevProtectionClient =>
  createClient({
    transport: http(rpcUrl, {
      // Each service supports batching differently, and only one request is made per send
      batch: false,
      // A failed send is reported to the user, who decides whether to send again
      retryCount: 0,
      timeout: MEV_PROTECTION_TIMEOUT_MS
    })
  })

/** Sends a signed raw transaction through the MEV protection service */
export const sendRawTransactionWithMevProtection = (
  client: MevProtectionClient,
  signedTxn: Hex
): Promise<Hash> => client.request({ method: 'eth_sendRawTransaction', params: [signedTxn] })
