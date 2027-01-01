import { ZeroAddress } from 'ethers'

import { describe, expect, test } from '@jest/globals'

import { EIP7702Auth } from '../../consts/7702'
import { PIMLICO } from '../../consts/bundlers'
import { EIP_7702_AMBIRE_ACCOUNT, EIP_7702_GRID_PLUS, EIP_7702_METAMASK } from '../../consts/deploy'
import { Account, AccountOnchainState } from '../../interfaces/account'
import { Hex } from '../../interfaces/hex'
import { Key } from '../../interfaces/keystore'
import { Network } from '../../interfaces/network'
import { AccountOp } from '../accountOp/accountOp'
import {
  AmbireEstimation,
  FullEstimation,
  FullEstimationSummary,
  ProviderEstimation
} from '../estimate/interfaces'
import { getBroadcastGas } from '../gasPrice/gasPrice'
import { TokenResult } from '../portfolio'
import { UserOperation } from '../userOperation/types'
import { getUserOpHash } from '../userOperation/userOperation'
import { EOA7702 } from './EOA7702'

const accountAddr = '0x1111111111111111111111111111111111111111'
const portalAddr = '0x49048044D57e1C92A77f79988d21Fa8fAF74E97e'

const account = {
  addr: accountAddr,
  associatedKeys: [accountAddr],
  initialPrivileges: [],
  creation: null,
  preferences: { label: 'Account', pfp: accountAddr }
} as Account

const network = { chainId: 1n, has7702: true } as Network

const smarterAccountState = { isEOA: true, isSmarterEoa: true } as AccountOnchainState
const notSmarterAccountState = { isEOA: true, isSmarterEoa: false } as AccountOnchainState

const nativeToken = {
  address: ZeroAddress,
  amount: 10n ** 18n,
  symbol: 'ETH',
  decimals: 18,
  chainId: 1n,
  flags: { onGasTank: false }
} as TokenResult

const getOp = (numberOfCalls: number): AccountOp =>
  ({
    accountAddr,
    chainId: 1n,
    nonce: 0n,
    signature: null,
    signingKeyAddr: null,
    signingKeyType: null,
    gasLimit: null,
    gasFeePayment: null,
    calls: Array.from({ length: numberOfCalls }, (_, i) => ({
      id: `call-${i}`,
      to: portalAddr,
      value: 0n,
      data: '0x8c3152e9'
    }))
  }) as AccountOp

const providerEstimation: ProviderEstimation = { gasUsed: 866755n, feePaymentOptions: [] }
const ambireEstimation: AmbireEstimation = {
  gasUsed: 916740n,
  deploymentGas: 0n,
  feePaymentOptions: [],
  ambireAccountNonce: 0,
  flags: {}
}
// the error the ambire estimation returns when the inner call requires
// more gas than the gas limits the estimation retries with
const notEnoughGasError = new Error('Transaction cannot be sent because of a contract error.', {
  cause: 'SafeCall: Not enough gas'
})
const oogError = new Error('Transaction invalid: out of gas', { cause: 'OOG' })
const providerError = new Error('Transaction cannot be sent because it will revert onchain.')

const getFullEstimation = (
  provider: FullEstimation['provider'],
  ambire: FullEstimation['ambire']
): FullEstimation => ({ provider, ambire, bundler: null, flags: {} })

describe('EOA7702', () => {
  describe('getEstimationCriticalError for a smarter EOA', () => {
    const smarterEoa = new EOA7702(account, network, smarterAccountState, true)

    test('allows a single call when only the ambire estimation fails because of insufficient gas limits', () => {
      const estimation = getFullEstimation(providerEstimation, notEnoughGasError)

      expect(smarterEoa.getEstimationCriticalError(estimation, getOp(1))).toBe(null)
    })

    test('blocks a single call when the ambire estimation says the transaction is out of gas', () => {
      const estimation = getFullEstimation(providerEstimation, oogError)

      expect(smarterEoa.getEstimationCriticalError(estimation, getOp(1))).toBe(oogError)
    })

    test('blocks a single call with the ambire error when both estimations fail', () => {
      const estimation = getFullEstimation(providerError, notEnoughGasError)

      expect(smarterEoa.getEstimationCriticalError(estimation, getOp(1))).toBe(notEnoughGasError)
    })

    test('blocks a single call when the ambire estimation fails and there is no provider estimation', () => {
      const estimation = getFullEstimation(null, notEnoughGasError)

      expect(smarterEoa.getEstimationCriticalError(estimation, getOp(1))).toBe(notEnoughGasError)
    })

    test('blocks a batch when the ambire estimation fails even if the provider estimation passes', () => {
      const estimation = getFullEstimation(providerEstimation, notEnoughGasError)

      expect(smarterEoa.getEstimationCriticalError(estimation, getOp(2))).toBe(notEnoughGasError)
    })

    test('allows a single call and a batch when both estimations pass', () => {
      const estimation = getFullEstimation(providerEstimation, ambireEstimation)

      expect(smarterEoa.getEstimationCriticalError(estimation, getOp(1))).toBe(null)
      expect(smarterEoa.getEstimationCriticalError(estimation, getOp(2))).toBe(null)
    })
  })

  describe('getEstimationCriticalError for an EOA that is not smarter yet', () => {
    const eoa = new EOA7702(account, network, notSmarterAccountState, true)

    test('allows a single call when only the ambire estimation fails', () => {
      const estimation = getFullEstimation(providerEstimation, notEnoughGasError)

      expect(eoa.getEstimationCriticalError(estimation, getOp(1))).toBe(null)
    })

    test('blocks a single call with the ambire error when all estimations fail', () => {
      const estimation = {
        ...getFullEstimation(providerError, notEnoughGasError),
        bundler: providerError
      }

      expect(eoa.getEstimationCriticalError(estimation, getOp(1))).toBe(notEnoughGasError)
    })
  })

  describe('getGasUsed for a smarter EOA paying in native', () => {
    const smarterEoa = new EOA7702(account, network, smarterAccountState, true)
    const getSummary = (
      summary: Pick<FullEstimationSummary, 'providerEstimation' | 'ambireEstimation'>
    ): FullEstimationSummary => ({ ...summary, flags: {}, updatedAt: Date.now() })

    test('uses the provider estimation when the ambire estimation has failed', () => {
      const summary = getSummary({ providerEstimation })

      expect(smarterEoa.getGasUsed(summary, { feeToken: nativeToken, op: getOp(1) })).toBe(
        providerEstimation.gasUsed
      )
    })

    test('prefers the provider estimation when both estimations pass', () => {
      const summary = getSummary({ providerEstimation, ambireEstimation })

      expect(smarterEoa.getGasUsed(summary, { feeToken: nativeToken, op: getOp(1) })).toBe(
        providerEstimation.gasUsed
      )
    })

    test('BUG: counts the broadcast gas from the bytes of the calldata', () => {
      // 260 bytes of calldata: 33 non-zero (16 gas each) and 227 zero (4 gas each)
      expect(getBroadcastGas(smarterEoa, getOp(1))).toBe(21000n + 33n * 16n + 227n * 4n)
    })

    test('uses the ambire estimation and adds the broadcast gas when the provider estimation has failed', () => {
      const op = getOp(1)
      const summary = getSummary({ ambireEstimation })

      expect(smarterEoa.getGasUsed(summary, { feeToken: nativeToken, op })).toBe(
        ambireEstimation.gasUsed + getBroadcastGas(smarterEoa, op)
      )
    })

    test('returns 0 when both estimations have failed so the transaction cannot be broadcast', () => {
      const summary = getSummary({})

      expect(smarterEoa.getGasUsed(summary, { feeToken: nativeToken, op: getOp(1) })).toBe(0n)
    })
  })

  describe('getUserOpSigningData', () => {
    const userOp: UserOperation = {
      sender: accountAddr,
      nonce: '0x0',
      callData: '0x',
      callGasLimit: '0x186a0',
      verificationGasLimit: '0x186a0',
      preVerificationGas: '0xc350',
      maxFeePerGas: '0x3b9aca00',
      maxPriorityFeePerGas: '0x3b9aca00',
      signature: '0x',
      bundler: PIMLICO
    }
    const userOpHash = getUserOpHash(userOp, network.chainId)
    const internalKeys = [{ addr: accountAddr, type: 'internal' }] as Key[]
    const latticeKeys = [{ addr: accountAddr, type: 'lattice' }] as Key[]
    const getAuthorization = (address: Hex): EIP7702Auth => ({
      address,
      chainId: '0x1',
      nonce: '0x0',
      r: '0x01',
      s: '0x01',
      v: '0x1b',
      yParity: '0x0'
    })
    const getAccountState = (delegatedContract: Hex | null, isEOA = true) =>
      ({
        isEOA,
        isSmarterEoa: !!delegatedContract,
        delegatedContract
      }) as AccountOnchainState
    const getSigningData = ({
      delegatedContract = null,
      eip7702Auth,
      accountKeys = internalKeys,
      isEOA = true,
      op = userOp
    }: {
      delegatedContract?: Hex | null
      eip7702Auth?: EIP7702Auth
      accountKeys?: Key[]
      isEOA?: boolean
      op?: UserOperation
    }) => {
      const accountState = getAccountState(delegatedContract, isEOA)
      return new EOA7702(account, network, accountState, true).getUserOpSigningData({
        userOp: { ...op, eip7702Auth },
        accountOp: getOp(1),
        accountState,
        accountKeys
      })
    }

    test('signs the Ambire 7702 typed data in unprotected mode when delegated to the Ambire 7702 account', () => {
      const { typedData, wrapSignature } = getSigningData({
        delegatedContract: EIP_7702_AMBIRE_ACCOUNT
      })

      expect(typedData.primaryType).toBe('Ambire4337AccountOp')
      expect(typedData.domain.verifyingContract).toBe(accountAddr)
      expect(typedData.message.hash).toBe(userOpHash)
      expect(typedData.message.calls).toHaveLength(1)
      expect(wrapSignature('0xabcd')).toBe('0xabcd00')
    })

    test('signs the standard AmbireOperation when delegated to the GridPlus account', () => {
      const { typedData, wrapSignature } = getSigningData({
        delegatedContract: EIP_7702_GRID_PLUS
      })

      expect(typedData.primaryType).toBe('AmbireOperation')
      expect(typedData.domain.verifyingContract).toBe(accountAddr)
      expect(typedData.message).toEqual({ account: accountAddr, hash: userOpHash })
      expect(wrapSignature('0xabcd')).toBe('0xabcd01')
    })

    test('follows the authorization in the userOp over the contract the EOA is delegated to', () => {
      const toAmbire = getSigningData({
        delegatedContract: EIP_7702_METAMASK,
        eip7702Auth: getAuthorization(EIP_7702_AMBIRE_ACCOUNT)
      })
      const toGridPlus = getSigningData({
        delegatedContract: EIP_7702_AMBIRE_ACCOUNT,
        eip7702Auth: getAuthorization(EIP_7702_GRID_PLUS)
      })

      expect(toAmbire.typedData.primaryType).toBe('Ambire4337AccountOp')
      expect(toAmbire.wrapSignature('0xabcd')).toBe('0xabcd00')
      expect(toGridPlus.typedData.primaryType).toBe('AmbireOperation')
      expect(toGridPlus.wrapSignature('0xabcd')).toBe('0xabcd01')
    })

    test('uses the contract the EOA would be delegated to when it is not delegated and has no authorization', () => {
      const withInternalKey = getSigningData({ accountKeys: internalKeys })
      const withLatticeKey = getSigningData({ accountKeys: latticeKeys })

      expect(withInternalKey.typedData.primaryType).toBe('Ambire4337AccountOp')
      expect(withInternalKey.wrapSignature('0xabcd')).toBe('0xabcd00')
      expect(withLatticeKey.typedData.primaryType).toBe('AmbireOperation')
      expect(withLatticeKey.wrapSignature('0xabcd')).toBe('0xabcd01')
    })

    test('matches the Ambire 7702 account regardless of the address casing', () => {
      const { typedData } = getSigningData({
        delegatedContract: EIP_7702_AMBIRE_ACCOUNT.toLowerCase() as Hex
      })

      expect(typedData.primaryType).toBe('Ambire4337AccountOp')
    })

    test('signs the standard AmbireOperation when the latest account state is not an EOA', () => {
      const { typedData, wrapSignature } = getSigningData({
        delegatedContract: EIP_7702_AMBIRE_ACCOUNT,
        isEOA: false
      })

      expect(typedData.primaryType).toBe('AmbireOperation')
      expect(wrapSignature('0xabcd')).toBe('0xabcd01')
    })

    test('signs the hash of the exact userOp, so a changed userOp needs a new signature', () => {
      const changedUserOp = { ...userOp, nonce: '0x1' }
      const ambire = getSigningData({
        delegatedContract: EIP_7702_AMBIRE_ACCOUNT,
        op: changedUserOp
      })
      const gridPlus = getSigningData({ delegatedContract: EIP_7702_GRID_PLUS, op: changedUserOp })

      const changedUserOpHash = getUserOpHash(changedUserOp, network.chainId)
      expect(changedUserOpHash).not.toBe(userOpHash)
      expect(ambire.typedData.message.hash).toBe(changedUserOpHash)
      expect(ambire.typedData.message.nonce).toBe(1n)
      expect(gridPlus.typedData.message.hash).toBe(changedUserOpHash)
    })
  })
})
