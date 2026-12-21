import {
  Contract,
  formatUnits,
  getAddress,
  Interface,
  MaxUint256,
  parseUnits,
  ZeroAddress
} from 'ethers'

import {
  AMBIRE_WALLET_TOKEN_ON_ETHEREUM,
  JPYC_TOKEN,
  SOCKET_EXPLORER_URL
} from '@/services/socketv3/constants'

import ERC20 from '../../../contracts/compiled/IERC20.json'
import { MAX_UINT256 } from '../../consts/deploy'
import { UPDATE_SWAP_AND_BRIDGE_QUOTE_INTERVAL } from '../../consts/intervals'
import {
  HIGH_PRICE_IMPACT_PERCENT_THRESHOLD,
  SLIPPAGE_MIN_QUOTE_DIFF_USD,
  SMALL_SWAP_MAX_USD
} from '../../consts/safeguards/extremeSwapLoss'
import { SwapAmountWarning } from '../../consts/safeguards/swapAmountWarnings'
import { getTokenUsdAmount } from '../../controllers/signAccountOp/helper'
import { Account, AccountOnchainState } from '../../interfaces/account'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { Fetch } from '../../interfaces/fetch'
import { Network } from '../../interfaces/network'
import { RPCProvider } from '../../interfaces/provider'
import {
  FromToken,
  SwapAndBridgeActiveRoute,
  SwapAndBridgeQuote,
  SwapAndBridgeRoute,
  SwapAndBridgeSendTxRequest,
  SwapAndBridgeToToken,
  SwapAndBridgeUserTx
} from '../../interfaces/swapAndBridge'
import { CallsUserRequest } from '../../interfaces/userRequest'
import { COWSWAP_EXPLORER_URL } from '../../services/cowswap/constants'
import { LIFI_EXPLORER_URL } from '../../services/lifi/consts'
import { safeTokenAmountAndNumberMultiplication } from '../../utils/numbers/formatters'
import { isBasicAccount } from '../account/account'
import { getCallsWithTxnIds, SubmittedAccountOp } from '../accountOp/submittedAccountOp'
import { Call } from '../accountOp/types'
import { AssetType } from '../defiPositions/types'
import { PaymasterService } from '../erc7677/types'
import { TokenResult } from '../portfolio'
import { getTokenBalanceInUSD } from '../portfolio/helpers'
import {
  getSwapEstimatedLossUsd,
  getSwapQuoteLossUsd,
  getSwapSlippageLossUsd,
  isExtremeSwapLoss
} from '../safeguards/extremeSwapLoss'
import { getSanitizedAmount } from '../transfer/amount'

/**
 * Maps banned (or outdated) token addresses to their "valid" replacements,
 * "valid" meaning Swap & Bridge gives more relevant results with these replacements.
 * There are two use cases:
 *
 * 1. Token replacement (e.g., EURe, GBP.e, CELO): Maps banned (or outdated) addresses
 *    to the "valid" ones. When these banned addresses are used - we automatically
 *    map them to the "valid" address (when selected) to ensure routes can be found.
 *
 * 2. Token filtering (e.g., JPYC variants): Uses identity mapping (same address on both sides).
 *    These addresses are only used to filter them out from the "to" token list display.
 *    The valid token is added separately via addCustomTokensIfNeeded(), so these banned
 *    variants ensure duplication is avoided in the UI.
 */
const getBannedToValidAddresses = (): {
  [chainId: string]: { [bannedAddr: string]: string }
} => {
  /** ****************************************************
   *        MAKE SURE ADDRESSES ARE CHECKSUMMED
   ****************************************************** */
  const bannedEurePolygon = '0xE0aEa583266584DafBB3f9C3211d5588c73fEa8d'
  const validEurePolygon = '0x18ec0A6E18E5bc3784fDd3a3634b31245ab704F6'

  /** ****************************************************
   *        MAKE SURE ADDRESSES ARE CHECKSUMMED
   ****************************************************** */
  const bannedEureGnosis = '0x420CA0f9B9b604cE0fd9C18EF134C705e5Fa3430'
  const validEureGnosis = '0xcB444e90D8198415266c6a2724b7900fb12FC56E'

  /** ****************************************************
   *        MAKE SURE ADDRESSES ARE CHECKSUMMED
   ****************************************************** */
  const bannedCelo = '0x471EcE3750Da237f93B8E339c536989b8978a438'
  const validCelo = ZeroAddress

  /** ****************************************************
   *        MAKE SURE ADDRESSES ARE CHECKSUMMED
   ****************************************************** */
  const bannedGbpeGnosis = '0x8E34bfEC4f6Eb781f9743D9b4af99CD23F9b7053'
  const validGbpeGnosis = '0x5Cb9073902F2035222B9749F8fB0c9BFe5527108'

  /** ****************************************************
   *        MAKE SURE ADDRESSES ARE CHECKSUMMED
   ****************************************************** */
  const bannedJPYC = '0x431D5dfF03120AFA4bDf332c61A6e1766eF37BDB'
  const bannedJPYCPos = '0x6AE7Dfc73E0dDE2aa99ac063DcF7e8A63265108c'
  const bannedJPYCv1 = '0x2370f9d504c7a6E775bf6E14B3F12846b594cD53'
  const bannedJPYsuper = '0xFBb291570DE4B87353B1e0f586Df97A1eD856470'

  return {
    '1': {
      [bannedJPYC]: bannedJPYC,
      [bannedJPYCv1]: bannedJPYCv1
    },
    '137': {
      [bannedEurePolygon]: validEurePolygon,
      [bannedJPYC]: bannedJPYC,
      [bannedJPYCPos]: bannedJPYCPos,
      [bannedJPYsuper]: bannedJPYsuper
    },
    '100': {
      [bannedEureGnosis]: validEureGnosis,
      [bannedGbpeGnosis]: validGbpeGnosis
    },
    '42220': {
      [bannedCelo]: validCelo
    },
    '43114': {
      [bannedJPYC]: bannedJPYC
    }
  }
}

const getBannedToTokenList = (chainId: string): string[] => {
  const list = getBannedToValidAddresses()
  if (!list[chainId]) return []

  return Object.keys(list[chainId])
}

type TokenSortKey = { isPending: boolean; balanceInUSD: number }

/**
 * Everything the order of a token depends on, read once per token instead of on
 * every comparison - which for a large portfolio is around twenty times each.
 */
const getTokenSortKey = (token: TokenResult): TokenSortKey => ({
  isPending:
    typeof token.amountPostSimulation === 'bigint' &&
    token.amountPostSimulation !== BigInt(token.amount),
  balanceInUSD: getTokenBalanceInUSD(token)
})

const compareTokenSortKeys = (a: TokenSortKey, b: TokenSortKey) => {
  // Pending tokens go on top
  if (a.isPending !== b.isPending) return a.isPending ? -1 : 1

  // Otherwise, higher balance comes first
  if (a.balanceInUSD !== b.balanceInUSD) return b.balanceInUSD - a.balanceInUSD

  return 0
}

export const attemptToSortTokensByMarketCap = async ({
  fetch,
  chainId,
  tokens,
  featureFlags
}: {
  fetch: Fetch
  chainId: number
  tokens: SwapAndBridgeToToken[]
  featureFlags: Pick<IFeatureFlagsController, 'isFeatureEnabled'>
}) => {
  if (
    !featureFlags.isFeatureEnabled('tokenPrices') ||
    !featureFlags.isFeatureEnabled('tokenAndDefiAutoDiscovery')
  )
    return tokens

  try {
    const tokenAddressesByMarketCapRes = await fetch(
      `https://cena.ambire.com/api/v3/lists/byMarketCap/${chainId}`
    )

    if (tokenAddressesByMarketCapRes.status !== 200)
      throw new Error(`Got status ${tokenAddressesByMarketCapRes.status} from the API.`)

    const tokenAddressesByMarketCap = await tokenAddressesByMarketCapRes.json()

    // Highest market cap comes first from the response
    const addressPriority = new Map(
      tokenAddressesByMarketCap.data.map((addr: string, index: number) => [addr, index])
    )

    // Sort the result by the market cap response order position (highest first)
    return tokens.sort((a, b) => {
      const aPriority = addressPriority.get(a.address)
      const bPriority = addressPriority.get(b.address)

      if (aPriority !== undefined && bPriority !== undefined)
        return (aPriority as number) - (bPriority as number)

      if (aPriority !== undefined) return -1
      if (bPriority !== undefined) return 1
      return 0
    })
  } catch (e) {
    // Fail silently, no biggie
    console.error(`Sorting Swap & Bridge tokens by market for network with id ${chainId} failed`, e)
    return tokens
  }
}

export const sortNativeTokenFirst = (tokens: SwapAndBridgeToToken[]) => {
  return tokens.sort((a, b) => {
    if (a.address === ZeroAddress) return -1
    if (b.address === ZeroAddress) return 1
    return 0
  })
}

export const sortTokenListResponse = (
  tokenListResponse: SwapAndBridgeToToken[],
  accountPortfolioTokenList: TokenResult[]
) => {
  const sortKeyByAddress = new Map(
    accountPortfolioTokenList.map((t) => [t.address.toLowerCase(), getTokenSortKey(t)])
  )

  // The portfolio lookup is done once per token rather than on every comparison. The
  // service provider's list runs to thousands of tokens, so the sort makes tens of
  // thousands of comparisons, and lowercasing both addresses in each one is what made
  // deriving this list block the JS thread for hundreds of milliseconds.
  return tokenListResponse
    .map((token) => ({ token, sortKey: sortKeyByAddress.get(token.address.toLowerCase()) }))
    .sort((a, b) => {
      // Tokens in portfolio should come first
      if (a.sortKey && !b.sortKey) return -1
      if (!a.sortKey && b.sortKey) return 1

      if (a.sortKey && b.sortKey) return compareTokenSortKeys(a.sortKey, b.sortKey)

      // Otherwise, don't change, persist the order from the service provider
      return 0
    })
    .map(({ token }) => token)
}

export const sortPortfolioTokenList = (accountPortfolioTokenList: TokenResult[]) => {
  return accountPortfolioTokenList
    .map((token) => ({ token, sortKey: getTokenSortKey(token), symbol: token.symbol || '' }))
    .sort((a, b) => {
      const comparisonResult = compareTokenSortKeys(a.sortKey, b.sortKey)
      if (comparisonResult !== 0) return comparisonResult

      // Otherwise, just alphabetical
      return a.symbol.localeCompare(b.symbol)
    })
    .map(({ token }) => token)
}

/**
 * Determines if a token is eligible for swapping and bridging.
 * Not all tokens in the portfolio are eligible.
 */
export const getIsTokenEligibleForSwapAndBridge = (
  token: TokenResult,
  requirePositiveBalance: boolean = true
) => {
  const flagsRequirement =
    // The same token can be in the Gas Tank (or as a Reward) and in the portfolio.
    // Exclude the one in the Gas Tank (swapping Gas Tank tokens is not supported).
    !token.flags.onGasTank &&
    // And exclude the rewards ones (swapping rewards is not supported).
    !token.flags.rewardsType &&
    // Borrow tokens (e.g. variableDebt tokens) are protocol accounting assets
    // and are not transferable/swappable by design.
    token.flags.defiTokenType !== AssetType.Borrow

  if (!requirePositiveBalance) {
    return flagsRequirement
  }

  // Prevent filtering out tokens with amountPostSimulation = 0 if the actual amount is positive.
  // This ensures the token remains in the list when sending the full amount of it
  const amount =
    token.amountPostSimulation === 0n && token.amount > 0n
      ? token.amount
      : (token.amountPostSimulation ?? token.amount)
  // Tokens on their way count too, so the user can prepare a swap with them
  const hasPositiveBalance = Number(amount + (token.pendingDeliveryAmount ?? 0n)) > 0

  return flagsRequirement && hasPositiveBalance
}

export const convertPortfolioTokenToSwapAndBridgeToToken = (
  portfolioToken: Pick<TokenResult, 'address' | 'decimals' | 'symbol'>,
  chainId: number
): SwapAndBridgeToToken => {
  const { address, decimals, symbol } = portfolioToken
  // Although name and symbol will be the same, it's better than having "No name" in the UI (valid use-case)
  const name = symbol
  // Fine for not having both icon props, because this would fallback to the
  // icon discovery method used for the portfolio tokens
  const icon = ''

  return { address, chainId, decimals, symbol, name, icon }
}

/**
 * Return the lowest active route service time in MILLISECONDS
 */
const getActiveRoutesLowestServiceTime = (activeRoutes: SwapAndBridgeActiveRoute[]): number => {
  const serviceTimes: number[] = []

  activeRoutes.forEach((r) => {
    r.route?.userTxs.forEach((tx) => {
      if (tx.serviceTime) {
        serviceTimes.push(tx.serviceTime)
      }
    })
  })

  const time = serviceTimes.sort((a, b) => a - b)[0]
  if (!time) return UPDATE_SWAP_AND_BRIDGE_QUOTE_INTERVAL
  return time * 1000
}

const getActiveRoutesUpdateInterval = (minServiceTime?: number) => {
  if (!minServiceTime) return 30000

  // the absolute minimum needs to be 30s, it's not a game changer
  // if the user waits an additional 15s to get a status check
  // but it's a game changer if we brick the API with a 429
  if (minServiceTime <= 300) return 30000
  if (minServiceTime <= 600) return 60000

  return 30000
}

// If you have approval that has not been spent (in some smart contracts), the transaction may revert
const buildRevokeApprovalIfNeeded = async (
  userTx: SwapAndBridgeSendTxRequest,
  account: Account,
  state: AccountOnchainState,
  provider: RPCProvider
): Promise<Call | undefined> => {
  if (!userTx.approvalData) return
  const erc20Contract = new Contract(userTx.approvalData.approvalTokenAddress, ERC20.abi, provider)
  const requiredAmount = !isBasicAccount(account, state)
    ? BigInt(userTx.approvalData.minimumApprovalAmount)
    : MaxUint256
  const approveCallData = erc20Contract.interface.encodeFunctionData('approve', [
    userTx.approvalData.allowanceTarget,
    requiredAmount
  ])

  let fails = false
  try {
    await provider.call({
      from: account.addr,
      to: userTx.approvalData.approvalTokenAddress,
      data: approveCallData
    })
  } catch {
    fails = true
  }

  if (!fails) return

  return {
    id: `${userTx.activeRouteId}-revoke-approval`,
    to: userTx.approvalData.approvalTokenAddress,
    value: BigInt('0'),
    data: erc20Contract.interface.encodeFunctionData('approve', [
      userTx.approvalData.allowanceTarget,
      BigInt(0)
    ]),
    activeRouteId: userTx.activeRouteId
  }
}

// check if the user the needed amount already approved and if
// he does, do not build a new approval
const shouldBuildApproval = async (
  userTx: SwapAndBridgeSendTxRequest,
  account: Account,
  provider: RPCProvider
): Promise<{ shouldBuild: boolean; allowance?: bigint }> => {
  if (!userTx.approvalData)
    return {
      shouldBuild: false,
      allowance: 0n
    }

  const erc20Contract = new Contract(userTx.approvalData.approvalTokenAddress, ERC20.abi, provider)
  const allowanceCallData = erc20Contract.interface.encodeFunctionData('allowance', [
    account.addr,
    userTx.approvalData.allowanceTarget
  ])

  let allowance = 0n
  try {
    allowance = BigInt(
      await provider.call({
        from: account.addr,
        to: userTx.approvalData.approvalTokenAddress,
        data: allowanceCallData
      })
    )
  } catch (e) {
    console.log(`Checking allowance to ${userTx.approvalData.approvalTokenAddress} failed`, e)
    // if the provider fails for whatever reason, keep it safe
    // and make an approval
    return {
      shouldBuild: true
    }
  }

  return {
    shouldBuild: allowance < BigInt(userTx.approvalData.minimumApprovalAmount),
    allowance
  }
}

const getSwapAndBridgeCalls = async (
  userTx: SwapAndBridgeSendTxRequest,
  account: Account,
  provider: RPCProvider,
  state: AccountOnchainState
): Promise<Call[]> => {
  const calls: Call[] = []
  const allowanceData = await shouldBuildApproval(userTx, account, provider)
  if (userTx.approvalData && allowanceData.shouldBuild) {
    const erc20Interface = new Interface(ERC20.abi)

    // if the allowance is not 0 and not MAX but anything between,
    // check if we need to do a revoke first
    // USDT on Ethereum being one example for this
    if (
      allowanceData.allowance !== undefined &&
      allowanceData.allowance > 0n &&
      allowanceData.allowance < MAX_UINT256
    ) {
      const revokeApproval = await buildRevokeApprovalIfNeeded(userTx, account, state, provider)
      if (revokeApproval) calls.push(revokeApproval)
    }

    calls.push({
      id: `${userTx.activeRouteId}-approval`,
      to: userTx.approvalData.approvalTokenAddress,
      value: BigInt('0'),
      data: erc20Interface.encodeFunctionData('approve', [
        userTx.approvalData.allowanceTarget,
        BigInt(userTx.approvalData.minimumApprovalAmount)
      ]),
      activeRouteId: userTx.activeRouteId
    } as Call)
  }

  calls.push({
    id: userTx.activeRouteId,
    to: userTx.txTarget,
    value: BigInt(userTx.value),
    data: userTx.txData,
    activeRouteId: userTx.activeRouteId,
    ...(userTx.cowSwapOrder ? { cowSwapOrder: userTx.cowSwapOrder } : {})
  })

  return calls
}

const getSwapAndBridgeRequestParams = async (
  userTx: SwapAndBridgeSendTxRequest,
  chainId: bigint,
  account: Account,
  provider: RPCProvider,
  state: AccountOnchainState,
  paymasterService?: PaymasterService,
  quote?: SwapAndBridgeQuote
): Promise<{
  calls: CallsUserRequest['signAccountOp']['accountOp']['calls']
  meta: CallsUserRequest['meta']
}> => {
  return {
    calls: await getSwapAndBridgeCalls(userTx, account, provider, state),
    meta: {
      chainId,
      accountAddr: account.addr,
      activeRouteId: userTx.activeRouteId,
      isSwapAndBridgeCall: true,
      paymasterService,
      swapTxn: userTx,
      quote
    }
  }
}

export const getIsBridgeRoute = (route: SwapAndBridgeRoute) => {
  return route.fromChainId !== route.toChainId
}

/** Returns whether the route completes asynchronously after the user's transaction. */
export const getIsIntentRoute = (route: SwapAndBridgeRoute) => {
  return getIsBridgeRoute(route) || route.providerId === 'cowswap' || route.isIntent === true
}

/**
 * Whether `accountOp` is the account op that sent the transaction of `activeRoute`. It is
 * matched by the account op's identifier (e.g. its user operation hash), because the
 * transaction hash of an account op can change after it is broadcast, e.g. when the bundler or
 * the relayer replaces the transaction. A route that doesn't know the identifier yet is matched
 * by its transaction hash.
 */
export const getIsActiveRouteAccountOp = (
  activeRoute: Pick<SwapAndBridgeActiveRoute, 'identifiedBy' | 'userTxHash'>,
  accountOp: Pick<SubmittedAccountOp, 'identifiedBy' | 'txnId'>
) => {
  if (activeRoute.identifiedBy) {
    return accountOp.identifiedBy?.identifier === activeRoute.identifiedBy.identifier
  }

  return !!activeRoute.userTxHash && accountOp.txnId === activeRoute.userTxHash
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

// The fields of the route the controller and the UI read without checking them first
const hasRestorableRoute = (route: unknown) =>
  isRecord(route) &&
  typeof route.fromChainId === 'number' &&
  typeof route.toChainId === 'number' &&
  typeof route.providerId === 'string' &&
  typeof route.currentUserTxIndex === 'number' &&
  Array.isArray(route.userTxs) &&
  Array.isArray(route.steps)

const hasRestorableIdentifier = (identifiedBy: unknown) =>
  identifiedBy === null || (isRecord(identifiedBy) && typeof identifiedBy.identifier === 'string')

/**
 * Whether a route saved by an earlier session is still running and has the fields needed to
 * follow it to the end. Routes saved by older versions have another shape (e.g. a numeric
 * `activeRouteId`) and are skipped, as are the finished ones and the ones never sent.
 */
export const getIsRestorableActiveRoute = (value: unknown): value is SwapAndBridgeActiveRoute =>
  isRecord(value) &&
  value.routeStatus === 'in-progress' &&
  typeof value.activeRouteId === 'string' &&
  typeof value.userTxHash === 'string' &&
  typeof value.sender === 'string' &&
  Array.isArray(value.steps) &&
  hasRestorableRoute(value.route) &&
  hasRestorableIdentifier(value.identifiedBy)

/**
 * Checks if a network is supported by our Swap & Bridge service provider. As of v4.43.0
 * there are 16 networks supported, so user could have (many) custom networks that are not.
 */
export const getIsNetworkSupported = (
  supportedChainIds: Network['chainId'][],
  network?: Network
) => {
  // Assume supported if missing (and receive no results when attempting to use
  // a not-supported network) than the alternative - blocking the UI.
  if (!supportedChainIds.length || !network) return true

  return supportedChainIds.includes(network.chainId)
}

const getActiveRoutesForAccount = (
  accountAddress: string,
  activeRoutes: SwapAndBridgeActiveRoute[]
) => {
  return activeRoutes.filter(
    (r) => getAddress(r.route?.sender || r.route?.userAddress || '') === accountAddress
  )
}

/**
 * Since v4.41.0 we request the shortlist from our service provider, which might
 * not include the Ambire $WALLET token. So adding it manually on the supported chains.
 */
const addCustomTokensIfNeeded = ({
  tokens,
  chainId
}: {
  tokens: SwapAndBridgeToToken[]
  chainId: number
}) => {
  const newTokens = [...tokens]

  if (chainId === 1) {
    const shouldAddAmbireWalletToken = newTokens.every(
      (t) => t.address !== AMBIRE_WALLET_TOKEN_ON_ETHEREUM.address
    )
    if (shouldAddAmbireWalletToken) newTokens.unshift(AMBIRE_WALLET_TOKEN_ON_ETHEREUM)

    const shouldAddJPYCToken = newTokens.every((t) => t.address !== JPYC_TOKEN.address)
    if (shouldAddJPYCToken) newTokens.unshift({ ...JPYC_TOKEN, chainId: 1 })
  }
  if (chainId === 137) {
    const shouldAddJPYCToken = newTokens.every((t) => t.address !== JPYC_TOKEN.address)
    if (shouldAddJPYCToken) newTokens.unshift({ ...JPYC_TOKEN, chainId: 137 })
  }
  if (chainId === 43114) {
    const shouldAddJPYCToken = newTokens.every((t) => t.address !== JPYC_TOKEN.address)
    if (shouldAddJPYCToken) newTokens.unshift({ ...JPYC_TOKEN, chainId: 43114 })
  }
  if (chainId === 8453) {
    // Disabled (maybe temporarily) as of v2.94.0, because of the decision to remove
    // $WALLET liquidity on Base and consolidate it into the Ethereum liquidity.
    //   const shouldAddAmbireWalletToken = newTokens.every(
    //     (t) => t.address !== AMBIRE_WALLET_TOKEN_ON_BASE.address
    //   )
    //   if (shouldAddAmbireWalletToken) newTokens.unshift(AMBIRE_WALLET_TOKEN_ON_BASE)
  }

  return newTokens
}

// the celo native token is at an address 0x471EcE3750Da237f93B8E339c536989b8978a438
// and LiFi doesn't work if we pass address 0 for this. We map it only for
// lifi to make the swap work in this case
const lifiMapNativeToAddr = (chainId: number, tokenAddr: string) => {
  if (tokenAddr !== ZeroAddress) return tokenAddr
  // celo chain
  if (chainId !== 42220) return tokenAddr

  return '0x471EcE3750Da237f93B8E339c536989b8978a438'
}
/**
 * Map the token address back to native when needed
 */
const mapBannedToValidAddr = (chainId: number, tokenAddr: string) => {
  const list = getBannedToValidAddresses()[chainId]
  if (!list || !list[tokenAddr]) return tokenAddr

  return list[tokenAddr]
}

const isNoFeeToken = (chainId: number, tokenAddr: string) => {
  /** ****************************************************
   *        MAKE SURE ADDRESSES ARE CHECKSUMMED
   ****************************************************** */

  if (chainId === 1) {
    // stETH
    return tokenAddr === '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84'
  }

  return false
}

const getSlippage = (
  fromAsset: TokenResult,
  fromAmount: bigint,
  upperBoundary: string,
  delimeter: number
) => {
  // make sure the slippage doesn't exceed 100$
  // we do so by having a base of 0.005
  // to have a slippage of 100$, we need a fromAmountInUsd of at least 20000$,
  // so each time the from amount makes a jump of 20000$, we lower
  // the slippage by half
  const fromAmountInUsd = getTokenUsdAmount(fromAsset, fromAmount)
  return Number(fromAmountInUsd) < SMALL_SWAP_MAX_USD
    ? upperBoundary
    : (delimeter / Math.ceil(Number(fromAmountInUsd) / 20000)).toPrecision(2)
}

export const calculateAmountWarnings = (
  selectedRoute: SwapAndBridgeQuote['selectedRoute'],
  fromAmountInFiat: string,
  fromAmount: string,
  fromSelectedTokenDecimals: number
): SwapAmountWarning | null => {
  if (!selectedRoute) return null

  let inputValueInUsd = 0
  const outputValueInUsd = selectedRoute.outputValueInUsd

  try {
    inputValueInUsd = Number(fromAmountInFiat)
  } catch {
    // silent fail
  }
  if (!inputValueInUsd) return null

  try {
    const sanitizedFromAmount = getSanitizedAmount(fromAmount, fromSelectedTokenDecimals)

    const bigintFromAmount = parseUnits(sanitizedFromAmount, fromSelectedTokenDecimals)

    if (bigintFromAmount !== BigInt(selectedRoute.fromAmount)) return null

    // Can be negative if the output is higher
    // (possible during arbitrage swaps). We must NOT bail out here: even when
    // the quote difference is favorable, a very low minAmountOut can still
    // expose the user to dangerous slippage, which is checked further below.
    const difference = inputValueInUsd - outputValueInUsd

    const percentageDiff = (difference / inputValueInUsd) * 100

    // try to calculate the slippage
    const txn = selectedRoute.userTxs[selectedRoute.userTxs.length - 1]
    if (!txn) throw new Error('no userTxs in selectedRoute')

    const minAmountOutInWei = BigInt(txn.minAmountOut)
    const minInUsd = safeTokenAmountAndNumberMultiplication(
      minAmountOutInWei,
      selectedRoute.toToken.decimals,
      Number(selectedRoute.toToken.priceUSD)
    )
    const minInUsdNumber = Number(minInUsd)
    const allowedSlippage =
      Number(inputValueInUsd) < SMALL_SWAP_MAX_USD
        ? 1.05
        : Number((0.005 / Math.ceil(Number(inputValueInUsd) / 20000)).toPrecision(2)) * 100 + 0.01
    // Percentage of the loss relative to the amount the user is putting in (not the quote),
    // so it stays consistent with `estimatedLossUsd` below, which is also input-based. Using
    // the quote as the denominator would understate this when the quote itself is already
    // far below the input (large price impact already baked into the quote).
    const possibleSlippage = (1 - minInUsdNumber / inputValueInUsd) * 100

    const quoteLossUsd = getSwapQuoteLossUsd(inputValueInUsd, outputValueInUsd)
    const slippageLossUsd = getSwapSlippageLossUsd(inputValueInUsd, minInUsdNumber)
    const estimatedLossUsd = getSwapEstimatedLossUsd(
      inputValueInUsd,
      outputValueInUsd,
      minInUsdNumber
    )
    const isExtreme = isExtremeSwapLoss(estimatedLossUsd)
    const isElevatedPriceImpact = percentageDiff >= HIGH_PRICE_IMPACT_PERCENT_THRESHOLD
    // It seems a bit odd to display a slippage warning only if the difference
    // is > $50?
    const isElevatedSlippage =
      possibleSlippage > allowedSlippage && slippageLossUsd > SLIPPAGE_MIN_QUOTE_DIFF_USD

    if (isExtreme && slippageLossUsd > quoteLossUsd) {
      return {
        type: 'slippageImpact',
        possibleSlippage,
        minInUsd: minInUsdNumber,
        minInToken: formatUnits(minAmountOutInWei, selectedRoute.toToken.decimals),
        symbol: selectedRoute.toToken.symbol,
        estimatedLossUsd: slippageLossUsd,
        severity: 'extreme'
      }
    }

    if (isExtreme || isElevatedPriceImpact) {
      return {
        type: 'highPriceImpact',
        percentageDiff,
        estimatedLossUsd: quoteLossUsd,
        severity: isExtreme ? 'extreme' : 'elevated'
      }
    }

    if (isElevatedSlippage) {
      return {
        type: 'slippageImpact',
        possibleSlippage,
        minInUsd: minInUsdNumber,
        minInToken: formatUnits(minAmountOutInWei, selectedRoute.toToken.decimals),
        symbol: selectedRoute.toToken.symbol,
        estimatedLossUsd: slippageLossUsd,
        severity: 'elevated'
      }
    }

    return null
  } catch {
    return null
  }
}

const getLink = (route: SwapAndBridgeActiveRoute) => {
  const providerId = route.route ? route.route.providerId : route.serviceProviderId
  if (providerId === 'cowswap') {
    return `${COWSWAP_EXPLORER_URL}/orders/${route.activeRouteId}`
  }
  if (providerId === 'socket' || providerId === 'socketv3')
    return `${SOCKET_EXPLORER_URL}/tx/${route.userTxHash}`
  return `${LIFI_EXPLORER_URL}/tx/${route.userTxHash}`
}

const isTxnBridge = (txn: SwapAndBridgeUserTx): boolean => {
  return txn.fromAsset.chainId !== txn.toAsset.chainId
}

/**
 * Get the swap sponsorship details.
 * We need the native price so we can later understand if the cost
 * of the txn in USD is less than the swap fee to sponsor it.
 * No sponsorships in og mode.
 * Also, to calculate the fee in USD, we multiply the full from
 * amount in USD to the fee percent
 */
const getSwapSponsorship = ({
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  isErc4337Enabled,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  hasConvinienceFee,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  nativePrice,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  fromAmountInUsd,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  feeTokenPriceInUsd,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  feeTokenDecimals,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  providerId,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  isIntent,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  feePercent
}: {
  isErc4337Enabled: boolean
  hasConvinienceFee: boolean
  nativePrice: number | undefined
  fromAmountInUsd: number | undefined
  feeTokenPriceInUsd: number | undefined
  feeTokenDecimals: number | undefined
  providerId: string | undefined
  isIntent: boolean
  feePercent: number
}):
  | {
      nativePrice: number
      swapFeeInUsd: number
      feeTokenPriceInUsd: number
      feeTokenDecimals: number
    }
  | undefined => {
  // disable sponsorship for now as it's too buggy and inconsistent
  return undefined

  // if (
  //   !isErc4337Enabled ||
  //   !hasConvinienceFee ||
  //   !nativePrice ||
  //   !fromAmountInUsd ||
  //   !feeTokenPriceInUsd ||
  //   !feeTokenDecimals ||
  //   (providerId === 'uniswap' && isIntent) ||
  //   feePercent === 0
  // )
  //   return undefined
  // return {
  //   nativePrice,
  //   swapFeeInUsd: (fromAmountInUsd * FEE_PERCENT) / 100,
  //   feeTokenPriceInUsd,
  //   feeTokenDecimals
  // }
}

const getFeeTokenForSponsorship = (
  fromSelectedToken: FromToken,
  quote?: SwapAndBridgeQuote | null,
  fromAmount?: string
): { feeTokenPriceInUsd: number | undefined; decimals: number | undefined } => {
  // if the provider is uniswap, we're getting the fee from the output token
  if (quote?.selectedRoute?.providerId === 'uniswap') {
    const outputAmount = Number(formatUnits(quote.selectedRoute.toAmount, quote.toAsset.decimals))

    return {
      feeTokenPriceInUsd: outputAmount
        ? quote.selectedRoute.outputValueInUsd / outputAmount
        : undefined,
      decimals: quote.toAsset.decimals
    }
  }

  // try to get from portfolio, if exists
  // else take from quote
  let feeTokenPriceInUsd = fromSelectedToken.priceIn.find((p) => p.baseCurrency === 'usd')?.price
  const normalizedFromAmount = Number(fromAmount)
  if (
    !feeTokenPriceInUsd &&
    quote?.selectedRoute?.inputValueInUsd &&
    Number.isFinite(normalizedFromAmount) &&
    normalizedFromAmount > 0
  ) {
    feeTokenPriceInUsd = quote.selectedRoute.inputValueInUsd / normalizedFromAmount
  }

  return {
    feeTokenPriceInUsd,
    decimals: quote?.fromAsset.decimals
  }
}

/**
 * Calculates route output values for sorting with a shared output-token price,
 * without changing the provider values displayed in the UI.
 */
const getRouteOutputValuesForSorting = (
  route: SwapAndBridgeRoute,
  outputTokenPriceUSD?: number | null
) => {
  if (!outputTokenPriceUSD) {
    return {
      outputValueInUsd: route.outputValueInUsd,
      outputValueAfterGasInUsd: route.outputValueAfterGasInUsd
    }
  }

  const outputValueInUsd = Number(
    safeTokenAmountAndNumberMultiplication(
      BigInt(route.toAmount),
      route.toToken.decimals,
      outputTokenPriceUSD
    )
  )
  const gasCostInUsd =
    route.outputValueAfterGasInUsd === undefined
      ? undefined
      : route.outputValueInUsd - route.outputValueAfterGasInUsd

  return {
    outputValueInUsd,
    outputValueAfterGasInUsd:
      gasCostInUsd === undefined ? undefined : outputValueInUsd - gasCostInUsd
  }
}

/**
 * Adds the Cena output-token price required by the warning calculations when the provider
 * doesn't supply one, without changing the provider USD values displayed in the UI.
 */
const enrichRouteWithOutputTokenPrice = (
  route: SwapAndBridgeRoute,
  outputTokenPriceUSD?: number | null
): SwapAndBridgeRoute => {
  const providerOutputTokenPriceUSD = Number(route.toToken.priceUSD)
  const cenaOutputTokenPriceUSD = Number(outputTokenPriceUSD)
  const hasProviderOutputTokenPrice =
    Number.isFinite(providerOutputTokenPriceUSD) && providerOutputTokenPriceUSD > 0
  const hasCenaOutputTokenPrice =
    Number.isFinite(cenaOutputTokenPriceUSD) && cenaOutputTokenPriceUSD > 0

  if (hasProviderOutputTokenPrice || !hasCenaOutputTokenPrice) return route

  return {
    ...route,
    toToken: {
      ...route.toToken,
      priceUSD: cenaOutputTokenPriceUSD.toString()
    }
  }
}

/**
 * Turns the txns of a swap that went out before the rest of it failed (e.g. the approval
 * was sent but the swap was rejected on the hardware wallet) into an activity record.
 * - Only the sent calls are kept, so e.g. speeding it up doesn't include the unsent swap.
 * - It's detached from the swap route, as the user can retry the same route while it's
 *   still pending. The route is matched to account ops by their call ids and
 *   `meta.swapTxn.activeRouteId`, so e.g. the approval failing later would fail the retry.
 */
const getSentPartOfSwap = (sentAccountOp: SubmittedAccountOp): SubmittedAccountOp => {
  const sentTxnsCount = sentAccountOp.identifiedBy.identifier.split('-').length
  const calls = getCallsWithTxnIds({
    ...sentAccountOp,
    calls: sentAccountOp.calls.slice(0, sentTxnsCount)
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  }).map(({ activeRouteId, ...call }) => ({
    ...call,
    id: call.id ? `${call.id}-sent-before-retry` : call.id
  }))
  const swapTxn = sentAccountOp.meta?.swapTxn
  if (!swapTxn) return { ...sentAccountOp, calls }

  return {
    ...sentAccountOp,
    calls,
    meta: {
      ...sentAccountOp.meta,
      swapTxn: { ...swapTxn, activeRouteId: `${swapTxn.activeRouteId}-sent-before-retry` }
    }
  }
}

export {
  addCustomTokensIfNeeded,
  enrichRouteWithOutputTokenPrice,
  getActiveRoutesForAccount,
  getActiveRoutesLowestServiceTime,
  getActiveRoutesUpdateInterval,
  getBannedToTokenList,
  getFeeTokenForSponsorship,
  getLink,
  getRouteOutputValuesForSorting,
  getSentPartOfSwap,
  getSlippage,
  getSwapAndBridgeCalls,
  getSwapAndBridgeRequestParams,
  getSwapSponsorship,
  isNoFeeToken,
  isTxnBridge,
  lifiMapNativeToAddr,
  mapBannedToValidAddr
}
