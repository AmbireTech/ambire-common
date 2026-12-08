import { getAddress, Interface } from 'ethers'

import { SAFE_SENTINEL_OWNER } from '../../consts/safe'
import { Call } from '../accountOp/types'
import { isAllowedSafeOwner } from './safe'

const safeOwnerManagerInterface = new Interface([
  'function addOwnerWithThreshold(address owner, uint256 _threshold)',
  'function removeOwner(address prevOwner, address owner, uint256 _threshold)',
  'function changeThreshold(uint256 _threshold)'
])

/** The owners and the approvals needed of a Safe on one network, as read from it */
export type SafeOwnerSetup = {
  /** In the order the Safe returns them (`getOwners`), which removing an owner depends on */
  owners: string[]
  threshold: number
}

/** The networks a Safe is active on with the same owners and approvals needed */
export type SafeOwnerGroup = SafeOwnerSetup & { chainIds: bigint[] }

/** The state of a Safe on one network that `getSafeOwnerGroups` needs */
export type SafeOwnerNetworkState = SafeOwnerSetup & { chainId: bigint; isDeployed: boolean }

const isSameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

const getGroupKey = ({ owners, threshold }: SafeOwnerSetup) =>
  `${threshold}:${owners
    .map((owner) => owner.toLowerCase())
    .sort()
    .join(',')}`

/**
 * Groups the networks a Safe is active on by their owners and approvals needed. Two networks
 * are in the same group when they have the same owners, in any order, and the same number of
 * approvals needed. Networks the Safe is not active on yet are left out, as they can't be
 * changed before they are activated. The group active on the most networks comes first and
 * the networks keep the order they are passed in.
 */
export function getSafeOwnerGroups(networkStates: SafeOwnerNetworkState[]): SafeOwnerGroup[] {
  const groupsByKey = new Map<string, SafeOwnerGroup>()

  networkStates.forEach(({ chainId, isDeployed, owners, threshold }) => {
    if (!isDeployed || !owners.length) return

    const key = getGroupKey({ owners, threshold })
    const group = groupsByKey.get(key)
    if (group) {
      group.chainIds.push(chainId)
      return
    }

    groupsByKey.set(key, { owners, threshold, chainIds: [chainId] })
  })

  return [...groupsByKey.values()].sort((a, b) => b.chainIds.length - a.chainIds.length)
}

/**
 * Checks the owners and the approvals needed a Safe is about to be changed to.
 * Throws an error the user can read when Safe would refuse them.
 */
export function validateSafeOwnerSetup(safeAddr: string, { owners, threshold }: SafeOwnerSetup) {
  if (!owners.length) throw new Error('A Safe account needs at least one owner.')
  if (new Set(owners.map((owner) => owner.toLowerCase())).size !== owners.length) {
    throw new Error('Each Safe account owner can be added only once.')
  }
  if (!owners.every(isAllowedSafeOwner)) {
    throw new Error('This address cannot be an owner of a Safe account.')
  }
  if (owners.some((owner) => isSameAddress(owner, safeAddr))) {
    throw new Error('A Safe account cannot be its own owner.')
  }
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > owners.length) {
    throw new Error(
      'The number of required confirmations must be between one and the number of owners.'
    )
  }
}

/** One owner change, with the arguments of the Safe function that makes it */
type SafeOwnerStep =
  | { method: 'addOwnerWithThreshold'; args: [owner: string]; threshold: number }
  | { method: 'removeOwner'; args: [prevOwner: string, owner: string]; threshold: number }

/**
 * The calls a Safe makes to itself to change its owners and approvals needed on one network,
 * to be sent together in one transaction. Empty when nothing changes.
 *
 * New owners are added first, keeping the approvals needed, so the Safe never has fewer owners
 * than approvals needed. Then the owners that go are removed, lowering the approvals needed
 * only as far as the remaining owners require. As adding and removing an owner both set the
 * approvals needed, the last of them sets the new ones, so the user signs one change less.
 * Only when no owner changes are the approvals needed set on their own.
 */
export function getSafeOwnerChangeCalls({
  safeAddr,
  current,
  next
}: {
  safeAddr: string
  /** The owners and approvals needed of the Safe on this network now */
  current: SafeOwnerSetup
  next: SafeOwnerSetup
}): Call[] {
  validateSafeOwnerSetup(safeAddr, next)

  const ownersToAdd = next.owners.filter(
    (owner) => !current.owners.some((currentOwner) => isSameAddress(currentOwner, owner))
  )
  const ownersToRemove = current.owners.filter(
    (currentOwner) => !next.owners.some((owner) => isSameAddress(owner, currentOwner))
  )
  const toSafeCall = (data: string): Call => ({ to: getAddress(safeAddr), value: 0n, data })

  const steps: SafeOwnerStep[] = []
  // Kept as the Safe will have it after each call, as removing an owner needs the owner before
  // it in the Safe's list
  let owners = [...current.owners]
  let { threshold } = current

  ownersToAdd.forEach((owner) => {
    steps.push({ method: 'addOwnerWithThreshold', args: [owner], threshold })
    // Safe puts a new owner at the start of its list
    owners = [owner, ...owners]
  })

  ownersToRemove.forEach((owner) => {
    const ownerIndex = owners.findIndex((candidate) => isSameAddress(candidate, owner))
    const prevOwner = ownerIndex === 0 ? SAFE_SENTINEL_OWNER : owners[ownerIndex - 1]!
    owners = owners.filter((_, index) => index !== ownerIndex)
    threshold = Math.min(threshold, owners.length)
    steps.push({ method: 'removeOwner', args: [prevOwner, owner], threshold })
  })

  if (!steps.length) {
    if (threshold === next.threshold) return []

    return [
      toSafeCall(safeOwnerManagerInterface.encodeFunctionData('changeThreshold', [next.threshold]))
    ]
  }

  // After the last step the Safe has the new owners, so the new approvals needed always fit
  steps[steps.length - 1]!.threshold = next.threshold

  return steps.map(({ method, args, threshold: stepThreshold }) =>
    toSafeCall(
      safeOwnerManagerInterface.encodeFunctionData(method, [
        ...args.map((address) => getAddress(address)),
        stepThreshold
      ])
    )
  )
}
