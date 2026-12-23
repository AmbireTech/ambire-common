/** The code Trezor returns when the user rejects the request on the device */
export const TREZOR_ACTION_CANCELLED_CODE = 'Failure_ActionCancelled'

/**
 * Used to "translate" error codes returned by the Trezor device into a
 * human-readable messages. Although there is a message incoming from Trezor,
 * it's not self-explanatory and can be difficult for the end users to understand.
 */
export const getMessageFromTrezorErrorCode = (
  errorCode?: string,
  errorMsg?: string,
  context?: {
    isLedgerLiveSmartAccountForbiddenPath?: boolean
    isHyperEvmForbiddenPath?: boolean
    /** The device the user signs with, e.g. "Ambire Ice", which runs Trezor's firmware */
    deviceName?: string
  }
): string => {
  const deviceName = context?.deviceName || 'Trezor'
  // Trezor Suite doesn't support other devices that run Trezor's firmware (e.g. the Ambire Ice),
  // whose device settings are in Ambire
  const safetyChecksPlace =
    deviceName === 'Trezor' ? 'Trezor Suite (Settings - Device)' : 'Ambire (Settings - My Ice)'

  if (!errorCode && !errorMsg)
    return `Could not connect to your ${deviceName} device. Please try again.`

  if (context?.isHyperEvmForbiddenPath && errorMsg?.toLowerCase()?.includes('forbidden key path')) {
    return `Please set "Safety checks" to "Prompt" in ${safetyChecksPlace} to use your ${deviceName} on HyperEVM chain. This is flagged as non-standard and blocked otherwise.`
  }

  if (
    context?.isLedgerLiveSmartAccountForbiddenPath &&
    errorMsg?.toLowerCase()?.includes('forbidden key path')
  ) {
    return `Please set "Safety checks" to "Prompt" in ${safetyChecksPlace} to use your ${deviceName} (with Ledger Live HD paths) as a key for your Ambire smart account. This is flagged as non-standard and blocked otherwise.`
  }

  if (errorCode === 'Method_Interrupted')
    return 'Closing the Trezor popup interrupted the connection.'

  if (errorCode === 'Method_Cancel') return 'Permission not granted.'

  if (errorCode === TREZOR_ACTION_CANCELLED_CODE) return `Rejected by your ${deviceName} device.`

  if (
    errorMsg?.toLowerCase()?.includes('device disconnected during action') ||
    errorCode === 'Device_Disconnected'
  )
    return `${deviceName} device got disconnected.`

  // On Firefox, Trezor works only through the Trezor Suite desktop app
  if (errorCode === 'Desktop_ConnectionMissing')
    return 'To use Trezor in Firefox, make sure the Trezor Suite desktop app is open and stays open.'

  if (errorCode === 'Device_CallInProgress')
    return `${deviceName} device busy. Please make sure there are no pending requests on the device.`

  // A message without a code is Ambire's own (e.g. from the Ambire Ice), already written for the user
  if (!errorCode && errorMsg) return errorMsg

  return `${errorMsg} (${errorCode ?? 'no error code incoming'})`
}

/**
 * Used to "translate" errors thrown by the Trezor device into a human-readable
 * messages. Some of them are not self-explanatory and can be difficult for the
 * end users to understand.
 */
export const normalizeTrezorMessage = (error?: string, deviceName = 'Trezor'): string => {
  if (!error || error?.includes('handshake failed')) {
    return `Could not connect to your ${deviceName} device. Please try again.`
  }

  return error
}

// Temporarily, until Trezor makes their error types consistent
export const getTrezorErrorMessageFromPayload = (trezorUnsuccessfulPayload: any): string => {
  // Trezor SDK TS promises "error", but Trezor Suite the message comes as "message"
  return trezorUnsuccessfulPayload?.error || trezorUnsuccessfulPayload?.message
}
