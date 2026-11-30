import { describe, expect, test } from '@jest/globals'
import { makeMainController } from '@test/helpers/mainController'

import { DEFAULT_MAIN_CONTROLLER_OPTIONS } from '../../consts/mainControllerOptions'
import { MainController } from './main'

type MainControllerProps = ConstructorParameters<typeof MainController>[0]

describe('MainController feature flags and options', () => {
  test('callers cannot set the starting feature flags', () => {
    // @ts-expect-error The props have no `featureFlags`: the flags are the saved choices of the user
    const featureFlags: MainControllerProps['featureFlags'] = {}

    expect(featureFlags).toEqual({})
  })

  test('the flags are the saved choices of the user', async () => {
    const { mainCtrl } = await makeMainController(undefined, {
      overrides: { featureFlags: { gasTank: false } }
    })

    expect(mainCtrl.featureFlags.isFeatureEnabled('gasTank')).toBe(false)
    // The flags it did not save keep their defaults
    expect(mainCtrl.featureFlags.isFeatureEnabled('tokenPrices')).toBe(true)
  })

  test('the options are not feature flags', async () => {
    const { mainCtrl } = await makeMainController()

    Object.keys(DEFAULT_MAIN_CONTROLLER_OPTIONS).forEach((option) =>
      expect(mainCtrl.featureFlags.flags).not.toHaveProperty(option)
    )
  })

  test('creates the controllers that the options turn on', async () => {
    const { mainCtrl: withDefaults } = await makeMainController()
    const { mainCtrl: withoutEmailVault } = await makeMainController(undefined, {
      overrides: { options: { withEmailVaultController: false } }
    })

    expect(withDefaults.emailVault).toBeDefined()
    expect(withoutEmailVault.emailVault).toBeUndefined()
  })
})
