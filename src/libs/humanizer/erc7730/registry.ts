import { getAddress, Interface, isAddress, isHexString } from 'ethers'

import {
  ERC20_APPROVE_SELECTOR,
  ERC20_TRANSFER_SELECTOR,
  PERMIT2_ADDRESS,
  PERMIT2_APPROVE_SELECTOR,
  SAFE_TX_PRIMARY_TYPE
} from '@/libs/humanizer/erc7730/consts'

import { BUNDLED_ERC7730_REGISTRY } from '../../../consts/erc7730'
import { FEE_COLLECTOR } from '../../../consts/addresses'
import { execTransactionAbi } from '../../../consts/safe'
import { SafeSingletons } from '../../../interfaces/safe'
import { Message } from '../../../interfaces/userRequest'
import { AccountOp } from '../../accountOp/accountOp'
import { Call } from '../../accountOp/types'
import { CALLDATA_SELECTOR_HEX_LENGTH } from '../../decodeCall'
import { decodeMultiSend, SuccessfullyDecoded } from '../../safe/helpers'
import { getSafeSingletonKey } from '../../safe/singletonLookup'
import { getAbiBytesCalldataWithPadding, multiSendInterface } from './calldata'
import { getEip712FormatPrimaryType, getIncludes, mergeDescriptors } from './descriptor'
import { getDescriptor, getEip712Formats, logErc7730Error } from './descriptorStore'
import { getEip712EncodeTypeHash, getEip712EncodeTypeHashFromString } from './eip712'
import { humanizeCallWithErc7730 } from './humanize'
import { MULTICALL_DESCRIPTOR, MULTICALL_SELECTOR } from './multicall'
import {
  Erc7730CallDescriptors,
  Erc7730Descriptor,
  Erc7730ErrorHandler,
  Erc7730Field,
  Erc7730Registry,
  Erc7730ResolvedDescriptor,
  Erc7730TypedDataTypes
} from './types'
import { getOwn, getRegistryKey, getSafeTxCallsFromMessage } from './utils'

/** How deep `includes` chains and nested calls are followed before giving up. */
export const ERC7730_MAX_RESOLUTION_DEPTH = 5

const safeExecTransactionInterface = new Interface(execTransactionAbi)
const safeExecTransactionSelector =
  safeExecTransactionInterface.getFunction('execTransaction')?.selector
const erc20ApproveInterface = new Interface(['function approve(address _spender, uint256 _value)'])
const erc20TransferInterface = new Interface(['function transfer(address _to, uint256 _value)'])
const permit2ApproveInterface = new Interface([
  'function approve(address token, address spender, uint160 amount, uint48 expiration)'
])
const ABI_WORD_HEX_LENGTH = 64
const EXEC_TRANSACTION_STATIC_WORDS = 10
const ERC2612_PERMIT_ENCODE_TYPE_HASH =
  '0x6e71edae12b1b97f4d1f60370fef10105fa2faae0126114a169c64845d6126c9'

const getErc20ApproveDescriptor = (
  path: string,
  intent: string,
  spenderLabel: string
): Erc7730ResolvedDescriptor => ({
  path,
  descriptor: {
    display: {
      formats: {
        'approve(address _spender, uint256 _value)': {
          intent,
          fields: [
            {
              path: '#._spender',
              label: spenderLabel,
              format: 'addressName',
              visible: 'always'
            },
            {
              path: '#._value',
              label: 'Amount',
              format: 'tokenAmount',
              params: { tokenPath: '@.to' },
              visible: 'always'
            }
          ]
        }
      }
    }
  }
})

const ERC20_APPROVE_DESCRIPTOR = getErc20ApproveDescriptor(
  'built-in/erc20-approve',
  'Approve',
  'Spender'
)

const ERC20_REVOKE_APPROVAL_DESCRIPTOR = getErc20ApproveDescriptor(
  'built-in/erc20-revoke-approval',
  'Revoke approval',
  'Spender'
)

const ERC20_TRANSFER_DESCRIPTOR: Erc7730ResolvedDescriptor = {
  path: 'built-in/erc20-transfer',
  descriptor: {
    display: {
      formats: {
        'transfer(address _to, uint256 _value)': {
          intent: 'Send',
          fields: [
            {
              path: '_value',
              label: 'Amount',
              format: 'tokenAmount',
              params: { tokenPath: '@.to' },
              visible: 'always'
            },
            {
              path: '_to',
              label: 'To',
              format: 'addressName',
              params: { types: ['eoa'], sources: ['local', 'ens'] },
              visible: 'always'
            }
          ]
        }
      }
    }
  }
}

const getPermit2ApproveDescriptor = (path: string, intent: string): Erc7730ResolvedDescriptor => ({
  path,
  descriptor: {
    display: {
      formats: {
        'approve(address token, address spender, uint160 amount, uint48 expiration)': {
          intent,
          fields: [
            {
              path: '#.spender',
              label: 'Spender',
              format: 'addressName',
              visible: 'always'
            },
            {
              path: '#.amount',
              label: 'Amount',
              format: 'tokenAmount',
              params: { tokenPath: '#.token' },
              visible: 'always'
            },
            {
              path: '#.expiration',
              label: 'Approval expires',
              format: 'date',
              params: { encoding: 'timestamp' },
              visible: 'always'
            }
          ]
        }
      }
    }
  }
})

const PERMIT2_APPROVE_DESCRIPTOR = getPermit2ApproveDescriptor(
  'built-in/permit2-approve',
  'Approve'
)

const PERMIT2_REVOKE_APPROVAL_DESCRIPTOR = getPermit2ApproveDescriptor(
  'built-in/permit2-revoke-approval',
  'Revoke approval'
)

const ERC2612_PERMIT_DESCRIPTOR: Erc7730ResolvedDescriptor = {
  path: 'built-in/erc2612-permit',
  descriptor: {
    display: {
      formats: {
        'Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)': {
          intent: 'Authorize spending of tokens',
          fields: [
            {
              path: 'spender',
              label: 'Spender',
              format: 'raw',
              visible: 'always'
            },
            {
              path: 'value',
              label: 'Max spending amount',
              format: 'tokenAmount',
              params: { tokenPath: '@.to' },
              visible: 'always'
            },
            {
              path: 'deadline',
              label: 'Valid until',
              format: 'date',
              params: { encoding: 'timestamp' }
            },
            {
              path: 'owner',
              label: 'Owner',
              visible: 'never'
            },
            {
              path: 'nonce',
              label: 'Nonce',
              visible: 'never'
            }
          ]
        }
      }
    }
  }
}

const applyBuiltInFormatOverrides = (
  descriptor: Erc7730Descriptor,
  builtInDescriptor: Erc7730ResolvedDescriptor
): Erc7730Descriptor => {
  const formats = descriptor.display?.formats
  const builtInFormats = builtInDescriptor.descriptor.display?.formats
  if (!formats || !builtInFormats) return descriptor

  Object.entries(builtInFormats).forEach(([signature, builtInFormat]) => {
    const format = formats[signature]
    if (!format) return

    if (builtInDescriptor.path?.endsWith('-revoke-approval')) {
      format.intent = builtInFormat.intent
    }

    const nativeField = builtInFormat.fields?.find(
      (field) => field.path === '@.value' && field.label === 'Send'
    )
    if (!nativeField) return

    const fields = format.fields || []
    if (
      fields.some((field) => field.path === nativeField.path && field.label === nativeField.label)
    )
      return

    format.fields = [...fields, nativeField]
  })

  return descriptor
}

const isErc20TransferToFeeCollector = (call: Call): boolean => {
  if (!call.data || call.data.slice(0, 10).toLowerCase() !== ERC20_TRANSFER_SELECTOR) return false

  try {
    const [to] = erc20TransferInterface.decodeFunctionData('transfer', call.data)

    return typeof to === 'string' && to.toLowerCase() === FEE_COLLECTOR.toLowerCase()
  } catch {
    return false
  }
}

const getBuiltInDescriptorForCall = (call: Call): Erc7730ResolvedDescriptor | null => {
  if (!call.data || !isHexString(call.data)) return null

  const selector = call.data.slice(0, 10).toLowerCase()

  if (selector === ERC20_APPROVE_SELECTOR) {
    try {
      const [, value] = erc20ApproveInterface.decodeFunctionData('approve', call.data)

      return value === 0n ? ERC20_REVOKE_APPROVAL_DESCRIPTOR : ERC20_APPROVE_DESCRIPTOR
    } catch {
      return ERC20_APPROVE_DESCRIPTOR
    }
  }
  if (selector === ERC20_TRANSFER_SELECTOR) return ERC20_TRANSFER_DESCRIPTOR
  if (selector === MULTICALL_SELECTOR) return MULTICALL_DESCRIPTOR
  if (
    call.to &&
    call.to.toLowerCase() === PERMIT2_ADDRESS &&
    selector === PERMIT2_APPROVE_SELECTOR
  ) {
    try {
      const [, , amount] = permit2ApproveInterface.decodeFunctionData('approve', call.data)

      return amount === 0n ? PERMIT2_REVOKE_APPROVAL_DESCRIPTOR : PERMIT2_APPROVE_DESCRIPTOR
    } catch {
      return PERMIT2_APPROVE_DESCRIPTOR
    }
  }

  return null
}

const getBuiltInDescriptorForMessage = (message: Message): Erc7730ResolvedDescriptor | null => {
  if (message.content.kind !== 'typedMessage' || message.content.primaryType !== 'Permit')
    return null

  try {
    const encodeTypeHash = getEip712EncodeTypeHash(
      message.content.types as Erc7730TypedDataTypes,
      message.content.primaryType
    )

    return encodeTypeHash === ERC2612_PERMIT_ENCODE_TYPE_HASH ? ERC2612_PERMIT_DESCRIPTOR : null
  } catch {
    return null
  }
}

const getTypedMessageChainId = (message: Message): bigint | null => {
  if (message.content.kind !== 'typedMessage') return null

  try {
    return BigInt(message.content.domain.chainId ?? message.chainId)
  } catch {
    return null
  }
}

const getAbiWord = (data: string, wordIndex: number): string | null => {
  const wordStart = CALLDATA_SELECTOR_HEX_LENGTH + wordIndex * ABI_WORD_HEX_LENGTH
  const wordEnd = wordStart + ABI_WORD_HEX_LENGTH
  if (data.length < wordEnd) return null

  return data.slice(wordStart, wordEnd)
}

const getAbiWordAsBigInt = (data: string, wordIndex: number): bigint | null => {
  const word = getAbiWord(data, wordIndex)
  if (!word) return null

  try {
    return BigInt(`0x${word}`)
  } catch {
    return null
  }
}

const getAbiWordAsAddress = (data: string, wordIndex: number): string | null => {
  const word = getAbiWord(data, wordIndex)
  if (!word) return null

  const address = `0x${word.slice(-40)}`
  return isAddress(address) ? getAddress(address) : null
}

const getAbiBytesAtOffset = (data: string, offset: bigint): string | null => {
  if (offset < BigInt(EXEC_TRANSACTION_STATIC_WORDS * 32)) return null
  if (offset > BigInt(Number.MAX_SAFE_INTEGER)) return null

  const lengthStart = CALLDATA_SELECTOR_HEX_LENGTH + Number(offset) * 2
  const lengthEnd = lengthStart + ABI_WORD_HEX_LENGTH
  if (data.length < lengthEnd) return null

  let byteLength: bigint
  try {
    byteLength = BigInt(`0x${data.slice(lengthStart, lengthEnd)}`)
  } catch {
    return null
  }

  if (byteLength > BigInt(Number.MAX_SAFE_INTEGER)) return null

  const valueStart = lengthEnd
  const valueEnd = valueStart + Number(byteLength) * 2
  if (data.length < valueEnd) return null

  return `0x${data.slice(valueStart, valueEnd)}`
}

const getSafeTxCallsFromExecTransactionHead = (call: Call): Call[] | null => {
  if (!call.data || !isHexString(call.data)) return null

  const selector = call.data.slice(0, CALLDATA_SELECTOR_HEX_LENGTH).toLowerCase()
  if (selector !== safeExecTransactionSelector) {
    return null
  }

  const to = getAbiWordAsAddress(call.data, 0)
  const value = getAbiWordAsBigInt(call.data, 1)
  const dataOffset = getAbiWordAsBigInt(call.data, 2)
  const operation = getAbiWordAsBigInt(call.data, 3)
  if (!to || value === null || dataOffset === null || operation === null) return null

  const data = getAbiBytesAtOffset(call.data, dataOffset)
  if (data === null) return null

  if (operation === 0n) return [{ to, data, value }]
  if (operation !== 1n) return null

  try {
    const multiSendDecoded = multiSendInterface.decodeFunctionData(
      'multiSend',
      getAbiBytesCalldataWithPadding(data)
    )
    const transactionsHex = multiSendDecoded[0]
    if (typeof transactionsHex !== 'string') return null

    return decodeMultiSend(transactionsHex)
      .filter((transaction): transaction is SuccessfullyDecoded => transaction.success)
      .map((transaction) => ({
        to: transaction.to,
        data: transaction.data,
        value: transaction.value
      }))
  } catch {
    return null
  }
}

const getSafeTxCallsFromExecTransactionCall = (call: Call): Call[] | null => {
  if (!call.data || !isHexString(call.data)) return null

  try {
    const decoded = safeExecTransactionInterface.decodeFunctionData('execTransaction', call.data)
    const [to, value, data, operation] = decoded

    if (typeof to !== 'string' || !isAddress(to)) return null
    if (typeof data !== 'string' || !isHexString(data)) return null

    const bigintValue = BigInt(value)
    const bigintOperation = BigInt(operation)

    if (bigintOperation === 0n) {
      return [
        {
          to,
          data,
          value: bigintValue
        }
      ]
    }

    if (bigintOperation !== 1n) return null

    const multiSendDecoded = multiSendInterface.decodeFunctionData(
      'multiSend',
      getAbiBytesCalldataWithPadding(data)
    )
    const transactionsHex = multiSendDecoded[0]
    if (typeof transactionsHex !== 'string') return null

    return decodeMultiSend(transactionsHex)
      .filter((transaction): transaction is SuccessfullyDecoded => transaction.success)
      .map((transaction) => ({
        to: transaction.to,
        data: transaction.data,
        value: transaction.value
      }))
  } catch {
    return getSafeTxCallsFromExecTransactionHead(call)
  }
}

/**
 * Picks the descriptor of a typed message among the candidates the index lists for its contract:
 * the one with a format for the message's primary type and encoded type hash. A message whose hash
 * could not be computed falls back to the sole candidate with a format of its primary type.
 */
export const selectEip712DescriptorPath = (
  candidates: { path: string; formats: string[] }[],
  primaryType: string,
  encodeTypeHash: string | null
): string | null => {
  const ofPrimaryType = candidates.filter(({ formats }) =>
    formats.some((format) => getEip712FormatPrimaryType(format) === primaryType)
  )
  if (!encodeTypeHash) return ofPrimaryType.length === 1 ? ofPrimaryType[0]!.path : null

  const selected = ofPrimaryType.find(({ formats }) =>
    formats.some((format) => getEip712EncodeTypeHashFromString(format) === encodeTypeHash)
  )

  return selected?.path ?? null
}

/** What descriptors are resolved with. All of it is optional */
export type Erc7730ResolveContext = {
  /** What is known so far about the addresses that may be Safe proxies */
  safeSingletons?: SafeSingletons
  /** Called for each Safe proxy whose singleton would be needed and isn't in `safeSingletons` */
  onMissingSafeSingleton?: (chainId: bigint, address: string) => void
  /** Where a descriptor that can't be used is reported */
  onError?: Erc7730ErrorHandler
  /** The registry descriptors are looked up in. Only tests pass one of their own */
  registry?: Erc7730Registry
}

const getRegistry = (context: Erc7730ResolveContext): Erc7730Registry =>
  context.registry ?? BUNDLED_ERC7730_REGISTRY

/** The singleton behind a Safe proxy, or null if it has none or it hasn't been read */
const getKnownSafeSingleton = (
  chainId: bigint,
  address: string,
  context: Erc7730ResolveContext
): string | null => {
  const singleton = getOwn(context.safeSingletons ?? {}, getSafeSingletonKey(chainId, address))
  if (singleton === undefined) context.onMissingSafeSingleton?.(chainId, address)

  return singleton ?? null
}

/**
 * Merges a descriptor with everything its `includes` point at (by path, as the registry script
 * writes them), at any depth. Returns null if any of them can't be used.
 * An include already on the chain being merged is skipped, so includes that loop still end
 */
const mergeIncludes = (
  path: string,
  context: Erc7730ResolveContext,
  chain: ReadonlySet<string> = new Set()
): Erc7730Descriptor | null => {
  const descriptor = getDescriptor(getRegistry(context), path, context.onError)
  if (!descriptor) return null

  const includes = getIncludes(descriptor)

  if (!includes.length) return descriptor

  const nextChain = new Set(chain).add(path)
  const included = includes
    .filter((includePath) => !nextChain.has(includePath))
    .map((includePath) => mergeIncludes(includePath, context, nextChain))
  if (included.some((one) => !one)) return null

  const mergedIncludes = included.reduce<Erc7730Descriptor>(
    (merged, one) => mergeDescriptors(merged, one!),
    {}
  )

  return mergeDescriptors(mergedIncludes, descriptor)
}

/** The descriptor at a path of the registry, with its includes merged in */
const resolvePath = (
  path: string,
  context: Erc7730ResolveContext
): Erc7730ResolvedDescriptor | null => {
  const descriptor = mergeIncludes(path, context)

  return descriptor ? { descriptor, path } : null
}

/**
 * The descriptor registered for a contract, following a Safe-style proxy to its singleton when the
 * address itself has none
 */
const resolveRegisteredDescriptor = (
  chainId: bigint,
  address: string,
  context: Erc7730ResolveContext,
  followProxy: boolean
): Erc7730ResolvedDescriptor | null => {
  const registry = getRegistry(context)
  const path = getOwn(registry.calldataIndex, getRegistryKey(chainId, address))

  // A contract whose descriptor can't be used is treated as having none, the same as one
  // that isn't registered, so a Safe proxy pointing at it is still followed to its singleton
  if (path && getDescriptor(registry, path, context.onError)) return resolvePath(path, context)

  // Nothing registered for the address itself - it may be a proxy whose singleton has a descriptor
  if (!followProxy) return null

  const singleton = getKnownSafeSingleton(chainId, address, context)
  if (!singleton || singleton.toLowerCase() === address.toLowerCase()) return null

  return resolveRegisteredDescriptor(chainId, singleton, context, false)
}

type Erc7730ResolveOptions = {
  /** Needed to format the call, which is how the calls embedded in it are found */
  accountAddr?: string
}

const hasCalldataFieldCache = new WeakMap<Erc7730Descriptor, boolean>()

const fieldsContainCalldataFormat = (fields: Erc7730Field[] | undefined): boolean =>
  !!fields?.some(
    (field) => field.format === 'calldata' || fieldsContainCalldataFormat(field.fields)
  )

/**
 * Whether the descriptor describes a call that carries other calls inside it. Formatting a call is
 * the only way to find those, and it is far too expensive to do for every call, so this decides up
 * front whether it is worth doing at all.
 */
const hasCalldataField = (descriptor: Erc7730Descriptor): boolean => {
  const cached = hasCalldataFieldCache.get(descriptor)
  if (cached !== undefined) return cached

  const formats = Object.values(descriptor.display?.formats || {})
  const definitions = Object.values(descriptor.display?.definitions || {})
  const result =
    formats.some((format) => fieldsContainCalldataFormat(format.fields)) ||
    fieldsContainCalldataFormat(definitions)

  hasCalldataFieldCache.set(descriptor, result)

  return result
}

/**
 * The descriptor of every call embedded in `call` through a `format: 'calldata'` field, keyed by
 * `eip155:{chainId}:{address}`.
 *
 * The embedded calls are found by formatting the call in collect mode - the same code that will
 * later render them - so this can never ask for a descriptor the humanizer does not use, or miss
 * one it does. Each round feeds the descriptors found so far back in, because an embedded call read
 * through its own descriptor can reveal calls embedded deeper still.
 */
const resolveNestedCalldataDescriptors = (
  call: Call,
  chainId: AccountOp['chainId'],
  resolvedDescriptor: Erc7730ResolvedDescriptor,
  context: Erc7730ResolveContext,
  accountAddr: string
): Record<string, Erc7730ResolvedDescriptor> | undefined => {
  if (!hasCalldataField(resolvedDescriptor.descriptor)) return undefined

  const nestedCallDescriptors: Record<string, Erc7730ResolvedDescriptor> = {}

  for (let round = 0; round < ERC7730_MAX_RESOLUTION_DEPTH; round++) {
    const collectedNestedCalls: Call[] = []
    humanizeCallWithErc7730(
      call,
      chainId,
      accountAddr,
      { ...resolvedDescriptor, nestedCallDescriptors },
      undefined,
      collectedNestedCalls
    )

    let didResolveNewDescriptor = false

    collectedNestedCalls.forEach((nestedCall) => {
      if (!nestedCall.to || !isAddress(nestedCall.to)) return

      const registryKey = getRegistryKey(chainId, nestedCall.to)
      if (nestedCallDescriptors[registryKey]) return

      // A proxy lookup costs an RPC read per embedded call, and an embedded call goes to an
      // arbitrary contract, so it is not worth one
      const descriptor = resolveErc7730CallWithoutNested(nestedCall, chainId, context, false, {
        accountAddr
      })

      if (descriptor) {
        nestedCallDescriptors[registryKey] = descriptor
        didResolveNewDescriptor = true
      }
    })

    if (!didResolveNewDescriptor) break
  }

  return Object.keys(nestedCallDescriptors).length ? nestedCallDescriptors : undefined
}

/** The descriptor for one call, without those of the calls embedded in it */
const resolveErc7730CallWithoutNested = (
  call: Call,
  chainId: AccountOp['chainId'],
  context: Erc7730ResolveContext,
  followProxy: boolean,
  options: Erc7730ResolveOptions
): Erc7730ResolvedDescriptor | null => {
  if (!call.to || !isAddress(call.to)) return null
  if (isErc20TransferToFeeCollector(call)) return null

  const builtInDescriptor = getBuiltInDescriptorForCall(call)

  // A Safe `execTransaction` describes the transactions inside it, not the call itself
  const safeTxCalls = getSafeTxCallsFromExecTransactionCall(call)
  if (safeTxCalls?.length) {
    const singleton = getKnownSafeSingleton(chainId, call.to, context)

    if (singleton && singleton.toLowerCase() !== call.to.toLowerCase()) {
      const safeDescriptor = resolveRegisteredDescriptor(chainId, singleton, context, false)
      const nested = resolveInnerCalls(safeTxCalls, chainId, context, options, call.to)

      if (safeDescriptor) {
        return { ...safeDescriptor, innerCalls: safeTxCalls, innerCallDescriptors: nested }
      }

      return builtInDescriptor
    }
  }

  const registryDescriptor = resolveRegisteredDescriptor(
    chainId,
    call.to,
    context,
    // Following a proxy costs an RPC read, so only bother when nothing else describes the call
    followProxy && !builtInDescriptor
  )

  if (!registryDescriptor) return builtInDescriptor
  if (!builtInDescriptor) return registryDescriptor

  return {
    descriptor: applyBuiltInFormatOverrides(
      mergeDescriptors(builtInDescriptor.descriptor, registryDescriptor.descriptor),
      builtInDescriptor
    ),
    path: registryDescriptor.path
  }
}

/** The descriptor for one call, plus the descriptors of every call embedded in it */
export const resolveErc7730Call = (
  call: Call,
  chainId: AccountOp['chainId'],
  context: Erc7730ResolveContext = {},
  /**
   * Whether an address with no descriptor of its own is worth a proxy-singleton lookup. Off for the
   * inner calls of a Safe transaction: they go to arbitrary contracts, and reading a singleton slot
   * off each one is an RPC round trip that almost never finds anything.
   */
  followProxy = true,
  options: Erc7730ResolveOptions = {}
): Erc7730ResolvedDescriptor | null => {
  const descriptor = resolveErc7730CallWithoutNested(call, chainId, context, followProxy, options)
  const { accountAddr } = options

  if (!accountAddr || !descriptor) return descriptor

  const nestedCallDescriptors = resolveNestedCalldataDescriptors(
    call,
    chainId,
    descriptor,
    context,
    accountAddr
  )
  if (!nestedCallDescriptors) return descriptor

  return { ...descriptor, nestedCallDescriptors }
}

/**
 * Resolves a list of inner calls, keyed by their index within the parent.
 *
 * Only a call back to `safeAddress` itself is worth a proxy-singleton lookup - that is the Safe,
 * whose descriptor lives on its singleton. The rest go to arbitrary contracts.
 */
const resolveInnerCalls = (
  calls: Call[],
  chainId: AccountOp['chainId'],
  context: Erc7730ResolveContext,
  options: Erc7730ResolveOptions,
  safeAddress?: string
): Record<number, Erc7730ResolvedDescriptor> => {
  const resolved: Record<number, Erc7730ResolvedDescriptor> = {}

  calls.forEach((call, index) => {
    const isSafeItself =
      !!safeAddress && !!call.to && call.to.toLowerCase() === safeAddress.toLowerCase()
    const descriptor = resolveErc7730Call(call, chainId, context, isSafeItself, options)
    if (descriptor) resolved[index] = descriptor
  })

  return resolved
}

/** The descriptor for each call that has one, by the index of the call */
export const resolveErc7730Descriptors = (
  accountOp: AccountOp,
  context: Erc7730ResolveContext = {}
): Erc7730CallDescriptors => {
  const descriptors: Erc7730CallDescriptors = {}

  accountOp.calls.forEach((call, index) => {
    // A call that can't be resolved must not take the descriptions of the other calls with it
    try {
      const descriptor = resolveErc7730Call(call, accountOp.chainId, context, true, {
        accountAddr: accountOp.accountAddr
      })
      if (descriptor) descriptors[index] = descriptor
    } catch (error: any) {
      const onError = context.onError ?? logErc7730Error
      onError({
        message:
          'Some transaction details could not be loaded. The transaction will still be readable, just with less detail.',
        error
      })
    }
  })

  return descriptors
}

/** The descriptor of a typed message, or null if it has none */
export const resolveErc7730MessageDescriptor = (
  message: Message,
  context: Erc7730ResolveContext = {}
): Erc7730ResolvedDescriptor | null => {
  if (message.content.kind !== 'typedMessage') return null

  const verifyingContract = message.content.domain.verifyingContract
  const chainId = getTypedMessageChainId(message)
  if (!verifyingContract || !chainId || !isAddress(verifyingContract)) return null

  const primaryType = String(message.content.primaryType)
  const builtInDescriptor = getBuiltInDescriptorForMessage(message)
  let encodeTypeHash: string | null = null
  try {
    encodeTypeHash = getEip712EncodeTypeHash(
      message.content.types as Erc7730TypedDataTypes,
      primaryType
    )
  } catch {
    encodeTypeHash = null
  }

  const resolveFor = (contract: string): Erc7730ResolvedDescriptor | null => {
    const registry = getRegistry(context)
    const candidates = (getOwn(registry.eip712Index, getRegistryKey(chainId, contract)) ?? []).map(
      (path) => ({ path, formats: getEip712Formats(registry, path, context.onError) })
    )
    const path = selectEip712DescriptorPath(candidates, primaryType, encodeTypeHash)

    return path ? resolvePath(path, context) : null
  }

  let descriptor = resolveFor(verifyingContract)

  // A Safe message is signed against the proxy, but described by its singleton
  if (!descriptor && primaryType === SAFE_TX_PRIMARY_TYPE) {
    const singleton = getKnownSafeSingleton(chainId, verifyingContract, context)
    if (!singleton || singleton.toLowerCase() === verifyingContract.toLowerCase()) return null

    descriptor = resolveFor(singleton)
  }

  if (!descriptor) return builtInDescriptor

  // The transactions a SafeTx authorises are described by their own descriptors
  const safeTxCalls = getSafeTxCallsFromMessage(message)
  if (!safeTxCalls?.length) return descriptor

  const nested = resolveInnerCalls(
    safeTxCalls,
    chainId,
    context,
    { accountAddr: message.accountAddr },
    verifyingContract
  )
  if (!Object.keys(nested).length) return descriptor

  return { ...descriptor, innerCallDescriptors: nested }
}
