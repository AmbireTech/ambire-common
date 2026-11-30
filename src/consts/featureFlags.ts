export interface FeatureFlags {
  withTransactionManagerController: boolean
  withEmailVaultController: boolean
  withContinuousUpdatesController: boolean
  /**
   * Builds the LimitOrdersController and turns on everything about limit orders, e.g. a CoW Swap
   * swap's permission covering the open limit orders. Off, the wallet sends no request and keeps
   * no state for them. The app decides (e.g. only its preview builds), as the feature isn't public
   */
  withLimitOrdersController: boolean
  testnetMode: boolean
  tokenAndDefiAutoDiscovery: boolean
  apiForFunctionSelectors: boolean
  gasTank: boolean
  networkConfig: boolean
  ambireSmartAccounts: boolean
  scamAndPhishingChecker: boolean
  tokenPrices: boolean
  /**
   * Allow the user to opt out of erc4337 which will automatically
   * disable paying gas in different tokens & gas tank.
   * For Ambire v2 accounts, it will also disable ETH payments (the user
   * will need an EOA account just like using a Safe)
   */
  erc4337: boolean
  /**
   * Allow the user to opt out of upgrading EOA accounts through ERC-7702.
   * Existing onchain delegations are not revoked when this is disabled.
   */
  eip7702: boolean
  /**
   * Off by default for privacy: passively bulk-resolving ENS/Namoshi for all
   * accounts links them together. When enabled, the wallet keeps every account's
   * ENS profile fresh in the background (the pre-privacy behaviour).
   */
  keepEnsProfilesUpToDate: boolean
  /**
   * Fetch the price movement and the exchanges of the tokens in the Swap & Bridge
   * receive list. Requires sending their addresses to our price API, so the user
   * can opt out of it.
   */
  swapAndBridgeTokenInfo: boolean
  /**
   * Off by default for privacy: Ledger's signing kit reports every transaction
   * and typed data signed with a Ledger device to Ledger (network, contract or
   * recipient address, device model/firmware, app versions and whether it was
   * blind-signed). When enabled, those reports are sent.
   */
  ledgerSigningReports: boolean
  /**
   * Find the pending $WALLET withdrawals (unstakes) of the account through
   * Ambire's relayer logs. Requires sending the account address to the relayer,
   * so the user can opt out of it. When disabled, the withdrawals are found
   * only from the locally known transactions and from transaction ids that
   * the user enters.
   */
  walletStakingWithdrawalsLookup: boolean
  /** Resolve Namoshi names (.btc, .citrea) on Citrea. */
  namoshiDomains: boolean
  /** Resolve GNS names (.gwei) on Ethereum. */
  gnsDomains: boolean
  /**
   * Allow the user to opt out of the Email Vault (extension password recovery by email).
   * When disabled, the Email Vault sends nothing to the relayer. Requires `ambireAnalytics`,
   * because the relayer accepts the recovery requests only from apps that send their version.
   */
  emailVault: boolean
  /**
   * Allow the user to opt out of the `x-app-*` headers (build channel, app version and an
   * installation id) and the balance hint sent with every request to Ambire's APIs.
   * Disabling it also disables `emailVault`.
   */
  ambireAnalytics: boolean
  /**
   * Allow the user to opt out of Safe's Transaction Service API. When disabled, nothing is sent
   * to it: Safe accounts can't be imported, their pending transactions and messages aren't
   * synced, and owner signatures aren't shared with the other owners.
   */
  safeApi: boolean
}

export const defaultFeatureFlags: FeatureFlags = {
  withTransactionManagerController: false,
  withEmailVaultController: true,
  withContinuousUpdatesController: true,
  withLimitOrdersController: false,
  testnetMode: false,
  tokenAndDefiAutoDiscovery: true,
  apiForFunctionSelectors: true,
  gasTank: true,
  networkConfig: true,
  ambireSmartAccounts: true,
  scamAndPhishingChecker: true,
  tokenPrices: true,
  erc4337: true,
  eip7702: true,
  keepEnsProfilesUpToDate: false,
  swapAndBridgeTokenInfo: true,
  ledgerSigningReports: false,
  walletStakingWithdrawalsLookup: true,
  // @TODO: Introduce a setting and flip to false
  namoshiDomains: true,
  gnsDomains: true,
  emailVault: true,
  ambireAnalytics: true,
  safeApi: true
}

/**
 * Who controls each feature flag: 'user' flags are the privacy opt-outs the user toggles in
 * the settings (and syncs between products), 'internal' ones are set by each product itself.
 * Every flag must be listed, so a new one cannot be added without deciding its scope.
 */
export const featureFlagScopes = {
  withTransactionManagerController: 'internal',
  withEmailVaultController: 'internal',
  withContinuousUpdatesController: 'internal',
  withLimitOrdersController: 'internal',
  testnetMode: 'internal',
  tokenAndDefiAutoDiscovery: 'user',
  apiForFunctionSelectors: 'user',
  gasTank: 'user',
  networkConfig: 'user',
  ambireSmartAccounts: 'user',
  scamAndPhishingChecker: 'user',
  tokenPrices: 'user',
  erc4337: 'user',
  eip7702: 'user',
  keepEnsProfilesUpToDate: 'user',
  swapAndBridgeTokenInfo: 'user',
  ledgerSigningReports: 'user',
  walletStakingWithdrawalsLookup: 'user',
  namoshiDomains: 'internal',
  gnsDomains: 'internal',
  emailVault: 'user',
  ambireAnalytics: 'user',
  safeApi: 'user'
} as const satisfies Record<keyof FeatureFlags, 'user' | 'internal'>

/** A feature flag the user controls, see `featureFlagScopes` */
export type UserFeatureFlag = {
  [K in keyof typeof featureFlagScopes]: (typeof featureFlagScopes)[K] extends 'user' ? K : never
}[keyof typeof featureFlagScopes]

/** The feature flags the user controls, see `featureFlagScopes` */
export const USER_FEATURE_FLAGS = (Object.keys(featureFlagScopes) as (keyof FeatureFlags)[]).filter(
  (flag): flag is UserFeatureFlag => featureFlagScopes[flag] === 'user'
)
