import { RETRY_TO_INIT_ACCOUNT_OP_MSG } from '../../consts/signAccountOp/errorHandling'
import { AccountOpStatus } from '../../libs/accountOp/types'
import { BROADCAST_OPTIONS } from '../../libs/broadcast/broadcast'

/** How often to check the Safe for the onchain approval of a smart account owner */
export const SAFE_OWNER_APPROVAL_CHECK_INTERVAL_MS = 3000

/** Time limit for one check of the Safe, so a stuck RPC can't hold up the next one */
export const SAFE_OWNER_APPROVAL_CHECK_TIMEOUT_MS = 15000

/** How long to wait for a sent approval of a smart account owner to be onchain */
export const SAFE_OWNER_APPROVAL_CONFIRMATION_TIMEOUT_MS = 3 * 60 * 1000

/** Statuses of a sent approval after which it will never be onchain */
export const FAILED_SAFE_OWNER_APPROVAL_STATUSES = [
  AccountOpStatus.Failure,
  AccountOpStatus.Rejected
]

/**
 * How many reestimates run at the normal interval before the loop slows down,
 * assuming the user left the request open without acting on it.
 */
export const REESTIMATES_BEFORE_SLOWING_DOWN = 10

/** Each slowed-down reestimate waits this much longer than the previous one. */
export const SLOWED_DOWN_REESTIMATE_STEP = 10000

/** After this many reestimates the loop gives up and stops refetching. */
export const MAX_REESTIMATES = 20

/** Shown when signing starts without the selected way of paying the fee */
export const MISSING_GAS_FEE_PAYMENT_MESSAGE = `Unable to sign the transaction. During the preparation step, required information about paying the gas fee was found missing. ${RETRY_TO_INIT_ACCOUNT_OP_MSG}`

/**
 * Broadcast options that build a raw transaction and sign it with the fee payer key.
 * The others (bundler, relayer) only submit what's already signed, without a key.
 */
export const RAW_TXN_BROADCAST_OPTIONS = [
  BROADCAST_OPTIONS.bySelf,
  BROADCAST_OPTIONS.bySelf7702,
  BROADCAST_OPTIONS.byOtherEOA,
  BROADCAST_OPTIONS.delegation
]
