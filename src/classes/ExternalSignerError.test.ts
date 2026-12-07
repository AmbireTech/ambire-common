import { describe, expect, test } from '@jest/globals'

import EmittableError from './EmittableError'
import ExternalSignerError, { isRejectedOnDevice } from './ExternalSignerError'

describe('isRejectedOnDevice', () => {
  test('is true for a signer error marked as a rejection on the device', () => {
    const error = new ExternalSignerError('Rejected by your Ledger device.', {
      isRejectedOnDevice: true
    })

    expect(isRejectedOnDevice(error)).toBe(true)
  })

  test('is false for a signer error that is not marked', () => {
    expect(isRejectedOnDevice(new ExternalSignerError('Ledger device got disconnected.'))).toBe(
      false
    )
  })

  test('is false for other errors, even with the same message', () => {
    expect(isRejectedOnDevice(new Error('Rejected by your Ledger device.'))).toBe(false)
    expect(
      isRejectedOnDevice(
        new EmittableError({ level: 'major', message: 'Rejected by your Ledger device.' })
      )
    ).toBe(false)
    expect(isRejectedOnDevice(undefined)).toBe(false)
    expect(isRejectedOnDevice({ isRejectedOnDevice: true })).toBe(false)
  })
})
