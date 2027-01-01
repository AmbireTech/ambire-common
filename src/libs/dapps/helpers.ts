import { toASCII } from 'punycode'
import { getDomain, getHostname } from 'tldts'

import { predefinedDapps } from '../../consts/dapps/dapps'
import {
  ConnectionSource,
  Dapp,
  DefiLlamaProtocol,
  RawTrendingToken,
  TrendingToken
} from '../../interfaces/dapp'
import { Platform } from '../../interfaces/platform'
import { UnauthenticatedDapp } from '../../interfaces/signingAuth'

/**
 * Strips the trailing dot(s) a hostname may carry when written in fully-qualified form
 * ("app.example.com."). DNS, TLS and the browser resolve such a host to the exact same site as the
 * dotted-free form, but the WHATWG URL parser keeps the dot, so the resulting string matches none
 * of the canonical forms the wallet compares against - the phishing blacklist, the suspicious
 * hosting list and the stored dApp records. Left unnormalized, appending a single dot is enough to
 * turn a known-malicious dApp into an unknown one.
 */
const normalizeHostname = (hostname: string): string => {
  let end = hostname.length
  while (end > 0 && hostname[end - 1] === '.') end -= 1

  return hostname.slice(0, end)
}

/**
 * Removes every leading "www." label ("www.www.example.com" -> "example.com"), since no legitimate
 * domain starts with one and a stacked prefix would otherwise sidestep the dApp id and the
 * phishing list lookups.
 */
const stripLeadingWww = (hostname: string): string => {
  let start = 0
  while (hostname.startsWith('www.', start)) start += 4

  return hostname.slice(start)
}

/**
 * Past this many entries a cache is emptied instead of growing further, so a long-running
 * extension that meets many distinct urls cannot accumulate them. The dapp catalog alone holds a
 * few thousand.
 */
const MAX_URL_CACHE_SIZE = 20_000

/**
 * Reads a cached value, computing and storing it on a miss. Only for values that depend on the key
 * alone, so a cached entry can never go stale.
 */
const getOrCompute = <T extends object | string | null>(
  cache: Map<string, T>,
  key: string,
  compute: () => T
): T => {
  const cached = cache.get(key)
  if (cached !== undefined) return cached

  if (cache.size >= MAX_URL_CACHE_SIZE) cache.clear()
  const value = compute()
  cache.set(key, value)

  return value
}

/** Whether every character of the string is ASCII. */
const isAscii = (value: string): boolean => {
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) > 0x7f) return false
  }

  return true
}

/**
 * The hostname in the form a spec-compliant `URL` gives it - lowercase, an internationalized name
 * in punycode ("xn--...") and the ideographic full stops ("。") as plain dots - which is the form
 * the phishing list and the stored dApp records use. Where `URL` follows the spec (browsers, Node)
 * the hostname already is in that form and nothing changes. React Native's `URL` polyfill leaves
 * internationalized names as typed, and without this they would never match the phishing list.
 * `null` when the name cannot be converted.
 */
const toCanonicalHostname = (hostname: string): string | null => {
  if (isAscii(hostname)) return hostname.toLowerCase()

  try {
    // NFKC folds look-alike forms, such as full-width letters ("ＥＶＩＬ"), into the plain ones
    const folded = typeof hostname.normalize === 'function' ? hostname.normalize('NFKC') : hostname

    return toASCII(folded.toLowerCase())
  } catch {
    return null
  }
}

type UrlParts = Readonly<{ hostname: string; origin: string }>

/**
 * The parts of each url already parsed. On mobile `URL` is a spec parser written in JS, and the
 * dapp catalog and the phishing checks used to parse every dapp's url several times, on every load.
 */
const urlPartsByUrl = new Map<string, UrlParts | null>()

/**
 * Parses a url once and remembers its canonical hostname (see `toCanonicalHostname`) and its
 * origin, or `null` when it is not parsable.
 */
const getUrlParts = (url: string): UrlParts | null =>
  getOrCompute(urlPartsByUrl, url, () => {
    try {
      const { hostname, origin } = new URL(url)
      const canonicalHostname = toCanonicalHostname(hostname)
      if (canonicalHostname === null) return null

      return Object.freeze({ hostname: canonicalHostname, origin })
    } catch {
      return null
    }
  })

/**
 * The dApp's canonical hostname, or `null` when the url is not parsable.
 *
 * Normalization deliberately starts from `new URL().hostname` - a spec-compliant parser already
 * lowercases the host and converts internationalized ones to punycode, which is the form the
 * phishing blacklist and the stored dApp records use, and `toCanonicalHostname` does the same where
 * the parser does not (React Native). `tldts.getHostname()` also drops the trailing dot, but returns
 * the unicode form of internationalized hostnames, so using it here would silently change the
 * identity of every non-ASCII dApp.
 */
const getNormalizedHostnameFromUrl = (url: string): string | null => {
  const urlParts = getUrlParts(url)

  return urlParts ? normalizeHostname(urlParts.hostname) : null
}

const getDappIdFromUrl = (url: string): string => {
  if (!url || url === 'internal') return 'internal'

  const predefinedDapp = predefinedDapps.find((d) => d.url === url)
  if (predefinedDapp) return predefinedDapp.id

  const hostname = getNormalizedHostnameFromUrl(url)
  if (hostname === null) return url

  return stripLeadingWww(hostname)
}

// Safe messages co-signed from another device carry only the dapp name and url
// (no live session, so no icon). Recover the icon from the dapp catalog by url.
const getDappIconFromUrl = (url: string, dapps: Dapp[]): string => {
  if (!url) return ''

  const id = getDappIdFromUrl(url)
  return dapps.find((d) => d.id === id)?.icon || ''
}

// Indexed once instead of scanning the predefined list on every call. This runs per dapp
// while the catalog is being derived, which is on every update of the dapps controller.
const predefinedDappIdByUrl = new Map(predefinedDapps.map((d) => [d.url, d.id]))

/**
 * Resolved domains, kept because `getDomain` walks a public-suffix trie and the catalog
 * is re-derived per dapp on every update of the dapps controller, and the phishing checks
 * resolve every dapp's hostname. The result depends only on the url or hostname, so a cached
 * entry can never go stale, and the size is capped by `MAX_URL_CACHE_SIZE`.
 */
const domainByUrl = new Map<string, string | null>()

/** `tldts.getDomain`, cached per input (a url or a hostname). */
const getCachedDomain = (urlOrHostname: string): string | null =>
  getOrCompute(domainByUrl, urlOrHostname, () => getDomain(urlOrHostname))

const getDomainFromUrl = (url: string) => {
  const predefinedDappId = predefinedDappIdByUrl.get(url)
  if (predefinedDappId) return predefinedDappId

  return getCachedDomain(url)
}

type LoadableDappIconParams = {
  /** The url of the icon the site declares */
  icon?: string | null
  /** The site's url or hostname */
  siteUrl?: string | null
  /** Catalog apps use the catalog's icon instead of the one their page declares */
  isInAppCatalog: boolean
}

/** The site a url belongs to - its root domain, or its hostname when it has none (localhost, IP) */
const getSiteKey = (url: string) =>
  getDomain(url, { allowPrivateDomains: true }) || getHostname(url) || null

/**
 * Whether the wallet can show a site's icon without telling anyone new that the user is on the site.
 * The icon is loaded from wherever the page says, so an icon on another host would give that host
 * the user's IP address and the moment they opened the wallet on the site. An icon on the site's own
 * domain only reaches the site the user is already on. On shared hosting ("my-app.vercel.app") the
 * icon has to be on the site's own part of the domain, not just on the same platform.
 */
const canLoadDappIcon = ({ icon, siteUrl, isInAppCatalog }: LoadableDappIconParams): boolean => {
  if (!icon) return false
  if (isInAppCatalog) return true
  // Inline icons are part of the page itself, so showing them makes no request
  if (icon.startsWith('data:')) return true
  if (!siteUrl) return false

  const iconSite = getSiteKey(icon)
  return !!iconSite && iconSite === getSiteKey(siteUrl)
}

/**
 * The icon to show for a site, or an empty string when it can't be loaded (see `canLoadDappIcon`),
 * so the fallback icon is shown instead.
 */
const getLoadableDappIcon = (params: LoadableDappIconParams): string =>
  canLoadDappIcon(params) ? (params.icon ?? '') : ''

const formatDappName = (name: string) => {
  if (name.toLowerCase().includes('uniswap')) return 'Uniswap'
  if (name.toLowerCase().includes('aave v3')) return 'AAVE'

  return name
}

const sortDapps = (a: Dapp, b: Dapp) => {
  // 1. rewards.ambire.com always first
  if (a.id === 'rewards.ambire.com') return -1
  if (b.id === 'rewards.ambire.com') return 1

  // 2. Snapshot Ambire DAO always second
  if (a.id === 'snapshot.box/#/s:ambire.eth') return -1
  if (b.id === 'snapshot.box/#/s:ambire.eth') return 1

  // 3. Featured first, then by TVL
  const featuredAndTVL =
    Number(b.isFeatured) - Number(a.isFeatured) || Number(b.tvl) - Number(a.tvl)

  if (featuredAndTVL !== 0) return featuredAndTVL

  // 4. Custom dapps last
  return Number(a.isCustom) - Number(b.isCustom)
}

const modifyDappPropsIfNeeded = (
  id: string,
  dappsMap: Map<string, Dapp>,
  protocol: DefiLlamaProtocol,
  onModify: (modifiedDapp: Dapp) => void
) => {
  if (id === 'uniswap.org' || id === 'app.uniswap.org') {
    const uniswap = dappsMap.get(id)
    if (uniswap) {
      uniswap.id = 'app.uniswap.org'
      uniswap.icon = 'https://icons.llama.fi/uniswap-v4.png'
      uniswap.tvl = (uniswap.tvl || 0) + (protocol.tvl || 0)
      uniswap.description =
        'Swap, earn, and build on the leading decentralized crypto trading protocol.'
      onModify(uniswap)
    }
  }

  if (id === 'zora.co') {
    const zora = dappsMap.get(id)
    if (zora) {
      zora.name = 'Zora'
      zora.description =
        "The world's attention market. Trade any trending topic, idea, meme, or moment."
      onModify(zora)
    }
  }

  if (id === 'app.ipor.io') {
    const fusionByIpor = dappsMap.get(id)
    if (fusionByIpor) {
      fusionByIpor.description =
        'Onchain vault infrastructure for institutional-grade yield. Explore existing strategies in the Fusion App and start earning.'
      onModify(fusionByIpor)
    }
  }
}

function getDappNameFromId(id: string) {
  try {
    return id
      .replace(/^www\./, '')
      .split('.')
      .map((part) =>
        part
          .split('-')
          .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
          .join(' ')
      )
      .join(' ')
  } catch {
    return 'Unknown Dapp'
  }
}

function unifyDefiLlamaDappUrl(url: string) {
  // If it's not a valid URL, return as-is
  return getUrlParts(url)?.origin ?? url
}

/** Whether signing requests can ask for the password/biometrics confirmation - mobile only. */
export function isSigningAuthPlatform(platform?: Platform): boolean {
  return platform === 'mobile-android' || platform === 'mobile-ios'
}

/**
 * The stored dapp as a signing request from an app that could not be confirmed to be it should
 * see it: never confirmed for signing, as the user's confirmation was given to the real website.
 */
export function getDappForSigningAuth(
  dapp: Dapp | undefined,
  isDappOriginUnverified: boolean
): Dapp | undefined {
  if (!dapp || !isDappOriginUnverified) return dapp

  return { ...dapp, signingAuthenticated: false }
}

/**
 * Which of these stored dapps the user has not yet confirmed their password/biometrics to sign
 * for, deduplicated and in the order they came in. A dapp the catalog does not know (`undefined`)
 * is skipped: there is nowhere to remember the confirmation, so asking would repeat on every request.
 */
export function getUnauthenticatedDapps(dapps: (Dapp | undefined)[]): UnauthenticatedDapp[] {
  const unauthenticatedDapps: UnauthenticatedDapp[] = []

  dapps.forEach((dapp) => {
    if (!dapp || dapp.signingAuthenticated) return
    if (unauthenticatedDapps.some(({ id }) => id === dapp.id)) return

    unauthenticatedDapps.push({ id: dapp.id, name: dapp.name })
  })

  return unauthenticatedDapps
}

/**
 * Returns the list of all accounts that should be returned to a dapp based on the dapp's
 * account preferences.
 */
export function getAccountsForDapp(
  preferences: Dapp['accountPreferences'],
  extensionSelectedAccountAddr: string | undefined
): string[] {
  // An account the user picked for the dapp comes first while the dapp may see it
  if (
    preferences?.isSelectedAccountPinned &&
    isAccountAllowedForDapp(preferences, preferences.selectedAccount)
  ) {
    const otherAccounts = preferences.enabled
      ? preferences.accounts.filter((acc) => acc !== preferences.selectedAccount)
      : []

    return [preferences.selectedAccount, ...otherAccounts]
  }

  // Always prioritize the extension-selected account if it's in the dapp's allowed accounts, or if no account is currently selected in the dapp
  if (preferences?.enabled) {
    const selectedAccount = preferences.accounts.includes(extensionSelectedAccountAddr || '')
      ? extensionSelectedAccountAddr || preferences.selectedAccount
      : preferences.selectedAccount
    const otherAccounts = preferences.accounts.filter((acc) => acc !== selectedAccount)

    return [selectedAccount, ...otherAccounts]
  }

  return extensionSelectedAccountAddr ? [extensionSelectedAccountAddr] : []
}

/**
 * Drops account preferences that neither limit the accounts a dapp may see nor pin one for it,
 * so the dapp follows the wallet again and also sees the accounts added later.
 */
export function withoutUnusedAccountPreferences(
  preferences: Dapp['accountPreferences']
): Dapp['accountPreferences'] {
  if (!preferences || preferences.enabled || preferences.isSelectedAccountPinned) return preferences

  return undefined
}

/**
 * Whether a dapp may send requests for the account. A dapp the user connected to only some
 * accounts may use only those. Any other dapp follows the selected account, so it may ask for
 * any account in the wallet.
 */
export function isAccountAllowedForDapp(
  preferences: Dapp['accountPreferences'],
  accountAddr: string
): boolean {
  if (!preferences?.enabled) return true

  const normalizedAddr = accountAddr.toLowerCase()

  return preferences.accounts.some((account) => account.toLowerCase() === normalizedAddr)
}

// Reconcile a dapp to the per-source connection invariant: `connectedSources` is the source of
// truth and `isConnected` is always derived from it. Records written before per-source support
// (or by a code path that updated only one of the two fields) can drift; this collapses them back.
function normalizeDappConnection(dapp: Dapp): Dapp {
  const connectedSources = Array.isArray(dapp.connectedSources)
    ? dapp.connectedSources
    : ((dapp.isConnected ? ['injected'] : []) as ConnectionSource[])

  return { ...dapp, connectedSources, isConnected: connectedSources.length > 0 }
}

// Maps the raw cena trending response to the UI-ready shape kept in state.
// Items without a usable id or price are dropped — they can't be keyed or displayed meaningfully.
function normalizeTrendingTokens(raw: RawTrendingToken[]): TrendingToken[] {
  return raw
    .filter((token) => !!token?.id && typeof token.usd === 'number')
    .map((token) => {
      const platformId = token.asset_platform_id ?? null
      const address =
        token.contract_address ?? (platformId ? token.platforms?.[platformId] : undefined) ?? null
      const decimals = (platformId ? token.decimals?.[platformId] : undefined) ?? null

      return {
        id: token.id,
        name: token.name,
        symbol: token.symbol,
        icon: token.image?.large || token.image?.small || token.image?.thumb || '',
        priceUSD: token.usd ?? 0,
        priceChange24hUSD: typeof token.usd_24h_change === 'number' ? token.usd_24h_change : null,
        marketCapRank: token.market_cap_rank ?? null,
        description: token.description?.en ?? null,
        address,
        platformId,
        decimals,
        marketCapUSD: token.usd_market_cap ?? null,
        totalVolumeUSD: token.usd_24h_vol ?? null,
        fullyDilutedValuationUSD: token.usd_fully_diluted_valuation ?? null,
        totalSupply: token.total_supply ?? null,
        website: token.homepage?.find((url) => !!url) ?? null,
        exchangeIds: (token.exchanges ?? []).filter((id): id is string => !!id)
      }
    })
}

export {
  normalizeHostname,
  getNormalizedHostnameFromUrl,
  getDappIdFromUrl,
  getDappIconFromUrl,
  getDomainFromUrl,
  getCachedDomain,
  canLoadDappIcon,
  getLoadableDappIcon,
  formatDappName,
  sortDapps,
  modifyDappPropsIfNeeded,
  getDappNameFromId,
  unifyDefiLlamaDappUrl,
  normalizeDappConnection,
  normalizeTrendingTokens
}
