import { SafeAddress, SafeSingletons } from '../../../interfaces/safe'
import { Message } from '../../../interfaces/userRequest'
import { AccountOp } from '../../accountOp/accountOp'
import { getSafeSingletonKey } from '../../safe/singletonLookup'
import { logErc7730Error } from './descriptorStore'
import {
  Erc7730ResolveContext,
  resolveErc7730Descriptors,
  resolveErc7730MessageDescriptor
} from './registry'

// What the humanizer needs to be told and can't find out itself: whether an address is a Safe
// proxy, and which contract it delegates to. The answers go back in `safeSingletons`

type UnknownSafesContext = Omit<Erc7730ResolveContext, 'onMissingSafeSingleton'> & {
  safeSingletons?: SafeSingletons
}

/** Resolves with what is known and collects the addresses it would need to know about */
const collectUnknownSafes = (
  resolve: (context: Erc7730ResolveContext) => void,
  context: UnknownSafesContext
): SafeAddress[] => {
  const unknownSafes = new Map<string, SafeAddress>()

  try {
    resolve({
      ...context,
      onMissingSafeSingleton: (chainId, address) =>
        unknownSafes.set(getSafeSingletonKey(chainId, address), { chainId, address })
    })
  } catch (error: any) {
    const onError = context.onError ?? logErc7730Error
    onError({
      message:
        'Some transaction details could not be loaded. The transaction will still be readable, just with less detail.',
      error
    })
  }

  return [...unknownSafes.values()]
}

/**
 * The addresses `humanizeAccountOp` needs to know about, beyond those in
 * `context.safeSingletons`, to fully describe an accountOp. Answering them can reveal more, see
 * `loadSafeSingletons`
 */
export const getUnknownSafesForAccountOp = (
  accountOp: AccountOp,
  context: UnknownSafesContext = {}
): SafeAddress[] =>
  collectUnknownSafes(
    (resolveContext) => resolveErc7730Descriptors(accountOp, resolveContext),
    context
  )

/** The same as `getUnknownSafesForAccountOp`, for `humanizeMessage` */
export const getUnknownSafesForMessage = (
  message: Message,
  context: UnknownSafesContext = {}
): SafeAddress[] =>
  collectUnknownSafes(
    (resolveContext) => resolveErc7730MessageDescriptor(message, resolveContext),
    context
  )
