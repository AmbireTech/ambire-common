import { Account, AccountOnchainState, IAccountsController } from '../../interfaces/account'
import { IActivityController } from '../../interfaces/activity'
import { RPCProvider } from '../../interfaces/provider'
import { SigningStatus } from '../../interfaces/signAccountOp'
import { AccountOp } from '../../libs/accountOp/accountOp'
import { SubmittedAccountOp } from '../../libs/accountOp/submittedAccountOp'
import {
  getSafeOwnerApprovalAccountOp,
  getSafeOwnerApprovalFailureMessage,
  SafeOwnerApprovalWait,
  waitForSafeOwnerApproval
} from '../../libs/safe/ownerApproval'
import EventEmitter from '../eventEmitter/eventEmitter'
import { SafeOwnerApprovalUiMethod } from './types'

import type { SignAccountOpController } from './signAccountOp'
/** What the Safe's controller needs to create the approval transaction of an owner */
export type CreateSafeOwnerApprovalParams = {
  owner: Account
  accountOp: AccountOp
  /** Runs after the Safe's controller handled the send */
  onBroadcast: (submittedAccountOp: SubmittedAccountOp) => void
}

/**
 * Safes only: the transactions of the smart account owners (Ambire v1, v2 or another Safe) that
 * approve the Safe transaction onchain with `approveHash`, as smart accounts can't sign it.
 * A sub-controller of the Safe's SignAccountOpController, which passes its updates and errors on.
 * Holds the approval being prepared, the ones sent but not confirmed yet, and their checks
 */
export class SafeOwnerApprovalsController extends EventEmitter {
  #accounts: IAccountsController

  #activity: IActivityController

  #provider: RPCProvider

  /** The Safe whose transaction the owners approve */
  #safeAddr: string

  #getAccountOp: () => Readonly<AccountOp>

  /** The owners that are smart accounts imported in the wallet, see getSafeSmartAccountOwners */
  #getSafeSmartAccountOwners: () => string[]

  /** The hash of the Safe transaction as it is now */
  #getSafeTxnHash: (safeState: AccountOnchainState) => string

  /**
   * Adds the onchain approval of an owner as its Safe signature, if the approval is onchain and
   * still for this Safe transaction. Resolves whether the owner has signed now
   */
  #recordApproval: (ownerAddr: string, safeTxnHash: string) => Promise<boolean>

  /** Resolves once what a new approval reads when it's created (its fee preferences) is loaded */
  #waitUntilApprovalCanBeCreated: () => Promise<void>

  /** Creates the transaction of an owner that approves the Safe transaction */
  #createApproval: (params: CreateSafeOwnerApprovalParams) => SignAccountOpController

  /**
   * The transaction of the picked owner that approves the Safe transaction. Created when the user
   * picks the owner and kept while it's for the same owner and Safe transaction and isn't signed
   * yet, see init
   */
  approval: SignAccountOpController | null = null

  /** The smart account owners whose approval was sent but isn't confirmed yet */
  pendingOwners: string[] = []

  /**
   * The id of the last init request that finished, so the UI knows the approval is the result
   * of its request and not of an older one
   */
  requestId: string | null = null

  /** The Safe transaction hash that the approval approves */
  #approvalHash: string | null = null

  /** Discards the results of an older init once a newer one starts */
  #initId = 0

  /** The checks for sent approvals, stopped on destroy */
  #waits = new Set<SafeOwnerApprovalWait>()

  #isDestroyed = false

  constructor({
    accounts,
    activity,
    provider,
    safeAddr,
    getAccountOp,
    getSafeSmartAccountOwners,
    getSafeTxnHash,
    recordApproval,
    waitUntilApprovalCanBeCreated,
    createApproval
  }: {
    accounts: IAccountsController
    activity: IActivityController
    provider: RPCProvider
    safeAddr: string
    getAccountOp: () => Readonly<AccountOp>
    getSafeSmartAccountOwners: () => string[]
    getSafeTxnHash: (safeState: AccountOnchainState) => string
    recordApproval: (ownerAddr: string, safeTxnHash: string) => Promise<boolean>
    waitUntilApprovalCanBeCreated: () => Promise<void>
    createApproval: (params: CreateSafeOwnerApprovalParams) => SignAccountOpController
  }) {
    super()
    this.#accounts = accounts
    this.#activity = activity
    this.#provider = provider
    this.#safeAddr = safeAddr
    this.#getAccountOp = getAccountOp
    this.#getSafeSmartAccountOwners = getSafeSmartAccountOwners
    this.#getSafeTxnHash = getSafeTxnHash
    this.#recordApproval = recordApproval
    this.#waitUntilApprovalCanBeCreated = waitUntilApprovalCanBeCreated
    this.#createApproval = createApproval
  }

  /** The smart account owners that can still approve, i.e. haven't approved or sent one yet */
  get ownersToApprove(): string[] {
    return this.#getSafeSmartAccountOwners().filter((owner) => !this.pendingOwners.includes(owner))
  }

  /**
   * Prepares the transaction of a smart account owner that approves the Safe transaction
   * onchain. The approval of the same owner is kept as long as it's for the same Safe
   * transaction; picking another owner replaces it.
   * Once done, successfully or not, `requestId` is set as this.requestId
   */
  async init(ownerAddr: string, requestId?: string) {
    const initId = ++this.#initId
    try {
      await this.#init(ownerAddr, initId)
    } catch (error: any) {
      if (initId !== this.#initId) return

      this.emitError({
        level: 'major',
        message: 'Unable to prepare the approval. Please try again.',
        error
      })
    } finally {
      if (initId === this.#initId) {
        this.requestId = requestId ?? null
        this.emitUpdate()
      }
    }
  }

  async #init(ownerAddr: string, initId: number) {
    const accounts = this.#accounts
    const owner = accounts.accounts.find(
      (account) => account.addr.toLowerCase() === ownerAddr.toLowerCase()
    )
    if (!owner || !this.#getSafeSmartAccountOwners().includes(owner.addr)) {
      this.emitError({
        level: 'major',
        message: "This account can't approve this transaction.",
        error: new Error(`initSafeOwnerApproval: ${ownerAddr} is not a smart account Safe owner`)
      })
      return
    }

    // already approved or on its way
    if (this.#getAccountOp().signed?.includes(owner.addr)) return
    if (this.pendingOwners.includes(owner.addr)) return
    // the approval being sent is shown again; picking another owner has to wait for it
    if (this.approval?.isSignAndBroadcastInProgress) {
      if (this.approval.account.addr !== owner.addr) this.#refuseToReplaceSentApproval()
      return
    }

    const { chainId } = this.#getAccountOp()
    const safeState = await accounts.getOrFetchAccountOnChainState(this.#safeAddr, chainId)
    if (initId !== this.#initId) return
    if (!safeState) throw new Error('initSafeOwnerApproval: missing the Safe account state')

    const safeTxnHash = this.#getSafeTxnHash(safeState)
    // e.g. approved before the window was closed, from the Safe app, or by an approval sent
    // from here that was confirmed only after the wallet stopped waiting for it
    const isAlreadyApproved = await this.#recordApproval(owner.addr, safeTxnHash)
    if (isAlreadyApproved || initId !== this.#initId) return

    if (this.#canReuseApproval(owner.addr, safeTxnHash)) {
      this.emitUpdate()
      return
    }

    const ownerState = await accounts.getOrFetchAccountOnChainState(owner.addr, chainId)
    if (initId !== this.#initId) return
    if (!ownerState) throw new Error('initSafeOwnerApproval: missing the owner account state')
    if (this.approval?.isSignAndBroadcastInProgress) {
      this.#refuseToReplaceSentApproval()
      return
    }

    this.#destroyApproval()
    await this.#waitUntilApprovalCanBeCreated()
    if (initId !== this.#initId) return

    const approval = this.#createApproval({
      owner,
      accountOp: getSafeOwnerApprovalAccountOp({
        ownerAddr: owner.addr,
        chainId,
        nonce: ownerState.nonce,
        safeAddr: this.#safeAddr,
        safeTxnHash
      }),
      // this approval, even if another one took its place in the meantime
      onBroadcast: (submittedAccountOp) =>
        this.#onBroadcast(approval, owner.addr, safeTxnHash, submittedAccountOp)
    })

    approval.onUpdate((forceEmit) => this.propagateUpdate(forceEmit), 'safeOwnerApproval')
    approval.onError((error) => this.emitError(error), 'safeOwnerApproval')

    this.approval = approval
    this.#approvalHash = safeTxnHash
    this.emitUpdate()
  }

  /**
   * Whether the approval is the one of this owner for this Safe transaction that can be shown
   * again. A signed one can't be signed again (e.g. it was sent, but never confirmed), so it's
   * prepared anew, unless it's still being sent and is the one to wait for
   */
  #canReuseApproval(ownerAddr: string, safeTxnHash: string): boolean {
    const approval = this.approval
    if (!approval || approval.account.addr !== ownerAddr) return false
    if (this.#approvalHash !== safeTxnHash) return false

    return approval.isSignAndBroadcastInProgress || approval.status?.type !== SigningStatus.Done
  }

  /**
   * The approval can't be replaced while it's being signed or sent, as its send goes on
   * regardless and would be left without the controller that tracks it
   */
  #refuseToReplaceSentApproval() {
    this.emitError({
      level: 'major',
      message: 'Wait until the approval in progress is sent, then try again.',
      error: new Error('initSafeOwnerApproval: the current approval is being signed or sent')
    })
  }

  #destroyApproval() {
    this.approval?.destroy()
    this.approval = null
    this.#approvalHash = null
  }

  /** Lets the UI call the methods of the approval, like the ones of the Safe's controller */
  async callApprovalMethod<M extends SafeOwnerApprovalUiMethod>(
    method: M,
    args: Parameters<SignAccountOpController[M]>
  ) {
    if (!this.approval) return

    try {
      await (this.approval[method] as (...a: unknown[]) => unknown)(...args)
    } catch (error: any) {
      this.emitError({
        level: 'major',
        message: 'Something went wrong with the approval. Please try again.',
        error
      })
    }
  }

  /**
   * Signs and broadcasts the approval, once it's certain it still approves this Safe
   * transaction. If the transaction changed in the meantime, the approval is prepared again
   */
  async signAndBroadcast() {
    const approval = this.approval
    if (!approval) return

    let isForCurrentTxn: boolean
    try {
      const safeState = await this.#accounts.getOrFetchAccountOnChainState(
        this.#safeAddr,
        this.#getAccountOp().chainId
      )
      isForCurrentTxn = !!safeState && this.#getSafeTxnHash(safeState) === this.#approvalHash
    } catch (error: any) {
      this.emitError({
        level: 'major',
        message: 'Unable to send the approval. Please try again.',
        error
      })
      return
    }
    if (isForCurrentTxn) {
      await approval.signAndBroadcast()
      return
    }

    const ownerAddr = approval.account.addr
    this.#destroyApproval()
    this.emitError({
      level: 'major',
      message: 'The transaction changed. Review the approval again before sending it.',
      error: new Error('signAndBroadcastSafeOwnerApproval: the Safe transaction hash changed')
    })
    // done for the UI request that sent it, so the UI closes the approval to review it again
    await this.init(ownerAddr, this.requestId ?? undefined)
  }

  #onBroadcast(
    approval: SignAccountOpController,
    ownerAddr: string,
    safeTxnHash: string,
    submittedAccountOp: SubmittedAccountOp
  ) {
    this.pendingOwners = [...this.pendingOwners.filter((owner) => owner !== ownerAddr), ownerAddr]
    // sent, so nothing is left to estimate
    approval.pause()
    this.emitUpdate()

    void this.#confirm(ownerAddr, safeTxnHash, submittedAccountOp).catch((error: any) => {
      // never leave the owner pending, it couldn't approve again for this transaction
      this.pendingOwners = this.pendingOwners.filter((owner) => owner !== ownerAddr)
      this.emitError({
        level: 'major',
        message:
          "The approval isn't confirmed yet. Check its status in your activity before approving again.",
        error
      })
      this.emitUpdate()
    })
  }

  /**
   * Adds the approval as a signature of its owner once it's onchain. Asks the Safe itself, as
   * it's what checks the approval when it executes, and stops early if the approval failed
   */
  async #confirm(ownerAddr: string, safeTxnHash: string, submittedAccountOp: SubmittedAccountOp) {
    const approvalWait = waitForSafeOwnerApproval({
      safeAddr: this.#safeAddr,
      ownerAddr,
      safeTxnHash,
      provider: this.#provider,
      getSentApprovalStatus: () =>
        this.#activity.findByIdentifiedBy(
          submittedAccountOp.identifiedBy,
          submittedAccountOp.accountAddr,
          submittedAccountOp.chainId
        )?.status,
      onCheckError: (error) =>
        this.emitError({
          level: 'silent',
          message: 'Checking the Safe owner approval onchain failed',
          error
        })
    })
    this.#waits.add(approvalWait)
    const { isApproved, hasFailed } = await approvalWait.result.finally(() =>
      this.#waits.delete(approvalWait)
    )
    if (this.#isDestroyed) return

    let isRecorded = false
    if (isApproved) {
      try {
        isRecorded = await this.#recordApproval(ownerAddr, safeTxnHash)
      } catch (error: any) {
        this.emitError({
          level: 'silent',
          message: 'Adding the Safe owner approval as a signature failed',
          error
        })
      }
    }
    if (this.#isDestroyed) return

    this.pendingOwners = this.pendingOwners.filter((owner) => owner !== ownerAddr)
    if (!isRecorded) {
      this.emitError({
        level: 'major',
        message: getSafeOwnerApprovalFailureMessage({ isApproved, hasFailed }),
        error: new Error(
          `confirmSafeOwnerApproval: not recorded. Approved: ${isApproved}. Failed: ${hasFailed}`
        )
      })
    }
    this.emitUpdate()
  }

  pause() {
    this.approval?.pause()
  }

  resume() {
    // a signed approval (e.g. one already sent) has nothing left to estimate. Not checked by
    // its broadcastStatus, as it goes back to INITIAL right after a successful broadcast
    if (this.approval && this.approval.status?.type !== SigningStatus.Done) this.approval.resume()
  }

  /** Destroys the approval and stops the checks of the sent ones */
  destroy() {
    super.destroy()
    this.#isDestroyed = true
    this.#destroyApproval()
    this.#waits.forEach((approvalWait) => approvalWait.stop())
  }
}
