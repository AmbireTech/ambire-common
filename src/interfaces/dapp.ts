import { Session } from '../classes/session'
import { ControllerInterface } from './controller'
import { BlacklistedStatus } from './phishing'

export type IDappsController = ControllerInterface<
  InstanceType<typeof import('../controllers/dapps/dapps').DappsController>
>

export interface DappAccountPreferences {
  enabled: boolean
  /**
   * The last selected account in the extension when the dapp session was active. It is used
   * when the currently selected account in the extension is not a part of the `accounts` list.
   * If the currently selected account in the extension is a prat of the list, this field is ignored and the current account is used instead,
   * unless `isSelectedAccountPinned` is set.
   */
  selectedAccount: string
  /**
   * Set when the user picks the app's account without switching the wallet's. The app then keeps
   * `selectedAccount` until the wallet switches to another account the app may see, after which it
   * follows the wallet again.
   * Absent on older preferences.
   */
  isSelectedAccountPinned?: boolean
  accounts: string[]
}

export interface PredefinedDapp {
  id: string
  name: string
  description: string
  url: string
  icon: string | null
}

/**
 * The channel an app is connected through, each with its own permission entry. `'wc-in-app'` is
 * WalletConnect paired by an app in the mobile in-app browser, `'wc'` one paired elsewhere.
 */
export type ConnectionSource = 'injected' | 'wc' | 'wc-in-app'

export interface ExtraDappInfo {
  /**
   * The chainId of the app when connected
   */
  chainId: number
  category: string | null
  tvl: number | null
  twitter: string | null
  geckoId: string | null
  chainIds: number[]
  /**
   * Derived from `connectedSources.length > 0`. Kept on the serialized output for back-compat
   * with UI code that reads `dapp.isConnected`. Not persisted as the source of truth — the
   * source of truth is `connectedSources`.
   */
  isConnected: boolean
  /**
   * Active connection channels for this dapp. On web/extension this is always either
   * `[]` or `['injected']`. On mobile it may contain any combination of `'injected'`, `'wc'`
   * and `'wc-in-app'`.
   */
  connectedSources: ConnectionSource[]
  isFeatured: boolean
  isCustom: boolean
  favorite: boolean
  /**
   * The scam status of the app for the scam list in use. Worked out each time the app is shown and
   * never stored, see `SavedDapp`.
   */
  blacklisted: BlacklistedStatus
  /**
   * Whether the user marked this dApp as trusted, silencing the suspicious-hosting warning for it.
   * Stored on the record, so it is dropped along with it - a custom dApp that disconnects has to
   * be trusted again. Only ever true on the serialized output for a dApp the hosting check flagged.
   */
  isTrustedByUser: boolean
  /**
   * Whether the "trust this app" action may be offered for this dApp - see canBeTrustedByUser in
   * the PhishingController. Derived, so the UI never has to know the hosting rules.
   */
  canBeTrustedByUser: boolean
  grantedPermissionId?: string
  accountPreferences?: DappAccountPreferences
  grantedPermissionAt?: number
  /**
   * Whether the user already confirmed their password/biometrics to sign for this dapp. Absent on
   * older dapps, which is why it is a positive flag - they should ask once, like new ones.
   */
  signingAuthenticated?: boolean
}

export type Dapp = PredefinedDapp & Partial<ExtraDappInfo>

/**
 * An app as the `DappsController` keeps it, in memory and in the storage: without its scam status,
 * which only the `PhishingController` knows and which changes with the scam list.
 */
export type SavedDapp = Omit<Dapp, 'blacklisted'> & { blacklisted?: never }

/**
 * When the website of an app served from an ENS name over IPFS (e.g. `tornadocash.eth.limo`)
 * was last replaced. The ENS name owner can swap the whole website at any time, so a recent
 * change on an app the user trusts is a warning sign.
 */
export type DappWebsiteContentUpdate =
  | { status: 'LOADING' }
  | {
      status: 'LOADED'
      /** When the website started serving its current content, in ms. */
      updatedAt: number
    }
  | { status: 'FAILED' }

export interface RecentDappEntry {
  id: string
  openedAt: number
}

/**
 * Raw shape of a single item returned by the cena trending tokens endpoint
 * (https://cena.ambire.com/api/v3/trending/). Only the fields the wallet consumes are typed;
 * the endpoint returns more (sparkline, btc-denominated values, etc.) that we ignore.
 */
export interface RawTrendingToken {
  id: string
  name: string
  symbol: string
  market_cap_rank: number | null
  image?: { thumb?: string; small?: string; large?: string }
  /**
   * Primary CoinGecko asset platform (e.g. 'ethereum') plus the per-platform contract addresses
   * and decimals. Used to reuse the portfolio token-details components and match held balances.
   * Null/absent for native coins without an on-chain contract (e.g. BNB).
   */
  asset_platform_id?: string | null
  contract_address?: string
  platforms?: { [platform: string]: string }
  decimals?: { [platform: string]: number }
  homepage?: string[]
  /** CoinGecko exchange identifiers the token is traded on, deduped server-side. */
  exchanges?: string[]
  /** USD market data (flat). */
  usd?: number
  usd_24h_change?: number
  usd_market_cap?: number
  usd_24h_vol?: number
  usd_fully_diluted_valuation?: number
  total_supply?: number
  description?: { en?: string } | null
}

/** Normalized trending token kept in the DappsController state and rendered by the UI. */
export interface TrendingToken {
  /** CoinGecko id (e.g. 'zignaly'); stable, used as the list key and details-screen lookup id. */
  id: string
  name: string
  symbol: string
  icon: string
  priceUSD: number
  priceChange24hUSD: number | null
  marketCapRank: number | null
  description: string | null
  /**
   * Contract of the token on its primary CoinGecko asset platform, and that platform's CoinGecko
   * id (e.g. 'ethereum'). Used to derive the chainId, resolve the token icon and match a held
   * balance in the account portfolio. Null when the token has no on-chain contract (e.g. BTC).
   */
  address: string | null
  platformId: string | null
  decimals: number | null
  /** USD market data, mapped into the same numeric fields the portfolio "About" section reads. */
  marketCapUSD: number | null
  totalVolumeUSD: number | null
  fullyDilutedValuationUSD: number | null
  totalSupply: number | null
  website: string | null
  /**
   * CoinGecko exchange ids the token is traded on; resolved against the PortfolioController's
   * exchange registry when rendering the supported-exchanges row.
   */
  exchangeIds: string[]
}

export interface DefiLlamaProtocol {
  id: string
  name: string
  symbol: string
  description: string
  logo: string
  gecko_id: string | null
  url: string
  address: string | null
  twitter: string
  category: string
  chains: string[]
  tvl: number | null
  chainTvls: { [key: string]: number }
  change_1d: number | null
  change_1h: number | null
  change_7d: number | null
}

export interface DefiLlamaChain {
  gecko_id: string | null
  tvl: number
  tokenSymbol: string | null
  cmcId: string | null
  name: string
  chainId: number | null
}

export interface DappProviderRequest {
  method: string
  params?: any
  session: Session
  meta?: { [key: string]: any }
}

export interface GetCurrentDappRes {
  type: string
  requestId: string
  ok: boolean
  res: Dapp | null
}

export interface HasUnverifiedDappsRes {
  type: string
  requestId: string
  ok: boolean
  res: boolean
}

export type DappVerificationBanner = {
  id: string
  type: 'error' | 'warning'
  title?: string
  text: string
  secondaryText?: string
  /**
   * The urls of the dApps behind a SUSPICIOUS_HOSTING banner that the user may mark as trusted.
   * Set only on that banner, so the UI can offer the action without resolving the hosting rules
   * (or which of the banner's dApps triggered it) on its own. Empty when none qualify.
   */
  trustableDappUrls?: string[]
}

export const DAPP_VERIFICATION_BANNER_IDS = {
  LOADING: 'dapp-verification-loading-banner',
  FAILED_TO_GET_OR_UNKNOWN: 'dapp-verification-failed-banner',
  BLACKLISTED: 'dapp-verification-blacklisted-banner',
  SUSPICIOUS_HOSTING: 'dapp-verification-suspicious-hosting-banner',
  NOT_IN_CATALOG: 'dapp-verification-not-in-catalog-banner'
} as const
