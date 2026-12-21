import { Interface, MaxUint256, toQuantity, ZeroAddress } from 'ethers'

import SellChecker from '../../../contracts/compiled/SellChecker.json'
import { getRpcTokenPriceConfig, SpotPriceConfig } from '../../consts/rpcTokenPrices'
import { RPCProvider } from '../../interfaces/provider'
import isSameAddr from '../../utils/isSameAddr'
import { paginate } from '../../utils/paginate'
import { AccountOp, getSignableCalls } from '../accountOp/accountOp'
import { TokenResult } from '../portfolio/interfaces'
import { getPoolSearch, isCuratedToken } from '../tokenPrices/rpcTokenPrices'
import { getEthSimulateV1Params } from '../tracer/ethSimulatev1'

/**
 * Where the sell checker's code is put in the simulation. Nothing is deployed there, so the
 * address can't belong to anyone.
 */
export const SELL_CHECKER_ADDRESS = '0x000000000000000000000000000000000005E11C'
/**
 * How many blocks after the transaction the sale is simulated in. Selling in the same block is
 * blocked by the anti-bot cooldowns of many normal tokens, which a later block lets through.
 */
export const SELL_CHECK_BLOCKS_LATER = 5
/** How many seconds after the latest block the sale is simulated at, for time-based cooldowns */
export const SELL_CHECK_SECONDS_LATER = 120
/**
 * The most gas each token's approval of the sell checker may take, well above a normal approval.
 * Without a limit, a call in the simulation gets all the gas left in its block, so a token whose
 * approval burns it all would leave none for the sale and fail the request for every token in it.
 */
export const APPROVAL_GAS_LIMIT = 500_000
/** A token that keeps at least this share of a sale (in basis points) has a high selling fee */
export const HIGH_SELL_FEE_BPS = 1000
/** A token that keeps at least this share of a sale (in basis points) can't really be sold */
export const CANNOT_SELL_FEE_BPS = 9000
/**
 * The most tokens asked for in one request. The requests run in parallel, and the contract stops
 * earlier when the request runs low on gas, so that the rest are asked for again.
 */
export const TOKENS_PER_SELL_CHECK = 10

/** The values of `SellChecker.SaleStatus` */
enum SaleStatus {
  Unknown = 0,
  Sold = 1,
  Failed = 2
}

const sellCheckerInterface = new Interface(SellChecker.abi)
const erc20Interface = new Interface(['function approve(address spender, uint256 amount)'])

/** A token the transaction adds to the account, to check whether it can be sold */
export type TokenToCheckSale = {
  address: string
  /** How much of it the transaction adds */
  amount: bigint
}

/**
 * An incoming token that a simulated sale, right after the transaction, found risky:
 * - `cannot-sell`: no sale went through, or the token kept nearly all of it (CANNOT_SELL_FEE_BPS).
 * Not for a lending deposit (e.g. an aToken) that can be withdrawn for a token that can be sold,
 * as it may not be sold only because it secures a loan.
 * - `high-sell-fee`: the sale went through, but the token kept HIGH_SELL_FEE_BPS or more of it
 */
export type IncomingTokenSaleRisk = {
  address: string
  kind: 'cannot-sell' | 'high-sell-fee'
  /** The share of the sale the token kept, rounded to a whole percent */
  sellFeePercent: number
}

type SaleCheck = { status: bigint; sellFeeBps: bigint }

/** A block of an `eth_simulateV1` request */
type SimulationBlock = {
  blockOverrides?: { number: string; time: string }
  stateOverrides?: Record<string, { balance?: string; code?: string }>
  calls: { from: string; to?: string; value: string; data: string; gas?: string }[]
}

/**
 * The params of the `eth_simulateV1` request that checks the sales: the blocks to simulate, and
 * the number of the block they're simulated on top of
 */
export type SellCheckRequest = [{ blockStateCalls: SimulationBlock[]; validation: false }, string]

type SimulatedCall = { status: string; returnData: string; error?: { message?: string } }

/** A block of an `eth_simulateV1` response */
export type SimulatedBlock = { calls: SimulatedCall[] }

/** What one sell check request found */
export type SellCheckResult = {
  /** The risky tokens among the checked ones */
  risks: IncomingTokenSaleRisk[]
  /**
   * How many of the tokens, from the start of the request's, were checked before the request ran
   * low on gas. The rest should be asked for again.
   */
  checkedCount: number
}

/** The risky tokens, and why some tokens weren't checked, if any weren't */
export type IncomingTokenSalesResult = {
  risks: IncomingTokenSaleRisk[]
  error: Error | null
}

/**
 * The tokens the transaction adds to the account that are worth checking: on a network whose
 * main DEXes we know (see `SpotPriceConfig.poolFactories`), and not the native token, its wrapped
 * version, a stablecoin we price as $1, one of our curated tokens or a DeFi position's.
 */
export const getIncomingTokensToCheckSales = (
  tokens: TokenResult[],
  chainId: bigint
): TokenToCheckSale[] => {
  const spotPrices = getRpcTokenPriceConfig(chainId)?.spotPrices
  if (!spotPrices) return []

  const isKnownToken = (address: string) =>
    isSameAddr(address, ZeroAddress) ||
    isSameAddr(address, spotPrices.wrappedNative) ||
    spotPrices.stablecoins.some((stablecoin) => isSameAddr(stablecoin, address)) ||
    isCuratedToken(address, chainId)

  return tokens
    .filter(
      (token) =>
        token.chainId === chainId &&
        !!token.simulationAmount &&
        token.simulationAmount > 0n &&
        !token.flags.onGasTank &&
        !token.flags.rewardsType &&
        // A position's token (e.g. Aave's aTokens) comes from depositing, not from buying
        !token.flags.defiTokenType &&
        !isKnownToken(token.address)
    )
    .map((token) => ({ address: token.address, amount: token.simulationAmount! }))
}

/**
 * What the sale check depends on, to run it once for each: the transaction's calls and the
 * incoming tokens, without their amounts. These change with almost every simulation (e.g. a
 * swap's output moves with the pool's price), and the check sells at most what the account holds,
 * so a slightly different amount changes nothing, while checking again would cost requests and
 * hide the warning until it's done.
 */
export const getIncomingTokenSalesCheckKey = (
  accountOp: AccountOp,
  tokens: TokenToCheckSale[]
): string =>
  JSON.stringify(
    { calls: getSignableCalls(accountOp), tokens: tokens.map(({ address }) => address) },
    (_, value) => (typeof value === 'bigint' ? value.toString() : value)
  )

/**
 * The `eth_simulateV1` request that runs the transaction on top of `latestBlock`, then,
 * SELL_CHECK_BLOCKS_LATER blocks later, approves the sell checker for each token and has it sell
 * what the transaction added, or what the account holds when the transaction now adds less. Null
 * when the transaction has no calls to simulate.
 */
export const getSellCheckRequest = ({
  accountOp,
  tokens,
  spotPrices,
  latestBlock
}: {
  accountOp: AccountOp
  tokens: TokenToCheckSale[]
  spotPrices: SpotPriceConfig
  latestBlock: { number: number; timestamp: number }
}): SellCheckRequest | null => {
  const transactionSimulation = getEthSimulateV1Params(accountOp)
  if (!transactionSimulation) return null

  const [{ blockStateCalls }] = transactionSimulation.params
  const transactionBlocks: SimulationBlock[] = blockStateCalls.map((block, index) =>
    index === 0
      ? {
          ...block,
          stateOverrides: {
            ...block.stateOverrides,
            [SELL_CHECKER_ADDRESS]: { code: SellChecker.binRuntime }
          }
        }
      : block
  )
  const approvals = tokens.map(({ address }) => ({
    from: accountOp.accountAddr,
    to: address,
    value: '0x0',
    data: erc20Interface.encodeFunctionData('approve', [SELL_CHECKER_ADDRESS, MaxUint256]),
    gas: toQuantity(APPROVAL_GAS_LIMIT)
  }))
  const sellCheck = {
    from: accountOp.accountAddr,
    to: SELL_CHECKER_ADDRESS,
    value: '0x0',
    data: sellCheckerInterface.encodeFunctionData('checkSales', [
      accountOp.accountAddr,
      tokens.map(({ address }) => address),
      tokens.map(({ amount }) => amount),
      getPoolSearch(spotPrices)
    ])
  }

  return [
    {
      blockStateCalls: [
        ...transactionBlocks,
        {
          blockOverrides: {
            number: toQuantity(latestBlock.number + 1 + SELL_CHECK_BLOCKS_LATER),
            time: toQuantity(latestBlock.timestamp + SELL_CHECK_SECONDS_LATER)
          },
          calls: [...approvals, sellCheck]
        }
      ],
      validation: false
    },
    // On top of the block the sale's block number comes from, rather than the latest one: on a
    // network with fast blocks, the latest block can move past the sale's before the request
    // arrives, and the RPC rejects blocks that aren't in order
    toQuantity(latestBlock.number)
  ]
}

const toSaleRisk = (address: string, check: SaleCheck): IncomingTokenSaleRisk | null => {
  if (Number(check.status) === SaleStatus.Failed)
    return { address, kind: 'cannot-sell', sellFeePercent: 100 }
  if (Number(check.status) !== SaleStatus.Sold) return null

  const sellFeeBps = Number(check.sellFeeBps)
  const sellFeePercent = Math.round(sellFeeBps / 100)
  if (sellFeeBps >= CANNOT_SELL_FEE_BPS) return { address, kind: 'cannot-sell', sellFeePercent }
  if (sellFeeBps >= HIGH_SELL_FEE_BPS) return { address, kind: 'high-sell-fee', sellFeePercent }

  return null
}

/**
 * What the request of `getSellCheckRequest` found about `tokens`. Throws when the sell check
 * itself failed, which tells nothing about the tokens.
 */
export const parseSellCheckResponse = (
  response: SimulatedBlock[],
  tokens: TokenToCheckSale[]
): SellCheckResult => {
  const sellCheck = response.at(-1)?.calls.at(-1)
  if (!sellCheck) throw new Error('The sell check returned no result')
  if (sellCheck.status !== '0x1')
    throw new Error(`The sell check failed: ${sellCheck.error?.message || 'no reason given'}`)

  const [checks, checkedCount] = sellCheckerInterface.decodeFunctionResult(
    'checkSales',
    sellCheck.returnData
  )
  const checkedTokens = tokens.slice(0, Number(checkedCount))

  return {
    risks: checkedTokens
      .map(({ address }, index) => toSaleRisk(address, checks[index]))
      .filter((risk): risk is IncomingTokenSaleRisk => !!risk),
    checkedCount: checkedTokens.length
  }
}

const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error('The sell check failed')

/**
 * Checks the tokens, asking again for those the contract didn't get to before a request ran low
 * on gas. A request that checks nothing means its first token needs more gas than the RPC gives a
 * request, so that token is left unchecked and the rest are asked for again. Two in a row mean
 * the RPC gives too little gas for any token, and the rest are left unchecked.
 */
export const checkPageSales = async (
  requestSales: (tokens: TokenToCheckSale[]) => Promise<SellCheckResult>,
  tokens: TokenToCheckSale[]
): Promise<IncomingTokenSalesResult> => {
  const risks: IncomingTokenSaleRisk[] = []
  let remainingTokens = tokens
  let error: Error | null = null
  let hasCheckedNothing = false

  while (remainingTokens.length) {
    let result: SellCheckResult
    try {
      result = await requestSales(remainingTokens)
    } catch (requestError) {
      error = toError(requestError)
      break
    }

    if (!result.checkedCount) {
      if (hasCheckedNothing) {
        error = new Error('Not enough gas to check whether some incoming tokens can be sold')
        break
      }

      hasCheckedNothing = true
      error = new Error(`${remainingTokens[0]!.address} needs more gas to check than allowed`)
      remainingTokens = remainingTokens.slice(1)
      continue
    }

    hasCheckedNothing = false
    risks.push(...result.risks)
    remainingTokens = remainingTokens.slice(result.checkedCount)
  }

  return { risks, error }
}

/**
 * Simulates selling each token the transaction adds to the account, a few blocks after it, into
 * the token's deepest pools on the network's main DEXes, in pages of TOKENS_PER_SELL_CHECK. Uses
 * `eth_simulateV1`, so on an RPC that doesn't support it no token is checked and the error is
 * returned. A token with no pool on those DEXes is never reported, as the check can't tell
 * anything about it. Throws when the latest block can't be read.
 */
export const checkIncomingTokenSales = async ({
  provider,
  accountOp,
  tokens
}: {
  provider: RPCProvider
  accountOp: AccountOp
  tokens: TokenToCheckSale[]
}): Promise<IncomingTokenSalesResult> => {
  const spotPrices = getRpcTokenPriceConfig(accountOp.chainId)?.spotPrices
  if (!spotPrices || !tokens.length) return { risks: [], error: null }

  const latestBlock = await provider.getBlock('latest')
  if (!latestBlock) throw new Error('The latest block is unavailable')

  // Each request runs the transaction again, on top of the same block
  const requestSales = async (pageTokens: TokenToCheckSale[]): Promise<SellCheckResult> => {
    const request = getSellCheckRequest({ accountOp, tokens: pageTokens, spotPrices, latestBlock })
    if (!request) return { risks: [], checkedCount: pageTokens.length }

    const response: SimulatedBlock[] = await provider.send('eth_simulateV1', request)

    return parseSellCheckResponse(response, pageTokens)
  }
  const pageResults = await Promise.all(
    paginate(tokens, TOKENS_PER_SELL_CHECK).map((page) => checkPageSales(requestSales, page))
  )

  return {
    risks: pageResults.flatMap(({ risks }) => risks),
    error: pageResults.find(({ error }) => error)?.error || null
  }
}
