import { FunctionFragment, getAddress, Interface, ZeroAddress } from 'ethers'

import { SAFE_SENTINEL_OWNER } from '../../consts/safe'
import type { Call } from '../accountOp/types'

// Kept free of the Safe API and contract code (see `./safe`), as the UI loads it on start

const safeOwnerManagerInterface = new Interface([
  'function addOwnerWithThreshold(address owner, uint256 _threshold)',
  'function removeOwner(address prevOwner, address owner, uint256 _threshold)',
  'function changeThreshold(uint256 _threshold)',
  'function swapOwner(address prevOwner, address oldOwner, address newOwner)'
])

/** The selectors of the Safe functions that change its owners or its approvals needed */
const OWNER_CHANGE_SELECTORS = safeOwnerManagerInterface.fragments.flatMap((fragment) =>
  fragment instanceof FunctionFragment ? [fragment.selector] : []
)

/**
 * Whether the call changes the owners or the approvals needed of the Safe, e.g. one of
 * `getSafeOwnerChangeCalls`, or one made elsewhere, such as in the Safe app. A batch of them
 * made there (a multiSend) becomes these calls in its request, see `getSafeTxCalls`
 */
export function isSafeOwnerChangeCall(safeAddr: string, call: Pick<Call, 'to' | 'data'>): boolean {
  if (!call.to || call.to.toLowerCase() !== safeAddr.toLowerCase()) return false

  return OWNER_CHANGE_SELECTORS.includes(call.data.slice(0, 10).toLowerCase())
}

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

/** Whether Safe accepts the address as an owner: not the zero address or the one Safe uses internally */
export function isAllowedSafeOwner(owner: string): boolean {
  const normalizedOwner = owner.toLowerCase()

  return normalizedOwner !== ZeroAddress && normalizedOwner !== SAFE_SENTINEL_OWNER
}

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
  | { method: 'swapOwner'; args: [prevOwner: string, oldOwner: string, newOwner: string] }
  | { method: 'addOwnerWithThreshold'; args: [owner: string]; threshold: number }
  | { method: 'removeOwner'; args: [prevOwner: string, owner: string]; threshold: number }

/** The owner before the given one in the Safe's list, which Safe needs to take one out of it */
const getPrevOwner = (owners: string[], ownerIndex: number) =>
  ownerIndex === 0 ? SAFE_SENTINEL_OWNER : owners[ownerIndex - 1]!

/**
 * The calls a Safe makes to itself to change its owners and approvals needed on one network,
 * to be sent together in one transaction. Empty when nothing changes.
 *
 * An owner that goes is replaced by a new one in a single swap, while there are both. The new
 * owners left after that are added, keeping the approvals needed, so the Safe never has fewer
 * owners than approvals needed. Or the owners that go left after that are removed, lowering the
 * approvals needed only as far as the remaining owners require. As adding and removing an owner
 * both set the approvals needed, the last of them sets the new ones, so the user signs one
 * change less. Only when no owner is added or removed are the approvals needed set on their own.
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
  const swapsCount = Math.min(ownersToAdd.length, ownersToRemove.length)
  const toSafeCall = (data: string): Call => ({ to: getAddress(safeAddr), value: 0n, data })

  const steps: SafeOwnerStep[] = []
  // Kept as the Safe will have it after each call, as taking an owner out needs the owner
  // before it in the Safe's list
  let owners = [...current.owners]
  let { threshold } = current

  // A swap keeps the number of owners, so it never needs to change the approvals needed
  ownersToRemove.slice(0, swapsCount).forEach((oldOwner, index) => {
    const newOwner = ownersToAdd[index]!
    const ownerIndex = owners.findIndex((candidate) => isSameAddress(candidate, oldOwner))
    steps.push({
      method: 'swapOwner',
      args: [getPrevOwner(owners, ownerIndex), oldOwner, newOwner]
    })
    // Safe puts the new owner in the place of the old one
    owners = owners.map((owner, ownerAt) => (ownerAt === ownerIndex ? newOwner : owner))
  })

  ownersToAdd.slice(swapsCount).forEach((owner) => {
    steps.push({ method: 'addOwnerWithThreshold', args: [owner], threshold })
    // Safe puts a new owner at the start of its list
    owners = [owner, ...owners]
  })

  ownersToRemove.slice(swapsCount).forEach((owner) => {
    const ownerIndex = owners.findIndex((candidate) => isSameAddress(candidate, owner))
    const prevOwner = getPrevOwner(owners, ownerIndex)
    owners = owners.filter((_, index) => index !== ownerIndex)
    threshold = Math.min(threshold, owners.length)
    steps.push({ method: 'removeOwner', args: [prevOwner, owner], threshold })
  })

  // After the last add or remove the Safe has the new owners, so the new approvals needed
  // always fit. Swaps come first, so a last step that is a swap means there is none
  const lastStep = steps[steps.length - 1]
  if (lastStep && lastStep.method !== 'swapOwner') lastStep.threshold = next.threshold

  const ownerCalls = steps.map((step) => {
    const addresses = step.args.map((address) => getAddress(address))
    const args = step.method === 'swapOwner' ? addresses : [...addresses, step.threshold]

    return toSafeCall(safeOwnerManagerInterface.encodeFunctionData(step.method, args))
  })
  const isThresholdSetByOwnerCalls = !!lastStep && lastStep.method !== 'swapOwner'
  if (isThresholdSetByOwnerCalls || threshold === next.threshold) return ownerCalls

  return [
    ...ownerCalls,
    toSafeCall(safeOwnerManagerInterface.encodeFunctionData('changeThreshold', [next.threshold]))
  ]
}
