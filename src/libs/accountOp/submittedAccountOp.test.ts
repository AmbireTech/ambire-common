import { encodeFunctionData, parseAbi } from 'viem'

import {
  getAccountOpRecipients,
  getCallsWithTxnIds,
  getSubmittedAccountOpNonce,
  hasBundlerNonceAsSafeNonce,
  SubmittedAccountOp,
  updateOpStatus
} from './submittedAccountOp'
import { AccountOpStatus, Call } from './types'

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const NFT = '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D'
const ALICE = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
const BOB = '0x8f4B2F3e18a4E1Fc5c9d95e1eE5A9B37a55f6A67'
const ACCOUNT = '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5'

const erc20 = parseAbi([
  'function transfer(address to, uint256 amount) returns (bool)',
  'function transferFrom(address from, address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)'
])
const erc721 = parseAbi([
  'function safeTransferFrom(address from, address to, uint256 tokenId)',
  'function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)'
])

describe('SubmittedAccountOp', () => {
  describe('getCallsWithTxnIds', () => {
    const opWithThreeCalls = (identifier: string) =>
      ({
        calls: [
          { id: 'revoke', to: USDC, value: 0n, data: '0x' },
          { id: 'approval', to: USDC, value: 0n, data: '0x' },
          { id: 'swap', to: BOB, value: 0n, data: '0x' }
        ],
        identifiedBy: { type: 'MultipleTxns', identifier }
      }) as SubmittedAccountOp

    test('gives each call the hash of its own txn when all of them were sent', () => {
      const calls = getCallsWithTxnIds(opWithThreeCalls('0xa-0xb-0xc'))

      expect(calls.map((c) => c.txnId)).toEqual(['0xa', '0xb', '0xc'])
      expect(calls.every((c) => c.status === AccountOpStatus.BroadcastedButNotConfirmed)).toBe(true)
    })

    test('marks the calls that were not sent as rejected, without a hash', () => {
      const calls = getCallsWithTxnIds(opWithThreeCalls('0xa'))

      expect(calls).toHaveLength(3)
      expect(calls[0]).toMatchObject({
        id: 'revoke',
        txnId: '0xa',
        status: AccountOpStatus.BroadcastedButNotConfirmed
      })
      expect(calls[1]).toMatchObject({ id: 'approval', status: AccountOpStatus.Rejected })
      expect(calls[1]!.txnId).toBeUndefined()
      expect(calls[2]).toMatchObject({ id: 'swap', status: AccountOpStatus.Rejected })
    })

    test('does not change the calls of the given account op', () => {
      const op = opWithThreeCalls('0xa')

      getCallsWithTxnIds(op)

      expect(op.calls[0]!.txnId).toBeUndefined()
      expect(op.calls[0]!.status).toBeUndefined()
    })
  })

  describe('updateOpStatus of a batch sent as one txn per call', () => {
    const APPROVE_HASH = '0xaaaa'
    const SWAP_HASH = '0xbbbb'

    const approveAndSwap = () => {
      const op = {
        status: AccountOpStatus.BroadcastedButNotConfirmed,
        calls: [
          { id: 'approve', to: USDC, value: 0n, data: '0x' },
          { id: 'swap', to: BOB, value: 0n, data: '0x' }
        ],
        identifiedBy: { type: 'MultipleTxns', identifier: `${APPROVE_HASH}-${SWAP_HASH}` }
      } as SubmittedAccountOp
      op.calls = getCallsWithTxnIds(op)

      return op
    }

    const receiptOf = (hash: string, blockNumber: number, fee: bigint) =>
      ({ hash, blockNumber, blockHash: `0xblock${blockNumber}`, fee, gasUsed: 21000n }) as any

    test('keeps the swap pending while only its approval is confirmed, over several checks', () => {
      const op = approveAndSwap()
      const approveReceipt = receiptOf(APPROVE_HASH, 100, 1n)

      // Activity looks up the receipts of all the calls on each check, so the approval's
      // receipt comes again while the swap is still pending
      expect(updateOpStatus(op, AccountOpStatus.Success, approveReceipt)).toBeNull()
      expect(updateOpStatus(op, AccountOpStatus.Success, approveReceipt)).toBeNull()

      expect(op.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
      expect(op.calls[0]).toMatchObject({ status: AccountOpStatus.Success, blockNumber: 100 })
      expect(op.calls[1]!.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
      expect(op.calls[1]!.blockNumber).toBeUndefined()
    })

    test('confirms the batch once the swap has its own receipt, with each call keeping its own', () => {
      const op = approveAndSwap()
      const approveReceipt = receiptOf(APPROVE_HASH, 100, 1n)
      updateOpStatus(op, AccountOpStatus.Success, approveReceipt)
      updateOpStatus(op, AccountOpStatus.Success, approveReceipt)

      const confirmedOp = updateOpStatus(op, AccountOpStatus.Success, receiptOf(SWAP_HASH, 103, 5n))

      expect(confirmedOp).toBe(op)
      expect(op.status).toBe(AccountOpStatus.Success)
      expect(op.calls[0]).toMatchObject({ blockNumber: 100, fee: { amount: 1n } })
      expect(op.calls[1]).toMatchObject({ blockNumber: 103, fee: { amount: 5n } })
    })

    test('confirms both calls when their receipts come in the same check', () => {
      const op = approveAndSwap()

      expect(
        updateOpStatus(op, AccountOpStatus.Success, receiptOf(APPROVE_HASH, 100, 1n))
      ).toBeNull()
      expect(updateOpStatus(op, AccountOpStatus.Success, receiptOf(SWAP_HASH, 100, 5n))).toBe(op)
      expect(op.calls.map((call) => call.status)).toEqual([
        AccountOpStatus.Success,
        AccountOpStatus.Success
      ])
    })

    test('matches the receipt hash case-insensitively', () => {
      const op = approveAndSwap()

      updateOpStatus(op, AccountOpStatus.Success, receiptOf(SWAP_HASH.toUpperCase(), 103, 5n))

      expect(op.calls[1]!.status).toBe(AccountOpStatus.Success)
      expect(op.calls[0]!.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
    })

    test('updates the first unconfirmed call when there is no matching receipt', () => {
      const op = approveAndSwap()

      // e.g. a stuck batch, which has no receipt
      updateOpStatus(op, AccountOpStatus.BroadcastButStuck)
      expect(op.calls[0]!.status).toBe(AccountOpStatus.BroadcastButStuck)

      // e.g. a replaced txn, whose receipt carries another hash
      updateOpStatus(op, AccountOpStatus.Success, receiptOf('0xcccc', 104, 2n))
      expect(op.calls[1]!.status).toBe(AccountOpStatus.Success)
    })

    test('updates the first unconfirmed call when the receipt has no hash', () => {
      const op = approveAndSwap()
      const receiptWithoutHash = receiptOf(SWAP_HASH, 103, 5n)
      delete receiptWithoutHash.hash

      expect(() =>
        updateOpStatus(op, AccountOpStatus.Success, receiptWithoutHash as any)
      ).not.toThrow()
      expect(op.calls[0]!.status).toBe(AccountOpStatus.Success)
    })
  })

  describe('getSubmittedAccountOpNonce', () => {
    const userOperationNonce = 1n << 192n

    test('keeps the Safe transaction nonce when the broadcast uses a UserOperation nonce', () => {
      expect(getSubmittedAccountOpNonce(30n, userOperationNonce, true)).toBe(30n)
    })

    test('keeps using the broadcast nonce for non-Safe transactions', () => {
      expect(getSubmittedAccountOpNonce(30n, userOperationNonce, false)).toBe(userOperationNonce)
    })

    test('falls back to the broadcast nonce when a Safe transaction nonce is unavailable', () => {
      expect(getSubmittedAccountOpNonce(null, 7, true)).toBe(7n)
    })
  })

  describe('hasBundlerNonceAsSafeNonce', () => {
    // What a Safe bundler operation uses: a random 24-byte key and a zero 8-byte sequence
    const bundlerNonceHex = `0x${'ab'.repeat(24)}${'00'.repeat(8)}`
    const userOperation = { nonce: bundlerNonceHex } as SubmittedAccountOp['asUserOperation']
    const sentByBundler = { type: 'UserOperation' as const, identifier: '0xuserophash' }

    test('matches the bundler nonce stored rounded, as a broadcast stored it before the fix', () => {
      const roundedNonce = BigInt(Number(bundlerNonceHex))
      expect(roundedNonce).not.toBe(BigInt(bundlerNonceHex))

      expect(
        hasBundlerNonceAsSafeNonce({
          nonce: roundedNonce,
          identifiedBy: sentByBundler,
          asUserOperation: userOperation
        })
      ).toBe(true)
    })

    test('matches the exact bundler nonce', () => {
      expect(
        hasBundlerNonceAsSafeNonce({
          nonce: BigInt(bundlerNonceHex),
          identifiedBy: sentByBundler,
          asUserOperation: userOperation
        })
      ).toBe(true)
    })

    test('does not match a bundler op stored with its Safe nonce', () => {
      expect(
        hasBundlerNonceAsSafeNonce({
          nonce: 268n,
          identifiedBy: sentByBundler,
          asUserOperation: userOperation
        })
      ).toBe(false)
    })

    test('does not match an op that was not sent through a bundler', () => {
      expect(
        hasBundlerNonceAsSafeNonce({
          nonce: BigInt(bundlerNonceHex),
          identifiedBy: { type: 'Transaction', identifier: '0xtxnhash' },
          asUserOperation: userOperation
        })
      ).toBe(false)
      expect(
        hasBundlerNonceAsSafeNonce({ nonce: BigInt(bundlerNonceHex), identifiedBy: sentByBundler })
      ).toBe(false)
    })

    test('does not match, nor throw, on a missing or malformed nonce', () => {
      expect(
        hasBundlerNonceAsSafeNonce({
          nonce: undefined,
          identifiedBy: sentByBundler,
          asUserOperation: userOperation
        })
      ).toBe(false)
      expect(
        hasBundlerNonceAsSafeNonce({
          nonce: 268n,
          identifiedBy: sentByBundler,
          asUserOperation: { nonce: 'not hex' } as SubmittedAccountOp['asUserOperation']
        })
      ).toBe(false)
    })
  })

  describe('getAccountOpRecipients', () => {
    const op = {
      accountAddr: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
      chainId: 1n,
      calls: [
        {
          data: '0xa9059cbb00000000000000000000000053289fa7aa588434dc3e9f584c89b3eb9352db5c0000000000000000000000000000000000000000000000000000000000007530',
          to: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85',
          value: 0n
        }
      ]
    } as SubmittedAccountOp

    const call = (overrides: Partial<Call>): Call => ({ value: 0n, data: '0x', ...overrides })
    const addressesOf = (calls: Call[]) =>
      getAccountOpRecipients({ calls }).map(({ address }) => address)

    test('should return the recipient of a transfer, not the token contract', () => {
      const recipients = getAccountOpRecipients(op)

      expect(recipients).toEqual([
        { address: '0x53289fa7Aa588434DC3e9f584c89B3EB9352db5C', domain: undefined }
      ])
    })
    test('should filter recipients based on whitelist', () => {
      const whitelist = ['0x53289fa7Aa588434DC3e9f584c89B3EB9352db5C']
      const recipients = getAccountOpRecipients(op, whitelist)

      expect(recipients).toEqual([
        { address: '0x53289fa7Aa588434DC3e9f584c89B3EB9352db5C', domain: undefined }
      ])
    })
    test('whitelist is not case-sensitive', () => {
      const whitelist = ['0x53289fa7aa588434dc3e9f584c89b3eb9352db5c']
      const recipients = getAccountOpRecipients(op, whitelist)

      expect(recipients).toEqual([
        { address: '0x53289fa7Aa588434DC3e9f584c89B3EB9352db5C', domain: undefined }
      ])
    })
    test('should return nothing when no recipient is whitelisted', () => {
      expect(getAccountOpRecipients(op, [ALICE])).toEqual([])
    })
    test('same address in multiple calls should appear only once', () => {
      const opWithDuplicates = {
        ...op,
        calls: [
          ...op.calls,
          ...op.calls // duplicate calls
        ]
      } as SubmittedAccountOp

      const recipients = getAccountOpRecipients(opWithDuplicates)

      expect(recipients).toEqual([
        { address: '0x53289fa7Aa588434DC3e9f584c89B3EB9352db5C', domain: undefined }
      ])
    })
    test('should include recipientDomain when present on a call', () => {
      const opWithDomain = {
        ...op,
        calls: [{ ...op.calls[0], recipientDomain: ' Sample.ETH ' }]
      } as SubmittedAccountOp

      const recipients = getAccountOpRecipients(opWithDomain)

      expect(recipients).toEqual([
        { address: '0x53289fa7Aa588434DC3e9f584c89B3EB9352db5C', domain: 'sample.eth' }
      ])
    })
    test('keeps a known domain when a later call to the same recipient has none', () => {
      const recipients = getAccountOpRecipients({
        calls: [
          call({ to: ALICE, value: 1n, recipientDomain: 'alice.eth' }),
          call({ to: ALICE, value: 1n })
        ]
      })

      expect(recipients).toEqual([{ address: ALICE, domain: 'alice.eth' }])
    })
    test('returns the target of a native transfer', () => {
      expect(addressesOf([call({ to: ALICE, value: 1n })])).toEqual([ALICE])
    })

    test('ignores a zero value call with no data', () => {
      expect(addressesOf([call({ to: ALICE })])).toEqual([])
    })

    test('returns the recipient of an ERC20 transfer, not the token', () => {
      const data = encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [ALICE, 10n] })

      expect(addressesOf([call({ to: USDC, data })])).toEqual([ALICE])
    })

    test('returns the `to` argument of transferFrom, not the `from`', () => {
      const data = encodeFunctionData({
        abi: erc20,
        functionName: 'transferFrom',
        args: [ACCOUNT, BOB, 10n]
      })

      expect(addressesOf([call({ to: USDC, data })])).toEqual([BOB])
    })

    test('handles both safeTransferFrom overloads', () => {
      const withoutData = encodeFunctionData({
        abi: erc721,
        functionName: 'safeTransferFrom',
        args: [ACCOUNT, ALICE, 1n]
      })
      const withData = encodeFunctionData({
        abi: erc721,
        functionName: 'safeTransferFrom',
        args: [ACCOUNT, BOB, 1n, '0x1234']
      })

      expect(addressesOf([call({ to: NFT, data: withoutData })])).toEqual([ALICE])
      expect(addressesOf([call({ to: NFT, data: withData })])).toEqual([BOB])
    })

    test('ignores contract interactions that are not sends', () => {
      const approve = encodeFunctionData({
        abi: erc20,
        functionName: 'approve',
        args: [ALICE, 10n]
      })

      expect(addressesOf([call({ to: USDC, data: approve })])).toEqual([])
      expect(addressesOf([call({ to: USDC, data: '0x12345678deadbeef' })])).toEqual([])
    })

    test('ignores a payable contract call, because the target is not a recipient', () => {
      const approve = encodeFunctionData({
        abi: erc20,
        functionName: 'approve',
        args: [ALICE, 10n]
      })

      expect(addressesOf([call({ to: USDC, data: approve, value: 1n })])).toEqual([])
    })

    test('does not throw on calldata that only looks like a transfer', () => {
      expect(addressesOf([call({ to: USDC, data: '0xa9059cbb00' })])).not.toBeUndefined()
    })

    test('dedupes recipients across a batch and checksums them', () => {
      const data = encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [ALICE, 10n] })

      expect(
        addressesOf([
          call({ to: USDC, data }),
          call({ to: ALICE.toLowerCase(), value: 1n }),
          call({ to: BOB, value: 1n })
        ])
      ).toEqual([ALICE, BOB])
    })

    test('skips a contract deployment, which has no recipient', () => {
      expect(addressesOf([call({ data: '0x60806040', value: 0n })])).toEqual([])
    })
  })
})
