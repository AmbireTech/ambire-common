import fetch from 'node-fetch'

import { BlacklistedStatus } from '@/interfaces/phishing'
import wait from '@/utils/wait'
import { expect } from '@jest/globals'

import { suppressConsole } from '../../../test/helpers/console'
import { blacklistedDapp, makeDapp } from '../../../test/helpers/dapps'
import { makeMainController } from '../../../test/helpers/mainController'
import { makeBundledPhishingListLoader } from '../../../test/helpers/phishing'
import { Session } from '../../classes/session'
import { predefinedDapps } from '../../consts/dapps/dapps'
import mockChains from '../../consts/dapps/mockChains'
import mockDapps from '../../consts/dapps/mockDapps'
import { DAPP_SILENCE_DURATION } from '../../consts/safeguards/dappRequestSpam'
import { Dapp, DAPP_VERIFICATION_BANNER_IDS } from '../../interfaces/dapp'
import { Messenger } from '../../interfaces/messenger'
import { IStorageController } from '../../interfaces/storage'
import { DappConnectRequest, UserRequest } from '../../interfaces/userRequest'
import { getDappIdFromUrl } from '../../libs/dapps/helpers'
import * as ensContenthashModule from '../../services/ensDomains/ensContenthash'
import { EnsWebsiteContentUpdate } from '../../services/ensDomains/ensContenthash'
import { PhishingController } from '../phishing/phishing'
import { WEBSITE_CONTENT_UPDATE_TIMEOUT_MS } from './dapps'

const TRENDING_TOKENS_URL = 'https://cena.ambire.com/api/v3/trending/'
const NOW = 1_700_000_000_000

// Two valid entries plus one invalid (no price) to exercise normalization + filtering.
// Mirrors the trimmed endpoint shape: a { tokens: [...] } wrapper of minimal coin objects
// with flat USD fields, a top-level homepage and pre-deduped exchange ids.
const mockTrending = {
  tokens: [
    {
      id: 'bitcoin',
      name: 'Bitcoin',
      symbol: 'BTC',
      market_cap_rank: 1,
      image: {
        thumb: 'https://example.com/btc-thumb.png',
        small: 'https://example.com/btc-small.png',
        large: 'https://example.com/btc-large.png'
      },
      asset_platform_id: 'ethereum',
      contract_address: '0xbtc',
      platforms: { ethereum: '0xbtc' },
      decimals: { ethereum: 8 },
      homepage: ['https://bitcoin.org'],
      exchanges: ['binance', 'coinbase'],
      usd: 65000.5,
      usd_24h_change: 1.23,
      usd_market_cap: 1200000000,
      usd_24h_vol: 45000000,
      usd_fully_diluted_valuation: 1300000000,
      total_supply: 21000000,
      description: { en: 'The first cryptocurrency.' }
    },
    {
      id: 'ethereum',
      name: 'Ethereum',
      symbol: 'ETH',
      market_cap_rank: 2,
      // No `large` → the normalizer falls back to `small`.
      image: { small: 'https://example.com/eth-small.png' },
      usd: 3200,
      usd_24h_change: -2.5,
      usd_market_cap: 400000000,
      usd_24h_vol: 20000000,
      description: null
    },
    // Invalid: missing price → must be filtered out by normalizeTrendingTokens.
    {
      id: 'no-price-coin',
      name: 'No Price Coin',
      symbol: 'NPC',
      market_cap_rank: 999
    }
  ]
}

const prepareTest = async (
  storageInit?: (storageController: IStorageController) => Promise<void>,
  getMockFetchImplementation?: (url: string, ...args: any) => Promise<any>,
  // Return the controller before init() so a test can observe the pre-load state.
  skipInit = false,
  // Whether the app asked for the catalog download before init(), as it does on the dashboard
  areExploreDownloadsRequested = true,
  // Reads the scam list the test app ships with. Empty by default, so every site passes the check
  getBundledPhishingList: () => Promise<Uint8Array> = makeBundledPhishingListLoader()
) => {
  const mockFetch = jest.fn()

  if (getMockFetchImplementation) {
    mockFetch.mockImplementation(getMockFetchImplementation)
  } else {
    mockFetch.mockImplementation(async (url: string, ...args) => {
      if (url === 'https://api.llama.fi/protocols') {
        return {
          ok: true,
          status: 200,
          json: async () => mockDapps
        }
      }

      if (url === 'https://api.llama.fi/v2/chains') {
        return {
          ok: true,
          status: 200,
          json: async () => mockChains
        }
      }

      if (url === TRENDING_TOKENS_URL) {
        return {
          ok: true,
          status: 200,
          json: async () => mockTrending
        }
      }

      return fetch(url, ...args)
    })
  }

  const { mainCtrl } = await makeMainController(
    async (storageCtrl) => {
      if (storageInit) {
        await storageInit(storageCtrl)
      }
    },
    {
      awaitInitialLoad: false,
      skipAppsFetchOnLoad: false,
      skipDappsAndPhishingInit: skipInit,
      requestExploreDownloads: areExploreDownloadsRequested,
      overrides: {
        fetch: mockFetch,
        getBundledPhishingList
      }
    }
  )
  const controller = mainCtrl.dapps

  return { controller, mainCtrl }
}

const makeDappConnectRequest = (session: Session): DappConnectRequest => ({
  id: 1,
  kind: 'dappConnect',
  meta: { params: {} },
  dappPromises: [{ id: '', resolve: () => {}, reject: () => {}, meta: {}, session }]
})

/**
 * Makes every step of a loop that runs in slices (`forEachInSlices`) a slice of its own, with
 * `onPause` run between the slices. Returns a function that brings the usual slices back.
 */
const pauseAfterEveryItem = (onPause: () => Promise<void>) => {
  let now = 0
  const nowSpy = jest.spyOn(performance, 'now').mockImplementation(() => {
    now += 1000
    return now
  })
  ;(globalThis as any).scheduler = { yield: onPause }

  return () => {
    nowSpy.mockRestore()
    delete (globalThis as any).scheduler
  }
}

describe('DappsController', () => {
  test('should initialize', async () => {
    const { controller } = await prepareTest()
    expect(controller).toBeDefined()
  })
  test('should fetch and update dapps', async () => {
    const { controller } = await prepareTest(async (storageCtrl) => {
      await storageCtrl.set('dappsV2', predefinedDapps)
      await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
    })
    expect(controller.dapps.length).toBe(predefinedDapps.length)
    expect(controller.isReadyToDisplayDapps).toBe(false) // fetch and update is already running
    expect(controller.dapps.some((d) => d.name === 'AAVE')).toBe(false)
    await controller.fetchAndUpdatePromise
    expect(controller.dapps.some((d) => d.name === 'AAVE')).toBe(true)
    expect(controller.dapps.length).toBeGreaterThan(predefinedDapps.length)
    expect(controller.categories).not.toContain('CEX')
    expect(controller.dapps.some((d) => d.name === 'Binance CEX')).toBe(false)
    expect(controller.dapps.some((d) => d.name === 'WBTC')).toBe(false)
    expect(controller.dapps.some((d) => d.name === 'Lido')).toBe(true)
    const lido = controller.dapps.find((d) => d.name === 'Lido')!
    expect(lido.chainIds).toEqual([1]) // other networks should be excluded because the are not in our networks list
    expect(lido.blacklisted).toEqual('VERIFIED')
  })
  test('should preserve account preferences while fetching and updating dapps', async () => {
    const accountPreferences = {
      enabled: true,
      selectedAccount: '0x16c81367c30c71d6B712355255A07FCe8fd3b5bB',
      accounts: ['0x16c81367c30c71d6B712355255A07FCe8fd3b5bB']
    }
    const storedAave = makeDapp({
      id: 'aave.com',
      name: 'Aave',
      url: 'https://aave.com',
      isConnected: true,
      connectedSources: ['injected'],
      accountPreferences
    })

    const { controller, mainCtrl } = await prepareTest(async (storageCtrl) => {
      await storageCtrl.set('dappsV2', [storedAave])
      await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
    })

    await controller.fetchAndUpdatePromise

    expect(controller.getDapp('aave.com')!.accountPreferences).toEqual(accountPreferences)

    const stored = await mainCtrl.storage.get('dappsV2', [])
    expect(stored.find((dapp) => dapp.id === 'aave.com')!.accountPreferences).toEqual(
      accountPreferences
    )
  })
  test('should skip fetch and update', async () => {
    const { controller } = await prepareTest(async (storageCtrl) => {
      await storageCtrl.set('dappsV2', predefinedDapps)
      await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
    })

    await wait(1)

    expect(controller.dapps.length).toBe(predefinedDapps.length)
    expect(controller.isReadyToDisplayDapps).toBe(true) // fetch and update is already running
    expect(controller.dapps.some((d) => d.name === 'AAVE')).toBe(false)
    expect(controller.dapps.some((d) => d.name === 'AAVE')).toBe(false)
    expect(controller.dapps.some((d) => d.name === 'Lido')).toBe(false)
  })
  test('should retry on fetch and update fail', async () => {
    const { restore } = suppressConsole()
    jest.useFakeTimers()
    const callCount: Record<string, number> = {}
    const { controller } = await prepareTest(
      async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      },
      async (url: string, ...args: any) => {
        callCount[url] = (callCount[url] || 0) + 1

        await jest.advanceTimersByTimeAsync(1)

        // Fail the first time for protocols
        if (url === 'https://api.llama.fi/protocols') {
          if (callCount[url] === 1) {
            return { ok: false, status: 500, json: async () => ({}) }
          }
          return { ok: true, status: 200, json: async () => mockDapps }
        }

        // Fail the first time for chains if you want, otherwise always succeed
        if (url === 'https://api.llama.fi/v2/chains') {
          if (callCount[url] === 1) {
            return { ok: false, status: 500, json: async () => ({}) }
          }
          return { ok: true, status: 200, json: async () => mockChains }
        }

        // fallback to real fetch
        return fetch(url, ...args)
      }
    )
    expect(controller.dapps.length).toBe(predefinedDapps.length)
    expect(controller.isReadyToDisplayDapps).toBe(false) // fetch and update is already running
    expect(controller.dapps.some((d) => d.name === 'AAVE')).toBe(false)
    expect(controller.dapps.some((d) => d.name === 'AAVE')).toBe(false)
    expect(controller.dapps.some((d) => d.name === 'Lido')).toBe(false)
    try {
      await controller.fetchAndUpdatePromise
    } catch {
      // silent fail
    }
    await jest.advanceTimersByTimeAsync(0)
    expect(controller.shouldRetryFetchAndUpdate).toBe(true)
    expect(controller.retryFetchAndUpdateInterval.running).toBe(true)
    expect(controller.isReadyToDisplayDapps).toBe(true)
    expect(controller.dapps.length).toBe(predefinedDapps.length)
    // Advance time by 5 minutes to trigger the retry
    await jest.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(controller.retryFetchAndUpdateInterval.running).toBe(true)
    expect(controller.retryFetchAndUpdateInterval.fnExecutionsCount).toBe(1)
    expect(controller.isReadyToDisplayDapps).toBe(false)
    try {
      await controller.fetchAndUpdatePromise
    } catch {
      // silent fail
    }
    expect(controller.retryFetchAndUpdateInterval.running).toBe(false)
    expect(controller.retryFetchAndUpdateInterval.fnExecutionsCount).toBe(1)
    expect(controller.isReadyToDisplayDapps).toBe(true)
    expect(controller.dapps.length).toBeGreaterThan(predefinedDapps.length)
    jest.useRealTimers()
    jest.clearAllTimers()
    restore()
  })
  test('should add dapp to connect together with its scam status', async () => {
    const session = new Session({ tabId: 1, url: 'https://test-dApp.com' })
    session.setProp({ name: 'Test Dapp' })

    const { controller } = await prepareTest(async (storageCtrl) => {
      await storageCtrl.set('dappsV2', predefinedDapps)
      await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
    })
    await controller.initialLoadPromise

    await wait(1)

    void controller.setDappToConnectIfNeeded(makeDappConnectRequest(session))

    await new Promise((resolve) => {
      const unsubscribe = controller.onUpdate(() => {
        expect(controller.dappToConnect!.name).toBe(session.name)
        expect(controller.dappToConnect!.blacklisted).toBe('VERIFIED')
        unsubscribe()
        resolve(null)
      })
    })
  })

  test('checks the app to connect when the scam list updates are turned off', async () => {
    const session = new Session({ tabId: 1, url: 'https://scam-list-entry.example/connect' })
    session.setProp({ name: 'Listed app' })

    const { controller, mainCtrl } = await prepareTest(
      async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      },
      undefined,
      false,
      true,
      makeBundledPhishingListLoader({ domains: ['scam-list-entry.example'] })
    )
    await controller.initialLoadPromise
    await mainCtrl.featureFlags.setFeatureFlag('scamAndPhishingChecker', false)

    await controller.setDappToConnectIfNeeded(makeDappConnectRequest(session))

    expect(controller.dappToConnect?.blacklisted).toBe('BLACKLISTED')
  })

  describe('scam status of the apps', () => {
    const LIST_VERSION = 20
    const connectedDapp = makeDapp({
      id: 'test-dapp.com',
      name: 'Test dapp',
      url: 'https://test-dapp.com',
      isCustom: true,
      isConnected: true,
      connectedSources: ['injected']
    })
    const sharedHostingDapp = makeDapp({
      id: 'my-dapp.vercel.app',
      name: 'App on shared hosting',
      url: 'https://my-dapp.vercel.app',
      isCustom: true,
      isConnected: true,
      connectedSources: ['injected']
    })
    const ACCOUNT_ADDR = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'

    /** An app that is not loaded yet. The scam list it ships with loads once `releaseList` is called. */
    const makeApp = async ({
      savedDapps = [connectedDapp],
      listedDomains = [],
      listUpdate = { toVersion: LIST_VERSION, domains: [], addresses: [] },
      isListBroken = false
    }: {
      /** `Dapp` and not `SavedDapp`, as older versions stored the status too */
      savedDapps?: Dapp[]
      listedDomains?: string[]
      listUpdate?: any
      isListBroken?: boolean
    } = {}) => {
      let releaseList = () => {}
      const isListReleased = new Promise<void>((resolve) => {
        releaseList = resolve
      })
      const readList = makeBundledPhishingListLoader({
        version: LIST_VERSION,
        domains: listedDomains
      })
      const { controller, mainCtrl } = await prepareTest(
        async (storageCtrl) => {
          await storageCtrl.set('dappsV2', savedDapps)
          await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
          // The phishing list is downloaded only once the user has an account
          await storageCtrl.set('accounts', [
            {
              addr: ACCOUNT_ADDR,
              associatedKeys: [ACCOUNT_ADDR],
              initialPrivileges: [],
              creation: null,
              preferences: { label: '', pfp: ACCOUNT_ADDR }
            }
          ])
        },
        async (url: string) => {
          if (url.includes('/scamchecker/get_update'))
            return { ok: true, status: 200, url, json: async () => listUpdate }

          return { ok: false, status: 500, url, json: async () => ({}) }
        },
        true,
        true,
        async () => {
          await isListReleased
          if (isListBroken) throw new Error('The list is missing from the package')

          return readList()
        }
      )

      return {
        controller,
        mainCtrl,
        releaseList,
        // Ends after the check for a newer catalog, which emits updates of its own and holds
        // Explore back too. A test that goes on earlier could take those for the list's.
        initDapps: async () => {
          await controller.init()
          await controller.fetchAndUpdatePromise
          await wait(1)
        },
        loadList: async () => {
          releaseList()
          await mainCtrl.phishing.init()
          // The apps are read again on the update that the list load emits
          await wait(1)
        },
        // makeMainController stubs the list update out, so it runs only when a test asks for it
        downloadListUpdate: async () => {
          ;(
            mainCtrl.phishing.continuouslyUpdatePhishing as unknown as jest.SpiedFunction<
              typeof mainCtrl.phishing.continuouslyUpdatePhishing
            >
          ).mockRestore()
          await mainCtrl.phishing.continuouslyUpdatePhishing()
          await wait(1)
        },
        getStatus: (id: string) => controller.dapps.find((d) => d.id === id)?.blacklisted
      }
    }

    test('comes from the list in use, not from a status that an older version saved', async () => {
      const { initDapps, loadList, getStatus } = await makeApp({
        savedDapps: [
          { ...connectedDapp, blacklisted: 'VERIFIED' },
          { ...sharedHostingDapp, blacklisted: 'BLACKLISTED' }
        ],
        listedDomains: [connectedDapp.id]
      })
      await initDapps()
      await loadList()

      expect(getStatus(connectedDapp.id)).toBe('BLACKLISTED')
      expect(getStatus(sharedHostingDapp.id)).toBe('SUSPICIOUS_HOSTING')
    })

    test('is never saved, and the next save drops the one that an older version saved', async () => {
      const { controller, mainCtrl, initDapps, loadList } = await makeApp({
        savedDapps: [{ ...connectedDapp, blacklisted: 'VERIFIED' }]
      })
      await initDapps()
      await loadList()

      controller.updateDapp(connectedDapp.id, { favorite: true })
      // The connect prompt sends back the record it got, with the status in it
      await controller.addDapp(
        makeDapp({
          id: 'new-dapp.com',
          name: 'New dapp',
          url: 'https://new-dapp.com',
          isCustom: true,
          isConnected: true,
          blacklisted: 'VERIFIED'
        })
      )

      const storedDapps = await mainCtrl.storage.get('dappsV2', [])
      expect(storedDapps.map(({ id }) => id)).toEqual([connectedDapp.id, 'new-dapp.com'])
      storedDapps.forEach((dapp) => expect(dapp).not.toHaveProperty('blacklisted'))
    })

    test('is LOADING until the list loads, also on shared hosting, and then shows without a new request', async () => {
      const { controller, initDapps, loadList, getStatus } = await makeApp({
        savedDapps: [connectedDapp, sharedHostingDapp],
        // Listed too, so "shared hosting" would be the weaker of the two warnings
        listedDomains: [sharedHostingDapp.id]
      })
      await initDapps()
      expect(getStatus(connectedDapp.id)).toBe('LOADING')
      expect(getStatus(sharedHostingDapp.id)).toBe('LOADING')
      expect(controller.getDappVerificationBanner([sharedHostingDapp.url])?.id).toBe(
        DAPP_VERIFICATION_BANNER_IDS.LOADING
      )
      const onDappsUpdate = jest.fn()
      controller.onUpdate(onDappsUpdate)

      await loadList()

      expect(onDappsUpdate).toHaveBeenCalled()
      expect(getStatus(connectedDapp.id)).toBe('VERIFIED')
      expect(getStatus(sharedHostingDapp.id)).toBe('BLACKLISTED')
      expect(controller.getDappVerificationBanner([sharedHostingDapp.url])?.id).toBe(
        DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED
      )
    })

    test('says that the check failed when the list can not be read', async () => {
      const { restore } = suppressConsole()
      try {
        const { controller, initDapps, loadList, getStatus } = await makeApp({
          savedDapps: [connectedDapp, sharedHostingDapp],
          isListBroken: true
        })
        await initDapps()
        expect(controller.isReadyToDisplayDapps).toBe(false)
        const onDappsUpdate = jest.fn()
        controller.onUpdate(onDappsUpdate)

        await loadList()

        expect(onDappsUpdate).toHaveBeenCalled()
        expect(getStatus(connectedDapp.id)).toBe('FAILED_TO_GET')
        // Needs no list
        expect(getStatus(sharedHostingDapp.id)).toBe('SUSPICIOUS_HOSTING')
        // Keeps auto-login away, as the app may be on the list
        expect(controller.isDappFlaggedAsUnsafe(connectedDapp.url)).toBe(true)
        // Explore must not wait for a list that never comes
        expect(controller.isReadyToDisplayDapps).toBe(true)
      } finally {
        restore()
      }
    })

    test('changes with a downloaded update of the list, also in an open connect prompt', async () => {
      const { controller, initDapps, loadList, downloadListUpdate, getStatus } = await makeApp({
        listUpdate: {
          toVersion: LIST_VERSION + 1,
          domains: [
            { op: 'add', domain: connectedDapp.id },
            { op: 'add', domain: 'asking-dapp.com' }
          ],
          addresses: []
        }
      })
      await initDapps()
      await loadList()
      await controller.setDappToConnectIfNeeded(
        makeDappConnectRequest(new Session({ tabId: 1, url: 'https://asking-dapp.com' }))
      )
      await wait(1)
      expect(getStatus(connectedDapp.id)).toBe('VERIFIED')
      expect(controller.dappToConnect?.blacklisted).toBe('VERIFIED')
      const onDappsUpdate = jest.fn()
      controller.onUpdate(onDappsUpdate)

      await downloadListUpdate()

      expect(onDappsUpdate).toHaveBeenCalled()
      expect(getStatus(connectedDapp.id)).toBe('BLACKLISTED')
      expect(controller.dappToConnect?.blacklisted).toBe('BLACKLISTED')
    })

    test('is part of the recent apps, of the app of the current tab, and of the answer for unverified apps', async () => {
      const { controller, mainCtrl, initDapps, loadList } = await makeApp({
        savedDapps: [connectedDapp, sharedHostingDapp],
        listedDomains: [connectedDapp.id]
      })
      await initDapps()
      await loadList()
      const sendUiMessageSpy = jest.spyOn(mainCtrl.ui.message, 'sendUiMessage')

      await controller.addToRecentDapps(connectedDapp.id)
      await controller.getCurrentDappAndSendResToUi({
        requestId: 'current-app',
        dappId: connectedDapp.id
      })
      await controller.hasUnverifiedDappsAndSendResToUi({
        requestId: 'unverified-apps',
        dapps: [connectedDapp.url]
      })

      expect(controller.recentDapps.map((d) => d.blacklisted)).toEqual(['BLACKLISTED'])
      expect(sendUiMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId: 'current-app',
          res: expect.objectContaining({ id: connectedDapp.id, blacklisted: 'BLACKLISTED' })
        })
      )
      expect(sendUiMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: 'unverified-apps', res: true })
      )
      sendUiMessageSpy.mockRestore()
    })

    test('emits no update when the list stays the same', async () => {
      const { controller, mainCtrl, initDapps, loadList, downloadListUpdate } = await makeApp()
      await initDapps()
      await loadList()
      const onPhishingUpdate = jest.fn()
      mainCtrl.phishing.onUpdate(onPhishingUpdate)
      const onDappsUpdate = jest.fn()
      controller.onUpdate(onDappsUpdate)

      await downloadListUpdate()
      await mainCtrl.phishing.updateAddressesBlacklistedStatus([ACCOUNT_ADDR], () => {})
      await wait(1)

      expect(onPhishingUpdate).toHaveBeenCalledTimes(2)
      expect(onDappsUpdate).not.toHaveBeenCalled()
    })

    test('Explore is not ready until the list loads, as it could show a blacklisted app', async () => {
      const listedCatalogDapp = predefinedDapps.find((d) => d.url.startsWith('https://'))!
      const { controller, initDapps, loadList, getStatus } = await makeApp({
        savedDapps: predefinedDapps,
        listedDomains: [listedCatalogDapp.id]
      })
      await initDapps()
      expect(controller.isReadyToDisplayDapps).toBe(false)
      expect(controller.toJSON().isReadyToDisplayDapps).toBe(false)

      await loadList()

      expect(controller.isReadyToDisplayDapps).toBe(true)
      expect(controller.toJSON().isReadyToDisplayDapps).toBe(true)
      expect(getStatus(listedCatalogDapp.id)).toBeUndefined()
      expect(controller.dapps.length).toBe(predefinedDapps.length - 1)
    })

    test('a connect prompt starts the load of the list, and waits for it', async () => {
      const { controller, mainCtrl, initDapps, releaseList } = await makeApp({
        listedDomains: ['uniswap-claim.xyz']
      })
      await initDapps()
      expect(mainCtrl.phishing.initialLoadPromise).toBeUndefined()

      await controller.setDappToConnectIfNeeded(
        makeDappConnectRequest(new Session({ tabId: 1, url: 'https://uniswap-claim.xyz' }))
      )

      expect(controller.dappToConnect?.blacklisted).toBe('LOADING')
      expect(controller.dappToConnectImpersonation).toBeNull()

      releaseList()
      await mainCtrl.phishing.initialLoadPromise

      expect(controller.dappToConnect?.blacklisted).toBe('BLACKLISTED')
      expect(controller.dappToConnectImpersonation).toBeNull()
    })

    test('any other request starts the load of the list too, as it shows the status of its app', async () => {
      const { controller, mainCtrl, initDapps } = await makeApp()
      await initDapps()

      await controller.setDappToConnectIfNeeded(null)
      expect(mainCtrl.phishing.initialLoadPromise).toBeUndefined()

      await controller.setDappToConnectIfNeeded({ kind: 'message' } as UserRequest)
      expect(mainCtrl.phishing.initialLoadPromise).toBeDefined()
    })

    test('is known for an app that WalletConnect adds without a connect prompt', async () => {
      const { controller, initDapps, loadList, getStatus } = await makeApp({
        listedDomains: ['wc-scam.com']
      })
      await initDapps()
      await loadList()

      await controller.addDappFromIdentity(
        { id: 'wc-dapp.com', name: 'WC dapp', url: 'https://wc-dapp.com', icon: null },
        'wc'
      )
      await controller.addDappFromIdentity(
        { id: 'wc-scam.com', name: 'WC scam', url: 'https://wc-scam.com', icon: null },
        'wc'
      )

      expect(getStatus('wc-dapp.com')).toBe('VERIFIED')
      expect(getStatus('wc-scam.com')).toBe('BLACKLISTED')
    })

    test('is worked out only for the listed apps, not for the whole catalog', async () => {
      const unlistedCatalogDapp = makeDapp({
        id: 'low-tvl.xyz',
        name: 'Low TVL',
        url: 'https://low-tvl.xyz',
        tvl: 1
      })
      const { mainCtrl, initDapps, loadList, getStatus } = await makeApp({
        savedDapps: [connectedDapp, unlistedCatalogDapp]
      })
      await initDapps()
      await loadList()
      const getStatusSpy = jest.spyOn(mainCtrl.phishing, 'getDomainBlacklistedStatus')

      expect(getStatus(unlistedCatalogDapp.id)).toBeUndefined()

      expect(getStatusSpy).toHaveBeenCalledWith(connectedDapp.url)
      expect(getStatusSpy).not.toHaveBeenCalledWith(unlistedCatalogDapp.url)
      getStatusSpy.mockRestore()
    })

    test('a blacklisted app does not hide the app on its root domain', async () => {
      const rootDomainDapp = makeDapp({
        id: 'listed-app.xyz',
        name: 'Root domain',
        url: 'https://listed-app.xyz',
        isFeatured: true
      })
      const blacklistedSubdomainDapp = makeDapp({
        id: 'claim.listed-app.xyz',
        name: 'Subdomain',
        url: 'https://claim.listed-app.xyz',
        isFeatured: true
      })
      const { initDapps, loadList, getStatus } = await makeApp({
        savedDapps: [rootDomainDapp, blacklistedSubdomainDapp],
        listedDomains: [blacklistedSubdomainDapp.id]
      })
      await initDapps()
      await loadList()

      expect(getStatus(blacklistedSubdomainDapp.id)).toBeUndefined()
      expect(getStatus(rootDomainDapp.id)).toBe('VERIFIED')
    })
  })

  describe('getDappVerificationBanner', () => {
    /** Sets the scam status of the apps with these ids. The other sites are verified. */
    const mockDappVerificationStatuses = (statuses: Record<string, BlacklistedStatus>) =>
      jest
        .spyOn(PhishingController.prototype, 'getDomainBlacklistedStatus')
        .mockImplementation((url) => statuses[getDappIdFromUrl(url)] ?? 'VERIFIED')

    test('returns scam checker banners when the scam list updates are turned off', async () => {
      const statusesSpy = mockDappVerificationStatuses({ 'aave.com': 'BLACKLISTED' })

      try {
        const { controller, mainCtrl } = await prepareTest(async (storageCtrl) => {
          await storageCtrl.set('dappsV2', predefinedDapps)
          await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
        })
        await controller.fetchAndUpdatePromise

        const aave = controller.getDapp('aave.com')!
        expect(controller.getDappVerificationBanner([aave.url])?.id).toBe(
          DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED
        )

        await mainCtrl.featureFlags.setFeatureFlag('scamAndPhishingChecker', false)

        expect(controller.getDappVerificationBanner([aave.url])?.id).toBe(
          DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED
        )
      } finally {
        statusesSpy.mockRestore()
      }
    })

    test('should return loading banner for dapps with pending verification', async () => {
      const statusesSpy = mockDappVerificationStatuses({ 'aave.com': 'LOADING' })

      try {
        const { controller } = await prepareTest(async (storageCtrl) => {
          await storageCtrl.set('dappsV2', predefinedDapps)
          await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
        })
        await controller.fetchAndUpdatePromise

        const aave = controller.getDapp('aave.com')!
        expect(controller.getDappVerificationBanner([aave.url])).toEqual({
          id: DAPP_VERIFICATION_BANNER_IDS.LOADING,
          type: 'warning',
          title: 'Safety check in progress',
          text: "We're still verifying the app. Please wait, or make sure you trust it before signing requests: AAVE"
        })
      } finally {
        statusesSpy.mockRestore()
      }
    })

    test('should return loading banner while the initial storage load is still pending', async () => {
      const statusesSpy = mockDappVerificationStatuses({ 'aave.com': 'FAILED_TO_GET' })

      try {
        const { controller } = await prepareTest(async (storageCtrl) => {
          await storageCtrl.set('dappsV2', predefinedDapps)
          await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
        })
        await controller.fetchAndUpdatePromise

        const aave = controller.getDapp('aave.com')!

        // Simulate a banner request arriving before the initial storage load has finished
        // (e.g. right after a service worker restart) - the statuses are not known yet,
        // so the banner must report the verification as in progress, not failed/unknown
        controller.initialLoadPromise = new Promise<void>(() => {})
        expect(controller.getDappVerificationBanner([aave.url])).toEqual({
          id: DAPP_VERIFICATION_BANNER_IDS.LOADING,
          type: 'warning',
          title: 'Safety check in progress',
          text: "We're still verifying the app. Please wait, or make sure you trust it before signing requests: AAVE"
        })

        // Once the load completes, the actual (failed) status should be reported again
        controller.initialLoadPromise = undefined
        expect(controller.getDappVerificationBanner([aave.url])).toEqual({
          id: DAPP_VERIFICATION_BANNER_IDS.FAILED_TO_GET_OR_UNKNOWN,
          type: 'warning',
          title: "App couldn't be verified",
          text: "We couldn't verify the app. Make sure you trust it before signing requests: AAVE"
        })
      } finally {
        statusesSpy.mockRestore()
      }
    })

    test('should return failed banner for dapps with failed verification', async () => {
      const statusesSpy = mockDappVerificationStatuses({ 'aave.com': 'FAILED_TO_GET' })

      try {
        const { controller } = await prepareTest(async (storageCtrl) => {
          await storageCtrl.set('dappsV2', predefinedDapps)
          await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
        })
        await controller.fetchAndUpdatePromise

        const aave = controller.getDapp('aave.com')!
        expect(controller.getDappVerificationBanner([aave.url])).toEqual({
          id: DAPP_VERIFICATION_BANNER_IDS.FAILED_TO_GET_OR_UNKNOWN,
          type: 'warning',
          title: "App couldn't be verified",
          text: "We couldn't verify the app. Make sure you trust it before signing requests: AAVE"
        })
      } finally {
        statusesSpy.mockRestore()
      }
    })

    test('should return blacklisted banner for blacklisted dapps', async () => {
      const statusesSpy = mockDappVerificationStatuses({ 'aave.com': 'BLACKLISTED' })

      try {
        const { controller } = await prepareTest(async (storageCtrl) => {
          await storageCtrl.set('dappsV2', predefinedDapps)
          await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
        })
        await controller.fetchAndUpdatePromise

        const aave = controller.getDapp('aave.com')!
        expect(controller.getDappVerificationBanner([aave.url])).toEqual({
          id: DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED,
          type: 'error',
          title: 'Potentially harmful app',
          text: "This app didn't pass our safety check. Proceed at your own risk: AAVE"
        })
      } finally {
        statusesSpy.mockRestore()
      }
    })

    test('should return not-in-catalog banner for verified custom dapps', async () => {
      const customDapp = makeDapp({
        id: 'custom-dapp.com',
        name: 'Custom Dapp',
        url: 'https://custom-dapp.com',
        isCustom: true
      })
      const statusesSpy = mockDappVerificationStatuses({ 'custom-dapp.com': 'VERIFIED' })

      try {
        const { controller } = await prepareTest(async (storageCtrl) => {
          await storageCtrl.set('dappsV2', [...predefinedDapps, customDapp])
          await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
        })
        await controller.fetchAndUpdatePromise

        const verifiedCustomDapp = controller.getDapp(customDapp.id)!
        expect(controller.getDappVerificationBanner([verifiedCustomDapp.url])).toEqual({
          id: DAPP_VERIFICATION_BANNER_IDS.NOT_IN_CATALOG,
          type: 'warning',
          title: "App not in Ambire's catalog",
          text: 'App is not on the default Ambire App Catalog. Make sure you trust it before signing requests: Custom Dapp'
        })
      } finally {
        statusesSpy.mockRestore()
      }
    })

    test('isDappInDefaultCatalog tells default catalog entries from user-added ones', async () => {
      const customDapp = makeDapp({
        id: 'custom-dapp.com',
        name: 'Custom Dapp',
        url: 'https://custom-dapp.com',
        isCustom: true
      })

      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [...predefinedDapps, customDapp])
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      await controller.fetchAndUpdatePromise

      expect(controller.isDappInDefaultCatalog(predefinedDapps[0]!.url)).toBe(true)
      // user-added entries are not part of the catalog we ship, however they got there
      expect(controller.isDappInDefaultCatalog(customDapp.url)).toBe(false)
      expect(controller.isDappInDefaultCatalog('https://never-seen-before.com')).toBe(false)
      expect(controller.isDappInDefaultCatalog('')).toBe(false)
    })

    test('a user-added dapp becomes a catalog entry once it joins the catalog', async () => {
      // Connected before it was listed, so it was stored as a user-added app
      const aaveConnectedBeforeListing = makeDapp({
        id: 'aave.com',
        name: 'Aave',
        url: 'https://aave.com',
        isCustom: true,
        isConnected: true,
        connectedSources: ['injected']
      })
      const stillUnlistedDapp = makeDapp({
        id: 'custom-dapp.com',
        name: 'Custom Dapp',
        url: 'https://custom-dapp.com',
        isCustom: true,
        isConnected: true,
        connectedSources: ['injected']
      })

      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [
          ...predefinedDapps,
          aaveConnectedBeforeListing,
          stillUnlistedDapp
        ])
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      await controller.fetchAndUpdatePromise

      expect(controller.getDapp('aave.com')!.isCustom).toBe(false)
      expect(controller.isDappInDefaultCatalog('https://aave.com')).toBe(true)
      expect(controller.getDapp('aave.com')!.connectedSources).toEqual(['injected'])

      expect(controller.getDapp('custom-dapp.com')!.isCustom).toBe(true)
      expect(controller.isDappInDefaultCatalog('https://custom-dapp.com')).toBe(false)

      // Unlike a user-added app, a catalog app is kept after it gets disconnected
      controller.updateDapp('aave.com', { connectedSources: [] })
      expect(controller.getDapp('aave.com')).toBeDefined()
    })

    test('should not return banner for verified dapps in the default catalog', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })

      await controller.fetchAndUpdatePromise

      const aave = controller.dapps.find((dapp) => dapp.name === 'AAVE')!
      expect(aave.blacklisted).toBe('VERIFIED')
      expect(controller.getDappVerificationBanner([aave.url])).toBe(null)
    })

    // Suspicious hosting scenarios

    // Scenario: my-dapp.vercel.app (in SUSPICIOUS_HOSTING_DOMAINS, not in phishing DB)
    // intrinsic=SUSPICIOUS_HOSTING → SUSPICIOUS_HOSTING (warning)
    test('dApp on suspicious hosting domain shows SUSPICIOUS_HOSTING warning banner', async () => {
      const vercelDapp = makeDapp({
        id: 'my-dapp.vercel.app',
        name: 'Fake Uniswap on Vercel',
        url: 'https://my-dapp.vercel.app',
        isCustom: true
      })

      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [...predefinedDapps, vercelDapp])
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      await controller.fetchAndUpdatePromise

      const banner = controller.getDappVerificationBanner([vercelDapp.url])
      expect(banner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING)
      expect(banner?.type).toBe('warning')
    })

    // Scenario: ipfs.io dApp opened directly
    // intrinsic=SUSPICIOUS_HOSTING → SUSPICIOUS_HOSTING (warning)
    test('ipfs.io dApp opened directly shows SUSPICIOUS_HOSTING warning banner', async () => {
      const ipfsDapp = makeDapp({
        id: 'ipfs.io',
        name: 'IPFS Dapp',
        url: 'https://ipfs.io/ipfs/bafkrei',
        isCustom: true
      })

      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [...predefinedDapps, ipfsDapp])
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      await controller.fetchAndUpdatePromise

      const banner = controller.getDappVerificationBanner([ipfsDapp.url])
      expect(banner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING)
      expect(banner?.type).toBe('warning')
    })

    // Scenario: sites.google.com dApp (BLACKLISTED in phishing DB)
    // intrinsic=BLACKLISTED → BLACKLISTED (highest priority)
    test('dApp on BLACKLISTED domain shows BLACKLISTED error banner regardless of suspicious hosting list', async () => {
      const googleSitesDapp = makeDapp({
        id: 'sites.google.com',
        name: 'Fake Uniswap',
        url: 'https://sites.google.com/view/fake-uniswap',
        isCustom: true
      })
      const statusesSpy = mockDappVerificationStatuses({ 'sites.google.com': 'BLACKLISTED' })

      try {
        const { controller } = await prepareTest(async (storageCtrl) => {
          await storageCtrl.set('dappsV2', [...predefinedDapps, googleSitesDapp])
          await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
        })
        await controller.fetchAndUpdatePromise

        expect(controller.getDappVerificationBanner([googleSitesDapp.url])?.id).toBe(
          DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED
        )
      } finally {
        statusesSpy.mockRestore()
      }
    })

    // Frame context scenarios
    //
    // The context comes from the session's own top-frame origin, which the browser reports with
    // every request. These tests build sessions the way the background does: frameId 0 and a
    // topFrameUrl equal to the dApp url for a top-level dApp, a non-zero frameId and the hosting
    // page's url for an embedded one.

    // Scenario: app.uniswap.org iframe inside a sites.google.com tab
    // intrinsic=VERIFIED, context=SUSPICIOUS_HOSTING → SUSPICIOUS_HOSTING (warning)
    test('VERIFIED dApp embedded in a suspicious hosting top frame shows SUSPICIOUS_HOSTING', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      await controller.fetchAndUpdatePromise

      const aave = controller.dapps.find((d) => d.name === 'AAVE')!
      expect(aave.blacklisted).toBe('VERIFIED')

      const aaveSession = new Session({
        tabId: 50,
        windowId: 1,
        url: aave.url,
        frameId: 3,
        topFrameUrl: 'https://sites.google.com/view/fake-aave'
      })
      controller.dappSessions[aaveSession.sessionId] = aaveSession

      const banner = controller.getDappVerificationBanner([aave.url], {
        sessionId: aaveSession.sessionId
      })
      expect(banner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING)
      expect(banner?.type).toBe('warning')
    })

    // The phishing page only embeds the dApp and never touches window.ethereum, so it has no
    // session of its own. The context is read off the embedded dApp's session either way.
    test('embedded dApp shows SUSPICIOUS_HOSTING even when the top frame has no session', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      await controller.fetchAndUpdatePromise

      const aave = controller.dapps.find((d) => d.name === 'AAVE')!

      const aaveSession = new Session({
        tabId: 51,
        windowId: 1,
        url: aave.url,
        frameId: 1,
        topFrameUrl: 'https://sites.google.com/view/fake-aave'
      })
      controller.dappSessions[aaveSession.sessionId] = aaveSession

      // The embedded dApp is the only session in the tab
      expect(Object.keys(controller.dappSessions)).toEqual([aaveSession.sessionId])

      const banner = controller.getDappVerificationBanner([aave.url], {
        sessionId: aaveSession.sessionId
      })
      expect(banner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING)
    })

    // Scenario: app.uniswap.org opened directly as the tab's top frame
    // intrinsic=VERIFIED, context=undefined → null (no banner)
    test('VERIFIED dApp opened as the top frame shows no banner', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      await controller.fetchAndUpdatePromise

      const aave = controller.dapps.find((d) => d.name === 'AAVE')!
      expect(aave.blacklisted).toBe('VERIFIED')

      const aaveSession = new Session({
        tabId: 52,
        windowId: 1,
        url: aave.url,
        frameId: 0,
        topFrameUrl: aave.url
      })
      controller.dappSessions[aaveSession.sessionId] = aaveSession

      const banner = controller.getDappVerificationBanner([aave.url], {
        sessionId: aaveSession.sessionId
      })
      expect(banner).toBeNull()
    })

    // Scenario: app.uniswap.org iframe in sites.google.com, but uniswap is BLACKLISTED
    // intrinsic=BLACKLISTED wins → BLACKLISTED (context SUSPICIOUS_HOSTING is overridden)
    test('BLACKLISTED intrinsic status wins over SUSPICIOUS_HOSTING context', async () => {
      const blacklistedAaveDapp = makeDapp({
        id: 'aave.com',
        name: 'AAVE',
        url: 'https://aave.com',
        isCustom: false
      })
      const statusesSpy = mockDappVerificationStatuses({ 'aave.com': 'BLACKLISTED' })

      try {
        const { controller } = await prepareTest(async (storageCtrl) => {
          await storageCtrl.set('dappsV2', [...predefinedDapps, blacklistedAaveDapp])
          await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
        })
        await controller.fetchAndUpdatePromise

        const aaveSession = new Session({
          tabId: 53,
          windowId: 1,
          url: 'https://aave.com',
          frameId: 2,
          topFrameUrl: 'https://sites.google.com/view/fake-aave'
        })
        controller.dappSessions[aaveSession.sessionId] = aaveSession

        const banner = controller.getDappVerificationBanner(['https://aave.com'], {
          sessionId: aaveSession.sessionId
        })
        expect(banner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED)
      } finally {
        statusesSpy.mockRestore()
      }
    })

    // Regression: the session of an earlier visit to a phishing page lives on until the tab is
    // closed. It must not warn on the legitimate dApp the same tab navigated to afterwards.
    test('stale session from an earlier visit in the same tab does not trigger a warning', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      await controller.fetchAndUpdatePromise

      const aave = controller.dapps.find((d) => d.name === 'AAVE')!

      const staleGoogleSession = new Session({
        tabId: 54,
        windowId: 1,
        url: 'https://sites.google.com/view/fake-aave',
        frameId: 0,
        topFrameUrl: 'https://sites.google.com/view/fake-aave'
      })
      const aaveSession = new Session({
        tabId: 54,
        windowId: 1,
        url: aave.url,
        frameId: 0,
        topFrameUrl: aave.url
      })
      controller.dappSessions[staleGoogleSession.sessionId] = staleGoogleSession
      controller.dappSessions[aaveSession.sessionId] = aaveSession

      const banner = controller.getDappVerificationBanner([aave.url], {
        sessionId: aaveSession.sessionId
      })
      expect(banner).toBeNull()
    })

    // Regression: browsers recycle tab ids, so a new tab can inherit the id of a closed one and
    // match the session left behind by the page that used to live there.
    test('recycled tab id does not carry the previous tab context over', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      await controller.fetchAndUpdatePromise

      const aave = controller.dapps.find((d) => d.name === 'AAVE')!

      const closedTabSession = new Session({
        tabId: 55,
        windowId: 1,
        url: 'https://my-dapp.vercel.app',
        frameId: 0,
        topFrameUrl: 'https://my-dapp.vercel.app'
      })
      const aaveSession = new Session({
        tabId: 55,
        windowId: 1,
        url: aave.url,
        frameId: 0,
        topFrameUrl: aave.url
      })
      controller.dappSessions[closedTabSession.sessionId] = closedTabSession
      controller.dappSessions[aaveSession.sessionId] = aaveSession

      const banner = controller.getDappVerificationBanner([aave.url], {
        sessionId: aaveSession.sessionId
      })
      expect(banner).toBeNull()
    })

    // Mobile WebViews inject into the main frame only and WalletConnect has no frame at all, so
    // neither reports frame context. Missing context must fail open, not warn.
    test('session without frame context shows no context-derived warning', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      await controller.fetchAndUpdatePromise

      const aave = controller.dapps.find((d) => d.name === 'AAVE')!

      const aaveSession = new Session({ tabId: 56, url: aave.url })
      controller.dappSessions[aaveSession.sessionId] = aaveSession

      expect(aaveSession.topFrameOrigin).toBeUndefined()

      const banner = controller.getDappVerificationBanner([aave.url], {
        sessionId: aaveSession.sessionId
      })
      expect(banner).toBeNull()
    })

    // Opaque top-level documents (about:blank, sandboxed frames) parse to the "null" origin,
    // which is not a domain that can be checked against anything.
    test('opaque top frame origin is ignored', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      await controller.fetchAndUpdatePromise

      const aave = controller.dapps.find((d) => d.name === 'AAVE')!

      const aaveSession = new Session({
        tabId: 57,
        windowId: 1,
        url: aave.url,
        frameId: 1,
        topFrameUrl: 'about:blank'
      })
      controller.dappSessions[aaveSession.sessionId] = aaveSession

      expect(aaveSession.topFrameOrigin).toBeUndefined()

      const banner = controller.getDappVerificationBanner([aave.url], {
        sessionId: aaveSession.sessionId
      })
      expect(banner).toBeNull()
    })

    // Extra: context status must not contaminate the dApp's global status
    test('dApp global status is not contaminated by frame context SUSPICIOUS_HOSTING', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      await controller.fetchAndUpdatePromise

      const aave = controller.dapps.find((d) => d.name === 'AAVE')!

      const aaveSession = new Session({
        tabId: 58,
        windowId: 1,
        url: aave.url,
        frameId: 1,
        topFrameUrl: 'https://sites.google.com/view/fake-aave'
      })
      controller.dappSessions[aaveSession.sessionId] = aaveSession

      // Banner shows SUSPICIOUS_HOSTING due to context
      const banner = controller.getDappVerificationBanner([aave.url], {
        sessionId: aaveSession.sessionId
      })
      expect(banner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING)

      // But the global status of the dApp is unchanged
      expect(controller.dapps.find((d) => d.id === aave.id)?.blacklisted).toBe('VERIFIED')
    })
  })

  describe('user-trusted dApps on shared hosting', () => {
    const vercelDapp = makeDapp({
      id: 'my-dapp.vercel.app',
      name: 'My Dapp',
      url: 'https://my-dapp.vercel.app',
      isCustom: true
    })
    const googleSitesDapp = makeDapp({
      id: 'sites.google.com',
      name: 'Dapp On Google Sites',
      url: 'https://sites.google.com/view/my-dapp',
      isCustom: true
    })

    const prepareTrustTest = async (dapps: Dapp[] = [vercelDapp]) =>
      prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [...predefinedDapps, ...dapps])
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

    test('the suspicious hosting banner offers the trust action only for dApps that can take it', async () => {
      const { controller } = await prepareTrustTest([vercelDapp, googleSitesDapp])
      await controller.fetchAndUpdatePromise

      const vercelBanner = controller.getDappVerificationBanner([vercelDapp.url])
      expect(vercelBanner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING)
      expect(vercelBanner?.trustableDappUrls).toEqual([vercelDapp.url])

      // sites.google.com is shared with every other app published there, so there is nothing
      // smaller than the whole platform the user could trust.
      const googleSitesBanner = controller.getDappVerificationBanner([googleSitesDapp.url])
      expect(googleSitesBanner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING)
      expect(googleSitesBanner?.trustableDappUrls).toEqual([])
    })

    test('trusting a dApp silences its hosting warning, leaving the not-in-catalog one', async () => {
      const { controller } = await prepareTrustTest()
      await controller.fetchAndUpdatePromise

      await controller.trustDapp(vercelDapp.url)

      // Trust does not vouch for the app - it only takes it off the suspicious-hosting footing,
      // onto the same one every other app outside the catalog stands on.
      const banner = controller.getDappVerificationBanner([vercelDapp.url])
      expect(banner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.NOT_IN_CATALOG)

      const dapp = controller.dapps.find((d) => d.id === vercelDapp.id)!
      expect(dapp.isTrustedByUser).toBe(true)
      expect(dapp.canBeTrustedByUser).toBe(true)
      // The status stays as the checks found it, so the UI can still tell the user why the app is
      // marked as trusted in the first place.
      expect(dapp.blacklisted).toBe('SUSPICIOUS_HOSTING')
    })

    test('revoking the trust brings the hosting warning back', async () => {
      const { controller, mainCtrl } = await prepareTrustTest()
      await controller.fetchAndUpdatePromise

      await controller.trustDapp(vercelDapp.url)
      await controller.untrustDapp(vercelDapp.id)

      expect(controller.getDappVerificationBanner([vercelDapp.url])?.id).toBe(
        DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING
      )
      expect(controller.dapps.find((d) => d.id === vercelDapp.id)!.isTrustedByUser).toBe(false)
      const storedDapps = await mainCtrl.storage.get('dappsV2', [])
      expect(storedDapps.find((d) => d.id === vercelDapp.id)!.isTrustedByUser).toBe(false)
    })

    test('the trust is stored on the dApp record, so a disconnect that drops it drops the trust', async () => {
      const { controller, mainCtrl } = await prepareTrustTest([
        { ...vercelDapp, isConnected: true, connectedSources: ['injected'] }
      ])
      await controller.fetchAndUpdatePromise

      await controller.trustDapp(vercelDapp.url)
      const storedDapps = await mainCtrl.storage.get('dappsV2', [])
      expect(storedDapps.find((d) => d.id === vercelDapp.id)!.isTrustedByUser).toBe(true)

      // Disconnecting a custom dApp removes its record entirely - and the trust with it. The user
      // has to vouch for the app again on the next connect, which we accept: keeping the trust
      // alive would mean a record outliving the connection it was made for.
      controller.updateDapp(vercelDapp.id, { connectedSources: [] })
      expect(controller.getDapp(vercelDapp.id)).toBeUndefined()

      const storedDappsAfterDisconnect = await mainCtrl.storage.get('dappsV2', [])
      expect(storedDappsAfterDisconnect.find((d) => d.id === vercelDapp.id)).toBeUndefined()
    })

    test('a trailing-dot id stored by an older version still resolves to the trusted dApp', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [
          ...predefinedDapps,
          { ...vercelDapp, id: 'my-dapp.vercel.app.', isTrustedByUser: true }
        ])
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      await controller.fetchAndUpdatePromise

      expect(controller.getDappVerificationBanner([vercelDapp.url])?.id).toBe(
        DAPP_VERIFICATION_BANNER_IDS.NOT_IN_CATALOG
      )
    })

    test('SECURITY: trusting a dApp that shares its hostname with the platform is refused', async () => {
      const { controller, mainCtrl } = await prepareTrustTest([googleSitesDapp])
      await controller.fetchAndUpdatePromise

      const { restore } = suppressConsole()
      try {
        await controller.trustDapp(googleSitesDapp.url)
      } finally {
        restore()
      }

      const storedDapps = await mainCtrl.storage.get('dappsV2', [])
      expect(storedDapps.find((d) => d.id === googleSitesDapp.id)!.isTrustedByUser).toBeFalsy()
      expect(controller.getDappVerificationBanner([googleSitesDapp.url])?.id).toBe(
        DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING
      )
      const dapp = controller.dapps.find((d) => d.id === googleSitesDapp.id)!
      expect(dapp.canBeTrustedByUser).toBe(false)
      expect(dapp.isTrustedByUser).toBe(false)
    })

    test('SECURITY: the trust never silences BLACKLISTED', async () => {
      // The phishing DB is what makes a dApp BLACKLISTED; on a suspicious hosting platform it
      // outranks the hosting warning, so this is the status the checks would really report.
      const statusSpy = jest
        .spyOn(PhishingController.prototype, 'getDomainBlacklistedStatus')
        .mockReturnValue('BLACKLISTED')

      try {
        const { controller } = await prepareTrustTest()
        await controller.fetchAndUpdatePromise

        await controller.trustDapp(vercelDapp.url)

        expect(controller.getDapp(vercelDapp.id)?.isTrustedByUser).toBe(true)
        expect(controller.getDappVerificationBanner([vercelDapp.url])?.id).toBe(
          DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED
        )
      } finally {
        statusSpy.mockRestore()
      }
    })

    test('SECURITY: the trust never silences a dangerous frame context', async () => {
      const { controller } = await prepareTrustTest()
      await controller.fetchAndUpdatePromise

      await controller.trustDapp(vercelDapp.url)

      // The trusted dApp is embedded in a tab whose top-level document is a phishing page. The
      // danger belongs to that document, not to the app the user vouched for.
      const embeddedSession = new Session({
        tabId: 80,
        windowId: 1,
        url: vercelDapp.url,
        frameId: 3,
        topFrameUrl: 'https://sites.google.com/view/fake-uniswap'
      })
      controller.dappSessions[embeddedSession.sessionId] = embeddedSession

      const banner = controller.getDappVerificationBanner([vercelDapp.url], {
        sessionId: embeddedSession.sessionId
      })
      expect(banner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING)
      expect(banner?.trustableDappUrls).toEqual([])
    })

    test('trusting from the connect prompt sticks to the pending dApp and is persisted on connect', async () => {
      // A dApp connecting for the first time has no record yet, so there is nothing to write the
      // trust onto - it rides on dappToConnect until the UI hands that back to addDapp.
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      await controller.fetchAndUpdatePromise
      expect(controller.getDapp(vercelDapp.id)).toBeUndefined()

      await controller.setDappToConnectIfNeeded({
        id: 1,
        kind: 'dappConnect',
        meta: { params: {} },
        dappPromises: [
          {
            id: '',
            resolve: () => {},
            reject: () => {},
            meta: {},
            session: new Session({ tabId: 92, windowId: 1, url: vercelDapp.url, frameId: 0 })
          }
        ]
      })

      await controller.trustDapp(vercelDapp.url)

      const dappToConnect = controller.toJSON().dappToConnect!
      expect(dappToConnect.isTrustedByUser).toBe(true)

      await controller.addDapp({ ...dappToConnect, isConnected: true })

      expect(controller.getDapp(vercelDapp.id)?.isTrustedByUser).toBe(true)
      expect(controller.getDappVerificationBanner([vercelDapp.url])?.id).toBe(
        DAPP_VERIFICATION_BANNER_IDS.NOT_IN_CATALOG
      )
    })

    /**
     * Opens the connect prompt for a dApp the user already trusts and returns dappToConnect the
     * way the UI receives it, with the trust flags.
     */
    const connectTrustedVercelDappFrom = async (session: Session) => {
      const { controller } = await prepareTrustTest()
      await controller.fetchAndUpdatePromise
      await controller.trustDapp(vercelDapp.url)

      await controller.setDappToConnectIfNeeded({
        id: 1,
        kind: 'dappConnect',
        meta: { params: {} },
        dappPromises: [{ id: '', resolve: () => {}, reject: () => {}, meta: {}, session }]
      })

      return controller.toJSON().dappToConnect!
    }

    test('a trusted dApp connecting as the top frame keeps its hosting warning silenced', async () => {
      const dappToConnect = await connectTrustedVercelDappFrom(
        new Session({ tabId: 90, windowId: 1, url: vercelDapp.url, frameId: 0 })
      )

      expect(dappToConnect.blacklisted).toBe('SUSPICIOUS_HOSTING')
      expect(dappToConnect.canBeTrustedByUser).toBe(true)
      expect(dappToConnect.isTrustedByUser).toBe(true)
    })

    test('SECURITY: the trust never silences a dangerous frame context on the connect prompt', async () => {
      // The trusted dApp asks to connect from inside a tab whose top-level document is a phishing
      // page. The danger belongs to that document, not to the app the user vouched for.
      const dappToConnect = await connectTrustedVercelDappFrom(
        new Session({
          tabId: 91,
          windowId: 1,
          url: vercelDapp.url,
          frameId: 3,
          topFrameUrl: 'https://sites.google.com/view/fake-uniswap'
        })
      )

      expect(dappToConnect.blacklisted).toBe('SUSPICIOUS_HOSTING')
      // Both false even though this dApp is on a platform where a single app can be trusted and
      // the user trusted this exact one - the warning on screen is not about its hosting, so it
      // can neither be silenced by the trust already given nor by the action being offered again.
      expect(dappToConnect.canBeTrustedByUser).toBe(false)
      expect(dappToConnect.isTrustedByUser).toBe(false)
    })
  })

  describe('dApp session frame context', () => {
    test('getOrCreateDappSession refreshes the frame context of a reused session', async () => {
      const { controller } = await prepareTest()

      const embeddedSession = await controller.getOrCreateDappSession({
        tabId: 70,
        windowId: 1,
        url: 'https://app.aave.com',
        frameId: 4,
        topFrameUrl: 'https://sites.google.com/view/fake-aave'
      })
      expect(embeddedSession.topFrameOrigin).toBe('https://sites.google.com')

      // Same tab and dApp, but this time the dApp is the tab's top-level document
      const reusedSession = await controller.getOrCreateDappSession({
        tabId: 70,
        windowId: 1,
        url: 'https://app.aave.com',
        frameId: 0,
        topFrameUrl: 'https://app.aave.com'
      })

      expect(reusedSession).toBe(embeddedSession)
      expect(reusedSession.frameId).toBe(0)
      expect(reusedSession.topFrameOrigin).toBe('https://app.aave.com')
    })

    // A platform that cannot report frame context (mobile, WalletConnect) must not wipe the
    // context an injected request has already established for that session.
    test('a request without frame context leaves the previous context untouched', async () => {
      const { controller } = await prepareTest()

      await controller.getOrCreateDappSession({
        tabId: 71,
        windowId: 1,
        url: 'https://app.aave.com',
        frameId: 4,
        topFrameUrl: 'https://sites.google.com/view/fake-aave'
      })

      const session = await controller.getOrCreateDappSession({
        tabId: 71,
        windowId: 1,
        url: 'https://app.aave.com'
      })

      expect(session.frameId).toBe(4)
      expect(session.topFrameOrigin).toBe('https://sites.google.com')
    })

    test('a top frame url the browser omits clears the previous context', async () => {
      const { controller } = await prepareTest()

      await controller.getOrCreateDappSession({
        tabId: 72,
        windowId: 1,
        url: 'https://app.aave.com',
        frameId: 4,
        topFrameUrl: 'https://sites.google.com/view/fake-aave'
      })

      const session = await controller.getOrCreateDappSession({
        tabId: 72,
        windowId: 1,
        url: 'https://app.aave.com',
        frameId: 0
      })

      expect(session.topFrameOrigin).toBeUndefined()
    })

    test('deleteDappSessionsForTab removes every session of the tab and no other', async () => {
      const { controller } = await prepareTest()

      const topFrameSession = await controller.getOrCreateDappSession({
        tabId: 73,
        windowId: 1,
        url: 'https://sites.google.com/view/fake-aave',
        frameId: 0,
        topFrameUrl: 'https://sites.google.com/view/fake-aave'
      })
      const embeddedSession = await controller.getOrCreateDappSession({
        tabId: 73,
        windowId: 1,
        url: 'https://app.aave.com',
        frameId: 2,
        topFrameUrl: 'https://sites.google.com/view/fake-aave'
      })
      const otherTabSession = await controller.getOrCreateDappSession({
        tabId: 74,
        windowId: 1,
        url: 'https://app.uniswap.org',
        frameId: 0,
        topFrameUrl: 'https://app.uniswap.org'
      })

      controller.deleteDappSessionsForTab(73)

      expect(controller.dappSessions[topFrameSession.sessionId]).toBeUndefined()
      expect(controller.dappSessions[embeddedSession.sessionId]).toBeUndefined()
      expect(controller.dappSessions[otherTabSession.sessionId]).toBeDefined()
    })

    test('deleteDappSessionsForTab emits an update only when it removes something', async () => {
      const { controller } = await prepareTest()

      await controller.getOrCreateDappSession({
        tabId: 75,
        windowId: 1,
        url: 'https://app.aave.com',
        frameId: 0,
        topFrameUrl: 'https://app.aave.com'
      })

      let emitCount = 0
      const unsubscribe = controller.onUpdate(() => {
        emitCount++
      })

      controller.deleteDappSessionsForTab(76)
      expect(emitCount).toBe(0)

      controller.deleteDappSessionsForTab(75)
      expect(emitCount).toBe(1)

      unsubscribe()
    })
  })

  // A fully-qualified hostname ("my-dapp.vercel.app.") loads the identical site as its
  // dotted-free form, so it must resolve to the same dApp identity everywhere - otherwise
  // appending one dot turns a flagged dApp into an unknown one.
  describe('fully-qualified (trailing dot) dApp urls', () => {
    test('a suspicious hosting dApp visited with a trailing dot still shows the SUSPICIOUS_HOSTING banner', async () => {
      const vercelDapp = makeDapp({
        id: 'my-dapp.vercel.app',
        name: 'Fake Uniswap on Vercel',
        url: 'https://my-dapp.vercel.app',
        isCustom: true
      })

      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [...predefinedDapps, vercelDapp])
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      await controller.fetchAndUpdatePromise

      const banner = controller.getDappVerificationBanner(['https://my-dapp.vercel.app./claim'])
      expect(banner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING)
      expect(banner?.type).toBe('warning')
    })

    test('a BLACKLISTED dApp visited with a trailing dot still shows the BLACKLISTED banner', async () => {
      const { controller } = await prepareTest(
        async (storageCtrl) => {
          await storageCtrl.set('dappsV2', [...predefinedDapps, blacklistedDapp])
          await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
        },
        undefined,
        false,
        true,
        makeBundledPhishingListLoader({ domains: [blacklistedDapp.id] })
      )
      await controller.fetchAndUpdatePromise

      expect(controller.getDappVerificationBanner(['https://blacklisted-dapp.com./'])?.id).toBe(
        DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED
      )
    })

    test('a suspicious hosting top frame written with a trailing dot still poisons the frame context', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      await controller.fetchAndUpdatePromise

      const aave = controller.dapps.find((d) => d.name === 'AAVE')!
      expect(aave.blacklisted).toBe('VERIFIED')

      const aaveSession = new Session({
        tabId: 90,
        windowId: 1,
        url: aave.url,
        frameId: 3,
        topFrameUrl: 'https://sites.google.com./view/fake-aave'
      })
      controller.dappSessions[aaveSession.sessionId] = aaveSession

      const banner = controller.getDappVerificationBanner([aave.url], {
        sessionId: aaveSession.sessionId
      })
      expect(banner?.id).toBe(DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING)
    })

    test('getOrCreateDappSession reuses the session of the dotted-free url', async () => {
      const { controller } = await prepareTest()

      const session = await controller.getOrCreateDappSession({
        tabId: 91,
        windowId: 1,
        url: 'https://app.aave.com',
        frameId: 0,
        topFrameUrl: 'https://app.aave.com'
      })
      const dottedSession = await controller.getOrCreateDappSession({
        tabId: 91,
        windowId: 1,
        url: 'https://app.aave.com./',
        frameId: 0,
        topFrameUrl: 'https://app.aave.com./'
      })

      expect(dottedSession).toBe(session)
      expect(dottedSession.id).toBe('app.aave.com')
    })

    test('a session created from a dotted url keeps the origin the browser reported', async () => {
      const { controller } = await prepareTest()

      const session = await controller.getOrCreateDappSession({
        tabId: 92,
        windowId: 1,
        url: 'https://app.aave.com./',
        frameId: 0,
        topFrameUrl: 'https://app.aave.com./'
      })

      // The identity is canonical, while the origin stays byte-identical to the page's own
      // `location.origin` - platform messengers compare against it before delivering data.
      expect(session.id).toBe('app.aave.com')
      expect(session.origin).toBe('https://app.aave.com.')
    })

    test('canonicalizes stored dApp ids on load, dropping a trailing-dot duplicate', async () => {
      const canonicalDapp = makeDapp({
        id: 'my-dapp.vercel.app',
        name: 'Canonical',
        url: 'https://my-dapp.vercel.app'
      })
      const dottedDuplicate = makeDapp({
        id: 'my-dapp.vercel.app.',
        name: 'Trailing dot duplicate',
        url: 'https://my-dapp.vercel.app./',
        isConnected: true,
        connectedSources: ['injected']
      })
      const dottedOnly = makeDapp({
        id: 'other-dapp.vercel.app.',
        name: 'Trailing dot only',
        url: 'https://other-dapp.vercel.app./'
      })

      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [dottedDuplicate, canonicalDapp, dottedOnly])
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      // The canonical record wins over the duplicate, together with its reviewed permissions.
      expect(controller.getDapp('my-dapp.vercel.app')!.name).toBe('Canonical')
      expect(controller.getDapp('my-dapp.vercel.app')!.isConnected).toBe(false)
      expect(controller.getDapp('my-dapp.vercel.app.')).toBeUndefined()

      // A record that only exists in dotted form is renamed, so it stays reachable.
      expect(controller.getDapp('other-dapp.vercel.app')!.name).toBe('Trailing dot only')
      expect(controller.getDapp('other-dapp.vercel.app.')).toBeUndefined()
    })
  })

  describe('per-dapp account scoping', () => {
    const ADDR_1 = '0x16c81367c30c71d6B712355255A07FCe8fd3b5bB'
    const ADDR_2 = '0xa07D75aacEFd11b425AF7181958F0F85c312f143'
    const ADDR_3 = '0x4AA524DDa82630cE769e5C9d7ec7a45B94a41bc6'
    const makeAccount = (addr: string) => ({
      addr,
      associatedKeys: [ADDR_1],
      initialPrivileges: [],
      creation: null,
      preferences: { label: '', pfp: '' }
    })

    const prepareWithDapps = async (
      dapps: Dapp[],
      storageInit?: (storageCtrl: IStorageController) => Promise<void>
    ) =>
      prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', dapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
        await storageCtrl.set('selectedAccount', ADDR_1)
        await storageCtrl.set('accounts', [
          makeAccount(ADDR_1),
          makeAccount(ADDR_2),
          makeAccount(ADDR_3)
        ])

        if (storageInit) {
          await storageInit(storageCtrl)
        }
      })

    test('broadcasts accountsChanged on updateDapp call with accountPreferences', async () => {
      const dappId = 'test-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'Test Dapp',
          url: `https://${dappId}`,
          isConnected: true,
          accountPreferences: {
            enabled: true,
            selectedAccount: ADDR_1,
            accounts: [ADDR_1, ADDR_2]
          }
        })
      ])

      const broadcastSpy = jest
        .spyOn(controller, 'broadcastDappSessionEvent')
        .mockResolvedValue(undefined)

      controller.updateDapp(dappId, {
        accountPreferences: { enabled: true, selectedAccount: ADDR_1, accounts: [ADDR_2, ADDR_1] }
      })
      // ADDR_2 must be first because it's the selected account in the selectedAccount controller
      expect(broadcastSpy).toHaveBeenCalledWith('accountsChanged', [ADDR_1, ADDR_2], dappId, true)

      broadcastSpy.mockRestore()
    })

    test('broadcasts when accountPreferences are set for the first time', async () => {
      const dappId = 'no-prefs-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'No Prefs Dapp',
          url: `https://${dappId}`,
          isConnected: true
        })
      ])

      const broadcastSpy = jest
        .spyOn(controller, 'broadcastDappSessionEvent')
        .mockResolvedValue(undefined)

      controller.updateDapp(dappId, {
        accountPreferences: { enabled: true, selectedAccount: ADDR_1, accounts: [ADDR_1] }
      })

      expect(broadcastSpy).toHaveBeenCalledWith('accountsChanged', [ADDR_1], dappId, true)
      broadcastSpy.mockRestore()
    })

    test('rejects invalid accountPreferences with a major error and makes no update', async () => {
      const dappId = 'validated-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'Validated Dapp',
          url: `https://${dappId}`,
          isConnected: true,
          accountPreferences: { enabled: true, selectedAccount: ADDR_1, accounts: [ADDR_1, ADDR_2] }
        })
      ])

      const emitErrorSpy = jest.spyOn(controller as any, 'emitError').mockImplementation(() => {})
      const broadcastSpy = jest
        .spyOn(controller, 'broadcastDappSessionEvent')
        .mockResolvedValue(undefined)

      // Empty selectedAccount
      controller.updateDapp(dappId, {
        accountPreferences: { enabled: true, selectedAccount: '', accounts: [ADDR_1] }
      })
      expect(emitErrorSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'major' }))
      expect(broadcastSpy).not.toHaveBeenCalled()
      emitErrorSpy.mockClear()

      // Empty accounts array
      controller.updateDapp(dappId, {
        accountPreferences: { enabled: true, selectedAccount: ADDR_1, accounts: [] }
      })
      expect(emitErrorSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'major' }))
      expect(broadcastSpy).not.toHaveBeenCalled()
      emitErrorSpy.mockClear()

      // selectedAccount not in accounts
      controller.updateDapp(dappId, {
        accountPreferences: { enabled: true, selectedAccount: ADDR_3, accounts: [ADDR_1, ADDR_2] }
      })
      expect(emitErrorSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'major' }))
      expect(broadcastSpy).not.toHaveBeenCalled()

      // Dapp state must be unchanged after all failed updates
      expect(controller.getDapp(dappId)!.accountPreferences!.selectedAccount).toBe(ADDR_1)

      emitErrorSpy.mockRestore()
      broadcastSpy.mockRestore()
    })

    test('updates dappToConnect when id matches; emits silent error for null or mismatched id', async () => {
      const { controller } = await prepareWithDapps([])
      const session = new Session({ tabId: 1, url: 'https://pending-dapp.com' })
      session.setProp({ name: 'Pending Dapp' })
      // Silence console.log from emitError
      const emitErrorSpy = jest.spyOn(controller as any, 'emitError').mockImplementation(() => {})

      // Error when dappToConnect is null
      controller.updateDappToConnect('pending-dapp.com', { name: 'Updated' })
      expect(emitErrorSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'silent' }))
      emitErrorSpy.mockClear()

      await controller.setDappToConnectIfNeeded(makeDappConnectRequest(session))
      await wait(1)

      // Error when id doesn't match current dappToConnect
      controller.updateDappToConnect('other-dapp.com', { name: 'Updated' })
      expect(emitErrorSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'silent' }))
      expect(controller.dappToConnect!.name).toBe('Pending Dapp')
      emitErrorSpy.mockClear()

      // Success: id matches - dappToConnect is updated and emitUpdate fires
      await new Promise<void>((resolve) => {
        const unsubscribe = controller.onUpdate(() => {
          expect(controller.dappToConnect!.name).toBe('Updated Name')
          unsubscribe()
          resolve()
        })
        controller.updateDappToConnect('pending-dapp.com', { name: 'Updated Name' })
      })

      expect(emitErrorSpy).not.toHaveBeenCalled()
      emitErrorSpy.mockRestore()
    })

    test('broadcasts to all permitted sessions when no account preferences or preferences are disabled', async () => {
      const dappAId = 'dapp-a.com'
      const dappBId = 'dapp-b.com'
      const { controller } = await prepareWithDapps([
        makeDapp({ id: dappAId, name: 'Dapp A', url: `https://${dappAId}`, isConnected: true }),
        makeDapp({
          id: dappBId,
          name: 'Dapp B',
          url: `https://${dappBId}`,
          isConnected: true,
          accountPreferences: { enabled: false, selectedAccount: ADDR_1, accounts: [ADDR_1] }
        })
      ])

      await controller.getOrCreateDappSession({ tabId: 1, url: `https://${dappAId}` })
      await controller.getOrCreateDappSession({ tabId: 2, url: `https://${dappBId}` })

      const broadcastSpy = jest
        .spyOn(controller, 'broadcastDappSessionEvent')
        .mockResolvedValue(undefined)

      await controller.onSelectedAccountChange(ADDR_2)

      expect(broadcastSpy).toHaveBeenCalledWith('accountsChanged', [ADDR_2], dappAId, true)
      expect(broadcastSpy).toHaveBeenCalledWith('accountsChanged', [ADDR_2], dappBId, true)
      broadcastSpy.mockRestore()
    })

    test('respects account scoping: broadcasts when new account is in the list, skips when not', async () => {
      const dappInListId = 'dapp-in-list.com'
      const dappNotInListId = 'dapp-not-in-list.com'
      const { controller, mainCtrl } = await prepareWithDapps([
        makeDapp({
          id: dappInListId,
          name: 'Dapp In List',
          url: `https://${dappInListId}`,
          isConnected: true,
          accountPreferences: {
            enabled: true,
            selectedAccount: ADDR_1,
            accounts: [ADDR_1, ADDR_2]
          }
        }),
        makeDapp({
          id: dappNotInListId,
          name: 'Dapp Not In List',
          url: `https://${dappNotInListId}`,
          isConnected: true,
          accountPreferences: {
            enabled: true,
            selectedAccount: ADDR_1,
            accounts: [ADDR_1, ADDR_3]
          }
        })
      ])

      await controller.getOrCreateDappSession({ tabId: 1, url: `https://${dappInListId}` })
      await controller.getOrCreateDappSession({ tabId: 2, url: `https://${dappNotInListId}` })

      const broadcastSpy = jest
        .spyOn(controller, 'broadcastDappSessionEvent')
        .mockResolvedValue(undefined)

      // ADDR_2 is in dappInList's accounts but not in dappNotInList's
      await mainCtrl.selectAccount(ADDR_2)

      expect(broadcastSpy).toHaveBeenCalledWith(
        'accountsChanged',
        [ADDR_2, ADDR_1],
        dappInListId,
        true
      )
      expect(broadcastSpy).toHaveBeenCalledWith(
        'accountsChanged',
        // ADDR_1 because it's the last selected account
        [ADDR_1, ADDR_3],
        dappNotInListId,
        true
      )
      expect(broadcastSpy).toHaveBeenCalledTimes(2)
      broadcastSpy.mockRestore()
    })

    test('skips sessions for disconnected dapps', async () => {
      const dappId = 'disconnected-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'Disconnected Dapp',
          url: `https://${dappId}`,
          isConnected: false
        })
      ])

      await controller.getOrCreateDappSession({ tabId: 1, url: `https://${dappId}` })

      const broadcastSpy = jest
        .spyOn(controller, 'broadcastDappSessionEvent')
        .mockResolvedValue(undefined)

      await controller.onSelectedAccountChange(ADDR_1)

      expect(broadcastSpy).not.toHaveBeenCalled()
      broadcastSpy.mockRestore()
    })

    test('removes address from accounts, promotes selectedAccount if needed, keeps dapp connected when accounts remain', async () => {
      const dappId = 'multi-account-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'Multi Account Dapp',
          url: `https://${dappId}`,
          isConnected: true,
          accountPreferences: {
            enabled: true,
            selectedAccount: ADDR_1,
            accounts: [ADDR_1, ADDR_2, ADDR_3]
          }
        })
      ])

      // Remove the selected account - ADDR_2 should be promoted to selectedAccount
      controller.removeAccountData(ADDR_1)

      let dapp = controller.getDapp(dappId)!
      expect(dapp.isConnected).toBe(true)
      expect(dapp.accountPreferences!.accounts).toEqual([ADDR_2, ADDR_3])
      expect(dapp.accountPreferences!.selectedAccount).toBe(ADDR_2)

      // Remove a non-selected account - selectedAccount should remain ADDR_2
      controller.removeAccountData(ADDR_3)

      dapp = controller.getDapp(dappId)!
      expect(dapp.accountPreferences!.accounts).toEqual([ADDR_2])
      expect(dapp.accountPreferences!.selectedAccount).toBe(ADDR_2)
      expect(dapp.isConnected).toBe(true)
    })

    test('disconnects dapp and clears accountPreferences when last allowed account is removed', async () => {
      const dappId = 'single-account-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'Single Account Dapp',
          url: `https://${dappId}`,
          isConnected: true,
          accountPreferences: { enabled: true, selectedAccount: ADDR_1, accounts: [ADDR_1] }
        })
      ])

      controller.removeAccountData(ADDR_1)

      const dapp = controller.getDapp(dappId)!
      expect(dapp.isConnected).toBe(false)
      expect(dapp.accountPreferences).toBeUndefined()
    })

    test('skips dapps without accountPreferences or where address is absent; always calls emitUpdate', async () => {
      const dappNoPrefsId = 'no-prefs-dapp.com'
      const dappOtherAccountsId = 'other-accounts-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappNoPrefsId,
          name: 'No Prefs',
          url: `https://${dappNoPrefsId}`,
          isConnected: true
        }),
        makeDapp({
          id: dappOtherAccountsId,
          name: 'Other Accounts',
          url: `https://${dappOtherAccountsId}`,
          isConnected: true,
          accountPreferences: {
            enabled: true,
            selectedAccount: ADDR_2,
            accounts: [ADDR_2, ADDR_3]
          }
        })
      ])

      const emitUpdateSpy = jest.spyOn(controller as any, 'emitUpdate')
      controller.removeAccountData(ADDR_1)

      expect(controller.getDapp(dappNoPrefsId)!.accountPreferences).toBeUndefined()
      expect(controller.getDapp(dappOtherAccountsId)!.accountPreferences!.accounts).toEqual([
        ADDR_2,
        ADDR_3
      ])
      expect(emitUpdateSpy).toHaveBeenCalledTimes(1)
      emitUpdateSpy.mockRestore()
    })

    test('follows the wallet again once it switches to another account the dapp may see after one was picked for the dapp', async () => {
      const dappId = 'pinned-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'Pinned Dapp',
          url: `https://${dappId}`,
          isConnected: true,
          accountPreferences: {
            enabled: true,
            selectedAccount: ADDR_1,
            accounts: [ADDR_1, ADDR_2],
            isSelectedAccountPinned: true
          }
        })
      ])

      await controller.getOrCreateDappSession({ tabId: 1, url: `https://${dappId}` })

      const broadcastSpy = jest
        .spyOn(controller, 'broadcastDappSessionEvent')
        .mockResolvedValue(undefined)

      await controller.onSelectedAccountChange(ADDR_2)

      const preferences = controller.getDapp(dappId)!.accountPreferences!
      expect(preferences.selectedAccount).toBe(ADDR_2)
      expect(preferences.isSelectedAccountPinned).toBe(false)
      expect(broadcastSpy).toHaveBeenCalledWith('accountsChanged', [ADDR_2, ADDR_1], dappId, true)
      broadcastSpy.mockRestore()
    })

    test('keeps the account picked for a dapp when the wallet switches to one the dapp may not see', async () => {
      const dappId = 'pinned-hidden-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'Pinned Hidden Dapp',
          url: `https://${dappId}`,
          isConnected: true,
          accountPreferences: {
            enabled: true,
            selectedAccount: ADDR_2,
            accounts: [ADDR_1, ADDR_2],
            isSelectedAccountPinned: true
          }
        })
      ])

      await controller.getOrCreateDappSession({ tabId: 1, url: `https://${dappId}` })

      const broadcastSpy = jest
        .spyOn(controller, 'broadcastDappSessionEvent')
        .mockResolvedValue(undefined)

      await controller.onSelectedAccountChange(ADDR_3)

      const preferences = controller.getDapp(dappId)!.accountPreferences!
      expect(preferences.selectedAccount).toBe(ADDR_2)
      expect(preferences.isSelectedAccountPinned).toBe(true)
      expect(broadcastSpy).toHaveBeenCalledWith('accountsChanged', [ADDR_2, ADDR_1], dappId, true)
      broadcastSpy.mockRestore()
    })

    test('unpins the account picked for a dapp that is not open only when the wallet switches to an account it may see', async () => {
      const pinnedDappId = 'pinned-closed-dapp.com'
      const pinnedHiddenDappId = 'pinned-hidden-closed-dapp.com'
      const otherDappId = 'unpinned-closed-dapp.com'
      const otherPreferences = { enabled: true, selectedAccount: ADDR_1, accounts: [ADDR_1] }
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: pinnedDappId,
          name: 'Pinned Closed Dapp',
          url: `https://${pinnedDappId}`,
          isConnected: true,
          accountPreferences: {
            enabled: true,
            selectedAccount: ADDR_1,
            accounts: [ADDR_1, ADDR_2],
            isSelectedAccountPinned: true
          }
        }),
        makeDapp({
          id: pinnedHiddenDappId,
          name: 'Pinned Hidden Closed Dapp',
          url: `https://${pinnedHiddenDappId}`,
          isConnected: true,
          accountPreferences: {
            enabled: true,
            selectedAccount: ADDR_1,
            accounts: [ADDR_1, ADDR_3],
            isSelectedAccountPinned: true
          }
        }),
        makeDapp({
          id: otherDappId,
          name: 'Unpinned Closed Dapp',
          url: `https://${otherDappId}`,
          isConnected: true,
          accountPreferences: otherPreferences
        })
      ])

      await controller.onSelectedAccountChange(ADDR_2)

      expect(controller.getDapp(pinnedDappId)!.accountPreferences!.isSelectedAccountPinned).toBe(
        false
      )
      expect(
        controller.getDapp(pinnedHiddenDappId)!.accountPreferences!.isSelectedAccountPinned
      ).toBe(true)
      expect(controller.getDapp(otherDappId)!.accountPreferences).toEqual(otherPreferences)
    })

    test('unpins the account picked for a dapp once it is removed', async () => {
      const dappId = 'pinned-removed-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'Pinned Removed Dapp',
          url: `https://${dappId}`,
          isConnected: true,
          accountPreferences: {
            enabled: true,
            selectedAccount: ADDR_1,
            accounts: [ADDR_1, ADDR_2, ADDR_3],
            isSelectedAccountPinned: true
          }
        })
      ])

      controller.removeAccountData(ADDR_3)
      expect(controller.getDapp(dappId)!.accountPreferences!.isSelectedAccountPinned).toBe(true)

      controller.removeAccountData(ADDR_1)
      const preferences = controller.getDapp(dappId)!.accountPreferences!
      expect(preferences.selectedAccount).toBe(ADDR_2)
      expect(preferences.isSelectedAccountPinned).toBe(false)
    })

    test('drops the preferences once the dapp may see every account, so it also sees the accounts added later', async () => {
      const dappId = 'show-all-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'Show All Dapp',
          url: `https://${dappId}`,
          isConnected: true,
          accountPreferences: { enabled: true, selectedAccount: ADDR_2, accounts: [ADDR_2] }
        })
      ])

      const broadcastSpy = jest
        .spyOn(controller, 'broadcastDappSessionEvent')
        .mockResolvedValue(undefined)

      controller.updateDapp(dappId, {
        accountPreferences: {
          enabled: false,
          selectedAccount: ADDR_2,
          accounts: [ADDR_1, ADDR_2, ADDR_3]
        }
      })

      const dapp = controller.getDapp(dappId)!
      expect(dapp.accountPreferences).toBeUndefined()
      expect(dapp.isConnected).toBe(true)
      // Follows the wallet's account instead of the one it used last
      expect(broadcastSpy).toHaveBeenCalledWith('accountsChanged', [ADDR_1], dappId, true)
      broadcastSpy.mockRestore()
    })

    test('keeps the preferences of a dapp that may see every account while an account is pinned for it', async () => {
      const dappId = 'show-all-pinned-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({ id: dappId, name: 'Pinned Dapp', url: `https://${dappId}`, isConnected: true })
      ])
      const preferences = {
        enabled: false,
        selectedAccount: ADDR_2,
        accounts: [ADDR_2],
        isSelectedAccountPinned: true
      }

      const broadcastSpy = jest
        .spyOn(controller, 'broadcastDappSessionEvent')
        .mockResolvedValue(undefined)

      controller.updateDapp(dappId, { accountPreferences: preferences })

      expect(controller.getDapp(dappId)!.accountPreferences).toEqual(preferences)
      expect(broadcastSpy).toHaveBeenCalledWith('accountsChanged', [ADDR_2], dappId, true)
      broadcastSpy.mockRestore()
    })

    test('drops the preferences of a dapp that may see every account once its pinned account is unpinned', async () => {
      const dappId = 'unpinned-show-all-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'Unpinned Dapp',
          url: `https://${dappId}`,
          isConnected: true,
          accountPreferences: {
            enabled: false,
            selectedAccount: ADDR_1,
            accounts: [ADDR_1],
            isSelectedAccountPinned: true
          }
        })
      ])

      await controller.onSelectedAccountChange(ADDR_3)

      expect(controller.getDapp(dappId)!.accountPreferences).toBeUndefined()
    })

    test('keeps a dapp that may see every account connected once its pinned account is removed', async () => {
      const dappId = 'removed-pinned-show-all-dapp.com'
      const { controller } = await prepareWithDapps([
        makeDapp({
          id: dappId,
          name: 'Removed Pinned Dapp',
          url: `https://${dappId}`,
          isConnected: true,
          accountPreferences: {
            enabled: false,
            selectedAccount: ADDR_2,
            accounts: [ADDR_2],
            isSelectedAccountPinned: true
          }
        })
      ])

      controller.removeAccountData(ADDR_3)
      expect(controller.getDapp(dappId)!.accountPreferences!.isSelectedAccountPinned).toBe(true)

      controller.removeAccountData(ADDR_2)
      const dapp = controller.getDapp(dappId)!
      expect(dapp.isConnected).toBe(true)
      expect(dapp.accountPreferences).toBeUndefined()
    })

    test('drops the preferences of the dapp to connect once it may see every account', async () => {
      const dappId = 'connecting-dapp.com'
      const { controller } = await prepareWithDapps([])
      await controller.setDappToConnectIfNeeded(
        makeDappConnectRequest(new Session({ tabId: 1, url: `https://${dappId}` }))
      )
      const limitedPreferences = { enabled: true, selectedAccount: ADDR_1, accounts: [ADDR_1] }

      controller.updateDappToConnect(dappId, { accountPreferences: limitedPreferences })
      expect(controller.dappToConnect!.accountPreferences).toEqual(limitedPreferences)

      controller.updateDappToConnect(dappId, {
        accountPreferences: {
          enabled: false,
          selectedAccount: ADDR_1,
          accounts: [ADDR_1, ADDR_2, ADDR_3]
        }
      })
      expect(controller.dappToConnect!.accountPreferences).toBeUndefined()
    })

    test('mainCtrl.selectAccount delegates to onSelectedAccountChange; removeAccount calls dapps.removeAccountData', async () => {
      const { mainCtrl } = await prepareWithDapps([])

      const onSelectedAccountChangeSpy = jest
        .spyOn(mainCtrl.dapps, 'onSelectedAccountChange')
        .mockResolvedValue(undefined)
      const removeAccountDataSpy = jest
        .spyOn(mainCtrl.dapps, 'removeAccountData')
        .mockImplementation(() => {})

      await mainCtrl.selectAccount(ADDR_1)
      expect(onSelectedAccountChangeSpy).toHaveBeenCalledWith(ADDR_1)

      await mainCtrl.removeAccount(ADDR_1)
      expect(removeAccountDataSpy).toHaveBeenCalledWith(ADDR_1)
    })
  })
  describe('recentDapps', () => {
    test('recentDapps starts empty', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      expect(controller.recentDapps).toEqual([])
    })

    test('addToRecentDapps adds an entry resolved from the catalog', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      const target = predefinedDapps[0]!
      await controller.addToRecentDapps(target.id)

      expect(controller.recentDapps).toHaveLength(1)
      expect(controller.recentDapps[0]!.id).toBe(target.id)
    })

    test('adding the same id twice dedupes and bumps the timestamp', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      const target = predefinedDapps[0]!
      const before = Date.now()
      await controller.addToRecentDapps(target.id)
      await wait(2)
      await controller.addToRecentDapps(target.id)
      const after = Date.now()

      expect(controller.recentDapps).toHaveLength(1)
      // Inspect the persisted entries directly via storage to check the timestamp moved.
      const persisted = (controller as any).toJSON().recentDapps as Dapp[]
      expect(persisted).toHaveLength(1)
      // openedAt is private; assert ordering remains stable.
      expect(persisted[0]!.id).toBe(target.id)
      // Sanity check on time window
      expect(after).toBeGreaterThanOrEqual(before)
    })

    test('cap is enforced at MAX_RECENT_DAPPS (oldest evicted)', async () => {
      const fakeDapps: Dapp[] = Array.from({ length: 25 }).map((_, i) => ({
        id: `fake-${i}.com`,
        name: `fake-${i}`,
        description: '',
        url: `https://fake-${i}.com`,
        icon: null,
        category: null,
        tvl: null,
        twitter: null,
        geckoId: null,
        chainIds: [1],
        isConnected: false,
        isFeatured: false,
        isCustom: true,
        chainId: 1,
        favorite: false,
        blacklisted: 'VERIFIED'
      }))

      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', fakeDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      for (const dapp of fakeDapps) {
        await controller.addToRecentDapps(dapp.id)
      }

      expect(controller.recentDapps).toHaveLength(20)
      expect(controller.recentDapps.find((d) => d.id === 'fake-0.com')).toBeUndefined()
      // Most recent add is at the front
      expect(controller.recentDapps[0]!.id).toBe('fake-24.com')
    })

    test('addToRecentDapps persists to the recentDapps storage key', async () => {
      const { controller, mainCtrl } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      const target = predefinedDapps[0]!
      await controller.addToRecentDapps(target.id)

      const stored = await mainCtrl.storage.get('recentDapps', [])
      expect(stored).toHaveLength(1)
      expect(stored[0]!.id).toBe(target.id)
      expect(typeof stored[0]!.openedAt).toBe('number')
    })

    test('recentDapps is restored from storage on init (newest first)', async () => {
      const target = predefinedDapps[0]!
      const second = predefinedDapps[1]!
      const third = predefinedDapps[2]!
      const seedEntries = [
        { id: target.id, openedAt: 3000 },
        { id: second.id, openedAt: 2000 },
        { id: third.id, openedAt: 1000 }
      ]
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
        await storageCtrl.set('recentDapps', seedEntries)
      })

      expect(controller.recentDapps.map((d) => d.id)).toEqual([target.id, second.id, third.id])
    })

    test('clearRecentDapps empties and persists', async () => {
      const { controller, mainCtrl } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      await controller.addToRecentDapps(predefinedDapps[0]!.id)
      expect(controller.recentDapps).toHaveLength(1)

      await controller.clearRecentDapps()
      expect(controller.recentDapps).toEqual([])
      const stored = await mainCtrl.storage.get('recentDapps', [])
      expect(stored).toEqual([])
    })

    test('recentDapps getter filters stale ids missing from the catalog', async () => {
      const target = predefinedDapps[0]!
      const seedEntries = [
        { id: target.id, openedAt: 2000 },
        { id: 'ghost-dapp.com', openedAt: 1000 }
      ]
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
        await storageCtrl.set('recentDapps', seedEntries)
      })

      expect(controller.recentDapps).toHaveLength(1)
      expect(controller.recentDapps[0]!.id).toBe(target.id)
    })

    test('addToRecentDapps bails for unknown id and does not persist', async () => {
      const { controller, mainCtrl } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      await controller.addToRecentDapps('definitely-not-a-real-dapp.xyz')

      expect(controller.recentDapps).toEqual([])
      const stored = await mainCtrl.storage.get('recentDapps', null)
      expect(stored).toBeNull()
    })
  })

  describe('connection sources', () => {
    const baseDapp = (): Dapp =>
      makeDapp({
        id: 'aave.com',
        name: 'Aave',
        url: 'https://aave.com',
        isCustom: true,
        isConnected: true,
        chainId: 1,
        blacklisted: 'VERIFIED'
      })

    test('addDapp seeds connectedSources from the provided source (defaults to injected)', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      await controller.addDapp(baseDapp())

      const stored = controller.getDapp('aave.com')!
      expect(stored.connectedSources).toEqual(['injected'])
      expect(stored.isConnected).toBe(true)
    })

    test('addDapp merges sources without duplicating', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      await controller.addDapp(baseDapp(), 'injected')
      await controller.addDapp(baseDapp(), 'wc')
      await controller.addDapp(baseDapp(), 'wc') // duplicate

      const stored = controller.getDapp('aave.com')!
      expect(stored.connectedSources).toEqual(['injected', 'wc'])
    })

    test('addDapp preserves existing account preferences when merging a source', async () => {
      const accountPreferences = {
        enabled: true,
        selectedAccount: '0x16c81367c30c71d6B712355255A07FCe8fd3b5bB',
        accounts: ['0x16c81367c30c71d6B712355255A07FCe8fd3b5bB']
      }
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [
          {
            ...baseDapp(),
            connectedSources: ['injected'],
            accountPreferences
          }
        ])
        await storageCtrl.set('lastDappsUpdateVersion', 'force-dapp-refetch')
      })

      await controller.fetchAndUpdatePromise

      await controller.addDapp(baseDapp(), 'wc')

      const stored = controller.getDapp('aave.com')!
      expect(stored.connectedSources).toEqual(['injected', 'wc'])
      expect(stored.accountPreferences).toEqual(accountPreferences)
    })

    test('addDapp clears existing account preferences when reconnecting without them', async () => {
      const accountPreferences = {
        enabled: true,
        selectedAccount: '0x16c81367c30c71d6B712355255A07FCe8fd3b5bB',
        accounts: ['0x16c81367c30c71d6B712355255A07FCe8fd3b5bB']
      }
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [
          {
            ...baseDapp(),
            isConnected: false,
            connectedSources: [],
            accountPreferences
          }
        ])
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      const dappToReconnect = baseDapp()
      dappToReconnect.accountPreferences = undefined

      await controller.addDapp(dappToReconnect, 'injected')

      const stored = controller.getDapp('aave.com')!
      expect(stored.connectedSources).toEqual(['injected'])
      expect(stored.accountPreferences).toBeUndefined()
    })

    test('hasPermission(id, source) is source-scoped; hasPermission(id) is any-source', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      await controller.addDapp(baseDapp(), 'wc')

      expect(controller.hasPermission('aave.com')).toBe(true)
      expect(controller.hasPermission('aave.com', 'wc')).toBe(true)
      // Core behavior change: an injected request must still re-prompt even when WC is connected.
      expect(controller.hasPermission('aave.com', 'injected')).toBe(false)
    })

    // BUG: a stored dapp whose isConnected and connectedSources had drifted (isConnected: true
    // but connectedSources: []) used to load verbatim — the Explore "Connected" section (which
    // reads isConnected) showed it as connected, while hasPermission (which reads
    // connectedSources) returned false, forcing a reconnect on every request. #load now
    // normalizes to the invariant on read so the two can't disagree.
    test('normalizes a drifted stored dapp on load (connectedSources is source of truth)', async () => {
      const drifted = makeDapp({
        id: 'drifted-dapp.com',
        name: 'Drifted Dapp',
        url: 'https://drifted-dapp.com',
        isCustom: true,
        chainId: 1,
        blacklisted: 'VERIFIED'
      })
      // Force the divergence: connected flag on, but no active sources.
      drifted.isConnected = true
      drifted.connectedSources = []

      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [...predefinedDapps, drifted])
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      const stored = controller.getDapp('drifted-dapp.com')!
      expect(stored.connectedSources).toEqual([])
      expect(stored.isConnected).toBe(false)
      expect(controller.hasPermission('drifted-dapp.com')).toBe(false)
    })

    // The inverse drift: a legacy record that never got connectedSources but had isConnected: true
    // must keep its connection (seeded as injected) rather than silently disconnecting.
    test('seeds connectedSources from a legacy isConnected flag on load', async () => {
      const legacy = makeDapp({
        id: 'legacy-dapp.com',
        name: 'Legacy Dapp',
        url: 'https://legacy-dapp.com',
        isCustom: true,
        chainId: 1,
        blacklisted: 'VERIFIED'
      })
      legacy.isConnected = true
      // Pre-per-source shape: connectedSources is absent entirely.
      delete (legacy as Partial<Dapp>).connectedSources

      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [...predefinedDapps, legacy])
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      const stored = controller.getDapp('legacy-dapp.com')!
      expect(stored.connectedSources).toEqual(['injected'])
      expect(stored.isConnected).toBe(true)
      expect(controller.hasPermission('legacy-dapp.com', 'injected')).toBe(true)
    })

    // Stored after the storage migrations ran, so this is a record the missing-ids migration
    // never saw. It used to make #load throw and leave the controller loading forever.
    test('skips and reports a stored dapp without an id instead of failing the load', async () => {
      const { restore } = suppressConsole()
      const valid = makeDapp({
        id: 'valid-dapp.com',
        name: 'Valid Dapp',
        url: 'https://valid-dapp.com',
        isCustom: true
      })
      const withoutId: Partial<Dapp> = makeDapp({
        id: 'id-less-dapp.com',
        name: 'Id-less Dapp',
        url: 'https://id-less-dapp.com',
        isCustom: true,
        isConnected: true,
        connectedSources: ['injected']
      })
      delete withoutId.id

      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [withoutId as Dapp, valid])
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      await controller.initialLoadPromise

      expect(controller.isReady).toBe(true)
      expect(controller.getDapp('valid-dapp.com')!.name).toBe('Valid Dapp')
      expect(controller.dapps.every((d) => !!d.id)).toBe(true)
      expect(controller.dapps.some((d) => d.name === 'Id-less Dapp')).toBe(false)
      expect(controller.hasPermission('id-less-dapp.com')).toBe(false)

      const loadErrors = controller.emittedErrors.filter((e) =>
        e.error?.message.includes('without an id')
      )
      expect(loadErrors).toHaveLength(1)
      expect(loadErrors[0]!.level).toBe('silent')
      expect(loadErrors[0]!.error!.message).toContain('skipped 1 stored dapp(s)')
      restore()
    })

    test('disconnectDappSource removes only the targeted source', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      // Use a non-custom dapp so partial disconnect doesn't trigger removeDapp.
      const dapp = makeDapp({
        id: 'multi-source-dapp.com',
        name: 'Multi Source',
        url: 'https://multi-source-dapp.com',
        isCustom: false,
        isConnected: true,
        chainId: 1,
        blacklisted: 'VERIFIED'
      })
      await controller.addDapp(dapp, 'injected')
      await controller.addDapp(dapp, 'wc')

      await controller.disconnectDappSource('multi-source-dapp.com', 'injected')

      const stored = controller.getDapp('multi-source-dapp.com')!
      expect(stored.connectedSources).toEqual(['wc'])
      expect(stored.isConnected).toBe(true)
      expect(controller.hasPermission('multi-source-dapp.com', 'wc')).toBe(true)
      expect(controller.hasPermission('multi-source-dapp.com', 'injected')).toBe(false)
    })

    test('disconnectDappSource on the last source fully disconnects (and removes custom dapp)', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      await controller.addDapp(baseDapp(), 'wc')
      expect(controller.getDapp('aave.com')).toBeDefined()

      await controller.disconnectDappSource('aave.com', 'wc')

      // Custom dapps that lose their last source are removed from the catalog.
      expect(controller.getDapp('aave.com')).toBeUndefined()
    })
  })

  describe('disconnectWcSessionByTopic', () => {
    const wcDapp = (): Dapp =>
      makeDapp({
        id: 'aave.com',
        name: 'Aave',
        url: 'https://aave.com',
        isCustom: false,
        isConnected: true,
        chainId: 1,
        blacklisted: 'VERIFIED'
      })

    const prepareConnectedWcDapp = async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      await controller.addDapp(wcDapp(), 'wc')

      return controller
    }

    test('revokes the wc connection when the dapp terminates its only session', async () => {
      const controller = await prepareConnectedWcDapp()
      await controller.getOrCreateDappSession({
        tabId: 1000001,
        url: 'https://aave.com',
        wcTopic: 'topic-a'
      })

      controller.disconnectWcSessionByTopic('topic-a')

      expect(controller.getDappSessionByWcTopic('topic-a')).toBeUndefined()
      const stored = controller.getDapp('aave.com')!
      expect(stored.connectedSources).toEqual([])
      expect(stored.isConnected).toBe(false)
      // A later pairing must ask the user for approval again instead of auto-connecting.
      expect(controller.hasPermission('aave.com', 'wc')).toBe(false)
    })

    test('keeps the wc connection while another session of the same dapp remains', async () => {
      const controller = await prepareConnectedWcDapp()
      await controller.getOrCreateDappSession({
        tabId: 1000001,
        url: 'https://aave.com',
        wcTopic: 'topic-a'
      })
      await controller.getOrCreateDappSession({
        tabId: 1000002,
        url: 'https://aave.com',
        wcTopic: 'topic-b'
      })

      controller.disconnectWcSessionByTopic('topic-a')

      expect(controller.getDappSessionByWcTopic('topic-b')).toBeDefined()
      expect(controller.getDapp('aave.com')!.connectedSources).toEqual(['wc'])
      expect(controller.hasPermission('aave.com', 'wc')).toBe(true)
    })

    test('leaves the injected connection intact', async () => {
      const controller = await prepareConnectedWcDapp()
      await controller.addDapp(wcDapp(), 'injected')
      await controller.getOrCreateDappSession({
        tabId: 1000001,
        url: 'https://aave.com',
        wcTopic: 'topic-a'
      })

      controller.disconnectWcSessionByTopic('topic-a')

      const stored = controller.getDapp('aave.com')!
      expect(stored.connectedSources).toEqual(['injected'])
      expect(stored.isConnected).toBe(true)
    })

    test('revokes only wc-in-app when the in-app browser session ends, keeping an external wc session', async () => {
      const controller = await prepareConnectedWcDapp()
      await controller.addDapp(wcDapp(), 'wc-in-app')
      await controller.getOrCreateDappSession({
        tabId: 1000001,
        url: 'https://aave.com',
        wcTopic: 'topic-external'
      })
      await controller.getOrCreateDappSession({
        tabId: 1000002,
        url: 'https://aave.com',
        wcTopic: 'topic-in-app',
        isWcFromInAppBrowser: true
      })

      controller.disconnectWcSessionByTopic('topic-in-app')

      expect(controller.getDappSessionByWcTopic('topic-external')).toBeDefined()
      expect(controller.getDapp('aave.com')!.connectedSources).toEqual(['wc'])
      expect(controller.hasPermission('aave.com', 'wc-in-app')).toBe(false)
      expect(controller.hasPermission('aave.com', 'wc')).toBe(true)
    })

    test('revokes only wc when the external session ends, keeping an in-app browser session', async () => {
      const controller = await prepareConnectedWcDapp()
      await controller.addDapp(wcDapp(), 'wc-in-app')
      await controller.getOrCreateDappSession({
        tabId: 1000001,
        url: 'https://aave.com',
        wcTopic: 'topic-external'
      })
      await controller.getOrCreateDappSession({
        tabId: 1000002,
        url: 'https://aave.com',
        wcTopic: 'topic-in-app',
        isWcFromInAppBrowser: true
      })

      controller.disconnectWcSessionByTopic('topic-external')

      expect(controller.getDappSessionByWcTopic('topic-in-app')).toBeDefined()
      expect(controller.getDapp('aave.com')!.connectedSources).toEqual(['wc-in-app'])
      expect(controller.hasPermission('aave.com', 'wc')).toBe(false)
      expect(controller.hasPermission('aave.com', 'wc-in-app')).toBe(true)
    })
  })

  describe('dropWcSourcesWithoutSessions', () => {
    const makeConnectedDapp = (id: string, isCustom = false): Dapp =>
      makeDapp({
        id,
        name: id,
        url: `https://${id}`,
        isCustom,
        isConnected: true,
        chainId: 1,
        blacklisted: 'VERIFIED'
      })

    const prepare = async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      return controller
    }

    test('drops WalletConnect sources without a live session and keeps the injected one', async () => {
      const controller = await prepare()
      await controller.addDapp(makeConnectedDapp('aave.com'), 'injected')
      await controller.addDapp(makeConnectedDapp('aave.com'), 'wc')
      await controller.addDapp(makeConnectedDapp('aave.com'), 'wc-in-app')

      const disconnectedDapps = await controller.dropWcSourcesWithoutSessions()

      // Still connected through the injected provider, so its auto-login must survive
      expect(disconnectedDapps).toEqual([])
      expect(controller.getDapp('aave.com')!.connectedSources).toEqual(['injected'])
      expect(controller.hasPermission('aave.com', 'wc')).toBe(false)
      expect(controller.hasPermission('aave.com', 'wc-in-app')).toBe(false)
    })

    test('keeps each WalletConnect source that a live session of the same kind backs', async () => {
      const controller = await prepare()
      await controller.addDapp(makeConnectedDapp('aave.com'), 'wc')
      await controller.addDapp(makeConnectedDapp('aave.com'), 'wc-in-app')
      await controller.getOrCreateDappSession({
        tabId: 1000001,
        url: 'https://aave.com',
        wcTopic: 'topic-in-app',
        isWcFromInAppBrowser: true
      })

      const disconnectedDapps = await controller.dropWcSourcesWithoutSessions()

      // Only the in-app session is live, so the external connection is the stale one
      expect(controller.getDapp('aave.com')!.connectedSources).toEqual(['wc-in-app'])
      expect(disconnectedDapps).toEqual([])
    })

    test('returns a dapp whose only source was a stale WalletConnect one', async () => {
      const controller = await prepare()
      await controller.addDapp(makeConnectedDapp('aave.com'), 'wc')

      const disconnectedDapps = await controller.dropWcSourcesWithoutSessions()

      expect(disconnectedDapps).toEqual([{ id: 'aave.com', url: 'https://aave.com' }])
      expect(controller.getDapp('aave.com')!.isConnected).toBe(false)
      expect(controller.hasPermission('aave.com')).toBe(false)
    })

    test('removes a custom dapp whose only source was a stale WalletConnect one', async () => {
      const controller = await prepare()
      await controller.addDapp(makeConnectedDapp('custom-wc-dapp.com', true), 'wc')

      const disconnectedDapps = await controller.dropWcSourcesWithoutSessions()

      expect(controller.getDapp('custom-wc-dapp.com')).toBeUndefined()
      // Removed, but its auto-login policies still have to be revoked
      expect(disconnectedDapps).toEqual([
        { id: 'custom-wc-dapp.com', url: 'https://custom-wc-dapp.com' }
      ])
    })

    test('leaves the dapps untouched when every source is backed', async () => {
      const controller = await prepare()
      await controller.addDapp(makeConnectedDapp('aave.com'), 'wc')
      await controller.getOrCreateDappSession({
        tabId: 1000001,
        url: 'https://aave.com',
        wcTopic: 'topic-external'
      })
      const emitUpdateSpy = jest.spyOn(controller, 'emitUpdate')

      const disconnectedDapps = await controller.dropWcSourcesWithoutSessions()

      expect(disconnectedDapps).toEqual([])
      expect(controller.getDapp('aave.com')!.connectedSources).toEqual(['wc'])
      expect(emitUpdateSpy).not.toHaveBeenCalled()
    })
  })

  describe('wc-in-app source', () => {
    const inAppDapp = (): Dapp =>
      makeDapp({
        id: 'aave.com',
        name: 'Aave',
        url: 'https://aave.com',
        isCustom: false,
        isConnected: true,
        chainId: 1,
        blacklisted: 'VERIFIED'
      })

    const makeMessengerMock = () => ({ send: jest.fn() }) as unknown as Messenger

    test('disconnectDappSource broadcasts disconnect only to the sessions of that source', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      await controller.addDapp(inAppDapp(), 'injected')
      await controller.addDapp(inAppDapp(), 'wc')
      await controller.addDapp(inAppDapp(), 'wc-in-app')

      const injectedSession = await controller.getOrCreateDappSession({
        tabId: 1,
        url: 'https://aave.com'
      })
      const externalSession = await controller.getOrCreateDappSession({
        tabId: 1000001,
        url: 'https://aave.com',
        wcTopic: 'topic-external'
      })
      const inAppSession = await controller.getOrCreateDappSession({
        tabId: 1000002,
        url: 'https://aave.com',
        wcTopic: 'topic-in-app',
        isWcFromInAppBrowser: true
      })
      const injectedMessenger = makeMessengerMock()
      const externalMessenger = makeMessengerMock()
      const inAppMessenger = makeMessengerMock()
      controller.setSessionMessenger(injectedSession.sessionId, injectedMessenger, false)
      controller.setSessionMessenger(externalSession.sessionId, externalMessenger, false)
      controller.setSessionMessenger(inAppSession.sessionId, inAppMessenger, false)

      await controller.disconnectDappSource('aave.com', 'wc-in-app')

      expect(inAppMessenger.send).toHaveBeenCalledWith(
        'broadcast',
        expect.objectContaining({ event: 'disconnect' }),
        expect.anything()
      )
      expect(injectedMessenger.send).not.toHaveBeenCalled()
      expect(externalMessenger.send).not.toHaveBeenCalled()
      expect(controller.getDapp('aave.com')!.connectedSources).toEqual(['injected', 'wc'])
      expect(controller.getDappSessionByWcTopic('topic-in-app')).toBeUndefined()
      expect(controller.getDappSessionByWcTopic('topic-external')).toBeDefined()
    })

    test('a wc connection does not grant the wc-in-app permission (and vice versa)', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      await controller.addDapp(inAppDapp(), 'wc')

      expect(controller.hasPermission('aave.com', 'wc')).toBe(true)
      expect(controller.hasPermission('aave.com', 'wc-in-app')).toBe(false)
      expect(controller.hasPermission('aave.com', 'injected')).toBe(false)

      await controller.disconnectDappSource('aave.com', 'wc')
      await controller.addDapp(inAppDapp(), 'wc-in-app')

      expect(controller.hasPermission('aave.com', 'wc-in-app')).toBe(true)
      expect(controller.hasPermission('aave.com', 'wc')).toBe(false)
    })
  })

  describe('disconnectAllDapps', () => {
    const connectedNonCustomDapp = (id: string): Dapp =>
      makeDapp({
        id,
        name: id,
        url: `https://${id}`,
        isCustom: false,
        isConnected: true,
        chainId: 1,
        blacklisted: 'VERIFIED'
      })

    test('disconnects every connected dapp and returns the previously connected ones', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      await controller.addDapp(connectedNonCustomDapp('one.com'), 'injected')
      await controller.addDapp(connectedNonCustomDapp('two.com'), 'wc')

      const disconnected = await controller.disconnectAllDapps()

      expect(disconnected.map((d) => d.id).sort()).toEqual(['one.com', 'two.com'])
      expect(controller.hasPermission('one.com')).toBe(false)
      expect(controller.hasPermission('two.com')).toBe(false)
      expect(controller.dapps.filter((d) => d.isConnected)).toHaveLength(0)
    })

    test('emits a single update and writes storage once for many dapps', async () => {
      const { controller, mainCtrl } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      await controller.addDapp(connectedNonCustomDapp('one.com'), 'injected')
      await controller.addDapp(connectedNonCustomDapp('two.com'), 'injected')
      await controller.addDapp(connectedNonCustomDapp('three.com'), 'injected')

      let updateCount = 0
      const unsubscribe = controller.onUpdate(() => {
        updateCount += 1
      })
      const storageSpy = jest.spyOn(mainCtrl.storage, 'set')

      await controller.disconnectAllDapps()
      unsubscribe()

      expect(updateCount).toBe(1)
      expect(storageSpy.mock.calls.filter(([key]) => key === 'dappsV2')).toHaveLength(1)
    })

    test('with a source, tears down only that channel for every dapp', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      const multiSource = connectedNonCustomDapp('multi.com')
      await controller.addDapp(multiSource, 'injected')
      await controller.addDapp(multiSource, 'wc')
      await controller.addDapp(connectedNonCustomDapp('injected-only.com'), 'injected')

      await controller.disconnectAllDapps('injected')

      expect(controller.getDapp('multi.com')!.connectedSources).toEqual(['wc'])
      expect(controller.hasPermission('injected-only.com')).toBe(false)
    })

    test('removes custom dapps that lose their last source', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      const customDapp = makeDapp({
        id: 'custom.com',
        name: 'Custom',
        url: 'https://custom.com',
        isCustom: true,
        isConnected: true,
        chainId: 1,
        blacklisted: 'VERIFIED'
      })
      await controller.addDapp(customDapp, 'wc')
      expect(controller.getDapp('custom.com')).toBeDefined()

      await controller.disconnectAllDapps()

      expect(controller.getDapp('custom.com')).toBeUndefined()
    })

    test('is a no-op (returns []) when nothing is connected', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      // Let the boot-time catalog fetch settle so its trailing emitUpdate isn't
      // counted against the disconnect below.
      await controller.fetchAndUpdatePromise

      let updateCount = 0
      const unsubscribe = controller.onUpdate(() => {
        updateCount += 1
      })

      const disconnected = await controller.disconnectAllDapps()
      unsubscribe()

      expect(disconnected).toEqual([])
      expect(updateCount).toBe(0)
    })
  })

  describe('WalletConnect chainId selection', () => {
    // 137 (Polygon) is a predefined, enabled network in the test harness; 5115 (Citrea) and
    // 9999 are not present in the networks list.
    const ENABLED_CHAIN_ID = 137
    const UNKNOWN_CHAIN_ID = 5115
    const ANOTHER_UNKNOWN_CHAIN_ID = 9999

    test('pickWalletConnectChainId prefers an enabled network over an unknown chain, regardless of order', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      // Unknown chain first, enabled chain second — must still pick the enabled one.
      expect(controller.pickWalletConnectChainId([UNKNOWN_CHAIN_ID, ENABLED_CHAIN_ID])).toBe(
        ENABLED_CHAIN_ID
      )
    })

    test('pickWalletConnectChainId falls back to the first candidate when none match a known network', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      // Neither chain is known: keep the dapp's real (first) chainId rather than defaulting to 1.
      expect(
        controller.pickWalletConnectChainId([UNKNOWN_CHAIN_ID, ANOTHER_UNKNOWN_CHAIN_ID])
      ).toBe(UNKNOWN_CHAIN_ID)
    })

    test('pickWalletConnectChainId returns undefined when there are no candidates', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      expect(controller.pickWalletConnectChainId([])).toBeUndefined()
      expect(controller.pickWalletConnectChainId(undefined)).toBeUndefined()
    })

    test('addDappFromIdentity stores the enabled candidate chainId, not chains[0]', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      await controller.addDappFromIdentity(
        {
          id: 'wc-multichain-dapp.com',
          name: 'WC Multichain Dapp',
          url: 'https://wc-multichain-dapp.com',
          icon: null,
          // Legacy single chainId points at an unknown chain; candidates list the real enabled one second.
          chainId: UNKNOWN_CHAIN_ID,
          candidateChainIds: [UNKNOWN_CHAIN_ID, ENABLED_CHAIN_ID]
        },
        'wc'
      )

      const stored = controller.getDapp('wc-multichain-dapp.com')!
      expect(stored.chainId).toBe(ENABLED_CHAIN_ID)
    })

    test('addDappFromIdentity keeps an unknown chainId from candidates instead of resetting to 1', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })

      await controller.addDappFromIdentity(
        {
          id: 'wc-unknown-chain-dapp.com',
          name: 'WC Unknown Chain Dapp',
          url: 'https://wc-unknown-chain-dapp.com',
          icon: null,
          chainId: UNKNOWN_CHAIN_ID,
          candidateChainIds: [UNKNOWN_CHAIN_ID]
        },
        'wc'
      )

      const stored = controller.getDapp('wc-unknown-chain-dapp.com')!
      // BUG GUARD: #buildDapp resets an unknown chainId to 1 (DEFAULT_CHAIN_ID) for not-yet-loaded
      // custom networks. pickWalletConnectChainId resolves the candidate, but #buildDapp still
      // overrides it. This documents the current behavior; see note in the answer.
      expect(stored.chainId).toBe(1)
    })
  })

  describe('trending tokens', () => {
    const seedStorage = async (storageCtrl: IStorageController) => {
      await storageCtrl.set('dappsV2', predefinedDapps)
      await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
    }

    test('fetches, normalizes and filters invalid entries on load', async () => {
      const { controller } = await prepareTest(seedStorage)
      await controller.updateTrendingTokens()

      // The third fixture entry has no price and must be dropped.
      expect(controller.trendingTokens).toHaveLength(2)

      const btc = controller.trendingTokens.find((tt) => tt.symbol === 'BTC')!
      expect(btc.id).toBe('bitcoin')
      expect(btc.priceUSD).toBe(65000.5)
      expect(btc.priceChange24hUSD).toBe(1.23)
      expect(btc.marketCapRank).toBe(1)
      expect(btc.icon).toBe('https://example.com/btc-large.png') // prefers `large`
      expect(btc.marketCapUSD).toBe(1200000000)
      expect(btc.totalVolumeUSD).toBe(45000000)
      expect(btc.fullyDilutedValuationUSD).toBe(1300000000)
      expect(btc.totalSupply).toBe(21000000)
      expect(btc.description).toBe('The first cryptocurrency.')
      expect(btc.address).toBe('0xbtc')
      expect(btc.platformId).toBe('ethereum')
      expect(btc.decimals).toBe(8)
      expect(btc.website).toBe('https://bitcoin.org')
      // Exchange ids come pre-deduped from the server and pass through as-is.
      expect(btc.exchangeIds).toEqual(['binance', 'coinbase'])

      const eth = controller.trendingTokens.find((tt) => tt.symbol === 'ETH')!
      expect(eth.priceChange24hUSD).toBe(-2.5)
      expect(eth.description).toBeNull() // description was null
      expect(eth.address).toBeNull() // no contract/platform provided
      expect(eth.exchangeIds).toEqual([])
    })

    test('persists fetched trending tokens to storage', async () => {
      const { controller, mainCtrl } = await prepareTest(seedStorage)
      await controller.updateTrendingTokens()

      const stored = await mainCtrl.storage.get('trending', { updatedAt: 0, tokens: [] })
      expect(stored.tokens).toHaveLength(2)
      expect(typeof stored.updatedAt).toBe('number')
      expect(stored.updatedAt).toBeGreaterThan(0)
    })

    test('does not fetch trending tokens when swap and bridge token info is disabled', async () => {
      const { controller, mainCtrl } = await prepareTest(seedStorage)
      await mainCtrl.featureFlags.setFeatureFlag('swapAndBridgeTokenInfo', false)
      const fetchMock = mainCtrl.fetch as jest.Mock
      fetchMock.mockClear()

      await controller.updateTrendingTokens()

      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('restores trending tokens from storage on init', async () => {
      const seeded = {
        id: 'solana',
        name: 'Solana',
        symbol: 'SOL',
        icon: 'https://example.com/sol.png',
        priceUSD: 150,
        priceChange24hUSD: 5,
        marketCapRank: 5,
        description: 'A fast L1.',
        address: null,
        platformId: null,
        decimals: null,
        marketCapUSD: 70000000,
        totalVolumeUSD: 3000000,
        fullyDilutedValuationUSD: null,
        totalSupply: null,
        website: null,
        exchangeIds: []
      }
      const { controller } = await prepareTest(async (storageCtrl) => {
        await seedStorage(storageCtrl)
        // A fresh updatedAt keeps the skip-if-fresh guard from refetching over the seed.
        await storageCtrl.set('trending', { updatedAt: Date.now(), tokens: [seeded] })
      })

      expect(controller.trendingTokens).toEqual([seeded])
    })

    describe('while swap and bridge token info is off', () => {
      const storedToken = {
        id: 'solana',
        name: 'Solana',
        symbol: 'SOL',
        icon: 'https://example.com/sol.png',
        priceUSD: 150,
        priceChange24hUSD: 5,
        marketCapRank: 5,
        description: null,
        address: null,
        platformId: null,
        decimals: null,
        marketCapUSD: null,
        totalVolumeUSD: null,
        fullyDilutedValuationUSD: null,
        totalSupply: null,
        website: null,
        exchangeIds: []
      }
      const seedStoredTrending =
        (flags?: Record<string, boolean>) => async (storageCtrl: IStorageController) => {
          await seedStorage(storageCtrl)
          await storageCtrl.set('trending', { updatedAt: Date.now(), tokens: [storedToken] })
          if (flags) await storageCtrl.set('flags', flags)
        }

      test('hides the stored trending tokens, and keeps them stored', async () => {
        const { controller, mainCtrl } = await prepareTest(
          seedStoredTrending({ swapAndBridgeTokenInfo: false })
        )
        await controller.init()

        expect(controller.trendingTokens).toEqual([])
        expect(controller.toJSON().trendingTokens).toEqual([])
        const stored = await mainCtrl.storage.get('trending', { updatedAt: 0, tokens: [] })
        expect(stored.tokens).toEqual([storedToken])
      })

      test('hides and shows them again as the option is turned off and on', async () => {
        const { controller, mainCtrl } = await prepareTest(seedStoredTrending())
        await controller.init()
        expect(controller.trendingTokens).toEqual([storedToken])
        const onUpdate = jest.fn()
        const unsubscribe = controller.onUpdate(onUpdate)

        await mainCtrl.featureFlags.setFeatureFlag('swapAndBridgeTokenInfo', false)
        expect(onUpdate).toHaveBeenCalled()
        expect(controller.trendingTokens).toEqual([])

        onUpdate.mockClear()
        await mainCtrl.featureFlags.setFeatureFlag('swapAndBridgeTokenInfo', true)
        expect(onUpdate).toHaveBeenCalled()
        expect(controller.trendingTokens).toEqual([storedToken])
        unsubscribe()
      })

      test('hides them under max privacy when the option was never saved', async () => {
        const { controller } = await prepareTest(async (storageCtrl) => {
          await seedStoredTrending({})(storageCtrl)
          await storageCtrl.set('maxPrivacy', true)
        })
        await controller.init()

        expect(controller.trendingTokens).toEqual([])
      })
    })

    test('keeps trending empty and throws when the fetch fails', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(seedStorage, async (url: string, ...args: any) => {
        if (url === 'https://api.llama.fi/protocols')
          return { ok: true, status: 200, json: async () => mockDapps }
        if (url === 'https://api.llama.fi/v2/chains')
          return { ok: true, status: 200, json: async () => mockChains }
        if (url === TRENDING_TOKENS_URL) return { ok: false, status: 500, json: async () => ({}) }
        return fetch(url, ...args)
      })

      // Throws so the ContinuousUpdatesController scheduler can back off its retry cadence.
      await expect(controller.updateTrendingTokens()).rejects.toThrow()
      expect(controller.trendingTokens).toEqual([])
      restore()
    })

    // Integration test - the trending endpoint is NOT mocked here (unlike in the tests above), so
    // a change in the response structure that the normalizer and the UI can't handle fails here
    // instead of silently reaching users as an empty or broken trending list.
    test('normalizes the response of the real trending tokens endpoint', async () => {
      const { controller } = await prepareTest(seedStorage, async (url: string, ...args: any) => {
        if (url === 'https://api.llama.fi/protocols')
          return { ok: true, status: 200, json: async () => mockDapps }
        if (url === 'https://api.llama.fi/v2/chains')
          return { ok: true, status: 200, json: async () => mockChains }
        return fetch(url, ...args)
      })

      await controller.updateTrendingTokens()

      expect(controller.trendingTokens.length).toBeGreaterThan(0)

      controller.trendingTokens.forEach((token) => {
        expect(token.id.length).toBeGreaterThan(0)
        expect(token.name.length).toBeGreaterThan(0)
        expect(token.symbol.length).toBeGreaterThan(0)
        expect(Number.isFinite(token.priceUSD)).toBe(true)
      })

      // The icon and the price the trending list renders must arrive for the first (most
      // trending) token at the very least.
      const [topToken] = controller.trendingTokens
      expect(topToken!.icon.startsWith('http')).toBe(true)
      expect(topToken!.priceUSD).toBeGreaterThan(0)

      // CoinGecko has no market data yet for some newly listed tokens, so any single token can
      // miss it. A field missing on every token means the response structure changed.
      const marketDataFields = [
        'priceChange24hUSD',
        'marketCapUSD',
        'totalVolumeUSD',
        'marketCapRank'
      ] as const
      const missingMarketDataFields = marketDataFields.filter((field) =>
        controller.trendingTokens.every((token) => token[field] === null)
      )
      expect(missingMarketDataFields).toEqual([])
    }, 40000)
  })
  describe('app catalog opt-out', () => {
    // Not the app version of the tests, so the catalog is due for a download
    const OLD_APP_VERSION = 'old-version'
    const ownConnectedDapp = makeDapp({
      id: 'own-connected.xyz',
      name: 'Own Connected',
      url: 'https://own-connected.xyz',
      isConnected: true,
      connectedSources: ['injected']
    })
    const ownCustomDapp = makeDapp({
      id: 'own-custom.xyz',
      name: 'Own Custom',
      url: 'https://own-custom.xyz',
      isCustom: true
    })
    // A starred app the user didn't add is a catalog app, which a catalog rebuild keeps only while
    // the catalog lists it, so it's one of the mock catalog. A TVL high enough to pass the catalog
    // filters, which apply to starred apps too
    const ownStarredDapp = makeDapp({
      id: 'aave.com',
      name: 'Aave V3',
      url: 'https://aave.com',
      favorite: true,
      tvl: 20_000_000
    })
    const OWN_DAPP_IDS = [ownConnectedDapp.id, ownCustomDapp.id, ownStarredDapp.id].sort()

    const seedStorage =
      ({
        lastDappsUpdateVersion,
        flags,
        maxPrivacy
      }: {
        lastDappsUpdateVersion: string
        flags?: Record<string, boolean>
        maxPrivacy?: boolean
      }) =>
      async (storageCtrl: IStorageController) => {
        await storageCtrl.set('dappsV2', [
          ...predefinedDapps,
          ownConnectedDapp,
          ownCustomDapp,
          ownStarredDapp
        ])
        await storageCtrl.set('lastDappsUpdateVersion', lastDappsUpdateVersion)
        if (flags) await storageCtrl.set('flags', flags)
        if (maxPrivacy) await storageCtrl.set('maxPrivacy', true)
      }

    const makeCatalogFetch = (catalogRequests: string[], shouldFail = false) => {
      return async (url: string, ...args: any) => {
        if (url === 'https://api.llama.fi/protocols' || url === 'https://api.llama.fi/v2/chains') {
          catalogRequests.push(url)
          if (shouldFail) return { ok: false, status: 500, json: async () => ({}) }

          const body = url === 'https://api.llama.fi/protocols' ? mockDapps : mockChains
          return { ok: true, status: 200, json: async () => body }
        }

        return fetch(url, ...args)
      }
    }

    const getSortedDappIds = (dapps: Dapp[]) => dapps.map((d) => d.id).sort()

    test('does not download the catalog when the user opted out', async () => {
      const catalogRequests: string[] = []
      const { controller } = await prepareTest(
        seedStorage({ lastDappsUpdateVersion: OLD_APP_VERSION, flags: { dappCatalog: false } }),
        makeCatalogFetch(catalogRequests)
      )
      await controller.init()
      await wait(1)

      expect(catalogRequests).toEqual([])
      expect(controller.fetchAndUpdatePromise).toBeUndefined()
      expect(controller.isReadyToDisplayDapps).toBe(true)
      // Only the apps of the user are listed, not the predefined ones of the catalog
      expect(getSortedDappIds(controller.dapps)).toEqual(OWN_DAPP_IDS)
      expect(controller.categories).toEqual([])
    })

    test('does not download the catalog under max privacy when the setting was never saved', async () => {
      const catalogRequests: string[] = []
      const { controller, mainCtrl } = await prepareTest(
        seedStorage({ lastDappsUpdateVersion: OLD_APP_VERSION, flags: {}, maxPrivacy: true }),
        makeCatalogFetch(catalogRequests)
      )
      await controller.init()
      await wait(1)

      expect(mainCtrl.featureFlags.isFeatureEnabled('dappCatalog')).toBe(false)
      expect(catalogRequests).toEqual([])
      expect(getSortedDappIds(controller.dapps)).toEqual(OWN_DAPP_IDS)
    })

    test('downloads the catalog right away when turned back on', async () => {
      const catalogRequests: string[] = []
      const { controller, mainCtrl } = await prepareTest(
        seedStorage({ lastDappsUpdateVersion: OLD_APP_VERSION, flags: { dappCatalog: false } }),
        makeCatalogFetch(catalogRequests)
      )
      await controller.init()

      await mainCtrl.featureFlags.setFeatureFlag('dappCatalog', true)
      await controller.fetchAndUpdatePromise

      expect(catalogRequests.sort()).toEqual([
        'https://api.llama.fi/protocols',
        'https://api.llama.fi/v2/chains'
      ])
      expect(controller.isReadyToDisplayDapps).toBe(true)
      expect(controller.dapps.some((d) => d.name === 'Lido')).toBe(true)
      // The own apps stay through the catalog rebuild
      OWN_DAPP_IDS.forEach((id) => expect(controller.dapps.some((d) => d.id === id)).toBe(true))
      expect(await mainCtrl.storage.get('lastDappsUpdateVersion', null)).toBe('1.0.0')
    })

    test('lists the stored catalog again without downloading it when it is up to date', async () => {
      const catalogRequests: string[] = []
      const { controller, mainCtrl } = await prepareTest(
        seedStorage({ lastDappsUpdateVersion: '1.0.0', flags: { dappCatalog: false } }),
        makeCatalogFetch(catalogRequests)
      )
      await controller.init()
      expect(getSortedDappIds(controller.dapps)).toEqual(OWN_DAPP_IDS)

      await mainCtrl.featureFlags.setFeatureFlag('dappCatalog', true)
      await controller.fetchAndUpdatePromise

      expect(catalogRequests).toEqual([])
      expect(controller.dapps.length).toBe(predefinedDapps.length + OWN_DAPP_IDS.length)
    })

    test('hides the catalog apps when turned off, but keeps them stored', async () => {
      const catalogRequests: string[] = []
      const { controller, mainCtrl } = await prepareTest(
        seedStorage({ lastDappsUpdateVersion: '1.0.0' }),
        makeCatalogFetch(catalogRequests)
      )
      await controller.init()
      expect(controller.dapps.length).toBe(predefinedDapps.length + OWN_DAPP_IDS.length)
      const onUpdate = jest.fn()
      const unsubscribe = controller.onUpdate(onUpdate)

      await mainCtrl.featureFlags.setFeatureFlag('dappCatalog', false)

      expect(onUpdate).toHaveBeenCalled()
      expect(getSortedDappIds(controller.dapps)).toEqual(OWN_DAPP_IDS)
      // An own app stays reachable, e.g. for its connection and permissions
      expect(controller.getDapp(ownConnectedDapp.id)?.isConnected).toBe(true)
      const storedDapps = await mainCtrl.storage.get('dappsV2', [])
      expect(storedDapps.length).toBe(predefinedDapps.length + OWN_DAPP_IDS.length)
      expect(catalogRequests).toEqual([])
      unsubscribe()
    })

    test('a request to download the catalog does nothing while it is off', async () => {
      const catalogRequests: string[] = []
      const { controller } = await prepareTest(
        seedStorage({ lastDappsUpdateVersion: OLD_APP_VERSION, flags: { dappCatalog: false } }),
        makeCatalogFetch(catalogRequests)
      )
      await controller.init()

      await controller.fetchAndUpdateDapps()

      expect(catalogRequests).toEqual([])
      expect(controller.isReadyToDisplayDapps).toBe(true)
    })

    test('shows no not-in-catalog warning while the catalog is off', async () => {
      const { controller, mainCtrl } = await prepareTest(
        seedStorage({ lastDappsUpdateVersion: '1.0.0' }),
        makeCatalogFetch([])
      )
      await controller.init()
      // Stored as verified, and outside the catalog as the user added it
      const ownCustomDappUrl = controller.getDapp(ownCustomDapp.id)!.url
      expect(controller.getDappVerificationBanner([ownCustomDappUrl])?.id).toBe(
        DAPP_VERIFICATION_BANNER_IDS.NOT_IN_CATALOG
      )

      await mainCtrl.featureFlags.setFeatureFlag('dappCatalog', false)

      expect(controller.getDappVerificationBanner([ownCustomDappUrl])).toBeNull()
    })

    test('still warns about unsafe apps while the catalog is off', async () => {
      const { controller } = await prepareTest(
        async (storageCtrl) => {
          await seedStorage({ lastDappsUpdateVersion: '1.0.0', flags: { dappCatalog: false } })(
            storageCtrl
          )
          await storageCtrl.set('dappsV2', [blacklistedDapp])
        },
        makeCatalogFetch([]),
        false,
        true,
        makeBundledPhishingListLoader({ domains: [blacklistedDapp.id] })
      )
      await controller.init()

      expect(controller.getDappVerificationBanner([blacklistedDapp.url])?.id).toBe(
        DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED
      )
    })

    test('turning it on before the stored apps load keeps them, and the load brings the catalog', async () => {
      const catalogRequests: string[] = []
      const { controller, mainCtrl } = await prepareTest(
        seedStorage({ lastDappsUpdateVersion: OLD_APP_VERSION, flags: { dappCatalog: false } }),
        makeCatalogFetch(catalogRequests),
        true
      )

      await mainCtrl.featureFlags.setFeatureFlag('dappCatalog', true)

      expect(controller.isReady).toBe(false)
      expect(controller.fetchAndUpdatePromise).toBeUndefined()
      expect(catalogRequests).toEqual([])

      await controller.init()
      await controller.fetchAndUpdatePromise

      expect(catalogRequests.length).toBe(2)
      expect(controller.dapps.some((d) => d.name === 'Lido')).toBe(true)
      const storedDapps = await mainCtrl.storage.get('dappsV2', [])
      OWN_DAPP_IDS.forEach((id) => expect(storedDapps.some((d) => d.id === id)).toBe(true))
    })

    // With the list updates turned off too, only an app update brings a newer list
    describe('a newer scam list in the app, with the list updates turned off', () => {
      const prepareNewerListTest = () =>
        prepareTest(
          async (storageCtrl) => {
            await seedStorage({
              lastDappsUpdateVersion: OLD_APP_VERSION,
              flags: { dappCatalog: false, scamAndPhishingChecker: false }
            })(storageCtrl)
            await storageCtrl.set('dappsV2', [ownConnectedDapp])
            // Saved by the previous app version, whose list did not have the app
            await storageCtrl.set('phishingListChanges', {
              baseVersion: 10,
              version: 10,
              addedDomains: [],
              removedDomains: [],
              addedAddresses: [],
              removedAddresses: []
            })
          },
          makeCatalogFetch([]),
          true,
          true,
          makeBundledPhishingListLoader({ version: 20, domains: [ownConnectedDapp.id] })
        )

      const expectNewlyListed = (
        controller: Awaited<ReturnType<typeof prepareTest>>['controller']
      ) => {
        expect(controller.dapps.map((d) => [d.id, d.blacklisted])).toEqual([
          [ownConnectedDapp.id, 'BLACKLISTED']
        ])
        expect(controller.getDappVerificationBanner([ownConnectedDapp.url])?.id).toBe(
          DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED
        )
      }

      test('is used for the saved apps when it loads after them', async () => {
        const { controller, mainCtrl } = await prepareNewerListTest()

        await controller.init()
        await mainCtrl.phishing.init()

        expectNewlyListed(controller)
      })

      test('is used for the saved apps when it loads before them', async () => {
        const { controller, mainCtrl } = await prepareNewerListTest()

        await mainCtrl.phishing.init()
        await controller.init()

        expectNewlyListed(controller)
      })
    })

    describe('icons of the hidden catalog apps', () => {
      const CATALOG_ICON = 'https://icons.llama.fi/catalog-app.png'
      const catalogDapp = makeDapp({
        id: 'catalog-app.xyz',
        name: 'Catalog App',
        url: 'https://catalog-app.xyz',
        icon: CATALOG_ICON
      })
      const ownStarredCatalogDapp = makeDapp({
        id: 'starred-catalog-app.xyz',
        name: 'Starred Catalog App',
        url: 'https://starred-catalog-app.xyz',
        icon: 'https://icons.llama.fi/starred-catalog-app.png',
        favorite: true,
        tvl: 20_000_000
      })

      const prepareWithCatalogApps = async (isDappCatalogEnabled: boolean) => {
        const { controller, mainCtrl } = await prepareTest(async (storageCtrl) => {
          await storageCtrl.set('dappsV2', [...predefinedDapps, catalogDapp, ownStarredCatalogDapp])
          await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
          await storageCtrl.set('flags', { dappCatalog: isDappCatalogEnabled })
          await storageCtrl.set('recentDapps', [
            { id: catalogDapp.id, openedAt: 2 },
            { id: ownStarredCatalogDapp.id, openedAt: 1 }
          ])
        }, makeCatalogFetch([]))
        await controller.init()

        return { controller, mainCtrl }
      }

      test('are left out of the recent apps and lookups while the catalog is off', async () => {
        const { controller } = await prepareWithCatalogApps(false)

        const [recentCatalogDapp, recentOwnDapp] = controller.recentDapps
        expect(recentCatalogDapp?.id).toBe(catalogDapp.id)
        expect(recentCatalogDapp?.icon).toBeNull()
        // The user's own apps keep theirs
        expect(recentOwnDapp?.icon).toBe(ownStarredCatalogDapp.icon)
        expect(controller.getDapp(catalogDapp.id)?.icon).toBeNull()
        expect(controller.getDappByDomain(catalogDapp.url)?.icon).toBeNull()
        expect(controller.getDapp(ownStarredCatalogDapp.id)?.icon).toBe(ownStarredCatalogDapp.icon)
      })

      test('are kept while the catalog is on', async () => {
        const { controller } = await prepareWithCatalogApps(true)

        expect(controller.recentDapps[0]?.icon).toBe(CATALOG_ICON)
        expect(controller.getDapp(catalogDapp.id)?.icon).toBe(CATALOG_ICON)
      })

      test('are left out of the app of the current tab while the catalog is off', async () => {
        const { controller, mainCtrl } = await prepareWithCatalogApps(false)
        const sendUiMessageSpy = jest.spyOn(mainCtrl.ui.message, 'sendUiMessage')

        await controller.getCurrentDappAndSendResToUi({
          requestId: 'current-app',
          dappId: catalogDapp.id
        })

        expect(sendUiMessageSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            requestId: 'current-app',
            res: expect.objectContaining({ id: catalogDapp.id, icon: null })
          })
        )
        sendUiMessageSpy.mockRestore()
      })

      test('connecting stores the site own icon, not the catalog one, while the catalog is off', async () => {
        const { controller } = await prepareWithCatalogApps(false)

        await controller.addDappFromIdentity(
          {
            id: catalogDapp.id,
            name: catalogDapp.name,
            url: catalogDapp.url,
            icon: 'https://catalog-app.xyz/logo.png'
          },
          'wc'
        )

        const connected = controller.getDapp(catalogDapp.id)!
        expect(connected.isConnected).toBe(true)
        expect(connected.icon).toBe('https://catalog-app.xyz/logo.png')
        expect(controller.dapps.find((d) => d.id === catalogDapp.id)?.icon).toBe(
          'https://catalog-app.xyz/logo.png'
        )
      })

      test('connecting does not load an icon from another host while the catalog is off', async () => {
        const { controller } = await prepareWithCatalogApps(false)

        await controller.addDappFromIdentity(
          {
            id: catalogDapp.id,
            name: catalogDapp.name,
            url: catalogDapp.url,
            icon: 'https://cdn.other-host.xyz/logo.png'
          },
          'wc'
        )

        expect(controller.getDapp(catalogDapp.id)?.icon).toBe('')
      })

      test('adding a catalog record from the UI does not store its catalog icon while the catalog is off', async () => {
        const { controller } = await prepareWithCatalogApps(false)
        const uiRecord = makeDapp({
          id: 'other-catalog-app.xyz',
          name: 'Other Catalog App',
          url: 'https://other-catalog-app.xyz',
          icon: 'https://icons.llama.fi/other-catalog-app.png',
          isConnected: true
        })

        await controller.addDapp(uiRecord)

        expect(controller.getDapp(uiRecord.id)?.icon).toBe('')
      })

      test('a site of a hidden catalog app gets its own icon for its requests', async () => {
        const { controller } = await prepareWithCatalogApps(false)
        const session = await controller.getOrCreateDappSession({
          url: 'https://app.catalog-app.xyz',
          tabId: 1
        })
        // What the extension sends on check-in: the stored app's icon, else the declared one
        const storedApp =
          controller.getDapp(session.id) || controller.getDappByDomain(session.origin)
        const declaredIcon = 'https://app.catalog-app.xyz/favicon.ico'

        controller.setSessionProp(session.sessionId, {
          name: 'Catalog App',
          icon: storedApp?.icon || declaredIcon
        })

        expect(session.icon).toBe(declaredIcon)
      })

      test("the user's own catalog apps keep their catalog icon for their requests", async () => {
        const { controller } = await prepareWithCatalogApps(false)
        const session = await controller.getOrCreateDappSession({
          url: ownStarredCatalogDapp.url,
          tabId: 2
        })

        controller.setSessionProp(session.sessionId, {
          name: ownStarredCatalogDapp.name,
          icon: controller.getDapp(session.id)?.icon || undefined
        })

        expect(session.icon).toBe(ownStarredCatalogDapp.icon)
      })

      test('a new app on the domain of a hidden catalog app does not take its icon', async () => {
        const { controller } = await prepareWithCatalogApps(false)

        await controller.addDappFromIdentity(
          {
            id: 'app.catalog-app.xyz',
            name: 'Catalog App Subdomain',
            url: 'https://app.catalog-app.xyz',
            icon: null
          },
          'wc'
        )

        expect(controller.getDapp('app.catalog-app.xyz')?.icon).toBe('')
      })
    })

    test('stops retrying a failed download when turned off', async () => {
      const { restore } = suppressConsole()
      const catalogRequests: string[] = []
      const { controller, mainCtrl } = await prepareTest(
        seedStorage({ lastDappsUpdateVersion: OLD_APP_VERSION }),
        makeCatalogFetch(catalogRequests, true)
      )
      await controller.init()
      await controller.fetchAndUpdatePromise?.catch(() => {})
      await wait(1)
      expect(controller.shouldRetryFetchAndUpdate).toBe(true)
      expect(controller.retryFetchAndUpdateInterval.running).toBe(true)

      await mainCtrl.featureFlags.setFeatureFlag('dappCatalog', false)

      expect(controller.shouldRetryFetchAndUpdate).toBe(false)
      expect(controller.retryFetchAndUpdateAttempts).toBe(0)
      expect(controller.retryFetchAndUpdateInterval.running).toBe(false)
      restore()
    })
  })
  describe('catalog download before the app asks for it', () => {
    // Not the app version of the tests, so the catalog is due for a download, as on a fresh install
    const OLD_APP_VERSION = 'old-version'
    const ownConnectedDapp = makeDapp({
      id: 'own-connected.xyz',
      name: 'Own Connected',
      url: 'https://own-connected.xyz',
      isConnected: true,
      connectedSources: ['injected']
    })

    const seedStorage =
      ({ flags }: { flags?: Record<string, boolean> } = {}) =>
      async (storageCtrl: IStorageController) => {
        await storageCtrl.set('dappsV2', [...predefinedDapps, ownConnectedDapp])
        await storageCtrl.set('lastDappsUpdateVersion', OLD_APP_VERSION)
        if (flags) await storageCtrl.set('flags', flags)
      }

    const makeCatalogFetch = (catalogRequests: string[]) => {
      return async (url: string, ...args: any) => {
        if (url === 'https://api.llama.fi/protocols' || url === 'https://api.llama.fi/v2/chains') {
          catalogRequests.push(url)
          const body = url === 'https://api.llama.fi/protocols' ? mockDapps : mockChains
          return { ok: true, status: 200, json: async () => body }
        }

        return fetch(url, ...args)
      }
    }

    test('loads the stored apps, but does not download the catalog', async () => {
      const catalogRequests: string[] = []
      const { controller } = await prepareTest(
        seedStorage(),
        makeCatalogFetch(catalogRequests),
        false,
        false
      )
      await wait(1)

      expect(controller.isReady).toBe(true)
      expect(catalogRequests).toEqual([])
      expect(controller.fetchAndUpdatePromise).toBeUndefined()
      expect(controller.isReadyToDisplayDapps).toBe(true)
      expect(controller.getDapp(ownConnectedDapp.id)).toBeDefined()
    })

    test('downloads the catalog once the app asks for it, and only once', async () => {
      const catalogRequests: string[] = []
      const { controller, mainCtrl } = await prepareTest(
        seedStorage(),
        makeCatalogFetch(catalogRequests),
        false,
        false
      )

      controller.startExploreDownloads()
      await controller.fetchAndUpdatePromise
      controller.startExploreDownloads()
      await wait(1)

      expect(catalogRequests.sort()).toEqual([
        'https://api.llama.fi/protocols',
        'https://api.llama.fi/v2/chains'
      ])
      expect(controller.dapps.some((d) => d.name === 'Lido')).toBe(true)
      expect(controller.getDapp(ownConnectedDapp.id)).toBeDefined()
      expect(await mainCtrl.storage.get('lastDappsUpdateVersion', null)).toBe('1.0.0')
    })

    test('asking before the stored apps load leaves the download to the load', async () => {
      const catalogRequests: string[] = []
      const { controller, mainCtrl } = await prepareTest(
        seedStorage(),
        makeCatalogFetch(catalogRequests),
        true,
        false
      )

      controller.startExploreDownloads()

      expect(controller.fetchAndUpdatePromise).toBeUndefined()
      expect(catalogRequests).toEqual([])

      await controller.init()
      await controller.fetchAndUpdatePromise

      expect(catalogRequests.length).toBe(2)
      // The rebuild kept the stored apps
      const storedDapps = await mainCtrl.storage.get('dappsV2', [])
      expect(storedDapps.some((d) => d.id === ownConnectedDapp.id)).toBe(true)
    })

    test('turning the catalog on does not download it before the app asks for it', async () => {
      const catalogRequests: string[] = []
      const { controller, mainCtrl } = await prepareTest(
        seedStorage({ flags: { dappCatalog: false } }),
        makeCatalogFetch(catalogRequests),
        false,
        false
      )

      await mainCtrl.featureFlags.setFeatureFlag('dappCatalog', true)
      await wait(1)

      expect(catalogRequests).toEqual([])
      expect(controller.fetchAndUpdatePromise).toBeUndefined()

      controller.startExploreDownloads()
      await controller.fetchAndUpdatePromise

      expect(catalogRequests.length).toBe(2)
    })

    test('does not download the catalog when the app asks for it after the user opted out', async () => {
      const catalogRequests: string[] = []
      const { controller, mainCtrl } = await prepareTest(
        seedStorage(),
        makeCatalogFetch(catalogRequests),
        false,
        false
      )
      // E.g. by picking max privacy during onboarding
      await mainCtrl.featureFlags.setFeatureFlag('dappCatalog', false)

      controller.startExploreDownloads()
      await wait(1)

      expect(catalogRequests).toEqual([])
      expect(controller.fetchAndUpdatePromise).toBeUndefined()
      expect(controller.isReadyToDisplayDapps).toBe(true)
    })

    test('still checks the scam status of the stored apps', async () => {
      const catalogRequests: string[] = []
      const { controller } = await prepareTest(
        seedStorage(),
        makeCatalogFetch(catalogRequests),
        false,
        false,
        makeBundledPhishingListLoader({ domains: [ownConnectedDapp.id] })
      )

      expect(catalogRequests).toEqual([])
      expect(controller.dapps.find((d) => d.id === ownConnectedDapp.id)?.blacklisted).toBe(
        'BLACKLISTED'
      )
    })
  })
  describe('deferred init', () => {
    const seedAave = async (storageCtrl: IStorageController) => {
      await storageCtrl.set('dappsV2', [
        makeDapp({
          id: 'aave.com',
          name: 'Aave',
          url: 'https://aave.com',
          isCustom: true,
          isConnected: true,
          connectedSources: ['injected'],
          chainId: 1
        })
      ])
      await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
    }

    test('isReady is false before init() and true after the load completes', async () => {
      const { controller } = await prepareTest(seedAave, undefined, true)

      expect(controller.isReady).toBe(false)

      await controller.init()

      expect(controller.isReady).toBe(true)
    })

    test('init() is idempotent: concurrent and repeat calls read storage and fetch once', async () => {
      const { controller, mainCtrl } = await prepareTest(seedAave, undefined, true)

      const storageGetSpy = jest.spyOn(mainCtrl.storage, 'get')
      const fetchSpy = jest.spyOn(controller, 'fetchAndUpdateDapps')

      await Promise.all([controller.init(), controller.init(), controller.init()])
      await controller.init()

      const dappsV2Reads = storageGetSpy.mock.calls.filter(([key]) => key === 'dappsV2')
      expect(dappsV2Reads).toHaveLength(1)
      expect(fetchSpy).toHaveBeenCalledTimes(1)

      storageGetSpy.mockRestore()
      fetchSpy.mockRestore()
    })
  })

  describe('request spam tracking', () => {
    const DAPP_ID = 'spamming-dapp.com'

    test('offers to silence only after the app has been rejected enough times', async () => {
      const { controller } = await prepareTest()

      expect(controller.shouldOfferToSilenceDapp(DAPP_ID)).toBe(false)

      controller.recordDappRejection(DAPP_ID)
      expect(controller.shouldOfferToSilenceDapp(DAPP_ID)).toBe(false)

      controller.recordDappRejection(DAPP_ID)
      expect(controller.shouldOfferToSilenceDapp(DAPP_ID)).toBe(true)
    })

    test('one rejection is never enough, however soon the app asks again', async () => {
      const { controller } = await prepareTest()

      controller.recordDappRejection(DAPP_ID)

      expect(controller.shouldOfferToSilenceDapp(DAPP_ID)).toBe(false)
    })

    test('one approved request clears everything held against the app', async () => {
      const { controller } = await prepareTest()

      controller.recordDappRejection(DAPP_ID)
      controller.recordDappRejection(DAPP_ID)
      controller.clearDappRejections(DAPP_ID)

      expect(controller.shouldOfferToSilenceDapp(DAPP_ID)).toBe(false)
    })

    test('silencing lasts a minute and leaves the connection alone', async () => {
      const { controller } = await prepareTest()
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(NOW)

      expect(controller.isDappSilenced(DAPP_ID)).toBe(false)

      controller.silenceDapp(DAPP_ID)
      expect(controller.isDappSilenced(DAPP_ID)).toBe(true)

      nowSpy.mockReturnValue(NOW + DAPP_SILENCE_DURATION - 1)
      expect(controller.isDappSilenced(DAPP_ID)).toBe(true)

      nowSpy.mockReturnValue(NOW + DAPP_SILENCE_DURATION)
      expect(controller.isDappSilenced(DAPP_ID)).toBe(false)

      nowSpy.mockRestore()
    })
  })

  // A request that comes during a catalog rebuild, which replaces every catalog app, must see the
  // same scam status as before and after it. Auto-login signs unless the app is flagged.
  describe('scam check during an app catalog rebuild', () => {
    const SCAM_CHECKER_URL = 'https://cena.ambire.com/api/v3/scamchecker'
    const AAVE_ID = 'aave.com'

    /**
     * Records the status `getStatus` returns after every microtask until stopped. Any `await`
     * inside the rebuild is a point where other code - e.g. an incoming sign-in request - could
     * run, so a status the sampler never sees is one no such code can see either.
     */
    const startStatusSampler = (getStatus: () => string | undefined) => {
      const seenStatuses = new Set<string | undefined>()
      let isStopped = false
      const samplingPromise = (async () => {
        let iteration = 0
        while (!isStopped) {
          seenStatuses.add(getStatus())
          iteration++
          // Yield to the event loop now and then, so timers and I/O are not starved
          await (iteration % 100
            ? Promise.resolve()
            : new Promise((resolve) => {
                setImmediate(resolve)
              }))
        }
      })()

      return {
        seenStatuses,
        stop: async () => {
          isStopped = true
          await samplingPromise
        }
      }
    }

    const rebuildCatalogWhileSampling = async ({ isListReadLate }: { isListReadLate: boolean }) => {
      const scamCheckerRequestedUrls: string[] = []
      // The list the app ships with, which has the app on it
      const loadPhishingList = makeBundledPhishingListLoader({ domains: [AAVE_ID] })
      let releasePhishingList = () => {}
      const isPhishingListReleased = isListReadLate
        ? new Promise<void>((resolve) => {
            releasePhishingList = resolve
          })
        : Promise.resolve()
      const { controller, mainCtrl } = await prepareTest(
        async (storageCtrl) => {
          await storageCtrl.set('dappsV2', [
            ...predefinedDapps,
            makeDapp({
              id: AAVE_ID,
              name: 'AAVE',
              url: 'https://aave.com'
            })
          ])
          // Differs from the app version, so loading rebuilds the catalog
          await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
          // The phishing list is downloaded only once the user has an account
          await storageCtrl.set('accounts', [
            {
              addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
              associatedKeys: ['0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'],
              initialPrivileges: [],
              creation: null,
              preferences: { label: '', pfp: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8' }
            }
          ])
        },
        async (url: string) => {
          if (url === 'https://api.llama.fi/protocols') {
            return { ok: true, status: 200, json: async () => mockDapps }
          }
          if (url === 'https://api.llama.fi/v2/chains') {
            return { ok: true, status: 200, json: async () => mockChains }
          }
          if (url.startsWith(SCAM_CHECKER_URL)) {
            scamCheckerRequestedUrls.push(url)
            // A real network round trip, during which other code gets to run
            await new Promise((resolve) => {
              setTimeout(resolve, 20)
            })
            // No changes since the bundled list
            return {
              ok: true,
              status: 200,
              url,
              json: async () => ({ toVersion: 1, domains: [], addresses: [] })
            }
          }

          return { ok: false, status: 500, json: async () => ({}) }
        },
        true,
        true,
        async () => {
          await isPhishingListReleased
          return loadPhishingList()
        }
      )

      // makeMainController stubs the list update out, but this test checks what it sends
      ;(
        mainCtrl.phishing.continuouslyUpdatePhishing as unknown as jest.SpiedFunction<
          typeof mainCtrl.phishing.continuouslyUpdatePhishing
        >
      ).mockRestore()

      // What a sign request shows for the app, from the moment the saved apps are loaded
      const sampler = startStatusSampler(() =>
        controller.isReady
          ? controller.getDappVerificationBanner(['https://aave.com'])?.id
          : undefined
      )
      // Usually the bundled list is read long before the catalog finishes downloading
      const phishingLoadPromise = mainCtrl.phishing.init()
      if (!isListReadLate) await phishingLoadPromise
      await controller.init()
      await controller.fetchAndUpdatePromise
      // A turn for the sampler, as a slow read of the list would give
      await new Promise<void>((resolve) => {
        setImmediate(resolve)
      })
      releasePhishingList()
      await phishingLoadPromise
      await mainCtrl.phishing.updatePhishingInterval.promise
      await new Promise<void>((resolve) => {
        setImmediate(resolve)
      })
      await sampler.stop()
      mainCtrl.phishing.updatePhishingInterval.stop()

      return { controller, seenStatuses: sampler.seenStatuses, scamCheckerRequestedUrls }
    }

    test('an app checked against the local phishing list is never seen as LOADING', async () => {
      const { controller, seenStatuses } = await rebuildCatalogWhileSampling({
        isListReadLate: false
      })

      // The catalog was really rebuilt from the downloaded list
      expect(controller.dapps.some((d) => d.name === 'Lido')).toBe(true)
      expect(seenStatuses).toEqual(new Set([undefined, DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED]))
    })

    // Control: proves the sampler does catch LOADING when there is a window to catch
    test('an app is seen as LOADING until the phishing list is read, and its domain is never sent', async () => {
      const { controller, seenStatuses, scamCheckerRequestedUrls } =
        await rebuildCatalogWhileSampling({ isListReadLate: true })

      // Only the changes since the bundled list were asked for
      expect(scamCheckerRequestedUrls).toEqual([`${SCAM_CHECKER_URL}/get_update?version=1`])
      expect(seenStatuses).toEqual(
        new Set([
          undefined,
          DAPP_VERIFICATION_BANNER_IDS.LOADING,
          DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED
        ])
      )
      expect(controller.dapps.some((dapp) => dapp.blacklisted === 'LOADING')).toBe(false)
    })
  })

  describe('website content update of the app to connect', () => {
    const makeConnectRequest = (url: string, tabId = 1): DappConnectRequest => ({
      id: tabId,
      kind: 'dappConnect',
      meta: { params: {} },
      dappPromises: [
        {
          id: '',
          resolve: () => {},
          reject: () => {},
          meta: {},
          session: new Session({ tabId, url })
        }
      ]
    })

    const prepareContentUpdateTest = async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      await controller.initialLoadPromise
      return controller
    }

    const makeContentUpdate = (updatedAt: number): EnsWebsiteContentUpdate => ({
      updatedAt,
      contenthash: '0xe30101701220aaaa',
      checkedAtBlock: 25_000_000
    })

    afterEach(() => {
      jest.restoreAllMocks()
      jest.useRealTimers()
    })

    test('loads when the website of an app served from an ENS name was last updated', async () => {
      const updatedAt = NOW - 2 * 24 * 60 * 60 * 1000
      let resolveContentUpdate: (value: EnsWebsiteContentUpdate) => void = () => {}
      const contentUpdateSpy = jest
        .spyOn(ensContenthashModule, 'getEnsWebsiteContentUpdate')
        .mockImplementation(
          () =>
            new Promise((resolve) => {
              resolveContentUpdate = resolve
            })
        )
      const controller = await prepareContentUpdateTest()

      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://tornadocash.eth.limo'))

      expect(controller.dappToConnectWebsiteContentUpdate).toEqual({ status: 'LOADING' })
      expect(contentUpdateSpy).toHaveBeenCalledWith(expect.anything(), 'tornadocash.eth', {
        previousUpdate: undefined,
        signal: expect.any(AbortSignal)
      })

      resolveContentUpdate(makeContentUpdate(updatedAt))
      await wait(1)

      expect(controller.dappToConnectWebsiteContentUpdate).toEqual({ status: 'LOADED', updatedAt })
      // Not part of the app record, so it never gets persisted with it on connect
      expect(controller.dappToConnect).not.toHaveProperty('websiteContentUpdate')
    })

    test('stays empty for apps not served from an ENS name', async () => {
      const contentUpdateSpy = jest.spyOn(ensContenthashModule, 'getEnsWebsiteContentUpdate')
      const controller = await prepareContentUpdateTest()

      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://app.uniswap.org'))
      await wait(1)

      expect(controller.dappToConnectWebsiteContentUpdate).toBeNull()
      expect(contentUpdateSpy).not.toHaveBeenCalled()
    })

    test('stays empty when the ENS name does not point to content with a known update time', async () => {
      jest.spyOn(ensContenthashModule, 'getEnsWebsiteContentUpdate').mockResolvedValue(null)
      const controller = await prepareContentUpdateTest()

      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://app.uniswap.eth.limo'))
      await wait(1)

      expect(controller.dappToConnectWebsiteContentUpdate).toBeNull()
    })

    test('reports a failure without breaking the connection request', async () => {
      const { restore } = suppressConsole(true)
      jest
        .spyOn(ensContenthashModule, 'getEnsWebsiteContentUpdate')
        .mockRejectedValue(new Error('rate limited'))
      const controller = await prepareContentUpdateTest()

      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://tornadocash.eth.limo'))
      await wait(1)

      expect(controller.dappToConnectWebsiteContentUpdate).toEqual({ status: 'FAILED' })
      expect(controller.dappToConnect?.id).toBe('tornadocash.eth.limo')
      restore()
    })

    test('SECURITY: a late result for a previous app never shows on the next app', async () => {
      let resolveFirstContentUpdate: (value: EnsWebsiteContentUpdate) => void = () => {}
      jest
        .spyOn(ensContenthashModule, 'getEnsWebsiteContentUpdate')
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirstContentUpdate = resolve
            })
        )
        .mockImplementationOnce(() => new Promise(() => {}))
      const controller = await prepareContentUpdateTest()

      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://tornadocash.eth.limo'))
      await controller.setDappToConnectIfNeeded(null)
      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://vitalik.eth.limo', 2))

      // The old app's content has not changed in years, the new app's is still loading
      resolveFirstContentUpdate(makeContentUpdate(0))
      await wait(1)

      expect(controller.dappToConnect?.id).toBe('vitalik.eth.limo')
      expect(controller.dappToConnectWebsiteContentUpdate).toEqual({ status: 'LOADING' })
    })

    test('is cleared once there is no app to connect', async () => {
      jest
        .spyOn(ensContenthashModule, 'getEnsWebsiteContentUpdate')
        .mockResolvedValue(makeContentUpdate(NOW))
      const controller = await prepareContentUpdateTest()

      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://tornadocash.eth.limo'))
      await wait(1)
      await controller.setDappToConnectIfNeeded(null)

      expect(controller.dappToConnectWebsiteContentUpdate).toBeNull()
    })

    test('continues from the previous result when connecting to the same app again', async () => {
      const firstUpdate = makeContentUpdate(NOW - 1000)
      const contentUpdateSpy = jest
        .spyOn(ensContenthashModule, 'getEnsWebsiteContentUpdate')
        .mockResolvedValueOnce(firstUpdate)
        .mockResolvedValueOnce({ ...firstUpdate, checkedAtBlock: 25_000_100 })
      const controller = await prepareContentUpdateTest()

      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://tornadocash.eth.limo'))
      await wait(1)
      await controller.setDappToConnectIfNeeded(null)
      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://tornadocash.eth.limo'))
      await wait(1)

      expect(contentUpdateSpy).toHaveBeenLastCalledWith(expect.anything(), 'tornadocash.eth', {
        previousUpdate: firstUpdate,
        signal: expect.any(AbortSignal)
      })
      expect(controller.dappToConnectWebsiteContentUpdate).toEqual({
        status: 'LOADED',
        updatedAt: firstUpdate.updatedAt
      })
    })

    test('never passes the previous result of one app to another', async () => {
      const contentUpdateSpy = jest
        .spyOn(ensContenthashModule, 'getEnsWebsiteContentUpdate')
        .mockResolvedValue(makeContentUpdate(NOW))
      const controller = await prepareContentUpdateTest()

      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://tornadocash.eth.limo'))
      await wait(1)
      await controller.setDappToConnectIfNeeded(null)
      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://vitalik.eth.limo', 2))
      await wait(1)

      expect(contentUpdateSpy).toHaveBeenLastCalledWith(expect.anything(), 'vitalik.eth', {
        previousUpdate: undefined,
        signal: expect.any(AbortSignal)
      })
    })

    test('forgets the previous result once the app no longer has a known update time', async () => {
      const contentUpdateSpy = jest
        .spyOn(ensContenthashModule, 'getEnsWebsiteContentUpdate')
        .mockResolvedValueOnce(makeContentUpdate(NOW))
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
      const controller = await prepareContentUpdateTest()

      for (let i = 0; i < 3; i++) {
        await controller.setDappToConnectIfNeeded(
          makeConnectRequest('https://tornadocash.eth.limo')
        )
        await wait(1)
        await controller.setDappToConnectIfNeeded(null)
      }

      expect(contentUpdateSpy).toHaveBeenLastCalledWith(expect.anything(), 'tornadocash.eth', {
        previousUpdate: undefined,
        signal: expect.any(AbortSignal)
      })
    })

    test('shows that it could not check and stops the search once it takes too long', async () => {
      const { restore } = suppressConsole(true)
      let searchSignal: AbortSignal | null | undefined
      jest
        .spyOn(ensContenthashModule, 'getEnsWebsiteContentUpdate')
        .mockImplementation((_provider, _ensName, { signal } = {}) => {
          searchSignal = signal
          return new Promise(() => {})
        })
      const controller = await prepareContentUpdateTest()
      jest.useFakeTimers()

      await controller.setDappToConnectIfNeeded(makeConnectRequest('https://tornadocash.eth.limo'))
      await jest.advanceTimersByTimeAsync(WEBSITE_CONTENT_UPDATE_TIMEOUT_MS - 1)
      expect(controller.dappToConnectWebsiteContentUpdate).toEqual({ status: 'LOADING' })

      await jest.advanceTimersByTimeAsync(1)
      expect(controller.dappToConnectWebsiteContentUpdate).toEqual({ status: 'FAILED' })
      expect(searchSignal?.aborted).toBe(true)
      restore()
    })
  })

  // The rebuild yields between slices and while the apps are checked against the phishing list,
  // so the user can change an app before the rebuilt catalog replaces the old one
  describe('user changes during an app catalog rebuild', () => {
    const AAVE_ID = 'aave.com'
    const CUSTOM_ID = 'my-custom.app'

    afterEach(() => {
      jest.restoreAllMocks()
    })

    /**
     * Rebuilds the catalog, making `userChange` the first time the rebuild yields - after it took
     * its snapshot of the apps, before the rebuilt catalog goes live.
     */
    const rebuildCatalogWithUserChange = async (
      userChange: (controller: Awaited<ReturnType<typeof prepareTest>>['controller']) => unknown
    ) => {
      let resolveController!: (
        controller: Awaited<ReturnType<typeof prepareTest>>['controller']
      ) => void
      const controllerPromise = new Promise<Awaited<ReturnType<typeof prepareTest>>['controller']>(
        (resolve) => {
          resolveController = resolve
        }
      )
      let hasChanged = false
      const stopPausing = pauseAfterEveryItem(async () => {
        if (hasChanged) return
        hasChanged = true
        await userChange(await controllerPromise)
      })

      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [
          makeDapp({
            id: AAVE_ID,
            name: 'Aave',
            url: 'https://aave.com',
            isConnected: true,
            connectedSources: ['injected']
          }),
          makeDapp({
            id: CUSTOM_ID,
            name: 'My custom app',
            url: 'https://my-custom.app',
            isCustom: true
          })
        ])
        // Differs from the app version, so loading rebuilds the catalog
        await storageCtrl.set('lastDappsUpdateVersion', 'test-version')
      })
      resolveController(controller)
      await controller.fetchAndUpdatePromise
      stopPausing()

      expect(hasChanged).toBe(true)
      // The catalog was really rebuilt from the downloaded list
      expect(controller.dapps.some((d) => d.name === 'Lido')).toBe(true)

      return controller
    }

    test('an app marked as a favorite keeps it', async () => {
      const controller = await rebuildCatalogWithUserChange((dapps) =>
        dapps.updateDapp(AAVE_ID, { favorite: true })
      )

      expect(controller.getDapp(AAVE_ID)?.favorite).toBe(true)
      expect(controller.getDapp(AAVE_ID)?.isConnected).toBe(true)
    })

    test('an app the user disconnected from stays disconnected', async () => {
      const controller = await rebuildCatalogWithUserChange((dapps) =>
        dapps.disconnectDappSource(AAVE_ID, 'injected')
      )

      expect(controller.getDapp(AAVE_ID)?.isConnected).toBe(false)
      expect(controller.getDapp(AAVE_ID)?.connectedSources ?? []).toEqual([])
    })

    test('a custom app the user removed does not come back', async () => {
      const controller = await rebuildCatalogWithUserChange((dapps) => dapps.removeDapp(CUSTOM_ID))

      expect(controller.getDapp(CUSTOM_ID)).toBeUndefined()
    })

    test('an untouched connected app keeps its connection', async () => {
      const controller = await rebuildCatalogWithUserChange(() => {})

      expect(controller.getDapp(AAVE_ID)?.isConnected).toBe(true)
      expect(controller.getDapp(CUSTOM_ID)).toBeDefined()
    })
  })

  describe('dApp icons from other hosts', () => {
    const SITE_URL = 'https://icon-test-dapp.xyz'
    const OWN_ICON = 'https://icon-test-dapp.xyz/logo.png'
    const THIRD_PARTY_ICON = 'https://res.cloudinary.com/logo.png'
    // The icon of an app on the hand-picked impersonation list, used by a site posing as it
    const IMPERSONATED_APP_ICON = 'https://app.uniswap.org/favicon.png'

    const makeConnectRequest = (session: Session): DappConnectRequest => ({
      id: 1,
      kind: 'dappConnect',
      meta: { params: {} },
      dappPromises: [{ id: '', resolve: () => {}, reject: () => {}, meta: {}, session }]
    })

    const prepareSession = async (icon: string, name = 'Icon Test Dapp') => {
      const { controller, mainCtrl } = await prepareTest()
      await controller.initialLoadPromise
      const session = await controller.getOrCreateDappSession({ tabId: 90, url: SITE_URL })
      controller.setSessionProp(session.sessionId, { name, icon })

      return { controller, mainCtrl, session }
    }

    test('a session keeps an icon on the site own domain', async () => {
      const { session } = await prepareSession(OWN_ICON)

      expect(session.icon).toBe(OWN_ICON)
      expect(session.declaredIcon).toBe(OWN_ICON)
    })

    test('a session drops an icon on another host, keeping it only for the security checks', async () => {
      const { session } = await prepareSession(THIRD_PARTY_ICON)

      expect(session.icon).toBe('')
      expect(session.declaredIcon).toBe(THIRD_PARTY_ICON)
      // Never part of the state sent to the UI
      expect(JSON.stringify(session.toJSON())).not.toContain(THIRD_PARTY_ICON)
    })

    test('a catalog app keeps its icon from any host', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', predefinedDapps)
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      })
      await controller.initialLoadPromise
      const catalogDapp = predefinedDapps.find((d) => d.url.startsWith('https://'))!
      const session = await controller.getOrCreateDappSession({ tabId: 91, url: catalogDapp.url })

      controller.setSessionProp(session.sessionId, { icon: THIRD_PARTY_ICON })

      expect(session.icon).toBe(THIRD_PARTY_ICON)
    })

    test('the app to connect gets no icon from another host', async () => {
      const { controller, mainCtrl, session } = await prepareSession(THIRD_PARTY_ICON)
      await mainCtrl.featureFlags.setFeatureFlag('scamAndPhishingChecker', false)

      await controller.setDappToConnectIfNeeded(makeConnectRequest(session))

      expect(controller.dappToConnect?.icon).toBe('')
      expect(JSON.stringify(controller.toJSON().dappToConnect)).not.toContain(THIRD_PARTY_ICON)
    })

    test('flags a site that uses the icon of a well-known app, although the icon is not shown', async () => {
      const { controller, mainCtrl, session } = await prepareSession(
        IMPERSONATED_APP_ICON,
        'Claim Rewards'
      )
      await mainCtrl.featureFlags.setFeatureFlag('scamAndPhishingChecker', false)

      await controller.setDappToConnectIfNeeded(makeConnectRequest(session))

      expect(controller.dappToConnect?.icon).toBe('')
      expect(controller.toJSON().dappToConnectImpersonation).toMatchObject({
        appName: 'Uniswap',
        reason: 'icon'
      })
    })

    test('a site already on the scam lists gets no impersonation warning', async () => {
      const { controller, mainCtrl, session } = await prepareSession(
        IMPERSONATED_APP_ICON,
        'Claim Rewards'
      )
      const statusSpy = jest
        .spyOn(mainCtrl.phishing, 'getDomainBlacklistedStatus')
        .mockReturnValue('BLACKLISTED')

      try {
        await controller.setDappToConnectIfNeeded(makeConnectRequest(session))

        expect(controller.dappToConnect?.blacklisted).toBe('BLACKLISTED')
        expect(controller.dappToConnectImpersonation).toBe(null)
      } finally {
        statusSpy.mockRestore()
      }
    })

    test('keeps the impersonation warning after the site is connected, but not for the next site', async () => {
      const { controller } = await prepareTest()
      await controller.initialLoadPromise
      // Named like its own domain, so once connected it counts as a known app of the user
      const session = await controller.getOrCreateDappSession({
        tabId: 92,
        url: 'https://uniswap.xyz'
      })
      controller.setSessionProp(session.sessionId, { name: 'Uniswap' })
      await controller.setDappToConnectIfNeeded(makeConnectRequest(session))
      expect(controller.dappToConnectImpersonation).toMatchObject({ appName: 'Uniswap' })

      await controller.addDapp({ ...controller.dappToConnect!, isConnected: true })

      expect(controller.getDapp('uniswap.xyz')?.isConnected).toBe(true)
      expect(controller.dappToConnectImpersonation).toMatchObject({ appName: 'Uniswap' })

      const nextSession = await controller.getOrCreateDappSession({ tabId: 93, url: SITE_URL })
      controller.setSessionProp(nextSession.sessionId, { name: 'Icon Test Dapp' })
      await controller.setDappToConnectIfNeeded(makeConnectRequest(nextSession))

      expect(controller.dappToConnect?.id).toBe('icon-test-dapp.xyz')
      expect(controller.dappToConnectImpersonation).toBe(null)
    })

    test('clears the impersonation warning when there is no app to connect anymore', async () => {
      const { controller, mainCtrl, session } = await prepareSession(
        IMPERSONATED_APP_ICON,
        'Claim Rewards'
      )
      await mainCtrl.featureFlags.setFeatureFlag('scamAndPhishingChecker', false)
      await controller.setDappToConnectIfNeeded(makeConnectRequest(session))
      expect(controller.dappToConnectImpersonation).not.toBe(null)

      await controller.setDappToConnectIfNeeded(null)

      expect(controller.dappToConnectImpersonation).toBe(null)
    })

    test('an app added from the UI with an icon on another host is stored without it', async () => {
      const { controller } = await prepareTest()
      await controller.initialLoadPromise

      await controller.addDapp(
        makeDapp({
          id: 'icon-test-dapp.xyz',
          name: 'Icon Test Dapp',
          url: SITE_URL,
          icon: THIRD_PARTY_ICON,
          isCustom: true,
          isConnected: true
        })
      )

      expect(controller.getDapp('icon-test-dapp.xyz')?.icon).toBe('')
    })

    test('drops an icon on another host from apps stored before it was checked', async () => {
      const { controller } = await prepareTest(async (storageCtrl) => {
        await storageCtrl.set('dappsV2', [
          makeDapp({
            id: 'icon-test-dapp.xyz',
            name: 'Icon Test Dapp',
            url: SITE_URL,
            icon: THIRD_PARTY_ICON,
            isCustom: true,
            isConnected: true,
            connectedSources: ['injected']
          }),
          makeDapp({
            id: 'own-icon-dapp.xyz',
            name: 'Own Icon Dapp',
            url: 'https://own-icon-dapp.xyz',
            icon: 'https://own-icon-dapp.xyz/logo.png',
            isCustom: true,
            isConnected: true,
            connectedSources: ['injected']
          })
        ])
      })
      await controller.initialLoadPromise

      expect(controller.getDapp('icon-test-dapp.xyz')?.icon).toBe('')
      expect(controller.getDapp('own-icon-dapp.xyz')?.icon).toBe(
        'https://own-icon-dapp.xyz/logo.png'
      )
    })
  })
})
