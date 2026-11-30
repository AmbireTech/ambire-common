import { jest } from '@jest/globals'

import { FeatureFlags } from '../../src/consts/featureFlags'
import { FeatureFlagsController } from '../../src/controllers/featureFlags/featureFlags'
import type { IStorageController } from '../../src/interfaces/storage'

/**
 * A storage whose read of the saved feature flags stays pending until `releaseRead` is called.
 * It lets a test check what happens while the saved flags are still loading.
 */
export const makeStorageWithSlowFlags = (savedFlags: object | null) => {
  let releaseRead: () => void = () => {}
  const readReleased = new Promise<void>((resolve) => {
    releaseRead = resolve
  })

  const storage = {
    get: jest.fn(async () => {
      await readReleased
      return savedFlags
    }),
    set: jest.fn(async () => {})
  } as unknown as IStorageController

  return { storage, releaseRead }
}

/**
 * Creates a `FeatureFlagsController` that has loaded the given flags as the saved choices of the
 * user, the way the apps get them.
 */
export const makeFeatureFlagsWithSavedFlags = async (
  flags: Partial<FeatureFlags>,
  storage: IStorageController
) => {
  await storage.set('flags', flags)
  const featureFlags = new FeatureFlagsController(storage)
  await featureFlags.initialLoadPromise

  return featureFlags
}
