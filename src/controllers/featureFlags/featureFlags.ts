import {
  areFeatureFlagsEqual,
  defaultFeatureFlags,
  FEATURE_FLAG_NAMES,
  FeatureFlags,
  maxPrivacyFeatureFlags
} from '../../consts/featureFlags'
import { IEventEmitterRegistryController } from '../../interfaces/eventEmitter'
import { IFeatureFlagsController } from '../../interfaces/featureFlags'
import { IStorageController } from '../../interfaces/storage'
import EventEmitter from '../eventEmitter/eventEmitter'

/**
 * Keeps only the known feature flags with a boolean value. Saved flags can still hold names that
 * were removed or that are no longer flags, which must not come back into the flags.
 */
const pickKnownFlags = (flags: Partial<Record<string, unknown>>): Partial<FeatureFlags> =>
  FEATURE_FLAG_NAMES.reduce<Partial<FeatureFlags>>(
    (knownFlags, flag) =>
      typeof flags[flag] === 'boolean' ? { ...knownFlags, [flag]: flags[flag] } : knownFlags,
    {}
  )

/**
 * Responsible for managing (enable/disable) feature flags within the app. The
 * long-term vision for this is to support dynamic management, currently it
 * enables or disables features only at runtime. Can be useful for feature
 * toggling, A/B testing, and gradual feature roll-outs.
 */
export class FeatureFlagsController extends EventEmitter implements IFeatureFlagsController {
  #flags: FeatureFlags

  #storage: IStorageController

  /**
   * Whether max privacy is on: turned on as a whole with `setMaxPrivacy`, which turns every
   * feature off and the new ones too (`newFeaturesOff`). It stays on when a feature is turned back
   * on, as an exception, which is what turning one on from anywhere in the app does. Only the user
   * turns it off: by turning the default privacy back on, by changing their privacy one option at
   * a time (`leaveMaxPrivacy`), or by turning the new features back on.
   *
   * What only max privacy keeps off, and no flag covers, must check this and stay off while it
   * is on (e.g. checking the accounts on the networks when importing them).
   */
  maxPrivacy: boolean = false

  /**
   * Whether the features added in later versions that send requests to another service start
   * off for this user. The flags do that on their own: the ones not saved yet start off. Any
   * other such feature must check this and stay off.
   *
   * Always on under max privacy. Stays on when the user leaves max privacy one option at a time,
   * as only the user turns it off: by turning the default privacy back on, or with
   * `setNewFeaturesOff`.
   */
  newFeaturesOff: boolean = false

  // Holds the initial load promise, so that one can wait until it completes
  initialLoadPromise?: Promise<void>

  /**
   * Whether the saved flags have been read. The UI gates its own readiness on this flag, because
   * a state sent before the load carries the default flags, and a screen that paints with them
   * decides what to show and request from the wrong values.
   */
  isReady: boolean = false

  // Takes no starting flags: the flags are the choices of the user, so they come only from the
  // defaults and the saved flags
  constructor(storage: IStorageController, eventEmitterRegistry?: IEventEmitterRegistryController) {
    super(eventEmitterRegistry)

    this.#flags = { ...defaultFeatureFlags }
    this.#storage = storage

    this.initialLoadPromise = this.#load().finally(() => {
      this.initialLoadPromise = undefined
    })
  }

  async #load(): Promise<void> {
    // A failed read is not caught on purpose: the controller stays not ready, so the UI shows its
    // loading-failed screen instead of running with the default flags, which are not the
    // privacy choices of the user. Missing saved flags are not a failure: the read returns the
    // fallback and the defaults apply.
    // Reads can run in parallel, only the writes must not
    const [features, savedMaxPrivacy, savedNewFeaturesOff] = await Promise.all([
      this.#storage.get('flags', {}),
      this.#storage.get('maxPrivacy', false),
      this.#storage.get('newFeaturesOff', null)
    ])
    this.maxPrivacy = savedMaxPrivacy === true
    // Saved on its own since it can be on without max privacy. Before that, `maxPrivacy` was both,
    // so a user who never saved it has the new features off when they have max privacy on
    this.newFeaturesOff = this.maxPrivacy || savedNewFeaturesOff === true
    // With the new features off, the flags added in a later version start off too
    const baseFlags = this.newFeaturesOff ? maxPrivacyFeatureFlags : this.#flags
    this.#flags = { ...baseFlags, ...pickKnownFlags(features || {}) }
    this.isReady = true
    this.emitUpdate()
  }

  /** Syntactic sugar for checking if a feature flag is enabled */
  isFeatureEnabled(flag: keyof FeatureFlags) {
    return this.#flags[flag]
  }

  async setFeatureFlag(flag: keyof FeatureFlags, value: boolean): Promise<void> {
    if (!FEATURE_FLAG_NAMES.includes(flag)) return

    await this.setFeatureFlags({ [flag]: value })
  }

  /** Sets the flags the user changed. Max privacy stays as it is */
  async setFeatureFlags(flags: Partial<FeatureFlags>): Promise<void> {
    // Otherwise the load, once done, would overwrite the change in memory
    await this.initialLoadPromise
    const nextFlags = { ...this.#flags, ...pickKnownFlags(flags) }
    if (areFeatureFlagsEqual(nextFlags, this.#flags)) return

    await this.#savePrivacy(nextFlags, {
      maxPrivacy: this.maxPrivacy,
      newFeaturesOff: this.newFeaturesOff
    })
  }

  /**
   * Turns max privacy on, with every flag off, or off, with the default flags. The networks and
   * the swap providers are `MainController.setMaxPrivacy`'s to change.
   */
  async setMaxPrivacy(isEnabled: boolean): Promise<void> {
    await this.initialLoadPromise
    const flags = isEnabled ? maxPrivacyFeatureFlags : defaultFeatureFlags
    await this.#savePrivacy({ ...flags }, { maxPrivacy: isEnabled, newFeaturesOff: isEnabled })
  }

  /**
   * Sets only whether the features added in later versions start off (`newFeaturesOff`). The
   * features there are now stay as they are. Turning the new features on leaves max privacy, which
   * keeps them off.
   */
  async setNewFeaturesOff(isOff: boolean): Promise<void> {
    await this.initialLoadPromise
    if (isOff === this.newFeaturesOff) return

    await this.#savePrivacy(this.#flags, {
      maxPrivacy: isOff && this.maxPrivacy,
      newFeaturesOff: isOff
    })
  }

  /**
   * Turns max privacy off and keeps everything else as it is: the features that are on, and the
   * new ones off. For when the user changes their privacy one option at a time instead.
   */
  async leaveMaxPrivacy(): Promise<void> {
    await this.initialLoadPromise
    if (!this.maxPrivacy) return

    await this.#savePrivacy(this.#flags, { maxPrivacy: false, newFeaturesOff: this.newFeaturesOff })
  }

  /**
   * Takes over the privacy synced from the other product, after its flags. The features that
   * are on stay as they are, and max privacy keeps the new features off.
   */
  async setSyncedPrivacy({
    maxPrivacy,
    newFeaturesOff
  }: {
    maxPrivacy: boolean
    newFeaturesOff: boolean
  }): Promise<void> {
    await this.initialLoadPromise
    await this.#savePrivacy(this.#flags, {
      maxPrivacy,
      newFeaturesOff: maxPrivacy || newFeaturesOff
    })
  }

  async #savePrivacy(
    flags: FeatureFlags,
    { maxPrivacy, newFeaturesOff }: { maxPrivacy: boolean; newFeaturesOff: boolean }
  ): Promise<void> {
    const hasMaxPrivacyChanged = maxPrivacy !== this.maxPrivacy
    const haveNewFeaturesOffChanged = newFeaturesOff !== this.newFeaturesOff
    const haveFlagsChanged = !areFeatureFlagsEqual(flags, this.#flags)
    if (!hasMaxPrivacyChanged && !haveNewFeaturesOffChanged && !haveFlagsChanged) return

    this.#flags = flags
    this.maxPrivacy = maxPrivacy
    this.newFeaturesOff = newFeaturesOff
    this.emitUpdate()

    // Not in parallel: the storage must not be written to concurrently.
    // The flags are saved with every change of the new features too, as it decides what the flags
    // that aren't saved start as, so the ones there are now must be saved to keep their values.
    // They go first: if the app stops between the writes, the saved flags keep their values
    // whatever the rest is, while the new features off saved alone would turn off the flags not
    // saved yet
    // The new features off are saved with every change of max privacy too: a user who turned max
    // privacy on before they were saved apart has them only in max privacy, so turning it off
    // alone would turn them back on after a restart
    await this.#storage.set('flags', this.#flags)
    if (haveNewFeaturesOffChanged || hasMaxPrivacyChanged)
      await this.#storage.set('newFeaturesOff', this.newFeaturesOff)
    if (hasMaxPrivacyChanged) await this.#storage.set('maxPrivacy', this.maxPrivacy)
  }

  get flags() {
    return this.#flags
  }

  toJSON() {
    return {
      ...this,
      ...super.toJSON(),
      flags: this.#flags
    }
  }
}
