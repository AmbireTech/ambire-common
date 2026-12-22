import { ISelectedAccountController } from '@/interfaces/selectedAccount'

import {
  IRecurringTimeout,
  RecurringTimeout
} from '../../classes/recurringTimeout/recurringTimeout'
import {
  getSessionConnectionSource,
  getSessionId,
  Session,
  SessionInitProps,
  SessionProp
} from '../../classes/session'
import {
  categoriesNotToFilterOut,
  categoriesToExclude,
  CATEGORY_MAP,
  dappIdsToBeRemoved,
  dappsNotToFilterOutByDomain,
  defiLlamaProtocolIdsToExclude,
  featuredDapps,
  predefinedDapps
} from '../../consts/dapps/dapps'
import {
  ConnectionSource,
  Dapp,
  DAPP_VERIFICATION_BANNER_IDS,
  DappVerificationBanner,
  DappWebsiteContentUpdate,
  DefiLlamaChain,
  DefiLlamaProtocol,
  GetCurrentDappRes,
  HasUnverifiedDappsRes,
  IDappsController,
  RawTrendingToken,
  RecentDappEntry,
  TrendingToken
} from '../../interfaces/dapp'
import { IEventEmitterRegistryController } from '../../interfaces/eventEmitter'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { Fetch } from '../../interfaces/fetch'
import { Messenger } from '../../interfaces/messenger'
import { INetworksController } from '../../interfaces/network'
import { BlacklistedStatus, IPhishingController } from '../../interfaces/phishing'
import { IProvidersController } from '../../interfaces/provider'
import { IStorageController } from '../../interfaces/storage'
import { isExtensionOverlayView, IUiController, View } from '../../interfaces/ui'
import { UserRequest } from '../../interfaces/userRequest'
import {
  DappSpamRecord,
  getEmptyDappSpamRecord,
  isSilenced,
  recordRejection,
  shouldOfferSilence
} from '../../libs/dapps/dappRequestSpam'
import {
  formatDappName,
  getAccountsForDapp,
  getCachedDomain,
  getDappIdFromUrl,
  getDappNameFromId,
  getDomainFromUrl,
  getLoadableDappIcon,
  getNormalizedHostnameFromUrl,
  isAccountAllowedForDapp,
  modifyDappPropsIfNeeded,
  normalizeDappConnection,
  normalizeHostname,
  normalizeTrendingTokens,
  sortDapps,
  unifyDefiLlamaDappUrl,
  withoutUnusedAccountPreferences
} from '../../libs/dapps/helpers'
import { getImpersonation, Impersonation } from '../../libs/dapps/impersonation'
import { networkChainIdToHex } from '../../libs/networks/networks'
import {
  EnsWebsiteContentUpdate,
  getEnsNameFromGatewayUrl,
  getEnsWebsiteContentUpdate
} from '../../services/ensDomains/ensContenthash'
import { fetchWithTimeout } from '../../utils/fetch'
import { forEachInSlices } from '../../utils/scheduler'
import { withTimeout } from '../../utils/with-timeout'
import EventEmitter from '../eventEmitter/eventEmitter'
import { onFeatureFlagChange } from '../featureFlags/onFeatureFlagChange'
import { canBeTrustedByUser } from '../phishing/phishing'

const TRENDING_TOKENS_URL = 'https://cena.ambire.com/api/v3/trending/'

/**
 * How long to look for when the website of the app to connect was last updated, before showing
 * the user that it couldn't be checked instead of loading for as long as the RPC takes.
 */
export const WEBSITE_CONTENT_UPDATE_TIMEOUT_MS = 30000

// Indexed once, because the `dapps` getter asks this per dapp and it runs on every
// update of this controller.
const predefinedDappIds = new Set(predefinedDapps.map((d) => d.id))

/**
 * The categories present in a list of dapps, excluding the ones never shown. Takes the
 * list rather than reading it back off the controller, so a caller that already has it
 * does not derive it a second time.
 */
const getDappCategories = (dapps: Dapp[]): string[] =>
  [
    ...new Set(dapps.map((d) => d.category!).filter((c) => !!c && !categoriesToExclude.includes(c)))
  ].sort()

/**
 * Whether the app is one of the user's own (connected, added or starred), so it stays listed
 * when the user opts out of the app catalog.
 */
const isUserOwnDapp = (dapp: Dapp) =>
  !!dapp.connectedSources?.length || !!dapp.isCustom || !!dapp.favorite

const mergeSource = (
  existing: ConnectionSource[] | undefined,
  source: ConnectionSource
): ConnectionSource[] => {
  const current = existing ?? []
  return current.includes(source) ? current : [...current, source]
}

/**
 * What the user chose for an app (its connection, network, favorite, trust and account
 * scoping), carried over from its stored record when the catalog rebuilds it.
 */
const getUserOwnedDappFields = (storedDapp: Dapp | undefined) => {
  const connectedSources = storedDapp?.connectedSources ?? []

  return {
    isConnected: connectedSources.length > 0,
    connectedSources,
    chainId: storedDapp?.chainId || 1,
    favorite: !!storedDapp?.favorite,
    isTrustedByUser: !!storedDapp?.isTrustedByUser,
    accountPreferences: storedDapp?.accountPreferences,
    grantedPermissionId: storedDapp?.grantedPermissionId,
    grantedPermissionAt: storedDapp?.grantedPermissionAt
  }
}

// The DappsController is responsible for the following tasks:
// 1. Managing the dApp catalog
// 2. Handling active sessions between dApps and the wallet
// 3. Broadcasting events from the wallet to connected dApps via the Session
// The possible events include: accountsChanged, chainChanged, disconnect, lock, unlock, and connect.
export class DappsController extends EventEmitter implements IDappsController {
  static MAX_RECENT_DAPPS = 20

  #appVersion: string

  #fetch: Fetch

  #storage: IStorageController

  #networks: INetworksController

  #phishing: IPhishingController

  #providers: IProvidersController

  #ui: IUiController

  #featureFlags: IFeatureFlagsController

  dappSessions: { [sessionId: string]: Session } = {}

  #dapps = new Map<string, Dapp>()

  /**
   * Rejection counters and quiet periods, keyed by dapp id.
   */
  #dappSpamRecords = new Map<string, DappSpamRecord>()

  #recentDapps: RecentDappEntry[] = []

  #disguisedAsMetaMaskDappIds: string[] = []

  dappToConnect: Dapp | null = null

  // Set while dappToConnect's status was derived from a dangerous frame context instead of the
  // dApp's own hosting. The user's trust covers the hosting only, so it must not silence this.
  #dappToConnectContextStatus: BlacklistedStatus | undefined

  /**
   * The well-known or connected app `dappToConnect` pretends to be, if any. Checked here, not in
   * the UI, because the check needs the icon the site declares, which the UI never gets (see
   * `SessionProp.declaredIcon`). Null until the scam lists are checked, as a site that is already
   * on them gets the stronger warning.
   */
  dappToConnectImpersonation: Impersonation | null = null

  /**
   * When the website of `dappToConnect` was last replaced. Null unless it's served from an ENS
   * name over IPFS (e.g. `tornadocash.eth.limo`).
   */
  dappToConnectWebsiteContentUpdate: DappWebsiteContentUpdate | null = null

  /**
   * The last found website update of each ENS name, so connecting to the same app again only
   * checks the blocks since then. Not persisted, as it's cheap to rebuild.
   */
  #ensWebsiteContentUpdates = new Map<string, EnsWebsiteContentUpdate>()

  isReadyToDisplayDapps: boolean = true

  #isReady = false

  /**
   * Whether the app asked for the downloads of Explore, see `startExploreDownloads`. Kept in
   * memory only, so every start of the background waits for the app to ask again.
   */
  #areExploreDownloadsRequested = false

  fetchAndUpdatePromise?: Promise<void>

  #shouldRetryFetchAndUpdate: boolean = false

  #retryFetchAndUpdateInterval: IRecurringTimeout

  #retryFetchAndUpdateAttempts: number = 0

  /** Bumped by every phishing sync, so a sync overtaken by another list drops its results. */
  #blacklistSyncId = 0

  /**
   * The version of the phishing list that all apps were last checked against, or are being checked
   * against now. Stored only once the check ends, so a check that is cut short by closing the app
   * runs again on the next start.
   */
  #dappsPhishingListVersion: number | null = null

  #retryFetchAndUpdateMaxAttempts: number = 3

  #selectedAccount: ISelectedAccountController

  #trendingTokens: TrendingToken[] = []

  #trendingTokensUpdatedAt: number | null = null

  /**
   * Empty while the user has opted out of `swapAndBridgeTokenInfo`, which also covers the trending
   * tokens: the ones stored before are kept, but not shown, as their icons load from other servers.
   */
  get trendingTokens(): TrendingToken[] {
    if (!this.#featureFlags.isFeatureEnabled('swapAndBridgeTokenInfo')) return []

    return this.#trendingTokens
  }

  // Timestamp of the last successful trending-tokens fetch. Read by the
  // ContinuousUpdatesController which owns the trending update interval.
  get trendingTokensUpdatedAt(): number | null {
    return this.#trendingTokensUpdatedAt
  }

  get shouldRetryFetchAndUpdate() {
    return this.#shouldRetryFetchAndUpdate
  }

  get retryFetchAndUpdateInterval() {
    return this.#retryFetchAndUpdateInterval
  }

  get retryFetchAndUpdateAttempts() {
    return this.#retryFetchAndUpdateAttempts
  }

  // Holds the initial load promise, so that one can wait until it completes
  initialLoadPromise?: Promise<void>

  constructor({
    eventEmitterRegistry,
    appVersion,
    fetch,
    storage,
    networks,
    phishing,
    providers,
    ui,
    selectedAccount,
    featureFlags
  }: {
    eventEmitterRegistry?: IEventEmitterRegistryController
    appVersion: string
    fetch: Fetch
    storage: IStorageController
    networks: INetworksController
    phishing: IPhishingController
    providers: IProvidersController
    ui: IUiController
    selectedAccount: ISelectedAccountController
    featureFlags: IFeatureFlagsController
  }) {
    super(eventEmitterRegistry)

    this.#appVersion = appVersion
    this.#fetch = fetch
    this.#storage = storage
    this.#networks = networks
    this.#phishing = phishing
    this.#providers = providers
    this.#ui = ui
    this.#selectedAccount = selectedAccount
    this.#featureFlags = featureFlags

    this.#phishing.onUpdate(() => this.#syncDappsBlacklistedStatusIfPhishingChanged())

    // Retry fetching and updating dapps after 5 minutes of user inactivity if the initial attempt fails
    this.#retryFetchAndUpdateInterval = new RecurringTimeout(
      this.fetchAndUpdateDapps.bind(this),
      5 * 60 * 1000 // 5min.
    )

    onFeatureFlagChange(this.#featureFlags, 'dappCatalog', (isEnabled) =>
      this.#onDappCatalogSettingChange(isEnabled)
    )
    // The listed trending tokens depend on the setting
    onFeatureFlagChange(this.#featureFlags, 'swapAndBridgeTokenInfo', () => this.emitUpdate())

    this.#ui.uiEvent.on('addView', () => {
      if (this.#retryFetchAndUpdateInterval.running) this.#retryFetchAndUpdateInterval.stop()
    })

    this.#ui.uiEvent.on('removeView', (removedView: View) => {
      if (
        isExtensionOverlayView(removedView) &&
        this.#shouldRetryFetchAndUpdate &&
        this.#retryFetchAndUpdateAttempts < this.#retryFetchAndUpdateMaxAttempts
      ) {
        this.#retryFetchAndUpdateInterval.start()
      }
    })
  }

  /**
   * Not called immediately on construction because the data in storage is huge and overwhelming
   * for the mobile app.
   */
  async init() {
    if (this.initialLoadPromise) return this.initialLoadPromise
    if (this.#isReady) return
    this.initialLoadPromise = this.#load().finally(() => {
      this.initialLoadPromise = undefined
    })
    return this.initialLoadPromise
  }

  get isReady() {
    return this.#isReady
  }

  /**
   * Whether the app asked for the downloads of Explore. Until then the trending tokens aren't
   * fetched either (their timer in the `ContinuousUpdatesController` waits for this).
   */
  get areExploreDownloadsRequested() {
    return this.#areExploreDownloadsRequested
  }

  /**
   * Lets the downloads of Explore start: the app catalog from DefiLlama (and its update for a new
   * app version), and the trending tokens. The app calls it on the first render of the dashboard,
   * which comes after onboarding: before that the user may still opt out of them (e.g. by picking
   * max privacy), so nothing is requested until then. The stored apps load without waiting for
   * it, as connected apps need them.
   */
  startExploreDownloads() {
    if (this.#areExploreDownloadsRequested) return
    this.#areExploreDownloadsRequested = true
    // Lets the trending tokens timer start
    this.emitUpdate()
    // Before the stored apps are loaded, the load brings the catalog itself. A download now
    // would rebuild the catalog without the user's apps and overwrite the stored ones.
    if (this.#isReady) void this.fetchAndUpdateDapps()
  }

  /** Whether the user hasn't opted out of the app catalog */
  get #isDappCatalogEnabled() {
    return this.#featureFlags.isFeatureEnabled('dappCatalog')
  }

  /**
   * Whether the app is only an entry of the catalog the user opted out of, which is kept stored
   * but hidden. Its catalog icon must not load then: it's on DefiLlama's or another server, which
   * would learn that the user visits the app. The user's own apps keep theirs.
   */
  #isHiddenCatalogDapp(dapp: Dapp) {
    return !this.#isDappCatalogEnabled && !isUserOwnDapp(dapp)
  }

  /** The app without its catalog icon when it's a hidden catalog entry, so the fallback shows */
  #withoutHiddenCatalogIcon(dapp: Dapp): Dapp {
    return this.#isHiddenCatalogDapp(dapp) ? { ...dapp, icon: null } : dapp
  }

  /**
   * Turning the catalog back on brings it right away: from storage if it was downloaded for this
   * version, otherwise from DefiLlama. Turning it off stops the retries of a failed download.
   */
  #onDappCatalogSettingChange(isEnabled: boolean) {
    if (!isEnabled) {
      this.#stopRetryingFetchAndUpdate()
    } else if (this.#isReady && this.#areExploreDownloadsRequested) {
      // Before the stored apps are loaded, the load brings the catalog itself. A download now
      // would rebuild the catalog without the user's apps and overwrite the stored ones. Before
      // the app asks for the downloads of Explore (during onboarding), it waits for that too.
      void this.fetchAndUpdateDapps()
    }
    // The listed apps depend on the setting
    this.emitUpdate()
  }

  #stopRetryingFetchAndUpdate() {
    this.#shouldRetryFetchAndUpdate = false
    this.#retryFetchAndUpdateAttempts = 0
    this.#retryFetchAndUpdateInterval.stop()
  }

  /** Not awaited by the callers, so the stored apps show without waiting for it */
  #recheckStoredDappsBlacklistedStatusInBackground() {
    this.#recheckStoredDappsBlacklistedStatus().catch((error) =>
      this.emitError({
        level: 'silent',
        message: 'Failed to update the scam status of the apps',
        error
      })
    )
  }

  get dapps(): Dapp[] {
    // Clone the original map so we don’t mutate #dapps
    const filteredMap = new Map(this.#dapps)
    const isDappCatalogEnabled = this.#isDappCatalogEnabled

    for (const [key, d] of filteredMap) {
      // Kept in storage, so turning the catalog back on doesn't have to download it again
      if (!isDappCatalogEnabled && !isUserOwnDapp(d)) {
        filteredMap.delete(key)
        continue
      }

      const isPredefined = predefinedDappIds.has(d.id)
      const isConnected = !!d.connectedSources?.length
      if (!isConnected && d.blacklisted === 'BLACKLISTED') {
        filteredMap.delete(key)
        continue
      }
      if (isPredefined || d.isFeatured || isConnected || d.isCustom) continue

      const domainId = getDomainFromUrl(d.url)
      const isInDappsNotToFilterOutByDomain =
        domainId && dappsNotToFilterOutByDomain.includes(domainId)

      const shouldSkipByCategory = !categoriesNotToFilterOut.includes(d.category as string)
      const hasNoNetworks = !d.chainIds || d.chainIds.length === 0
      const hasLowTVL = !d.tvl || d.tvl <= 15_000_000

      // Remove dapps that are not in excluded categories and either have no networks or low TVL
      // But skip this filtering if the dapp's domain is in dappsNotToFilterOutByDomain
      if (
        shouldSkipByCategory &&
        (hasNoNetworks || hasLowTVL) &&
        !isInDappsNotToFilterOutByDomain
      ) {
        filteredMap.delete(key)
      }
    }

    for (const [, d] of filteredMap) {
      const domainId = getDomainFromUrl(d.url)
      if (!domainId) continue
      if (dappsNotToFilterOutByDomain.includes(domainId)) continue

      // If the dapp's id is NOT its domain and there's already a dapp using that domain id → delete the dapp with that domain
      if (domainId !== d.id && filteredMap.has(domainId)) filteredMap.delete(domainId)
    }

    return Array.from(filteredMap.values())
      .sort(sortDapps)
      .map((d) => this.#withTrustFlags(d))
  }

  get recentDapps(): Dapp[] {
    // Resolve each recent entry against #dapps; filter stale ids whose dapp was removed.
    // Defensive sort by openedAt desc — entries are unshifted on add, but stale-filtering can disturb ordering across versions.
    return this.#recentDapps
      .slice()
      .sort((a, b) => b.openedAt - a.openedAt)
      .map((entry) => this.#dapps.get(entry.id))
      .filter((d): d is Dapp => !!d)
      .map((d) => this.#withTrustFlags(this.#withoutHiddenCatalogIcon(d)))
  }

  get disguisedAsMetaMaskDappIds(): string[] {
    return this.#disguisedAsMetaMaskDappIds
  }

  get categories(): string[] {
    return getDappCategories(this.dapps)
  }

  async #load() {
    await this.#networks.initialLoadPromise
    await this.#selectedAccount.initialLoadPromise
    // Decides whether the catalog is listed and downloaded
    await this.#featureFlags.initialLoadPromise

    const [
      storedDapps,
      storedRecentDapps,
      storedTrending,
      storedDisguisedAsMetaMaskDapps,
      storedDappsPhishingListVersion
    ] = await Promise.all([
      this.#storage.get('dappsV2', predefinedDapps),
      this.#storage.get('recentDapps', [] as RecentDappEntry[]),
      this.#storage.get('trending', { updatedAt: 0, tokens: [] as TrendingToken[] }),
      this.#storage.get('disguisedAsMetaMaskDapps', [] as string[]),
      this.#storage.get('dappsPhishingListVersion', null)
    ])
    // Normalize on read so a drifted record (e.g. isConnected: true but connectedSources: [])
    // can't show a dapp as connected in the UI while permission checks force a reconnect.
    // Ids are canonicalized as well: a record stored before trailing-dot normalization
    // ("my-dapp.vercel.app.") is unreachable by any lookup, so it would linger as an orphan
    // entry in the UI while its permissions can never be resolved again.
    this.#dapps = new Map()
    // A record without an id is unreachable by any lookup, and letting it throw here would leave
    // the controller loading forever. `migrateDappsAddMissingIds` repairs such records, so any
    // that still show up are skipped and reported.
    let skippedDappsWithoutIdCount = 0
    storedDapps.forEach((dapp) => {
      if (!dapp.id) {
        skippedDappsWithoutIdCount += 1
        return
      }

      const id = normalizeHostname(dapp.id)
      // The canonical record wins over its trailing-dot duplicate - it is the one every lookup
      // resolves to, and its permissions are the ones the user reviewed for it.
      if (id !== dapp.id && this.#dapps.has(id)) return

      // Apps outside the catalog stored before their icon was checked (see `canLoadDappIcon`)
      // may still have one on another host. Catalog apps are rebuilt from the catalog anyway.
      const icon = dapp.isCustom
        ? getLoadableDappIcon({ icon: dapp.icon, siteUrl: dapp.url, isInAppCatalog: false })
        : dapp.icon
      this.#dapps.set(id, normalizeDappConnection({ ...dapp, id, icon }))
    })
    if (skippedDappsWithoutIdCount) {
      this.emitError({
        level: 'silent',
        message: 'Some saved apps could not be loaded.',
        error: new Error(
          `DappsController: skipped ${skippedDappsWithoutIdCount} stored dapp(s) without an id`
        )
      })
    }
    this.#recentDapps = storedRecentDapps
    this.#disguisedAsMetaMaskDappIds = storedDisguisedAsMetaMaskDapps
    this.#trendingTokens = storedTrending.tokens
    this.#trendingTokensUpdatedAt = storedTrending.updatedAt || null
    this.#dappsPhishingListVersion = storedDappsPhishingListVersion
    this.#isReady = true
    this.emitUpdate()
    // The phishing list loads at the same time, and may be here before the saved apps
    this.#syncDappsBlacklistedStatusIfPhishingChanged()

    if (this.#areExploreDownloadsRequested) {
      void this.fetchAndUpdateDapps()
      return
    }
    // The catalog waits for `startExploreDownloads`, but the stored apps, e.g. the connected ones,
    // still get the scam check that the catalog download gives them
    this.#recheckStoredDappsBlacklistedStatusInBackground()
  }

  async fetchAndUpdateDapps() {
    if (!this.isReadyToDisplayDapps) return
    // Opted out: nothing is requested from DefiLlama. A retry of a download that failed after the
    // user opted out ends here too. The stored apps, e.g. the connected ones, still get the scam
    // check that the up-to-date catalog gets below.
    if (!this.#isDappCatalogEnabled) {
      this.#stopRetryingFetchAndUpdate()
      this.#recheckStoredDappsBlacklistedStatusInBackground()
      return
    }

    this.isReadyToDisplayDapps = false
    this.emitUpdate()

    this.fetchAndUpdatePromise = this.#fetchAndUpdateDapps()
    await this.fetchAndUpdatePromise
      .catch((err: any) => {
        this.#shouldRetryFetchAndUpdate = true

        // run the interval if the initial fetch failed while the extension is not in use
        if (
          !this.#retryFetchAndUpdateAttempts &&
          !this.#ui.views.some((v) => isExtensionOverlayView(v))
        ) {
          this.#retryFetchAndUpdateInterval.start()
        } else {
          this.#retryFetchAndUpdateInterval.stop()
        }
        this.emitError({
          message: 'Failed to fetch the app catalog.',
          error: err,
          level: 'silent'
        })
      })
      .finally(() => {
        this.fetchAndUpdatePromise = undefined
        this.isReadyToDisplayDapps = true
        this.emitUpdate()
      })
  }

  async #fetchAndUpdateDapps() {
    // NOTE: For debugging purposes — uncomment to force a fetch and update every time
    // const lastDappsUpdateVersion = 'debug-force-fetch'
    const lastDappsUpdateVersion = await this.#storage.get('lastDappsUpdateVersion', null)
    if (lastDappsUpdateVersion && lastDappsUpdateVersion === this.#appVersion) {
      // IMPORTANT: Do NOT await this call — we want `isReadyToDisplayDapps` to resolve immediately
      this.#recheckStoredDappsBlacklistedStatusInBackground()
      return
    }

    if (this.#shouldRetryFetchAndUpdate) this.#retryFetchAndUpdateAttempts += 1

    const dappsMap = new Map<string, Dapp>()

    let fetchedDappsList: DefiLlamaProtocol[] = []
    let fetchedChainsList: DefiLlamaChain[] = []

    const [res, chainsRes] = await Promise.all([
      fetchWithTimeout(
        this.#fetch,
        'https://api.llama.fi/protocols',
        {},
        this.#shouldRetryFetchAndUpdate ? 15000 : 10000
      ),
      fetchWithTimeout(
        this.#fetch,
        'https://api.llama.fi/v2/chains',
        {},
        this.#shouldRetryFetchAndUpdate ? 15000 : 10000
      )
    ])

    if (!res.ok || !chainsRes.ok) {
      throw new Error(`Fetch failed: protocols=${res.status}, chains=${chainsRes.status}`)
    }

    ;[fetchedDappsList, fetchedChainsList] = await Promise.all([res.json(), chainsRes.json()])

    if (!fetchedDappsList.length || !fetchedChainsList.length) {
      throw new Error('Fetch completed, but no apps or chains were returned')
    }

    const chainNamesToIds = new Map<string, number | null>()
    for (const c of fetchedChainsList) {
      chainNamesToIds.set(c.name.toLowerCase(), c.chainId)
    }

    const nonEvmChainsByName = fetchedChainsList
      .filter((c) => !c.chainId)
      .map((c) => c.name.toLowerCase())

    const prevDapps = new Map(this.#dapps)
    // Read once: `allNetworks` rebuilds the whole list on every access, and the loop below
    // checks every chain of every app against it
    const knownChainIds = new Set(this.#networks.allNetworks.map((n) => n.chainId.toString()))

    // In slices, as the catalog holds thousands of apps and the thread is shared with the UI on
    // mobile
    await forEachInSlices(fetchedDappsList, (dapp) => {
      if (categoriesToExclude.includes(dapp.category)) return
      if (defiLlamaProtocolIdsToExclude.includes(dapp.id)) return

      const id = getDappIdFromUrl(dapp.url)

      // Tries to find non-EVM protocols by matching their text with known non-EVM chain names because
      // some protocols have an empty chains props, and thats the only way to filter the non-EVM ones.
      if (categoriesNotToFilterOut.includes(dapp.category) && !dapp.chains.length) {
        const text = `${dapp.name} ${dapp.description ?? ''}`.toLowerCase()
        if (nonEvmChainsByName.some((chainName) => text.includes(chainName))) return
      }

      const chainIds = (dapp.chains ?? [])
        .map((chainName: string) => chainNamesToIds.get(chainName.toLowerCase())!)
        .filter((chainId: number) => !!chainId && knownChainIds.has(chainId.toString()))

      const updatedDapp: Dapp = {
        id,
        name: formatDappName(dapp.name),
        description: dapp.description,
        url: unifyDefiLlamaDappUrl(dapp.url),
        icon: dapp.logo,
        category: CATEGORY_MAP[dapp.category] || dapp.category,
        tvl: dapp.tvl,
        chainIds,
        isFeatured: featuredDapps.has(id) || featuredDapps.has(getDomainFromUrl(dapp.url)!),
        // Always false, even if the user connected to the app before it was listed - it's part of
        // the catalog now, so it should be treated (and verified) like any other catalog app.
        isCustom: false,
        blacklisted: 'LOADING',
        twitter: dapp.twitter,
        geckoId: dapp.gecko_id,
        ...getUserOwnedDappFields(prevDapps.get(id))
      }

      modifyDappPropsIfNeeded(id, dappsMap, dapp, (modifiedDapp: Dapp) => {
        dappsMap.set(id, modifiedDapp)
      })

      if (!dappsMap.has(id) && !dappsMap.has(getCachedDomain(updatedDapp.url)!)) {
        dappsMap.set(id, updatedDapp)
      }
    })

    // Add predefined
    for (const pd of predefinedDapps) {
      const id = getDappIdFromUrl(pd.url)

      const prevStoredDapp = prevDapps.get(id)

      if (!dappsMap.has(id)) {
        const prevSources = prevStoredDapp?.connectedSources ?? []
        dappsMap.set(id, {
          id,
          name: formatDappName(pd.name),
          description: pd.description,
          url: pd.url,
          icon: pd.icon,
          category: pd.category ? CATEGORY_MAP[pd.category] || pd.category : null,
          tvl: null,
          chainIds: pd.chainIds || [],
          isConnected: prevSources.length > 0,
          connectedSources: prevSources,
          isFeatured: featuredDapps.has(id) || featuredDapps.has(getDomainFromUrl(pd.url)!),
          isCustom: false,
          chainId: prevStoredDapp?.chainId ?? 1,
          favorite: prevStoredDapp?.favorite ?? false,
          isTrustedByUser: prevStoredDapp?.isTrustedByUser ?? false,
          blacklisted: 'LOADING',
          twitter: pd.twitter || null,
          geckoId: null,
          accountPreferences: prevStoredDapp?.accountPreferences
        })
      }
    }

    const prevDappsArray = Array.from(prevDapps.values())
    const prevConnectedDapps = prevDappsArray.filter((d) => (d.connectedSources?.length ?? 0) > 0)
    const prevCustomDapps = prevDappsArray.filter((d) => d.isCustom)

    // Add connected + custom
    for (const d of [...prevConnectedDapps, ...prevCustomDapps]) {
      if (!dappsMap.has(d.id)) {
        const existingByDomain = dappsMap.get(getDomainFromUrl(d.url)!)
        if (existingByDomain) {
          d.name = existingByDomain.name
          d.description = existingByDomain.description
          d.tvl = existingByDomain.tvl
          d.icon = existingByDomain.icon
          d.isFeatured = existingByDomain.isFeatured
          d.twitter = existingByDomain.twitter
          d.geckoId = existingByDomain.geckoId
          d.chainIds = existingByDomain.chainIds
        }
        dappsMap.set(d.id, d)
      }
    }

    // Delete legacy IDs
    for (const id of dappIdsToBeRemoved) dappsMap.delete(id)
    const unverifiedDappsArray = Array.from(dappsMap.values())

    let isCatalogLive = false
    const makeCatalogLive = () => {
      if (isCatalogLive) return
      isCatalogLive = true

      this.#applyDappChangesSince(prevDapps, dappsMap)
      this.#dapps = dappsMap
      this.isReadyToDisplayDapps = true
      this.#shouldRetryFetchAndUpdate = false
      this.#retryFetchAndUpdateInterval.stop()
    }

    const phishingListVersion = this.#phishing.listVersion
    // The new catalog goes live together with the first scam statuses of its apps, in one step,
    // so no app is seen as LOADING while the local phishing list could already answer for it
    await this.#updateDappsBlacklistedStatus(unverifiedDappsArray, makeCatalogLive)
    // When nothing answered, e.g. the check failed
    if (!isCatalogLive) {
      makeCatalogLive()
      this.emitUpdate()
    }
    // The check yields, so the phishing list may have changed after a part of the new catalog was
    // checked. The sync that the change started may have checked the previous catalog only.
    if (this.#phishing.listVersion !== phishingListVersion) {
      this.#dappsPhishingListVersion = phishingListVersion
      this.#syncDappsBlacklistedStatusIfPhishingChanged()
    }
    await this.#storage.set('dappsV2', Array.from(dappsMap.values()))
    await this.#storage.set('lastDappsUpdateVersion', this.#appVersion)
  }

  /**
   * Checks the stored apps that have no final scam status yet against the phishing list, along
   * with the ones that now match the suspicious hosting pattern.
   */
  async #recheckStoredDappsBlacklistedStatus() {
    const dappsWithoutBlacklistedStatus: Dapp[] = []
    // In slices, as the catalog holds thousands of apps and the thread is shared with the UI on
    // mobile
    await forEachInSlices(Array.from(this.#dapps.values()), (d) => {
      const shouldRecheck =
        !d.blacklisted ||
        ['LOADING', 'FAILED_TO_GET'].includes(d.blacklisted) ||
        // Re-check dApps stored with a non-SUSPICIOUS_HOSTING status that now match the
        // suspicious hosting pattern, so existing entries are migrated on startup.
        (d.blacklisted !== 'SUSPICIOUS_HOSTING' &&
          this.#phishing.getDomainBlacklistedStatus(d.url) === 'SUSPICIOUS_HOSTING')
      if (shouldRecheck) dappsWithoutBlacklistedStatus.push(d)
    })

    await this.#updateDappsBlacklistedStatus(dappsWithoutBlacklistedStatus)
  }

  /**
   * The catalog is rebuilt from a snapshot of the apps and yields while it is, so the user may
   * have connected, disconnected, removed or otherwise changed an app since. Brings those changes
   * into the rebuilt catalog, so what the user did wins over the snapshot. Records are replaced
   * on every change, so a record that differs from the snapshot's is one that changed.
   */
  #applyDappChangesSince(snapshot: Map<string, Dapp>, rebuiltDapps: Map<string, Dapp>) {
    this.#dapps.forEach((liveDapp, id) => {
      const snapshotDapp = snapshot.get(id)
      if (liveDapp === snapshotDapp) return

      const rebuiltDapp = rebuiltDapps.get(id)
      if (!rebuiltDapp) {
        // Connected to or added while the catalog was rebuilt
        if (liveDapp.isCustom || liveDapp.connectedSources?.length) rebuiltDapps.set(id, liveDapp)
        return
      }

      // A connected or custom app the rebuild took over as it was
      if (rebuiltDapp === snapshotDapp) {
        rebuiltDapps.set(id, liveDapp)
        return
      }

      rebuiltDapps.set(id, { ...rebuiltDapp, ...getUserOwnedDappFields(liveDapp) })
    })

    snapshot.forEach((snapshotDapp, id) => {
      if (this.#dapps.has(id)) return

      // Removed while the catalog was rebuilt
      const rebuiltDapp = rebuiltDapps.get(id)
      if (!rebuiltDapp) return
      if (rebuiltDapp === snapshotDapp) rebuiltDapps.delete(id)
      else rebuiltDapps.set(id, { ...rebuiltDapp, ...getUserOwnedDappFields(undefined) })
    })
  }

  /**
   * Checks the apps against the phishing list and applies their statuses, possibly in several
   * answers. `beforeApply` runs right before every answer is applied.
   */
  async #updateDappsBlacklistedStatus(dapps: Dapp[], beforeApply?: () => void) {
    await this.#phishing.updateDomainsBlacklistedStatus(
      dapps.map((d) => d.url),
      (blacklistedStatus) => {
        beforeApply?.()
        Object.entries(blacklistedStatus).forEach(([dappId, status]) => {
          const dapp = this.#dapps.get(dappId)
          if (dapp && dapp.blacklisted !== status) {
            this.#dapps.set(dapp.id, { ...dapp, blacklisted: status })
          }
        })
        this.emitUpdate()
      }
    )
  }

  /**
   * Checks all apps again when the phishing list is not the one they were last checked against.
   * Called when either of the two is loaded or changes, and does nothing until both are loaded.
   * Any other version counts, not only a newer one, so the saved statuses always match the list
   * in use (see `PhishingController.listVersion`).
   */
  #syncDappsBlacklistedStatusIfPhishingChanged() {
    const { listVersion } = this.#phishing
    if (!this.#isReady || listVersion === null) return
    if (listVersion === this.#dappsPhishingListVersion) return

    this.#dappsPhishingListVersion = listVersion
    this.#syncDappsBlacklistedStatusWithPhishing(listVersion).catch((error) =>
      this.emitError({
        level: 'silent',
        message: 'Failed to update the scam status of the apps',
        error
      })
    )
  }

  async #syncDappsBlacklistedStatusWithPhishing(listVersion: number) {
    const syncId = ++this.#blacklistSyncId
    const updatedStatuses = new Map<string, BlacklistedStatus>()
    // In slices, as the catalog holds thousands of apps and the thread is shared with the UI on
    // mobile
    await forEachInSlices(Array.from(this.#dapps.entries()), ([dappId, dapp]) => {
      const updatedStatus = this.#phishing.getDomainBlacklistedStatus(dapp.url)
      if (!updatedStatus || dapp.blacklisted === updatedStatus) return

      updatedStatuses.set(dappId, updatedStatus)
    })

    // Another phishing list started a sync of its own, and its results are the ones to keep
    if (syncId !== this.#blacklistSyncId) return

    if (updatedStatuses.size) {
      // Applied to the records as they are now, as the user may have changed one while the loop
      // yielded
      updatedStatuses.forEach((blacklisted, dappId) => {
        const dapp = this.#dapps.get(dappId)
        if (dapp) this.#dapps.set(dappId, { ...dapp, blacklisted })
      })

      this.emitUpdate()
      await this.#storage.set('dappsV2', Array.from(this.#dapps.values()))
    }

    // After the statuses, so closing the app between the two writes only repeats the check
    await this.#storage.set('dappsPhishingListVersion', listVersion)
  }

  /**
   * Fetches, normalizes and persists the trending tokens. Throws on a failed fetch or a
   * malformed response so the caller can react (e.g. back off its retry cadence). Returns without
   * fetching when swap and bridge token info is disabled. The update interval and its lifecycle are
   * owned by the ContinuousUpdatesController.
   */
  async updateTrendingTokens() {
    await this.#featureFlags.initialLoadPromise
    if (!this.#featureFlags.isFeatureEnabled('swapAndBridgeTokenInfo')) return

    await this.initialLoadPromise

    const res = await fetchWithTimeout(this.#fetch, TRENDING_TOKENS_URL, {}, 30000)

    if (!res.ok || res.status !== 200) {
      throw new Error(`Failed to update trending tokens (status: ${res.status}, url: ${res.url})`)
    }

    const json = await res.json()
    const raw: RawTrendingToken[] = json?.tokens
    if (!Array.isArray(raw)) {
      throw new Error('Trending tokens response does not contain a tokens array')
    }

    this.#trendingTokens = normalizeTrendingTokens(raw)
    const updatedAt = Date.now()
    this.#trendingTokensUpdatedAt = updatedAt
    this.emitUpdate()

    await this.#storage.set('trending', { updatedAt, tokens: this.#trendingTokens })
  }

  async #createDappSession(initProps: SessionInitProps) {
    await this.initialLoadPromise
    const dappSession = new Session(initProps)
    this.dappSessions[dappSession.sessionId] = dappSession

    this.emitUpdate()

    return dappSession
  }

  async getOrCreateDappSession({
    windowId,
    tabId,
    url,
    wcTopic,
    isWcFromInAppBrowser,
    frameId,
    topFrameUrl
  }: SessionInitProps) {
    if (!tabId || !url) throw new Error('Invalid props passed to getOrCreateDappSession')

    const dappId = getDappIdFromUrl(new URL(url).origin)
    const sessionId = getSessionId({ windowId, tabId, dappId })

    const existingSession = this.dappSessions[sessionId]
    if (existingSession) {
      // The session id has no per-document component, so a reused session may come from an
      // earlier visit. Refresh the frame context instead of trusting what it was created with.
      existingSession.updateFrameContext({ frameId, topFrameUrl })
      return existingSession
    }

    return this.#createDappSession({
      windowId,
      tabId,
      url,
      wcTopic,
      isWcFromInAppBrowser,
      frameId,
      topFrameUrl
    })
  }

  getDappSessionByWcTopic(wcTopic: string): Session | undefined {
    return Object.values(this.dappSessions).find((session) => session.wcTopic === wcTopic)
  }

  setSessionMessenger = (sessionId: string, messenger: Messenger, isAmbireNext: boolean) => {
    this.dappSessions[sessionId]?.setMessenger(messenger, isAmbireNext)
  }

  setSessionLastHandledRequestsId = (
    sessionId: string,
    providerId: number,
    id: number,
    isWeb3AppRequest?: boolean
  ) => {
    if (!this.dappSessions[sessionId]) return

    if (id > this.dappSessions[sessionId].lastHandledRequestIds[providerId]!) {
      this.dappSessions[sessionId].lastHandledRequestIds[providerId] = id
      if (isWeb3AppRequest && !this.dappSessions[sessionId].isWeb3App) {
        this.dappSessions[sessionId].isWeb3App = true
        this.emitUpdate()
      }
    }
  }

  resetSessionLastHandledRequestsId = (sessionId: string, providerId?: number) => {
    if (providerId) {
      this.dappSessions[sessionId]!.lastHandledRequestIds[providerId] = -1
    } else {
      Object.keys(this.dappSessions[sessionId]!.lastHandledRequestIds).forEach((key) => {
        this.dappSessions[sessionId]!.lastHandledRequestIds[key] = -1
      })
    }
  }

  /**
   * Sets the name and icon a site declares. The icon is shown only if loading it reaches no host
   * other than the site (see `canLoadDappIcon`), and the declared one is kept for the security
   * checks only.
   */
  setSessionProp = (sessionId: string, { icon, ...props }: SessionProp) => {
    const session = this.dappSessions[sessionId]
    if (!session) return

    session.setProp({
      ...props,
      icon: this.#getLoadableIcon(icon, session.origin),
      declaredIcon: icon
    })
  }

  deleteDappSession = (sessionId: string) => {
    delete this.dappSessions[sessionId]

    this.emitUpdate()
  }

  /**
   * Removes every session of a closed tab, including those of the iframes it hosted. Sessions are
   * only created by an incoming dApp request, so nothing recreates them for a tab that is gone.
   */
  deleteDappSessionsForTab = (tabId: number) => {
    let hasDeletedSession = false

    Object.entries(this.dappSessions).forEach(([sessionId, session]) => {
      if (session.tabId !== tabId) return

      delete this.dappSessions[sessionId]
      hasDeletedSession = true
    })

    if (hasDeletedSession) this.emitUpdate()
  }

  deleteDappSessionByWcTopic = (wcTopic: string) => {
    const session = this.getDappSessionByWcTopic(wcTopic)
    if (session) {
      delete this.dappSessions[session.sessionId]
      this.emitUpdate()
    }
  }

  /**
   * Removes a WalletConnect session terminated by the dApp and, once none of the same source
   * remain, revokes that connection so the next pairing asks for approval again.
   */
  disconnectWcSessionByTopic = (wcTopic: string) => {
    const session = this.getDappSessionByWcTopic(wcTopic)
    if (!session) return

    const dappId = session.id
    const sessionSource = getSessionConnectionSource(session)
    delete this.dappSessions[session.sessionId]
    this.emitUpdate()

    const hasOtherWcSessionOfSameSource = Object.values(this.dappSessions).some(
      (s) => s.id === dappId && getSessionConnectionSource(s) === sessionSource
    )
    if (hasOtherWcSessionOfSameSource) return

    const dapp = this.#dapps.get(dappId)
    if (!dapp?.connectedSources?.includes(sessionSource)) return

    this.updateDapp(dappId, {
      connectedSources: dapp.connectedSources.filter((source) => source !== sessionSource)
    })
  }

  /**
   * Drops the WalletConnect sources no live session backs anymore (e.g. one that expired while
   * the app was closed). Call once the live WalletConnect sessions are restored.
   * @returns The dapps left with no connection, whose auto-login policies the caller should revoke.
   */
  async dropWcSourcesWithoutSessions(): Promise<{ id: string; url: string }[]> {
    if (!this.isReady) return []

    const disconnectedDapps: { id: string; url: string }[] = []
    const liveWcSessions = Object.values(this.dappSessions).filter((s) => !!s.wcTopic)
    const hasLiveSession = (dappId: string, source: ConnectionSource) =>
      liveWcSessions.some((s) => s.id === dappId && getSessionConnectionSource(s) === source)

    let hasChanges = false
    Array.from(this.#dapps.values()).forEach((dapp) => {
      const current = dapp.connectedSources ?? []
      const nextSources = current.filter(
        (source) => source === 'injected' || hasLiveSession(dapp.id, source)
      )
      if (nextSources.length === current.length) return

      hasChanges = true
      if (nextSources.length === 0) disconnectedDapps.push({ id: dapp.id, url: dapp.url })
      // Mirror `updateDapp`: a custom dapp that loses its last source is removed.
      if (dapp.isCustom && nextSources.length === 0) {
        this.#dapps.delete(dapp.id)
        return
      }
      this.#dapps.set(dapp.id, {
        ...dapp,
        connectedSources: nextSources,
        isConnected: nextSources.length > 0
      })
    })
    if (!hasChanges) return disconnectedDapps

    this.emitUpdate()
    await this.#storage.set('dappsV2', Array.from(this.#dapps.values()))
    return disconnectedDapps
  }

  broadcastDappSessionEvent = async (
    ev: any,
    data?: any,
    id?: string,
    skipPermissionCheck?: boolean,
    sourceFilter?: ConnectionSource
  ) => {
    await this.initialLoadPromise
    let dappSessions: { sessionId: string; data: Session }[] = []
    Object.keys(this.dappSessions).forEach((sessionId) => {
      const hasPermissionToBroadcast =
        skipPermissionCheck || this.hasPermission(this.dappSessions[sessionId]!.id)
      if (this.dappSessions[sessionId] && hasPermissionToBroadcast) {
        dappSessions.push({ sessionId, data: this.dappSessions[sessionId] })
      }
    })
    if (id) {
      dappSessions = dappSessions.filter((dappSession) => dappSession.data.id === id)
    }
    // Source filter: only the sessions of that channel (see `getSessionConnectionSource`).
    // Used by `disconnectDappSource` so disconnecting one channel doesn't tear down the others.
    if (sourceFilter) {
      dappSessions = dappSessions.filter(
        (dappSession) => getSessionConnectionSource(dappSession.data) === sourceFilter
      )
    }

    dappSessions.forEach((dappSession) => {
      try {
        dappSession.data.sendMessage?.(ev, data)
      } catch (e: any) {
        console.error('Error broadcasting event to dapp session', e)
        if (this.dappSessions[dappSession.sessionId]) {
          this.deleteDappSession(dappSession.sessionId)
        }
      }
    })

    // on disconnect clean up the WC sessions
    if (ev === 'disconnect') {
      dappSessions.forEach((dappSession) => {
        if (this.dappSessions[dappSession.sessionId]?.wcTopic) {
          this.deleteDappSession(dappSession.sessionId)
        }
      })
    }
  }

  /**
   * Whether the site is part of the app catalog - by its own hostname or by its root domain, the
   * same way `#buildDapp` takes the catalog's details for it.
   */
  #isInAppCatalog(siteUrl: string): boolean {
    const catalogIds = [getDappIdFromUrl(siteUrl), getDomainFromUrl(siteUrl)]

    return catalogIds.some((id) => {
      const dapp = id ? this.#dapps.get(id) : undefined
      // Opted out: only the user's own catalog apps count, so a hidden catalog entry's icon follows
      // the rule for any site, and the user's own apps keep the icons they had
      return !!dapp && !dapp.isCustom && !this.#isHiddenCatalogDapp(dapp)
    })
  }

  /** The icon the wallet can show for a site, or an empty string (see `canLoadDappIcon`) */
  #getLoadableIcon(icon: string | null | undefined, siteUrl: string): string {
    return getLoadableDappIcon({ icon, siteUrl, isInAppCatalog: this.#isInAppCatalog(siteUrl) })
  }

  #getDappToConnectImpersonation(dapp: Dapp, session: Session): Impersonation | null {
    const connectedApps = Array.from(this.#dapps.values())
      .filter((d) => d.isConnected)
      .map(({ name, url }) => ({ name, url }))

    return getImpersonation({
      hostname: dapp.id,
      name: dapp.name,
      // The declared icon, as the one `dapp` has is left empty when it's on another site's domain -
      // which is exactly what the check looks for
      icon: session.declaredIcon || dapp.icon,
      isInAppCatalog: !dapp.isCustom,
      connectedApps
    })
  }

  async #buildDapp(dapp: {
    id: Dapp['id']
    name: Dapp['name']
    url: Dapp['url']
    icon: Dapp['icon']
    chainId?: Dapp['chainId']
    isConnected: Dapp['isConnected']
  }): Promise<Dapp> {
    await this.initialLoadPromise

    const existing = this.#dapps.get(dapp.id)

    const network = this.#networks.allNetworks.find(
      (n) => n.chainId.toString() === dapp.chainId?.toString()
    )

    const DEFAULT_CHAIN_ID = 1

    if (existing) {
      return {
        ...existing,
        // The site's own icon in place of the catalog's
        ...(this.#isHiddenCatalogDapp(existing) && {
          icon: this.#getLoadableIcon(dapp.icon, dapp.url)
        }),
        chainId: network ? dapp.chainId! : DEFAULT_CHAIN_ID,
        isConnected: dapp.isConnected,
        connectedSources: existing.connectedSources ?? []
      }
    }

    const existingByDomain = this.#dapps.get(getDomainFromUrl(dapp.url)!)
    const existingIconByDomain =
      existingByDomain && !this.#isHiddenCatalogDapp(existingByDomain)
        ? existingByDomain.icon
        : null

    return {
      id: dapp.id,
      url: dapp.url,
      name: existingByDomain?.name || dapp.name || getDappNameFromId(dapp.id),
      chainId: network ? dapp.chainId! : existingByDomain?.chainId || DEFAULT_CHAIN_ID,
      description: existingByDomain?.description || '',
      icon: existingIconByDomain || this.#getLoadableIcon(dapp.icon, dapp.url),
      category: existingByDomain?.category || null,
      favorite: existingByDomain?.favorite || false,
      isConnected: dapp.isConnected,
      connectedSources: [],
      chainIds: existingByDomain?.chainIds || [],
      isFeatured: existingByDomain?.isFeatured || false,
      isCustom: existingByDomain?.isCustom ?? true,
      tvl: existingByDomain?.tvl || null,
      blacklisted: 'LOADING',
      geckoId: existingByDomain?.geckoId || null,
      twitter: existingByDomain?.twitter || null
    }
  }

  /**
   * Picks the best chainId for a WalletConnect dapp out of the chains it approved in its
   * eip155 namespace. WC sessions can approve multiple chains, and the chain the user is
   * actually transacting on is not necessarily the first one. Blindly taking `chains[0]`
   * (or hard-defaulting to mainnet) can strand the dapp on the wrong network, so prefer:
   *   1. the first approved chain that maps to an ENABLED wallet network,
   *   2. then the first approved chain that maps to any known wallet network,
   *   3. then the first approved chain as-is (so a not-yet-loaded custom network still
   *      round-trips its real chainId instead of being replaced by a default).
   * Returns `undefined` when there are no candidates, leaving the default handling to the caller.
   */
  pickWalletConnectChainId(candidateChainIds?: number[]): number | undefined {
    if (!candidateChainIds?.length) return undefined

    const enabledChainIds = new Set(this.#networks.networks.map((n) => Number(n.chainId)))
    const enabledMatch = candidateChainIds.find((chainId) => enabledChainIds.has(Number(chainId)))
    if (enabledMatch !== undefined) return enabledMatch

    const knownChainIds = new Set(this.#networks.allNetworks.map((n) => Number(n.chainId)))
    const knownMatch = candidateChainIds.find((chainId) => knownChainIds.has(Number(chainId)))
    if (knownMatch !== undefined) return knownMatch

    return candidateChainIds[0]
  }

  /**
   * Convenience for callers that have a dapp identity (id/url/name/icon) but not a full
   * Dapp record yet — used by the WalletConnect session setup/restore paths, which need
   * to register the dapp with `'wc'` or `'wc-in-app'` as the source even when there's no
   * prior catalog entry. Defers to `#buildDapp` so existing catalog metadata is preserved.
   *
   * `candidateChainIds` are the chains the WC dapp approved in its eip155 namespace; the
   * dapp's stored chainId is resolved from them via `pickWalletConnectChainId`, falling
   * back to `identity.chainId` when no candidates are provided.
   */
  async addDappFromIdentity(
    identity: {
      id: Dapp['id']
      name: Dapp['name']
      url: Dapp['url']
      icon: Dapp['icon']
      chainId?: Dapp['chainId']
      candidateChainIds?: number[]
    },
    source: ConnectionSource
  ) {
    if (!this.isReady) return
    await this.initialLoadPromise

    const { candidateChainIds, ...identityRest } = identity
    const resolvedChainId = this.pickWalletConnectChainId(candidateChainIds) ?? identity.chainId
    const dapp = await this.#buildDapp({
      ...identityRest,
      chainId: resolvedChainId,
      isConnected: true
    })
    await this.addDapp(dapp, source)
  }

  /**
   * Add a dapp and mark it connected via `source`. `source` defaults to `'injected'`
   * to keep the existing web/extension call sites (which don't know about sources)
   * behaving exactly as before. Calling `addDapp` again with a different source
   * appends it to `connectedSources` rather than overwriting.
   */
  async addDapp(dapp: Dapp, source: ConnectionSource = 'injected') {
    if (!this.isReady) return

    const existing = this.#dapps.get(dapp.id)

    if (existing) {
      const mergedSources = mergeSource(existing.connectedSources, source)
      const dappUpdate: Partial<Dapp> = {
        chainId: dapp.chainId,
        connectedSources: mergedSources,
        isConnected: mergedSources.length > 0
      }
      // Connecting makes it one of the user's apps, which keep their icon, so the site's own
      // icon replaces the catalog's before that
      if (this.#isHiddenCatalogDapp(existing)) {
        dappUpdate.icon = this.#getLoadableIcon(dapp.icon, dapp.url)
      }

      // An explicit undefined clears preferences; an omitted property preserves them on source merges.
      if ('accountPreferences' in dapp) {
        dappUpdate.accountPreferences = dapp.accountPreferences
      }

      this.updateDapp(dapp.id, dappUpdate)
      return
    }

    const sources: ConnectionSource[] = dapp.isConnected ? [source] : []
    this.#dapps.set(dapp.id, {
      ...dapp,
      // The record may come back from the UI, so its icon is checked again before it's stored. So
      // is a catalog app's while the catalog is off, as its catalog icon must not be stored then.
      icon:
        dapp.isCustom || !this.#isDappCatalogEnabled
          ? this.#getLoadableIcon(dapp.icon, dapp.url)
          : dapp.icon,
      connectedSources: sources,
      isConnected: sources.length > 0
    })

    await this.#storage.set('dappsV2', Array.from(this.#dapps.values()))
    this.emitUpdate()

    if (sources.length > 0) {
      const network = this.#networks.allNetworks.find(
        (n) => n.chainId.toString() === dapp.chainId?.toString()
      )
      const DEFAULT_CHAIN_ID = 1

      await this.broadcastDappSessionEvent(
        'chainChanged',
        {
          chain: dapp.chainId
            ? networkChainIdToHex(dapp.chainId)
            : networkChainIdToHex(DEFAULT_CHAIN_ID),
          networkVersion: network?.chainId?.toString() || DEFAULT_CHAIN_ID.toString()
        },
        dapp.id
      )
    }
  }

  updateDapp(id: string, dapp: Partial<Dapp>) {
    if (!this.isReady) return

    const existing = this.#dapps.get(id)
    if (!existing) return

    const dappPropsToUpdate = { ...dapp }

    // Treat connectedSources as the source of truth and keep isConnected derived from it
    // so the two cannot drift. Callers may pass either (or both) — connectedSources wins.
    if (dappPropsToUpdate.connectedSources !== undefined) {
      dappPropsToUpdate.isConnected = dappPropsToUpdate.connectedSources.length > 0
    } else if (dappPropsToUpdate.isConnected !== undefined) {
      // Legacy callers (web/extension code that still passes `isConnected`) — translate
      // it to a full sources update. `true` → add 'injected' if not already present.
      const nextSources: ConnectionSource[] = dappPropsToUpdate.isConnected
        ? mergeSource(existing.connectedSources, 'injected')
        : []
      dappPropsToUpdate.connectedSources = nextSources
      dappPropsToUpdate.isConnected = nextSources.length > 0
    }

    const wasConnected = (existing.connectedSources?.length ?? 0) > 0
    const willBeConnected = dappPropsToUpdate.connectedSources
      ? dappPropsToUpdate.connectedSources.length > 0
      : wasConnected

    // remove the custom dapp if it gets fully disconnected
    if (existing.isCustom && wasConnected && !willBeConnected) {
      this.removeDapp(id)
      return
    }

    const existingByDomain = this.#dapps.get(getDomainFromUrl(existing.url)!)

    const accountPreferencesToUpdate = dappPropsToUpdate.accountPreferences

    // Notify the dapp of the preference change
    if ('accountPreferences' in dappPropsToUpdate && !!accountPreferencesToUpdate) {
      if (
        !accountPreferencesToUpdate.selectedAccount ||
        !accountPreferencesToUpdate.accounts.length ||
        !accountPreferencesToUpdate.accounts.includes(accountPreferencesToUpdate.selectedAccount)
      ) {
        this.emitError({
          message: `Invalid preferences for ${dapp.name}. Contact support if the issue persists.`,
          error: new Error(
            'Invalid account preferences' + JSON.stringify(accountPreferencesToUpdate)
          ),
          level: 'major'
        })
        return
      }

      dappPropsToUpdate.accountPreferences = withoutUnusedAccountPreferences(
        accountPreferencesToUpdate
      )

      const newAccounts = getAccountsForDapp(
        dappPropsToUpdate.accountPreferences,
        this.#selectedAccount.account?.addr
      )

      // We could add (and had) some logic here to prevent unnecessary updates, but it's not that simple
      // and an extra update or two won't hurt anyway
      void this.broadcastDappSessionEvent('accountsChanged', newAccounts, id, true)
    }

    if (!existing.isCustom) {
      dappPropsToUpdate.name = existing.name
    } else if (existingByDomain && existing.isCustom) {
      dappPropsToUpdate.name = existingByDomain.name
      dappPropsToUpdate.description = existingByDomain.description
      if (!this.#isHiddenCatalogDapp(existingByDomain))
        dappPropsToUpdate.icon = existingByDomain.icon
      dappPropsToUpdate.category = existingByDomain.category
      dappPropsToUpdate.chainIds = existingByDomain.chainIds
      dappPropsToUpdate.tvl = existingByDomain.tvl
      dappPropsToUpdate.geckoId = existingByDomain.geckoId
      dappPropsToUpdate.twitter = existingByDomain.twitter
    }

    this.#dapps.set(id, { ...existing, ...dappPropsToUpdate })
    void this.#storage.set('dappsV2', Array.from(this.#dapps.values()))

    this.emitUpdate()
  }

  updateDappToConnect(id: string, data: Partial<Dapp>) {
    if (!this.dappToConnect || this.dappToConnect.id !== id) {
      this.emitError({
        level: 'silent',
        message: `Trying to update dappToConnect with id ${id}, but current dappToConnect is ${this.dappToConnect?.id}`,
        error: new Error('updateDappToConnect: id not found')
      })
      return
    }

    this.dappToConnect = { ...this.dappToConnect, ...data }
    if ('accountPreferences' in data) {
      this.dappToConnect.accountPreferences = withoutUnusedAccountPreferences(
        data.accountPreferences
      )
    }
    this.emitUpdate()
  }

  async onSelectedAccountChange(newAccount: string) {
    this.#unpinSelectedAccounts(newAccount)

    Object.values(this.dappSessions).forEach(async (session) => {
      if (!this.hasPermission(session.id)) return

      const accountPreferences = this.getDapp(session.id)?.accountPreferences

      // Update the last selected account the dapp may see
      if (
        accountPreferences?.accounts.includes(newAccount) &&
        accountPreferences.selectedAccount !== newAccount
      ) {
        accountPreferences.selectedAccount = newAccount
      }

      // Broadcast to dapps that the selected account has changed
      const accounts = getAccountsForDapp(accountPreferences, newAccount)

      await this.broadcastDappSessionEvent('accountsChanged', accounts, session.id, true)
    })
  }

  // An account picked for a dapp lasts only until the wallet switches to another account the dapp
  // may see, so the dapp follows the wallet again after it - also the dapps that aren't open
  #unpinSelectedAccounts(newAccount: string) {
    let hasUnpinned = false

    this.#dapps.forEach((dapp) => {
      if (!dapp.accountPreferences?.isSelectedAccountPinned) return
      if (!isAccountAllowedForDapp(dapp.accountPreferences, newAccount)) return

      hasUnpinned = true
      this.#dapps.set(dapp.id, {
        ...dapp,
        accountPreferences: withoutUnusedAccountPreferences({
          ...dapp.accountPreferences,
          isSelectedAccountPinned: false
        })
      })
    })

    if (!hasUnpinned) return

    this.emitUpdate()
    void this.#storage.set('dappsV2', Array.from(this.#dapps.values()))
  }

  /**
   * Tells every connected dapp that the wallet was unlocked. Each dapp receives only the
   * accounts it is allowed to see, never the accounts of another dapp.
   */
  async broadcastUnlock() {
    await this.initialLoadPromise

    const sessionDappIds = new Set(Object.values(this.dappSessions).map((session) => session.id))

    await Promise.all(
      Array.from(sessionDappIds).map((dappId) =>
        this.broadcastDappSessionEvent(
          'unlock',
          getAccountsForDapp(
            this.getDapp(dappId)?.accountPreferences,
            this.#selectedAccount.account?.addr
          ),
          dappId
        )
      )
    )
  }

  removeAccountData(address: string) {
    this.#dapps.forEach((dapp) => {
      if (!dapp.accountPreferences) return

      if (!dapp.accountPreferences.accounts.includes(address)) return

      const newAccounts = dapp.accountPreferences.accounts.filter((a) => a !== address)
      const isSelectedAccountRemoved = dapp.accountPreferences.selectedAccount === address

      // A dapp that may see every account keeps its connection, and follows the wallet again
      // once the account picked for it is gone
      if (!dapp.accountPreferences.enabled) {
        this.#dapps.set(dapp.id, {
          ...dapp,
          accountPreferences: isSelectedAccountRemoved
            ? undefined
            : withoutUnusedAccountPreferences({ ...dapp.accountPreferences, accounts: newAccounts })
        })
        return
      }

      this.#dapps.set(dapp.id, {
        ...dapp,
        // Disconnect the dapp if the removed account was the only one with access
        isConnected: newAccounts.length > 0,
        // Also delete preferences in this case
        accountPreferences: newAccounts.length
          ? {
              ...dapp.accountPreferences,
              accounts: newAccounts,
              selectedAccount: isSelectedAccountRemoved
                ? newAccounts[0]!
                : dapp.accountPreferences.selectedAccount,
              // The account picked for the dapp is gone, so it follows the wallet again
              ...(isSelectedAccountRemoved && { isSelectedAccountPinned: false })
            }
          : undefined
      })
    })

    this.emitUpdate()
  }

  /**
   * Disconnect a single connection source (e.g. only WalletConnect or only injected).
   * Broadcasts `disconnect` only to the sessions of that source. If no sources remain,
   * the dapp is fully disconnected (and removed if custom).
   */
  async disconnectDappSource(id: string, source: ConnectionSource) {
    if (!this.isReady) return

    const existing = this.#dapps.get(id)
    if (!existing) return

    const current = existing.connectedSources ?? []
    if (!current.includes(source)) return

    const nextSources = current.filter((s) => s !== source)

    await this.broadcastDappSessionEvent('disconnect', undefined, id, false, source)

    this.updateDapp(id, {
      connectedSources: nextSources,
      isConnected: nextSources.length > 0
    })
  }

  async disconnectAllDapps(source?: ConnectionSource): Promise<Dapp[]> {
    if (!this.isReady) return []

    const connectedDapps = this.dapps.filter((dapp) => dapp.isConnected)
    if (!connectedDapps.length) return []

    for (const dapp of connectedDapps) {
      const existing = this.#dapps.get(dapp.id)
      if (!existing) continue

      const current = existing.connectedSources ?? []
      if (source && !current.includes(source)) continue

      const nextSources = source ? current.filter((s) => s !== source) : []

      await this.broadcastDappSessionEvent('disconnect', undefined, dapp.id, false, source)

      // Mirror `updateDapp`: a custom dapp that loses its last source is removed.
      if (existing.isCustom && nextSources.length === 0) {
        this.#dapps.delete(dapp.id)
      } else {
        this.#dapps.set(dapp.id, {
          ...existing,
          connectedSources: nextSources,
          isConnected: nextSources.length > 0
        })
      }
    }

    await this.#storage.set('dappsV2', Array.from(this.#dapps.values()))
    this.emitUpdate()

    return connectedDapps
  }

  removeDapp(id: string) {
    if (!this.isReady) return

    const existing = this.#dapps.get(id)
    if (!existing) return

    if (!existing.isCustom) return

    this.#dapps.delete(id)
    void this.#storage.set('dappsV2', Array.from(this.#dapps.values()))
    void this.broadcastDappSessionEvent('disconnect', undefined, id)

    this.emitUpdate()
  }

  async addToRecentDapps(id: string) {
    await this.initialLoadPromise

    // Skip non-catalog ids (direct-URL/Google visits that don't match a known dapp).
    if (!this.#dapps.has(id)) return

    this.#recentDapps = [
      { id, openedAt: Date.now() },
      ...this.#recentDapps.filter((entry) => entry.id !== id)
    ].slice(0, DappsController.MAX_RECENT_DAPPS)

    await this.#storage.set('recentDapps', this.#recentDapps)
    this.emitUpdate()
  }

  async clearRecentDapps() {
    await this.initialLoadPromise

    if (!this.#recentDapps.length) return

    this.#recentDapps = []
    await this.#storage.set('recentDapps', this.#recentDapps)
    this.emitUpdate()
  }

  /**
   * Remembers that the user rejected a request this app sent. Only user-initiated rejections
   * belong here - the wallet's own auto-rejections must not count against the app.
   */
  recordDappRejection(id: string) {
    if (!id) return

    this.#dappSpamRecords.set(id, recordRejection(this.#dappSpamRecords.get(id), Date.now()))
  }

  /** One approved request clears all suspicion the app has accumulated. */
  clearDappRejections(id: string) {
    this.#dappSpamRecords.delete(id)
  }

  shouldOfferToSilenceDapp(id: string): boolean {
    return shouldOfferSilence(this.#dappSpamRecords.get(id), Date.now())
  }

  isDappSilenced(id: string): boolean {
    return isSilenced(this.#dappSpamRecords.get(id), Date.now())
  }

  silenceDapp(id: string) {
    if (!id) return

    const record = this.#dappSpamRecords.get(id) ?? getEmptyDappSpamRecord()
    this.#dappSpamRecords.set(id, { ...record, silencedAt: Date.now() })
  }

  hasPermission(id: string, source?: ConnectionSource) {
    if (!id) return false

    const dapp = this.#dapps.get(id)
    if (!dapp) return false

    const sources = dapp.connectedSources ?? []
    if (source) return sources.includes(source)
    return sources.length > 0
  }

  getDapp(id: string) {
    if (!this.isReady) return

    const dapp = this.#dapps.get(id)
    return dapp && this.#withoutHiddenCatalogIcon(dapp)
  }

  getDappByDomain(url: string) {
    if (!this.isReady) return

    const dapp = this.#dapps.get(getDomainFromUrl(url)!)
    return dapp && this.#withoutHiddenCatalogIcon(dapp)
  }

  isDappDisguisedAsMetaMask(id: string) {
    return this.#disguisedAsMetaMaskDappIds.includes(id)
  }

  async setDappDisguisedAsMetaMask(id: string, isDisguisedAsMetaMask: boolean, requestId?: string) {
    await this.initialLoadPromise

    const isCurrentlyDisguised = this.isDappDisguisedAsMetaMask(id)

    if (isCurrentlyDisguised !== isDisguisedAsMetaMask) {
      this.#disguisedAsMetaMaskDappIds = isDisguisedAsMetaMask
        ? [...this.#disguisedAsMetaMaskDappIds, id]
        : this.#disguisedAsMetaMaskDappIds.filter((dappId) => dappId !== id)

      await this.#storage.set('disguisedAsMetaMaskDapps', this.#disguisedAsMetaMaskDappIds)
      this.emitUpdate()
    }

    if (requestId) this.#ui.message.sendUiMessage({ requestId, ok: true })
  }

  /**
   * Stamps a dApp handed to the UI with its trust flags, so no consumer has to resolve the hosting
   * rules on its own. Both flags are only ever meaningful for a dApp the hosting check flagged, so
   * the platform lookup is skipped for the rest of the catalog - and a trust the user gave before
   * the dApp's status changed stays on the record without silencing anything.
   *
   * `isStatusFromFrameContext` reports a SUSPICIOUS_HOSTING that came from the dApp's frame context
   * rather than its own hosting - the user's trust does not cover that, so neither flag is set.
   */
  #withTrustFlags(dapp: Dapp, isStatusFromFrameContext = false): Dapp {
    if (dapp.blacklisted !== 'SUSPICIOUS_HOSTING' || isStatusFromFrameContext)
      return { ...dapp, isTrustedByUser: false, canBeTrustedByUser: false }

    return {
      ...dapp,
      isTrustedByUser: !!dapp.isTrustedByUser,
      canBeTrustedByUser: canBeTrustedByUser(dapp.url)
    }
  }

  /**
   * Marks the dApp at `url` as trusted, which silences the suspicious-hosting warning for it - and
   * for it alone. Takes the url rather than the id because the decision is made on the hostname.
   *
   * Refused for a dApp that shares its hostname with everything else published on the platform
   * (see canBeTrustedByUser); the UI hides the action there, but this is the check that counts.
   */
  async trustDapp(url: string) {
    if (!this.isReady) return
    await this.initialLoadPromise

    if (!canBeTrustedByUser(url)) {
      this.emitError({
        message: 'This app cannot be marked as trusted.',
        error: new Error(`trustDapp: ${url} is not on a platform where one app can be trusted`),
        level: 'silent'
      })
      return
    }

    await this.#setDappTrustedByUser(getDappIdFromUrl(url), true)
  }

  /** Revokes the trust the user gave a dApp, bringing its suspicious-hosting warning back. */
  async untrustDapp(id: string) {
    if (!this.isReady) return
    await this.initialLoadPromise

    // Canonicalized like every other id lookup, so a trailing-dot id cannot make this a no-op.
    await this.#setDappTrustedByUser(normalizeHostname(id), false)
  }

  /**
   * The trust lives on the dApp's own record, so it is persisted and dropped along with it - a
   * custom dApp that loses its last connection takes the trust the user gave it with it.
   *
   * The connect prompt offers the action before the dApp has a record, so `dappToConnect` is
   * updated too: it is the object the UI hands back to `addDapp` once the user connects, which is
   * where the trust given on that screen gets persisted.
   */
  async #setDappTrustedByUser(id: string, isTrustedByUser: boolean) {
    if (this.dappToConnect?.id === id) this.dappToConnect.isTrustedByUser = isTrustedByUser

    const dapp = this.#dapps.get(id)
    const shouldPersistDapps = !!dapp && !!dapp.isTrustedByUser !== isTrustedByUser
    if (dapp && shouldPersistDapps) this.#dapps.set(id, { ...dapp, isTrustedByUser })

    this.emitUpdate()

    if (shouldPersistDapps) await this.#storage.set('dappsV2', Array.from(this.#dapps.values()))
  }

  async #updateDappToConnectSecurityCheck(dapp: Dapp, session: Session) {
    await this.#phishing.updateDomainsBlacklistedStatus([dapp.url], (blacklistedStatus) => {
      const intrinsicStatus = blacklistedStatus[dapp.id] || 'FAILED_TO_GET'

      // Check whether the dApp is embedded in a dangerous top-level document
      // (e.g. a phishing page hosting the dApp in an iframe). Context status is
      // not stored in #dapps so the dApp's global status stays uncontaminated.
      const contextStatus = this.#getFrameContextStatus(session)
      // BLACKLISTED on the dApp itself always wins over any session context status.
      const effectiveStatus =
        intrinsicStatus === 'BLACKLISTED' ? 'BLACKLISTED' : (contextStatus ?? intrinsicStatus)

      if (this.dappToConnect && this.dappToConnect.id === dapp.id) {
        this.dappToConnect.blacklisted = effectiveStatus
        // Remembered so the trust flags can tell a warning about the dApp's own hosting -
        // which the user may silence - apart from one about the document embedding it.
        this.#dappToConnectContextStatus = contextStatus
        // A site that is already on the scam lists gets the stronger warning instead. Not tied to
        // the setting that turns the scam list updates off - it stops network requests only, while
        // this check runs fully on the device.
        this.dappToConnectImpersonation =
          effectiveStatus === 'BLACKLISTED'
            ? null
            : this.#getDappToConnectImpersonation(this.dappToConnect, session)
      }

      // Update #dapps with intrinsic status only — never the context-derived one.
      const existingDapp = this.#dapps.get(dapp.id)
      if (existingDapp && existingDapp.blacklisted !== intrinsicStatus) {
        this.#dapps.set(dapp.id, { ...existingDapp, blacklisted: intrinsicStatus })
      }

      this.emitUpdate()
    })
  }

  async #updateDappToConnectWebsiteContentUpdate(dappId: string, ensName: string) {
    let websiteContentUpdate: DappWebsiteContentUpdate | null
    try {
      // ENS names are registered on Ethereum, so their records are always read from there
      const provider = this.#providers.providers['1']
      if (!provider) throw new Error('No Ethereum provider to read the ENS records with')

      const contentUpdate = await withTimeout(
        ({ signal } = {}) =>
          getEnsWebsiteContentUpdate(provider, ensName, {
            previousUpdate: this.#ensWebsiteContentUpdates.get(ensName),
            signal
          }),
        {
          timeoutMs: WEBSITE_CONTENT_UPDATE_TIMEOUT_MS,
          message: `Checking when ${ensName} was last updated timed out`,
          useAbort: true
        }
      )

      if (contentUpdate) {
        this.#ensWebsiteContentUpdates.set(ensName, contentUpdate)
        websiteContentUpdate = { status: 'LOADED', updatedAt: contentUpdate.updatedAt }
      } else {
        this.#ensWebsiteContentUpdates.delete(ensName)
        websiteContentUpdate = null
      }
    } catch (err: any) {
      websiteContentUpdate = { status: 'FAILED' }
      this.emitError({
        message: 'Error in DappsController while checking when the app website was last updated',
        error: err,
        level: 'silent'
      })
    }

    // The user may have moved on to another connection request in the meantime
    if (this.dappToConnect?.id !== dappId) return

    this.dappToConnectWebsiteContentUpdate = websiteContentUpdate
    this.emitUpdate()
  }

  async setDappToConnectIfNeeded(currentRequest: UserRequest | null) {
    try {
      if (currentRequest && currentRequest.kind === 'dappConnect') {
        const { dappPromises } = currentRequest
        const existingDapp = this.#dapps.get(dappPromises[0].session.id)
        const dapp = await this.#buildDapp({
          id: dappPromises[0].session.id,
          name: dappPromises[0].session.name,
          url: dappPromises[0].session.origin,
          icon: dappPromises[0].session.icon,
          chainId: existingDapp?.chainId || 1,
          isConnected: false
        })
        if (!this.dappToConnect || this.dappToConnect.id !== dapp.id) {
          this.dappToConnect = dapp
          // Don't persist the preferences after the dapp has been disconnected
          delete this.dappToConnect.accountPreferences
          this.#dappToConnectContextStatus = undefined
          this.dappToConnectImpersonation = null
          const ensName = getEnsNameFromGatewayUrl(dapp.url)
          this.dappToConnectWebsiteContentUpdate = ensName ? { status: 'LOADING' } : null
          this.emitUpdate()

          const session = dappPromises[0].session

          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          this.#updateDappToConnectSecurityCheck(dapp, session)
          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          if (ensName) this.#updateDappToConnectWebsiteContentUpdate(dapp.id, ensName)
        }

        return
      }

      if (this.dappToConnect) {
        this.dappToConnect = null
        this.#dappToConnectContextStatus = undefined
        this.dappToConnectImpersonation = null
        this.dappToConnectWebsiteContentUpdate = null
        this.emitUpdate()
      }
    } catch (err: any) {
      this.emitError({
        message: 'Error in DappsController while updating the dappToConnect',
        error: err,
        level: 'silent'
      })
    }
  }

  async getCurrentDappAndSendResToUi({
    requestId,
    dappId,
    currentSessionId = ''
  }: {
    requestId: string
    dappId: string
    currentSessionId?: string
  }) {
    const storedDapp = this.#dapps.get(currentSessionId) || this.#dapps.get(dappId) || null
    const dapp = storedDapp
      ? this.#withTrustFlags(this.#withoutHiddenCatalogIcon(storedDapp))
      : null

    const message: GetCurrentDappRes = {
      type: 'GetCurrentDappRes',
      requestId,
      ok: true,
      res: dapp
    }

    this.#ui.message.sendUiMessage(message)
  }

  protected hasUnverifiedDappUrls(dapps: string[]): boolean {
    const verifiedDappUrlsSet = new Set<string>()
    for (const dapp of this.#dapps.values()) {
      if (dapp.blacklisted === 'VERIFIED') {
        verifiedDappUrlsSet.add(dapp.url.toLowerCase())
      }
    }

    return dapps.some((dappUrl) => !!dappUrl && !verifiedDappUrlsSet.has(dappUrl.toLowerCase()))
  }

  async hasUnverifiedDappsAndSendResToUi({
    requestId,
    dapps
  }: {
    requestId: string
    dapps: string[]
  }) {
    const hasUnverifiedDapps = this.hasUnverifiedDappUrls(dapps)
    const message: HasUnverifiedDappsRes = {
      type: 'HasUnverifiedDappsRes',
      requestId,
      ok: true,
      res: hasUnverifiedDapps
    }

    this.#ui.message.sendUiMessage(message)
  }

  /**
   * Returns SUSPICIOUS_HOSTING when the dApp runs in a tab whose top-level document is dangerous -
   * a phishing page embedding a legitimate dApp in an iframe, where the dApp's own status looks
   * clean. `topFrameOrigin` comes from the browser on every request, so the page cannot spoof it.
   *
   * `undefined` means no verdict: the dApp is the top frame itself, the platform reports no frame
   * context (mobile WebViews, WalletConnect), or the top frame is not dangerous. Frames between
   * the top one and the dApp are not visible without the `webNavigation` permission - not checked.
   */
  #getFrameContextStatus(session: Session): BlacklistedStatus | undefined {
    const { topFrameOrigin } = session
    if (!topFrameOrigin || topFrameOrigin === session.origin) return undefined

    const status = this.#phishing.getDomainBlacklistedStatus(topFrameOrigin)
    // A BLACKLISTED top frame is still only a dangerous context for this dApp, so it maps to
    // SUSPICIOUS_HOSTING - BLACKLISTED belongs to the top frame's own domain, not to this dApp.
    if (status === 'BLACKLISTED' || status === 'SUSPICIOUS_HOSTING') return 'SUSPICIOUS_HOSTING'

    return undefined
  }

  #isDappIdInDefaultCatalog(dappId: string): boolean {
    const storedDapp = this.#dapps.get(dappId)

    // Custom dApps are user-added/connected entries, not default catalog entries.
    return !!storedDapp && !storedDapp.isCustom
  }

  /**
   * True when the app is a default Ambire catalog entry - one we ship and keep an eye on - rather
   * than one the user added or connected to on their own. Used to decide how much to trust an app
   * beyond the verification status, e.g. whether to warn about an unlimited approval it requests.
   */
  isDappInDefaultCatalog(url: string): boolean {
    if (!url) return false

    return this.#isDappIdInDefaultCatalog(getDappIdFromUrl(url))
  }

  /**
   * True when the scam checker flags the app at `url`, or the page embedding it, as unsafe:
   * blacklisted, or hosted on a suspicious platform without the user having trusted it. Used to
   * keep auto-login away from such apps, since it signs without showing the warning. Also when the
   * scam list updates are turned off, as the checks still run against the list the app has.
   */
  isDappFlaggedAsUnsafe(url: string, sessionId?: string): boolean {
    const bannerId = this.getDappVerificationBanner([url], { sessionId })?.id

    return (
      bannerId === DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED ||
      bannerId === DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING
    )
  }

  /**
   * Returns the highest-priority dApp verification banner for the provided dApp URLs, or `null` if
   * no banner applies. Also when the scam list updates are turned off, as the checks still run
   * against the list the app has.
   *
   * Priority order:
   * 1) dApp is blacklisted (`BLACKLISTED`)
   * 2) dApp is hosted on a suspicious user-content platform (`SUSPICIOUS_HOSTING`)
   * 3) dApp verification in progress (`LOADING`)
   * 4) dApp verification failed / unknown (`FAILED_TO_GET` or missing status)
   * 5) dApp is verified but not in the default catalog - only while the user hasn't opted out of
   *    the catalog, as without it most apps would get this warning
   *
   * Pass `includeDappNamesInText: false` in single-dApp flows (e.g. SignMessage),
   * where appending the dApp names in the banner text is redundant.
   */
  getDappVerificationBanner(
    dappUrls: string[],
    {
      includeDappNamesInText = true,
      sessionId
    }: { includeDappNamesInText?: boolean; sessionId?: string } = {}
  ): DappVerificationBanner | null {
    const validDappUrls = dappUrls
      .map((url) => url?.toLowerCase())
      .filter((url): url is string => !!url)
    if (!validDappUrls.length) return null

    const sessionForId = sessionId ? this.dappSessions[sessionId] : undefined
    const contextStatus = sessionForId ? this.#getFrameContextStatus(sessionForId) : undefined

    const dappVerificationData = validDappUrls.map((url) => {
      const id = getDappIdFromUrl(url)
      const dapp = this.#dapps.get(id)

      // BLACKLISTED on the dApp itself always wins over any session context status.
      const intrinsic = dapp?.blacklisted
      // The user's trust covers the dApp's own hosting only - never BLACKLISTED, and never a
      // dangerous frame context, whose danger belongs to the document embedding the dApp. Reported
      // as VERIFIED so a trusted dApp stands exactly where any other app outside the catalog does,
      // and still gets the "not in Ambire's catalog" banner below - trust does not vouch for it.
      const isTrustedByUser =
        intrinsic === 'SUSPICIOUS_HOSTING' && !contextStatus && !!dapp?.isTrustedByUser
      return {
        id,
        url,
        // BLACKLISTED on the dApp itself always wins. While the initial storage load is still
        // pending, #dapps may be empty, so a missing record/status doesn't mean verification
        // failed - report LOADING instead (e.g. a sign request right after a service worker wake-up).
        status:
          intrinsic === 'BLACKLISTED'
            ? 'BLACKLISTED'
            : this.initialLoadPromise
              ? 'LOADING'
              : isTrustedByUser
                ? 'VERIFIED'
                : (contextStatus ?? intrinsic),
        // The canonical hostname, so the banner names the site the user believes they are on
        // instead of the fully-qualified spelling a phishing page may navigate to. Falls back to
        // the raw url for inputs the URL parser rejects, which must not throw here.
        name: dapp?.name || getNormalizedHostnameFromUrl(url) || url
      }
    })

    // Returns the names of dApps matching a predicate (e.g. all dapps with BLACKLISTED status).
    const getDappNamesByPredicate = (
      predicate: (item: (typeof dappVerificationData)[number]) => boolean
    ) =>
      Array.from(new Set(dappVerificationData.filter(predicate).map((dapp) => dapp.name))).join(
        ', '
      )

    // Conditionally appends the matching dApp names, separated by ":" for readability.
    const withOptionalDappNames = (baseText: string, dappNames: string) => {
      if (!includeDappNamesInText || !dappNames) return baseText

      const shouldReplaceTrailingPunctuation = baseText.endsWith('.') || baseText.endsWith('!')
      const withColon = shouldReplaceTrailingPunctuation
        ? `${baseText.slice(0, -1)}:`
        : `${baseText}:`

      return `${withColon} ${dappNames}`
    }

    // 1) dApp is blacklisted
    const blacklistedDappNames = getDappNamesByPredicate((dapp) => dapp.status === 'BLACKLISTED')
    if (blacklistedDappNames.length) {
      return {
        id: DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED,
        type: 'error',
        title: 'Potentially harmful app',
        text: withOptionalDappNames(
          "This app didn't pass our safety check. Proceed at your own risk.",
          blacklistedDappNames
        )
      }
    }

    // 2) dApp is hosted on a user-content platform never used by legitimate DeFi protocols
    const suspiciousHostingDapps = dappVerificationData.filter(
      (dapp) => dapp.status === 'SUSPICIOUS_HOSTING'
    )
    if (suspiciousHostingDapps.length) {
      return {
        id: DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING,
        type: 'warning',
        title: 'Suspicious app hosting',
        text: withOptionalDappNames(
          'This app is hosted on a shared platform commonly used for phishing. Be careful - do not sign unless you are certain you trust it.',
          '' // We explicitly don't append the dApp name, because here what matters is the suspicious hosting URL, but showing the name could confuse the user, so we simply don't
        ),
        // A dApp flagged for the document embedding it cannot be trusted away, so the action is
        // offered only while the warning is about the dApps' own hosting.
        trustableDappUrls: contextStatus
          ? []
          : suspiciousHostingDapps.map(({ url }) => url).filter((url) => canBeTrustedByUser(url))
      }
    }

    // 3) dApp verification in progress
    const loadingDappNames = getDappNamesByPredicate((dapp) => dapp.status === 'LOADING')
    if (loadingDappNames.length) {
      return {
        id: DAPP_VERIFICATION_BANNER_IDS.LOADING,
        type: 'warning',
        title: 'Safety check in progress',
        text: withOptionalDappNames(
          "We're still verifying the app. Please wait, or make sure you trust it before signing requests.",
          loadingDappNames
        )
      }
    }

    // 4) dApp verification failed / unknown
    const failedToVerifyDappNames = getDappNamesByPredicate(
      (dapp) => dapp.status === 'FAILED_TO_GET' || !dapp.status
    )
    if (failedToVerifyDappNames.length) {
      return {
        id: DAPP_VERIFICATION_BANNER_IDS.FAILED_TO_GET_OR_UNKNOWN,
        type: 'warning',
        title: "App couldn't be verified",
        text: withOptionalDappNames(
          "We couldn't verify the app. Make sure you trust it before signing requests.",
          failedToVerifyDappNames
        )
      }
    }

    // 5) dApp is not in the default catalog. Not while the catalog is off: it's not downloaded then,
    // so the warning would show for most apps and tell the user nothing
    if (!this.#isDappCatalogEnabled) return null

    const notInCatalogDappNames = getDappNamesByPredicate(
      (dapp) => dapp.status === 'VERIFIED' && !this.#isDappIdInDefaultCatalog(dapp.id)
    )
    if (notInCatalogDappNames.length) {
      return {
        id: DAPP_VERIFICATION_BANNER_IDS.NOT_IN_CATALOG,
        type: 'warning',
        title: "App not in Ambire's catalog",
        text: withOptionalDappNames(
          'App is not on the default Ambire App Catalog. Make sure you trust it before signing requests.',
          notInCatalogDappNames
        )
      }
    }

    return null
  }

  toJSON() {
    // `categories` derives from `dapps`, and both are part of the state sent to the UI.
    // Deriving the list once here keeps a single update from filtering the catalog twice.
    const dapps = this.dapps

    return {
      ...this,
      ...super.toJSON(),
      dapps,
      recentDapps: this.recentDapps,
      disguisedAsMetaMaskDappIds: this.disguisedAsMetaMaskDappIds,
      categories: getDappCategories(dapps),
      dappToConnect: this.dappToConnect
        ? this.#withTrustFlags(this.dappToConnect, !!this.#dappToConnectContextStatus)
        : null,
      isReady: this.isReady,
      trendingTokens: this.trendingTokens,
      shouldRetryFetchAndUpdate: this.shouldRetryFetchAndUpdate,
      retryFetchAndUpdateInterval: this.retryFetchAndUpdateInterval,
      retryFetchAndUpdateAttempts: this.retryFetchAndUpdateAttempts
    }
  }
}
