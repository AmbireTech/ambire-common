import { describe, expect, test } from '@jest/globals'

import { EIP7702Auth } from '../../consts/7702'
import { PIMLICO } from '../../consts/bundlers'
import { EIP_7702_AMBIRE_ACCOUNT } from '../../consts/deploy'
import { Account, AccountOnchainState } from '../../interfaces/account'
import { Key } from '../../interfaces/keystore'
import { Network } from '../../interfaces/network'
import { AccountOp } from '../accountOp/accountOp'
import { UserOperation } from '../userOperation/types'
import { getUserOpHash } from '../userOperation/userOperation'
import { V2 } from './V2'

const accountAddr = '0x2222222222222222222222222222222222222222'
const keyAddr = '0x1111111111111111111111111111111111111111'

const account = {
  addr: accountAddr,
  associatedKeys: [keyAddr],
  initialPrivileges: [],
  creation: null,
  preferences: { label: 'Account', pfp: accountAddr }
} as Account

const network = { chainId: 1n } as Network

const accountState = {
  isEOA: false,
  isV2: true,
  isDeployed: true,
  delegatedContract: null
} as AccountOnchainState

const accountOp = {
  accountAddr,
  chainId: 1n,
  nonce: 0n,
  signature: null,
  signingKeyAddr: keyAddr,
  signingKeyType: 'internal',
  gasLimit: null,
  gasFeePayment: null,
  calls: [{ id: 'call-0', to: keyAddr, value: 1n, data: '0x' }]
} as AccountOp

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

const accountKeys = [{ addr: keyAddr, type: 'internal' }] as Key[]

describe('V2', () => {
  describe('getUserOpSigningData', () => {
    const v2 = new V2(account, network, accountState, true)

    test('signs the userOp hash as the standard AmbireOperation of the account', () => {
      const { typedData, wrapSignature } = v2.getUserOpSigningData({
        userOp,
        accountOp,
        accountState,
        accountKeys
      })

      expect(typedData.primaryType).toBe('AmbireOperation')
      expect(typedData.domain.verifyingContract).toBe(accountAddr)
      expect(typedData.domain.chainId).toBe('1')
      expect(typedData.message).toEqual({
        account: accountAddr,
        hash: getUserOpHash(userOp, network.chainId)
      })
      expect(wrapSignature('0xabcd')).toBe('0xabcd01')
    })

    test('ignores a 7702 authorization, as a smart account is never delegated', () => {
      const eip7702Auth: EIP7702Auth = {
        address: EIP_7702_AMBIRE_ACCOUNT,
        chainId: '0x1',
        nonce: '0x0',
        r: '0x01',
        s: '0x01',
        v: '0x1b',
        yParity: '0x0'
      }
      const { typedData, wrapSignature } = v2.getUserOpSigningData({
        userOp: { ...userOp, eip7702Auth },
        accountOp,
        accountState,
        accountKeys
      })

      expect(typedData.primaryType).toBe('AmbireOperation')
      expect(wrapSignature('0xabcd')).toBe('0xabcd01')
    })

    test('signs a different hash for a different userOp', () => {
      const changedUserOp = { ...userOp, callData: '0x1234' }
      const { typedData } = v2.getUserOpSigningData({
        userOp: changedUserOp,
        accountOp,
        accountState,
        accountKeys
      })

      expect(typedData.message.hash).toBe(getUserOpHash(changedUserOp, network.chainId))
      expect(typedData.message.hash).not.toBe(getUserOpHash(userOp, network.chainId))
    })
  })
})
