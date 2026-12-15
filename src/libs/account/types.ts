import { AccountOnchainState } from '../../interfaces/account'
import { Key } from '../../interfaces/keystore'
import type { TypedMessageUserRequest } from '../../interfaces/userRequest'
import { AccountOp } from '../accountOp/accountOp'
import { UserOperation } from '../userOperation/types'

/**
 * What the account's key signs to authorize a userOp, and how the signature is
 * wrapped so the account contract accepts it
 */
export type UserOpSigningData = {
  typedData: TypedMessageUserRequest['meta']['params']
  wrapSignature: (signature: string) => string
}

/** The inputs that decide what the account's key signs for a userOp */
export type UserOpSigningDataParams = {
  userOp: UserOperation
  accountOp: AccountOp
  /**
   * The latest onchain state, read right before signing. It can be newer than the
   * one the account was created with, e.g. when the EOA got delegated in the meantime
   */
  accountState: AccountOnchainState
  /** The keys of the account, used to tell which contract a 7702 EOA delegates to */
  accountKeys: Key[]
}
