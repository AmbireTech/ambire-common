import { toBeHex } from 'ethers'

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { AMBIRE_ACCOUNT_FACTORY, SINGLETON } from '../../consts/deploy'
import { networks as predefinedNetworks } from '../../consts/networks'
import { Fetch } from '../../interfaces/fetch'
import { Network, NetworkInfo, NetworkInfoLoading, RelayerNetwork } from '../../interfaces/network'
import { RPCProvider } from '../../interfaces/provider'
import { getRpcProvider } from '../../services/provider'
import wait from '../../utils/wait'
import {
  fetchNetworkPriceIds,
  getAccountNetworks,
  getFeaturesByNetworkProperties,
  getLoadingNetworkInfo,
  getNetworkInfo,
  getNetworksUpdatedWithRelayerNetworks,
  getStateOverrideSupport,
  getSupportedNetworks,
  getValidNetworks,
  isNetworkInfoPending,
  sanityCheckImportantNetworkProperties
} from './networks'

import type { Account, AccountOnchainState, AccountStates } from '../../interfaces/account'
const getByKey = <T>(record: Record<string, T>, key: string): T => {
  const value = record[key]
  if (value === undefined) throw new Error(`Missing test fixture for key ${key}`)

  return value
}

describe('Networks lib', () => {
  describe('State override support', () => {
    test('returns false for Etherlink', async () => {
      const provider = getRpcProvider(['https://rpc.ankr.com/etherlink_mainnet'], 42793n)

      try {
        await expect(getStateOverrideSupport(provider)).resolves.toBe(false)
      } finally {
        provider.destroy()
      }
    }, 30000)

    test('returns true for Ethereum', async () => {
      const provider = getRpcProvider(['https://ethereum-rpc.publicnode.com'], 1n)

      try {
        await expect(getStateOverrideSupport(provider)).resolves.toBe(true)
      } finally {
        provider.destroy()
      }
    }, 30000)

    test('returns false when the RPC rejects the call', async () => {
      const provider = {
        send: jest.fn<() => Promise<string>>().mockRejectedValue(new Error('unsupported'))
      } as unknown as RPCProvider

      await expect(getStateOverrideSupport(provider)).resolves.toBe(false)
    })

    test('returns false for an unexpected successful response', async () => {
      const provider = {
        send: jest.fn<() => Promise<string>>().mockResolvedValue('0x1')
      } as unknown as RPCProvider

      await expect(getStateOverrideSupport(provider)).resolves.toBe(false)
    })
  })

  describe('Network features', () => {
    test('should check if valid messages for smart account support get shown depending on the network properties', async () => {
      const networkInfo: NetworkInfo = {
        chainId: 1n,
        isSAEnabled: false,
        hasSingleton: true,
        isOptimistic: false,
        rpcNoStateOverride: false,
        erc4337: { enabled: true, hasPaymaster: true },
        areContractsDeployed: true,
        feeOptions: { is1559: true },
        platformId: 'ethereum',
        nativeAssetId: 'ethereum',
        flagged: false
      }
      const results = getFeaturesByNetworkProperties(networkInfo, network)
      const saSupport = results.find((sup) => sup.id === 'saSupport')
      expect(saSupport?.msg).toBe(
        'We were unable to detect Smart Account support on the network with the provided RPC. Try choosing a different RPC.'
      )

      networkInfo.hasSingleton = false
      const results2 = getFeaturesByNetworkProperties(networkInfo, network)
      const saSupport2 = results2.find((sup) => sup.id === 'saSupport')
      expect(saSupport2?.msg).toBe(
        "Unfortunately, this network doesn't support Smart Accounts. It can be used only with EOA accounts."
      )
    })

    describe('Smart account support does not depend on bundler support', () => {
      const getSaSupport = (erc4337: NetworkInfo['erc4337']) =>
        getFeaturesByNetworkProperties(
          {
            chainId: 1n,
            isSAEnabled: true,
            hasSingleton: true,
            isOptimistic: false,
            rpcNoStateOverride: false,
            erc4337,
            areContractsDeployed: true,
            feeOptions: { is1559: true },
            platformId: 'ethereum',
            nativeAssetId: 'ethereum',
            flagged: false
          },
          network
        ).find((feature) => feature.id === 'saSupport')

      test('is supported with a bundler, via ERC-4337', () => {
        expect(
          getSaSupport({ enabled: false, hasPaymaster: true, hasBundlerSupport: true })
        ).toMatchObject({
          level: 'success',
          title: 'Ambire Smart Accounts via ERC-4337 (Account Abstraction)'
        })
      })

      test('is supported without a bundler, just not via ERC-4337', () => {
        const withoutBundler = [
          getSaSupport({ enabled: true, hasPaymaster: true, hasBundlerSupport: false }),
          // saved before bundler support was stored
          getSaSupport({ enabled: false, hasPaymaster: true })
        ]

        withoutBundler.forEach((saSupport) => {
          expect(saSupport).toMatchObject({ level: 'success', title: 'Ambire Smart Accounts' })
        })
      })

      test('is not supported when the smart account check fails, even with a bundler', () => {
        expect(
          getFeaturesByNetworkProperties(
            {
              chainId: 1n,
              isSAEnabled: false,
              hasSingleton: true,
              isOptimistic: false,
              rpcNoStateOverride: false,
              erc4337: { enabled: true, hasPaymaster: true, hasBundlerSupport: true },
              areContractsDeployed: true,
              feeOptions: { is1559: true },
              platformId: 'ethereum',
              nativeAssetId: 'ethereum',
              flagged: false
            },
            network
          ).find((feature) => feature.id === 'saSupport')
        ).toMatchObject({ level: 'danger', title: 'Smart contract wallets are not supported' })
      })
    })

    describe('Token prices', () => {
      const networkInfo: NetworkInfo = {
        chainId: 1n,
        isSAEnabled: true,
        hasSingleton: true,
        isOptimistic: false,
        rpcNoStateOverride: false,
        erc4337: { enabled: true, hasPaymaster: true },
        areContractsDeployed: true,
        feeOptions: { is1559: true },
        platformId: 'ethereum',
        nativeAssetId: 'ethereum',
        flagged: false
      }
      const getPricesFeature = (...args: Parameters<typeof getFeaturesByNetworkProperties>) =>
        getFeaturesByNetworkProperties(...args).find((feature) => feature.id === 'prices')

      test('are reported as supported when the network has price ids', () => {
        expect(getPricesFeature(networkInfo, network)?.level).toBe('success')
      })

      test('are reported as unsupported when the network has no price ids', () => {
        const pricesFeature = getPricesFeature(
          { ...networkInfo, platformId: '', nativeAssetId: '' },
          network
        )

        expect(pricesFeature?.level).toBe('danger')
        expect(pricesFeature?.msg).toContain("don't support this network yet")
      })

      test('are reported as turned off when opted out, regardless of network support', () => {
        const withPriceIds = getPricesFeature(networkInfo, network, false)
        const withoutPriceIds = getPricesFeature(
          { ...networkInfo, platformId: '', nativeAssetId: '' },
          network,
          false
        )
        const stillLoading = getPricesFeature(
          { ...networkInfo, platformId: 'LOADING', nativeAssetId: 'LOADING' },
          network,
          false
        )

        ;[withPriceIds, withoutPriceIds, stillLoading].forEach((pricesFeature) => {
          expect(pricesFeature?.level).toBe('warning')
          expect(pricesFeature?.msg).toContain('turned off in your privacy settings')
        })
      })

      test('the RPC error still takes priority over the opt-out', () => {
        expect(
          getFeaturesByNetworkProperties({ ...networkInfo, flagged: true }, network, false).map(
            (feature) => feature.id
          )
        ).toEqual(['flagged'])
      })
    })
  })

  describe('fetchNetworkPriceIds', () => {
    const respondWith = (body: unknown) =>
      jest.fn(async () => ({ status: 200, json: async () => body })) as unknown as Fetch

    test('returns the ids the price API knows the network by', async () => {
      const fetch = respondWith({ platformId: 'some-platform', nativeAssetId: 'some-asset' })

      expect(await fetchNetworkPriceIds(fetch, 424242n)).toEqual({
        platformId: 'some-platform',
        nativeAssetId: 'some-asset'
      })
      expect(fetch).toHaveBeenCalledWith(
        'https://cena.ambire.com/api/v3/platform/424242',
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
    })

    test('returns null when the price API does not support the network', async () => {
      expect(await fetchNetworkPriceIds(respondWith({ error: 'not found' }), 424242n)).toBe(null)
    })

    test('returns null and aborts the request when the price API does not respond in time', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
      let signal: AbortSignal | undefined
      // Accepts the request, but never responds
      const fetch = jest.fn((_url: string, init?: { signal?: AbortSignal }) => {
        signal = init?.signal
        return new Promise(() => {})
      }) as unknown as Fetch

      try {
        expect(await fetchNetworkPriceIds(fetch, 424242n, 10)).toBe(null)
        expect(signal?.aborted).toBe(true)
        expect(consoleErrorSpy).toHaveBeenCalled()
      } finally {
        consoleErrorSpy.mockRestore()
      }
    })

    test('returns null and logs the error when the request fails', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
      const fetch = jest.fn(async () => {
        throw new Error('offline')
      }) as unknown as Fetch

      try {
        expect(await fetchNetworkPriceIds(fetch, 424242n)).toBe(null)
        expect(consoleErrorSpy).toHaveBeenCalled()
      } finally {
        consoleErrorSpy.mockRestore()
      }
    })
  })
  describe('getNetworksUpdatedWithRelayerNetworks works', () => {
    it('Only predefined networks are stored and so all new relayer networks should be added', () => {
      const { mergedNetworks: result } = getNetworksUpdatedWithRelayerNetworks(
        networksObj,
        MOCK_RELAYER_NETWORKS
      )
      const network2 = getByKey(result, '2')
      const network3 = getByKey(result, '3')

      expect(result).toHaveProperty('2')
      expect(network2.chainId).toBe(2n)
      expect(network2.predefined).toBe(false)
      expect(network2.disabled).toBe(true)

      expect(result).toHaveProperty('3')
      expect(network3.chainId).toBe(3n)
      expect(network3.predefined).toBe(true)
      expect(network3.disabled).toBe(false)
    })
    describe('disabledByDefault works as expected', () => {
      it('If the network is not stored, it should be added as disabled', () => {
        const { mergedNetworks: result } = getNetworksUpdatedWithRelayerNetworks(
          networksObj,
          MOCK_RELAYER_NETWORKS
        )
        const network2 = getByKey(result, '2')

        expect(result).toHaveProperty('2')
        expect(network2.disabled).toBe(true)
      })
      it('If the network is stored and enabled, it should remain enabled', () => {
        const relayerNetworksClone = structuredClone(MOCK_RELAYER_NETWORKS)
        getByKey(relayerNetworksClone, '1').disabledByDefault = true
        const { mergedNetworks: result } = getNetworksUpdatedWithRelayerNetworks(
          networksObj,
          relayerNetworksClone
        )
        const network1 = getByKey(result, '1')

        expect(result).toHaveProperty('1')
        expect(network1.disabled).toBeFalsy()
        expect(network1.predefinedConfigVersion).toBe(3)
      })
    })
    it('The stored network should be updated if predefinedConfigVersion is higher in the relayer network', () => {
      const { mergedNetworks: result1 } = getNetworksUpdatedWithRelayerNetworks(
        networksObj,
        MOCK_RELAYER_NETWORKS
      )
      const network1BeforeUpdate = getByKey(result1, '1')

      expect(result1).toHaveProperty('1')
      expect(network1BeforeUpdate.predefinedConfigVersion).toBe(3)
      expect(network1BeforeUpdate.erc4337.defaultBundler).not.toBe('gelatov2')

      const relayerNetworksClone = structuredClone(MOCK_RELAYER_NETWORKS)
      const relayerNetwork1 = getByKey(relayerNetworksClone, '1')
      relayerNetwork1.predefinedConfigVersion = 4
      relayerNetwork1.smartAccounts!.erc4337.defaultBundler = 'gelatov2'

      const { mergedNetworks: result2 } = getNetworksUpdatedWithRelayerNetworks(
        result1,
        relayerNetworksClone
      )
      const network1AfterUpdate = getByKey(result2, '1')

      expect(result2).toHaveProperty('1')
      expect(network1AfterUpdate.predefinedConfigVersion).toBe(4)
      expect(network1AfterUpdate.erc4337.defaultBundler).toBe('gelatov2')
      expect(network1AfterUpdate.disabled).toBeFalsy()
    })
    it('Even if predefinedConfigVersion is the same or lower, some properties of the stored network should be updated', () => {
      const { mergedNetworks: result1 } = getNetworksUpdatedWithRelayerNetworks(
        networksObj,
        MOCK_RELAYER_NETWORKS
      )
      const network1BeforeUpdate = getByKey(result1, '1')

      expect(result1).toHaveProperty('1')
      expect(network1BeforeUpdate.rpcUrls).toEqual(getByKey(networksObj, '1').rpcUrls)
      expect(network1BeforeUpdate.iconUrls).toEqual(['1', '2'])
      expect(network1BeforeUpdate.predefined).toBe(true)
      expect(network1BeforeUpdate.feeOptions.is1559).toBe(true)

      const relayerNetworksClone = structuredClone(MOCK_RELAYER_NETWORKS)
      const relayerNetwork1 = getByKey(relayerNetworksClone, '1')
      relayerNetwork1.rpcUrls = ['https://new-rpc-url.com']
      relayerNetwork1.iconUrls = ['https://new-icon-url.com']
      relayerNetwork1.refreshInterval = 1000
      // This property shouldn't be updated as predefinedConfigVersion is the same
      relayerNetwork1.feeOptions.is1559 = false

      const { mergedNetworks: result2 } = getNetworksUpdatedWithRelayerNetworks(
        result1,
        relayerNetworksClone
      )
      const network1AfterUpdate = getByKey(result2, '1')

      expect(result2).toHaveProperty('1')
      // Rpc urls are added to the existing ones
      expect(network1AfterUpdate.rpcUrls).toEqual([
        'https://new-rpc-url.com',
        'https://invictus.ambire.com/ethereum'
      ])
      // Icon urls are replaced
      expect(network1AfterUpdate.iconUrls).toEqual(['https://new-icon-url.com'])
      expect(network1AfterUpdate.refreshInterval).toBe(1000)
      expect(network1AfterUpdate.predefined).toBe(true)
      // Fee options are not updated as predefinedConfigVersion is the same
      expect(network1AfterUpdate.feeOptions.is1559).toBe(true)
    })
    it("Unnecessary properties from the relayer network shouldn't be stored", () => {
      const { mergedNetworks: result } = getNetworksUpdatedWithRelayerNetworks(
        networksObj,
        MOCK_RELAYER_NETWORKS
      )
      const ethereum = getByKey(result, '1')

      expect(ethereum).not.toHaveProperty('disabledByDefault')
      expect(ethereum).not.toHaveProperty('smartAccounts')
      expect(ethereum).not.toHaveProperty('ambireId')
      expect(ethereum).toHaveProperty('predefinedConfigVersion', 3)
      expect(ethereum.chainId).toBe(1n)
    })
    it('If a predefined network is removed by the relayer, some of its properties should be updated', () => {
      const relayerNetworksClone = structuredClone(MOCK_RELAYER_NETWORKS)
      const relayerNetwork2 = getByKey(relayerNetworksClone, '2')

      relayerNetwork2.predefinedConfigVersion = 1
      relayerNetwork2.disabledByDefault = false

      const { mergedNetworks: result1 } = getNetworksUpdatedWithRelayerNetworks(
        networksObj,
        relayerNetworksClone
      )
      const network2BeforeUpdate = getByKey(result1, '2')

      expect(result1).toHaveProperty('2')
      expect(network2BeforeUpdate.predefined).toBe(true)

      delete relayerNetworksClone['2']

      const { mergedNetworks: result2 } = getNetworksUpdatedWithRelayerNetworks(
        result1,
        relayerNetworksClone
      )
      const network2AfterUpdate = getByKey(result2, '2')

      expect(result2).toHaveProperty('2')
      expect(network2AfterUpdate.predefined).toBe(false)
    })
    it('Disabled networks remain disabled despite updates from the relayer', () => {
      const { mergedNetworks: result1 } = getNetworksUpdatedWithRelayerNetworks(
        networksObj,
        MOCK_RELAYER_NETWORKS
      )
      const network2BeforeUpdate = getByKey(result1, '2')

      expect(result1).toHaveProperty('2')
      expect(network2BeforeUpdate.disabled).toBe(true)

      const relayerNetworksClone = structuredClone(MOCK_RELAYER_NETWORKS)
      const relayerNetwork2 = getByKey(relayerNetworksClone, '2')

      relayerNetwork2.predefinedConfigVersion = 2
      relayerNetwork2.disabledByDefault = false

      const { mergedNetworks: result2 } = getNetworksUpdatedWithRelayerNetworks(
        result1,
        relayerNetworksClone
      )
      const network2AfterUpdate = getByKey(result2, '2')

      expect(result2).toHaveProperty('2')
      expect(network2AfterUpdate.disabled).toBe(true)
      expect(network2AfterUpdate.predefinedConfigVersion).toBe(2)
    })
    it('An empty relayer networks object should not change the stored networks', () => {
      const { mergedNetworks: result1 } = getNetworksUpdatedWithRelayerNetworks(networksObj, {})

      expect(result1).toEqual(networksObj)
    })
    it("Custom networks (ones that aren't passed by the relayer) should not be affected", () => {
      const customNetwork: Network = {
        ...network,
        chainId: 999n,
        name: 'Custom Network',
        rpcUrls: ['https://custom-rpc.com'],
        selectedRpcUrl: 'https://custom-rpc.com',
        predefined: false
      }

      const { mergedNetworks: result1 } = getNetworksUpdatedWithRelayerNetworks(
        { ...networksObj, '999': customNetwork },
        MOCK_RELAYER_NETWORKS
      )
      const network999 = getByKey(result1, '999')

      expect(result1).toHaveProperty('999')
      expect(network999.chainId).toBe(999n)
      expect(network999.name).toBe('Custom Network')
      expect(network999.rpcUrls).toEqual(['https://custom-rpc.com'])
    })
    describe('the relayer never replaces an RPC the user picked', () => {
      const AMBIRE_RPC_URL = 'https://invictus.ambire.com/ethereum'
      const USER_RPC_URL = 'https://user-picked-rpc.com'
      const RELAYER_RPC_URL = 'https://new-relayer-rpc.com'
      // Ethereum's predefinedConfigVersion in MOCK_RELAYER_NETWORKS
      const CURRENT_CONFIG_VERSION = 3

      const sync = (
        networks: Record<string, Network>,
        relayerNetworks: Record<string, RelayerNetwork>
      ) => getNetworksUpdatedWithRelayerNetworks(networks, relayerNetworks).mergedNetworks

      /** The relayer config with `rpcUrl` as Ethereum's RPC, bumped to `predefinedConfigVersion` */
      const getRelayerConfig = (
        rpcUrl: string,
        predefinedConfigVersion: number,
        rpcSettings: Pick<RelayerNetwork, 'rpcNoStateOverride' | 'selectedRpcBatchCount'> = {}
      ) => {
        const relayerNetworks = structuredClone(MOCK_RELAYER_NETWORKS)
        const ethereum = getByKey(relayerNetworks, '1')
        ethereum.predefinedConfigVersion = predefinedConfigVersion
        ethereum.selectedRpcUrl = rpcUrl
        ethereum.rpcUrls = [rpcUrl]
        Object.assign(ethereum, rpcSettings)

        return relayerNetworks
      }

      /** The stored networks after the first sync, with the user on `rpcUrl` for Ethereum */
      const getNetworksWithRpc = (rpcUrl: string) => {
        const networks = sync(networksObj, MOCK_RELAYER_NETWORKS)
        getByKey(networks, '1').selectedRpcUrl = rpcUrl

        return networks
      }

      it('a version bump keeps the RPC the user picked and the settings measured on it', () => {
        const networks = getNetworksWithRpc(USER_RPC_URL)
        // The user's RPC can't override state, unlike the relayer's
        getByKey(networks, '1').rpcNoStateOverride = true

        const ethereum = getByKey(
          sync(
            networks,
            getRelayerConfig(RELAYER_RPC_URL, CURRENT_CONFIG_VERSION + 1, {
              rpcNoStateOverride: false
            })
          ),
          '1'
        )

        expect(ethereum.predefinedConfigVersion).toBe(CURRENT_CONFIG_VERSION + 1)
        expect(ethereum.selectedRpcUrl).toBe(USER_RPC_URL)
        expect(ethereum.rpcNoStateOverride).toBe(true)
        expect(ethereum.rpcUrls).toContain(RELAYER_RPC_URL)
      })
      it("a version bump switches the RPC and its settings when the user is on Ambire's RPC", () => {
        const ethereum = getByKey(
          sync(
            getNetworksWithRpc(AMBIRE_RPC_URL),
            getRelayerConfig(RELAYER_RPC_URL, CURRENT_CONFIG_VERSION + 1, {
              rpcNoStateOverride: true,
              selectedRpcBatchCount: 5
            })
          ),
          '1'
        )

        expect(ethereum.selectedRpcUrl).toBe(RELAYER_RPC_URL)
        expect(ethereum.suggestedRpcUrl).toBe(RELAYER_RPC_URL)
        expect(ethereum.rpcNoStateOverride).toBe(true)
        expect(ethereum.suggestedRpcBatchCount).toBe(5)
      })
      it("a sync that suggests the user's RPC doesn't let the next version bump replace it", () => {
        const suggestedUserRpc = sync(
          getNetworksWithRpc(USER_RPC_URL),
          getRelayerConfig(USER_RPC_URL, CURRENT_CONFIG_VERSION)
        )
        const bumped = sync(
          suggestedUserRpc,
          getRelayerConfig(RELAYER_RPC_URL, CURRENT_CONFIG_VERSION + 1)
        )

        expect(getByKey(bumped, '1').selectedRpcUrl).toBe(USER_RPC_URL)
      })
      it("a version bump that suggests the user's RPC doesn't let the next one replace it", () => {
        const suggestedUserRpc = sync(
          getNetworksWithRpc(USER_RPC_URL),
          getRelayerConfig(USER_RPC_URL, CURRENT_CONFIG_VERSION + 1)
        )
        const bumpedAgain = sync(
          suggestedUserRpc,
          getRelayerConfig(RELAYER_RPC_URL, CURRENT_CONFIG_VERSION + 2)
        )

        expect(getByKey(bumpedAgain, '1').selectedRpcUrl).toBe(USER_RPC_URL)
      })
      it("a new RPC without a version bump doesn't make Ambire's RPC look picked by the user", () => {
        const syncedWithoutBump = sync(
          getNetworksWithRpc(AMBIRE_RPC_URL),
          getRelayerConfig(RELAYER_RPC_URL, CURRENT_CONFIG_VERSION)
        )
        expect(getByKey(syncedWithoutBump, '1').selectedRpcUrl).toBe(AMBIRE_RPC_URL)

        const bumped = sync(
          syncedWithoutBump,
          getRelayerConfig(RELAYER_RPC_URL, CURRENT_CONFIG_VERSION + 1)
        )
        expect(getByKey(bumped, '1').selectedRpcUrl).toBe(RELAYER_RPC_URL)
      })
      it('the RPC of a custom network is kept when the relayer starts supporting it', () => {
        const relayerNetworksClone = structuredClone(MOCK_RELAYER_NETWORKS)
        const relayerNetwork2 = getByKey(relayerNetworksClone, '2')
        relayerNetwork2.predefinedConfigVersion = 1
        relayerNetwork2.selectedRpcUrl = RELAYER_RPC_URL
        const customNetwork: Network = {
          ...network,
          chainId: 2n,
          rpcUrls: [USER_RPC_URL],
          selectedRpcUrl: USER_RPC_URL,
          predefined: false
        }

        const { mergedNetworks: result } = getNetworksUpdatedWithRelayerNetworks(
          { ...networksObj, '2': customNetwork },
          relayerNetworksClone
        )

        expect(getByKey(result, '2').selectedRpcUrl).toBe(USER_RPC_URL)
      })
    })
    it('networksObj reference should not be modified', () => {
      expect(NEVER_MUTATE_NETWORKS_OBJ).toEqual(networksObj)
    })
    ;[0, -1, Number.POSITIVE_INFINITY].forEach((refreshInterval) => {
      it(`Invalid refreshInterval values should not be added to networks: ${refreshInterval}`, () => {
        const relayerNetworksClone = structuredClone(MOCK_RELAYER_NETWORKS)
        getByKey(relayerNetworksClone, '1').refreshInterval = refreshInterval

        const { mergedNetworks: result } = getNetworksUpdatedWithRelayerNetworks(
          networksObj,
          relayerNetworksClone
        )

        expect(getByKey(result, '1').refreshInterval).toBeUndefined()
      })
    })
  })
})

describe('getNetworkInfo emissions', () => {
  const TEST_CHAIN_ID = 424242n
  // Mirrors the timeout `getNetworkInfo` races its probes against
  const NETWORK_INFO_TIMEOUT_MS = 30000
  const DEPLOYED_CONTRACT_CODE = '0x1234'
  const COINGECKO_PLATFORM_ID = 'test-platform'
  const COINGECKO_NATIVE_ASSET_ID = 'test-native-asset'
  // How many microtask turns to give the ungated probes before asserting that they
  // produced no emission of their own.
  const MICROTASK_TURNS_TO_SETTLE = 25

  const createGate = () => {
    let release: () => void = () => {}
    const promise = new Promise<void>((resolve) => {
      release = resolve
    })

    return { promise, release }
  }

  const okFetch = jest.fn(async () => ({
    status: 200,
    json: async () => ({
      platformId: COINGECKO_PLATFORM_ID,
      nativeAssetId: COINGECKO_NATIVE_ASSET_ID
    })
  })) as unknown as Fetch

  /**
   * A provider whose smart-account probes can be held back, so the four concurrent
   * probes inside `getNetworkInfo` resolve in a deliberately awkward order.
   */
  const createProviderStub = ({
    gateSmartAccountProbes = false,
    failSingletonCode = false,
    rpcChainId = TEST_CHAIN_ID
  }: {
    gateSmartAccountProbes?: boolean
    failSingletonCode?: boolean
    /** The chain the RPC serves, which differs from the checked one for an RPC of another chain */
    rpcChainId?: bigint
  } = {}) => {
    const smartAccountGate = createGate()
    const calls: string[] = []

    const provider = {
      getCode: async (address: string) => {
        calls.push(`getCode:${address}`)
        const isSmartAccountProbe = address === SINGLETON || address === AMBIRE_ACCOUNT_FACTORY

        if (isSmartAccountProbe && gateSmartAccountProbes) await smartAccountGate.promise
        if (failSingletonCode && address === SINGLETON)
          throw new Error(`the RPC did not respond for ${address}`)

        return DEPLOYED_CONTRACT_CODE
      },
      getBlock: async () => {
        calls.push('getBlock')
        return { baseFeePerGas: 1n }
      },
      send: async (method: string) => {
        calls.push('send')
        return method === 'eth_chainId' ? toBeHex(rpcChainId) : '0x'
      },
      call: async () => {
        calls.push('call')
        return '0x'
      }
    } as unknown as RPCProvider

    return { provider, calls, releaseSmartAccountProbes: smartAccountGate.release }
  }

  const getLoadingFieldNames = (info: NetworkInfoLoading<NetworkInfo>) =>
    Object.entries(info)
      .filter(([, value]) => value === 'LOADING')
      .map(([field]) => field)

  test('streams the prices fields before the gated smart-account ones', async () => {
    const { provider, releaseSmartAccountProbes } = createProviderStub({
      gateSmartAccountProbes: true
    })
    const emissions: NetworkInfoLoading<NetworkInfo>[] = []

    const infoPromise = getNetworkInfo(
      okFetch,
      TEST_CHAIN_ID,
      provider,
      (info) => emissions.push(info),
      undefined
    )

    // The coingecko probe settles here, while the smart-account ones are still held back.
    for (let turn = 0; turn < MICROTASK_TURNS_TO_SETTLE; turn++) await wait(0)

    expect(emissions).toHaveLength(2)
    expect(emissions[0]).toEqual(getLoadingNetworkInfo(TEST_CHAIN_ID))
    // The prices row can already render while the smart-account ones still spin.
    expect(emissions[1]!.platformId).toBe(COINGECKO_PLATFORM_ID)
    expect(emissions[1]!.nativeAssetId).toBe(COINGECKO_NATIVE_ASSET_ID)
    expect(getLoadingFieldNames(emissions[1]!)).toContain('isSAEnabled')
    expect(
      getFeaturesByNetworkProperties(emissions[1]!, undefined).map((feature) => feature.level)
    ).toEqual(['loading', 'loading', 'success'])

    releaseSmartAccountProbes()
    await infoPromise

    expect(getLoadingFieldNames(emissions[emissions.length - 1]!)).toEqual([])
  })

  test('resolves each field once and only reports complete on the last emission', async () => {
    const { provider } = createProviderStub()
    const emissions: NetworkInfoLoading<NetworkInfo>[] = []

    await getNetworkInfo(
      okFetch,
      TEST_CHAIN_ID,
      provider,
      (info) => emissions.push(info),
      undefined
    )

    expect(emissions.length).toBeGreaterThan(2)

    // A field only ever goes from 'LOADING' to a value, so the pending set shrinks
    // monotonically and no row that already rendered falls back to a spinner.
    const pendingFieldsPerEmission = emissions.map(getLoadingFieldNames)
    pendingFieldsPerEmission.forEach((pendingFields, index) => {
      if (index === 0) return
      expect(pendingFieldsPerEmission[index - 1]).toEqual(expect.arrayContaining(pendingFields))
    })
    expect(pendingFieldsPerEmission[pendingFieldsPerEmission.length - 1]).toEqual([])

    // Every emission but the last still counts as pending, so a button gated on
    // `isNetworkInfoPending` can never become clickable mid-stream.
    expect(emissions.map(isNetworkInfoPending)).toEqual([
      ...emissions.slice(0, -1).map(() => true),
      false
    ])
  })

  describe('the chain the RPC serves', () => {
    const getFinalInfo = async (provider: RPCProvider) => {
      const emissions: NetworkInfoLoading<NetworkInfo>[] = []
      await getNetworkInfo(
        okFetch,
        TEST_CHAIN_ID,
        provider,
        (info) => emissions.push(info),
        undefined
      )

      return emissions[emissions.length - 1]!
    }

    test('asks the RPC which chain it serves, as the provider never does it itself', async () => {
      const { provider } = createProviderStub()
      const sendSpy = jest.spyOn(provider, 'send')

      const finalInfo = await getFinalInfo(provider)

      expect(sendSpy).toHaveBeenCalledWith('eth_chainId', [])
      expect(finalInfo.flagged).toBe(false)
    })

    test('flags an RPC of another chain', async () => {
      // e.g. an Optimism RPC suggested by an app for Base
      const { provider } = createProviderStub({ rpcChainId: TEST_CHAIN_ID + 1n })

      const finalInfo = await getFinalInfo(provider)

      expect(finalInfo.flagged).toBe(true)
      expect(isNetworkInfoPending(finalInfo)).toBe(false)
    })

    test('flags an RPC that does not answer which chain it serves', async () => {
      const { provider } = createProviderStub()
      const originalSend = provider.send.bind(provider)
      jest.spyOn(provider, 'send').mockImplementation(async (method, params) => {
        if (method === 'eth_chainId') throw new Error('the RPC did not respond')
        return originalSend(method, params)
      })

      expect((await getFinalInfo(provider)).flagged).toBe(true)
    })
  })

  test('keeps flagged pending until the last emission, after the features already read as resolved', async () => {
    const { provider } = createProviderStub({ failSingletonCode: true })
    const emissions: NetworkInfoLoading<NetworkInfo>[] = []

    await getNetworkInfo(
      okFetch,
      TEST_CHAIN_ID,
      provider,
      (info) => emissions.push(info),
      undefined
    )

    const finalInfo = emissions[emissions.length - 1]!
    expect(finalInfo.flagged).toBe(true)
    expect(getLoadingFieldNames(finalInfo)).toEqual([])

    // The regression test for the enabled -> disabled flip. There IS an emission whose
    // features all read as resolved while `flagged` is still pending, so a gate only gets
    // the answer right if it asks `isNetworkInfoPending` instead of the feature levels.
    const misleadingEmissions = emissions
      .slice(0, -1)
      .filter(
        (info) =>
          !getFeaturesByNetworkProperties(info, undefined).some(
            (feature) => feature.level === 'loading'
          )
      )
    expect(misleadingEmissions.length).toBeGreaterThan(0)
    expect(emissions.slice(0, -1).map(isNetworkInfoPending)).not.toContain(false)

    // Once the verdict is in, the list collapses to the single RPC error row.
    expect(
      getFeaturesByNetworkProperties(finalInfo, undefined).map((feature) => feature.level)
    ).toEqual(['danger'])
  })

  describe('when opted out of token prices', () => {
    const PRICE_API_PLATFORM_PATH = 'cena.ambire.com/api/v3/platform/'

    const getPriceApiCalls = (fetch: Fetch) =>
      (fetch as unknown as jest.Mock).mock.calls.filter(([url]) =>
        String(url).includes(PRICE_API_PLATFORM_PATH)
      )

    test('does not call the price API, but still resolves the price ids', async () => {
      const { provider } = createProviderStub()
      const fetch = jest.fn(okFetch) as unknown as Fetch
      const emissions: NetworkInfoLoading<NetworkInfo>[] = []

      await getNetworkInfo(
        fetch,
        TEST_CHAIN_ID,
        provider,
        (info) => emissions.push(info),
        undefined,
        false
      )

      const finalInfo = emissions[emissions.length - 1]!
      expect(getPriceApiCalls(fetch)).toEqual([])
      // Resolved to empty instead of left 'LOADING', otherwise the network could never be added
      expect(finalInfo.platformId).toBe('')
      expect(finalInfo.nativeAssetId).toBe('')
      expect(isNetworkInfoPending(finalInfo)).toBe(false)
      expect(finalInfo.flagged).toBe(false)
    })

    test('keeps the price ids the network already has', async () => {
      const { provider } = createProviderStub()
      const fetch = jest.fn(okFetch) as unknown as Fetch
      const emissions: NetworkInfoLoading<NetworkInfo>[] = []

      await getNetworkInfo(
        fetch,
        TEST_CHAIN_ID,
        provider,
        (info) => emissions.push(info),
        { ...network, chainId: TEST_CHAIN_ID, platformId: 'stored', nativeAssetId: 'stored-asset' },
        false
      )

      const finalInfo = emissions[emissions.length - 1]!
      expect(getPriceApiCalls(fetch)).toEqual([])
      expect(finalInfo.platformId).toBe('stored')
      expect(finalInfo.nativeAssetId).toBe('stored-asset')
    })

    test('calls the price API by default', async () => {
      const { provider } = createProviderStub()
      const fetch = jest.fn(okFetch) as unknown as Fetch

      await getNetworkInfo(fetch, TEST_CHAIN_ID, provider, () => {}, undefined)

      expect(getPriceApiCalls(fetch)).toHaveLength(1)
    })
  })

  describe('when opted out of ERC-4337', () => {
    const BUNDLER_HEALTH_URL = 'api.pimlico.io/health'

    const getBundlerCalls = (fetch: Fetch) =>
      (fetch as unknown as jest.Mock).mock.calls.filter(([url]) =>
        String(url).includes(BUNDLER_HEALTH_URL)
      )

    const getFinalInfo = async (fetch: Fetch, storedNetwork: Network | undefined) => {
      const { provider } = createProviderStub()
      const emissions: NetworkInfoLoading<NetworkInfo>[] = []

      await getNetworkInfo(
        fetch,
        TEST_CHAIN_ID,
        provider,
        (info) => emissions.push(info),
        storedNetwork,
        true,
        false
      )

      return emissions[emissions.length - 1]!
    }

    test('does not ask the bundler, but still resolves the info', async () => {
      const fetch = jest.fn(okFetch) as unknown as Fetch

      const finalInfo = await getFinalInfo(fetch, undefined)

      expect(getBundlerCalls(fetch)).toEqual([])
      expect(isNetworkInfoPending(finalInfo)).toBe(false)
      expect(finalInfo.flagged).toBe(false)
    })

    test('keeps the bundler support the network already has', async () => {
      const fetch = jest.fn(okFetch) as unknown as Fetch
      const storedNetwork: Network = {
        ...network,
        chainId: TEST_CHAIN_ID,
        predefined: false,
        erc4337: { enabled: true, hasPaymaster: false, hasBundlerSupport: true }
      }

      const finalInfo = await getFinalInfo(fetch, storedNetwork)

      expect(getBundlerCalls(fetch)).toEqual([])
      expect(finalInfo.erc4337).toEqual({
        enabled: true,
        hasPaymaster: false,
        hasBundlerSupport: true
      })
      expect(
        getFeaturesByNetworkProperties(finalInfo, storedNetwork).find(
          (feature) => feature.id === 'saSupport'
        )?.level
      ).toBe('success')
    })

    test('keeps a network saved before bundler support was stored available', async () => {
      const fetch = jest.fn(okFetch) as unknown as Fetch
      const storedNetwork: Network = {
        ...network,
        chainId: TEST_CHAIN_ID,
        predefined: false,
        erc4337: { enabled: true, hasPaymaster: false }
      }

      const finalInfo = await getFinalInfo(fetch, storedNetwork)

      expect(finalInfo.erc4337).toEqual({
        enabled: true,
        hasPaymaster: false,
        hasBundlerSupport: undefined
      })
    })

    test('asks the bundler by default', async () => {
      const { provider } = createProviderStub()
      const fetch = jest.fn(okFetch) as unknown as Fetch

      await getNetworkInfo(fetch, TEST_CHAIN_ID, provider, () => {}, undefined)

      expect(getBundlerCalls(fetch)).toHaveLength(1)
    })
  })

  describe('timer cleanup', () => {
    let setTimeoutSpy: jest.SpiedFunction<typeof setTimeout>
    let clearTimeoutSpy: jest.SpiedFunction<typeof clearTimeout>

    beforeEach(() => {
      setTimeoutSpy = jest.spyOn(global, 'setTimeout')
      clearTimeoutSpy = jest.spyOn(global, 'clearTimeout')
    })

    afterEach(() => {
      setTimeoutSpy.mockRestore()
      clearTimeoutSpy.mockRestore()
    })

    test('clears its own timeout once the probes win the race', async () => {
      const { provider } = createProviderStub()

      await getNetworkInfo(okFetch, TEST_CHAIN_ID, provider, () => {}, undefined)

      const timeoutCallIndex = setTimeoutSpy.mock.calls.findIndex(
        (call) => call[1] === NETWORK_INFO_TIMEOUT_MS
      )
      expect(timeoutCallIndex).toBeGreaterThanOrEqual(0)

      const timerId = setTimeoutSpy.mock.results[timeoutCallIndex]!.value
      expect(clearTimeoutSpy).toHaveBeenCalledWith(timerId)
    })
  })
})

const network: Network = {
  name: 'Ethereum',
  nativeAssetSymbol: 'ETH',
  has7702: false,
  nativeAssetName: 'Ether',
  rpcUrls: ['https://invictus.ambire.com/ethereum'],
  selectedRpcUrl: 'https://invictus.ambire.com/ethereum',
  rpcNoStateOverride: false,
  chainId: 1n,
  explorerUrl: 'https://etherscan.io',
  erc4337: { enabled: false, hasPaymaster: true, hasBundlerSupport: true },
  isSAEnabled: true,
  areContractsDeployed: true,
  platformId: 'ethereum',
  nativeAssetId: 'ethereum',
  hasSingleton: true,
  features: [],
  feeOptions: { is1559: true },
  predefined: true,
  wrappedAddr: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  disableEstimateGas: true
}

describe('getSupportedNetworks', () => {
  const safeAccount: Account = {
    addr: '0x1111111111111111111111111111111111111111',
    associatedKeys: [],
    initialPrivileges: [],
    creation: null,
    safeCreation: {
      factoryAddr: '0x2222222222222222222222222222222222222222',
      singleton: '0x3333333333333333333333333333333333333333',
      saltNonce: '0x00',
      setupData: '0x'
    },
    preferences: { label: 'Safe', pfp: '' }
  }
  const undeployedAccountState: AccountOnchainState = {
    accountAddr: safeAccount.addr,
    isDeployed: false,
    eoaNonce: null,
    nonce: 0n,
    erc4337Nonce: 0n,
    associatedKeys: [],
    importedAccountKeys: [],
    balance: 0n,
    isEOA: false,
    isErc4337Enabled: false,
    isErc4337Nonce: false,
    isV2: false,
    currentBlock: 0n,
    isSmarterEoa: false,
    delegatedContract: null,
    delegatedContractName: null,
    threshold: 2,
    safeVersion: '1.4.1',
    updatedAt: 0
  }
  const accountStates: AccountStates = {
    [safeAccount.addr]: {
      '1': undeployedAccountState,
      '2': { ...undeployedAccountState }
    }
  }

  describe('Ambire v2 smart accounts', () => {
    const v2Account: Account = {
      addr: '0x4444444444444444444444444444444444444444',
      associatedKeys: [],
      initialPrivileges: [],
      creation: { factoryAddr: AMBIRE_ACCOUNT_FACTORY, bytecode: '0x', salt: '0x' },
      preferences: { label: 'v2', pfp: '' }
    }
    const notSupportedReason = 'Ambire smart accounts are not supported on this network'

    test('are supported where the contracts are deployed and a bundler is available', () => {
      const [supportedNetwork] = getSupportedNetworks(
        [{ ...network, erc4337: { enabled: false, hasPaymaster: true, hasBundlerSupport: true } }],
        {},
        v2Account
      )

      expect(supportedNetwork?.isNotSupported).toBeUndefined()
      expect(
        getAccountNetworks(
          [
            { ...network, erc4337: { enabled: false, hasPaymaster: true, hasBundlerSupport: true } }
          ],
          {},
          v2Account
        )
      ).toHaveLength(1)
    })

    test('are supported where the contracts are deployed, even without a bundler', () => {
      const networksWithoutBundler = [
        { ...network, erc4337: { enabled: true, hasPaymaster: true, hasBundlerSupport: false } },
        { ...network, erc4337: { enabled: false, hasPaymaster: true, hasBundlerSupport: false } },
        // saved before bundler support was stored
        { ...network, erc4337: { enabled: true, hasPaymaster: false } },
        { ...network, erc4337: { enabled: false, hasPaymaster: false } }
      ]

      networksWithoutBundler.forEach((networkWithoutBundler) => {
        expect(
          getSupportedNetworks([networkWithoutBundler], {}, v2Account)[0]?.isNotSupported
        ).toBeUndefined()
        expect(getAccountNetworks([networkWithoutBundler], {}, v2Account)).toHaveLength(1)
      })
    })

    test('are not supported where the network does not support smart accounts', () => {
      // like the predefined testnets: contracts deployed, smart accounts turned off, no bundler
      const networkWithoutSmartAccounts = {
        ...network,
        isSAEnabled: false,
        erc4337: { enabled: false, hasPaymaster: false, hasBundlerSupport: false }
      }

      expect(getSupportedNetworks([networkWithoutSmartAccounts], {}, v2Account)[0]).toMatchObject({
        isNotSupported: true,
        notSupportedReason
      })
      expect(getAccountNetworks([networkWithoutSmartAccounts], {}, v2Account)).toHaveLength(0)
    })

    test('are not supported where the smart account check fails, even with a bundler', () => {
      const networkFailingTheCheck = {
        ...network,
        isSAEnabled: false,
        erc4337: { enabled: true, hasPaymaster: true, hasBundlerSupport: true }
      }

      expect(getSupportedNetworks([networkFailingTheCheck], {}, v2Account)[0]).toMatchObject({
        isNotSupported: true,
        notSupportedReason
      })
      expect(getAccountNetworks([networkFailingTheCheck], {}, v2Account)).toHaveLength(0)
    })

    test('are not supported where the contracts are not deployed', () => {
      expect(
        getSupportedNetworks([{ ...network, areContractsDeployed: false }], {}, v2Account)[0]
      ).toMatchObject({ isNotSupported: true, notSupportedReason })
    })
  })

  test('allows an undeployed Safe on the explicitly allowed chain only', () => {
    const otherNetwork = { ...network, chainId: 2n, name: 'Other network' }

    const supportedNetworks = getSupportedNetworks(
      [network, otherNetwork],
      accountStates,
      safeAccount,
      undefined,
      network.chainId
    )

    expect(supportedNetworks[0]?.isNotSupported).toBeUndefined()
    expect(supportedNetworks[1]).toMatchObject({
      isNotSupported: true,
      notSupportedReason: 'Safe account is not activated on this network'
    })
  })

  test('keeps provider restrictions on the allowed undeployed Safe chain', () => {
    const providerRestriction = 'Network is not supported by our service provider.'

    const [supportedNetwork] = getSupportedNetworks(
      [network],
      accountStates,
      safeAccount,
      { chainIds: [], reason: providerRestriction },
      network.chainId
    )

    expect(supportedNetwork).toMatchObject({
      isNotSupported: true,
      notSupportedReason: providerRestriction
    })
  })
})

const networksObj = predefinedNetworks.reduce<Record<string, Network>>((acc, n) => {
  acc[n.chainId.toString()] = network
  return acc
}, {})

const mockRelayerNetworks = () => {
  const clonedNetworksObj = structuredClone(networksObj)
  const clonedEthereumNetwork = getByKey(clonedNetworksObj, '1')
  const ethereumNetwork = getByKey(networksObj, '1')
  const relayerNets: {
    [key: string]: RelayerNetwork
  } = {}

  const MOCK_NATIVE = {
    symbol: 'ETH',
    name: 'Ether',
    decimals: 18,
    wrapped: {
      address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
      chainId: 1n,
      coingeckoId: 'ethereum',
      name: 'Wrapped Ether',
      symbol: 'WETH',
      decimals: 18,
      icon: ''
    },
    coingeckoId: 'ethereum',
    icon: ''
  } as RelayerNetwork['native']

  relayerNets['1'] = {
    ...clonedEthereumNetwork,
    predefinedConfigVersion: 3,
    ambireId: 'mock-chain-id-1',
    native: MOCK_NATIVE,
    iconUrls: ['1', '2'],
    chainId: 1,
    smartAccounts: {
      erc4337: ethereumNetwork.erc4337
    }
  } as RelayerNetwork

  relayerNets['2'] = {
    ...clonedEthereumNetwork,
    predefinedConfigVersion: 1,
    disabledByDefault: true,
    ambireId: 'mock-chain-id-2',
    native: MOCK_NATIVE,
    iconUrls: ['1', '2'],
    chainId: 2,
    smartAccounts: {
      erc4337: ethereumNetwork.erc4337
    }
  } as RelayerNetwork

  relayerNets['3'] = {
    ...clonedEthereumNetwork,
    predefinedConfigVersion: 2,
    ambireId: 'mock-chain-id-3',
    native: MOCK_NATIVE,
    iconUrls: ['1', '2'],
    chainId: 3,
    isOptimistic: false
  } as RelayerNetwork

  return relayerNets
}

const MOCK_RELAYER_NETWORKS = mockRelayerNetworks()
const NEVER_MUTATE_NETWORKS_OBJ = structuredClone(networksObj)

describe('Networks without a block explorer', () => {
  const CUSTOM_CHAIN_ID = 4242423n
  const { explorerUrl, ...networkWithoutExplorer } = predefinedNetworks[0]!
  const customNetworkWithoutExplorer: Network = {
    ...networkWithoutExplorer,
    chainId: CUSTOM_CHAIN_ID,
    name: 'Custom network without explorer',
    predefined: false
  }

  test('pass the sanity check', () => {
    // Guards the fixture: the predefined network must have had an explorer to remove
    expect(explorerUrl).toBeTruthy()
    expect(sanityCheckImportantNetworkProperties(customNetworkWithoutExplorer)).toBe(true)
  })

  test('fail the sanity check when the explorer URL is not a string', () => {
    const networkWithNumberExplorer = {
      ...customNetworkWithoutExplorer,
      explorerUrl: 42
    } as unknown as Network

    expect(sanityCheckImportantNetworkProperties(networkWithNumberExplorer)).toBe(false)
  })

  test('are kept by getValidNetworks', () => {
    const validNetworks = getValidNetworks({
      [CUSTOM_CHAIN_ID.toString()]: customNetworkWithoutExplorer
    })

    expect(validNetworks[CUSTOM_CHAIN_ID.toString()]).toEqual(customNetworkWithoutExplorer)
  })
})
