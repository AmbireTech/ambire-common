import { DEFAULT_ACCOUNT_LABEL } from '../../consts/account'
import { BIP44_STANDARD_DERIVATION_TEMPLATE } from '../../consts/derivation'
import { FEATURE_FLAG_NAMES } from '../../consts/featureFlags'
import { IAccountPickerController } from '../../interfaces/accountPicker'
import { Dapp } from '../../interfaces/dapp'
import { Domains } from '../../interfaces/domains'
import { EmailVaultData } from '../../interfaces/emailVault'
import { IEventEmitterRegistryController, Statuses } from '../../interfaces/eventEmitter'
import { IKeystoreController, StoredKey } from '../../interfaces/keystore'
import { IStorageController, Storage, StorageProps } from '../../interfaces/storage'
import { getUniqueAccountsArray } from '../../libs/account/account'
import { indexRecipientsFromOps } from '../../libs/activity/sentToHistory'
import {
  getDappIdFromUrl,
  getDappNameFromId,
  normalizeDappConnection,
  normalizeHostname
} from '../../libs/dapps/helpers'
import { KeyIterator } from '../../libs/keyIterator/keyIterator'
import { LegacyTokenPreference } from '../../libs/portfolio/customToken'
import { isSortedUnique, toSortedUnique } from '../../libs/sortedList/sortedList'
import {
  getShouldMigrateKeystoreSeedsWithoutHdPath,
  migrateCustomTokens,
  migrateHiddenTokens,
  migrateNetworkPreferencesToNetworks
} from '../../libs/storage/storage'
import EventEmitter from '../eventEmitter/eventEmitter'

export const STATUS_WRAPPED_METHODS = {
  associateAccountKeysWithLegacySavedSeedMigration: 'INITIAL'
} as const

export class StorageController extends EventEmitter implements IStorageController {
  #storage: Storage

  // Holds the initial load promise, so that one can wait until it completes
  #storageMigrationsPromise: Promise<void>

  #storageUpdateQueue: Promise<void> = Promise.resolve()

  // In-memory copy of the `passedMigrations` storage value, read once at boot
  #passedMigrations: Set<string> = new Set()

  #associateAccountKeysWithLegacySavedSeedMigrationPassed: boolean = false

  statuses: Statuses<keyof typeof STATUS_WRAPPED_METHODS> = STATUS_WRAPPED_METHODS

  constructor(storage: Storage, eventEmitterRegistry?: IEventEmitterRegistryController) {
    super(eventEmitterRegistry)

    this.#storage = storage

    this.#storageMigrationsPromise = this.#loadMigrations()
  }

  async #markMigrationPassed(migrationKey: string) {
    this.#passedMigrations.add(migrationKey)
    await this.#storage.set('passedMigrations', [...this.#passedMigrations])
  }

  /**
   * Runs the storage migrations that are not recorded in `passedMigrations` yet.
   *
   * IMPORTANT: every migration must be safe to re-run. It can get skipped on a boot (an earlier
   * one failed), or interrupted halfway, and then run on a later boot against data the controllers
   * have been storing in the current shape in the meantime. So a migration must:
   * - check the shape of each record, not only the `passedMigrations` flag, and migrate only the
   *   records still in the legacy shape, leaving the rest untouched
   * - merge into the stored value instead of replacing it, and store nothing when the legacy data
   *   is missing (never write a default over the current data)
   * - order its writes so an interrupted run can be completed by the next one (e.g. store last
   *   whatever makes the legacy data impossible to recognize)
   * - be covered by tests running it on already-migrated data (nothing changes) and on a mix of
   *   legacy and current data (only the legacy records change)
   */
  async #loadMigrations() {
    try {
      this.#passedMigrations = new Set(await this.#storage.get('passedMigrations', []))

      // IMPORTANT: should be ordered by versions
      await this.#migrateNetworkPreferencesToNetworks() // As of version 4.24.0
      await this.#migrateAccountPreferencesToAccounts() // As of version 4.25.0
      await this.#migrateKeystoreSeedsWithoutHdPathTemplate() // As of version v4.33.0
      await this.#migrateKeyPreferencesToKeystoreKeys() // As of version v4.33.0
      await this.#migrateKeyMetaNullToKeyMetaCreatedAt() // As of version v4.33.0
      await this.#clearHumanizerMetaObjectFromStorage() // As of version v4.34.0
      await this.#migrateTokenPreferences() // As of version 4.51.0
      await this.#removeDappSessions() // As of version 4.55.0
      await this.#removeIsDefaultWalletStorageIfExist() // As of version 4.57.0
      await this.#removeOnboardingStateStorageIfExist() // As of version 4.59.0
      await this.#migrateNetworkIdToChainId()
      await this.#migrateAccountsCleanupUsedOnNetworks() // As of version 5.24.0
      await this.#migrateLegacyDappsToDappsV2() // As of version 5.30.0
      await this.#cleanObsoleteNewlyCreatedFlagOnAccounts() // As of version 5.30.0
      await this.#cleanupCashbackStatus() // As of version 5.32.0
      await this.#removeLegacyPhishingDetection() // As of version 5.32.0
      await this.#removeLegacyPhishingDetectionV2() // As of version 5.34.0
      await this.#cleanUpEmailVaultStorage() // As of version 5.33.5
      await this.#fixSelectedAccountDismissedBannerIdsType() // as of version 6.7.3
      await this.#migrateDappsAddConnectionSources() // As of v6.11.0
      await this.#migrateDomainsCacheToNames() // As of v6.14.0
      await this.#migrateDappsAddMissingIds() // As of v6.21.8
      await this.#removeFetchingDisabledSelectors() // As of v6.23.0
      await this.#indexSentToHistoryFromAccountsOps() // As of the accountsOps → IDB release
      await this.#sortPhishingLists() // As of the sorted phishing lists release
      await this.#removeTokenRecordsWithoutChainId() // As of the Manage Tokens crash fix
      await this.#removeErc7730RegistryCache() // As of the bundled ERC-7730 registry release
      await this.#removeClearSigningFeatureFlag() // As of the bundled ERC-7730 registry release
      // Runs before #removeUnknownFeatureFlags, which would drop the old names as unknown flags
      await this.#renameFeatureFlags() // As of the domains privacy opt-outs release
      await this.#removeUnknownFeatureFlags() // As of the MainController options release
      await this.#removePlainAmbireIcePairing() // As of the encrypted Ambire Ice pairings release
    } catch (error) {
      // Reported, because a failed migration skips all the ones after it on every start — and
      // the failure is invisible in the meantime, which for #indexSentToHistoryFromAccountsOps
      // means hasAccountOpsSentTo silently misses known recipients and every one warns as
      // first-time.
      this.emitError({
        level: 'silent',
        message: 'Some of your saved wallet data could not be updated to the latest version.',
        error: error instanceof Error ? error : new Error(`Storage migration error: ${error}`)
      })
    }
  }

  /**
   * The default value was mistakenly set to an empty array in a previous version, while it should have been an empty object.
   */
  async #fixSelectedAccountDismissedBannerIdsType() {
    const MIGRATION_KEY = 'fixSelectedAccountDismissedBannerIdsType'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const dismissedBannerIds = await this.#storage.get('selectedAccountDismissedBannerIds')

    if (dismissedBannerIds && Array.isArray(dismissedBannerIds)) {
      await this.#storage.set('selectedAccountDismissedBannerIds', {})
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 4.24.0, a new Network interface has been introduced,
  // that replaces the old NetworkDescriptor, NetworkPreference, and CustomNetwork.
  // Previously, only NetworkPreferences were stored, with other network properties
  // being calculated in a getter each time the networks were needed.
  // Now, all network properties are pre-calculated and stored in a structured format: { [key: NetworkId]: Network } in the storage.
  // This function migrates the data from the old NetworkPreferences to the new structure
  // to ensure compatibility and prevent breaking the extension after updating to v4.24.0
  /**
   * Seed sentToHistory.recipients from existing transaction history.
   *
   * hasAccountOpsSentTo answers "have I sent here before" and the address-poisoning lookalike
   * check from that index alone. It is only written on broadcast, so without this a user with
   * existing history starts empty — every known recipient reads as first-time and poisoning
   * warnings silently stop.
   *
   * Runs here rather than in ActivityController because migrations complete before any
   * controller reads, which is also the last moment accountsOps still holds the full history
   * in key-value storage: ActivityController moves it into IndexedDB during its own load.
   */
  async #indexSentToHistoryFromAccountsOps() {
    const MIGRATION_KEY = 'indexSentToHistoryFromAccountsOps'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const [accountsOps, sentToHistory] = await Promise.all([
      this.#storage.get('accountsOps', {}),
      this.#storage.get('sentToHistory', { domains: {}, recipients: {} })
    ])

    if (Object.keys(accountsOps).length) {
      indexRecipientsFromOps(sentToHistory, accountsOps)
      await this.#storage.set('sentToHistory', sentToHistory)
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  /**
   * Sorts the stored phishing lists, drops duplicates and lowercases the addresses. The
   * PhishingController keeps them in that shape so it can look entries up with a binary search
   * instead of building a Set on every load, but lists stored before that are in the relayer's
   * order - and lists stored before addresses were normalized may hold checksummed ones, which the
   * lowercased lookup never matches.
   *
   * Safe to re-run: lists already in that shape are left untouched, and nothing is stored when
   * there is no list yet (the PhishingController stores it in that shape).
   */
  async #sortPhishingLists() {
    const MIGRATION_KEY = 'sortPhishingLists'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const phishing = await this.#storage.get('phishing', null)
    const hasLists =
      !!phishing && Array.isArray(phishing.domains) && Array.isArray(phishing.addresses)
    const isInCurrentShape =
      hasLists &&
      isSortedUnique(phishing.domains) &&
      isSortedUnique(phishing.addresses) &&
      phishing.addresses.every((address) => address === address.toLowerCase())

    if (hasLists && !isInCurrentShape) {
      await this.#storage.set('phishing', {
        ...phishing,
        domains: toSortedUnique(phishing.domains),
        addresses: toSortedUnique(phishing.addresses.map((address) => address.toLowerCase()))
      })
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  /**
   * Removes the token preferences and custom tokens that have no `chainId`. #migrateNetworkIdToChainId
   * converts only the records whose `networkId` matches a stored network, so a record whose network
   * was gone by the time it ran keeps its `networkId` and never gets a `chainId`. The portfolio
   * skips such records and the Manage Tokens screen leaves them out, so the user can neither see
   * nor remove them - they would stay in storage forever.
   *
   * Safe to re-run: records with a `chainId` are left untouched, and nothing is stored when there
   * is nothing to remove.
   */
  async #removeTokenRecordsWithoutChainId() {
    const MIGRATION_KEY = 'removeTokenRecordsWithoutChainId'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const [customTokens, tokenPreferences] = await Promise.all([
      this.#storage.get('customTokens', []),
      this.#storage.get('tokenPreferences', [])
    ])
    const hasChainId = ({ chainId }: { chainId?: bigint | null }) =>
      chainId !== undefined && chainId !== null
    const customTokensWithChainId = customTokens.filter(hasChainId)
    const tokenPreferencesWithChainId = tokenPreferences.filter(hasChainId)

    if (customTokensWithChainId.length !== customTokens.length) {
      await this.#storage.set('customTokens', customTokensWithChainId)
    }
    if (tokenPreferencesWithChainId.length !== tokenPreferences.length) {
      await this.#storage.set('tokenPreferences', tokenPreferencesWithChainId)
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  /**
   * Removes the Ambire Ice pairing that earlier builds kept in plain storage, as one entry for
   * all devices. The keystore keeps them encrypted now, one per device (see
   * `KeystoreController.saveAmbireIcePairing`), so those devices get paired again. The accounts
   * and keys stay as they are.
   *
   * Safe to re-run: removing a key that is not stored does nothing.
   */
  async #removePlainAmbireIcePairing() {
    const MIGRATION_KEY = 'removePlainAmbireIcePairing'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    await this.#storage.remove('ambireIceThpPairing')
    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  /**
   * Removes the ERC-7730 descriptors cached from the relayer. The descriptors are bundled with
   * the app now, so nothing reads or writes that cache anymore - and it could hold up to a few MB.
   *
   * Safe to re-run: removing a key that is not stored does nothing.
   */
  async #removeErc7730RegistryCache() {
    const MIGRATION_KEY = 'removeErc7730RegistryCache'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    await this.#storage.remove('erc7730RegistryCache')
    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  /**
   * Removes the "Clear signing" opt-out from the stored feature flags. The descriptors are bundled
   * with the app now instead of fetched, so there is nothing left to opt out of and the flag is
   * gone - but a stored `clearSigning: false` would otherwise stay in the flags forever.
   *
   * Safe to re-run: the flags are stored again only when they still hold the flag, and nothing is
   * stored when there are no flags.
   */
  async #removeClearSigningFeatureFlag() {
    const MIGRATION_KEY = 'removeClearSigningFeatureFlag'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const flags: Record<string, unknown> | null = await this.#storage.get('flags', null)
    if (flags && Object.prototype.hasOwnProperty.call(flags, 'clearSigning')) {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { clearSigning, ...currentFlags } = flags
      await this.#storage.set('flags', currentFlags)
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  /**
   * Moves the stored value of `keepEnsProfilesUpToDate` to its new name, `domainsLookupAllAccounts`.
   */
  async #renameFeatureFlags() {
    const MIGRATION_KEY = 'renameFeatureFlags'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const flags: Record<string, unknown> | null = await this.#storage.get('flags', null)
    if (flags && Object.prototype.hasOwnProperty.call(flags, 'keepEnsProfilesUpToDate')) {
      const { keepEnsProfilesUpToDate, ...currentFlags } = flags
      await this.#storage.set('flags', {
        domainsLookupAllAccounts: keepEnsProfilesUpToDate,
        ...currentFlags
      })
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  /**
   * The saved flags kept every flag, so they still hold the options that each product sets for
   * itself (now `MainControllerOptions`) and the flags that were removed or renamed. Only the
   * current feature flags stay.
   */
  async #removeUnknownFeatureFlags() {
    const MIGRATION_KEY = 'removeUnknownFeatureFlags'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const flags: Record<string, unknown> | null = await this.#storage.get('flags', null)
    const knownFlagNames: string[] = FEATURE_FLAG_NAMES
    const hasUnknownFlags = !!flags && Object.keys(flags).some((f) => !knownFlagNames.includes(f))
    if (flags && hasUnknownFlags) {
      const knownFlags = Object.fromEntries(
        Object.entries(flags).filter(([flag]) => knownFlagNames.includes(flag))
      )
      await this.#storage.set('flags', knownFlags)
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // The migrated networks are merged into the stored ones instead of replacing them, because the
  // networks controller may have already stored networks if this migration got skipped on a boot.
  async #migrateNetworkPreferencesToNetworks() {
    const MIGRATION_KEY = 'migrateNetworkPreferencesToNetworks'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const [networks, networkPreferences] = await Promise.all([
      this.#storage.get('networks', {}),
      this.#storage.get('networkPreferences')
    ])

    if (networkPreferences) {
      const migratedNetworks = await migrateNetworkPreferencesToNetworks(networkPreferences)
      const storedChainIds = new Set(Object.values(networks).map((n) => String(n.chainId)))
      const missingNetworks = Object.entries(migratedNetworks).filter(
        ([, n]) => !storedChainIds.has(String(n.chainId))
      )

      if (missingNetworks.length) {
        await this.#storage.set('networks', {
          ...networks,
          ...Object.fromEntries(missingNetworks)
        })
      }
      await this.#storage.remove('networkPreferences')
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 4.25.0, a new Account interface has been introduced,
  // merging the previously separate Account and AccountPreferences interfaces.
  // This change requires a migration due to the introduction of a new controller, AccountsController,
  // which now manages both accounts and their preferences.
  // Preferences already on an account win over the legacy ones, because they were set after the
  // accounts controller took over (possible if this migration got skipped on a boot).
  async #migrateAccountPreferencesToAccounts() {
    const MIGRATION_KEY = 'migrateAccountPreferencesToAccounts'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const [accounts, accountPreferences] = await Promise.all([
      this.#storage.get('accounts', []),
      this.#storage.get('accountPreferences')
    ])

    if (accountPreferences) {
      const migratedAccounts = getUniqueAccountsArray(
        accounts.map((a: any) => {
          return {
            ...a,
            preferences: a.preferences ||
              accountPreferences[a.addr] || {
                label: DEFAULT_ACCOUNT_LABEL,
                pfp: a.addr
              }
          }
        })
      )
      await this.#storage.set('accounts', migratedAccounts)
      await this.#storage.remove('accountPreferences')
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version v4.33.0, user can change the HD path when importing a seed.
  // Migration is needed because previously the HD path was not stored,
  // and the default used was `BIP44_STANDARD_DERIVATION_TEMPLATE`.
  // Only the seeds still stored in the legacy (plain string) shape are migrated, so a seed added
  // in the new shape (possible if this migration got skipped on a boot) is kept as it is.
  async #migrateKeystoreSeedsWithoutHdPathTemplate() {
    const MIGRATION_KEY = 'migrateKeystoreSeedsWithoutHdPathTemplate'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const keystoreSeeds = await this.#storage.get('keystoreSeeds', [])

    if (getShouldMigrateKeystoreSeedsWithoutHdPath(keystoreSeeds)) {
      const migratedKeystoreSeeds = keystoreSeeds.map((seed) =>
        typeof seed === 'string'
          ? { seed, hdPathTemplate: BIP44_STANDARD_DERIVATION_TEMPLATE }
          : seed
      )

      await this.#storage.set('keystoreSeeds', migratedKeystoreSeeds)
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 4.33.0, we no longer store the key preferences in a separate object called keyPreferences in the storage.
  // Migration is needed because each preference (like key label)
  // is now part of the Key interface and managed by the KeystoreController.
  async #migrateKeyPreferencesToKeystoreKeys() {
    const MIGRATION_KEY = 'migrateKeyPreferencesToKeystoreKeys'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const [keyPreferences, keystoreKeys] = await Promise.all([
      this.#storage.get('keyPreferences', []),
      this.#storage.get('keystoreKeys', [])
    ])

    const shouldMigrateKeyPreferencesToKeystoreKeys = keyPreferences.length > 0
    if (shouldMigrateKeyPreferencesToKeystoreKeys) {
      const migratedKeystoreKeys = keystoreKeys.map((key) => {
        if (key.label) return key

        const keyPref = keyPreferences.find((k) => k.addr === key.addr && k.type === key.type)

        if (keyPref) return { ...key, label: keyPref.label }

        return key
      })

      await this.#storage.set('keystoreKeys', migratedKeystoreKeys)
      await this.#storage.remove('keyPreferences')
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 4.33.0, we introduced createdAt prop to the Key interface to help with sorting and add more details for the Keys.
  async #migrateKeyMetaNullToKeyMetaCreatedAt() {
    const MIGRATION_KEY = 'migrateKeyMetaNullToKeyMetaCreatedAt'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const keystoreKeys = await this.#storage.get('keystoreKeys', [])

    const migratedKeystoreKeys = keystoreKeys.map((key) => {
      if (!key.meta) return { ...key, meta: { createdAt: null } } as StoredKey
      if (!key.meta.createdAt)
        return { ...key, meta: { ...key.meta, createdAt: null } } as StoredKey

      return key
    })
    await this.#storage.set('keystoreKeys', migratedKeystoreKeys)
    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version v4.34.0 HumanizerMetaV2 in storage is no longer needed. It was
  // used for persisting learnt data from async operations, triggered by the
  // humanization process.
  async #clearHumanizerMetaObjectFromStorage() {
    const MIGRATION_KEY = 'clearHumanizerMetaObjectFromStorage'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    await this.#storage.remove('HumanizerMetaV2')
    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 4.55.0 we no longer need the dappSessions in the storage so this migration removes them
  async #removeDappSessions() {
    const MIGRATION_KEY = 'removeDappSessions'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    await this.#storage.remove('dappSessions')
    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 4.51.0, migrate legacy token preferences to token preferences and custom tokens
  // Only the legacy entries are migrated, and the result is merged into the stored token preferences
  // and custom tokens, because new ones may have been stored if this migration got skipped on a boot.
  // The custom tokens are stored first, so if the migration gets interrupted in between, the legacy
  // entries are still there for the next run.
  async #migrateTokenPreferences() {
    const MIGRATION_KEY = 'migrateTokenPreferences'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const [tokenPreferences, customTokens] = await Promise.all([
      this.#storage.get('tokenPreferences', []) as Promise<LegacyTokenPreference[]>,
      this.#storage.get('customTokens', [])
    ])
    const isLegacyTokenPreference = ({ symbol, decimals, standard }: LegacyTokenPreference) =>
      !!symbol || !!decimals || !!standard
    const legacyTokenPreferences = tokenPreferences.filter(isLegacyTokenPreference)

    if (legacyTokenPreferences.length) {
      const getCustomTokenId = ({ address, networkId, chainId }: any) =>
        `${address}:${networkId ?? chainId}`
      const storedCustomTokenIds = new Set(customTokens.map(getCustomTokenId))
      const missingCustomTokens = migrateCustomTokens(legacyTokenPreferences).filter(
        (token) => !storedCustomTokenIds.has(getCustomTokenId(token))
      )

      await this.#storage.set('customTokens', [...customTokens, ...missingCustomTokens])
      await this.#storage.set('tokenPreferences', [
        ...tokenPreferences.filter((preference) => !isLegacyTokenPreference(preference)),
        ...migrateHiddenTokens(legacyTokenPreferences)
      ])
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  async #migrateNetworkIdToChainId() {
    const MIGRATION_KEY = 'migrateNetworkIdToChainId'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const [
      networks,
      previousHints,
      customTokens,
      tokenPreferences,
      networksWithAssetsByAccount,
      networksWithPositionsByAccounts,
      accountsOps,
      signedMessages
    ] = await Promise.all([
      this.#storage.get('networks', {}),
      this.#storage.get('previousHints', {
        learnedTokens: {},
        learnedNfts: {},
        fromExternalAPI: {}
      }),
      this.#storage.get('customTokens', []),
      this.#storage.get('tokenPreferences', []),
      this.#storage.get('networksWithAssetsByAccount', {}),
      this.#storage.get('networksWithPositionsByAccounts', {}),
      this.#storage.get('accountsOps', {}),
      this.#storage.get('signedMessages', {})
    ])

    // Only the networks stored in the legacy shape still have an `id` (the networkId). Everything
    // else - including data stored under a chainId if this migration got skipped on a boot - is
    // left as it is, since mapping it through a missing networkId would corrupt it.
    const networkIdToChainId: Record<string, bigint> = Object.fromEntries(
      Object.values(networks)
        .filter((network: any) => !!network.id)
        .map(({ id, chainId }: any) => [id, chainId as bigint])
    )

    if (!Object.keys(networkIdToChainId).length) {
      await this.#markMigrationPassed(MIGRATION_KEY)

      return
    }

    // An entry already stored under the chainId wins over the migrated one, because it is the one
    // the controllers have been reading and updating since.
    const migrateKeys = <T>(
      obj: Record<string, T>,
      migrateValue: (value: T, chainId: bigint) => T = (value) => value
    ) => {
      const migratedEntries: Record<string, T> = {}
      const entriesWithChainId: Record<string, T> = {}

      Object.entries(obj).forEach(([key, value]) => {
        const chainId = networkIdToChainId[key]
        if (chainId === undefined) {
          entriesWithChainId[key] = value
          return
        }

        migratedEntries[chainId.toString()] = migrateValue(value, chainId)
      })

      return { ...migratedEntries, ...entriesWithChainId }
    }

    const migrateItemNetworkId = (item: any) => {
      const chainId = networkIdToChainId[item?.networkId]
      if (chainId === undefined) return item

      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { networkId, ...rest } = item
      return { ...rest, chainId }
    }

    const migratedPreviousHints = {
      learnedTokens: migrateKeys(previousHints.learnedTokens || {}),
      learnedNfts: migrateKeys(previousHints.learnedNfts || {}),
      fromExternalAPI: {} // No longer used
    }

    const migratedCustomTokens = customTokens.map(migrateItemNetworkId)

    const migratedTokenPreferences: { address: string; chainId: string; isHidden?: boolean }[] =
      tokenPreferences.map(migrateItemNetworkId)

    const migratedNetworksWithAssetsByAccount = Object.fromEntries(
      Object.entries(networksWithAssetsByAccount).map(([accountId, assetsState]) => [
        accountId,
        migrateKeys(assetsState)
      ])
    )

    const migratedNetworksWithPositionsByAccounts = Object.fromEntries(
      Object.entries(networksWithPositionsByAccounts).map(([accountId, networksWithPositions]) => [
        accountId,
        migrateKeys(networksWithPositions)
      ])
    )

    const migratedAccountsOps = Object.fromEntries(
      Object.entries(accountsOps).map(([accountId, opsByNetwork]) => [
        accountId,
        migrateKeys(opsByNetwork, (ops, chainId) =>
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          ops.map(({ networkId, ...rest }: any) => ({
            ...rest,
            chainId // Migrate networkId inside SubmittedAccountOp
          }))
        )
      ])
    )

    const migratedSignedMessages = Object.fromEntries(
      Object.entries(signedMessages).map(([accountId, messages]) => [
        accountId,
        messages.map(migrateItemNetworkId) // Migrate networkId inside SignedMessage
      ])
    )

    const migratedNetworks = Object.fromEntries(
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      Object.entries(networks).map(([_, { id, ...rest }]: any) => [rest.chainId.toString(), rest])
    )

    // The networks are stored last, because dropping their `id` is what makes the rest of the data
    // impossible to migrate. If the migration gets interrupted before that, the next run completes it.
    await this.#storage.set('previousHints', migratedPreviousHints)
    await this.#storage.set('customTokens', migratedCustomTokens)
    await this.#storage.set('tokenPreferences', migratedTokenPreferences)
    await this.#storage.set('networksWithAssetsByAccount', migratedNetworksWithAssetsByAccount)
    await this.#storage.set(
      'networksWithPositionsByAccounts',
      migratedNetworksWithPositionsByAccounts
    )
    await this.#storage.set('accountsOps', migratedAccountsOps)
    await this.#storage.set('signedMessages', migratedSignedMessages)
    await this.#storage.set('networks', migratedNetworks)
    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 4.57.0, we the Ambire wallet is always the default wallet, so we no longer need 'isDefaultWallet' in the storage.
  async #removeIsDefaultWalletStorageIfExist() {
    const MIGRATION_KEY = 'removeIsDefaultWalletStorageIfExist'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const isDefaultWalletStorageSet = await this.#storage.get('isDefaultWallet', undefined)

    if (isDefaultWalletStorageSet !== undefined) {
      await this.#storage.remove('isDefaultWallet')
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 4.59.0. the onboarding flow (stories) has been removed, we no longer need 'onboardingState' in the storage.
  async #removeOnboardingStateStorageIfExist() {
    const MIGRATION_KEY = 'removeOnboardingStateStorageIfExist'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const isOnboardingStateExists = await this.#storage.get('onboardingState', undefined)

    if (isOnboardingStateExists !== undefined) {
      await this.#storage.remove('onboardingState')
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  async get<K extends keyof StorageProps>(key: K): Promise<StorageProps[K] | undefined>
  async get<K extends keyof StorageProps>(
    key: K,
    defaultValue: StorageProps[K]
  ): Promise<StorageProps[K]>
  async get<K extends keyof StorageProps>(
    key: K,
    defaultValue: null
  ): Promise<StorageProps[K] | null>
  async get<K extends keyof StorageProps>(
    key: K,
    defaultValue?: StorageProps[K] | null
  ): Promise<StorageProps[K] | null | undefined> {
    await this.#storageMigrationsPromise
    await this.#storageUpdateQueue

    return this.#storage.get(key, defaultValue) as Promise<StorageProps[K] | undefined>
  }

  async set<K extends keyof StorageProps>(key: K, value: StorageProps[K]) {
    await this.#storageMigrationsPromise
    this.#storageUpdateQueue = this.#storageUpdateQueue.then(async () => {
      try {
        await this.#storage.set(key, value)
      } catch (err) {
        console.error(`Failed to set storage key "${key}":`, err)
      }
    })
    await this.#storageUpdateQueue
  }

  async remove<K extends keyof StorageProps>(key: K) {
    await this.#storageMigrationsPromise
    this.#storageUpdateQueue = this.#storageUpdateQueue.then(async () => {
      try {
        await this.#storage.remove(key)
      } catch (err) {
        console.error(`Failed to remove storage key "${key}":`, err)
      }
    })
    await this.#storageUpdateQueue
  }

  // As of version 5.1.2, migrate account keys to be associated with the legacy saved seed
  async #associateAccountKeysWithLegacySavedSeedMigration(
    accountPickerInitFn: () => IAccountPickerController,
    keystore: IKeystoreController,
    onSuccess: () => Promise<void>
  ) {
    if (this.#associateAccountKeysWithLegacySavedSeedMigrationPassed) return

    const [passedMigrations, keystoreSeeds, keystoreKeys] = await Promise.all([
      this.#storage.get('passedMigrations', []),
      this.#storage.get('keystoreSeeds', []),
      this.#storage.get('keystoreKeys', [])
    ])

    if (passedMigrations.includes('associateAccountKeysWithLegacySavedSeedMigration')) return

    const savedSeed = keystoreSeeds.find((s) => !s.id || s.id === 'legacy-saved-seed')

    if (!savedSeed) {
      this.#associateAccountKeysWithLegacySavedSeedMigrationPassed = true
      return
    }

    const keystoreSavedSeed = await keystore.getSavedSeed('legacy-saved-seed')

    const keyIterator = new KeyIterator(keystoreSavedSeed.seed, keystoreSavedSeed.seedPassphrase)
    const accountPicker = accountPickerInitFn()
    await accountPicker.setInitParams({
      keyIterator,
      hdPathTemplate: keystoreSavedSeed.hdPathTemplate,
      pageSize: 10,
      shouldSelectNextAccountAutomatically: false,
      shouldGetAccountsUsedOnNetworks: false,
      shouldSearchForLinkedAccounts: true
    })
    await accountPicker.init()
    const makeKeyMapId = (k: { addr: string; type: string }) => `${k.addr}:${k.type}`

    // Keep all keys, keyed by composite key
    const updatedKeyMap = new Map(keystoreKeys.map((k) => [makeKeyMapId(k), { ...k }]))

    let page = 1
    while (page <= 10) {
      await accountPicker.setPage({ page })

      await accountPicker.findAndSetLinkedAccountsPromise

      const matchingAddresses = accountPicker.allKeysOnPage.filter((k) =>
        updatedKeyMap.has(`${k}:internal`)
      )

      if (matchingAddresses.length === 0) break

      for (const addr of matchingAddresses) {
        // Only modify keys with type === 'internal' and matching addr
        const matchingInternalKeys = keystoreKeys.filter(
          (k) => k.addr === addr && k.type === 'internal'
        )

        for (const key of matchingInternalKeys) {
          const compositeKey = makeKeyMapId(key)
          const storedKey = updatedKeyMap.get(compositeKey)
          if (storedKey) {
            storedKey.meta = { ...storedKey.meta, fromSeedId: keystoreSavedSeed.id }
            updatedKeyMap.set(compositeKey, storedKey)
          }
        }
      }

      page++
    }

    await accountPicker.reset()
    accountPicker.destroy()

    const updatedKeystoreKeys = Array.from(updatedKeyMap.values())

    await this.#storage.set('keystoreKeys', updatedKeystoreKeys)
    await this.#storage.set('passedMigrations', [
      ...new Set([...passedMigrations, 'associateAccountKeysWithLegacySavedSeedMigration'])
    ])
    this.#associateAccountKeysWithLegacySavedSeedMigrationPassed = true
    await onSuccess()
  }

  async associateAccountKeysWithLegacySavedSeedMigration(
    accountPickerInitFn: () => IAccountPickerController,
    keystore: IKeystoreController,
    onSuccess: () => Promise<void>
  ) {
    await this.withStatus(
      'associateAccountKeysWithLegacySavedSeedMigration',
      () =>
        this.#associateAccountKeysWithLegacySavedSeedMigration(
          accountPickerInitFn,
          keystore,
          onSuccess
        ),
      true
    )
  }

  /**
   * As of version 5.24.0, due to a bug - AccountPicker controller was wrongly
   * saving `usedOnNetworks` on the accounts, which should NOT get persisted -
   * it was causing side effects especially when the accounts were unused and
   * then gradually getting used on more networks.
   */
  async #migrateAccountsCleanupUsedOnNetworks() {
    const MIGRATION_KEY = 'migrateAccountsCleanupUsedOnNetworks'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const accounts = await this.#storage.get('accounts', [])

    const shouldCleanupUsedOnNetworks = accounts.some((a) => 'usedOnNetworks' in a)
    if (shouldCleanupUsedOnNetworks) {
      await this.#storage.set(
        'accounts',
        accounts.map((acc) =>
          // destructure and re-build to remove the `usedOnNetworks` property
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          'usedOnNetworks' in acc ? (({ usedOnNetworks, ...rest }) => ({ ...rest }))(acc) : acc
        )
      )
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 5.30.0, we've introduced an extended dynamic dapp catalog.
  // This method migrates legacy dapp data to the new format and clears outdated storage.
  // The migrated dapps are merged into the stored ones instead of replacing them, because the dapps
  // controller may have already stored the user's latest connections and permissions if this
  // migration got skipped on a boot. Without legacy dapps there is nothing to migrate.
  async #migrateLegacyDappsToDappsV2() {
    const MIGRATION_KEY = 'migrateLegacyDappsToDappsV2'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const [dapps, storedDapps] = await Promise.all([
      this.#storage.get('dapps'),
      this.#storage.get('dappsV2', [])
    ])

    if (!dapps) {
      await this.#markMigrationPassed(MIGRATION_KEY)
      return
    }

    const migratedDapps: Dapp[] = []
    dapps.forEach((dapp: Dapp) => {
      const updatedDapp: Dapp = {
        ...dapp,
        name: dapp.name || getDappNameFromId(dapp.id),
        description: dapp?.description?.startsWith('Custom app automatically added')
          ? ''
          : dapp.description,
        category: null,
        tvl: null,
        chainIds: [],
        isConnected: dapp?.isConnected || false,
        isFeatured: dapp.isFeatured || false,
        isCustom: !!dapp?.description?.startsWith('Custom app automatically added'),
        twitter: null,
        geckoId: null
      }
      migratedDapps.push(updatedDapp)
    })

    // Id-less legacy dapps are kept, `migrateDappsAddMissingIds` derives their ids later
    const storedDappIds = new Set(storedDapps.map((d) => d.id))
    const missingDapps = migratedDapps.filter((d) => !d.id || !storedDappIds.has(d.id))

    await this.#storage.set('dappsV2', [...storedDapps, ...missingDapps])
    await this.#storage.remove('dapps')
    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // Per-source dapp connections (`connectedSources`) replaced the single `isConnected` flag.
  // Seed the new field from the legacy flag so existing connections survive the upgrade.
  // All legacy connections were injected (WC sessions live in the WalletKit SDK and are
  // re-added on restore via RESTORE_WC_SESSIONS), so this is correct on both web and mobile.
  async #migrateDappsAddConnectionSources() {
    const MIGRATION_KEY = 'migrateDappsAddConnectionSources'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const dapps = await this.#storage.get('dappsV2', [] as Dapp[])

    const hasConnectionDrift = (d: Dapp) =>
      !Array.isArray(d.connectedSources) || !!d.isConnected !== d.connectedSources.length > 0
    const needsMigration = dapps.some(hasConnectionDrift)
    if (needsMigration) {
      const migratedDapps = dapps.map(normalizeDappConnection)
      await this.#storage.set('dappsV2', migratedDapps)
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // Dapp ids were derived only in memory (b87b11c32) and reached storage only when a dapp was later
  // changed. Since 6c4c1036a even that stopped, so older `dappsV2` records may lack one. The dapps
  // controller used to key such records under `undefined` and saved the connected and custom ones
  // back on every catalog refresh, so they survived every update. Since the trailing-dot
  // normalization (607e24fea) the load throws on them instead (Sentry EXTENSION-2QK). Derive the
  // missing ids from the url.
  // A record whose derived id is already taken is dropped, because the existing record is the one
  // lookups resolve to and its permissions are the ones the user reviewed. Existing ids are
  // compared in their trailing-dot-free form, the one the dapps controller loads them under.
  async #migrateDappsAddMissingIds() {
    const MIGRATION_KEY = 'migrateDappsAddMissingIds'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const dapps = await this.#storage.get('dappsV2', [] as Dapp[])

    if (dapps.some((d) => !d.id)) {
      const takenIds = new Set(dapps.filter((d) => !!d.id).map((d) => normalizeHostname(d.id)))
      const migratedDapps: Dapp[] = []

      dapps.forEach((dapp) => {
        if (dapp.id) {
          migratedDapps.push(dapp)
          return
        }
        if (!dapp.url) return

        const id = getDappIdFromUrl(dapp.url)
        if (takenIds.has(id)) return

        takenIds.add(id)
        migratedDapps.push({ ...dapp, id })
      })

      await this.#storage.set('dappsV2', migratedDapps)
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of v6.23.0, nothing is saved for a function selector while fetching them is turned off.
  // Older versions saved an empty 'fetching-disabled' entry instead, only so the screen would stop
  // showing the call as loading. Such an entry never expires now, so it would keep its selector
  // from ever being fetched.
  async #removeFetchingDisabledSelectors() {
    const MIGRATION_KEY = 'removeFetchingDisabledSelectors'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const functionSelectors = await this.#storage.get('functionSelectors', {})
    const isFetchingDisabledEntry = ({ status }: { status: string }) =>
      status === 'fetching-disabled'
    const entries = Object.entries(functionSelectors)
    const currentEntries = entries.filter(([, entry]) => !isFetchingDisabledEntry(entry))

    if (currentEntries.length !== entries.length) {
      await this.#storage.set('functionSelectors', Object.fromEntries(currentEntries))
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  /**
   * As of version 5.30.0, the "newlyAdded" is no longer part of the account
   * interface and moreover - even before this v - it was no longer used anywhere.
   */
  async #cleanObsoleteNewlyCreatedFlagOnAccounts() {
    const MIGRATION_KEY = 'cleanObsoleteNewlyCreatedFlagOnAccounts'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const accounts = await this.#storage.get('accounts', [])

    const shouldCleanupNewlyCreatedFlags = accounts.some((a) => 'newlyCreated' in a)
    if (shouldCleanupNewlyCreatedFlags) {
      await this.#storage.set(
        'accounts',
        accounts.map((acc) =>
          // destructure and re-build to remove the `newlyCreated` property
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          'newlyCreated' in acc ? (({ newlyCreated, ...rest }) => ({ ...rest }))(acc) : acc
        )
      )
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 5.32.0, we no longer need to keep cashback status by account in the storage
  async #cleanupCashbackStatus() {
    const MIGRATION_KEY = 'cleanupCashbackStatus'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    await this.#storage.remove('cashbackStatusByAccount')
    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 5.32.0 we no longer need the phishingDetection prop in the storage so this migration removes it
  async #removeLegacyPhishingDetection() {
    const MIGRATION_KEY = 'removePhishingDetection'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    await this.#storage.remove('phishingDetection')
    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 5.34.0 we no longer need the domainsBlacklistedStatus and addressesBlacklistedStatus props in the storage so this migration removes them
  async #removeLegacyPhishingDetectionV2() {
    const MIGRATION_KEY = 'removePhishingDetectionV2'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    await this.#storage.remove('domainsBlacklistedStatus')
    await this.#storage.remove('addressesBlacklistedStatus')
    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  /**
   * In previous versions the email vault storage contained values
   * that should be in-memory only. They did not need to be persisted.
   * Accessing them in memory when needed was sufficient.
   */
  async #cleanUpEmailVaultStorage() {
    const MIGRATION_KEY = 'cleanUpEmailVaultStorage'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const EMAIL_VAULT_STORAGE_KEY_THAT_NEEDS_CLEANUP = 'emailVault' // storage key name as of v5.33.5
    const emailVaultStorage: { email: { [email: string]: EmailVaultData } } | null =
      await this.#storage.get(EMAIL_VAULT_STORAGE_KEY_THAT_NEEDS_CLEANUP, null)

    if (emailVaultStorage?.email) {
      // Create a cleaned version of the email vault storage by removing sensitive 'value' properties
      // from keyStore-type secrets. This uses several JS tricks to immutably transform nested objects:
      const cleanEmailVaultStorage = {
        ...emailVaultStorage,
        email: Object.fromEntries(
          // Convert emailVaultStorage.email object to entries, map over them, convert back
          Object.entries(emailVaultStorage.email).map(([email, entry]) => [
            email,
            {
              ...entry,
              availableSecrets: Object.fromEntries(
                // Convert availableSecrets object to entries, map over them, convert back
                Object.entries(entry.availableSecrets).map(([secretKey, secret]) => [
                  secretKey,
                  secret.type === 'keyStore'
                    ? (() => {
                        // IIFE executes inline, destructuring with rest operator -
                        // extracts 'value' and collects all other properties into 'rest' object.
                        // This removes 'value' from the secret.
                        // eslint-disable-next-line @typescript-eslint/no-unused-vars
                        const { value, ...rest } = secret
                        return rest
                      })()
                    : secret // keep non-keyStore secrets unchanged
                ])
              )
            }
          ])
        )
      }

      await this.#storage.set(EMAIL_VAULT_STORAGE_KEY_THAT_NEEDS_CLEANUP, cleanEmailVaultStorage)
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  // As of version 6.14.0, the domains cache moved from per-service fields
  // (`ens`, `namoshi`, `ensAvatar`, `ensExpiry`) stored directly on the entry to a
  // `{ names, avatar, expiry }` shape. Normalize any legacy entry left in storage.
  async #migrateDomainsCacheToNames() {
    const MIGRATION_KEY = 'migrateDomainsCacheToNames'
    if (this.#passedMigrations.has(MIGRATION_KEY)) return

    const domainsCache: Record<string, any> = await this.#storage.get('domainsCache', {})

    // Legacy entries lack the `names` key; the current shape always has it.
    const hasLegacyEntry = Object.values(domainsCache).some(
      (entry) => entry && typeof entry === 'object' && !('names' in entry)
    )

    if (hasLegacyEntry) {
      const migrated: Domains = {}

      for (const [address, data] of Object.entries(domainsCache)) {
        if (!data || typeof data !== 'object') continue

        if ('names' in data) {
          migrated[address] = data
          continue
        }

        const names: Domains[string]['names'] = {}
        if ('ens' in data) names.ens = data.ens ?? null
        if ('namoshi' in data) names.namoshi = data.namoshi ?? null

        migrated[address] = {
          names,
          avatar: data.ensAvatar ?? undefined,
          expiry: data.ensExpiry ?? undefined,
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
          updateFailedAt: data.updateFailedAt
        }
      }

      await this.#storage.set('domainsCache', migrated)
    }

    await this.#markMigrationPassed(MIGRATION_KEY)
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON()
    }
  }
}
