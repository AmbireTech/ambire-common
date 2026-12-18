/**
 * The privacy and feature opt-outs the user toggles in the settings. They are saved and synced
 * between products. Options that a product sets for itself are `MainControllerOptions`, not flags.
 *
 * Adding a feature that sends requests to another service (Ambire's or anyone else's): it must
 * start off for the users with the new features off (`FeatureFlagsController.newFeaturesOff`,
 * always on under max privacy). A new flag does that on its own, as the flags those users haven't
 * saved yet start off. A feature that is not behind a flag must check `newFeaturesOff` itself and
 * stay off while it is on.
 */
export interface FeatureFlags {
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
   * When enabled, the wallet looks up the names (ENS, Namoshi) of all accounts together in the
   * background and keeps them fresh. Off by default for privacy, because one batch with all
   * addresses lets the name services link the accounts together.
   */
  domainsLookupAllAccounts: boolean
  /**
   * Load the profile pictures (avatars) of names. This can mean requests to the servers or
   * IPFS gateways that the picture is stored on.
   */
  domainsAvatars: boolean
  /**
   * Let the names that are stored offchain resolve by contacting the servers they
   * point to (EIP-3668). When disabled, those names don't resolve.
   */
  domainsCcipRead: boolean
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
  /**
   * Allow the user to opt out of the app catalog in Explore. When disabled, the catalog is not
   * downloaded from DefiLlama, and the catalog apps (and so their icons, which load from other
   * servers) are hidden. The apps the user connected to, added or starred stay.
   */
  dappCatalog: boolean
}

export const defaultFeatureFlags: FeatureFlags = {
  tokenAndDefiAutoDiscovery: true,
  apiForFunctionSelectors: true,
  gasTank: true,
  networkConfig: true,
  ambireSmartAccounts: true,
  scamAndPhishingChecker: true,
  tokenPrices: true,
  erc4337: true,
  eip7702: true,
  domainsLookupAllAccounts: false,
  domainsAvatars: true,
  domainsCcipRead: true,
  swapAndBridgeTokenInfo: true,
  ledgerSigningReports: false,
  walletStakingWithdrawalsLookup: true,
  emailVault: true,
  ambireAnalytics: true,
  safeApi: true,
  dappCatalog: true
}

/** The names of all feature flags */
export const FEATURE_FLAG_NAMES = Object.keys(defaultFeatureFlags) as (keyof FeatureFlags)[]

/** The flags of max privacy: every feature that needs another service is off */
export const maxPrivacyFeatureFlags = FEATURE_FLAG_NAMES.reduce<FeatureFlags>(
  (flags, flag) => ({ ...flags, [flag]: false }),
  { ...defaultFeatureFlags }
)

/** Whether every feature flag has the same value in both */
export const areFeatureFlagsEqual = (flags: FeatureFlags, otherFlags: FeatureFlags) =>
  FEATURE_FLAG_NAMES.every((flag) => flags[flag] === otherFlags[flag])
