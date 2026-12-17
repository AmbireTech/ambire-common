import { describe, expect, test } from '@jest/globals'

import { Erc4337settings } from '../../interfaces/network'
import { canUseBundler, isBundlerAvailable, NetworkBundlerSettings } from './bundlerAvailability'

const withErc4337 = (
  erc4337: Partial<Erc4337settings>,
  customBundlerUrl?: string
): NetworkBundlerSettings => ({
  erc4337: { enabled: false, hasPaymaster: false, ...erc4337 },
  customBundlerUrl
})

describe('isBundlerAvailable', () => {
  test('is available where our bundlers support the network', () => {
    expect(isBundlerAvailable(withErc4337({ enabled: true, hasBundlerSupport: true }))).toBe(true)
  })

  test('is not available where our bundlers do not support the network', () => {
    expect(isBundlerAvailable(withErc4337({ enabled: false, hasBundlerSupport: false }))).toBe(
      false
    )
  })

  test('the bundler support decides over a stale `enabled`', () => {
    expect(isBundlerAvailable(withErc4337({ enabled: true, hasBundlerSupport: false }))).toBe(false)
    expect(isBundlerAvailable(withErc4337({ enabled: false, hasBundlerSupport: true }))).toBe(true)
  })

  test('falls back to `enabled` for networks saved without the bundler support', () => {
    expect(isBundlerAvailable(withErc4337({ enabled: true }))).toBe(true)
    expect(isBundlerAvailable(withErc4337({ enabled: false }))).toBe(false)
  })

  test('a bundler URL set by the user counts, even where our bundlers do not support the network', () => {
    expect(
      isBundlerAvailable(withErc4337({ hasBundlerSupport: false }, 'https://bundler.example.com'))
    ).toBe(true)
  })

  test('an empty bundler URL does not count', () => {
    expect(isBundlerAvailable(withErc4337({ hasBundlerSupport: false }, ''))).toBe(false)
    expect(isBundlerAvailable(withErc4337({ hasBundlerSupport: false }, '   '))).toBe(false)
  })
})

describe('canUseBundler', () => {
  const networkWithBundler = withErc4337({ enabled: true, hasBundlerSupport: true })
  const networkWithoutBundler = withErc4337({ enabled: false, hasBundlerSupport: false })
  const networkWithCustomBundler = withErc4337(
    { hasBundlerSupport: false },
    'https://bundler.example.com'
  )

  test('can be used when ERC-4337 is on and the network has a bundler', () => {
    expect(canUseBundler(networkWithBundler, true)).toBe(true)
    expect(canUseBundler(networkWithCustomBundler, true)).toBe(true)
  })

  test('cannot be used on a network without a bundler', () => {
    expect(canUseBundler(networkWithoutBundler, true)).toBe(false)
  })

  test('cannot be used when the user opted out of ERC-4337, even through their own bundler', () => {
    expect(canUseBundler(networkWithBundler, false)).toBe(false)
    expect(canUseBundler(networkWithCustomBundler, false)).toBe(false)
    expect(canUseBundler(withErc4337({ enabled: true }), false)).toBe(false)
  })
})
