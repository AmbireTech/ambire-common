import { getAddress, Interface, ZeroAddress } from 'ethers'
import fetch from 'node-fetch'

import { generateUuid } from '@/utils/uuid'
import { describe, expect } from '@jest/globals'

import { suppressConsole } from '../../../test/helpers/console'
import { makeMainController } from '../../../test/helpers/mainController'
import { DEFAULT_ACCOUNT_LABEL } from '../../consts/account'
import { networks as predefinedNetworks } from '../../consts/networks'
import { IMainController } from '../../interfaces/main'
import { IStorageController, Storage } from '../../interfaces/storage'
import * as submittedAccountOp from '../../libs/accountOp/submittedAccountOp'
import { AccountOpStatus } from '../../libs/accountOp/types'
import { BROADCAST_OPTIONS } from '../../libs/broadcast/broadcast'
import { TokenError, TokenResult } from '../../libs/portfolio/interfaces'
import { ActivityController } from './activity'
import { SignedMessage } from './types'

const INIT_PARAMS = {
  account: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
  chainId: 1n
}

const ACCOUNTS = [
  {
    addr: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
    associatedKeys: ['0xd6e371526cdaeE04cd8AF225D42e37Bc14688D9E'],
    initialPrivileges: [],
    creation: {
      factoryAddr: '0xBf07a0Df119Ca234634588fbDb5625594E2a5BCA',
      bytecode:
        '0x7f28d4ea8f825adb036e9b306b2269570e63d2aa5bd10751437d98ed83551ba1cd7fa57498058891e98f45f8abb85dafbcd30f3d8b3ab586dfae2e0228bbb1de7018553d602d80604d3d3981f3363d3d373d3d3d363d732a2b85eb1054d6f0c6c2e37da05ed3e5fea684ef5af43d82803e903d91602b57fd5bf3',
      salt: '0x0000000000000000000000000000000000000000000000000000000000000001'
    },
    preferences: {
      label: DEFAULT_ACCOUNT_LABEL,
      pfp: '0xa07D75aacEFd11b425AF7181958F0F85c312f143'
    }
  },
  {
    addr: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
    initialPrivileges: [],
    associatedKeys: ['0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175'],
    creation: {
      factoryAddr: '0xBf07a0Df119Ca234634588fbDb5625594E2a5BCA',
      bytecode:
        '0x7f00000000000000000000000000000000000000000000000000000000000000017f02c94ba85f2ea274a3869293a0a9bf447d073c83c617963b0be7c862ec2ee44e553d602d80604d3d3981f3363d3d373d3d3d363d732a2b85eb1054d6f0c6c2e37da05ed3e5fea684ef5af43d82803e903d91602b57fd5bf3',
      salt: '0x2ee01d932ede47b0b2fb1b6af48868de9f86bfc9a5be2f0b42c0111cf261d04c'
    },
    preferences: {
      label: DEFAULT_ACCOUNT_LABEL,
      pfp: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5'
    }
  }
]

const SUBMITTED_ACCOUNT_OP = {
  id: generateUuid(),
  accountAddr: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
  signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
  gasLimit: null,
  gasFeePayment: {
    isGasTank: false,
    paidBy: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
    inToken: '0x0000000000000000000000000000000000000000',
    amount: 1n,
    simulatedGasLimit: 1n,
    gasPrice: 1n
  },
  chainId: 1n,
  nonce: 225n,
  signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
  calls: [
    {
      to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
      value: BigInt(0),
      data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
    }
  ],
  txnId: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb',
  status: 'broadcasted-but-not-confirmed',
  identifiedBy: {
    type: 'Transaction',
    identifier: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb'
  }
} as submittedAccountOp.SubmittedAccountOp

const buildSubmittedAccountOp = (
  overrides: Partial<submittedAccountOp.SubmittedAccountOp> = {}
): submittedAccountOp.SubmittedAccountOp => ({
  ...SUBMITTED_ACCOUNT_OP,
  id: generateUuid(),
  timestamp: Date.now(),
  calls: SUBMITTED_ACCOUNT_OP.calls.map((call) => ({ ...call })),
  ...overrides
})

const SIGNED_MESSAGE: SignedMessage = {
  fromRequestId: 1,
  accountAddr: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
  dapp: {
    icon: '',
    name: 'dapp-name'
  },
  timestamp: 1701345600000,
  content: {
    kind: 'message',
    message: '0x123456'
  },
  signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
  chainId: 1n
}

let mainCtrl: IMainController
let storageCtrl: IStorageController
let storage: Storage

/**
 * Returns a zero balance for every token asked for, on any block, so a confirmed transaction can
 * work out its balance changes.
 */
const mockTokenBalancesOnBlock = () =>
  jest
    .spyOn(mainCtrl.portfolio, 'getTokenBalancesOnBlock')
    .mockImplementation(async (_accountId, _chainId, tokenAddrs) =>
      tokenAddrs.map((address): [TokenError, TokenResult] => [
        '0x',
        { address, symbol: 'TKN', amount: 0n } as TokenResult
      ])
    )

const buildMockReceipt = (overrides: Partial<any> = {}) =>
  ({
    status: 1,
    blockNumber: 123,
    blockHash: '0xmock-block-hash',
    gasUsed: 21_000n,
    logs: [],
    ...overrides
  }) as any

const prepareTest = async (mode: 'accountsOps' | 'signedMessages' = 'accountsOps') => {
  const controller = new ActivityController(
    mainCtrl.storage,
    fetch,
    mainCtrl.callRelayer,
    mainCtrl.accounts,
    mainCtrl.selectedAccount,
    mainCtrl.providers,
    mainCtrl.networks,
    mainCtrl.portfolio,
    mainCtrl.safe,
    mainCtrl.featureFlags,
    () => Promise.resolve()
  )

  const sessionId = Date.now().toString()

  if (mode === 'signedMessages') {
    await controller.filterSignedMessages(sessionId, INIT_PARAMS)
  } else {
    await controller.filterAccountsOps(sessionId, INIT_PARAMS)
  }

  return { controller, storage, sessionId }
}

describe('Activity Controller ', () => {
  // Setup other controllers only once!
  // Otherwise account states will be fetched in every tests and the RPC may timeout or throw
  // errors
  beforeAll(async () => {
    ;({ mainCtrl, storageCtrl, storage } = await makeMainController(async (s) => {
      await s.set('accounts', ACCOUNTS)
      await s.set(
        'networks',
        Object.fromEntries(
          predefinedNetworks.map((network) => [network.chainId.toString(), network])
        )
      )
    }))
    await mainCtrl.selectedAccount.select({ account: ACCOUNTS[1]! })
  })

  // Confirmed transactions work out their balance changes in the background. Against the live
  // RPCs that work can outlast its test and fail in a later one, so every test gets zero balances.
  beforeEach(() => {
    mockTokenBalancesOnBlock()
  })

  // Clear activity storage after each test
  // but keep accounts, providers etc.
  afterEach(async () => {
    jest.restoreAllMocks()
    await storageCtrl.remove('accountsOps')
    await storageCtrl.remove('signedMessages')
    // sentToHistory is durable and deliberately outlives accountsOps — recipient memory is
    // independent of op retention, so poisoning protection survives history eviction. Tests
    // that assume "no history" therefore have to clear it explicitly.
    await storageCtrl.remove('sentToHistory')
    await (storageCtrl.remove as (key: string) => Promise<void>)('sentToHistoryBackfilled')
  })

  describe('AccountsOps', () => {
    test('should detect various address poisoning attacks (4/4, 5/5, 6/5, 4/8, 3/8, 3/4 and reject 0/8, 3/2 or 0/0)', async () => {
      const { controller } = await prepareTest()

      const trustedRecipient = '0xF0cD725D2195b1D3f4BD038c3786005B793237DB'
      const poisoningRecipient4 = '0xF0cdAaAaaAAAaAAAaaaAaAaAAaAaaaAaAaaA37Db'
      const poisoningRecipient5 = '0xf0cd7BbbBbbbBbBBbbbBBBBbbbbBBbbbbbb237DB'
      const poisoningRecipient6 = '0xf0cd72ccCCccCcCccCCCCcCCcCcCCCCccCC237DB'
      const poisoningRecipient4to8 = '0xF0CdDDDddddDdDdDdDDDDDDDDdddDDDD793237db'
      const poisoningRecipient3to8 = '0xF0cEEeeeEEEEEeEEEEeeEEEEeeEeeeEe793237db'
      const poisoningRecipient0to8 = '0xaB12ffFFfFFFFfFfFFFffffFffFFFfFF793237DB'
      const poisoningRecipient3to4 = '0xF0cAAaAaAaaaAAaAAaaaaAAaaaAaAAAaAAaa37dB'
      const poisoningRecipient3to2 = '0xf0caaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaadb'
      const poisoningRecipient0to0 = '0xAB12eeeeeeeEeeeEeeeEEeeeEEEEEeeEeEeeCdef'

      await controller.addAccountOp({
        ...SUBMITTED_ACCOUNT_OP,
        nonce: 226n,
        txnId: '0x1111111111111111111111111111111111111111111111111111111111111111',
        timestamp: 1_700_000_100_000,
        calls: [{ to: trustedRecipient, value: 1n, data: '0x' }]
      })

      const trustedRecipientResult = await controller.hasAccountOpsSentTo(
        trustedRecipient,
        ACCOUNTS[1]!.addr
      )

      expect(trustedRecipientResult).toEqual({
        found: true,
        lastTransactionDate: new Date(1_700_000_100_000),
        addressPoisoningMatch: null
      })

      const poisoningResult4 = await controller.hasAccountOpsSentTo(
        poisoningRecipient4,
        ACCOUNTS[1]!.addr
      )
      const poisoningResult5 = await controller.hasAccountOpsSentTo(
        poisoningRecipient5,
        ACCOUNTS[1]!.addr
      )
      const poisoningResult6 = await controller.hasAccountOpsSentTo(
        poisoningRecipient6,
        ACCOUNTS[1]!.addr
      )
      const poisoningResult4to8 = await controller.hasAccountOpsSentTo(
        poisoningRecipient4to8,
        ACCOUNTS[1]!.addr
      )
      const poisoningResult3to8 = await controller.hasAccountOpsSentTo(
        poisoningRecipient3to8,
        ACCOUNTS[1]!.addr
      )
      const poisoningResult0to8 = await controller.hasAccountOpsSentTo(
        poisoningRecipient0to8,
        ACCOUNTS[1]!.addr
      )
      const poisoningResult3to4 = await controller.hasAccountOpsSentTo(
        poisoningRecipient3to4,
        ACCOUNTS[1]!.addr
      )
      const poisoningResult3to2 = await controller.hasAccountOpsSentTo(
        poisoningRecipient3to2,
        ACCOUNTS[1]!.addr
      )
      const poisoningResult0to0 = await controller.hasAccountOpsSentTo(
        poisoningRecipient0to0,
        ACCOUNTS[1]!.addr
      )

      expect(poisoningResult4).toEqual({
        found: false,
        lastTransactionDate: null,
        addressPoisoningMatch: {
          matchedAddress: trustedRecipient,
          matchedPrefixCharsCount: 4,
          matchedSuffixCharsCount: 4,
          differingCharsCount: 32
        }
      })

      expect(poisoningResult5).toEqual({
        found: false,
        lastTransactionDate: null,
        addressPoisoningMatch: {
          matchedAddress: trustedRecipient,
          matchedPrefixCharsCount: 5,
          matchedSuffixCharsCount: 5,
          differingCharsCount: 27
        }
      })

      expect(poisoningResult6).toEqual({
        found: false,
        lastTransactionDate: null,
        addressPoisoningMatch: {
          matchedAddress: trustedRecipient,
          matchedPrefixCharsCount: 6,
          matchedSuffixCharsCount: 5,
          differingCharsCount: 28
        }
      })

      expect(poisoningResult4to8).toEqual({
        found: false,
        lastTransactionDate: null,
        addressPoisoningMatch: {
          matchedAddress: trustedRecipient,
          matchedPrefixCharsCount: 4,
          matchedSuffixCharsCount: 8,
          differingCharsCount: 25
        }
      })

      expect(poisoningResult3to8).toEqual({
        found: false,
        lastTransactionDate: null,
        addressPoisoningMatch: {
          matchedAddress: trustedRecipient,
          matchedPrefixCharsCount: 3,
          matchedSuffixCharsCount: 8,
          differingCharsCount: 29
        }
      })

      expect(poisoningResult0to8).toEqual({
        found: false,
        lastTransactionDate: null,
        addressPoisoningMatch: null
      })

      expect(poisoningResult3to4).toEqual({
        found: false,
        lastTransactionDate: null,
        addressPoisoningMatch: {
          matchedAddress: trustedRecipient,
          matchedPrefixCharsCount: 3,
          matchedSuffixCharsCount: 4,
          differingCharsCount: 33
        }
      })

      expect(poisoningResult3to2).toEqual({
        found: false,
        lastTransactionDate: null,
        addressPoisoningMatch: null
      })

      expect(poisoningResult0to0).toEqual({
        found: false,
        lastTransactionDate: null,
        addressPoisoningMatch: null
      })
    })

    test('should not detect poisoning without transaction history', async () => {
      const { controller } = await prepareTest()

      const poisoningRecipient4to4 = '0xF0cdAaAaaAAAaAAAaaaAaAaAAaAaaaAaAaaA37Db'
      const normalizedPoisoningRecipient4to4 = poisoningRecipient4to4.toLowerCase()

      const firstTimeSendResult = await controller.hasAccountOpsSentTo(
        poisoningRecipient4to4,
        ACCOUNTS[1]!.addr
      )

      expect(firstTimeSendResult).toEqual({
        found: false,
        lastTransactionDate: null,
        addressPoisoningMatch: null
      })

      await controller.addAccountOp({
        ...SUBMITTED_ACCOUNT_OP,
        nonce: 227n,
        txnId: '0x2222222222222222222222222222222222222222222222222222222222222222',
        timestamp: 1_700_000_200_000,
        calls: [{ to: normalizedPoisoningRecipient4to4, value: 1n, data: '0x' }]
      })

      const nonFirstTimeSendResult = await controller.hasAccountOpsSentTo(
        normalizedPoisoningRecipient4to4,
        ACCOUNTS[1]!.addr
      )

      expect(nonFirstTimeSendResult).toEqual({
        found: true,
        lastTransactionDate: new Date(1_700_000_200_000),
        addressPoisoningMatch: null
      })
    })

    test('Retrieved from Controller and persisted in Storage', async () => {
      const { controller, sessionId } = await prepareTest()

      await controller.addAccountOp(SUBMITTED_ACCOUNT_OP)
      const controllerAccountsOps = controller.accountsOps
      const storageAccountsOps = await storage.get('accountsOps', {})

      expect(controllerAccountsOps[sessionId]!.result).toEqual({
        items: [{ ...SUBMITTED_ACCOUNT_OP, status: 'broadcasted-but-not-confirmed' }], // everytime we add a new AccountOp, it gets broadcasted-but-not-confirmed status
        itemsTotal: 1,
        currentPage: 0,
        maxPages: 1
      })
      expect(storageAccountsOps['0xB674F3fd5F43464dB0448a57529eAF37F04cceA5']!['1']).toEqual([
        { ...SUBMITTED_ACCOUNT_OP, status: 'broadcasted-but-not-confirmed' }
      ])
    })

    test('setAccountOpBalanceChanges stores an empty array after 3 failures', async () => {
      const { controller, sessionId } = await prepareTest()
      const nftBalanceChanges = [
        {
          address: '0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e',
          tokenId: 12345n,
          chainId: SUBMITTED_ACCOUNT_OP.chainId,
          balanceChange: 1n
        }
      ]

      await controller.addAccountOp(SUBMITTED_ACCOUNT_OP)

      await controller.setAccountOpBalanceChanges(
        SUBMITTED_ACCOUNT_OP.identifiedBy,
        SUBMITTED_ACCOUNT_OP.accountAddr,
        SUBMITTED_ACCOUNT_OP.chainId,
        new Error('balance changes failed'),
        nftBalanceChanges
      )
      expect(controller.accountsOps[sessionId]!.result.items[0]!.balanceChanges).toBeUndefined()
      expect(
        controller.accountsOps[sessionId]!.result.items[0]!.balanceChangesFetchRetryCount
      ).toBe(1)
      expect(controller.accountsOps[sessionId]!.result.items[0]!.balanceChanges).toBe(undefined)
      expect(controller.accountsOps[sessionId]!.result.items[0]!.nftBalanceChanges).toEqual(
        nftBalanceChanges
      )

      await controller.setAccountOpBalanceChanges(
        SUBMITTED_ACCOUNT_OP.identifiedBy,
        SUBMITTED_ACCOUNT_OP.accountAddr,
        SUBMITTED_ACCOUNT_OP.chainId,
        new Error('balance changes failed'),
        nftBalanceChanges
      )
      expect(controller.accountsOps[sessionId]!.result.items[0]!.balanceChanges).toBeUndefined()
      expect(
        controller.accountsOps[sessionId]!.result.items[0]!.balanceChangesFetchRetryCount
      ).toBe(2)
      expect(controller.accountsOps[sessionId]!.result.items[0]!.balanceChanges).toBe(undefined)

      await controller.setAccountOpBalanceChanges(
        SUBMITTED_ACCOUNT_OP.identifiedBy,
        SUBMITTED_ACCOUNT_OP.accountAddr,
        SUBMITTED_ACCOUNT_OP.chainId,
        new Error('balance changes failed'),
        nftBalanceChanges
      )
      expect(controller.accountsOps[sessionId]!.result.items[0]!.balanceChanges).toEqual([])
      expect(
        controller.accountsOps[sessionId]!.result.items[0]!.balanceChangesFetchRetryCount
      ).toBe(3)
      const balanceChanges = controller.accountsOps[sessionId]!.result.items[0]!.balanceChanges
      expect(balanceChanges).not.toBe(undefined)
      expect(balanceChanges?.length).toBe(0)
      expect(controller.accountsOps[sessionId]!.result.items[0]!.nftBalanceChanges).toEqual(
        nftBalanceChanges
      )
    })

    test('Pagination and filtration handled correctly', async () => {
      const { controller, sessionId } = await prepareTest()

      const accountsOps = [
        {
          accountAddr: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
          signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
          gasLimit: null,
          gasFeePayment: {
            isGasTank: false,
            paidBy: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
            inToken: '0x0000000000000000000000000000000000000000',
            amount: 1n,
            simulatedGasLimit: 1n,
            gasPrice: 1n
          },
          chainId: 1n,
          nonce: 225n,
          signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
          calls: [
            {
              to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
              value: BigInt(0),
              data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
            }
          ],
          txnId: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb',
          status: 'broadcasted-but-not-confirmed',
          identifiedBy: {
            type: 'Transaction',
            identifier: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb'
          }
        },
        {
          accountAddr: '0x40b38765696e3d5d8d9d834d8aad4bb6e418e489',
          signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
          gasLimit: null,
          gasFeePayment: {
            isGasTank: false,
            paidBy: '0x40b38765696e3d5d8d9d834d8aad4bb6e418e489',
            inToken: '0x0000000000000000000000000000000000000000',
            amount: 1n,
            simulatedGasLimit: 1n,
            gasPrice: 1n
          },
          chainId: 1n,
          nonce: 225n,
          signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
          calls: [
            {
              to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
              value: BigInt(0),
              data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
            }
          ],
          txnId: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb',
          status: 'broadcasted-but-not-confirmed',
          identifiedBy: {
            type: 'Transaction',
            identifier: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb'
          }
        },
        {
          accountAddr: '0x40b38765696e3d5d8d9d834d8aad4bb6e418e489',
          signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
          gasLimit: null,
          gasFeePayment: {
            isGasTank: false,
            paidBy: '0x40b38765696e3d5d8d9d834d8aad4bb6e418e489',
            inToken: '0x0000000000000000000000000000000000000000',
            amount: 1n,
            simulatedGasLimit: 1n,
            gasPrice: 1n
          },
          chainId: 10n,
          nonce: 225n,
          signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
          calls: [
            {
              to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
              value: BigInt(0),
              data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
            }
          ],
          txnId: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb',
          status: 'broadcasted-but-not-confirmed',
          identifiedBy: {
            type: 'Transaction',
            identifier: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb'
          }
        },
        {
          accountAddr: '0x40b38765696e3d5d8d9d834d8aad4bb6e418e489',
          signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
          gasLimit: null,
          gasFeePayment: {
            isGasTank: false,
            paidBy: '0x40b38765696e3d5d8d9d834d8aad4bb6e418e489',
            inToken: '0x0000000000000000000000000000000000000000',
            amount: 1n,
            simulatedGasLimit: 1n,
            gasPrice: 1n
          },
          chainId: 10n,
          nonce: 225n,
          signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
          calls: [
            {
              to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
              value: BigInt(0),
              data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
            }
          ],
          txnId: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb',
          status: 'broadcasted-but-not-confirmed',
          identifiedBy: {
            type: 'Transaction',
            identifier: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb'
          }
        }
      ] as submittedAccountOp.SubmittedAccountOp[]

      for (const accountOp of accountsOps) {
        await controller.addAccountOp(accountOp)
      }

      // For the following criteria, we have 2 matching AccountsOps, these will be paginated on 2 pages (1 AccountOp per page)
      await controller.filterAccountsOps(
        sessionId,
        {
          account: '0x40b38765696e3d5d8d9d834d8aad4bb6e418e489',
          chainId: 10n
        },
        { fromPage: 1, itemsPerPage: 1 }
      )

      const controllerAccountsOps = controller.accountsOps

      expect(controllerAccountsOps[sessionId]!.result).toEqual({
        items: [
          {
            accountAddr: '0x40b38765696e3d5d8d9d834d8aad4bb6e418e489',
            signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
            gasLimit: null,
            gasFeePayment: {
              isGasTank: false,
              paidBy: '0x40b38765696e3d5d8d9d834d8aad4bb6e418e489',
              inToken: '0x0000000000000000000000000000000000000000',
              amount: 1n,
              simulatedGasLimit: 1n,
              gasPrice: 1n
            },
            chainId: 10n,
            nonce: 225n,
            signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
            calls: [
              {
                to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
                value: BigInt(0),
                data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
              }
            ],
            status: 'broadcasted-but-not-confirmed', // everytime we add a new AccountOp, it gets broadcasted-but-not-confirmed status
            txnId: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb',
            identifiedBy: {
              type: 'Transaction',
              identifier: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb'
            }
          }
        ],
        itemsTotal: 2,
        currentPage: 1, // index based
        maxPages: 2
      })
    })

    test('`success` status is set correctly', async () => {
      const { controller, sessionId } = await prepareTest()
      const provider = mainCtrl.providers.providers['1']!
      jest
        .spyOn(provider, 'getTransactionReceipt')
        .mockImplementation(async () => buildMockReceipt({ status: 1 }))

      const accountOp = {
        accountAddr: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
        signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
        gasLimit: null,
        gasFeePayment: {
          isGasTank: false,
          paidBy: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
          inToken: '0x0000000000000000000000000000000000000000',
          amount: 1n,
          simulatedGasLimit: 1n,
          gasPrice: 1n
        },
        chainId: 1n,
        nonce: 225n,
        signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
        calls: [
          {
            to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
            value: BigInt(0),
            data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
          }
        ],
        // this txn is already mined and has `success` status
        txnId: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb',
        status: 'broadcasted-but-not-confirmed',
        identifiedBy: {
          type: 'Transaction',
          identifier: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb'
        },
        timestamp: Date.now() - 31 * 60 * 1000
      } as submittedAccountOp.SubmittedAccountOp

      await controller.addAccountOp(accountOp)
      await controller.updateAccountsOpsStatuses()
      if (
        typeof controller.accountsOps[sessionId]!.result.items[0]!.balanceChanges === 'undefined'
      ) {
        await new Promise<void>((resolve) => {
          const unsubscribe = controller.onUpdate(() => {
            const updatedOp = controller.accountsOps[sessionId]!.result.items[0]

            if (typeof updatedOp?.balanceChanges === 'undefined') return

            unsubscribe()
            resolve()
          })
        })
      }
      expect(controller.accountsOps[sessionId]!.result.itemsTotal).toBe(1)
      expect(controller.accountsOps[sessionId]!.result.currentPage).toBe(0)
      expect(controller.accountsOps[sessionId]!.result.maxPages).toBe(1)
      expect(controller.accountsOps[sessionId]!.result.items[0]).toEqual(
        expect.objectContaining({
          ...accountOp,
          status: 'success',
          blockNumber: controller.accountsOps[sessionId]!.result.items[0]!.blockNumber,
          blockHash: controller.accountsOps[sessionId]!.result.items[0]!.blockHash,
          gasUsed: controller.accountsOps[sessionId]!.result.items[0]!.gasUsed
        })
      )
    })

    test('records and learns Uniswap position NFT balance changes from receipt logs', async () => {
      const { controller } = await prepareTest()
      const provider = mainCtrl.providers.providers['1']!
      const positionManager = '0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e'
      const tokenId = 12345n
      const transferInterface = new Interface([
        'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)'
      ])
      const transferEvent = transferInterface.getEvent('Transfer')
      if (!transferEvent) throw new Error('Missing Transfer event')

      const transferLog = {
        address: positionManager,
        ...transferInterface.encodeEventLog(transferEvent, [
          ZeroAddress,
          SUBMITTED_ACCOUNT_OP.accountAddr,
          tokenId
        ])
      }
      jest
        .spyOn(provider, 'getTransactionReceipt')
        .mockResolvedValue(buildMockReceipt({ logs: [transferLog] }))
      jest.spyOn(mainCtrl.portfolio, 'getTokenBalancesOnBlock').mockResolvedValue([
        [
          '0x',
          {
            address: ZeroAddress,
            amount: 0n,
            chainId: 1n,
            decimals: 18,
            flags: {
              canTopUpGasTank: false,
              isFeeToken: true,
              onGasTank: false,
              rewardsType: null
            },
            marketDataIn: [],
            name: 'Ether',
            priceIn: [],
            symbol: 'ETH'
          }
        ]
      ])
      const addErc721sToBeLearnedSpy = jest.spyOn(mainCtrl.portfolio, 'addErc721sToBeLearned')
      const accountOp = buildSubmittedAccountOp()

      await controller.addAccountOp(accountOp)
      await controller.updateAccountsOpsStatuses()

      const updatedAccountOp = controller.getAccountOpsForAccount({
        accountAddr: accountOp.accountAddr
      })[0]!
      if (updatedAccountOp.nftBalanceChanges === undefined) {
        await new Promise<void>((resolve) => {
          const unsubscribe = controller.onUpdate(() => {
            if (updatedAccountOp.nftBalanceChanges === undefined) return

            unsubscribe()
            resolve()
          })
        })
      }

      expect(addErc721sToBeLearnedSpy).toHaveBeenCalledWith(
        [[getAddress(positionManager), [tokenId]]],
        accountOp.accountAddr,
        accountOp.chainId
      )
      expect(updatedAccountOp.nftBalanceChanges).toEqual([
        {
          address: getAddress(positionManager),
          tokenId,
          chainId: accountOp.chainId,
          balanceChange: 1n
        }
      ])
    })

    test('`failed` status is set correctly', async () => {
      const { controller, sessionId } = await prepareTest()
      const provider = mainCtrl.providers.providers['1']!
      jest
        .spyOn(provider, 'getTransactionReceipt')
        .mockImplementation(async () => buildMockReceipt({ status: 0 }))

      const accountOp = {
        accountAddr: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
        signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
        gasLimit: null,
        gasFeePayment: {
          isGasTank: false,
          paidBy: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
          inToken: '0x0000000000000000000000000000000000000000',
          amount: 1n,
          simulatedGasLimit: 1n,
          gasPrice: 1n
        },
        chainId: 1n,
        nonce: 225n,
        signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
        calls: [
          {
            to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
            value: BigInt(0),
            data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
          }
        ],
        // this txn is already mined, but has `fail` status
        txnId: '0x67ec3acc5274a88c50d1e79e9b9d4c2c3d5e0e3ba3cc33b32d65f3fdb3b5a258',
        status: 'broadcasted-but-not-confirmed',
        identifiedBy: {
          type: 'Transaction',
          identifier: '0x67ec3acc5274a88c50d1e79e9b9d4c2c3d5e0e3ba3cc33b32d65f3fdb3b5a258'
        }
      } as submittedAccountOp.SubmittedAccountOp

      await controller.addAccountOp(accountOp)
      await controller.updateAccountsOpsStatuses()
      const controllerAccountsOps = controller.accountsOps

      expect(controllerAccountsOps[sessionId]!.result.itemsTotal).toBe(1)
      expect(controllerAccountsOps[sessionId]!.result.currentPage).toBe(0)
      expect(controllerAccountsOps[sessionId]!.result.maxPages).toBe(1)
      expect(controllerAccountsOps[sessionId]!.result.items[0]).toEqual(
        expect.objectContaining({
          ...accountOp,
          status: 'failure',
          blockNumber: controller.accountsOps[sessionId]!.result.items[0]!.blockNumber,
          blockHash: controller.accountsOps[sessionId]!.result.items[0]!.blockHash,
          gasUsed: controller.accountsOps[sessionId]!.result.items[0]!.gasUsed
        })
      )
    })

    test('expires unresolved account ops only after 30 minutes', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest()
      const provider = mainCtrl.providers.providers['1']!
      jest
        .spyOn(provider, 'getTransactionReceipt')
        .mockRejectedValue(new Error('status lookup failed'))

      const recentAccountOp = buildSubmittedAccountOp({
        timestamp: Date.now() - 29 * 60 * 1000
      })
      const expiredAccountOp = buildSubmittedAccountOp({
        timestamp: Date.now() - 31 * 60 * 1000
      })

      await controller.addAccountOp(recentAccountOp)
      await controller.addAccountOp(expiredAccountOp)
      await controller.updateAccountsOpsStatuses()

      const accountOps = controller.getAccountOpsForAccount({
        accountAddr: recentAccountOp.accountAddr
      })
      expect(accountOps.find(({ id }) => id === recentAccountOp.id)?.status).toBe(
        AccountOpStatus.BroadcastedButNotConfirmed
      )
      expect(accountOps.find(({ id }) => id === expiredAccountOp.id)?.status).toBe(
        AccountOpStatus.BroadcastButStuck
      )
      restore()
    })

    test('expires an old transaction that remains pending without a receipt', async () => {
      const { controller } = await prepareTest()
      const provider = mainCtrl.providers.providers['1']!
      jest.spyOn(provider, 'getTransactionReceipt').mockResolvedValue(null)
      jest.spyOn(provider, 'getTransaction').mockResolvedValue({} as any)
      const accountOp = buildSubmittedAccountOp({
        timestamp: Date.now() - 31 * 60 * 1000
      })

      await controller.addAccountOp(accountOp)
      await controller.updateAccountsOpsStatuses()

      expect(
        controller.getAccountOpsForAccount({ accountAddr: accountOp.accountAddr })[0]?.status
      ).toBe(AccountOpStatus.BroadcastButStuck)
    })

    test('expires an old account op when its provider is unavailable', async () => {
      const { controller } = await prepareTest()
      jest.spyOn(mainCtrl.providers, 'providers', 'get').mockReturnValue({})
      const accountOp = buildSubmittedAccountOp({
        timestamp: Date.now() - 31 * 60 * 1000
      })

      await controller.addAccountOp(accountOp)
      await controller.updateAccountsOpsStatuses()

      expect(
        controller.getAccountOpsForAccount({ accountAddr: accountOp.accountAddr })[0]?.status
      ).toBe(AccountOpStatus.BroadcastButStuck)
    })

    test('checks old pending account ops even when 50 newer operations are finalized', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest()
      const provider = mainCtrl.providers.providers['1']!
      jest
        .spyOn(provider, 'getTransactionReceipt')
        .mockRejectedValue(new Error('status lookup failed'))
      const expiredAccountOp = buildSubmittedAccountOp({
        timestamp: Date.now() - 31 * 60 * 1000
      })
      await controller.addAccountOp(expiredAccountOp)

      for (let i = 0; i < 50; i++) {
        await controller.addAccountOp(
          buildSubmittedAccountOp({
            status: AccountOpStatus.Success,
            timestamp: Date.now() + i,
            balanceChanges: []
          })
        )
      }

      await controller.updateAccountsOpsStatuses()

      const accountOps = controller.getAccountOpsForAccount({
        accountAddr: expiredAccountOp.accountAddr
      })
      expect(accountOps.find(({ id }) => id === expiredAccountOp.id)?.status).toBe(
        AccountOpStatus.BroadcastButStuck
      )
      restore()
    })

    test('expires every unresolved call in an old multiple-transaction account op', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest()
      const provider = mainCtrl.providers.providers['1']!
      jest
        .spyOn(provider, 'getTransactionReceipt')
        .mockRejectedValue(new Error('status lookup failed'))
      const accountOp = buildSubmittedAccountOp({
        identifiedBy: {
          type: 'MultipleTxns',
          identifier: '0xtransaction-1-0xtransaction-2'
        },
        calls: [
          {
            ...SUBMITTED_ACCOUNT_OP.calls[0]!,
            txnId: '0xtransaction-1',
            status: AccountOpStatus.BroadcastedButNotConfirmed
          },
          {
            ...SUBMITTED_ACCOUNT_OP.calls[0]!,
            txnId: '0xtransaction-2',
            status: AccountOpStatus.BroadcastedButNotConfirmed
          }
        ],
        timestamp: Date.now() - 31 * 60 * 1000
      })

      await controller.addAccountOp(accountOp)
      await controller.updateAccountsOpsStatuses()

      const updatedAccountOp = controller.getAccountOpsForAccount({
        accountAddr: accountOp.accountAddr
      })[0]!
      expect(updatedAccountOp.status).toBe(AccountOpStatus.BroadcastButStuck)
      expect(updatedAccountOp.calls.map(({ status }) => status)).toEqual([
        AccountOpStatus.BroadcastButStuck,
        AccountOpStatus.BroadcastButStuck
      ])
      restore()
    })

    describe('Replaced by fee (same eoaNonce as a confirmed op)', () => {
      const PREVIOUS_TXN_ID = `0x${'aa'.repeat(32)}`
      const PENDING_TXN_ID = `0x${'bb'.repeat(32)}`

      const setupOps = async ({
        receiptsByTxnId,
        txnIdsInMempool = [],
        previousOpPaidBy
      }: {
        receiptsByTxnId: Record<string, any>
        txnIdsInMempool?: string[]
        previousOpPaidBy?: string
      }) => {
        const { controller } = await prepareTest()
        const provider = mainCtrl.providers.providers['1']!
        const getTransactionReceiptSpy = jest
          .spyOn(provider, 'getTransactionReceipt')
          .mockImplementation(async (txnId: string) => receiptsByTxnId[txnId] ?? null)
        jest
          .spyOn(provider, 'getTransaction')
          .mockImplementation(async (txnId: string) =>
            txnIdsInMempool.includes(txnId) ? ({ hash: txnId } as any) : null
          )

        const previousOp = buildSubmittedAccountOp({
          status: AccountOpStatus.Success,
          eoaNonce: 5n,
          txnId: PREVIOUS_TXN_ID,
          identifiedBy: { type: 'Transaction', identifier: PREVIOUS_TXN_ID },
          timestamp: Date.now() - 1000,
          ...(previousOpPaidBy && {
            gasFeePayment: { ...SUBMITTED_ACCOUNT_OP.gasFeePayment!, paidBy: previousOpPaidBy }
          })
        })
        const pendingOp = buildSubmittedAccountOp({
          eoaNonce: 5n,
          txnId: PENDING_TXN_ID,
          identifiedBy: { type: 'Transaction', identifier: PENDING_TXN_ID }
        })
        await controller.addAccountOp(previousOp)
        await controller.addAccountOp(pendingOp)

        const pollStatuses = async () => {
          const result = await controller.updateAccountsOpsStatuses([pendingOp.accountAddr])
          const updatedPendingOp = controller
            .getAccountOpsForAccount({ accountAddr: pendingOp.accountAddr })
            .find(({ id }) => id === pendingOp.id)

          return { result: result[pendingOp.accountAddr]!, pendingOp: updatedPendingOp }
        }

        return { pollStatuses, getTransactionReceiptSpy }
      }

      test('marks an op without a receipt as replaced and hands it back so its simulation is discarded', async () => {
        const { pollStatuses } = await setupOps({
          receiptsByTxnId: { [PREVIOUS_TXN_ID]: buildMockReceipt() }
        })

        const { result, pendingOp } = await pollStatuses()

        expect(pendingOp?.status).toBe(AccountOpStatus.UnknownButPastNonce)
        expect(result.updatedAccountsOps.map(({ id }) => id)).toContain(pendingOp?.id)
      })

      test('an op whose own receipt succeeded is Success even if it shares the eoaNonce', async () => {
        // e.g. eoaNonce holds the fee payer's nonce (byOtherEOA) or a stale value, so it
        // collides with an older, unrelated op on the same account and chain
        const { pollStatuses, getTransactionReceiptSpy } = await setupOps({
          receiptsByTxnId: {
            [PREVIOUS_TXN_ID]: buildMockReceipt(),
            [PENDING_TXN_ID]: buildMockReceipt({ status: 1 })
          }
        })

        const { result, pendingOp } = await pollStatuses()

        // The op's own receipt wins over the eoaNonce match, so it isn't shown as "Replaced by fee"
        expect(getTransactionReceiptSpy).toHaveBeenCalledWith(PENDING_TXN_ID)
        expect(pendingOp?.status).toBe(AccountOpStatus.Success)
        expect(result.chainsToUpdate).toEqual([1n])
      })

      test('an op is not replaced by a confirmed op with the same eoaNonce paid by another EOA', async () => {
        // eoaNonce is the payer's nonce, so nonces of different payers are unrelated
        const { pollStatuses } = await setupOps({
          receiptsByTxnId: { [PREVIOUS_TXN_ID]: buildMockReceipt() },
          previousOpPaidBy: '0x2222222222222222222222222222222222222222'
        })

        const { pendingOp } = await pollStatuses()

        expect(pendingOp?.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
      })

      test('compares the payer case-insensitively', async () => {
        const { pollStatuses } = await setupOps({
          receiptsByTxnId: { [PREVIOUS_TXN_ID]: buildMockReceipt() },
          previousOpPaidBy: SUBMITTED_ACCOUNT_OP.gasFeePayment!.paidBy.toLowerCase()
        })

        const { pendingOp } = await pollStatuses()

        expect(pendingOp?.status).toBe(AccountOpStatus.UnknownButPastNonce)
      })

      test('an op still in the mempool is not marked as replaced while it waits', async () => {
        const { pollStatuses } = await setupOps({
          receiptsByTxnId: { [PREVIOUS_TXN_ID]: buildMockReceipt() },
          txnIdsInMempool: [PENDING_TXN_ID]
        })

        const { pendingOp } = await pollStatuses()

        expect(pendingOp?.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
      })

      test('a failed receipt makes the op Failure, not replaced', async () => {
        const { pollStatuses } = await setupOps({
          receiptsByTxnId: {
            [PREVIOUS_TXN_ID]: buildMockReceipt(),
            [PENDING_TXN_ID]: buildMockReceipt({ status: 0 })
          }
        })

        const { pendingOp } = await pollStatuses()

        expect(pendingOp?.status).toBe(AccountOpStatus.Failure)
      })
    })

    describe('Other accounts of the wallet that a confirmed op changes', () => {
      const ERC20 = new Interface(['function transfer(address to, uint256 amount)'])
      const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
      const OTHER_WALLET_ACCOUNT = ACCOUNTS[0]!.addr
      const EXTERNAL_ACCOUNT = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'

      const confirmTransfer = async ({ to, paidBy }: { to: string; paidBy: string }) => {
        const { controller } = await prepareTest()
        jest
          .spyOn(mainCtrl.providers.providers['1']!, 'getTransactionReceipt')
          .mockResolvedValue(buildMockReceipt())
        const op = buildSubmittedAccountOp({
          calls: [{ to: TOKEN, value: 0n, data: ERC20.encodeFunctionData('transfer', [to, 1n]) }],
          gasFeePayment: { ...SUBMITTED_ACCOUNT_OP.gasFeePayment!, paidBy }
        })
        await controller.addAccountOp(op)

        const result = await controller.updateAccountsOpsStatuses([op.accountAddr])

        return result[op.accountAddr]!
      }

      test('marks the portfolio of a recipient, whose balance changed', async () => {
        const { portfoliosToUpdate } = await confirmTransfer({
          to: OTHER_WALLET_ACCOUNT,
          paidBy: SUBMITTED_ACCOUNT_OP.accountAddr
        })

        expect(portfoliosToUpdate).toEqual({ [OTHER_WALLET_ACCOUNT]: [1n] })
      })

      test('marks the portfolio of a separate fee payer, but not of a recipient outside the wallet', async () => {
        const { portfoliosToUpdate } = await confirmTransfer({
          to: EXTERNAL_ACCOUNT,
          paidBy: OTHER_WALLET_ACCOUNT.toLowerCase()
        })

        expect(portfoliosToUpdate).toEqual({ [OTHER_WALLET_ACCOUNT]: [1n] })
      })
    })

    describe('A batch sent as one txn per call', () => {
      const APPROVAL_TXN_ID = `0x${'a1'.repeat(32)}` as const
      const SWAP_TXN_ID = `0x${'a2'.repeat(32)}` as const
      const USDC_ADDR = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
      const erc20TransferInterface = new Interface([
        'event Transfer(address indexed from, address indexed to, uint256 value)'
      ])
      const usdcTransferLog = {
        address: USDC_ADDR,
        ...erc20TransferInterface.encodeEventLog('Transfer', [
          SUBMITTED_ACCOUNT_OP.accountAddr,
          '0x0000000000000000000000000000000000000001',
          1n
        ])
      }

      const setupBatch = async (txnIds: `0x${string}`[]) => {
        const { controller } = await prepareTest()
        const provider = mainCtrl.providers.providers['1']!
        const receiptsByTxnId: Record<string, any> = {}
        const getTransactionReceiptSpy = jest
          .spyOn(provider, 'getTransactionReceipt')
          .mockImplementation(async (txnId: string) => receiptsByTxnId[txnId] ?? null)
        // The txns without a receipt wait in the mempool
        jest
          .spyOn(provider, 'getTransaction')
          .mockImplementation(async (txnId: string) => ({ hash: txnId }) as any)
        const balanceChangesSpy = jest
          .spyOn(controller, 'updateAccountOpBalanceChanges')
          .mockResolvedValue([])
        // A completed op without balance changes is also backfilled when the open Activity
        // refreshes. It reads the receipts and the balance changes again on its own timing, so
        // it would blur the counts below
        jest.spyOn(controller, 'backfillAccountOpBalanceChangesAndPersist').mockResolvedValue()
        const addTokensToBeLearnedSpy = jest
          .spyOn(mainCtrl.portfolio, 'addTokensToBeLearned')
          .mockReturnValue(true)

        const accountOp = buildSubmittedAccountOp({
          identifiedBy: { type: 'MultipleTxns', identifier: txnIds.join('-') },
          calls: txnIds.map((txnId) => ({
            ...SUBMITTED_ACCOUNT_OP.calls[0]!,
            txnId,
            status: AccountOpStatus.BroadcastedButNotConfirmed
          }))
        })
        await controller.addAccountOp(accountOp)

        const pollStatuses = async () => {
          const result = await controller.updateAccountsOpsStatuses([accountOp.accountAddr])
          const op = controller.getAccountOpsForAccount({ accountAddr: accountOp.accountAddr })[0]!
          return { result: result[accountOp.accountAddr]!, op }
        }

        return {
          pollStatuses,
          provider,
          receiptsByTxnId,
          getTransactionReceiptSpy,
          balanceChangesSpy,
          addTokensToBeLearnedSpy
        }
      }

      test('handles the receipt of a confirmed call only once while the next call waits', async () => {
        const { pollStatuses, receiptsByTxnId, balanceChangesSpy, addTokensToBeLearnedSpy } =
          await setupBatch([APPROVAL_TXN_ID, SWAP_TXN_ID])
        receiptsByTxnId[APPROVAL_TXN_ID] = buildMockReceipt({
          hash: APPROVAL_TXN_ID,
          blockNumber: 100,
          logs: [usdcTransferLog]
        })

        const first = await pollStatuses()
        expect(first.op.calls.map(({ status }) => status)).toEqual([
          AccountOpStatus.Success,
          AccountOpStatus.BroadcastedButNotConfirmed
        ])
        expect(first.result.chainsToUpdate).toEqual([1n])
        expect(addTokensToBeLearnedSpy).toHaveBeenCalledTimes(1)

        // The approval's receipt comes back on every check while the swap waits
        const second = await pollStatuses()
        const third = await pollStatuses()

        expect(second.result.chainsToUpdate).toEqual([])
        expect(third.result.chainsToUpdate).toEqual([])
        expect(addTokensToBeLearnedSpy).toHaveBeenCalledTimes(1)
        expect(balanceChangesSpy).not.toHaveBeenCalled()
        expect(third.op.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
      })

      test('completes with the receipts of all the calls once the last one is confirmed', async () => {
        const { pollStatuses, receiptsByTxnId, balanceChangesSpy } = await setupBatch([
          APPROVAL_TXN_ID,
          SWAP_TXN_ID
        ])
        receiptsByTxnId[APPROVAL_TXN_ID] = buildMockReceipt({
          hash: APPROVAL_TXN_ID,
          blockNumber: 100,
          logs: [usdcTransferLog]
        })
        await pollStatuses()
        await pollStatuses()

        receiptsByTxnId[SWAP_TXN_ID] = buildMockReceipt({ hash: SWAP_TXN_ID, blockNumber: 103 })
        const { result, op } = await pollStatuses()

        expect(op.status).toBe(AccountOpStatus.Success)
        expect(op.calls.map(({ blockNumber }) => blockNumber)).toEqual([100, 103])
        expect(result.chainsToUpdate).toEqual([1n])
        expect(balanceChangesSpy).toHaveBeenCalledTimes(1)
        const [, , tokenAddrs, receiptBlockNumber, prevBlockNumber, receipts] =
          balanceChangesSpy.mock.calls[0]!
        expect(tokenAddrs).toContain(USDC_ADDR)
        expect(receiptBlockNumber).toBe(103)
        expect(prevBlockNumber).toBe(99)
        expect(receipts?.map(({ hash }) => hash)).toEqual([APPROVAL_TXN_ID, SWAP_TXN_ID])
      })

      test('completes a batch of more than 3 calls on an RPC without batching', async () => {
        const txnIds = ['1', '2', '3', '4', '5'].map((digit) => `0x${digit.repeat(64)}` as const)
        const { pollStatuses, provider, receiptsByTxnId, getTransactionReceiptSpy } =
          await setupBatch(txnIds)
        txnIds.forEach((txnId, i) => {
          receiptsByTxnId[txnId] = buildMockReceipt({ hash: txnId, blockNumber: 100 + i })
        })
        let receiptRequestsInFlight = 0
        let maxReceiptRequestsInFlight = 0
        getTransactionReceiptSpy.mockImplementation(async (txnId: string) => {
          receiptRequestsInFlight++
          maxReceiptRequestsInFlight = Math.max(maxReceiptRequestsInFlight, receiptRequestsInFlight)
          await Promise.resolve()
          receiptRequestsInFlight--
          return receiptsByTxnId[txnId] ?? null
        })
        const batchMaxCount = provider.batchMaxCount
        provider.batchMaxCount = 1

        try {
          const { op } = await pollStatuses()

          expect(op.status).toBe(AccountOpStatus.Success)
          expect(op.calls.map(({ status }) => status)).toEqual(
            txnIds.map(() => AccountOpStatus.Success)
          )
          expect(getTransactionReceiptSpy).toHaveBeenCalledTimes(txnIds.length)
          expect(maxReceiptRequestsInFlight).toBe(3)
        } finally {
          provider.batchMaxCount = batchMaxCount
        }
      })
    })

    describe('Replaced by a txn the wallet did not record under this account', () => {
      const PENDING_TXN_ID = `0x${'cc'.repeat(32)}`
      const PAYER_ADDR = '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175'
      const PAYER_NONCE = 5n
      const ACCOUNT_NONCE = 225n

      const setupOp = async ({
        broadcastOption = BROADCAST_OPTIONS.byOtherEOA,
        payerTxnCount = Number(PAYER_NONCE),
        accountNonce = ACCOUNT_NONCE as bigint | null,
        receipts = [null] as any[],
        isInMempool = false
      }: {
        broadcastOption?: string
        /** What the RPC counts for the payer on the latest block */
        payerTxnCount?: number
        /** What the chain counts for the account, or null when it can't be read */
        accountNonce?: bigint | null
        /** The answers to successive receipt lookups, the last one repeats */
        receipts?: any[]
        isInMempool?: boolean
      } = {}) => {
        const { controller } = await prepareTest()
        const provider = mainCtrl.providers.providers['1']!
        const receiptLookup = jest.spyOn(provider, 'getTransactionReceipt')
        receipts.forEach((receipt, i) => {
          if (i < receipts.length - 1) receiptLookup.mockResolvedValueOnce(receipt)
          else receiptLookup.mockResolvedValue(receipt)
        })
        jest
          .spyOn(provider, 'getTransaction')
          .mockResolvedValue(isInMempool ? ({ hash: PENDING_TXN_ID } as any) : null)
        const payerTxnCountLookup = jest
          .spyOn(provider, 'getTransactionCount')
          .mockResolvedValue(payerTxnCount)
        const accountNonceLookup = jest
          .spyOn(mainCtrl.accounts, 'getLatestAccountNonce')
          .mockResolvedValue(accountNonce)
        jest.spyOn(mainCtrl.portfolio, 'getTokenBalancesOnBlock').mockResolvedValue([])

        const pendingOp = buildSubmittedAccountOp({
          eoaNonce: PAYER_NONCE,
          nonce: ACCOUNT_NONCE,
          txnId: PENDING_TXN_ID,
          identifiedBy: { type: 'Transaction', identifier: PENDING_TXN_ID },
          gasFeePayment: {
            ...SUBMITTED_ACCOUNT_OP.gasFeePayment!,
            paidBy: PAYER_ADDR,
            broadcastOption
          }
        })
        await controller.addAccountOp(pendingOp)

        const pollStatuses = async () => {
          await controller.updateAccountsOpsStatuses([pendingOp.accountAddr])
          return controller
            .getAccountOpsForAccount({ accountAddr: pendingOp.accountAddr })
            .find(({ id }) => id === pendingOp.id)
        }

        return { pollStatuses, payerTxnCountLookup, accountNonceLookup, provider }
      }

      test('an op paid by an EOA is replaced when that EOA sends another txn at its nonce', async () => {
        // e.g. the EOA sent a Replace from its own account, so the account has no op for it
        const { pollStatuses, payerTxnCountLookup } = await setupOp({
          payerTxnCount: Number(PAYER_NONCE) + 1
        })

        const op = await pollStatuses()

        expect(payerTxnCountLookup).toHaveBeenCalledWith(PAYER_ADDR, 'latest')
        expect(op?.status).toBe(AccountOpStatus.UnknownButPastNonce)
      })

      test('an op is replaced when the chain used its account nonce, e.g. from another device', async () => {
        const { pollStatuses } = await setupOp({ accountNonce: ACCOUNT_NONCE + 1n })

        const op = await pollStatuses()

        expect(op?.status).toBe(AccountOpStatus.UnknownButPastNonce)
      })

      test('an op stays pending while the chain has not used its nonces yet', async () => {
        const { pollStatuses, accountNonceLookup } = await setupOp()

        const op = await pollStatuses()

        expect(accountNonceLookup).toHaveBeenCalled()
        expect(op?.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
      })

      test('an op stays pending when the account nonce can not be read', async () => {
        const { pollStatuses } = await setupOp({ accountNonce: null })

        const op = await pollStatuses()

        expect(op?.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
      })

      test('an op stays pending when the txn count of its payer can not be read', async () => {
        const { pollStatuses, payerTxnCountLookup } = await setupOp({
          accountNonce: ACCOUNT_NONCE + 1n
        })
        payerTxnCountLookup.mockRejectedValue(new Error('RPC is down'))

        const op = await pollStatuses()

        expect(op?.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
      })

      test('an op with a receipt is Success and the nonces are not read', async () => {
        const { pollStatuses, payerTxnCountLookup, accountNonceLookup } = await setupOp({
          payerTxnCount: Number(PAYER_NONCE) + 1,
          accountNonce: ACCOUNT_NONCE + 1n,
          receipts: [buildMockReceipt()]
        })

        const op = await pollStatuses()

        expect(op?.status).toBe(AccountOpStatus.Success)
        expect(payerTxnCountLookup).not.toHaveBeenCalled()
        expect(accountNonceLookup).not.toHaveBeenCalled()
      })

      test('an op mined while its nonces were read is not marked as replaced', async () => {
        // The nonce is counted because the op itself was mined, so it is not replaced
        const { pollStatuses } = await setupOp({
          payerTxnCount: Number(PAYER_NONCE) + 1,
          receipts: [null, buildMockReceipt()]
        })

        const op = await pollStatuses()

        expect(op?.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
      })

      test('an op still in the mempool does not read the nonces', async () => {
        const { pollStatuses, payerTxnCountLookup, accountNonceLookup } = await setupOp({
          payerTxnCount: Number(PAYER_NONCE) + 1,
          accountNonce: ACCOUNT_NONCE + 1n,
          isInMempool: true
        })

        const op = await pollStatuses()

        expect(op?.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
        expect(payerTxnCountLookup).not.toHaveBeenCalled()
        expect(accountNonceLookup).not.toHaveBeenCalled()
      })

      test('an op sent by a bundler does not use the nonces of the wallet', async () => {
        const { pollStatuses, payerTxnCountLookup, accountNonceLookup } = await setupOp({
          broadcastOption: BROADCAST_OPTIONS.byBundler,
          payerTxnCount: Number(PAYER_NONCE) + 1,
          accountNonce: ACCOUNT_NONCE + 1n
        })

        const op = await pollStatuses()

        expect(op?.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
        expect(payerTxnCountLookup).not.toHaveBeenCalled()
        expect(accountNonceLookup).not.toHaveBeenCalled()
      })
    })

    describe('Pending for more than 30 minutes', () => {
      const PENDING_TXN_ID = `0x${'dd'.repeat(32)}` as const
      const PENDING_FOR_MS = 31 * 60 * 1000

      const setupOldOp = async ({
        broadcastOption = BROADCAST_OPTIONS.bySelf,
        isInMempool,
        identifiedBy = { type: 'Transaction', identifier: PENDING_TXN_ID },
        calls
      }: {
        broadcastOption?: string
        isInMempool: boolean
        identifiedBy?: submittedAccountOp.SubmittedAccountOp['identifiedBy']
        calls?: submittedAccountOp.SubmittedAccountOp['calls']
      }) => {
        const { controller } = await prepareTest()
        const provider = mainCtrl.providers.providers['1']!
        jest.spyOn(provider, 'getTransactionReceipt').mockResolvedValue(null)
        jest
          .spyOn(provider, 'getTransaction')
          .mockResolvedValue(isInMempool ? ({ hash: PENDING_TXN_ID } as any) : null)
        jest.spyOn(provider, 'getTransactionCount').mockResolvedValue(0)
        jest.spyOn(mainCtrl.accounts, 'getLatestAccountNonce').mockResolvedValue(0n)

        const accountOp = buildSubmittedAccountOp({
          eoaNonce: 5n,
          txnId: PENDING_TXN_ID,
          identifiedBy,
          timestamp: Date.now() - PENDING_FOR_MS,
          gasFeePayment: { ...SUBMITTED_ACCOUNT_OP.gasFeePayment!, broadcastOption },
          ...(calls && { calls })
        })
        await controller.addAccountOp(accountOp)

        const pollStatuses = async () => {
          await controller.updateAccountsOpsStatuses([accountOp.accountAddr])
          return controller.getAccountOpsForAccount({ accountAddr: accountOp.accountAddr })[0]!
        }

        return { pollStatuses, controller, provider, accountOp }
      }

      test('a txn the account sent stays pending while it is in the mempool', async () => {
        const { pollStatuses } = await setupOldOp({ isInMempool: true })

        const op = await pollStatuses()

        expect(op.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
      })

      test('a txn the account sent is stuck once it is gone from the mempool and not mined', async () => {
        const { pollStatuses } = await setupOldOp({ isInMempool: false })

        const op = await pollStatuses()

        expect(op.status).toBe(AccountOpStatus.BroadcastButStuck)
      })

      test('a txn the account sent stays pending when the lookup fails, as it may still be mined', async () => {
        const { pollStatuses, provider } = await setupOldOp({ isInMempool: false })
        jest.spyOn(provider, 'getTransactionReceipt').mockRejectedValue(new Error('RPC is down'))

        const op = await pollStatuses()

        expect(op.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
      })

      test('a txn sent by the bundler is stuck after 30 minutes even if it is in the mempool', async () => {
        const { pollStatuses } = await setupOldOp({
          broadcastOption: BROADCAST_OPTIONS.byBundler,
          isInMempool: true
        })

        const op = await pollStatuses()

        expect(op.status).toBe(AccountOpStatus.BroadcastButStuck)
      })

      test('a batch sent one txn at a time stays pending while one of its txns is in the mempool', async () => {
        const MEMPOOL_TXN_ID = `0x${'ee'.repeat(32)}` as const
        const { pollStatuses, provider } = await setupOldOp({
          isInMempool: false,
          identifiedBy: {
            type: 'MultipleTxns',
            identifier: `${PENDING_TXN_ID}-${MEMPOOL_TXN_ID}`
          },
          calls: [PENDING_TXN_ID, MEMPOOL_TXN_ID].map((txnId) => ({
            ...SUBMITTED_ACCOUNT_OP.calls[0]!,
            txnId,
            status: AccountOpStatus.BroadcastedButNotConfirmed
          }))
        })
        jest
          .spyOn(provider, 'getTransaction')
          .mockImplementation(async (txnId: string) =>
            txnId === MEMPOOL_TXN_ID ? ({ hash: txnId } as any) : null
          )

        const op = await pollStatuses()

        expect(op.status).toBe(AccountOpStatus.BroadcastedButNotConfirmed)
        expect(op.calls.map(({ status }) => status)).toEqual([
          AccountOpStatus.BroadcastedButNotConfirmed,
          AccountOpStatus.BroadcastedButNotConfirmed
        ])
      })

      test('a txn the account sent is stuck after 30 minutes when its provider is unavailable', async () => {
        const { controller, accountOp } = await setupOldOp({ isInMempool: true })
        // Nothing can say if it is still in the mempool, so only the time counts
        jest.spyOn(mainCtrl.providers, 'providers', 'get').mockReturnValue({})

        await controller.updateAccountsOpsStatuses([accountOp.accountAddr])

        expect(
          controller.getAccountOpsForAccount({ accountAddr: accountOp.accountAddr })[0]?.status
        ).toBe(AccountOpStatus.BroadcastButStuck)
      })
    })

    test('should display pending txns banners', async () => {
      const { controller } = await prepareTest()

      const accountOp = {
        ...SUBMITTED_ACCOUNT_OP,
        status: AccountOpStatus.BroadcastedButNotConfirmed,
        timestamp: Date.now()
      }

      await controller.addAccountOp(accountOp)

      expect(controller.banners.length).toBe(1)
      expect(controller.banners[0]!.category).toBe('pending-to-be-confirmed-acc-ops')
      expect(controller.banners[0]!.meta!.accountOpsCount).toBe(1)
      await controller.addAccountOp({ ...accountOp, timestamp: Date.now() })
      expect(controller.banners.length).toBe(1)
      expect(controller.banners[0]!.category).toBe('pending-to-be-confirmed-acc-ops')
      expect(controller.banners[0]!.meta!.accountOpsCount).toBe(2)
    })
    test('should display failed txns banners and hide them on session removal', async () => {
      const { controller } = await prepareTest()
      const provider = mainCtrl.providers.providers['1']!
      jest
        .spyOn(provider, 'getTransactionReceipt')
        .mockImplementation(async () => buildMockReceipt({ status: 0 }))

      const accountOp = {
        ...SUBMITTED_ACCOUNT_OP,
        status: AccountOpStatus.BroadcastedButNotConfirmed,
        timestamp: Date.now()
      }

      await controller.addAccountOp(accountOp)

      expect(controller.banners.length).toBe(1)
      expect(controller.banners[0]!.category).toBe('pending-to-be-confirmed-acc-ops')
      const spy = jest.spyOn(submittedAccountOp, 'updateOpStatus')
      spy.mockImplementationOnce((op) => {
        op.status = AccountOpStatus.Rejected
        return op
      })

      await controller.updateAccountsOpsStatuses()
      expect(controller.banners.length).toBe(1)
      expect(controller.banners[0]!.category).toBe('failed-acc-ops')
      expect(controller.banners[0]!.meta!.seen).toBe(false)
      await controller.filterAccountsOps('dashboard-test-id', {
        account: accountOp.accountAddr
      })
      expect(controller.banners[0]!.meta!.seen).toBe(true)
      controller.resetAccountsOpsFilters('dashboard-test-id')
      expect(controller.banners.length).toBe(0)
    })

    test('hideFailedBannerForRetriedOp hides the failed banner but keeps the op in history', async () => {
      const { controller } = await prepareTest()
      const provider = mainCtrl.providers.providers['1']!
      jest
        .spyOn(provider, 'getTransactionReceipt')
        .mockImplementation(async () => buildMockReceipt({ status: 0 }))

      const accountOp = {
        ...SUBMITTED_ACCOUNT_OP,
        status: AccountOpStatus.BroadcastedButNotConfirmed,
        timestamp: Date.now()
      }

      await controller.addAccountOp(accountOp)
      // Read banners while pending so the pending banner gets cached - the failed
      // banner is derived from previously pending (now updated) ops
      expect(controller.banners[0]!.category).toBe('pending-to-be-confirmed-acc-ops')

      const spy = jest.spyOn(submittedAccountOp, 'updateOpStatus')
      spy.mockImplementationOnce((op) => {
        op.status = AccountOpStatus.Failure
        return op
      })
      await controller.updateAccountsOpsStatuses()

      expect(controller.banners.length).toBe(1)
      expect(controller.banners[0]!.category).toBe('failed-acc-ops')
      expect(controller.banners[0]!.meta!.accountOpsCount).toBe(1)

      const op = controller.findByIdentifiedBy(
        accountOp.identifiedBy,
        accountOp.accountAddr,
        accountOp.chainId
      )

      controller.setDashboardBannersSeen('dashboard', accountOp.accountAddr, {
        accountOpIds: [op!.id],
        emitUpdate: true,
        hideImmediately: true
      })

      // Banner is gone
      expect(controller.banners.length).toBe(0)

      // The failed op is still present in the Activity history
      const ops = controller.getAccountOpsForAccount({ accountAddr: accountOp.accountAddr })
      expect(ops.length).toBe(1)
      expect(ops[0]!.status).toBe(AccountOpStatus.Failure)
      expect(ops[0]!.id).toBe(op!.id)
    })

    test('hideFailedBannerForRetriedOp is a no-op for a non-failed op', async () => {
      const { controller } = await prepareTest()

      const accountOp = {
        ...SUBMITTED_ACCOUNT_OP,
        status: AccountOpStatus.BroadcastedButNotConfirmed,
        timestamp: Date.now()
      }
      await controller.addAccountOp(accountOp)

      // Pending banner shows; the op is not failed
      expect(controller.banners[0]!.category).toBe('pending-to-be-confirmed-acc-ops')

      const op = controller.findByIdentifiedBy(
        accountOp.identifiedBy,
        accountOp.accountAddr,
        accountOp.chainId
      )

      controller.setDashboardBannersSeen('dashboard', accountOp.accountAddr, {
        accountOpIds: [op!.id],
        emitUpdate: true,
        hideImmediately: true
      })

      const ops = controller.getAccountOpsForAccount({ accountAddr: accountOp.accountAddr })
      expect(ops[0]!.id).toBe(op!.id)
      expect(controller.banners[0]!.category).toBe('pending-to-be-confirmed-acc-ops')
    })

    // test('`Unknown but past nonce` status is set correctly', async () => {
    //   await selectedAccountCtrl.select({ account: ACCOUNTS[0] })
    //   await accountsCtrl.updateAccountState('0xa07D75aacEFd11b425AF7181958F0F85c312f143')
    //   const controller = new ActivityController(
    //     storageCtrl,
    //     fetch,
    //     callRelayer,
    //     accountsCtrl,
    //     selectedAccountCtrl,
    //     providersCtrl,
    //     networksCtrl,
    //     portfolioCtrl,
    //     () => Promise.resolve()
    //   )

    //   const sessionId = Date.now().toString()

    //   await controller.filterAccountsOps(sessionId, {
    //     account: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
    //     chainId: 1n
    //   })

    //   const accountOp = {
    //     accountAddr: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
    //     signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
    //     gasLimit: null,
    //     gasFeePayment: {
    //       isGasTank: false,
    //       paidBy: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
    //       inToken: '0x0000000000000000000000000000000000000000',
    //       amount: 1n,
    //       simulatedGasLimit: 1n,
    //       gasPrice: 1n
    //     },
    //     chainId: 1n,
    //     nonce: 225n,
    //     signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
    //     calls: [
    //       {
    //         to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
    //         value: BigInt(0),
    //         data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
    //       }
    //     ],
    //     // wrong txn id, so we can simulate nullish getTransactionReceipt()
    //     txnId: '0x0000000000000000000000000000000000000000000000000000000000000001',
    //     status: 'broadcasted-but-not-confirmed',
    //     identifiedBy: {
    //       type: 'Transaction',
    //       identifier: '0x0000000000000000000000000000000000000000000000000000000000000001'
    //     }
    //   } as SubmittedAccountOp
    //   const accountOpCompleted = {
    //     accountAddr: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
    //     signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
    //     gasLimit: null,
    //     gasFeePayment: {
    //       isGasTank: false,
    //       paidBy: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
    //       inToken: '0x0000000000000000000000000000000000000000',
    //       amount: 1n,
    //       simulatedGasLimit: 1n,
    //       gasPrice: 1n
    //     },
    //     chainId: 1n,
    //     nonce: 225n,
    //     signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
    //     calls: [
    //       {
    //         to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
    //         value: BigInt(0),
    //         data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
    //       }
    //     ],
    //     // wrong txn id, so we can simulate nullish getTransactionReceipt()
    //     txnId: '0x0000000000000000000000000000000000000000000000000000000000000001',
    //     status: 'success',
    //     identifiedBy: {
    //       type: 'Transaction',
    //       identifier: '0x0000000000000000000000000000000000000000000000000000000000000001'
    //     }
    //   } as SubmittedAccountOp

    //   await controller.addAccountOp(accountOp)
    //   await controller.addAccountOp(accountOpCompleted)
    //   await controller.updateAccountsOpsStatuses()
    //   const controllerAccountsOps = controller.accountsOps

    //   expect(controllerAccountsOps[sessionId]!.result).toEqual({
    //     items: [accountOpCompleted, { ...accountOp, status: 'unknown-but-past-nonce' }], // we expect unknown-but-past-nonce status here
    //     itemsTotal: 2,
    //     currentPage: 0,
    //     maxPages: 1
    //   })
    // })

    test('Filtered account ops include account ops only on enabled networks', async () => {
      const { controller, sessionId } = await prepareTest()

      const accountsOps = Array.from(Array(20).keys()).map((index) => {
        let chainId = 1n

        if (index >= 15) {
          chainId = 56n
        } else if (index > 8) {
          chainId = 10n
        }

        return {
          ...SUBMITTED_ACCOUNT_OP,
          chainId,
          timestamp: Date.now() + Math.random() * 100,
          nonce: BigInt(index)
        }
      })

      for (const ao of accountsOps) {
        await controller.addAccountOp(ao)
      }

      await controller.filterAccountsOps(
        sessionId,
        {
          account: SUBMITTED_ACCOUNT_OP.accountAddr
        },
        {
          fromPage: 0,
          itemsPerPage: 20
        }
      )

      const controllerAccountsOps1 = controller.accountsOps[sessionId]?.result.items

      expect(controllerAccountsOps1!.filter(({ chainId }) => chainId === 56n).length).toBe(5)

      await mainCtrl.networks.updateNetwork({ disabled: true }, 56n)

      await controller.filterAccountsOps(sessionId, INIT_PARAMS, {
        fromPage: 0,
        itemsPerPage: 20
      })

      const controllerAccountsOps2 = controller.accountsOps

      expect(
        controllerAccountsOps2[sessionId]?.result.items.filter(({ chainId }) => chainId === 56n)
          .length
      ).toBe(0)

      await mainCtrl.networks.updateNetwork({ disabled: false }, 56n)
    })

    test('Keeps no more than 1000 items', async () => {
      const { controller, sessionId } = await prepareTest()

      const accountOp = {
        accountAddr: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
        signingKeyAddr: '0x5Be214147EA1AE3653f289E17fE7Dc17A73AD175',
        gasLimit: null,
        gasFeePayment: {
          isGasTank: false,
          paidBy: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
          inToken: '0x0000000000000000000000000000000000000000',
          amount: 1n,
          simulatedGasLimit: 1n,
          gasPrice: 1n
        },
        chainId: 1n,
        nonce: 225n,
        signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
        calls: [
          {
            to: '0x18Ce9CF7156584CDffad05003410C3633EFD1ad0',
            value: BigInt(0),
            data: '0x23b872dd000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000077777777789a8bbee6c64381e5e89e501fb0e4c80000000000000000000000000000000000000000000000000000000000000089'
          }
        ],
        txnId: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb',
        status: 'broadcasted-but-not-confirmed',
        identifiedBy: {
          type: 'Transaction',
          identifier: '0x891e12877c24a8292fd73fd741897682f38a7bcd497374a6b68e8add89e1c0fb'
        }
      } as submittedAccountOp.SubmittedAccountOp

      const accountsOps = Array.from(Array(1500).keys()).map((key) => ({
        ...accountOp,
        nonce: BigInt(key)
      }))

      for (const ao of accountsOps) {
        await controller.addAccountOp(ao)
      }

      await controller.filterAccountsOps(sessionId, INIT_PARAMS, {
        fromPage: 0,
        itemsPerPage: 1000
      })
      const controllerAccountsOps = controller.accountsOps
      expect(controllerAccountsOps[sessionId]!.result!.itemsTotal).toEqual(1000)
      // newest added item will be added to the beginning of the array
      // in this case newest item is with nonce 1499n and should be at index 0
      expect(controllerAccountsOps[sessionId]!.result!.items[0]!.nonce).toEqual(1499n)
      expect(controllerAccountsOps[sessionId]!.result!.items[999]!.nonce).toEqual(500n)
    })

    test('the next nonce goes past the nonces of the pending ops only', async () => {
      const { controller } = await prepareTest()
      const senderKey = { kind: 'sender' as const, addr: SUBMITTED_ACCOUNT_OP.accountAddr }
      const sentBySelf = (overrides: Partial<submittedAccountOp.SubmittedAccountOp>) =>
        buildSubmittedAccountOp({
          gasFeePayment: {
            ...SUBMITTED_ACCOUNT_OP.gasFeePayment!,
            broadcastOption: BROADCAST_OPTIONS.bySelf
          },
          ...overrides
        })
      const pendingAccountOp = sentBySelf({ eoaNonce: 225n })
      await controller.addAccountOp(pendingAccountOp)
      await controller.addAccountOp(sentBySelf({ eoaNonce: 300n, status: AccountOpStatus.Success }))

      expect(controller.getPendingNonceReservations(1n, [senderKey])).toEqual([
        { accountOpId: pendingAccountOp.id, reserved: { ...senderKey, nonce: 225n } }
      ])
      expect(controller.getNextNonce(senderKey.addr, 1n, 'sender', 225n)).toBe(226n)
      // Another chain, or a chain that already counts the pending txn
      expect(controller.getNextNonce(senderKey.addr, 10n, 'sender', 225n)).toBe(225n)
      expect(controller.getNextNonce(senderKey.addr, 1n, 'sender', 230n)).toBe(230n)
    })
  })

  describe('SignedMessages', () => {
    test('Retrieved from Controller and persisted in Storage', async () => {
      const { controller, sessionId } = await prepareTest('signedMessages')

      const signedMessage: SignedMessage = {
        fromRequestId: 1,
        accountAddr: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
        dapp: {
          icon: '',
          name: 'dapp-name'
        },
        timestamp: 1701345600000,
        content: {
          kind: 'message',
          message: '0x74657374'
        },

        signature: '0x0000000000000000000000005be214147ea1ae3653f289e17fe7dc17a73ad17503',
        chainId: 1n
      }

      await controller.addSignedMessage(signedMessage, '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5')
      const controllerSignedMessages = controller.signedMessages
      const storageSignedMessages = await storage.get('signedMessages', {})

      expect(controllerSignedMessages[sessionId]!.result).toEqual({
        items: [signedMessage],
        itemsTotal: 1,
        currentPage: 0,
        maxPages: 1
      })
      expect(storageSignedMessages['0xB674F3fd5F43464dB0448a57529eAF37F04cceA5']).toEqual([
        signedMessage
      ])
    })

    test('Pagination and filtration handled correctly', async () => {
      const { controller, sessionId } = await prepareTest('signedMessages')

      await controller.addSignedMessage(
        SIGNED_MESSAGE,
        '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5'
      )
      await controller.addSignedMessage(
        SIGNED_MESSAGE,
        '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5'
      )
      await controller.addSignedMessage(
        SIGNED_MESSAGE,
        '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5'
      )

      // For the following criteria, we have 2 matching SignedMessages, these will be paginated on 2 pages (1 Message per page)
      await controller.filterSignedMessages(
        sessionId,
        {
          account: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
          chainId: 10n
        },
        { fromPage: 1, itemsPerPage: 1 }
      )

      const controllerSignedMessages = controller.signedMessages

      expect(controllerSignedMessages[sessionId]!.result).toEqual({
        items: [SIGNED_MESSAGE],
        itemsTotal: 3,
        currentPage: 1, // index based
        maxPages: 3
      })
    })

    test('Keeps no more than 1000 items', async () => {
      const { controller, sessionId } = await prepareTest('signedMessages')

      const signedMessages = Array.from(Array(1500).keys()).map((key) => ({
        ...SIGNED_MESSAGE,
        signature: key.toString()
      }))

      for (const sm of signedMessages) {
        await controller.addSignedMessage(sm, '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5')
      }

      await controller.filterSignedMessages(sessionId, INIT_PARAMS, {
        fromPage: 0,
        itemsPerPage: 1000
      })
      const controllerSignedMessages = controller.signedMessages

      expect(controllerSignedMessages[sessionId]!.result!.itemsTotal).toEqual(1000)
      // newest added item will be added to the beginning of the array
      // in this case newest item is with signature 1499 and should be at index 0
      expect(controllerSignedMessages[sessionId]!.result!.items[0]!.signature).toEqual('1499')
      expect(controllerSignedMessages[sessionId]!.result!.items[999]!.signature).toEqual('500')
    })
  })
  test('removeAccountData', async () => {
    const controller = new ActivityController(
      mainCtrl.storage,
      fetch,
      mainCtrl.callRelayer,
      mainCtrl.accounts,
      mainCtrl.selectedAccount,
      mainCtrl.providers,
      mainCtrl.networks,
      mainCtrl.portfolio,
      mainCtrl.safe,
      mainCtrl.featureFlags,
      () => Promise.resolve()
    )

    const sessionId = Date.now().toString()

    // Apply filtration
    await controller.filterAccountsOps(sessionId, INIT_PARAMS)
    await controller.filterSignedMessages(sessionId, INIT_PARAMS)

    // Add an accountOp
    await controller.addAccountOp(SUBMITTED_ACCOUNT_OP)
    // Add a signedMessage
    await controller.addSignedMessage(SIGNED_MESSAGE, INIT_PARAMS.account)

    // Validate that they are in the controller
    expect(controller.accountsOps[sessionId]!.result!.items.length).toEqual(1)
    expect(controller.signedMessages[sessionId]!.result!.items.length).toEqual(1)

    // Remove account data
    await controller.removeAccountData('0xB674F3fd5F43464dB0448a57529eAF37F04cceA5')

    // Validate that the account data is removed
    expect(controller.accountsOps[sessionId]!.result!.items.length).toEqual(0)
    expect(controller.signedMessages[sessionId]!.result!.items.length).toEqual(0)
  })

  describe('Sent-to history', () => {
    const DOMAIN_ADDR_A = '0xF0cD725D2195b1D3f4BD038c3786005B793237DB'
    const DOMAIN_ADDR_B = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'

    const SENT_AT = new Date('2024-03-01T10:00:00Z').getTime()
    const SENT_AT_LATER = new Date('2024-06-15T18:30:00Z').getTime()

    it('records and reads the address a domain was sent to (global, case-insensitive)', async () => {
      const { controller } = await prepareTest()

      // await controller.recordSentToDomain('alice.eth', DOMAIN_ADDR_A, SENT_AT)
      await controller.addAccountOp({
        ...SUBMITTED_ACCOUNT_OP,
        calls: [{ to: DOMAIN_ADDR_A, recipientDomain: 'alice.eth', value: 1n, data: '0x' }]
      })

      // Checksummed, and the domain lookup is case-insensitive.
      expect(controller.getSentToDomainAddress('alice.eth')).toBe(getAddress(DOMAIN_ADDR_A))
      expect(controller.getSentToDomainAddress('ALICE.eth')).toBe(getAddress(DOMAIN_ADDR_A))
    })

    it('overwrites with the most recent address', async () => {
      const { controller } = await prepareTest()

      await controller.addAccountOp({
        ...SUBMITTED_ACCOUNT_OP,
        timestamp: SENT_AT,
        calls: [{ to: DOMAIN_ADDR_B, recipientDomain: 'alice.eth', value: 1n, data: '0x' }]
      })
      await controller.addAccountOp({
        ...SUBMITTED_ACCOUNT_OP,
        timestamp: SENT_AT_LATER,
        calls: [{ to: DOMAIN_ADDR_A, recipientDomain: 'alice.eth', value: 1n, data: '0x' }]
      })

      expect(controller.getSentToDomainAddress('alice.eth')).toBe(getAddress(DOMAIN_ADDR_A))
    })

    it('does not record the target of a contract interaction as sent to', async () => {
      const { controller } = await prepareTest()
      // Addresses no other test sends to, as the storage is shared between tests
      const contract = '0x1111111254EEB25477B68fb85Ed929f73A960582'
      const spender = '0x000000000022D473030F116dDEE9F6B43aC78BA3'

      await controller.addAccountOp({
        ...SUBMITTED_ACCOUNT_OP,
        // approve(spender, 1) on the contract - neither receives funds
        calls: [
          {
            to: contract,
            value: 0n,
            data: `0x095ea7b3000000000000000000000000${spender.slice(2).toLowerCase()}0000000000000000000000000000000000000000000000000000000000000001`
          }
        ]
      })

      const { found } = await controller.hasAccountOpsSentTo(
        contract,
        SUBMITTED_ACCOUNT_OP.accountAddr
      )
      expect(found).toBe(false)
    })

    it('stores recipients checksummed', async () => {
      const { controller } = await prepareTest()

      const recipientLower = '0xf0cd725d2195b1d3f4bd038c3786005b793237db'
      await controller.addAccountOp({
        ...SUBMITTED_ACCOUNT_OP,
        nonce: 302n,
        txnId: '0x4c8a1d6f93b072e5af18c34d9e6072b1f5a83c0d7e29b46f1a0c5d8e3b97f246',
        timestamp: SENT_AT_LATER,
        calls: [{ to: recipientLower, value: 1n, data: '0x' }]
      })

      const stored = await storage.get('sentToHistory', { domains: {}, recipients: {} })
      const recipientsForAccount = stored.recipients[SUBMITTED_ACCOUNT_OP.accountAddr]
      expect(recipientsForAccount).toBeDefined()

      expect(recipientsForAccount![getAddress(recipientLower)]).toBe(SENT_AT_LATER)
      expect(recipientsForAccount![recipientLower]).toBeUndefined()
    })
  })

  describe('Speed ups', () => {
    const SENDER = SUBMITTED_ACCOUNT_OP.accountAddr
    const buildAttempt = (txnId: string, timestamp: number, eoaNonce: bigint | null = 5n) =>
      buildSubmittedAccountOp({
        txnId,
        identifiedBy: { type: 'Transaction', identifier: txnId },
        timestamp,
        eoaNonce
      })

    test('shows a transaction and its speed up as a single row, the newest one while pending', async () => {
      const { controller, sessionId } = await prepareTest()
      const original = buildAttempt(`0x${'01'.repeat(32)}`, 1000)
      const speedUp = buildAttempt(`0x${'02'.repeat(32)}`, 2000)
      await controller.addAccountOp(original)
      await controller.addAccountOp(speedUp)

      await controller.filterAccountsOps(sessionId, { account: SENDER, chainId: 1n })

      const { result } = controller.accountsOps[sessionId]!
      expect(result.items.map((op) => op.txnId)).toEqual([speedUp.txnId])
      expect(result.itemsTotal).toBe(1)
    })

    test('keeps transactions with different nonces as separate rows', async () => {
      const { controller, sessionId } = await prepareTest()
      await controller.addAccountOp(buildAttempt(`0x${'03'.repeat(32)}`, 1000, 5n))
      await controller.addAccountOp(buildAttempt(`0x${'04'.repeat(32)}`, 2000, 6n))

      await controller.filterAccountsOps(sessionId, { account: SENDER, chainId: 1n })

      expect(controller.accountsOps[sessionId]!.result.items).toHaveLength(2)
    })

    test('keeps transactions without a known nonce as separate rows', async () => {
      const { controller, sessionId } = await prepareTest()
      // null, as passing undefined would fall back to the default nonce
      await controller.addAccountOp(buildAttempt(`0x${'05'.repeat(32)}`, 1000, null))
      await controller.addAccountOp(buildAttempt(`0x${'06'.repeat(32)}`, 2000, null))

      await controller.filterAccountsOps(sessionId, { account: SENDER, chainId: 1n })

      expect(controller.accountsOps[sessionId]!.result.items).toHaveLength(2)
    })

    test('still finds a replaced transaction when looking it up directly', async () => {
      const { controller, sessionId } = await prepareTest()
      const original = buildAttempt(`0x${'07'.repeat(32)}`, 1000)
      await controller.addAccountOp(original)
      await controller.addAccountOp(buildAttempt(`0x${'08'.repeat(32)}`, 2000))

      await controller.filterAccountsOps(sessionId, {
        account: SENDER,
        chainId: 1n,
        identifiedBy: original.identifiedBy
      })

      expect(controller.accountsOps[sessionId]!.result.items.map((op) => op.txnId)).toEqual([
        original.txnId
      ])
    })

    describe('findReplacement', () => {
      const buildReplacement = (
        txnId: string,
        replaced: submittedAccountOp.SubmittedAccountOp,
        status: AccountOpStatus
      ) => ({
        ...buildAttempt(txnId, 2000),
        status,
        meta: { speedUp: { enabled: true, replacedIdentifiedBy: replaced.identifiedBy } }
      })

      test('returns the newest replacement when a speed up was sped up again', async () => {
        const { controller } = await prepareTest()
        const original = {
          ...buildAttempt(`0x${'11'.repeat(32)}`, 1000),
          status: AccountOpStatus.UnknownButPastNonce
        }
        const firstSpeedUp = buildReplacement(
          `0x${'12'.repeat(32)}`,
          original,
          AccountOpStatus.UnknownButPastNonce
        )
        const secondSpeedUp = buildReplacement(
          `0x${'13'.repeat(32)}`,
          firstSpeedUp,
          AccountOpStatus.Success
        )
        await controller.addAccountOp(original)
        await controller.addAccountOp(firstSpeedUp)
        await controller.addAccountOp(secondSpeedUp)

        const replacement = controller.findReplacement(original.identifiedBy, SENDER, 1n)

        expect(replacement?.txnId).toBe(secondSpeedUp.txnId)
      })

      test('returns the replacement that went through when the op was sped up twice', async () => {
        const { controller } = await prepareTest()
        const original = {
          ...buildAttempt(`0x${'14'.repeat(32)}`, 1000),
          status: AccountOpStatus.UnknownButPastNonce
        }
        const confirmedSpeedUp = buildReplacement(
          `0x${'15'.repeat(32)}`,
          original,
          AccountOpStatus.Success
        )
        // Added last, so it comes first in the list and a plain find would return it
        const droppedSpeedUp = buildReplacement(
          `0x${'16'.repeat(32)}`,
          original,
          AccountOpStatus.Rejected
        )
        await controller.addAccountOp(original)
        await controller.addAccountOp(confirmedSpeedUp)
        await controller.addAccountOp(droppedSpeedUp)

        const replacement = controller.findReplacement(original.identifiedBy, SENDER, 1n)

        expect(replacement?.txnId).toBe(confirmedSpeedUp.txnId)
      })

      test('returns undefined when nothing replaced the op', async () => {
        const { controller } = await prepareTest()
        const original = buildAttempt(`0x${'17'.repeat(32)}`, 1000)
        await controller.addAccountOp(original)
        await controller.addAccountOp(buildAttempt(`0x${'18'.repeat(32)}`, 2000))

        expect(controller.findReplacement(original.identifiedBy, SENDER, 1n)).toBeUndefined()
      })
    })
  })
})
