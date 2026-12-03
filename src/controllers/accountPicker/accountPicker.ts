import { getCreate2Address, keccak256 } from 'ethers'

import EmittableError from '../../classes/EmittableError'
import ExternalSignerError from '../../classes/ExternalSignerError'
import { DEFAULT_ACCOUNT_LABEL } from '../../consts/account'
import { MAX_UINT256 } from '../../consts/deploy'
import {
  HD_PATH_TEMPLATE_TYPE,
  SMART_ACCOUNT_SIGNER_KEY_DERIVATION_OFFSET
} from '../../consts/derivation'
import { HARDWARE_WALLET_DEVICE_NAMES } from '../../consts/hardwareWallets'
import {
  Account,
  AccountOnchainState,
  AccountPreferences,
  AccountOnPage,
  AccountWithNetworkMeta,
  DerivedAccount,
  DerivedAccountWithoutNetworkMeta,
  IAccountsController,
  ImportStatus,
  SelectedAccountForImport
} from '../../interfaces/account'
import { IAccountPickerController } from '../../interfaces/accountPicker'
import { IEventEmitterRegistryController } from '../../interfaces/eventEmitter'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { Fetch } from '../../interfaces/fetch'
import { KeyIterator } from '../../interfaces/keyIterator'
import {
  dedicatedToOneSAPriv,
  ExternalSignerControllers,
  HdExternalKey,
  IKeystoreController,
  Key,
  ReadyToAddKeys,
  SyncedSeed
} from '../../interfaces/keystore'
import { INetworksController } from '../../interfaces/network'
import { PreparePrivacyPoolsAccount, PrivacyPoolsAccountToAdd } from '../../interfaces/privacyPools'
import { IProvidersController } from '../../interfaces/provider'
import {
  getAccountImportStatus,
  getBasicAccount,
  getDefaultAccountPreferences,
  getSmartAccount,
  isDerivedForSmartAccountKeyOnly,
  isSmartAccount
} from '../../libs/account/account'
import { getRelayerLinkedAccounts } from '../../libs/accountPicker/accountPicker'
import { getAccountState } from '../../libs/accountState/accountState'
import { getDefaultKeyLabel, getExistingKeyLabel } from '../../libs/keys/keys'
import { relayerCall } from '../../libs/relayerCall/relayerCall'
import EventEmitter from '../eventEmitter/eventEmitter'

export const DEFAULT_PAGE = 1
export const DEFAULT_PAGE_SIZE = 1
const DEFAULT_SHOULD_SEARCH_FOR_LINKED_ACCOUNTS = true
const DEFAULT_SHOULD_GET_ACCOUNTS_USED_ON_NETWORKS = true
const DEFAULT_SHOULD_SELECT_NEXT_ACCOUNT_AUTOMATICALLY = true

/** What adding the prepared accounts writes (see `addPreparedAccounts`). */
export type PreparedAccounts = {
  accounts: Account[]
  keys: ReadyToAddKeys
  /** The recovery phrases a sync brought, stored before the keys that point to them */
  seeds: SyncedSeed[]
  accountsToRemove: Account[]
  /** The derivation path the keys were derived with - none for a flow without a key iterator */
  hdPathTemplate?: HD_PATH_TEMPLATE_TYPE
}

/**
 * Whether the account on the page is a basic (non-linked, non-smart) account
 * that is not imported yet with the same keys - the kind that gets added automatically.
 */
const isNewBasicAccount = ({ isLinked, account, importStatus }: AccountOnPage) =>
  importStatus !== ImportStatus.ImportedWithTheSameKeys && !isLinked && !isSmartAccount(account)

/**
 * Account Picker Controller
 * is responsible for listing accounts that can be selected for adding.
 * It uses a KeyIterator interface allow iterating all the keys in a specific
 * underlying store such as a hardware device or an object holding a seed.
 */
export class AccountPickerController extends EventEmitter implements IAccountPickerController {
  #callRelayer: Function

  #accounts: IAccountsController

  #keystore: IKeystoreController

  #networks: INetworksController

  #providers: IProvidersController

  #featureFlags?: IFeatureFlagsController

  #externalSignerControllers: ExternalSignerControllers

  #sendUiMessage: (params: {}) => void

  initParams: {
    keyIterator: KeyIterator | null
    hdPathTemplate: HD_PATH_TEMPLATE_TYPE
    page?: number
    pageSize?: number
    shouldSearchForLinkedAccounts?: boolean
    shouldGetAccountsUsedOnNetworks?: boolean
    shouldSelectNextAccountAutomatically?: boolean
  } | null = null

  keyIterator?: KeyIterator | null

  hdPathTemplate?: HD_PATH_TEMPLATE_TYPE

  isInitialized: boolean = false

  shouldSearchForLinkedAccounts = DEFAULT_SHOULD_SEARCH_FOR_LINKED_ACCOUNTS

  shouldGetAccountsUsedOnNetworks = DEFAULT_SHOULD_GET_ACCOUNTS_USED_ON_NETWORKS

  shouldSelectNextAccountAutomatically = DEFAULT_SHOULD_SELECT_NEXT_ACCOUNT_AUTOMATICALLY

  /* This is only the index of the current page */
  page: number = DEFAULT_PAGE

  /* The number of accounts to be displayed on a single page */
  pageSize: number = DEFAULT_PAGE_SIZE

  /* State to indicate the page requested fails to load (and the reason why) */
  pageError: null | string = null

  selectedAccountsFromCurrentSession: SelectedAccountForImport[] = []

  /**
   * The accounts the current flow is about to add, prepared by `prepareSelectedAccounts`
   * or `prepareAccounts`. The personalize step shows them, and nothing is written until
   * `addPreparedAccounts` - going back from it only resets the flow.
   */
  readyToAddAccounts: Account[] = []

  /**
   * Accounts that were selected in a previous session but are now deselected in the current
   * one, or handed in by `prepareAccounts`. The personalize step lists them as being removed.
   */
  readyToRemoveAccounts: Account[] = []

  /**
   * The prepared accounts the wallet has already that come with a key it doesn't hold (by
   * address and type), e.g. a view-only account whose recovery phrase is imported. The
   * personalize step lists them as getting new keys rather than as already added.
   */
  readyToUpdateKeysAccountAddrs: Account['addr'][] = []

  /**
   * Whether the picker runs on a recovery phrase the wallet has just generated, so its
   * accounts are new rather than imported. Set by `init`.
   */
  isFromNewSeed: boolean = false

  /**
   * A Privacy Pools account flow set up by `setPrivacyPoolsInitParams`, from a stored recovery
   * phrase (`seedId`) or a new one. Prepared by the personalize step (`initIfNotStarted`).
   */
  privacyPoolsInitParams: { seedId: string | null } | null = null

  // Kept private, as the public state goes to the UI
  #privacyPoolsExtraEntropy?: string

  // The passphrase of a phrase that doesn't save it, which derives the account's key on adding it
  #privacyPoolsSeedPassphrase?: string

  /**
   * The Privacy Pools account the current flow is about to add. The personalize step shows it
   * under `label`, and nothing is written until the user proceeds from there - going back from it
   * only resets the flow.
   */
  privacyPoolsAccountToAdd: PrivacyPoolsAccountToAdd | null = null

  /**
   * Setting the Privacy Pools flow up or preparing its account, which `initIfNotStarted` awaits:
   * personalize can ask for it before the flow's own screen has finished setting it up.
   */
  #privacyPoolsPromise?: Promise<void>

  // Aborted by `reset`, so a preparation it outran does not bring the account back
  #privacyPoolsAbortController?: AbortController

  #onPreparePrivacyPoolsAccount: PreparePrivacyPoolsAccount

  /**
   * Keys handed in by a flow without a key iterator (`prepareAccounts`). Private, as
   * internal keys carry the private key and the public state goes to the UI. The keys of
   * selected accounts are derived only when they are added.
   */
  #readyToAddKeys: ReadyToAddKeys | null = null

  // The recovery phrases handed in with the keys (a sync). Private for the same reason
  #readyToAddSeeds: SyncedSeed[] = []

  // Runs once the prepared accounts are added, for what a flow adds along with them
  #onPreparedAccountsAdded?: () => Promise<void>

  /**
   * The selection `readyToAddAccounts` was prepared from, which their keys are derived
   * from. Kept apart from the live selection, so changing that on the picker without
   * preparing again (and leaving) leaves the prepared accounts intact.
   */
  #preparedSelection: SelectedAccountForImport[] = []

  /** The accounts to remove once the prepared ones are added, kept apart for the same reason. */
  #preparedAccountsToRemove: Account[] = []

  /** The derivation path the prepared selection was made on, which its keys are derived with. */
  #preparedHdPathTemplate?: HD_PATH_TEMPLATE_TYPE

  // The status of writing the prepared accounts (`addPreparedAccounts`)
  addAccountsStatus: 'LOADING' | 'SUCCESS' | 'INITIAL' = 'INITIAL'

  selectNextAccountStatus: 'LOADING' | 'SUCCESS' | 'INITIAL' = 'INITIAL'

  accountsLoading: boolean = false

  smartAccountsLoading: boolean = false

  linkedAccountsLoading: boolean = false

  linkedAccountsError: string = ''

  networksWithAccountStateError: bigint[] = []

  #derivedAccounts: DerivedAccount[] = []

  #linkedAccounts: { account: AccountWithNetworkMeta; isLinked: boolean }[] = []

  #alreadyImportedAccounts: Account[] = []

  addAccountsPromise?: Promise<void>

  #onAddPreparedAccounts: (prepared: PreparedAccounts) => Promise<void>

  #controllerSubscriptions: Function[] = []

  // Used in order to expose the ongoing "find linked accounts" task, so other
  // code can await it, preventing race conditions.
  findAndSetLinkedAccountsPromise?: Promise<void>

  /**
   * Needed in order to cancel the ongoing findAndSetLinkedAccounts operation
   * when reset() is called (usually when the user navigates away/closes the Account Picker).
   * This prevents the operation from continuing after the controller state has been
   * cleared, avoiding errors in #verifyLinkedAccounts when #derivedAccounts is empty.
   */
  #findAndSetLinkedAccountsAbortController?: AbortController

  #setPageRequestId = 0

  #shouldDebounceFlags: { [key: string]: boolean } = {}

  constructor({
    eventEmitterRegistry,
    accounts,
    keystore,
    networks,
    providers,
    externalSignerControllers,
    relayerUrl,
    fetch,
    featureFlags,
    sendUiMessage,
    onAddPreparedAccounts,
    onPreparePrivacyPoolsAccount
  }: {
    eventEmitterRegistry?: IEventEmitterRegistryController
    accounts: IAccountsController
    keystore: IKeystoreController
    networks: INetworksController
    providers: IProvidersController
    externalSignerControllers: ExternalSignerControllers
    relayerUrl: string
    fetch: Fetch
    featureFlags?: IFeatureFlagsController
    sendUiMessage: (params: {}) => void
    onAddPreparedAccounts: (prepared: PreparedAccounts) => Promise<void>
    /** Checks a Privacy Pools account can be added, names it, and generates its new phrase */
    onPreparePrivacyPoolsAccount: PreparePrivacyPoolsAccount
  }) {
    super(eventEmitterRegistry)
    this.#accounts = accounts
    this.#keystore = keystore
    this.#networks = networks
    this.#providers = providers
    this.#featureFlags = featureFlags
    this.#externalSignerControllers = externalSignerControllers
    this.#callRelayer = relayerCall.bind({ url: relayerUrl, fetch })
    this.#sendUiMessage = sendUiMessage
    this.#onAddPreparedAccounts = onAddPreparedAccounts
    this.#onPreparePrivacyPoolsAccount = onPreparePrivacyPoolsAccount

    this.#controllerSubscriptions.push(
      this.#accounts.onUpdate(() => {
        this.#debounceFunctionCalls(
          'update-accounts',
          () => {
            if (!this.isInitialized) return
            if (this.addAccountsStatus !== 'INITIAL') return

            this.#updateStateWithTheLatestFromAccounts()
          },
          20
        )
      })
    )
  }

  get accountsOnPage(): AccountOnPage[] {
    const processedAccounts = this.#derivedAccounts
      // Remove smart accounts derived programmatically, because since v4.60.0
      // unused smart accounts are no longer displayed on page.
      .filter((a) => !isSmartAccount(a.account))
      // The displayed (visible) accounts on page should not include the derived
      // EOA (basic) accounts only used as smart account keys, they should not
      // be visible nor importable (or selectable).
      .filter((x) => !isDerivedForSmartAccountKeyOnly(x.index))
      .flatMap((derivedAccount) => {
        const associatedLinkedAccounts = this.#linkedAccounts.filter(
          (linkedAcc) =>
            !isSmartAccount(derivedAccount.account) &&
            linkedAcc.account.associatedKeys.includes(derivedAccount.account.addr)
        )

        const correspondingSmartAccount = this.#derivedAccounts.find(
          (acc) => isSmartAccount(acc.account) && acc.slot === derivedAccount.slot
        )

        let accountsToReturn: DerivedAccount[] = []

        if (!isSmartAccount(derivedAccount.account)) {
          accountsToReturn.push(derivedAccount)

          const duplicate = associatedLinkedAccounts.find(
            (linkedAcc) => linkedAcc.account.addr === correspondingSmartAccount?.account?.addr
          )

          // The derived smart account that matches the relayer's linked account
          // should not be displayed as linked account. Use this cycle to mark it.
          if (duplicate) duplicate.isLinked = false

          if (!duplicate && correspondingSmartAccount) {
            accountsToReturn.push(correspondingSmartAccount)
          }
        }

        accountsToReturn = accountsToReturn.concat(
          associatedLinkedAccounts.map((linkedAcc) => ({
            ...linkedAcc,
            slot: derivedAccount.slot,
            index: derivedAccount.index
          }))
        )

        return accountsToReturn
      })

    const unprocessedLinkedAccounts = this.#linkedAccounts
      .filter(
        (linkedAcc) =>
          !processedAccounts.find(
            (processedAcc) => processedAcc?.account.addr === linkedAcc.account.addr
          )
      )
      // Use `flatMap` instead of `map` in order to auto remove missing values.
      // The `flatMap` has a built-in mechanism to flatten the array and remove
      // null or undefined values (by returning empty array).
      .flatMap((linkedAcc) => {
        const correspondingDerivedAccount = this.#derivedAccounts.find((derivedAccount) =>
          linkedAcc.account.associatedKeys.includes(derivedAccount.account.addr)
        )

        // The `correspondingDerivedAccount` should always be found, except when
        // something is wrong with the data we have stored on the Relayer.
        // The this.#verifyLinkedAndDerivedAccounts() method should have
        // already emitted an error in that case. Do not emit here, since
        // this is a getter method (and emitting here is a no-go).
        if (!correspondingDerivedAccount) return []

        return [
          {
            ...linkedAcc,
            slot: correspondingDerivedAccount.slot,
            index: correspondingDerivedAccount.index
          }
        ]
      })

    const mergedAccounts = [...processedAccounts, ...unprocessedLinkedAccounts].filter(
      (a) =>
        !isSmartAccount(a.account) ||
        (isSmartAccount(a.account) &&
          this.#linkedAccounts.find((linkedAcc) => linkedAcc.account.addr === a.account.addr))
    )

    mergedAccounts.sort((a, b) => {
      const prioritizeAccountType = (item: any) => {
        if (!isSmartAccount(item.account)) return -1
        if (item.isLinked) return 1

        return 0
      }

      return prioritizeAccountType(a) - prioritizeAccountType(b) || a.slot - b.slot
    })

    const accountsWithStatus: AccountOnPage[] = mergedAccounts.map((acc) => ({
      ...acc,
      ...getAccountImportStatus({
        account: acc.account,
        alreadyImportedAccounts: this.#alreadyImportedAccounts,
        keys: this.#keystore.keys,
        accountsOnPage: mergedAccounts,
        keyIteratorType: this.keyIterator?.type
      })
    }))

    // Since v4.60.0 there should always be 1 unused Smart Account on the page,
    // except when all smart accounts are found via linked accounts (therefore, used).
    const nextUnusedSmartAcc = this.#derivedAccounts
      .filter((acc) => isSmartAccount(acc.account))
      .filter((acc) => !accountsWithStatus.map((as) => as.account.addr).includes(acc.account.addr))
      .sort((a, b) => a.index - b.index)[0]
    if (nextUnusedSmartAcc) {
      accountsWithStatus.push({
        ...nextUnusedSmartAcc,
        ...getAccountImportStatus({
          account: nextUnusedSmartAcc.account,
          alreadyImportedAccounts: this.#alreadyImportedAccounts,
          keys: this.#keystore.keys,
          accountsOnPage: mergedAccounts,
          keyIteratorType: this.keyIterator?.type
        })
      })
    }

    return accountsWithStatus
  }

  get allKeysOnPage() {
    const derivedKeys = this.#derivedAccounts.flatMap((a) => a.account.associatedKeys)
    const linkedKeys = this.#linkedAccounts.flatMap((a) => a.account.associatedKeys)

    return [...new Set([...derivedKeys, ...linkedKeys])]
  }

  get selectedAccounts(): SelectedAccountForImport[] {
    const accountsOnPageWithKeys = this.#alreadyImportedAccounts.filter((a) =>
      this.#keystore.keys.some((k) => a.associatedKeys.includes(k.addr))
    )

    const accountsAddrOnPage = accountsOnPageWithKeys.map((a) => a.addr)
    const selectedAccountsFromPrevSession = this.accountsOnPage
      .filter(
        (a) =>
          accountsAddrOnPage.includes(a.account.addr) &&
          a.importStatus === ImportStatus.ImportedWithTheSameKeys
      )
      .map((a) => {
        const accountsOnPageWithThisAcc = this.accountsOnPage.filter(
          (accOnPage) => accOnPage.account.addr === a.account.addr
        )
        const accountKeys = this.#getAccountKeys(a.account, accountsOnPageWithThisAcc)

        return {
          account: a.account,
          isLinked: a.isLinked,
          accountKeys: accountKeys.map((accKey) => ({
            addr: accKey.account.addr,
            slot: accKey.slot,
            index: accKey.index
          }))
        } as SelectedAccountForImport
      })

    const nextSelectedAccount = [
      ...selectedAccountsFromPrevSession,
      ...this.selectedAccountsFromCurrentSession
    ]

    const readyToRemoveAccountsAddr = this.readyToRemoveAccounts.map((a) => a.addr)

    return nextSelectedAccount.filter((a) => !readyToRemoveAccountsAddr.includes(a.account.addr))
  }

  /**
   * Sets the picker up for a new flow. A flow left without a reset (the UI can miss it, e.g.
   * when going back mid screen transition on mobile) is dropped first, so the new one never
   * shows its accounts. The temp seed is kept - the new flow may have just set it.
   */
  async setInitParams(params: {
    keyIterator: KeyIterator | null
    hdPathTemplate: HD_PATH_TEMPLATE_TYPE
    page?: number
    pageSize?: number
    shouldSearchForLinkedAccounts?: boolean
    shouldGetAccountsUsedOnNetworks?: boolean
    shouldSelectNextAccountAutomatically?: boolean
  }) {
    if (this.isInitialized || this.readyToAddAccounts.length) await this.reset(false)

    this.initParams = params
    this.emitUpdate()
  }

  /**
   * Starts the picker for the personalize step of a flow that only set it up (Create, a
   * recovery phrase, a private key), selecting and preparing its next account. A picker
   * started already (hardware wallets, back from the picker) or with prepared accounts keeps
   * what it has. Decided here, as the UI's copy of the state can lag behind the flow that set
   * it up (mobile holds updates back while a screen transition runs). Replies to `requestId`
   * with the number of prepared accounts.
   */
  async initIfNotStarted(requestId?: string) {
    await this.#privacyPoolsPromise
    if (this.privacyPoolsInitParams && !this.privacyPoolsAccountToAdd) {
      this.#privacyPoolsPromise = this.#preparePrivacyPoolsAccount(requestId)
      await this.#privacyPoolsPromise
      return
    }

    if (!this.initParams || this.isInitialized || this.readyToAddAccounts.length) {
      this.#replyWithPreparedCount(requestId)
      return
    }

    await this.init(requestId)
  }

  /**
   * Starts the picker from `initParams`. With `shouldSelectNextAccountAutomatically` (the
   * flows that go straight to the personalize step) it also selects the next account and
   * prepares it. Replies to `requestId` with the number of prepared accounts once done, so
   * the flow moves on only then.
   */
  async init(requestId?: string) {
    if (!this.initParams) {
      this.#replyToRequest(requestId, 'The account picker has nothing to start from')
      this.emitError({
        level: 'silent',
        message: 'AccountPickerController init failed: missing initParams.',
        error: new Error('AccountPickerController init failed: missing initParams.')
      })
      return
    }

    const {
      keyIterator,
      hdPathTemplate,
      page,
      pageSize,
      shouldSearchForLinkedAccounts = DEFAULT_SHOULD_SEARCH_FOR_LINKED_ACCOUNTS,
      shouldGetAccountsUsedOnNetworks = DEFAULT_SHOULD_GET_ACCOUNTS_USED_ON_NETWORKS,
      shouldSelectNextAccountAutomatically = DEFAULT_SHOULD_SELECT_NEXT_ACCOUNT_AUTOMATICALLY
    } = this.initParams

    await this.reset(false)

    this.keyIterator = keyIterator
    if (!this.keyIterator) {
      this.#replyToRequest(requestId, 'The account picker is missing a key iterator')
      return this.#throwMissingKeyIterator()
    }
    this.page = page || DEFAULT_PAGE
    if (pageSize) this.pageSize = pageSize
    this.hdPathTemplate = hdPathTemplate
    this.isFromNewSeed =
      this.#keystore.isTempSeedNew &&
      this.#keystore.isKeyIteratorInitializedWithTempSeed(keyIterator)
    this.isInitialized = true
    this.#alreadyImportedAccounts = [...this.#accounts.accounts]
    this.shouldSearchForLinkedAccounts = shouldSearchForLinkedAccounts
    this.shouldGetAccountsUsedOnNetworks = shouldGetAccountsUsedOnNetworks

    if (!shouldSelectNextAccountAutomatically) {
      await this.forceEmitUpdate()
      this.#replyWithPreparedCount(requestId)
      return
    }

    try {
      // Every key the user entered gets added, when their number is limited (private keys)
      if (this.keyIterator.keysCount === undefined) await this.selectNextAccount()
      else await this.#selectAllNewAccounts(this.keyIterator.keysCount)
    } catch (error: any) {
      this.#replyToRequest(requestId, error?.message || 'Finding the next account failed')
      this.#emitCaughtError(error, 'Finding the next account failed. Please try again.')
      return
    }

    // A reset during the selection leaves nothing to prepare
    if (!this.isInitialized) {
      this.#replyToRequest(requestId, 'The account selection was cancelled')
      return
    }

    this.prepareSelectedAccounts()
    this.#replyWithPreparedCount(requestId)
  }

  get type() {
    return this.keyIterator?.type || this.initParams?.keyIterator?.type
  }

  get subType() {
    return this.keyIterator?.subType || this.initParams?.keyIterator?.subType
  }

  get derivableHdPathTemplates() {
    return this.keyIterator?.derivableHdPathTemplates
  }

  /**
   * The last page that has accounts on it, when the key iterator has a limited number of
   * keys. Undefined when there is no such limit.
   */
  get maxPage() {
    const keysCount = this.keyIterator?.keysCount
    if (keysCount === undefined) return undefined

    return Math.ceil(keysCount / this.pageSize)
  }

  async reset(resetInitParams: boolean = true) {
    this.#setPageRequestId++
    await this.addAccountsPromise
    // Abort any ongoing findAndSetLinkedAccounts operation
    if (this.#findAndSetLinkedAccountsAbortController) {
      this.#findAndSetLinkedAccountsAbortController.abort()
      this.#findAndSetLinkedAccountsAbortController = undefined
    }
    if (resetInitParams) {
      // A recovery phrase generated (or typed in) for this flow only lives as long as it
      const keyIterator = this.keyIterator || this.initParams?.keyIterator
      if (this.#keystore.isKeyIteratorInitializedWithTempSeed(keyIterator)) {
        this.#keystore.deleteTempSeed()
      }
      // ...and so does one generated for a new Privacy Pools account
      if (this.privacyPoolsAccountToAdd?.isNewSeed && this.#keystore.hasTempSeed) {
        this.#keystore.deleteTempSeed()
      }
      this.initParams = null
    }
    this.privacyPoolsAccountToAdd = null
    this.privacyPoolsInitParams = null
    this.#privacyPoolsExtraEntropy = undefined
    this.#privacyPoolsSeedPassphrase = undefined
    this.#privacyPoolsAbortController?.abort()
    this.#privacyPoolsAbortController = undefined
    this.keyIterator = null
    this.selectedAccountsFromCurrentSession = []
    this.page = DEFAULT_PAGE
    this.pageSize = DEFAULT_PAGE_SIZE
    this.hdPathTemplate = undefined
    this.shouldSearchForLinkedAccounts = DEFAULT_SHOULD_SEARCH_FOR_LINKED_ACCOUNTS
    this.shouldGetAccountsUsedOnNetworks = DEFAULT_SHOULD_GET_ACCOUNTS_USED_ON_NETWORKS
    this.pageError = null

    this.accountsLoading = false
    this.smartAccountsLoading = false
    this.linkedAccountsLoading = false
    this.linkedAccountsError = ''
    this.addAccountsStatus = 'INITIAL'
    this.#derivedAccounts = []
    this.#linkedAccounts = []
    this.readyToAddAccounts = []
    this.readyToRemoveAccounts = []
    this.readyToUpdateKeysAccountAddrs = []
    this.#readyToAddKeys = null
    this.#readyToAddSeeds = []
    this.#onPreparedAccountsAdded = undefined
    this.#preparedSelection = []
    this.#preparedAccountsToRemove = []
    this.#preparedHdPathTemplate = undefined
    this.networksWithAccountStateError = []
    this.isFromNewSeed = false
    this.isInitialized = false

    await this.forceEmitUpdate()
  }

  destroy() {
    super.destroy()
    // We must unsubscribe from the controllers and CAN'T call
    // their destroy methods. That is because they are also used
    // outside of this controller instance.
    this.#controllerSubscriptions.forEach((unsubscribe) => unsubscribe())
    this.#controllerSubscriptions = []
  }

  /**
   * Sets a Privacy Pools account flow up, from a stored recovery phrase (`seedId`) or a new one,
   * ending any other flow. Only that - the personalize step prepares the account behind its
   * loading state (`initIfNotStarted`), so the flow moves on at once. A phrase whose passphrase
   * isn't saved needs it, checked here and saved if the user chose to. Replies to `requestId`
   * once set up, with `isWrongPassphrase` when the passphrase isn't the phrase's one.
   */
  async setPrivacyPoolsInitParams(
    {
      seedId,
      extraEntropy,
      seedPassphrase,
      shouldSavePassphrase
    }: {
      seedId?: string
      extraEntropy?: string
      seedPassphrase?: string
      shouldSavePassphrase?: boolean
    },
    requestId?: string
  ) {
    // Assigned before anything is awaited, so a personalize step already asking waits for it
    this.#privacyPoolsPromise = (async () => {
      try {
        const seed = this.#keystore.seeds.find(({ id }) => id === seedId)
        const isPassphraseKept =
          !seed?.isPassphraseNeeded ||
          (!!seedPassphrase &&
            (shouldSavePassphrase
              ? await this.#keystore.saveSeedPassphrase(seed.id, seedPassphrase)
              : await this.#keystore.isSeedPassphraseCorrect(seed.id, seedPassphrase)))
        // Shown by the passphrase sheet, so not reported as an error
        if (!isPassphraseKept) {
          this.#replyToRequest(requestId, undefined, { isWrongPassphrase: true })
          return
        }

        await this.reset()
        this.privacyPoolsInitParams = { seedId: seedId ?? null }
        this.#privacyPoolsExtraEntropy = extraEntropy
        // A saved passphrase derives the key from the phrase alone
        if (seed?.isPassphraseNeeded && !shouldSavePassphrase)
          this.#privacyPoolsSeedPassphrase = seedPassphrase
        this.emitUpdate()
        this.#replyToRequest(requestId, undefined, { isWrongPassphrase: false })
      } catch (error: any) {
        this.#replyToRequest(requestId, error?.message || 'Setting the account up failed')
        this.#emitCaughtError(error, 'Setting the account up failed. Please try again.')
      }
    })()
    await this.#privacyPoolsPromise
  }

  /**
   * The passphrase the user entered for the account to add's recovery phrase, when it isn't
   * saved - adding the account keeps its key, as the phrase alone can't derive it.
   */
  getPrivacyPoolsSeedPassphrase() {
    return this.#privacyPoolsSeedPassphrase
  }

  /**
   * Called once the new recovery phrase of the account to add is stored, ahead of the account:
   * adding it again, after a failure, reuses the phrase rather than look for the temp seed.
   */
  onPrivacyPoolsAccountSeedStored(seedId: string) {
    if (!this.privacyPoolsAccountToAdd?.isNewSeed) return

    this.privacyPoolsAccountToAdd = {
      isNewSeed: false,
      seedId,
      label: this.privacyPoolsAccountToAdd.label
    }
  }

  async #preparePrivacyPoolsAccount(requestId?: string) {
    if (!this.privacyPoolsInitParams) return

    const abortController = new AbortController()
    this.#privacyPoolsAbortController = abortController
    try {
      const accountToAdd = await this.#onPreparePrivacyPoolsAccount({
        seedId: this.privacyPoolsInitParams.seedId,
        extraEntropy: this.#privacyPoolsExtraEntropy,
        signal: abortController.signal
      })
      // Reset meanwhile - the user left the flow
      if (!accountToAdd || abortController.signal.aborted) {
        if (accountToAdd?.isNewSeed) this.#keystore.deleteTempSeed()
        this.#replyToRequest(requestId, 'The account is no longer being added')
        return
      }

      this.privacyPoolsAccountToAdd = accountToAdd
      this.emitUpdate()
      this.#replyWithPreparedCount(requestId)
    } catch (error: any) {
      this.#replyToRequest(requestId, error?.message || 'Preparing the account failed')
      this.#emitCaughtError(error, 'Preparing the account failed. Please try again.')
    }
  }

  /**
   * Drops the changes made to the selection since it was last prepared - all of it when
   * nothing is prepared - so leaving the picker for the personalize step keeps the
   * selection in line with the accounts shown there. That includes the derivation path
   * the selection was made on.
   */
  resetAccountsSelection() {
    this.selectedAccountsFromCurrentSession = [...this.#preparedSelection]
    this.readyToRemoveAccounts = [...this.#preparedAccountsToRemove]
    if (this.#preparedHdPathTemplate && this.#preparedHdPathTemplate !== this.hdPathTemplate) {
      this.hdPathTemplate = this.#preparedHdPathTemplate
      // The page was derived on the other path, so the picker derives it again
      this.#derivedAccounts = []
      this.#linkedAccounts = []
    }

    this.emitUpdate()
  }

  async setHDPathTemplateAndPage({
    hdPathTemplate,
    page = this.page
  }: {
    hdPathTemplate: HD_PATH_TEMPLATE_TYPE
    page: number
  }) {
    const arePropsUnchanged = this.hdPathTemplate === hdPathTemplate && page === this.page
    if (arePropsUnchanged) return

    this.hdPathTemplate = hdPathTemplate
    // Reset the currently selected accounts, because for the keys of these
    // accounts, as of v4.32.0, we don't store their hd path. When import
    // completes, only the latest hd path of the controller is stored.
    this.selectedAccountsFromCurrentSession = []
    this.#derivedAccounts = []

    this.emitUpdate()

    await this.setPage({
      page,
      shouldGetAccountsUsedOnNetworks: DEFAULT_SHOULD_GET_ACCOUNTS_USED_ON_NETWORKS,
      shouldSearchForLinkedAccounts: DEFAULT_SHOULD_SEARCH_FOR_LINKED_ACCOUNTS
    })
  }

  #getAccountKeys(account: Account, accountsOnPageWithThisAcc: AccountOnPage[]) {
    // should never happen
    if (accountsOnPageWithThisAcc.length === 0) {
      const message = `accountPicker: account ${account.addr} was not found in the accountsOnPage.`
      this.emitError({ message, level: 'silent', error: new Error(message) })

      return []
    }

    // Case 1: The account is a EOA
    const isBasicAcc = !isSmartAccount(account)
    // The key of the EOA is the EOA itself
    if (isBasicAcc) return accountsOnPageWithThisAcc

    // Case 2: The account is a Smart account, but not a linked one
    const isSmartAccountAndNotLinked =
      isSmartAccount(account) &&
      accountsOnPageWithThisAcc.length === 1 &&
      accountsOnPageWithThisAcc[0]?.isLinked === false

    if (isSmartAccountAndNotLinked) {
      // The key of the smart account is the EOA on the same slot
      // that is explicitly derived for a smart account key only.
      const basicAccOnThisSlotDerivedForSmartAccKey = this.#derivedAccounts.find(
        (a) =>
          a.slot === accountsOnPageWithThisAcc[0]?.slot &&
          !isSmartAccount(a.account) &&
          isDerivedForSmartAccountKeyOnly(a.index)
      )

      return basicAccOnThisSlotDerivedForSmartAccKey
        ? [basicAccOnThisSlotDerivedForSmartAccKey]
        : []
    }

    // Case 3: The account is a smart account (v1 or v2) and a linked one.
    // Since it's found as linked, the key(s) must be one or more of the EOAs
    // derived, because linked accounts are searched on the EOAs only.
    return this.#derivedAccounts
      .filter((a) => !isSmartAccount(a.account))
      .filter((a) => account.associatedKeys.includes(a.account.addr))
  }

  selectAccount(_account: Account | AccountWithNetworkMeta) {
    if (!this.isInitialized) return this.#throwNotInitialized()
    if (!this.keyIterator) return this.#throwMissingKeyIterator()

    const account =
      'usedOnNetworks' in _account
        ? // destructure and re-build to remove the `usedOnNetworks` property
          (({ usedOnNetworks, ...rest }) => ({ ...rest }))(_account)
        : _account

    // Needed, because linked accounts could have multiple keys (EOAs),
    // and therefore - same linked account could be found on different slots.
    const accountsOnPageWithThisAcc = this.accountsOnPage.filter(
      (accOnPage) => accOnPage.account.addr === account.addr
    )
    const accountKeys = this.#getAccountKeys(account, accountsOnPageWithThisAcc)
    if (!accountKeys.length)
      return this.emitError({
        level: 'major',
        message: `Selecting ${account.addr} account failed because the details for this account are missing. Please try again or contact support if the problem persists.`,
        error: new Error(
          `Trying to select ${account.addr} account, but this account was not found in the accountsOnPage or it's keys were not found.`
        )
      })

    const nextSelectedAccount = {
      account,
      // If the account has more than 1 key, it is for sure linked account,
      // since EOAs have only 1 key and smart accounts with more than
      // one key present should always be found as linked accounts anyways.
      isLinked: accountKeys.length > 1,
      accountKeys: accountKeys.map((a) => ({
        addr: a.account.addr,
        slot: a.slot,
        index: a.index
      }))
    }

    const accountExists = this.selectedAccountsFromCurrentSession.some(
      (x) => x.account.addr === nextSelectedAccount.account.addr
    )
    if (!accountExists) this.selectedAccountsFromCurrentSession.push(nextSelectedAccount)
    this.readyToRemoveAccounts = this.readyToRemoveAccounts.filter(
      (a) => a.addr !== nextSelectedAccount.account.addr
    )

    this.emitUpdate()
  }

  deselectAccount(account: Account) {
    if (!this.isInitialized) return this.#throwNotInitialized()
    if (!this.keyIterator) return this.#throwMissingKeyIterator()

    if (!this.selectedAccounts.find((x) => x.account.addr === account.addr)) return

    this.selectedAccountsFromCurrentSession = this.selectedAccountsFromCurrentSession.filter(
      (a) => a.account.addr !== account.addr
    )
    const accountInAlreadyAddedAccounts = this.#alreadyImportedAccounts.find(
      (a) => a.addr === account.addr
    )

    if (accountInAlreadyAddedAccounts) {
      const accountInReadyToRemoveAccounts = this.readyToRemoveAccounts.find(
        (a) => a.addr === account.addr
      )
      if (!accountInReadyToRemoveAccounts) this.readyToRemoveAccounts.push(account)
    }
    this.emitUpdate()
  }

  /**
   * For internal keys only! Returns the ready to be added internal (private)
   * keys of the currently selected accounts.
   */
  retrieveInternalKeysOfSelectedAccounts(
    selectedAccounts: SelectedAccountForImport[] = this.selectedAccountsFromCurrentSession,
    hdPathTemplate: HD_PATH_TEMPLATE_TYPE | undefined = this.hdPathTemplate
  ) {
    if (!hdPathTemplate) {
      this.#throwMissingHdPath()
      return []
    }

    if (!this.keyIterator?.retrieveInternalKeys) {
      this.#throwMissingKeyIteratorRetrieveInternalKeysMethod()
      return []
    }

    return this.keyIterator?.retrieveInternalKeys(
      selectedAccounts,
      hdPathTemplate,
      this.#keystore.keys
    )
  }

  async setPage({
    page = this.page,
    pageSize,
    shouldSearchForLinkedAccounts,
    shouldGetAccountsUsedOnNetworks
  }: {
    page: number
    pageSize?: number
    shouldSearchForLinkedAccounts?: boolean
    shouldGetAccountsUsedOnNetworks?: boolean
  }): Promise<void> {
    if (!this.isInitialized) return this.#throwNotInitialized()
    if (!this.keyIterator) return this.#throwMissingKeyIterator()

    // The page was loaded without data the caller now asks for (e.g. the personalize step
    // loads it without the linked accounts, then the user opens the picker), so it loads again
    const isMissingRequestedData =
      (!!shouldSearchForLinkedAccounts && !this.shouldSearchForLinkedAccounts) ||
      (!!shouldGetAccountsUsedOnNetworks && !this.shouldGetAccountsUsedOnNetworks)

    if (shouldSearchForLinkedAccounts !== undefined) {
      this.shouldSearchForLinkedAccounts = shouldSearchForLinkedAccounts
    }

    if (shouldGetAccountsUsedOnNetworks !== undefined) {
      this.shouldGetAccountsUsedOnNetworks = shouldGetAccountsUsedOnNetworks
    }

    if (pageSize && pageSize !== this.pageSize) {
      this.pageSize = pageSize
      this.page = page
    } else if (page === this.page && this.#derivedAccounts.length && !isMissingRequestedData) return

    const requestId = ++this.#setPageRequestId
    this.page = page
    this.pageError = null
    this.#derivedAccounts = []
    this.#linkedAccounts = []
    this.accountsLoading = true
    this.smartAccountsLoading = false
    this.networksWithAccountStateError = []
    this.linkedAccountsLoading = false
    this.emitUpdate()

    if (page <= 0) {
      this.pageError = `Unexpected page was requested (page ${page}). Please try again or contact support for help.`
      this.page = DEFAULT_PAGE // fallback to the default (initial) page
      this.accountsLoading = false
      this.emitUpdate()
      return
    }

    try {
      const derivedAccounts = await this.#deriveAccounts({
        shouldRetrieveSmartAccountIndices: false
      })

      if (this.#isSetPageRequestCancelled(requestId, page)) return

      this.#derivedAccounts = derivedAccounts

      // Since v4.31.0, do not retrieve smart accounts for the private key
      // type. That's because we can't use the common derivation offset
      // (SMART_ACCOUNT_SIGNER_KEY_DERIVATION_OFFSET), and deriving smart
      // accounts out of the private key (with another approach - salt and
      // extra entropy) was creating confusion.
      //
      // + no smart accounts for QR wallets. Reasons:
      // - some hws sign only if the signer is imported
      // - we are generally moving in another direction
      const shouldRetrieveSmartAccountIndices =
        this.keyIterator.subType !== 'private-key' && this.type !== 'qr'

      if (shouldRetrieveSmartAccountIndices) {
        // Basic accounts are ready to use while smart accounts are retrieved
        // from their dedicated derivation indices in a second request.
        this.accountsLoading = false
        this.smartAccountsLoading = true
        this.emitUpdate()

        const basicAccountsUsedOnNetworksPromise = this.#getAndSetAccountsUsedOnNetworks({
          accounts: derivedAccounts,
          requestId,
          page
        })
        const smartAccountsPromise = this.#deriveAccounts({
          shouldRetrieveSmartAccountIndices: true
        })
          .then(async (smartAccounts) => {
            if (this.#isSetPageRequestCancelled(requestId, page)) return

            this.#derivedAccounts = [...this.#derivedAccounts, ...smartAccounts]
            this.smartAccountsLoading = false
            this.emitUpdate()

            await this.#getAndSetAccountsUsedOnNetworks({
              accounts: smartAccounts,
              requestId,
              page
            })
          })
          .catch((error: unknown) => {
            if (this.#isSetPageRequestCancelled(requestId, page)) return

            const message =
              'We could not finish loading smart accounts. You can still import the accounts already shown.'
            this.smartAccountsLoading = false
            this.emitError({
              error: error instanceof Error ? error : new Error(message),
              message,
              level: 'minor',
              sendCrashReport: !(error instanceof ExternalSignerError)
            })
            this.emitUpdate()
          })

        await Promise.all([basicAccountsUsedOnNetworksPromise, smartAccountsPromise])
      } else {
        // The used on information is not critical. Allow the user to proceed after
        // 1 second. It will get populated in the background.
        const minWaitTimeout = setTimeout(() => {
          if (this.#isSetPageRequestCancelled(requestId, page)) return

          this.accountsLoading = false
          this.emitUpdate()
        }, 1000)

        await this.#getAndSetAccountsUsedOnNetworks({
          accounts: derivedAccounts,
          requestId,
          page
        })

        clearTimeout(minWaitTimeout)

        if (this.#isSetPageRequestCancelled(requestId, page)) return

        this.accountsLoading = false
        this.emitUpdate()
      }

      if (this.keyIterator?.type === 'internal' && this.keyIterator?.subType === 'private-key') {
        const accountsOnPageWithoutTheLinked = this.accountsOnPage.filter((acc) => !acc.isLinked)
        const usedAccounts = accountsOnPageWithoutTheLinked.filter(
          (acc) =>
            acc.account.usedOnNetworks?.length &&
            acc.importStatus !== ImportStatus.ImportedWithTheSameKeys
        )

        // Preselect every used account on the page (except the linked ones and the ones already
        // in the wallet with this key, which would only be added again). Each private key gets
        // its own account, so an unused key is not selected just because another one on the
        // same page (bulk import) is used.
        usedAccounts.forEach((acc) => this.selectAccount(acc.account))
      }
    } catch (e: any) {
      if (this.#isSetPageRequestCancelled(requestId, page)) return
      const fallbackMessage = `Failed to retrieve accounts on page ${this.page}. Please try again or contact support for assistance. Error details: ${e?.message}.`
      this.#setPageRequestId++
      this.accountsLoading = false
      this.smartAccountsLoading = false
      this.pageError = e instanceof ExternalSignerError ? e.message : fallbackMessage
      this.emitUpdate()
      return
    }

    if (this.#isSetPageRequestCancelled(requestId, page)) return

    await this.findAndSetLinkedAccounts()
  }

  #updateStateWithTheLatestFromAccounts() {
    this.#alreadyImportedAccounts = [...this.#accounts.accounts]

    this.#derivedAccounts = this.#derivedAccounts.map((derivedAcc) => {
      const updatedAccount = this.#accounts.accounts.find(
        (acc) => acc.addr === derivedAcc.account.addr
      )

      if (updatedAccount) {
        return {
          ...derivedAcc,
          account: { ...derivedAcc.account, ...updatedAccount }
        }
      }

      return derivedAcc
    })

    const accountsAddr = this.#accounts.accounts.map((a) => a.addr)
    this.readyToRemoveAccounts = this.readyToRemoveAccounts.filter((a) =>
      accountsAddr.includes(a.addr)
    )

    this.emitUpdate()
  }

  /**
   * Prepares the selected accounts to be added: the personalize step shows them and
   * `addPreparedAccounts` adds them - nothing is written before. Built from the whole
   * selection each time, so going back to the picker to change it and preparing again is
   * all "add more accounts" takes.
   */
  prepareSelectedAccounts(requestId?: string) {
    if (!this.isInitialized) {
      this.#replyToRequest(requestId, 'The account picker is not initialized')
      return this.#throwNotInitialized()
    }

    this.#preparedSelection = [...this.selectedAccountsFromCurrentSession]
    this.#preparedAccountsToRemove = [...this.readyToRemoveAccounts]
    this.#preparedHdPathTemplate = this.hdPathTemplate
    this.readyToAddAccounts = this.#preparedSelection.map(({ account }, i) => {
      const alreadyImportedAcc = this.#alreadyImportedAccounts.find((a) => a.addr === account.addr)

      return {
        ...account,
        // Persist the already imported account preferences on purpose, otherwise,
        // re-importing the same account via different key type(s) would reset them.
        preferences: alreadyImportedAcc
          ? alreadyImportedAcc.preferences
          : getDefaultAccountPreferences(account.addr, this.#alreadyImportedAccounts, i)
      }
    })
    const keyType = this.type
    this.readyToUpdateKeysAccountAddrs = keyType
      ? this.#getAccountAddrsWithNewKeys(
          this.#preparedSelection.map(({ account, accountKeys }) => ({
            account,
            keys: accountKeys.map(({ addr }) => ({ addr, type: keyType }))
          }))
        )
      : []
    this.#readyToAddKeys = null
    this.#readyToAddSeeds = []
    this.#onPreparedAccountsAdded = undefined

    this.emitUpdate()
    this.#replyToRequest(requestId)
  }

  /**
   * Prepares accounts from a flow that has no key iterator (view-only, Safe, account
   * JSON, a sync), for the personalize step to show and `addPreparedAccounts` to add.
   * `onAdded` runs once they are added, for what the flow adds along with them. An account
   * the wallet has already keeps its name unless `shouldOverridePreferences` (a sync, where
   * the other device's name wins).
   */
  async prepareAccounts(
    {
      accounts,
      keys = { internal: [], external: [] },
      seeds = [],
      accountsToRemove = [],
      onAdded,
      shouldOverridePreferences = false
    }: {
      accounts: Account[]
      keys?: ReadyToAddKeys
      seeds?: SyncedSeed[]
      accountsToRemove?: Account[]
      onAdded?: () => Promise<void>
      shouldOverridePreferences?: boolean
    },
    requestId?: string
  ) {
    await this.reset()

    this.readyToAddAccounts = accounts.map((account) => {
      const alreadyImportedAcc = this.#accounts.accounts.find((a) => a.addr === account.addr)

      // Persist the already imported account preferences on purpose, like
      // `prepareSelectedAccounts` does. Adding the account again keeps them, so the
      // personalize step would otherwise show a default name the account never gets.
      // Overridden ones are saved on adding (see `#addPreparedAccounts`).
      return alreadyImportedAcc && !shouldOverridePreferences
        ? { ...account, preferences: alreadyImportedAcc.preferences }
        : account
    })
    this.readyToRemoveAccounts = accountsToRemove
    this.#preparedAccountsToRemove = accountsToRemove
    const preparedKeys = [...keys.internal, ...keys.external]
    this.readyToUpdateKeysAccountAddrs = this.#getAccountAddrsWithNewKeys(
      accounts.map((account) => ({
        account,
        keys: preparedKeys.filter(({ addr }) => account.associatedKeys.includes(addr))
      }))
    )
    this.#readyToAddKeys = keys
    this.#readyToAddSeeds = seeds
    this.#onPreparedAccountsAdded = onAdded
    this.#preparedSelection = []

    this.emitUpdate()
    this.#replyToRequest(requestId)
  }

  /**
   * Adds the prepared accounts - with the names (preferences) the user gave them - and
   * their keys, removes the accounts to remove, and resets the picker: the flow is done.
   * Replies to `requestId` once everything is written.
   */
  async addPreparedAccounts(
    preferences: { addr: Account['addr']; preferences: AccountPreferences }[] = [],
    requestId?: string
  ) {
    this.addAccountsPromise = this.#addPreparedAccounts(preferences).finally(() => {
      this.addAccountsPromise = undefined
    })

    try {
      await this.addAccountsPromise
    } catch (error: any) {
      this.addAccountsStatus = 'INITIAL'
      this.emitUpdate()
      this.#replyToRequest(requestId, error?.message || 'Adding the accounts failed')
      this.#emitCaughtError(error, 'Adding the accounts failed. Please try again.')
      return
    }

    await this.reset()
    this.#replyToRequest(requestId)
  }

  async #addPreparedAccounts(
    preferences: { addr: Account['addr']; preferences: AccountPreferences }[]
  ) {
    this.addAccountsStatus = 'LOADING'
    await this.forceEmitUpdate()

    const preferencesByAddr = new Map(preferences.map((p) => [p.addr, p.preferences]))
    const accounts = this.readyToAddAccounts.map((account) => ({
      ...account,
      preferences: preferencesByAddr.get(account.addr) || account.preferences
    }))
    // Adding keeps the preferences of an account already in the wallet, so the ones the
    // user changed on the personalize step (or a sync brought) are saved separately
    const renamedImportedAccounts = accounts.filter(({ addr, preferences }) => {
      const importedAcc = this.#accounts.accounts.find((a) => a.addr === addr)

      return (
        !!importedAcc &&
        (importedAcc.preferences.label !== preferences.label ||
          importedAcc.preferences.pfp !== preferences.pfp)
      )
    })

    await this.#onAddPreparedAccounts({
      accounts,
      keys: this.#readyToAddKeys || this.#getKeysOfPreparedSelection(),
      seeds: this.#readyToAddSeeds,
      accountsToRemove: this.#preparedAccountsToRemove,
      hdPathTemplate: this.#preparedHdPathTemplate
    })

    if (renamedImportedAccounts.length) {
      await this.#accounts.updateAccountPreferences(
        renamedImportedAccounts.map(({ addr, preferences }) => ({ addr, preferences }))
      )
    }
    await this.#onPreparedAccountsAdded?.()

    this.addAccountsStatus = 'SUCCESS'
    await this.forceEmitUpdate()
  }

  /**
   * The accounts the wallet has already, out of the given ones, that come with a key the
   * keystore doesn't hold. A key of another type for the same address counts as new, as it is
   * another way to sign.
   */
  #getAccountAddrsWithNewKeys(
    accountsWithKeys: { account: Account; keys: Pick<Key, 'addr' | 'type'>[] }[]
  ): Account['addr'][] {
    const isKeyStored = ({ addr, type }: Pick<Key, 'addr' | 'type'>) =>
      this.#keystore.keys.some((key) => key.addr === addr && key.type === type)

    return accountsWithKeys
      .filter(
        ({ account, keys }) =>
          this.#accounts.accounts.some(({ addr }) => addr === account.addr) &&
          keys.some((key) => !isKeyStored(key))
      )
      .map(({ account }) => account.addr)
  }

  /**
   * The keys of the prepared accounts, derived only now as internal ones are private. On the
   * path they were prepared on, whatever path the picker has been switched to since.
   */
  #getKeysOfPreparedSelection(): ReadyToAddKeys {
    if (!this.keyIterator) return { internal: [], external: [] }

    if (this.type === 'internal') {
      return {
        internal: this.retrieveInternalKeysOfSelectedAccounts(
          this.#preparedSelection,
          this.#preparedHdPathTemplate
        ),
        external: []
      }
    }

    // PQ1 keys are never derived here: PQ1 has no key iterator (see `Pq1ExternalKey`)
    const keyType = this.type as HdExternalKey['type']

    const signer = this.#externalSignerControllers[keyType]

    const masterFingerprint = this.#externalSignerControllers.qr?.masterFingerprint || ''

    const nfcWalletType = this.#externalSignerControllers.nfc?.nfcWalletType

    const hdPathTemplate = this.#preparedHdPathTemplate as HD_PATH_TEMPLATE_TYPE

    const external = this.#preparedSelection.flatMap(({ account, accountKeys }) =>
      accountKeys.map(({ addr, index }, i) => ({
        addr,
        type: keyType,
        label: `${HARDWARE_WALLET_DEVICE_NAMES[keyType]} ${
          getExistingKeyLabel(this.#keystore.keys, addr, keyType as Key['type']) ||
          getDefaultKeyLabel(
            this.#keystore.keys.filter((key) => account.associatedKeys.includes(key.addr)),
            i
          )
        }`,
        dedicatedToOneSA: isDerivedForSmartAccountKeyOnly(index),
        meta: {
          deviceId: signer?.deviceId || '',
          deviceModel: signer?.deviceModel || '',
          // always defined in the case of external keys
          hdPathTemplate,
          ...(keyType === 'qr'
            ? {
                masterFingerprint
              }
            : {}),
          ...(keyType === 'nfc'
            ? {
                nfcWalletType
              }
            : {}),
          index,
          createdAt: new Date().getTime()
        }
      }))
    )

    return { internal: [], external }
  }

  /**
   * Replies to the UI request behind a call (if there is one), so the UI can await it
   * instead of watching a transient status.
   */
  #replyToRequest(requestId?: string, error?: string, res?: unknown) {
    if (!requestId) return

    this.#sendUiMessage(error ? { requestId, ok: false, error } : { requestId, ok: true, res })
  }

  /**
   * Replies to the UI request with the number of prepared accounts, which the UI waits to see
   * in its state - the reply can arrive before the update that carries them.
   */
  #replyWithPreparedCount(requestId?: string) {
    if (!requestId) return

    const preparedCount = this.readyToAddAccounts.length + (this.privacyPoolsAccountToAdd ? 1 : 0)
    this.#sendUiMessage({ requestId, ok: true, res: preparedCount })
  }

  #emitCaughtError(error: any, fallbackMessage: string) {
    if (error instanceof EmittableError) {
      this.emitError(error)
      return
    }

    this.emitError({ level: 'major', message: fallbackMessage, error })
  }

  async selectNextAccount() {
    if (!this.isInitialized) return this.#throwNotInitialized()
    if (!this.keyIterator) return this.#throwMissingKeyIterator()

    this.selectNextAccountStatus = 'LOADING'
    await this.forceEmitUpdate()

    let currentPage: number = this.page
    let nextAccount: AccountWithNetworkMeta | undefined
    const maxPages = 10000 // limit, acts as a safeguard to prevent infinite loops

    while (currentPage <= maxPages) {
      // A reset mid-search (the user left the flow) un-initializes the picker. Without
      // this, every remaining page would fail and emit a "not initialized" error.
      if (!this.isInitialized) break

      // TODO: Flag that excludes getting smart account key addresses
      // Load the accounts for the current page

      await this.setPage({
        page: currentPage,
        pageSize: this.pageSize,
        shouldGetAccountsUsedOnNetworks: false,
        shouldSearchForLinkedAccounts: false
      })
      if (this.pageError) {
        throw new EmittableError({
          message: this.pageError,
          level: 'major',
          error: new Error(this.pageError)
        })
      }

      nextAccount = this.accountsOnPage.find(isNewBasicAccount)?.account

      if (nextAccount) {
        this.selectAccount(nextAccount)
        break
      }

      // A key iterator with a limited number of keys (e.g. a list of private keys) returns an
      // empty page after its last key, so there is no next account to look for
      if (!this.accountsOnPage.length) break

      // If no account found on the page, move to the next page
      currentPage++
    }

    // Should never happen, unless every key of a key iterator with a limited number
    // of keys (e.g. a list of private keys) is already imported
    if (!nextAccount && this.isInitialized && this.keyIterator?.keysCount === undefined) {
      const message = 'accountPicker: selectNextAccount called, but no next account found.'
      this.emitError({ message, level: 'silent', error: new Error(message) })
    }

    this.selectNextAccountStatus = 'SUCCESS'
    await this.forceEmitUpdate()

    this.selectNextAccountStatus = 'INITIAL'
    await this.forceEmitUpdate()
  }

  /**
   * Selects every account that is not imported yet, out of a key iterator with
   * a limited number of keys (e.g. a list of private keys), all loaded on one page.
   */
  async #selectAllNewAccounts(keysCount: number) {
    await this.setPage({
      page: DEFAULT_PAGE,
      pageSize: keysCount,
      shouldGetAccountsUsedOnNetworks: false,
      shouldSearchForLinkedAccounts: false
    })
    if (this.pageError) {
      throw new EmittableError({
        message: this.pageError,
        level: 'major',
        error: new Error(this.pageError)
      })
    }

    this.accountsOnPage
      .filter(isNewBasicAccount)
      .forEach(({ account }) => this.selectAccount(account))
  }

  removeNetworkData(chainId: bigint) {
    this.networksWithAccountStateError = this.networksWithAccountStateError.filter(
      (n) => n !== chainId
    )
    this.emitUpdate()
  }

  #isSetPageRequestCancelled(requestId: number, page: number) {
    return requestId !== this.#setPageRequestId || page !== this.page || !this.isInitialized
  }

  async #deriveAccounts({
    shouldRetrieveSmartAccountIndices
  }: {
    shouldRetrieveSmartAccountIndices: boolean
  }): Promise<DerivedAccount[]> {
    // Should never happen, because before the #deriveAccounts method gets
    // called - there is a check if the keyIterator exists.
    if (!this.keyIterator) {
      const message = 'accountPicker: #deriveAccounts called, but keyIterator was missing'
      this.emitError({ message, level: 'silent', error: new Error(message) })

      return []
    }

    const startIdx = (this.page - 1) * this.pageSize
    const endIdx = (this.page - 1) * this.pageSize + (this.pageSize - 1)
    const indexOffset = shouldRetrieveSmartAccountIndices
      ? SMART_ACCOUNT_SIGNER_KEY_DERIVATION_OFFSET
      : 0
    const retrievedKeys = await this.keyIterator.retrieve(
      [{ from: startIdx + indexOffset, to: endIdx + indexOffset }],
      this.hdPathTemplate
    )

    if (!shouldRetrieveSmartAccountIndices) {
      return retrievedKeys.map((basicAccKey, index) => {
        const slot = startIdx + index + 1
        const account = getBasicAccount(basicAccKey, this.#alreadyImportedAccounts)

        return { account, isLinked: false, slot, index: slot - 1 }
      })
    }

    const accounts: DerivedAccountWithoutNetworkMeta[] = []

    const smartAccountsPromises: Promise<DerivedAccountWithoutNetworkMeta | null>[] = []
    // Replace the parallel getKeys with foreach to prevent issues with Ledger,
    // which can only handle one request at a time.

    for (const [index, smartAccKey] of retrievedKeys.entries()) {
      const slot = startIdx + (index + 1)
      const indexWithOffset = slot - 1 + SMART_ACCOUNT_SIGNER_KEY_DERIVATION_OFFSET

      // The derived EOA (basic) account which is the key for the smart account
      const account = getBasicAccount(smartAccKey, this.#alreadyImportedAccounts)
      accounts.push({ account, isLinked: false, slot, index: indexWithOffset })

      // Derive the Ambire (smart) account
      smartAccountsPromises.push(
        getSmartAccount(
          [{ addr: smartAccKey, hash: dedicatedToOneSAPriv }],
          this.#alreadyImportedAccounts
        )
          .then((smartAccount) => ({
            account: smartAccount,
            isLinked: false,
            slot,
            index: slot - 1
          }))
          // If the error isn't caught here and the promise is rejected, Promise.all
          // will be rejected entirely.
          .catch(() => {
            // No need for emitting an error here, because a relevant error is already
            // emitted in the method #getAccountsUsedOnNetworks
            return null
          })
      )

      // Yield to event loop to keep UI responsive

      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    const unfilteredSmartAccountsList = await Promise.all(smartAccountsPromises)
    const smartAccounts = unfilteredSmartAccountsList.filter(
      (x) => x !== null
    ) as DerivedAccountWithoutNetworkMeta[]

    accounts.push(...smartAccounts)

    return accounts
  }

  async #getAccountsUsedOnNetworks({
    accounts,
    page
  }: {
    accounts: DerivedAccountWithoutNetworkMeta[]
    page: number
  }): Promise<DerivedAccount[]> {
    if (!this.shouldGetAccountsUsedOnNetworks) {
      return accounts.map((a) => ({ ...a, account: { ...a.account, usedOnNetworks: null } }))
    }

    const accountsObj: { [key: Account['addr']]: DerivedAccount } = Object.fromEntries(
      accounts.map((a) => [a.account.addr, { ...a, account: { ...a.account, usedOnNetworks: [] } }])
    )

    const enabledNetworks = this.#networks.networks
    const accountsList = accounts.map((acc) => acc.account)
    const promises = enabledNetworks.map(async (network) => {
      const chainId = network.chainId.toString()
      const provider = this.#providers.providers[chainId]
      if (!provider) return

      const accountState = await getAccountState(
        provider,
        network,
        accountsList,
        this.#keystore.keys
      ).catch(() => {
        if (this.page !== page) return
        if (this.networksWithAccountStateError.includes(BigInt(chainId))) return
        this.networksWithAccountStateError.push(BigInt(chainId))
      })

      if (!accountState) return

      accountState.forEach((acc: AccountOnchainState) => {
        const isUsedOnThisNetwork =
          // Known limitation: checks only the native token balance. If this
          // account has any other tokens than native ones, this check will
          // fail to detect that the account was used on this network.
          acc.balance > BigInt(0) ||
          (acc.isEOA
            ? [acc.nonce, acc.eoaNonce].some((nonce) => (nonce || BigInt(0)) > BigInt(0)) ||
              (acc.erc4337Nonce !== MAX_UINT256 && acc.erc4337Nonce !== BigInt(0))
            : // For smart accounts, check for 'isDeployed' instead because in
              // the erc-4337 scenario many cases might be missed with checking
              // the `acc.nonce`. For instance, `acc.nonce` could be 0, but user
              // might be actively using the account. This is because in erc-4337,
              // we use the entry point nonce. However, detecting the entry point
              // nonce is also not okay, because for various cases we do not use
              // sequential nonce - i.e., the entry point nonce could still be 0,
              // but the account is deployed. So the 'isDeployed' check is the
              // only reliable way to detect if account is used on network.
              acc.isDeployed)

        const accObj = accountsObj[acc.accountAddr]
        if (isUsedOnThisNetwork && accObj) {
          if (!accObj.account.usedOnNetworks) accObj.account.usedOnNetworks = []

          accObj.account.usedOnNetworks.push(network)
        }
      })
    })

    await Promise.all(promises)

    const finalAccountsWithNetworksArray = Object.values(accountsObj)

    // Optimize the sort by caching network indices
    const networkIndexMap: { [chainId: string]: number } = {}
    this.#networks.networks.forEach((network, index) => {
      networkIndexMap[network.chainId.toString()] = index
    })

    const sortedAccountsWithNetworksArray = finalAccountsWithNetworksArray.sort((a, b) => {
      const getMinIndex = (acc: DerivedAccount) => {
        const chainIds = (acc.account.usedOnNetworks || []).map((n) => n.chainId.toString())
        if (chainIds.length === 0) return Infinity
        return Math.min(...chainIds.map((id) => networkIndexMap[id] ?? Infinity))
      }

      const networkIndexA = getMinIndex(a)
      const networkIndexB = getMinIndex(b)
      return networkIndexA - networkIndexB
    })

    return sortedAccountsWithNetworksArray
  }

  async #getAndSetAccountsUsedOnNetworks({
    accounts,
    requestId,
    page
  }: {
    accounts: DerivedAccountWithoutNetworkMeta[]
    requestId: number
    page: number
  }) {
    const accountsWithUsedOn = await this.#getAccountsUsedOnNetworks({ accounts, page })

    if (this.#isSetPageRequestCancelled(requestId, page)) return

    const accountsWithUsedOnByAddress = new Map(
      accountsWithUsedOn.map((account) => [account.account.addr, account])
    )
    this.#derivedAccounts = this.#derivedAccounts.map(
      (account) => accountsWithUsedOnByAddress.get(account.account.addr) ?? account
    )
    this.emitUpdate()
  }

  /**
   * Guard to ensure we only proceed with data that matches the current page and
   * that the operation hasn't been cancelled via reset().
   * Similar to #isQuoteIdObsoleteAfterAsyncOperation in SwapAndBridgeController.
   */
  #isFindAndSetLinkedAccountsCancelled(
    calledForPage: number,
    calledForAbortController: AbortController | undefined
  ): boolean {
    return calledForAbortController?.signal.aborted || calledForPage !== this.page
  }

  async #findAndSetLinkedAccounts({ accounts }: { accounts: Account[] }) {
    if (!this.shouldSearchForLinkedAccounts) return
    if (this.#featureFlags?.isFeatureEnabled('ambireSmartAccounts') === false) return

    if (accounts.length === 0) return

    // Cache the page and the abort controller at the start to use throughout
    // the operation, even if reset() clears them mid-process
    const calledForPage = this.page
    const calledForAbortController = this.#findAndSetLinkedAccountsAbortController

    this.linkedAccountsLoading = true
    this.linkedAccountsError = ''
    this.emitUpdate()

    const ambireLinkedAccData = await getRelayerLinkedAccounts(accounts, this.#callRelayer)
    if (ambireLinkedAccData.errorMessage) {
      this.linkedAccountsError = ambireLinkedAccData.errorMessage
    }
    const ambireLinkedAccounts = ambireLinkedAccData.linkedAccounts

    if (this.#isFindAndSetLinkedAccountsCancelled(calledForPage, calledForAbortController)) return

    const linkedAccounts: { account: Account; isLinked: boolean }[] = Object.keys(
      ambireLinkedAccounts
    ).flatMap((addr: string) => {
      // In extremely rare cases, on the Relayer, the identity data could be
      // missing in the identities table but could exist in the logs table.
      // When this happens, the account data will be `null`.
      const ambireLinkedAccount = ambireLinkedAccounts[addr]
      if (!ambireLinkedAccount) {
        // Same error for both cases, because most prob
        this.emitError({
          level: 'minor',
          message: `The address ${addr} is not linked to an Ambire account. Please try again later or contact support if the problem persists.`,
          error: new Error(
            `The address ${addr} is not linked to an Ambire account. This could be because the identity data is missing in the identities table but could exist in the logs table.`
          )
        })

        return []
      }

      const { factoryAddr, bytecode, salt, associatedKeys } = ambireLinkedAccount
      // Checks whether the account.addr matches the addr generated from the
      // factory. Should never happen, but could be a possible attack vector.
      const isInvalidAddress =
        getCreate2Address(factoryAddr, salt, keccak256(bytecode)).toLowerCase() !==
        addr.toLowerCase()
      if (isInvalidAddress) {
        const message = `The address ${addr} can't be verified to be a smart account address.`
        this.emitError({ level: 'minor', message, error: new Error(message) })

        return []
      }

      const existingAccount = this.#alreadyImportedAccounts.find((acc) => acc.addr === addr)
      return [
        {
          account: {
            addr,
            associatedKeys: Object.keys(associatedKeys),
            initialPrivileges: ambireLinkedAccount.initialPrivilegesAddrs.map((address: string) => [
              address,
              // this is a default privilege hex we add on account creation
              '0x0000000000000000000000000000000000000000000000000000000000000001'
            ]),
            creation: {
              factoryAddr,
              bytecode,
              salt
            },
            preferences: {
              label: existingAccount?.preferences.label || DEFAULT_ACCOUNT_LABEL,
              pfp: existingAccount?.preferences?.pfp || addr
            }
          },
          isLinked: true
        }
      ]
    })

    // Check if operation was aborted or page changed
    if (this.#isFindAndSetLinkedAccountsCancelled(calledForPage, calledForAbortController)) return

    this.#linkedAccounts = linkedAccounts

    this.#verifyLinkedAccounts()

    // The used on information is not critical. Allow the user to proceed after
    // 1 second. It will get popuplated in the background.
    const minWaitTimeout = setTimeout(() => {
      this.linkedAccountsLoading = false
      this.emitUpdate()
    }, 1000)

    const linkedAccountsWithNetworks = await this.#getAccountsUsedOnNetworks({
      accounts: linkedAccounts as any,
      page: calledForPage
    })

    if (minWaitTimeout) {
      clearTimeout(minWaitTimeout)
    }

    // Check if operation was aborted or page changed
    if (this.#isFindAndSetLinkedAccountsCancelled(calledForPage, calledForAbortController)) return

    this.#linkedAccounts = linkedAccountsWithNetworks
    this.linkedAccountsLoading = false
    this.emitUpdate()
  }

  async findAndSetLinkedAccounts() {
    // Abort any previous operation
    if (this.#findAndSetLinkedAccountsAbortController) {
      this.#findAndSetLinkedAccountsAbortController.abort()
    }

    // Create a new AbortController for this operation
    this.#findAndSetLinkedAccountsAbortController = new AbortController()

    this.findAndSetLinkedAccountsPromise = this.#findAndSetLinkedAccounts({
      accounts: this.#derivedAccounts
        .filter(
          (acc) =>
            // Since v4.60.0, linked accounts are searched for 1) EOAs
            // and 2) EOAs derived for Smart Account keys ONLY
            // (workaround so that the Relayer returns information if the Smart
            // Account with this key is used (with identity) or not).
            !isSmartAccount(acc.account) || isDerivedForSmartAccountKeyOnly(acc.index)
        )
        .map((acc) => acc.account)
    }).finally(() => {
      this.findAndSetLinkedAccountsPromise = undefined
      this.#findAndSetLinkedAccountsAbortController = undefined
    })
    await this.findAndSetLinkedAccountsPromise
  }

  async enableAmbireSmartAccountsAndRescan() {
    if (!this.#featureFlags) return

    await this.#featureFlags.setFeatureFlag('ambireSmartAccounts', true)
    this.#derivedAccounts = []
    await this.setPage({
      page: this.page,
      pageSize: this.pageSize,
      shouldSearchForLinkedAccounts: true,
      shouldGetAccountsUsedOnNetworks: true
    })
  }

  /**
   * The corresponding derived account for the linked accounts should always be found,
   * except when something is wrong with the data we have stored on the Relayer.
   * Also, could be an attack vector. So indicate to the user that something is wrong.
   */
  #verifyLinkedAccounts() {
    this.#linkedAccounts.forEach((linkedAcc) => {
      const correspondingDerivedAccount = this.#derivedAccounts.find((derivedAccount) =>
        linkedAcc.account.associatedKeys.includes(derivedAccount.account.addr)
      )

      // The `correspondingDerivedAccount` should always be found,
      // except something is wrong with the data we have stored on the Relayer
      if (!correspondingDerivedAccount) {
        this.emitError({
          level: 'major',
          message: `Something went wrong with finding the corresponding account in the associated keys of the linked account with address ${linkedAcc.account.addr}. Please start the process again. If the problem persists, contact support.`,
          error: new Error(
            `Something went wrong with finding the corresponding account in the associated keys of the linked account with address ${linkedAcc.account.addr}.`
          )
        })
      }
    })
  }

  #throwNotInitialized() {
    this.emitError({
      level: 'major',
      message:
        'Something went wrong with deriving the accounts. Please start the process again. If the problem persists, contact support.',
      error: new Error(
        'accountPicker: requested a method of the AccountPicker controller, but the controller was not initialized'
      )
    })
  }

  #throwMissingKeyIterator() {
    this.emitError({
      level: 'major',
      message:
        'Something went wrong with deriving the accounts. Please start the process again. If the problem persists, contact support.',
      error: new Error('accountPicker: missing keyIterator')
    })
  }

  #throwMissingKeyIteratorRetrieveInternalKeysMethod() {
    this.emitError({
      level: 'major',
      message:
        'Retrieving internal keys failed. Please try to start the process of selecting accounts again. If the problem persist, please contact support.',
      error: new Error('accountPicker: missing retrieveInternalKeys method')
    })
  }

  #throwMissingHdPath() {
    this.emitError({
      level: 'major',
      message:
        'The HD path template is missing. Please try to start the process of selecting accounts again. If the problem persist, please contact support.',
      error: new Error('accountPicker: missing hdPathTemplate')
    })
  }

  #debounceFunctionCalls(funcName: string, func: () => void, ms: number = 0) {
    if (this.#shouldDebounceFlags[funcName]) return
    this.#shouldDebounceFlags[funcName] = true

    setTimeout(() => {
      this.#shouldDebounceFlags[funcName] = false
      try {
        func()
      } catch (error: any) {
        this.emitError({
          level: 'minor',
          message: `The execution of ${funcName} in the AccountPickerController failed`,
          error
        })
      }
    }, ms)
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      // includes the getter in the stringified instance
      accountsOnPage: this.accountsOnPage,
      allKeysOnPage: this.allKeysOnPage,
      selectedAccounts: this.selectedAccounts,
      type: this.type,
      subType: this.subType,
      derivableHdPathTemplates: this.derivableHdPathTemplates,
      maxPage: this.maxPage
    }
  }
}

export default AccountPickerController
