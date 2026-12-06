import type { PPv1NoteUnavailableReason } from '@kohaku-eth/privacy-pools'
import { formatUnits } from 'ethers'

import EmittableError from '../../classes/EmittableError'
import { PRIVACY_POOLS_DEPOSITS_PAUSED_MESSAGE } from '../../consts/privacyPools'

/** A refusal the user can act on. `reason` is logged, never shown. */
const expectedError = (message: string, reason: string) =>
  new EmittableError({ message, level: 'expected', error: new Error(`privacyPools: ${reason}`) })

/** An unexpected failure, keeping what caused it. `reason` stands in when that is not an `Error`. */
const majorError = (message: string, cause: unknown, reason: string) =>
  new EmittableError({
    message,
    level: 'major',
    error: cause instanceof Error ? cause : new Error(`privacyPools: ${reason}`)
  })

type DepositAsset = { decimals: number; symbol: string }

/**
 * A transfer refused as the network fee is too high for its amount. Shown as a toast, but not
 * reported, as nothing went wrong.
 */
export class PrivacyPoolsFeeTooHighError extends EmittableError {}

/**
 * Added on top of the least amount to send that is suggested, in percent: the network fee moves
 * before the user sends again, and through 0xBow the relayer's fee also has a share that grows with
 * the amount (see `PrivacyPoolsRelayedWithdrawal.serviceFee`).
 */
const MIN_AMOUNT_BUFFER_PERCENT = 10n

/** How many leading digits a minimum amount to send is shown with. */
const MIN_AMOUNT_SIGNIFICANT_DIGITS = 3

/**
 * Rounds `amount` up to its leading `MIN_AMOUNT_SIGNIFICANT_DIGITS` digits, so a minimum to send
 * reads short and still covers what it must.
 */
const roundUpToSignificantDigits = (amount: bigint) => {
  const extraDigits = amount.toString().length - MIN_AMOUNT_SIGNIFICANT_DIGITS
  if (extraDigits <= 0) return amount

  const unit = 10n ** BigInt(extraDigits)

  return ((amount + unit - 1n) / unit) * unit
}

/**
 * What the user reads when the fee is too high, with the least amount to send if it is known. Not
 * "fees are high right now": a small amount is refused at usual fees too.
 */
const getFeeTooHighMessage = (minAmount: bigint | null, asset: DepositAsset | undefined) => {
  if (minAmount === null || !asset)
    return 'The network fee is too high for this amount. Try a larger amount, or try again when fees are lower.'

  const bufferedMinAmount = (minAmount * (100n + MIN_AMOUNT_BUFFER_PERCENT)) / 100n
  const shownMinAmount = formatUnits(roundUpToSignificantDigits(bufferedMinAmount), asset.decimals)

  return `The network fee is too high for this amount. Send at least ${shownMinAmount} ${asset.symbol}, or try again when fees are lower.`
}

/**
 * The errors Privacy Pools actions throw, in one place so what the user reads can be reviewed
 * together. Every message must make sense to someone who knows nothing about how it works.
 */
export const privacyPoolsErrors = {
  // Availability of the selected account
  noAccountSelected: () =>
    expectedError(
      'Please select a Privacy Pools account first.',
      'no Privacy Pools account selected'
    ),
  noSupportedNetwork: () =>
    expectedError(
      'Privacy Pools is not available on any of the networks you have added.',
      'no supported network'
    ),
  locked: () => expectedError('Please unlock your wallet to use Privacy Pools.', 'keystore locked'),
  unavailableForAccount: () =>
    expectedError('Privacy Pools is not available for this account.', 'no seed id'),
  passphraseNeeded: () =>
    expectedError(
      'This Privacy Pools account needs its passphrase again. Remove it and add it again with the passphrase - your funds stay where they are.',
      'no readable key and the passphrase is not saved'
    ),

  // Accounts
  seedRemoved: (seedId: string) =>
    expectedError('This recovery phrase is no longer in your wallet.', `no stored seed ${seedId}`),
  accountExists: (seedId: string) =>
    expectedError(
      'This recovery phrase already has a Privacy Pools account.',
      `seed ${seedId} already has an account`
    ),

  // Deposits
  depositsPaused: () => expectedError(PRIVACY_POOLS_DEPOSITS_PAUSED_MESSAGE, 'deposits paused'),
  depositAccountRemoved: (seedId: string) =>
    expectedError(
      'This Privacy Pools account is no longer in your wallet.',
      `no account for seed ${seedId}`
    ),
  depositLocked: () =>
    expectedError(
      'Please unlock your wallet to send to a Privacy Pools account.',
      'keystore locked'
    ),
  depositUnsupportedNetwork: (chainId: string) =>
    expectedError(
      'Privacy Pools accounts cannot receive funds on this network.',
      `unsupported chain ${chainId}`
    ),
  depositUnsupportedToken: (tokenAddress: string, chainId: string) =>
    expectedError(
      'This token cannot be sent to a Privacy Pools account.',
      `unsupported asset ${tokenAddress} on chain ${chainId}`
    ),
  depositAboveMaximum: (maxDeposit: bigint, { decimals, symbol }: DepositAsset) =>
    expectedError(
      `A Privacy Pools account accepts at most ${formatUnits(maxDeposit, decimals)} ${symbol} at a time.`,
      'deposit above the operator ceiling'
    ),
  depositBelowMinimum: (minimumDeposit: bigint, { decimals, symbol }: DepositAsset) =>
    expectedError(
      `A Privacy Pools account accepts at least ${formatUnits(minimumDeposit, decimals)} ${symbol} at a time.`,
      'deposit below the entrypoint minimum'
    ),
  depositUnsupportedPool: (symbol: string, poolAddress: string) =>
    expectedError(
      `Sending ${symbol} to a Privacy Pools account is not supported yet.`,
      `pool ${poolAddress} cannot be sent from`
    ),
  depositAwaitingChain: () =>
    expectedError(
      'Your previous transfer to this Privacy Pools account is still being confirmed. Please try again once it is.',
      'the next precommitment is still in a pending deposit'
    ),
  depositAssetConfigReadFailed: (cause: unknown) =>
    majorError(
      'Could not check what Privacy Pools accepts for this token. Please try again.',
      cause,
      'asset config read failed'
    ),
  depositPreparationFailed: (cause: unknown) =>
    majorError(
      'Could not prepare the transfer to this Privacy Pools account. Please try again.',
      cause,
      'deposit preparation failed'
    ),

  // Withdrawals
  withdrawalUnsupportedNetwork: (chainId: string, broadcaster: string) =>
    expectedError(
      'Sending from a Privacy Pools account is not available on this network yet.',
      `no ${broadcaster} broadcaster configured for chain ${chainId}`
    ),
  withdrawalUnsupportedToken: (symbol: string, poolAddress: string) =>
    expectedError(
      `Sending ${symbol} from a Privacy Pools account is not supported yet.`,
      `pool ${poolAddress} cannot be sent from`
    ),
  withdrawalBundlerOptedOut: () =>
    expectedError(
      'Sending from a Privacy Pools account needs "ERC-4337 smart account features", which you turned off. Turn it on in Settings > Privacy opt-outs to send.',
      'the user opted out of ERC-4337'
    ),
  withdrawalInvalidRecipient: () =>
    expectedError('Please enter a valid address to send to.', 'invalid withdrawal recipient'),
  withdrawalInFlight: () =>
    expectedError(
      'Another transfer from a Privacy Pools account is still in progress. Please wait for it to finish.',
      'a withdrawal is already in flight'
    ),
  // Only the SDK's reason, never its error: that names the note's label and balance, which link
  // the withdrawal to its deposit if they reach a log or a crash report
  withdrawalDepositUnavailable: (sdkReason?: PPv1NoteUnavailableReason) =>
    expectedError(
      'This deposit does not have enough left for this amount. Please send less, or pick another deposit.',
      sdkReason
        ? `the SDK cannot spend the chosen note (${sdkReason})`
        : 'the chosen note is missing, not approved or too small'
    ),
  withdrawalDepositBusy: () =>
    expectedError(
      'Your previous transfer from this deposit is still being confirmed. Please try again once it is.',
      'a withdrawal from this note is not in the notes yet'
    ),
  withdrawalRelayersUnavailable: (sdkError: Error) =>
    new EmittableError({
      message:
        'The 0xBow relayers could not take this transfer right now. Please try again in a moment, or choose Kohaku in the send settings.',
      level: 'expected',
      error: sdkError
    }),
  // Through 0xBow, the relayers asked more than the pool lets them keep; through Kohaku, the most
  // the network fee may cost is more than the amount. Expected, so not reported
  withdrawalFeeTooHigh: (cause: Error, minAmount: bigint | null, asset: DepositAsset | undefined) =>
    new PrivacyPoolsFeeTooHighError({
      message: getFeeTooHighMessage(minAmount, asset),
      level: 'expected',
      error: cause
    }),
  // Major: a payload that does not match the request means a faulty or malicious relayer, or an
  // SDK bug. Trying again likely reaches the same relayer, so it points to Kohaku, which does not
  // go through one
  withdrawalRelayerMismatch: (cause: Error) =>
    majorError(
      "The 0xBow relayers sent back a transfer that doesn't match what you asked for, so nothing was sent. Please choose Kohaku in the send settings, or try again later.",
      cause,
      'the relayed withdrawal does not match the request'
    ),
  withdrawalOfferExpired: () =>
    expectedError(
      'The fee quote for this transfer expired before it could be sent. Nothing left your account - please try again.',
      'the relayer quote expired while proving'
    ),
  withdrawalNotAccepted: (sdkError: Error) =>
    new EmittableError({
      message: 'The transfer was not sent, so nothing left your account. Please try again.',
      level: 'expected',
      error: sdkError
    }),
  withdrawalReverted: (sdkError: Error) =>
    majorError(
      'The transfer did not go through. Please check your balance before you send it again.',
      sdkError,
      'the withdrawal userOp reverted'
    ),
  withdrawalNotReady: () =>
    expectedError('There is no transfer ready to send.', 'no prepared withdrawal'),

  // Rage quit
  ragequitDepositNotFound: () =>
    expectedError(
      'This deposit can no longer be taken back. It may have been verified or taken back already.',
      'no pending note with that label'
    ),
  ragequitDepositVerified: () =>
    expectedError(
      'This deposit was just verified, so it can now be sent privately. Use Send to move it.',
      'the note was approved while its ragequit was proved'
    ),
  ragequitDepositsReadFailed: (cause: unknown) =>
    majorError(
      'Could not load your deposits that are being verified. Please try again.',
      cause,
      'listing the pending deposits failed'
    ),
  poolStatsReadFailed: (cause: unknown) =>
    new EmittableError({
      // Shown in place of the numbers, so not as a toast
      message: 'Could not load the numbers of this pool.',
      level: 'silent',
      error:
        cause instanceof Error ? cause : new Error('privacyPools: reading the pool stats failed')
    }),
  fingerprintCheckFailed: (cause: unknown) =>
    new EmittableError({
      // The transfer's privacy shows as not checked instead, so not as a toast
      message: 'Could not check which deposits were made with Ambire.',
      level: 'silent',
      error:
        cause instanceof Error ? cause : new Error('privacyPools: checking the depositors failed')
    }),
  ragequitPreparationFailed: (cause: unknown) =>
    majorError(
      'Could not prepare taking back this deposit. Please try again.',
      cause,
      'ragequit preparation failed'
    ),
  ragequitDepositorNotInWallet: () =>
    expectedError(
      'This deposit was made from an account that is not in your wallet. Add that account to take the deposit back.',
      'the depositor is not a wallet account'
    ),
  ragequitDepositorStateLoadFailed: (cause: unknown) =>
    majorError(
      'Could not load the account this deposit was made from. Please try again.',
      cause,
      "loading the depositor's account state failed"
    ),
  ragequitDepositorStateUnavailable: () =>
    expectedError(
      'Could not load the account this deposit was made from. Please try again.',
      "the depositor's network or account state is unavailable"
    ),
  ragequitDepositorViewOnly: () =>
    expectedError(
      'This deposit was made from an account you can only view. Import its key to take the deposit back.',
      'the depositor is view-only'
    )
}
