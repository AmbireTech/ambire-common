import { describe, expect, jest, test } from '@jest/globals'
import { makeMainController } from '@test/helpers/mainController'

import { maxPrivacyFeatureFlags } from '../../consts/featureFlags'
import { ETHEREUM_CHAIN_ID } from '../../consts/networks'

describe('MainController max privacy', () => {
  test('turning it on leaves only Ethereum and turns every flag and swap provider off', async () => {
    const { mainCtrl } = await makeMainController()
    expect(mainCtrl.networks.networks.length).toBeGreaterThan(1)

    await mainCtrl.setMaxPrivacy(true)

    expect(mainCtrl.featureFlags.maxPrivacy).toBe(true)
    expect(mainCtrl.featureFlags.flags).toEqual(maxPrivacyFeatureFlags)
    expect(mainCtrl.networks.networks.map(({ chainId }) => chainId)).toEqual([ETHEREUM_CHAIN_ID])
    expect(mainCtrl.swapAndBridge.getDisabledSwapProviderIds().sort()).toEqual(
      mainCtrl.swapAndBridge.swapProviders.map(({ id }) => id).sort()
    )
  })

  test('turning it on turns Ethereum back on', async () => {
    const { mainCtrl } = await makeMainController()
    await mainCtrl.networks.updateNetwork({ disabled: true }, ETHEREUM_CHAIN_ID)

    await mainCtrl.setMaxPrivacy(true)

    expect(mainCtrl.networks.networks.map(({ chainId }) => chainId)).toEqual([ETHEREUM_CHAIN_ID])
  })

  test('turning it off turns the swap providers back on, but leaves the networks as they are', async () => {
    const { mainCtrl } = await makeMainController()

    await mainCtrl.setMaxPrivacy(true)
    await mainCtrl.setMaxPrivacy(false)

    expect(mainCtrl.featureFlags.maxPrivacy).toBe(false)
    expect(mainCtrl.swapAndBridge.getDisabledSwapProviderIds()).toEqual([])
    // A network that is off stays off until the user turns it on
    expect(mainCtrl.networks.networks.map(({ chainId }) => chainId)).toEqual([ETHEREUM_CHAIN_ID])
  })

  test('stays on when the user turns a network or a swap provider back on', async () => {
    const { mainCtrl } = await makeMainController()
    await mainCtrl.setMaxPrivacy(true)
    const [otherNetwork] = mainCtrl.networks.disabledNetworks

    await mainCtrl.networks.updateNetwork({ disabled: false }, otherNetwork!.chainId)
    await mainCtrl.swapAndBridge.setSwapProviderEnabled(
      mainCtrl.swapAndBridge.swapProviders[0]!.id,
      true
    )

    expect(mainCtrl.featureFlags.maxPrivacy).toBe(true)
  })

  test('does not wait for Swap & Bridge to refresh for the swap providers it turns on', async () => {
    const { mainCtrl } = await makeMainController()
    await mainCtrl.setMaxPrivacy(true)
    // A refresh that never ends, like a slow request to the swap providers
    jest
      .spyOn(mainCtrl.swapAndBridge, 'updateQuote')
      .mockImplementation(() => new Promise(() => {}))

    await mainCtrl.setMaxPrivacy(false)

    expect(mainCtrl.featureFlags.maxPrivacy).toBe(false)
    expect(mainCtrl.swapAndBridge.getDisabledSwapProviderIds()).toEqual([])
    expect(mainCtrl.statuses.setMaxPrivacy).toBe('INITIAL')
  })
})
