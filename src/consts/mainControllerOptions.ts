import { MainControllerOptions } from '../interfaces/main'

/**
 * The options every product uses today. A product can pass other values in the `options` prop of
 * the `MainController`, for example to set them per platform.
 */
export const DEFAULT_MAIN_CONTROLLER_OPTIONS: Readonly<MainControllerOptions> = {
  withTransactionManagerController: false,
  withEmailVaultController: true,
  withContinuousUpdatesController: true,
  withLimitOrdersController: false,
  testnetMode: false,
  // @TODO: Introduce a setting and flip to false
  namoshiDomains: true,
  gnsDomains: true
}
