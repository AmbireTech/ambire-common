import { isAddress } from 'ethers'

import {
  createPPv1Broadcaster,
  PaymasterBroadcastError,
  PPv1Broadcaster,
  PPv1NoteUnavailableError,
  PPv1RelayerQuoteError,
  PPv1RelayerQuoteFailure,
  PPv1UnshieldOptions,
  PrivacyPoolsV1Protocol
} from '@kohaku-eth/privacy-pools'

import EmittableError from '../../classes/EmittableError'
import {
  getPrivacyPoolsAsset,
  getPrivacyPoolsTokenId,
  isPrivacyPoolsNativeAsset,
  PRIVACY_POOLS_DEPOSIT_CHIPS,
  toPrivacyPoolsAssetAddress
} from '../../consts/privacyPools'
import { Hex } from '../../interfaces/hex'
import {
  PrivacyPoolsBroadcaster,
  PrivacyPoolsNote,
  PrivacyPoolsOperation,
  PrivacyPoolsWithdrawalPrivacy,
  PrivacyPoolsWithdrawalPrivacyCheck,
  PrivacyPoolsWithdrawalPrivacyParams
} from '../../interfaces/privacyPools'
import { RPCProvider } from '../../interfaces/provider'
import { humanizePrivacyPoolsWithdrawal } from '../../libs/humanizer/modules/PrivacyPools/privacyPoolsModule'
import {
  readEntrypointAssetConfig,
  readPrivacyPoolsPoolScope
} from '../../libs/privacyPools/entrypointAssetConfig'
import {
  estimatePaymasterWithdrawalFee,
  PrivacyPoolsWithdrawalWouldFailError,
  simulateRelayedWithdrawal
} from '../../libs/privacyPools/estimateWithdrawal'
import { getPrivacyPoolsWithdrawalPrivacy } from '../../libs/privacyPools/leaks/leaks'
import {
  findPrivacyPoolsDepositLabel,
  findSendablePrivacyPoolsNote
} from '../../libs/privacyPools/notes'
import {
  PrivacyPoolsPaymasterWithdrawal,
  readPaymasterWithdrawal
} from '../../libs/privacyPools/paymasterWithdrawal'
import { PrivacyPoolsPlugin } from '../../libs/privacyPools/plugin'
import {
  PrivacyPoolsRelayedWithdrawal,
  PrivacyPoolsRelayedWithdrawalError,
  readRelayedWithdrawal
} from '../../libs/privacyPools/relayedWithdrawal'
import { toPrivacyPoolsSdkError } from '../../libs/privacyPools/sdkError'
import { getRpcProvider } from '../../services/provider'
import { generateUuid } from '../../utils/uuid'
import { withTimeout } from '../../utils/with-timeout'
import {
  AssetRef,
  getChainConfig,
  getChainProvider,
  PhraseScopedModule,
  PrivacyPoolsContext
} from './context'
import { PrivacyPoolsFeeTooHighError, privacyPoolsErrors } from './errors'
import { PrivacyPoolsExpectedChanges } from './expectedChanges'
import { PrivacyPoolsPoolStatsReader } from './poolStats'
import { PrivacyPoolsProtocolRegistry } from './protocolRegistry'
import { PrivacyPoolsSync, readPrivacyPoolsNotes } from './sync'

/**
 * After this, a proved withdrawal is shown with only its fee cap, and one refused as the fee is too
 * high without the least amount to send.
 */
const WITHDRAWAL_ESTIMATION_TIMEOUT_MS = 8 * 1000

/**
 * A proved withdrawal older than this is run again before it is sent: its gas price and the roots
 * it was proved against are fixed in it, while the chain moves on. Like the regular Send's
 * re-estimation interval.
 */
const WITHDRAWAL_RECHECK_AFTER_MS = 30 * 1000

/**
 * How long a relayer's offer must still run when a withdrawal is handed to it: the relayer checks
 * it on arrival, after a last check of the withdrawal and the trip there.
 */
const RELAYED_WITHDRAWAL_MIN_REMAINING_MS = 10 * 1000

/**
 * How long a relayer has to answer a withdrawal handed to it, after which the sheet stops showing it
 * as sending. Long, as it may still have sent it - so it then reads as not confirmed yet. Like the
 * SDK's wait for a Kohaku withdrawal to land.
 */
const RELAYED_WITHDRAWAL_TIMEOUT_MS = 2 * 60 * 1000

/**
 * Shown in the confirmation sheet when a proved withdrawal can no longer be sent as it is. What to
 * do next is on a line of its own.
 */
const STALE_WITHDRAWAL_MESSAGE =
  'This transfer expired before it was sent, so nothing left your account.\nGo back to prepare it again.'

/**
 * The SDK's error when the paymaster fee exceeds the withdrawn amount. Matched by wording: it has
 * no code, and arrives as a plain object (see `toPrivacyPoolsSdkError`).
 */
const FEE_ABOVE_AMOUNT_SDK_MESSAGE = 'Withdrawal amount too small to cover the sponsored gas fee'

/**
 * Whether a relayer turned the quote request down as invalid (HTTP 400). A relayer may answer a fee
 * above what the pool allows this way, with a reason the SDK does not keep.
 */
const isQuoteRequestRefused = (failure: PPv1RelayerQuoteFailure) =>
  failure.reason === 'quote-failed' && failure.message.includes('(HTTP 400)')

/**
 * How the 0xBow relayer words its refusal (HTTP 400) of a quote whose fee would be above what the
 * pool allows. Matched by wording: the SDK keeps only the refusal's text, without the fees.
 *
 * A temporary workaround: the relayer refuses such a quote itself instead of returning it, and the
 * SDK (as of 0.1.0-alpha.41) reports the refusal as a failed quote. Remove it, and
 * `isRelayerFeeRefusal` with it, once the SDK reads the relayer's refusal as `fee-too-high`, with
 * the fees.
 */
const RELAYER_FEE_ABOVE_POOL_LIMIT_MESSAGE = "Quoted fee exceeds the pool's maximum relay fee"

/** Whether a relayer turned the quote request down, saying its fee would be above the pool's limit. */
const isRelayerFeeRefusal = (failure: PPv1RelayerQuoteFailure) =>
  isQuoteRequestRefused(failure) && failure.message.includes(RELAYER_FEE_ABOVE_POOL_LIMIT_MESSAGE)

/** Whether a relayer asked a higher fee than the pool allows, in its quote or in its refusal. */
const isRelayerFeeTooHigh = (failure: PPv1RelayerQuoteFailure) =>
  failure.reason === 'fee-too-high' || isRelayerFeeRefusal(failure)

/**
 * Whether a relayer could not be reached or failed on its side, rather than turning the request
 * down, so retrying soon may help.
 */
const isRelayerUnavailable = (failure: PPv1RelayerQuoteFailure) =>
  failure.reason === 'quote-failed' && !isQuoteRequestRefused(failure)

/**
 * Whether at least one relayer asked a higher fee than the pool allows, and every other one turned
 * the request down too. Retrying soon won't help then, unlike when a relayer could not be reached.
 */
const isEveryRelayerFeeTooHigh = ({ failures }: PPv1RelayerQuoteError) =>
  failures.some(isRelayerFeeTooHigh) && !failures.some(isRelayerUnavailable)

/** What a refused withdrawal is told against: its amount, and the token it is in. */
type RefusedWithdrawal = {
  amount: bigint
  asset: { decimals: number; symbol: string } | undefined
}

/**
 * The least amount the cheapest relayer that asked too much would take, or null when none said how
 * much, as a relayer that refused the quote does not. Its fee is mostly the network fee, a fixed
 * sum, so its share of the amount shrinks as the amount grows - down to what the pool allows.
 */
const getRelayedMinAmount = ({ failures }: PPv1RelayerQuoteError, amount: bigint) =>
  failures.reduce<bigint | null>((minAmount: bigint | null, failure: PPv1RelayerQuoteFailure) => {
    if (failure.reason !== 'fee-too-high' || failure.maxRelayFeeBPS <= 0n) return minAmount

    const relayerMinAmount = (amount * failure.requiredFeeBPS) / failure.maxRelayFeeBPS

    return minAmount === null || relayerMinAmount < minAmount ? relayerMinAmount : minAmount
  }, null)

/**
 * What the user reads when `readRelayedWithdrawal` refuses the relayer's payload: an amount too
 * small for the fee, or a fee above the pool's limit, as they are told elsewhere. Anything else does
 * not match the request.
 */
const toReadableRelayedWithdrawalError = (
  error: PrivacyPoolsRelayedWithdrawalError,
  { asset }: RefusedWithdrawal
) => {
  if (error.reason === 'fee-takes-whole-amount' || error.reason === 'fee-above-pool-limit')
    return privacyPoolsErrors.withdrawalFeeTooHigh(error, null, asset)

  return privacyPoolsErrors.withdrawalRelayerMismatch(error)
}

/** Whether the SDK refused a withdrawal through Kohaku as the most its fee may cost is above it. */
const isFeeAboveAmountSdkError = (error: unknown) =>
  toPrivacyPoolsSdkError(error, 'privacyPools: withdrawal failed').message.includes(
    FEE_ABOVE_AMOUNT_SDK_MESSAGE
  )

/** Makes the SDK errors the user can act on readable; passes anything else through as an `Error`. */
const toReadableWithdrawalError = (error: unknown, refused: RefusedWithdrawal) => {
  // Made readable where it was thrown, as with the least amount to send through Kohaku
  if (error instanceof PrivacyPoolsFeeTooHighError) return error
  // The SDK's sync before proving found the chosen deposit can no longer pay
  if (error instanceof PPv1NoteUnavailableError)
    return privacyPoolsErrors.withdrawalDepositUnavailable(error.reason)
  // No relayer gave a usable quote: each failed, or quoted a fee above what the pool allows
  if (error instanceof PPv1RelayerQuoteError && isEveryRelayerFeeTooHigh(error))
    return privacyPoolsErrors.withdrawalFeeTooHigh(
      error,
      getRelayedMinAmount(error, refused.amount),
      refused.asset
    )
  if (error instanceof PPv1RelayerQuoteError)
    return privacyPoolsErrors.withdrawalRelayersUnavailable(error)
  if (error instanceof PrivacyPoolsRelayedWithdrawalError)
    return toReadableRelayedWithdrawalError(error, refused)

  const sdkError = toPrivacyPoolsSdkError(error, 'privacyPools: withdrawal failed')
  // Thrown only through Kohaku: the SDK checks the paymaster's fee against the amount
  if (isFeeAboveAmountSdkError(sdkError))
    return privacyPoolsErrors.withdrawalFeeTooHigh(sdkError, null, refused.asset)

  return sdkError
}

/**
 * What the user reads when sending through Kohaku fails in a way the SDK can tell apart. Anything
 * else, as a withdrawal that may still land, is read as not confirmed yet.
 */
const toReadableBroadcastError = (error: unknown) => {
  if (!(error instanceof PaymasterBroadcastError)) return error
  if (error.failure === 'not-accepted') return privacyPoolsErrors.withdrawalNotAccepted(error)
  if (error.failure === 'reverted') return privacyPoolsErrors.withdrawalReverted(error)

  return error
}

/**
 * How the SDK is asked to prove for `broadcaster`. Through Kohaku the unused gas is refunded to the
 * recipient, which is the SDK's default too, so a different default can't send it elsewhere.
 */
const getUnshieldOptions = (
  broadcaster: PrivacyPoolsBroadcaster,
  recipient: Hex
): PPv1UnshieldOptions => {
  if (broadcaster === 'kohaku') return { mode: 'paymaster', refundRecipient: recipient }

  return { mode: 'relayer' }
}

const WITHDRAWAL_CANCELLED_MESSAGE = 'privacyPools: the withdrawal was cancelled'

const throwIfWithdrawalCancelled = (signal: AbortSignal) => {
  if (signal.aborted) throw new Error(WITHDRAWAL_CANCELLED_MESSAGE)
}

/** Waits for `promise`, but fails as soon as `signal` aborts. `promise` itself runs on. */
const untilWithdrawalCancelled = <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error(WITHDRAWAL_CANCELLED_MESSAGE))
    if (signal.aborted) {
      onAbort()
      return
    }

    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })

/** A withdrawal from the selected Privacy Pools account to any address. */
export type PrivacyPoolsWithdrawalParams = AssetRef & {
  /** Who proves and sends it - see `PrivacyPoolsController.broadcaster`. */
  broadcaster: PrivacyPoolsBroadcaster
  chainId: string
  /**
   * The deposit to send from, by its number - see `PrivacyPoolsSendableDeposit.number`. A send
   * spends exactly one.
   */
  depositNumber: number
  amount: bigint
  recipient: string
}

/**
 * A withdrawal handed to the bundler or the relayer. `isSent` when it went through while still the
 * current operation - not after a lock or a newer one replaced it. `blockNumber` is the block it
 * landed in, or null when it failed or the block is unknown, as always through 0xBow.
 */
export type PrivacyPoolsBroadcastAttempt = {
  operation: PrivacyPoolsOperation
  isSent: boolean
  blockNumber: number | null
}

/** What the SDK prices a withdrawal at before proving it. */
type PaymasterFeeEstimate = Awaited<ReturnType<PrivacyPoolsV1Protocol['estimateUnshield']>>

/**
 * A paymaster-sponsored withdrawal: an ERC-4337 userOp signed by its single-use sender. Narrowed
 * from the `prepareUnshield` union, as the SDK does not export the variant.
 */
type PreparedPaymasterWithdrawal = Extract<
  Awaited<ReturnType<PrivacyPoolsV1Protocol['prepareUnshield']>>,
  { mode: 'paymaster' }
>

/**
 * A relayed withdrawal: the proof, and the relayer's signed quote it was proved against. Narrowed
 * from the `prepareUnshield` union, as the SDK does not export the variant.
 */
type PreparedRelayedWithdrawal = Extract<
  Awaited<ReturnType<PrivacyPoolsV1Protocol['prepareUnshield']>>,
  { mode?: 'relayer' }
>

/** A proved withdrawal, with what was read from its payload. */
type ProvedWithdrawal =
  | {
      broadcaster: 'kohaku'
      privateOp: PreparedPaymasterWithdrawal
      withdrawal: PrivacyPoolsPaymasterWithdrawal
    }
  | {
      broadcaster: '0xbow'
      privateOp: PreparedRelayedWithdrawal
      withdrawal: PrivacyPoolsRelayedWithdrawal
    }

/**
 * Sends a proved withdrawal through the broadcaster it was proved for. Returns the userOp hash
 * through Kohaku, null through 0xBow.
 *
 * Through Kohaku the SDK resolves once the bundler accepts the withdrawal - so it waits for it to
 * land, as the sheet reads success as sent. Through 0xBow once the relayer has sent it, before it
 * lands, with no way to wait for it - see `RELAYED_WITHDRAWAL_SYNC_DELAY_MS`. A relayer that never
 * answers fails it after `RELAYED_WITHDRAWAL_TIMEOUT_MS`; the request itself runs on, as the SDK
 * takes no signal.
 */
const sendWithdrawal = async (
  broadcaster: PPv1Broadcaster,
  withdrawal: ProvedWithdrawal
): Promise<string | null> => {
  if (withdrawal.broadcaster === '0xbow') {
    await withTimeout(() => broadcaster.broadcast(withdrawal.privateOp), {
      timeoutMs: RELAYED_WITHDRAWAL_TIMEOUT_MS,
      message: 'privacyPools: the relayer did not answer the withdrawal'
    })
    return null
  }

  const response = await broadcaster.broadcast(withdrawal.privateOp)
  await response.wait()

  return response.requestId
}

/**
 * A proved-but-unsent withdrawal, and when it was last known to go through: when proved, or when
 * run again since.
 */
type PendingWithdrawal = ProvedWithdrawal & { checkedAt: number }

/**
 * The token's pool, as the entrypoint lists it, with what checking a withdrawal from it needs: the
 * relayer fee it allows, and its scope - read only for a relayed withdrawal, which names it.
 */
type WithdrawalPool = { poolAddress: string; maxRelayFeeBPS: bigint; scope: bigint | null }

/**
 * Running a proved withdrawal on the latest block: it 'ran', it 'would-fail', or it is
 * 'unavailable' - the node cannot run it, or did not answer in time.
 */
type WithdrawalSimulation =
  | { status: 'ran'; expectedFee: bigint }
  | { status: 'would-fail' | 'unavailable'; error: Error | null }

/**
 * Withdrawals from Privacy Pools accounts: proving one, checking it again while it waits, and
 * sending it. One at a time across phrases.
 */
export class PrivacyPoolsWithdrawal implements PhraseScopedModule {
  #ctx: PrivacyPoolsContext

  #registry: PrivacyPoolsProtocolRegistry

  #sync: PrivacyPoolsSync

  #poolStatsReader: PrivacyPoolsPoolStatsReader

  #expectedChanges: PrivacyPoolsExpectedChanges

  /** The latest withdrawal of any phrase. */
  #operation: PrivacyPoolsOperation | null = null

  /** The proved-but-unsent withdrawal. Private: it holds the proof, and the signed userOp. */
  #pendingWithdrawal: PendingWithdrawal | null = null

  /** Cancels the withdrawal being prepared, if any. See `dropUnsent`. */
  #preparationAbortController: AbortController | null = null

  /** The signal of the withdrawal proving now, which its proofs are cancelled by. */
  #provingSignal: AbortSignal | null = null

  /**
   * Settles once the last started withdrawal preparation has stopped. The SDK cannot be stopped
   * between proofs, nor an in-process proof midway, so a cancelled preparation may still run for a
   * while; the next one waits for it rather than prove beside it on the same plugin.
   */
  #preparationQueue: Promise<void> = Promise.resolve()

  /**
   * The Send form's latest check. Phrase-derived (see the README), so a lock drops it, as it tells
   * what the phrase's notes give away.
   */
  #privacyCheck: { seedId: string; check: PrivacyPoolsWithdrawalPrivacyCheck } | null = null

  constructor(
    ctx: PrivacyPoolsContext,
    registry: PrivacyPoolsProtocolRegistry,
    sync: PrivacyPoolsSync,
    poolStatsReader: PrivacyPoolsPoolStatsReader,
    expectedChanges: PrivacyPoolsExpectedChanges
  ) {
    this.#ctx = ctx
    this.#registry = registry
    this.#sync = sync
    this.#poolStatsReader = poolStatsReader
    this.#expectedChanges = expectedChanges
  }

  /** The latest withdrawal of any phrase - see `PrivacyPoolsController.operation`. */
  get operation(): PrivacyPoolsOperation | null {
    return this.#operation
  }

  get provingSignal(): AbortSignal | null {
    return this.#provingSignal
  }

  /**
   * The withdrawal half of `PrivacyPoolsController.prepareWithdrawal`, for an account already
   * checked to be available.
   */
  async prepare({
    seedId,
    broadcaster,
    chainId,
    tokenAddress,
    depositNumber,
    amount,
    recipient
  }: PrivacyPoolsWithdrawalParams & { seedId: string }): Promise<void> {
    const { paymaster, relayers } = getChainConfig(chainId)
    const hasBroadcaster = broadcaster === 'kohaku' ? !!paymaster : !!relayers
    if (!hasBroadcaster) throw privacyPoolsErrors.withdrawalUnsupportedNetwork(chainId, broadcaster)

    if (broadcaster === 'kohaku') this.#assertBundlerIsAllowed()

    // Not only in the form: a proof to a malformed or zero address would burn the funds
    if (!isAddress(recipient) || BigInt(recipient) === 0n)
      throw privacyPoolsErrors.withdrawalInvalidRecipient()

    // One at a time across phrases: only one proved withdrawal is kept
    if (this.#isOperationInFlight()) throw privacyPoolsErrors.withdrawalInFlight()

    this.#discardPending()

    const operation = this.#startOperation({
      seedId,
      broadcaster,
      chainId,
      depositNumber,
      tokenAddress,
      isNative: isPrivacyPoolsNativeAsset(tokenAddress),
      amount,
      recipient
    })
    const abortController = new AbortController()
    this.#preparationAbortController = abortController
    const { signal } = abortController
    const previousPreparation = this.#preparationQueue
    let finishPreparation = () => {}
    this.#preparationQueue = new Promise<void>((resolve) => {
      finishPreparation = resolve
    })

    try {
      // Not raced with the signal: a cancelled preparation must stop before this one proves
      await previousPreparation
      throwIfWithdrawalCancelled(signal)
      this.#provingSignal = signal

      const pool = await this.#readWithdrawalPool(chainId, tokenAddress, broadcaster)
      throwIfWithdrawalCancelled(signal)

      // The SDK syncs before proving, outside the queue, so only wait for this account's sync of
      // the chain rather than run beside it on the same plugin. No sync of our own: it would only
      // double the wait. Stops waiting once cancelled, as a first sync can take minutes.
      await untilWithdrawalCancelled(
        this.#sync.getRunningSync(seedId, chainId) || Promise.resolve(),
        signal
      )

      const protocol = await this.#registry.getProtocol(chainId, seedId)
      throwIfWithdrawalCancelled(signal)

      // The deposit is told to the SDK by its label, read from the account's notes: synced here
      // if the chain never was since the start, as after a restart with the form kept
      if (!this.#getNotes(seedId, chainId))
        await untilWithdrawalCancelled(this.#sync.queue(chainId, seedId), signal)

      // Before proving, as a proof takes a while. Against the notes of the last sync, which the
      // SDK's own sync rarely changes - the SDK refuses the deposit itself if its sync before
      // proving finds it can no longer pay.
      const noteLabel = this.#findSpentDeposit(this.#getNotes(seedId, chainId) ?? [], {
        tokenAddress,
        depositNumber,
        amount
      })
      // The SDK would spend the deposit as it was before that send, which the pool then refuses
      if (this.#expectedChanges.getWithdrawingDeposits(seedId, chainId).has(noteLabel))
        throw privacyPoolsErrors.withdrawalDepositBusy()

      // Checked by `isAddress` above
      const sdkRecipient = recipient as Hex
      // Through Kohaku it prices gas, proves and signs the userOp; through 0xBow it takes the
      // cheapest relayer's quote and proves against it. Spends only the chosen deposit.
      const sdkAsset = {
        __type: 'erc20' as const,
        contract: toPrivacyPoolsAssetAddress(tokenAddress)
      }
      const privateOp = await protocol
        .prepareUnshield({ asset: sdkAsset, amount }, sdkRecipient, {
          ...getUnshieldOptions(broadcaster, sdkRecipient),
          label: noteLabel
        })
        .catch(async (error: unknown) => {
          // Through 0xBow, the relayers' refusal already tells the least amount to send, so it is
          // read from it below. Through Kohaku, the SDK only says the fee is too high, so the least
          // amount is worked out here.
          const isKohakuFeeTooHigh = broadcaster === 'kohaku' && isFeeAboveAmountSdkError(error)
          if (isKohakuFeeTooHigh) {
            // The SDK's error does not tell the fee, so it is priced again the same way
            const minAmount = await this.#estimatePaymasterFee(
              protocol,
              { asset: sdkAsset, amount },
              sdkRecipient
            )
            const sdkError = toPrivacyPoolsSdkError(error, 'privacyPools: withdrawal failed')
            const asset = getPrivacyPoolsAsset(BigInt(chainId), tokenAddress)

            throw privacyPoolsErrors.withdrawalFeeTooHigh(sdkError, minAmount, asset)
          }

          throw error
        })

      // The SDK synced before proving, so its notes may be newer than the last sync's
      const provedNotes = await readPrivacyPoolsNotes(protocol, false)

      const proved = this.#readProvedWithdrawal({
        broadcaster,
        chainId,
        privateOp,
        pool,
        recipient,
        tokenAddress,
        amount
      })
      const { fee } = proved.withdrawal

      const expectedFeeAmount = await this.#getExpectedWithdrawalFee(proved, operation)
      throwIfWithdrawalCancelled(signal)

      const privacy = this.#getWithdrawalPrivacy(
        // The broadcaster it was proved for, as it is the one that sends it
        { seedId, chainId, tokenAddress, depositNumber, noteLabel, amount, recipient, broadcaster },
        provedNotes
      )
      throwIfWithdrawalCancelled(signal)

      const isStillCurrent = this.#updateOperation({
        ...operation,
        phase: 'ready',
        quote: { feeAmount: fee, amountAfterFee: amount - fee, expectedFeeAmount },
        privacy,
        humanization: humanizePrivacyPoolsWithdrawal({
          chainId,
          broadcaster,
          withdrawal: proved.withdrawal,
          expectedFeeAmount,
          usdPrice: this.#ctx.getTokenPrice(chainId, tokenAddress)
        })
      })
      // Not kept if a lock or a cancel superseded it
      if (isStillCurrent) this.#pendingWithdrawal = { ...proved, checkedAt: Date.now() }
    } catch (error: any) {
      // Whatever it failed with: the user left, so there is nothing to tell them
      if (!signal.aborted)
        this.#failOperation(
          operation,
          toReadableWithdrawalError(error, {
            amount,
            asset: getPrivacyPoolsAsset(BigInt(chainId), tokenAddress)
          }),
          'The transfer could not be prepared. Please try again.'
        )
    } finally {
      if (this.#provingSignal === signal) this.#provingSignal = null
      if (this.#preparationAbortController === abortController)
        this.#preparationAbortController = null
      finishPreparation()
    }

    this.#ctx.emitUpdate()
  }

  /** The Send form's latest check, if it was made for this account. */
  getWithdrawalPrivacyCheck(seedId: string | null): PrivacyPoolsWithdrawalPrivacyCheck | null {
    if (this.#privacyCheck?.seedId !== seedId) return null

    return this.#privacyCheck.check
  }

  /**
   * Checks the Send form's transfer and keeps the result in place of the previous one. There is no
   * privacy to check for a deposit the account does not have, or before the chain's sync.
   */
  checkWithdrawalPrivacy(params: PrivacyPoolsWithdrawalPrivacyParams) {
    const notes = this.#getNotes(params.seedId, params.chainId)
    const noteLabel =
      notes && findPrivacyPoolsDepositLabel(notes, params.tokenAddress, params.depositNumber)
    const privacy =
      noteLabel === undefined ? null : this.#getWithdrawalPrivacy({ ...params, noteLabel }, notes)
    const { seedId, ...checkedParams } = params
    this.#privacyCheck = { seedId, check: { ...checkedParams, privacy } }
  }

  /**
   * Checks the Send form's last transfer again, as when the deposits it is counted against change,
   * or the user chooses another `broadcaster`.
   */
  recheckWithdrawalPrivacy(broadcaster: PrivacyPoolsBroadcaster) {
    if (!this.#privacyCheck) return

    const {
      seedId,
      check: { chainId, tokenAddress, depositNumber, amount, recipient }
    } = this.#privacyCheck
    this.checkWithdrawalPrivacy({
      seedId,
      chainId,
      tokenAddress,
      depositNumber,
      amount,
      recipient,
      broadcaster
    })
  }

  /**
   * The privacy of a send from `notes`, by default the account's as of its last sync. Rated
   * `unchecked` before the deposits it hides among are read. Null when the deposit cannot pay
   * `amount`.
   */
  #getWithdrawalPrivacy(
    {
      seedId,
      chainId,
      tokenAddress,
      noteLabel,
      amount,
      recipient,
      broadcaster
    }: PrivacyPoolsWithdrawalPrivacyParams & { noteLabel: bigint },
    notes: PrivacyPoolsNote[] | undefined = this.#getNotes(seedId, chainId)
  ): PrivacyPoolsWithdrawalPrivacy | null {
    if (!notes) return null

    return getPrivacyPoolsWithdrawalPrivacy({
      amount,
      notes,
      tokenAddress,
      noteLabel,
      recipient,
      poolCover: this.#poolStatsReader.getPoolCover(chainId, tokenAddress),
      fingerprints: this.#poolStatsReader.getFingerprints(chainId),
      broadcaster,
      commonAmounts:
        PRIVACY_POOLS_DEPOSIT_CHIPS[getPrivacyPoolsTokenId(chainId, tokenAddress)] ?? []
    })
  }

  /** The label of the chosen deposit of `notes`. Throws unless it can pay `amount`. */
  #findSpentDeposit(
    notes: PrivacyPoolsNote[],
    {
      tokenAddress,
      depositNumber,
      amount
    }: { tokenAddress: string; depositNumber: number; amount: bigint }
  ): bigint {
    const noteLabel = findPrivacyPoolsDepositLabel(notes, tokenAddress, depositNumber)
    if (
      noteLabel === undefined ||
      !findSendablePrivacyPoolsNote(notes, tokenAddress, noteLabel, amount)
    )
      throw privacyPoolsErrors.withdrawalDepositUnavailable()

    return noteLabel
  }

  /** The notes the privacy checks need, the spent ones too. Undefined before the chain's sync. */
  #getNotes(seedId: string, chainId: string): PrivacyPoolsNote[] | undefined {
    const state = this.#sync.getAccountChainStates(seedId)[chainId]
    if (!state) return undefined

    return [...state.notes, ...state.spentNotes]
  }

  /**
   * Runs the proved withdrawal of `operation` again, if it is due - see
   * `PrivacyPoolsController.recheckWithdrawal`.
   */
  async recheck(operation: PrivacyPoolsOperation | null): Promise<void> {
    const pendingWithdrawal = this.#pendingWithdrawal
    if (operation?.status !== 'pending' || operation.phase !== 'ready' || !pendingWithdrawal) return
    if (!this.#isDueForCheck(pendingWithdrawal)) return

    const { isStale, expectedFee } = await this.#checkWithdrawal(operation, pendingWithdrawal)
    // Sent, dropped or proved again meanwhile
    if (this.#pendingWithdrawal !== pendingWithdrawal) return

    if (isStale) {
      this.#failStaleWithdrawal(operation)
      return
    }
    // Not run, so it is still due: sending checks it again
    if (expectedFee === null || !operation.quote) return

    this.#pendingWithdrawal = { ...pendingWithdrawal, checkedAt: Date.now() }
    const expectedFeeAmount = expectedFee
    this.#updateOperation({
      ...operation,
      quote: { ...operation.quote, expectedFeeAmount },
      humanization: humanizePrivacyPoolsWithdrawal({
        chainId: operation.chainId,
        broadcaster: pendingWithdrawal.broadcaster,
        withdrawal: pendingWithdrawal.withdrawal,
        expectedFeeAmount,
        usdPrice: this.#ctx.getTokenPrice(operation.chainId, operation.tokenAddress)
      })
    })
    this.#ctx.emitUpdate()
  }

  /** Throws unless `operation` has a proved withdrawal waiting to be sent. */
  assertReadyToSend(
    operation: PrivacyPoolsOperation | null
  ): asserts operation is PrivacyPoolsOperation {
    this.#getPendingToSend(operation)
  }

  /**
   * Sends the proved withdrawal of `operation` to the bundler or the relayer and waits for it. Null
   * when it was not handed over: it went stale, or a lock came while it was checked again.
   */
  async broadcast(operation: PrivacyPoolsOperation): Promise<PrivacyPoolsBroadcastAttempt | null> {
    const pendingWithdrawal = this.#getPendingToSend(operation)
    if (pendingWithdrawal.broadcaster === 'kohaku') this.#assertBundlerIsAllowed()
    const { seedId } = operation

    this.#updateOperation({ ...operation, phase: 'broadcasting' })
    this.#ctx.emitUpdate()

    // Sent once: the sender is single-use (nonce 0), and a deposit's proof spends it once, so a
    // retry could only fail or duplicate. A failed send is prepared again from scratch.
    this.#discardPending()

    if (
      this.#isDueForCheck(pendingWithdrawal) &&
      (await this.#checkWithdrawal(operation, pendingWithdrawal)).isStale
    ) {
      // Nothing was sent: the sheet says so and goes back to the form, to prove it again
      this.#failStaleWithdrawal(operation)
      return null
    }

    // A lock while checking: not sent, as nothing derived from the phrase may outlive it
    if (this.#operation?.id !== operation.id) return null

    try {
      const host = this.#registry.getHost(operation.chainId, seedId)
      // A paymaster withdrawal goes to the bundler URL carried in the payload; a relayed one to
      // the relayer whose quote it was proved against
      const broadcasterUrl =
        pendingWithdrawal.broadcaster === '0xbow'
          ? (getChainConfig(operation.chainId).relayers ?? {})
          : {}
      const broadcaster = createPPv1Broadcaster(host, { broadcasterUrl })
      const userOpHash = await sendWithdrawal(broadcaster, pendingWithdrawal)

      const isCurrentOperation = this.#updateOperation({
        ...operation,
        status: 'success',
        phase: 'finalizing'
      })
      this.#ctx.emitUpdate()

      // After the UI is told, as the sheet need not wait for it
      const blockNumber =
        pendingWithdrawal.broadcaster === 'kohaku' && userOpHash
          ? await this.#readBlockNumber(
              userOpHash,
              operation.chainId,
              pendingWithdrawal.privateOp.withdrawal.bundlerUrl
            )
          : null

      return { operation, isSent: isCurrentOperation, blockNumber }
    } catch (error: any) {
      // Silent: the confirmation sheet is open and shows the error itself
      this.#failOperation(
        { ...operation, phase: 'broadcasting' },
        toReadableBroadcastError(error),
        'We could not confirm the transfer yet. Check your balance before you send it again.',
        'silent'
      )
      this.#ctx.emitUpdate()

      return { operation, isSent: false, blockNumber: null }
    }
  }

  /**
   * The block a sent withdrawal landed in, or null if unknown. Asks the bundler the withdrawal was
   * sent to, not our RPC, so our RPC cannot link the user's IP to the withdrawal.
   */
  async #readBlockNumber(
    userOpHash: string,
    chainId: string,
    bundlerUrl: string
  ): Promise<number | null> {
    let provider: RPCProvider | undefined

    try {
      provider = getRpcProvider([bundlerUrl], BigInt(chainId))
      const receipt = await provider.send('eth_getUserOperationReceipt', [userOpHash])
      // A hex string
      const blockNumber = Number(receipt?.receipt?.blockNumber)
      if (!Number.isSafeInteger(blockNumber))
        throw new Error('privacyPools: the bundler returned no block for the withdrawal')

      return blockNumber
    } catch (error: any) {
      this.#ctx.emitError({
        level: 'silent',
        message: 'Could not read the block of the Privacy Pools withdrawal.',
        error: error instanceof Error ? error : new Error('privacyPools: block read failed')
      })

      return null
    } finally {
      provider?.destroy()
    }
  }

  /**
   * Drops a withdrawal not sent yet: cancels one being proved and forgets a proved one, whose proof
   * is for a form no longer shown. One being sent is left to finish. Returns whether there was one.
   */
  dropUnsent(): boolean {
    this.#preparationAbortController?.abort()
    this.#preparationAbortController = null

    const operation = this.#operation
    if (operation?.status !== 'pending' || operation.phase === 'broadcasting') return false

    this.#operation = null
    this.#discardPending()

    return true
  }

  /** Forgets the operation unless it is in flight. Returns whether it did. */
  dismiss(): boolean {
    if (this.#isOperationInFlight()) return false

    this.#operation = null
    this.#discardPending()

    return true
  }

  /** Drops the Send form's check. Returns whether there was one. */
  dropPrivacyCheck(): boolean {
    const hadCheck = !!this.#privacyCheck
    this.#privacyCheck = null

    return hadCheck
  }

  hasPhraseDerivedState(): boolean {
    return !!this.#pendingWithdrawal || !!this.#preparationAbortController || !!this.#privacyCheck
  }

  /** Drops the account's withdrawal unless it is being sent, which is left to finish. */
  forgetSeed(seedId: string) {
    if (this.#operation?.seedId === seedId) this.dropUnsent()
    if (this.#privacyCheck?.seedId === seedId) this.dropPrivacyCheck()
  }

  /**
   * Drops the operation and its proof. A withdrawal being proved is cancelled; one being sent
   * cannot be stopped, and finds itself replaced when it ends.
   */
  clear() {
    this.#preparationAbortController?.abort()
    this.#preparationAbortController = null
    this.#operation = null
    this.#discardPending()
    this.dropPrivacyCheck()
  }

  #startOperation(params: {
    seedId: string
    broadcaster: PrivacyPoolsBroadcaster
    chainId: string
    depositNumber: number
    tokenAddress: string
    isNative: boolean
    amount: bigint
    recipient: string
  }): PrivacyPoolsOperation {
    const operation: PrivacyPoolsOperation = {
      id: generateUuid(),
      ...params,
      status: 'pending',
      phase: 'proving',
      startedAt: Date.now(),
      quote: null,
      humanization: null,
      privacy: null,
      error: null
    }

    this.#operation = operation
    this.#ctx.emitUpdate()

    return operation
  }

  /** Updates the operation unless a lock, a cancel or a newer one replaced it meanwhile. */
  #updateOperation(operation: PrivacyPoolsOperation): boolean {
    if (this.#operation?.id !== operation.id) return false

    this.#operation = operation

    return true
  }

  #isOperationInFlight() {
    return this.#operation?.status === 'pending' && this.#operation.phase !== 'ready'
  }

  #getPendingToSend(operation: PrivacyPoolsOperation | null): PendingWithdrawal {
    const pendingWithdrawal = this.#pendingWithdrawal
    if (operation && pendingWithdrawal) return pendingWithdrawal

    throw privacyPoolsErrors.withdrawalNotReady()
  }

  /**
   * The fee a proved withdrawal is expected to take, or null when it cannot be run. Through 0xBow
   * it is exact, as the relayer refunds nothing. Through Kohaku it comes from running it: best
   * effort, as the proof's fee is already the cap. A simulated failure does not fail it here, as
   * the bundler checks it again.
   */
  async #getExpectedWithdrawalFee(
    proved: ProvedWithdrawal,
    { chainId, recipient, tokenAddress }: PrivacyPoolsOperation
  ): Promise<bigint | null> {
    if (proved.broadcaster === '0xbow') return proved.withdrawal.fee

    const simulation = await this.#simulateWithdrawal(proved, { chainId, recipient, tokenAddress })
    if (simulation.status === 'ran') return simulation.expectedFee

    if (simulation.error)
      this.#ctx.emitError({
        message: 'Could not work out the exact network fee, so the most it can cost is shown.',
        level: 'silent',
        error: simulation.error
      })

    return null
  }

  /**
   * Runs a proved withdrawal on the latest block, as the bundler or the relayer will submit it, and
   * returns the fee it takes.
   */
  async #simulateWithdrawal(
    proved: ProvedWithdrawal,
    {
      chainId,
      recipient,
      tokenAddress
    }: Pick<PrivacyPoolsOperation, 'chainId' | 'recipient' | 'tokenAddress'>
  ): Promise<WithdrawalSimulation> {
    const network = this.#ctx.networks.networks.find((n) => n.chainId.toString() === chainId)
    if (!network) return { status: 'unavailable', error: null }
    // The paymaster's single-use sender only has code to run through a state override
    if (proved.broadcaster === 'kohaku' && network.rpcNoStateOverride)
      return { status: 'unavailable', error: null }

    try {
      const expectedFee = await withTimeout(
        () => this.#runWithdrawal(proved, { chainId, recipient, tokenAddress }),
        {
          timeoutMs: WITHDRAWAL_ESTIMATION_TIMEOUT_MS,
          message: 'privacyPools: the withdrawal fee estimation timed out'
        }
      )

      return { status: 'ran', expectedFee }
    } catch (error: any) {
      return {
        status:
          error instanceof PrivacyPoolsWithdrawalWouldFailError ? 'would-fail' : 'unavailable',
        error:
          error instanceof Error
            ? error
            : new Error('privacyPools: withdrawal fee estimation failed')
      }
    }
  }

  /**
   * The most a withdrawal through Kohaku may cost now, priced as the SDK prices it before proving -
   * so the least amount it can send. Null when it cannot be priced.
   */
  async #estimatePaymasterFee(
    protocol: PrivacyPoolsPlugin,
    assetAmount: Parameters<PrivacyPoolsV1Protocol['estimateUnshield']>[0],
    recipient: Hex
  ): Promise<bigint | null> {
    try {
      const { fee } = await withTimeout<PaymasterFeeEstimate>(
        () => protocol.estimateUnshield(assetAmount, recipient, { mode: 'paymaster' }),
        {
          timeoutMs: WITHDRAWAL_ESTIMATION_TIMEOUT_MS,
          message: 'privacyPools: the withdrawal fee estimation timed out'
        }
      )

      return fee
    } catch (error: unknown) {
      this.#ctx.emitError({
        message: 'Could not work out the least amount to send.',
        level: 'silent',
        error: toPrivacyPoolsSdkError(error, 'privacyPools: withdrawal fee estimation failed')
      })

      return null
    }
  }

  /** The run of `#simulateWithdrawal`, without its timeout. */
  async #runWithdrawal(
    proved: ProvedWithdrawal,
    {
      chainId,
      recipient,
      tokenAddress
    }: Pick<PrivacyPoolsOperation, 'chainId' | 'recipient' | 'tokenAddress'>
  ): Promise<bigint> {
    const provider = getChainProvider(this.#ctx.providers, chainId)
    const { entrypointAddress, paymaster } = getChainConfig(chainId)

    if (proved.broadcaster === '0xbow') {
      await simulateRelayedWithdrawal({ provider, entrypointAddress, withdrawal: proved.privateOp })

      // Exact: the relayer refunds nothing of it
      return proved.withdrawal.fee
    }

    if (!paymaster) throw new Error(`privacyPools: no paymaster for chain ${chainId}`)

    const { expectedFee } = await estimatePaymasterWithdrawalFee({
      provider,
      userOperation: proved.privateOp.withdrawal.userOperation,
      entryPointAddress: paymaster.entryPointAddress,
      paymasterAddress: paymaster.paymasterAddress,
      recipient,
      tokenAddress,
      fee: proved.withdrawal.fee
    })

    return expectedFee
  }

  /**
   * Whether a proved withdrawal has gone unchecked long enough for the chain to have moved on, or
   * the relayer's offer it was proved against is running out.
   */
  #isDueForCheck(pendingWithdrawal: PendingWithdrawal) {
    if (this.#isOfferRunningOut(pendingWithdrawal)) return true

    return Date.now() - pendingWithdrawal.checkedAt >= WITHDRAWAL_RECHECK_AFTER_MS
  }

  /** Whether the relayer would refuse a relayed withdrawal by the time it gets it. */
  #isOfferRunningOut(proved: ProvedWithdrawal) {
    if (proved.broadcaster !== '0xbow') return false

    return proved.withdrawal.expiresAt - Date.now() < RELAYED_WITHDRAWAL_MIN_REMAINING_MS
  }

  /**
   * Whether a proved withdrawal can no longer be sent at the price it was proved with. Through
   * 0xBow, once the relayer's offer runs out. Through Kohaku, once the network's base fee has
   * outgrown the gas price signed into it, which no bundler would submit at.
   */
  async #hasOutlivedItsPrice(chainId: string, proved: ProvedWithdrawal): Promise<boolean> {
    if (proved.broadcaster === '0xbow') return this.#isOfferRunningOut(proved)

    try {
      const latestBlock = await getChainProvider(this.#ctx.providers, chainId).getBlock('latest')
      const baseFee = latestBlock?.baseFeePerGas

      return (
        baseFee != null && BigInt(proved.privateOp.withdrawal.userOperation.maxFeePerGas) < baseFee
      )
    } catch (error: any) {
      this.#ctx.emitError({
        message: 'Could not check the network fee of the transfer again.',
        level: 'silent',
        error: error instanceof Error ? error : new Error('privacyPools: base fee read failed')
      })

      return false
    }
  }

  /**
   * Runs a proved withdrawal again. Stale when it fails on the latest block (e.g. the association
   * set's root moved on), or it has outlived its price - see `#hasOutlivedItsPrice`. `expectedFee`
   * is its fee as of now, when it could be run.
   *
   * One that cannot be checked is not stale: a stale one is refused by the bundler or the relayer
   * before anything is spent, while calling it stale would send the user back to prove again over
   * a flaky node.
   */
  async #checkWithdrawal(
    operation: PrivacyPoolsOperation,
    pendingWithdrawal: PendingWithdrawal
  ): Promise<{ isStale: boolean; expectedFee: bigint | null }> {
    if (!operation.quote) return { isStale: false, expectedFee: null }

    if (await this.#hasOutlivedItsPrice(operation.chainId, pendingWithdrawal))
      return { isStale: true, expectedFee: null }

    const simulation = await this.#simulateWithdrawal(pendingWithdrawal, operation)
    if (simulation.status === 'ran') return { isStale: false, expectedFee: simulation.expectedFee }

    if (simulation.status === 'unavailable' && simulation.error)
      this.#ctx.emitError({
        message: 'Could not check the transfer again.',
        level: 'silent',
        error: simulation.error
      })

    return { isStale: simulation.status === 'would-fail', expectedFee: null }
  }

  /** Drops a stale withdrawal. Nothing was sent: the sheet says so and goes back to the form. */
  #failStaleWithdrawal(operation: PrivacyPoolsOperation) {
    this.#discardPending()
    this.#updateOperation({
      ...operation,
      status: 'failed',
      phase: 'ready',
      error: STALE_WITHDRAWAL_MESSAGE
    })
    this.#ctx.emitUpdate()
  }

  /** A transfer out through Kohaku goes through an ERC-4337 bundler, which the user can opt out of. */
  #assertBundlerIsAllowed() {
    if (this.#ctx.featureFlags.isFeatureEnabled('erc4337')) return

    throw privacyPoolsErrors.withdrawalBundlerOptedOut()
  }

  /**
   * Refuses before proving a token whose pool `broadcaster` cannot send from - one without a
   * paymaster adapter for Kohaku (the SDK refuses only after syncing), one not configured for
   * 0xBow. The pool is read from the entrypoint, so a replaced pool is caught. Returns the pool,
   * which the proved withdrawal must be from.
   */
  async #readWithdrawalPool(
    chainId: string,
    tokenAddress: string,
    broadcaster: PrivacyPoolsBroadcaster
  ): Promise<WithdrawalPool> {
    const config = getChainConfig(chainId)
    const provider = getChainProvider(this.#ctx.providers, chainId)
    const { poolAddress, maxRelayFeeBPS } = await readEntrypointAssetConfig({
      provider,
      entrypointAddress: config.entrypointAddress,
      assetAddress: toPrivacyPoolsAssetAddress(tokenAddress)
    })
    const poolKey = poolAddress.toLowerCase()
    const isSupported =
      broadcaster === 'kohaku' ? !!config.paymaster?.poolAdapters[poolKey] : !!config.pools[poolKey]

    if (!isSupported) {
      const symbol = getPrivacyPoolsAsset(BigInt(chainId), tokenAddress)?.symbol || 'this token'
      throw privacyPoolsErrors.withdrawalUnsupportedToken(symbol, poolAddress)
    }

    // A relayed withdrawal names its pool by scope, so it is checked against this pool's
    const scope =
      broadcaster === '0xbow' ? await readPrivacyPoolsPoolScope({ provider, poolAddress }) : null

    return { poolAddress, maxRelayFeeBPS, scope }
  }

  /**
   * Reads what a proved withdrawal does from its payload, checked against the request - see
   * `readPaymasterWithdrawal` and `readRelayedWithdrawal`. A relayer's offer that runs out before
   * the user could confirm it is refused, as the relayer would refuse it.
   */
  #readProvedWithdrawal({
    broadcaster,
    chainId,
    privateOp,
    pool,
    recipient,
    tokenAddress,
    amount
  }: {
    broadcaster: PrivacyPoolsBroadcaster
    chainId: string
    privateOp: PreparedPaymasterWithdrawal | PreparedRelayedWithdrawal
    pool: WithdrawalPool
    recipient: string
    tokenAddress: string
    amount: bigint
  }): ProvedWithdrawal {
    const { entrypointAddress, paymaster, relayers } = getChainConfig(chainId)

    // Only the asked-for form is accepted, so anything else means the SDK ignored the choice
    if (broadcaster === 'kohaku' && privateOp.mode === 'paymaster' && paymaster)
      return {
        broadcaster,
        privateOp,
        withdrawal: readPaymasterWithdrawal({
          withdrawal: privateOp.withdrawal,
          paymaster,
          poolAddress: pool.poolAddress,
          recipient,
          tokenAddress,
          amount
        })
      }

    if (
      broadcaster === '0xbow' &&
      privateOp.mode !== 'paymaster' &&
      relayers &&
      pool.scope !== null
    ) {
      const proved: ProvedWithdrawal = {
        broadcaster,
        privateOp,
        withdrawal: readRelayedWithdrawal({
          withdrawal: privateOp,
          relayers,
          entrypointAddress,
          poolScope: pool.scope,
          maxRelayFeeBPS: pool.maxRelayFeeBPS,
          recipient,
          tokenAddress,
          amount
        })
      }
      if (this.#isOfferRunningOut(proved)) throw privacyPoolsErrors.withdrawalOfferExpired()

      return proved
    }

    throw new Error('privacyPools: the withdrawal came back in an unsupported form')
  }

  /** Drops the unsent withdrawal, so its proof is not sent later at a stale gas price. */
  #discardPending() {
    this.#pendingWithdrawal = null
  }

  /**
   * Shows an `EmittableError`'s message, or `fallback` for SDK, bundler and chain errors. Also as a
   * toast, unless `level` is 'silent' because the UI shows the failed operation itself - the error
   * is reported either way.
   */
  #failOperation(
    operation: PrivacyPoolsOperation,
    error: any,
    fallback: string,
    level: 'major' | 'silent' = 'major'
  ) {
    const message = error instanceof EmittableError ? error.message : fallback

    this.#updateOperation({ ...operation, status: 'failed', error: message })
    this.#ctx.emitError({
      message,
      // Still a toast, but not reported: the network fee being too high is not a failure of ours
      level: error instanceof PrivacyPoolsFeeTooHighError ? 'expected' : level,
      error: toPrivacyPoolsSdkError(error, 'privacyPools: withdrawal failed')
    })
  }
}
