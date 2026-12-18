import { Message } from '../../interfaces/userRequest'
import { AccountOp } from '../accountOp/accountOp'
import { parse, stringify } from '../richJson/richJson'
import { humanizeCallWithModules, humanizerCallModules } from './callModules'
import {
  Erc7730CallDescriptors,
  Erc7730ResolvedDescriptor,
  humanizeCallWithErc7730,
  humanizeMessageWithErc7730
} from './erc7730'
import { HumanizedAccountOp, HumanizerMessageResult, IrCall, IrMessage } from './interfaces'
import {
  eip7702AuthorizationModule,
  getFirstHumanization,
  getTypedMessageHumanizer,
  plainTextMessageModules
} from './messageModules'
import { dedupeWarnings, getMessageWithDeclaredDomain } from './utils'

/**
 * Humanizes a message with the message modules. A typed message uses only the
 * humanizer for its primary type, with no fallback to other typed humanizers.
 * A plain text message uses the first plain text module that matches. Other
 * kinds (e.g. sign in with Ethereum) are not humanized here.
 */
const humanizeMessageWithModules = (message: Message): HumanizerMessageResult | null => {
  // `message.content.kind` narrows only `content`, not `message`. A new object with
  // the narrowed `content` gives each humanizer its message type without a cast
  const { content } = message
  try {
    if (content.kind === 'typedMessage') {
      const humanizeTypedMessage = getTypedMessageHumanizer(content.primaryType)
      if (!humanizeTypedMessage) return null
      return humanizeTypedMessage({ ...message, content })
    }
    if (content.kind === 'message')
      return getFirstHumanization(plainTextMessageModules, { ...message, content })
    if (content.kind === 'authorization-7702')
      return eip7702AuthorizationModule({ ...message, content })
  } catch (error) {
    // A humanizer that throws shows no visualization, but the ERC-7730 descriptor can still be used
    console.error(error)
  }

  return null
}

type HumanizeAccountOpOptions = {
  erc7730Descriptors?: Erc7730CallDescriptors
  nativeAssetSymbol?: string
  /**
   * The names of the Privacy Pools accounts the calls deposit into, by call index, when the wallet
   * knows them. Shown so deposits into several accounts in one batch can be told apart.
   */
  privacyPoolsAccountNames?: Record<number, string>
}

type HumanizeMessageOptions = {
  erc7730Descriptor?: Erc7730ResolvedDescriptor
}

const humanizeAccountOp = (
  _accountOp: AccountOp,
  options?: HumanizeAccountOpOptions
): HumanizedAccountOp => {
  const accountOp = parse(stringify(_accountOp))

  let currentCalls: IrCall[] = accountOp.calls.map((originalCall: IrCall, index: number) =>
    humanizeCallWithModules(accountOp, originalCall, {
      privacyPoolsAccountName: options?.privacyPoolsAccountNames?.[index]
    })
  )

  let usedErc7730 = false

  if (options?.erc7730Descriptors) {
    currentCalls = currentCalls.map((call, index) => {
      const resolvedDescriptor = options.erc7730Descriptors?.[index]
      if (!resolvedDescriptor || call.preferredOverErc7730) return call

      try {
        const originalCall = accountOp.calls[index]
        if (!originalCall) return call

        const erc7730Call = humanizeCallWithErc7730(
          originalCall,
          accountOp.chainId,
          accountOp.accountAddr,
          resolvedDescriptor,
          options.nativeAssetSymbol
        )
        if (!erc7730Call) return call

        usedErc7730 = true
        // The descriptor builds its result from the raw call, so it starts with no warnings. The
        // warnings the modules found are still about the same call, so keep them both.
        return {
          ...erc7730Call,
          warnings: dedupeWarnings([...(call.warnings || []), ...(erc7730Call.warnings || [])])
        }
      } catch (error) {
        console.error(error)
        return call
      }
    })
  }

  return { calls: currentCalls, usedErc7730 }
}

const humanizeMessage = (_message: Message, options?: HumanizeMessageOptions): IrMessage => {
  const message = parse(stringify(_message))

  try {
    // Domain fields that `EIP712Domain` does not declare are not signed, so no humanizer
    // gets them (e.g. an undeclared `verifyingContract` must not be shown as the token).
    // The returned message keeps the original content
    const messageWithDeclaredDomain = getMessageWithDeclaredDomain(message)
    // Null means no module could humanize the message, so it has no visualization
    // and the UI shows the raw message
    const { fullVisualization, warnings, canHideDropdownArrow } =
      humanizeMessageWithModules(messageWithDeclaredDomain) ?? {}

    if (options?.erc7730Descriptor) {
      const erc7730Message = humanizeMessageWithErc7730(
        messageWithDeclaredDomain,
        options.erc7730Descriptor
      )
      if (erc7730Message) {
        // The descriptor builds its result from the raw message, so it starts with no warnings.
        // The warnings the message modules found are still about the same message, so keep both.
        return {
          ...erc7730Message,
          content: message.content,
          warnings: dedupeWarnings([...(warnings || []), ...(erc7730Message.warnings || [])])
        }
      }
    }

    return { ...message, fullVisualization, warnings, canHideDropdownArrow }
  } catch (error) {
    console.error(error)
    return message
  }
}

export * from './erc7730'
export { humanizeAccountOp, humanizeMessage, humanizerCallModules }
export type { HumanizeAccountOpOptions, HumanizeMessageOptions }
