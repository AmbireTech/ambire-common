import { Interface, MaxUint256, parseEther, parseUnits, toQuantity } from 'ethers'

import { describe, expect, test } from '@jest/globals'

import {
  getFillPairCalls,
  getLendingDeposit,
  getNativePair,
  LendingMarket,
  simulateMovingToken
} from '../../../test/helpers/lendingDeposit'
import { networks } from '../../consts/networks'
import { getRpcTokenPriceConfig } from '../../consts/rpcTokenPrices'
import { getRpcProvider } from '../../services/provider'
import { AccountOp } from '../accountOp/accountOp'
import { AAVE_V3 } from '../defiPositions/rpc/aaveV3/addresses'
import { compile } from '../deployless/compile'
import {
  checkIncomingTokenSales,
  getSellCheckRequest,
  parseSellCheckResponse,
  SimulatedBlock
} from './sellCheck'

const ACCOUNT = '0x0000000000000000000000000000000000000B0b'
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'
const WBTC = '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7'
const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
const POLYGON_USDC = '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359'
const UNISWAP_V2_ROUTER = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D'
const SPARK_ETHEREUM = '0xC13e21B648A5Ee794902342038FF3aDAB66BE987'
const AAVE_ETHEREUM = AAVE_V3['1'].poolAddr
const A_ETH_WBTC = '0x5Ee5bf7ae06D1Be5997A1A72006FE6C607eC6DE8'
const GNOSIS_RPC_URL = 'https://rpc.gnosischain.com'
/** These simulate several transactions each, on live networks */
const LIVE_TEST_TIMEOUT = 60_000

const getProvider = (chainId: bigint) => {
  const network = networks.find((n) => n.chainId === chainId)
  return getRpcProvider([network?.selectedRpcUrl || GNOSIS_RPC_URL], chainId)
}

const makeAccountOp = (chainId: bigint, calls: AccountOp['calls']): AccountOp => ({
  id: 'sell-check-lending-test',
  accountAddr: ACCOUNT,
  chainId,
  signingKeyAddr: null,
  signingKeyType: null,
  nonce: null,
  calls,
  gasLimit: null,
  signature: null,
  gasFeePayment: null
})

const routerInterface = new Interface([
  'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable'
])
/** 0.2 WBTC, which, unlike the wrapped native token, has to be sold once withdrawn */
const depositedWbtc: NonNullable<LendingMarket['deposited']> = {
  token: WBTC,
  amount: parseUnits('0.2', 8),
  getTokenCalls: (account) => [
    {
      to: UNISWAP_V2_ROUTER,
      value: parseEther('20'),
      data: routerInterface.encodeFunctionData('swapExactETHForTokens', [
        parseUnits('0.2', 8),
        [WETH, WBTC],
        account,
        MaxUint256
      ])
    }
  ]
}

const aave = (chainId: keyof typeof AAVE_V3, rest: Partial<LendingMarket> = {}): LendingMarket => ({
  chainId: BigInt(chainId),
  lendingPool: AAVE_V3[chainId].poolAddr,
  ...rest
})
const spark = (rest: Partial<LendingMarket> = {}): LendingMarket => ({
  chainId: 1n,
  lendingPool: SPARK_ETHEREUM,
  ...rest
})

/**
 * Left out: Avalanche, whose RPC has no `eth_simulateV1`, so nothing is checked there, and Spark
 * on Gnosis, whose markets are all frozen, so nothing can be deposited
 */
const MARKETS: [string, LendingMarket][] = [
  ['Aave on Ethereum, WETH', aave('1')],
  [
    'Aave on Ethereum, WBTC',
    aave('1', {
      deposited: depositedWbtc,
      borrowed: { token: USDC, amount: parseUnits('1000', 6) }
    })
  ],
  ['Aave on Base, WETH', aave('8453')],
  ['Aave on Arbitrum, WETH', aave('42161')],
  ['Aave on Optimism, WETH', aave('10')],
  // WPOL can't be borrowed
  [
    'Aave on Polygon, WPOL',
    aave('137', { borrowed: { token: POLYGON_USDC, amount: parseUnits('0.5', 6) } })
  ],
  ['Aave on BNB Smart Chain, WBNB', aave('56')],
  ['Aave on Gnosis, WXDAI', aave('100')],
  ['Spark on Ethereum, WETH', spark()],
  [
    'Spark on Ethereum, WBTC',
    spark({
      deposited: depositedWbtc,
      borrowed: { token: DAI, amount: parseEther('1000') }
    })
  ]
]

describe('checkIncomingTokenSales with lending deposits, against the live RPCs', () => {
  test.each(MARKETS)(
    'reports nothing for a deposit, with or without a loan: %s',
    async (_, market) => {
      const provider = getProvider(market.chainId)
      const check = async (hasLoan: boolean) => {
        const { depositToken, amount, calls } = await getLendingDeposit({
          provider,
          market,
          account: ACCOUNT,
          hasLoan
        })
        const accountOp = makeAccountOp(market.chainId, calls)

        return {
          ...(await simulateMovingToken(provider, accountOp, depositToken, amount)),
          ...(await checkIncomingTokenSales({
            provider,
            accountOp,
            tokens: [{ address: depositToken, amount }]
          }))
        }
      }

      expect(await check(false)).toEqual({
        isTransactionSuccessful: true,
        canMoveToken: true,
        risks: [],
        error: null
      })
      // The loan keeps the deposit in the account, so a sale of all of it fails
      expect(await check(true)).toEqual({
        isTransactionSuccessful: true,
        canMoveToken: false,
        risks: [],
        error: null
      })
    },
    LIVE_TEST_TIMEOUT
  )

  test(
    'reports nothing for a deposit token whose only pools are empty, in an account that uses several assets',
    async () => {
      // Going through every price of an empty pool, plus what Aave checks for each asset the
      // account uses, took more gas than a sale may, which looked like a failed sale
      const lendingPoolInterface = new Interface([
        'function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)',
        'function borrow(address asset, uint256 amount, uint256 rateMode, uint16 referralCode, address onBehalfOf)'
      ])
      const erc20Interface = new Interface([
        'function deposit() payable',
        'function approve(address spender, uint256 amount)'
      ])
      const toCall = (to: string, data: string, value = 0n) => ({ to, value, data })
      const supply = (token: string, amount: bigint) => [
        toCall(token, erc20Interface.encodeFunctionData('approve', [AAVE_ETHEREUM, MaxUint256])),
        toCall(
          AAVE_ETHEREUM,
          lendingPoolInterface.encodeFunctionData('supply', [token, amount, ACCOUNT, 0])
        )
      ]
      const borrow = (token: string, amount: bigint) =>
        toCall(
          AAVE_ETHEREUM,
          lendingPoolInterface.encodeFunctionData('borrow', [token, amount, 2, 0, ACCOUNT])
        )
      const amount = parseUnits('0.048', 8)
      const provider = getProvider(1n)
      const accountOp = makeAccountOp(1n, [
        ...depositedWbtc.getTokenCalls(ACCOUNT),
        ...supply(WBTC, amount),
        toCall(WETH, erc20Interface.encodeFunctionData('deposit'), parseEther('5')),
        ...supply(WETH, parseEther('5')),
        borrow(USDC, parseUnits('500', 6)),
        borrow(USDT, parseUnits('500', 6)),
        borrow(DAI, parseEther('500'))
      ])

      expect(await simulateMovingToken(provider, accountOp, A_ETH_WBTC, 1n)).toMatchObject({
        isTransactionSuccessful: true
      })
      expect(
        await checkIncomingTokenSales({
          provider,
          accountOp,
          tokens: [{ address: A_ETH_WBTC, amount }]
        })
      ).toEqual({ risks: [], error: null })
    },
    LIVE_TEST_TIMEOUT
  )

  describe('with a token that names a lending pool but refuses to be sold', () => {
    const TOKEN = '0x1111111111111111111111111111111111111111'
    const TOKEN_WITHOUT_POOLS = '0x2222222222222222222222222222222222222222'
    const ADDRESS_WITHOUT_CODE = '0x3333333333333333333333333333333333333333'
    const { abi, binRuntime } = compile('DepositTokenMock', { contractsFolder: 'test/contracts' })
    const mockInterface = new Interface(abi)
    const wethInterface = new Interface([
      'function deposit() payable',
      'function transfer(address to, uint256 amount)'
    ])
    const amount = parseEther('100')

    const checkToken = async ({
      lendingPool = TOKEN,
      underlying = WETH,
      paidPercent = 100,
      receivedPercent = 100,
      gas
    }: {
      lendingPool?: string
      underlying?: string
      paidPercent?: number
      receivedPercent?: number
      /** The gas of the sell check. As much as the RPC gives by default. */
      gas?: bigint
    }) => {
      const provider = getProvider(1n)
      const { pair, createPairCalls } = await getNativePair(provider, 1n, TOKEN)
      const callMock = (to: string, method: string, args: unknown[]) => ({
        to,
        value: 0n,
        data: mockInterface.encodeFunctionData(method, args)
      })
      const accountOp = makeAccountOp(1n, [
        ...createPairCalls,
        callMock(TOKEN, 'mint', [ACCOUNT, amount]),
        callMock(TOKEN, 'mint', [pair, amount]),
        ...getFillPairCalls(pair, WETH, ACCOUNT),
        // What the token pays the withdrawals with
        callMock(TOKEN_WITHOUT_POOLS, 'mint', [TOKEN, amount]),
        {
          to: WETH,
          value: amount,
          data: wethInterface.encodeFunctionData('deposit')
        },
        {
          to: WETH,
          value: 0n,
          data: wethInterface.encodeFunctionData('transfer', [TOKEN, amount])
        },
        callMock(TOKEN, 'configure', [lendingPool, underlying, pair, paidPercent, receivedPercent])
      ])
      const tokens = [{ address: TOKEN, amount }]
      const request = getSellCheckRequest({
        accountOp,
        tokens,
        spotPrices: getRpcTokenPriceConfig(1n)!.spotPrices!,
        latestBlock: (await provider.getBlock('latest'))!
      })!
      const { stateOverrides } = request[0].blockStateCalls[0]!
      stateOverrides![TOKEN] = { code: binRuntime }
      stateOverrides![TOKEN_WITHOUT_POOLS] = { code: binRuntime }
      if (gas) request[0].blockStateCalls.at(-1)!.calls.at(-1)!.gas = toQuantity(gas)
      const response: SimulatedBlock[] = await provider.send('eth_simulateV1', request)

      expect(response[0]!.calls.every(({ status }) => status === '0x1')).toBe(true)
      return parseSellCheckResponse(response, tokens).risks
    }

    test(
      'reports nothing when the withdrawal pays out in full',
      async () => {
        // The same token as in the cases below, so that they fail only for what they change
        expect(await checkToken({})).toEqual([])
      },
      LIVE_TEST_TIMEOUT
    )

    test.each([
      ['the withdrawal pays nothing', { paidPercent: 0 }],
      ['the withdrawal pays only a part', { paidPercent: 50 }],
      ['less of it arrives than was taken', { receivedPercent: 1 }],
      ['there is not enough gas to try the withdrawal', { gas: 3_000_000n }],
      ['the withdrawal pays a token that cannot be sold', { underlying: TOKEN_WITHOUT_POOLS }],
      ["the named pool is Aave's, which did not issue the token", { lendingPool: AAVE_ETHEREUM }],
      ['the named pool has no code', { lendingPool: ADDRESS_WITHOUT_CODE }]
    ])(
      'reports it as one that cannot be sold when %s',
      async (_, options) => {
        expect(await checkToken(options)).toEqual([
          { address: TOKEN, kind: 'cannot-sell', sellFeePercent: 100 }
        ])
      },
      LIVE_TEST_TIMEOUT
    )
  })
})
