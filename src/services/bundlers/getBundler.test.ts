import { describe, expect, test } from '@jest/globals'

import { BICONOMY, CUSTOM, PIMLICO } from '../../consts/bundlers'
import { networks } from '../../consts/networks'
import { Erc4337settings, Network } from '../../interfaces/network'
import { getAvailableBundlerNames } from './getBundler'

const base = networks.find((n) => n.chainId === 8453n)!

const withErc4337 = (erc4337: Partial<Erc4337settings>, customBundlerUrl?: string): Network => ({
  ...base,
  erc4337: { enabled: false, hasPaymaster: false, ...erc4337 },
  customBundlerUrl
})

describe('getAvailableBundlerNames', () => {
  test('lists the bundlers of a network our bundlers support', () => {
    expect(
      getAvailableBundlerNames(
        withErc4337({ enabled: true, hasBundlerSupport: true, bundlers: [PIMLICO, BICONOMY] })
      )
    ).toEqual([PIMLICO, BICONOMY])
  })

  test('lists the default bundler when the network lists none', () => {
    expect(
      getAvailableBundlerNames(withErc4337({ enabled: true, hasBundlerSupport: true }))
    ).toEqual([PIMLICO])
  })

  test('lists none on a network our bundlers do not support', () => {
    expect(
      getAvailableBundlerNames(
        withErc4337({ enabled: false, hasBundlerSupport: false, bundlers: [PIMLICO] })
      )
    ).toEqual([])
  })

  test('lists only the bundler URL set by the user, even where our bundlers do not support the network', () => {
    expect(
      getAvailableBundlerNames(
        withErc4337(
          { hasBundlerSupport: false, bundlers: [PIMLICO] },
          'https://bundler.example.com'
        )
      )
    ).toEqual([CUSTOM])
  })

  test('decides by `enabled` on a network saved without the bundler support', () => {
    expect(getAvailableBundlerNames(withErc4337({ enabled: true }))).toEqual([PIMLICO])
    expect(getAvailableBundlerNames(withErc4337({ enabled: false }))).toEqual([])
  })
})
