import { AbiCoder } from 'ethers'

import { describe, expect, test } from '@jest/globals'

import { suppressConsole } from '../../../test/helpers/console'
import { networks } from '../../consts/networks'
import { AssetType } from '../defiPositions/types'
import {
  erc721CollectionToLearnedAssetKeys,
  formatExternalHintsAPIResponse,
  getAssetCacheKey,
  getErc721Validity,
  getHintsError,
  getSpecialHints,
  getTokenAmount,
  getTotal,
  getVisibleCollectibles,
  isNegligibleSimulationReceive,
  learnedErc721sToHints,
  mergeCollectionHints,
  mergeERC721s,
  planAssetMetadata,
  TOKEN_METADATA_MAX_AGE_MS,
  validateCollectibleOwnership,
  validateERC721Token
} from './helpers'
import { ERC721s, ExternalHintsAPIResponse, GetOptions, ToBeLearnedAssets } from './interfaces'
import { PORTFOLIO_LIB_ERROR_NAMES } from './portfolio'
import { PORTFOLIO_STATE } from './testData'
import { isSuspectedToken, mapToken } from './tokenProcessing'

const ethereum = networks.find((x) => x.chainId === 1n)
const optimism = networks.find((x) => x.chainId === 10n)!
const polygon = networks.find((x) => x.chainId === 137n)

const USDC_ADDR = '0x7f5c764cbc14f9669b88837ca1490cca17c31607'
const EMPTY_SPECIAL_HINTS: GetOptions['specialErc20Hints'] = {
  custom: [],
  hidden: [],
  learn: []
}
const USDC_DATA = {
  amount: 0n,
  decimals: 6,
  name: 'USD Coin',
  symbol: 'USDC'
}

const TOKENS = {
  TRUSTED: {
    address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    symbol: 'USDC',
    name: 'USDC',
    chainId: 1n
  },
  TRUSTED_WITH_NON_LATIN_SYMBOL: {
    address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
    symbol: 'USD₮0',
    name: 'USDT token contract',
    chainId: 42161n
  },
  LEGIT_BUT_NOT_TRUSTED: {
    address: '0xc50673edb3a7b94e8cad8a7d4e0cd68864e33edf',
    symbol: 'PNKSTR',
    name: 'PunkStrategy',
    chainId: 1n
  },
  SPOOFED_WITH_VALID_SYMBOL: {
    address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB49',
    symbol: 'USDC',
    name: 'USDC',
    chainId: 1n
  },
  SPOOFED_WITH_NON_LATIN_SYMBOL: {
    address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB49',
    symbol: 'USD\u200BT', // visually "USDT" but contains zero-width space
    name: 'USD Coin',
    chainId: 1n
  },
  SPOOFED_WITH_NON_LATIN_NAME: {
    address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB49',
    symbol: 'USD',
    name: 'USD Сoin', // Cyrillic 'С'
    chainId: 1n
  }
} as const

if (!ethereum || !polygon || !optimism) throw new Error('Failed to find ethereum in networks')

describe('Portfolio helpers', () => {
  it('mergeERC721s', () => {
    const arrayOfHints: ERC721s[] = [
      {
        '0x026224A2940bFE258D0dbE947919B62fE321F042': [1n, 2n]
      },
      {
        '0x35bAc15f98Fa2F496FCb84e269d8d0a408442272': [5n],
        '0x026224A2940bFE258D0dbE947919B62fE321F042': [2n, 5n]
      }
    ]
    const merged = mergeERC721s(arrayOfHints)

    expect(Object.keys(merged).length).toBe(2)
    expect(merged['0x026224A2940bFE258D0dbE947919B62fE321F042']).toEqual([1n, 2n, 5n])
    expect(merged['0x026224A2940bFE258D0dbE947919B62fE321F042'].length).toBe(3)
    expect(merged['0x35bAc15f98Fa2F496FCb84e269d8d0a408442272']).toEqual([5n])
    expect(merged['0x35bAc15f98Fa2F496FCb84e269d8d0a408442272'].length).toBe(1)
  })
  it('formatExternalHintsAPIResponse', () => {
    const raw: ExternalHintsAPIResponse = {
      networkId: 'ethereum',
      chainId: 1,
      accountAddr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      erc20s: [
        '0x0000000000000000000000000000000000000000',
        '0x45804880De22913dAFE09f4980848ECE6EcbAf78',
        '0x47Cd7E91C3CBaAF266369fe8518345fc4FC12935',
        '0x4da27a545c0c5B758a6BA100e3a049001de870f5',
        '0x6B175474E89094C44Da98b954EedeAC495271d0F',
        '0x88800092fF476844f74dC2FC427974BBee2794Ae',
        '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
        '0xADE00C28244d5CE17D72E40330B1c318cD12B7c3',
        '0xB6456b57f03352bE48Bf101B46c1752a0813491a',
        '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
        '0xba100000625a3754423978a60c9317c58a424e3D',
        '0xdAC17F958D2ee523a2206206994597C13D831ec7',
        '0xe575cc6ec0b5d176127ac61ad2d3d9d19d1aa4a0',
        '0x1abaea1f7c830bd89acc67ec4af516284b1bc33c',
        '0x514910771af9ca656af840dff83e8264ecf986ca',
        '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f',
        '0xae78736cd615f374d3085123a210448e74fc6393',
        '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84',
        '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0',
        '0x4Fabb145d64652a948d72533023f6E7A623C7C53',
        '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599',
        '0x028171bCA77440897B824Ca71D1c56caC55b68A3',
        '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9',
        '0xBcca60bB61934080951369a648Fb03DF4F96263C',
        '0x3Ed3B47Dd13EC9a98b44e6204A523E766B225811',
        '0x9ff58f4fFB29fA2266Ab25e75e2A8b3503311656',
        '0x030bA81f1c18d280636F32af80b9AAd02Cf0854e'
      ],
      erc721s: {
        '0x35bAc15f98Fa2F496FCb84e269d8d0a408442272': { isKnown: false, enumerable: true },
        '0x026224A2940bFE258D0dbE947919B62fE321F042': { isKnown: false, tokens: ['2162', '2647'] }
      },
      prices: {},
      hasHints: true,
      lastUpdate: Date.now()
    }

    const formatted = formatExternalHintsAPIResponse(raw)!

    expect(formatted).not.toBeNull()
    expect('prices' in formatted).toBeFalsy()
    expect('networkId' in formatted).toBeFalsy()
    expect('chainId' in formatted).toBeFalsy()
    expect('accountAddr' in formatted).toBeFalsy()

    expect(formatted.erc20s.length).toBe(raw.erc20s.length)
    expect(Object.keys(formatted.erc721s).length).toBe(Object.keys(raw.erc721s).length)
    expect(formatted.lastUpdate).toBe(raw.lastUpdate)
    expect(formatted.hasHints).toBe(raw.hasHints)

    expect(formatted.erc721s['0x35bAc15f98Fa2F496FCb84e269d8d0a408442272']).toEqual([])
    expect(formatted.erc721s['0x026224A2940bFE258D0dbE947919B62fE321F042']).toEqual([2162n, 2647n])
  })
  it('erc721CollectionToLearnedAssetKeys', () => {
    const collections: [string, bigint[]][] = [
      ['0x35bAc15f98Fa2F496FCb84e269d8d0a408442272', []],
      ['0x0000420538CD5AbfBC7Db219B6A1d125f5892Ab0', [1n, 2n, 3n]]
    ]

    const keys1 = erc721CollectionToLearnedAssetKeys(collections[0])

    expect(keys1.length).toBe(1)
    expect(keys1[0]).toBe('0x35bAc15f98Fa2F496FCb84e269d8d0a408442272:enumerable')

    const keys2 = erc721CollectionToLearnedAssetKeys(collections[1])
    expect(keys2.length).toBe(3)
    expect(keys2).toContain('0x0000420538CD5AbfBC7Db219B6A1d125f5892Ab0:1')
    expect(keys2).toContain('0x0000420538CD5AbfBC7Db219B6A1d125f5892Ab0:2')
    expect(keys2).toContain('0x0000420538CD5AbfBC7Db219B6A1d125f5892Ab0:3')
  })
  it('learnedErc721sToHints', () => {
    const learnedErc721s: string[] = [
      '0x35bAc15f98Fa2F496FCb84e269d8d0a408442272:enumerable',
      '0x35bAc15f98Fa2F496FCb84e269d8d0a408442272:1',
      '0x0000420538CD5AbfBC7Db219B6A1d125f5892Ab0:1001',
      '0x01284C3Ae295bAB7271481b7Ba18387255176f92:2',
      '0x01284C3Ae295bAB7271481b7Ba18387255176f92:enumerable'
    ]

    const hints = learnedErc721sToHints(learnedErc721s)

    expect(Object.keys(hints).length).toBe(3)
    // Even tho some of the hints are duplicated with ids,
    // if there is an enumerable key, we should prioritize it
    expect(hints['0x35bAc15f98Fa2F496FCb84e269d8d0a408442272']).toEqual([])
    expect(hints['0x0000420538CD5AbfBC7Db219B6A1d125f5892Ab0']).toEqual([1001n])
    expect(hints['0x01284C3Ae295bAB7271481b7Ba18387255176f92']).toEqual([])
  })
  describe('getSpecialHints', () => {
    const ERC20_ADDR = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
    const COLLECTION_ADDR = '0x35bAc15f98Fa2F496FCb84e269d8d0a408442272'
    const OTHER_COLLECTION_ADDR = '0x0000420538CD5AbfBC7Db219B6A1d125f5892Ab0'
    const EMPTY_TO_BE_LEARNED: ToBeLearnedAssets = { erc20s: {}, erc721s: {} }

    it('requests a custom collectible by its id', () => {
      const { specialErc721Hints } = getSpecialHints(
        1n,
        [
          { address: COLLECTION_ADDR, chainId: 1n, standard: 'ERC721', tokenId: 20n },
          { address: COLLECTION_ADDR, chainId: 1n, standard: 'ERC721', tokenId: 21n }
        ],
        [],
        EMPTY_TO_BE_LEARNED
      )

      expect(specialErc721Hints.custom).toEqual({ [COLLECTION_ADDR]: [20n, 21n] })
    })

    it('hides the listed collectibles, not the collection', () => {
      const { specialErc721Hints } = getSpecialHints(
        1n,
        [],
        [
          {
            address: COLLECTION_ADDR,
            chainId: 1n,
            isHidden: true,
            standard: 'ERC721',
            tokenId: 5n
          },
          { address: COLLECTION_ADDR, chainId: 1n, isHidden: true, standard: 'ERC721', tokenId: 6n }
        ],
        EMPTY_TO_BE_LEARNED
      )

      expect(specialErc721Hints.hidden).toEqual({ [COLLECTION_ADDR]: [5n, 6n] })
    })

    // Preferences stored before the collectibles were hidden one by one
    it('hides the whole collection when a preference has no id', () => {
      const { specialErc721Hints } = getSpecialHints(
        1n,
        [],
        [{ address: COLLECTION_ADDR, chainId: 1n, isHidden: true, standard: 'ERC721' }],
        EMPTY_TO_BE_LEARNED
      )

      expect(specialErc721Hints.hidden).toEqual({ [COLLECTION_ADDR]: [] })
    })

    it('separates custom tokens from custom collections', () => {
      const { specialErc20Hints, specialErc721Hints } = getSpecialHints(
        1n,
        [
          { address: ERC20_ADDR, chainId: 1n, standard: 'ERC20' },
          { address: COLLECTION_ADDR, chainId: 1n, standard: 'ERC721' }
        ],
        [],
        EMPTY_TO_BE_LEARNED
      )

      expect(specialErc20Hints.custom).toEqual([ERC20_ADDR])
      // An empty array means all collectibles of the collection are requested
      expect(specialErc721Hints.custom).toEqual({ [COLLECTION_ADDR]: [] })
    })

    it('separates hidden tokens from hidden collections', () => {
      const { specialErc20Hints, specialErc721Hints } = getSpecialHints(
        1n,
        [],
        [
          { address: ERC20_ADDR, chainId: 1n, isHidden: true },
          { address: COLLECTION_ADDR, chainId: 1n, isHidden: true, standard: 'ERC721' },
          // A preference that isn't hidden shouldn't be a hint
          { address: OTHER_COLLECTION_ADDR, chainId: 1n, isHidden: false, standard: 'ERC721' }
        ],
        EMPTY_TO_BE_LEARNED
      )

      // A preference without a standard is a token, as collections couldn't be
      // hidden when the preference was stored
      expect(specialErc20Hints.hidden).toEqual([ERC20_ADDR])
      expect(specialErc721Hints.hidden).toEqual({ [COLLECTION_ADDR]: [] })
    })

    it("skips assets that aren't on the requested network", () => {
      const { specialErc20Hints, specialErc721Hints } = getSpecialHints(
        1n,
        [{ address: COLLECTION_ADDR, chainId: 10n, standard: 'ERC721' }],
        [{ address: ERC20_ADDR, chainId: 10n, isHidden: true }],
        EMPTY_TO_BE_LEARNED
      )

      expect(specialErc20Hints.hidden).toEqual([])
      expect(specialErc721Hints.custom).toEqual({})
    })
  })

  describe('getAssetCacheKey', () => {
    const CHECKSUMMED = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

    it('resolves to the same key regardless of the address casing', () => {
      expect(getAssetCacheKey(CHECKSUMMED.toLowerCase(), 1n)).toBe(
        getAssetCacheKey(CHECKSUMMED, 1n)
      )
      expect(getAssetCacheKey(CHECKSUMMED.toUpperCase().replace('0X', '0x'), 1n)).toBe(
        getAssetCacheKey(CHECKSUMMED, 1n)
      )
    })

    it('separates the same address on different networks', () => {
      expect(getAssetCacheKey(CHECKSUMMED, 1n)).not.toBe(getAssetCacheKey(CHECKSUMMED, 10n))
    })

    it('falls back to the raw value when the address is not an address', () => {
      expect(getAssetCacheKey('not-an-address', 1n)).toBe('not-an-address-1')
    })
  })

  describe('getErc721Validity', () => {
    it('is a collection when it declares the ERC-721 interface', () => {
      expect(
        getErc721Validity({ supportsERC721: true, isContract: true, hasDecimals: false })
      ).toEqual({ isValid: true, reason: null })
    })

    // Vote-escrow NFTs are ERC-721s that also expose decimals()
    it('is a collection when it declares the interface, even with decimals', () => {
      expect(
        getErc721Validity({ supportsERC721: true, isContract: true, hasDecimals: true })
      ).toEqual({ isValid: true, reason: null })
    })

    // Collections like Aavegotchi don't implement ERC-165
    it('is a collection without ERC-165 support, as long as it has no decimals', () => {
      expect(
        getErc721Validity({ supportsERC721: false, isContract: true, hasDecimals: false })
      ).toEqual({ isValid: true, reason: null })
      expect(
        getErc721Validity({ supportsERC721: undefined, isContract: true, hasDecimals: false })
      ).toEqual({ isValid: true, reason: null })
    })

    // ENS NameWrapper is one, and it exposes ownerOf() as well
    it('rejects a multi edition NFT, even when it looks like a collection', () => {
      const { isValid, reason } = getErc721Validity({
        supportsERC721: false,
        supportsERC1155: true,
        isContract: true,
        hasDecimals: false
      })

      expect(isValid).toBe(false)
      expect(reason).toBe('erc1155-unsupported')
    })

    it('rejects a token', () => {
      const { isValid, reason } = getErc721Validity({
        supportsERC721: false,
        isContract: true,
        hasDecimals: true
      })

      expect(isValid).toBe(false)
      expect(reason).toBe('is-a-token')
    })

    it('rejects an address that is not a contract', () => {
      const { isValid, reason } = getErc721Validity({
        supportsERC721: undefined,
        isContract: false,
        hasDecimals: false
      })

      expect(isValid).toBe(false)
      expect(reason).toBe('not-a-collection')
    })

    // A collection is tracked regardless of what the account holds of it, the
    // same way a custom token is added regardless of its balance
    it('is a collection even when balanceOf is missing', () => {
      expect(
        getErc721Validity({ supportsERC721: undefined, isContract: true, hasDecimals: false })
      ).toEqual({ isValid: true, reason: null })
    })
  })

  describe('mergeCollectionHints', () => {
    const COLLECTION_ADDR = '0x35bAc15f98Fa2F496FCb84e269d8d0a408442272'
    const CUSTOM_ADDR = '0x0000420538CD5AbfBC7Db219B6A1d125f5892Ab0'

    it('keeps the ids of a hidden collection', () => {
      const merged = mergeCollectionHints({
        apiHints: { [COLLECTION_ADDR]: [1n, 2n] },
        specialHints: { custom: {}, hidden: { [COLLECTION_ADDR]: [] }, learn: {} }
      })

      // An empty array marks a collection as enumerable and would replace the ids
      expect(merged[COLLECTION_ADDR]).toEqual([1n, 2n])
    })

    // Adding a collection as custom used to replace the ids of the API with the
    // enumerable marker, losing the collectibles of collections that can't be enumerated
    it('keeps the ids of the API for a custom collection', () => {
      const merged = mergeCollectionHints({
        apiHints: { [CUSTOM_ADDR]: [7n, 8n] },
        specialHints: { custom: { [CUSTOM_ADDR]: [] }, hidden: {}, learn: {} }
      })

      expect(merged[CUSTOM_ADDR]).toEqual([7n, 8n])
    })

    it('requests all collectibles of a custom collection no other source knows', () => {
      const merged = mergeCollectionHints({
        apiHints: {},
        specialHints: { custom: { [CUSTOM_ADDR]: [] }, hidden: {}, learn: {} }
      })

      expect(merged[CUSTOM_ADDR]).toEqual([])
    })

    // Velcro can know some ids of a collection but not the one the user added,
    // which used to leave the added collectible unrequested and invisible
    it('requests the ids of a custom collection the API does not know', () => {
      const merged = mergeCollectionHints({
        apiHints: { [CUSTOM_ADDR]: [7n] },
        specialHints: { custom: { [CUSTOM_ADDR]: [9n] }, hidden: {}, learn: {} }
      })

      expect(merged[CUSTOM_ADDR]).toEqual([7n, 9n])
    })

    it('does not repeat a custom id the API already knows', () => {
      const merged = mergeCollectionHints({
        apiHints: { [CUSTOM_ADDR]: [7n, 9n] },
        specialHints: { custom: { [CUSTOM_ADDR]: [9n] }, hidden: {}, learn: {} }
      })

      expect(merged[CUSTOM_ADDR]).toEqual([7n, 9n])
    })

    it('keeps the enumerable marker of another source over the custom ids', () => {
      const merged = mergeCollectionHints({
        apiHints: { [CUSTOM_ADDR]: [] },
        specialHints: { custom: { [CUSTOM_ADDR]: [9n] }, hidden: {}, learn: {} }
      })

      expect(merged[CUSTOM_ADDR]).toEqual([])
    })

    // A hidden collection still has to be read, or the hidden list has nothing
    // to show for it beyond an address
    it('asks for a hidden collection no other source knows', () => {
      const merged = mergeCollectionHints({
        apiHints: {},
        specialHints: { custom: {}, hidden: { [COLLECTION_ADDR]: [] }, learn: {} }
      })

      expect(merged[COLLECTION_ADDR]).toEqual([])
    })

    it('asks for a hidden collectible the API does not know', () => {
      const merged = mergeCollectionHints({
        apiHints: { [COLLECTION_ADDR]: [1n] },
        specialHints: { custom: {}, hidden: { [COLLECTION_ADDR]: [9n] }, learn: {} }
      })

      expect(merged[COLLECTION_ADDR]).toEqual([1n, 9n])
    })

    it('merges the learned and the additional hints with the API ones', () => {
      const merged = mergeCollectionHints({
        additionalHints: { [COLLECTION_ADDR]: [3n] },
        apiHints: { [COLLECTION_ADDR]: [1n] },
        specialHints: { custom: {}, hidden: {}, learn: { [COLLECTION_ADDR]: [2n] } }
      })

      expect(merged[COLLECTION_ADDR]).toEqual([3n, 1n, 2n])
    })
  })

  describe('the ERC-721 validators', () => {
    const COLLECTION = '0x35bAc15f98Fa2F496FCb84e269d8d0a408442272'
    const ACCOUNT = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const SOMEONE_ELSE = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
    const SELECTORS = {
      supportsInterface: '0x01ffc9a7',
      decimals: '0x313ce567',
      name: '0x06fdde03',
      symbol: '0x95d89b41',
      ownerOf: '0x6352211e'
    }
    const ERC721_ID = '80ac58cd'
    const ERC1155_ID = 'd9b67a26'

    const abiCoder = new AbiCoder()
    const encode = (type: string, value: unknown) => abiCoder.encode([type], [value])
    const networkError = () => Object.assign(new Error('network error'), { code: 'NETWORK_ERROR' })
    const reverted = () => new Error('execution reverted')

    /**
     * Answers the reads of both validators. `answer` returns undefined to let a
     * call revert, which is what a real collection does for decimals().
     */
    const getProvider = (answer: (data: string) => string | Error | undefined, code = '0x6080') =>
      ({
        getCode: async () => code,
        call: async ({ data }: { data: string }) => {
          const answered = answer(data)

          if (answered instanceof Error) throw answered
          if (typeof answered === 'undefined') throw reverted()

          return answered
        }
      }) as any

    const collectionOf = (interfaceId: string) => (data: string) => {
      if (data.startsWith(SELECTORS.supportsInterface))
        return encode('bool', data.includes(interfaceId))
      if (data.startsWith(SELECTORS.name)) return encode('string', 'Bored Apes')
      if (data.startsWith(SELECTORS.symbol)) return encode('string', 'BAYC')

      return undefined
    }

    const validate = (provider: any) =>
      validateERC721Token({ address: COLLECTION, chainId: 1n }, provider)
    const validateOwnership = (provider: any) =>
      validateCollectibleOwnership({ address: COLLECTION, tokenId: 1n }, ACCOUNT, provider)

    describe('validateERC721Token', () => {
      it('accepts a collection that declares the ERC-721 interface, with its metadata', async () => {
        const result = await validate(getProvider(collectionOf(ERC721_ID)))

        expect(result.isValid).toBe(true)
        expect(result.error.type).toBeNull()
        expect(result.collection).toEqual({ name: 'Bored Apes', symbol: 'BAYC' })
      })

      it('has no metadata for a collection that answers neither name nor symbol', async () => {
        const result = await validate(
          getProvider((data) =>
            data.startsWith(SELECTORS.supportsInterface)
              ? encode('bool', data.includes(ERC721_ID))
              : undefined
          )
        )

        expect(result.isValid).toBe(true)
        expect(result.collection).toEqual({ name: null, symbol: null })
      })

      it('rejects a multi edition NFT', async () => {
        const result = await validate(getProvider(collectionOf(ERC1155_ID)))

        expect(result.isValid).toBe(false)
        expect(result.error.reason).toBe('erc1155-unsupported')
        expect(result.error.type).toBe('validation')
      })

      it('rejects an address with no contract at it', async () => {
        const { restore } = suppressConsole()
        const result = await validate(getProvider(() => undefined, '0x'))

        expect(result.isValid).toBe(false)
        expect(result.error.reason).toBe('not-a-collection')
        restore()
      })

      it('rejects a token, which answers decimals', async () => {
        const result = await validate(
          getProvider((data) => {
            if (data.startsWith(SELECTORS.supportsInterface)) return encode('bool', false)
            if (data.startsWith(SELECTORS.decimals)) return encode('uint8', 18)

            return undefined
          })
        )

        expect(result.isValid).toBe(false)
        expect(result.error.reason).toBe('is-a-token')
      })

      // A call that answers nothing must not read as "not an ERC-1155" or "no
      // decimals", or the contract passes as a collection
      it('reports a network problem when the ERC-1155 check fails', async () => {
        const result = await validate(
          getProvider((data) => {
            if (data.includes(ERC1155_ID)) return networkError()
            if (data.startsWith(SELECTORS.supportsInterface)) return encode('bool', false)

            return undefined
          })
        )

        expect(result.isValid).toBe(false)
        expect(result.error.type).toBe('network')
      })

      it('reports a network problem when the decimals check fails', async () => {
        const result = await validate(
          getProvider((data) => {
            if (data.startsWith(SELECTORS.decimals)) return networkError()
            if (data.startsWith(SELECTORS.supportsInterface)) return encode('bool', false)

            return undefined
          })
        )

        expect(result.isValid).toBe(false)
        expect(result.error.type).toBe('network')
      })
    })

    describe('validateCollectibleOwnership', () => {
      const ownedBy = (owner: string) => (data: string) =>
        data.startsWith(SELECTORS.ownerOf) ? encode('address', owner) : undefined

      it('accepts a collectible the account owns, whatever the casing', async () => {
        const result = await validateOwnership(getProvider(ownedBy(ACCOUNT.toLowerCase())))

        expect(result.isValid).toBe(true)
        expect(result.error.reason).toBeUndefined()
      })

      it('rejects a collectible someone else owns', async () => {
        const result = await validateOwnership(getProvider(ownedBy(SOMEONE_ELSE)))

        expect(result.isValid).toBe(false)
        expect(result.error.reason).toBe('collectible-not-owned')
        expect(result.error.type).toBe('validation')
      })

      // ownerOf reverts for an id that was never minted or was burned
      it('rejects a collectible that does not exist', async () => {
        const { restore } = suppressConsole()
        const result = await validateOwnership(getProvider(() => undefined))

        expect(result.isValid).toBe(false)
        expect(result.error.reason).toBe('collectible-not-found')
        restore()
      })

      it('reports a network problem instead of blaming the collectible', async () => {
        const { restore } = suppressConsole()
        const result = await validateOwnership(getProvider(() => networkError()))

        expect(result.isValid).toBe(false)
        expect(result.error.reason).toBe('network-problem')
        expect(result.error.type).toBe('network')
        restore()
      })
    })
  })

  describe('getVisibleCollectibles', () => {
    it('shows the whole collection when it was not added by the user', () => {
      expect(getVisibleCollectibles({ collectibles: [1n, 2n, 3n] })).toEqual([1n, 2n, 3n])
    })

    // Own #1 and #2 of a collection the API already found, then add #5 by hand:
    // narrowing to #5 would hide the two that were already listed
    it('keeps every collectible of a collection another source found', () => {
      expect(
        getVisibleCollectibles({
          collectibles: [1n, 2n, 5n],
          customIds: [5n],
          isDiscovered: true
        })
      ).toEqual([1n, 2n, 5n])
    })

    it('still hides a collectible of a discovered collection', () => {
      expect(
        getVisibleCollectibles({
          collectibles: [1n, 2n, 5n],
          customIds: [5n],
          hiddenIds: [2n],
          isDiscovered: true
        })
      ).toEqual([1n, 5n])
    })

    // The user adding one collectible must not bring the rest of the collection along
    it('shows only the added collectibles of a custom collection', () => {
      expect(getVisibleCollectibles({ collectibles: [1n, 2n, 3n], customIds: [2n] })).toEqual([2n])
    })

    it('shows every added collectible of a custom collection', () => {
      expect(getVisibleCollectibles({ collectibles: [1n, 2n, 3n], customIds: [3n, 1n] })).toEqual([
        1n,
        3n
      ])
    })

    it('leaves out an added collectible the account no longer owns', () => {
      expect(getVisibleCollectibles({ collectibles: [1n], customIds: [1n, 9n] })).toEqual([1n])
    })

    // Collections added before the ids were recorded have none
    it('shows the whole collection when it was added without ids', () => {
      expect(getVisibleCollectibles({ collectibles: [1n, 2n], customIds: [] })).toEqual([1n, 2n])
    })

    // No ids means the whole collection, the way the hidden hints express it
    it('shows nothing of a collection that is hidden as a whole', () => {
      expect(getVisibleCollectibles({ collectibles: [1n, 2n, 3n], hiddenIds: [] })).toEqual([])
    })

    it('hides a whole custom collection too', () => {
      expect(
        getVisibleCollectibles({ collectibles: [1n, 2n], customIds: [1n], hiddenIds: [] })
      ).toEqual([])
    })

    it('leaves out the hidden collectibles', () => {
      expect(getVisibleCollectibles({ collectibles: [1n, 2n, 3n], hiddenIds: [2n] })).toEqual([
        1n,
        3n
      ])
    })

    it('hides an added collectible of a custom collection', () => {
      expect(
        getVisibleCollectibles({ collectibles: [1n, 2n], customIds: [1n, 2n], hiddenIds: [1n] })
      ).toEqual([2n])
    })

    it('shows nothing of a collection whose collectibles are all hidden', () => {
      expect(getVisibleCollectibles({ collectibles: [1n], hiddenIds: [1n] })).toEqual([])
    })
  })

  describe('mapToken', () => {
    it('Overrides the symbol if needed', () => {
      const token = mapToken(USDC_DATA, optimism, USDC_ADDR, {
        specialErc20Hints: EMPTY_SPECIAL_HINTS,
        blockTag: ''
      })

      expect(token).toBeDefined()
      expect(token.symbol).toBe('USDC.E')
    })
    it('Flags: custom and hidden token', () => {
      const customToken = mapToken(USDC_DATA, optimism, USDC_ADDR, {
        specialErc20Hints: {
          ...EMPTY_SPECIAL_HINTS,
          custom: [USDC_ADDR]
        },
        blockTag: ''
      })
      const hiddenToken = mapToken(USDC_DATA, optimism, USDC_ADDR, {
        specialErc20Hints: {
          ...EMPTY_SPECIAL_HINTS,
          hidden: [USDC_ADDR]
        },
        blockTag: ''
      })

      expect(customToken).toBeDefined()
      expect(customToken?.flags.isCustom).toBe(true)
      expect(customToken?.flags.isHidden).toBeFalsy()
      expect(hiddenToken).toBeDefined()
      expect(hiddenToken?.flags.isHidden).toBe(true)
      expect(hiddenToken?.flags.isCustom).toBeFalsy()
    })
    it('Flags: custom token that is hidden', () => {
      const token = mapToken(USDC_DATA, optimism, USDC_ADDR, {
        specialErc20Hints: {
          ...EMPTY_SPECIAL_HINTS,
          custom: [USDC_ADDR],
          hidden: [USDC_ADDR]
        },
        blockTag: ''
      })

      expect(token).toBeDefined()
      expect(token?.flags.isCustom).toBe(true)
      expect(token?.flags.isHidden).toBe(true)
    })
  })
  describe('getTotal', () => {
    const firstToken = PORTFOLIO_STATE['1']?.result?.tokens[0]!
    const mockHiddenToken = {
      ...firstToken,
      address: '0xHiddenTokenAddress',
      amount: 10n * 10n ** 6n,
      decimals: 6,
      priceIn: [{ baseCurrency: 'usd', price: 1 }],
      flags: {
        ...firstToken.flags,
        isHidden: true
      }
    }
    it('Calculates total', () => {
      const ethereumState = PORTFOLIO_STATE['1']

      const total = getTotal(ethereumState?.result?.tokens!, ethereumState?.result?.defiPositions!)

      // The $30 borrowed against the aBasWETH in the wallet is subtracted
      expect(total.usd).toBeCloseTo(140.05 - 30)
    })
    it('Calculates total excluding hidden tokens', () => {
      const ethereumState = structuredClone(PORTFOLIO_STATE['1'])

      ethereumState?.result?.tokens.push(mockHiddenToken)

      const total = getTotal(ethereumState?.result?.tokens!, ethereumState?.result?.defiPositions!)

      expect(total.usd).toBeCloseTo(140.05 - 30)
    })
    it('Calculates total and includes hidden tokens if specified', () => {
      const ethereumState = structuredClone(PORTFOLIO_STATE['1'])

      ethereumState?.result?.tokens.push(mockHiddenToken)

      const total = getTotal(
        ethereumState?.result?.tokens!,
        ethereumState?.result?.defiPositions!,
        { includeHiddenTokens: true }
      )

      expect(total.usd).toBeCloseTo(150.05 - 30)
    })
    it('Returns the defi total when there are no tokens', () => {
      const defiState = structuredClone(PORTFOLIO_STATE['1']?.result?.defiPositions!)

      const total = getTotal([], defiState)

      expect(total.usd).toBeGreaterThan(0)
    })
    it('Counts a lending position at its net value when its only supplied token is hidden', () => {
      const ethereumState = structuredClone(PORTFOLIO_STATE['1'])!
      const tokens = ethereumState.result!.tokens.map((token) =>
        token.symbol === 'aBasWETH'
          ? { ...token, flags: { ...token.flags, isHidden: true } }
          : token
      )

      const total = getTotal(tokens, ethereumState.result!.defiPositions)

      // The $100 aBasWETH is no longer counted, the $170 net Aave position is counted instead
      expect(total.usd).toBeCloseTo(140.05 - 100 + 170)
    })
  })
  describe('getHintsError', () => {
    it('NoApiHintsError is returned if there are no previous hints', () => {
      const error = getHintsError('some error', null)

      expect(error.message).toBe('some error')
      expect(error.level).toBe('critical')
      expect(error.name).toBe(PORTFOLIO_LIB_ERROR_NAMES.NoApiHintsError)
    })
    it('StaleApiHintsError is returned if the update is older than 10 minutes', () => {
      const tenMinutesAgo = Date.now() - 10 * 60 * 1000 - 1

      const error = getHintsError('some error', {
        lastUpdate: tenMinutesAgo,
        hasHints: true
      })

      expect(error.message).toBe('some error')
      expect(error.level).toBe('critical')
      expect(error.name).toBe(PORTFOLIO_LIB_ERROR_NAMES.StaleApiHintsError)
    })
    it('NonCriticalApiHintsError is returned if the update is fresher than 10 minutes', () => {
      const fiveMinutesAgo = Date.now() - 5 * 60 * 1000

      const error = getHintsError('some error', {
        lastUpdate: fiveMinutesAgo,
        hasHints: true
      })

      expect(error.message).toBe('some error')
      expect(error.level).toBe('silent')
      expect(error.name).toBe(PORTFOLIO_LIB_ERROR_NAMES.NonCriticalApiHintsError)
    })
  })
})

describe('isSuspectedToken', () => {
  it('returns null for trusted token', () => {
    const { address, symbol, chainId } = TOKENS.TRUSTED
    expect(isSuspectedToken(address, symbol, chainId)).toBeNull()
  })

  it('returns null for trusted token with non-Latin symbol', () => {
    const { address, symbol, chainId } = TOKENS.TRUSTED_WITH_NON_LATIN_SYMBOL
    expect(isSuspectedToken(address, symbol, chainId)).toBeNull()
  })

  it('returns null for legit token missing from trusted list', () => {
    const { address, symbol, chainId } = TOKENS.LEGIT_BUT_NOT_TRUSTED
    expect(isSuspectedToken(address, symbol, chainId)).toBeNull()
  })

  it('returns "suspected" for spoofed token with same symbol but different address', () => {
    const { address, symbol, chainId } = TOKENS.SPOOFED_WITH_VALID_SYMBOL
    expect(isSuspectedToken(address, symbol, chainId)).toBe('suspected')
  })
})

describe('planAssetMetadata', () => {
  const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7'
  const ADX = '0xADE00C28244d5CE17D72E40330B1c318cD12B7c3'
  const now = Date.now()
  const entry = (symbol: string, fetchedAt = now) => ({
    symbol,
    name: `${symbol} token`,
    decimals: 18,
    fetchedAt
  })

  test('asks for the addresses nothing is held for', () => {
    const plan = planAssetMetadata([USDT, ADX], new Map([[USDT, entry('USDT')]]), now)

    expect([...plan.needsMetadata]).toEqual([ADX])
    expect(plan.known.get(USDT)?.symbol).toBe('USDT')
  })

  test('asks for everything when nothing is held at all', () => {
    const plan = planAssetMetadata([USDT, ADX], undefined, now)

    expect([...plan.needsMetadata]).toEqual([USDT, ADX])
    expect(plan.known.size).toBe(0)
  })

  test('asks again for an entry that has aged out', () => {
    const known = new Map([[USDT, entry('USDT', now - TOKEN_METADATA_MAX_AGE_MS - 1)]])
    const plan = planAssetMetadata([USDT], known, now)

    expect([...plan.needsMetadata]).toEqual([USDT])
    expect(plan.known.has(USDT)).toBe(false)
  })

  test('copies what it holds, so a later eviction cannot change the plan', () => {
    const known = new Map([[USDT, entry('USDT')]])
    const plan = planAssetMetadata([USDT], known, now)

    known.delete(USDT)

    expect(plan.known.get(USDT)?.symbol).toBe('USDT')
  })

  test('leaves out addresses that were not asked about', () => {
    const known = new Map([
      [USDT, entry('USDT')],
      [ADX, entry('ADX')]
    ])
    const plan = planAssetMetadata([USDT], known, now)

    expect(plan.known.has(ADX)).toBe(false)
  })
})

describe('getTokenAmount', () => {
  const token = {
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: 6,
    address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    chainId: 1n,
    amount: 1000n,
    priceIn: [],
    marketDataIn: [],
    flags: { onGasTank: false, rewardsType: null, canTopUpGasTank: false, isFeeToken: false }
  }

  test('returns the amount when there is nothing pending', () => {
    expect(getTokenAmount(token)).toBe(1000n)
  })

  test('returns the amount after the simulation', () => {
    expect(getTokenAmount({ ...token, amountPostSimulation: 400n })).toBe(400n)
  })

  test('adds what in-progress swaps and bridges will deliver', () => {
    expect(getTokenAmount({ ...token, pendingDeliveryAmount: 500n })).toBe(1500n)
  })

  test('adds the delivery to the amount after the simulation', () => {
    expect(
      getTokenAmount({ ...token, amountPostSimulation: 400n, pendingDeliveryAmount: 500n })
    ).toBe(900n)
  })

  test('subtracts what a CoW Swap order will still take', () => {
    expect(getTokenAmount({ ...token, pendingDeliveryAmount: -300n })).toBe(700n)
  })

  test('never goes below zero', () => {
    expect(getTokenAmount({ ...token, pendingDeliveryAmount: -3000n })).toBe(0n)
  })

  test('counts a token the account does not hold yet', () => {
    expect(getTokenAmount({ ...token, amount: 0n, pendingDeliveryAmount: 500n })).toBe(500n)
  })

  test('ignores both the simulation and the delivery before the simulation', () => {
    expect(
      getTokenAmount({ ...token, amountPostSimulation: 400n, pendingDeliveryAmount: 500n }, true)
    ).toBe(1000n)
  })
})

describe('isNegligibleSimulationReceive', () => {
  const ONE_TOKEN = 10n ** 18n
  // stkWALLET grows a little when a WALLET staking pool is entered or left.
  // The portfolio marks it as the collateral of the "stk-wallet" DeFi position
  const stkWallet = {
    symbol: 'stkWALLET',
    name: 'Staked WALLET',
    decimals: 18,
    address: '0xE575cC6EC0B5d176127ac61aD2D3d9d19d1aa4a0',
    chainId: 1n,
    amount: 1000n * ONE_TOKEN,
    priceIn: [{ baseCurrency: 'usd', price: 0.015 }],
    marketDataIn: [],
    flags: {
      onGasTank: false,
      rewardsType: null,
      canTopUpGasTank: false,
      isFeeToken: false,
      defiTokenType: AssetType.Collateral,
      defiPositionId: 'stk-wallet'
    }
  }
  test('a token that is not part of a DeFi position is never negligible', () => {
    expect(
      isNegligibleSimulationReceive({
        ...stkWallet,
        flags: { ...stkWallet.flags, defiTokenType: undefined, defiPositionId: undefined },
        simulationAmount: 3000000n
      })
    ).toBe(false)
  })

  test('a liquidity position token counts as a DeFi token', () => {
    // `AssetType.Liquidity` is 0, so a falsy check would skip it
    expect(
      isNegligibleSimulationReceive({
        ...stkWallet,
        flags: { ...stkWallet.flags, defiTokenType: AssetType.Liquidity },
        simulationAmount: 3000000n
      })
    ).toBe(true)
  })

  test('a tiny share of the held balance is negligible', () => {
    expect(isNegligibleSimulationReceive({ ...stkWallet, simulationAmount: 3000000n })).toBe(true)
  })

  test('an amount above the share but worth less than a cent is negligible', () => {
    // 0.5 stkWALLET = $0.0075, above 0.0001% of 1000 stkWALLET
    expect(isNegligibleSimulationReceive({ ...stkWallet, simulationAmount: ONE_TOKEN / 2n })).toBe(
      true
    )
  })

  test('an amount worth a cent or more is not negligible', () => {
    expect(isNegligibleSimulationReceive({ ...stkWallet, simulationAmount: ONE_TOKEN })).toBe(false)
  })

  test('without a price, only the share of the balance decides', () => {
    expect(
      isNegligibleSimulationReceive({ ...stkWallet, priceIn: [], simulationAmount: ONE_TOKEN / 2n })
    ).toBe(false)
    expect(
      isNegligibleSimulationReceive({ ...stkWallet, priceIn: [], simulationAmount: 3000000n })
    ).toBe(true)
  })

  test('a token the account does not hold yet is never negligible', () => {
    expect(isNegligibleSimulationReceive({ ...stkWallet, amount: 0n, simulationAmount: 1n })).toBe(
      false
    )
  })

  test('a sent amount is never negligible', () => {
    expect(isNegligibleSimulationReceive({ ...stkWallet, simulationAmount: -1n })).toBe(false)
  })

  test('a token without a simulation change is not negligible', () => {
    expect(isNegligibleSimulationReceive(stkWallet)).toBe(false)
    expect(isNegligibleSimulationReceive({ ...stkWallet, simulationAmount: 0n })).toBe(false)
  })
})
