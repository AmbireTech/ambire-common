import {
  AbiCoder,
  concat,
  Contract,
  dataSlice,
  getAddress,
  getBytes,
  getCreate2Address,
  hashMessage,
  hexlify,
  id,
  Interface,
  isError,
  keccak256,
  recoverAddress,
  toBeHex,
  toBigInt,
  toUtf8Bytes,
  TransactionResponse,
  ZeroAddress,
  zeroPadValue
} from 'ethers'

import { SignTypedDataVersion, TypedDataUtils } from '@metamask/eth-sig-util'
import SafeApiKit from '@safe-global/api-kit'

import SafeAbi from '../../../contracts/compiled/Safe.json'
import { SAFE_API_TIMEOUT_MS, SAFE_V1_4_1 } from '../../consts/safe'
import { Account, AccountStates, SafeAccountCreation } from '../../interfaces/account'
import { Hex } from '../../interfaces/hex'
import { IKeystoreController, Key } from '../../interfaces/keystore'
import { RPCProvider } from '../../interfaces/provider'
import { SafeAccountByOwner, SafeTx } from '../../interfaces/safe'
import { CallsUserRequest, TypedMessageUserRequest } from '../../interfaces/userRequest'
import isSameAddr from '../../utils/isSameAddr'
import { paginate } from '../../utils/paginate'
import wait from '../../utils/wait'
import { withTimeout } from '../../utils/with-timeout'
import { getDefaultAccountPreferences } from '../account/account'
import { Call } from '../accountOp/types'
import { isAllowedSafeOwner } from './ownerChanges'
import {
  adaptTypedMessageForMetaMaskSigUtil,
  getEIP712Hash,
  getSafeMessageTypedData,
  getSafeTxTypedData
} from '../signMessage/signMessage'
import { getSafeTxCalls, parseSafeMessageOrigin, toSafeTx } from './helpers'

import type {
  AddMessageOptions,
  ProposeTransactionProps,
  SafeCreationInfoResponse,
  SafeMessage,
  SafeMessageListResponse,
  SafeMultisigTransactionListResponse
} from '@safe-global/api-kit'
import type {
  EIP712TypedData,
  SafeMultisigConfirmationResponse,
  SafeMultisigTransactionResponse
} from '@safe-global/types-kit'

export type ExtendedSafeMessage = SafeMessage & { isConfirmed: boolean }

export interface SafeResults {
  [chainId: string]: {
    txns: SafeMultisigTransactionResponse[]
    messages: ExtendedSafeMessage[]
  }
}

export function getApiKit(chainId: bigint) {
  return new SafeApiKit({
    chainId,
    apiKey: process.env.SAFE_API_KEY
  })
}

/**
 * Rejects when the Safe API doesn't answer within `SAFE_API_TIMEOUT_MS`. api-kit's requests
 * have no timeout of their own, so a request that never answers would otherwise stall the
 * background Safe checks waiting on it for good. The request itself is not cancelled.
 */
function withSafeApiTimeout<T>(request: () => Promise<T>, requestName: string): Promise<T> {
  return withTimeout(request, {
    timeoutMs: SAFE_API_TIMEOUT_MS,
    message: `Safe API: ${requestName} timed out after ${SAFE_API_TIMEOUT_MS}ms`
  })
}

type SafeDeploymentApiKitFactory = (
  chainId: bigint
) => Pick<ReturnType<typeof getApiKit>, 'getSafeCreationInfo'>

type SafeAccountApiKitFactory = (
  chainId: bigint
) => Pick<ReturnType<typeof getApiKit>, 'getSafeInfo' | 'getSafeCreationInfo'>

export async function getSafeAccountByOwner(
  safeAddr: string,
  owner: Hex,
  deployedOn: bigint[],
  apiKitFactory: SafeAccountApiKitFactory = getApiKit
): Promise<{ account: SafeAccountByOwner | null; failed: boolean }> {
  const getAccountFromChain = async (
    [chainId, ...remainingChainIds]: bigint[],
    hasRequestFailed = false
  ): Promise<{
    account: SafeAccountByOwner | null
    failed: boolean
  }> => {
    if (chainId === undefined) return { account: null, failed: hasRequestFailed }

    const apiKit = apiKitFactory(chainId)
    try {
      const safeInfo = await withTimeout(() => apiKit.getSafeInfo(safeAddr), {
        timeoutMs: SAFE_API_TIMEOUT_MS,
        message: `Safe API: get Safe info timed out after ${SAFE_API_TIMEOUT_MS}ms`
      })
      const address = getAddress(safeAddr.toLowerCase())
      const owners = safeInfo.owners.map((safeOwner: string) => getAddress(safeOwner.toLowerCase()))
      if (!owners.some((safeOwner) => safeOwner === owner)) {
        return await getAccountFromChain(remainingChainIds, hasRequestFailed)
      }

      const safeCreationInfo = await withTimeout(() => apiKit.getSafeCreationInfo(safeAddr), {
        timeoutMs: SAFE_API_TIMEOUT_MS,
        message: `Safe API: get Safe creation info timed out after ${SAFE_API_TIMEOUT_MS}ms`
      })

      const associatedKeys = getImportedSafeAssociatedKeys(
        safeCreationInfo.setupData as Hex,
        owners
      )

      return {
        account: {
          addr: address,
          associatedKeys,
          initialPrivileges: associatedKeys.map((safeOwner) => [safeOwner, '0x01']),
          creation: null,
          safeCreation: {
            factoryAddr: safeCreationInfo.factoryAddress as Hex,
            singleton: safeCreationInfo.singleton as Hex,
            setupData: safeCreationInfo.setupData as Hex,
            saltNonce: safeCreationInfo.saltNonce
              ? (toBeHex(BigInt(safeCreationInfo.saltNonce), 32) as Hex)
              : (toBeHex(0, 32) as Hex)
          },
          preferences: {
            label: 'Safe',
            pfp: address
          },
          deployedOn
        },
        failed: false
      }
    } catch (error) {
      console.error(
        `Failed to retrieve Safe account ${safeAddr} on network ${chainId.toString()}`,
        error
      )
      return getAccountFromChain(remainingChainIds, true)
    }
  }

  return getAccountFromChain(deployedOn)
}

export async function getCalculatedSafeAddress(
  creation: SafeCreationInfoResponse,
  provider: RPCProvider
): Promise<Hex | null> {
  return getCalculatedSafeAddressFromCreation(
    {
      factoryAddr: creation.factoryAddress as Hex,
      singleton: creation.singleton as Hex,
      setupData: creation.setupData as Hex,
      saltNonce: toBeHex(BigInt(creation.saltNonce || 0), 32) as Hex
    },
    provider
  )
}

/**
 * Derives the CREATE2 address a SafeProxyFactory deploys a Safe proxy to,
 * the same way its createProxyWithNonce does.
 */
export function getSafeProxyAddress(creation: SafeAccountCreation, proxyCreationCode: Hex): Hex {
  const salt = keccak256(
    concat([keccak256(creation.setupData), zeroPadValue(creation.saltNonce, 32)])
  )
  const bytecode = concat([
    proxyCreationCode,
    new AbiCoder().encode(['address'], [creation.singleton])
  ]) as Hex
  return getCreate2Address(creation.factoryAddr, salt, keccak256(bytecode)) as Hex
}

async function getCalculatedSafeAddressFromCreation(
  creation: SafeAccountCreation,
  provider: RPCProvider
): Promise<Hex | null> {
  const factoryAbi = ['function proxyCreationCode() view returns (bytes)']
  const factory = new Contract(creation.factoryAddr, factoryAbi, provider)
  let proxyCreationCode
  try {
    proxyCreationCode = await (factory as any).proxyCreationCode()
  } catch (e) {
    console.error(
      `failed to call proxyCreationCode on Safe factory with addr: ${creation.factoryAddr}`,
      e
    )
    return null
  }
  return getSafeProxyAddress(creation, proxyCreationCode)
}

const safeSetupInterface = new Interface([
  'function setup(address[] calldata _owners,uint256 _threshold,address to,bytes calldata data,address fallbackHandler,address paymentToken,uint256 payment,address payable paymentReceiver)'
])

/**
 * Whether Safe accepts the address as an owner. Its `setup` reverts for the zero address and
 * the sentinel address, so a Safe with either one as an owner could never be activated.
 */
/**
 * Whether the account is a Safe with an owner key imported in the wallet, so the wallet signs
 * for it and checks its pending requests
 */
export function isSafeWithImportedOwner(
  account: Account,
  keystore: Pick<IKeystoreController, 'getAccountKeys'>,
  /** The Safe's states by network, as its owners can change after it's created */
  accountNetworkStates: AccountStates[string] | undefined
): boolean {
  return !!account.safeCreation && !!keystore.getAccountKeys(account, accountNetworkStates).length
}

// Kept importable from here as before. It lives in `./ownerChanges`, which the UI can load
// without the Safe API and contract code of this file
export { isAllowedSafeOwner }

/**
 * Builds the creation data of a new Safe v1.4.1 account with the given owners and threshold.
 * The salt nonce is always zero, so the same owners (in the same order) and threshold
 * always result in the same Safe address.
 */
export function getNewSafeCreation(owners: Hex[], threshold: number): SafeAccountCreation {
  if (!owners.length) throw new Error('A Safe account needs at least one owner.')
  if (new Set(owners.map((owner) => owner.toLowerCase())).size !== owners.length) {
    throw new Error('Each Safe account owner can be added only once.')
  }
  if (!owners.every(isAllowedSafeOwner)) {
    throw new Error('This address cannot be an owner of a Safe account.')
  }
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > owners.length) {
    throw new Error(
      'The number of required confirmations must be between one and the number of owners.'
    )
  }

  return {
    factoryAddr: SAFE_V1_4_1.proxyFactory,
    singleton: SAFE_V1_4_1.singletonL2,
    setupData: safeSetupInterface.encodeFunctionData('setup', [
      owners.map((owner) => getAddress(owner)),
      threshold,
      // no delegate call during setup
      ZeroAddress,
      '0x',
      SAFE_V1_4_1.compatibilityFallbackHandler,
      // no deployment payment
      ZeroAddress,
      0,
      ZeroAddress
    ]) as Hex,
    saltNonce: toBeHex(0, 32) as Hex
  }
}

/**
 * Builds a new, not yet deployed Safe v1.4.1 account with the given owners and threshold.
 * Its address is the counterfactual address the Safe will be deployed to. The accounts
 * already in the wallet are used to give it the next default label.
 */
export function getNewSafeAccount(
  owners: Hex[],
  threshold: number,
  prevAccounts: Account[]
): Account {
  const safeCreation = getNewSafeCreation(owners, threshold)
  const addr = getAddress(getSafeProxyAddress(safeCreation, SAFE_V1_4_1.proxyCreationCode))
  const associatedKeys = owners.map((owner) => getAddress(owner))

  return {
    addr,
    associatedKeys,
    initialPrivileges: associatedKeys.map((owner) => [owner, '0x01']),
    creation: null,
    safeCreation,
    preferences: getDefaultAccountPreferences(addr, prevAccounts)
  }
}

const safeProxyFactoryInterface = new Interface([
  'function createProxyWithNonce(address _singleton, bytes initializer, uint256 saltNonce)',
  // v1.5.0+: calls createProxyWithNonce internally, so it uses the same salt and derives the
  // same address, which makes its deployment data reusable on other chains
  'function createProxyWithNonceL2(address _singleton, bytes initializer, uint256 saltNonce)'
])
/**
 * Factory functions whose deployment data can be replayed on other chains. Chain specific and
 * callback deployments are intentionally excluded as they don't derive the same address elsewhere.
 */
const crossChainSafeDeployFunctions = ['createProxyWithNonce', 'createProxyWithNonceL2'] as const
const getSafeProxyFactorySelector = (
  functionName: (typeof crossChainSafeDeployFunctions)[number]
): string => safeProxyFactoryInterface.getFunction(functionName)!.selector.slice(2)
const proxyCreationTopic = id('ProxyCreation(address,address)')

/** Returns whether all fields required to redeploy a Safe are available. */
export function hasCompleteSafeCreationData(
  creation: Partial<SafeAccountCreation> | null | undefined
): boolean {
  return !!(
    creation?.factoryAddr &&
    creation.factoryAddr !== '0x' &&
    creation.singleton &&
    creation.singleton !== '0x' &&
    creation.setupData &&
    creation.setupData !== '0x' &&
    creation.saltNonce &&
    creation.saltNonce !== '0x'
  )
}

function decodeSafeDeploymentCalls(
  transactionData: string,
  factoryAddr: Hex,
  functionName: (typeof crossChainSafeDeployFunctions)[number]
): SafeAccountCreation[] {
  const safeProxyFactorySelector = getSafeProxyFactorySelector(functionName)
  const normalizedTransactionData = transactionData.toLowerCase()
  const deploymentData = []
  let selectorIndex = normalizedTransactionData.indexOf(safeProxyFactorySelector)

  while (selectorIndex !== -1) {
    try {
      const [singleton, setupData, saltNonce] = safeProxyFactoryInterface.decodeFunctionData(
        functionName,
        `0x${transactionData.slice(selectorIndex)}`
      )
      deploymentData.push({
        factoryAddr,
        singleton: getAddress(singleton) as Hex,
        setupData: hexlify(setupData) as Hex,
        saltNonce: toBeHex(saltNonce, 32) as Hex
      })
    } catch {
      // The selector can occur in unrelated calldata. Continue looking for a valid deployment call.
    }

    selectorIndex = normalizedTransactionData.indexOf(
      safeProxyFactorySelector,
      selectorIndex + safeProxyFactorySelector.length
    )
  }

  return deploymentData
}

function decodeSafeDeploymentData(
  transactionData: string,
  factoryAddr: Hex
): SafeAccountCreation[] {
  return crossChainSafeDeployFunctions.flatMap((functionName) =>
    decodeSafeDeploymentCalls(transactionData, factoryAddr, functionName)
  )
}

/**
 * Finds the Safe factory that deployed safeAddr. Uses transaction.to when the factory was called
 * directly; otherwise locates the ProxyCreation event emitted for safeAddr in the deploy receipt,
 * which works regardless of how the factory call was wrapped (4337, MultiSend, relayers, etc.)
 */
async function findFactoryAddr(
  transaction: TransactionResponse,
  safeAddr: string,
  provider: RPCProvider
): Promise<Hex | null> {
  // lucky guess: if the call is to the factory, just take it directly
  if (
    transaction.to &&
    crossChainSafeDeployFunctions.some((functionName) =>
      transaction.data.toLowerCase().startsWith(`0x${getSafeProxyFactorySelector(functionName)}`)
    )
  ) {
    return getAddress(transaction.to) as Hex
  }

  // take the receipt, find the deploy log and take the factory from there
  const receipt = await provider.getTransactionReceipt(transaction.hash).catch((e: Error) => e)
  if (receipt instanceof Error) {
    console.error('failed to fetch the Safe deploy receipt', receipt)
    return null
  }
  if (!receipt) return null

  const paddedSafeAddr = zeroPadValue(safeAddr, 32).toLowerCase()
  const proxyCreationLog = receipt.logs.find(
    (log) =>
      log.topics[0] === proxyCreationTopic &&
      // v1.4.1+ indexes proxy (topics[1]); v1.3.0 has it as the first word of data
      (log.topics[1]?.toLowerCase() === paddedSafeAddr ||
        log.data.toLowerCase().startsWith(paddedSafeAddr))
  )

  return proxyCreationLog ? (getAddress(proxyCreationLog.address) as Hex) : null
}

/**
 * Returns the Safe creation data available from the Safe Transaction Service, recovering missing
 * fields from the validated deployment transaction when possible.
 */
export async function findDeployData(
  safeAddr: string,
  chainId: bigint,
  provider: RPCProvider,
  apiKitFactory: SafeDeploymentApiKitFactory = getApiKit
): Promise<SafeAccountCreation | Error> {
  const creationInfo = await withTimeout(
    () => apiKitFactory(chainId).getSafeCreationInfo(safeAddr),
    {
      timeoutMs: SAFE_API_TIMEOUT_MS,
      message: `Safe API: get Safe creation info timed out after ${SAFE_API_TIMEOUT_MS}ms`
    }
  ).catch((e: Error) => e)

  // on timeout or problems with the Safe API, return an error
  // the caller should not proceed in this case
  if (creationInfo instanceof Error) return creationInfo

  const safeCreation = {
    factoryAddr: (creationInfo.factoryAddress || '0x') as Hex,
    singleton: (creationInfo.singleton || '0x') as Hex,
    setupData: (creationInfo.setupData || '0x') as Hex,
    saltNonce:
      creationInfo.saltNonce !== null && creationInfo.saltNonce !== undefined
        ? (toBeHex(BigInt(creationInfo.saltNonce), 32) as Hex)
        : '0x'
  }

  if (hasCompleteSafeCreationData(safeCreation)) return safeCreation

  // if there's no transactionHash, we cannot find additional data,
  // but we pass back the found safeCreation until now
  if (!creationInfo.transactionHash) return safeCreation

  const transaction = await provider
    .getTransaction(creationInfo.transactionHash)
    .catch((e: Error) => e)

  // if the provider step fails, we cannot add additional data,
  // but we still pass back the found safeCreation until now
  if (transaction instanceof Error || !transaction?.data) return safeCreation

  // if factoryAddr is missing for whatever reason, try to locate it
  // from the transaction itself
  let factoryAddr = safeCreation.factoryAddr
  if (factoryAddr === '0x') {
    factoryAddr = (await findFactoryAddr(transaction, safeAddr, provider)) ?? '0x'
  }

  // if we cannot locate the factoryAddr, we return the data and move on
  if (factoryAddr === '0x') return safeCreation

  factoryAddr = getAddress(factoryAddr) as Hex
  const deploymentData = decodeSafeDeploymentData(transaction.data, factoryAddr)

  for (const candidate of deploymentData) {
    const calculatedAddress = await getCalculatedSafeAddressFromCreation(candidate, provider)
    if (calculatedAddress?.toLowerCase() !== safeAddr.toLowerCase()) continue

    return candidate
  }

  return safeCreation
}

const safeThresholdInterface = new Interface(['function getThreshold() view returns (uint256)'])

/**
 * Checks on chain whether the contract at `safeAddr` is a Safe account by calling `getThreshold()`,
 * which every Safe version has. Other shared wallets, like the older Gnosis MultiSigWallet, don't
 * have it, so the call reverts or returns no data.
 * Throws when the network request itself fails, so callers can tell "not a Safe" apart from
 * "couldn't check".
 */
export async function isSafeContract(safeAddr: string, provider: RPCProvider): Promise<boolean> {
  const safe = new Contract(safeAddr, safeThresholdInterface, provider)
  try {
    await safe.getFunction('getThreshold').staticCall()
    return true
  } catch (error) {
    if (isError(error, 'CALL_EXCEPTION') || isError(error, 'BAD_DATA')) return false
    throw error
  }
}

/**
 * The fallback handler a Safe is set up with, or null when it has none. Also null when the setup
 * data isn't a `setup` call this code can read (e.g. of a Safe older than v1.1.1), as there is
 * nothing to check then.
 */
function getSetupFallbackHandler(setupData: Hex): Hex | null {
  let decodedSetup
  try {
    decodedSetup = safeSetupInterface.decodeFunctionData('setup', setupData)
  } catch (error) {
    console.warn('the Safe setup data has no readable fallback handler', error)
    return null
  }

  const fallbackHandler = getAddress(decodedSetup.fallbackHandler)
  return fallbackHandler === ZeroAddress ? null : (fallbackHandler as Hex)
}

/**
 * Builds a Safe deployment call only when the stored creation data derives the imported address
 * and the configured singleton and fallback handler are deployed on the target network.
 */
export async function getSafeDeploymentCall(
  account: Account,
  provider: RPCProvider
): Promise<Call | null> {
  if (!account.safeCreation) return null

  try {
    const calculatedAddress = await getCalculatedSafeAddressFromCreation(
      account.safeCreation,
      provider
    )
    if (!calculatedAddress || calculatedAddress.toLowerCase() !== account.addr.toLowerCase()) {
      return null
    }

    const fallbackHandler = getSetupFallbackHandler(account.safeCreation.setupData)
    const [singletonCode, fallbackHandlerCode] = await Promise.all([
      provider.getCode(account.safeCreation.singleton),
      fallbackHandler ? provider.getCode(fallbackHandler) : null
    ])
    if (singletonCode === '0x') return null
    // Without its fallback handler the Safe would still be deployed, but it couldn't confirm
    // the messages its owners sign (EIP-1271) on this network, so it isn't activated here either
    if (fallbackHandlerCode === '0x') return null

    return {
      to: account.safeCreation.factoryAddr,
      value: 0n,
      data: safeProxyFactoryInterface.encodeFunctionData('createProxyWithNonce', [
        account.safeCreation.singleton,
        account.safeCreation.setupData,
        account.safeCreation.saltNonce
      ]) as Hex
    }
  } catch (error) {
    console.error(`failed to build Safe deployment call for ${account.addr}`, error)
    return null
  }
}

/**
 * The setup() method is the same for v1.3, 1.4.1, 1.5. We decode it
 * to fetch the initial owners of the Safe so that we could put them
 * in the account associatedKeys
 */
export function decodeSetupData(setupData: Hex): Hex[] {
  const setupMethodAbi = [
    'function setup(address[] calldata _owners,uint256 _threshold,address to,bytes calldata data,address fallbackHandler,address paymentToken,uint256 payment,address payable paymentReceiver)'
  ]
  const setupMethodInterface = new Interface(setupMethodAbi)
  let decoded = null
  try {
    decoded = setupMethodInterface.decodeFunctionData('setup', setupData)
  } catch (e) {
    console.error('failed to decode the Safe setup data', e)
    return []
  }

  return Object.keys(decoded[0]).map((key) => decoded[0][key])
}

/**
 * The keys to save with an imported Safe: the owners it was created with, read from its setup
 * data, as activating it on another network creates it with them. The owners it has now, which
 * can differ, are read from each network it's active on. The owners it has now stand in when
 * the setup data can't be read
 */
export function getImportedSafeAssociatedKeys(setupData: Hex, currentOwners: string[]): Hex[] {
  // The Safe API may not have the setup data, which isn't an error to decode
  const hasSetupData = !!setupData && setupData !== '0x'
  const creationOwners = hasSetupData ? decodeSetupData(setupData) : []
  const owners = creationOwners.length ? creationOwners : currentOwners

  return owners.map((owner) => getAddress(owner) as Hex)
}

/**
 * In Safe, the signatures need to be in order, starting with
 * the smallest ecrecover(sig) owner, ascending. Here, we
 * sort the owners in that way
 */
export function sortByAddress<T extends { addr: string }>(sortableKeys: T[]): T[] {
  return sortableKeys.sort((a, b) => {
    const aBig = BigInt(a.addr.toLowerCase())
    const bBig = BigInt(b.addr.toLowerCase())
    return aBig < bBig ? -1 : aBig > bBig ? 1 : 0
  })
}

export function getSafeTxnHash(typedData: TypedMessageUserRequest['meta']['params']) {
  return `0x${TypedDataUtils.eip712Hash(
    adaptTypedMessageForMetaMaskSigUtil({ ...typedData }),
    SignTypedDataVersion.V4
  ).toString('hex')}`
}

export async function propose(
  txn: SafeTx,
  chainId: bigint,
  safeAddress: Hex,
  owner: Hex,
  ownerSig: Hex,
  safeTxHash: string
) {
  const apiKit = getApiKit(chainId)
  const proposeTransactionProps: ProposeTransactionProps = {
    safeAddress: getAddress(safeAddress),
    safeTxHash: safeTxHash,
    safeTransactionData: {
      ...txn,
      to: getAddress(txn.to),
      baseGas: BigInt(txn.baseGas).toString(),
      gasPrice: BigInt(txn.gasPrice).toString(),
      safeTxGas: BigInt(txn.safeTxGas).toString(),
      value: BigInt(txn.value).toString(),
      nonce: parseInt(txn.nonce)
    },
    senderAddress: owner,
    senderSignature: ownerSig
  }

  return apiKit.proposeTransaction(proposeTransactionProps)
}

export async function confirm(chainId: bigint, ownerSig: Hex, safeTxHash: string) {
  const apiKit = getApiKit(chainId)
  return apiKit.confirmTransaction(safeTxHash, ownerSig)
}

export async function addMessage(
  chainId: bigint,
  safeAddress: Hex,
  message: string | EIP712TypedData,
  signature: string,
  origin?: string
) {
  const apiKit = getApiKit(chainId)
  // `origin` is a free-form field the Safe Transaction Service persists and returns
  // on the message. api-kit doesn't type it, but it forwards the options as the POST
  // body verbatim, so we widen the payload to carry it through.
  const options: AddMessageOptions & { origin?: string } = {
    message: normalizeSafeGlobalMessage(message),
    signature
  }
  if (origin) options.origin = origin
  return apiKit.addMessage(safeAddress, options)
}

export function normalizeSafeGlobalMessage(message: string | EIP712TypedData) {
  if (typeof message === 'string') return message
  const chainId = (message.domain as { chainId?: unknown }).chainId
  if (typeof chainId !== 'bigint') return message

  return {
    ...message,
    domain: {
      ...message.domain,
      chainId: chainId.toString()
    }
  } as unknown as EIP712TypedData
}

export async function getMessage({
  chainId,
  threshold,
  messageHash
}: {
  chainId: bigint
  threshold: number
  messageHash: Hex
}): Promise<ExtendedSafeMessage | null> {
  const apiKit = getApiKit(chainId)
  const msg = await withSafeApiTimeout(() => apiKit.getMessage(messageHash), 'get message').catch(
    (e) => {
      console.log('safe message not found', e)
      return null
    }
  )
  if (!msg) return null
  return {
    ...msg,
    isConfirmed: msg.confirmations.length >= threshold
  }
}

export async function addMessageSignature(chainId: bigint, hash: string, signature: string) {
  const apiKit = getApiKit(chainId)
  return apiKit.addMessageSignature(hash, signature)
}

/**
 * Fetches the Safe txns that are not executed yet, starting from `currentNonce` - the nonce
 * of the Safe on-chain, as everything below it can no longer execute.
 * api-kit's `getPendingTransactions` is not used on purpose: it fetches the Safe info first
 * to read the nonce from the Safe API (on every call where `currentNonce` is falsy, so 0
 * included), which costs an extra request per chain on every fetch.
 */
export async function getPendingTransactions(
  chainId: bigint,
  safeAddress: Hex,
  currentNonce: bigint
): Promise<SafeMultisigTransactionListResponse & { chainId: bigint; type: string }> {
  const apiKit = getApiKit(chainId)
  // The double underscore is the filter syntax of the Safe Transaction Service, not a typo
  const response = await withSafeApiTimeout(
    () =>
      apiKit.getMultisigTransactions(safeAddress, {
        executed: false,
        nonce__gte: currentNonce.toString(),
        ordering: 'nonce'
      }),
    'get pending transactions'
  )
  return { ...response, chainId, type: 'txn' }
}

/**
 * Due to the nature of signatures, we cannot ask for confirmed
 * signatures as the moment the threshold for the account changes,
 * the validity of the signatures change as well.
 * Removing an owner would do the same.
 * So we fetch the newest 15 and filter them on a higher level
 */
export async function getLatestMessages(
  chainId: bigint,
  safeAddress: Hex
): Promise<SafeMessageListResponse & { chainId: bigint; type: string }> {
  const apiKit = getApiKit(chainId)
  const response = await withSafeApiTimeout(
    () =>
      apiKit.getMessages(safeAddress, {
        ordering: '-created',
        limit: 15
      }),
    'get messages'
  )
  const currentTime = new Date().getTime()
  const oneWeek = 7 * 24 * 60 * 60 * 1000
  // filter messages older than one week
  const finalRes = response.results.filter(
    (m) => new Date(m.created).getTime() + oneWeek > currentTime
  )
  return { ...response, results: finalRes, chainId, type: 'message' }
}

/**
 * A chain to fetch the pending Safe txns and messages on. `threshold` is how many owner
 * signatures confirm a message, and `nonce` is the nonce of the Safe on-chain.
 */
export type SafePendingFetchNetwork = { chainId: bigint; threshold: number; nonce: bigint }

export async function fetchAllPending(
  networks: SafePendingFetchNetwork[],
  safeAddr: Hex
): Promise<SafeResults | null> {
  const results: SafeResults = {}
  for (let i = 0; i < networks.length; i++) {
    const network = networks[i]!
    const responses = await Promise.all([
      getPendingTransactions(network.chainId, safeAddr, network.nonce),
      getLatestMessages(network.chainId, safeAddr)
    ])
    responses.forEach((r) => {
      if (!results[r.chainId.toString()]) results[r.chainId.toString()] = { txns: [], messages: [] }

      if (r.type === 'txn')
        results[r.chainId.toString()]!.txns = r.results as SafeMultisigTransactionResponse[]
      else
        results[r.chainId.toString()]!.messages = r.results.map((r) => {
          return { ...r, isConfirmed: (r.confirmations?.length || 0) >= network.threshold }
        }) as ExtendedSafeMessage[]
    })
  }

  return results
}

export function toCallsUserRequest(
  safeAddr: Hex,
  response: SafeResults
): {
  type: 'calls'
  params: {
    userRequestParams: {
      calls: CallsUserRequest['signAccountOp']['accountOp']['calls']
      meta: CallsUserRequest['meta'] & {
        safeTxnProps: { txnId: Hex; signature: Hex; nonce: bigint }
        safeTx: SafeMultisigTransactionResponse
      }
    }
    executionType: 'queue'
  }
}[] {
  const userRequests: {
    type: 'calls'
    params: {
      userRequestParams: {
        calls: CallsUserRequest['signAccountOp']['accountOp']['calls']
        meta: CallsUserRequest['meta'] & {
          safeTxnProps: { txnId: Hex; signature: Hex; nonce: bigint }
          safeTx: SafeMultisigTransactionResponse
        }
      }
      executionType: 'queue'
    }
  }[] = []

  Object.keys(response).forEach((chainId: string) => {
    const txns = response[chainId]!.txns
    txns.forEach((txn) => {
      // A batch is shown as its calls only if they are exactly what gets signed,
      // otherwise the txn is shown as it will be sent.
      // Another signer or app proposed this transaction, so its calldata can be in any case.
      // Hex is case-insensitive onchain, so lower-casing it changes neither the bytes nor the
      // safeTxHash, and the humanizer and the decoder see the form they match against
      const calls: CallsUserRequest['signAccountOp']['accountOp']['calls'] = getSafeTxCalls(
        txn
      ).map((call) => ({ ...call, data: call.data.toLowerCase() }))

      const signature = txn.confirmations
        ? sortSigs(
            txn.confirmations.map((c) => c.signature as Hex),
            txn.safeTxHash,
            txn.confirmations
          )
        : null
      if (!signature) return
      userRequests.push({
        type: 'calls',
        params: {
          userRequestParams: {
            calls,
            meta: {
              accountAddr: safeAddr,
              chainId: BigInt(chainId),
              safeTxnProps: {
                txnId: txn.safeTxHash as Hex,
                signature,
                nonce: BigInt(txn.nonce)
              },
              safeTx: txn
            }
          },
          executionType: 'queue'
        }
      })
    })
  })

  return userRequests
}

export function toSigMessageUserRequests(response: SafeResults): {
  type: 'safeSignMessageRequest'
  params: {
    chainId: bigint
    signed: string[]
    message: Hex | EIP712TypedData
    messageHash: Hex
    signature: Hex
    created: number
    signatures: Hex[]
    dappName?: string
    dappUrl?: string
  }
  isConfirmed: boolean
}[] {
  const userRequests: {
    type: 'safeSignMessageRequest'
    params: {
      chainId: bigint
      signed: string[]
      message: Hex | EIP712TypedData
      messageHash: Hex
      signature: Hex
      created: number
      signatures: Hex[]
      dappName?: string
      dappUrl?: string
    }
    isConfirmed: boolean
  }[] = []

  Object.keys(response).forEach((chainId: string) => {
    const messages = response[chainId]!.messages
    messages.forEach((message) => {
      const signature = message.confirmations
        ? (concat(message.confirmations.map((c) => c.signature)) as Hex)
        : null
      if (!signature) return

      const { name: dappName, url: dappUrl } = parseSafeMessageOrigin(message.origin)

      userRequests.push({
        type: 'safeSignMessageRequest',
        params: {
          chainId: BigInt(chainId),
          signed: message.confirmations.map((confirm) => confirm.owner),
          message: toSafeMessageToSign(message.message),
          messageHash: message.messageHash as Hex,
          signature: sortSigs(
            message.confirmations.map((c) => c.signature) as Hex[],
            message.messageHash,
            message.confirmations
          ),
          created: new Date(message.created).getTime(),
          signatures: message.confirmations.map((c) => c.signature) as Hex[],
          dappName,
          dappUrl
        },
        isConfirmed: !!message.isConfirmed
      })
    })
  })

  return userRequests
}

function getOwnerFromSafeTx(
  sig: string,
  confirmations?: { owner: string; signature: string }[]
): string | undefined {
  return confirmations?.find((c) => c.signature === sig)?.owner
}

/** The `v` of an approved hash signature, see getSafeApprovedHashSignature */
const SAFE_APPROVED_HASH_SIGNATURE_V = 1

/**
 * The signature of an owner that approved the Safe transaction hash onchain, with
 * `approveHash`, instead of signing it: {owner as r}{empty s}{v = 1}.
 * The Safe accepts it if `approvedHashes(owner, safeTxHash)` is set when it executes
 */
export function getSafeApprovedHashSignature(owner: string): Hex {
  return concat([
    zeroPadValue(getAddress(owner), 32),
    zeroPadValue('0x', 32),
    toBeHex(SAFE_APPROVED_HASH_SIGNATURE_V, 1)
  ]) as Hex
}

const isSafeApprovedHashSignature = (sig: string): boolean =>
  getBytes(sig)[64] === SAFE_APPROVED_HASH_SIGNATURE_V

const safeInterface = new Interface(SafeAbi)

/** The call that approves a Safe transaction hash onchain on behalf of the caller (an owner) */
export function getSafeApproveHashCall(safeAddr: string, safeTxHash: string): Call {
  return {
    to: getAddress(safeAddr),
    value: 0n,
    data: safeInterface.encodeFunctionData('approveHash', [safeTxHash]) as Hex
  }
}

/** Whether the owner has approved the Safe transaction hash onchain, see getSafeApproveHashCall */
export async function isSafeHashApproved(
  safeAddr: string,
  owner: string,
  safeTxHash: string,
  provider: RPCProvider
): Promise<boolean> {
  const safe = new Contract(safeAddr, SafeAbi, provider) as any
  const approved: bigint = await safe.approvedHashes(owner, safeTxHash)
  return approved !== 0n
}

/** An owner's signature of a Safe transaction or message, from the Safe Transaction Service */
type SafeConfirmation = { owner: string; signature: string }

/** The `v` of a contract (EIP-1271) owner signature */
const SAFE_CONTRACT_SIGNATURE_V = 0

/** The `v` values of an ECDSA signature of the EIP-712 Safe transaction hash */
const SAFE_EIP712_SIGNATURE_V_VALUES = [27, 28]

/**
 * The Safe adds 4 to the `v` of an `eth_sign` signature (one of the Safe transaction hash
 * as a message), to tell it apart from an EIP-712 one
 */
const SAFE_ETH_SIGN_V_OFFSET = 4

const SAFE_SIGNATURE_LENGTH = 65

/** The owner a contract or approved hash signature is for, which it carries in `r` */
const getOwnerInSignature = (sig: string) => getAddress(dataSlice(sig, 12, 32))

/**
 * The parts of a contract (EIP-1271) owner signature from the Safe Transaction Service: the owner
 * it's for, in `r`, and the signature the owner contract checks, which the offset in `s` points
 * to, after the first 65 bytes (its length, then its bytes). Null if it isn't a contract
 * signature with that part, or the part doesn't fit in it
 */
function parseSafeContractSignature(sig: string): { owner: string; contractSignature: Hex } | null {
  const bytes = getBytes(sig)
  if (bytes.length <= SAFE_SIGNATURE_LENGTH) return null
  if (bytes[SAFE_SIGNATURE_LENGTH - 1] !== SAFE_CONTRACT_SIGNATURE_V) return null

  const offset = toBigInt(bytes.slice(32, 64))
  if (offset < BigInt(SAFE_SIGNATURE_LENGTH) || offset + 32n > BigInt(bytes.length)) return null

  const start = Number(offset) + 32
  const end = BigInt(start) + toBigInt(bytes.slice(start - 32, start))
  if (end > BigInt(bytes.length)) return null

  return {
    owner: getOwnerInSignature(sig),
    contractSignature: hexlify(bytes.slice(start, Number(end))) as Hex
  }
}

/**
 * Joins the owners' signatures, already sorted by owner, into the one signature the Safe checks.
 * Each signature takes 65 bytes in order. A contract signature with more than its 65 bytes (see
 * parseSafeContractSignature) has the rest added after all of them, and its offset in `s` set to
 * where that rest starts. Without such a contract signature, or with anything that is neither
 * one nor a 65-byte signature, the signatures are put one after the other as they are, as before
 * contract signatures were joined
 */
function joinSafeSignatures(sortedSigs: string[]): Hex {
  const contractSigs = sortedSigs.map(parseSafeContractSignature)
  const hasContractSig = contractSigs.some((contractSig) => !!contractSig)
  const canBeJoined = sortedSigs.every(
    (sig, i) => !!contractSigs[i] || getBytes(sig).length === SAFE_SIGNATURE_LENGTH
  )
  if (!hasContractSig || !canBeJoined) return concat(sortedSigs) as Hex

  const staticPartsLength = sortedSigs.length * SAFE_SIGNATURE_LENGTH
  const staticParts: string[] = []
  const dynamicParts: string[] = []
  let dynamicPartsLength = 0

  sortedSigs.forEach((sig, i) => {
    const contractSig = contractSigs[i]
    if (!contractSig) {
      staticParts.push(sig)
      return
    }

    staticParts.push(
      concat([
        zeroPadValue(contractSig.owner, 32),
        toBeHex(staticPartsLength + dynamicPartsLength, 32),
        toBeHex(SAFE_CONTRACT_SIGNATURE_V, 1)
      ])
    )
    const dynamicPart = concat([
      toBeHex(getBytes(contractSig.contractSignature).length, 32),
      contractSig.contractSignature
    ])
    dynamicParts.push(dynamicPart)
    dynamicPartsLength += getBytes(dynamicPart).length
  })

  return concat([...staticParts, ...dynamicParts]) as Hex
}

/** The checks a confirmation from the Safe Transaction Service has to pass, besides its signature */
export type SafeConfirmationChecks = {
  /**
   * The Safe's owners (read onchain). A confirmation of anyone else doesn't count. When they
   * aren't known, the confirmations are checked only against their signatures
   */
  owners?: string[]
  /**
   * Whether a contract (EIP-1271) signature with more than its 65 bytes counts. Only messages
   * accept them: Safe transactions read signatures 65 bytes at a time (see getSigs)
   */
  acceptContractSignatures?: boolean
}

/** The signer of an ECDSA signature of the Safe transaction hash, made with EIP-712 or `eth_sign` */
function recoverEcdsaSigner(sig: string, safeTxHash: string, v: number): string | null {
  if (SAFE_EIP712_SIGNATURE_V_VALUES.includes(v)) return recoverAddress(safeTxHash, sig)

  const ethSignV = v - SAFE_ETH_SIGN_V_OFFSET
  if (!SAFE_EIP712_SIGNATURE_V_VALUES.includes(ethSignV)) return null

  return recoverAddress(
    hashMessage(getBytes(safeTxHash)),
    concat([dataSlice(sig, 0, 64), toBeHex(ethSignV, 1)])
  )
}

/**
 * Whether the owner a confirmation from the Safe Transaction Service is attributed to really
 * confirmed the Safe transaction. The app reads who signed from the confirmations (see
 * recoverOwner), so each one is checked against its signature first:
 * - it counts only if it's of one of the Safe's owners, when they're known
 * - an approved hash signature counts only if the owner approved the hash onchain
 * - an ECDSA signature counts only if it's signed by the owner
 * - a contract signature counts if it's for the owner, the Safe checks it onchain (EIP-1271).
 *   It counts only with the signature the owner contract checks after its 65 bytes, only where
 *   those are accepted, and only if the owner is a contract. A contract signature of just 65
 *   bytes is left out, as the Safe never accepts one: it has nothing for the owner contract
 *   to check
 * Any other signature that isn't a single Safe signature is left out, as Safe transactions read
 * signatures 65 bytes at a time (see getSigs)
 */
async function isSafeConfirmationVerified(
  safeAddr: string,
  safeTxHash: string,
  { owner, signature }: SafeConfirmation,
  provider: RPCProvider | undefined,
  { owners, acceptContractSignatures }: SafeConfirmationChecks
): Promise<boolean> {
  if (owners && !owners.some((safeOwner) => isSameAddr(safeOwner, owner))) return false

  const bytes = getBytes(signature)
  if (bytes.length !== SAFE_SIGNATURE_LENGTH) {
    if (!acceptContractSignatures || !provider) return false

    const contractSignature = parseSafeContractSignature(signature)
    if (!contractSignature || !isSameAddr(contractSignature.owner, owner)) return false

    // The Safe checks a contract signature with the owner contract, which an address without
    // code can't be. A stuck RPC must not hold up the fetch of the Safe's txns and messages
    const code = await withTimeout(() => provider.getCode(owner), {
      timeoutMs: SAFE_API_TIMEOUT_MS,
      message: `Safe: reading the code of a contract owner timed out after ${SAFE_API_TIMEOUT_MS}ms`
    })
    return code !== '0x'
  }

  const v = bytes[SAFE_SIGNATURE_LENGTH - 1]!

  if (v === SAFE_APPROVED_HASH_SIGNATURE_V) {
    if (!provider || !isSameAddr(getOwnerInSignature(signature), owner)) return false

    // A stuck RPC must not hold up the fetch of the Safe's txns and messages
    return withTimeout(() => isSafeHashApproved(safeAddr, owner, safeTxHash, provider), {
      timeoutMs: SAFE_API_TIMEOUT_MS,
      message: `Safe: checking an approved hash timed out after ${SAFE_API_TIMEOUT_MS}ms`
    })
  }

  // A 65-byte contract signature (`v` = 0) isn't an ECDSA one, so no signer is recovered from it
  const signer = recoverEcdsaSigner(signature, safeTxHash, v)
  return !!signer && isSameAddr(signer, owner)
}

/**
 * The confirmations of a Safe transaction or message from the Safe Transaction Service whose
 * owners really confirmed it (see isSafeConfirmationVerified). A confirmation that can't be
 * checked, e.g. because the RPC fails or doesn't answer in time (see SAFE_API_TIMEOUT_MS), is
 * left out, and gets checked again with the next fetch. Each owner counts once: only the first
 * verified confirmation of an owner is kept, as the Safe accepts one signature per owner
 *
 * @param safeTxHash the Safe transaction hash, or the Safe message hash of a message
 * @param checks the Safe's owners, and whether contract signatures count (see SafeConfirmationChecks)
 */
export async function getVerifiedSafeConfirmations<T extends SafeConfirmation>(
  safeAddr: string,
  safeTxHash: string,
  confirmations: T[],
  provider?: RPCProvider,
  checks: SafeConfirmationChecks = {}
): Promise<T[]> {
  const verifications = await Promise.all(
    confirmations.map((confirmation) =>
      isSafeConfirmationVerified(safeAddr, safeTxHash, confirmation, provider, checks).catch(
        (error: unknown) => {
          console.error('Safe: failed to verify an owner confirmation, leaving it out', error)
          return false
        }
      )
    )
  )

  const verifiedOwners = new Set<string>()
  return confirmations.filter(({ owner }, i) => {
    if (!verifications[i]) return false

    const normalizedOwner = owner.toLowerCase()
    if (verifiedOwners.has(normalizedOwner)) return false

    verifiedOwners.add(normalizedOwner)
    return true
  })
}

/**
 * Whether the Safe transaction hash (`safeTxHash`) from the Safe Transaction Service is the hash
 * of the Safe transaction it came with, calculated the way the owners sign it. The owners'
 * signatures are checked against this hash, so it must belong to the details that get signed
 *
 * @param safeVersion the version of the Safe on the chain, as it changes the hash
 */
export function isSafeTxHashValid(
  txn: SafeMultisigTransactionResponse,
  safeAddr: Hex,
  chainId: bigint,
  safeVersion: string | null | undefined
): boolean {
  try {
    const typedData = getSafeTxTypedData(chainId, safeAddr, safeVersion, toSafeTx(txn))

    return getSafeTxnHash(typedData).toLowerCase() === txn.safeTxHash.toLowerCase()
  } catch (error) {
    // The details of the transaction are malformed (e.g. a value that isn't a number)
    console.error('Safe: failed to calculate the hash of a Safe transaction', error)
    return false
  }
}

/**
 * A Safe message from the Safe Transaction Service as its owners sign it: a plain text message
 * as its UTF-8 bytes (hex), or the EIP-712 typed data as it is
 */
export function toSafeMessageToSign(message: SafeMessage['message']): Hex | EIP712TypedData {
  return typeof message === 'string' ? (hexlify(toUtf8Bytes(message)) as Hex) : message
}

/**
 * Whether the Safe message hash (`messageHash`) from the Safe Transaction Service is the hash
 * of the message it came with, calculated the way the owners sign it (see
 * getSafeMessageTypedData). The owners' signatures are checked against this hash, so it must
 * belong to the message that is shown and signed
 */
export function isSafeMessageHashValid(
  { message, messageHash }: Pick<SafeMessage, 'message' | 'messageHash'>,
  safeAddr: Hex,
  chainId: bigint
): boolean {
  try {
    const typedData = getSafeMessageTypedData(
      toSafeMessageToSign(message) as Hex | TypedMessageUserRequest['meta']['params'],
      chainId,
      safeAddr
    )

    return getEIP712Hash(typedData).toLowerCase() === messageHash.toLowerCase()
  } catch (error) {
    // The message is malformed (e.g. typed data without types)
    console.error('Safe: failed to calculate the hash of a Safe message', error)
    return false
  }
}

function recoverOwner(
  sig: string,
  hash: string,
  confirmations?: { owner: string; signature: string }[]
) {
  // approved hash signatures carry the owner in `r`. Ones from the Safe Transaction Service
  // are taken only if the owner approved the hash onchain (see getVerifiedSafeConfirmations)
  if (isSafeApprovedHashSignature(sig)) return getOwnerInSignature(sig)

  // contract (EIP-1271) signatures carry the owner in `r` too, the same way the Safe reads them.
  // The Safe checks them with the owner contract onchain
  if (getBytes(sig)[SAFE_SIGNATURE_LENGTH - 1] === SAFE_CONTRACT_SIGNATURE_V)
    return getOwnerInSignature(sig)

  // a transaction from Safe Global may have signatures that are not
  // ecdsa; therefore, we cannot extract the owner from them by using
  // a plain recoverAddress. We rely on the Safe Global information,
  // which is checked against the signatures when fetched (see getVerifiedSafeConfirmations)
  const safeOwner = getOwnerFromSafeTx(sig, confirmations)
  if (safeOwner) return safeOwner

  // an ambire sig is always ecdsa. Other owners may sign through the Safe app with `eth_sign`
  // (v + 4), and the confirmations passed may not have their signature yet, so it's recovered
  // the way the Safe does. Any other v is left to recoverAddress, which rejects it
  const signer = recoverEcdsaSigner(sig, hash, getBytes(sig)[SAFE_SIGNATURE_LENGTH - 1]!)
  return signer ?? recoverAddress(hash, sig)
}

// the signature is 130 x number_of_sigs + 2 (0x) symbols long
// so we cut the hex (0x) from the beginning
// then take each sig (substring(0, 130)) and recover the address
// finally, we update everything
export function getAlreadySignedOwners(
  signature: string,
  hash: string,
  safeTx?: SafeMultisigTransactionResponse
): string[] {
  const signatures = signature.substring(2)
  const signed = []
  for (let i = 0; i < signatures.length; i += 130) {
    const sig = `0x${signatures.substring(i, i + 130)}`
    signed.push(recoverOwner(sig, hash, safeTx?.confirmations))
  }
  return signed
}

export function getImportedSignersThatHaveNotSigned(
  signed: string[],
  importedOwners: string[]
): string[] {
  return importedOwners.filter((o) => !signed.includes(o))
}

/**
 * Whether the imported owners of a Safe can reach its threshold with hot (keystore held) keys
 * alone. Hardware wallets and cards confirm on the device, so they do not count towards it.
 */
export function canHotOwnersMeetSafeThreshold(
  importedOwners: Pick<Key, 'type'>[],
  threshold: number
): boolean {
  return importedOwners.filter(({ type }) => type === 'internal').length >= threshold
}

export function getSigs(signature?: string | null): Hex[] {
  if (!signature) return []
  const signed: Hex[] = []
  const signatures = signature.substring(2)
  for (let i = 0; i < signatures.length; i += 130) {
    signed.push(`0x${signatures.substring(i, i + 130)}` as Hex)
  }
  return signed
}

export function sortSigs(
  signatures: Hex[],
  hash: string,
  confirmations?: { owner: string; signature: string }[]
): Hex {
  const signed: { sig: string; addr: string }[] = []

  for (let i = 0; i < signatures.length; i++) {
    const sig = signatures[i]!
    signed.push({ sig, addr: recoverOwner(sig, hash, confirmations) })
  }

  const sorted = sortByAddress(signed)
  return joinSafeSignatures(sorted.map((s) => s.sig))
}

/**
 * A Safe transaction from the Safe Transaction Service: executed, with its onchain
 * `transactionHash`, or still waiting for the owners, with their `confirmations`
 */
export type SafeFetchedTransaction = {
  chainId: bigint
  safeTxnHash: Hex
  nonce: string
  transactionHash?: Hex
  confirmations?: SafeMultisigConfirmationResponse[]
}

/**
 * Fetch the Safe transactions of an account on each of the passed chains.
 * `minNonce` is the smallest nonce we are still waiting on for that chain -
 * transactions below it can no longer execute, so the API does not have to
 * return them.
 */
export async function fetchExecutedTransactions(
  safeAddr: Hex,
  chains: { chainId: bigint; minNonce: number }[]
): Promise<SafeFetchedTransaction[]> {
  const results: SafeFetchedTransaction[] = []
  const pages = paginate(chains, 3)

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i]!
    // we're allowed a max of 5 req to the API per second so we
    // have to be careful - making 3 at a time from here
    const responses = await Promise.all(
      page.map(async ({ chainId, minNonce }) => {
        const apiKit = getApiKit(chainId)
        // @TODO this method can be used to get safe tx history
        // @TODO make rate limit tracking for the whole library
        // Cut the response size down: the account may have a long history, but
        // everything below minNonce can no longer execute, so it cannot resolve a
        // request we are waiting on. The double underscore is the filter syntax of
        // the Safe Transaction Service, not a typo
        const res = await withSafeApiTimeout(
          () =>
            apiKit.getMultisigTransactions(safeAddr, {
              ordering: 'nonce',
              nonce__gte: minNonce
            }),
          'get transactions'
        ).catch((error: unknown) => {
          console.log(`failed to call getMultisigTransactions on ${chainId}`, error)
          return null
        })
        return res && { chainId, txns: res.results }
      })
    )
    responses
      .filter((response) => response !== null)
      .forEach(({ chainId, txns }) => {
        txns.forEach((tx) => {
          if (tx.transactionHash) {
            results.push({
              chainId,
              safeTxnHash: tx.safeTxHash as Hex,
              transactionHash: tx.transactionHash as Hex,
              nonce: tx.nonce
            })
          } else {
            results.push({
              chainId,
              safeTxnHash: tx.safeTxHash as Hex,
              nonce: tx.nonce,
              confirmations: tx.confirmations
            })
          }
        })
      })
    // no need to throttle after the last page, nothing follows it
    if (i + 1 < pages.length) await wait(1100)
  }

  return results
}

export async function getNonce(safeAddr: string, provider: RPCProvider): Promise<bigint> {
  const safeInterface = new Contract(safeAddr, SafeAbi, provider) as any
  return safeInterface.nonce()
}
