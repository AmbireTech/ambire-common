import { SubmittedAccountOp } from '@/libs/accountOp/submittedAccountOp'

import { ControllerInterface } from './controller'
import { UserRequest } from './userRequest'

export type IBannerController = ControllerInterface<
  InstanceType<typeof import('../controllers/banner/banner').BannerController>
>

export type BannerType = 'error' | 'warning' | 'info' | 'success'
export type BannerCategory =
  | 'pending-to-be-signed-acc-op'
  | 'pending-to-be-confirmed-acc-ops'
  | 'successful-acc-op'
  | 'failed-acc-ops'
  | 'bridge-in-progress'
  | 'bridge-waiting-approval-to-resolve'
  | 'bridge-ready'
  | 'bridge-completed'
  | 'bridge-failed'
  | 'temp-seed-not-confirmed'
  | 'old-account'

interface BannerRequirements {
  minBalanceTotal?: number
  maxBalanceTotal?: number
  minTxnsTotal?: number
  maxTxnsTotal?: number
  minAppVersion?: string
  whitelistedAddresses?: string[]
  shouldHaveKeys?: boolean
}

export interface Banner {
  id: number | string
  type: BannerType | MarketingBannerTypes
  category?: BannerCategory
  title: string
  text?: string
  emoji?: string
  // Force a single action on purpose
  actions: [Action] | []
  dismissAction?: Action
  /** Set by `BannerController.setHidden` for marketing banners hidden from the relayer. A hidden banner is never shown. */
  isHidden?: boolean
  meta?: {
    accountAddr?: string
    startTime?: number
    endTime?: number
    requirements?: BannerRequirements
    accountOpsDataForNextUpdate?: Pick<
      SubmittedAccountOp,
      'accountAddr' | 'chainId' | 'timestamp' | 'id'
    >[]
    [key: string]: any
  }
}

export type MarketingBannerTypes = 'updates' | 'rewards' | 'new' | 'vote' | 'tips' | 'alert'

export type Action = (
  | {
      actionName: 'open-pending-dapp-requests'
    }
  | {
      actionName: 'open-accountOp'
      meta: { requestId: UserRequest['id'] }
    }
  | {
      actionName: 'reject-accountOp'
      meta: {
        err: string
        requestId: UserRequest['id']
        shouldOpenNextAction: boolean
      }
    }
  | {
      actionName: 'sync-keys'
      meta: { email: string; keys: string[] }
    }
  | {
      actionName: 'open-external-url'
      meta: {
        url: string
        /** Set for dapp pages that need the wallet connected, so mobile opens them in the in-app browser */
        shouldOpenInAppBrowser?: boolean
      }
    }
  | {
      actionName: 'backup-keystore-secret'
    }
  | {
      actionName: 'reject-bridge'
      meta: { activeRouteIds: string[] }
    }
  | {
      actionName: 'proceed-bridge'
      meta: { activeRouteId: string }
    }
  | {
      actionName: 'close-bridge'
      meta: { activeRouteIds: string[]; isHideStyle: boolean }
    }
  | {
      actionName: 'open-swap-and-bridge-tab'
    }
  | {
      actionName: 'hide-activity-banner'
      meta: { timestamp: number; addr: string; chainId: bigint; isHideStyle: boolean }
    }
  | {
      actionName: 'update-extension-version'
    }
  | {
      // Mobile-only: apply a downloaded over the air update (bundle) by restarting the app
      actionName: 'apply-ota-update'
    }
  | {
      actionName: 'reload-selected-account'
    }
  | {
      actionName: 'dismiss-7702-banner'
      meta: { accountAddr: string }
    }
  | {
      actionName: 'view-bridge'
    }
  | {
      actionName: 'enable-networks'
      meta: { networkChainIds: bigint[] }
    }
  | {
      actionName: 'enable-networks'
      meta: { networkChainIds: bigint[] }
    }
  | {
      actionName: 'dismiss-defi-positions-banner'
    }
  | {
      actionName: 'dismiss-ens-expiry-banner'
    }
  | {
      actionName: 'open-limit-orders-history'
    }
  | {
      actionName: 'dismiss-limit-orders-filled-banner'
    }
  | { actionName: 'open-link'; meta: { url: string } }
  | { actionName: 'survey'; meta: { surveyId: string } }
) & {
  label?: string
}
