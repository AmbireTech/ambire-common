import { describe, expect, it } from '@jest/globals'

import { assertAccountStateLoaded, assertPortfolioLoaded } from './setupChecks'

import type { AccountOnchainState } from '../../src/interfaces/account'

const ADDR = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
const accountState = { accountAddr: ADDR } as AccountOnchainState

const makeAccountsCtrl = (
  accountStates: Record<string, Record<string, AccountOnchainState>>,
  emittedErrors: { message: string; error?: unknown }[] = []
) => ({ accountStates, emittedErrors }) as any

const makePortfolio = (networkState?: object) =>
  ({ getAccountPortfolioState: () => (networkState ? { '1': networkState } : {}) }) as any

describe('assertAccountStateLoaded', () => {
  it('returns the loaded state', () => {
    const accountsCtrl = makeAccountsCtrl({ [ADDR]: { '1': accountState } })

    expect(assertAccountStateLoaded(accountsCtrl, ADDR, 1n)).toBe(accountState)
  })

  it('throws with the errors reported while loading', () => {
    const accountsCtrl = makeAccountsCtrl({ [ADDR]: {} }, [
      { message: 'Failed to update account state for Ethereum', error: new Error('429 Too Many') }
    ])

    expect(() => assertAccountStateLoaded(accountsCtrl, ADDR, 1n)).toThrow(
      `Test setup failed: the on-chain state of account ${ADDR} on chain 1 did not load. Errors reported on any network: Failed to update account state for Ethereum (429 Too Many)`
    )
  })

  it('throws for another chain or account, and says when no error was reported', () => {
    const accountsCtrl = makeAccountsCtrl({ [ADDR]: { '1': accountState } })

    expect(() => assertAccountStateLoaded(accountsCtrl, ADDR, 10n)).toThrow(
      'on chain 10 did not load. No error was reported.'
    )
    expect(() => assertAccountStateLoaded(accountsCtrl, '0x00', 1n)).toThrow(
      'account 0x00 on chain 1 did not load'
    )
  })
})

describe('assertPortfolioLoaded', () => {
  it('returns the loaded result', () => {
    const result = { tokens: [] }

    expect(assertPortfolioLoaded(makePortfolio({ result, errors: [] }), ADDR, 1n)).toBe(result)
  })

  it('throws with the critical error and the other errors of the chain', () => {
    const portfolio = makePortfolio({
      // A plain object, as the portfolio stores it
      criticalError: { message: 'RPC down', name: 'Error' },
      errors: [new Error('prices failed')]
    })

    expect(() => assertPortfolioLoaded(portfolio, ADDR, 1n)).toThrow(
      `Test setup failed: the portfolio of account ${ADDR} on chain 1 did not load. Reported errors: RPC down; prices failed`
    )
  })

  it('throws when the chain has no portfolio state at all', () => {
    expect(() => assertPortfolioLoaded(makePortfolio(), ADDR, 1n)).toThrow(
      'did not load. No error was reported.'
    )
  })
})
