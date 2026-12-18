import { Interface, MaxUint256, parseEther, ZeroAddress } from 'ethers'

import { getRpcTokenPriceConfig, PoolFactoryKind } from '../../src/consts/rpcTokenPrices'
import { RPCProvider } from '../../src/interfaces/provider'
import { AccountOp } from '../../src/libs/accountOp/accountOp'
import { getEthSimulateV1Params } from '../../src/libs/tracer/ethSimulatev1'

type Calls = AccountOp['calls']

/** A lending pool of Aave v3, or of one of its forks, with what to deposit in it and borrow */
export type LendingMarket = {
  chainId: bigint
  lendingPool: string
  /** What to deposit. The wrapped native token by default. */
  deposited?: {
    token: string
    /** How much is deposited. A quarter of it goes to the deposit token's DEX pool. */
    amount: bigint
    /** Gets at least `amount` of the token with the native one */
    getTokenCalls: (account: string) => Calls
  }
  /** What to borrow. 7 of the wrapped native token by default. */
  borrowed?: { token: string; amount: bigint }
}

const DEFAULT_DEPOSIT = parseEther('20')
const DEFAULT_LOAN = parseEther('7')
/** How much of the wrapped native token goes to the deposit token's DEX pool */
const NATIVE_IN_POOL = parseEther('5')
/** Aave's variable interest rate */
const VARIABLE_RATE = 2
/** The amounts of a deposit token are rounded by a few wei when it's moved */
const ROUNDING = 10n

const erc20Interface = new Interface([
  'function deposit() payable',
  'function approve(address spender, uint256 amount)',
  'function transfer(address to, uint256 amount)'
])
const lendingPoolInterface = new Interface([
  'function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)',
  'function borrow(address asset, uint256 amount, uint256 rateMode, uint16 referralCode, address onBehalfOf)',
  'function getReserveData(address asset) view returns ((uint256 configuration, uint128 liquidityIndex, uint128 liquidityRate, uint128 variableBorrowIndex, uint128 variableBorrowRate, uint128 stableBorrowRate, uint40 updatedAt, uint16 id, address depositToken) reserve)'
])
const pairInterface = new Interface([
  'function getPair(address tokenA, address tokenB) view returns (address)',
  'function createPair(address tokenA, address tokenB) returns (address)',
  'function mint(address to)'
])

/** The Uniswap v2 pair of the token and the wrapped native one, with the call that creates it, if needed */
export const getNativePair = async (
  provider: RPCProvider,
  chainId: bigint,
  token: string
): Promise<{ pair: string; createPairCalls: Calls }> => {
  const { wrappedNative, poolFactories } = getRpcTokenPriceConfig(chainId)!.spotPrices!
  const { factory } = poolFactories.find(({ kind }) => kind === PoolFactoryKind.UniswapV2)!
  const callFactory = async (method: 'getPair' | 'createPair'): Promise<string> => {
    const data = pairInterface.encodeFunctionData(method, [token, wrappedNative])
    const [pair] = pairInterface.decodeFunctionResult(
      method,
      await provider.call({ to: factory, data })
    )
    return pair
  }

  const existingPair = await callFactory('getPair')
  if (existingPair !== ZeroAddress) return { pair: existingPair, createPairCalls: [] }

  return {
    // What creating it would return, as it's not created until the transaction
    pair: await callFactory('createPair'),
    createPairCalls: [
      {
        to: factory,
        value: 0n,
        data: pairInterface.encodeFunctionData('createPair', [token, wrappedNative])
      }
    ]
  }
}

/** Wraps enough of the native token to fill the pair's other side, and adds the liquidity */
export const getFillPairCalls = (pair: string, wrappedNative: string, account: string): Calls => [
  {
    to: wrappedNative,
    value: NATIVE_IN_POOL,
    data: erc20Interface.encodeFunctionData('deposit')
  },
  {
    to: wrappedNative,
    value: 0n,
    data: erc20Interface.encodeFunctionData('transfer', [pair, NATIVE_IN_POOL])
  },
  { to: pair, value: 0n, data: pairInterface.encodeFunctionData('mint', [account]) }
]

/**
 * The calls that deposit in the lending pool, put a part of the deposit token in a DEX pool, so
 * that there's always one to sell it into, and borrow against the rest when `hasLoan`
 */
export const getLendingDeposit = async ({
  provider,
  market: { chainId, lendingPool, deposited, borrowed },
  account,
  hasLoan
}: {
  provider: RPCProvider
  market: LendingMarket
  account: string
  hasLoan: boolean
}): Promise<{ depositToken: string; amount: bigint; calls: Calls }> => {
  const { wrappedNative } = getRpcTokenPriceConfig(chainId)!.spotPrices!
  const token = deposited?.token || wrappedNative
  const depositAmount = deposited?.amount || DEFAULT_DEPOSIT
  const getTokenCalls: Calls = deposited?.getTokenCalls(account) || [
    { to: wrappedNative, value: depositAmount, data: erc20Interface.encodeFunctionData('deposit') }
  ]
  const [{ depositToken }] = lendingPoolInterface.decodeFunctionResult(
    'getReserveData',
    await provider.call({
      to: lendingPool,
      data: lendingPoolInterface.encodeFunctionData('getReserveData', [token])
    })
  )
  const { pair, createPairCalls } = await getNativePair(provider, chainId, depositToken)
  const amountInPool = depositAmount / 4n
  const loan = borrowed || { token: wrappedNative, amount: DEFAULT_LOAN }

  return {
    depositToken,
    amount: depositAmount - amountInPool - ROUNDING,
    calls: [
      ...getTokenCalls,
      {
        to: token,
        value: 0n,
        data: erc20Interface.encodeFunctionData('approve', [lendingPool, MaxUint256])
      },
      {
        to: lendingPool,
        value: 0n,
        data: lendingPoolInterface.encodeFunctionData('supply', [token, depositAmount, account, 0])
      },
      ...createPairCalls,
      {
        to: depositToken,
        value: 0n,
        data: erc20Interface.encodeFunctionData('transfer', [pair, amountInPool])
      },
      ...getFillPairCalls(pair, wrappedNative, account),
      ...(hasLoan
        ? [
            {
              to: lendingPool,
              value: 0n,
              data: lendingPoolInterface.encodeFunctionData('borrow', [
                loan.token,
                loan.amount,
                VARIABLE_RATE,
                0,
                account
              ])
            }
          ]
        : [])
    ]
  }
}

/**
 * Simulates the transaction, then moving `amount` of the token out of the account
 * @returns whether every call of the transaction went through, and whether the token could be moved
 */
export const simulateMovingToken = async (
  provider: RPCProvider,
  accountOp: AccountOp,
  token: string,
  amount: bigint
): Promise<{ isTransactionSuccessful: boolean; canMoveToken: boolean }> => {
  const [{ blockStateCalls, validation }, block] = getEthSimulateV1Params(accountOp)!.params
  const move = {
    from: accountOp.accountAddr,
    to: token,
    data: erc20Interface.encodeFunctionData('transfer', [
      '0x000000000000000000000000000000000000dEaD',
      amount
    ])
  }
  const [transaction, moving]: { calls: { status: string }[] }[] = await provider.send(
    'eth_simulateV1',
    [{ blockStateCalls: [...blockStateCalls, { calls: [move] }], validation }, block]
  )

  return {
    isTransactionSuccessful: transaction!.calls.every(({ status }) => status === '0x1'),
    canMoveToken: moving!.calls[0]!.status === '0x1'
  }
}
