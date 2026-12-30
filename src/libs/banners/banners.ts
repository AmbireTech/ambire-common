import { FEE_COLLECTOR } from '@/consts/addresses'
import { ENS_EXPIRY_WARN_WINDOW_IN_MS } from '@/services/ensDomains/ensDomains'
import { NameServiceId } from '@/services/nameResolvers/types'

import { Account, AccountId } from '../../interfaces/account'
import { Banner, BannerType } from '../../interfaces/banner'
import { Network } from '../../interfaces/network'
import { ADDRESS_CHECK_BANNER_IDS } from '../../interfaces/phishing'
import { SignAccountOpBanner } from '../../interfaces/signAccountOp'
import { SwapAndBridgeActiveRoute } from '../../interfaces/swapAndBridge'
import { CallsUserRequest, UserRequest } from '../../interfaces/userRequest'
import isSameAddr from '../../utils/isSameAddr'
import { PositionCountOnDisabledNetworks } from '../defiPositions/types'
import { HumanizerVisualization } from '../humanizer/interfaces'
import { getIsBridgeRoute, getIsIntentRoute } from '../swapAndBridge/swapAndBridge'

export const getCurrentAccountBanners = (banners: Banner[], selectedAccount?: AccountId) =>
  banners.filter((banner) => {
    if (!banner.meta?.accountAddr) return true

    return banner.meta.accountAddr === selectedAccount
  })

/** The route statuses that get a banner, in the order their banners are shown */
const INTENT_BANNER_STATUSES: SwapAndBridgeActiveRoute['routeStatus'][] = [
  'in-progress',
  'failed',
  'refunded',
  'completed'
]

const getIntentBanner = (route: SwapAndBridgeActiveRoute, accountAddr: AccountId): Banner => {
  const actionWord = route.route && getIsBridgeRoute(route.route) ? 'Bridge' : 'Swap'
  const fromSymbol = route.fromAsset?.symbol
  const toSymbol = route.toAsset?.symbol
  const text = fromSymbol && toSymbol ? `${fromSymbol} to ${toSymbol}` : ''

  let type: BannerType = 'success'
  let title = `${actionWord} completed`
  if (route.routeStatus === 'in-progress') {
    type = 'info'
    title = `${actionWord} in progress`
  } else if (route.routeStatus === 'failed') {
    type = 'error'
    title = `${actionWord} failed`
  } else if (route.routeStatus === 'refunded') {
    type = 'warning'
    title = `${actionWord} refunded`
  }

  return {
    id: `bridge-in-progress-${route.activeRouteId}`,
    type,
    category: 'bridge-in-progress',
    title,
    text,
    meta: {
      accountAddr,
      activeRouteId: route.activeRouteId
    },
    actions: [
      {
        actionName: 'view-bridge',
        label: 'View'
      }
    ],
    dismissAction: {
      label: 'Dismiss',
      actionName: 'close-bridge',
      meta: {
        activeRouteIds: [route.activeRouteId],
        isHideStyle: true
      }
    }
  }
}

/** One banner for each swap or bridge that finishes after the user's transaction */
export const getIntentBanners = (
  activeRoutes: SwapAndBridgeActiveRoute[],
  accountAddr: AccountId
): Banner[] =>
  activeRoutes
    .filter(
      (route) =>
        !!route.route &&
        getIsIntentRoute(route.route) &&
        INTENT_BANNER_STATUSES.includes(route.routeStatus)
    )
    .sort(
      (a, b) =>
        INTENT_BANNER_STATUSES.indexOf(a.routeStatus) -
        INTENT_BANNER_STATUSES.indexOf(b.routeStatus)
    )
    .map((route) => getIntentBanner(route, accountAddr))

export const getSafeMessageRequestBanners = (
  account: Account,
  userRequests: UserRequest[]
): Banner[] => {
  if (!account.safeCreation) return []

  const requests = userRequests.filter((r) => ['message', 'typedMessage', 'siwe'].includes(r.kind))
  if (!requests.length) return []

  return [
    {
      id: 'safe-message-request-banner',
      type: 'info',
      title: `Pending signature request${requests.length > 1 ? 's' : ''}`,
      text: '',
      meta: {
        accountAddr: account.addr
      },
      actions: [
        {
          actionName: 'open-pending-dapp-requests',
          label: 'Open'
        }
      ]
    }
  ]
}

export const getDappUserRequestsBanners = (
  account: Account,
  userRequests: UserRequest[]
): Banner[] => {
  if (!!account.safeCreation) return []

  const requests = userRequests.filter(
    (r) => !['calls', 'benzin', 'swapAndBridge', 'transfer'].includes(r.kind)
  )
  if (!requests.length) return []

  return [
    {
      id: 'dapp-requests-banner',
      type: 'info',
      title: `You have ${requests.length} pending app request${requests.length > 1 ? 's' : ''}`,
      text: '',
      meta: {
        accountAddr: account.addr
      },
      actions: [
        {
          actionName: 'open-pending-dapp-requests',
          label: 'Open'
        }
      ]
    }
  ]
}

const getSafeBanner = ({
  requests,
  network,
  selectedAccount
}: {
  requests: CallsUserRequest[]
  network: Network
  selectedAccount: Account
}): Banner | null => {
  // count the requests for Safe accounts instead of the calls
  const requestCount = requests.length
  const firstReq = requests[0]
  if (requestCount === 0 || !firstReq) return null

  return {
    id: `${selectedAccount.addr}-${network.chainId.toString()}`,
    type: 'info',
    category: 'pending-to-be-signed-acc-op',
    // the network is rendered by the UI on a second row, below the title
    title: requestCount === 1 ? 'Pending transaction' : `${requestCount} Pending transactions`,
    meta: { chainId: network.chainId, accountAddr: selectedAccount.addr },
    actions: [
      {
        actionName: 'open-accountOp',
        meta: { requestId: firstReq.id },
        label: 'Open'
      }
    ],
    dismissAction:
      requestCount === 1
        ? {
            label: 'Reject',
            actionName: 'reject-accountOp',
            meta: {
              err: 'User rejected the transaction request.',
              requestId: firstReq.id,
              shouldOpenNextAction: false
            }
          }
        : undefined
  }
}

export const getAccountOpBanners = ({
  callsUserRequestsByNetwork,
  selectedAccount,
  networks
}: {
  callsUserRequestsByNetwork: {
    [key: string]: CallsUserRequest[]
  }
  selectedAccount: Account
  networks: Network[]
}): Banner[] => {
  if (!callsUserRequestsByNetwork) return []

  const txnBanners: Banner[] = []

  Object.entries(callsUserRequestsByNetwork).forEach(([netId, requests]) => {
    // push all safe request for 1 network in a single banner
    if (!!selectedAccount.safeCreation) {
      const network = networks.find((n) => n.chainId.toString() === netId)
      if (!network) return

      // we're displaying dashboard banners only for requests that
      // aren't in a signing phase
      const notSignedRequests = requests.filter(
        (r) => (r.signAccountOp.accountOp.signed || []).length === 0
      )
      if (!notSignedRequests.length) return

      const safeBanner = getSafeBanner({
        requests: notSignedRequests,
        network,
        selectedAccount
      })
      if (safeBanner) txnBanners.push(safeBanner)
      return
    }

    requests.forEach((request) => {
      const network = networks.filter((n) => n.chainId.toString() === netId)[0]!
      const callCount = request.signAccountOp.accountOp.calls.length

      txnBanners.push({
        id: `${selectedAccount.addr}-${netId}`,
        type: 'info',
        category: 'pending-to-be-signed-acc-op',
        // the network is rendered by the UI on a second row, below the title
        title: callCount === 1 ? 'Pending transaction' : `${callCount} Pending transactions`,
        text: '',
        meta: { chainId: network.chainId, accountAddr: selectedAccount.addr },
        actions: [
          {
            actionName: 'open-accountOp',
            meta: { requestId: request.id },
            label: 'Open'
          }
        ],
        dismissAction: {
          label: 'Reject',
          actionName: 'reject-accountOp',
          meta: {
            err: 'User rejected the transaction request.',
            requestId: request.id,
            shouldOpenNextAction: false
          }
        }
      })
    })
  })

  return txnBanners
}

export const getKeySyncBanner = (addr: string, email: string, keys: string[]) => {
  const banner: Banner = {
    id: `keys-sync:${addr}:${email}`,
    meta: {
      accountAddr: addr
    },
    type: 'info',
    title: 'Sync Key Store keys',
    text: 'This account has no signing keys added therefore it is in a view-only mode. Make a request for keys sync from another device.',
    actions: [
      {
        actionName: 'sync-keys',
        meta: { email, keys },
        label: 'Sync'
      }
    ]
  }
  return banner
}

export const ensExpiryBannerId = 'ens-expiry-banner'

const WNS_APP_URL = 'https://wei.domains/'
const ASI_NAMES_APP_URL = 'https://asinames.xyz/name/'

/** Where the user renews an expiring name, per service. A service without one gets no Renew button. */
const getNameRenewUrl = (serviceId: NameServiceId, name: string): string | null => {
  if (serviceId === 'ens') return `https://app.ens.domains/${name}?referrer=${FEE_COLLECTOR}`
  // The app prefills its search with the name in the hash
  if (serviceId === 'wns') return `${WNS_APP_URL}#${name}`
  if (serviceId === 'asi') return `${ASI_NAMES_APP_URL}?n=${encodeURIComponent(name)}`
  return null
}

const getNameExpiryText = ({
  serviceId,
  hasExpired
}: {
  serviceId: NameServiceId
  hasExpired: boolean
}): string => {
  // A .wei name stops working on its expiry date; its grace period only lets the owner renew it
  if (serviceId === 'wns') {
    return hasExpired
      ? 'It no longer works. Renew it now - once released, the name can be taken over and funds others send to it could reach someone else.'
      : 'Renew it to keep it working. It stops working on its expiry date, and it can then be taken over, so funds others send to the name could reach someone else.'
  }

  return hasExpired
    ? 'It is in the grace period. Renew it now - once released, the name can be taken over and funds others send to it could reach someone else.'
    : 'Renew it to keep ownership. Expired names can be taken over, and funds others send to the name could reach someone else.'
}

/**
 * Banner warning that the selected account's own primary name is expiring soon or is in the grace
 * period. Escalates from a warning to an error once the name has expired. Null outside that window.
 */
export const getNameExpiryBanner = ({
  accountAddr,
  name,
  serviceId,
  serviceLabel,
  expiresAt,
  gracePeriodEndsAt
}: {
  accountAddr: string
  name: string
  serviceId: NameServiceId
  serviceLabel: string
  expiresAt: number
  gracePeriodEndsAt: number
}): Banner | null => {
  const now = Date.now()

  if (now < expiresAt - ENS_EXPIRY_WARN_WINDOW_IN_MS) return null
  if (now > gracePeriodEndsAt) return null

  const hasExpired = now > expiresAt
  const type: BannerType = hasExpired ? 'error' : 'warning'
  const renewUrl = getNameRenewUrl(serviceId, name)

  return {
    id: ensExpiryBannerId,
    type,
    title: hasExpired
      ? `Your ${serviceLabel} name ${name} has expired`
      : `Your ${serviceLabel} name ${name} is expiring soon`,
    text: getNameExpiryText({ serviceId, hasExpired }),
    actions: renewUrl
      ? [
          {
            actionName: 'open-external-url',
            meta: { url: renewUrl, shouldOpenInAppBrowser: true },
            label: 'Renew'
          }
        ]
      : [],
    dismissAction: {
      actionName: 'dismiss-ens-expiry-banner',
      label: 'Dismiss'
    },
    meta: {
      accountAddr
    }
  }
}

export const defiPositionsOnDisabledNetworksBannerId = 'defi-positions-on-disabled-networks-banner'

export const getDefiPositionsOnDisabledNetworksForTheSelectedAccount = ({
  defiPositionsCountOnDisabledNetworks,
  networks,
  accountAddr
}: {
  defiPositionsCountOnDisabledNetworks: PositionCountOnDisabledNetworks[string]
  networks: Network[]
  accountAddr: string
}) => {
  const banners: Banner[] = []

  const disabledNetworks = networks.filter((n) => n.disabled)

  if (!disabledNetworks.length) return []

  const disabledNetworksWithDefiPos = new Set<Network>()

  let totalCount = 0

  Object.entries(defiPositionsCountOnDisabledNetworks).forEach(([chainId, count]) => {
    totalCount += count
    if (count > 0) {
      const network = disabledNetworks.find((n) => n.chainId.toString() === chainId)
      if (network) {
        disabledNetworksWithDefiPos.add(network)
      }
    }
  })

  if (!disabledNetworksWithDefiPos.size) return []

  const disabledNetworksWithDefiPosArray = [...disabledNetworksWithDefiPos]

  const formatNetworkNames = (names: string[]) => {
    if (names.length === 1) return names[0]
    if (names.length === 2) return `${names[0]} and ${names[1]}`
    return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
  }

  const formattedNetworkNames = formatNetworkNames(
    disabledNetworksWithDefiPosArray.map((n) => n.name)
  )

  banners.push({
    id: defiPositionsOnDisabledNetworksBannerId,
    type: 'info',
    title: `DeFi ${totalCount === 1 ? 'position' : 'positions'} available on ${formattedNetworkNames}`,
    text: `Ambire API data providers report ${totalCount} more DeFi ${
      totalCount === 1 ? 'position' : 'positions'
    }. Enable ${
      disabledNetworksWithDefiPosArray.length > 1 ? 'these networks' : 'this network'
    } to include ${totalCount === 1 ? 'it' : 'them'}?`,
    actions: [
      {
        actionName: 'enable-networks',
        meta: { networkChainIds: disabledNetworksWithDefiPosArray.map((n) => n.chainId) },
        label: totalCount === 1 ? `Enable ${formattedNetworkNames}` : 'Enable All'
      }
    ],
    dismissAction: {
      label: 'Dismiss',
      actionName: 'dismiss-defi-positions-banner'
    },
    meta: {
      accountAddr
    }
  })

  return banners
}

/** What the user is asked to sign, as named in the scam check banners */
type ScamCheckSubject = 'transaction' | 'message'

function getScamDetectedText(
  blacklistedItems: HumanizerVisualization[],
  subject: ScamCheckSubject
) {
  const blacklistedItemsCount = blacklistedItems.length
  const hasScamAddress = blacklistedItems.some((i) => i.type === 'address')
  const hasScamToken = blacklistedItems.some((i) => i.type === 'token')

  const isSingle = blacklistedItemsCount === 1

  let label = ''

  if (hasScamAddress && hasScamToken) {
    label = blacklistedItemsCount === 2 ? 'address or token' : 'addresses or tokens'
  } else if (hasScamAddress) {
    label = isSingle ? 'address' : 'addresses'
  } else if (hasScamToken) {
    label = isSingle ? 'token' : 'tokens'
  }

  // A message has no destination, the address can be e.g. the one allowed to spend a token
  if (subject === 'transaction') label = `destination ${label}`

  const prefix = isSingle ? `The ${label}` : `${blacklistedItemsCount} of the ${label}`

  return `${prefix} in this ${subject} ${
    isSingle ? 'was' : 'were'
  } flagged as dangerous. Proceed at your own risk.`
}

type ScamCheckableVisualization = HumanizerVisualization & { address: string }

const isScamCheckable = (
  visualization: HumanizerVisualization
): visualization is ScamCheckableVisualization =>
  (visualization.type === 'token' || visualization.type === 'address') && !!visualization.address

/**
 * The addresses and tokens to look for in the scam list. Leaves out only the account that signs.
 */
export const getScamCheckableVisualizations = (
  visualizations: HumanizerVisualization[],
  signingAccountAddr: AccountId
): ScamCheckableVisualization[] =>
  visualizations
    .filter(isScamCheckable)
    .filter(({ address }) => !isSameAddr(address, signingAccountAddr))

/**
 * The banners for the scam check results set on the visualizations. Empty while the check still
 * runs, and when it finds nothing.
 */
export function getScamCheckBanners(
  visualizations: HumanizerVisualization[],
  subject: ScamCheckSubject
): SignAccountOpBanner[] {
  // Keep only token/address types AND ensure uniqueness by address
  const addressVisualizations = Array.from(
    new Map(
      visualizations.filter(isScamCheckable).map((v) => [v.address.toLowerCase(), v]) // key: address → value: visualization
    ).values()
  )

  const blacklistedItems = addressVisualizations.filter((v) => v.verification === 'BLACKLISTED')

  if (blacklistedItems.length) {
    return [
      {
        id: ADDRESS_CHECK_BANNER_IDS.BLACKLISTED,
        type: 'error',
        title: `Potentially harmful ${subject}`,
        text: getScamDetectedText(blacklistedItems, subject)
      }
    ]
  }

  if (addressVisualizations.some((v) => v.verification === 'FAILED_TO_GET')) {
    return [
      {
        id: ADDRESS_CHECK_BANNER_IDS.FAILED_TO_GET,
        type: 'warning',
        title: 'Safety check unavailable',
        text: `We couldn't check the addresses or tokens in this ${subject} for malicious activity. Proceed with caution.`
      }
    ]
  }

  return []
}
