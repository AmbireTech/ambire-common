import { describe, expect, test } from '@jest/globals'

import { getLedgerSignerError, isLedgerRejection, normalizeLedgerMessage } from './ledger'

describe('isLedgerRejection', () => {
  test.each(['Ledger device: Condition of use not satisfied (0x6985)', 'UNKNOWN_ERROR (0x5501)'])(
    'is true for the rejection code in "%s"',
    (error) => {
      expect(isLedgerRejection(error)).toBe(true)
      expect(normalizeLedgerMessage(error)).toBe('Rejected by your Ledger device.')
    }
  )

  test.each([undefined, '', 'DeviceDisconnectedWhileSendingError', 'unlock-device'])(
    'is false for "%s"',
    (error) => {
      expect(isLedgerRejection(error)).toBe(false)
    }
  )
})

describe('getLedgerSignerError', () => {
  test('marks a rejection on the device, with the human-readable message', () => {
    const error = getLedgerSignerError('<Condition of use not satisfied>, error code: <6985>')

    expect(error.message).toBe('Rejected by your Ledger device.')
    expect(error.isRejectedOnDevice).toBe(true)
  })

  test('does not mark other device errors', () => {
    const error = getLedgerSignerError('DeviceDisconnectedWhileSendingError')

    expect(error.message).toBe('Ledger device got disconnected. Please reconnect and try again.')
    expect(error.isRejectedOnDevice).toBe(false)
  })
})
