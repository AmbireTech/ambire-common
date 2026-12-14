export const DEFAULT_ACCOUNT_LABEL = 'Account'

/** Account data older than this is fetched again when the wallet opens or a request needs it */
export const ACCOUNT_DATA_REFRESH_AGE = 5 * 60 * 1000 // 5 minutes

/** Portfolio data older than this isn't shown. The network shows as loading until it's fresh. */
export const ACCOUNT_DATA_DISPLAY_MAX_AGE = 60 * 60 * 1000 // 1 hour

/** How long a request waits for a fresh account state before it uses the saved one */
export const ACCOUNT_STATE_FETCH_FALLBACK_TIMEOUT_MS = 5000
