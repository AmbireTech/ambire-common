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
  // Only Trezor Suite can turn the safety checks off. It doesn't support other devices that
  // run Trezor's firmware (e.g. the Ambire Ice), and they have no such setting on the device.
  // TODO: Add a way to manage the Ambire Ice's device settings (incl. the safety checks)
  // other than Trezor Suite, and point the user to it in the messages below.
  const isTrezor = deviceName === 'Trezor'

  if (!errorCode && !errorMsg)
    return `Could not connect to your ${deviceName} device. Please try again.`

  if (context?.isHyperEvmForbiddenPath && errorMsg?.toLowerCase()?.includes('forbidden key path')) {
    if (!isTrezor)
      return `Your ${deviceName} can't be used on HyperEVM chain yet. The device blocks it as non-standard.`

    return 'Please set "Safety checks" to "Prompt" in Trezor Suite (Settings - Device) to use your Trezor on HyperEVM chain. This is flagged as non-standard and blocked otherwise.'
  }

  if (
    context?.isLedgerLiveSmartAccountForbiddenPath &&
    errorMsg?.toLowerCase()?.includes('forbidden key path')
  ) {
    if (!isTrezor)
      return `Your ${deviceName} (with Ledger Live HD paths) can't be used as a key for your Ambire smart account yet. The device blocks it as non-standard.`

    return 'Please set "Safety checks" to "Prompt" in Trezor Suite (Settings - Device) to use your Trezor (with Ledger Live HD paths) as a key for your Ambire smart account. This is flagged as non-standard and blocked otherwise.'
  }

  // The EIP-7702 authorization is an experimental firmware field, refused unless
  // the "experimental features" device setting is on (not toggleable in Trezor Suite yet)
  if (errorMsg?.toLowerCase()?.includes('experimental features are disabled'))
    return 'To upgrade your account with Trezor, first turn on "experimental features" on your Trezor device. This option is not available in Trezor Suite yet.'

  // The firmware allows upgrading only to the account types it knows, per network
  if (errorMsg?.toLowerCase()?.includes('unknown eip-7702 delegate address'))
    return 'Your Trezor does not support the Ambire account upgrade on this network yet.'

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
