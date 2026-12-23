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

  test('points to where the safety checks of the device are when it blocks a path', () => {
    const errorMsg = 'Forbidden key path'

    expect(
      getMessageFromTrezorErrorCode('Failure_DataError', errorMsg, {
        isHyperEvmForbiddenPath: true
      })
    ).toBe(
      'Please set "Safety checks" to "Prompt" in Trezor Suite (Settings - Device) to use your Trezor on HyperEVM chain. This is flagged as non-standard and blocked otherwise.'
    )
    expect(
      getMessageFromTrezorErrorCode('Failure_DataError', errorMsg, {
        isLedgerLiveSmartAccountForbiddenPath: true,
        deviceName: 'Ambire Ice'
      })
    ).toBe(
      'Please set "Safety checks" to "Prompt" in Ambire (Settings - My Ice) to use your Ambire Ice (with Ledger Live HD paths) as a key for your Ambire smart account. This is flagged as non-standard and blocked otherwise.'
    )
  })
})
