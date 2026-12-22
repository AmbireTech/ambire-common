import { ControllerInterface } from './controller'

export type IPhishingController = ControllerInterface<
  InstanceType<typeof import('../controllers/phishing/phishing').PhishingController>
>

export type BlacklistedStatus =
  | 'LOADING'
  | 'FAILED_TO_GET'
  | 'BLACKLISTED'
  | 'SUSPICIOUS_HOSTING'
  | 'VERIFIED'

/** The banners that warn about the addresses and tokens in a transaction or a message */
export const ADDRESS_CHECK_BANNER_IDS = {
  BLACKLISTED: 'blacklisted-addresses-error-banner',
  FAILED_TO_GET: 'blacklisted-addresses-warning-banner'
} as const
