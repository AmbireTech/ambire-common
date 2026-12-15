import { ZeroAddress } from 'ethers'

import { mockUiManager } from '@test/helpers/ui'

import { produceMemoryStore } from '../../../test/helpers'
import { Banner } from '../../interfaces/banner'
import { FeatureFlagsController } from '../featureFlags/featureFlags'
import { StorageController } from '../storage/storage'
import { ANSWERED_SURVEYS_STORAGE_KEY, SurveyController } from '../survey/survey'
import { UiController } from '../ui/ui'
import { AccountData, BannerController } from './banner'

const prepareTest = async () => {
  const storage = new StorageController(produceMemoryStore())
  const featureFlags = new FeatureFlagsController(storage)
  const { uiManager } = mockUiManager()

  await storage.set(ANSWERED_SURVEYS_STORAGE_KEY, ['test-banner4'])
  let surveyCtrl = new SurveyController({
    fetch: fetch as any,
    relayerUrl: '',
    storage,
    ui: new UiController({ uiManager }),
    dismissBanner: () => {}
  })
  const bannersCtrl = new BannerController(
    storage,
    () => ({
      status: 'has-selected-account',
      address: ZeroAddress,
      hasKeys: true,
      numberOfTransactions: 10,
      totalUsdBalance: 10,
      isBalanceReady: true
    }),
    surveyCtrl,
    '1.0.0',
    featureFlags
  )
  await bannersCtrl.initialLoadPromise

  return { bannersCtrl, surveyCtrl, featureFlags, storage }
}

describe('BannerController', () => {
  it('should add a banner', async () => {
    const { bannersCtrl: controller } = await prepareTest()

    const banner: Banner = {
      id: 'test-banner',
      title: 'Test Banner',
      type: 'info',
      actions: []
    }

    controller.addBanner(banner)

    expect(controller.bannersData.banners).toHaveLength(1)
    expect(controller.bannersData.banners[0]!.id).toBe('test-banner')
  })
  it('should enforce requirements', async () => {
    const { bannersCtrl: controller } = await prepareTest()
    ;[
      {
        id: 'test-banner1',
        title: 'Test Banner',
        type: 'info',
        actions: [{ actionName: 'survey', meta: { surveyId: '' } }],
        meta: { requirements: { maxBalanceTotal: 9 } }
      } as Banner,
      {
        id: 'test-banner2',
        title: 'Test Banner',
        type: 'info',
        actions: [{ actionName: 'survey', meta: { surveyId: '' } }],
        meta: { requirements: { minBalanceTotal: 11 } }
      } as Banner,
      {
        id: 'test-banner3',
        title: 'Test Banner',
        type: 'info',
        actions: [{ actionName: 'survey', meta: { surveyId: '' } }],
        meta: { requirements: { minTxnsTotal: 11 } }
      } as Banner,
      {
        id: 'test-banner4',
        title: 'Test Banner',
        type: 'info',
        actions: [{ actionName: 'survey', meta: { surveyId: '' } }],
        meta: { requirements: { minTxnsTotal: 11 } }
      } as Banner
    ].forEach((banner: Banner) => {
      controller.addBanner(banner)
    })

    expect(controller.bannersData.banners).toHaveLength(0)
    controller.addBanner({
      id: 'test-banner5',
      title: 'Test Banner',
      type: 'info',
      actions: [
        {
          actionName: 'survey',
          meta: {
            surveyId: ''
          }
        }
      ],
      meta: {
        requirements: {
          minTxnsTotal: 9,
          maxTxnsTotal: 10,
          minBalanceTotal: 9,
          maxBalanceTotal: 11
        }
      }
    })
    expect(controller.bannersData.banners).toHaveLength(1)
  })
  it('should hide survey banners when the user opted out of analytics', async () => {
    const { bannersCtrl: controller, featureFlags } = await prepareTest()
    await featureFlags.initialLoadPromise
    controller.maxBannerCount = 10

    controller.addBanner({
      id: 'survey-banner',
      title: 'Survey Banner',
      type: 'info',
      actions: [{ actionName: 'survey', meta: { surveyId: 'survey' } }]
    })
    controller.addBanner({
      id: 'info-banner',
      title: 'Info Banner',
      type: 'info',
      actions: []
    })
    expect(controller.bannersData.banners.map(({ id }) => id)).toEqual([
      'survey-banner',
      'info-banner'
    ])

    const onUpdate = jest.fn()
    const unsubscribe = controller.onUpdate(onUpdate)

    await featureFlags.setFeatureFlag('ambireAnalytics', false)
    expect(onUpdate).toHaveBeenCalled()
    expect(controller.bannersData.banners.map(({ id }) => id)).toEqual(['info-banner'])

    await featureFlags.setFeatureFlag('ambireAnalytics', true)
    expect(controller.bannersData.banners.map(({ id }) => id)).toEqual([
      'survey-banner',
      'info-banner'
    ])
    unsubscribe()
  })
  it('should hide survey banners when the analytics opt-out is loaded from storage', async () => {
    const storage = new StorageController(produceMemoryStore())
    await storage.set('flags', { ambireAnalytics: false })
    const { uiManager } = mockUiManager()
    const featureFlags = new FeatureFlagsController(storage)
    const surveyCtrl = new SurveyController({
      fetch: fetch as any,
      relayerUrl: '',
      storage,
      ui: new UiController({ uiManager }),
      dismissBanner: () => {}
    })
    const bannersCtrl = new BannerController(
      storage,
      () => ({
        status: 'has-selected-account',
        address: ZeroAddress,
        hasKeys: true,
        numberOfTransactions: 10,
        totalUsdBalance: 10,
        isBalanceReady: true
      }),
      surveyCtrl,
      '1.0.0',
      featureFlags
    )
    await Promise.all([bannersCtrl.initialLoadPromise, featureFlags.initialLoadPromise])
    await surveyCtrl.initialLoadPromise

    bannersCtrl.addBanner({
      id: 'survey-banner',
      title: 'Survey Banner',
      type: 'info',
      actions: [{ actionName: 'survey', meta: { surveyId: 'survey' } }]
    })
    expect(bannersCtrl.bannersData.banners).toHaveLength(0)
  })
  it('should not add a banner with the same id', async () => {
    const { bannersCtrl: controller } = await prepareTest()

    // Increase maxBannerCount to test multiple banners
    controller.maxBannerCount = 10

    const banner: Banner = {
      id: 'test-banner',
      title: 'Test Banner',
      type: 'info',
      actions: []
    }

    const banner2: Banner = {
      id: 'test-banner-2',
      title: 'Test Banner 2',
      type: 'info',
      actions: []
    }

    // Same banner twice and one different
    controller.addBanner(banner)
    controller.addBanner(banner)

    controller.addBanner(banner2)

    expect(controller.bannersData.banners).toHaveLength(2)
  })
  it('should dismiss a banner', async () => {
    const { bannersCtrl: controller } = await prepareTest()

    const banner: Banner = {
      id: 'test-banner',
      title: 'Test Banner',
      type: 'info',
      actions: []
    }

    controller.addBanner(banner)
    expect(controller.bannersData.banners).toHaveLength(1)

    await controller.dismissBanner('test-banner')

    expect(controller.bannersData.banners).toHaveLength(0)
  })
  it('should return only one banner at a time', async () => {
    const { bannersCtrl: controller } = await prepareTest()

    const banner1: Banner = {
      id: 'test-banner-1',
      title: 'Test Banner 1',
      type: 'info',
      actions: []
    }

    const banner2: Banner = {
      id: 'test-banner-2',
      title: 'Test Banner 2',
      type: 'info',
      actions: []
    }

    controller.addBanner(banner1)
    controller.addBanner(banner2)

    expect(controller.bannersData.banners).toHaveLength(1)
  })
  it('should remove expired banners', async () => {
    const { bannersCtrl: controller } = await prepareTest()

    const banner: Banner = {
      id: 'expired-banner',
      title: 'Expired Banner',
      type: 'info',
      actions: [],
      meta: {
        endTime: Date.now() - 1000 // Set to past time
      }
    }

    controller.addBanner(banner)

    expect(controller.bannersData.banners).toHaveLength(0) // Should be removed due to expiration
  })
  it('should display a banner regardless of keys when shouldHaveKeys requirement is not given', async () => {
    const accData: AccountData = {
      status: 'has-selected-account',
      address: ZeroAddress,
      hasKeys: false,
      numberOfTransactions: 10,
      totalUsdBalance: 10,
      isBalanceReady: true
    }
    const storage = new StorageController(produceMemoryStore())
    const { uiManager } = mockUiManager()
    const surveyCtrl = new SurveyController({
      fetch: fetch as any,
      relayerUrl: '',
      storage,
      ui: new UiController({ uiManager }),
      dismissBanner: () => {}
    })
    const bannersCtrl = new BannerController(
      storage,
      () => {
        return accData
      },
      surveyCtrl,
      '1.0.0',
      new FeatureFlagsController(storage)
    )
    await bannersCtrl.initialLoadPromise

    const banners: Banner[] = [
      {
        id: 'no-keys-requirement-banner',
        title: 'No Keys Requirement Banner',
        type: 'info',
        actions: []
      },
      {
        id: 'has-keys-requirement-banner',
        title: 'No Keys Requirement Banner',
        type: 'info',
        actions: [],
        meta: { requirements: { shouldHaveKeys: true } }
      }
    ]
    bannersCtrl.addBanner(banners[0]!)
    expect(bannersCtrl.bannersData.banners).toHaveLength(1)
    await bannersCtrl.dismissBanner(banners[0]!.id)

    bannersCtrl.addBanner(banners[1]!)
    expect(bannersCtrl.bannersData.banners).toHaveLength(0)
    accData.hasKeys = true
    expect(bannersCtrl.bannersData.banners).toHaveLength(1)

    await bannersCtrl.dismissBanner(banners[1]!.id)
  })
  it('should not add a dismissed banner', async () => {
    const { bannersCtrl: controller } = await prepareTest()

    const banner: Banner = {
      id: 'dismissed-banner',
      title: 'Dismissed Banner',
      type: 'info',
      actions: []
    }

    controller.addBanner(banner)
    expect(controller.bannersData.banners).toHaveLength(1)

    await controller.dismissBanner('dismissed-banner')

    controller.addBanner(banner) // Try to add the dismissed banner again

    expect(controller.bannersData.banners).toHaveLength(0) // Should not be added again
  })

  describe('setHidden', () => {
    const makeBanner = (id: Banner['id']): Banner => ({
      id,
      title: `Banner ${id}`,
      type: 'updates',
      actions: []
    })

    it('should hide only the banners with the given ids', async () => {
      const { bannersCtrl: controller } = await prepareTest()
      controller.maxBannerCount = 10
      controller.addBanner(makeBanner('a'))
      controller.addBanner(makeBanner('b'))
      controller.addBanner(makeBanner('c'))

      controller.setHidden(['a', 'c'])

      expect(controller.bannersData.banners.map((b) => b.id)).toEqual(['b'])
    })

    it('should show the next banner when the shown one is hidden', async () => {
      const { bannersCtrl: controller } = await prepareTest()
      controller.addBanner(makeBanner('a'))
      controller.addBanner(makeBanner('b'))
      expect(controller.bannersData.banners.map((b) => b.id)).toEqual(['a'])

      controller.setHidden(['a'])

      expect(controller.bannersData.banners.map((b) => b.id)).toEqual(['b'])
    })

    it('should match numeric banner ids with their string form', async () => {
      const { bannersCtrl: controller } = await prepareTest()
      controller.addBanner(makeBanner(42))

      controller.setHidden(['42'])

      expect(controller.bannersData.banners).toHaveLength(0)
    })

    it('should not match ids that differ only in case or by a prefix', async () => {
      const { bannersCtrl: controller } = await prepareTest()
      controller.maxBannerCount = 10
      controller.addBanner(makeBanner('674d8f0c1a2b3c4d5e6f7a8b'))
      controller.addBanner(makeBanner('674d8f0c1a2b3c4d5e6f7a8bff'))

      controller.setHidden(['674D8F0C1A2B3C4D5E6F7A8B', '674d8f0c1a2b3c4d5e6f7a8'])

      expect(controller.bannersData.banners).toHaveLength(2)
    })

    it('should emit an update only when a banner gets hidden', async () => {
      const { bannersCtrl: controller } = await prepareTest()
      controller.addBanner(makeBanner('a'))
      const onUpdate = jest.fn()
      const unsubscribe = controller.onUpdate(onUpdate)

      controller.setHidden([])
      controller.setHidden(['unknown'])
      expect(onUpdate).not.toHaveBeenCalled()

      controller.setHidden(['a'])
      expect(onUpdate).toHaveBeenCalledTimes(1)

      controller.setHidden(['a']) // already hidden
      expect(onUpdate).toHaveBeenCalledTimes(1)

      unsubscribe()
    })

    it('should keep a hidden banner hidden when other banners are added', async () => {
      const { bannersCtrl: controller } = await prepareTest()
      controller.maxBannerCount = 10
      controller.addBanner(makeBanner('a'))
      controller.setHidden(['a'])

      controller.addBanner(makeBanner('b'))

      expect(controller.bannersData.banners.map((b) => b.id)).toEqual(['b'])
    })

    it('should not hide a banner that is added after setHidden', async () => {
      const { bannersCtrl: controller } = await prepareTest()

      controller.setHidden(['a'])
      controller.addBanner(makeBanner('a'))

      expect(controller.bannersData.banners.map((b) => b.id)).toEqual(['a'])
    })

    it('should show a hidden banner again when it is added again (unhidden on the relayer)', async () => {
      const { bannersCtrl: controller, storage } = await prepareTest()
      controller.addBanner(makeBanner('a'))
      controller.setHidden(['a'])
      expect(controller.bannersData.banners).toHaveLength(0)

      controller.addBanner(makeBanner('a'))

      expect(controller.bannersData.banners.map((b) => b.id)).toEqual(['a'])
      // Hiding is not a dismissal, so nothing is written to storage
      expect(await storage.get('dismissedBanners', [])).toEqual([])
    })
  })
})
