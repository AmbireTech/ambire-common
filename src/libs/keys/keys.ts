import { Account, AccountId, AccountStates } from '../../interfaces/account'
import { Key, StoredKey } from '../../interfaces/keystore'
import { getSigningKeyAddrs } from '../../utils/accounts'

/**
 * The id of the saved recovery phrase a key was derived from, if any. Only internal keys can come
 * from one: a hardware wallet key's `meta` has no `fromSeedId`, and a PQ1 key's can't have one.
 */
export const getKeySeedId = (key: Key | StoredKey): string | undefined =>
  key.type === 'internal' ? key.meta.fromSeedId : undefined

export const DEFAULT_KEY_LABEL_PATTERN = /^Key (\d+)$/
export const getDefaultKeyLabel = (prevKeys: Key[], i: number) => {
  const number = prevKeys.length + i + 1

  return `Key ${number}`
}

export const getExistingKeyLabel = (keys: Key[], addr: string, accountPickerType?: Key['type']) => {
  let key: Key | undefined
  if (accountPickerType) {
    key = keys.find((k) => k.addr === addr && k.type === accountPickerType)
  } else {
    key = keys.find((k) => k.addr === addr)
  }
  return key?.label
}

/** How many imported keys sign for the account, see `getSigningKeyAddrs` */
export const getAccountKeysCount = ({
  accountAddr,
  accounts,
  keys,
  accountStates
}: {
  accountAddr: AccountId
  accounts: Account[]
  keys: Key[]
  /** As a Safe's owners can change after it's created */
  accountStates: AccountStates
}) => {
  const account = accounts.find((x) => x.addr === accountAddr)
  if (!account) return 0

  const signingKeyAddrs = getSigningKeyAddrs(account, accountStates[account.addr])

  return keys.filter((x) => signingKeyAddrs.includes(x.addr)).length
}

/**
 * The addresses of the keys that sign for an account, in lower case. They include the signers
 * read from the blockchain, as a Safe can get owners after it is imported.
 */
const getAccountKeyAddrs = (account: Account, accountStates: AccountStates): string[] => {
  const onchainKeyAddrs = Object.values(accountStates[account.addr] || {}).flatMap(
    (state) => state.associatedKeys
  )

  return [account.addr, ...account.associatedKeys, ...onchainKeyAddrs].map((keyAddr) =>
    keyAddr.toLowerCase()
  )
}

/**
 * Tells what removing an account does to its keys. A key is deleted with the account only when
 * no other account signs with it, and `accountsSharingKeys` lists the accounts that keep the rest.
 */
export const getAccountRemovalKeys = <T extends Pick<Key, 'addr'>>({
  account,
  accounts,
  accountStates,
  keys
}: {
  account: Account
  accounts: Account[]
  accountStates: AccountStates
  keys: T[]
}): { keysToRemove: T[]; accountsSharingKeys: Account[] } => {
  const accountKeyAddrs = new Set(getAccountKeyAddrs(account, accountStates))
  const accountKeys = keys.filter((key) => accountKeyAddrs.has(key.addr.toLowerCase()))
  const importedKeyAddrs = new Set(accountKeys.map((key) => key.addr.toLowerCase()))
  const otherAccounts = accounts.filter((acc) => acc.addr !== account.addr)

  const sharedKeyAddrs = new Set<string>()
  const accountsSharingKeys = otherAccounts.filter((otherAccount) => {
    const sharedAddrs = getAccountKeyAddrs(otherAccount, accountStates).filter((keyAddr) =>
      importedKeyAddrs.has(keyAddr)
    )
    sharedAddrs.forEach((keyAddr) => sharedKeyAddrs.add(keyAddr))

    return sharedAddrs.length > 0
  })

  return {
    keysToRemove: accountKeys.filter((key) => !sharedKeyAddrs.has(key.addr.toLowerCase())),
    accountsSharingKeys
  }
}
