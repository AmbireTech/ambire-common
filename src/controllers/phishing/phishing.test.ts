import { createHash } from 'crypto'
import fetch from 'node-fetch'

import { expect, jest } from '@jest/globals'

import { suppressConsole } from '../../../test/helpers/console'
import { makeMainController } from '../../../test/helpers/mainController'
import { makeBundledPhishingListLoader, TestPhishingList } from '../../../test/helpers/phishing'
import {
  PHISHING_ACTIVE_UPDATE_INTERVAL,
  PHISHING_INACTIVE_UPDATE_INTERVAL
} from '../../consts/intervals'
import { Account } from '../../interfaces/account'
import { IStorageController } from '../../interfaces/storage'
import {
  applyPhishingListDelta,
  getNoPhishingListChanges,
  parseBundledPhishingList,
  PhishingListDelta,
  toStoredPhishingListChanges
} from '../../libs/phishingList/phishingList'
import { canBeTrustedByUser, PhishingController } from './phishing'
import { SUSPICIOUS_HOSTING_DOMAINS } from './suspiciousHostingDomains'

const TEST_ACCOUNT_ADDR = '0xA11Ce00000000000000000000000000000000000'
const testAccount: Account = {
  addr: TEST_ACCOUNT_ADDR,
  associatedKeys: [TEST_ACCOUNT_ADDR],
  initialPrivileges: [],
  creation: null,
  preferences: { label: '', pfp: TEST_ACCOUNT_ADDR }
}
const SCAMCHECKER_BASE_URL = 'https://cena.ambire.com/api/v3/scamchecker'
// Any timestamp far enough in the past that the "skip a recent update" guard lets the update run.
const STALE_UPDATED_AT = 1

// The list is downloaded only once the user has an account, i.e. after onboarding
const seedAccount = async (storageCtrl: IStorageController) => {
  await storageCtrl.set('accounts', [testAccount])
}

/** Stores the changes `delta` makes to the bundled `list`, as an earlier update would have. */
const seedListChanges = async (
  storageCtrl: IStorageController,
  list: TestPhishingList,
  delta: PhishingListDelta,
  baseVersion?: number
) => {
  const bundle = parseBundledPhishingList(await makeBundledPhishingListLoader(list)())
  const { changes } = applyPhishingListDelta(bundle, getNoPhishingListChanges(bundle), delta)
  await storageCtrl.set('phishingListChanges', {
    ...toStoredPhishingListChanges(changes),
    baseVersion: baseVersion ?? changes.baseVersion,
    updatedAt: STALE_UPDATED_AT
  })
}

/** Serves the scamchecker requests locally and records them; the rest goes to the real fetch. */
const makeScamcheckerFetch = (
  getResponse: (url: string) => { ok: boolean; status: number; body: any }
) => {
  const requests: { url: string; body?: string }[] = []
  const mockFetch = jest.fn((url: string, options?: any) => {
    if (!url.startsWith(SCAMCHECKER_BASE_URL)) return (fetch as any)(url, options)

    requests.push({ url, body: options?.body })
    const { ok, status, body } = getResponse(url)

    return Promise.resolve({ ok, status, url, json: async () => body })
  })

  return { mockFetch, requests }
}

// makeMainController stubs the update out for every other test
const restoreListUpdates = () => {
  ;(
    PhishingController.prototype.continuouslyUpdatePhishing as unknown as jest.SpiedFunction<
      PhishingController['continuouslyUpdatePhishing']
    >
  ).mockRestore()
}

// The test app ships with a list of these domains and addresses.
const prepareTest = async (
  phishingDomains: string[] = [],
  phishingAddresses: string[] = [],
  // Return the controller before init() so a test can observe the pre-load state.
  skipInit = false
) => {
  const { mainCtrl } = await makeMainController(undefined, {
    skipDappsAndPhishingInit: skipInit,
    overrides: {
      getBundledPhishingList: makeBundledPhishingListLoader({
        domains: phishingDomains,
        addresses: phishingAddresses
      })
    }
  })

  return { controller: mainCtrl.phishing, ui: mainCtrl.ui, mainCtrl }
}

const flushMicrotaskQueue = async () => Promise.resolve()
// Lets the work that continues after a resolved promise finish, e.g. a check waiting for the list
const flushPendingWork = async () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve)
  })

const removeAllViews = (ui: Awaited<ReturnType<typeof prepareTest>>['ui']) => {
  ui.views.map((view) => view.id).forEach((viewId) => ui.removeView(viewId))
}

describe('PhishingController', () => {
  test('should initialize', async () => {
    const { controller } = await prepareTest()
    expect(controller).toBeDefined()
  })

  test('should enable the scam and phishing checker by default', async () => {
    const { controller, mainCtrl } = await prepareTest()

    expect(mainCtrl.featureFlags.isFeatureEnabled('scamAndPhishingChecker')).toBe(true)
    expect(controller.updatePhishingInterval.running).toBe(true)
  })

  test('checks domains and addresses against the bundled list, and downloads nothing, when list updates are turned off', async () => {
    const scamAddress = '0x20a9ff01b49cd8967cdd8081c547236eed1d1a4e'
    const { mockFetch, requests } = makeScamcheckerFetch(() => ({
      ok: true,
      status: 200,
      body: { toVersion: 2, domains: [{ op: 'add', domain: 'example.com' }], addresses: [] }
    }))
    const { mainCtrl } = await makeMainController(seedAccount, {
      skipDappsAndPhishingInit: true,
      overrides: {
        fetch: mockFetch,
        featureFlags: { scamAndPhishingChecker: false },
        getBundledPhishingList: makeBundledPhishingListLoader({
          domains: ['foourmemez.com'],
          addresses: [scamAddress]
        })
      }
    })
    restoreListUpdates()
    const controller = mainCtrl.phishing

    await controller.init()
    expect(controller.updatePhishingInterval.running).toBe(false)

    const addressCallback = jest.fn()
    await controller.continuouslyUpdatePhishing()
    await controller.updateAddressesBlacklistedStatus([scamAddress], addressCallback)

    expect(requests).toEqual([])
    expect(controller.getDomainBlacklistedStatus('https://foourmemez.com')).toBe('BLACKLISTED')
    expect(controller.getDomainBlacklistedStatus('https://example.com')).toBe('VERIFIED')
    expect(addressCallback).toHaveBeenLastCalledWith({ [scamAddress]: 'BLACKLISTED' })
  })

  test('should check addresses when the checker is enabled', async () => {
    const address = '0x20a9ff01b49cd8967cdd8081c547236eed1d1a4e'
    const { controller } = await prepareTest([], [address])
    const callback = jest.fn()

    await controller.updateAddressesBlacklistedStatus([address], callback)

    expect(callback).toHaveBeenCalledWith({ [address]: 'BLACKLISTED' })
  })

  test('should stop updates when disabled and restart immediately when re-enabled', async () => {
    const { controller, mainCtrl } = await prepareTest()
    const stopSpy = jest.spyOn(controller.updatePhishingInterval, 'stop')

    await mainCtrl.featureFlags.setFeatureFlag('scamAndPhishingChecker', false)
    expect(stopSpy).toHaveBeenCalled()

    const restartSpy = jest.spyOn(controller.updatePhishingInterval, 'restart')
    await mainCtrl.featureFlags.setFeatureFlag('scamAndPhishingChecker', true)

    expect(restartSpy).toHaveBeenCalledWith({
      timeout: PHISHING_INACTIVE_UPDATE_INTERVAL,
      runImmediately: true
    })
  })

  describe('deferred init', () => {
    test('isReady is false before init() and true after the load completes', async () => {
      const { controller } = await prepareTest(['foourmemez.com'], [], true)

      expect(controller.isReady).toBe(false)

      await controller.init()

      expect(controller.isReady).toBe(true)
    })

    test('init() is idempotent: concurrent and repeat calls read the list and the stored changes once', async () => {
      const loadBundledList = makeBundledPhishingListLoader({ domains: ['foourmemez.com'] })
      const loaderSpy = jest.fn(loadBundledList)
      const { mainCtrl } = await makeMainController(undefined, {
        skipDappsAndPhishingInit: true,
        overrides: { getBundledPhishingList: loaderSpy }
      })
      const controller = mainCtrl.phishing
      const storageGetSpy = jest.spyOn(mainCtrl.storage, 'get')

      await Promise.all([controller.init(), controller.init(), controller.init()])
      await controller.init()

      expect(loaderSpy).toHaveBeenCalledTimes(1)
      const changesReads = storageGetSpy.mock.calls.filter(([key]) => key === 'phishingListChanges')
      expect(changesReads).toHaveLength(1)
      // The whole list of older versions is never read again
      expect(storageGetSpy.mock.calls.some(([key]) => key === 'phishing')).toBe(false)

      storageGetSpy.mockRestore()
    })
  })

  test('should get dapps blacklisted status', async () => {
    const { controller } = await prepareTest(['foourmemez.com'])
    expect(controller.getDomainBlacklistedStatus('https://foourmemez.com')).toBe('BLACKLISTED')
    expect(controller.getDomainBlacklistedStatus('https://rewards.ambire.com')).toBe('VERIFIED')
  })

  test('looks domains up with the SHA-256 the app passes', async () => {
    const computeSha256 = jest.fn((text: string) =>
      createHash('sha256').update(text, 'utf8').digest()
    )
    const { mainCtrl } = await makeMainController(undefined, {
      overrides: {
        getBundledPhishingList: makeBundledPhishingListLoader({ domains: ['scam.example'] }),
        computeSha256
      }
    })
    const controller = mainCtrl.phishing
    await controller.init()

    expect(controller.getDomainBlacklistedStatus('https://app.scam.example')).toBe('BLACKLISTED')
    expect(controller.getDomainBlacklistedStatus('https://uniswap.org')).toBe('VERIFIED')
    // The hostname, then its registrable domain
    expect(computeSha256).toHaveBeenCalledWith('app.scam.example')
    expect(computeSha256).toHaveBeenCalledWith('scam.example')
    controller.updatePhishingInterval.stop()
  })

  test('works the status of a domain out once for the same list, and again after the list changes', async () => {
    const url = 'https://app.scam.example'
    const { mockFetch } = makeScamcheckerFetch(() => ({
      ok: true,
      status: 200,
      body: { toVersion: 2, domains: [{ op: 'add', domain: 'scam.example' }], addresses: [] }
    }))
    const computeSha256 = jest.fn((text: string) =>
      Uint8Array.from(createHash('sha256').update(text).digest())
    )
    const { mainCtrl } = await makeMainController(seedAccount, {
      overrides: { fetch: mockFetch, computeSha256 }
    })
    restoreListUpdates()
    const controller = mainCtrl.phishing

    expect(controller.getDomainBlacklistedStatus(url)).toBe('VERIFIED')
    const hashCount = computeSha256.mock.calls.length
    expect(hashCount).toBeGreaterThan(0)
    expect(controller.getDomainBlacklistedStatus(url)).toBe('VERIFIED')
    expect(computeSha256).toHaveBeenCalledTimes(hashCount)

    await controller.continuouslyUpdatePhishing()
    expect(controller.getDomainBlacklistedStatus(url)).toBe('BLACKLISTED')

    controller.updatePhishingInterval.stop()
  })

  test('should blacklist subdomains of a listed domain', async () => {
    const { controller } = await prepareTest(['foourmemez.com'])
    expect(controller.getDomainBlacklistedStatus('https://app.foourmemez.com')).toBe('BLACKLISTED')
    expect(controller.getDomainBlacklistedStatus('https://foourmemez.com.evil.io')).toBe('VERIFIED')
  })

  test('should get addresses blacklisted status', async () => {
    const { controller } = await prepareTest([], ['0x20a9ff01b49cd8967cdd8081c547236eed1d1a4e'])
    expect(
      controller.getDomainBlacklistedStatus('https://0x20a9ff01b49cd8967cdd8081c547236eed1d1a4e')
    ).not.toBe('BLACKLISTED') // addresses are checked separately via updateAddressesBlacklistedStatus
  })

  describe('getAddressBlacklistedStatus', () => {
    const LOWERCASE_SCAM_ADDRESS = '0x20a9ff01b49cd8967cdd8081c547236eed1d1a4e'
    const CHECKSUMMED_SCAM_ADDRESS = '0x20A9Ff01B49cD8967Cdd8081C547236EED1D1a4e'
    const SAFE_ADDRESS = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'

    test('should return BLACKLISTED for a listed address, whatever the casing of the checked address', async () => {
      const { controller } = await prepareTest([], [LOWERCASE_SCAM_ADDRESS])
      expect(controller.getAddressBlacklistedStatus(LOWERCASE_SCAM_ADDRESS)).toBe('BLACKLISTED')
      expect(controller.getAddressBlacklistedStatus(CHECKSUMMED_SCAM_ADDRESS)).toBe('BLACKLISTED')
    })

    test('should return VERIFIED for an address that is not in the list', async () => {
      const { controller } = await prepareTest([], [LOWERCASE_SCAM_ADDRESS])
      expect(controller.getAddressBlacklistedStatus(SAFE_ADDRESS)).toBe('VERIFIED')
    })

    test('should return VERIFIED and never throw for input that is not an address', async () => {
      const { controller } = await prepareTest([], [LOWERCASE_SCAM_ADDRESS])
      expect(controller.getAddressBlacklistedStatus('not-an-address')).toBe('VERIFIED')
      expect(controller.getAddressBlacklistedStatus('')).toBe('VERIFIED')
    })

    test('should return undefined while the list is not loaded, so that callers can tell it apart from a checked address', async () => {
      const { controller } = await prepareTest([], [LOWERCASE_SCAM_ADDRESS], true)
      expect(controller.getAddressBlacklistedStatus(LOWERCASE_SCAM_ADDRESS)).toBeUndefined()
    })
  })

  test('should switch phishing update interval to active when an active view is added and back to inactive when all active views are closed', async () => {
    const { controller, ui } = await prepareTest()

    removeAllViews(ui)
    await flushMicrotaskQueue()

    expect(controller.updatePhishingInterval.currentTimeout).toBe(PHISHING_INACTIVE_UPDATE_INTERVAL)

    ui.addView({
      id: 'phishing-test-request-window-1',
      type: 'request-window',
      currentRoute: 'sign-account-op',
      isReady: true
    })
    await flushMicrotaskQueue()
    expect(controller.updatePhishingInterval.currentTimeout).toBe(PHISHING_ACTIVE_UPDATE_INTERVAL)

    ui.removeView('phishing-test-request-window-1')
    await flushMicrotaskQueue()
    expect(controller.updatePhishingInterval.currentTimeout).toBe(PHISHING_INACTIVE_UPDATE_INTERVAL)
  })

  test('should restart phishing interval immediately when an active view is added', async () => {
    const { controller, ui } = await prepareTest()
    const restartSpy = jest.spyOn(controller.updatePhishingInterval, 'restart')

    removeAllViews(ui)

    ui.addView({
      id: 'phishing-test-request-window-2',
      type: 'request-window',
      currentRoute: 'sign-account-op',
      isReady: true
    })

    expect(restartSpy).toHaveBeenCalledWith({
      timeout: PHISHING_ACTIVE_UPDATE_INTERVAL,
      runImmediately: true
    })
  })

  describe('update on boot', () => {
    const BUNDLED_SCAM_ADDRESS = '0x20a9ff01b49cd8967cdd8081c547236eed1d1a4e'
    const CHECKSUMMED_DELTA_SCAM_ADDRESS = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const BUNDLED_SCAM_DOMAIN = 'foourmemez.com'
    const DELTA_SCAM_DOMAIN = 'wallet-premium.org'
    const BUNDLED_VERSION = 1
    const SERVER_VERSION = 2

    const getUpdateResponse = {
      fromVersion: BUNDLED_VERSION,
      toVersion: SERVER_VERSION,
      domains: [{ op: 'add', domain: DELTA_SCAM_DOMAIN }],
      addresses: [{ op: 'add', address: CHECKSUMMED_DELTA_SCAM_ADDRESS }]
    }

    /**
     * Builds a controller whose bundled list read is held back until the returned
     * `releaseBundledList` is called, so a test can act on it while init() is still loading.
     */
    const prepareBootRaceTest = async () => {
      const { mockFetch, requests } = makeScamcheckerFetch(() => ({
        ok: true,
        status: 200,
        body: getUpdateResponse
      }))
      let releaseBundledList: () => void = () => {}
      const bundledListGate = new Promise<void>((resolve) => {
        releaseBundledList = resolve
      })
      const loadBundledList = makeBundledPhishingListLoader({
        version: BUNDLED_VERSION,
        domains: [BUNDLED_SCAM_DOMAIN],
        addresses: [BUNDLED_SCAM_ADDRESS]
      })

      const { mainCtrl } = await makeMainController(seedAccount, {
        skipDappsAndPhishingInit: true,
        overrides: {
          fetch: mockFetch,
          getBundledPhishingList: async () => {
            await bundledListGate
            return loadBundledList()
          }
        }
      })
      restoreListUpdates()

      const controller = mainCtrl.phishing
      const getFetchedUrls = () => requests.map(({ url }) => url)

      return {
        controller,
        mainCtrl,
        ui: mainCtrl.ui,
        getFetchedUrls,
        releaseBundledList,
        cleanup: () => controller.updatePhishingInterval.stop()
      }
    }

    test('a view added before init() only arms the active interval and fetches nothing', async () => {
      const { controller, ui, getFetchedUrls, releaseBundledList, cleanup } =
        await prepareBootRaceTest()

      removeAllViews(ui)
      ui.addView({
        id: 'phishing-boot-race-request-window',
        type: 'request-window',
        currentRoute: 'sign-account-op',
        isReady: true
      })
      await flushMicrotaskQueue()

      // An update here would not know which version to ask the changes from
      expect(controller.isReady).toBe(false)
      expect(controller.updatePhishingInterval.running).toBe(false)
      expect(controller.updatePhishingInterval.currentTimeout).toBe(PHISHING_ACTIVE_UPDATE_INTERVAL)
      expect(getFetchedUrls()).toHaveLength(0)

      releaseBundledList()
      await controller.init()
      await controller.updatePhishingInterval.promise

      // init() starts the interval, so the update finally runs - from the bundled version, and on
      // the active timeout the view asked for.
      expect(controller.updatePhishingInterval.currentTimeout).toBe(PHISHING_ACTIVE_UPDATE_INTERVAL)
      expect(getFetchedUrls()).toEqual([
        `${SCAMCHECKER_BASE_URL}/get_update?version=${BUNDLED_VERSION}`
      ])
      expect(controller.getDomainBlacklistedStatus(`https://${DELTA_SCAM_DOMAIN}`)).toBe(
        'BLACKLISTED'
      )
      // The bundled entries survive a delta, and the added one is matched whatever its casing.
      expect(controller.getDomainBlacklistedStatus(`https://${BUNDLED_SCAM_DOMAIN}`)).toBe(
        'BLACKLISTED'
      )
      expect(controller.getAddressBlacklistedStatus(CHECKSUMMED_DELTA_SCAM_ADDRESS)).toBe(
        'BLACKLISTED'
      )
      expect(controller.getAddressBlacklistedStatus(BUNDLED_SCAM_ADDRESS)).toBe('BLACKLISTED')

      cleanup()
    })

    test('an update called while init() is loading fetches nothing, and init() runs it from the bundled version', async () => {
      const { controller, getFetchedUrls, releaseBundledList, cleanup } =
        await prepareBootRaceTest()

      const initPromise = controller.init()
      await controller.continuouslyUpdatePhishing()

      // The early call returns without fetching, since init() has not read the list yet.
      expect(controller.isReady).toBe(false)
      expect(getFetchedUrls()).toHaveLength(0)

      releaseBundledList()
      await initPromise
      await controller.updatePhishingInterval.promise

      // Only the update init() starts runs, and it asks for the changes since the bundled version.
      expect(getFetchedUrls()).toEqual([
        `${SCAMCHECKER_BASE_URL}/get_update?version=${BUNDLED_VERSION}`
      ])

      cleanup()
    })

    test('an update called before init() was ever called fetches nothing', async () => {
      const { controller, getFetchedUrls, releaseBundledList, cleanup } =
        await prepareBootRaceTest()

      releaseBundledList()
      await controller.continuouslyUpdatePhishing()
      await flushMicrotaskQueue()

      expect(controller.initialLoadPromise).toBeUndefined()
      expect(controller.isReady).toBe(false)
      expect(controller.updatePhishingInterval.running).toBe(false)
      expect(getFetchedUrls()).toHaveLength(0)

      await controller.init()
      await controller.updatePhishingInterval.promise

      expect(getFetchedUrls()).toEqual([
        `${SCAMCHECKER_BASE_URL}/get_update?version=${BUNDLED_VERSION}`
      ])
      expect(controller.getAddressBlacklistedStatus(BUNDLED_SCAM_ADDRESS)).toBe('BLACKLISTED')

      cleanup()
    })

    test('loadList() answers the checks and downloads nothing until init() asks for the updates', async () => {
      const { controller, mainCtrl, ui, getFetchedUrls, releaseBundledList, cleanup } =
        await prepareBootRaceTest()

      releaseBundledList()
      await controller.loadList()

      expect(controller.isReady).toBe(true)
      expect(controller.getDomainBlacklistedStatus(`https://${BUNDLED_SCAM_DOMAIN}`)).toBe(
        'BLACKLISTED'
      )

      // Nothing else that starts an update does it before the app asks for them: a direct call (e.g.
      // the first account added), an opened view, and the setting turned off and on again
      await controller.continuouslyUpdatePhishing()
      removeAllViews(ui)
      ui.addView({ id: 'boot-tab', type: 'tab', currentRoute: 'dashboard', isReady: true })
      await mainCtrl.featureFlags.setFeatureFlag('scamAndPhishingChecker', false)
      await mainCtrl.featureFlags.setFeatureFlag('scamAndPhishingChecker', true)
      await flushPendingWork()

      expect(controller.updatePhishingInterval.running).toBe(false)
      expect(getFetchedUrls()).toEqual([])

      await controller.init()
      await flushMicrotaskQueue()
      await controller.updatePhishingInterval.promise

      expect(controller.updatePhishingInterval.running).toBe(true)
      expect(getFetchedUrls()).toEqual([
        `${SCAMCHECKER_BASE_URL}/get_update?version=${BUNDLED_VERSION}`
      ])

      cleanup()
    })

    test('init() called while loadList() is loading starts the updates once, after the load', async () => {
      const { controller, getFetchedUrls, releaseBundledList, cleanup } =
        await prepareBootRaceTest()

      const loadPromise = controller.loadList()
      const initPromise = controller.init()
      await flushPendingWork()
      expect(getFetchedUrls()).toEqual([])

      releaseBundledList()
      await Promise.all([loadPromise, initPromise])
      await controller.init()
      await controller.updatePhishingInterval.promise
      await flushPendingWork()

      expect(getFetchedUrls()).toEqual([
        `${SCAMCHECKER_BASE_URL}/get_update?version=${BUNDLED_VERSION}`
      ])

      cleanup()
    })
  })

  // An update stores only the changes since the bundled list. They mean something only on top of
  // the list they were made for, so a new app version starts again from its own bundled list.
  describe('stored list changes', () => {
    const BUNDLED_VERSION = 10
    const BUNDLED_DOMAIN = 'bundled-scam.example'
    const ADDED_DOMAIN = 'added-scam.example'
    const ADDED_ADDRESS = '0x1a633538b169b41052bfc40b0c973ac1bff31a4e'
    const BUNDLED_LIST: TestPhishingList = { version: BUNDLED_VERSION, domains: [BUNDLED_DOMAIN] }
    // Lists one domain, and unlists the bundled one
    const STORED_DELTA: PhishingListDelta = {
      toVersion: 12,
      domains: [
        { op: 'add', domain: ADDED_DOMAIN },
        { op: 'remove', domain: BUNDLED_DOMAIN }
      ],
      addresses: []
    }

    const prepareChangesTest = async ({
      seedStorage,
      updateBody = { toVersion: 13, domains: [], addresses: [] }
    }: {
      seedStorage?: (storageCtrl: IStorageController) => Promise<void>
      updateBody?: any
    }) => {
      const { mockFetch, requests } = makeScamcheckerFetch(() => ({
        ok: true,
        status: 200,
        body: updateBody
      }))
      const { mainCtrl } = await makeMainController(
        async (storageCtrl) => {
          await seedAccount(storageCtrl)
          await seedStorage?.(storageCtrl)
        },
        {
          skipDappsAndPhishingInit: true,
          overrides: {
            fetch: mockFetch,
            getBundledPhishingList: makeBundledPhishingListLoader(BUNDLED_LIST)
          }
        }
      )
      restoreListUpdates()
      const controller = mainCtrl.phishing
      // Taken before the spy replaces `set`, so that a mocked write can still reach the storage
      const writeToStorage = mainCtrl.storage.set.bind(mainCtrl.storage)
      const storageSetSpy = jest.spyOn(mainCtrl.storage, 'set')

      const initAndUpdate = async () => {
        await controller.init()
        await controller.updatePhishingInterval.promise?.catch(() => {})
        controller.updatePhishingInterval.stop()
      }

      return {
        controller,
        storage: mainCtrl.storage,
        requests,
        storageSetSpy,
        writeToStorage,
        initAndUpdate
      }
    }

    test('uses the changes stored for the bundled list, and asks for the changes since them', async () => {
      const { controller, requests, initAndUpdate } = await prepareChangesTest({
        seedStorage: (storageCtrl) => seedListChanges(storageCtrl, BUNDLED_LIST, STORED_DELTA)
      })

      await initAndUpdate()

      expect(controller.getDomainBlacklistedStatus(`https://${ADDED_DOMAIN}`)).toBe('BLACKLISTED')
      expect(controller.getDomainBlacklistedStatus(`https://${BUNDLED_DOMAIN}`)).toBe('VERIFIED')
      expect(requests.map(({ url }) => url)).toEqual([
        `${SCAMCHECKER_BASE_URL}/get_update?version=${STORED_DELTA.toVersion}`
      ])
    })

    test('drops the changes stored for another bundled list and starts again from this one', async () => {
      const { controller, requests, storage, initAndUpdate } = await prepareChangesTest({
        // Made by an older app version, on top of the list it shipped with
        seedStorage: (storageCtrl) =>
          seedListChanges(storageCtrl, BUNDLED_LIST, STORED_DELTA, BUNDLED_VERSION - 5)
      })

      await initAndUpdate()

      expect(controller.getDomainBlacklistedStatus(`https://${ADDED_DOMAIN}`)).toBe('VERIFIED')
      expect(controller.getDomainBlacklistedStatus(`https://${BUNDLED_DOMAIN}`)).toBe('BLACKLISTED')
      expect(requests.map(({ url }) => url)).toEqual([
        `${SCAMCHECKER_BASE_URL}/get_update?version=${BUNDLED_VERSION}`
      ])
      // Replaced by the changes the update made on top of this list
      expect(await storage.get('phishingListChanges', null)).toMatchObject({
        baseVersion: BUNDLED_VERSION,
        version: 13
      })
    })

    test('drops damaged stored changes and starts again from the bundled list', async () => {
      const { restore } = suppressConsole()
      const { controller, requests, storageSetSpy, initAndUpdate } = await prepareChangesTest({
        seedStorage: async (storageCtrl) => {
          await storageCtrl.set('phishingListChanges', {
            baseVersion: BUNDLED_VERSION,
            version: 12,
            // The same domain both added and removed, which no update writes
            addedDomains: [ADDED_DOMAIN],
            removedDomains: [ADDED_DOMAIN],
            addedAddresses: [],
            removedAddresses: [],
            updatedAt: STALE_UPDATED_AT
          })
        }
      })

      await initAndUpdate()
      restore()

      const changesWrites = storageSetSpy.mock.calls.filter(
        ([key]) => key === 'phishingListChanges'
      )
      expect(changesWrites[0]?.[1]).toEqual({
        baseVersion: BUNDLED_VERSION,
        version: BUNDLED_VERSION,
        addedDomains: [],
        removedDomains: [],
        addedAddresses: [],
        removedAddresses: []
      })
      expect(controller.getDomainBlacklistedStatus(`https://${BUNDLED_DOMAIN}`)).toBe('BLACKLISTED')
      expect(requests.map(({ url }) => url)).toEqual([
        `${SCAMCHECKER_BASE_URL}/get_update?version=${BUNDLED_VERSION}`
      ])
    })

    test('a check answers LOADING, and never VERIFIED, for a bundled domain while the stored changes load', async () => {
      const { controller, storage, initAndUpdate } = await prepareChangesTest({})
      let markChangesRequested: () => void = () => {}
      const changesRequested = new Promise<void>((resolve) => {
        markChangesRequested = resolve
      })
      let releaseChanges: () => void = () => {}
      const changesGate = new Promise<void>((resolve) => {
        releaseChanges = resolve
      })
      const readStorage = storage.get.bind(storage)
      jest.spyOn(storage, 'get').mockImplementation(async (key: any, defaultValue: any) => {
        if (key === 'phishingListChanges') {
          markChangesRequested()
          await changesGate
        }
        return readStorage(key, defaultValue)
      })

      const loading = initAndUpdate()
      // The bundled list is read, the stored changes are not yet
      await changesRequested
      expect(controller.getDomainBlacklistedStatus(`https://${BUNDLED_DOMAIN}`)).toBe('LOADING')

      releaseChanges()
      await loading

      expect(controller.getDomainBlacklistedStatus(`https://${BUNDLED_DOMAIN}`)).toBe('BLACKLISTED')
    })

    test('a storage failure while reading the stored changes leaves the checks on the bundled list', async () => {
      const { restore } = suppressConsole()
      const { controller, storage, requests, storageSetSpy, writeToStorage, initAndUpdate } =
        await prepareChangesTest({
          // Made by an older app version, so the load replaces them
          seedStorage: (storageCtrl) =>
            seedListChanges(storageCtrl, BUNDLED_LIST, STORED_DELTA, BUNDLED_VERSION - 5)
        })
      let hasWriteFailed = false
      storageSetSpy.mockImplementation(async (key: any, value: any) => {
        if (key === 'phishingListChanges' && !hasWriteFailed) {
          hasWriteFailed = true
          throw new Error('The storage failed in this test')
        }
        return writeToStorage(key, value)
      })

      await expect(initAndUpdate()).resolves.toBeUndefined()
      restore()

      expect(controller.isReady).toBe(true)
      expect(controller.getDomainBlacklistedStatus(`https://${BUNDLED_DOMAIN}`)).toBe('BLACKLISTED')
      // The changes of the older bundle are not used
      expect(controller.getDomainBlacklistedStatus(`https://${ADDED_DOMAIN}`)).toBe('VERIFIED')
      expect(controller.emittedErrors.map(({ message }) => message)).toContain(
        'The saved updates of the scam and phishing list could not be loaded.'
      )
      // The update starts again from the bundled list
      expect(requests.map(({ url }) => url)).toEqual([
        `${SCAMCHECKER_BASE_URL}/get_update?version=${BUNDLED_VERSION}`
      ])
      // The writes after the failed one reach the storage
      expect(await storage.get('phishingListChanges', null)).toMatchObject({
        baseVersion: BUNDLED_VERSION,
        version: 13
      })
    })

    test('stores an empty record in place of the changes made for another bundled list', async () => {
      // List updates turned off, so no update ever replaces the stored changes
      const startApp = async (storedChanges: unknown) => {
        const { mainCtrl } = await makeMainController(
          async (storageCtrl) => {
            await seedAccount(storageCtrl)
            if (storedChanges) await storageCtrl.set('phishingListChanges', storedChanges as any)
          },
          {
            skipDappsAndPhishingInit: true,
            overrides: {
              featureFlags: { scamAndPhishingChecker: false },
              getBundledPhishingList: makeBundledPhishingListLoader(BUNDLED_LIST)
            }
          }
        )
        await mainCtrl.phishing.init()
        return {
          listVersion: mainCtrl.phishing.listVersion,
          storedChanges: await mainCtrl.storage.get('phishingListChanges', null)
        }
      }

      // The first start: nothing stored for this list
      const firstStart = await startApp(null)
      expect(firstStart.listVersion).toBe(BUNDLED_VERSION)
      expect(firstStart.storedChanges).toEqual({
        baseVersion: BUNDLED_VERSION,
        version: BUNDLED_VERSION,
        addedDomains: [],
        removedDomains: [],
        addedAddresses: [],
        removedAddresses: []
      })

      // The next start with the same bundled list
      const nextStart = await startApp(firstStart.storedChanges)
      expect(nextStart.listVersion).toBe(BUNDLED_VERSION)
      expect(nextStart.storedChanges).toEqual(firstStart.storedChanges)

      // An app update that ships a newer list
      const afterAppUpdate = await startApp({
        ...firstStart.storedChanges,
        baseVersion: BUNDLED_VERSION - 5,
        version: BUNDLED_VERSION - 5
      })
      expect(afterAppUpdate.listVersion).toBe(BUNDLED_VERSION)
      expect(afterAppUpdate.storedChanges).toEqual(firstStart.storedChanges)
    })

    test('an update stores only the changes since the bundled list, never the whole list', async () => {
      const { controller, storage, storageSetSpy, initAndUpdate } = await prepareChangesTest({
        updateBody: {
          toVersion: 11,
          domains: [{ op: 'add', domain: ADDED_DOMAIN }],
          addresses: [{ op: 'add', address: ADDED_ADDRESS.toUpperCase().replace('0X', '0x') }]
        }
      })

      await initAndUpdate()

      expect(controller.getDomainBlacklistedStatus(`https://${ADDED_DOMAIN}`)).toBe('BLACKLISTED')
      expect(controller.getAddressBlacklistedStatus(ADDED_ADDRESS)).toBe('BLACKLISTED')
      const writtenKeys = storageSetSpy.mock.calls.map(([key]) => key)
      expect(writtenKeys).toContain('phishingListChanges')
      expect(writtenKeys).not.toContain('phishing')
      const stored = await storage.get('phishingListChanges', null)
      expect(stored).toMatchObject({
        baseVersion: BUNDLED_VERSION,
        version: 11,
        addedDomains: [ADDED_DOMAIN],
        removedDomains: [],
        addedAddresses: [ADDED_ADDRESS.toLowerCase()],
        removedAddresses: []
      })
    })

    test('an update that would move the version back changes nothing', async () => {
      const { restore } = suppressConsole()
      const { controller, storageSetSpy, initAndUpdate } = await prepareChangesTest({
        seedStorage: (storageCtrl) => seedListChanges(storageCtrl, BUNDLED_LIST, STORED_DELTA),
        updateBody: {
          toVersion: 11,
          domains: [{ op: 'add', domain: 'other.example' }],
          addresses: []
        }
      })

      await initAndUpdate()
      restore()

      expect(storageSetSpy.mock.calls.some(([key]) => key === 'phishingListChanges')).toBe(false)
      expect(controller.getDomainBlacklistedStatus('https://other.example')).toBe('VERIFIED')
      expect(controller.getDomainBlacklistedStatus(`https://${ADDED_DOMAIN}`)).toBe('BLACKLISTED')
    })
  })

  // The visited domains must never reach a server. The checks use the bundled list from the start;
  // only the updates to it wait until the user has an account.
  describe('list updates during onboarding', () => {
    const BUNDLED_SCAM_DOMAIN = 'bundled-scam.example'

    const prepareOnboardingTest = async ({
      isScamCheckerEnabled = true
    }: { isScamCheckerEnabled?: boolean } = {}) => {
      const { mockFetch, requests } = makeScamcheckerFetch(() => ({
        ok: true,
        status: 200,
        body: {
          toVersion: 2,
          domains: [{ op: 'add', domain: 'wallet-premium.org' }],
          addresses: []
        }
      }))

      // No accounts stored: a fresh install, before the user added one
      const { mainCtrl } = await makeMainController(undefined, {
        skipDappsAndPhishingInit: true,
        overrides: {
          fetch: mockFetch,
          getBundledPhishingList: makeBundledPhishingListLoader({
            domains: [BUNDLED_SCAM_DOMAIN]
          }),
          ...(isScamCheckerEnabled ? {} : { featureFlags: { scamAndPhishingChecker: false } })
        }
      })
      restoreListUpdates()

      const controller = mainCtrl.phishing
      // As when the user adds the first account at the end of onboarding. The update it starts
      // has already sent its request when this returns
      const addAccount = async () => {
        await mainCtrl.accounts.addAccounts([testAccount])
      }
      // No real requests for the state of the account the tests add, as the helper does on load
      // @ts-expect-error updateAccountStates is private
      jest.spyOn(mainCtrl.accounts, 'updateAccountStates').mockImplementation(async () => {})
      // Waits for the update in progress. Starts none, as the list is fresh after one
      const waitForUpdate = async () => {
        await controller.continuouslyUpdatePhishing()
        await flushPendingWork()
      }
      const getRequestedUrls = () => requests.map(({ url }) => url)

      return {
        controller,
        ui: mainCtrl.ui,
        getRequestedUrls,
        addAccount,
        waitForUpdate,
        cleanup: () => controller.updatePhishingInterval.stop()
      }
    }

    test('does not download updates before the user has an account, but checks with the bundled list', async () => {
      const { controller, ui, getRequestedUrls, cleanup } = await prepareOnboardingTest()

      await controller.init()
      await controller.updatePhishingInterval.promise
      // Neither when a view opens, nor when the update is asked for directly
      ui.addView({ id: 'onboarding-tab', type: 'tab', currentRoute: 'get-started', isReady: true })
      await controller.updatePhishingInterval.promise
      await controller.continuouslyUpdatePhishing()
      await flushPendingWork()

      expect(controller.isReady).toBe(true)
      expect(getRequestedUrls()).toEqual([])
      expect(controller.getDomainBlacklistedStatus(`https://${BUNDLED_SCAM_DOMAIN}`)).toBe(
        'BLACKLISTED'
      )
      expect(controller.getDomainBlacklistedStatus('https://wallet-premium.org')).toBe('VERIFIED')

      cleanup()
    })

    test('downloads the updates right away when the first account is added', async () => {
      const { controller, getRequestedUrls, addAccount, waitForUpdate, cleanup } =
        await prepareOnboardingTest()

      await controller.init()
      await controller.updatePhishingInterval.promise
      expect(getRequestedUrls()).toEqual([])

      await addAccount()
      expect(getRequestedUrls()).toEqual([`${SCAMCHECKER_BASE_URL}/get_update?version=1`])
      await waitForUpdate()

      expect(controller.getDomainBlacklistedStatus('https://wallet-premium.org')).toBe(
        'BLACKLISTED'
      )

      // Adding accounts again doesn't download them again while the list is fresh
      await addAccount()
      await waitForUpdate()
      expect(getRequestedUrls()).toHaveLength(1)

      cleanup()
    })

    test('an account added before init() lets init() download the updates', async () => {
      const { controller, getRequestedUrls, addAccount, cleanup } = await prepareOnboardingTest()

      await addAccount()
      expect(getRequestedUrls()).toEqual([])

      await controller.init()
      await controller.updatePhishingInterval.promise

      expect(getRequestedUrls()).toEqual([`${SCAMCHECKER_BASE_URL}/get_update?version=1`])

      cleanup()
    })

    test('does not download updates when the user turned them off during onboarding', async () => {
      const { controller, getRequestedUrls, addAccount, cleanup } = await prepareOnboardingTest({
        isScamCheckerEnabled: false
      })

      await controller.init()
      await addAccount()
      await flushPendingWork()

      expect(getRequestedUrls()).toEqual([])
      expect(controller.updatePhishingInterval.running).toBe(false)
      expect(controller.getDomainBlacklistedStatus(`https://${BUNDLED_SCAM_DOMAIN}`)).toBe(
        'BLACKLISTED'
      )

      cleanup()
    })
  })

  describe('checks before the list is loaded', () => {
    const SCAM_DOMAIN = 'wallet-premium.org'
    const SAFE_DOMAIN = 'aave.com'
    const urls: string[] = [`https://${SCAM_DOMAIN}`, `https://${SAFE_DOMAIN}`]
    const SCAM_ADDRESS = '0x20a9ff01b49cd8967cdd8081c547236eed1d1a4e'
    const SAFE_ADDRESS = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const addresses = [SCAM_ADDRESS, SAFE_ADDRESS]

    const prepareListLoadTest = async ({
      isListReadFailing = false,
      bundledAddresses = [SCAM_ADDRESS]
    }: {
      isListReadFailing?: boolean
      bundledAddresses?: string[]
    } = {}) => {
      const { mockFetch, requests } = makeScamcheckerFetch(() => ({
        ok: true,
        status: 200,
        body: { toVersion: 1, domains: [], addresses: [] }
      }))
      let releaseBundledList: () => void = () => {}
      const bundledListGate = new Promise<void>((resolve) => {
        releaseBundledList = resolve
      })
      const loadBundledList = makeBundledPhishingListLoader({
        domains: [SCAM_DOMAIN],
        addresses: bundledAddresses
      })

      const { mainCtrl } = await makeMainController(seedAccount, {
        skipDappsAndPhishingInit: true,
        overrides: {
          fetch: mockFetch,
          getBundledPhishingList: async () => {
            await bundledListGate
            if (isListReadFailing) throw new Error('The bundled list is missing in this test')
            return loadBundledList()
          }
        }
      })
      restoreListUpdates()

      const controller = mainCtrl.phishing
      const callback = jest.fn()

      return {
        controller,
        callback,
        requests,
        releaseBundledList,
        cleanup: () => controller.updatePhishingInterval.stop()
      }
    }

    test('answers LOADING for a domain until the bundled list loads, and never sends the domains', async () => {
      const { controller, requests, releaseBundledList, cleanup } = await prepareListLoadTest()
      const loading = controller.init()

      expect(urls.map((url) => controller.getDomainBlacklistedStatus(url))).toEqual([
        'LOADING',
        'LOADING'
      ])

      releaseBundledList()
      await loading
      await controller.updatePhishingInterval.promise

      expect(urls.map((url) => controller.getDomainBlacklistedStatus(url))).toEqual([
        'BLACKLISTED',
        'VERIFIED'
      ])
      // Only the changes to the list were asked for - no request carries a visited domain
      expect(requests.map(({ url }) => url)).toEqual([
        `${SCAMCHECKER_BASE_URL}/get_update?version=1`
      ])
      expect(requests.every(({ body }) => body === undefined)).toBe(true)

      cleanup()
    })

    test('answers FAILED_TO_GET, not LOADING, and downloads nothing when the bundled list cannot be read', async () => {
      const { restore } = suppressConsole()
      const { controller, requests, releaseBundledList, cleanup } = await prepareListLoadTest({
        isListReadFailing: true
      })

      releaseBundledList()
      await controller.init()
      await flushPendingWork()

      expect(urls.map((url) => controller.getDomainBlacklistedStatus(url))).toEqual([
        'FAILED_TO_GET',
        'FAILED_TO_GET'
      ])
      // Updates are changes to the bundled list, so there is nothing to apply them to
      expect(requests).toHaveLength(0)
      // Reported once, with a message that names the list and not only what the read failed with
      expect(controller.emittedErrors).toEqual([
        expect.objectContaining({
          sendCrashReport: true,
          error: expect.objectContaining({
            message:
              'The bundled phishing list could not be read: The bundled list is missing in this test'
          })
        })
      ])

      cleanup()
      restore()
    })

    test('answers LOADING for a domain on shared hosting too, as it may be on the list', async () => {
      const { controller, releaseBundledList, cleanup } = await prepareListLoadTest()
      const sharedHostingUrl = 'https://my-dapp.vercel.app'

      expect(controller.getDomainBlacklistedStatus(sharedHostingUrl)).toBe('LOADING')

      releaseBundledList()
      await controller.init()

      expect(controller.getDomainBlacklistedStatus(sharedHostingUrl)).toBe('SUSPICIOUS_HOSTING')

      cleanup()
    })

    test('still flags a domain on shared hosting when the bundled list cannot be read', async () => {
      const { restore } = suppressConsole()
      const { controller, releaseBundledList, cleanup } = await prepareListLoadTest({
        isListReadFailing: true
      })

      releaseBundledList()
      await controller.init()

      expect(controller.getDomainBlacklistedStatus('https://my-dapp.vercel.app')).toBe(
        'SUSPICIOUS_HOSTING'
      )

      cleanup()
      restore()
    })

    test('waits as LOADING for the bundled list, resolves addresses from it, and never sends them', async () => {
      const { controller, callback, requests, releaseBundledList, cleanup } =
        await prepareListLoadTest()
      // Resolves with the final status only once the list is here, so safety checks stay loading
      const addressesPromise = controller.updateAddressesBlacklistedStatus(addresses, callback)
      await flushPendingWork()

      expect(callback).toHaveBeenCalledTimes(1)
      expect(callback).toHaveBeenLastCalledWith({
        [SCAM_ADDRESS]: 'LOADING',
        [SAFE_ADDRESS]: 'LOADING'
      })

      releaseBundledList()
      await addressesPromise

      expect(callback).toHaveBeenCalledTimes(2)
      expect(callback).toHaveBeenLastCalledWith({
        [SCAM_ADDRESS]: 'BLACKLISTED',
        [SAFE_ADDRESS]: 'VERIFIED'
      })
      await controller.updatePhishingInterval.promise
      // No request carries a checked address
      expect(requests.every(({ url, body }) => !url.includes(SCAM_ADDRESS) && !body)).toBe(true)

      cleanup()
    })

    test('addresses end as FAILED_TO_GET, not LOADING, when the bundled list cannot be read', async () => {
      const { restore } = suppressConsole()
      const { controller, callback, releaseBundledList, cleanup } = await prepareListLoadTest({
        isListReadFailing: true
      })

      const addressesPromise = controller.updateAddressesBlacklistedStatus(addresses, callback)
      releaseBundledList()
      await addressesPromise

      expect(callback).toHaveBeenLastCalledWith({
        [SCAM_ADDRESS]: 'FAILED_TO_GET',
        [SAFE_ADDRESS]: 'FAILED_TO_GET'
      })

      cleanup()
      restore()
    })

    test('a list with domains and no addresses resolves addresses as VERIFIED', async () => {
      const { controller, callback, releaseBundledList, cleanup } = await prepareListLoadTest({
        bundledAddresses: []
      })

      releaseBundledList()
      await controller.init()
      await controller.updateAddressesBlacklistedStatus(addresses, callback)

      expect(callback).toHaveBeenLastCalledWith({
        [SCAM_ADDRESS]: 'VERIFIED',
        [SAFE_ADDRESS]: 'VERIFIED'
      })

      cleanup()
    })
  })

  describe('suspicious hosting detection', () => {
    test('getDomainBlacklistedStatus returns SUSPICIOUS_HOSTING for all domains in SUSPICIOUS_HOSTING_DOMAINS', async () => {
      const { controller } = await prepareTest()

      for (const { hostSuffix: domain } of SUSPICIOUS_HOSTING_DOMAINS) {
        expect(controller.getDomainBlacklistedStatus(`https://${domain}/some/path`)).toBe(
          'SUSPICIOUS_HOSTING'
        )
      }
    })

    test('getDomainBlacklistedStatus returns SUSPICIOUS_HOSTING for subdomains', async () => {
      const { controller } = await prepareTest()
      expect(controller.getDomainBlacklistedStatus('https://my-dapp.vercel.app')).toBe(
        'SUSPICIOUS_HOSTING'
      )
      expect(controller.getDomainBlacklistedStatus('https://my-site.github.io/repo')).toBe(
        'SUSPICIOUS_HOSTING'
      )
      expect(controller.getDomainBlacklistedStatus('https://bafkrei.ipfs.io')).toBe(
        'SUSPICIOUS_HOSTING'
      )
    })

    test('getDomainBlacklistedStatus does not flag parent domains like google.com', async () => {
      const { controller } = await prepareTest()
      expect(controller.getDomainBlacklistedStatus('https://google.com')).not.toBe(
        'SUSPICIOUS_HOSTING'
      )
      expect(controller.getDomainBlacklistedStatus('https://vercel.com')).not.toBe(
        'SUSPICIOUS_HOSTING'
      )
    })

    test('BLACKLISTED from phishing DB takes priority over SUSPICIOUS_HOSTING', async () => {
      // sites.google.com is in SUSPICIOUS_HOSTING_DOMAINS but also in the phishing DB
      const { controller } = await prepareTest(['sites.google.com'])
      expect(controller.getDomainBlacklistedStatus('https://sites.google.com')).toBe('BLACKLISTED')
    })

    test('getDomainBlacklistedStatus returns SUSPICIOUS_HOSTING for a fully-qualified host with a trailing dot', async () => {
      const { controller } = await prepareTest(['some-other-phishing-site.com'])

      // "my-dapp.vercel.app." loads the identical site as "my-dapp.vercel.app" - DNS, TLS and the
      // browser treat the trailing root-label dot as the same host - so it must not slip through.
      expect(controller.getDomainBlacklistedStatus('https://my-dapp.vercel.app./')).toBe(
        'SUSPICIOUS_HOSTING'
      )
      expect(controller.getDomainBlacklistedStatus('https://example.web.app./claim')).toBe(
        'SUSPICIOUS_HOSTING'
      )
      expect(controller.getDomainBlacklistedStatus('https://sites.google.com./view/fake')).toBe(
        'SUSPICIOUS_HOSTING'
      )
    })

    test('getDomainBlacklistedStatus flags a trailing-dot host regardless of casing, www. or repeated dots', async () => {
      const { controller } = await prepareTest(['some-other-phishing-site.com'])

      expect(controller.getDomainBlacklistedStatus('https://My-Dapp.Vercel.App./')).toBe(
        'SUSPICIOUS_HOSTING'
      )
      expect(controller.getDomainBlacklistedStatus('https://www.my-dapp.vercel.app./')).toBe(
        'SUSPICIOUS_HOSTING'
      )
      expect(controller.getDomainBlacklistedStatus('https://my-dapp.vercel.app../')).toBe(
        'SUSPICIOUS_HOSTING'
      )
      // The URL parser maps the ideographic full stop to a regular dot, trailing one included.
      expect(controller.getDomainBlacklistedStatus('https://my-dapp。vercel。app。/')).toBe(
        'SUSPICIOUS_HOSTING'
      )
    })

    test('getDomainBlacklistedStatus keeps not flagging parent domains written with a trailing dot', async () => {
      const { controller } = await prepareTest(['some-other-phishing-site.com'])

      expect(controller.getDomainBlacklistedStatus('https://google.com./')).not.toBe(
        'SUSPICIOUS_HOSTING'
      )
      expect(controller.getDomainBlacklistedStatus('https://vercel.com./')).not.toBe(
        'SUSPICIOUS_HOSTING'
      )
    })
  })

  describe('canBeTrustedByUser', () => {
    test('allows a dApp on its own subdomain of a platform that hands out one per app', () => {
      expect(canBeTrustedByUser('https://my-dapp.vercel.app')).toBe(true)
      expect(canBeTrustedByUser('https://my-dapp.pages.dev/swap')).toBe(true)
      expect(canBeTrustedByUser('https://bafkrei.ipfs.dweb.link')).toBe(true)
      // GitHub Pages gives the subdomain to the account and the path to the repo. The account owns
      // the whole hostname either way, so the hostname is the smallest honest unit of trust.
      expect(canBeTrustedByUser('https://my-account.github.io/my-dapp')).toBe(true)
    })

    test("refuses the platform's own hostname, which every app there shares", () => {
      expect(canBeTrustedByUser('https://vercel.app')).toBe(false)
      expect(canBeTrustedByUser('https://github.io')).toBe(false)
      // The path form of a gateway - the hostname is the gateway, shared by all content it serves.
      expect(canBeTrustedByUser('https://dweb.link/ipfs/bafkrei')).toBe(false)
      expect(canBeTrustedByUser('https://ipfs.io/ipfs/bafkrei')).toBe(false)
    })

    test('refuses every platform where unrelated apps share one hostname', () => {
      const sharedHostnamePlatforms = SUSPICIOUS_HOSTING_DOMAINS.filter(
        ({ isAppPerSubdomain }) => !isAppPerSubdomain
      )
      expect(sharedHostnamePlatforms.length).toBeGreaterThan(0)

      for (const { hostSuffix } of sharedHostnamePlatforms) {
        expect(canBeTrustedByUser(`https://${hostSuffix}`)).toBe(false)
        expect(canBeTrustedByUser(`https://${hostSuffix}/some-dapp`)).toBe(false)
      }
    })

    test('refuses a dApp that is not on a shared hosting platform at all', () => {
      expect(canBeTrustedByUser('https://app.uniswap.org')).toBe(false)
      expect(canBeTrustedByUser('https://google.com')).toBe(false)
    })

    test('matches the canonical hostname, so a trailing dot cannot dodge the check', () => {
      expect(canBeTrustedByUser('https://my-dapp.vercel.app./swap')).toBe(true)
      expect(canBeTrustedByUser('https://sites.google.com./my-dapp')).toBe(false)
    })

    test('refuses an unparsable url', () => {
      expect(canBeTrustedByUser('not a url')).toBe(false)
      expect(canBeTrustedByUser('')).toBe(false)
    })
  })

  describe('fully-qualified (trailing dot) hostnames', () => {
    test('getDomainBlacklistedStatus returns BLACKLISTED for a host-level phishing DB entry visited with a trailing dot', async () => {
      const { controller } = await prepareTest(['example.web.app'])

      expect(controller.getDomainBlacklistedStatus('https://example.web.app')).toBe('BLACKLISTED')
      expect(controller.getDomainBlacklistedStatus('https://example.web.app./')).toBe('BLACKLISTED')
      expect(controller.getDomainBlacklistedStatus('https://example.web.app./claim?ref=1')).toBe(
        'BLACKLISTED'
      )
    })

    test('getDomainBlacklistedStatus returns BLACKLISTED for an apex phishing DB entry and its subdomains visited with a trailing dot', async () => {
      const { controller } = await prepareTest(['foourmemez.com'])

      expect(controller.getDomainBlacklistedStatus('https://foourmemez.com./')).toBe('BLACKLISTED')
      expect(controller.getDomainBlacklistedStatus('https://claim.foourmemez.com./')).toBe(
        'BLACKLISTED'
      )
    })

    test('getDomainBlacklistedStatus matches an internationalized phishing DB entry written in unicode with a trailing dot', async () => {
      // The DB stores punycode, which is also what the URL parser produces for a unicode host.
      const { controller } = await prepareTest(['xn--e1afmkfd.xn--90ae'])

      expect(controller.getDomainBlacklistedStatus('https://пример.бг./')).toBe('BLACKLISTED')
      expect(controller.getDomainBlacklistedStatus('https://xn--e1afmkfd.xn--90ae./')).toBe(
        'BLACKLISTED'
      )
    })

    test('getDomainBlacklistedStatus returns VERIFIED for an unrelated host with a trailing dot', async () => {
      const { controller } = await prepareTest(['example.web.app'])

      expect(controller.getDomainBlacklistedStatus('https://rewards.ambire.com./')).toBe('VERIFIED')
    })
  })
})
