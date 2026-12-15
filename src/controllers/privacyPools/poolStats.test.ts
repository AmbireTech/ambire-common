import { describe, expect, jest, test } from '@jest/globals'
import type { Storage } from '@kohaku-eth/plugins'

import { PrivacyPoolsChainConfig } from '../../interfaces/privacyPools'
import { PrivacyPoolsChainPools } from '../../libs/privacyPools/poolStats'
import { PrivacyPoolsContext } from './context'
import { PrivacyPoolsPoolStatsReader } from './poolStats'

const createContext = (storedState: string | null) =>
  ({
    chainStorage: {
      get: jest.fn(async () => storedState),
      set: jest.fn(async () => {})
    } as unknown as Storage
  }) as unknown as PrivacyPoolsContext

describe('PrivacyPoolsPoolStatsReader', () => {
  test('reads the pools where the plugins run when the platform can, without the stored state', async () => {
    const ctx = createContext('{"stored":true}')
    const pools: PrivacyPoolsChainPools = { statsByToken: {}, poolCovers: {} }
    const readElsewhere = jest.fn(async (config: PrivacyPoolsChainConfig) =>
      config.chainId === 1n ? pools : null
    )
    const reader = new PrivacyPoolsPoolStatsReader(ctx, readElsewhere)

    expect(await reader.read('1')).toBe(pools)
    // The chain's config as this context knows it, which the platform need not have
    expect(readElsewhere).toHaveBeenCalledWith(expect.objectContaining({ chainId: 1n }))
    expect(ctx.chainStorage.get).not.toHaveBeenCalled()
  })

  test('reads the stored state in this context otherwise, with none before the first sync', async () => {
    const ctx = createContext(null)
    const reader = new PrivacyPoolsPoolStatsReader(ctx)

    expect(await reader.read('1')).toBeNull()
    expect(ctx.chainStorage.get).toHaveBeenCalledTimes(1)
  })
})
