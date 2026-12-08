/**
 * Thrown by the accounts that never send a userOp, so signing one by mistake fails right
 * away instead of producing a signature the account contract rejects
 */
export const USER_OP_SIGNING_NOT_SUPPORTED_MESSAGE =
  'This account cannot sign this kind of transaction. Please try again or choose another way to pay the fee.'
