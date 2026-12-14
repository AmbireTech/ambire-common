import { RETRY_TO_INIT_ACCOUNT_OP_MSG } from '../../consts/signAccountOp/errorHandling'
import { BROADCAST_OPTIONS } from '../../libs/broadcast/broadcast'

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
