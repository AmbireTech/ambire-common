import { zeroAddress } from 'viem'

import { RecurringTimeout } from '../../classes/recurringTimeout/recurringTimeout'
import {
  PHISHING_ACTIVE_UPDATE_INTERVAL,
  PHISHING_FAILED_TO_GET_UPDATE_INTERVAL,
  PHISHING_INACTIVE_UPDATE_INTERVAL,
  PHISHING_LIST_WAIT_TIMEOUT
} from '../../consts/intervals'
import { IAccountsController } from '../../interfaces/account'
import { IAddressBookController } from '../../interfaces/addressBook'
import { IEventEmitterRegistryController } from '../../interfaces/eventEmitter'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { Fetch } from '../../interfaces/fetch'
import { BlacklistedStatus, IPhishingController } from '../../interfaces/phishing'
import { IStorageController } from '../../interfaces/storage'
import { IUiController } from '../../interfaces/ui'
import {
  getCachedDomain,
  getDappIdFromUrl,
  getNormalizedHostnameFromUrl
} from '../../libs/dapps/helpers'
import {
  applySortedDelta,
  isSortedUnique,
  sortedIncludes,
  toSortedUnique
} from '../../libs/sortedList/sortedList'
import { fetchWithTimeout } from '../../utils/fetch'
import { forEachInSlices } from '../../utils/scheduler'
import EventEmitter from '../eventEmitter/eventEmitter'
import { SUSPICIOUS_HOSTING_DOMAINS } from './suspiciousHostingDomains'

const SCAMCHECKER_BASE_URL = 'https://cena.ambire.com/api/v3/scamchecker'
const PHISHING_ACTIVE_VIEW_TYPES = new Set(['request-window', 'popup', 'tab'])

function isSuspiciousHostingDomain(url: string): boolean {
  // The canonical hostname, so a fully-qualified host ("my-dapp.vercel.app.") is matched against
  // the list just like the form the user believes they are on.
  const hostname = getNormalizedHostnameFromUrl(url)
  if (hostname === null) return false

  return SUSPICIOUS_HOSTING_DOMAINS.some(
    ({ hostSuffix }) => hostname === hostSuffix || hostname.endsWith(`.${hostSuffix}`)
  )
}

/**
 * Whether the user may mark the dApp at `url` as trusted, silencing the suspicious-hosting warning
 * for it. True only for a dApp on its own subdomain of a platform that hands out one per app: the
 * hostname is then a boundary the browser enforces, so the trust cannot reach anything else
 * published on the platform.
 */
export function canBeTrustedByUser(url: string): boolean {
  const hostname = getNormalizedHostnameFromUrl(url)
  if (hostname === null) return false

  // The leading dot demands a label to the left of the suffix, which is the whole point: it tells
  // one app under the platform apart from the platform's own hostname. "my-dapp.vercel.app" passes,
  // a bare "ipfs.io" does not. Note that isAppPerSubdomain alone does not cover this - a platform
  // that hands out subdomains ("<cid>.ipfs.dweb.link") usually serves by path as well, and a dApp
  // id is only the hostname, so every app on "ipfs.io/ipfs/<cid>" collapses to the same "ipfs.io".
  // Offering the trust action there would let one tap silence the warning for the whole platform.
  // Scoping the trust by path instead would not help: pages on a shared hostname are same-origin,
  // so one of them can drive a trusted one it embeds or opens.
  return SUSPICIOUS_HOSTING_DOMAINS.some(
    ({ hostSuffix, isAppPerSubdomain }) => isAppPerSubdomain && hostname.endsWith(`.${hostSuffix}`)
  )
}

type PhishingDeltaEntry = { op: 'add' | 'remove'; domain?: string; address?: string }

/**
 * Whether a phishing delta entry is an add/remove operation carrying `key` as a string. Entries
 * that are not are dropped by the relayer's own bugs, so they must never reach the local lists.
 */
function isValidDeltaEntry(entry: any, key: 'domain' | 'address'): entry is PhishingDeltaEntry {
  return !!entry && (entry.op === 'add' || entry.op === 'remove') && typeof entry[key] === 'string'
}

/**
 * Reads the `domains` and `addresses` lists out of a relayer phishing response. A missing list is
 * an empty one, but a list of the wrong type means the response is not what we asked for, and
 * applying it would either throw somewhere deeper or quietly corrupt the local lists.
 */
function getListsFromPhishingResponse(
  payload: any,
  url: string
): { domains: any[]; addresses: any[] } {
  const domains = payload?.domains ?? []
  const addresses = payload?.addresses ?? []

  if (!Array.isArray(domains) || !Array.isArray(addresses))
    throw new Error(`Phishing response does not hold domain and address lists (url: ${url})`)

  return { domains, addresses }
}

export class PhishingController extends EventEmitter implements IPhishingController {
  #fetch: Fetch

  #storage: IStorageController

  #addressBook: IAddressBookController

  #accounts: IAccountsController

  #ui: IUiController

  #featureFlags: IFeatureFlagsController

  #isScamAndPhishingCheckerEnabled: boolean

  // Both lists are kept sorted and free of duplicates, so lookups are a binary search. See
  // libs/sortedList for why they are not Sets.
  #domains: string[] = []

  #addresses: string[] = []

  // Local versioning, used for requesting incremental phishing list updates.
  #version: number = 0

  #updatedAt: number | null = null

  #domainsBlacklistedStatus = new Map<string, BlacklistedStatus>()

  #addressesBlacklistedStatus = new Map<string, BlacklistedStatus>()

  #updatePhishingInterval: RecurringTimeout

  #shouldSyncDapps: boolean = false

  #continuouslyUpdatePhishingPromise?: Promise<void>

  // Domain checks that arrived while the local list was empty, waiting for it to be downloaded
  #listSettledListeners = new Set<() => void>()

  get updatePhishingInterval() {
    return this.#updatePhishingInterval
  }

  get shouldSyncDapps() {
    return this.#shouldSyncDapps
  }

  resetShouldSyncDapps() {
    this.#shouldSyncDapps = false
  }

  // Holds the initial load promise, so that one can wait until it completes
  initialLoadPromise?: Promise<void>

  isReady = false

  constructor({
    eventEmitterRegistry,
    fetch,
    storage,
    addressBook,
    accounts,
    ui,
    featureFlags
  }: {
    eventEmitterRegistry?: IEventEmitterRegistryController
    fetch: Fetch
    storage: IStorageController
    addressBook: IAddressBookController
    accounts: IAccountsController
    ui: IUiController
    featureFlags: IFeatureFlagsController
  }) {
    super(eventEmitterRegistry)

    this.#fetch = fetch
    this.#storage = storage
    this.#addressBook = addressBook
    this.#accounts = accounts
    this.#ui = ui
    this.#featureFlags = featureFlags
    this.#isScamAndPhishingCheckerEnabled =
      this.#featureFlags.isFeatureEnabled('scamAndPhishingChecker')

    this.#updatePhishingInterval = new RecurringTimeout(
      async () => this.continuouslyUpdatePhishing(),
      PHISHING_INACTIVE_UPDATE_INTERVAL,
      this.emitError.bind(this)
    )

    this.#ui.uiEvent.on('addView', (view) => {
      const isActiveViewType = PHISHING_ACTIVE_VIEW_TYPES.has(view.type)
      const isAlreadyUsingActiveUpdateInterval =
        this.#updatePhishingInterval.currentTimeout === PHISHING_ACTIVE_UPDATE_INTERVAL

      const shouldSwitchToActiveUpdateInterval =
        isActiveViewType && !isAlreadyUsingActiveUpdateInterval
      if (
        !this.#featureFlags.isFeatureEnabled('scamAndPhishingChecker') ||
        !shouldSwitchToActiveUpdateInterval
      )
        return

      // We must ensure the controller is ready for the update, otherwise there will be
      // a nasty race condition
      if (!this.isReady) {
        this.#updatePhishingInterval.updateTimeout({ timeout: PHISHING_ACTIVE_UPDATE_INTERVAL })
        return
      }

      this.#updatePhishingInterval.restart({
        timeout: PHISHING_ACTIVE_UPDATE_INTERVAL,
        runImmediately: true
      })
    })
    this.#ui.uiEvent.on('removeView', () => {
      const hasAtLeastOneActiveViewOpen = this.#ui.views.some((view) =>
        PHISHING_ACTIVE_VIEW_TYPES.has(view.type)
      )

      const shouldSwitchToInactiveUpdateInterval = !hasAtLeastOneActiveViewOpen
      if (
        !this.#featureFlags.isFeatureEnabled('scamAndPhishingChecker') ||
        !shouldSwitchToInactiveUpdateInterval
      )
        return

      if (!this.isReady) {
        this.#updatePhishingInterval.updateTimeout({ timeout: PHISHING_INACTIVE_UPDATE_INTERVAL })
        return
      }

      this.#updatePhishingInterval.restart({ timeout: PHISHING_INACTIVE_UPDATE_INTERVAL })
    })

    this.#featureFlags.onUpdate(() => {
      const isEnabled = this.#featureFlags.isFeatureEnabled('scamAndPhishingChecker')
      if (isEnabled === this.#isScamAndPhishingCheckerEnabled) return

      this.#isScamAndPhishingCheckerEnabled = isEnabled
      if (!isEnabled) {
        this.#updatePhishingInterval.stop()
        return
      }

      if (!this.isReady) return

      const hasAtLeastOneActiveViewOpen = this.#ui.views.some((view) =>
        PHISHING_ACTIVE_VIEW_TYPES.has(view.type)
      )
      this.#updatePhishingInterval.restart({
        timeout: hasAtLeastOneActiveViewOpen
          ? PHISHING_ACTIVE_UPDATE_INTERVAL
          : PHISHING_INACTIVE_UPDATE_INTERVAL,
        runImmediately: true
      })
    }, 'phishing')
  }

  /**
   * Whether the list may be downloaded: once the user has an account. Before that the user is in
   * onboarding, whose privacy setup may turn the scam checker off (e.g. by picking max privacy), so
   * the list isn't requested until the choice is made. The checks still run, with the stored list.
   * The `MainController` asks for an update when the first account is added, which starts it.
   */
  get #isListDownloadAllowed() {
    return !!this.#accounts.accounts.length
  }

  /**
   * Not called immediately on construction because the data in storage is huge and overwhelming
   * for the mobile app.
   */
  async init() {
    if (this.initialLoadPromise) return this.initialLoadPromise
    if (this.isReady) return
    this.initialLoadPromise = this.#load().finally(() => {
      this.initialLoadPromise = undefined
    })
    return this.initialLoadPromise
  }

  async #load() {
    await this.#featureFlags.initialLoadPromise
    // Decides whether the list may be downloaded, see `#isListDownloadAllowed`
    await this.#accounts.initialLoadPromise

    const phishing = await this.#storage.get('phishing', {
      version: 0,
      updatedAt: 0,
      domains: [],
      addresses: []
    })

    this.#version = phishing.version
    this.#updatedAt = phishing.updatedAt

    // The stored lists are sorted - by the PhishingController when it stores them, and by the
    // sortPhishingLists storage migration for lists stored before that. The check is kept anyway
    // because it is cheap, and the migration runs last, so a failing earlier migration skips it -
    // an unsorted list would then make the binary search silently miss listed domains and
    // addresses.
    const areDomainsSorted = isSortedUnique(phishing.domains)
    const areAddressesSorted = isSortedUnique(phishing.addresses)
    this.#domains = areDomainsSorted ? phishing.domains : toSortedUnique(phishing.domains)
    this.#addresses = areAddressesSorted ? phishing.addresses : toSortedUnique(phishing.addresses)

    if (this.#featureFlags.isFeatureEnabled('scamAndPhishingChecker')) {
      this.updatePhishingInterval.start({ runImmediately: true })
    }

    this.isReady = true
    // A list read from storage answers the checks that were waiting for it right away. An empty
    // one is waited for until the update that init() started has downloaded it.
    if (this.#isListLoaded) this.#notifyListSettled()
    this.emitUpdate()
  }

  /** The local list is loaded when it has at least one domain or one address. */
  get #isListLoaded(): boolean {
    return !!(this.#domains.length || this.#addresses.length)
  }

  /**
   * Resolves once the local list can answer a domain or address check: it was read from storage, or
   * the update that downloads it has finished (or failed). Also resolves after
   * PHISHING_LIST_WAIT_TIMEOUT, so a check never stays LOADING if no update ever runs.
   */
  #waitForListToSettle(): Promise<void> {
    if (this.#isListLoaded) return Promise.resolve()

    return new Promise((resolve) => {
      const settle = () => {
        clearTimeout(timeoutId)
        this.#listSettledListeners.delete(settle)
        resolve()
      }
      const timeoutId = setTimeout(settle, PHISHING_LIST_WAIT_TIMEOUT)
      this.#listSettledListeners.add(settle)
    })
  }

  #getNormalUpdateInterval() {
    const hasActiveViewOpen = this.#ui.views.some((view) =>
      PHISHING_ACTIVE_VIEW_TYPES.has(view.type)
    )

    return hasActiveViewOpen ? PHISHING_ACTIVE_UPDATE_INTERVAL : PHISHING_INACTIVE_UPDATE_INTERVAL
  }

  #notifyListSettled() {
    Array.from(this.#listSettledListeners).forEach((settle) => settle())
  }

  /**
   * Wrapper around #continuouslyUpdatePhishing that:
   * 1) deduplicates concurrent triggers via a shared promise
   * 2) switches to the failed-retry interval when the fetch/update flow throws
   */
  async continuouslyUpdatePhishing() {
    if (!this.#featureFlags.isFeatureEnabled('scamAndPhishingChecker')) return

    // The update decides between a full snapshot and a delta based on the version, so it must not
    // run before the version is read from storage. init() starts the interval once it is.
    if (!this.isReady) return
    // Not during onboarding, see `#isListDownloadAllowed`
    if (!this.#isListDownloadAllowed) return

    if (this.#continuouslyUpdatePhishingPromise) {
      await this.#continuouslyUpdatePhishingPromise

      return
    }

    this.#continuouslyUpdatePhishingPromise = this.#continuouslyUpdatePhishing()
      .catch((err) => {
        this.updatePhishingInterval.updateTimeout({
          timeout: PHISHING_FAILED_TO_GET_UPDATE_INTERVAL
        })
        throw err
      })
      .finally(() => {
        this.#continuouslyUpdatePhishingPromise = undefined
        // Whether the download succeeded or failed, the checks waiting for it have their answer
        this.#notifyListSettled()
      })

    await this.#continuouslyUpdatePhishingPromise
  }

  async #continuouslyUpdatePhishing() {
    // This prevents redundant requests to the relayer
    // when the extension reloads multiple times within a short period.
    const timeSinceLastUpdate = this.#updatedAt ? Date.now() - this.#updatedAt : null
    if (
      this.#updatedAt &&
      timeSinceLastUpdate !== null &&
      timeSinceLastUpdate < this.updatePhishingInterval.currentTimeout
    ) {
      // NOTE: used for debugging only
      // console.log(
      //   `[PhishingController] Skip update (sinceLastUpdate=${Math.floor(timeSinceLastUpdate / 1000)}s, timeout=${Math.floor(this.updatePhishingInterval.currentTimeout / 1000)}s)`
      // )

      return
    }

    // NOTE: used for debugging only
    // console.log(
    //   `[PhishingController] Fetch update (version=${this.#version}, timeout=${Math.floor(this.updatePhishingInterval.currentTimeout / 1000)}s)`
    // )

    // version=0 means no local snapshot yet -> fetch full data.
    // version>0 means we have a checkpoint -> fetch only the delta since that version.
    const res = await fetchWithTimeout(
      this.#fetch,
      this.#version
        ? `${SCAMCHECKER_BASE_URL}/get_update?version=${this.#version}`
        : `${SCAMCHECKER_BASE_URL}/data`,
      {},
      60000
    )

    if (!res.ok || res.status !== 200) {
      throw new Error(`Failed to update phishing (status: ${res.status}, url: ${res.url})`)
    }

    const phishing = await res.json()
    const { domains, addresses } = getListsFromPhishingResponse(phishing, res.url)

    if (this.#version) {
      // Incremental update: apply add/remove operations on top of local lists.
      // Validated before anything is applied, and the version is only moved forward once the whole
      // delta is in. A partly applied delta whose checkpoint had moved would drop those entries for
      // good, since no later delta repeats them.
      const invalidEntryCount =
        domains.filter((entry) => !isValidDeltaEntry(entry, 'domain')).length +
        addresses.filter((entry) => !isValidDeltaEntry(entry, 'address')).length
      if (invalidEntryCount)
        throw new Error(
          `Phishing delta holds ${invalidEntryCount} malformed entries (url: ${res.url})`
        )
      if (typeof phishing.toVersion !== 'number')
        throw new Error(`Phishing delta has no version to move to (url: ${res.url})`)

      this.#domains = applySortedDelta(
        this.#domains,
        domains.map(({ op, domain }: PhishingDeltaEntry) => ({ op, value: domain! }))
      )
      this.#addresses = applySortedDelta(
        this.#addresses,
        addresses.map(({ op, address }: PhishingDeltaEntry) => ({
          op,
          // Normalized to lowercase so getAddressBlacklistedStatus can do a plain lookup,
          // regardless of the casing the relayer used.
          value: address!.toLowerCase()
        }))
      )

      this.#version = phishing.toVersion
    } else {
      // Initial/full update: replace local lists with the server snapshot.
      if (typeof phishing.version !== 'number')
        throw new Error(`Phishing snapshot has no version (url: ${res.url})`)
      if (domains.some((domain) => typeof domain !== 'string'))
        throw new Error(`Phishing snapshot holds domains that are not strings (url: ${res.url})`)
      if (addresses.some((address) => typeof address !== 'string'))
        throw new Error(`Phishing snapshot holds addresses that are not strings (url: ${res.url})`)

      this.#version = phishing.version
      this.#domains = toSortedUnique(domains)
      // Normalized to lowercase so getAddressBlacklistedStatus can do a plain lookup, regardless
      // of the casing the relayer used.
      this.#addresses = toSortedUnique(addresses.map((address: string) => address.toLowerCase()))
    }

    this.#shouldSyncDapps = true
    this.emitUpdate()
    // Not after the storage write below, which can be slow with a big list: the checks only need
    // the lists in memory
    this.#notifyListSettled()

    const updatedAt = Date.now()
    this.#updatedAt = updatedAt

    // The lists are replaced, never mutated, so they can be handed to storage without a copy
    await this.#storage.set('phishing', {
      version: this.#version,
      updatedAt,
      domains: this.#domains,
      addresses: this.#addresses
    })

    if (this.updatePhishingInterval.currentTimeout === PHISHING_FAILED_TO_GET_UPDATE_INTERVAL) {
      this.updatePhishingInterval.updateTimeout({ timeout: this.#getNormalUpdateInterval() })
    }

    // NOTE: used for debugging only
    // console.log(
    //   `[PhishingController] Update applied (version=${this.#version}, domains=${this.#domains.length}, addresses=${this.#addresses.length})`
    // )
  }

  /**
   * Takes a list of dapp domains and returns each with blacklist status. The domains are checked
   * against the local phishing list only - they are never sent to a server, as they reveal which
   * apps the user visits.
   */
  async #fetchAndSetDomainsBlacklistedStatus(
    urls: string[],
    callback?: (res: { [dappId: string]: BlacklistedStatus }) => void
  ) {
    if (!urls.length) return

    // In slices, as the app catalog checks thousands of urls at once and the thread is shared with
    // the UI on mobile
    const dappsData: { dappId: string; url: string }[] = []
    await forEachInSlices(urls, (url) => dappsData.push({ dappId: getDappIdFromUrl(url), url }))

    if (process.env.IS_TESTING === 'true') {
      dappsData.forEach(({ url, dappId }) => {
        // Suspicious hosting check runs before the VERIFIED fallback so the status is set correctly.
        if (isSuspiciousHostingDomain(url)) {
          this.#domainsBlacklistedStatus.set(dappId, 'SUSPICIOUS_HOSTING')
          return
        }
        this.#domainsBlacklistedStatus.set(
          dappId,
          this.#domainsBlacklistedStatus.get(dappId) || 'VERIFIED'
        )
      })

      !!callback &&
        callback(
          Object.fromEntries(
            dappsData.map(({ dappId }) => [dappId, this.#domainsBlacklistedStatus.get(dappId)])
          ) as Record<string, BlacklistedStatus>
        )
      return
    }

    // Priority: BLACKLISTED (phishing DB) > SUSPICIOUS_HOSTING > VERIFIED.
    await forEachInSlices(dappsData, ({ url, dappId }) => {
      if (this.#domains.length && this.#isDomainListed(dappId)) {
        this.#domainsBlacklistedStatus.set(dappId, 'BLACKLISTED')
        return
      }
      if (isSuspiciousHostingDomain(url)) {
        this.#domainsBlacklistedStatus.set(dappId, 'SUSPICIOUS_HOSTING')
        return
      }
      if (this.#domains.length) this.#domainsBlacklistedStatus.set(dappId, 'VERIFIED')
    })

    // The visited domains are never sent to a server. Without the local list a domain can only be
    // resolved once the list is downloaded, so it stays LOADING until then.
    const dappsAwaitingList = dappsData.filter(({ dappId }) => {
      const status = this.#domainsBlacklistedStatus.get(dappId)
      if (!status) return true
      if (['FAILED_TO_GET', 'LOADING'].includes(status)) return true

      return false
    })

    dappsAwaitingList.forEach(({ dappId }) => {
      this.#domainsBlacklistedStatus.set(dappId, 'LOADING')
    })

    !!callback &&
      callback(
        Object.fromEntries(
          dappsData.map(({ dappId }) => [dappId, this.#domainsBlacklistedStatus.get(dappId)])
        ) as Record<string, BlacklistedStatus>
      )
    this.emitUpdate()

    if (!dappsAwaitingList.length) return // there will be dappsAwaitingList only if this.#domains is still empty

    // Not awaited: callers like the app catalog update and the connect prompt must not be held up
    // by the download of the whole list. The callback delivers the final status once it is here.
    this.#resolveDomainsOnceListSettles(dappsAwaitingList, dappsData, callback).catch((error) =>
      this.emitError({
        message: 'Failed to resolve the domains blacklisted status after the list was loaded',
        error,
        level: 'silent'
      })
    )
  }

  async #resolveDomainsOnceListSettles(
    dappsAwaitingList: { dappId: string; url: string }[],
    dappsData: { dappId: string; url: string }[],
    callback?: (res: { [dappId: string]: BlacklistedStatus }) => void
  ) {
    await this.#waitForListToSettle()

    // A list that still is not here (the download failed or timed out) leaves the domain
    // unchecked, which is reported as FAILED_TO_GET rather than left LOADING forever.
    dappsAwaitingList.forEach(({ dappId, url }) => {
      this.#domainsBlacklistedStatus.set(
        dappId,
        this.getDomainBlacklistedStatus(url) || 'FAILED_TO_GET'
      )
    })

    !!callback &&
      callback(
        Object.fromEntries(
          dappsData.map(({ dappId }) => [dappId, this.#domainsBlacklistedStatus.get(dappId)])
        ) as Record<string, BlacklistedStatus>
      )

    this.emitUpdate()
  }

  async #fetchAndSetAddressesBlacklistedStatus(
    addresses: string[],
    callback?: (res: { [dappId: string]: BlacklistedStatus }) => void
  ) {
    // Loads the stored list on demand, as on mobile init() is deferred until the dashboard shows
    // and a check can start before that (e.g. Swap & Bridge opened right after a cold start)
    await this.init()
    // only unique addresses
    addresses = [...new Set(addresses)]

    if (!addresses.length) return

    const addressesInAccounts = addresses.filter((addr) => {
      if (this.#addressBook.contacts.find((c) => c.isWalletAccount && c.address === addr)) {
        return true
      }

      return false
    })

    addresses.forEach((addr) => {
      const status = this.getAddressBlacklistedStatus(addr)
      if (status) this.#addressesBlacklistedStatus.set(addr, status)
    })

    // always return verified for the added accounts
    addressesInAccounts.forEach((addr) => {
      this.#addressesBlacklistedStatus.set(addr, 'VERIFIED')
    })

    // always return verified for the zero address
    if (addresses.includes(zeroAddress)) {
      this.#addressesBlacklistedStatus.set(zeroAddress, 'VERIFIED')
    }

    if (process.env.IS_TESTING === 'true') {
      addresses.forEach((addr) => {
        this.#addressesBlacklistedStatus.set(
          addr,
          this.#addressesBlacklistedStatus.get(addr) || 'VERIFIED'
        )
      })

      !!callback &&
        callback(
          Object.fromEntries(
            addresses.map((addr) => [addr, this.#addressesBlacklistedStatus.get(addr)])
          ) as Record<string, BlacklistedStatus>
        )
      this.emitUpdate()
      return
    }

    // The addresses are never sent to a server. Without the local list an address can only be
    // resolved once the list is downloaded, so it stays LOADING until then.
    const addressesAwaitingList = addresses.filter((addr) => {
      const status = this.#addressesBlacklistedStatus.get(addr)
      if (!status) return true
      if (['FAILED_TO_GET', 'LOADING'].includes(status)) return true
      return false
    })

    addressesAwaitingList.forEach((addr) => {
      this.#addressesBlacklistedStatus.set(addr, 'LOADING')
    })

    !!callback &&
      callback(
        Object.fromEntries(
          addresses.map((addr) => [addr, this.#addressesBlacklistedStatus.get(addr)])
        ) as Record<string, BlacklistedStatus>
      )
    this.emitUpdate()

    if (!addressesAwaitingList.length) return // there will be addressesAwaitingList only if this.#addresses is still empty

    await this.#waitForListToSettle()

    // A list that still is not here (the download failed or timed out) leaves the address
    // unchecked, which is reported as FAILED_TO_GET rather than left LOADING forever.
    addressesAwaitingList.forEach((addr) => {
      this.#addressesBlacklistedStatus.set(
        addr,
        this.getAddressBlacklistedStatus(addr) || 'FAILED_TO_GET'
      )
    })

    !!callback &&
      callback(
        Object.fromEntries(
          addresses.map((addr) => [addr, this.#addressesBlacklistedStatus.get(addr)])
        ) as Record<string, BlacklistedStatus>
      )

    this.emitUpdate()
  }

  async updateDomainsBlacklistedStatus(
    urls: string[],
    callback: (res: { [dappId: string]: BlacklistedStatus }) => void
  ) {
    if (!this.#featureFlags.isFeatureEnabled('scamAndPhishingChecker')) {
      if (!urls.length) return

      const statuses: { [dappId: string]: BlacklistedStatus } = {}
      urls.forEach((url) => {
        statuses[getDappIdFromUrl(url)] = 'FAILED_TO_GET'
      })
      callback(statuses)
      return
    }

    try {
      await this.#fetchAndSetDomainsBlacklistedStatus(urls, callback)
    } catch (err: any) {
      this.emitError({
        message: 'Failed to fetch and update domains blacklisted status',
        error: err,
        level: 'silent'
      })
    }
  }

  async updateAddressesBlacklistedStatus(
    urls: string[],
    callback: (res: { [dappId: string]: BlacklistedStatus }) => void
  ) {
    if (!this.#featureFlags.isFeatureEnabled('scamAndPhishingChecker')) return

    try {
      await this.#fetchAndSetAddressesBlacklistedStatus(urls, callback)
    } catch (err: any) {
      this.emitError({
        message: 'Failed to fetch and update addresses blacklisted status',
        error: err,
        level: 'silent'
      })
    }
  }

  getDomainBlacklistedStatus(url: string): BlacklistedStatus | undefined {
    const dappId = getDappIdFromUrl(url)
    if (!dappId) return undefined

    // BLACKLISTED (phishing DB) always takes highest priority.
    if (this.#domains.length) {
      if (this.#isDomainListed(dappId)) return 'BLACKLISTED'
      if (isSuspiciousHostingDomain(url)) return 'SUSPICIOUS_HOSTING'
      return 'VERIFIED'
    }
    // DB not yet loaded - SUSPICIOUS_HOSTING_DOMAINS still detectable without it.
    if (isSuspiciousHostingDomain(url)) return 'SUSPICIOUS_HOSTING'
    return undefined
  }

  /**
   * Resolves the blacklisted status of an address from the locally stored phishing list, without a
   * network request. Returns undefined while the list is not loaded yet, so that callers can tell
   * "not blacklisted" apart from "not checked yet".
   */
  getAddressBlacklistedStatus(address: string): BlacklistedStatus | undefined {
    if (!this.#isListLoaded) return undefined

    return sortedIncludes(this.#addresses, address.toLowerCase()) ? 'BLACKLISTED' : 'VERIFIED'
  }

  /** Whether the dApp's hostname or its registrable domain is on the phishing list. */
  #isDomainListed(dappId: string): boolean {
    if (sortedIncludes(this.#domains, dappId)) return true

    const registrableDomain = getCachedDomain(dappId)
    return !!registrableDomain && sortedIncludes(this.#domains, registrableDomain)
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      updatePhishingInterval: this.updatePhishingInterval
    }
  }
}
