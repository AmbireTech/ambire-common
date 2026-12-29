import { Dapp } from '../../interfaces/dapp'
import { Hex } from '../../interfaces/hex'
import type { CowSwapOrderStruct } from '../../interfaces/swapAndBridge'

export enum AccountOpStatus {
  Pending = 'pending',
  BroadcastedButNotConfirmed = 'broadcasted-but-not-confirmed',
  Success = 'success',
  Failure = 'failure',
  Rejected = 'rejected',
  UnknownButPastNonce = 'unknown-but-past-nonce',
  BroadcastButStuck = 'broadcast-but-stuck',
  // use this status as representational in activity/history
  // only for non-atomic batches that have incompleted transactions
  PartiallyComplete = 'partially-complete'
}

export type CallTuple = [string | undefined, string, string]

export interface Call {
  id?: string
  /**
   * Omitted in case of contract deployment transactions
   */
  to?: string
  value: bigint
  data: string
  txnId?: Hex
  status?: AccountOpStatus
  blockNumber?: number
  blockHash?: string
  gasUsed?: string
  fee?: {
    inToken: string
    amount: bigint
  }
  validationError?: string
  dapp?: Dapp
  /**
   * Set when the call came over WalletConnect from an app that could not be confirmed to be the
   * website in `dapp` (see `isWcOriginUnverified`). Such a call gets none of that website's trust,
   * e.g. its catalog trust or the user's signing confirmation for it.
   */
  isDappOriginUnverified?: boolean
  dappPromiseId?: string
  activeRouteId?: string
  /**
   * Added for transfer requests, to keep track of the domain that was used to
   * resolve the recipient address. We store this address after the txn is confirmed
   * and then use it to warn the user if the ENS resolves to a different address in the future.
   */
  recipientDomain?: string
  /**
   * Added for CoW Swap pre-sign calls built by the wallet's swap. The calldata holds only the
   * order ID (a hash of the order), so the order is kept here for the humanizer, which shows it
   * only if it hashes to that same order ID.
   */
  cowSwapOrder?: CowSwapOrderStruct
}
