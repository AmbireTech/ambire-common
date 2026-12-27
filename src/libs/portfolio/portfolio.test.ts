import { AbiCoder, Contract, ethers, ZeroAddress } from 'ethers'
import fetch from 'node-fetch'

import { describe, expect, jest, test } from '@jest/globals'

import AmbireAccount from '../../../contracts/compiled/AmbireAccount.json'
import { suppressConsole } from '../../../test/helpers/console'
import { DEFAULT_ACCOUNT_LABEL } from '../../consts/account'
import { PORTFOLIO_TESTS_V2 } from '../../consts/addresses'
import { EOA_SIMULATION_NONCE } from '../../consts/deployless'
import { networks } from '../../consts/networks'
import { testNetworks } from '@test/helpers/networks'
import { Account, AccountStates } from '../../interfaces/account'
import { Network } from '../../interfaces/network'
import { getRpcProvider } from '../../services/provider'
import { getBaseAccount } from '../account/getBaseAccount'
import { Deployless } from '../deployless/deployless'
import { AccountOp } from '../accountOp/accountOp'
import { getAccountState } from '../accountState/accountState'
import { ERC20 } from '../humanizer/const/abis'
import { TokenPricesController } from '../../controllers/tokenPrices/tokenPrices'
import { TokenResult } from './interfaces'
import { Portfolio, PORTFOLIO_LIB_ERROR_NAMES } from './portfolio'

const providers = Object.fromEntries(
  networks.map((network) => [
    network.chainId,
    getRpcProvider(network.rpcUrls, network.chainId, network.selectedRpcUrl)
  ])
)
const getAccountsInfo = async (accounts: Account[]): Promise<AccountStates> => {
  const result = await Promise.all(
    testNetworks.map((network) =>
      getAccountState(providers[network.chainId.toString()], network, accounts, [])
    )
  )
  const states = accounts.map((acc: Account, accIndex: number) => {
    return [
      acc.addr,
      Object.fromEntries(
        testNetworks.map((network: Network, netIndex: number) => {
          return [network.chainId.toString(), result[netIndex]![accIndex]]
        })
      )
    ]
  })
  return Object.fromEntries(states)
}

describe('Portfolio', () => {
  const USDT_ADDRESS = '0xdAC17F958D2ee523a2206206994597C13D831ec7'
  // Any account works, a single token's price is requested along with the account's tokens
  const ethereum = networks.find((n) => n.chainId === 1n)
  const arbitrum = networks.find((n) => n.chainId === 42161n)

  if (!ethereum) throw new Error('unable to find ethereum network in consts')
  if (!arbitrum) throw new Error('unable to find arbitrum network in consts')

  const provider = getRpcProvider(['https://invictus.ambire.com/ethereum'], 1n)
  const providerArbitrum = getRpcProvider(['https://invictus.ambire.com/arbitrum'], 42161n)

  const tokenPrices = new TokenPricesController({ fetch: fetch as any })
  const portfolio = new Portfolio(provider, ethereum, tokenPrices)
  const portfolioArbitrum = new Portfolio(providerArbitrum, arbitrum, tokenPrices)

  async function getNonce(address: string) {
    const accountContract = new Contract(address, AmbireAccount.abi, provider)
    try {
      const res = await accountContract.nonce!()
      return res
    } catch (e) {
      console.log('accountContract nonce was not fetched', e)
      return '0x00'
    }
  }
  async function getSafeSendUSDTTransaction(from: string, to: string, amount: bigint) {
    const usdtContract = new Contract(USDT_ADDRESS, ERC20, provider)
    const usdtBalance = await usdtContract.balanceOf!(from)
    expect(usdtBalance).toBeGreaterThan(amount)
    return {
      to: USDT_ADDRESS,
      value: 0n,
      data: usdtContract.interface.encodeFunctionData('transfer', [to, amount])
    }
  }

  test('token simulation', async () => {
    const accountOp: any = {
      accountAddr: PORTFOLIO_TESTS_V2.addr,
      signingKeyAddr: PORTFOLIO_TESTS_V2.key,
      gasLimit: null,
      gasFeePayment: null,
      chainId: 1n,
      nonce: await getNonce(PORTFOLIO_TESTS_V2.addr),
      // fake sig, doesn't matter
      signature: '0x000000000000000000000000e5a4Dad2Ea987215460379Ab285DF87136E83BEA03',
      calls: [
        await getSafeSendUSDTTransaction(
          PORTFOLIO_TESTS_V2.addr,
          // random addr, doesn't matter
          '0xe5a4dad2ea987215460379ab285df87136e83bea',
          1000000n
        )
      ]
    }
    const account = {
      addr: PORTFOLIO_TESTS_V2.addr,
      initialPrivileges: [],
      associatedKeys: [PORTFOLIO_TESTS_V2.key],
      creation: {
        factoryAddr: PORTFOLIO_TESTS_V2.factory,
        bytecode: PORTFOLIO_TESTS_V2.bytecode,
        salt: PORTFOLIO_TESTS_V2.salt
      },
      preferences: {
        label: DEFAULT_ACCOUNT_LABEL,
        pfp: PORTFOLIO_TESTS_V2.addr
      }
    } as Account
    const accountStates = await getAccountsInfo([account])
    const postSimulation = await portfolio.get(PORTFOLIO_TESTS_V2.addr, {
      simulation: {
        accountOps: [accountOp],
        baseAccount: getBaseAccount(
          account,
          accountStates[accountOp.accountAddr]!['1']!,
          ethereum,
          true,
          true
        ),
        state: accountStates[accountOp.accountAddr]!['1']!
      }
    })
    const entry = postSimulation.tokens.find((x) => x.symbol === 'USDT')

    if (!entry || entry.amountPostSimulation === undefined) {
      throw new Error('Token not found or `amountPostSimulation` is not calculated')
    }

    // If there is a diff, it means the above txn simulation is successful
    // and the diff amount would be deduced from entry.amount when the txn is executed
    expect(entry.amount - entry.amountPostSimulation).toBeGreaterThan(0)
  })

  test('nft simulation', async () => {
    const SIZECREATURE_ADDRESS = '0xA245fe89Af4573Bc53f4BeA5Ae4c38db431d9123'
    const SENT_TOKEN_ID = 66185n
    const ABI = ['function transferFrom(address from, address to, uint256 tokenId)']
    const iface = new ethers.Interface(ABI)
    const data = iface.encodeFunctionData('transferFrom', [
      '0xf2d83373bE7dE6dEB14745F6512Df1306b6175EA',
      '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      SENT_TOKEN_ID
    ])

    const SPOOF_SIGTYPE = '03'
    const spoofSig =
      new AbiCoder().encode(['address'], ['0xF5102a9bd0Ca021D3cF262BeF81c25F704AF1615']) +
      SPOOF_SIGTYPE

    const accountOp: AccountOp = {
      accountAddr: '0xf2d83373bE7dE6dEB14745F6512Df1306b6175EA',
      signingKeyAddr: '0xF5102a9bd0Ca021D3cF262BeF81c25F704AF1615',
      signingKeyType: 'internal',
      gasLimit: null,
      gasFeePayment: null,
      chainId: 42161n,
      nonce: BigInt(
        await providerArbitrum.getTransactionCount('0xf2d83373bE7dE6dEB14745F6512Df1306b6175EA')
      ),
      signature: spoofSig,
      calls: [{ to: SIZECREATURE_ADDRESS, value: BigInt(0), data }],
      id: 'test-id'
    }
    const account = {
      addr: '0xf2d83373bE7dE6dEB14745F6512Df1306b6175EA',
      initialPrivileges: [],
      associatedKeys: ['0xF5102a9bd0Ca021D3cF262BeF81c25F704AF1615'],
      creation: {
        bytecode:
          '0x7f00000000000000000000000000000000000000000000000000000000000000027f04f3c84c7bf7b333aca32e4d61247cc315ac4a0e396a5fc174276184ae537f84553d602d80604d3d3981f3363d3d373d3d3d363d730f2aa7bcda3d9d210df69a394b6965cb2566c8285af43d82803e903d91602b57fd5bf3',
        factoryAddr: '0x26cE6745A633030A6faC5e64e41D21fb6246dc2d',
        salt: '0x0000000000000000000000000000000000000000000000000000000000000000'
      },
      preferences: {
        label: 'Smart Account v2',
        pfp: '0xf2d83373bE7dE6dEB14745F6512Df1306b6175EA'
      }
    }

    const accountStates = await getAccountsInfo([account])

    const postSimulation = await portfolioArbitrum.get(
      '0xf2d83373bE7dE6dEB14745F6512Df1306b6175EA',
      {
        additionalErc721Hints: { [SIZECREATURE_ADDRESS]: [SENT_TOKEN_ID] },
        simulation: {
          accountOps: [accountOp],
          baseAccount: getBaseAccount(
            account,
            accountStates[accountOp.accountAddr]!['1']!,
            ethereum,
            true,
            true
          ),
          state: accountStates[accountOp.accountAddr]![accountOp.chainId.toString()]!
        }
      }
    )

    const collection = postSimulation.collections.find((c) => c.symbol === 'SIZECREATURE')

    if (!collection || collection.amountPostSimulation === undefined) {
      throw new Error('Collection not found or `amountPostSimulation` is not calculated')
    }
    expect(collection.postSimulation?.sending?.[0]).toBe(SENT_TOKEN_ID)
    expect(collection.amount - collection.amountPostSimulation).toBe(1n)
  })

  // Checks the requests instead of the time the prices took, which depends on the load of the
  // machine running the tests
  test('price cache works', async () => {
    const priceFetch = jest.fn(fetch)
    const portfolioWithOwnCache = new Portfolio(
      provider,
      ethereum,
      new TokenPricesController({ fetch: priceFetch as any })
    )

    await portfolioWithOwnCache.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8')
    const priceRequestsCount = priceFetch.mock.calls.length
    const resultTwo = await portfolioWithOwnCache.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8')

    expect(priceRequestsCount).toBeGreaterThan(0)
    expect(priceFetch).toHaveBeenCalledTimes(priceRequestsCount)
    expect(resultTwo.tokens.every((x) => x.priceIn.length)).toBe(true)
  })

  describe('reusing cached prices', () => {
    const ACCOUNT_WITH_ETH = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'

    /** A portfolio lib whose price cache holds an ETH price cached `ageMs` ago */
    const createPortfolioWithCachedEthPrice = (priceFetch: any, price: number, ageMs: number) => {
      const cachedPrices = new TokenPricesController({ fetch: priceFetch })
      const cachedAt = Date.now() - ageMs
      const dateSpy = jest.spyOn(Date, 'now').mockReturnValue(cachedAt)
      cachedPrices.setTokenData(1n, [
        [ZeroAddress, { priceIn: [{ baseCurrency: 'usd', price }], marketDataIn: [] }]
      ])
      dateSpy.mockRestore()

      return new Portfolio(provider, ethereum, cachedPrices)
    }
    const getNativePriceIn = (tokens: TokenResult[]) =>
      tokens.find((t) => t.address === ZeroAddress)?.priceIn
    const workingPriceFetch = () =>
      jest.fn(async () => ({ status: 200, json: async () => ({ ethereum: { usd: 2000 } }) }))
    const failingPriceFetch = () =>
      jest.fn(async () => {
        throw new Error('price API is down')
      })

    test('reuses a cached price younger than 5 minutes without refetching it', async () => {
      const priceFetch = workingPriceFetch()
      const portfolioWithCachedPrice = createPortfolioWithCachedEthPrice(
        priceFetch,
        1000,
        60 * 1000
      )

      const { tokens } = await portfolioWithCachedPrice.get(ACCOUNT_WITH_ETH, {
        fetchPinned: false
      })

      expect(getNativePriceIn(tokens)).toEqual([{ baseCurrency: 'usd', price: 1000 }])
    })

    test('refetches a cached price older than 5 minutes, even if newer than an hour', async () => {
      const priceFetch = workingPriceFetch()
      const portfolioWithCachedPrice = createPortfolioWithCachedEthPrice(
        priceFetch,
        1000,
        10 * 60 * 1000
      )

      const { tokens } = await portfolioWithCachedPrice.get(ACCOUNT_WITH_ETH)

      expect(priceFetch).toHaveBeenCalled()
      expect(getNativePriceIn(tokens)).toEqual([{ baseCurrency: 'usd', price: 2000 }])
    })

    test('falls back to a cached price younger than an hour when the price request fails', async () => {
      const priceFetch = failingPriceFetch()
      const portfolioWithCachedPrice = createPortfolioWithCachedEthPrice(
        priceFetch,
        1000,
        10 * 60 * 1000
      )

      const { tokens } = await portfolioWithCachedPrice.get(ACCOUNT_WITH_ETH)

      expect(priceFetch).toHaveBeenCalled()
      expect(getNativePriceIn(tokens)).toEqual([{ baseCurrency: 'usd', price: 1000 }])
    })

    test('drops a cached price older than an hour when the price request fails', async () => {
      const portfolioWithCachedPrice = createPortfolioWithCachedEthPrice(
        failingPriceFetch(),
        1000,
        2 * 60 * 60 * 1000
      )

      const { tokens, errors } = await portfolioWithCachedPrice.get(ACCOUNT_WITH_ETH)

      expect(getNativePriceIn(tokens)).toEqual([])
      expect(errors.some(({ name }) => name === PORTFOLIO_LIB_ERROR_NAMES.PriceFetchError)).toBe(
        true
      )
    })
  })

  describe('token prices', () => {
    const ACCOUNT_WITH_ETH = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
    const CUSTOM_TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
    const priceFetch = (): any =>
      jest.fn(async () => ({ status: 200, json: async () => ({ ethereum: { usd: 2000 } }) }))

    test('are read through the price controller for every token found', async () => {
      const priceController = new TokenPricesController({ fetch: priceFetch() })
      const getTokenDataSpy = jest.spyOn(priceController, 'getTokenData')
      const portfolioLib = new Portfolio(provider, ethereum, priceController)

      const { tokens } = await portfolioLib.get(ACCOUNT_WITH_ETH, {
        additionalErc20Hints: [CUSTOM_TOKEN]
      })

      expect(getTokenDataSpy).toHaveBeenCalledTimes(1)
      expect(getTokenDataSpy.mock.calls[0]![0].tokenAddresses).toEqual(
        tokens.map(({ address }) => address)
      )
      expect(tokens.find(({ address }) => address === ZeroAddress)?.priceIn).toEqual([
        { baseCurrency: 'usd', price: 2000 }
      ])
    })

    test('are left out without a price controller, e.g. for lookups that need only the token info', async () => {
      const portfolioLib = new Portfolio(provider, ethereum)

      const { tokens, errors } = await portfolioLib.get(ACCOUNT_WITH_ETH, {
        additionalErc20Hints: [CUSTOM_TOKEN]
      })

      expect(tokens.length).toBeGreaterThan(0)
      expect(tokens.every(({ priceIn }) => priceIn.length === 0)).toBe(true)
      expect(errors.some(({ name }) => name === PORTFOLIO_LIB_ERROR_NAMES.PriceFetchError)).toBe(
        false
      )
    })

    describe('of collections', () => {
      const ACCOUNT_WITH_COLLECTION = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
      const COLLECTION_ADDRESS = '0x026224A2940bFE258D0dbE947919B62fE321F042'
      const collectionPriceIn = [{ baseCurrency: 'usd', price: 42 }]

      /** Gets the collection with its price cached (as Velcro's discovery does) `ageMs` ago */
      const getCollectionWithCachedPrice = async (ageMs: number) => {
        const fetchSpy = priceFetch()
        const priceController = new TokenPricesController({ fetch: fetchSpy })
        const dateSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.now() - ageMs)
        priceController.setTokenData(1n, [
          [COLLECTION_ADDRESS, { priceIn: collectionPriceIn, marketDataIn: [] }]
        ])
        dateSpy.mockRestore()

        const { collections } = await new Portfolio(provider, ethereum, priceController).get(
          ACCOUNT_WITH_COLLECTION,
          { additionalErc721Hints: { [COLLECTION_ADDRESS]: [] }, fetchPinned: false }
        )
        const requestedUrls: string[] = fetchSpy.mock.calls.map(([url]: [string]) =>
          url.toLowerCase()
        )

        return {
          collection: collections.find(({ address }) => address === COLLECTION_ADDRESS),
          requestedUrls
        }
      }

      test('are read from the cache and never requested', async () => {
        const { collection, requestedUrls } = await getCollectionWithCachedPrice(60 * 1000)

        expect(collection?.priceIn).toEqual(collectionPriceIn)
        expect(requestedUrls.some((url) => url.includes(COLLECTION_ADDRESS.toLowerCase()))).toBe(
          false
        )
      })

      test('are left out once older than 5 minutes, still without requesting them', async () => {
        const { collection, requestedUrls } = await getCollectionWithCachedPrice(6 * 60 * 1000)

        expect(collection).toBeDefined()
        expect(collection?.priceIn).toEqual([])
        expect(requestedUrls.some((url) => url.includes(COLLECTION_ADDRESS.toLowerCase()))).toBe(
          false
        )
      })
    })
  })

  test('simulation works for EOAs', async () => {
    const acc = '0xD8293ad21678c6F09Da139b4B62D38e514a03B78'
    const accountOp: any = {
      accountAddr: acc,
      signingKeyAddr: acc,
      gasLimit: null,
      gasFeePayment: null,
      chainId: 1n,
      nonce: await getNonce('0xD8293ad21678c6F09Da139b4B62D38e514a03B78'),
      signature: '0x',
      calls: [
        await getSafeSendUSDTTransaction(acc, '0xe5a4dad2ea987215460379ab285df87136e83bea', 209434n)
      ]
    }
    const account: Account = {
      addr: acc,
      associatedKeys: [acc],
      creation: null,
      initialPrivileges: [],
      preferences: {
        label: DEFAULT_ACCOUNT_LABEL,
        pfp: acc
      }
    }
    const accountStates = await getAccountsInfo([account])
    const postSimulation = await portfolio.get(acc, {
      simulation: {
        accountOps: [accountOp],
        baseAccount: getBaseAccount(
          account,
          accountStates[accountOp.accountAddr]!['1']!,
          ethereum,
          true,
          true
        ),
        state: accountStates[accountOp.accountAddr]!['1']!
      }
    })
    const entry = postSimulation.tokens.find((x) => x.symbol === 'USDT')
    if (!entry || entry.amountPostSimulation === undefined) {
      throw new Error('Entry not found or `amountPostSimulation` is not calculated')
    }
    expect(entry.amount - entry.amountPostSimulation).toBe(209434n)
  })

  test('simulation works for smart accounts imported as EOAs', async () => {
    const acc = '0xae376B42699fDB0D80e9ceE068A4f75ae6d70d85'
    const accountOp: any = {
      accountAddr: acc,
      signingKeyAddr: acc,
      gasLimit: null,
      gasFeePayment: null,
      chainId: 1n,
      nonce: BigInt(EOA_SIMULATION_NONCE),
      signature: '0x',
      calls: [
        {
          to: '0x26d6a373397d553595cd6a7bbabd86debd60a1cc',
          value: 100n,
          data: '0x'
        }
      ]
    }
    const account: Account = {
      addr: acc,
      associatedKeys: [acc],
      creation: null,
      initialPrivileges: [],
      preferences: {
        label: DEFAULT_ACCOUNT_LABEL,
        pfp: acc
      }
    }
    const accountStates = await getAccountsInfo([account])
    const postSimulation = await portfolio.get(acc, {
      simulation: {
        accountOps: [accountOp],
        baseAccount: getBaseAccount(
          account,
          accountStates[accountOp.accountAddr]!['1']!,
          ethereum,
          true,
          true
        ),
        state: accountStates[accountOp.accountAddr]!['1']!
      }
    })
    const entry = postSimulation.tokens.find((x) => x.symbol === 'ETH')
    if (!entry || entry.amountPostSimulation === undefined) {
      throw new Error('Entry not found or `amountPostSimulation` is not calculated')
    }
    expect(entry.amount - entry.amountPostSimulation).toBe(100n)
  })

  test('token simulation should throw a simulation error if the account op nonce is lower or higher than the original contract nonce', async () => {
    const { restore } = suppressConsole()
    const acc = '0xD8293ad21678c6F09Da139b4B62D38e514a03B78'
    const accountOp: any = {
      accountAddr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      signingKeyAddr: '0xe5a4Dad2Ea987215460379Ab285DF87136E83BEA',
      gasLimit: null,
      gasFeePayment: null,
      chainId: 1n,
      nonce: 0n,
      signature: '0x',
      calls: [
        await getSafeSendUSDTTransaction(acc, '0xe5a4dad2ea987215460379ab285df87136e83bea', 209434n)
      ]
    }
    const account = {
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      initialPrivileges: [],
      associatedKeys: ['0xe5a4Dad2Ea987215460379Ab285DF87136E83BEA'],
      creation: {
        factoryAddr: '0xBf07a0Df119Ca234634588fbDb5625594E2a5BCA',
        bytecode:
          '0x7f00000000000000000000000000000000000000000000000000000000000000017f02c94ba85f2ea274a3869293a0a9bf447d073c83c617963b0be7c862ec2ee44e553d602d80604d3d3981f3363d3d373d3d3d363d732a2b85eb1054d6f0c6c2e37da05ed3e5fea684ef5af43d82803e903d91602b57fd5bf3',
        salt: '0x2ee01d932ede47b0b2fb1b6af48868de9f86bfc9a5be2f0b42c0111cf261d04c'
      },
      preferences: {
        label: DEFAULT_ACCOUNT_LABEL,
        pfp: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
      }
    }
    const accountStates = await getAccountsInfo([account])
    try {
      await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        simulation: {
          accountOps: [accountOp],
          baseAccount: getBaseAccount(
            account,
            accountStates[accountOp.accountAddr]!['1']!,
            ethereum,
            true,
            true
          ),
          state: accountStates[accountOp.accountAddr]!['1']!
        }
      })
      // should throw an error and never come here
      expect(true).toBe(false)
    } catch (e: any) {
      expect(e.message).toBe(
        'Account op passed for simulation but the nonce did not increment. Perhaps wrong nonce set in Account op'
      )
    }

    accountOp.nonce = 99999999999999999999999999999999999999999n
    try {
      await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        simulation: {
          accountOps: [accountOp],
          baseAccount: getBaseAccount(
            account,
            accountStates[accountOp.accountAddr]!['1']!,
            ethereum,
            true,
            true
          ),
          state: accountStates[accountOp.accountAddr]!['1']!
        }
      })
      // should throw an error and never come here
      expect(true).toBe(false)
    } catch (e: any) {
      expect(e.message).toBe(
        'Account op passed for simulation but the nonce did not increment. Perhaps wrong nonce set in Account op'
      )
    }

    restore()
  })

  test('simulation should revert with SV_NO_KEYS for an account we do not posses the associated key for', async () => {
    const { restore } = suppressConsole()
    const acc = '0x7a15866aFfD2149189Aa52EB8B40a8F9166441D9'
    const accountOp: any = {
      accountAddr: acc,
      signingKeyAddr: acc,
      gasLimit: null,
      gasFeePayment: null,
      chainId: 1n,
      nonce: BigInt(EOA_SIMULATION_NONCE),
      signature: '0x',
      calls: [
        {
          to: USDT_ADDRESS,
          value: BigInt(0),
          data: '0xa9059cbb000000000000000000000000e5a4dad2ea987215460379ab285df87136e83bea00000000000000000000000000000000000000000000000000000000005040aa'
        }
      ]
    }
    const account: Account = {
      addr: acc,
      associatedKeys: [],
      creation: null,
      initialPrivileges: [],
      preferences: {
        label: DEFAULT_ACCOUNT_LABEL,
        pfp: acc
      }
    }

    try {
      const accountStates = await getAccountsInfo([account])
      await portfolio.get(acc, {
        simulation: {
          accountOps: [accountOp],
          baseAccount: getBaseAccount(
            account,
            accountStates[accountOp.accountAddr]!['1']!,
            ethereum,
            true,
            true
          ),
          state: accountStates[accountOp.accountAddr]!['1']!
        }
      })
    } catch (e: any) {
      expect(e.message).toBe(
        'Transaction cannot be simulated because of an unknown error. Error code: Spoof failed: no keys'
      )
    }

    restore()
  })

  test('simulation should revert with SV_WRONG_KEYS for an account that we pass a wrong associated key', async () => {
    const { restore } = suppressConsole()
    const acc = '0xD8293ad21678c6F09Da139b4B62D38e514a03B78'
    const accountOp: any = {
      accountAddr: acc,
      signingKeyAddr: acc,
      gasLimit: null,
      gasFeePayment: null,
      chainId: 1n,
      nonce: await getNonce(acc),
      signature: '0x',
      calls: [
        await getSafeSendUSDTTransaction(acc, '0xe5a4dad2ea987215460379ab285df87136e83bea', 209434n)
      ]
    }
    const account: Account = {
      addr: acc,
      associatedKeys: ['0xdAC17F958D2ee523a2206206994597C13D831ec7'],
      creation: null,
      initialPrivileges: [],
      preferences: {
        label: DEFAULT_ACCOUNT_LABEL,
        pfp: acc
      }
    }

    try {
      const accountStates = await getAccountsInfo([account])
      await portfolio.get(acc, {
        simulation: {
          accountOps: [accountOp],
          baseAccount: getBaseAccount(
            account,
            accountStates[accountOp.accountAddr]!['1']!,
            ethereum,
            true,
            true
          ),
          state: accountStates[accountOp.accountAddr]!['1']!
        }
      })
    } catch (e: any) {
      expect(e.message).toBe(
        'Transaction cannot be simulated because of an unknown error. Error code: Spoof failed: wrong keys'
      )
    }
    restore()
  })

  test('token simulation works with multiple calls in an account op', async () => {
    const accountOp: any = {
      accountAddr: PORTFOLIO_TESTS_V2.addr,
      signingKeyAddr: PORTFOLIO_TESTS_V2.key,
      gasLimit: null,
      gasFeePayment: null,
      chainId: 1n,
      nonce: await getNonce(PORTFOLIO_TESTS_V2.addr),
      signature: '0x000000000000000000000000e5a4Dad2Ea987215460379Ab285DF87136E83BEA03',
      calls: [
        await getSafeSendUSDTTransaction(PORTFOLIO_TESTS_V2.addr, PORTFOLIO_TESTS_V2.key, 1000000n),
        await getSafeSendUSDTTransaction(
          PORTFOLIO_TESTS_V2.addr,
          '0x0000000000000000000000000000000000000000',
          500000n
        )
      ]
    }
    const account = {
      addr: PORTFOLIO_TESTS_V2.addr,
      initialPrivileges: [],
      associatedKeys: [PORTFOLIO_TESTS_V2.key],
      creation: {
        factoryAddr: PORTFOLIO_TESTS_V2.factory,
        bytecode: PORTFOLIO_TESTS_V2.bytecode,
        salt: PORTFOLIO_TESTS_V2.salt
      },
      preferences: {
        label: DEFAULT_ACCOUNT_LABEL,
        pfp: PORTFOLIO_TESTS_V2.addr
      }
    }

    const accountStates = await getAccountsInfo([account])
    const postSimulation = await portfolio.get(PORTFOLIO_TESTS_V2.addr, {
      simulation: {
        accountOps: [accountOp],
        baseAccount: getBaseAccount(
          account,
          accountStates[accountOp.accountAddr]!['1']!,
          ethereum,
          true,
          true
        ),
        state: accountStates[accountOp.accountAddr]!['1']!
      }
    })
    const entry = postSimulation.tokens.find((x) => x.symbol === 'USDT')

    if (!entry || entry.amountPostSimulation === undefined) {
      throw new Error('Token not found or `amountPostSimulation` is not calculated')
    }

    // If there is a diff, it means the above txn simulation is successful
    // and the diff amount would be deduced from entry.amount when the txn is executed
    expect(entry.amount - entry.amountPostSimulation).toBeGreaterThan(0)
  })

  test('token simulation fails if there are two account ops but the last one has a higher nonce than expected', async () => {
    const { restore } = suppressConsole()
    const accountOp: any = {
      accountAddr: PORTFOLIO_TESTS_V2.addr,
      signingKeyAddr: PORTFOLIO_TESTS_V2.key,
      gasLimit: null,
      gasFeePayment: null,
      chainId: 1n,
      nonce: await getNonce(PORTFOLIO_TESTS_V2.addr),
      signature: '0x000000000000000000000000e5a4Dad2Ea987215460379Ab285DF87136E83BEA03',
      calls: [
        await getSafeSendUSDTTransaction(PORTFOLIO_TESTS_V2.addr, PORTFOLIO_TESTS_V2.key, 1000000n)
      ]
    }
    const account = {
      addr: PORTFOLIO_TESTS_V2.addr,
      initialPrivileges: [],
      associatedKeys: [PORTFOLIO_TESTS_V2.key],
      creation: {
        factoryAddr: PORTFOLIO_TESTS_V2.factory,
        bytecode: PORTFOLIO_TESTS_V2.bytecode,
        salt: PORTFOLIO_TESTS_V2.salt
      },
      preferences: {
        label: DEFAULT_ACCOUNT_LABEL,
        pfp: PORTFOLIO_TESTS_V2.addr
      }
    }
    const secondAccountOp = { ...accountOp }
    secondAccountOp.nonce = accountOp.nonce + 2n // wrong, should be +1n
    try {
      const accountStates = await getAccountsInfo([account])
      await portfolio.get(PORTFOLIO_TESTS_V2.addr, {
        simulation: {
          accountOps: [accountOp, secondAccountOp],
          baseAccount: getBaseAccount(
            account,
            accountStates[accountOp.accountAddr]!['1']!,
            ethereum,
            true,
            true
          ),
          state: accountStates[accountOp.accountAddr]!['1']!
        }
      })
      // portfolio.get should revert and not come here
      expect(true).toBe(false)
    } catch (e: any) {
      expect(e.message).toBe(
        'simulation error: Failed to increment the nonce to the final account op nonce'
      )
    }
    restore()
  })
  test('errors caused by a malfunctioning RPC are not swallowed', async () => {
    const { restore } = suppressConsole()
    const failingProvider = getRpcProvider(['https://invictus.ambire.com/ethereum-fail'], 1n)

    const failingPortfolio = new Portfolio(failingProvider, ethereum)

    let didThrow = false

    try {
      await failingPortfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8')
    } catch (e: any) {
      didThrow = true
      expect(e?.message).toContain('server response 404')
    }

    expect(didThrow).toBe(true)
    restore()
    // Destroy the failing provider
    failingProvider.destroy()
  })

  test('a failed NFT request keeps the tokens, the native token and the fee tokens', async () => {
    // Only the NFT request fails here, the token one goes through
    const collectionThatBreaksTheRequest = '0x000000000000000000000000000000000000dEaD'
    const originalCall = Deployless.prototype.call
    const callSpy = jest.spyOn(Deployless.prototype, 'call').mockImplementation(function (
      this: Deployless,
      methodName,
      args,
      opts
    ) {
      if (methodName === 'getAllNFTs') return Promise.reject(new Error('out of gas'))

      return originalCall.call(this, methodName, args, opts)
    })

    try {
      const result = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints: [USDT_ADDRESS],
        additionalErc721Hints: { [collectionThatBreaksTheRequest]: [1n] }
      })

      expect(callSpy).toHaveBeenCalledWith('getAllNFTs', expect.anything(), expect.anything())
      expect(result.tokens.find((t) => t.address === USDT_ADDRESS)?.amount).toBeGreaterThan(0n)
      expect(result.feeTokens.some((t) => t.address === ZeroAddress)).toBe(true)
      expect(result.feeTokens.some((t) => t.address === USDT_ADDRESS)).toBe(true)
      expect(result.collections).toEqual([])
      // A collection in a request that failed is not known to be a non-collection
      expect(result.collectionErrors).toEqual([])
      const nftErrors = result.errors.filter(
        (e) => e.name === PORTFOLIO_LIB_ERROR_NAMES.NftFetchError
      )
      expect(nftErrors).toEqual([
        expect.objectContaining({
          message: expect.stringContaining('out of gas'),
          level: 'warning'
        })
      ])
    } finally {
      callSpy.mockRestore()
    }
  })

  describe('Hints', () => {
    test('Hints are deduped', async () => {
      const additionalErc20Hints = [USDT_ADDRESS, USDT_ADDRESS.toLowerCase()]
      const portfolioInner = new Portfolio(provider, ethereum, tokenPrices)

      const result = await portfolioInner.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints
      })

      const usdtFoundTimes = result.tokens
        .map((token) => token.address)
        .filter((address) => address.toLowerCase() === USDT_ADDRESS.toLowerCase()).length

      expect(usdtFoundTimes).toBeLessThan(2)
    })
    test("Bad hints don't break the portfolio", async () => {
      const additionalErc20Hints = [
        `${USDT_ADDRESS.slice(-1)}4` // Bad hint
      ]
      const portfolioInner = new Portfolio(provider, ethereum, tokenPrices)

      const result = await portfolioInner.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints
      })

      expect(result.tokens.length).toBeGreaterThan(0)
    })
    it('Tokens with balance are returned in toBeLearned', async () => {
      const result = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        specialErc20Hints: {
          learn: [USDT_ADDRESS],
          hidden: [],
          custom: []
        }
      })

      expect(result.toBeLearned.erc20s).toContain(USDT_ADDRESS)
      expect(result.tokens.find((t) => t.address === USDT_ADDRESS)?.amount).toBeGreaterThan(0n)
    })
  })

  describe('Blacklisting', () => {
    const POLYGON_TOKEN_ADDRESS = '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619'
    const ETHEREUM_TOKEN_ADDRESS = '0xdAC17F958D2ee523a2206206994597C13D831ec7'
    const ETHEREUM_TOKEN_WITH_BLACKLISTED_SYMBOL = '0x0F2E0A2323683dd67A0a98550CACD1a2b68C762d'
    const ETHEREUM_COLLECTION_ADDRESS = '0x026224A2940bFE258D0dbE947919B62fE321F042'

    const mockBlacklist = {
      blacklistAddrs: {
        '1': [ETHEREUM_TOKEN_ADDRESS, ETHEREUM_TOKEN_WITH_BLACKLISTED_SYMBOL],
        '137': [POLYGON_TOKEN_ADDRESS]
      },
      blacklistBySymbols: ['visit to', 'claim bonus', 'free claim', 'claim', 'thefork'],
      updatedAt: Date.now()
    }

    test('should filter out blacklisted addresses on target chain', async () => {
      const additionalErc20Hints = [ETHEREUM_TOKEN_ADDRESS, ETHEREUM_TOKEN_WITH_BLACKLISTED_SYMBOL]

      const result = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints,
        blacklist: mockBlacklist
      })

      const blacklistedTokenFound = result.tokens.some(
        (t) => t.address.toLowerCase() === ETHEREUM_TOKEN_ADDRESS.toLowerCase()
      )
      const blacklistedSymbolTokenFound = result.tokens.some(
        (t) => t.address.toLowerCase() === ETHEREUM_TOKEN_WITH_BLACKLISTED_SYMBOL.toLowerCase()
      )
      expect(blacklistedTokenFound).toBe(false)
      expect(blacklistedSymbolTokenFound).toBe(false)
    })

    test('should not filter tokens on different chains', async () => {
      // ethereum portfolio should not be affected by polygon blacklist
      const result = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints: [POLYGON_TOKEN_ADDRESS],
        blacklist: mockBlacklist
      })

      // The polygon blacklist should not affect ethereum chain
      expect(result.tokens.length).toBeGreaterThan(0)
    })

    test('should respect case-insensitive address matching', async () => {
      const mixedCaseAddr = ETHEREUM_TOKEN_ADDRESS.toUpperCase()
      const result = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints: [mixedCaseAddr, USDT_ADDRESS],
        blacklist: mockBlacklist
      })

      const blacklistedTokenFound = result.tokens.some(
        (t) => t.address.toLowerCase() === ETHEREUM_TOKEN_ADDRESS.toLowerCase()
      )
      expect(blacklistedTokenFound).toBe(false)
    })

    test('should filter a held token by symbol or name pattern (case-insensitive, substring match)', async () => {
      const baseline = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints: [ETHEREUM_TOKEN_ADDRESS],
        blacklist: {
          blacklistAddrs: {},
          blacklistBySymbols: [],
          updatedAt: Date.now()
        }
      })

      const token = baseline.tokens.find(
        (t) => t.address.toLowerCase() === ETHEREUM_TOKEN_ADDRESS.toLowerCase()
      )

      if (!token) throw new Error('Expected token to be present in baseline')

      const isFilteredBy = async (pattern: string) => {
        const filtered = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
          additionalErc20Hints: [ETHEREUM_TOKEN_ADDRESS],
          blacklist: {
            blacklistAddrs: {},
            blacklistBySymbols: [pattern],
            updatedAt: Date.now()
          }
        })

        return !filtered.tokens.some(
          (t) => t.address.toLowerCase() === ETHEREUM_TOKEN_ADDRESS.toLowerCase()
        )
      }

      // Symbol match
      expect(await isFilteredBy(token.symbol.toLowerCase())).toBe(true)

      // Name match: the pattern lives in the name only, so the previous
      // symbol-only filter would not have caught it.
      const namePattern = token.name.toLowerCase()
      expect(token.name).not.toBe('')
      expect(token.symbol.toLowerCase().includes(namePattern)).toBe(false)
      expect(await isFilteredBy(namePattern)).toBe(true)
    })

    test('should filter a held collection by symbol or name pattern', async () => {
      const baseline = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc721Hints: {
          [ETHEREUM_COLLECTION_ADDRESS]: []
        },
        blacklist: {
          blacklistAddrs: {},
          blacklistBySymbols: [],
          updatedAt: Date.now()
        }
      })

      const collection = baseline.collections.find(
        (c) => c.address.toLowerCase() === ETHEREUM_COLLECTION_ADDRESS.toLowerCase()
      )

      if (!collection) {
        throw new Error('Expected collection to be present in baseline')
      }

      const isFilteredBy = async (pattern: string) => {
        const filtered = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
          additionalErc721Hints: {
            [ETHEREUM_COLLECTION_ADDRESS]: []
          },
          blacklist: {
            blacklistAddrs: {},
            blacklistBySymbols: [pattern],
            updatedAt: Date.now()
          }
        })

        return !filtered.collections.some(
          (c) => c.address.toLowerCase() === ETHEREUM_COLLECTION_ADDRESS.toLowerCase()
        )
      }

      // Symbol match
      const symbolPattern = collection.symbol
        .slice(0, Math.min(4, collection.symbol.length))
        .toLowerCase()
      expect(await isFilteredBy(symbolPattern)).toBe(true)

      // Name match: the pattern lives in the name only, so the previous
      // symbol-only filter would not have caught it. This is the common spam
      // NFT shape, where the URL/lure sits in the name and not the symbol.
      const namePattern = collection.name.toLowerCase()
      expect(collection.name).not.toBe('')
      expect(collection.symbol.toLowerCase().includes(namePattern)).toBe(false)
      expect(await isFilteredBy(namePattern)).toBe(true)
    })

    test('should never filter custom tokens even if blacklisted', async () => {
      const withoutBlacklist = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints: [ETHEREUM_TOKEN_ADDRESS],
        specialErc20Hints: {
          custom: [ETHEREUM_TOKEN_ADDRESS],
          learn: [],
          hidden: []
        },
        blacklist: {
          blacklistAddrs: {},
          blacklistBySymbols: [],
          updatedAt: Date.now()
        }
      })

      const withBlacklist = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints: [ETHEREUM_TOKEN_ADDRESS],
        specialErc20Hints: {
          custom: [ETHEREUM_TOKEN_ADDRESS],
          learn: [],
          hidden: []
        },
        blacklist: {
          blacklistAddrs: {},
          blacklistBySymbols: ['usdt'],
          updatedAt: Date.now()
        }
      })

      const customTokenFoundWithoutBlacklist = withoutBlacklist.tokens.some(
        (t) => t.address.toLowerCase() === ETHEREUM_TOKEN_ADDRESS.toLowerCase() && t.flags?.isCustom
      )
      const customTokenFoundWithBlacklist = withBlacklist.tokens.some(
        (t) => t.address.toLowerCase() === ETHEREUM_TOKEN_ADDRESS.toLowerCase() && t.flags?.isCustom
      )

      // Blacklist should not change custom-token visibility
      expect(customTokenFoundWithBlacklist).toBe(customTokenFoundWithoutBlacklist)
    })

    test('should handle empty blacklist gracefully', async () => {
      const emptyBlacklist = {
        blacklistAddrs: {},
        blacklistBySymbols: [],
        updatedAt: null
      }

      const result = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints: [USDT_ADDRESS],
        blacklist: emptyBlacklist
      })

      expect(result.tokens.length).toBeGreaterThan(0)
      expect(result.errors.length).toBe(0)
    })

    test('should handle null/undefined blacklist gracefully', async () => {
      const result = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints: [USDT_ADDRESS],
        blacklist: undefined
      })

      expect(result.tokens.length).toBeGreaterThan(0)
      expect(result.errors.length).toBe(0)
    })

    test('should combine static and dynamic blacklists', async () => {
      // STATIC_BLACKLIST has specific addresses, we add dynamic ones
      const dynamicBlacklist = {
        blacklistAddrs: {
          '1': [ETHEREUM_TOKEN_ADDRESS]
        },
        blacklistBySymbols: ['usdt'],
        updatedAt: Date.now()
      }

      const result = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints: [ETHEREUM_TOKEN_ADDRESS],
        blacklist: dynamicBlacklist
      })

      const usdtFound = result.tokens.some(
        (t) => t.address.toLowerCase() === ETHEREUM_TOKEN_ADDRESS.toLowerCase()
      )
      // USDT should be filtered due to dynamic blacklist
      expect(usdtFound).toBe(false)
    })

    test('should handle invalid checksums gracefully', async () => {
      const invalidAddresses = [
        'not_an_address',
        '0xinvalid',
        '0x0000000000000000000000000000000000000000000' // too short
      ]

      const result = await portfolio.get('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', {
        additionalErc20Hints: invalidAddresses,
        blacklist: mockBlacklist
      })

      // Should not crash and still return valid tokens
      expect(result.tokens.length).toBeGreaterThan(0)
    })
  })
})
