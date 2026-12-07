import { ErrorRef } from '../interfaces/eventEmitter'

export default class ExternalSignerError extends Error {
  sendCrashReport?: ErrorRef['sendCrashReport']

  /** The user refused the request on the device (e.g. pressed Reject), so it's not a failure */
  isRejectedOnDevice: boolean

  constructor(
    message: string,
    params?: {
      sendCrashReport?: ErrorRef['sendCrashReport']
      isRejectedOnDevice?: boolean
    }
  ) {
    super()
    const { sendCrashReport = false, isRejectedOnDevice = false } = params || {}
    this.name = 'ExternalSignerError'
    this.message = message
    // Don't send crash reports by default
    this.sendCrashReport = sendCrashReport
    this.isRejectedOnDevice = isRejectedOnDevice
  }
}

/** Whether the error is the user refusing the request on their hardware wallet */
export const isRejectedOnDevice = (error: unknown): boolean =>
  error instanceof ExternalSignerError && error.isRejectedOnDevice
