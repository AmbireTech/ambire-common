import type { AccountsController } from '../../src/controllers/accounts/accounts'
import type { PortfolioController } from '../../src/controllers/portfolio/portfolio'
import type { AccountOnchainState } from '../../src/interfaces/account'

// Test setups load live data from RPCs, and a failed load used to show up only later, as an
// unrelated error deep in the test (e.g. "Cannot read properties of undefined"). These checks
// stop the test right after the load, with the reason it failed.

const describeError = (error: unknown): string => {
  if (typeof error === 'string') return error
  // Also a plain object, like the portfolio's `criticalError`, which is copied out of the Error
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message)
  }
  return 'unknown error'
}

/**
 * Returns the on-chain state of the account on the given chain, or throws why it is missing
 * (the errors `AccountsController` reported, on any network).
 */
const assertAccountStateLoaded = (
  accountsCtrl: Pick<AccountsController, 'accountStates' | 'emittedErrors'>,
  addr: string,
  chainId: bigint
): AccountOnchainState => {
  const accountState = accountsCtrl.accountStates[addr]?.[chainId.toString()]
  if (accountState) return accountState

  const reasons = accountsCtrl.emittedErrors.map(
    ({ message, error }) => `${message} (${describeError(error)})`
  )

  // The controller does not tell which network an error is for, so all of them are listed
  throw new Error(
    `Test setup failed: the on-chain state of account ${addr} on chain ${chainId} did not load. ${
      reasons.length
        ? `Errors reported on any network: ${reasons.join('; ')}`
        : 'No error was reported.'
    }`
  )
}

/**
 * Returns the portfolio of the account on the given chain, or throws why it is missing
 * (the errors the portfolio reported for that chain).
 */
const assertPortfolioLoaded = (
  portfolio: Pick<PortfolioController, 'getAccountPortfolioState'>,
  addr: string,
  chainId: bigint
) => {
  const networkState = portfolio.getAccountPortfolioState(addr)[chainId.toString()]
  if (networkState?.result) return networkState.result

  const reasons = [
    ...(networkState?.criticalError ? [describeError(networkState.criticalError)] : []),
    ...(networkState?.errors ?? []).map(describeError)
  ]

  throw new Error(
    `Test setup failed: the portfolio of account ${addr} on chain ${chainId} did not load. ${
      reasons.length ? `Reported errors: ${reasons.join('; ')}` : 'No error was reported.'
    }`
  )
}

export { assertAccountStateLoaded, assertPortfolioLoaded }
