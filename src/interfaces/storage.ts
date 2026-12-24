import { MagicLinkKeys, SessionKeys } from '@/controllers/emailVault/emailVault'
import { Contacts } from '@/interfaces/addressBook'
import { EmailVaultData } from '@/interfaces/emailVault'

import { FeatureFlags } from '../consts/featureFlags'
import { FeePayersHistory, SentToHistory, SignedMessage } from '../controllers/activity/types'
import { SubmittedAccountOp, SubmittedAccountOpLike } from '../libs/accountOp/submittedAccountOp'
import { NetworksWithPositionsByAccounts } from '../libs/defiPositions/types'
import { StoredPhishingListChanges } from '../libs/phishingList/phishingList'
import { CustomToken, TokenPreference } from '../libs/portfolio/customToken'
import { WalletStakingRelayerLog } from '../libs/walletStaking/pendingWithdrawal'
import { NameServiceId } from '../services/nameResolvers/types'
import {
  AccountAssetsState as PortfolioAccountAssetsState,
  LearnedAssets,
  PreviousHintsStorage,
  TokenBlacklist
} from '../libs/portfolio/interfaces'
import { Account, AccountId, AccountPreferences } from './account'
import { AutoLoginPoliciesByAccount, AutoLoginSettings } from './autoLogin'
import { Selectors } from './contractInfo'
import { ControllerInterface } from './controller'
import { Dapp, RecentDappEntry, TrendingToken } from './dapp'
import { Domains } from './domains'
import {
  Key,
  MainKeyEncryptedWithSecret,
  StoredKey,
  StoredKeystoreSeed,
  StoredLatticeSession
} from './keystore'
import { Network } from './network'
import { PrivacyPoolsAccount, PrivacyPoolsBroadcaster } from './privacyPools'
import { SwapAndBridgeActiveRoute } from './swapAndBridge'

import type { FeeSpeed } from './signAccountOp'
export type IStorageController = ControllerInterface<
  InstanceType<typeof import('../controllers/storage/storage').StorageController>
>

export type AutomaticallyResolvedSafeTxn = {
  accountAddr?: string
  chainId?: bigint
  nonce: bigint
  txnIds: string[]
}

export type StorageProps = {
  // Onboarding
  invite: object
  isSetupComplete: boolean
  onboardingState: object
  termsState: object
  themeType: string
  avatarType: string
  logLevel: string
  crashAnalyticsEnabledV2: boolean
  crashReportId: string
  autoLockTime: number
  // Activity
  accountsOps: { [key: string]: { [key: string]: SubmittedAccountOp[] } }
  externalAccountOps: { [key: string]: { [key: string]: SubmittedAccountOpLike[] } }
  signedMessages: { [key: AccountId]: SignedMessage[] }
  sentToHistory: SentToHistory
  feePayersHistory: FeePayersHistory
  // Set once feePayersHistory was backfilled from every stored op, so the pass runs only once
  feePayersHistoryBackfilled: boolean
  // Set once the Safe ops stored with the bundler's nonce instead of the Safe nonce were deleted
  safeOpsWithBundlerNonceDeleted: boolean
  /**
   * Which backend the transaction history was last written to. Recorded rather than a
   * "migrated" boolean because it says what is true rather than what happened: a session that
   * finds 'idb' here but cannot open IndexedDB knows the history exists and is unreachable,
   * which is indistinguishable from "no transactions yet" otherwise.
   */
  activityStorageBackend: 'idb' | 'keyValue'
  // Migrations
  passedMigrations: string[]
  migrations: string[]
  // Keystore
  keyStoreUid: string | null
  keystoreSecrets: MainKeyEncryptedWithSecret[]
  keyPreferences: { addr: Key['addr']; type: Key['type']; label: string }[]
  keystoreKeys: StoredKey[]
  keystoreSeeds: StoredKeystoreSeed[]
  keystoreLatticeSession: StoredLatticeSession | null
  // Dapps
  // Apps stored by older versions may still have a scam status. The DappsController removes it when
  // it loads them.
  dappsV2: Dapp[]
  dapps: Dapp[]
  recentDapps: RecentDappEntry[]
  disguisedAsMetaMaskDapps: string[]
  trending: {
    updatedAt: number
    tokens: TrendingToken[]
  }
  // Selected account
  dismissedBanners: (string | number)[]
  selectedAccount: string | null
  /** Seed id of the selected Privacy Pools account. Exclusive with `selectedAccount`. */
  selectedPrivacyPoolsAccount: string | null
  selectedAccountDismissedBannerIds: { [key: string]: string[] }
  /** Whether the total balance subtracts the money borrowed in DeFi apps. Off by default. */
  shouldSubtractBorrowedFunds: boolean
  // Email vault
  emailVault: {
    email: { [email: string]: EmailVaultData }
    criticalError?: Error
    errors?: Error[]
  }
  sessionKeys: SessionKeys
  magicLinkKeys: MagicLinkKeys
  emailVaultSetupBannerDismissedAt: number
  // Portfolio
  tokenBlacklist: TokenBlacklist
  learnedAssets: LearnedAssets
  networksWithAssetsByAccount: { [accountId: string]: PortfolioAccountAssetsState }
  networksWithPositionsByAccounts: NetworksWithPositionsByAccounts
  tokenPreferences: TokenPreference[]
  customTokens: CustomToken[]
  previousHints: PreviousHintsStorage
  // Auto login
  autoLoginPolicies: AutoLoginPoliciesByAccount
  autoLoginSettings: AutoLoginSettings
  // Address book
  contacts: Contacts
  // Safe
  automaticallyResolvedSafeTxns: AutomaticallyResolvedSafeTxn[]
  rejectedSafeTxns: string[]
  // Privacy Pools
  /**
   * The SDK's per-chain state as one blob, as the SDK invents its storage keys at runtime. Values
   * are serialized stores (megabytes each on mainnet) that spare a full rescan from deployment.
   */
  privacyPoolsState: { [key: string]: string }
  /** The wallet's Privacy Pools accounts, at most one per stored recovery phrase. */
  privacyPoolsAccounts: PrivacyPoolsAccount[]
  /** Who sends transfers out of Privacy Pools accounts, as the user chose. */
  privacyPoolsBroadcaster: PrivacyPoolsBroadcaster
  // Other
  signAccountOpFeeTokenPreference: {
    [chainId: string]: string | 'gasTank'
  }
  signAccountOpFeeSpeedPreference: {
    [chainId: string]: FeeSpeed
  }
  networks: { [key: string]: Network }
  accounts: Account[]
  networkPreferences: { [key: string]: Partial<Network> }
  accountPreferences: { [key: AccountId]: AccountPreferences }
  lastDappsUpdateVersion: string | null
  isPinned: boolean
  isPrivacyModeEnabled: boolean
  isSidePanelModeEnabled: boolean
  areNotificationsEnabled: boolean
  /** The whole phishing list of older versions. Removed by the `removeStoredPhishingList` migration. */
  phishing: {
    version: number
    updatedAt: number
    domains: string[]
    addresses: string[]
  }
  /**
   * The phishing list changes downloaded since the list the app ships with (see `libs/phishingList`).
   * `updatedAt` is missing until an update is downloaded for this bundled list.
   */
  phishingListChanges: StoredPhishingListChanges & { updatedAt?: number }
  swapAndBridgeActiveRoutes: SwapAndBridgeActiveRoute[]
  disabledSwapProviderIds: string[]
  // Name services the user turned off (see `DomainsController.disabledNameServiceIds`)
  disabledNameServiceIds: NameServiceId[]
  // Persisted reverse ENS/Namoshi lookup cache, kept indefinitely so accounts
  // don't need to be re-resolved after a service worker restart.
  domainsCache: Domains
  flags: Partial<FeatureFlags>
  // Whether the user turned on max privacy (see `FeatureFlagsController.maxPrivacy`)
  maxPrivacy: boolean
  // Whether the features added in later versions start off (see
  // `FeatureFlagsController.newFeaturesOff`). Missing for the users who haven't changed their
  // privacy since it was saved apart from `maxPrivacy`
  newFeaturesOff: boolean
  isDefaultWallet: boolean
  shouldSkipTransactionQueuedModal: boolean
  isBatchingEnabled: boolean
  surveysRespondedTo: string[]
  functionSelectors: Selectors
  // Per-controller debug logging toggles. Only enabled ones are stored
  debugLogNamespaces: Record<string, boolean>
  // The $WALLET staking leave logs (in the relayer's shape) of each account's pending withdrawals,
  // keyed by the lowercase account address. Kept so that the withdrawals are known without the
  // relayer, e.g. when the user opted out of the withdrawals lookup
  walletStakingLeaveLogs: { [accountAddr: string]: WalletStakingRelayerLog[] }
}

export interface Storage {
  // These typescript gymnastics are needed so:
  // 1. A warning is shown if a defaultValue is not provided (can be undefined)
  // 2. A warning is shown if a defaultValue is provided but is of the wrong type (can be StorageProps[K])
  // 3. A warning is shown if a defaultValue is explicitly set to null (can be StorageProps[K] or null), but
  // the same warning is not shown if a correct default value is provided
  get<K extends keyof StorageProps>(key: K): Promise<StorageProps[K] | undefined>
  get<K extends keyof StorageProps>(key: K, defaultValue: StorageProps[K]): Promise<StorageProps[K]>
  get<K extends keyof StorageProps>(key: K, defaultValue: null): Promise<StorageProps[K] | null>
  get<K extends keyof StorageProps>(
    key: K,
    defaultValue?: StorageProps[K] | null
  ): Promise<StorageProps[K] | null | undefined>
  set(key: string, value: any): Promise<null>
  remove(key: string): Promise<null>
}
