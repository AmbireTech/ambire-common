import {
  decodeFunctionData,
  getAddress,
  isAddress,
  isHex,
  parseAbi,
  toFunctionSelector,
  zeroAddress
} from 'viem'

import { allowedFallbackHandlers } from '../../../../consts/safe'
import { AccountOp, isSafeRejectionCall } from '../../../accountOp/accountOp'
import { getCancelledNonce, isCancelAccountOp } from '../../../accountOp/cancel'
import { decodeMultiSend, isMultiSendContract } from '../../../safe/helpers'
import {
  getExecTransactionGasRefund,
  getGasRefundVisualization,
  getGasRefundWarning
} from '../../erc7730/safeTxGasRefund'
import {
  HumanizerCallModule,
  HumanizerVisualization,
  HumanizerWarning,
  IrCall
} from '../../interfaces'
import {
  getAction,
  getAddressVisualization,
  getBreak,
  getLabel,
  getStructuredVisualization,
  getText,
  getToken,
  getWarning,
  HexIrCall,
  isHexCall,
  padCallData,
  toLowerCaseHex
} from '../../utils'

const addOwnerWithThresholdAbi = parseAbi([
  'function addOwnerWithThreshold(address owner, uint256 _threshold)'
])
const changeThresholdAbi = parseAbi(['function changeThreshold(uint256 _threshold)'])
const removeOwnerAbi = parseAbi([
  'function removeOwner(address prevOwner, address owner, uint256 _threshold)'
])
const swapOwnerAbi = parseAbi([
  'function swapOwner(address prevOwner, address oldOwner, address newOwner)'
])
const enableModuleAbi = parseAbi(['function enableModule(address module)'])
const disableModuleAbi = parseAbi(['function disableModule(address prevModule, address module)'])
const setGuardAbi = parseAbi(['function setGuard(address guard)'])
const setFallbackHandlerAbi = parseAbi(['function setFallbackHandler(address handler)'])
const setDomainVerifierAbi = parseAbi([
  'function setDomainVerifier(bytes32 domainSeparator, address newVerifier)'
])
const setupAbi = parseAbi([
  'function setup(address[] _owners,uint256 _threshold,address to,bytes data,address fallbackHandler,address paymentToken,uint256 payment,address paymentReceiver)'
])
const execTransactionAbi = parseAbi([
  'function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)'
])
const multiSendAbi = parseAbi(['function multiSend(bytes transactions)'])
const approveHashAbi = parseAbi(['function approveHash(bytes32 hashToApprove)'])
const createProxyWithNonceAbi = parseAbi([
  'function createProxyWithNonce(address _singleton, bytes initializer, uint256 saltNonce)'
])
// v1.5.0+: calls createProxyWithNonce internally, so it deploys the same way
const createProxyWithNonceL2Abi = parseAbi([
  'function createProxyWithNonceL2(address _singleton, bytes initializer, uint256 saltNonce)'
])
// shared recursion-depth guard for both nested `setup` hooks and nested `multiSend` batches,
// so a maliciously self-referential payload can't recurse getSafeHumanization indefinitely
const MAX_SAFE_SETUP_HOOK_DEPTH = 4

/**
 * The action of an owner approving a Safe transaction onchain (`approveHash`), e.g. a smart
 * account owner, which can't sign it. Matched by the activity to label the transaction
 */
export const SAFE_APPROVE_HASH_ACTION = 'Approve Safe transaction'

/**
 * Whether a Safe transaction with this operation and target needs the delegate call warning.
 * Anything but a plain call (0) counts as a delegate call: `operation` is read from a whole ABI
 * word, which can hold more than the 0 or 1 Safe accepts, and decoders differ on such a value
 * (e.g. ethers keeps only its last byte, viem keeps all of it)
 */
export const shouldDisplaySafeDelegateCallWarning = (
  operation: bigint | number,
  to?: string
): boolean => BigInt(operation) !== 0n && (!to || !isAddress(to) || !isMultiSendContract(to))

export const getDelegateCallWarning = (
  operation: bigint | number,
  to?: string
): HumanizerWarning[] => {
  const warnings: HumanizerWarning[] = []

  if (shouldDisplaySafeDelegateCallWarning(operation, to))
    warnings.push(
      getWarning(
        "This lets a contract that isn't part of Safe act with full control of your Safe. Only continue if you trust it.",
        'SAFE{WALLET}_DELEGATE_CALL',
        undefined,
        to && isAddress(to) ? getAddress(to) : undefined
      )
    )

  return warnings
}

/**
 * A warning for a signed Safe transaction that can't be broken down into calls that do exactly
 * what it does (see getSafeTxCallsFromMessage), so what it does may differ from what's shown.
 * It has to be confirmed before signing, the same as on the sign transaction screen
 * (see WARNINGS.safeTxNotShownAsCalls)
 */
export const getSafeTxNotBrokenDownWarning = (): HumanizerWarning => ({
  ...getWarning(
    "It can give another contract full control of your Safe, and we can't check what that contract will do. Some apps do this on purpose, but scammers do it too. Only sign it if you started it yourself in an app you trust.",
    'SAFE{WALLET}_TX_NOT_BROKEN_DOWN'
  ),
  title: "We can't show what this transaction does",
  promptBefore: ['sign']
})

const setupSelector = toFunctionSelector(setupAbi[0])
const addOwnerWithThresholdSelector = toFunctionSelector(addOwnerWithThresholdAbi[0])
const changeThresholdSelector = toFunctionSelector(changeThresholdAbi[0])
const removeOwnerSelector = toFunctionSelector(removeOwnerAbi[0])
const swapOwnerSelector = toFunctionSelector(swapOwnerAbi[0])
const enableModuleSelector = toFunctionSelector(enableModuleAbi[0])
const disableModuleSelector = toFunctionSelector(disableModuleAbi[0])
const setGuardSelector = toFunctionSelector(setGuardAbi[0])
const setFallbackHandlerSelector = toFunctionSelector(setFallbackHandlerAbi[0])
const setDomainVerifierSelector = toFunctionSelector(setDomainVerifierAbi[0])
const multiSendSelector = toFunctionSelector(multiSendAbi[0])
const approveHashSelector = toFunctionSelector(approveHashAbi[0])
const execTransactionSelector = toFunctionSelector(execTransactionAbi[0])
const createProxyWithNonceSelector = toFunctionSelector(createProxyWithNonceAbi[0])
const createProxyWithNonceL2Selector = toFunctionSelector(createProxyWithNonceL2Abi[0])

export const getSafeHumanization = (
  safeAddr?: string,
  to?: string,
  value?: string | number | bigint,
  rawData?: string,
  setupHookDepth = 0,
  nonce?: string | number | bigint | null,
  /**
   * Whether the call is the whole transaction and not one of several calls in it. Only a whole
   * transaction can be a cancel: an empty call to the Safe among other calls cancels nothing
   */
  isWholeTransaction = true
):
  | {
      visuals?: HumanizerVisualization[]
      warnings?: HumanizerWarning[]
      /** Whether this humanization is shown over the call's clear signing (ERC-7730) one */
      preferredOverErc7730?: boolean
    }
  | undefined => {
  if (!rawData || !isHex(rawData)) return
  // this is also called directly with calldata from signed messages (e.g. a SafeTx), which never
  // passes through humanizeCallWithModules, so upper-case calldata must be normalized here too,
  // otherwise it would skip every selector check below along with its warnings
  const data = toLowerCaseHex(rawData)

  const fullVisualization: HumanizerVisualization[] = []
  const warnings: HumanizerWarning[] = []

  const selector = data.substring(0, 10)

  // the calls of a batch or a setup hook (setupHookDepth > 0) are never the whole transaction
  if (
    isWholeTransaction &&
    setupHookDepth === 0 &&
    to !== undefined &&
    value !== undefined &&
    isSafeRejectionCall([{ to, value: BigInt(value), data }], safeAddr ?? '')
  ) {
    // a Safe{WALLET} "cancel" is just an empty, 0-value call to the zero address or to the
    // Safe itself, proposed with the same nonce as the transaction it is meant to replace, so
    // surface that nonce when it's known instead of showing a blank/empty call
    fullVisualization.push(
      ...(nonce !== undefined && nonce !== null
        ? [getAction('Cancel'), getLabel('transaction with'), getLabel(`nonce ${nonce}`, true)]
        : [getAction('Cancel'), getLabel('currently queued transaction')])
    )
    return {
      visuals: fullVisualization
    }
  }

  if (selector === setupSelector) {
    const { args } = decodeFunctionData({ abi: setupAbi, data })
    const [
      owners,
      threshold,
      setupTo,
      setupData,
      fallbackHandler,
      paymentToken,
      payment,
      paymentReceiver
    ] = args
    fullVisualization.push(getAction('Account setup'))

    if (owners.length) {
      fullVisualization.push(
        getLabel(owners.length === 1 ? 'Owner' : 'Owners'),
        ...owners.map((owner) => getAddressVisualization(owner))
      )
    }

    fullVisualization.push(getLabel('Threshold'), getText(threshold.toString()))

    if (fallbackHandler.toLowerCase() !== zeroAddress) {
      fullVisualization.push(getLabel('Fallback handler'), getAddressVisualization(fallbackHandler))
    }

    if (payment) {
      fullVisualization.push(getLabel('Payment'), getToken(paymentToken, payment))
    }

    if (paymentReceiver.toLowerCase() !== zeroAddress) {
      fullVisualization.push(getLabel('Payment receiver'), getAddressVisualization(paymentReceiver))
    }

    if (
      setupHookDepth < MAX_SAFE_SETUP_HOOK_DEPTH &&
      setupTo.toLowerCase() !== zeroAddress &&
      setupData !== '0x'
    ) {
      const setupCallHumanization = getSafeHumanization(
        safeAddr,
        setupTo,
        0n,
        setupData,
        setupHookDepth + 1
      )

      if (setupCallHumanization?.visuals?.length) {
        fullVisualization.push(getBreak(), getLabel('Setup transaction'))
        fullVisualization.push(...setupCallHumanization.visuals)
      }
      if (setupCallHumanization?.warnings) warnings.push(...setupCallHumanization.warnings)
    }

    // `setup` can only ever succeed once per Safe proxy (the Safe contract itself guards
    // `setupOwners` against being called on an already-initialized account), so a decodable
    // `setup` call is always this account's creation, never a change to an existing one - nothing
    // to warn about here.

    return {
      visuals: fullVisualization,
      warnings
    }
  }

  if (selector === createProxyWithNonceSelector || selector === createProxyWithNonceL2Selector) {
    const abi =
      selector === createProxyWithNonceSelector
        ? createProxyWithNonceAbi
        : createProxyWithNonceL2Abi
    fullVisualization.push(getAction('Create Safe account'))

    // a malformed deployment call still gets the action label, only the details are skipped
    try {
      const { args } = decodeFunctionData({ abi, data: padCallData(data, 3) })
      const [, initializer] = args
      const setupHumanization =
        setupHookDepth < MAX_SAFE_SETUP_HOOK_DEPTH
          ? getSafeHumanization(safeAddr, to, 0n, initializer, setupHookDepth + 1)
          : undefined

      if (setupHumanization?.visuals?.length) {
        fullVisualization.push(getBreak(), ...setupHumanization.visuals)
      }
      if (setupHumanization?.warnings) warnings.push(...setupHumanization.warnings)
    } catch {
      return { visuals: fullVisualization, warnings }
    }

    return {
      visuals: fullVisualization,
      warnings
    }
  }

  if (selector === addOwnerWithThresholdSelector) {
    const { args } = decodeFunctionData({
      abi: addOwnerWithThresholdAbi,
      data: padCallData(data, 2)
    })
    const [newOwner, newThreshold] = args
    fullVisualization.push(
      ...[
        getAction('Add owner'),
        getAddressVisualization(newOwner),
        getAction('and set threshold to'),
        getLabel(newThreshold.toString())
      ]
    )
    warnings.push(
      getWarning(`Owner & threshold configuration changes detected`, 'SAFE{WALLET}_CONFIG_CHANGE')
    )
    return {
      visuals: fullVisualization,
      warnings
    }
  }

  if (selector === changeThresholdSelector) {
    const { args } = decodeFunctionData({ abi: changeThresholdAbi, data: padCallData(data, 1) })
    const [newThreshold] = args
    fullVisualization.push(...[getAction('Set threshold to'), getLabel(newThreshold)])
    warnings.push(
      getWarning(`Threshold configuration changes detected`, 'SAFE{WALLET}_CONFIG_CHANGE')
    )
    return {
      visuals: fullVisualization,
      warnings
    }
  }

  if (selector === removeOwnerSelector) {
    const { args } = decodeFunctionData({ abi: removeOwnerAbi, data: padCallData(data, 3) })
    const [, removedOwner, newThreshold] = args
    fullVisualization.push(
      ...[
        getAction('Remove owner'),
        getAddressVisualization(removedOwner),
        getAction('and set threshold to'),
        getLabel(newThreshold.toString())
      ]
    )
    warnings.push(
      getWarning(`Owner & threshold configuration changes detected`, 'SAFE{WALLET}_CONFIG_CHANGE')
    )
    return {
      visuals: fullVisualization,
      warnings
    }
  }

  if (selector === swapOwnerSelector) {
    const { args } = decodeFunctionData({ abi: swapOwnerAbi, data: padCallData(data, 3) })
    const [, removedOwner, newOwner] = args
    fullVisualization.push(
      ...[
        getAction('Remove owner'),
        getAddressVisualization(removedOwner),
        getBreak(),
        getAction('Set new owner'),
        getAddressVisualization(newOwner)
      ]
    )
    warnings.push(getWarning(`Owner configuration changes detected`, 'SAFE{WALLET}_CONFIG_CHANGE'))
    return {
      visuals: fullVisualization,
      warnings
    }
  }

  if (selector === enableModuleSelector) {
    const { args } = decodeFunctionData({ abi: enableModuleAbi, data: padCallData(data, 1) })
    const [module] = args
    fullVisualization.push(...[getAction('Enable module:'), getAddressVisualization(module)])
    warnings.push(
      getWarning(
        `Modules can execute transactions if conditions are met`,
        'SAFE{WALLET}_CONFIG_CHANGE'
      )
    )
    return {
      visuals: fullVisualization,
      warnings
    }
  }

  if (selector === disableModuleSelector) {
    const { args } = decodeFunctionData({ abi: disableModuleAbi, data: padCallData(data, 2) })
    const [, module] = args
    fullVisualization.push(...[getAction('Disable module:'), getAddressVisualization(module)])
    return {
      visuals: fullVisualization
    }
  }

  if (selector === setGuardSelector) {
    const { args } = decodeFunctionData({ abi: setGuardAbi, data: padCallData(data, 1) })
    const [guard] = args
    fullVisualization.push(...[getAction('Set guard:'), getAddressVisualization(guard)])
    return {
      visuals: fullVisualization
    }
  }

  if (selector === setFallbackHandlerSelector) {
    const { args } = decodeFunctionData({
      abi: setFallbackHandlerAbi,
      data: padCallData(data, 1)
    })
    const [handler] = args
    fullVisualization.push(
      ...[getAction('Extend your account functionality with'), getAddressVisualization(handler)]
    )

    // The fallback handler controls how the Safe responds to calls it doesn't natively
    // implement, most importantly EIP-1271 `isValidSignature` checks, so swapping in
    // anything other than a known Safe default deserves explicit user attention
    if (
      handler.toLowerCase() !== zeroAddress &&
      !allowedFallbackHandlers.includes(getAddress(handler))
    ) {
      warnings.push(
        getWarning(
          'This adds new functionality to your account from a contract that is not a Safe default. Only proceed if you trust its source',
          'SAFE{WALLET}_FALLBACK_HANDLER',
          undefined,
          getAddress(handler)
        )
      )
    }

    return {
      visuals: fullVisualization,
      warnings
    }
  }

  if (selector === setDomainVerifierSelector) {
    const { args } = decodeFunctionData({ abi: setDomainVerifierAbi, data: padCallData(data, 2) })
    const [, newVerifier] = args
    fullVisualization.push(
      ...[
        getAction('Authorize custom access rights to your account for'),
        getAddressVisualization(newVerifier)
      ]
    )
    // Grants the verifier contract standing authority to approve EIP-712 signed messages/orders
    // under this domain on behalf of the Safe, without further owner confirmation per action
    warnings.push(
      getWarning(
        'This lets the contract above approve certain actions on behalf of your account automatically, without asking you each time. Only proceed if you trust it',
        'SAFE{WALLET}_DOMAIN_VERIFIER',
        undefined,
        getAddress(newVerifier)
      )
    )
    return {
      visuals: fullVisualization,
      warnings
    }
  }

  if (selector === approveHashSelector) {
    fullVisualization.push(getAction(SAFE_APPROVE_HASH_ACTION))
    if (to && isAddress(to)) fullVisualization.push(getLabel('of'), getAddressVisualization(to))

    // a malformed approval still gets the action label, only the hash is skipped
    try {
      const { args } = decodeFunctionData({ abi: approveHashAbi, data: padCallData(data, 1) })
      const [safeTxHash] = args
      fullVisualization.push(getBreak(), getLabel('Safe transaction hash'), getText(safeTxHash))
    } catch (error) {
      console.warn('Safe humanizer: failed to decode an approveHash call', error)
    }

    return {
      visuals: fullVisualization,
      // The Safe's own clear signing (ERC-7730) descriptor isn't listed on every network for every
      // Safe version, so this one always wins to keep the approval looking the same everywhere
      preferredOverErc7730: true
    }
  }

  // Only Safe's own batch contracts are known to run the calls they're given. Any other contract
  // can take the same calldata and do something else, so its calls aren't listed as a batch
  if (selector === multiSendSelector && !!to && isMultiSendContract(to)) {
    fullVisualization.push(getAction('Batch of transactions'))

    let decodedTransactions: ReturnType<typeof decodeMultiSend> = []
    try {
      const { args } = decodeFunctionData({ abi: multiSendAbi, data: padCallData(data, 1) })
      const [transactions] = args
      decodedTransactions = decodeMultiSend(transactions)
    } catch {
      decodedTransactions = []
    }

    decodedTransactions.forEach((innerCall) => {
      if (!innerCall.success) {
        fullVisualization.push(getBreak(), getAction('Failed to parse', { warning: true }))
        warnings.push(
          getWarning(
            'Part of this batch could not be read and is not shown above. Proceed with caution',
            'SAFE{WALLET}_MULTISEND_PARSE_FAILED'
          )
        )
        return
      }

      // a delegatecall leg runs attacker-controlled code directly in the Safe's own storage,
      // so it must be flagged the same way a top-level delegatecall would be, even though it's
      // hidden a level deeper inside this batch
      warnings.push(...getDelegateCallWarning(innerCall.operation, innerCall.to))

      const innerHumanization = getSafeHumanization(
        safeAddr,
        innerCall.to,
        innerCall.value,
        innerCall.data,
        setupHookDepth + 1
      )

      if (innerHumanization?.visuals?.length) {
        fullVisualization.push(getBreak(), ...innerHumanization.visuals)
      }
      if (innerHumanization?.warnings) warnings.push(...innerHumanization.warnings)
    })

    return {
      visuals: fullVisualization,
      warnings
    }
  }

  return undefined
}

const SafeModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall): IrCall => {
  const matcher = {
    [execTransactionSelector]: (matchedCall: HexIrCall): IrCall | undefined => {
      if (!matchedCall.to) return
      let args: unknown[]

      try {
        args = [...decodeFunctionData({ abi: execTransactionAbi, data: matchedCall.data }).args]
      } catch {
        return
      }

      const [to, value, data, operation] = args
      if (typeof to !== 'string') return
      if (typeof data !== 'string') return
      if (typeof value !== 'bigint' && typeof value !== 'number' && typeof value !== 'string')
        return
      if (
        typeof operation !== 'bigint' &&
        typeof operation !== 'number' &&
        typeof operation !== 'string'
      )
        return
      const bigintValue = BigInt(value)
      const bigintOperation = BigInt(operation)

      // this decoded call is a nested `execTransaction` invocation (e.g. a relayer executing on
      // behalf of the Safe), so `accOp.nonce` does not necessarily reflect this inner Safe
      // transaction's nonce and is intentionally not passed here. The Safe running the
      // transaction is the one being called (`matchedCall.to`), which isn't the signing account
      // when an owner executes it
      const safeSpecificHumanization = getSafeHumanization(matchedCall.to, to, bigintValue, data)
      const fullVisualization = [
        getAction('Execute a Safe{WALLET} transaction'),
        getLabel('from'),
        getAddressVisualization(matchedCall.to),
        getLabel('to'),
        getAddressVisualization(to)
      ]

      if (bigintValue)
        fullVisualization.push(
          ...[getLabel('and'), getAction('Send'), getToken(zeroAddress, bigintValue)]
        )

      // Value sent with the `execTransaction` call itself goes to the Safe, on top of what the
      // Safe transaction does
      if (matchedCall.value)
        fullVisualization.push(
          getBreak(),
          getAction('Send'),
          getToken(zeroAddress, matchedCall.value),
          getLabel('to'),
          getAddressVisualization(matchedCall.to)
        )

      const warnings: HumanizerWarning[] = []

      if (safeSpecificHumanization) {
        if (safeSpecificHumanization.visuals)
          fullVisualization.push(getBreak(), ...safeSpecificHumanization.visuals)
        if (safeSpecificHumanization.warnings) warnings.push(...safeSpecificHumanization.warnings)
      }

      const delegateCallWarnings = getDelegateCallWarning(bigintOperation, to)
      if (delegateCallWarnings.length) warnings.push(...delegateCallWarnings)

      // Paid by the Safe on top of what the Safe transaction does, so it's shown even when the
      // transaction is shown some other way (e.g. with an ERC-7730 descriptor)
      const gasRefund = getExecTransactionGasRefund(matchedCall.data)
      if (gasRefund) fullVisualization.push(getBreak(), ...getGasRefundVisualization(gasRefund))
      warnings.push(...getGasRefundWarning(gasRefund))

      return {
        ...matchedCall,
        fullVisualization: getStructuredVisualization(fullVisualization),
        warnings
      }
    }
  }
  let newCall = call
  // A cancel (of any account, not only a Safe) is the same empty call, but the nonce of the
  // transaction it cancels isn't always `accOp.nonce` - see getCancelledNonce. When it isn't
  // known, no nonce is shown rather than one that may be a different kind of nonce (e.g. the
  // smart account nonce of a 7702 EOA instead of its transaction count)
  const displayedNonce = isCancelAccountOp(accOp) ? getCancelledNonce(accOp) : accOp.nonce
  const safeSpecificHumanization = getSafeHumanization(
    accOp.accountAddr,
    call.to,
    call.value,
    call.data,
    0,
    displayedNonce,
    accOp.calls.length <= 1
  )
  if (safeSpecificHumanization) {
    newCall = {
      ...call,
      fullVisualization: safeSpecificHumanization.visuals
        ? getStructuredVisualization(safeSpecificHumanization.visuals)
        : undefined,
      warnings: safeSpecificHumanization.warnings,
      ...(safeSpecificHumanization.preferredOverErc7730 && { preferredOverErc7730: true })
    }
  } else if (isHexCall(call)) {
    const match = matcher[call.data.slice(0, 10)]
    if (!call.fullVisualization && match) {
      const matchedCall = match(call)
      if (matchedCall) newCall = matchedCall
    }
  }

  return newCall
}

export default SafeModule
