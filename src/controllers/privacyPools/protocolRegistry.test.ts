import { JsonRpcProvider } from 'ethers'

import { describe, expect, jest, test } from '@jest/globals'
import type { Storage } from '@kohaku-eth/plugins'

import {
  PrivacyPoolsPlugin,
  PrivacyPoolsPluginFactory,
  PrivacyPoolsPluginHandle
} from '../../libs/privacyPools/plugin'
import { LockGeneration, PrivacyPoolsContext } from './context'
import { PrivacyPoolsProtocolRegistry } from './protocolRegistry'

const CHAIN_ID = '1'
const SEED_ID = 'seed-a'

const createContext = (storedState: string | null = null) => {
  const chainStorage = {
    get: jest.fn(async () => storedState),
    set: jest.fn(async () => {})
  } as unknown as Storage
  const providers = {
    providers: { [CHAIN_ID]: new JsonRpcProvider('http://localhost:1', 1, { staticNetwork: true }) }
  }
  const ctx = {
    providers,
    chainStorage,
    fetch: jest.fn(),
    keystore: { derivePrivacyKey: jest.fn() },
    lock: new LockGeneration(),
    emitError: jest.fn(),
    emitUpdate: jest.fn()
  } as unknown as PrivacyPoolsContext

  return { ctx, providers }
}

const createFactory = () => {
  const handles: (PrivacyPoolsPluginHandle & { usable: boolean; dispose: jest.Mock })[] = []
  const factory = jest.fn<PrivacyPoolsPluginFactory>(async () => {
    const handle = {
      plugin: {} as PrivacyPoolsPlugin,
      isSagaHydrated: false,
      usable: true,
      isUsable: () => handle.usable,
      dispose: jest.fn()
    }
    handles.push(handle)

    return handle
  })

  return { factory, handles }
}

describe('PrivacyPoolsProtocolRegistry', () => {
  test('builds a plugin with the injected factory and keeps it for the chain and phrase', async () => {
    const { ctx } = createContext()
    const { factory } = createFactory()
    const registry = new PrivacyPoolsProtocolRegistry(ctx, factory)

    const plugin = await registry.getProtocol(CHAIN_ID, SEED_ID)

    expect(await registry.getProtocol(CHAIN_ID, SEED_ID)).toBe(plugin)
    expect(factory).toHaveBeenCalledTimes(1)
    const [{ config, chainStorage, canUseSaga }] = factory.mock.calls[0]!
    expect(config.chainId).toBe(1n)
    expect(chainStorage).toBe(ctx.chainStorage)
    // Nothing stored for the chain yet, so its history comes from the CDN
    expect(canUseSaga).toBe(true)
  })

  test('reads a chain with a stored state from the provider, not the CDN', async () => {
    const { ctx } = createContext('{"stored":true}')
    const { factory } = createFactory()
    const registry = new PrivacyPoolsProtocolRegistry(ctx, factory)

    await registry.getProtocol(CHAIN_ID, SEED_ID)

    expect(factory.mock.calls[0]![0].canUseSaga).toBe(false)
  })

  test('builds the plugin again once it can no longer be called, and frees the old one', async () => {
    const { ctx } = createContext()
    const { factory, handles } = createFactory()
    const registry = new PrivacyPoolsProtocolRegistry(ctx, factory)

    const first = await registry.getProtocol(CHAIN_ID, SEED_ID)
    handles[0]!.usable = false
    const second = await registry.getProtocol(CHAIN_ID, SEED_ID)

    expect(second).not.toBe(first)
    expect(factory).toHaveBeenCalledTimes(2)
    expect(handles[0]!.dispose).toHaveBeenCalledTimes(1)
    expect(handles[1]!.dispose).not.toHaveBeenCalled()
  })

  test('frees the plugins it drops on a lock or a removed phrase', async () => {
    const { ctx } = createContext()
    const { factory, handles } = createFactory()
    const registry = new PrivacyPoolsProtocolRegistry(ctx, factory)

    await registry.getProtocol(CHAIN_ID, SEED_ID)
    await registry.getProtocol(CHAIN_ID, 'seed-b')
    registry.forgetSeed(SEED_ID)
    expect(handles[0]!.dispose).toHaveBeenCalledTimes(1)
    expect(handles[1]!.dispose).not.toHaveBeenCalled()

    registry.clear()
    expect(handles[1]!.dispose).toHaveBeenCalledTimes(1)
    expect(registry.hasPhraseDerivedState()).toBe(false)
  })

  test('drops the plugins of a replaced provider without freeing them, as a call may still run', async () => {
    const { ctx, providers } = createContext()
    const { factory, handles } = createFactory()
    const registry = new PrivacyPoolsProtocolRegistry(ctx, factory)

    const stale = await registry.getProtocol(CHAIN_ID, SEED_ID)
    providers.providers[CHAIN_ID] = new JsonRpcProvider('http://localhost:2', 1, {
      staticNetwork: true
    })
    registry.dropStaleProviders()

    expect(handles[0]!.dispose).not.toHaveBeenCalled()
    expect(await registry.getProtocol(CHAIN_ID, SEED_ID)).not.toBe(stale)
  })

  test('drops the plugins that read the CDN once the chain is synced, without freeing them', async () => {
    const { ctx } = createContext()
    const { factory, handles } = createFactory()
    factory.mockImplementationOnce(async () => {
      const handle = {
        plugin: {} as PrivacyPoolsPlugin,
        isSagaHydrated: true,
        usable: true,
        isUsable: () => true,
        dispose: jest.fn()
      }
      handles.push(handle)
      return handle
    })
    const registry = new PrivacyPoolsProtocolRegistry(ctx, factory)

    const hydrated = await registry.getProtocol(CHAIN_ID, SEED_ID)
    registry.markChainSynced(CHAIN_ID)

    // The sync that synced it reads the account's history from it next
    expect(handles[0]!.dispose).not.toHaveBeenCalled()
    expect(await registry.getProtocol(CHAIN_ID, SEED_ID)).not.toBe(hydrated)
  })

  test('builds one plugin for callers that ask at once', async () => {
    const { ctx } = createContext()
    const { factory } = createFactory()
    const registry = new PrivacyPoolsProtocolRegistry(ctx, factory)

    const [first, second] = await Promise.all([
      registry.getProtocol(CHAIN_ID, SEED_ID),
      registry.getProtocol(CHAIN_ID, SEED_ID)
    ])

    expect(second).toBe(first)
    expect(factory).toHaveBeenCalledTimes(1)
  })

  test('frees a plugin whose phrase is forgotten or locked while it is built', async () => {
    const { ctx } = createContext()
    const { factory, handles } = createFactory()
    const registry = new PrivacyPoolsProtocolRegistry(ctx, factory)

    const forgotten = registry.getProtocol(CHAIN_ID, SEED_ID)
    registry.forgetSeed(SEED_ID)
    await expect(forgotten).rejects.toThrow('dropped while it was built')
    expect(handles[0]!.dispose).toHaveBeenCalledTimes(1)

    const locked = registry.getProtocol(CHAIN_ID, SEED_ID)
    registry.clear()
    await expect(locked).rejects.toThrow('dropped while it was built')
    expect(handles[1]!.dispose).toHaveBeenCalledTimes(1)
    expect(registry.hasPhraseDerivedState()).toBe(false)

    // The next caller builds it anew
    await registry.getProtocol(CHAIN_ID, SEED_ID)
    expect(factory).toHaveBeenCalledTimes(3)
    expect(handles[2]!.dispose).not.toHaveBeenCalled()
  })

  test('lets the factory free what its plugins left once they are all dropped on a lock', async () => {
    const { ctx } = createContext()
    const { factory, handles } = createFactory()
    const clear = jest.fn(() => {
      // Called after the plugins are freed
      expect(handles[1]!.dispose).toHaveBeenCalledTimes(1)
    })
    const registry = new PrivacyPoolsProtocolRegistry(ctx, Object.assign(factory, { clear }))

    await registry.getProtocol(CHAIN_ID, SEED_ID)
    registry.forgetSeed(SEED_ID)
    expect(clear).not.toHaveBeenCalled()

    await registry.getProtocol(CHAIN_ID, SEED_ID)
    registry.clear()
    expect(clear).toHaveBeenCalledTimes(1)
  })
})
