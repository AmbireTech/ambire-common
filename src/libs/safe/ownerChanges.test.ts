import { getAddress, Interface, ZeroAddress } from 'ethers'

import { describe, expect, test } from '@jest/globals'

import { SAFE_SENTINEL_OWNER } from '../../consts/safe'
import { Call } from '../accountOp/types'
import {
  getSafeOwnerChangeCalls,
  getSafeOwnerGroups,
  isSafeOwnerChangeCall,
  SafeOwnerSetup,
  validateSafeOwnerSetup
} from './ownerChanges'

const SAFE_ADDR = getAddress('0x1111111111111111111111111111111111111111')
const OWNER_A = getAddress('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
const OWNER_B = getAddress('0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
const OWNER_C = getAddress('0xcccccccccccccccccccccccccccccccccccccccc')
const OWNER_D = getAddress('0xdddddddddddddddddddddddddddddddddddddddd')
const OWNER_E = getAddress('0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')

const safeInterface = new Interface([
  'function addOwnerWithThreshold(address owner, uint256 _threshold)',
  'function removeOwner(address prevOwner, address owner, uint256 _threshold)',
  'function changeThreshold(uint256 _threshold)',
  'function swapOwner(address prevOwner, address oldOwner, address newOwner)'
])

/** The calls as `[name, ...args]`, with addresses checksummed and numbers as numbers */
const decode = (calls: Call[]) =>
  calls.map((call) => {
    const parsed = safeInterface.parseTransaction({ data: call.data })!
    return [
      parsed.name,
      ...parsed.args.map((arg) => (typeof arg === 'bigint' ? Number(arg) : getAddress(arg)))
    ]
  })

/**
 * Applies the calls the way the Safe contract does, with its checks, so a test can tell the
 * calls would go through and end with the expected owners
 */
const applyLikeSafe = (start: SafeOwnerSetup, calls: Call[]): SafeOwnerSetup => {
  let owners = [...start.owners]
  let { threshold } = start

  const changeThreshold = (next: number) => {
    if (next > owners.length) throw new Error('GS201')
    if (next < 1) throw new Error('GS202')
    threshold = next
  }

  decode(calls).forEach(([name, ...args]) => {
    if (name === 'addOwnerWithThreshold') {
      const [owner, next] = args as [string, number]
      if (owners.includes(owner)) throw new Error('GS204')
      owners = [owner, ...owners]
      if (threshold !== next) changeThreshold(next)
    }
    if (name === 'removeOwner') {
      const [prevOwner, owner, next] = args as [string, string, number]
      if (owners.length - 1 < next) throw new Error('GS201')
      const index = owners.indexOf(owner)
      const expectedPrev = index === 0 ? getAddress(SAFE_SENTINEL_OWNER) : owners[index - 1]
      if (index === -1 || prevOwner !== expectedPrev) throw new Error('GS205')
      owners = owners.filter((candidate) => candidate !== owner)
      if (threshold !== next) changeThreshold(next)
    }
    if (name === 'swapOwner') {
      const [prevOwner, oldOwner, newOwner] = args as [string, string, string]
      if (owners.includes(newOwner)) throw new Error('GS204')
      const index = owners.indexOf(oldOwner)
      const expectedPrev = index === 0 ? getAddress(SAFE_SENTINEL_OWNER) : owners[index - 1]
      if (index === -1 || prevOwner !== expectedPrev) throw new Error('GS205')
      owners = owners.map((owner) => (owner === oldOwner ? newOwner : owner))
    }
    if (name === 'changeThreshold') changeThreshold(args[0] as number)
  })

  return { owners, threshold }
}

describe('getSafeOwnerChangeCalls', () => {
  test('returns no calls when nothing changes', () => {
    const current = { owners: [OWNER_A, OWNER_B], threshold: 2 }
    expect(getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next: current })).toEqual([])
  })

  test('treats owners in another order or letter case as unchanged', () => {
    const calls = getSafeOwnerChangeCalls({
      safeAddr: SAFE_ADDR,
      current: { owners: [OWNER_A, OWNER_B], threshold: 2 },
      next: { owners: [OWNER_B.toLowerCase(), OWNER_A], threshold: 2 }
    })
    expect(calls).toEqual([])
  })

  test('every call is a call of the Safe to itself with no value', () => {
    const calls = getSafeOwnerChangeCalls({
      safeAddr: SAFE_ADDR.toLowerCase(),
      current: { owners: [OWNER_A, OWNER_B], threshold: 1 },
      next: { owners: [OWNER_A, OWNER_C], threshold: 2 }
    })
    expect(calls.length).toBeGreaterThan(0)
    calls.forEach((call) => {
      expect(call.to).toBe(SAFE_ADDR)
      expect(call.value).toBe(0n)
    })
  })

  test('adds an owner keeping the approvals needed', () => {
    const current = { owners: [OWNER_A, OWNER_B], threshold: 2 }
    const next = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 2 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(decode(calls)).toEqual([['addOwnerWithThreshold', OWNER_C, 2]])
    expect(applyLikeSafe(current, calls).threshold).toBe(2)
  })

  test('adds an owner and raises the approvals needed', () => {
    const current = { owners: [OWNER_A, OWNER_B], threshold: 2 }
    const next = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 3 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    // Adding the owner sets the new approvals needed, without a separate change
    expect(decode(calls)).toEqual([['addOwnerWithThreshold', OWNER_C, 3]])
    expect(applyLikeSafe(current, calls)).toEqual({
      owners: [OWNER_C, OWNER_A, OWNER_B],
      threshold: 3
    })
  })

  test('adds several owners and sets the new approvals needed only with the last one', () => {
    const current = { owners: [OWNER_A], threshold: 1 }
    const next = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 3 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    // Setting 3 with the first one would leave the Safe with 2 owners and 3 approvals needed
    expect(decode(calls)).toEqual([
      ['addOwnerWithThreshold', OWNER_B, 1],
      ['addOwnerWithThreshold', OWNER_C, 3]
    ])
    expect(applyLikeSafe(current, calls)).toEqual({
      owners: [OWNER_C, OWNER_B, OWNER_A],
      threshold: 3
    })
  })

  test('adds an owner and lowers the approvals needed in one call', () => {
    const current = { owners: [OWNER_A, OWNER_B], threshold: 2 }
    const next = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 1 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(decode(calls)).toEqual([['addOwnerWithThreshold', OWNER_C, 1]])
    expect(applyLikeSafe(current, calls).threshold).toBe(1)
  })

  test('replaces an owner and raises the approvals needed, which a swap keeps', () => {
    const current = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 1 }
    const next = { owners: [OWNER_B, OWNER_C, OWNER_D], threshold: 3 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(decode(calls)).toEqual([
      ['swapOwner', getAddress(SAFE_SENTINEL_OWNER), OWNER_A, OWNER_D],
      ['changeThreshold', 3]
    ])
    expect(applyLikeSafe(current, calls)).toEqual({
      owners: [OWNER_D, OWNER_B, OWNER_C],
      threshold: 3
    })
  })

  test('replaces an owner and adds one more, which sets the new approvals needed', () => {
    const current = { owners: [OWNER_A, OWNER_B], threshold: 1 }
    const next = { owners: [OWNER_B, OWNER_C, OWNER_D], threshold: 3 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(decode(calls)).toEqual([
      ['swapOwner', getAddress(SAFE_SENTINEL_OWNER), OWNER_A, OWNER_C],
      ['addOwnerWithThreshold', OWNER_D, 3]
    ])
    expect(applyLikeSafe(current, calls)).toEqual({
      owners: [OWNER_D, OWNER_C, OWNER_B],
      threshold: 3
    })
  })

  test('replaces an owner and removes one more, which sets the new approvals needed', () => {
    const current = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 3 }
    const next = { owners: [OWNER_B, OWNER_D], threshold: 1 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(decode(calls)).toEqual([
      ['swapOwner', getAddress(SAFE_SENTINEL_OWNER), OWNER_A, OWNER_D],
      ['removeOwner', OWNER_B, OWNER_C, 1]
    ])
    expect(applyLikeSafe(current, calls)).toEqual({ owners: [OWNER_D, OWNER_B], threshold: 1 })
  })

  test('removes the first owner of the list with the list start as the owner before it', () => {
    const current = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 2 }
    const next = { owners: [OWNER_B, OWNER_C], threshold: 2 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(decode(calls)).toEqual([['removeOwner', getAddress(SAFE_SENTINEL_OWNER), OWNER_A, 2]])
    expect(applyLikeSafe(current, calls)).toEqual(next)
  })

  test('removes an owner from the middle of the list using the owner before it', () => {
    const current = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 2 }
    const next = { owners: [OWNER_A, OWNER_C], threshold: 2 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(decode(calls)).toEqual([['removeOwner', OWNER_A, OWNER_B, 2]])
    expect(applyLikeSafe(current, calls)).toEqual(next)
  })

  test('lowers the approvals needed when removing an owner leaves fewer owners', () => {
    const current = { owners: [OWNER_A, OWNER_B], threshold: 2 }
    const next = { owners: [OWNER_A], threshold: 1 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(decode(calls)).toEqual([['removeOwner', OWNER_A, OWNER_B, 1]])
    expect(applyLikeSafe(current, calls)).toEqual(next)
  })

  test('replaces an owner with a single swap, keeping the approvals needed', () => {
    const current = { owners: [OWNER_A, OWNER_B], threshold: 2 }
    const next = { owners: [OWNER_B, OWNER_C], threshold: 2 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    // OWNER_C takes the place of OWNER_A, the first owner, so the list start is before it
    expect(decode(calls)).toEqual([
      ['swapOwner', getAddress(SAFE_SENTINEL_OWNER), OWNER_A, OWNER_C]
    ])
    expect(applyLikeSafe(current, calls)).toEqual({ owners: [OWNER_C, OWNER_B], threshold: 2 })
  })

  test('replaces an owner from the middle of the list using the owner before it', () => {
    const current = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 2 }
    const next = { owners: [OWNER_A, OWNER_D, OWNER_C], threshold: 2 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(decode(calls)).toEqual([['swapOwner', OWNER_A, OWNER_B, OWNER_D]])
    expect(applyLikeSafe(current, calls)).toEqual(next)
  })

  test('replaces every owner with one swap each, the next one after the one before', () => {
    const current = { owners: [OWNER_A, OWNER_B], threshold: 2 }
    const next = { owners: [OWNER_C, OWNER_D], threshold: 2 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    // OWNER_B comes after OWNER_C once the first swap put OWNER_C in place of OWNER_A
    expect(decode(calls)).toEqual([
      ['swapOwner', getAddress(SAFE_SENTINEL_OWNER), OWNER_A, OWNER_C],
      ['swapOwner', OWNER_C, OWNER_B, OWNER_D]
    ])
    expect(applyLikeSafe(current, calls)).toEqual(next)
  })

  test('replaces some owners and lowers the approvals needed with one call less', () => {
    const current = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 3 }
    const next = { owners: [OWNER_D, OWNER_E, OWNER_C], threshold: 2 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(decode(calls).map(([name]) => name)).toEqual([
      'swapOwner',
      'swapOwner',
      'changeThreshold'
    ])
    expect(applyLikeSafe(current, calls)).toEqual(next)
  })

  test('removes several owners and lowers the approvals needed in steps', () => {
    const current = { owners: [OWNER_A, OWNER_B, OWNER_C, OWNER_D], threshold: 4 }
    const next = { owners: [OWNER_D], threshold: 1 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(applyLikeSafe(current, calls)).toEqual(next)
    // The last removal sets the approvals needed, so no separate change is needed
    expect(decode(calls).some(([name]) => name === 'changeThreshold')).toBe(false)
    expect(decode(calls)).toHaveLength(3)
  })

  test('only changes the approvals needed when the owners stay', () => {
    const current = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 3 }
    const next = { owners: [OWNER_C, OWNER_A, OWNER_B], threshold: 1 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(decode(calls)).toEqual([['changeThreshold', 1]])
  })

  test('raises the approvals needed after removing an owner', () => {
    const current = { owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 1 }
    const next = { owners: [OWNER_A, OWNER_B], threshold: 2 }
    const calls = getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    // Removing the owner sets the new approvals needed, without a separate change
    expect(decode(calls)).toEqual([['removeOwner', OWNER_B, OWNER_C, 2]])
    expect(applyLikeSafe(current, calls)).toEqual(next)
  })

  test('refuses to change the Safe into one it would reject', () => {
    const current = { owners: [OWNER_A, OWNER_B], threshold: 2 }
    const getCalls = (next: SafeOwnerSetup) =>
      getSafeOwnerChangeCalls({ safeAddr: SAFE_ADDR, current, next })

    expect(() => getCalls({ owners: [], threshold: 1 })).toThrow(
      'A Safe account needs at least one owner.'
    )
    expect(() => getCalls({ owners: [OWNER_A, OWNER_A.toLowerCase()], threshold: 1 })).toThrow(
      'Each Safe account owner can be added only once.'
    )
    expect(() => getCalls({ owners: [OWNER_A, OWNER_B], threshold: 3 })).toThrow(
      'between one and the number of owners'
    )
    expect(() => getCalls({ owners: [OWNER_A, OWNER_B], threshold: 0 })).toThrow(
      'between one and the number of owners'
    )
    expect(() => getCalls({ owners: [OWNER_A, OWNER_B], threshold: 1.5 })).toThrow(
      'between one and the number of owners'
    )
  })

  test('refuses the Safe itself as its own owner', () => {
    expect(() =>
      getSafeOwnerChangeCalls({
        safeAddr: SAFE_ADDR,
        current: { owners: [OWNER_A], threshold: 1 },
        next: { owners: [OWNER_A, SAFE_ADDR.toLowerCase()], threshold: 1 }
      })
    ).toThrow('A Safe account cannot be its own owner.')
  })

  test('refuses addresses Safe uses internally as owners', () => {
    const getCalls = (owner: string) =>
      getSafeOwnerChangeCalls({
        safeAddr: SAFE_ADDR,
        current: { owners: [OWNER_A], threshold: 1 },
        next: { owners: [OWNER_A, owner], threshold: 1 }
      })

    expect(() => getCalls(ZeroAddress)).toThrow('cannot be an owner of a Safe account')
    expect(() => getCalls(SAFE_SENTINEL_OWNER)).toThrow('cannot be an owner of a Safe account')
  })
})

describe('validateSafeOwnerSetup', () => {
  test('accepts a valid setup', () => {
    expect(() =>
      validateSafeOwnerSetup(SAFE_ADDR, { owners: [OWNER_A, OWNER_B], threshold: 2 })
    ).not.toThrow()
  })
})

describe('getSafeOwnerGroups', () => {
  test('groups networks with the same owners in any order and the same approvals needed', () => {
    const groups = getSafeOwnerGroups([
      { chainId: 1n, isDeployed: true, owners: [OWNER_A, OWNER_B], threshold: 2 },
      { chainId: 10n, isDeployed: true, owners: [OWNER_B, OWNER_A.toLowerCase()], threshold: 2 },
      { chainId: 137n, isDeployed: true, owners: [OWNER_A, OWNER_B], threshold: 2 }
    ])

    expect(groups).toHaveLength(1)
    expect(groups[0]!.chainIds).toEqual([1n, 10n, 137n])
    expect(groups[0]!.threshold).toBe(2)
  })

  test('splits networks with other owners or other approvals needed', () => {
    const groups = getSafeOwnerGroups([
      { chainId: 1n, isDeployed: true, owners: [OWNER_A, OWNER_B, OWNER_C], threshold: 2 },
      { chainId: 10n, isDeployed: true, owners: [OWNER_A, OWNER_B], threshold: 2 },
      { chainId: 137n, isDeployed: true, owners: [OWNER_A, OWNER_B], threshold: 2 },
      { chainId: 8453n, isDeployed: true, owners: [OWNER_A, OWNER_B], threshold: 1 }
    ])

    // The group on the most networks comes first, the others keep their order
    expect(groups.map((group) => group.chainIds)).toEqual([[10n, 137n], [1n], [8453n]])
  })

  test('leaves out networks the Safe is not active on', () => {
    const groups = getSafeOwnerGroups([
      { chainId: 1n, isDeployed: false, owners: [], threshold: 0 },
      { chainId: 10n, isDeployed: true, owners: [OWNER_A], threshold: 1 },
      // Active but with no owners read, e.g. a failed read
      { chainId: 137n, isDeployed: true, owners: [], threshold: 0 }
    ])

    expect(groups).toEqual([{ owners: [OWNER_A], threshold: 1, chainIds: [10n] }])
  })

  test('returns no groups when the Safe is active nowhere', () => {
    expect(getSafeOwnerGroups([])).toEqual([])
  })
})

describe('isSafeOwnerChangeCall', () => {
  const OWNER = getAddress('0x2222222222222222222222222222222222222222')
  const ownerChangeCalls = getSafeOwnerChangeCalls({
    safeAddr: SAFE_ADDR,
    current: { owners: [OWNER], threshold: 1 },
    next: {
      owners: [OWNER, getAddress('0x3333333333333333333333333333333333333333')],
      threshold: 2
    }
  })

  test('is true for a call that changes the owners or the approvals needed of the Safe', () => {
    expect(ownerChangeCalls.length).toBeGreaterThan(0)
    ownerChangeCalls.forEach((call) => expect(isSafeOwnerChangeCall(SAFE_ADDR, call)).toBe(true))

    const changeThresholdData = new Interface([
      'function changeThreshold(uint256 _threshold)'
    ]).encodeFunctionData('changeThreshold', [1])
    expect(
      isSafeOwnerChangeCall(SAFE_ADDR.toLowerCase(), { to: SAFE_ADDR, data: changeThresholdData })
    ).toBe(true)
  })

  test('is false for the same call to another address', () => {
    const otherAddr = '0x4444444444444444444444444444444444444444'

    expect(isSafeOwnerChangeCall(otherAddr, ownerChangeCalls[0]!)).toBe(false)
  })

  test('is false for any other call to the Safe, and for a call without an address', () => {
    const transferData = new Interface([
      'function transfer(address to, uint256 amount)'
    ]).encodeFunctionData('transfer', [OWNER, 1])

    expect(isSafeOwnerChangeCall(SAFE_ADDR, { to: SAFE_ADDR, data: transferData })).toBe(false)
    expect(isSafeOwnerChangeCall(SAFE_ADDR, { to: SAFE_ADDR, data: '0x' })).toBe(false)
    expect(isSafeOwnerChangeCall(SAFE_ADDR, { to: undefined, data: transferData } as any)).toBe(
      false
    )
  })
})
