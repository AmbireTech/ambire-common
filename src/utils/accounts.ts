import type { Account, AccountStates } from '../interfaces/account'
import type { Key } from '../interfaces/keystore'

const getIsViewOnly = (keys: Key[], accountKeys: string[]) => {
  return keys.every((k) => !accountKeys.includes(k.addr))
}

/**
 * Whether an account controlled by `accountKeys` can pay the fee of another
 * account's transaction, which it does with a plain transaction of its own:
 * one of its imported keys must be able to sign one. A PQ1 key can't: it
 * belongs to a smart-contract wallet that sends only its own transactions,
 * as UserOperations (see `KeystoreSignerInterface.broadcastAccountOp`).
 */
const canPayFeeForOtherAccounts = (keys: Key[], accountKeys: string[]) =>
  keys.some((k) => k.type !== 'pq1' && accountKeys.includes(k.addr))

/**
 * The addresses of the keys that sign for an account, as read from each network, as they can
 * change there (a Safe's owners, the keys of an Ambire v1 account, and more with key rotation).
 * The `associatedKeys` saved with the account stand in until its states are read.
 * A Safe that isn't active on a network yet is created there with the owners it was created
 * with, its `associatedKeys`, so they sign there. They're never updated, as activating the Safe
 * on another network needs them.
 */
const getSigningKeyAddrs = (
  account: Pick<Account, 'associatedKeys' | 'safeCreation'>,
  /** The account's states by network, `AccountsController.accountStates[account.addr]` */
  accountNetworkStates: AccountStates[string] | null | undefined
): string[] => {
  const networkStates = Object.values(accountNetworkStates || {})
  if (!networkStates.length) return account.associatedKeys

  const keyAddrs = networkStates.flatMap((networkState) =>
    !networkState.isDeployed && !!account.safeCreation
      ? account.associatedKeys
      : networkState.associatedKeys
  )

  return [...new Set(keyAddrs)]
}

export { canPayFeeForOtherAccounts, getIsViewOnly, getSigningKeyAddrs }
