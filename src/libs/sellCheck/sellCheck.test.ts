import { Interface, MaxUint256, parseEther, toQuantity, ZeroAddress } from 'ethers'

import { describe, expect, jest, test } from '@jest/globals'

import { networks } from '../../consts/networks'
import { RPC_TOKEN_PRICE_CONFIGS } from '../../consts/rpcTokenPrices'
import { getRpcProvider } from '../../services/provider'
import SellChecker from '../../../contracts/compiled/SellChecker.json'
import { AccountOp } from '../accountOp/accountOp'
import { AssetType } from '../defiPositions/types'
import { compile } from '../deployless/compile'
import { TokenResult } from '../portfolio/interfaces'
import {
  APPROVAL_GAS_LIMIT,
  checkIncomingTokenSales,
  checkPageSales,
  getIncomingTokenSalesCheckKey,
  getIncomingTokensToCheckSales,
  getSellCheckRequest,
  IncomingTokenSaleRisk,
  parseSellCheckResponse,
  SELL_CHECK_BLOCKS_LATER,
  SELL_CHECK_SECONDS_LATER,
  SELL_CHECKER_ADDRESS,
  SellCheckResult,
  SimulatedBlock,
  TOKENS_PER_SELL_CHECK,
  TokenToCheckSale
} from './sellCheck'

const ethereum = networks.find(({ chainId }) => chainId === 1n)!
const ethereumSpotPrices = RPC_TOKEN_PRICE_CONFIGS['1']!.spotPrices!

const ACCOUNT = '0x0000000000000000000000000000000000000B0b'
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
// A Gas Tank fee token on Ethereum, one of our curated tokens
const STETH = '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84'
const PEPE = '0x6982508145454Ce325dDbE47a25d4ec3d2311933'
// A live token that can't be sold: its transfers into its pool revert
const FLOP = '0x81347C1C0A79c32ED57d57EBb0fc63334b1E44Fa'
const UNI = '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984'
const UNISWAP_V2_ROUTER = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D'
const UNISWAP_V3_POSITION_MANAGER = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88'
const BASE_CBBTC = '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf'
/** Aave's deposit token of cbBTC on Base, which holds all the cbBTC deposited in Aave */
const BASE_CBBTC_HOLDER = '0xBdb9300b7CDE636d9cD4AFF00f6F009fFBBc8EE6'
const TOKEN_1 = '0x1111111111111111111111111111111111111111'
const TOKEN_2 = '0x2222222222222222222222222222222222222222'

const sellCheckerInterface = new Interface(SellChecker.abi)
const erc20Interface = new Interface(['function approve(address spender, uint256 amount)'])

const makeToken = (
  address: string,
  simulationAmount: bigint | undefined,
  overrides: Partial<TokenResult> = {}
): TokenResult => ({
  symbol: 'TKN',
  name: 'Token',
  decimals: 18,
  address,
  chainId: 1n,
  amount: 0n,
  simulationAmount,
  priceIn: [],
  marketDataIn: [],
  flags: { onGasTank: false, rewardsType: null, canTopUpGasTank: false, isFeeToken: false },
  ...overrides
})

const makeAccountOp = (calls: AccountOp['calls']): AccountOp => ({
  id: 'sell-check-test',
  accountAddr: ACCOUNT,
  chainId: 1n,
  signingKeyAddr: null,
  signingKeyType: null,
  nonce: null,
  calls,
  gasLimit: null,
  signature: null,
  gasFeePayment: null
})

/**
 * The response of a simulation whose sell check returned `checks`, having checked `checkedCount`
 * tokens (all of them by default)
 */
const makeResponse = (
  checks: [status: number, sellFeeBps: number][],
  checkedCount = checks.length
): SimulatedBlock[] => [
  { calls: [{ status: '0x1', returnData: '0x' }] },
  {
    calls: [
      { status: '0x1', returnData: '0x' },
      {
        status: '0x1',
        returnData: sellCheckerInterface.encodeFunctionResult('checkSales', [checks, checkedCount])
      }
    ]
  }
]

const SOLD = 1
const FAILED = 2
const UNKNOWN = 0

describe('getIncomingTokensToCheckSales', () => {
  test('returns the tokens the transaction adds, with how much of them it adds', () => {
    expect(
      getIncomingTokensToCheckSales([makeToken(TOKEN_1, 5n), makeToken(TOKEN_2, 7n)], 1n)
    ).toEqual([
      { address: TOKEN_1, amount: 5n },
      { address: TOKEN_2, amount: 7n }
    ])
  })

  test('leaves out the tokens the transaction takes or leaves unchanged', () => {
    expect(
      getIncomingTokensToCheckSales(
        [makeToken(TOKEN_1, -5n), makeToken(TOKEN_2, 0n), makeToken(PEPE, undefined)],
        1n
      )
    ).toEqual([])
  })

  test('leaves out the native token, the wrapped native token, the stablecoins and our curated tokens', () => {
    expect(
      getIncomingTokensToCheckSales(
        [
          makeToken(ZeroAddress, 5n),
          makeToken(WETH, 5n),
          makeToken(USDC, 5n),
          makeToken(STETH, 5n),
          makeToken(TOKEN_1, 5n)
        ],
        1n
      )
    ).toEqual([{ address: TOKEN_1, amount: 5n }])
  })

  test('leaves out Gas Tank, rewards and DeFi position tokens', () => {
    const flags = makeToken(TOKEN_1, 5n).flags

    expect(
      getIncomingTokensToCheckSales(
        [
          makeToken(TOKEN_1, 5n, { flags: { ...flags, onGasTank: true } }),
          makeToken(TOKEN_1, 5n, { flags: { ...flags, rewardsType: 'wallet-rewards' } }),
          makeToken(TOKEN_1, 5n, { flags: { ...flags, defiTokenType: AssetType.Collateral } })
        ],
        1n
      )
    ).toEqual([])
  })

  test('leaves out the tokens of other networks', () => {
    expect(getIncomingTokensToCheckSales([makeToken(TOKEN_1, 5n, { chainId: 10n })], 1n)).toEqual(
      []
    )
  })

  test('checks nothing on a network whose DEXes we have no config for', () => {
    // Scroll prices only its native token from the RPC, with no DEXes configured
    expect(
      getIncomingTokensToCheckSales([makeToken(TOKEN_1, 5n, { chainId: 534352n })], 534352n)
    ).toEqual([])
  })

  test('checks every incoming token, however many there are', () => {
    const tokens = Array.from({ length: TOKENS_PER_SELL_CHECK * 2 + 1 }, (_, index) =>
      makeToken(`0x${(index + 1).toString(16).padStart(40, '0')}`, 5n)
    )

    expect(getIncomingTokensToCheckSales(tokens, 1n)).toHaveLength(tokens.length)
  })
})

describe('getIncomingTokenSalesCheckKey', () => {
  const accountOp = makeAccountOp([{ to: TOKEN_1, value: 1n, data: '0xabcdef' }])

  test('stays the same when only the amounts change, so the check runs once for the calls', () => {
    // A swap's output moves with the pool's price on every simulation
    expect(getIncomingTokenSalesCheckKey(accountOp, [{ address: TOKEN_1, amount: 100n }])).toBe(
      getIncomingTokenSalesCheckKey(accountOp, [{ address: TOKEN_1, amount: 99n }])
    )
  })

  test('changes when the incoming tokens change', () => {
    expect(getIncomingTokenSalesCheckKey(accountOp, [{ address: TOKEN_1, amount: 1n }])).not.toBe(
      getIncomingTokenSalesCheckKey(accountOp, [{ address: TOKEN_2, amount: 1n }])
    )
    expect(getIncomingTokenSalesCheckKey(accountOp, [])).not.toBe(
      getIncomingTokenSalesCheckKey(accountOp, [{ address: TOKEN_1, amount: 1n }])
    )
  })

  test('changes when the calls change', () => {
    const tokens = [{ address: TOKEN_1, amount: 1n }]

    expect(getIncomingTokenSalesCheckKey(accountOp, tokens)).not.toBe(
      getIncomingTokenSalesCheckKey(
        makeAccountOp([{ to: TOKEN_1, value: 2n, data: '0xabcdef' }]),
        tokens
      )
    )
  })
})

describe('getSellCheckRequest', () => {
  const accountOp = makeAccountOp([{ to: TOKEN_1, value: 1n, data: '0xabcdef' }])
  const tokens: TokenToCheckSale[] = [
    { address: TOKEN_1, amount: 100n },
    { address: TOKEN_2, amount: 200n }
  ]
  const latestBlock = { number: 1000, timestamp: 1_700_000_000 }
  const [request, baseBlock] = getSellCheckRequest({
    accountOp,
    tokens,
    spotPrices: ethereumSpotPrices,
    latestBlock
  })!
  const [transactionBlock, saleBlock] = request.blockStateCalls

  test('simulates on top of the block the sale block number comes from, not the latest one', () => {
    // A newer latest block could pass the sale's block number, which the RPC rejects
    expect(baseBlock).toBe(toQuantity(latestBlock.number))
  })

  test("runs the transaction's calls from the account first, with the sell checker's code in place", () => {
    expect(transactionBlock!.calls).toEqual([
      { to: TOKEN_1, value: '0x1', data: '0xabcdef', from: ACCOUNT }
    ])
    expect(transactionBlock!.stateOverrides?.[SELL_CHECKER_ADDRESS]).toEqual({
      code: SellChecker.binRuntime
    })
    // The account can pay for any call, as in the token discovery simulation
    expect(transactionBlock!.stateOverrides?.[ACCOUNT]?.balance).toBeDefined()
    expect(request.validation).toBe(false)
  })

  test('sells in a later block, after the cooldowns of normal tokens', () => {
    expect(saleBlock!.blockOverrides).toEqual({
      number: toQuantity(latestBlock.number + 1 + SELL_CHECK_BLOCKS_LATER),
      time: toQuantity(latestBlock.timestamp + SELL_CHECK_SECONDS_LATER)
    })
  })

  test('approves the sell checker from the account for each token, then sells what the transaction added', () => {
    const calls = saleBlock!.calls
    expect(calls).toHaveLength(tokens.length + 1)
    tokens.forEach(({ address }, index) => {
      expect(calls[index]).toEqual({
        from: ACCOUNT,
        to: address,
        value: '0x0',
        data: erc20Interface.encodeFunctionData('approve', [SELL_CHECKER_ADDRESS, MaxUint256]),
        // So that a token whose approval burns all the gas leaves enough for the sale
        gas: toQuantity(APPROVAL_GAS_LIMIT)
      })
    })

    const sellCheck = calls.at(-1)!
    expect(sellCheck.to).toBe(SELL_CHECKER_ADDRESS)
    const [owner, checkedTokens, amounts, search] = sellCheckerInterface.decodeFunctionData(
      'checkSales',
      sellCheck.data
    )
    expect(owner).toBe(ACCOUNT)
    expect([...checkedTokens]).toEqual([TOKEN_1, TOKEN_2])
    expect([...amounts]).toEqual([100n, 200n])
    expect(search.wrappedNative).toBe(ethereumSpotPrices.wrappedNative)
    expect([...search.stablecoins]).toEqual(ethereumSpotPrices.stablecoins)
    expect(search.factories).toHaveLength(ethereumSpotPrices.poolFactories.length)
  })
})

describe('parseSellCheckResponse', () => {
  const tokens: TokenToCheckSale[] = [{ address: TOKEN_1, amount: 100n }]

  test('reports a token whose every sale failed as one that cannot be sold', () => {
    expect(parseSellCheckResponse(makeResponse([[FAILED, 0]]), tokens).risks).toEqual([
      { address: TOKEN_1, kind: 'cannot-sell', sellFeePercent: 100 }
    ])
  })

  test('reports a token that keeps 90% or more of a sale as one that cannot be sold', () => {
    expect(parseSellCheckResponse(makeResponse([[SOLD, 10_000]]), tokens).risks).toEqual([
      { address: TOKEN_1, kind: 'cannot-sell', sellFeePercent: 100 }
    ])
    expect(parseSellCheckResponse(makeResponse([[SOLD, 9_000]]), tokens).risks).toEqual([
      { address: TOKEN_1, kind: 'cannot-sell', sellFeePercent: 90 }
    ])
  })

  test('reports a token that keeps 10% or more of a sale as having a high selling fee', () => {
    expect(parseSellCheckResponse(makeResponse([[SOLD, 3_249]]), tokens).risks).toEqual([
      { address: TOKEN_1, kind: 'high-sell-fee', sellFeePercent: 32 }
    ])
    expect(parseSellCheckResponse(makeResponse([[SOLD, 1_000]]), tokens).risks).toEqual([
      { address: TOKEN_1, kind: 'high-sell-fee', sellFeePercent: 10 }
    ])
  })

  test('reports nothing for a token sold with a fee under 10%', () => {
    expect(parseSellCheckResponse(makeResponse([[SOLD, 999]]), tokens).risks).toEqual([])
    expect(parseSellCheckResponse(makeResponse([[SOLD, 0]]), tokens).risks).toEqual([])
  })

  test('reports nothing for a token the check could tell nothing about, e.g. without pools', () => {
    expect(parseSellCheckResponse(makeResponse([[UNKNOWN, 0]]), tokens).risks).toEqual([])
  })

  test('matches each result to its token', () => {
    expect(
      parseSellCheckResponse(
        makeResponse([
          [SOLD, 0],
          [FAILED, 0]
        ]),
        [...tokens, { address: TOKEN_2, amount: 5n }]
      )
    ).toEqual({
      risks: [{ address: TOKEN_2, kind: 'cannot-sell', sellFeePercent: 100 }],
      checkedCount: 2
    })
  })

  test('reports only the tokens checked before the gas ran low, with how many they are', () => {
    // The second token wasn't checked, so its empty result says nothing about it
    expect(
      parseSellCheckResponse(
        makeResponse(
          [
            [FAILED, 0],
            [UNKNOWN, 0]
          ],
          1
        ),
        [...tokens, { address: TOKEN_2, amount: 5n }]
      )
    ).toEqual({
      risks: [{ address: TOKEN_1, kind: 'cannot-sell', sellFeePercent: 100 }],
      checkedCount: 1
    })
  })

  test('throws, rather than reporting the tokens as safe, when the sell check itself failed', () => {
    const response = makeResponse([[SOLD, 0]])
    response[1]!.calls[1] = { status: '0x0', returnData: '0x', error: { message: 'out of gas' } }

    expect(() => parseSellCheckResponse(response, tokens)).toThrow('out of gas')
  })

  test('throws when the response has no sell check', () => {
    expect(() => parseSellCheckResponse([], tokens)).toThrow()
  })
})

describe('checkPageSales', () => {
  const tokens: TokenToCheckSale[] = [
    { address: TOKEN_1, amount: 1n },
    { address: TOKEN_2, amount: 2n },
    { address: PEPE, amount: 3n }
  ]
  const risk = (address: string) => ({
    address,
    kind: 'cannot-sell' as const,
    sellFeePercent: 100
  })

  test('asks again for the tokens a request did not get to before the gas ran low', async () => {
    const requestSales = jest.fn<(tokens: TokenToCheckSale[]) => Promise<SellCheckResult>>(
      async (requested) => ({ risks: [risk(requested[0]!.address)], checkedCount: 1 })
    )

    expect(await checkPageSales(requestSales, tokens)).toEqual({
      risks: tokens.map(({ address }) => risk(address)),
      error: null
    })
    expect(requestSales.mock.calls.map(([requested]) => requested.length)).toEqual([3, 2, 1])
  })

  test('leaves out, with an error, a token that alone needs more gas than a request gets', async () => {
    const requestSales = jest.fn<(tokens: TokenToCheckSale[]) => Promise<SellCheckResult>>(
      async (requested) =>
        requested[0]!.address === TOKEN_1
          ? { risks: [], checkedCount: 0 }
          : { risks: [risk(requested[0]!.address)], checkedCount: requested.length }
    )

    const result = await checkPageSales(requestSales, tokens)

    expect(result.risks).toEqual([risk(TOKEN_2)])
    expect(result.error?.message).toContain(TOKEN_1)
  })

  test('stops when two requests in a row check nothing, as no token gets enough gas', async () => {
    const requestSales = jest.fn<(tokens: TokenToCheckSale[]) => Promise<SellCheckResult>>(
      async () => ({ risks: [], checkedCount: 0 })
    )

    const result = await checkPageSales(requestSales, tokens)

    expect(result).toEqual({ risks: [], error: expect.any(Error) })
    expect(requestSales).toHaveBeenCalledTimes(2)
  })

  test('keeps what earlier requests found when a later one fails', async () => {
    const requestSales = jest
      .fn<(tokens: TokenToCheckSale[]) => Promise<SellCheckResult>>()
      .mockResolvedValueOnce({ risks: [risk(TOKEN_1)], checkedCount: 1 })
      .mockRejectedValueOnce(new Error('request failed'))

    expect(await checkPageSales(requestSales, tokens)).toEqual({
      risks: [risk(TOKEN_1)],
      error: new Error('request failed')
    })
  })
})

describe('checkIncomingTokenSales', () => {
  const latestBlock = { number: 1000, timestamp: 1_700_000_000 }

  test('checks nothing, without calling the RPC, when there are no tokens', async () => {
    const send = jest.fn()
    const provider = { send, getBlock: jest.fn() } as any

    expect(
      await checkIncomingTokenSales({ provider, accountOp: makeAccountOp([]), tokens: [] })
    ).toEqual({ risks: [], error: null })
    expect(send).not.toHaveBeenCalled()
  })

  test('sends the request with eth_simulateV1 and reports what the sell check found', async () => {
    const send = jest.fn<(method: string, params: unknown) => Promise<SimulatedBlock[]>>(async () =>
      makeResponse([[FAILED, 0]])
    )
    const provider = { send, getBlock: jest.fn(async () => latestBlock) } as any

    expect(
      await checkIncomingTokenSales({
        provider,
        accountOp: makeAccountOp([{ to: TOKEN_1, value: 0n, data: '0x' }]),
        tokens: [{ address: TOKEN_1, amount: 100n }]
      })
    ).toEqual({
      risks: [{ address: TOKEN_1, kind: 'cannot-sell', sellFeePercent: 100 }],
      error: null
    })
    expect(send).toHaveBeenCalledWith('eth_simulateV1', expect.any(Array))
  })

  test(`checks the tokens in pages of ${TOKENS_PER_SELL_CHECK}, on top of the same block`, async () => {
    const tokens = Array.from({ length: TOKENS_PER_SELL_CHECK + 2 }, (_, index) => ({
      address: `0x${(index + 1).toString(16).padStart(40, '0')}`,
      amount: 1n
    }))
    const send = jest.fn<(method: string, params: any) => Promise<SimulatedBlock[]>>(
      async (_, [request]) => {
        const sellCheck = request.blockStateCalls.at(-1).calls.at(-1)
        const [, pageTokens] = sellCheckerInterface.decodeFunctionData('checkSales', sellCheck.data)

        return makeResponse(pageTokens.map(() => [FAILED, 0]))
      }
    )
    const getBlock = jest.fn(async () => latestBlock)

    const { risks } = await checkIncomingTokenSales({
      provider: { send, getBlock } as any,
      accountOp: makeAccountOp([{ to: TOKEN_1, value: 0n, data: '0x' }]),
      tokens
    })

    expect(risks.map(({ address }) => address)).toEqual(tokens.map(({ address }) => address))
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls.map(([, [, block]]) => block)).toEqual([
      toQuantity(latestBlock.number),
      toQuantity(latestBlock.number)
    ])
    expect(getBlock).toHaveBeenCalledTimes(1)
  })

  test('returns the error, with nothing to warn about, when the RPC does not support eth_simulateV1', async () => {
    const provider = {
      send: jest.fn(async () => {
        throw new Error('the method eth_simulateV1 does not exist')
      }),
      getBlock: jest.fn(async () => latestBlock)
    } as any

    const result = await checkIncomingTokenSales({
      provider,
      accountOp: makeAccountOp([{ to: TOKEN_1, value: 0n, data: '0x' }]),
      tokens: [{ address: TOKEN_1, amount: 100n }]
    })

    expect(result.risks).toEqual([])
    expect(result.error?.message).toContain('eth_simulateV1')
  })

  test('throws when the latest block is unavailable', async () => {
    const provider = { send: jest.fn(), getBlock: jest.fn(async () => null) } as any

    await expect(
      checkIncomingTokenSales({
        provider,
        accountOp: makeAccountOp([{ to: TOKEN_1, value: 0n, data: '0x' }]),
        tokens: [{ address: TOKEN_1, amount: 100n }]
      })
    ).rejects.toThrow('latest block')
  })

  describe('against the live RPC', () => {
    const provider = getRpcProvider(ethereum.rpcUrls, ethereum.chainId)
    /** Buys the token with 0.05 ETH through Uniswap v2 */
    const buy = (token: string) =>
      makeAccountOp([
        {
          to: UNISWAP_V2_ROUTER,
          value: parseEther('0.05'),
          data: new Interface([
            'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable'
          ]).encodeFunctionData('swapExactETHForTokensSupportingFeeOnTransferTokens', [
            0,
            [WETH, token],
            ACCOUNT,
            MaxUint256
          ])
        }
      ])

    test('reports nothing for a normal token bought in the transaction', async () => {
      // Less than 0.05 ETH buys, so that the sale doesn't depend on PEPE's price
      const tokens = [{ address: PEPE, amount: 1_000_000n * 10n ** 18n }]

      expect(await checkIncomingTokenSales({ provider, accountOp: buy(PEPE), tokens })).toEqual({
        risks: [],
        error: null
      })
    })

    test('sells what the account holds when the transaction now brings in less than the portfolio simulation saw', async () => {
      // As when the pool moved since the portfolio simulation: selling more than the account
      // holds would fail, and a normal token would look like one that can't be sold
      const tokens = [{ address: PEPE, amount: MaxUint256 }]

      expect(await checkIncomingTokenSales({ provider, accountOp: buy(PEPE), tokens })).toEqual({
        risks: [],
        error: null
      })
    })

    test('reports nothing for a token with no pools on the DEXes it knows', async () => {
      const tokens = [{ address: TOKEN_1, amount: 100n }]

      expect(await checkIncomingTokenSales({ provider, accountOp: buy(PEPE), tokens })).toEqual({
        risks: [],
        error: null
      })
    })

    test('reports nothing for a token the account does not hold', async () => {
      // UNI, which the transaction doesn't buy: there's nothing to sell, so nothing to tell
      const tokens = [{ address: UNI, amount: 10n ** 18n }]

      expect(await checkIncomingTokenSales({ provider, accountOp: buy(PEPE), tokens })).toEqual({
        risks: [],
        error: null
      })
    })

    test("checks the other tokens when one has no code, so that it can't hide them", async () => {
      // A token whose balance can't be read (no code, or a reply that isn't a number) must not
      // make the whole check fail, which would hide FLOP
      const tokens = [
        { address: TOKEN_1, amount: 100n },
        { address: FLOP, amount: MaxUint256 }
      ]

      expect(await checkIncomingTokenSales({ provider, accountOp: buy(FLOP), tokens })).toEqual({
        risks: [{ address: FLOP, kind: 'cannot-sell', sellFeePercent: 100 }],
        error: null
      })
    })

    test("checks the other tokens when one burns all the gas it's given, so that it can't hide them", async () => {
      // Puts code that loops until it runs out of gas at TOKEN_2, so its approval and its balance
      // use up whatever gas they get
      const tokens = [
        { address: TOKEN_2, amount: 100n },
        { address: FLOP, amount: MaxUint256 }
      ]
      const latestBlock = (await provider.getBlock('latest'))!
      const request = getSellCheckRequest({
        accountOp: buy(FLOP),
        tokens,
        spotPrices: ethereumSpotPrices,
        latestBlock
      })!
      request[0].blockStateCalls[0]!.stateOverrides![TOKEN_2] = { code: '0x5b600056' }

      const response: SimulatedBlock[] = await provider.send('eth_simulateV1', request)

      expect(parseSellCheckResponse(response, tokens)).toEqual({
        risks: [{ address: FLOP, kind: 'cannot-sell', sellFeePercent: 100 }],
        checkedCount: 2
      })
    })

    test('reports a token whose transfers into its pool revert as one that cannot be sold', async () => {
      // FLOP is a live token: this fails if its pool is ever emptied
      const tokens = [{ address: FLOP, amount: MaxUint256 }]

      expect(await checkIncomingTokenSales({ provider, accountOp: buy(FLOP), tokens })).toEqual({
        risks: [{ address: FLOP, kind: 'cannot-sell', sellFeePercent: 100 }],
        error: null
      })
    })

    test('reports nothing for a sale that is large for the pools, which goes through many prices', async () => {
      const base = networks.find(({ chainId }) => chainId === 8453n)!
      const baseProvider = getRpcProvider([base.selectedRpcUrl], base.chainId)
      const tokens = [{ address: BASE_CBBTC, amount: 165n * 10n ** 8n }]
      const request = getSellCheckRequest({
        accountOp: { ...makeAccountOp([]), chainId: base.chainId },
        tokens,
        spotPrices: RPC_TOKEN_PRICE_CONFIGS['8453']!.spotPrices!,
        latestBlock: (await baseProvider.getBlock('latest'))!
      })!
      request[0].blockStateCalls[0]!.calls = [
        {
          from: BASE_CBBTC_HOLDER,
          to: BASE_CBBTC,
          value: '0x0',
          data: new Interface(['function transfer(address to, uint256 amount)']).encodeFunctionData(
            'transfer',
            [ACCOUNT, tokens[0]!.amount]
          )
        }
      ]
      const response: SimulatedBlock[] = await baseProvider.send('eth_simulateV1', request)

      expect(response[0]!.calls[0]!.status).toBe('0x1')
      expect(response.at(-1)!.calls.at(-1)!.status).toBe('0x1')
      expect(parseSellCheckResponse(response, tokens)).toEqual({ risks: [], checkedCount: 1 })
    })

    test.each<
      [
        string,
        { maxTransfer?: bigint; receivedPercent?: number; isPoolDrained?: boolean },
        IncomingTokenSaleRisk['kind'][]
      ]
    >([
      ['nothing for a token without restrictions', {}, []],
      [
        'a token that cannot be sold in the amount the account gets',
        { maxTransfer: parseEther('50') },
        ['cannot-sell']
      ],
      ['a token that keeps a part of each sale', { receivedPercent: 50 }, ['cannot-sell']],
      [
        'nothing for a token without restrictions, though the pool is drained',
        { isPoolDrained: true },
        []
      ],
      [
        'a token that cannot be moved to the pool, though the pool is drained',
        { isPoolDrained: true, maxTransfer: parseEther('50') },
        ['cannot-sell']
      ]
    ])(
      'reports %s, in a Uniswap v3 pool smaller than the sale',
      async (
        _,
        { maxTransfer = 0n, receivedPercent = 100, isPoolDrained = false },
        expectedKinds
      ) => {
        const { abi, binRuntime } = compile('DepositTokenMock', {
          contractsFolder: 'test/contracts'
        })
        const mockInterface = new Interface(abi)
        const wethInterface = new Interface([
          'function deposit() payable',
          'function approve(address spender, uint256 amount)',
          'function transfer(address to, uint256 amount)'
        ])
        const positionManagerInterface = new Interface([
          'function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96) returns (address pool)',
          'function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params)'
        ])
        const toCall = (to: string, data: string, value = 0n) => ({ to, data, value })
        const configure = (received: number) =>
          toCall(
            TOKEN_1,
            mockInterface.encodeFunctionData('configure', [
              ZeroAddress,
              ZeroAddress,
              ZeroAddress,
              0,
              received
            ])
          )
        const inPool = parseEther('5')
        const tokens = [{ address: TOKEN_1, amount: parseEther('100') }]
        const approval = [UNISWAP_V3_POSITION_MANAGER, MaxUint256]
        const createPool = toCall(
          UNISWAP_V3_POSITION_MANAGER,
          positionManagerInterface.encodeFunctionData('createAndInitializePoolIfNecessary', [
            TOKEN_1,
            WETH,
            3000,
            // The lowest price a sale can move a pool to, or one token for one WETH
            isPoolDrained ? 4295128740n : 2n ** 96n
          ])
        )
        // What creating it would return, as it's not created until the transaction
        const [pool] = positionManagerInterface.decodeFunctionResult(
          'createAndInitializePoolIfNecessary',
          await provider.call({ ...createPool, from: ACCOUNT })
        )
        const fillPool = isPoolDrained
          ? toCall(WETH, wethInterface.encodeFunctionData('transfer', [pool, 1n]))
          : toCall(
              UNISWAP_V3_POSITION_MANAGER,
              positionManagerInterface.encodeFunctionData('mint', [
                [TOKEN_1, WETH, 3000, -887220, 887220, inPool, inPool, 0, 0, ACCOUNT, MaxUint256]
              ])
            )
        const request = getSellCheckRequest({
          accountOp: makeAccountOp([
            configure(100),
            toCall(
              TOKEN_1,
              mockInterface.encodeFunctionData('mint', [ACCOUNT, tokens[0]!.amount + inPool])
            ),
            toCall(TOKEN_1, mockInterface.encodeFunctionData('approve', approval)),
            toCall(WETH, wethInterface.encodeFunctionData('deposit'), inPool),
            toCall(WETH, wethInterface.encodeFunctionData('approve', approval)),
            createPool,
            fillPool,
            // Only once the pool is filled
            configure(receivedPercent),
            toCall(TOKEN_1, mockInterface.encodeFunctionData('setMaxTransfer', [maxTransfer]))
          ]),
          tokens,
          spotPrices: ethereumSpotPrices,
          latestBlock: (await provider.getBlock('latest'))!
        })!
        request[0].blockStateCalls[0]!.stateOverrides![TOKEN_1] = { code: binRuntime }
        const response: SimulatedBlock[] = await provider.send('eth_simulateV1', request)

        expect(response[0]!.calls.every(({ status }) => status === '0x1')).toBe(true)
        expect(parseSellCheckResponse(response, tokens).risks.map(({ kind }) => kind)).toEqual(
          expectedKinds
        )
      }
    )
  })
})
