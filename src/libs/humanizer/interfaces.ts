import { Account } from '../../interfaces/account'
import { DecodedCall } from '../../interfaces/decodeCall'
import { BlacklistedStatus } from '../../interfaces/phishing'
import { Message } from '../../interfaces/userRequest'
import { AccountOp } from '../accountOp/accountOp'
import { Call } from '../accountOp/types'

export type HumanizerRow = {
  // The ERC-7730 field path this row was built from - used to match against `excludedFieldPaths`.
  // Absent for rows synthesized outside real ERC-7730 fields (fallback/multicall/Safe rows), which
  // are never candidates for exclusion anyway.
  path?: string
  /**
   * Draws a divider above the row, setting it and the rows after it apart from the ones above.
   * Off for descriptor rows, which only some humanizer modules group this way.
   */
  hasSeparatorBefore?: boolean
  content:
    | {
        // One embedded call of a `calldata` field, rendered inline on a single line and never split
        // into rows of its own. Holds the nested visualization of that call: the full ERC-7730 one
        // when it had a descriptor, or one whose `intent` is the flat parts the legacy humanizer
        // modules produced when it had none - so a module's own wording (e.g. "Swap X for Y")
        // survives instead of being taken apart. Carries no label: the visualization is the whole row.
        type: 'call'
        call: HumanizerStructuredVisualization
      }
    | {
        // Any other field: its label and the single value the ERC-7730 formatter produced for it.
        type: 'single'
        label: string
        value: HumanizerVisualization
        /** Shown before the value, e.g. '≈' for an estimate. Translated by the UI. */
        valuePrefix?: string
      }
}

/**
 * The one shape of a humanized call or message, whether an ERC-7730 descriptor or a humanizer
 * module built it.
 * A module that has only flat parts puts them in `intent` and leaves `fields` empty.
 */
export interface HumanizerStructuredVisualization {
  // The rendered intent, as parts (text/token/address/action/...). `[action]`
  // (from the spec's plain `intent`) when there's no `interpolatedIntent` or it
  // failed to resolve; the full structured breakdown otherwise.
  intent: HumanizerVisualization[]
  // Paths of fields already rendered inline in `intent` (empty for the plain
  // `[action]` form). Rows to display = `fields` filtered to exclude these -
  // recomputed from `fields` rather than stored as a second row array, so a
  // nested visualization tree doesn't double its own payload at every level.
  excludedFieldPaths: string[]
  // Every field turned into a row, regardless of what's excluded above - for
  // heuristics (spender/recipient detection, swap pairing, layout complexity)
  // that need full context independent of `intent`.
  fields: HumanizerRow[]
  dapp?: Call['dapp']
  /** Identifies the visualization, e.g. as a list key of a nested call in the UI. */
  id: number
}

// @TODO remove property humanizerMeta
export type HumanizerVisualization = (
  | {
      type:
        | 'address'
        | 'label'
        | 'action'
        | 'danger'
        | 'deadline'
        | 'chain'
        | 'image'
        | 'link'
        | 'text'
        | 'break'
      url?: string
      address?: string
      content?: string
      value?: bigint
      warning?: boolean
      chainId?: bigint
    }
  | {
      type: 'token'
      address: string
      value: bigint
      chainId?: bigint
      /**
       * The token's symbol and decimals, when the humanizer already knows them for certain. The UI
       * then shows the token right away instead of looking it up.
       */
      tokenInfo?: { symbol: string; decimals: number }
      /** USD price of one token. When set, the UI shows the amount's USD value next to it. */
      usdPrice?: number
      /**
       * Only the token is meant to be shown, not an amount (ERC-7730 `tokenTicker`). `value` is
       * then 0, which the UI already shows as the token's icon and symbol with no number
       */
      isTickerOnly?: boolean
      /**
       * Shown in place of the amount, next to the token, e.g. "Unlimited" for "Unlimited USDC". Set
       * when the amount reaches the ERC-7730 `threshold` of its field. `value` stays the real
       * amount, so the approval can still be edited and the token is still checked
       */
      amountLabel?: string
    }
) & {
  id: number
  url?: string
  address?: string
  content?: string
  value?: bigint
  isBold?: boolean
  warning?: boolean
  chainId?: bigint
  verification?: BlacklistedStatus
  mlMi?: boolean
  /**
   * Names the address only from what the wallet already knows (accounts, contacts), with no
   * lookup that sends it out of the wallet.
   */
  isLocalLabelOnly?: boolean
}
export interface IrCall extends Omit<Call, 'to'> {
  fullVisualization?: HumanizerStructuredVisualization
  warnings?: HumanizerWarning[]
  isFallback?: boolean
  to?: string
  /** The call data decoded with the function signature of its selector, when it can be decoded. */
  decodedCall?: DecodedCall
  /** The call isn't decoded yet because the function signatures it needs are still being fetched. */
  isDecodingCall?: boolean
  /**
   * Set by a module whose visualization is built from data it verified against the call (e.g. a
   * CoW Swap order that hashes to the order ID in the calldata). Such a visualization shows more
   * than a generic ERC-7730 descriptor can derive from the calldata alone, so it's kept instead
   * of the descriptor's.
   */
  preferredOverErc7730?: boolean
  /**
   * Set by a module whose visualization already shows the native amount the call sends (e.g. a
   * Privacy Pools deposit of ETH), so the fallback humanizer does not add it again as a "Send".
   */
  showsCallValue?: boolean
}

/** The humanized calls of an account op. */
export interface HumanizedAccountOp {
  calls: IrCall[]
  /**
   * At least one call was described with an ERC-7730 descriptor instead of the humanizer modules.
   * The two give the same structure, so this is the only way to tell them apart.
   */
  usedErc7730: boolean
}
export interface IrMessage extends Message {
  fullVisualization?: HumanizerStructuredVisualization
  warnings?: HumanizerWarning[]
  canHideDropdownArrow?: boolean
}
export interface HumanizerWarning {
  content: string
  blocking?: boolean
  code: string
  address?: string
  /** A short title, for where the warning is shown on its own (e.g. when it has to be confirmed) */
  title?: string
  /**
   * Whether the user has to confirm the warning before signing. Only the sign message screen
   * reads it (the sign transaction screen confirms its own warnings, see `Warning.promptBefore`)
   */
  promptBefore?: 'sign'[]
}
export interface Ir {
  calls: IrCall[]
  messages: IrMessage[]
}

/**
 * What the wallet knows about a call that the call itself does not say. The modules only read it,
 * so it never ends up in the humanized call.
 */
export type HumanizerCallContext = {
  /**
   * The name of the Privacy Pools account a deposit goes to, when the wallet knows it. Never
   * stored with the transaction, as a stored log would link the deposit to the account.
   */
  privacyPoolsAccountName?: string
}

// @TODO make humanizer options interface
export interface HumanizerCallModule {
  (
    accountOp: AccountOp,
    call: IrCall,
    humanizerMeta?: HumanizerMeta,
    context?: HumanizerCallContext
  ): IrCall
}

/** What a message humanizer adds to a message: the visualization, warnings and display flags */
export type HumanizerMessageResult = Omit<IrMessage, keyof Message> & {
  /**
   * Show this result even when an ERC-7730 descriptor matches the message. For messages that the
   * module shows better than the descriptors (e.g. Permit2 and DAI permits)
   */
  preferredOverErc7730?: boolean
}

/** A message whose content has the given `kind` */
type MessageOfKind<Kind extends Message['content']['kind']> = Message & {
  content: Extract<Message['content'], { kind: Kind }>
}

/** A message whose content is EIP-712 typed data */
export type HumanizerTypedMessage = MessageOfKind<'typedMessage'>
/** A message whose content is plain text (hex encoded) */
type HumanizerPlainTextMessage = MessageOfKind<'message'>
/** A message whose content is an EIP-7702 authorization */
export type HumanizerAuthorizationMessage = MessageOfKind<'authorization-7702'>

/**
 * Humanizes a typed message of one EIP-712 primary type. It is stateless and is
 * stored in a record keyed by that primary type, so it never decides the type
 * from `types` or from the keys in `message`. Returns null when it cannot humanize
 * the message (e.g. a different verifying contract). A result that is not null
 * must have a visualization: the UI treats any result as a humanized message.
 */
export type HumanizerTypedMessageFunction = (
  message: HumanizerTypedMessage
) => HumanizerMessageResult | null

/**
 * Humanizes a plain text message. Returns null when it cannot humanize the message.
 * The first module that does not return null is used
 */
export type HumanizerPlainTextMessageModule = (
  message: HumanizerPlainTextMessage
) => HumanizerMessageResult | null

export interface AbiFragment {
  selector: string
  type: 'error' | 'function' | 'event'
  signature: string
}

export interface HumanizerMetaAddress {
  logo?: string
  name?: string
  // undefined means it is not a token
  token?: { symbol: string; decimals?: number }
  // undefined means not a SC, {} means it is SC but we have no more info
  isSC?: boolean
  chainIds?: number[]
}

// more infor here https://github.com/AmbireTech/ambire-app/issues/1662
export interface HumanizerMeta {
  abis: {
    [name: string]: {
      [selector: string]: AbiFragment
    }
    NO_ABI: {
      [selector: string]: AbiFragment
    }
  }
  knownAddresses: {
    [address: string]: HumanizerMetaAddress
  }
}

export type DataToHumanize = AccountOp | Message

export type KnownAddressLabels = { [key in Account['addr']]: string }
