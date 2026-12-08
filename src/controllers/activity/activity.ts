import { toBeHex, TransactionReceipt, ZeroAddress } from 'ethers'

import { AddressPoisoningMatch, DomainTypoMatch } from '@/interfaces/transfer'
import {
  getAddressPoisoningMatchCounts,
  pickBetterPoisoningMatch,
  ScoredAddressPoisoningMatch
} from '@/libs/transfer/address-poisoning'
import {
  AddressBookDomains,
  getDomainTypoMatch,
  getKnownDomains
} from '@/libs/transfer/domain-typo'
import { AccountOpsPersistence } from '@/services/storage/accountOpsPersistence'
import { MAX_OPS_PER_GROUP, STARTUP_RECENT_OPS_LIMIT } from '@/services/storage/activityIdb'
import { AmbireIdbDatabase } from '@/services/storage/idbDatabase'

import { ACCOUNT_OP_PENDING_TIMEOUT_MINS } from '../../consts/activity'
import { Account, AccountId, IAccountsController } from '../../interfaces/account'
import {
  IActivityController,
  InternalAccountsOps,
  StoredAccountOpKey
} from '../../interfaces/activity'
import { Banner } from '../../interfaces/banner'
import { IEventEmitterRegistryController } from '../../interfaces/eventEmitter'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { Fetch } from '../../interfaces/fetch'
import { INetworksController, Network } from '../../interfaces/network'
import { IPortfolioController } from '../../interfaces/portfolio'
import { IProvidersController, RPCProvider } from '../../interfaces/provider'
import { ISafeController } from '../../interfaces/safe'
import { ISelectedAccountController } from '../../interfaces/selectedAccount'
import { IStorageController } from '../../interfaces/storage'
import { getAccountOpNonce } from '../../libs/accountOp/accountOp'
import {
  getAccountOpBalanceChanges,
  getBalanceChangeTokenAddresses
} from '../../libs/accountOp/balanceChanges'
import { isReplaceableBroadcast } from '../../libs/accountOp/replacement'
import {
  AccountOpIdentifiedBy,
  BalanceChange,
  fetchFrontRanTxnId,
  fetchTxnId,
  getAccountOpRecipients,
  getMultipleBroadcastUnconfirmedCallOrLast,
  hasBundlerNonceAsSafeNonce,
  hasTimePassedSinceBroadcast,
  isIdentifiedByMultipleTxn,
  isIdentifiedByRelayer,
  isIdentifiedByUserOpHash,
  NftBalanceChange,
  PortfoliosToUpdate,
  SubmittedAccountOp,
  SubmittedAccountOpLike,
  updateOpStatus
} from '../../libs/accountOp/submittedAccountOp'
import { AccountOpStatus, Call } from '../../libs/accountOp/types'
import { recordFeePayerOfOp } from '../../libs/activity/feePayersHistory'
import { collapseReplacedAccountOps } from '../../libs/activity/replacements'
import { recordRecipient } from '../../libs/activity/sentToHistory'
import { getTransferLogNfts, getTransferLogTokens } from '../../libs/logsParser/parseLogs'
import { filterStaticBlacklistedAddrs } from '../../libs/portfolio/blacklist'
import { ScamFilter } from '../../libs/scamFilter'
import { parseLogs } from '../../libs/userOperation/userOperation'
import { getDebugTraceTransaction } from '../../utils/debugTransaction'
import { getAddressCaught } from '../../utils/getAddressCaught'
import { getPage, Pagination, PaginationResult } from '../../utils/paginate'
import isSameAddr from '../../utils/isSameAddr'
import {
  getNextNonce,
  getNonceKeys,
  getPendingNonceReservations,
  NonceKey,
  PendingNonceReservation,
  ReservedNonce
} from '../../utils/nonce'
import wait from '../../utils/wait'
import EventEmitter from '../eventEmitter/eventEmitter'
import { FeePayersHistory, InternalSignedMessages, SentToHistory, SignedMessage } from './types'

import type { BalanceChangesReceipt } from '../../libs/accountOp/balanceChanges'

// TODO: Move all of these types and helpers to separate files!
export type { Pagination }

type AccountsOps = PaginationResult<SubmittedAccountOpLike>

type AddExternalAccountOpParams = {
  accountAddr: string
  chainId: bigint
  txnId: string
  receipt: TransactionReceipt
  callId?: Call['id']
  shouldLearnTokens?: boolean
}

type AccountOpBalanceChangesBackfillReference = Pick<
  SubmittedAccountOp,
  'identifiedBy' | 'accountAddr' | 'chainId'
>

type MessagesToBeSigned = PaginationResult<SignedMessage>

export interface Filters {
  account: string
  chainId?: bigint
  identifiedBy?: AccountOpIdentifiedBy
}

export interface ExternalAccountOps {
  [account: string]: { [network: string]: SubmittedAccountOpLike[] }
}

// Same number as MAX_OPS_PER_GROUP today, but not the same policy — kept separate.
const MAX_SIGNED_MESSAGES_PER_ACCOUNT = 1000

/** Drop the oldest item once over cap and return it, so callers can mirror the eviction. */
const trim = <T>(items: T[], maxSize: number): T | undefined => {
  if (items.length <= maxSize) return undefined

  return items.pop()
}

const getPreviousBlockNumber = (blockNumber: number) => (blockNumber > 0 ? blockNumber - 1 : 0)

const normalizeTxnId = (txnId?: string | null) => txnId?.toLowerCase()

/**
 * How many times a page may load more account ops to make up for the ones merged with their
 * speed ups. One is almost always enough; the cap only guards against a history made of
 * almost nothing but replaced transactions
 */
const MAX_EXTRA_LOADS_FOR_REPLACED_OPS = 5

/**
 * Take all txnIds from the account op
 * - normal case: accountOp.txnId
 * - MultipleTxns case: each call.txnId
 */
const getInternalAccountOpTxnIds = (accountOp: SubmittedAccountOp) => {
  return [accountOp.txnId, ...accountOp.calls.map((call) => call.txnId)].filter(
    (txnId): txnId is string => !!txnId
  )
}

/** Matches an internal op's own txnId or any of its per-call ones, case-insensitively. */
const internalAccountOpHasTxnId = (accountOp: SubmittedAccountOp, txnId: string) => {
  const normalizedTxnId = normalizeTxnId(txnId)

  return getInternalAccountOpTxnIds(accountOp).some(
    (internalTxnId) => normalizeTxnId(internalTxnId) === normalizedTxnId
  )
}

const externalAccountOpHasTxnId = (accountOp: SubmittedAccountOpLike, txnId: string) =>
  normalizeTxnId(accountOp.txnId) === normalizeTxnId(txnId)

const isAccountOpFinalized = (accountOp: SubmittedAccountOp) =>
  accountOp.status !== AccountOpStatus.BroadcastedButNotConfirmed &&
  accountOp.status !== AccountOpStatus.Pending

/**
 * Fix address checksum problems as sometimes addresses are left out
 * only because they are not saved properly checksummed
 */
/**
 * The key an account is actually stored under. Addresses are not written canonically, so a
 * plain index can miss an entry that differs only in casing.
 */
const getAccountOpsAccountKey = (
  accountKeyed: { [account: string]: unknown },
  accountAddr: string
) => Object.keys(accountKeyed).find((key) => key.toLowerCase() === accountAddr.toLowerCase())

const getAccountOpsForAccountAndChain = <T>(
  accountOps: { [account: string]: { [network: string]: T[] } },
  accountAddr: string,
  chainIdString: string
) => {
  const accountKey = getAccountOpsAccountKey(accountOps, accountAddr)
  return accountKey ? accountOps[accountKey]?.[chainIdString] || [] : []
}

const getBalanceChangeWindowFromReceipts = (
  accountOp: SubmittedAccountOp,
  receipts: TransactionReceipt[]
) => {
  const firstReceipt = receipts[0]
  const lastReceipt = receipts[receipts.length - 1]

  if (!firstReceipt || !lastReceipt) return null

  return {
    receiptBlockNumber: lastReceipt.blockNumber,
    prevBlockNumber: isIdentifiedByMultipleTxn(accountOp.identifiedBy)
      ? getPreviousBlockNumber(firstReceipt.blockNumber)
      : undefined
  }
}

const getBalanceChangeTokenAddrsFromReceipts = async (
  accountOp: SubmittedAccountOp,
  receipts: TransactionReceipt[]
) => {
  const foundTokens = filterStaticBlacklistedAddrs(
    (
      await Promise.all(
        receipts.map((receipt) => getTransferLogTokens(receipt.logs, accountOp.accountAddr))
      )
    ).flat(),
    accountOp.chainId
  )

  return getBalanceChangeTokenAddresses(foundTokens, accountOp.chainId)
}

const getNftBalanceChangesFromReceipts = async (
  accountOp: AccountOpBalanceChangesBackfillReference,
  receipts: TransactionReceipt[] | BalanceChangesReceipt[]
): Promise<NftBalanceChange[]> => {
  const changes = await getTransferLogNfts(
    receipts.flatMap((receipt) => receipt.logs),
    accountOp.accountAddr
  )

  return changes.map((change) => ({ ...change, chainId: accountOp.chainId }))
}

/**
 * Groups the NFTs that entered the account by collection address, in the format expected by
 * `addErc721sToBeLearned`. NFTs that left the account are skipped as learned NFTs are never
 * removed from the hints and would otherwise be queried on every portfolio update.
 */
const getNftsToLearn = (nftBalanceChanges: NftBalanceChange[]): [string, bigint[]][] => {
  const tokenIdsByAddress = new Map<string, bigint[]>()

  nftBalanceChanges.forEach(({ address, tokenId, balanceChange }) => {
    if (balanceChange <= 0n) return

    const tokenIds = tokenIdsByAddress.get(address) || []
    if (!tokenIds.includes(tokenId)) tokenIds.push(tokenId)
    tokenIdsByAddress.set(address, tokenIds)
  })

  return Array.from(tokenIdsByAddress.entries())
}

const getAccountOpReceipts = async (
  accountOp: SubmittedAccountOp,
  provider: {
    getTransactionReceipt: (txnId: string) => Promise<TransactionReceipt | null>
  }
) => {
  const txIds = isIdentifiedByMultipleTxn(accountOp.identifiedBy)
    ? accountOp.calls.map((call) => call.txnId).filter((txnId) => !!txnId)
    : accountOp.txnId
      ? [accountOp.txnId]
      : []

  if (!txIds.length) return []

  const receipts = await Promise.all(txIds.map((txnId) => provider.getTransactionReceipt(txnId)))

  return receipts.filter((receipt): receipt is TransactionReceipt => !!receipt)
}

const getBalanceChangesTaskId = (accountOp: AccountOpBalanceChangesBackfillReference) =>
  `${accountOp.accountAddr}:${accountOp.chainId.toString()}:${accountOp.identifiedBy.identifier}`

/**
 * Activity Controller
 * Manages signed AccountsOps and Messages in controller memory and browser storage.
 *
 * Raw, unfiltered data is stored in private properties `ActivityController.#accountsOps` and
 * `ActivityController.#signedMessages`.
 *
 * Public methods and properties are exposed for retrieving data with filtering and pagination.
 *
 * To apply filters or pagination, call `filterAccountsOps()` or `filterSignedMessages()` with the
 * required parameters. Filtered items are stored in `ActivityController.accountsOps` and
 * `ActivityController.signedMessages` by session ID.
 *
 * Sessions ensure that each page manages its own filters and pagination independently. For example,
 * filters in "Settings -> Transactions History" and "Dashboard -> Activity Tab" are isolated per session.
 *
 * After adding or removing an AccountOp or SignedMessage, call `syncFilteredAccountsOps()` or
 * `syncSignedMessages()` to synchronize filtered data with the source data.
 *
 * The frontend is responsible for clearing filtered items for a session when a component unmounts
 * by calling `resetAccountsOpsFilters()` or `resetSignedMessagesFilters()`. If not cleared, all
 * sessions will be automatically removed when the browser is closed or the controller terminates.
 *
 * 💡 For performance, items per account and network are capped (see MAX_OPS_PER_GROUP).
 * Older items are trimmed, keeping the most recent ones.
 */
export class ActivityController extends EventEmitter implements IActivityController {
  #storage: IStorageController

  #fetch: Fetch

  #persistence: AccountOpsPersistence

  #initialLoadPromise?: Promise<void>

  #accounts: IAccountsController

  #selectedAccount: ISelectedAccountController

  #accountsOps: InternalAccountsOps = {}

  #externalAccountOps: ExternalAccountOps = {}

  #sentToHistory: SentToHistory = { domains: {}, recipients: {} }

  #feePayersHistory: FeePayersHistory = {}

  accountsOps: {
    [sessionId: string]: {
      result: AccountsOps
      filters: Filters
      pagination: Pagination
    }
  } = {}

  #signedMessages: InternalSignedMessages = {}

  signedMessages: {
    [sessionId: string]: {
      result: MessagesToBeSigned
      filters: Filters
      pagination: Pagination
    }
  } = {}

  #providers: IProvidersController

  #networks: INetworksController

  #portfolio: IPortfolioController

  #safe: ISafeController

  #featureFlags: IFeatureFlagsController

  #onContractsDeployed: (network: Network) => Promise<void>

  #callRelayer: Function

  #bannersByAccount: Map<string, Banner[]> = new Map()

  #updateAccountsOpsStatusesPromises: {
    [accountAddr: string]:
      | Promise<{
          shouldEmitUpdate: boolean
          // Which networks require a portfolio update?
          chainsToUpdate: Network['chainId'][]
          portfoliosToUpdate: PortfoliosToUpdate
          updatedAccountsOps: SubmittedAccountOp[]
          newestOpTimestamp: number
          shouldFetchSafeTxns: boolean
        }>
      | undefined
  } = {}

  #backfillAccountOpBalanceChangesPromises: {
    [key: string]: Promise<void> | undefined
  } = {}

  #backfillAccountOpNftBalanceChangesPromises: {
    [key: string]: Promise<SubmittedAccountOp | null> | undefined
  } = {}

  /**
   * Task ids of NFT balance changes backfills that failed during this session.
   * They are skipped until the next session so a failing RPC isn't hit on every sync.
   */
  #failedNftBalanceChangesBackfills = new Set<string>()

  #addExternalAccountOpQueue: Promise<void> = Promise.resolve()

  constructor(
    storage: IStorageController,
    fetch: Fetch,
    callRelayer: Function,
    accounts: IAccountsController,
    selectedAccount: ISelectedAccountController,
    providers: IProvidersController,
    networks: INetworksController,
    portfolio: IPortfolioController,
    safe: ISafeController,
    featureFlags: IFeatureFlagsController,
    onContractsDeployed: (network: Network) => Promise<void>,
    eventEmitterRegistry?: IEventEmitterRegistryController,
    idb?: AmbireIdbDatabase
  ) {
    super(eventEmitterRegistry)
    this.#storage = storage
    this.#fetch = fetch

    // undefined on mobile, which selects the key-value backend.
    this.#persistence = new AccountOpsPersistence({
      storage,
      idb,
      getCache: () => this.#accountsOps,
      onError: ({ message, error }) => this.emitError({ level: 'silent', message, error })
    })

    this.#callRelayer = callRelayer
    this.#accounts = accounts
    this.#selectedAccount = selectedAccount
    this.#providers = providers
    this.#networks = networks
    this.#portfolio = portfolio
    this.#safe = safe
    this.#featureFlags = featureFlags
    this.#onContractsDeployed = onContractsDeployed
    this.#initialLoadPromise = this.#load().finally(() => {
      this.#initialLoadPromise = undefined
    })
  }

  async #load(): Promise<void> {
    await this.#accounts.initialLoadPromise
    await this.#selectedAccount.initialLoadPromise

    // Owns migration, fallback and the bounded read. Never rejects.
    //
    // The selected account gets the full window, every other account a shorter one rather
    // than none: #accountsOps has SYNCHRONOUS readers that ask about other accounts —
    // swapAndBridge, wallet_getCallsStatus, and the same-EOA-nonce check in status polling —
    // so an empty window left them reading an empty history. onSelectedAccountChange tops the
    // account up to the full window when the user switches.
    const [accountsOps, externalAccountOps, signedMessages, sentToHistory, feePayersHistory] =
      await Promise.all([
        this.#persistence.init(this.#selectedAccount.account?.addr),
        this.#storage.get('externalAccountOps', {}),
        this.#storage.get('signedMessages', {}),
        this.#storage.get('sentToHistory', { domains: {}, recipients: {} }),
        this.#storage.get('feePayersHistory', {})
      ])

    this.#accountsOps = accountsOps
    this.#externalAccountOps = externalAccountOps
    this.#signedMessages = signedMessages
    this.#sentToHistory = sentToHistory
    this.#feePayersHistory = feePayersHistory

    this.emitUpdate()

    // After the update on purpose — nothing here is rendered.
    await this.#persistence.finalizeInit(accountsOps)
    await this.#deleteSafeOpsWithBundlerNonce()
    await this.#backfillFeePayersHistory()
  }

  /**
   * Deletes, once, the finalized Safe ops that were sent through a bundler and stored with the
   * bundler's nonce instead of the Safe nonce, before `getSubmittedAccountOpNonce` existed. That
   * nonce is far above any real Safe nonce, so `RequestsController` read every new Safe nonce as
   * used and hid the account's pending Safe transactions. Pending ops are left alone, as a status
   * update would write them back. Runs here rather than as a storage migration because those
   * cannot read IDB, where the history lives on the extension.
   *
   * The flag is set only after a successful read and delete, so a failed pass is retried on the
   * next start. Never rejects: it runs inside #load, and a throw there would break the
   * controller for the whole session.
   */
  async #deleteSafeOpsWithBundlerNonce() {
    try {
      if (await this.#storage.get('safeOpsWithBundlerNonceDeleted', false)) return

      const opsToDelete: StoredAccountOpKey[] = []
      const hasReadEveryOp = await this.#persistence.forEachStoredOp((accountAddr, op) => {
        if (op.status === AccountOpStatus.BroadcastedButNotConfirmed) return
        if (op.status === AccountOpStatus.Pending) return
        // A Safe deploy has no Safe nonce, so it is still stored with the bundler's. It doesn't
        // hide anything, as RequestsController skips deploys when it checks the used nonces
        if (op.meta?.isSafeDeploy) return
        if (!hasBundlerNonceAsSafeNonce(op)) return

        // Other smart accounts store the bundler nonce on purpose
        const account = this.#accounts.accounts.find((acc) => isSameAddr(acc.addr, accountAddr))
        if (!account?.safeCreation) return

        opsToDelete.push({ accountAddr, chainId: op.chainId, id: op.id })
      })
      if (!hasReadEveryOp) return

      if (opsToDelete.length) {
        const hasDeleted = await this.#persistence.deleteOps(opsToDelete)
        await this.syncFilteredAccountsOps()
        this.emitUpdate()
        if (!hasDeleted) return
      }

      await this.#storage.set('safeOpsWithBundlerNonceDeleted', true)
    } catch (error: any) {
      this.emitError({
        level: 'silent',
        message: 'Some old Safe transactions could not be removed from your history.',
        error
      })
    }
  }

  /**
   * Seeds feePayersHistory from every stored op, once.
   *
   * getFeePayers answers from that index plus the ops in memory. The index is only written on
   * broadcast, and the ops in memory are just the recent window per chain on IDB, so without this
   * a payer used before the index existed reads as "not linked yet" and the user is warned for
   * nothing. Runs here rather than as a storage migration because those cannot read IDB, where
   * the history lives on the extension.
   *
   * The flag is set only after a successful read, so a failed one is retried on the next start.
   * Never rejects: it runs inside #load, and a throw there would break the controller for the
   * whole session over an index that only makes a warning more precise.
   */
  async #backfillFeePayersHistory() {
    try {
      if (await this.#storage.get('feePayersHistoryBackfilled', false)) return

      let hasChanged = false
      const hasReadEveryOp = await this.#persistence.forEachStoredOp((accountAddr, op) => {
        if (recordFeePayerOfOp(this.#feePayersHistory, accountAddr, op)) hasChanged = true
      })
      if (!hasReadEveryOp) return

      if (hasChanged) await this.#storage.set('feePayersHistory', this.#feePayersHistory)
      await this.#storage.set('feePayersHistoryBackfilled', true)
    } catch (error: any) {
      this.emitError({
        level: 'silent',
        message: 'The accounts that paid fees for your earlier transactions could not be saved.',
        error
      })
    }
  }

  /** Total ops ever. Not the in-memory lengths — those are only the startup window. */
  getTotalOpsCountForAccount(accountAddr: string): number {
    return this.#persistence.getTotalOpsCount(accountAddr)
  }

  /**
   * Checks if there are any account operations that were sent to a specific address.
   * Returns history metadata plus an optional poisoning match for first-time recipients.
   */
  async hasAccountOpsSentTo(
    toAddress: string, // the address to check for received transactions
    accountId: AccountId // the account ID to filter operations from
  ): Promise<{
    found: boolean
    lastTransactionDate: Date | null
    addressPoisoningMatch: AddressPoisoningMatch | null
  }> {
    await this.#initialLoadPromise
    // Both are required. Answering without an account would have to fall back to every
    // account, reporting another one's recipients as this user's own history.
    if (!toAddress || !accountId)
      return { found: false, lastTransactionDate: null, addressPoisoningMatch: null }

    const checksummedToAddress = getAddressCaught(toAddress)

    // Deliberately not a scan of #accountsOps: recipients outlive MAX_OPS_PER_GROUP eviction,
    // so the map is the more complete source. See README.md, "The recipient index".
    const recipientsKey = getAccountOpsAccountKey(this.#sentToHistory.recipients, accountId)
    const recipients = recipientsKey ? this.#sentToHistory.recipients[recipientsKey] : undefined

    const sentAt = checksummedToAddress ? recipients?.[checksummedToAddress] : undefined
    const lastTimestamp = sentAt || null
    const found = lastTimestamp !== null

    let bestPoisoningMatch: ScoredAddressPoisoningMatch | null = null

    // Only asked about first-time recipients, so skip it once we know the address was used.
    if (!found && recipients) {
      for (const [recipient, recipientSentAt] of Object.entries(recipients)) {
        const matchCounts = getAddressPoisoningMatchCounts(toAddress, recipient)
        if (!matchCounts) continue

        bestPoisoningMatch = pickBetterPoisoningMatch(bestPoisoningMatch, {
          matchedAddress: recipient,
          matchedPrefixCharsCount: matchCounts.matchedPrefixCharsCount,
          matchedSuffixCharsCount: matchCounts.matchedSuffixCharsCount,
          differingCharsCount: matchCounts.differingCharsCount,
          lastInteractedAt: recipientSentAt
        })
      }
    }

    let addressPoisoningMatch: AddressPoisoningMatch | null = null
    if (!found && bestPoisoningMatch) {
      const currentBestPoisoningMatch = bestPoisoningMatch as ScoredAddressPoisoningMatch
      addressPoisoningMatch = {
        matchedAddress: currentBestPoisoningMatch.matchedAddress,
        matchedPrefixCharsCount: currentBestPoisoningMatch.matchedPrefixCharsCount,
        matchedSuffixCharsCount: currentBestPoisoningMatch.matchedSuffixCharsCount,
        differingCharsCount: currentBestPoisoningMatch.differingCharsCount
      }
    }

    return {
      found,
      lastTransactionDate: lastTimestamp ? new Date(lastTimestamp) : null,
      addressPoisoningMatch
    }
  }

  /**
   * Loads enough account ops to fill the rows up to `rowsNeeded`. A transaction and its speed
   * ups are merged into one row (see collapseReplacedAccountOps), so every merged op needs one
   * more op loaded. Otherwise the page would be short, and the next one, which starts where a
   * full page would end, would skip the rows in between
   */
  async #loadRowsForPage(accountKey: string, rowsNeeded: number, chainIds: string[]) {
    let limit = rowsNeeded
    for (let extraLoads = 0; extraLoads <= MAX_EXTRA_LOADS_FOR_REPLACED_OPS; extraLoads++) {
      await this.#persistence.ensureRecentLoaded(accountKey, limit, chainIds)

      const loadedOps = chainIds.flatMap(
        (chainId) => this.#accountsOps[accountKey]?.[chainId] ?? []
      )
      const mergedOpsCount = loadedOps.length - collapseReplacedAccountOps(loadedOps).length
      const nextLimit = rowsNeeded + mergedOpsCount
      // Nothing was merged, or nothing more is stored, so the loaded ops fill the rows
      if (nextLimit <= limit) return
      limit = nextLimit
    }
  }

  async filterAccountsOps(
    sessionId: string,
    filters: Filters,
    pagination: Pagination = { fromPage: 0, itemsPerPage: 10 }
  ) {
    await this.#initialLoadPromise
    this.#externalAccountOps = await this.#storage.get(
      'externalAccountOps',
      this.#externalAccountOps
    )

    const enabledNetworkChainIds = this.#networks.networks.map(({ chainId }) => String(chainId))

    // Both maps are keyed by the address exactly as it was written, which is not always the
    // casing the caller filters by. Resolving once keeps the internal key usable for the
    // backend too, since IDB rows carry that same casing.
    const internalKey = getAccountOpsAccountKey(this.#accountsOps, filters.account)
    const accountKey = internalKey ?? filters.account
    const externalKey = getAccountOpsAccountKey(this.#externalAccountOps, filters.account)

    let internalAccountOpsByChain = this.#accountsOps[accountKey] || {}
    const externalAccountOpsByChain = (externalKey && this.#externalAccountOps[externalKey]) || {}

    // The chains this call renders; a filter naming a disabled network is ignored, as below.
    const chainIdsToRender =
      filters.chainId && enabledNetworkChainIds.includes(String(filters.chainId))
        ? [String(filters.chainId)]
        : enabledNetworkChainIds

    // Enough for this page, per chain: an account-wide read would spend the budget on disabled
    // networks and render a short page. Pending and external ops are already in memory.
    const pageEnd = (pagination.fromPage + 1) * pagination.itemsPerPage
    await this.#loadRowsForPage(accountKey, pageEnd, chainIdsToRender)
    internalAccountOpsByChain = this.#accountsOps[accountKey] || internalAccountOpsByChain

    const internalAccountOpsEntriesOnEnabledNetworks = Object.entries(
      internalAccountOpsByChain
    ).filter(([chainId]) => enabledNetworkChainIds.includes(chainId))
    const internalAccountOps = new Set(
      internalAccountOpsEntriesOnEnabledNetworks.flatMap(([, accountOps]) => accountOps)
    )

    // Internal txnIds, so an external op duplicating one is dropped at the merge point below.
    const internalTxnIds = new Set(
      [...internalAccountOps].flatMap((op) => getInternalAccountOpTxnIds(op).map(normalizeTxnId))
    )
    // Shared with the count below, so what is rendered and what is counted cannot drift apart.
    const isNotDuplicateOfInternal = (extOp: SubmittedAccountOpLike) =>
      !extOp.txnId || !internalTxnIds.has(normalizeTxnId(extOp.txnId))

    const accountOpsEntriesOnEnabledNetworks = enabledNetworkChainIds
      .map(
        (chainId) =>
          [
            chainId,
            [
              ...(internalAccountOpsByChain[chainId] || []),
              ...(externalAccountOpsByChain[chainId] || []).filter(isNotDuplicateOfInternal)
            ]
          ] as const
      )
      .filter(([, accountOps]) => accountOps.length)
    let filteredItems: SubmittedAccountOpLike[]

    if (filters.chainId && enabledNetworkChainIds.includes(String(filters.chainId))) {
      filteredItems = [
        ...(accountOpsEntriesOnEnabledNetworks.find(
          ([chainId]) => chainId === String(filters.chainId)
        )?.[1] || [])
      ]
    } else {
      filteredItems = accountOpsEntriesOnEnabledNetworks.flatMap(([, accountOps]) => accountOps)
    }

    // By default, account ops are grouped by network and sorted in descending order.
    // However, when internal and external ops are mixed, they need a final sort even
    // when a network filter is present.
    filteredItems.sort((a, b) => b.timestamp - a.timestamp)

    // for benzin fetching
    if (filters.identifiedBy) {
      filteredItems = filteredItems.filter(
        (i) => i.identifiedBy && i.identifiedBy.identifier === filters.identifiedBy!.identifier
      )
    }

    // A transaction and its speed ups are shown as one row, the one that got (or will get)
    // onchain. Not for benzin, which looks up one specific transaction
    const visibleItems = filters.identifiedBy
      ? filteredItems
      : collapseReplacedAccountOps(filteredItems)
    const replacedOpsCount = filteredItems.length - visibleItems.length
    filteredItems = visibleItems

    // Scoped to the rendered chains; an identifiedBy filter has no stored count, so items are it.
    const storedTotal = filters.identifiedBy
      ? 0
      : await this.#persistence.countOps(accountKey, chainIdsToRender)
    const externalTotal = filters.identifiedBy
      ? 0
      : chainIdsToRender.reduce(
          (sum, chainId) =>
            sum +
            (externalAccountOpsByChain[chainId] || []).filter(isNotDuplicateOfInternal).length,
          0
        )

    const result = getPage(
      filteredItems,
      pagination.fromPage,
      pagination.itemsPerPage,
      // Floored at what is already loaded, because a failed count returns 0. The stored count
      // includes the replaced ops hidden above, so they are taken out of it
      Math.max(storedTotal + externalTotal - replacedOpsCount, filteredItems.length)
    )

    this.setDashboardBannersSeen(sessionId, filters.account)
    this.accountsOps[sessionId] = { result, filters, pagination }

    this.emitUpdate()

    // find ops with no balance changes recorded and backfill them;
    // no need to console.log anything in the catch statement here
    // as error handling is handled in backfillAccountOpBalanceChangesAndPersist.
    const opsWithNoBalanceChanges = result.items.filter(
      (op): op is SubmittedAccountOp =>
        internalAccountOps.has(op as SubmittedAccountOp) &&
        op.status !== AccountOpStatus.BroadcastedButNotConfirmed &&
        op.balanceChanges === undefined
    )
    if (opsWithNoBalanceChanges.length)
      this.backfillAccountOpBalanceChangesAndPersist(opsWithNoBalanceChanges).catch(() => null)

    // ops recorded before NFT balance changes were introduced already have
    // balanceChanges, so the backfill above skips them. Backfill only their NFTs
    const opsWithNoNftBalanceChanges = result.items.filter(
      (op): op is SubmittedAccountOp =>
        internalAccountOps.has(op as SubmittedAccountOp) &&
        op.balanceChanges !== undefined &&
        op.nftBalanceChanges === undefined &&
        !this.#failedNftBalanceChangesBackfills.has(getBalanceChangesTaskId(op))
    )
    if (opsWithNoNftBalanceChanges.length)
      this.#backfillAccountOpNftBalanceChangesAndPersist(opsWithNoNftBalanceChanges).catch(
        () => null
      )
  }

  setDashboardBannersSeen(
    sessionId: string,
    accountAddr: string,
    params?: {
      accountOpIds?: SubmittedAccountOp['id'][]
      emitUpdate?: boolean
      /**
       * When true, the banners are hidden immediately, instead of awaiting the user
       * to leave the screen
       */
      hideImmediately?: boolean
    }
  ) {
    const { accountOpIds, emitUpdate, hideImmediately } = params || {}
    if (!sessionId.startsWith('dashboard')) return

    const prevBanners = this.#bannersByAccount.get(accountAddr)
    if (!prevBanners) return

    let updatedBanners = prevBanners.map((b) => {
      if (
        b.category === 'failed-acc-ops' &&
        (!accountOpIds ||
          (b.meta?.accountOpsDataForNextUpdate &&
            b.meta.accountOpsDataForNextUpdate.length === 1 &&
            b.meta.accountOpsDataForNextUpdate.some((opData) => accountOpIds.includes(opData.id))))
      ) {
        return { ...b, meta: { ...b.meta, seen: true } }
      }

      return b
    })

    if (hideImmediately) {
      updatedBanners = updatedBanners.filter((b) => !b.meta?.seen)
    }

    this.#bannersByAccount.set(accountAddr, updatedBanners)

    if (emitUpdate) this.emitUpdate()
  }

  // Reset filtered AccountsOps session.
  // Example: when a FE component is being unmounted, we don't need anymore the filtered accounts ops and we
  // free the memory calling this method.
  resetAccountsOpsFilters(sessionId: string, skipEmit?: boolean) {
    if (!this.accountsOps[sessionId]) return

    if (sessionId.startsWith('dashboard')) {
      if (this.#selectedAccount.account) {
        const { addr } = this.#selectedAccount.account
        const banners = this.#bannersByAccount.get(addr)
        if (banners) {
          const filtered = banners.filter((b) => !(b.category === 'failed-acc-ops' && b.meta?.seen))
          this.#bannersByAccount.set(addr, filtered)
        }
      }
    }

    delete this.accountsOps[sessionId]

    if (!skipEmit) this.emitUpdate()
  }

  // Everytime we add/remove an AccOp, we should run this method in order to keep the filtered and internal accounts ops in sync.
  private async syncFilteredAccountsOps() {
    const promises = Object.keys(this.accountsOps).map(async (sessionId) => {
      await this.filterAccountsOps(
        sessionId,
        this.accountsOps[sessionId]!.filters,
        this.accountsOps[sessionId]!.pagination
      )
    })

    await Promise.all(promises)
  }

  /** Persist changed ops, sync filtered views, and emit an update. */
  private async persistAccountsOps(changedOps: SubmittedAccountOp[]) {
    // Ops belonging to an account that is no longer in memory are dropped: removeAccountData()
    // deletes the account here first, and updateOps() is an upsert — so a status poll that
    // resolves after a removal would otherwise re-create the rows the removal just deleted.
    // The pre-IDB write serialized #accountsOps, which gave this for free.
    const opsForLiveAccounts = changedOps.filter(
      (op) => !!getAccountOpsAccountKey(this.#accountsOps, op.accountAddr)
    )

    if (opsForLiveAccounts.length) await this.#persistence.updateOps(opsForLiveAccounts)

    // Every status change passes through here, so this is where a payer gets linked: once the op
    // is confirmed on-chain, not when it is broadcast (see hasOpReachedChain).
    let hasFeePayersHistoryChanged = false
    opsForLiveAccounts.forEach((op) => {
      if (recordFeePayerOfOp(this.#feePayersHistory, op.accountAddr, op))
        hasFeePayersHistoryChanged = true
    })

    await this.syncFilteredAccountsOps()
    this.emitUpdate()

    if (hasFeePayersHistoryChanged)
      await this.#storage.set('feePayersHistory', this.#feePayersHistory)
  }

  /**
   * We could have this case:
   * 1. We have a BroadcastedButNotConfirmed account op with an accountOp.txnId that's not the final, confirmed txnId
   * 2. While we have this pending account op, getLogs() finds the confirmed transactions. Its txnId differs from the BroadcastedButNotConfirmed accountOp, so it gets added successfully, skipping the duplication guard
   * 3. The BroadcastedButNotConfirmed loop completes, changes the accountOp.txnId to the real one, but it's too late as the externalAccountOp has already been added.
   * That's why we're running back and cleaning up already added externalAccountOps with the same txnId
   */
  async #removeExternalAccountOpsMatchingInternalOps(accountOps: SubmittedAccountOp[]) {
    let hasRemovedExternalAccountOps = false

    accountOps.filter(isAccountOpFinalized).forEach((accountOp) => {
      const externalAccountOpsAccountKey = getAccountOpsAccountKey(
        this.#externalAccountOps,
        accountOp.accountAddr
      )
      if (!externalAccountOpsAccountKey) return

      const chainIdString = accountOp.chainId.toString()
      const externalAccountOps =
        this.#externalAccountOps[externalAccountOpsAccountKey]?.[chainIdString]
      if (!externalAccountOps?.length) return

      const internalTxnIds = new Set(
        getInternalAccountOpTxnIds(accountOp).map((txnId) => normalizeTxnId(txnId))
      )
      if (!internalTxnIds.size) return

      const filteredExternalAccountOps = externalAccountOps.filter((externalAccountOp) => {
        const externalTxnId = normalizeTxnId(externalAccountOp.txnId)
        return !externalTxnId || !internalTxnIds.has(externalTxnId)
      })

      if (filteredExternalAccountOps.length === externalAccountOps.length) return

      this.#externalAccountOps[externalAccountOpsAccountKey]![chainIdString] =
        filteredExternalAccountOps
      hasRemovedExternalAccountOps = true
    })

    if (hasRemovedExternalAccountOps)
      await this.#storage.set('externalAccountOps', this.#externalAccountOps)
  }

  async filterSignedMessages(
    sessionId: string,
    filters: Filters,
    pagination: Pagination = { fromPage: 0, itemsPerPage: 10 }
  ) {
    await this.#initialLoadPromise

    const messagesKey = getAccountOpsAccountKey(this.#signedMessages, filters.account)
    const filteredItems = (messagesKey && this.#signedMessages[messagesKey]) || []

    const result = getPage(filteredItems, pagination.fromPage, pagination.itemsPerPage)

    this.signedMessages[sessionId] = {
      result,
      filters,
      pagination
    }

    this.emitUpdate()
  }

  // Reset filtered Messages session.
  // Example: when a FE component is being unmounted, we don't need anymore the filtered messages and we
  // free the memory calling this method.
  resetSignedMessagesFilters(sessionId: string) {
    delete this.signedMessages[sessionId]
    this.emitUpdate()
  }

  // Everytime we add/remove a Message, we should run this method in order to keep the filtered and internal messages in sync.
  private async syncSignedMessages() {
    const promises = Object.keys(this.signedMessages).map(async (sessionId) => {
      await this.filterSignedMessages(
        sessionId,
        this.signedMessages[sessionId]!.filters,
        this.signedMessages[sessionId]!.pagination
      )
    })

    await Promise.all(promises)
  }

  /** Returns the account ops that the account submitted from this device on one network. */
  async getInternalAccountOps(accountAddr: string, chainId: bigint): Promise<SubmittedAccountOp[]> {
    await this.#initialLoadPromise

    return this.#accountsOps[accountAddr]?.[chainId.toString()] || []
  }

  removeNetworkData(chainId: bigint) {
    Object.keys(this.accountsOps).forEach(async (sessionId) => {
      const state = this.accountsOps[sessionId]
      const isFilteredByRemovedNetwork = state?.filters.chainId === chainId

      if (isFilteredByRemovedNetwork) {
        await this.filterAccountsOps(
          sessionId,
          { account: state.filters.account },
          state.pagination
        )
      }
    })
  }

  async addAccountOp(accountOp: SubmittedAccountOp) {
    await this.#initialLoadPromise

    const { accountAddr, chainId } = accountOp

    if (!this.#accountsOps[accountAddr]) this.#accountsOps[accountAddr] = {}
    if (!this.#accountsOps[accountAddr][chainId.toString()])
      this.#accountsOps[accountAddr][chainId.toString()] = []

    const group = this.#accountsOps[accountAddr][chainId.toString()]!

    // newest SubmittedAccountOp goes first in the list
    group.unshift({ ...accountOp })
    // Passed to persistence so the same op is dropped there. On IDB the group usually starts
    // at the startup window, so nothing is evicted here and the backend applies its own cap.
    const evicted = trim(group, MAX_OPS_PER_GROUP)

    getAccountOpRecipients(accountOp).forEach((recipient) =>
      recordRecipient(
        this.#sentToHistory,
        accountAddr,
        recipient.address,
        recipient.domain,
        accountOp.timestamp
      )
    )

    // Usually a no-op: a just-broadcast op is not on-chain yet, so its payer is recorded by
    // persistAccountsOps once a status update confirms it.
    const hasFeePayersHistoryChanged = recordFeePayerOfOp(
      this.#feePayersHistory,
      accountAddr,
      accountOp
    )

    await this.syncFilteredAccountsOps()

    this.emitUpdate()

    // LAST on purpose: key-value rewrites the whole blob, and persisting first lets the sync
    // above expand this group from the backend before the op is written.
    await this.#persistence.addOp(accountAddr, chainId, accountOp, evicted?.id)

    // Key-value, never IDB — persisted here so recipients survive a service worker restart.
    await this.#storage.set('sentToHistory', this.#sentToHistory)

    if (hasFeePayersHistoryChanged)
      await this.#storage.set('feePayersHistory', this.#feePayersHistory)
  }

  /**
   * The other accounts (EOAs) that already paid the fee for a transaction of `accountAddr` on
   * `chainId`, checksummed and ordered from the one that paid last. Paying from one of them
   * links nothing new to the account publicly.
   *
   * Only knows what this wallet broadcast: a payer used from another wallet or device is missing,
   * which errs on the side of warning the user. So is a payer whose op is not confirmed on-chain
   * yet (see hasOpReachedChain). The index is filled when an op is confirmed and backfilled once
   * from the whole stored history (#backfillFeePayersHistory). The ops in memory (the recent
   * ones, see STARTUP_RECENT_OPS_LIMIT) are merged in too, in case that pass could not run yet.
   */
  getFeePayers(accountAddr: string, chainId: bigint): string[] {
    const checksummedAccountAddr = getAddressCaught(accountAddr)
    if (!checksummedAccountAddr) return []

    const chainIdString = chainId.toString()
    const accountKey = getAccountOpsAccountKey(this.#feePayersHistory, accountAddr)
    const indexedPayers = accountKey ? this.#feePayersHistory[accountKey]?.[chainIdString] : {}
    // A copy, so merging the ops in memory doesn't write them into the persisted index
    const mergedHistory: FeePayersHistory = {
      [checksummedAccountAddr]: { [chainIdString]: { ...indexedPayers } }
    }

    // Only ops confirmed on-chain linked their payer (see hasOpReachedChain)
    getAccountOpsForAccountAndChain(this.#accountsOps, accountAddr, chainIdString).forEach((op) =>
      recordFeePayerOfOp(mergedHistory, accountAddr, op)
    )

    const lastPaidAtByPayer = mergedHistory[checksummedAccountAddr]![chainIdString]!
    return Object.keys(lastPaidAtByPayer).sort(
      (a, b) => lastPaidAtByPayer[b]! - lastPaidAtByPayer[a]!
    )
  }

  /** Returns the address a domain last resolved to when the user sent to it, or null if never. */
  getSentToDomainAddress(domain: string): string | null {
    const normalizedDomain = domain.toLowerCase().trim()
    if (!normalizedDomain) return null

    return this.#sentToHistory.domains[normalizedDomain]?.address ?? null
  }

  /**
   * Returns the domain the user has sent to before that `domain` most likely misspells, or null.
   * Address Book names count only when `accountAddr` has sent to their address, see
   * `getKnownDomains`. See `getDomainTypoMatch` for what counts as a typo.
   */
  getSentToDomainTypoMatch(
    domain: string,
    resolvedAddress: string,
    accountAddr: string | undefined,
    addressBookDomains: AddressBookDomains
  ): DomainTypoMatch | null {
    const recipientsKey = accountAddr
      ? getAccountOpsAccountKey(this.#sentToHistory.recipients, accountAddr)
      : undefined
    const recipients = recipientsKey ? this.#sentToHistory.recipients[recipientsKey] : undefined
    const knownDomains = getKnownDomains(
      this.#sentToHistory.domains,
      addressBookDomains,
      recipients
    )

    return getDomainTypoMatch(domain, resolvedAddress, knownDomains)
  }

  async addExternalAccountOp({
    accountAddr,
    chainId,
    txnId,
    receipt,
    callId,
    shouldLearnTokens = false
  }: AddExternalAccountOpParams) {
    const task = this.#addExternalAccountOpQueue
      .catch(() => undefined) // errors handled inside
      .then(() =>
        this.#addExternalAccountOp({
          accountAddr,
          chainId,
          txnId,
          receipt,
          callId,
          shouldLearnTokens
        })
      )

    // errors handled inside
    this.#addExternalAccountOpQueue = task.catch(() => undefined)

    return task
  }

  async #addExternalAccountOp({
    accountAddr,
    chainId,
    txnId,
    receipt,
    callId,
    shouldLearnTokens = false
  }: AddExternalAccountOpParams): Promise<void> {
    await this.#initialLoadPromise

    // a duplication guard
    const chainIdString = chainId.toString()
    // An indexed point lookup over every stored op, so this costs the same whatever the
    // history size. External ops are not in that store, so they are still matched in memory.
    const hasExistingAccountOpWithTxnId = async () => {
      if (await this.#persistence.hasOpWithTxnId(accountAddr, txnId)) return true

      // The stored index cannot see an op whose write is still in flight, nor one whose txnId
      // the relayer filled in but that has not been persisted yet — both are in memory only,
      // and both are exactly what the scanner races against.
      const inMemoryInternalOps = getAccountOpsForAccountAndChain(
        this.#accountsOps,
        accountAddr,
        chainIdString
      )
      if (inMemoryInternalOps.some((accountOp) => internalAccountOpHasTxnId(accountOp, txnId)))
        return true

      const existingExternalAccountOps = getAccountOpsForAccountAndChain(
        this.#externalAccountOps,
        accountAddr,
        chainIdString
      )

      return existingExternalAccountOps.some((accountOp) =>
        externalAccountOpHasTxnId(accountOp, txnId)
      )
    }

    if (await hasExistingAccountOpWithTxnId()) return

    const network = this.#networks.networks.find((n) => n.chainId === chainId)
    const provider = this.#providers.providers[chainIdString]
    if (!network || !provider) {
      this.emitError({
        level: 'silent',
        message: `Network/provider not found for chainId: ${chainId}`,
        error: new Error(`Network/provider not found for chainId: ${chainId}`)
      })
      return
    }

    const [transaction, block] = await Promise.all([
      provider.getTransaction(txnId).catch(() => null),
      provider.getBlock(receipt.blockNumber).catch(() => null)
    ])

    const accountOpStatus = receipt.status === 0 ? AccountOpStatus.Failure : AccountOpStatus.Success
    const call: Call = {
      id: callId || `external-${txnId}`,
      to: transaction?.to || receipt.to || ZeroAddress,
      value: transaction?.value || 0n,
      data: transaction?.data || '0x',
      txnId: txnId as NonNullable<Call['txnId']>,
      status: accountOpStatus,
      blockNumber: receipt.blockNumber,
      blockHash: receipt.blockHash,
      gasUsed: receipt.gasUsed.toString()
    }

    const submittedAccountOpLike: SubmittedAccountOpLike = {
      id: `external-${txnId}`,
      accountAddr,
      chainId,
      calls: [call],
      gasFeePayment: null,
      txnId,
      status: accountOpStatus,
      activitySource: 'external',
      blockNumber: receipt.blockNumber,
      blockHash: receipt.blockHash,
      gasUsed: receipt.gasUsed.toString(),
      timestamp: block?.timestamp ? block.timestamp * 1000 : Date.now(),
      identifiedBy: {
        type: 'Transaction',
        identifier: txnId
      }
    }

    try {
      const [foundTokens, nftBalanceChanges] = await Promise.all([
        getTransferLogTokens(receipt.logs, accountAddr).then((tokens) =>
          filterStaticBlacklistedAddrs(tokens, chainId)
        ),
        getNftBalanceChangesFromReceipts(submittedAccountOpLike, [receipt])
      ])
      submittedAccountOpLike.nftBalanceChanges = nftBalanceChanges
      if (shouldLearnTokens) {
        this.#portfolio.addErc721sToBeLearned(
          getNftsToLearn(nftBalanceChanges),
          accountAddr,
          chainId
        )
        const tokensWithAPrice = await new ScamFilter({
          fetch: this.#fetch,
          network,
          isTokenPricesEnabled: () => this.#featureFlags.isFeatureEnabled('tokenPrices') !== false
        }).filterTokensWithoutAPrice(foundTokens)
        this.#portfolio.addTokensToBeLearned(tokensWithAPrice, chainId)
      }
      const tokenAddrs = getBalanceChangeTokenAddresses(foundTokens)

      submittedAccountOpLike.balanceChanges = await getAccountOpBalanceChanges({
        accountAddr,
        chainId,
        tokenAddrs,
        receiptBlockNumber: receipt.blockNumber,
        getTokenBalancesOnBlock: this.#portfolio.getTokenBalancesOnBlock.bind(this.#portfolio),
        receipts: [receipt as TransactionReceipt],
        debugTraceTransaction: getDebugTraceTransaction(
          network.chainId,
          this.#providers.providers[network.chainId.toString()]
        )
      })
    } catch {
      submittedAccountOpLike.balanceChanges = undefined
    }

    if (await hasExistingAccountOpWithTxnId()) return

    if (!this.#externalAccountOps[accountAddr]) this.#externalAccountOps[accountAddr] = {}
    if (!this.#externalAccountOps[accountAddr]![chainIdString]) {
      this.#externalAccountOps[accountAddr]![chainIdString] = []
    }

    const externalAccountOps = this.#externalAccountOps[accountAddr]![chainIdString]!
    externalAccountOps.unshift(submittedAccountOpLike)
    trim(externalAccountOps, MAX_OPS_PER_GROUP)

    // externalAccountOps: using chrome.storage.local only (not migrated to IDB yet)
    await this.#storage.set('externalAccountOps', this.#externalAccountOps)
    await this.syncFilteredAccountsOps()
    this.emitUpdate()
  }

  async setAccountOpBalanceChanges(
    identifiedBy: AccountOpIdentifiedBy,
    accountAddr: string,
    chainId: bigint,
    balanceChanges: BalanceChange[] | Error,
    nftBalanceChanges: NftBalanceChange[] = []
  ) {
    await this.#initialLoadPromise

    // get the latest instance just in case
    const accountOp = this.findByIdentifiedBy(identifiedBy, accountAddr, chainId)
    if (!accountOp) return

    // if the balanceChanges end up with an error,
    // we allow 3 retries before giving up on them and setting them to an
    // empty array
    if (balanceChanges instanceof Error) {
      accountOp.nftBalanceChanges = nftBalanceChanges
      const balanceChangesFetchRetryCount = accountOp.balanceChangesFetchRetryCount || 0
      accountOp.balanceChangesFetchRetryCount = balanceChangesFetchRetryCount + 1
      if (accountOp.balanceChangesFetchRetryCount >= 3) {
        accountOp.balanceChanges = []
      }
      return
    }

    accountOp.balanceChanges = balanceChanges
    accountOp.nftBalanceChanges = nftBalanceChanges
  }

  /**
   * Use this method for updates from the UI only
   * as we're persisting the state right after the operation
   */
  async backfillAccountOpBalanceChangesAndPersist(accountOps: SubmittedAccountOp[]) {
    await Promise.all(accountOps.map((accOp) => this.backfillAccountOpBalanceChanges(accOp)))
    await this.persistAccountsOps(accountOps)
  }

  /**
   * This method calculate the balanche changes and puts them in memory
   * as a reference to #accountOps only.
   * Use backfillAccountOpBalanceChangesAndPersist if you want to persist them.
   * We have this separation in order to persist to storage only after the
   * end of an operation
   */
  async backfillAccountOpBalanceChanges(accountOp: AccountOpBalanceChangesBackfillReference) {
    await this.#initialLoadPromise

    // take the latest #accountOp, not a stale one from the UI
    const currentAccountOp = this.findByIdentifiedBy(
      accountOp.identifiedBy,
      accountOp.accountAddr,
      accountOp.chainId
    )

    if (!currentAccountOp || typeof currentAccountOp.balanceChanges !== 'undefined') return

    const taskId = getBalanceChangesTaskId(accountOp)

    if (this.#backfillAccountOpBalanceChangesPromises[taskId]) {
      return this.#backfillAccountOpBalanceChangesPromises[taskId]
    }

    this.#backfillAccountOpBalanceChangesPromises[taskId] = this.#prepareAndRunBalanceChangesTask(
      currentAccountOp
    ).finally(() => {
      this.#backfillAccountOpBalanceChangesPromises[taskId] = undefined
    })

    return this.#backfillAccountOpBalanceChangesPromises[taskId]
  }

  async #backfillAccountOpNftBalanceChangesAndPersist(accountOps: SubmittedAccountOp[]) {
    const updatedAccountOps = (
      await Promise.all(accountOps.map((accOp) => this.#backfillAccountOpNftBalanceChanges(accOp)))
    ).filter((accOp): accOp is SubmittedAccountOp => !!accOp)

    // persist only on changes as persisting re-runs the filters, which call this method again
    if (updatedAccountOps.length) await this.persistAccountsOps(updatedAccountOps)
  }

  /**
   * Calculates only the NFT balance changes of an account op that already has
   * its token balance changes. Returns the updated account op, or null if it wasn't updated
   */
  async #backfillAccountOpNftBalanceChanges(
    accountOp: SubmittedAccountOp
  ): Promise<SubmittedAccountOp | null> {
    const taskId = getBalanceChangesTaskId(accountOp)

    if (this.#backfillAccountOpNftBalanceChangesPromises[taskId]) {
      return this.#backfillAccountOpNftBalanceChangesPromises[taskId]
    }

    this.#backfillAccountOpNftBalanceChangesPromises[taskId] =
      this.#runNftBalanceChangesBackfillTask(accountOp, taskId).finally(() => {
        this.#backfillAccountOpNftBalanceChangesPromises[taskId] = undefined
      })

    return this.#backfillAccountOpNftBalanceChangesPromises[taskId]
  }

  async #runNftBalanceChangesBackfillTask(
    accountOp: SubmittedAccountOp,
    taskId: string
  ): Promise<SubmittedAccountOp | null> {
    await this.#initialLoadPromise

    // take the latest #accountOp, not a stale one from the UI
    const currentAccountOp = this.findByIdentifiedBy(
      accountOp.identifiedBy,
      accountOp.accountAddr,
      accountOp.chainId
    )
    if (!currentAccountOp || currentAccountOp.nftBalanceChanges !== undefined) return null

    const hasReceipt =
      currentAccountOp.status === AccountOpStatus.Success ||
      currentAccountOp.status === AccountOpStatus.Failure
    if (!hasReceipt || !currentAccountOp.txnId) {
      currentAccountOp.nftBalanceChanges = []
      return currentAccountOp
    }

    const provider = this.#providers.providers[currentAccountOp.chainId.toString()]
    // temp error, do not set nft balance changes to allow the system to retry
    if (!provider) return null

    try {
      const receipts = await getAccountOpReceipts(currentAccountOp, provider)
      // NFTs from past ops are only displayed and not learned, as the account
      // may no longer own them and learned NFTs are queried on every portfolio update
      currentAccountOp.nftBalanceChanges = await getNftBalanceChangesFromReceipts(
        currentAccountOp,
        receipts
      )

      return currentAccountOp
    } catch (error) {
      this.#failedNftBalanceChangesBackfills.add(taskId)
      this.emitError({
        level: 'silent',
        message: `Failed to backfill NFT balance changes on network with id ${currentAccountOp.chainId} for ${currentAccountOp.txnId}.`,
        error:
          error instanceof Error
            ? error
            : new Error(`activity: failed to backfill NFT balance changes for ${taskId}`)
      })

      return null
    }
  }

  async #prepareAndRunBalanceChangesTask(accountOp: SubmittedAccountOp) {
    const hasReceipt =
      accountOp.status === AccountOpStatus.Success || accountOp.status === AccountOpStatus.Failure
    if (!hasReceipt || !accountOp.txnId) {
      // if the status is a status without a receipt, finish balance changes
      await this.setAccountOpBalanceChanges(
        accountOp.identifiedBy,
        accountOp.accountAddr,
        accountOp.chainId,
        [],
        []
      )

      return
    }

    const network = this.#networks.networks.find((n) => n.chainId === accountOp.chainId)
    const provider = this.#providers.providers[accountOp.chainId.toString()]

    // temp error, do not set balance changes to allow the system to retry
    if (!network || !provider) return

    let nftBalanceChanges: NftBalanceChange[] = []

    try {
      const receipts = await getAccountOpReceipts(accountOp, provider)

      if (!receipts.length) {
        await this.setAccountOpBalanceChanges(
          accountOp.identifiedBy,
          accountOp.accountAddr,
          accountOp.chainId,
          new Error('no receipts found'),
          nftBalanceChanges
        )

        return
      }

      const tokenAddrs = await getBalanceChangeTokenAddrsFromReceipts(accountOp, receipts)
      nftBalanceChanges = await getNftBalanceChangesFromReceipts(accountOp, receipts)
      this.#portfolio.addErc721sToBeLearned(
        getNftsToLearn(nftBalanceChanges),
        accountOp.accountAddr,
        accountOp.chainId
      )
      const balanceChangeWindow = getBalanceChangeWindowFromReceipts(accountOp, receipts)

      if (!balanceChangeWindow) {
        await this.setAccountOpBalanceChanges(
          accountOp.identifiedBy,
          accountOp.accountAddr,
          accountOp.chainId,
          new Error('no receipts found')
        )

        return
      }

      await this.updateAccountOpBalanceChanges(
        accountOp,
        network,
        tokenAddrs,
        balanceChangeWindow.receiptBlockNumber,
        balanceChangeWindow.prevBlockNumber,
        receipts,
        nftBalanceChanges
      )
    } catch (error: any) {
      console.log(error)
      await this.setAccountOpBalanceChanges(
        accountOp.identifiedBy,
        accountOp.accountAddr,
        accountOp.chainId,
        error,
        nftBalanceChanges
      )
    }
  }

  async updateAccountsOpsStatuses(accountAddresses: string[] = []): Promise<
    Record<
      string,
      {
        shouldEmitUpdate: boolean
        chainsToUpdate: Network['chainId'][]
        portfoliosToUpdate: PortfoliosToUpdate
        updatedAccountsOps: SubmittedAccountOp[]
        newestOpTimestamp: number
        shouldFetchSafeTxns: boolean
      }
    >
  > {
    const selectedAddr = this.#selectedAccount.account?.addr
    // ensure ops are always updated for selected account if no addresses are passed
    const uniqueAddresses = Array.from(
      new Set([...accountAddresses, selectedAddr].filter(Boolean))
    ) as string[]
    const results = await Promise.all(
      uniqueAddresses.map(async (addr) => {
        if (this.#updateAccountsOpsStatusesPromises[addr])
          return [addr, await this.#updateAccountsOpsStatusesPromises[addr]] as const

        this.#updateAccountsOpsStatusesPromises[addr] = this.#updateAccountsOpsStatuses(
          addr
        ).finally(() => {
          this.#updateAccountsOpsStatusesPromises[addr] = undefined
        })

        const res = await this.#updateAccountsOpsStatusesPromises[addr]
        return [addr, res] as const
      })
    )

    return Object.fromEntries(results)
  }

  async #executeBalanceChanges(
    balanceChangesTasks: Array<{
      accountOp: SubmittedAccountOp
      network: Network
      tokenAddrs: string[]
      receiptBlockNumber: number
      prevBlockNumber?: number
      receipts?: BalanceChangesReceipt[]
      nftBalanceChanges?: NftBalanceChange[]
    }>
  ) {
    if (balanceChangesTasks.length === 0) return

    await Promise.all(
      balanceChangesTasks.map(
        ({
          accountOp,
          network,
          tokenAddrs,
          receiptBlockNumber,
          prevBlockNumber,
          receipts,
          nftBalanceChanges
        }) =>
          this.updateAccountOpBalanceChanges(
            accountOp,
            network,
            tokenAddrs,
            receiptBlockNumber,
            prevBlockNumber,
            receipts,
            nftBalanceChanges
          )
      )
    )
    await this.persistAccountsOps(balanceChangesTasks.map((t) => t.accountOp))
  }

  /**
   * Whether the chain already counts a nonce the op took, so another txn used it and the op can
   * not be mined anymore. It reads the latest txn count of the EOA that sent the op as a raw txn,
   * and the latest nonce of the account for an op that takes it (an Ambire account sent by
   * the Relayer or an EOA, or a Safe). Only the nonces the op took are checked, which are the
   * ones in `getNonceKeys`. False when a read fails, so the next status update tries again.
   */
  async #isOpNonceUsedOnChain(
    accountOp: SubmittedAccountOp,
    provider: RPCProvider
  ): Promise<boolean> {
    const account = this.#accounts.accounts.find((acc) =>
      isSameAddr(acc.addr, accountOp.accountAddr)
    )
    if (!account) return false

    const nonceKeys = getNonceKeys({ accountOp, account })
    const senderKey = nonceKeys.find(({ kind }) => kind === 'sender')
    const accountNonce = getAccountOpNonce(accountOp)

    try {
      const isSenderNonceUsed = async () => {
        if (!senderKey || accountOp.eoaNonce === null || typeof accountOp.eoaNonce === 'undefined')
          return false

        // A batch sent one txn at a time takes one nonce per txn, in the order of its calls
        const txnIndex = isIdentifiedByMultipleTxn(accountOp.identifiedBy)
          ? getMultipleBroadcastUnconfirmedCallOrLast(accountOp).callIndex
          : 0
        const senderTxnCount = await provider.getTransactionCount(senderKey.addr, 'latest')
        return BigInt(senderTxnCount) > accountOp.eoaNonce + BigInt(txnIndex)
      }
      const isAccountNonceUsed = async () => {
        if (!nonceKeys.some(({ kind }) => kind === 'account') || accountNonce === null) return false

        const latestAccountNonce = await this.#accounts.getLatestAccountNonce(
          accountOp.accountAddr,
          accountOp.chainId
        )
        return latestAccountNonce !== null && latestAccountNonce > accountNonce
      }

      const [isSenderUsed, isAccountUsed] = await Promise.all([
        isSenderNonceUsed(),
        isAccountNonceUsed()
      ])
      return isSenderUsed || isAccountUsed
    } catch (error) {
      this.emitError({
        level: 'silent',
        message: `Failed to check if the nonce of the transaction on network with id ${accountOp.chainId} was used.`,
        error: error instanceof Error ? error : new Error('activity: failed to read the nonce')
      })
      return false
    }
  }

  /**
   * Update AccountsOps statuses (inner and public state, and storage)
   *
   * Here is the algorithm:
   * 0. Once we broadcast an AccountOp, we are adding it to ActivityController via `addAccountOp`,
   * and are setting its status to AccountOpStatus.BroadcastedButNotConfirmed.
   * 1. Here, we firstly rely on `getTransactionReceipt` for determining the status (success or failure).
   * 2. If there's no receipt and the txn is not in the mempool, we check if another txn took the nonce
   * of the AccountOp, which means it has past nonce (AccountOpStatus.UnknownButPastNonce). First we look for another
   * confirmed AccountOp of the account with the same payer and eoaNonce, which needs no RPC call. Then we read from the
   * chain whether the txn count of the payer, or the nonce of the account, is already past the nonces of the AccountOp.
   * This also catches the txns that the wallet knows nothing about, e.g. sent from another device.
   * 3. An AccountOp that is still unresolved 30 minutes after it was sent is declared stuck
   * (AccountOpStatus.BroadcastButStuck). Except for a raw txn that is still in the mempool: it can be mined
   * any time and holds its nonce, so it stays pending until it is mined, replaced or dropped from the mempool.
   */
  async #updateAccountsOpsStatuses(accountAddr: string): Promise<{
    shouldEmitUpdate: boolean
    // Which networks require a portfolio update?
    chainsToUpdate: Network['chainId'][]
    updatedAccountsOps: SubmittedAccountOp[]
    newestOpTimestamp: number
    portfoliosToUpdate: PortfoliosToUpdate
    shouldFetchSafeTxns: boolean
  }> {
    await this.#initialLoadPromise

    if (!this.#accountsOps[accountAddr])
      return {
        shouldEmitUpdate: false,
        chainsToUpdate: [],
        updatedAccountsOps: [],
        portfoliosToUpdate: {},
        newestOpTimestamp: 0,
        shouldFetchSafeTxns: false
      }

    // This flag tracks the changes to AccountsOps statuses
    // and optimizes the number of the emitted updates and storage/state updates.
    let shouldEmitUpdate = false

    const chainsToUpdate = new Set<Network['chainId']>()
    const portfoliosToUpdate: PortfoliosToUpdate = {}
    const updatedAccountsOps: SubmittedAccountOp[] = []

    /**
     * Adds an op to the batch once. updateOpStatus() mutates in place and hands back the SAME
     * object, so a status change and a markMutated() on the same op would otherwise queue it
     * twice — persisting the row twice and double-counting it in the returned result.
     */
    const queueUpdatedOp = (accountOp: SubmittedAccountOp) => {
      if (!updatedAccountsOps.includes(accountOp)) updatedAccountsOps.push(accountOp)
    }

    /**
     * Queues an op whose fields were mutated in place without its status changing.
     *
     * updateOpStatus() only returns an op when the STATUS changes, so a txnId learned while
     * the op stays pending never reached persistAccountsOps() — the old whole-blob write saved
     * it incidentally. Without this the txnId is lost on the next service-worker restart and
     * the by-txn-id index never sees it.
     */
    const markMutated = (accountOp: SubmittedAccountOp) => {
      queueUpdatedOp(accountOp)
      shouldEmitUpdate = true
    }
    const balanceChangesTasks: Array<{
      accountOp: SubmittedAccountOp
      network: Network
      tokenAddrs: string[]
      receiptBlockNumber: number
      prevBlockNumber?: number
      receipts?: BalanceChangesReceipt[]
      nftBalanceChanges?: NftBalanceChange[]
    }> = []

    // we should fetch Safe txns again upon failure
    let shouldFetchSafeTxns = false

    // Use this flag to make the auto-refresh slower with the passege of time.
    // implementation is in background.ts
    let newestOpTimestamp: number = 0

    /**
     * `mayStillBeMined` is true when the chain tells that the txn of the op can still be mined, or
     * when it could not be asked. It holds back only an op sent as a raw txn, as a Relayer or a
     * bundler op keeps its own time limit.
     */
    const declareStuckIfExpired = (accountOp: SubmittedAccountOp, mayStillBeMined = false) => {
      if (
        accountOp.status !== AccountOpStatus.BroadcastedButNotConfirmed ||
        !hasTimePassedSinceBroadcast(accountOp, ACCOUNT_OP_PENDING_TIMEOUT_MINS) ||
        (mayStillBeMined && isReplaceableBroadcast(accountOp))
      )
        return

      if (isIdentifiedByMultipleTxn(accountOp.identifiedBy)) {
        accountOp.calls.forEach((call) => {
          if (call.status === AccountOpStatus.BroadcastedButNotConfirmed)
            call.status = AccountOpStatus.BroadcastButStuck
        })
        accountOp.status = AccountOpStatus.BroadcastButStuck
        queueUpdatedOp(accountOp)
      } else {
        const updatedOpIfAny = updateOpStatus(accountOp, AccountOpStatus.BroadcastButStuck)
        if (updatedOpIfAny) queueUpdatedOp(updatedOpIfAny)
      }

      shouldEmitUpdate = true
    }

    // Limit the number of iterations to optimize the performance on accounts with large transaction history
    const MAX_OPS_TO_ITERATE_PER_CHAIN = 50

    await Promise.all(
      Object.keys(this.#accountsOps[accountAddr]).map(async (keyAsChainId) => {
        const allOps = this.#accountsOps[accountAddr]![keyAsChainId]

        if (!allOps || !allOps.length) return

        const opsToUpdate = allOps
          .filter((op) => op.status === AccountOpStatus.BroadcastedButNotConfirmed)
          .slice(0, MAX_OPS_TO_ITERATE_PER_CHAIN)

        // user might have turned off his network
        const network = this.#networks.networks.find((n) => n.chainId.toString() === keyAsChainId)
        // Without a network or a provider nothing can tell if a txn is still in the mempool,
        // so only the time counts
        if (!network) {
          opsToUpdate.forEach((op) => declareStuckIfExpired(op))
          return
        }
        const provider = this.#providers.providers[network.chainId.toString()]
        if (!provider) {
          opsToUpdate.forEach((op) => declareStuckIfExpired(op))
          return
        }

        const confirmedOps = allOps.filter(
          (op) => op.status === AccountOpStatus.Success || op.status === AccountOpStatus.Failure
        )

        return Promise.all(
          opsToUpdate.map(async (accountOp) => {
            shouldEmitUpdate = true
            let firstReceiptBlockNumber: number | undefined
            let lastReceiptBlockNumber: number | undefined
            let shouldScheduleBalanceChangesTask = false
            const foundTokensForBalanceChanges = new Set<string>()
            const receiptsForBalanceChanges: BalanceChangesReceipt[] = []

            if (newestOpTimestamp === undefined || newestOpTimestamp < accountOp.timestamp) {
              newestOpTimestamp = accountOp.timestamp
            }

            let isAnyTxnInMempool = false
            let hasLookupFailed = false

            try {
              const txIds: (string | undefined)[] = []
              if (accountOp.identifiedBy.type !== 'MultipleTxns') {
                const fetchTxnIdResult = await fetchTxnId(
                  accountOp.identifiedBy,
                  network,
                  this.#callRelayer,
                  accountOp
                )
                if (fetchTxnIdResult.status === 'rejected') {
                  const updatedOpIfAny = updateOpStatus(accountOp, AccountOpStatus.Rejected)
                  if (updatedOpIfAny) queueUpdatedOp(updatedOpIfAny)
                  return
                }
                if (fetchTxnIdResult.status === 'not_found') return

                const txnId = fetchTxnIdResult.txnId as string

                accountOp.txnId = txnId
                markMutated(accountOp)
                txIds.push(txnId)
              } else {
                txIds.push(
                  ...accountOp.calls
                    .filter((call) => !!call.status && call.txnId)
                    .map((call) => call.txnId)
                )
              }

              // Every txn is looked up, as the op is confirmed only once all of them have a
              // receipt. An RPC without batching gets fewer requests at once
              const maxReceiptRequestsAtOnce =
                !provider.batchMaxCount || provider.batchMaxCount > 1 ? 100 : 3
              const getReceipts = async () => {
                const allReceipts: (TransactionReceipt | null)[] = []
                for (let from = 0; from < txIds.length; from += maxReceiptRequestsAtOnce) {
                  // no catch, throw an error if one promise doesn't complete
                  const someReceipts = await Promise.all(
                    txIds
                      .slice(from, from + maxReceiptRequestsAtOnce)
                      .map((txnId) => (txnId ? provider.getTransactionReceipt(txnId) : null))
                  )
                  allReceipts.push(...someReceipts)
                }
                return allReceipts
              }
              const receipts = await getReceipts()
              for (let i = 0; i < receipts.length; i++) {
                let receipt = receipts[i]
                const txnId = txIds[i]
                if (receipt) {
                  // if the status is a failure and it's an userOp, it means it
                  // could've been front ran. We need to make sure we find the
                  // transaction that has succeeded
                  if (
                    !receipt.status &&
                    isIdentifiedByUserOpHash(accountOp.identifiedBy) &&
                    txnId
                  ) {
                    const frontRanTxnId = await fetchFrontRanTxnId(
                      accountOp.identifiedBy,
                      txnId,
                      network
                    )

                    accountOp.txnId = frontRanTxnId
                    markMutated(accountOp)

                    receipt = await provider.getTransactionReceipt(frontRanTxnId)
                    if (!receipt) return
                  }

                  if (typeof firstReceiptBlockNumber === 'undefined') {
                    firstReceiptBlockNumber = receipt.blockNumber
                  }
                  lastReceiptBlockNumber = receipt.blockNumber
                  receiptsForBalanceChanges.push({
                    logs: receipt.logs,
                    hash: receipt.hash,
                    from: receipt.from,
                    gasUsed: receipt.gasUsed,
                    gasPrice: receipt.gasPrice
                  })

                  // if this is an user op, we have to check the logs
                  let isSuccess: boolean | undefined
                  if (isIdentifiedByUserOpHash(accountOp.identifiedBy)) {
                    const userOpEventLog = parseLogs(
                      receipt.logs,
                      accountOp.identifiedBy.identifier
                    )
                    if (userOpEventLog) isSuccess = userOpEventLog.success
                  }

                  // if it's not an userOp or it is, but isSuccess was not found
                  if (isSuccess === undefined) isSuccess = !!receipt.status

                  const foundTokens = isSuccess
                    ? filterStaticBlacklistedAddrs(
                        await getTransferLogTokens(receipt.logs, accountOp.accountAddr),
                        accountOp.chainId
                      )
                    : []
                  foundTokens.forEach((tokenAddr) => foundTokensForBalanceChanges.add(tokenAddr))

                  // The receipts of a batch's confirmed calls are looked up on every check too,
                  // as the balance changes need all of them. Only the first one is a new
                  // confirmation, so refreshing the status, the portfolio and the tokens to learn
                  // again would only repeat it
                  if (isIdentifiedByMultipleTxn(accountOp.identifiedBy)) {
                    const callOfReceipt = accountOp.calls.find((call) => call.txnId === txnId)
                    const isCallConfirmedBefore =
                      callOfReceipt?.status === AccountOpStatus.Success ||
                      callOfReceipt?.status === AccountOpStatus.Failure
                    if (isCallConfirmedBefore) continue
                  }

                  accountOp.confirmedAt = Date.now()
                  const updatedOpIfAny = updateOpStatus(
                    accountOp,
                    isSuccess ? AccountOpStatus.Success : AccountOpStatus.Failure,
                    receipt
                  )
                  if (updatedOpIfAny) queueUpdatedOp(updatedOpIfAny)
                  if (
                    updatedOpIfAny &&
                    (updatedOpIfAny.status === AccountOpStatus.Success ||
                      updatedOpIfAny.status === AccountOpStatus.Failure)
                  ) {
                    shouldScheduleBalanceChangesTask = true
                  }

                  if (accountOp.isSingletonDeploy && receipt.status) {
                    await this.#onContractsDeployed(network)
                  }

                  if (foundTokens.length)
                    this.#portfolio.addTokensToBeLearned(foundTokens, accountOp.chainId)

                  accountOp.blockNumber = receipt.blockNumber

                  accountOp.blockHash = receipt.blockHash

                  accountOp.gasUsed = toBeHex(receipt.gasUsed)

                  // Add accounts that are recipients of the AccountOp
                  const accountOpRecipients = getAccountOpRecipients(
                    accountOp,
                    this.#accounts.accounts.map((a) => a.addr)
                  ).map((recipient) => recipient.address)

                  // Another account of the wallet that paid the fee has a new balance too
                  const paidBy = accountOp.gasFeePayment?.paidBy
                  const feePayer =
                    paidBy && !isSameAddr(paidBy, accountOp.accountAddr)
                      ? this.#accounts.accounts.find((a) => isSameAddr(a.addr, paidBy))
                      : undefined
                  if (
                    feePayer &&
                    !accountOpRecipients.some((addr) => isSameAddr(addr, feePayer.addr))
                  )
                    accountOpRecipients.push(feePayer.addr)

                  accountOpRecipients.forEach((accAddr) => {
                    if (!portfoliosToUpdate[accAddr]) portfoliosToUpdate[accAddr] = []

                    portfoliosToUpdate[accAddr].push(network.chainId)
                  })

                  // update the chain if a receipt has been received as otherwise, we're
                  // left hanging with a pending portfolio balance
                  chainsToUpdate.add(network.chainId)

                  continue
                }

                // if there's no receipt, confirm there's a txn
                // if it remains unresolved for 30 minutes, declare it stuck

                const txn = txnId ? await provider.getTransaction(txnId) : null

                if (txn) {
                  isAnyTxnInMempool = true
                  continue
                }
              }

              // Checked only after the receipt lookup, so a matching nonce alone never marks a
              // successful op as replaced. eoaNonce is the nonce of the EOA that paid for the
              // broadcast (paidBy), which may differ from the account itself (e.g. a smart
              // account paid by one of its EOA keys). Nonces of different EOAs are unrelated,
              // so compare the payer too
              const hasReceipt = typeof firstReceiptBlockNumber !== 'undefined'
              if (!hasReceipt && !isAnyTxnInMempool) {
                const accountOpPaidBy = accountOp.gasFeePayment?.paidBy?.toLowerCase()
                const isReplacedByConfirmedOp =
                  accountOp.eoaNonce !== null &&
                  typeof accountOp.eoaNonce !== 'undefined' &&
                  !!accountOpPaidBy &&
                  confirmedOps.some(
                    (op) =>
                      op !== accountOp &&
                      op.eoaNonce === accountOp.eoaNonce &&
                      op.gasFeePayment?.paidBy?.toLowerCase() === accountOpPaidBy
                  )
                // Costs RPC calls, so it comes last. The op may have been mined after the
                // receipt lookup, which counts its nonces too, so look for the receipt once more
                const isReplaced =
                  isReplacedByConfirmedOp ||
                  ((await this.#isOpNonceUsedOnChain(accountOp, provider)) &&
                    !(await getReceipts()).some(Boolean))

                if (isReplaced) {
                  const updatedOpIfAny = updateOpStatus(
                    accountOp,
                    AccountOpStatus.UnknownButPastNonce
                  )
                  if (updatedOpIfAny) queueUpdatedOp(updatedOpIfAny)
                }
              }
            } catch (error) {
              hasLookupFailed = true
              this.emitError({
                level: 'silent',
                message: `Failed to determine transaction status on network with id ${accountOp.chainId} for ${accountOp.txnId}.`,
                error:
                  error instanceof Error
                    ? error
                    : new Error(
                        `activity: failed to get transaction receipt for ${accountOp.txnId}`
                      )
              })
            } finally {
              declareStuckIfExpired(accountOp, isAnyTxnInMempool || hasLookupFailed)
            }

            if (shouldScheduleBalanceChangesTask && typeof lastReceiptBlockNumber !== 'undefined') {
              const nftBalanceChanges = await getNftBalanceChangesFromReceipts(
                accountOp,
                receiptsForBalanceChanges
              )
              this.#portfolio.addErc721sToBeLearned(
                getNftsToLearn(nftBalanceChanges),
                accountOp.accountAddr,
                accountOp.chainId
              )
              balanceChangesTasks.push({
                accountOp,
                network,
                tokenAddrs: getBalanceChangeTokenAddresses(
                  Array.from(foundTokensForBalanceChanges),
                  accountOp.chainId
                ),
                receiptBlockNumber: lastReceiptBlockNumber,
                prevBlockNumber:
                  isIdentifiedByMultipleTxn(accountOp.identifiedBy) &&
                  typeof firstReceiptBlockNumber !== 'undefined'
                    ? getPreviousBlockNumber(firstReceiptBlockNumber)
                    : undefined,
                receipts: receiptsForBalanceChanges,
                nftBalanceChanges
              })
            }
          })
        )
      })
    )

    // if there are balanceChangesTasks, shouldEmitUpdate will be true
    // so they will get saved
    if (shouldEmitUpdate) {
      // remove duplicates if encountered during a race condition
      await this.#removeExternalAccountOpsMatchingInternalOps(updatedAccountsOps)
      await this.persistAccountsOps(updatedAccountsOps)
    }

    // record the balance changes but do not await them
    // no need to console.log errors in the catch() as it's handled inside
    this.#executeBalanceChanges(balanceChangesTasks).catch(() => null)

    return {
      shouldEmitUpdate,
      chainsToUpdate: Array.from(chainsToUpdate),
      updatedAccountsOps,
      portfoliosToUpdate,
      newestOpTimestamp,
      shouldFetchSafeTxns
    }
  }

  async updateAccountOpBalanceChanges(
    accountOp: SubmittedAccountOp,
    network: Network,
    tokenAddrs: string[],
    receiptBlockNumber: number,
    prevBlockNumber?: number,
    receipts?: BalanceChangesReceipt[],
    nftBalanceChanges: NftBalanceChange[] = []
  ) {
    await this.#initialLoadPromise

    try {
      if (accountOp.chainId !== network.chainId) {
        throw new Error(
          `Cannot update balance changes for ${accountOp.identifiedBy.identifier}: network mismatch`
        )
      }

      const balanceChanges = await getAccountOpBalanceChanges({
        accountAddr: accountOp.accountAddr,
        chainId: accountOp.chainId,
        tokenAddrs,
        receiptBlockNumber,
        getTokenBalancesOnBlock: this.#portfolio.getTokenBalancesOnBlock.bind(this.#portfolio),
        prevBlockNumber,
        receipts,
        debugTraceTransaction: getDebugTraceTransaction(
          network.chainId,
          this.#providers.providers[network.chainId.toString()]
        )
      })

      await this.setAccountOpBalanceChanges(
        accountOp.identifiedBy,
        accountOp.accountAddr,
        accountOp.chainId,
        balanceChanges,
        nftBalanceChanges
      )

      return balanceChanges
    } catch (error: any) {
      console.log(error)
      await this.setAccountOpBalanceChanges(
        accountOp.identifiedBy,
        accountOp.accountAddr,
        accountOp.chainId,
        error,
        nftBalanceChanges
      )

      return []
    }
  }

  async addSignedMessage(signedMessage: SignedMessage, account: string) {
    await this.#initialLoadPromise

    if (!this.#signedMessages[account]) this.#signedMessages[account] = []

    // newest SignedMessage goes first in the list
    this.#signedMessages[account].unshift(signedMessage)
    trim(this.#signedMessages[account], MAX_SIGNED_MESSAGES_PER_ACCOUNT)
    await this.syncSignedMessages()

    await this.#storage.set('signedMessages', this.#signedMessages)
    this.emitUpdate()
  }

  /**
   * Top the newly selected account up to the full startup window.
   *
   * Startup gives every non-selected account a shorter window (see
   * STARTUP_RECENT_OPS_LIMIT_OTHER), so without this the account the user just switched to
   * would render fewer finalized ops than one they started on. Awaited by selectAccount, so
   * the switch does not resolve while the history is still short.
   */
  async onSelectedAccountChange(accountAddr: Account['addr']) {
    await this.#initialLoadPromise

    // Never rejects: it reports its own read failures and leaves the short window in place.
    await this.#persistence.ensureRecentLoaded(
      accountAddr,
      STARTUP_RECENT_OPS_LIMIT,
      this.#networks.networks.map(({ chainId }) => chainId)
    )

    await this.syncFilteredAccountsOps()

    // forceEmitUpdate, not emitUpdate — this replaces the forceEmitUpdate selectAccount used
    // to call here, which bypasses throttling and React batching so the FE getters refresh.
    await this.forceEmitUpdate()
  }

  async removeAccountData(address: Account['addr']) {
    await this.#initialLoadPromise

    // Resolved before the deletes: a key differing only in casing would otherwise survive
    // both here and in the backend, leaving the removed account's history in place.
    const opsKey = getAccountOpsAccountKey(this.#accountsOps, address) ?? address
    const messagesKey = getAccountOpsAccountKey(this.#signedMessages, address)

    delete this.#accountsOps[opsKey]
    if (messagesKey) delete this.#signedMessages[messagesKey]
    // sentToHistory kept on purpose: a re-imported account still recognises past recipients,
    // which is what drives the poisoning warning.
    // feePayersHistory kept on purpose too: the payers stay linked to the account on-chain,
    // so a re-imported account must not treat them as unlinked.

    await this.syncFilteredAccountsOps()
    await this.syncSignedMessages()

    await this.#storage.set('signedMessages', this.#signedMessages)
    await this.#storage.set('sentToHistory', this.#sentToHistory)

    // Also clears this account's cached op count, so a re-add
    // re-reads from the backend instead of trusting a cache that no longer exists.
    await this.#persistence.removeAccount(opsKey)

    this.emitUpdate()
  }

  get broadcastedButNotConfirmed(): { [accAddr: string]: SubmittedAccountOp[] } {
    return Object.fromEntries(
      this.#accounts.accounts.map((acc) => {
        const accOps = this.#accountsOps[acc.addr]

        if (!accOps) return [acc.addr, []]

        const ops = Object.values(accOps)
          .flat()
          .filter((op) => op.status === AccountOpStatus.BroadcastedButNotConfirmed)

        return [acc.addr, ops]
      })
    )
  }

  /** The pending ops of every account, as an EOA may send the txns of another account. */
  #getPendingAccountOps(): SubmittedAccountOp[] {
    return Object.values(this.broadcastedButNotConfirmed).flat()
  }

  /** The ops of every account, whatever their status. */
  #getAllAccountOps(): SubmittedAccountOp[] {
    return this.#accounts.accounts.flatMap((acc) =>
      Object.values(this.#accountsOps[acc.addr] ?? {}).flat()
    )
  }

  /**
   * The nonce for a new op of `addr`. It is `chainNonce`, raised past the nonces of the pending
   * ops of the wallet and of the ops mined less than `CONFIRMED_NONCE_SETTLE_MS` ago, because the
   * RPC may not count them yet. See `getNextNonce` in `utils/nonce`.
   */
  getNextNonce(
    addr: string,
    chainId: bigint,
    kind: ReservedNonce['kind'],
    chainNonce: bigint
  ): bigint {
    return getNextNonce({
      addr,
      kind,
      chainId,
      chainNonce,
      accountOps: this.#getAllAccountOps(),
      now: Date.now(),
      accounts: this.#accounts.accounts
    })
  }

  /**
   * The nonces on `chainId` held by ops this wallet still waits for, for any of `keys`. Empty
   * when nothing holds them.
   */
  getPendingNonceReservations(chainId: bigint, keys: NonceKey[]): PendingNonceReservation[] {
    return getPendingNonceReservations({
      chainId,
      keys,
      pendingAccountOps: this.#getPendingAccountOps(),
      accounts: this.#accounts.accounts
    })
  }

  async findMessage(account: string, filter: (item: SignedMessage) => boolean) {
    await this.#initialLoadPromise

    if (!this.#signedMessages[account]) return null

    return this.#signedMessages[account].find(filter)
  }

  // return a txn id only if we have certainty that this is the final txn id:
  // EOA broadcast: 100% certainty on broadcast
  // Relayer | Bundler broadcast: once we have a receipt as there could be
  // front running or txnId replacement issues
  async getConfirmedTxId(
    submittedAccountOp: SubmittedAccountOp,
    counter = 0
  ): Promise<string | undefined> {
    if (
      !this.#accountsOps[submittedAccountOp.accountAddr] ||
      !this.#accountsOps[submittedAccountOp.accountAddr]![submittedAccountOp.chainId.toString()]
    )
      return undefined

    const activityAccountOp = this.#accountsOps[submittedAccountOp.accountAddr]![
      submittedAccountOp.chainId.toString()
    ]!.find((op) => op.identifiedBy === submittedAccountOp.identifiedBy)
    // shouldn't happen
    if (!activityAccountOp) return undefined

    if (
      !isIdentifiedByUserOpHash(activityAccountOp.identifiedBy) &&
      !isIdentifiedByRelayer(activityAccountOp.identifiedBy)
    )
      return activityAccountOp.txnId

    // @frontrunning
    if (
      activityAccountOp.status === AccountOpStatus.Pending ||
      activityAccountOp.status === AccountOpStatus.BroadcastedButNotConfirmed
    ) {
      // if the receipt cannot be confirmed after a lot of retries, continue on
      if (counter >= 30) return activityAccountOp.txnId

      await wait(2000)
      return this.getConfirmedTxId(submittedAccountOp, counter + 1)
    }

    return activityAccountOp.txnId
  }

  findByIdentifiedBy(
    identifiedBy: AccountOpIdentifiedBy,
    accountAddr: string,
    chainId: bigint
  ): SubmittedAccountOp | undefined {
    if (!this.#accountsOps[accountAddr] || !this.#accountsOps[accountAddr][chainId.toString()]) {
      return undefined
    }

    return this.#accountsOps[accountAddr]?.[chainId.toString()]?.find(
      (op) => op.identifiedBy && op.identifiedBy.identifier === identifiedBy.identifier
    )
  }

  /**
   * The speed up or cancel that took the place of the given op. When it was replaced again, this
   * is the newest replacement. Undefined when nothing replaced it.
   */
  findReplacement(
    identifiedBy: AccountOpIdentifiedBy,
    accountAddr: string,
    chainId: bigint
  ): SubmittedAccountOp | undefined {
    const ops = this.#accountsOps[accountAddr]?.[chainId.toString()]
    if (!ops) return undefined

    let replacement: SubmittedAccountOp | undefined
    let replacedIdentifier = identifiedBy.identifier
    // Bounded by the number of ops, so replacements that point at each other can't loop forever
    for (let i = 0; i < ops.length; i++) {
      const replacements = ops.filter(
        (op) => op.meta?.speedUp?.replacedIdentifiedBy?.identifier === replacedIdentifier
      )
      if (!replacements.length) break

      // The same op may have been sped up more than once, but only one of them can go through
      replacement =
        replacements.find(
          (op) =>
            op.status !== AccountOpStatus.UnknownButPastNonce &&
            op.status !== AccountOpStatus.Rejected
        ) ?? replacements[0]!
      if (replacement.status !== AccountOpStatus.UnknownButPastNonce) break

      replacedIdentifier = replacement.identifiedBy.identifier
    }

    return replacement
  }

  get banners() {
    if (!this.#networks.isInitialized) {
      return Array.from(this.#bannersByAccount.values()).flat()
    }

    // Extract only needed props from the SubmittedAccountOp
    const mapToMetaData = (ops: SubmittedAccountOp[]) =>
      ops.map((op) => ({
        accountAddr: op.accountAddr,
        chainId: op.chainId,
        timestamp: op.timestamp,
        id: op.id
      }))

    for (const acc of this.#accounts.accounts) {
      const addr = acc.addr
      const accountOps = this.#accountsOps[addr]

      if (!accountOps) {
        this.#bannersByAccount.set(addr, [])

        continue
      }

      const prevBanners = this.#bannersByAccount.get(addr) || []
      const pendingBanner = prevBanners.find(
        (b) => b.category === 'pending-to-be-confirmed-acc-ops'
      )
      const failedBanner = prevBanners.find((b) => b.category === 'failed-acc-ops')
      const activityBanners: Banner[] = []

      const latestOps = Object.values(accountOps)
        .flat()
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, 10)

      // A transaction and its pending speed ups are one transaction for the user
      const pendingOps = collapseReplacedAccountOps(latestOps).filter(
        (op) =>
          op.status === AccountOpStatus.Pending ||
          op.status === AccountOpStatus.BroadcastedButNotConfirmed
      )

      if (pendingOps.length) {
        let opsDataForNextUpdate = mapToMetaData(pendingOps)

        if (pendingBanner) {
          opsDataForNextUpdate = [
            ...(pendingBanner.meta?.accountOpsDataForNextUpdate || []),
            ...opsDataForNextUpdate
          ].filter((o, i, s) => s.findIndex((x) => x.timestamp === o.timestamp) === i)
        }

        if (!pendingBanner && failedBanner) {
          opsDataForNextUpdate = [
            ...(failedBanner.meta?.accountOpsDataForNextUpdate || []),
            ...opsDataForNextUpdate
          ].filter((o, i, s) => s.findIndex((x) => x.timestamp === o.timestamp) === i)
        }

        activityBanners.push({
          id: `pending-${addr}`,
          type: 'info',
          category: 'pending-to-be-confirmed-acc-ops',
          title:
            pendingOps.length === 1
              ? 'Transaction is pending onchain confirmation.'
              : 'Transactions are pending onchain confirmation.',
          text:
            pendingOps.length === 1
              ? 'Scroll down to view the pending transaction.'
              : 'Scroll down to view the pending transactions.',
          meta: {
            accountAddr: addr,
            accountOpsDataForNextUpdate: opsDataForNextUpdate,
            accountOpsCount: pendingOps.length
          },
          actions: []
        })
      }

      const pendingOpsWithUpdatedStatus = pendingBanner
        ? latestOps.filter((op) =>
            pendingBanner.meta!.accountOpsDataForNextUpdate?.find(
              (meta: any) =>
                meta.accountAddr === op.accountAddr &&
                meta.chainId === op.chainId &&
                meta.timestamp === op.timestamp
            )
          )
        : []

      const failedOps = pendingOpsWithUpdatedStatus.filter(
        (op) =>
          (op.status === AccountOpStatus.Failure || op.status === AccountOpStatus.Rejected) &&
          !op.flags?.hiddenFromFailedBanner
      )

      if (failedOps.length) {
        const shouldMarkSeen = Object.keys(this.accountsOps).some((k) => k.startsWith('dashboard'))
        activityBanners.push({
          id: `failed-${addr}`,
          type: 'error',
          category: 'failed-acc-ops',
          title: failedOps.length === 1 ? 'Transaction failed.' : 'Transactions failed.',
          text:
            failedOps.length === 1
              ? 'Scroll down to view the failed transaction.'
              : 'Scroll down to view the failed transactions.',
          meta: {
            accountAddr: addr,
            accountOpsDataForNextUpdate: mapToMetaData(failedOps),
            accountOpsCount: failedOps.length,
            seen: shouldMarkSeen
          },
          actions: []
        })
      } else if (failedBanner) {
        // Preserve existing failed banner if no new ones
        activityBanners.push(failedBanner)
      }

      this.#bannersByAccount.set(addr, activityBanners)
    }

    return Array.from(this.#bannersByAccount.values()).flat()
  }

  getAccountOpsForAccount({
    accountAddr = this.#selectedAccount.account?.addr,
    from,
    numberOfItems,
    // added so the logic in the survey controller does not get heavy for accs with a lot of txns
    sortAccOps = true
  }: {
    accountAddr?: string
    from?: number
    numberOfItems?: number
    sortAccOps?: boolean
  }) {
    if (!accountAddr) return []

    let allAccountOps = Object.values(this.#accountsOps[accountAddr] || {}).flat()
    if (sortAccOps) allAccountOps = allAccountOps.sort((a, b) => b.timestamp - a.timestamp)

    if (typeof from === 'number' && typeof numberOfItems === 'number')
      return allAccountOps.slice(from, from + numberOfItems)
    return allAccountOps
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      broadcastedButNotConfirmed: this.broadcastedButNotConfirmed, // includes the getter in the stringified instance
      banners: this.banners // includes the getter in the stringified instance
    }
  }
}
