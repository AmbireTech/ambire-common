import type { ConnectionSource } from '../interfaces/dapp'
import { Messenger } from '../interfaces/messenger'
import { getDappIdFromUrl } from '../libs/dapps/helpers'

/**
 * What WalletConnect's Verify API says about the website a WalletConnect app claims to be:
 * - `VALID`: the request came from a page on that website
 * - `UNKNOWN`: it could not be checked (e.g. the website isn't registered with WalletConnect, or
 *   the app isn't a website)
 * - `INVALID`: the request came from a page on another website
 * - `SCAM`: the website the request came from is a known scam
 */
export type WcOriginVerification = 'VALID' | 'UNKNOWN' | 'INVALID' | 'SCAM'

export interface SessionInitProps {
  url?: string
  tabId?: number
  windowId?: number
  wcTopic?: string
  /**
   * Whether the WalletConnect session was paired by an app opened in the mobile in-app browser.
   * Only meaningful together with `wcTopic`.
   */
  isWcFromInAppBrowser?: boolean
  /**
   * What WalletConnect could confirm about the website the app claims to be, read from the
   * request being handled. Only meaningful together with `wcTopic`.
   */
  wcOriginVerification?: WcOriginVerification
  /**
   * The browser frame the dApp runs in: 0 is the tab's top frame, anything else is an iframe.
   * Only platforms that can report it from a trusted source pass it (the extension reads it
   * from `chrome.runtime.MessageSender`); it stays undefined on mobile WebViews (main-frame
   * only injection) and for WalletConnect, which has no frame at all.
   */
  frameId?: number
  /**
   * The URL of the tab's top-level document, which differs from `url` when the dApp is embedded
   * in an iframe. Reported by the browser alongside `frameId`, so the page cannot spoof it.
   */
  topFrameUrl?: string
}
export interface SessionProp {
  icon?: string
  /**
   * The icon the site declares, before it was checked whether the wallet can load it. Used by the
   * security checks only - never shown, as loading it could reach a host other than the site.
   */
  declaredIcon?: string
  name?: string
  isWeb3App?: boolean
}

export function getSessionId({
  tabId,
  windowId,
  dappId
}: {
  windowId: SessionInitProps['windowId']
  tabId: SessionInitProps['tabId']
  dappId: string
}) {
  if (windowId) {
    return `${windowId}-${tabId}-${dappId}`
  }

  return `${tabId}-${dappId}`
}

// `about:blank`, `about:srcdoc` and other opaque documents parse fine but have the string
// origin "null", which is not a domain we can check anything against.
function getOriginFromUrl(url?: string): string | undefined {
  if (!url) return undefined

  try {
    const { origin } = new URL(url)
    return origin === 'null' ? undefined : origin
  } catch {
    return undefined
  }
}

/**
 * What could not be confirmed about the website the app of a WalletConnect session claims to be,
 * or null when it was confirmed or the session isn't a WalletConnect one.
 */
export const getUnverifiedWcOrigin = (
  session: Pick<SessionInitProps, 'wcTopic' | 'wcOriginVerification'>
): Exclude<WcOriginVerification, 'VALID'> | null => {
  if (!session.wcTopic) return null

  const { wcOriginVerification } = session
  if (wcOriginVerification === 'VALID') return null

  return wcOriginVerification ?? 'UNKNOWN'
}

/**
 * Whether the session is a WalletConnect one whose app could not be confirmed to be the website it
 * claims to be. Its URL comes from the app itself, so such a session must get none of the trust of
 * that website: no connection, auto-login, signing confirmation or catalog trust carried over
 * from it. A session that was never checked counts as unconfirmed.
 */
export const isWcOriginUnverified = (
  session: Pick<SessionInitProps, 'wcTopic' | 'wcOriginVerification'>
): boolean => getUnverifiedWcOrigin(session) !== null

/**
 * The channel a session's requests come through: WalletConnect sessions carry a `wcTopic`,
 * injected ones don't. Requests must be checked against their own channel's permission.
 */
export const getSessionConnectionSource = (
  session: Pick<SessionInitProps, 'wcTopic' | 'isWcFromInAppBrowser'>
): ConnectionSource => {
  if (!session.wcTopic) return 'injected'

  return session.isWcFromInAppBrowser ? 'wc-in-app' : 'wc'
}

// Each instance of a Session represents an active connection between a dApp and the wallet.
// For more details on how to use it, refer to the DappsController.
export class Session {
  /**
  @state {string} id = the domain of the dapp
   */
  id: string

  /**
  @state {string} origin = the url of the dapp
   */
  origin: string

  tabId: number

  windowId?: number

  frameId?: number

  /**
  @state {string} topFrameOrigin = the origin of the tab's top-level document. Equal to `origin`
  when the dApp is the top frame itself, and different when it is embedded in an iframe.
   */
  topFrameOrigin?: string

  name: string = ''

  /** The icon the wallet can show for the site - empty when loading it would reach another host */
  icon: string = ''

  // Private, so it stays out of the state sent to the UI and can't end up shown by mistake
  #declaredIcon: string = ''

  /** See `SessionProp.declaredIcon` */
  get declaredIcon() {
    return this.#declaredIcon
  }

  messenger?: Messenger

  wcTopic?: string

  isWcFromInAppBrowser: boolean = false

  /** See `SessionInitProps.wcOriginVerification` */
  wcOriginVerification?: WcOriginVerification

  lastHandledRequestIds: { [providerId: string]: number }

  isWeb3App: boolean = false

  isAmbireNext: boolean = false

  sendMessage(event: any, data: any) {
    if (!this.messenger) {
      if (this.wcTopic && this.wcTopic.startsWith('temp_wallet_connect_session')) return

      console.error(
        `[Session] Cannot send message for session with id: ${this.sessionId} - messenger not initialized.`
      )
      return
    }

    // SECURITY: include the session origin so platform messengers (e.g. mobile)
    // can verify the WebView is still on the intended origin before delivering
    // the broadcast. This prevents accountsChanged/chainChanged leakage to a
    // page the user has navigated to during an async operation.
    this.messenger.send(
      this.isAmbireNext ? 'broadcast-next' : 'broadcast',
      { event, data, origin: this.origin },
      { tabId: this.tabId }
    )
  }

  constructor({
    tabId,
    windowId,
    url,
    wcTopic,
    isWcFromInAppBrowser,
    wcOriginVerification,
    frameId,
    topFrameUrl
  }: SessionInitProps = {}) {
    if (url) {
      // SECURITY: `origin` must stay exactly what the browser/WebView reports, trailing dot and
      // all - it is later compared byte-for-byte against the page's own read-only `location.origin`
      // before a response or broadcast is delivered to it (see the mobile WebView's origin gate).
      // A live, unmodified page cannot be "canonicalized" - only our copy of its origin could be -
      // so normalizing it here would make that comparison fail for a legitimate page and silently
      // drop data meant for it. `id` (below) is the canonicalized identity that every phishing and
      // permission check resolves against; do not canonicalize `origin` to "fix" that too.
      this.origin = new URL(url).origin
    } else {
      this.origin = 'internal'
    }
    this.id = getDappIdFromUrl(this.origin)
    this.tabId = tabId || Date.now()
    this.windowId = windowId
    this.wcTopic = wcTopic
    this.isWcFromInAppBrowser = !!wcTopic && !!isWcFromInAppBrowser
    this.updateWcOriginVerification(wcOriginVerification)
    this.updateFrameContext({ frameId, topFrameUrl })

    // Track requestIds per providerId, since we inject an EthereumProvider into all frames for the same session
    this.lastHandledRequestIds = new Proxy(
      {},
      {
        get: (target: { [providerId: string]: number }, prop: string) => {
          // When accessing an unknown providerId, initialize it with the default requestId = -1
          if (!(prop in target)) {
            target[prop] = -1
          }
          return target[prop]
        }
      }
    )
  }

  /**
   * Refreshes where the dApp sits in the tab's frame tree. Called on every incoming request, so
   * the context is always the browser's current answer instead of a remembered one - a session
   * object outlives navigations, and a stale top frame would produce a wrong verdict.
   *
   * A platform that cannot report frame context omits `frameId` entirely and leaves the previous
   * values untouched (e.g. a WalletConnect request must not wipe the context of an injected
   * session). When `frameId` is present, `topFrameUrl` is trusted as-is, including when absent.
   */
  updateFrameContext({ frameId, topFrameUrl }: Pick<SessionInitProps, 'frameId' | 'topFrameUrl'>) {
    if (frameId === undefined) return

    this.frameId = frameId
    this.topFrameOrigin = getOriginFromUrl(topFrameUrl)
  }

  /**
   * Refreshes what WalletConnect confirmed about the app, as each request is checked on its own.
   * Left untouched when the caller did not check (e.g. when a session is set up or restored).
   */
  updateWcOriginVerification(wcOriginVerification: SessionInitProps['wcOriginVerification']) {
    if (wcOriginVerification === undefined) return

    this.wcOriginVerification = wcOriginVerification
  }

  setMessenger(messenger: Messenger, isAmbireNext: boolean) {
    this.messenger = messenger
    this.isAmbireNext = isAmbireNext
  }

  setProp({ icon, declaredIcon, name }: SessionProp) {
    if (icon) this.icon = icon
    if (declaredIcon) this.#declaredIcon = declaredIcon
    if (name) this.name = name
  }

  get sessionId() {
    return getSessionId({ tabId: this.tabId, windowId: this.windowId, dappId: this.id })
  }

  toJSON() {
    return {
      ...this,
      sessionId: this.sessionId
    }
  }
}
