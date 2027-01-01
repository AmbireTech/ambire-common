import { describe, expect, test } from '@jest/globals'

import { getMessageFromTrezorErrorCode, TREZOR_ACTION_CANCELLED_CODE } from './trezor'

describe('getMessageFromTrezorErrorCode', () => {
  test("shows a message without a code as it is, as it's Ambire's own", () => {
    expect(
      getMessageFromTrezorErrorCode(undefined, 'Pairing your Ambire Ice was cancelled.', {
        deviceName: 'Ambire Ice'
      })
    ).toBe('Pairing your Ambire Ice was cancelled.')
  })

  test('adds the code to a message it has no text for, and humanizes the known codes', () => {
    expect(getMessageFromTrezorErrorCode('Failure_DataError', 'Unexpected message')).toBe(
      'Unexpected message (Failure_DataError)'
    )
    expect(getMessageFromTrezorErrorCode(TREZOR_ACTION_CANCELLED_CODE, 'Cancelled')).toBe(
      'Rejected by your Trezor device.'
    )
    expect(getMessageFromTrezorErrorCode()).toBe(
      'Could not connect to your Trezor device. Please try again.'
    )
  })
})
