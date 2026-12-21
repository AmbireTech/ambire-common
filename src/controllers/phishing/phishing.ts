import { zeroAddress } from 'viem'

import { RecurringTimeout } from '../../classes/recurringTimeout/recurringTimeout'
import {
  PHISHING_ACTIVE_UPDATE_INTERVAL,
  PHISHING_FAILED_TO_GET_UPDATE_INTERVAL,
  PHISHING_INACTIVE_UPDATE_INTERVAL
} from '../../consts/intervals'
import { IAccountsController } from '../../interfaces/account'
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
  applyPhishingListDelta,
  BundledPhishingList,
  ComputeSha256,
  fromStoredPhishingListChanges,
  getNoPhishingListChanges,
  isPhishingAddressListed,
  isPhishingDomainListed,
  parseBundledPhishingList,
  PhishingListChanges,
  toStoredPhishingListChanges
} from '../../libs/phishingList/phishingList'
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

  #accounts: IAccountsController

  #ui: IUiController

  #featureFlags: IFeatureFlagsController

  // Whether the list may be updated from the relayer. The checks run either way, against the
  // bundled list and the changes downloaded so far.
  #isScamAndPhishingCheckerEnabled: boolean

  #getBundledPhishingList: () => Promise<Uint8Array>

  #computeSha256?: ComputeSha256

  // The list the app ships with, and the changes downloaded since. Both stay null when the bundled
  // list could not be read; there is no list to check against then. See libs/phishingList.
  #bundle: BundledPhishingList | null = null

  #changes: PhishingListChanges | null = null

  #updatedAt: number | null = null

  #domainsBlacklistedStatus = new Map<string, BlacklistedStatus>()

  #addressesBlacklistedStatus = new Map<string, BlacklistedStatus>()

  #updatePhishingInterval: RecurringTimeout

  #shouldSyncDapps: boolean = false

  #continuouslyUpdatePhishingPromise?: Promise<void>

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
    accounts,
    ui,
    featureFlags,
    getBundledPhishingList,
    computeSha256
  }: {
    eventEmitterRegistry?: IEventEmitterRegistryController
    fetch: Fetch
    storage: IStorageController
    accounts: IAccountsController
    ui: IUiController
    featureFlags: IFeatureFlagsController
    /**
     * Reads the phishing list file the app ships with (built by
     * `scripts/phishing/buildPhishingListBinary.js`). Only the platform knows where it is: a file
     * in the extension package, a native asset in the mobile app.
     */
    getBundledPhishingList: () => Promise<Uint8Array>
    /**
     * Computes the SHA-256 of a domain, to look it up in the bundled list. Each check of a domain
     * computes one or two. The mobile app passes the native one, as the JS default costs about 12
     * times more on Hermes, which has no JIT compiler. It must give the same bytes.
     */
    computeSha256?: ComputeSha256
  }) {
    super(eventEmitterRegistry)

    this.#fetch = fetch
    this.#storage = storage
    this.#accounts = accounts
    this.#ui = ui
    this.#featureFlags = featureFlags
    this.#getBundledPhishingList = getBundledPhishingList
    this.#computeSha256 = computeSha256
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
   * Not called immediately on construction because the list is large and kept off the boot path
   * of the mobile app. A check that comes first loads it on demand.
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

    try {
      this.#bundle = parseBundledPhishingList(await this.#getBundledPhishingList())
    } catch (error: any) {
      // The list ships with the app, so this is a broken build or package. Checks end as
      // FAILED_TO_GET, and nothing can be downloaded, since updates are changes to this list.
      this.emitError({
        level: 'silent',
        message: 'The built-in scam and phishing list could not be read.',
        error: error instanceof Error ? error : new Error(`Bundled phishing list error: ${error}`)
      })
    }

    if (this.#bundle) {
      try {
        this.#changes = await this.#readStoredChanges(this.#bundle)
      } catch (error: any) {
        // The storage failed. The checks then use the bundled list alone, and the next update asks
        // for the changes since it and stores them in place of what could not be read or written.
        this.emitError({
          level: 'silent',
          message: 'The saved updates of the scam and phishing list could not be loaded.',
          error: error instanceof Error ? error : new Error(`Phishing list changes error: ${error}`)
        })
        this.#changes = getNoPhishingListChanges(this.#bundle)
      }
    }

    if (this.#featureFlags.isFeatureEnabled('scamAndPhishingChecker')) {
      this.updatePhishingInterval.start({ runImmediately: true })
    }

    this.isReady = true
    this.emitUpdate()
  }

  /**
   * The changes stored for this bundled list, or none. Changes made for another bundled version -
   * the app was updated since - mean nothing on top of this one, so they are dropped and the next
   * update asks for the changes since the bundled version.
   *
   * Without changes stored for this bundled list, this is its first use on the device: the saved
   * app statuses were checked against another list, or none, and the opt-out leaves no update to
   * check them again. So they are checked again now, and an empty record for this list replaces
   * what was stored, so the next start does not check them again.
   */
  async #readStoredChanges(bundle: BundledPhishingList): Promise<PhishingListChanges> {
    const stored = await this.#storage.get('phishingListChanges', null)
    if (stored) {
      try {
        const changes = fromStoredPhishingListChanges(stored)
        if (changes.baseVersion === bundle.version) {
          this.#updatedAt = typeof stored.updatedAt === 'number' ? stored.updatedAt : null
          return changes
        }
      } catch (error: any) {
        this.emitError({
          level: 'silent',
          message: 'The saved updates of the scam and phishing list could not be read.',
          error
        })
      }
    }

    const noChanges = getNoPhishingListChanges(bundle)
    // Before the write, so the saved apps are checked again even when the write fails
    this.#shouldSyncDapps = true
    await this.#storage.set('phishingListChanges', toStoredPhishingListChanges(noChanges))

    return noChanges
  }

  /**
   * The list is loaded once both the bundled list and the stored changes are read. A check that
   * comes between the two must wait, as `#isDomainListed` finds no domain while the changes are
   * not read.
   */
  get #isListLoaded(): boolean {
    return !!this.#bundle && !!this.#changes
  }

  /**
   * Resolves once a domain or address check can be answered: the list is loaded, or its load
   * finished without a list. Starts the load if nothing did yet, so a check that comes before the
   * app's own init() (e.g. a connect request while the mobile app is starting) does not wait for it.
   */
  async #waitForListToLoad(): Promise<void> {
    if (this.#isListLoaded || this.isReady) return

    await this.init()
  }

  #getNormalUpdateInterval() {
    const hasActiveViewOpen = this.#ui.views.some((view) =>
      PHISHING_ACTIVE_VIEW_TYPES.has(view.type)
    )

    return hasActiveViewOpen ? PHISHING_ACTIVE_UPDATE_INTERVAL : PHISHING_INACTIVE_UPDATE_INTERVAL
  }

  /**
   * Wrapper around #continuouslyUpdatePhishing that:
   * 1) deduplicates concurrent triggers via a shared promise
   * 2) switches to the failed-retry interval when the fetch/update flow throws
   */
  async continuouslyUpdatePhishing() {
    // The opt-out stops the downloads only; the checks keep using the list the app has
    if (!this.#featureFlags.isFeatureEnabled('scamAndPhishingChecker')) return

    // The update asks for the changes since the version it has, so it must not run before the
    // bundled list and the stored changes are read. init() starts the interval once they are.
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
      })

    await this.#continuouslyUpdatePhishingPromise
  }

  async #continuouslyUpdatePhishing() {
    // Updates are changes to the bundled list, so without it there is nothing to apply them to
    const bundle = this.#bundle
    const currentChanges = this.#changes
    if (!bundle || !currentChanges) return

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
    //   `[PhishingController] Fetch update (version=${currentChanges.version}, timeout=${Math.floor(this.updatePhishingInterval.currentTimeout / 1000)}s)`
    // )

    // Always the changes since the version we have - the bundled one on a new install. There is
    // no full download: the bundled list is refreshed with every release.
    const res = await fetchWithTimeout(
      this.#fetch,
      `${SCAMCHECKER_BASE_URL}/get_update?version=${currentChanges.version}`,
      {},
      60000
    )

    if (!res.ok || res.status !== 200) {
      throw new Error(`Failed to update phishing (status: ${res.status}, url: ${res.url})`)
    }

    const phishing = await res.json()
    const { domains, addresses } = getListsFromPhishingResponse(phishing, res.url)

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
    if (!Number.isInteger(phishing.toVersion) || phishing.toVersion < currentChanges.version)
      throw new Error(`Phishing delta has no valid version to move to (url: ${res.url})`)

    // Addresses are matched as bytes, so the casing the relayer used does not matter
    const { changes, skippedAddressCount } = applyPhishingListDelta(bundle, currentChanges, {
      toVersion: phishing.toVersion,
      domains,
      addresses
    })
    if (skippedAddressCount) {
      this.emitError({
        level: 'silent',
        message: 'Some entries of the scam and phishing list update were skipped.',
        error: new Error(
          `Phishing delta holds ${skippedAddressCount} addresses that are not addresses (url: ${res.url})`
        )
      })
    }

    this.#changes = changes
    this.#shouldSyncDapps = true
    this.emitUpdate()

    const updatedAt = Date.now()
    this.#updatedAt = updatedAt

    // Only the changes since the bundled list, which stay small, never the whole list. They are
    // written whole each time, and a new release starts them over.
    await this.#storage.set('phishingListChanges', {
      ...toStoredPhishingListChanges(changes),
      updatedAt
    })

    if (this.updatePhishingInterval.currentTimeout === PHISHING_FAILED_TO_GET_UPDATE_INTERVAL) {
      this.updatePhishingInterval.updateTimeout({ timeout: this.#getNormalUpdateInterval() })
    }

    // NOTE: used for debugging only
    // console.log(
    //   `[PhishingController] Update applied (version=${changes.version}, baseVersion=${changes.baseVersion})`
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

    // Priority: BLACKLISTED (phishing DB) > SUSPICIOUS_HOSTING > VERIFIED.
    const isListLoaded = this.#isListLoaded
    await forEachInSlices(dappsData, ({ url, dappId }) => {
      if (isListLoaded && this.#isDomainListed(dappId)) {
        this.#domainsBlacklistedStatus.set(dappId, 'BLACKLISTED')
        return
      }
      if (isSuspiciousHostingDomain(url)) {
        this.#domainsBlacklistedStatus.set(dappId, 'SUSPICIOUS_HOSTING')
        return
      }
      if (isListLoaded) this.#domainsBlacklistedStatus.set(dappId, 'VERIFIED')
    })

    // The visited domains are never sent to a server. Without the local list a domain can only be
    // resolved once the bundled list is loaded, so it stays LOADING until then.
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

    if (!dappsAwaitingList.length) return // there will be dappsAwaitingList only if the list is not loaded yet

    // Not awaited: callers like the app catalog update and the connect prompt must not be held up
    // by the load of the list. The callback delivers the final status once it is here.
    this.#resolveDomainsOnceListLoads(dappsAwaitingList, dappsData, callback).catch((error) =>
      this.emitError({
        message: 'Failed to resolve the domains blacklisted status after the list was loaded',
        error,
        level: 'silent'
      })
    )
  }

  async #resolveDomainsOnceListLoads(
    dappsAwaitingList: { dappId: string; url: string }[],
    dappsData: { dappId: string; url: string }[],
    callback?: (res: { [dappId: string]: BlacklistedStatus }) => void
  ) {
    await this.#waitForListToLoad()

    // A list that still is not here (the bundled list could not be read) leaves the domain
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
    await this.initialLoadPromise
    // only unique addresses
    addresses = [...new Set(addresses)]

    if (!addresses.length) return

    addresses.forEach((addr) => {
      const status = this.getAddressBlacklistedStatus(addr)
      if (status) this.#addressesBlacklistedStatus.set(addr, status)
    })

    // always return verified for the zero address
    if (addresses.includes(zeroAddress)) {
      this.#addressesBlacklistedStatus.set(zeroAddress, 'VERIFIED')
    }

    // The addresses are never sent to a server. Without the local list an address can only be
    // resolved once the bundled list is loaded, so it stays LOADING until then.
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

    if (!addressesAwaitingList.length) return // there will be addressesAwaitingList only if the list is not loaded yet

    await this.#waitForListToLoad()

    // A list that still is not here (the bundled list could not be read) leaves the address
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

  /** Checks the domains also when list updates are turned off, against the list the app has. */
  async updateDomainsBlacklistedStatus(
    urls: string[],
    callback: (res: { [dappId: string]: BlacklistedStatus }) => void
  ) {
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

  /** Checks the addresses also when list updates are turned off, against the list the app has. */
  async updateAddressesBlacklistedStatus(
    urls: string[],
    callback: (res: { [dappId: string]: BlacklistedStatus }) => void
  ) {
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
    if (this.#isListLoaded) {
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
    if (!this.#bundle || !this.#changes) return undefined

    return isPhishingAddressListed(this.#bundle, this.#changes, address)
      ? 'BLACKLISTED'
      : 'VERIFIED'
  }

  /** Whether the dApp's hostname or its registrable domain is on the phishing list. */
  #isDomainListed(dappId: string): boolean {
    if (!this.#bundle || !this.#changes) return false
    if (isPhishingDomainListed(this.#bundle, this.#changes, dappId, this.#computeSha256))
      return true

    const registrableDomain = getCachedDomain(dappId)
    return (
      !!registrableDomain &&
      registrableDomain !== dappId &&
      isPhishingDomainListed(this.#bundle, this.#changes, registrableDomain, this.#computeSha256)
    )
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      updatePhishingInterval: this.updatePhishingInterval
    }
  }
}
