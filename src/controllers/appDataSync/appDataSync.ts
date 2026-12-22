import { getBytes } from 'ethers'

import EmittableError from '@/classes/EmittableError'
import { FEATURE_FLAG_NAMES, FeatureFlags, maxPrivacyFeatureFlags } from '@/consts/featureFlags'
import EventEmitter from '@/controllers/eventEmitter/eventEmitter'
import { Account, IAccountsController } from '@/interfaces/account'
import { IAccountPickerController } from '@/interfaces/accountPicker'
import { IAddressBookController } from '@/interfaces/addressBook'
import { IAppDataSyncController } from '@/interfaces/appDataSync'
import { IDomainsController } from '@/interfaces/domains'
import { IEventEmitterRegistryController, Statuses } from '@/interfaces/eventEmitter'
import { IFeatureFlagsController } from '@/interfaces/featureFlags'
import { IKeystoreController } from '@/interfaces/keystore'
import { INetworksController } from '@/interfaces/network'
import { ISwapAndBridgeController } from '@/interfaces/swapAndBridge'
import { IUiController } from '@/interfaces/ui'
import {
  AppDataSyncNewerVersionError,
  AppDataSyncExportOptions,
  AppDataSyncPayload,
  getAppDataSyncKeyAddrs,
  getAppDataSyncPayloadVersion,
  parseAppDataSyncPayload,
  serializeAppDataSyncPayload
} from '@/libs/appDataSync/appDataSync'

export const STATUS_WRAPPED_METHODS = {
  exportData: 'INITIAL',
  importData: 'INITIAL'
} as const

/**
 * Syncs the wallet's data (accounts and their keys, settings, networks and the Address
 * Book) between the Ambire extension and the mobile app through animated QR codes.
 * It only puts the payload together and spreads it back over the other controllers,
 * which merge their part of it themselves.
 */
export class AppDataSyncController extends EventEmitter implements IAppDataSyncController {
  #keystore: IKeystoreController

  #accounts: IAccountsController

  #accountPicker: IAccountPickerController

  #networks: INetworksController

  #addressBook: IAddressBookController

  #featureFlags: IFeatureFlagsController

  #swapAndBridge: ISwapAndBridgeController

  #domains: IDomainsController

  #ui: IUiController

  statuses: Statuses<keyof typeof STATUS_WRAPPED_METHODS> = STATUS_WRAPPED_METHODS

  constructor({
    eventEmitterRegistry,
    keystore,
    accounts,
    accountPicker,
    networks,
    addressBook,
    featureFlags,
    swapAndBridge,
    domains,
    ui
  }: {
    eventEmitterRegistry?: IEventEmitterRegistryController
    keystore: IKeystoreController
    accounts: IAccountsController
    accountPicker: IAccountPickerController
    networks: INetworksController
    addressBook: IAddressBookController
    featureFlags: IFeatureFlagsController
    swapAndBridge: ISwapAndBridgeController
    domains: IDomainsController
    ui: IUiController
  }) {
    super(eventEmitterRegistry)

    this.#keystore = keystore
    this.#accounts = accounts
    this.#accountPicker = accountPicker
    this.#networks = networks
    this.#addressBook = addressBook
    this.#featureFlags = featureFlags
    this.#swapAndBridge = swapAndBridge
    this.#domains = domains
    this.#ui = ui
  }

  /**
   * Runs a sync step and replies to the UI request that triggered it, so the
   * UI can await the result instead of watching a transient status.
   */
  async #withSyncResponse(
    callName: keyof typeof STATUS_WRAPPED_METHODS,
    requestId: string | undefined,
    fn: () => Promise<any>
  ) {
    await this.withStatus(callName, async () => {
      try {
        const res = await fn()

        if (requestId) this.#ui.message.sendUiMessage({ requestId, ok: true, res })
      } catch (error: any) {
        // Rethrown, so that `withStatus` emits (and reports) the error as usual
        if (requestId)
          this.#ui.message.sendUiMessage({
            requestId,
            ok: false,
            error: error?.message || `${callName} failed`
          })

        throw error
      }
    })
  }

  /**
   * Prepares the selected accounts and the keys controlling them for the other Ambire
   * product and returns the payload, which the UI displays as animated QR codes.
   * Everything sensitive leaves this device encrypted, see `keystore.exportForSync`.
   *
   * `includeSeeds` lets the user leave the recovery phrases of the selected accounts
   * behind, in which case only the accounts and their keys are sent over. The settings,
   * the networks and the Address Book travel only if the user chose them, and they can
   * also be synced without any accounts.
   */
  async exportData(
    addrs: Account['addr'][],
    { includeSeeds, appSettings, includeNetworks, includeContacts }: AppDataSyncExportOptions,
    requestId?: string
  ) {
    await this.#withSyncResponse('exportData', requestId, async () => {
      const accounts = this.#accounts.accounts.filter((account) => addrs.includes(account.addr))

      if (!accounts.length && !appSettings && !includeNetworks && !includeContacts)
        throw new EmittableError({
          level: 'expected',
          message: 'Select what you want to sync.',
          error: new Error('appDataSync: nothing to sync')
        })

      const { secret, keys, seeds } = await this.#keystore.exportForSync(
        getAppDataSyncKeyAddrs(accounts),
        includeSeeds
      )

      return serializeAppDataSyncPayload({
        v: getAppDataSyncPayloadVersion(seeds),
        secret,
        accounts,
        keys,
        seeds,
        ...(appSettings && {
          settings: {
            featureFlags: Object.fromEntries(
              FEATURE_FLAG_NAMES.map((flag) => [flag, this.#featureFlags.isFeatureEnabled(flag)])
            ),
            // The older versions read the new features here, as they had them and max privacy
            // as one setting, so the max privacy goes apart
            maxPrivacy: this.#featureFlags.newFeaturesOff,
            isMaxPrivacyOn: this.#featureFlags.maxPrivacy,
            disabledSwapProviderIds: this.#swapAndBridge.getDisabledSwapProviderIds(),
            disabledNameServiceIds: [...this.#domains.disabledNameServiceIds],
            app: appSettings
          }
        }),
        ...(includeNetworks && { networks: this.#networks.allNetworks }),
        // The wallet's own accounts are contacts too, but each device derives them itself
        ...(includeContacts && {
          contacts: this.#addressBook.contacts.filter((contact) => !contact.isWalletAccount)
        })
      })
    })
  }

  /**
   * Takes over the accounts and keys scanned from the other Ambire product's QR codes,
   * along with the settings, networks and contacts if the user chose to sync them. Those
   * are merged: what comes from the other product overrides what is here, the rest stays.
   * `payload` is the hex encoded data assembled from the scanned codes and `password`
   * is the device password of the product that exported them, required whatever was
   * synced, so that nothing is taken over without the user confirming it.
   *
   * The accounts, their keys and the contacts are only prepared: like in every other
   * account adding flow, they are added on the personalize step (see `prepareAccounts`).
   * The settings and networks are merged right away.
   */
  async importData(
    { payload, password }: { payload: string; password: string },
    requestId?: string
  ) {
    await this.#withSyncResponse('importData', requestId, async () => {
      let parsedPayload: AppDataSyncPayload
      try {
        parsedPayload = parseAppDataSyncPayload(getBytes(payload))
      } catch (error: any) {
        throw new EmittableError({
          level: 'expected',
          message:
            error instanceof AppDataSyncNewerVersionError
              ? 'The QR codes come from a newer version of Ambire. Please update this app and scan them again.'
              : 'The scanned QR codes do not contain Ambire accounts, or not all of them were scanned. Please try again.',
          error: error instanceof Error ? error : new Error('appDataSync: invalid sync payload')
        })
      }

      // The accounts are prepared only if the keys could be decrypted, so that the user
      // doesn't end up with accounts they cannot sign with
      const { keys, seeds } = await this.#keystore.decryptSyncPayload(parsedPayload, password)

      const { accounts, networks, contacts, settings } = parsedPayload
      // Before the accounts, so their first update already runs on the synced networks
      if (networks) await this.#networks.mergeNetworks(networks)

      // After the accounts, so the ones that are contacts here already are skipped
      const mergeContacts = async () => {
        if (contacts) await this.#addressBook.mergeContacts(contacts)
      }
      // Runs once the accounts are added, so a failure here must not read as if adding them failed
      const mergeContactsAfterAccounts = async () => {
        try {
          await mergeContacts()
        } catch (error) {
          this.emitError({
            level: 'major',
            message:
              'Your accounts were added, but the contacts from your other device could not be saved. Please sync again to add them.',
            error:
              error instanceof Error
                ? error
                : new Error('appDataSync: failed to merge the contacts')
          })
        }
      }
      if (accounts.length) {
        // What comes from the other product overrides what is here, the names included
        await this.#accountPicker.prepareAccounts({
          accounts,
          keys,
          seeds,
          onAdded: mergeContactsAfterAccounts,
          shouldOverridePreferences: true
        })
      } else {
        await mergeContacts()
      }

      // The app settings (like the theme) are kept by the app, so it applies them itself
      if (settings) {
        // `maxPrivacy` is the new features, under the name the older versions read
        const newFeaturesOff = settings.maxPrivacy
        // With the new features off, a flag the other device's version doesn't know (so it isn't
        // in the payload) starts off here, like a flag that isn't saved yet
        const baseFlags: Partial<FeatureFlags> =
          newFeaturesOff === true ? { ...maxPrivacyFeatureFlags } : {}
        const featureFlags = FEATURE_FLAG_NAMES.reduce<Partial<FeatureFlags>>(
          (flags, flag) =>
            typeof settings.featureFlags[flag] === 'boolean'
              ? { ...flags, [flag]: settings.featureFlags[flag] }
              : flags,
          baseFlags
        )
        await this.#featureFlags.setFeatureFlags(featureFlags)
        // After the flags, so the ones synced are the ones kept. A payload of an older version
        // has none, and leaves it as it is
        if (typeof settings.maxPrivacy === 'boolean')
          await this.#featureFlags.setSyncedPrivacy({
            // A version that had max privacy and the new features as one setting has no
            // `isMaxPrivacyOn`, as the one setting was both
            maxPrivacy: settings.isMaxPrivacyOn ?? settings.maxPrivacy,
            newFeaturesOff: settings.maxPrivacy
          })
        await this.#swapAndBridge.setDisabledSwapProviderIds(settings.disabledSwapProviderIds)
        // A payload of an older version has none, and leaves it as it is
        if (settings.disabledNameServiceIds)
          await this.#domains.setDisabledNameServiceIds(settings.disabledNameServiceIds)
      }
    })
  }
}
