import { describe, expect, jest, test } from '@jest/globals'

import { defaultFeatureFlags, maxPrivacyFeatureFlags } from '../../consts/featureFlags'
import type { IStorageController } from '../../interfaces/storage'
import { FeatureFlagsController } from './featureFlags'

/** A storage that keeps what is saved under each key, starting with `saved` */
type Saved = { flags?: object; maxPrivacy?: unknown; newFeaturesOff?: unknown }

const makeStorage = (saved: Saved) => {
  const data: Record<string, unknown> = { ...saved }
  const storage = {
    get: jest.fn(async (key: string, fallback: unknown) => (key in data ? data[key] : fallback)),
    set: jest.fn(async (key: string, value: unknown) => {
      data[key] = value
    })
  } as unknown as IStorageController

  return { storage, data }
}

/** The saved flags as a version before `tokenPrices` existed would have saved them */
const withoutTokenPrices = (flags: object) =>
  Object.fromEntries(Object.entries(flags).filter(([flag]) => flag !== 'tokenPrices'))

const makeLoadedController = async (saved: Saved) => {
  const { storage, data } = makeStorage(saved)
  const ctrl = new FeatureFlagsController(storage)
  await ctrl.initialLoadPromise

  return { ctrl, storage, data }
}

describe('FeatureFlagsController max privacy', () => {
  test('is off on a first run, and nothing is saved', async () => {
    const { ctrl, storage } = await makeLoadedController({})

    expect(ctrl.maxPrivacy).toBe(false)
    expect(ctrl.newFeaturesOff).toBe(false)
    expect(ctrl.flags).toEqual(defaultFeatureFlags)
    expect(storage.set).not.toHaveBeenCalled()
  })

  test('the flags that are not saved yet start off while it is on', async () => {
    // As if `tokenPrices` was added in a later version, after max privacy was turned on
    const savedFlags = withoutTokenPrices(maxPrivacyFeatureFlags)
    const { ctrl } = await makeLoadedController({ flags: savedFlags, maxPrivacy: true })

    expect(ctrl.maxPrivacy).toBe(true)
    expect(ctrl.isFeatureEnabled('tokenPrices')).toBe(false)
  })

  test('the flags the user turned back on stay on while it is on', async () => {
    const { ctrl } = await makeLoadedController({
      flags: { ...maxPrivacyFeatureFlags, gasTank: true },
      maxPrivacy: true
    })

    expect(ctrl.isFeatureEnabled('gasTank')).toBe(true)
  })

  test('the flags that are not saved yet take their defaults while it is off', async () => {
    const { ctrl } = await makeLoadedController({ flags: { gasTank: false }, maxPrivacy: false })

    expect(ctrl.flags).toEqual({ ...defaultFeatureFlags, gasTank: false })
  })

  test('a saved value that is not true leaves it off', async () => {
    const { ctrl } = await makeLoadedController({ flags: {}, maxPrivacy: 'true' })

    expect(ctrl.maxPrivacy).toBe(false)
    // Must never turn the features off like max privacy does
    expect(ctrl.flags).toEqual(defaultFeatureFlags)
  })

  test('turning it on turns every flag off and the new features too, and saves them', async () => {
    const { ctrl, data } = await makeLoadedController({ flags: { domainsLookupAllAccounts: true } })

    await ctrl.setMaxPrivacy(true)

    expect(ctrl.maxPrivacy).toBe(true)
    expect(ctrl.newFeaturesOff).toBe(true)
    Object.values(ctrl.flags).forEach((isEnabled) => expect(isEnabled).toBe(false))
    expect(data.flags).toEqual(maxPrivacyFeatureFlags)
    expect(data.maxPrivacy).toBe(true)
    expect(data.newFeaturesOff).toBe(true)
  })

  test('turning it off brings back the default flags and the new features', async () => {
    const { ctrl, data } = await makeLoadedController({
      flags: maxPrivacyFeatureFlags,
      maxPrivacy: true,
      newFeaturesOff: true
    })

    await ctrl.setMaxPrivacy(false)

    expect(ctrl.maxPrivacy).toBe(false)
    expect(ctrl.newFeaturesOff).toBe(false)
    expect(ctrl.flags).toEqual(defaultFeatureFlags)
    expect(data.flags).toEqual(defaultFeatureFlags)
    expect(data.maxPrivacy).toBe(false)
    expect(data.newFeaturesOff).toBe(false)
  })

  test('stays on when the user turns a flag back on, as an exception', async () => {
    const { ctrl, data } = await makeLoadedController({
      flags: maxPrivacyFeatureFlags,
      maxPrivacy: true
    })

    await ctrl.setFeatureFlag('tokenPrices', true)

    expect(ctrl.maxPrivacy).toBe(true)
    expect(ctrl.newFeaturesOff).toBe(true)
    expect(ctrl.isFeatureEnabled('tokenPrices')).toBe(true)
    expect(data.maxPrivacy).toBe(true)
  })

  test('setting a flag to the value it already has saves nothing', async () => {
    const { ctrl, storage } = await makeLoadedController({})

    await ctrl.setFeatureFlags({ gasTank: true })

    expect(storage.set).not.toHaveBeenCalled()
  })

  describe('the new features, saved before apart from max privacy', () => {
    test('are off for a user who had max privacy on', async () => {
      const { ctrl } = await makeLoadedController({
        flags: withoutTokenPrices(maxPrivacyFeatureFlags),
        maxPrivacy: true
      })

      expect(ctrl.newFeaturesOff).toBe(true)
      expect(ctrl.isFeatureEnabled('tokenPrices')).toBe(false)
    })

    test('are on for a user who had max privacy off', async () => {
      const { ctrl } = await makeLoadedController({ flags: { gasTank: false }, maxPrivacy: false })

      expect(ctrl.newFeaturesOff).toBe(false)
      expect(ctrl.isFeatureEnabled('tokenPrices')).toBe(true)
    })

    test('are off under max privacy, whatever was saved for them', async () => {
      const { ctrl } = await makeLoadedController({
        flags: withoutTokenPrices(maxPrivacyFeatureFlags),
        maxPrivacy: true,
        newFeaturesOff: false
      })

      expect(ctrl.newFeaturesOff).toBe(true)
      expect(ctrl.isFeatureEnabled('tokenPrices')).toBe(false)
    })

    test('a saved value that is not true leaves them on', async () => {
      const { ctrl } = await makeLoadedController({ flags: {}, newFeaturesOff: 'true' })

      expect(ctrl.newFeaturesOff).toBe(false)
      expect(ctrl.flags).toEqual(defaultFeatureFlags)
    })
  })

  describe('new features off, on its own', () => {
    test('keeps the features there are now and max privacy off, also after a restart', async () => {
      // A first run: nothing saved, so every flag has its default
      const { ctrl, storage } = await makeLoadedController({})

      await ctrl.setNewFeaturesOff(true)

      expect(ctrl.newFeaturesOff).toBe(true)
      expect(ctrl.maxPrivacy).toBe(false)
      expect(ctrl.flags).toEqual(defaultFeatureFlags)

      const restarted = new FeatureFlagsController(storage)
      await restarted.initialLoadPromise

      expect(restarted.newFeaturesOff).toBe(true)
      expect(restarted.maxPrivacy).toBe(false)
      // Must not turn off the features the user never touched
      expect(restarted.flags).toEqual(defaultFeatureFlags)
    })

    test('a feature added after it was turned on starts off', async () => {
      const { ctrl, data } = await makeLoadedController({})
      await ctrl.setNewFeaturesOff(true)
      // As if `tokenPrices` was added in a later version
      const savedFlags = withoutTokenPrices(data.flags as object)
      const { ctrl: updated } = await makeLoadedController({
        flags: savedFlags,
        maxPrivacy: data.maxPrivacy,
        newFeaturesOff: data.newFeaturesOff
      })

      expect(updated.isFeatureEnabled('tokenPrices')).toBe(false)
      expect(updated.isFeatureEnabled('gasTank')).toBe(defaultFeatureFlags.gasTank)
    })

    test('turning them on leaves max privacy and keeps the features off that are off now', async () => {
      const { ctrl, storage } = await makeLoadedController({
        flags: { ...maxPrivacyFeatureFlags, gasTank: true },
        maxPrivacy: true
      })

      await ctrl.setNewFeaturesOff(false)

      expect(ctrl.maxPrivacy).toBe(false)
      expect(ctrl.newFeaturesOff).toBe(false)
      expect(ctrl.flags).toEqual({ ...maxPrivacyFeatureFlags, gasTank: true })

      const restarted = new FeatureFlagsController(storage)
      await restarted.initialLoadPromise

      expect(restarted.maxPrivacy).toBe(false)
      expect(restarted.flags).toEqual({ ...maxPrivacyFeatureFlags, gasTank: true })
    })

    test('setting the value it already has saves nothing', async () => {
      const { ctrl, storage } = await makeLoadedController({})

      await ctrl.setNewFeaturesOff(false)

      expect(storage.set).not.toHaveBeenCalled()
    })
  })

  describe('leaving it one option at a time', () => {
    test('turns only max privacy off, also after a restart', async () => {
      const exceptions = { ...maxPrivacyFeatureFlags, tokenPrices: true }
      const { ctrl, storage, data } = await makeLoadedController({
        flags: exceptions,
        maxPrivacy: true,
        newFeaturesOff: true
      })

      await ctrl.leaveMaxPrivacy()

      expect(ctrl.maxPrivacy).toBe(false)
      expect(ctrl.newFeaturesOff).toBe(true)
      expect(ctrl.flags).toEqual(exceptions)
      expect(data.maxPrivacy).toBe(false)

      const restarted = new FeatureFlagsController(storage)
      await restarted.initialLoadPromise

      expect(restarted.maxPrivacy).toBe(false)
      expect(restarted.newFeaturesOff).toBe(true)
      expect(restarted.flags).toEqual(exceptions)
    })

    test('keeps the new features off after a restart, for a user who turned it on before they were saved apart', async () => {
      const { ctrl, storage, data } = await makeLoadedController({
        flags: maxPrivacyFeatureFlags,
        maxPrivacy: true
      })

      await ctrl.leaveMaxPrivacy()

      expect(data.newFeaturesOff).toBe(true)

      const restarted = new FeatureFlagsController(storage)
      await restarted.initialLoadPromise

      expect(restarted.maxPrivacy).toBe(false)
      expect(restarted.newFeaturesOff).toBe(true)
    })

    test('keeps the features added later off', async () => {
      const { ctrl, data } = await makeLoadedController({
        flags: maxPrivacyFeatureFlags,
        maxPrivacy: true
      })
      await ctrl.leaveMaxPrivacy()
      // As if `tokenPrices` was added in a later version
      const { ctrl: updated } = await makeLoadedController({
        flags: withoutTokenPrices(data.flags as object),
        maxPrivacy: data.maxPrivacy,
        newFeaturesOff: data.newFeaturesOff
      })

      expect(updated.maxPrivacy).toBe(false)
      expect(updated.isFeatureEnabled('tokenPrices')).toBe(false)
    })

    test('saves nothing when max privacy is off', async () => {
      const { ctrl, storage } = await makeLoadedController({ newFeaturesOff: true })

      await ctrl.leaveMaxPrivacy()

      expect(ctrl.newFeaturesOff).toBe(true)
      expect(storage.set).not.toHaveBeenCalled()
    })
  })

  describe('the privacy synced from the other product', () => {
    test('turns max privacy on with the synced features and the new features off', async () => {
      const { ctrl } = await makeLoadedController({})
      await ctrl.setFeatureFlags({ ...maxPrivacyFeatureFlags, safeApi: true })

      await ctrl.setSyncedPrivacy({ maxPrivacy: true, newFeaturesOff: false })

      expect(ctrl.maxPrivacy).toBe(true)
      // Max privacy always keeps them off, whatever came with it
      expect(ctrl.newFeaturesOff).toBe(true)
      expect(ctrl.flags).toEqual({ ...maxPrivacyFeatureFlags, safeApi: true })
    })

    test('can keep the new features off without max privacy', async () => {
      const { ctrl } = await makeLoadedController({ maxPrivacy: true })

      await ctrl.setSyncedPrivacy({ maxPrivacy: false, newFeaturesOff: true })

      expect(ctrl.maxPrivacy).toBe(false)
      expect(ctrl.newFeaturesOff).toBe(true)
    })
  })

  test('saves the flags first, then the new features, then max privacy', async () => {
    const { ctrl, storage } = await makeLoadedController({})

    await ctrl.setMaxPrivacy(true)

    // If the app stops between the writes, the saved flags must already hold every value
    const savedKeys = jest.mocked(storage.set).mock.calls.map(([key]) => key)
    expect(savedKeys).toEqual(['flags', 'newFeaturesOff', 'maxPrivacy'])
  })

  test('keeps a change made while the flags are still loading', async () => {
    const { storage } = makeStorage({})
    const ctrl = new FeatureFlagsController(storage)

    // Not waiting for the load first
    await ctrl.setNewFeaturesOff(true)

    expect(ctrl.newFeaturesOff).toBe(true)
    expect(ctrl.flags).toEqual(defaultFeatureFlags)
  })

  test('sends max privacy, the new features and the flags in one update', async () => {
    const { ctrl } = await makeLoadedController({})
    const updates: { maxPrivacy: boolean; newFeaturesOff: boolean; tokenPrices: boolean }[] = []
    ctrl.onUpdate(() =>
      updates.push({
        maxPrivacy: ctrl.maxPrivacy,
        newFeaturesOff: ctrl.newFeaturesOff,
        tokenPrices: ctrl.flags.tokenPrices
      })
    )

    await ctrl.setMaxPrivacy(true)

    expect(updates).toEqual([{ maxPrivacy: true, newFeaturesOff: true, tokenPrices: false }])
  })
})
