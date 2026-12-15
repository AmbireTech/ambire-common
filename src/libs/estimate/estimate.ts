import { Call } from '@/libs/accountOp/types'

import { Account, AccountOnchainState } from '../../interfaces/account'
import { Network } from '../../interfaces/network'
import { RPCProvider } from '../../interfaces/provider'
import { BundlerSwitcher } from '../../services/bundlers/bundlerSwitcher'
import { GasSpeeds } from '../../services/bundlers/types'
import { withTimeout } from '../../utils/with-timeout'
import { isAmbireV1LinkedAccount } from '../account/account'
import { BaseAccount } from '../account/BaseAccount'
import { AccountOp } from '../accountOp/accountOp'
import { SubmittedAccountOp } from '../accountOp/submittedAccountOp'
import { isBundlerAvailable } from '../networks/bundlerAvailability'
import { TokenResult } from '../portfolio'
import { ambireEstimateGas } from './ambireEstimation'
import { bundlerEstimate, fetchBundlerGasPrice } from './estimateBundler'
import { Erc4337GasLimits, FullEstimation, FullEstimationSummary } from './interfaces'
import { providerEstimateGas } from './providerEstimateGas'

/**
 * Shown when an Ambire v1 account isn't deployed on a network that lacks the v1 factory,
 * so the account can never be set up there.
 */
export const V1_ACCOUNT_CANNOT_BE_SET_UP_ERROR_MESSAGE =
  "This account isn't set up on this network and can't be set up here. Use another account or switch to a different network."

/** How long to wait for the v1 factory code before letting the user proceed without the check. */
export const V1_FACTORY_CODE_TIMEOUT_MS = 8000

/**
 * Ambire v1 accounts are deployed by the v1 factory along with their first transaction.
 * On a network where the factory has no code, the account can never be deployed, so the
 * estimation fails with an error that doesn't explain why. This check gives the user a clear
 * reason instead. Returns an error only in that case and only for v1 accounts.
 * If the factory code can't be read in time or at all, the failure is logged and no error
 * is returned, so the user can still proceed.
 */
export async function getV1AccountCannotBeSetUpError(
  account: Account,
  accountState: AccountOnchainState,
  provider: RPCProvider
): Promise<Error | null> {
  const factoryAddr = account.creation?.factoryAddr
  if (!factoryAddr || !isAmbireV1LinkedAccount(factoryAddr)) return null
  if (accountState.isDeployed) return null

  let factoryCode: string
  try {
    factoryCode = await withTimeout(() => provider.getCode(factoryAddr), {
      timeoutMs: V1_FACTORY_CODE_TIMEOUT_MS,
      message: 'Reading the v1 factory code timed out'
    })
  } catch (e) {
    console.error('Failed to read the v1 factory code, skipping the v1 set up check', e)
    return null
  }
  if (factoryCode !== '0x') return null

  return new Error(V1_ACCOUNT_CANNOT_BE_SET_UP_ERROR_MESSAGE)
}

// get all possible estimation combinations and leave it to the implementation
// to decide which one is relevant depending on the case.
// there are 3 estimations:
// estimateGas(): the rpc method for retrieving gas
// estimateBundler(): ask the 4337 bundler for a gas price
// Estimation.sol: our own implementation
// each has an use case in diff scenarious:
// - EOA: if payment is native, use estimateGas(); otherwise estimateBundler()
// - SA: if ethereum, use Estimation.sol; otherwise estimateBundler()
export async function getEstimation(
  baseAcc: BaseAccount,
  accountState: AccountOnchainState,
  op: AccountOp,
  network: Network,
  provider: RPCProvider,
  feeTokens: TokenResult[],
  nativeToCheck: string[],
  switcher: BundlerSwitcher,
  pendingUserOp?: SubmittedAccountOp
): Promise<FullEstimation> {
  // Runs alongside the estimations so it doesn't delay them. It never rejects
  const v1AccountCannotBeSetUpErrorPromise = getV1AccountCannotBeSetUpError(
    baseAcc.getAccount(),
    accountState,
    provider
  )

  const ambireEstimation = ambireEstimateGas(
    baseAcc,
    accountState,
    op,
    network,
    provider,
    feeTokens,
    nativeToCheck
  )
  let bundlerGasPrices: GasSpeeds | undefined
  const bundlerEstimation = async (): Promise<Erc4337GasLimits | Error | null> => {
    if (
      op.meta?.isSafeDeploy ||
      !baseAcc.supportsBundlerEstimation() ||
      !isBundlerAvailable(network)
    )
      return null

    const gasPrice = await fetchBundlerGasPrice(baseAcc, network, switcher)
    if (gasPrice instanceof Error) return gasPrice

    const bundlerEstimateResponse = await bundlerEstimate(
      baseAcc,
      accountState,
      op,
      network,
      feeTokens,
      provider,
      gasPrice,
      switcher,
      undefined,
      pendingUserOp
    )
    bundlerGasPrices =
      !bundlerEstimateResponse || bundlerEstimateResponse instanceof Error
        ? gasPrice
        : bundlerEstimateResponse.gasPrice
    return bundlerEstimateResponse
  }
  const providerEstimation = providerEstimateGas(
    baseAcc.getAccount(),
    op,
    provider,
    accountState,
    network,
    feeTokens
  )

  const [v1AccountCannotBeSetUpError, ...estimations] = await Promise.all([
    v1AccountCannotBeSetUpErrorPromise,
    ambireEstimation,
    bundlerEstimation(),
    providerEstimation
  ])
  // The estimations fail too in this case, but with an error that doesn't explain why
  if (v1AccountCannotBeSetUpError) {
    return {
      provider: null,
      ambire: v1AccountCannotBeSetUpError,
      bundler: null,
      flags: {},
      criticalError: v1AccountCannotBeSetUpError
    }
  }

  const ambireGas = estimations[0]
  const bundlerGas = estimations[1]
  const providerGas = estimations[2]
  const fullEstimation: FullEstimation = {
    provider: providerGas,
    ambire: ambireGas,
    bundler: bundlerGas,
    flags: {},
    bundlerGasPrices
  }

  const criticalError = baseAcc.getEstimationCriticalError(fullEstimation, op)
  if (criticalError) fullEstimation.criticalError = criticalError

  let flags = {}
  if (!(ambireGas instanceof Error) && ambireGas) flags = { ...ambireGas.flags }
  if (!(bundlerGas instanceof Error) && bundlerGas) flags = { ...bundlerGas.flags }
  fullEstimation.flags = flags
  return fullEstimation
}

export function getEstimationSummary(estimation: FullEstimation): FullEstimationSummary {
  return {
    providerEstimation:
      estimation.provider && !(estimation.provider instanceof Error)
        ? estimation.provider
        : undefined,
    ambireEstimation:
      estimation.ambire && !(estimation.ambire instanceof Error) ? estimation.ambire : undefined,
    bundlerEstimation:
      estimation.bundler && !(estimation.bundler instanceof Error) ? estimation.bundler : undefined,
    flags: estimation.flags,
    bundlerGasPrices: estimation.bundlerGasPrices,
    updatedAt: Date.now()
  }
}

/**
 * This extra gas limit is 12% as 10% might not be enough for swaps
 * but 20% makes most actions look too expensive
 */
function getOverhead(gasLimit: bigint): bigint {
  return gasLimit + gasLimit / 8n
}

/**
 * Push extra gas limit for EOA / EOA7702 accounts to avoid OOG.
 * Also, push this extra gas limit if the accountOp isn't a single call with ETH send
 * which is fixed to 21k and no extra gas limit is needed
 */
export function getGasLimitWithOverheadForSelfEOA(gasLimit: bigint, calls: Call[]): bigint {
  if (calls && calls.length === 1) {
    const call = calls[0]!
    if (call.data === '0x' && call.value > 0n) return gasLimit
  }

  return getOverhead(gasLimit)
}

/**
 * Push extra gas limit for EOA broadcast when the account is smart.
 */
export function getGasLimitWithOverhead(gasLimit: bigint): bigint {
  return getOverhead(gasLimit)
}
