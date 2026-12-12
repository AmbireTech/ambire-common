import { ControllerInterface } from './controller'

export type IMainController = ControllerInterface<
  InstanceType<typeof import('../controllers/main/main').MainController>
>

export const STATUS_WRAPPED_METHODS = {
  removeAccount: 'INITIAL',
  updateAccounts: 'INITIAL',
  handleAccountPickerInitLedger: 'INITIAL',
  handleAccountPickerInitTrezor: 'INITIAL',
  handleAccountPickerInitAmbireIce: 'INITIAL',
  handleAccountPickerInitOneKey: 'INITIAL',
  handleAccountPickerInitLattice: 'INITIAL',
  handleAccountPickerInitQr: 'INITIAL',
  handleAccountPickerInitNfc: 'INITIAL',
  importSmartAccountFromDefaultSeed: 'INITIAL',
  selectAccount: 'INITIAL',
  privacyPoolsRagequit: 'INITIAL',
  accountPickerSetInitParamsFromNewSeed: 'INITIAL',
  accountPickerSetInitParamsFromPrivateKeys: 'INITIAL',
  accountPickerSetInitParamsFromSavedSeed: 'INITIAL',
  fetchSafeTxns: 'INITIAL',
  refreshSafeTxns: 'INITIAL',
  setMaxPrivacy: 'INITIAL'
} as const

/**
 * Options that a product sets for itself when it creates the `MainController`. Unlike the feature
 * flags, the user can't change them, they are not saved and they never change at runtime.
 */
export interface MainControllerOptions {
  /** Create the `TransactionManagerController` */
  withTransactionManagerController: boolean
  /** Create the `EmailVaultController` */
  withEmailVaultController: boolean
  /** Create the `ContinuousUpdatesController`, which keeps the data up to date in the background */
  withContinuousUpdatesController: boolean
  /**
   * Create the `LimitOrdersController` and turn on everything about limit orders, e.g. a CoW Swap
   * swap's permission covering the open limit orders. Off, the wallet sends no request and keeps
   * no state for them. The app decides (e.g. only its preview builds), as the feature isn't public
   */
  withLimitOrdersController: boolean
  /** Start with the testnets instead of the mainnets */
  testnetMode: boolean
  /** Resolve Namoshi names (.btc, .citrea) on Citrea */
  namoshiDomains: boolean
  /** Resolve GNS names (.gwei) on Ethereum */
  gnsDomains: boolean
}
