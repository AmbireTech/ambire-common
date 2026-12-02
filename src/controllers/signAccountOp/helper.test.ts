import { JsonRpcProvider, makeError, Network } from 'ethers'
import {
  HttpRequestError,
  InvalidParamsRpcError,
  MethodNotFoundRpcError,
  RpcRequestError,
  TimeoutError
} from 'viem'

import { SafeMultisigTransactionResponse } from '@safe-global/types-kit'

import { AccountOp } from '../../libs/accountOp/accountOp'
import {
  getBroadcastServiceErrorMessage,
  getFeeTokenPriceUnavailableWarning,
  getSafeDelegateCallWarning,
  getSafeGasRefundWarning,
  getSafeTxNotShownAsCallsWarning,
  isNonceTooLow,
  isReplacementRefused,
  isTxnAlreadyKnown,
  isUnderpriced,
  MEV_PROTECTION_FAILED_MESSAGE,
  toMevProtectionError
} from './helper'
import { getHumanReadableBroadcastError } from '../../libs/errorHumanizer/broadcastErrorHumanizer'

const buildSafeTxFixture = (
  overrides: Partial<SafeMultisigTransactionResponse>
): SafeMultisigTransactionResponse => ({
  safe: '0x0000000000000000000000000000000000000000',
  to: '0x0000000000000000000000000000000000000000',
  value: '0',
  operation: 0,
  gasToken: '0x0000000000000000000000000000000000000000',
  safeTxGas: '0',
  baseGas: '0',
  gasPrice: '0',
  nonce: '0',
  executionDate: null,
  submissionDate: '2024-01-01T00:00:00Z',
  modified: '2024-01-01T00:00:00Z',
  blockNumber: null,
  transactionHash: null,
  safeTxHash: '0x0',
  executor: null,
  proposer: null,
  proposedByDelegate: null,
  isExecuted: false,
  isSuccessful: null,
  ethGasPrice: null,
  maxFeePerGas: null,
  maxPriorityFeePerGas: null,
  gasUsed: null,
  fee: null,
  origin: '',
  confirmationsRequired: 1,
  trusted: true,
  signatures: null,
  ...overrides
})

const accountOp: AccountOp = {
  accountAddr: '0x6969174FD72466430a46e18234D0b530c9FD5f49',
  chainId: 42161n,
  signingKeyAddr: null,
  signingKeyType: null,
  nonce: null,
  calls: [],
  gasLimit: null,
  signature: null,
  gasFeePayment: null,
  id: 'testSafe'
}

describe('getSafeDelegateCallWarning', () => {
  test('warns once, at the accountOp level, when the Safe tx is a delegatecall to an unwhitelisted contract', () => {
    const accOpWithSafeTx: AccountOp = {
      ...accountOp,
      safeTx: buildSafeTxFixture({
        operation: 1,
        to: '0x9999999999999999999999999999999999999999'
      })
    }

    const warning = getSafeDelegateCallWarning(accOpWithSafeTx)

    expect(warning).toBeTruthy()
    expect(warning?.id).toBe('safeDelegateCall')
  })

  test('does not warn when the Safe tx operation is a regular call (operation 0)', () => {
    const accOpWithSafeTx: AccountOp = {
      ...accountOp,
      safeTx: buildSafeTxFixture({
        operation: 0,
        to: '0x9999999999999999999999999999999999999999'
      })
    }

    expect(getSafeDelegateCallWarning(accOpWithSafeTx)).toBeNull()
  })

  test('does not warn when accountOp.safeTx is not set', () => {
    expect(getSafeDelegateCallWarning(accountOp)).toBeNull()
  })
})

describe('getSafeTxNotShownAsCallsWarning', () => {
  const TARGET = '0x9999999999999999999999999999999999999999'

  test('does not warn when the calls are exactly the Safe tx', () => {
    const accOpWithSafeTx: AccountOp = {
      ...accountOp,
      calls: [{ to: TARGET, value: 1n, data: '0x1234' }],
      safeTx: buildSafeTxFixture({ to: TARGET, value: '1', data: '0x1234', operation: 0 })
    }

    expect(getSafeTxNotShownAsCallsWarning(accOpWithSafeTx)).toBeNull()
  })

  test('warns when the Safe tx is a delegate call that is shown as a plain call', () => {
    const accOpWithSafeTx: AccountOp = {
      ...accountOp,
      calls: [{ to: TARGET, value: 0n, data: '0x1234' }],
      safeTx: buildSafeTxFixture({ to: TARGET, value: '0', data: '0x1234', operation: 1 })
    }

    expect(getSafeTxNotShownAsCallsWarning(accOpWithSafeTx)?.id).toBe('safeTxNotShownAsCalls')
  })

  test('has to be confirmed before signing', () => {
    const accOpWithSafeTx: AccountOp = {
      ...accountOp,
      calls: [{ to: TARGET, value: 0n, data: '0x1234' }],
      safeTx: buildSafeTxFixture({ to: TARGET, value: '0', data: '0x1234', operation: 1 })
    }

    expect(getSafeTxNotShownAsCallsWarning(accOpWithSafeTx)?.promptBefore).toEqual(['sign'])
  })

  test('warns when the calls do not send what the Safe tx sends', () => {
    const accOpWithSafeTx: AccountOp = {
      ...accountOp,
      calls: [{ to: TARGET, value: 0n, data: '0x1234' }],
      safeTx: buildSafeTxFixture({ to: TARGET, value: '1', data: '0x1234', operation: 0 })
    }

    expect(getSafeTxNotShownAsCallsWarning(accOpWithSafeTx)?.id).toBe('safeTxNotShownAsCalls')
  })

  test('does not warn when accountOp.safeTx is not set', () => {
    expect(getSafeTxNotShownAsCallsWarning(accountOp)).toBeNull()
  })
})

describe('getFeeTokenPriceUnavailableWarning', () => {
  test('warns when fee speeds exist but their USD prices are unavailable', () => {
    expect(getFeeTokenPriceUnavailableWarning(true, false, true)?.id).toBe(
      'feeTokenPriceUnavailable'
    )
  })

  test('does not warn when token prices are disabled', () => {
    expect(getFeeTokenPriceUnavailableWarning(true, false, false)).toBeNull()
  })

  test('does not warn when fee speeds are unavailable or already have USD prices', () => {
    expect(getFeeTokenPriceUnavailableWarning(false, false, true)).toBeNull()
    expect(getFeeTokenPriceUnavailableWarning(true, true, true)).toBeNull()
  })
})

describe('getSafeGasRefundWarning', () => {
  test('warns, at the accountOp level, when the Safe tx pays a gas refund to a fixed address', () => {
    const accOpWithSafeTx: AccountOp = {
      ...accountOp,
      safeTx: buildSafeTxFixture({
        baseGas: '1',
        gasPrice: '1',
        refundReceiver: '0x9999999999999999999999999999999999999999'
      })
    }

    const warning = getSafeGasRefundWarning(accOpWithSafeTx)

    expect(warning).toBeTruthy()
    expect(warning?.id).toBe('safeGasRefund')
    // this renders as a standalone banner, so it must spell out the address itself rather than
    // reference "the address below"/"shown above" - there's no adjacent visualization to point at
    expect(warning?.text).toContain('0x9999999999999999999999999999999999999999')
    expect(warning?.text).not.toMatch(/below|above/)
  })

  test('warns when the Safe tx pays a gas refund to whoever broadcasts it (no fixed refundReceiver)', () => {
    const accOpWithSafeTx: AccountOp = {
      ...accountOp,
      safeTx: buildSafeTxFixture({
        baseGas: '1',
        gasPrice: '1',
        refundReceiver: '0x0000000000000000000000000000000000000000'
      })
    }

    const warning = getSafeGasRefundWarning(accOpWithSafeTx)

    expect(warning).toBeTruthy()
    expect(warning?.id).toBe('safeGasRefund')
    expect(warning?.text).toContain('whoever broadcasts it')
    expect(warning?.text).not.toMatch(/below|above/)
  })

  test('does not warn when gasPrice is 0 (no gas refund is paid)', () => {
    const accOpWithSafeTx: AccountOp = {
      ...accountOp,
      safeTx: buildSafeTxFixture({
        baseGas: '1',
        gasPrice: '0',
        refundReceiver: '0x9999999999999999999999999999999999999999'
      })
    }

    expect(getSafeGasRefundWarning(accOpWithSafeTx)).toBeNull()
  })

  test('does not warn when accountOp.safeTx is not set', () => {
    expect(getSafeGasRefundWarning(accountOp)).toBeNull()
  })
})

describe('broadcast error checks', () => {
  const provider = new JsonRpcProvider('http://127.0.0.1:1', Network.from(1), {
    staticNetwork: Network.from(1)
  })
  afterAll(() => provider.destroy())

  // Built the way ethers builds them from a node answer to eth_sendRawTransaction
  const nodeError = (message: string) =>
    provider.getRpcError(
      { method: 'eth_sendRawTransaction', params: ['0x00'], id: 1, jsonrpc: '2.0' },
      { id: 1, error: { code: -32000, message } }
    )

  test('isReplacementRefused matches the node refusal, also without the ethers mapping', () => {
    expect(isReplacementRefused(nodeError('replacement transaction underpriced'))).toBe(true)
    expect(isReplacementRefused(new Error('replacement transaction underpriced'))).toBe(true)
    expect(isReplacementRefused(nodeError('nonce too low'))).toBe(false)
    expect(isReplacementRefused(nodeError('transaction underpriced'))).toBe(false)
  })

  test('isNonceTooLow matches the node answer in any form', () => {
    expect(isNonceTooLow(nodeError('nonce too low'))).toBe(true)
    expect(isNonceTooLow(nodeError('nonce too low: next nonce 8, tx nonce 7'))).toBe(true)
    expect(isNonceTooLow(new Error('nonce too low'))).toBe(true)
    expect(isNonceTooLow(nodeError('replacement transaction underpriced'))).toBe(false)
  })

  test('isTxnAlreadyKnown matches only a node that already has the txn', () => {
    expect(isTxnAlreadyKnown(nodeError('already known'))).toBe(true)
    expect(isTxnAlreadyKnown(new Error('already known'))).toBe(true)
    // The txn never went out, so it must not count as sent
    expect(isTxnAlreadyKnown(nodeError('unknown transaction type'))).toBe(false)
    expect(isTxnAlreadyKnown(nodeError('nonce too low'))).toBe(false)
    expect(isTxnAlreadyKnown(nodeError('replacement transaction underpriced'))).toBe(false)
    expect(isTxnAlreadyKnown('already known')).toBe(false)
  })
})
describe('getBroadcastServiceErrorMessage', () => {
  const userOpPayload = {
    method: 'eth_sendUserOperation',
    params: [{ sender: '0x01', maxFeePerGas: '0x3b9aca00', maxPriorityFeePerGas: '0x3b9aca00' }]
  }

  test('returns only the bundler message of an ethers error, not the request payload', () => {
    const error = makeError('could not coalesce error', 'UNKNOWN_ERROR', {
      error: { code: -32500, message: 'AA23 reverted: not enough balance' },
      payload: userOpPayload
    })

    // The full ethers message echoes the user operation and its fee fields
    expect(isUnderpriced(error.message)).toBe(true)
    expect(getBroadcastServiceErrorMessage(error)).toBe('AA23 reverted: not enough balance')
    expect(isUnderpriced(getBroadcastServiceErrorMessage(error))).toBe(false)
  })

  test('keeps a real fee change reported by the bundler', () => {
    const bundlerMessage =
      'maxFeePerGas must be at least 1200 (current maxFeePerGas: 1000) - use pimlico_getUserOperationGasPrice to get the current gas price'
    const error = makeError('could not coalesce error', 'UNKNOWN_ERROR', {
      error: { code: -32602, message: bundlerMessage },
      payload: userOpPayload
    })

    expect(getBroadcastServiceErrorMessage(error)).toBe(bundlerMessage)
    expect(isUnderpriced(getBroadcastServiceErrorMessage(error))).toBe(true)
  })

  test('reads the service message nested under info', () => {
    const error = makeError('unsupported operation', 'UNSUPPORTED_OPERATION', {
      operation: 'eth_sendUserOperation',
      info: { error: { message: 'the method does not exist' }, payload: userOpPayload }
    })

    expect(getBroadcastServiceErrorMessage(error)).toBe('the method does not exist')
  })

  test('falls back to the short message when ethers has no service error', () => {
    const error = makeError('timeout', 'TIMEOUT', {
      operation: 'eth_sendUserOperation',
      info: { payload: userOpPayload },
      reason: 'timeout'
    })

    expect(getBroadcastServiceErrorMessage(error)).toBe('timeout')
    expect(isUnderpriced(getBroadcastServiceErrorMessage(error))).toBe(false)
  })

  test('returns the message of a non-ethers error as it is', () => {
    const message = 'Transaction fee underpriced. Please select a higher fee and try again'

    expect(getBroadcastServiceErrorMessage(new Error(message))).toBe(message)
  })

  test('returns an empty string when there is no error', () => {
    expect(getBroadcastServiceErrorMessage()).toBe('')
  })
})

describe('toMevProtectionError', () => {
  // A personal URL of an MEV protection service, with the user's refund address in it
  const PERSONAL_URL =
    'https://rpc.flashbots.net/fast?refund=0x000000000000000000000000000000000000dEaD:90'
  const body = { method: 'eth_sendRawTransaction', params: ['0x02'] }

  // Built the way viem builds it from the service's answer, also an answer with an HTTP
  // error status, as Flashbots gives (400)
  const serviceReply = (message: string, code = -32000) =>
    new RpcRequestError({ body, error: { code, message }, url: PERSONAL_URL })

  test('keeps a nonce too low answer, so the usual "pending transaction" handling still runs', () => {
    const error = toMevProtectionError(serviceReply('nonce too low: next nonce 8, tx nonce 7'))

    expect(isNonceTooLow(error)).toBe(true)
  })

  test('keeps a replacement fee refusal, so the user is asked for a higher fee', () => {
    const error = toMevProtectionError(serviceReply('replacement transaction underpriced'))

    expect(isReplacementRefused(error)).toBe(true)
  })

  test('keeps a fee too low answer', () => {
    const error = toMevProtectionError(serviceReply('transaction underpriced'))

    expect(isUnderpriced(getBroadcastServiceErrorMessage(error))).toBe(true)
    expect(error.message).toBe('transaction underpriced')
  })

  test('keeps a reply mapped by viem to an error of its code', () => {
    const error = toMevProtectionError(
      new InvalidParamsRpcError(serviceReply('nonce too low', -32602))
    )

    expect(isNonceTooLow(error)).toBe(true)
  })

  test('keeps a not enough funds answer, so the user is told why', () => {
    const error = toMevProtectionError(serviceReply('insufficient funds for gas * price + value'))

    expect(error.message).toBe('insufficient funds for gas * price + value')
  })

  test('says the MEV protection service failed for any other refusal', () => {
    const error = toMevProtectionError(
      new MethodNotFoundRpcError(serviceReply('rpc method is not whitelisted', -32601))
    )

    expect(error.message).toBe(MEV_PROTECTION_FAILED_MESSAGE)
  })

  test('says the MEV protection service failed in full, not as a generic error', () => {
    const error = toMevProtectionError(serviceReply('something else went wrong'))

    // Shown to the user through the broadcast error humanizer, which must keep it as it is
    expect(getHumanReadableBroadcastError(error).message).toBe(MEV_PROTECTION_FAILED_MESSAGE)
  })

  test('says the MEV protection service failed when it could not be reached', () => {
    expect(toMevProtectionError(new TimeoutError({ body, url: PERSONAL_URL })).message).toBe(
      MEV_PROTECTION_FAILED_MESSAGE
    )
    expect(
      toMevProtectionError(
        new HttpRequestError({
          body,
          details: 'Service Unavailable',
          status: 503,
          url: PERSONAL_URL
        })
      ).message
    ).toBe(MEV_PROTECTION_FAILED_MESSAGE)
  })

  test('says the MEV protection service failed for something that is not an error', () => {
    expect(toMevProtectionError('failed').message).toBe(MEV_PROTECTION_FAILED_MESSAGE)
    expect(toMevProtectionError(undefined).message).toBe(MEV_PROTECTION_FAILED_MESSAGE)
  })

  test('never carries the URL of the service, as it may hold the user settings', () => {
    const unreachable = new HttpRequestError({
      body,
      details: 'Service Unavailable',
      status: 503,
      url: PERSONAL_URL
    })
    // The viem error itself does carry it
    expect(unreachable.message).toContain('refund')

    const errors = [
      unreachable,
      new TimeoutError({ body, url: PERSONAL_URL }),
      serviceReply('nonce too low'),
      serviceReply('replacement transaction underpriced'),
      serviceReply('transaction underpriced'),
      serviceReply('insufficient funds for gas * price + value'),
      serviceReply('something else went wrong')
    ].map(toMevProtectionError)

    errors.forEach((error) => {
      const serialized = JSON.stringify({ ...error, message: error.message, stack: error.stack })
      expect(serialized).not.toContain('flashbots')
      expect(serialized).not.toContain('refund')
    })
  })
})
