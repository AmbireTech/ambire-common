import { errorCodes } from 'eth-rpc-errors'
import { hexlify, toUtf8Bytes, Wallet, ZeroAddress } from 'ethers'
import { createSiweMessage, SiweMessage } from 'viem/siwe'

import { afterEach, describe, expect, test } from '@jest/globals'

import { suppressConsole } from '../../../test/helpers/console'
import { makeDapp } from '../../../test/helpers/dapps'
import { makeMainController } from '../../../test/helpers/mainController'
import { mockBundlerRequestsBeforeEach } from '../../../test/mocks/bundler'
import EmittableError from '../../classes/EmittableError'
import { Session } from '../../classes/session'
import { SAFE_DEPLOYMENT_PREPARATION_FAILED_MESSAGE } from '../../consts/safe'
import {
  DAPP_REJECTS_BEFORE_OFFERING_SILENCE,
  DAPP_SILENCE_DURATION,
  MAX_DAPP_CALLS_PER_REQUEST
} from '../../consts/safeguards/dappRequestSpam'
import { DAPP_VERIFICATION_BANNER_IDS } from '../../interfaces/dapp'
import { Hex } from '../../interfaces/hex'
import { Platform } from '../../interfaces/platform'
import {
  BenzinUserRequest,
  CallsUserRequest,
  DappConnectRequest,
  PlainTextMessageUserRequest,
  SiweMessageUserRequest,
  SwitchAccountRequest,
  TypedMessageUserRequest,
  UserRequest
} from '../../interfaces/userRequest'
import { AccountOpStatus } from '../../libs/accountOp/types'
import { POOL_RAGEQUIT_INTERFACE } from '../../libs/privacyPools/ragequit'
import * as safeLib from '../../libs/safe/safe'
import { SwapAndBridgeFormStatus } from '../../libs/swapAndBridge/constants'
import { generateUuid } from '../../utils/uuid'
import wait from '../../utils/wait'
import { EstimationController } from '../estimation/estimation'
import { SignAccountOpController } from '../signAccountOp/signAccountOp'

import type { SafeMultisigConfirmationResponse } from '@safe-global/types-kit'

import type { IRequestsController } from '../../interfaces/requests'
import type { ISignAccountOpController } from '../../interfaces/signAccountOp'
import type { AccountOp } from '../../libs/accountOp/accountOp'
import type { SubmittedAccountOp } from '../../libs/accountOp/submittedAccountOp'
import type { Call } from '../../libs/accountOp/types'

const MOCK_SESSION = new Session({ tabId: 1, url: 'https://test-dApp.com' })
const NOW = 1_700_000_000_000
const SAFE_TX_HASH = `0x${'1'.repeat(64)}` as Hex
const SAFE_SIGNATURE =
  '0x05404ea5dfa13ddd921cda3f587af6927cc127ee174b57c9891491bfc1f0d3d005f649f8a1fc9147405f064507bae08816638cfc441c4d0dc4eb6640e16621991b'
const SAFE_OWNER = '0xd6e371526cdaeE04cd8AF225D42e37Bc14688D9E'
const TEST_DAPP = makeDapp({
  id: MOCK_SESSION.id,
  name: 'Test Dapp',
  url: MOCK_SESSION.origin,
  chainId: 1,
  chainIds: [1]
})

const accounts = [
  {
    addr: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
    associatedKeys: ['0xd6e371526cdaeE04cd8AF225D42e37Bc14688D9E'],
    creation: {
      factoryAddr: '0xBf07a0Df119Ca234634588fbDb5625594E2a5BCA',
      bytecode:
        '0x7f28d4ea8f825adb036e9b306b2269570e63d2aa5bd10751437d98ed83551ba1cd7fa57498058891e98f45f8abb85dafbcd30f3d8b3ab586dfae2e0228bbb1de7018553d602d80604d3d3981f3363d3d373d3d3d363d732a2b85eb1054d6f0c6c2e37da05ed3e5fea684ef5af43d82803e903d91602b57fd5bf3',
      salt: '0x0000000000000000000000000000000000000000000000000000000000000001'
    },
    preferences: {
      label: 'does-not-matter',
      pfp: 'also-does-not-matter'
    },
    initialPrivileges: []
  },
  {
    addr: '0x6C0937c7a04487573673a47F22E4Af9e96b91ecd',
    associatedKeys: ['0xfF3f6D14DF43c112aB98834Ee1F82083E07c26BF'],
    creation: {
      factoryAddr: '0xBf07a0Df119Ca234634588fbDb5625594E2a5BCA',
      bytecode:
        '0x7f1e7646e4695bead8bb0596679b0caf3a7ff6c4e04d2ad79103c8fa61fb6337f47fa57498058891e98f45f8abb85dafbcd30f3d8b3ab586dfae2e0228bbb1de7018553d602d80604d3d3981f3363d3d373d3d3d363d732a2b85eb1054d6f0c6c2e37da05ed3e5fea684ef5af43d82803e903d91602b57fd5bf3',
      salt: '0x0000000000000000000000000000000000000000000000000000000000000001'
    },
    preferences: {
      label: 'does-not-matter',
      pfp: 'also-does-not-matter'
    },
    initialPrivileges: []
  },
  {
    addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
    associatedKeys: [],
    creation: {
      factoryAddr: '0xBf07a0Df119Ca234634588fbDb5625594E2a5BCA',
      bytecode:
        '0x7f00000000000000000000000000000000000000000000000000000000000000017f02c94ba85f2ea274a3869293a0a9bf447d073c83c617963b0be7c862ec2ee44e553d602d80604d3d3981f3363d3d373d3d3d363d732a2b85eb1054d6f0c6c2e37da05ed3e5fea684ef5af43d82803e903d91602b57fd5bf3',
      salt: '0x2ee01d932ede47b0b2fb1b6af48868de9f86bfc9a5be2f0b42c0111cf261d04c'
    },
    preferences: {
      label: 'does-not-matter',
      pfp: 'also-does-not-matter'
    },
    initialPrivileges: []
  }
]

/**
 * A Safe transaction with every field its signing data needs. The nonce can also be a number,
 * so tests can check that nonces are compared by value.
 */
const getSafeTx = (nonce: string | number) =>
  ({
    safe: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
    to: ZeroAddress,
    value: '0',
    data: '0x',
    operation: 0,
    gasToken: ZeroAddress,
    safeTxGas: '0',
    baseGas: '0',
    gasPrice: '0',
    refundReceiver: ZeroAddress,
    nonce
  }) as unknown as AccountOp['safeTx']

const updateAccountOp = (request: CallsUserRequest, accountOpData: Partial<AccountOp>) => {
  request.signAccountOp.update({ accountOpData })
}

const getActivityAccountOp = (
  accountAddr: string,
  chainId: bigint,
  nonce: bigint,
  timestamp = Date.now()
): SubmittedAccountOp => ({
  id: `activity-account-op-${nonce.toString()}`,
  accountAddr,
  chainId,
  nonce,
  signingKeyAddr: null,
  signingKeyType: null,
  gasLimit: null,
  gasFeePayment: null,
  signature: null,
  calls: [],
  identifiedBy: {
    type: 'Transaction',
    identifier: `activity-account-op-${nonce.toString()}`
  },
  timestamp
})

/**
 * Every SignAccountOp built by `getSignAccountOp`. One left alive keeps humanizing and
 * refreshing gas prices after its test ends, so its logs land in later tests.
 */
const createdSignAccountOps: SignAccountOpController[] = []
/** The requests controller of every test, for the batches it built and still holds. */
const createdRequestsControllers: IRequestsController[] = []

afterEach(() => {
  const signAccountOpsLeftRunning = new Set<ISignAccountOpController>(
    createdSignAccountOps.splice(0)
  )
  createdRequestsControllers.splice(0).forEach(({ userRequests }) => {
    userRequests.forEach((request) => {
      if (request.kind === 'calls') signAccountOpsLeftRunning.add(request.signAccountOp)
    })
  })
  signAccountOpsLeftRunning.forEach((signAccountOp) => signAccountOp.destroy())
})

const prepareTest = async (
  seedTestDapp = false,
  isSelectedAccountSafe = false,
  platform?: Platform
) => {
  const { mainCtrl, eventEmitterRegistry, getWindowId, eventEmitter } = await makeMainController(
    async (storageCtrl) => {
      await storageCtrl.set('accounts', accounts)
      await storageCtrl.set('selectedAccount', '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8')
      if (seedTestDapp) await storageCtrl.set('dappsV2', [TEST_DAPP])
    },
    { overrides: { platform } }
  )

  if (isSelectedAccountSafe) {
    const selectedAccount = mainCtrl.accounts.accounts.find(
      (account) => account.addr === '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    )!
    selectedAccount.creation = null
    selectedAccount.safeCreation = {
      factoryAddr: selectedAccount.addr as Hex,
      singleton: selectedAccount.addr as Hex,
      saltNonce: '0x00',
      setupData: '0x'
    }
    // This Safe has no real factory, so fetching its state from the network always fails.
    // The tests use the account states set below.
    jest.spyOn(mainCtrl.accounts, 'updateAccountState').mockResolvedValue(undefined)
  }

  // Mock account states for all accounts
  for (const account of mainCtrl.accounts.accounts) {
    mainCtrl.accounts.accountStates[account.addr] = {}
    for (const network of mainCtrl.networks.networks) {
      mainCtrl.accounts.accountStates[account.addr]![network.chainId.toString()] = {
        accountAddr: account.addr,
        isDeployed: true,
        eoaNonce: null,
        nonce: 0n,
        erc4337Nonce: 0n,
        associatedKeys: [],
        importedAccountKeys: [],
        balance: 0n,
        isEOA: false,
        isErc4337Enabled: false,
        isErc4337Nonce: false,
        isV2: true,
        currentBlock: 0n,
        isSmarterEoa: false,
        delegatedContract: null,
        delegatedContractName: null,
        threshold: 1,
        safeVersion: '1.4.1',
        updatedAt: 0
      } as any
    }
  }

  const getSignAccountOp = async ({
    addr,
    chainId,
    requestId
  }: {
    addr: string
    chainId: bigint
    requestId: string
  }) => {
    await mainCtrl.accounts.initialLoadPromise
    await mainCtrl.networks.initialLoadPromise
    await mainCtrl.signAccountOpPreference.initialLoadPromise
    const account = mainCtrl.accounts.accounts.find((a) => a.addr === addr)!
    const network = mainCtrl.networks.networks.find((n) => n.chainId === chainId)!

    const signAccountOp = new SignAccountOpController({
      type: 'default',
      callRelayer: mainCtrl.callRelayer,
      erc7730: mainCtrl.erc7730,
      contractInfo: mainCtrl.contractInfo,
      accounts: mainCtrl.accounts,
      networks: mainCtrl.networks,
      keystore: mainCtrl.keystore,
      portfolio: mainCtrl.portfolio,
      featureFlags: mainCtrl.featureFlags,
      platform: 'browser-webkit',
      signAccountOpPreference: mainCtrl.signAccountOpPreference,
      externalSignerControllers: {},
      activity: mainCtrl.activity,
      account,
      network,
      eventEmitterRegistry,
      provider: mainCtrl.providers.providers[network.chainId.toString()]!,
      phishing: mainCtrl.phishing,
      dapps: mainCtrl.dapps,
      privacyPools: mainCtrl.privacyPools,
      fromRequestId: requestId,
      accountOp: {
        id: generateUuid(),
        accountAddr: addr,
        signingKeyAddr: null,
        signingKeyType: null,
        gasLimit: null,
        gasFeePayment: null,
        chainId,
        nonce: 0n, // does not matter when estimating
        calls: [
          {
            id: 'testID',
            dappPromiseId: 'testID',
            to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
            value: BigInt(0),
            data: '0xa9059cbb000000000000000000000000e5a4dad2ea987215460379ab285df87136e83bea00000000000000000000000000000000000000000000000000000000005040aa'
          }
        ],
        signature: null
      },
      shouldSimulate: false,
      onUpdateAfterTraceCallSuccess: async () => {},
      onBroadcastSuccess: async () => {},
      onBroadcastFailed: () => {}
    })
    createdSignAccountOps.push(signAccountOp)
    return signAccountOp
  }

  const getCallsRequest = async ({ addr, chainId }: { addr: string; chainId: bigint }) => {
    const requestId = `${addr}-${chainId}`
    return {
      id: requestId,
      kind: 'calls',
      signAccountOp: await getSignAccountOp({ addr, chainId, requestId }),
      meta: {
        accountAddr: addr,
        isWalletSendCalls: false,
        chainId,
        paymasterService: undefined
      },
      dappPromises: [
        {
          id: 'testID',
          resolve: () => {},
          reject: () => {},
          session: MOCK_SESSION,
          meta: {}
        }
      ]
    } as CallsUserRequest
  }

  createdRequestsControllers.push(mainCtrl.requests)
  // Keeps the recurring estimation of every batch away from V1.getAvailableFeeOptions (which
  // throws for accounts with no ETH on the test networks) and from the live RPCs, where the calls
  // of these tests fail at random. The tests here are about routing requests, not fees.
  jest.spyOn(EstimationController.prototype, 'estimate').mockResolvedValue(undefined)

  return {
    mainCtrl,
    selectedAccountCtrl: mainCtrl.selectedAccount,
    accountsCtrl: mainCtrl.accounts,
    dappsCtrl: mainCtrl.dapps,
    portfolioCtrl: mainCtrl.portfolio,
    storageCtrl: mainCtrl.storage,
    safeCtrl: mainCtrl.safe,
    activityCtrl: mainCtrl.activity,
    controller: mainCtrl.requests,
    networksCtrl: mainCtrl.networks,
    getSignAccountOp,
    getCallsRequest,
    event: eventEmitter,
    getWindowId,
    uiCtrl: mainCtrl.ui,
    autoLoginCtrl: mainCtrl.autoLogin
  }
}

const prepareSafeDeploymentHandoff = async () => {
  const testSetup = await prepareTest(false, true)
  const { accountsCtrl, controller, getCallsRequest } = testSetup
  const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
  const chainId = 1n
  const transactionRequest = await getCallsRequest({ addr: accountAddr, chainId })
  transactionRequest.id = 'safe-transaction-after-deploy'
  transactionRequest.signAccountOp.pause()
  accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.isDeployed = false

  const submittedAccountOp = {
    ...getActivityAccountOp(accountAddr, chainId, 0n),
    meta: {
      isSafeDeploy: true
    }
  }
  const benzinRequest: BenzinUserRequest = {
    id: 'safe-deploy-benzin',
    kind: 'benzin',
    meta: {
      accountAddr,
      chainId,
      txnId: null,
      userOpHash: null,
      submittedAccountOp
    },
    dappPromises: []
  }

  controller.userRequests = [benzinRequest, transactionRequest]
  controller.currentUserRequest = benzinRequest

  return { ...testSetup, accountAddr, benzinRequest, chainId, transactionRequest }
}

const DAPP_CONNECT_REQUEST: DappConnectRequest = {
  id: 1,
  kind: 'dappConnect',
  meta: {},
  dappPromises: [
    {
      id: 'testID',
      resolve: () => {},
      reject: () => {},
      session: MOCK_SESSION,
      meta: {}
    }
  ]
}

const APP_WINDOW_ID = 2
const OTHER_WINDOW_ID = 3

const getDappConnectRequestFromWindow = (windowId: number): DappConnectRequest => ({
  ...DAPP_CONNECT_REQUEST,
  id: `dapp-connect-from-window-${windowId}`,
  dappPromises: [
    {
      ...DAPP_CONNECT_REQUEST.dappPromises[0]!,
      session: new Session({ tabId: 1, windowId, url: 'https://test-dApp.com' })
    }
  ]
})

/** A message to sign for the selected account, from the test app. */
const makeMessageRequest = (
  id: string,
  reject: (err: any) => void
): PlainTextMessageUserRequest => ({
  id,
  kind: 'message',
  meta: {
    params: { message: '0x48656c6c6f' },
    accountAddr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
    chainId: 1n
  },
  dappPromises: [{ id, resolve: () => {}, reject, session: MOCK_SESSION, meta: {} }]
})

const SIWE_FIXTURE: SiweMessage = {
  domain: 'test-dapp.com',
  address: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
  statement: 'Sign in to the test dapp.',
  uri: 'https://test-dapp.com',
  version: '1',
  chainId: 1,
  nonce: '12345678',
  issuedAt: new Date('2024-01-01T00:00:00.000Z')
}

/** A sign-in (SIWE) request for the selected account, from the test app. */
const makeSiweRequest = (id: string, reject: (err: any) => void): SiweMessageUserRequest => ({
  id,
  kind: 'siwe',
  meta: {
    params: {
      message: hexlify(toUtf8Bytes(createSiweMessage(SIWE_FIXTURE))) as Hex,
      parsedMessage: SIWE_FIXTURE,
      siweValidityStatus: 'valid',
      autoLoginStatus: 'no-policy',
      isAutoLoginEnabledByUser: false,
      autoLoginDuration: 0
    },
    accountAddr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
    chainId: 1n
  },
  dappPromises: [{ id, resolve: () => {}, reject, session: MOCK_SESSION, meta: {} }]
})

describe('RequestsController ', () => {
  beforeEach(() => {
    jest.restoreAllMocks()
  })
  // Registered after the restoreAllMocks above, so it's not undone right away. The requests
  // build signAccountOps that estimate in the background, nothing here asserts on the bundler
  mockBundlerRequestsBeforeEach()

  describe('a dApp transaction that is being built', () => {
    const buildDappTransaction = (
      controller: IRequestsController,
      dappPromise: { id: string; resolve: jest.Mock; reject: jest.Mock }
    ) =>
      controller.build({
        type: 'dappRequest',
        params: {
          request: {
            method: 'eth_sendTransaction',
            params: [
              {
                from: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
                to: ZeroAddress,
                value: '0x0',
                data: '0x'
              }
            ],
            session: MOCK_SESSION
          },
          dappPromise: { ...dappPromise, session: MOCK_SESSION }
        }
      })

    test('opens the request window with a loader right away and shows the transaction in it', async () => {
      const { controller, accountsCtrl } = await prepareTest(true)
      let releaseStateFetch!: () => void
      const stateFetchGate = new Promise<void>((resolve) => {
        releaseStateFetch = resolve
      })
      const updateAccountStateSpy = jest
        .spyOn(accountsCtrl, 'updateAccountState')
        .mockImplementation(async (_addr, blockTag) => {
          // Only the fresh nonce is slow, the checks before the loader opens are not
          if (blockTag === 'pending') await stateFetchGate
        })

      const build = buildDappTransaction(controller, {
        id: 'slow-build-test',
        resolve: jest.fn(),
        reject: jest.fn()
      })
      await wait(0)
      await controller.requestWindow.openWindowPromise

      expect(controller.hasPendingUserRequest).toBe(true)
      expect(updateAccountStateSpy).toHaveBeenCalledWith(
        '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
        'pending',
        [1n],
        { maxDataAgeMs: 0 }
      )
      const loaderWindow = controller.requestWindow.windowProps
      expect(loaderWindow).not.toBe(null)
      expect(controller.currentUserRequest).toBe(null)

      releaseStateFetch()
      await build

      expect(controller.hasPendingUserRequest).toBe(false)
      expect(controller.currentUserRequest?.kind).toBe('calls')
      // The request shows in the loader's window, which never closed
      expect(controller.requestWindow.windowProps?.id).toBe(loaderWindow?.id)

      await controller.rejectUserRequests(
        'Test cleanup',
        controller.userRequests.map(({ id }) => id)
      )
    })

    test('closes the loader window when the transaction fails to build', async () => {
      const { controller, accountsCtrl } = await prepareTest(true)
      jest.spyOn(accountsCtrl, 'updateAccountState').mockImplementation(async (_addr, blockTag) => {
        if (blockTag === 'pending') throw new Error('RPC is down')
      })
      const closeRequestWindowSpy = jest.spyOn(controller, 'closeRequestWindow')

      await expect(
        buildDappTransaction(controller, {
          id: 'failed-build-test',
          resolve: jest.fn(),
          reject: jest.fn()
        })
      ).rejects.toThrow('RPC is down')
      expect(closeRequestWindowSpy).toHaveBeenCalled()

      expect(controller.hasPendingUserRequest).toBe(false)
      expect(controller.currentUserRequest).toBe(null)
      expect(controller.requestWindow.windowProps).toBe(null)
    })

    test('does not open the loader for a transaction from an account that is not in the wallet', async () => {
      const { controller } = await prepareTest(true)
      const openRequestWindowSpy = jest.spyOn(controller, 'openRequestWindow')
      await expect(
        controller.build({
          type: 'dappRequest',
          params: {
            request: {
              method: 'eth_sendTransaction',
              params: [{ from: '0x0000000000000000000000000000000000000001', to: ZeroAddress }],
              session: MOCK_SESSION
            },
            dappPromise: {
              id: 'unknown-account-test',
              resolve: jest.fn(),
              reject: jest.fn(),
              session: MOCK_SESSION
            }
          }
        })
      ).rejects.toThrow("isn't in your wallet")
      expect(openRequestWindowSpy).not.toHaveBeenCalled()
      expect(controller.hasPendingUserRequest).toBe(false)
    })

    test('still opens an in-wallet transaction while a closed loader is built', async () => {
      const { controller, accountsCtrl } = await prepareTest(true)
      let releaseStateFetch!: () => void
      const stateFetchGate = new Promise<void>((resolve) => {
        releaseStateFetch = resolve
      })
      jest
        .spyOn(accountsCtrl, 'updateAccountState')
        .mockImplementation(async (_addr, blockTag, networks) => {
          if (blockTag === 'pending' && networks?.includes(1n)) await stateFetchGate
        })

      const build = buildDappTransaction(controller, {
        id: 'closed-loader-in-wallet-test',
        resolve: jest.fn(),
        reject: jest.fn()
      })
      await wait(0)
      await controller.requestWindow.openWindowPromise
      await controller.closeRequestWindow()

      await controller.build({
        type: 'calls',
        params: {
          executionType: 'open-request-window',
          userRequestParams: {
            calls: [{ to: ZeroAddress, value: 1n, data: '0x' }],
            meta: { accountAddr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', chainId: 10n }
          }
        }
      })

      expect(controller.currentUserRequest?.meta.chainId).toBe(10n)
      expect(controller.requestWindow.windowProps).not.toBe(null)

      releaseStateFetch()
      await build
      await controller.rejectUserRequests(
        'Test cleanup',
        controller.userRequests.map(({ id }) => id)
      )
    })

    test('queues the transaction when the user closes the loader while it is built', async () => {
      const { controller, accountsCtrl, uiCtrl } = await prepareTest(true)
      let releaseStateFetch!: () => void
      const stateFetchGate = new Promise<void>((resolve) => {
        releaseStateFetch = resolve
      })
      jest.spyOn(accountsCtrl, 'updateAccountState').mockImplementation(async (_addr, blockTag) => {
        if (blockTag === 'pending') await stateFetchGate
      })

      const build = buildDappTransaction(controller, {
        id: 'closed-loader-test',
        resolve: jest.fn(),
        reject: jest.fn()
      })
      await wait(0)
      await controller.requestWindow.openWindowPromise
      expect(controller.hasPendingUserRequest).toBe(true)

      await controller.closeRequestWindow()
      expect(controller.requestWindow.windowProps).toBe(null)
      // The closed loader no longer counts, so a new request window wouldn't show it
      expect(controller.hasPendingUserRequest).toBe(false)
      const openRequestWindowSpy = jest.spyOn(controller, 'openRequestWindow')
      const createNotification = jest.spyOn(uiCtrl.notification, 'create')

      releaseStateFetch()
      await build

      expect(controller.hasPendingUserRequest).toBe(false)
      expect(controller.userRequests.map(({ kind }) => kind)).toEqual(['calls'])
      expect(controller.currentUserRequest).toBe(null)
      expect(controller.requestWindow.windowProps).toBe(null)
      expect(openRequestWindowSpy).not.toHaveBeenCalled()
      expect(createNotification.mock.calls).toEqual([
        [
          {
            title: 'Transaction queued',
            message: 'Queued pending transactions are available on your Dashboard.'
          }
        ]
      ])

      await controller.rejectUserRequests(
        'Test cleanup',
        controller.userRequests.map(({ id }) => id)
      )
    })

    test('shows a transaction that an app sends while the request window closes', async () => {
      const { controller, accountsCtrl, uiCtrl } = await prepareTest(true)
      let releaseStateFetch!: () => void
      const stateFetchGate = new Promise<void>((resolve) => {
        releaseStateFetch = resolve
      })
      jest.spyOn(accountsCtrl, 'updateAccountState').mockImplementation(async (_addr, blockTag) => {
        if (blockTag === 'pending') await stateFetchGate
      })
      await controller.addUserRequests([{ ...DAPP_CONNECT_REQUEST, id: 'closed-request' }])
      const createNotification = jest.spyOn(uiCtrl.notification, 'create')
      const closeView = uiCtrl.requestView.close.bind(uiCtrl.requestView)
      let build: Promise<void> | undefined
      jest.spyOn(uiCtrl.requestView, 'close').mockImplementationOnce(async (winId) => {
        await closeView(winId)
        build = buildDappTransaction(controller, {
          id: 'arrived-while-closing-test',
          resolve: jest.fn(),
          reject: jest.fn()
        })
        await wait(0)
      })

      await controller.closeRequestWindow()
      expect(controller.hasPendingUserRequest).toBe(true)

      releaseStateFetch()
      await build

      expect(controller.currentUserRequest?.kind).toBe('calls')
      expect(controller.requestWindow.windowProps).not.toBe(null)
      expect(createNotification).not.toHaveBeenCalled()

      await controller.rejectUserRequests(
        'Test cleanup',
        controller.userRequests.map(({ id }) => id)
      )
    })

    test('notifies once with the full count when the user closes the loader while other transactions wait', async () => {
      const { controller, accountsCtrl, uiCtrl } = await prepareTest(true)
      let releaseStateFetch!: () => void
      const stateFetchGate = new Promise<void>((resolve) => {
        releaseStateFetch = resolve
      })
      jest
        .spyOn(accountsCtrl, 'updateAccountState')
        .mockImplementation(async (_addr, blockTag, networks) => {
          if (blockTag === 'pending' && networks?.includes(1n)) await stateFetchGate
        })
      await controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [{ to: ZeroAddress, value: 1n, data: '0x' }],
            meta: { accountAddr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8', chainId: 10n }
          }
        }
      })

      const build = buildDappTransaction(controller, {
        id: 'closed-loader-with-queue-test',
        resolve: jest.fn(),
        reject: jest.fn()
      })
      await wait(0)
      await controller.requestWindow.openWindowPromise
      const createNotification = jest.spyOn(uiCtrl.notification, 'create')

      await controller.closeRequestWindow()
      releaseStateFetch()
      await build

      expect(controller.userRequests.map(({ meta }) => meta.chainId)).toEqual([10n, 1n])
      expect(createNotification.mock.calls).toEqual([
        [
          {
            title: '2 transactions queued',
            message: 'Queued pending transactions are available on your Dashboard.'
          }
        ]
      ])

      await controller.rejectUserRequests(
        'Test cleanup',
        controller.userRequests.map(({ id }) => id)
      )
    })
  })

  test('Add and then remove a user request', async () => {
    const { controller, getCallsRequest } = await prepareTest()
    const req: UserRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })

    await controller.addUserRequests([req])
    expect(controller.userRequests.length).toBe(1)
    expect(controller.visibleUserRequests.length).toBe(1)

    await controller.removeUserRequests([req.id])
    expect(controller.userRequests.length).toBe(0)
    expect(controller.visibleUserRequests.length).toBe(0)
  })
  test('does not auto-select a signed Safe call after completing a non-calls request', async () => {
    const { controller, getCallsRequest } = await prepareTest(false, true)
    const completedRequest = { ...DAPP_CONNECT_REQUEST, id: 'completed-request' }
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    signedRequest.id = 'signed-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })
    controller.userRequests = [completedRequest, signedRequest]

    await controller.removeUserRequests([completedRequest.id])

    expect(controller.currentUserRequest).toBe(null)
    signedRequest.signAccountOp.destroy()
  })
  test('auto-selects an unsigned Safe call after completing a non-calls request', async () => {
    const { controller, getCallsRequest } = await prepareTest(false, true)
    const completedRequest = { ...DAPP_CONNECT_REQUEST, id: 'completed-request' }
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    const unsignedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    signedRequest.id = 'signed-request'
    unsignedRequest.id = 'unsigned-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })
    expect(unsignedRequest.signAccountOp.accountOp.signed).toBeUndefined()
    controller.userRequests = [completedRequest, signedRequest, unsignedRequest]

    await controller.removeUserRequests([completedRequest.id])

    expect(controller.currentUserRequest).toBe(unsignedRequest)
    signedRequest.signAccountOp.destroy()
    unsignedRequest.signAccountOp.destroy()
  })
  test('auto-selects a non-calls request after skipping a signed Safe call', async () => {
    const { controller, getCallsRequest } = await prepareTest(false, true)
    const completedRequest = { ...DAPP_CONNECT_REQUEST, id: 'completed-request' }
    const nextNonCallsRequest = { ...DAPP_CONNECT_REQUEST, id: 'next-non-calls-request' }
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    signedRequest.id = 'signed-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })
    controller.userRequests = [completedRequest, signedRequest, nextNonCallsRequest]

    await controller.removeUserRequests([completedRequest.id])

    expect(controller.currentUserRequest).toBe(nextNonCallsRequest)
    signedRequest.signAccountOp.destroy()
  })
  test('keeps auto-selecting signed calls for non-Safe accounts', async () => {
    const { controller, getCallsRequest } = await prepareTest()
    const completedRequest = { ...DAPP_CONNECT_REQUEST, id: 'completed-request' }
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    signedRequest.id = 'signed-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })
    controller.userRequests = [completedRequest, signedRequest]

    await controller.removeUserRequests([completedRequest.id])

    expect(controller.currentUserRequest).toBe(signedRequest)
    signedRequest.signAccountOp.destroy()
  })
  test('keeps auto-selecting signed Safe calls after completing a calls request', async () => {
    const { controller, getCallsRequest } = await prepareTest(false, true)
    const completedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    completedRequest.id = 'completed-request'
    signedRequest.id = 'signed-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })
    controller.userRequests = [completedRequest, signedRequest]

    await controller.removeUserRequests([completedRequest.id])

    expect(controller.currentUserRequest).toBe(signedRequest)
    signedRequest.signAccountOp.destroy()
  })
  test('does not auto-select a signed Safe call after rejecting a calls request', async () => {
    const { controller, getCallsRequest } = await prepareTest(false, true)
    const rejectedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    rejectedRequest.id = 'rejected-request'
    signedRequest.id = 'signed-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })
    controller.userRequests = [rejectedRequest, signedRequest]

    await controller.rejectUserRequests('User rejected', [rejectedRequest.id])

    expect(controller.currentUserRequest).toBe(null)
    signedRequest.signAccountOp.destroy()
  })
  test('does not auto-select a signed Safe call after rejecting a non-calls request', async () => {
    const { controller, getCallsRequest } = await prepareTest(false, true)
    const rejectedRequest = { ...DAPP_CONNECT_REQUEST, id: 'rejected-request' }
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    signedRequest.id = 'signed-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })
    controller.userRequests = [rejectedRequest, signedRequest]

    await controller.rejectUserRequests('User rejected', [rejectedRequest.id])

    expect(controller.currentUserRequest).toBe(null)
    signedRequest.signAccountOp.destroy()
  })
  test('auto-selects an unsigned Safe call after rejecting a calls request', async () => {
    const { controller, getCallsRequest } = await prepareTest(false, true)
    const rejectedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    const unsignedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    rejectedRequest.id = 'rejected-request'
    signedRequest.id = 'signed-request'
    unsignedRequest.id = 'unsigned-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })
    controller.userRequests = [rejectedRequest, signedRequest, unsignedRequest]

    await controller.rejectUserRequests('User rejected', [rejectedRequest.id])

    expect(controller.currentUserRequest).toBe(unsignedRequest)
    signedRequest.signAccountOp.destroy()
    unsignedRequest.signAccountOp.destroy()
  })
  test('keeps auto-selecting signed calls after rejection for non-Safe accounts', async () => {
    const { controller, getCallsRequest } = await prepareTest()
    const rejectedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    rejectedRequest.id = 'rejected-request'
    signedRequest.id = 'signed-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })
    controller.userRequests = [rejectedRequest, signedRequest]

    await controller.rejectUserRequests('User rejected', [rejectedRequest.id])

    expect(controller.currentUserRequest).toBe(signedRequest)
    signedRequest.signAccountOp.destroy()
  })
  test('closes the request window after rejecting a transaction while a signed Safe transaction waits in the queue', async () => {
    const { controller, getCallsRequest, uiCtrl } = await prepareTest(false, true)
    const rejectedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    rejectedRequest.id = 'rejected-request'
    signedRequest.id = 'signed-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })
    controller.userRequests = [signedRequest]
    await controller.addUserRequests([rejectedRequest])
    expect(controller.requestWindow.windowProps).not.toBe(null)
    const createNotification = jest.spyOn(uiCtrl.notification, 'create')

    await controller.rejectUserRequests('User rejected', [rejectedRequest.id])

    expect(controller.requestWindow.windowProps).toBe(null)
    expect(controller.currentUserRequest).toBe(null)
    expect(controller.userRequests.map((r) => r.id)).toEqual(['signed-request'])
    // The Safe transaction was already waiting, so the user is not told it was just queued
    expect(createNotification).not.toHaveBeenCalled()
    signedRequest.signAccountOp.destroy()
  })
  test('counts only transactions outside the Safe queue when the request window closes', async () => {
    const { controller, getCallsRequest, uiCtrl } = await prepareTest(false, true)
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    const unsignedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    signedRequest.id = 'signed-request'
    unsignedRequest.id = 'unsigned-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })
    controller.userRequests = [signedRequest]
    await controller.addUserRequests([unsignedRequest])
    const createNotification = jest.spyOn(uiCtrl.notification, 'create')

    await controller.closeRequestWindow()

    expect(controller.requestWindow.windowProps).toBe(null)
    expect(controller.userRequests.map((r) => r.id)).toEqual(['signed-request', 'unsigned-request'])
    expect(createNotification.mock.calls).toEqual([
      [
        {
          title: 'Transaction queued',
          message: 'Queued pending transactions are available on your Dashboard.'
        }
      ]
    ])
    signedRequest.signAccountOp.destroy()
    unsignedRequest.signAccountOp.destroy()
  })
  test('does not reopen the request window for a signed Safe transaction that arrives while it closes', async () => {
    const { controller, getCallsRequest, uiCtrl } = await prepareTest(false, true)
    const closedRequest = { ...DAPP_CONNECT_REQUEST, id: 'closed-request' }
    const arrivedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    arrivedRequest.id = 'arrived-request'
    updateAccountOp(arrivedRequest, { signed: [SAFE_OWNER] })
    await controller.addUserRequests([closedRequest])
    const openRequestView = jest.spyOn(uiCtrl.requestView, 'open')
    // A slow close
    jest.spyOn(uiCtrl.requestView, 'close').mockImplementation(async () => {
      controller.userRequests.push(arrivedRequest)
    })

    await controller.closeRequestWindow()

    expect(controller.currentUserRequest).toBe(null)
    expect(controller.requestWindow.windowProps).toBe(null)
    expect(openRequestView).not.toHaveBeenCalled()
    expect(controller.userRequests.map((r) => r.id)).toEqual(['arrived-request'])
    arrivedRequest.signAccountOp.destroy()
  })
  test('shows a request that arrives while the request window closes instead of refusing it', async () => {
    const { controller, uiCtrl } = await prepareTest()
    const closedRequest = { ...DAPP_CONNECT_REQUEST, id: 'closed-request' }
    const arrivedReject = jest.fn()
    await controller.addUserRequests([closedRequest])
    const closeView = uiCtrl.requestView.close.bind(uiCtrl.requestView)
    let addArrivedRequest: Promise<void> | undefined
    // Removing the window fires `windowRemoved` right away, so its handler runs while the close
    // is still in flight, and the next request lands in the middle of both
    jest.spyOn(uiCtrl.requestView, 'close').mockImplementationOnce(async (winId) => {
      await closeView(winId)
      addArrivedRequest = controller.addUserRequests([
        makeMessageRequest('arrived-request', arrivedReject)
      ])
    })

    await controller.closeRequestWindow()
    await addArrivedRequest

    expect(arrivedReject).not.toHaveBeenCalled()
    expect(controller.userRequests.map((r) => r.id)).toEqual(['arrived-request'])
    expect(controller.currentUserRequest?.id).toBe('arrived-request')
    expect(controller.requestWindow.windowProps).not.toBe(null)
  })
  describe('speed ups', () => {
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const replacedAccountOpId = 'replaced-account-op-id'
    const call = { to: '0xa07D75aacEFd11b425AF7181958F0F85c312f143', value: 1n, data: '0x' }

    const buildBatchRequest = (controller: Awaited<ReturnType<typeof prepareTest>>['controller']) =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: { calls: [call], meta: { accountAddr, chainId: 1n } }
        }
      })

    const buildSpeedUpRequest = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
      { replacedTxnId, nonce = 0n }: { replacedTxnId?: string; nonce?: bigint } = {}
    ) =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [call],
            meta: { accountAddr, chainId: 1n },
            accountOp: {
              id: replacedAccountOpId,
              accountAddr,
              chainId: 1n,
              signingKeyAddr: null,
              signingKeyType: null,
              gasLimit: null,
              gasFeePayment: null,
              nonce,
              signature: null,
              calls: [{ ...call, id: 'replaced-call-id' }],
              meta: {
                speedUp: {
                  enabled: true,
                  ...(replacedTxnId && {
                    replacedIdentifiedBy: { type: 'Transaction', identifier: replacedTxnId }
                  })
                }
              }
            } as AccountOp
          }
        }
      })

    const getCallsRequests = (controller: Awaited<ReturnType<typeof prepareTest>>['controller']) =>
      controller.userRequests.filter((r) => r.kind === 'calls')

    test('a speed up is not added to the batch already open on the same chain', async () => {
      const { controller } = await prepareTest()
      await buildBatchRequest(controller)
      await buildSpeedUpRequest(controller)

      const [batch, speedUp] = getCallsRequests(controller)
      expect(getCallsRequests(controller)).toHaveLength(2)
      expect(batch!.signAccountOp.isSpeedUpTransaction).toBe(false)
      expect(batch!.signAccountOp.accountOp.calls).toHaveLength(1)
      expect(speedUp!.signAccountOp.isSpeedUpTransaction).toBe(true)
      expect(speedUp!.id).not.toBe(batch!.id)
    })

    test('new calls are not added to an open speed up', async () => {
      const { controller } = await prepareTest()
      await buildSpeedUpRequest(controller)
      await buildBatchRequest(controller)

      const speedUp = getCallsRequests(controller).find((r) => r.signAccountOp.isSpeedUpTransaction)
      expect(getCallsRequests(controller)).toHaveLength(2)
      expect(speedUp!.signAccountOp.accountOp.calls).toHaveLength(1)
    })

    test('a speed up gets an account op id of its own', async () => {
      const { controller } = await prepareTest()
      await buildSpeedUpRequest(controller)

      const [speedUp] = getCallsRequests(controller)
      expect(speedUp!.signAccountOp.accountOp.id).toBeTruthy()
      expect(speedUp!.signAccountOp.accountOp.id).not.toBe(replacedAccountOpId)
    })

    test('batching normal calls still works next to an open speed up', async () => {
      const { controller } = await prepareTest()
      await buildSpeedUpRequest(controller)
      await buildBatchRequest(controller)
      await buildBatchRequest(controller)

      const batch = getCallsRequests(controller).find((r) => !r.signAccountOp.isSpeedUpTransaction)
      expect(getCallsRequests(controller)).toHaveLength(2)
      expect(batch!.signAccountOp.accountOp.calls).toHaveLength(2)
    })

    test('pressing Speed up again reopens the open speed up of that transaction', async () => {
      const { controller } = await prepareTest()
      await buildSpeedUpRequest(controller, { replacedTxnId: `0x${'aa'.repeat(32)}` })
      await buildSpeedUpRequest(controller, { replacedTxnId: `0x${'aa'.repeat(32)}` })

      expect(getCallsRequests(controller)).toHaveLength(1)
      expect(getCallsRequests(controller)[0]!.signAccountOp.accountOp.calls).toHaveLength(1)
    })

    test('speed ups of different transactions are separate requests', async () => {
      const { controller } = await prepareTest()
      await buildSpeedUpRequest(controller, { replacedTxnId: `0x${'aa'.repeat(32)}` })
      await buildSpeedUpRequest(controller, { replacedTxnId: `0x${'bb'.repeat(32)}` })

      expect(getCallsRequests(controller)).toHaveLength(2)
    })

    test('pressing Speed up twice while the first is still being built adds one speed up', async () => {
      const { controller } = await prepareTest()
      const replacedTxnId = `0x${'aa'.repeat(32)}`

      // Neither is awaited before the other starts, the same as two quick presses
      await Promise.all([
        buildSpeedUpRequest(controller, { replacedTxnId }),
        buildSpeedUpRequest(controller, { replacedTxnId })
      ])

      expect(getCallsRequests(controller)).toHaveLength(1)
    })

    test('speed ups of different transactions built at the same time are both added', async () => {
      const { controller } = await prepareTest()

      await Promise.all([
        buildSpeedUpRequest(controller, { replacedTxnId: `0x${'aa'.repeat(32)}` }),
        buildSpeedUpRequest(controller, { replacedTxnId: `0x${'bb'.repeat(32)}` })
      ])

      expect(getCallsRequests(controller)).toHaveLength(2)
    })

    test('a speed up can be built again after the previous one was closed', async () => {
      const { controller } = await prepareTest()
      const replacedTxnId = `0x${'aa'.repeat(32)}`
      await buildSpeedUpRequest(controller, { replacedTxnId })
      await controller.removeUserRequests([getCallsRequests(controller)[0]!.id])

      await buildSpeedUpRequest(controller, { replacedTxnId })

      expect(getCallsRequests(controller)).toHaveLength(1)
    })

    // The replaced transaction is still pending, so the pending account state is one nonce ahead
    const mockPendingNonce = (
      accountsCtrl: Awaited<ReturnType<typeof prepareTest>>['accountsCtrl']
    ) => {
      jest.spyOn(accountsCtrl, 'updateAccountState').mockResolvedValue(undefined)
      accountsCtrl.accountStates[accountAddr]!['1']!.nonce = 8n
    }

    test('a Safe speed up keeps the nonce of the transaction it replaces', async () => {
      const { controller, accountsCtrl } = await prepareTest(false, true)
      mockPendingNonce(accountsCtrl)
      await buildSpeedUpRequest(controller, { nonce: 7n })

      // The Safe transaction is built from this nonce, and its signatures are for it
      expect(getCallsRequests(controller)[0]!.signAccountOp.accountOp.nonce).toBe(7n)
    })

    test('a smart account speed up uses the pending nonce, so it can be simulated', async () => {
      const { controller, accountsCtrl } = await prepareTest()
      mockPendingNonce(accountsCtrl)
      await buildSpeedUpRequest(controller, { nonce: 7n })

      // The simulation runs on the pending block, where the replaced transaction raised it to 8
      expect(getCallsRequests(controller)[0]!.signAccountOp.accountOp.nonce).toBe(8n)
    })
  })

  describe('upper-case call data', () => {
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const to = '0xa07D75aacEFd11b425AF7181958F0F85c312f143'
    const lowerCaseData = `0xa9059cbb${'00'.repeat(12)}${'ab'.repeat(20)}${'00'.repeat(29)}abcdef`
    const upperCaseData = `0x${lowerCaseData.slice(2).toUpperCase()}`

    const buildCallsRequest = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
      data: string
    ) =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [{ to, value: 0n, data }],
            meta: { accountAddr, chainId: 1n }
          }
        }
      })

    const getCallDatas = (controller: Awaited<ReturnType<typeof prepareTest>>['controller']) =>
      controller.userRequests
        .filter((r) => r.kind === 'calls')
        .flatMap((r) => r.signAccountOp.accountOp.calls.map((call) => call.data))

    test('a new request keeps the call data in lower case', async () => {
      const { controller } = await prepareTest()
      await buildCallsRequest(controller, upperCaseData)

      expect(getCallDatas(controller)).toEqual([lowerCaseData])
    })

    test('calls added to an open request keep their call data in lower case', async () => {
      const { controller } = await prepareTest()
      await buildCallsRequest(controller, lowerCaseData)
      await buildCallsRequest(controller, upperCaseData)

      expect(getCallDatas(controller)).toEqual([lowerCaseData, lowerCaseData])
    })
  })

  describe('smart account upgrade', () => {
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const call = { to: '0xa07D75aacEFd11b425AF7181958F0F85c312f143', value: 1n, data: '0x' }
    const upgradeCall = { to: ZeroAddress, value: 0n, data: '0x' }

    const buildBatchRequest = (controller: Awaited<ReturnType<typeof prepareTest>>['controller']) =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: { calls: [call], meta: { accountAddr, chainId: 1n } }
        }
      })

    // The same request the settings build for turning the upgrade on (true) or revoking it (false)
    const buildUpgradeRequest = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
      setDelegation: boolean
    ) =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [upgradeCall],
            meta: { accountAddr, chainId: 1n, setDelegation }
          }
        }
      })

    const getCallsRequests = (controller: Awaited<ReturnType<typeof prepareTest>>['controller']) =>
      controller.userRequests.filter((r) => r.kind === 'calls')
    const findUpgradeRequest = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller']
    ) => getCallsRequests(controller).find((r) => r.meta.setDelegation !== undefined)
    const findBatchRequest = (controller: Awaited<ReturnType<typeof prepareTest>>['controller']) =>
      getCallsRequests(controller).find((r) => r.meta.setDelegation === undefined)

    test.each([true, false])(
      'the upgrade (setDelegation: %s) is not added to the batch already open on the same chain',
      async (setDelegation) => {
        const { controller } = await prepareTest()
        await buildBatchRequest(controller)
        await buildUpgradeRequest(controller, setDelegation)

        const batch = findBatchRequest(controller)
        const upgrade = findUpgradeRequest(controller)
        expect(getCallsRequests(controller)).toHaveLength(2)
        expect(batch!.signAccountOp.accountOp.calls).toHaveLength(1)
        expect(batch!.signAccountOp.accountOp.meta?.setDelegation).toBeUndefined()
        expect(upgrade!.signAccountOp.accountOp.calls).toHaveLength(1)
        expect(upgrade!.id).not.toBe(batch!.id)
      }
    )

    // The sign screen shows only the upgrade, so a call added to it would be signed unseen
    test.each([true, false])(
      'new calls are not added to an open upgrade (setDelegation: %s)',
      async (setDelegation) => {
        const { controller } = await prepareTest()
        await buildUpgradeRequest(controller, setDelegation)
        await buildBatchRequest(controller)

        const upgrade = findUpgradeRequest(controller)
        expect(getCallsRequests(controller)).toHaveLength(2)
        expect(upgrade!.signAccountOp.accountOp.calls).toHaveLength(1)
        expect(upgrade!.signAccountOp.accountOp.calls[0]!.to).toBe(ZeroAddress)
        expect(findBatchRequest(controller)!.signAccountOp.accountOp.calls).toHaveLength(1)
      }
    )

    test('batching normal calls still works next to an open upgrade', async () => {
      const { controller } = await prepareTest()
      await buildUpgradeRequest(controller, true)
      await buildBatchRequest(controller)
      await buildBatchRequest(controller)

      expect(getCallsRequests(controller)).toHaveLength(2)
      expect(findBatchRequest(controller)!.signAccountOp.accountOp.calls).toHaveLength(2)
      expect(findUpgradeRequest(controller)!.signAccountOp.accountOp.calls).toHaveLength(1)
    })

    test('pressing the upgrade again reopens the open one', async () => {
      const { controller } = await prepareTest()
      await buildUpgradeRequest(controller, true)
      await buildUpgradeRequest(controller, true)

      expect(getCallsRequests(controller)).toHaveLength(1)
      expect(getCallsRequests(controller)[0]!.signAccountOp.accountOp.calls).toHaveLength(1)
    })
  })

  describe('closing the side panel', () => {
    /** Requests show up in the panel, which has no window of its own. */
    const prepareSidePanelTest = async () => {
      const context = await prepareTest()
      jest.spyOn(context.uiCtrl.requestView, 'open').mockResolvedValue(null)
      return context
    }

    test('turns away the request it shows', async () => {
      const { controller } = await prepareSidePanelTest()
      const shownReject = jest.fn()
      await controller.addUserRequests([makeMessageRequest('shown-request', shownReject)])
      expect(controller.requestWindow.windowProps).toBe(null)
      expect(controller.currentUserRequest?.id).toBe('shown-request')

      await controller.closeRequestWindow()

      expect(shownReject).toHaveBeenCalledTimes(1)
      expect(controller.userRequests).toHaveLength(0)
      expect(controller.currentUserRequest).toBe(null)
    })

    test('a request that comes up while it closes is shown instead of turned away', async () => {
      const { controller } = await prepareSidePanelTest()
      const shownReject = jest.fn()
      const arrivedReject = jest.fn()
      await controller.addUserRequests([makeMessageRequest('shown-request', shownReject)])
      // Something the close has to wait for, like a focus still in flight
      let finishFocus: () => void = () => {}
      controller.requestWindow.focusWindowPromise = new Promise((resolve) => {
        finishFocus = () => resolve(null)
      })

      const close = controller.closeRequestWindow()
      // A different kind than the one shown, as a second message would replace the first itself
      const addArrivedRequest = controller.addUserRequests([
        {
          ...DAPP_CONNECT_REQUEST,
          id: 'arrived-request',
          dappPromises: [
            {
              id: 'arrived-request',
              resolve: () => {},
              reject: arrivedReject,
              session: MOCK_SESSION,
              meta: {}
            }
          ]
        }
      ])
      finishFocus()
      controller.requestWindow.focusWindowPromise = undefined
      await Promise.all([close, addArrivedRequest])

      expect(shownReject).toHaveBeenCalledTimes(1)
      expect(arrivedReject).not.toHaveBeenCalled()
      expect(controller.userRequests.map((r) => r.id)).toEqual(['arrived-request'])
      expect(controller.currentUserRequest?.id).toBe('arrived-request')
    })
  })
  describe('a Safe message signed by some of the owners', () => {
    const SIGNED_BY = ['0x0000000000000000000000000000000000000002']
    const SAFE_MESSAGE_HASH: Hex = `0x${'ab'.repeat(32)}`

    const makeTypedMessageRequest = (
      id: string,
      reject: (err: any) => void
    ): TypedMessageUserRequest => ({
      id,
      kind: 'typedMessage',
      meta: {
        params: {
          domain: { name: 'Test', version: '1', chainId: 1n },
          types: { Mail: [{ name: 'contents', type: 'string' }] },
          message: { contents: 'test' },
          primaryType: 'Mail'
        },
        accountAddr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
        chainId: 1n
      },
      dappPromises: [{ id, resolve: () => {}, reject, session: MOCK_SESSION, meta: {} }]
    })

    test.each([
      ['plain message', makeMessageRequest],
      ['typed message', makeTypedMessageRequest],
      // App sign-ins were left out before, so the final signature never reached the app
      ['sign-in (SIWE)', makeSiweRequest]
    ])(
      'records who signed a %s and keeps it waiting for the other owners',
      async (_, makeRequest) => {
        const { controller } = await prepareTest()
        await controller.addUserRequests([makeRequest('partly-signed', jest.fn())])

        controller.setPartiallyCompleteRequest('partly-signed', {
          signed: SIGNED_BY,
          hash: SAFE_MESSAGE_HASH
        })

        const request = controller.userRequests.find((r) => r.id === 'partly-signed')
        expect(request?.meta.keepRequestAlive).toBe(true)
        expect(request?.meta.signed).toEqual(SIGNED_BY)
        expect(request?.meta.hash).toBe(SAFE_MESSAGE_HASH)
      }
    )

    test('a partly signed sign-in stays open when the request window closes', async () => {
      const { controller } = await prepareTest()
      const reject = jest.fn()
      await controller.addUserRequests([makeSiweRequest('partly-signed-siwe', reject)])
      controller.setPartiallyCompleteRequest('partly-signed-siwe', {
        signed: SIGNED_BY,
        hash: SAFE_MESSAGE_HASH
      })

      await controller.closeRequestWindow()

      expect(reject).not.toHaveBeenCalled()
      expect(controller.userRequests.map((r) => r.id)).toEqual(['partly-signed-siwe'])
    })

    test('a sign-in nobody signed is still turned away when the request window closes', async () => {
      const { controller } = await prepareTest()
      const reject = jest.fn()
      await controller.addUserRequests([makeSiweRequest('unsigned-siwe', reject)])

      await controller.closeRequestWindow()

      expect(reject).toHaveBeenCalledTimes(1)
      expect(controller.userRequests).toHaveLength(0)
    })

    test('a partly signed sign-in is not rejected with the unsigned Safe requests', async () => {
      const { controller } = await prepareTest()
      const reject = jest.fn()
      await controller.addUserRequests([makeSiweRequest('partly-signed-siwe', reject)])
      controller.setPartiallyCompleteRequest('partly-signed-siwe', {
        signed: SIGNED_BY,
        hash: SAFE_MESSAGE_HASH
      })

      await controller.rejectSameChainNotSignedSafeRequest(
        '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
        1n,
        'The Safe could not be activated'
      )

      expect(reject).not.toHaveBeenCalled()
      expect(controller.userRequests.map((r) => r.id)).toEqual(['partly-signed-siwe'])
    })

    test('leaves transaction requests untouched', async () => {
      const { controller, getCallsRequest } = await prepareTest()
      const callsRequest = await getCallsRequest({
        addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
        chainId: 1n
      })
      await controller.addUserRequests([callsRequest])

      controller.setPartiallyCompleteRequest(callsRequest.id, {
        signed: SIGNED_BY,
        hash: SAFE_MESSAGE_HASH
      })

      const request = controller.userRequests.find((r) => r.id === callsRequest.id)
      expect(request?.meta.keepRequestAlive).toBeUndefined()
      expect(request?.kind === 'calls' && 'hash' in request.meta).toBe(false)
    })

    test('does nothing for a request that is no longer there', async () => {
      const { controller } = await prepareTest()
      await controller.addUserRequests([makeSiweRequest('other-request', jest.fn())])

      expect(() =>
        controller.setPartiallyCompleteRequest('missing-request', {
          signed: SIGNED_BY,
          hash: SAFE_MESSAGE_HASH
        })
      ).not.toThrow()
      expect(controller.userRequests[0]!.meta.keepRequestAlive).toBeUndefined()
    })
  })
  test('does not simulate a signed Safe transaction that is added to the queue', async () => {
    const { controller, getCallsRequest, portfolioCtrl } = await prepareTest(false, true)
    // @ts-expect-error makeMainController turns simulation off for every test, so turn it back on
    controller.shouldSimulateAccountOps = true
    const simulateAccountOp = jest
      .spyOn(portfolioCtrl, 'simulateAccountOp')
      .mockResolvedValue(undefined)
    const signedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    signedRequest.id = 'signed-request'
    updateAccountOp(signedRequest, { signed: [SAFE_OWNER] })

    await controller.addUserRequests([signedRequest], { executionType: 'queue' })

    expect(controller.userRequests.map((r) => r.id)).toEqual(['signed-request'])
    expect(simulateAccountOp).not.toHaveBeenCalled()
    signedRequest.signAccountOp.destroy()
  })
  test('simulates an unsigned Safe transaction that is added to the queue', async () => {
    const { controller, getCallsRequest, portfolioCtrl } = await prepareTest(false, true)
    // @ts-expect-error makeMainController turns simulation off for every test, so turn it back on
    controller.shouldSimulateAccountOps = true
    const simulateAccountOp = jest
      .spyOn(portfolioCtrl, 'simulateAccountOp')
      .mockResolvedValue(undefined)
    const unsignedRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    unsignedRequest.id = 'unsigned-request'

    await controller.addUserRequests([unsignedRequest], { executionType: 'queue' })

    expect(simulateAccountOp.mock.calls).toEqual([[unsignedRequest.signAccountOp.accountOp]])
    unsignedRequest.signAccountOp.destroy()
  })
  test('build dapp request', async () => {
    const { controller } = await prepareTest()

    await controller.build({
      type: 'dappRequest',
      params: {
        request: {
          method: 'dapp_connect',
          params: {},
          session: MOCK_SESSION
        },
        dappPromise: { id: 'testID', resolve: () => {}, reject: () => {}, session: MOCK_SESSION }
      }
    })

    expect(controller.userRequests.length).toBe(1)
    expect(controller.userRequests[0]!.kind).toBe('dappConnect')
  })
  test('build transfer request', async () => {
    const { controller } = await prepareTest()

    await controller.build({
      type: 'transferRequest',
      params: {
        selectedToken: {
          marketDataIn: [],
          address: '0x0000000000000000000000000000000000000000',
          amount: 1n,
          symbol: 'ETH',
          name: 'Ether',
          chainId: 1n,
          decimals: 18,
          priceIn: [],
          flags: {
            onGasTank: false,
            rewardsType: null,
            canTopUpGasTank: true,
            isFeeToken: true
          }
        },
        amount: '1',
        amountInFiat: 100000n,
        executionType: 'open-request-window',
        recipientAddress: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
        recipientDomain: undefined
      }
    })

    expect(controller.userRequests.length).toBe(1)
    expect(controller.userRequests[0]!.kind).toBe('calls')
  })

  describe('build Privacy Pools ragequit request', () => {
    const DEPOSITOR = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const RAGEQUIT_CALL = {
      to: '0xF241d57C6DebAe225c0F2e6eA1529373C9A9C9fB',
      value: 0n,
      data: '0x1234'
    }

    test('adds the call for the selected account, which made the deposit', async () => {
      const { controller } = await prepareTest()

      await controller.build({
        type: 'privacyPoolsRagequitRequest',
        params: { accountAddr: DEPOSITOR, chainId: 1n, calls: [RAGEQUIT_CALL] }
      })

      const [request] = controller.userRequests
      expect(request?.kind).toBe('calls')
      if (request?.kind !== 'calls') return
      expect(request.meta.accountAddr).toBe(DEPOSITOR)
      expect(request.meta.chainId).toBe(1n)
      expect(request.signAccountOp.accountOp.calls).toEqual([
        expect.objectContaining(RAGEQUIT_CALL)
      ])
    })

    // Thrown, so the caller's status reports it as failed rather than done
    test('throws and adds nothing for an account that is not the selected one', async () => {
      const { controller } = await prepareTest()

      await expect(
        controller.build({
          type: 'privacyPoolsRagequitRequest',
          params: {
            accountAddr: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
            chainId: 1n,
            calls: [RAGEQUIT_CALL]
          }
        })
      ).rejects.toThrow('Could not prepare taking back this deposit. Please try again.')

      expect(controller.userRequests).toHaveLength(0)
    })

    test('throws and adds nothing on a network the wallet does not have', async () => {
      const { controller } = await prepareTest()

      await expect(
        controller.build({
          type: 'privacyPoolsRagequitRequest',
          params: { accountAddr: DEPOSITOR, chainId: 424242n, calls: [RAGEQUIT_CALL] }
        })
      ).rejects.toThrow(EmittableError)

      expect(controller.userRequests).toHaveLength(0)
    })

    describe('finding the request already taking back a deposit', () => {
      const encodeRagequit = (label: bigint) =>
        POOL_RAGEQUIT_INTERFACE.encodeFunctionData('ragequit', [
          {
            pA: [0n, 0n],
            pB: [
              [0n, 0n],
              [0n, 0n]
            ],
            pC: [0n, 0n],
            // [commitment, nullifierHash, value, label]
            pubSignals: [1n, 2n, 30n, label]
          }
        ])

      const prepareWithRagequit = async (label: bigint) => {
        const { controller } = await prepareTest()
        await controller.build({
          type: 'privacyPoolsRagequitRequest',
          params: {
            accountAddr: DEPOSITOR,
            chainId: 1n,
            calls: [{ ...RAGEQUIT_CALL, data: encodeRagequit(label) }]
          }
        })

        return controller
      }

      test('finds the request taking back the deposit with that label', async () => {
        const controller = await prepareWithRagequit(3n)

        const request = controller.findPrivacyPoolsRagequitRequest({
          // Lowercase, as an address read from the chain's history may be
          accountAddr: DEPOSITOR.toLowerCase(),
          chainId: 1n,
          label: 3n
        })

        expect(request).toBe(controller.userRequests[0])
      })

      test('finds it among other calls of the batch', async () => {
        const controller = await prepareWithRagequit(3n)
        await controller.build({
          type: 'privacyPoolsRagequitRequest',
          params: {
            accountAddr: DEPOSITOR,
            chainId: 1n,
            calls: [{ ...RAGEQUIT_CALL, data: encodeRagequit(4n) }]
          }
        })

        expect(controller.userRequests).toHaveLength(1)
        expect(
          controller.findPrivacyPoolsRagequitRequest({
            accountAddr: DEPOSITOR,
            chainId: 1n,
            label: 4n
          })
        ).toBe(controller.userRequests[0])
      })

      test('finds nothing for another deposit, network or account', async () => {
        const controller = await prepareWithRagequit(3n)

        expect(
          controller.findPrivacyPoolsRagequitRequest({
            accountAddr: DEPOSITOR,
            chainId: 1n,
            label: 4n
          })
        ).toBeUndefined()
        expect(
          controller.findPrivacyPoolsRagequitRequest({
            accountAddr: DEPOSITOR,
            chainId: 10n,
            label: 3n
          })
        ).toBeUndefined()
        expect(
          controller.findPrivacyPoolsRagequitRequest({
            accountAddr: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
            chainId: 1n,
            label: 3n
          })
        ).toBeUndefined()
      })

      test('finds nothing in a request of other calls', async () => {
        const { controller } = await prepareTest()
        await controller.build({
          type: 'privacyPoolsRagequitRequest',
          params: { accountAddr: DEPOSITOR, chainId: 1n, calls: [RAGEQUIT_CALL] }
        })

        expect(
          controller.findPrivacyPoolsRagequitRequest({
            accountAddr: DEPOSITOR,
            chainId: 1n,
            label: 3n
          })
        ).toBeUndefined()
      })
    })
  })

  describe('build NFT transfer request', () => {
    const nft = {
      address: '0x59468516a8259058baD1cA5F8f4BFF190d30E066',
      chainId: 1n,
      tokenId: 42n,
      collectionName: 'Test Collection'
    }
    const recipientAddress = '0xa07D75aacEFd11b425AF7181958F0F85c312f143'

    test('adds a calls request with a safeTransferFrom of the NFT', async () => {
      const { controller } = await prepareTest()

      await controller.build({
        type: 'nftTransferRequest',
        params: {
          nft,
          recipientAddress,
          recipientDomain: 'recipient.eth',
          executionType: 'queue'
        }
      })

      expect(controller.userRequests.length).toBe(1)
      const request = controller.userRequests[0]!
      if (request.kind !== 'calls') throw new Error('Expected a calls request')

      const { calls, chainId } = request.signAccountOp.accountOp
      expect(chainId).toBe(nft.chainId)
      expect(calls).toHaveLength(1)
      expect(calls[0]!.to).toBe(nft.address)
      expect(calls[0]!.value).toBe(0n)
      // safeTransferFrom(address,address,uint256)
      expect(calls[0]!.data.startsWith('0x42842e0e')).toBe(true)
      expect(calls[0]!.recipientDomain).toBe('recipient.eth')

      request.signAccountOp.destroy()
    })

    test('refuses to send the NFT to its own collection and tells the user', async () => {
      const { controller } = await prepareTest()
      const onError = jest.fn()
      controller.onError(onError)

      await controller.build({
        type: 'nftTransferRequest',
        params: {
          nft,
          recipientAddress: nft.address,
          recipientDomain: undefined,
          executionType: 'queue'
        }
      })

      expect(controller.userRequests.length).toBe(0)
      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'major',
          message: "We couldn't prepare the NFT transfer. Please check the recipient and try again."
        })
      )
    })
  })

  test('emits the updated calls when adding another request to a queued batch', async () => {
    const { controller } = await prepareTest()
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    let emittedCallsCount = 0
    const buildRequest = () =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [
              {
                to: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
                value: 1n,
                data: '0x'
              }
            ],
            meta: {
              accountAddr,
              chainId: 1n
            }
          }
        }
      })

    const unsubscribe = controller.onUpdate(() => {
      const request = controller.userRequests[0]
      emittedCallsCount =
        request?.kind === 'calls' ? request.signAccountOp.accountOp.calls.length : 0
    })

    await buildRequest()
    expect(emittedCallsCount).toBe(1)

    await buildRequest()
    unsubscribe()
    expect(controller.userRequests).toHaveLength(1)
    expect(emittedCallsCount).toBe(2)
  })

  describe('ids of calls added to a batch', () => {
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const to = '0xa07D75aacEFd11b425AF7181958F0F85c312f143'
    const buildCalls = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
      calls: Call[]
    ) =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: { calls, meta: { accountAddr, chainId: 1n } }
        }
      })
    const getBatchedCalls = (controller: Awaited<ReturnType<typeof prepareTest>>['controller']) => {
      const request = controller.userRequests[0]
      if (request?.kind !== 'calls') throw new Error('Expected a calls request')
      return request.signAccountOp.accountOp.calls
    }
    const destroyBatch = (controller: Awaited<ReturnType<typeof prepareTest>>['controller']) => {
      const request = controller.userRequests[0]
      if (request?.kind === 'calls') request.signAccountOp.destroy()
    }
    const getSwapCalls = (activeRouteId: string): Call[] => [
      { id: `${activeRouteId}-approval`, activeRouteId, to, value: 0n, data: '0x' },
      { id: activeRouteId, activeRouteId, to, value: 0n, data: '0x' }
    ]

    test('two batched swaps keep their ids, so each is tracked once the batch is sent', async () => {
      const { controller } = await prepareTest()

      await buildCalls(controller, getSwapCalls('order-1'))
      await buildCalls(controller, getSwapCalls('order-2'))

      expect(controller.userRequests).toHaveLength(1)
      expect(getBatchedCalls(controller).map(({ id }) => id)).toEqual([
        'order-1-approval',
        'order-1',
        'order-2-approval',
        'order-2'
      ])
      destroyBatch(controller)
    })

    test('calls that are not part of a swap get a new id, even if they came with one', async () => {
      const { controller } = await prepareTest()

      await buildCalls(controller, [{ id: 'same-id', to, value: 1n, data: '0x' }])
      await buildCalls(controller, [{ id: 'same-id', to, value: 1n, data: '0x' }])

      const ids = getBatchedCalls(controller).map(({ id }) => id)
      expect(ids).toHaveLength(2)
      expect(ids).not.toContain('same-id')
      expect(new Set(ids).size).toBe(2)
      destroyBatch(controller)
    })
  })

  describe('build swap & bridge request', () => {
    const ROUTE_ID = 'order-1'
    const swapTxn = {
      activeRouteId: ROUTE_ID,
      approvalData: null,
      chainId: 1,
      txData: '0x',
      txTarget: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
      userTxIndex: 0,
      value: '0'
    }
    const createQuote = (routeId: string) => {
      const route = { routeId, providerId: 'cowswap', steps: [], userTxs: [] }

      return {
        fromAsset: { address: '0x0000000000000000000000000000000000000000', symbol: 'ETH' },
        toAsset: { address: '0x431D5dfF03120AFA4bDf332c61A6e1766eF37BDB', symbol: 'JPYC' },
        selectedRoute: route,
        routes: [route]
      } as any
    }

    /**
     * Builds the swap into the batch the way the swap screen does, but resets the form while
     * the account data is being fetched, like leaving the "Added to batch" screen right away
     */
    const buildSwapAndResetFormMidway = async (quoteRouteId: string) => {
      const { controller, mainCtrl } = await prepareTest()
      const swapAndBridge = mainCtrl.swapAndBridge
      let formStatus = SwapAndBridgeFormStatus.ReadyToSubmit
      swapAndBridge.quote = createQuote(quoteRouteId)
      jest.spyOn(swapAndBridge, 'formStatus', 'get').mockImplementation(() => formStatus)
      jest
        .spyOn(swapAndBridge, 'signAccountOpController', 'get')
        .mockReturnValue({ accountOp: { meta: { swapTxn } } } as any)
      const getAccountState = mainCtrl.accounts.getOrFetchAccountOnChainState.bind(
        mainCtrl.accounts
      )
      jest
        .spyOn(mainCtrl.accounts, 'getOrFetchAccountOnChainState')
        .mockImplementation(async (...args) => {
          formStatus = SwapAndBridgeFormStatus.Empty
          swapAndBridge.quote = null
          return getAccountState(...args)
        })

      const onError = jest.fn()
      controller.onError(onError)

      await controller.build({
        type: 'swapAndBridgeRequest',
        params: { openActionWindow: false }
      })

      return { controller, swapAndBridge, onError }
    }

    afterEach(() => {
      jest.restoreAllMocks()
    })

    test('tracks the swap even if the form is reset while it is being added to the batch', async () => {
      const { controller, swapAndBridge } = await buildSwapAndResetFormMidway(ROUTE_ID)

      expect(swapAndBridge.activeRoutes.map((r) => r.activeRouteId)).toContain(ROUTE_ID)
      const activeRoute = swapAndBridge.activeRoutes.find((r) => r.activeRouteId === ROUTE_ID)
      expect(activeRoute!.routeStatus).toBe('ready')
      // the call keeps the id the active route is matched by once the batch is sent
      const request = controller.userRequests[0]
      if (request?.kind !== 'calls') throw new Error('Expected a calls request')
      expect(request.signAccountOp.accountOp.calls.map(({ id }) => id)).toContain(ROUTE_ID)

      swapAndBridge.removeActiveRoute(ROUTE_ID)
      request.signAccountOp.destroy()
    })

    test('does not add the swap while the transaction of a newly selected route is being prepared', async () => {
      // The transaction is still the one of the previously selected route
      const { controller, swapAndBridge, onError } =
        await buildSwapAndResetFormMidway('newly-selected-route')

      expect(controller.userRequests).toHaveLength(0)
      expect(swapAndBridge.activeRoutes).toHaveLength(0)
      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'major',
          message: 'The selected route is still loading. Please try again in a moment.'
        })
      )
    })
  })

  test('emits refreshed Safe confirmations for a transaction already in the queue', async () => {
    const { accountsCtrl, controller } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    const accountState = accountsCtrl.accountStates[accountAddr]![chainId.toString()]!
    accountState.threshold = 2
    const txnId = SAFE_TX_HASH
    const firstSigner = new Wallet(`0x${'1'.repeat(64)}`)
    const secondSigner = new Wallet(`0x${'2'.repeat(64)}`)
    const firstSignature = firstSigner.signingKey.sign(txnId).serialized
    const secondSignature = secondSigner.signingKey.sign(txnId).serialized
    const buildSafeRequest = (confirmations: SafeMultisigConfirmationResponse[]) =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [
              {
                to: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
                value: 1n,
                data: '0x'
              }
            ],
            meta: {
              accountAddr,
              chainId,
              safeTxnProps: {
                txnId,
                signature: `0x${confirmations.map(({ signature }) => signature.slice(2)).join('')}`,
                nonce: 0n
              },
              safeTx: {
                safe: accountAddr,
                to: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
                value: '1',
                data: '0x',
                operation: 0,
                gasToken: ZeroAddress,
                safeTxGas: '0',
                baseGas: '0',
                gasPrice: '0',
                nonce: '0',
                executionDate: null,
                submissionDate: '2026-08-18T00:00:00Z',
                modified: '2026-08-18T00:00:00Z',
                blockNumber: null,
                transactionHash: null,
                safeTxHash: txnId,
                executor: null,
                proposer: null,
                proposedByDelegate: null,
                isExecuted: false,
                isSuccessful: null,
                ethGasPrice: null,
                maxFeePerGas: null,
                maxPriorityFeePerGas: null,
                gasUsed: null,
                fee: null,
                origin: '',
                confirmationsRequired: 2,
                confirmations,
                trusted: true,
                signatures: null
              }
            }
          }
        }
      })
    const firstConfirmation: SafeMultisigConfirmationResponse = {
      owner: firstSigner.address,
      signature: firstSignature,
      signatureType: 'EOA',
      submissionDate: '2026-08-18T00:00:00Z'
    }
    const secondConfirmation: SafeMultisigConfirmationResponse = {
      owner: secondSigner.address,
      signature: secondSignature,
      signatureType: 'EOA',
      submissionDate: '2026-08-18T00:00:00Z'
    }

    await buildSafeRequest([firstConfirmation])

    const emittedConfirmationCounts: number[] = []
    const unsubscribe = controller.onUpdate(() => {
      const request = controller.userRequests[0]
      if (request?.kind === 'calls') {
        emittedConfirmationCounts.push(
          request.signAccountOp.accountOp.safeTx?.confirmations?.length || 0
        )
      }
    })

    await buildSafeRequest([firstConfirmation])
    expect(emittedConfirmationCounts).toEqual([])

    await buildSafeRequest([firstConfirmation, secondConfirmation])
    expect(emittedConfirmationCounts).toEqual([2])

    await buildSafeRequest([firstConfirmation, secondConfirmation])
    unsubscribe()
    expect(emittedConfirmationCounts).toEqual([2])

    controller.userRequests.forEach((request) => {
      if (request.kind === 'calls') request.signAccountOp.destroy()
    })
  })

  test('keeps an open Safe transaction when the Safe API returns other details for it', async () => {
    const { controller } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const reviewedRecipient = '0xa07D75aacEFd11b425AF7181958F0F85c312f143'
    const otherRecipient = '0x1111111111111111111111111111111111111111'
    const firstSigner = new Wallet(`0x${'1'.repeat(64)}`)
    const secondSigner = new Wallet(`0x${'2'.repeat(64)}`)
    const confirmation = (signer: Wallet): SafeMultisigConfirmationResponse => ({
      owner: signer.address,
      signature: signer.signingKey.sign(SAFE_TX_HASH).serialized,
      signatureType: 'EOA',
      submissionDate: '2026-08-18T00:00:00Z'
    })
    const buildSafeRequest = (to: string, confirmations: SafeMultisigConfirmationResponse[]) =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [{ to, value: 1n, data: '0x' }],
            meta: {
              accountAddr,
              chainId: 1n,
              safeTxnProps: {
                txnId: SAFE_TX_HASH,
                signature: `0x${confirmations.map(({ signature }) => signature.slice(2)).join('')}`,
                nonce: 0n
              },
              safeTx: {
                ...getSafeTx(0)!,
                to,
                value: '1',
                safeTxHash: SAFE_TX_HASH,
                confirmations
              }
            }
          }
        }
      })

    await buildSafeRequest(reviewedRecipient, [confirmation(firstSigner)])
    // Same Safe txn hash, other recipient, and one more signature to take
    await buildSafeRequest(otherRecipient, [confirmation(firstSigner), confirmation(secondSigner)])

    expect(controller.userRequests).toHaveLength(1)
    const request = controller.userRequests[0]
    if (request?.kind !== 'calls') throw new Error('Expected a calls request')
    const { accountOp } = request.signAccountOp
    expect(accountOp.safeTx?.to).toBe(reviewedRecipient)
    expect(accountOp.calls.map(({ to }) => to)).toEqual([reviewedRecipient])
    expect(accountOp.signed).toEqual([firstSigner.address])

    request.signAccountOp.destroy()
  })

  test('emits completed humanization for a Safe transaction already in the queue', async () => {
    const { controller } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'

    await controller.build({
      type: 'calls',
      params: {
        executionType: 'queue',
        userRequestParams: {
          calls: [{ to: ZeroAddress, value: 0n, data: '0x' }],
          meta: { accountAddr, chainId: 1n }
        }
      }
    })

    const request = controller.userRequests[0]
    expect(request?.kind).toBe('calls')
    if (request?.kind !== 'calls') throw new Error('Expected calls request')

    const waitForHumanization = async () => {
      if (!request.signAccountOp.isHumanizing) return

      await new Promise<void>((resolve) => {
        const unsubscribeFromHumanization = request.signAccountOp.onUpdate(() => {
          if (request.signAccountOp.isHumanizing) return

          unsubscribeFromHumanization()
          resolve()
        })
      })
    }

    await waitForHumanization()
    await request.signAccountOp.forceEmitUpdate()

    const emittedHumanizationLabels: (string | undefined)[] = []
    const unsubscribe = controller.onUpdate(() => {
      emittedHumanizationLabels.push(
        request.signAccountOp.humanization[0]?.fullVisualization?.intent[0]?.content
      )
    })

    request.signAccountOp.humanize()
    await waitForHumanization()
    await request.signAccountOp.forceEmitUpdate()
    await request.signAccountOp.forceEmitUpdate()
    unsubscribe()

    // an empty, 0-value call to the zero address is the exact shape of a Safe{WALLET}
    // cancellation, so it's humanized as one regardless of how the request was built
    expect(emittedHumanizationLabels).toEqual(['Cancel'])
    request.signAccountOp.destroy()
  })

  test('assigns the first free nonce to each new Safe request', async () => {
    const { controller, accountsCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.nonce = 119n
    const buildRequest = () =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [
              {
                to: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
                value: 1n,
                data: '0x'
              }
            ],
            meta: {
              accountAddr,
              chainId
            }
          }
        }
      })

    await buildRequest()
    const nonce119Request = controller.userRequests[0] as CallsUserRequest
    nonce119Request.signAccountOp.update({
      accountOpData: {
        signed: ['0xd6e371526cdaeE04cd8AF225D42e37Bc14688D9E'],
        txnId: `0x${'1'.repeat(64)}`
      }
    })

    await buildRequest()
    const secondRequest = controller.userRequests.find(
      (request) => request !== nonce119Request
    ) as CallsUserRequest
    expect(secondRequest.signAccountOp.accountOp.nonce).toBe(120n)
    secondRequest.signAccountOp.setSafeNonce(121n)
    secondRequest.signAccountOp.update({
      accountOpData: {
        signed: ['0xd6e371526cdaeE04cd8AF225D42e37Bc14688D9E'],
        txnId: `0x${'2'.repeat(64)}`
      }
    })

    await buildRequest()
    const gapRequest = controller.userRequests.find(
      (request) => request !== nonce119Request && request !== secondRequest
    ) as CallsUserRequest

    expect(controller.userRequests).toHaveLength(3)
    expect(controller.userRequests).toContain(nonce119Request)
    expect(controller.userRequests).toContain(secondRequest)
    expect(nonce119Request.signAccountOp.accountOp.nonce).toBe(119n)
    expect(secondRequest.signAccountOp.accountOp.nonce).toBe(121n)
    expect(gapRequest.signAccountOp.accountOp.nonce).toBe(120n)
    expect(new Set(controller.userRequests.map((request) => request.id)).size).toBe(3)

    controller.userRequests.forEach((request) => {
      if (request.kind === 'calls') request.signAccountOp.destroy()
    })
  })
  test('does not reserve a Safe nonce for a deployment request', async () => {
    const { controller, accountsCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.nonce = 119n
    const buildRequest = () =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [{ to: ZeroAddress, value: 1n, data: '0x' }],
            meta: { accountAddr, chainId }
          }
        }
      })

    await buildRequest()
    const deployRequest = controller.userRequests[0] as CallsUserRequest
    deployRequest.meta.isSafeDeploy = true

    await buildRequest()
    const actionRequest = controller.userRequests.find(
      (request) => request !== deployRequest
    ) as CallsUserRequest

    expect(deployRequest.signAccountOp.accountOp.nonce).toBe(119n)
    expect(actionRequest.signAccountOp.accountOp.nonce).toBe(119n)

    controller.userRequests.forEach((request) => {
      if (request.kind === 'calls') request.signAccountOp.destroy()
    })
  })
  test('BUG: ignores activity nonces when assigning a new Safe request', async () => {
    const { controller, accountsCtrl, activityCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.nonce = 119n
    await activityCtrl.addAccountOp(
      getActivityAccountOp(accountAddr, chainId, 1n << 192n, Date.now())
    )

    await controller.build({
      type: 'calls',
      params: {
        executionType: 'queue',
        userRequestParams: {
          calls: [{ to: ZeroAddress, value: 1n, data: '0x' }],
          meta: { accountAddr, chainId }
        }
      }
    })

    const request = controller.userRequests[0]
    expect(request?.kind).toBe('calls')
    if (request?.kind !== 'calls') throw new Error('Expected calls request')
    expect(request.signAccountOp.accountOp.nonce).toBe(119n)
    request.signAccountOp.destroy()
  })
  test('queues a new Safe request after the pending transactions the RPC does not count yet', async () => {
    const { controller, accountsCtrl, activityCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.nonce = 119n
    // sent, but not counted by the RPC yet - the new request must not reuse (and replace) these nonces
    const sentAccountOp = (nonce: bigint): SubmittedAccountOp => ({
      ...getActivityAccountOp(accountAddr, chainId, nonce),
      status: AccountOpStatus.BroadcastedButNotConfirmed
    })
    await activityCtrl.addAccountOp(sentAccountOp(119n))
    await activityCtrl.addAccountOp(sentAccountOp(120n))

    await controller.build({
      type: 'calls',
      params: {
        executionType: 'queue',
        userRequestParams: {
          calls: [{ to: ZeroAddress, value: 1n, data: '0x' }],
          meta: { accountAddr, chainId }
        }
      }
    })

    const request = controller.userRequests[0]
    if (request?.kind !== 'calls') throw new Error('Expected calls request')
    expect(request.signAccountOp.accountOp.nonce).toBe(121n)
    request.signAccountOp.destroy()
  })

  test('keeps the pending transaction nonce for a Safe speed up and opens it separately', async () => {
    const { controller, accountsCtrl, activityCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.nonce = 119n
    const pendingAccountOp: SubmittedAccountOp = {
      ...getActivityAccountOp(accountAddr, chainId, 119n),
      status: AccountOpStatus.BroadcastedButNotConfirmed
    }
    await activityCtrl.addAccountOp(pendingAccountOp)

    // an unrelated request, queued after the pending transaction
    await controller.build({
      type: 'calls',
      params: {
        executionType: 'queue',
        userRequestParams: {
          calls: [{ to: ZeroAddress, value: 1n, data: '0x' }],
          meta: { accountAddr, chainId }
        }
      }
    })

    const speedUpCalls = [{ id: generateUuid(), to: ZeroAddress, value: 2n, data: '0x' }]
    await controller.build({
      type: 'calls',
      params: {
        executionType: 'queue',
        userRequestParams: {
          calls: speedUpCalls,
          meta: { accountAddr, chainId },
          accountOp: {
            id: pendingAccountOp.id,
            accountAddr,
            chainId,
            signingKeyAddr: null,
            signingKeyType: null,
            nonce: 119n,
            eoaNonce: 5n,
            calls: speedUpCalls,
            gasLimit: null,
            signature: null,
            gasFeePayment: null,
            meta: { speedUp: { enabled: true } }
          }
        }
      }
    })

    expect(controller.userRequests).toHaveLength(2)
    const callsRequests = controller.userRequests as CallsUserRequest[]
    const speedUpRequest = callsRequests.find(
      (request) => request.signAccountOp.accountOp.meta?.speedUp?.enabled
    )
    const queuedRequest = callsRequests.find((request) => request !== speedUpRequest)
    // the speed up must not get merged into the request that is already open
    expect(queuedRequest?.signAccountOp.accountOp.calls).toHaveLength(1)
    expect(queuedRequest?.signAccountOp.accountOp.nonce).toBe(120n)
    expect(speedUpRequest?.signAccountOp.accountOp.nonce).toBe(119n)
    expect(speedUpRequest?.signAccountOp.accountOp.eoaNonce).toBe(5n)

    controller.userRequests.forEach((request) => {
      if (request.kind === 'calls') request.signAccountOp.destroy()
    })
  })

  test.each([
    ['resend', [{ to: ZeroAddress, value: 2n, data: '0x' }], { isResend: true }],
    ['cancel', [{ to: ZeroAddress, value: 0n, data: '0x' }], undefined]
  ])(
    'reopens the open Safe %s of a pending transaction instead of opening another one',
    async (_, prebuiltCalls, prebuiltMeta) => {
      const { controller, accountsCtrl } = await prepareTest(false, true)
      const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
      const chainId = 1n
      accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.nonce = 119n

      // Built anew on every press, as the sign screen does (see getResendAccountOp and
      // getSafeCancellationAccountOp in the app)
      const buildPrebuiltRequest = () => {
        const calls = prebuiltCalls.map((call) => ({ ...call, id: generateUuid() }))

        return controller.build({
          type: 'calls',
          params: {
            executionType: 'queue',
            userRequestParams: {
              calls,
              meta: { accountAddr, chainId },
              accountOp: {
                id: generateUuid(),
                accountAddr,
                chainId,
                signingKeyAddr: null,
                signingKeyType: null,
                nonce: 119n,
                calls,
                gasLimit: null,
                signature: null,
                gasFeePayment: null,
                ...(prebuiltMeta && { meta: prebuiltMeta })
              }
            }
          }
        })
      }

      await buildPrebuiltRequest()
      await buildPrebuiltRequest()

      expect(controller.userRequests).toHaveLength(1)
      const request = controller.userRequests[0]
      if (request?.kind !== 'calls') throw new Error('Expected calls request')
      // reopened as it is, without the calls of the second press added to it
      expect(request.signAccountOp.accountOp.calls).toHaveLength(1)
      expect(request.signAccountOp.accountOp.nonce).toBe(119n)
      request.signAccountOp.destroy()
    }
  )

  test('keeps the nonce when adding calls to an existing Safe request', async () => {
    const { controller, accountsCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.nonce = 119n
    const buildRequest = () =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [{ to: ZeroAddress, value: 1n, data: '0x' }],
            meta: { accountAddr, chainId }
          }
        }
      })

    await buildRequest()
    await buildRequest()

    expect(controller.userRequests).toHaveLength(1)
    const request = controller.userRequests[0]
    expect(request?.kind).toBe('calls')
    if (request?.kind !== 'calls') throw new Error('Expected calls request')
    expect(request.signAccountOp.accountOp.nonce).toBe(119n)
    expect(request.signAccountOp.accountOp.calls).toHaveLength(2)
    request.signAccountOp.destroy()
  })
  test('builds an onchain Safe rejection as the current request at the same nonce', async () => {
    const { accountsCtrl, controller, getCallsRequest, portfolioCtrl } = await prepareTest(
      false,
      true
    )
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    accountsCtrl.accountStates[accountAddr]![1]!.threshold = 2
    const request = await getCallsRequest({ addr: accountAddr, chainId: 1n })
    controller.userRequests = [request]
    await controller.setCurrentUserRequestById(request.id)
    updateAccountOp(request, {
      nonce: 99n,
      safeTx: getSafeTx('0x07'),
      signed: [SAFE_OWNER],
      txnId: SAFE_TX_HASH
    })
    updateAccountOp(request, { signature: SAFE_SIGNATURE })
    const pauseSpy = jest.spyOn(request.signAccountOp, 'pause')
    const overrideSimulationSpy = jest
      .spyOn(portfolioCtrl, 'overrideSimulationResults')
      .mockResolvedValue()
    const setSafeNonceSpy = jest.spyOn(SignAccountOpController.prototype, 'setSafeNonce')

    await controller.build({
      type: 'onchainSafeRejection',
      params: { requestId: request.id }
    })

    expect(controller.userRequests).toHaveLength(2)
    expect(controller.currentUserRequest).not.toBe(request)
    expect(controller.currentUserRequest?.kind).toBe('calls')
    if (controller.currentUserRequest?.kind !== 'calls') throw new Error('Expected calls request')

    expect(controller.currentUserRequest.signAccountOp.accountOp).toMatchObject({
      accountAddr,
      chainId: 1n,
      nonce: 7n,
      signature: null,
      calls: [{ to: ZeroAddress, value: 0n, data: '0x' }]
    })
    expect(request.signAccountOp.accountOp.signature).toBe(SAFE_SIGNATURE)
    expect(request.signAccountOp.accountOp.nonce).toBe(99n)
    expect(pauseSpy).toHaveBeenCalled()
    expect(overrideSimulationSpy).toHaveBeenCalledWith(request.signAccountOp.accountOp)
    expect(setSafeNonceSpy).toHaveBeenCalledWith(7n)

    controller.userRequests.forEach((userRequest) => {
      if (userRequest.kind === 'calls') userRequest.signAccountOp.destroy()
    })
  })
  test('focuses an existing onchain Safe rejection at the same nonce', async () => {
    const { accountsCtrl, controller, getCallsRequest, portfolioCtrl } = await prepareTest(
      false,
      true
    )
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    accountsCtrl.accountStates[accountAddr]![1]!.threshold = 2
    jest.spyOn(portfolioCtrl, 'overrideSimulationResults').mockResolvedValue()
    const request = await getCallsRequest({ addr: accountAddr, chainId: 1n })
    updateAccountOp(request, { nonce: 7n, signed: [SAFE_OWNER] })
    controller.userRequests = [request]
    await controller.setCurrentUserRequestById(request.id)

    await controller.build({
      type: 'onchainSafeRejection',
      params: { requestId: request.id }
    })
    const rejectionRequest = controller.userRequests.find(
      (userRequest) => userRequest.id !== request.id
    )
    expect(rejectionRequest?.kind).toBe('calls')
    if (rejectionRequest?.kind !== 'calls') throw new Error('Expected calls request')
    expect(rejectionRequest.signAccountOp.accountOp.calls).toHaveLength(1)

    await controller.setCurrentUserRequestById(request.id)
    await controller.build({
      type: 'onchainSafeRejection',
      params: { requestId: request.id }
    })

    expect(controller.userRequests).toHaveLength(2)
    expect(controller.currentUserRequest).toBe(rejectionRequest)
    expect(rejectionRequest.signAccountOp.accountOp.nonce).toBe(7n)
    expect(rejectionRequest.signAccountOp.accountOp.calls).toHaveLength(1)
    expect(
      rejectionRequest.signAccountOp.accountOp.calls.every(
        (call) => call.to === ZeroAddress && call.value === 0n && call.data === '0x'
      )
    ).toBe(true)
    expect(request.signAccountOp.accountOp.calls).toHaveLength(1)
    expect(request.signAccountOp.accountOp.signed).toEqual([SAFE_OWNER])

    controller.userRequests.forEach((userRequest) => {
      if (userRequest.kind === 'calls') userRequest.signAccountOp.destroy()
    })
  })
  test('focuses an imported Safe cancellation at the same nonce', async () => {
    const { controller, getCallsRequest, portfolioCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    jest.spyOn(portfolioCtrl, 'overrideSimulationResults').mockResolvedValue()
    const regularRequest = await getCallsRequest({ addr: accountAddr, chainId: 1n })
    const cancellationRequest = await getCallsRequest({ addr: accountAddr, chainId: 1n })
    regularRequest.id = 'regular-safe-api-request'
    cancellationRequest.id = 'safe-api-cancellation-request'
    updateAccountOp(regularRequest, { nonce: 7n, signed: [SAFE_OWNER] })
    // this is what actually makes it a cancellation - a single empty call to the account
    // itself - rather than any meta flag
    updateAccountOp(cancellationRequest, {
      nonce: 7n,
      calls: [
        {
          ...cancellationRequest.signAccountOp.accountOp.calls[0]!,
          to: accountAddr,
          value: 0n,
          data: '0x'
        }
      ]
    })
    controller.userRequests = [regularRequest, cancellationRequest]
    await controller.setCurrentUserRequestById(regularRequest.id)

    await controller.build({
      type: 'onchainSafeRejection',
      params: { requestId: regularRequest.id }
    })

    expect(controller.userRequests).toHaveLength(2)
    expect(controller.currentUserRequest).toBe(cancellationRequest)

    controller.userRequests.forEach((userRequest) => {
      if (userRequest.kind === 'calls') userRequest.signAccountOp.destroy()
    })
  })
  test('does not reuse an onchain Safe rejection at a different nonce', async () => {
    const { accountsCtrl, controller, getCallsRequest, portfolioCtrl } = await prepareTest(
      false,
      true
    )
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    accountsCtrl.accountStates[accountAddr]![1]!.threshold = 2
    jest.spyOn(portfolioCtrl, 'overrideSimulationResults').mockResolvedValue()
    const request = await getCallsRequest({ addr: accountAddr, chainId: 1n })
    updateAccountOp(request, { nonce: 7n, signed: [SAFE_OWNER] })
    controller.userRequests = [request]
    await controller.setCurrentUserRequestById(request.id)

    await controller.build({
      type: 'onchainSafeRejection',
      params: { requestId: request.id }
    })
    const firstRejectionRequest = controller.currentUserRequest
    expect(firstRejectionRequest?.kind).toBe('calls')
    if (firstRejectionRequest?.kind !== 'calls') throw new Error('Expected calls request')
    firstRejectionRequest.signAccountOp.setSafeNonce(8n)

    await controller.setCurrentUserRequestById(request.id)
    await controller.build({
      type: 'onchainSafeRejection',
      params: { requestId: request.id }
    })

    expect(controller.userRequests).toHaveLength(3)
    expect(controller.currentUserRequest).not.toBe(firstRejectionRequest)
    expect(controller.currentUserRequest?.kind).toBe('calls')
    if (controller.currentUserRequest?.kind !== 'calls') throw new Error('Expected calls request')
    expect(controller.currentUserRequest.signAccountOp.accountOp.nonce).toBe(7n)
    expect(firstRejectionRequest.signAccountOp.accountOp.nonce).toBe(8n)

    controller.userRequests.forEach((userRequest) => {
      if (userRequest.kind === 'calls') userRequest.signAccountOp.destroy()
    })
  })
  test('builds an onchain Safe rejection when one does not already exist', async () => {
    const { controller, getCallsRequest, portfolioCtrl } = await prepareTest(false, true)
    const request = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    controller.userRequests = [request]
    jest.spyOn(portfolioCtrl, 'overrideSimulationResults').mockResolvedValue()

    await controller.build({
      type: 'onchainSafeRejection',
      params: { requestId: request.id }
    })

    expect(controller.userRequests).toHaveLength(2)
    expect(controller.currentUserRequest?.kind).toBe('calls')
    if (controller.currentUserRequest?.kind !== 'calls') throw new Error('Expected calls request')
    expect(controller.currentUserRequest.signAccountOp.accountOp).toMatchObject({
      nonce: 0n,
      calls: [{ to: ZeroAddress, value: 0n, data: '0x' }]
    })

    controller.userRequests.forEach((userRequest) => {
      if (userRequest.kind === 'calls') userRequest.signAccountOp.destroy()
    })
  })
  test('does not build an onchain Safe rejection for a non-Safe account', async () => {
    const { controller, getCallsRequest } = await prepareTest()
    const request = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })
    controller.userRequests = [request]

    await controller.build({
      type: 'onchainSafeRejection',
      params: { requestId: request.id }
    })

    expect(controller.userRequests).toEqual([request])
    request.signAccountOp.destroy()
  })
  test('BUG: does not build expired Safe requests, including nonce zero', async () => {
    const { controller, accountsCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.nonce = 1n
    const buildSafeRequest = (nonce: bigint, txnId: Hex) =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [
              {
                to: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
                value: 1n,
                data: '0x'
              }
            ],
            meta: {
              accountAddr,
              chainId,
              safeTxnProps: { txnId, signature: '0x', nonce }
            }
          }
        }
      })

    await buildSafeRequest(0n, '0x00')
    await buildSafeRequest(1n, '0x01')
    await buildSafeRequest(5n, '0x05')

    const safeRequests = controller.userRequests.filter(
      (request): request is CallsUserRequest => request.kind === 'calls'
    )
    expect(safeRequests.map((request) => request.signAccountOp.accountOp.nonce)).toEqual([1n, 5n])

    safeRequests.forEach((request) => request.signAccountOp.destroy())
  })
  describe('a Safe transaction from the Safe API that is already being sent', () => {
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    const safeNonce = 7n
    const call = { to: '0xa07D75aacEFd11b425AF7181958F0F85c312f143', value: 1n, data: '0x' }

    const buildSafeApiRequest = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
      { calls = [call], nonce = safeNonce }: { calls?: Call[]; nonce?: bigint } = {}
    ) =>
      controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls,
            meta: {
              accountAddr,
              chainId,
              safeTxnProps: { txnId: `0x${'cd'.repeat(32)}`, signature: '0x', nonce }
            }
          }
        }
      })

    const addBroadcastOp = (
      activityCtrl: Awaited<ReturnType<typeof prepareTest>>['activityCtrl'],
      status = AccountOpStatus.BroadcastedButNotConfirmed
    ) =>
      activityCtrl.addAccountOp({
        ...getActivityAccountOp(accountAddr, chainId, safeNonce),
        // The id the wallet gives a call doesn't make it another transaction
        calls: [{ ...call, to: call.to.toLowerCase(), id: 'call-id' }],
        status
      })

    const prepareSafeTest = async () => {
      const test = await prepareTest(false, true)
      test.accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.nonce = safeNonce
      return test
    }

    const getCallsRequests = (controller: Awaited<ReturnType<typeof prepareTest>>['controller']) =>
      controller.userRequests.filter(
        (request): request is CallsUserRequest => request.kind === 'calls'
      )

    afterEach(() => {
      jest.restoreAllMocks()
    })

    test('is not queued while it waits to get onchain', async () => {
      const { controller, activityCtrl } = await prepareSafeTest()
      await addBroadcastOp(activityCtrl)

      await buildSafeApiRequest(controller)

      expect(getCallsRequests(controller)).toHaveLength(0)
    })

    test('is not queued while it is open as a speed up', async () => {
      const { controller } = await prepareSafeTest()
      await controller.build({
        type: 'calls',
        params: {
          executionType: 'queue',
          userRequestParams: {
            calls: [call],
            meta: { accountAddr, chainId },
            accountOp: {
              id: 'replaced-account-op-id',
              accountAddr,
              chainId,
              signingKeyAddr: null,
              signingKeyType: null,
              gasLimit: null,
              gasFeePayment: null,
              nonce: safeNonce,
              signature: null,
              calls: [{ ...call, id: 'replaced-call-id' }],
              meta: { speedUp: { enabled: true } }
            } as AccountOp
          }
        }
      })
      expect(getCallsRequests(controller)).toHaveLength(1)

      await buildSafeApiRequest(controller)

      expect(getCallsRequests(controller)).toHaveLength(1)
      expect(getCallsRequests(controller)[0]!.signAccountOp.isSpeedUpTransaction).toBe(true)
      getCallsRequests(controller).forEach((request) => request.signAccountOp.destroy())
    })

    test('is not queued again once it got onchain, before the account state is refreshed', async () => {
      const { controller, activityCtrl } = await prepareSafeTest()
      await addBroadcastOp(activityCtrl, AccountOpStatus.Success)

      await buildSafeApiRequest(controller)

      expect(getCallsRequests(controller)).toHaveLength(0)
    })

    test('is not queued when a later transaction got onchain, before the account state is refreshed', async () => {
      const { controller, activityCtrl, accountsCtrl } = await prepareSafeTest()
      // The account state still has the nonce from before both transactions
      accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.nonce = safeNonce - 1n
      await addBroadcastOp(activityCtrl, AccountOpStatus.Success)

      await buildSafeApiRequest(controller, {
        calls: [{ ...call, value: 2n }],
        nonce: safeNonce - 1n
      })

      expect(getCallsRequests(controller)).toHaveLength(0)
    })

    test('is not queued when another transaction on the same nonce got onchain', async () => {
      const { controller, activityCtrl } = await prepareSafeTest()
      await addBroadcastOp(activityCtrl, AccountOpStatus.Success)

      await buildSafeApiRequest(controller, { calls: [{ ...call, value: 2n }] })

      expect(getCallsRequests(controller)).toHaveLength(0)
    })

    test.each([
      ['the transaction on its nonce failed', AccountOpStatus.Failure, safeNonce],
      ['an earlier nonce got onchain', AccountOpStatus.Success, safeNonce + 1n]
    ])('is still queued when %s', async (_, status, nonce) => {
      const { controller, activityCtrl } = await prepareSafeTest()
      await addBroadcastOp(activityCtrl, status)

      await buildSafeApiRequest(controller, { nonce })

      expect(getCallsRequests(controller)).toHaveLength(1)
      getCallsRequests(controller).forEach((request) => request.signAccountOp.destroy())
    })

    test('is still queued when a transaction on another network got onchain', async () => {
      const { controller, activityCtrl } = await prepareSafeTest()
      await activityCtrl.addAccountOp({
        ...getActivityAccountOp(accountAddr, 10n, safeNonce),
        calls: [{ ...call, id: 'call-id' }],
        status: AccountOpStatus.Success
      })

      await buildSafeApiRequest(controller)

      expect(getCallsRequests(controller)).toHaveLength(1)
      getCallsRequests(controller).forEach((request) => request.signAccountOp.destroy())
    })

    test('is queued again once the broadcast did not get onchain', async () => {
      const { controller, activityCtrl } = await prepareSafeTest()
      await addBroadcastOp(activityCtrl, AccountOpStatus.BroadcastButStuck)

      await buildSafeApiRequest(controller)

      expect(getCallsRequests(controller)).toHaveLength(1)
      getCallsRequests(controller).forEach((request) => request.signAccountOp.destroy())
    })

    test.each([
      ['another transaction on the same nonce', { calls: [{ ...call, value: 2n }] }],
      ['the same calls on another nonce', { nonce: safeNonce + 1n }]
    ])('still queues %s', async (_, overrides) => {
      const { controller, activityCtrl } = await prepareSafeTest()
      await addBroadcastOp(activityCtrl)

      await buildSafeApiRequest(controller, overrides)

      expect(getCallsRequests(controller)).toHaveLength(1)
      getCallsRequests(controller).forEach((request) => request.signAccountOp.destroy())
    })
  })
  test('build contract deployment dapp request', async () => {
    const { controller } = await prepareTest(true)

    await expect(
      controller.build({
        type: 'dappRequest',
        params: {
          request: {
            method: 'eth_sendTransaction',
            params: [
              {
                from: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
                value: '0x0',
                data: '0x6080604052348015600e575f5ffd5b50600080fd'
              }
            ],
            session: MOCK_SESSION
          },
          dappPromise: {
            id: 'testID',
            resolve: () => {},
            reject: () => {},
            session: MOCK_SESSION
          }
        }
      })
    ).resolves.toBeUndefined()

    expect(controller.userRequests.length).toBe(1)
    expect(controller.userRequests[0]!.kind).toBe('calls')
    expect(
      (controller.userRequests[0] as CallsUserRequest).signAccountOp.accountOp.calls[0]!.to
    ).toBeUndefined()
  })
  test('queues a validated Safe deployment before an app transaction on an undeployed network', async () => {
    const { accountsCtrl, controller, portfolioCtrl } = await prepareTest(true, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const account = accountsCtrl.accounts.find(({ addr }) => addr === accountAddr)!
    // Complete creation data, so the Safe can be deployed without recovering anything first
    account.safeCreation = {
      ...account.safeCreation!,
      setupData: '0x1234'
    }
    const accountState = accountsCtrl.accountStates[accountAddr]![1]!
    accountState.isDeployed = false
    const findDeployDataSpy = jest.spyOn(safeLib, 'findDeployData')
    jest.spyOn(safeLib, 'getSafeDeploymentCall').mockResolvedValue({
      to: '0x1234567890123456789012345678901234567890',
      value: 0n,
      data: '0x1234'
    })
    const simulateAccountOpSpy = jest.spyOn(portfolioCtrl, 'simulateAccountOp')
    const reject = jest.fn()

    await controller.build({
      type: 'dappRequest',
      params: {
        request: {
          method: 'eth_sendTransaction',
          params: [
            {
              from: accountAddr,
              to: ZeroAddress,
              value: '0x0',
              data: '0x'
            }
          ],
          session: MOCK_SESSION
        },
        dappPromise: { id: 'safe-deploy-test', resolve: jest.fn(), reject, session: MOCK_SESSION }
      }
    })

    expect(findDeployDataSpy).not.toHaveBeenCalled()
    const [deploymentRequest, transactionRequest] = controller.userRequests
    expect(deploymentRequest?.kind).toBe('calls')
    expect(transactionRequest?.kind).toBe('calls')
    if (deploymentRequest?.kind !== 'calls' || transactionRequest?.kind !== 'calls') {
      throw new Error('Expected two calls requests')
    }
    expect(deploymentRequest.meta).toMatchObject({ isSafeDeploy: true })
    expect(deploymentRequest.dappPromises).toEqual([])
    expect(deploymentRequest.signAccountOp.accountOp.meta?.isSafeDeploy).toBe(true)
    expect(deploymentRequest.signAccountOp.accountOp.signingKeyAddr).toBeNull()
    expect(deploymentRequest.signAccountOp.accountOp.signingKeyType).toBeNull()
    expect(deploymentRequest.signAccountOp.safeEip712Data).toBeNull()
    expect(deploymentRequest.signAccountOp.canBroadcast).toBe(true)
    expect(deploymentRequest.signAccountOp.errors).not.toContainEqual(
      expect.objectContaining({ code: 'NO_KEYS_AVAILABLE' })
    )
    expect(
      simulateAccountOpSpy.mock.calls.some(([accountOp]) => accountOp.meta?.isSafeDeploy)
    ).toBe(false)
    expect(controller.currentUserRequest).toBe(deploymentRequest)

    await controller.rejectUserRequests('User rejected the Safe deployment.', [
      deploymentRequest.id
    ])

    expect(controller.userRequests).toEqual([])
    expect(reject).toHaveBeenCalledTimes(1)
  })

  test('builds a standalone Safe deployment request from Deploy settings', async () => {
    const { accountsCtrl, controller, uiCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    const account = accountsCtrl.accounts.find((candidate) => candidate.addr === accountAddr)!
    account.safeCreation!.setupData = '0x1234'
    const accountState = accountsCtrl.accountStates[accountAddr]![chainId.toString()]!
    accountState.isDeployed = false
    const getSafeDeploymentCallSpy = jest
      .spyOn(safeLib, 'getSafeDeploymentCall')
      .mockResolvedValue({
        to: '0x1234567890123456789012345678901234567890',
        value: 0n,
        data: '0x1234'
      })
    const sendUiMessageSpy = jest.spyOn(uiCtrl.message, 'sendUiMessage')

    await expect(
      controller.buildSafeDeploymentRequest(accountAddr, chainId, 'deploy-settings-request')
    ).resolves.toBe(true)

    expect(controller.userRequests).toHaveLength(1)
    const deploymentRequest = controller.userRequests[0]
    expect(deploymentRequest?.kind).toBe('calls')
    if (deploymentRequest?.kind !== 'calls') throw new Error('Expected a calls request')
    expect(deploymentRequest.meta).toMatchObject({
      accountAddr,
      chainId,
      isSafeDeploy: true
    })
    expect(deploymentRequest.meta.safeDeployForRequestId).toBeUndefined()
    expect(sendUiMessageSpy).toHaveBeenCalledWith({
      requestId: 'deploy-settings-request',
      ok: true,
      res: { alreadyDeployed: false }
    })

    await controller.buildSafeDeploymentRequest(accountAddr, chainId)

    expect(controller.userRequests).toHaveLength(1)
    expect(deploymentRequest.signAccountOp.accountOp.calls).toHaveLength(1)
    expect(getSafeDeploymentCallSpy).toHaveBeenCalledTimes(1)

    deploymentRequest.signAccountOp.destroy()
  })

  test('reopens the pending Safe deployment request when it is asked for again', async () => {
    const { accountsCtrl, controller } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    const account = accountsCtrl.accounts.find((candidate) => candidate.addr === accountAddr)!
    account.safeCreation!.setupData = '0x1234'
    const accountState = accountsCtrl.accountStates[accountAddr]![chainId.toString()]!
    accountState.isDeployed = false
    jest.spyOn(safeLib, 'getSafeDeploymentCall').mockResolvedValue({
      to: '0x1234567890123456789012345678901234567890',
      value: 0n,
      data: '0x1234'
    })

    await controller.buildSafeDeploymentRequest(accountAddr, chainId)
    const deploymentRequest = controller.userRequests[0]
    if (deploymentRequest?.kind !== 'calls') throw new Error('Expected a calls request')
    expect(controller.currentUserRequest).toBe(deploymentRequest)

    // Already the current request, but the user may have closed the request window since
    const openRequestWindowSpy = jest.spyOn(controller, 'openRequestWindow')
    await expect(controller.buildSafeDeploymentRequest(accountAddr, chainId)).resolves.toBe(true)

    expect(controller.userRequests).toEqual([deploymentRequest])
    expect(controller.currentUserRequest).toBe(deploymentRequest)
    expect(openRequestWindowSpy).toHaveBeenCalledTimes(1)

    deploymentRequest.signAccountOp.destroy()
  })

  test('asks to try again when preparing the Safe deployment fails unexpectedly', async () => {
    const { restore } = suppressConsole()
    const { accountsCtrl, controller, uiCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    jest
      .spyOn(accountsCtrl, 'updateAccountState')
      .mockRejectedValue(new Error('The network did not respond'))
    const getSafeDeploymentCallSpy = jest.spyOn(safeLib, 'getSafeDeploymentCall')
    const sendUiMessageSpy = jest.spyOn(uiCtrl.message, 'sendUiMessage')
    const errorListener = jest.fn()
    const unsubscribe = controller.onError(errorListener)

    await expect(
      controller.buildSafeDeploymentRequest(accountAddr, chainId, 'deploy-settings-request')
    ).resolves.toBe(false)

    expect(getSafeDeploymentCallSpy).not.toHaveBeenCalled()
    expect(controller.userRequests).toEqual([])
    expect(sendUiMessageSpy).toHaveBeenCalledWith({
      requestId: 'deploy-settings-request',
      ok: false,
      error: 'preparation-failed'
    })
    expect(errorListener).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'silent',
        message: SAFE_DEPLOYMENT_PREPARATION_FAILED_MESSAGE
      })
    )

    unsubscribe()
    restore()
  })

  test('does not add a second deployment call to a deployment an app transaction queued meanwhile', async () => {
    const { accountsCtrl, controller } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    const account = accountsCtrl.accounts.find((candidate) => candidate.addr === accountAddr)!
    account.safeCreation!.setupData = '0x1234'
    const accountState = accountsCtrl.accountStates[accountAddr]![chainId.toString()]!
    accountState.isDeployed = false
    const deploymentCall = {
      to: '0x1234567890123456789012345678901234567890',
      value: 0n,
      data: '0x1234' as Hex
    }
    let releaseDeploymentCall!: () => void
    let signalDeploymentCallStarted!: () => void
    const deploymentCallGate = new Promise<void>((resolve) => {
      releaseDeploymentCall = resolve
    })
    const deploymentCallStarted = new Promise<void>((resolve) => {
      signalDeploymentCallStarted = resolve
    })
    jest
      .spyOn(safeLib, 'getSafeDeploymentCall')
      .mockImplementationOnce(async () => {
        signalDeploymentCallStarted()
        await deploymentCallGate
        return deploymentCall
      })
      .mockResolvedValue(deploymentCall)

    const deploySettingsRequest = controller.buildSafeDeploymentRequest(accountAddr, chainId)
    await deploymentCallStarted

    // A transaction the wallet builds while Deploy settings is still preparing queues its own
    // deployment of the same Safe on the same network
    await controller.build({
      type: 'calls',
      params: {
        userRequestParams: {
          calls: [{ to: ZeroAddress, data: '0x', value: 0n }],
          meta: { accountAddr, chainId }
        }
      }
    })
    releaseDeploymentCall()
    await deploySettingsRequest

    const deploymentRequests = controller.userRequests.filter(
      (request): request is CallsUserRequest =>
        request.kind === 'calls' && !!request.meta.isSafeDeploy
    )
    expect(deploymentRequests).toHaveLength(1)
    // Deploying the same Safe twice in one transaction makes the whole transaction fail
    expect(deploymentRequests[0]!.signAccountOp.accountOp.calls).toHaveLength(1)

    controller.userRequests.forEach((request) => {
      if (request.kind === 'calls') request.signAccountOp.destroy()
    })
  })

  test('does not add a second deployment call when both wait for the same account switch', async () => {
    const { accountsCtrl, controller, selectedAccountCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    const safeAccount = accountsCtrl.accounts.find((candidate) => candidate.addr === accountAddr)!
    safeAccount.safeCreation!.setupData = '0x1234'
    await selectedAccountCtrl.select({
      account: accountsCtrl.accounts.find((candidate) => candidate.addr !== accountAddr)!
    })
    const accountState = accountsCtrl.accountStates[accountAddr]![chainId.toString()]!
    accountState.isDeployed = false
    jest.spyOn(safeLib, 'getSafeDeploymentCall').mockResolvedValue({
      to: '0x1234567890123456789012345678901234567890',
      value: 0n,
      data: '0x1234'
    })

    // A transaction for the Safe is already waiting for the switch, so once the user switches
    // it's added first and queues its own deployment of the Safe
    await controller.build({
      type: 'calls',
      params: {
        allowAccountSwitch: true,
        userRequestParams: {
          calls: [{ to: ZeroAddress, data: '0x', value: 0n }],
          meta: { accountAddr, chainId }
        }
      }
    })
    await controller.buildSafeDeploymentRequest(accountAddr, chainId)
    expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(2)

    await selectedAccountCtrl.select({ account: safeAccount })
    const switchAccountRequests = controller.userRequests.filter(
      (request) => request.kind === 'switchAccount'
    )
    for (const switchAccountRequest of switchAccountRequests) {
      await controller.resolveUserRequest(null, switchAccountRequest.id)
    }

    expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(0)
    const deploymentRequests = controller.userRequests.filter(
      (request): request is CallsUserRequest =>
        request.kind === 'calls' && !!request.meta.isSafeDeploy
    )
    expect(deploymentRequests).toHaveLength(1)
    // Deploying the same Safe twice in one transaction makes the whole transaction fail
    expect(deploymentRequests[0]!.signAccountOp.accountOp.calls).toHaveLength(1)
    expect(
      controller.userRequests.filter(
        (request) => request.kind === 'calls' && !request.meta.isSafeDeploy
      )
    ).toHaveLength(1)

    controller.userRequests.forEach((request) => {
      if (request.kind === 'calls') request.signAccountOp.destroy()
    })
  })

  test('coalesces concurrent Safe deployment requests for the same account and network', async () => {
    const { accountsCtrl, controller, uiCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    const account = accountsCtrl.accounts.find((candidate) => candidate.addr === accountAddr)!
    account.safeCreation!.setupData = '0x1234'
    const accountState = accountsCtrl.accountStates[accountAddr]![chainId.toString()]!
    accountState.isDeployed = false
    let releaseStateFetch!: () => void
    let signalStateFetchStarted!: () => void
    const stateFetchGate = new Promise<void>((resolve) => {
      releaseStateFetch = resolve
    })
    const stateFetchStarted = new Promise<void>((resolve) => {
      signalStateFetchStarted = resolve
    })
    const updateAccountStateSpy = jest
      .spyOn(accountsCtrl, 'updateAccountState')
      .mockImplementation(async () => {
        signalStateFetchStarted()
        await stateFetchGate
      })
    const getSafeDeploymentCallSpy = jest
      .spyOn(safeLib, 'getSafeDeploymentCall')
      .mockResolvedValue({
        to: '0x1234567890123456789012345678901234567890',
        value: 0n,
        data: '0x1234'
      })
    const sendUiMessageSpy = jest.spyOn(uiCtrl.message, 'sendUiMessage')

    const firstRequest = controller.buildSafeDeploymentRequest(
      accountAddr,
      chainId,
      'first-deploy-settings-request'
    )
    const secondRequest = controller.buildSafeDeploymentRequest(
      accountAddr,
      chainId,
      'second-deploy-settings-request'
    )

    await stateFetchStarted
    expect(updateAccountStateSpy).toHaveBeenCalledTimes(1)
    releaseStateFetch()

    await expect(Promise.all([firstRequest, secondRequest])).resolves.toEqual([true, true])

    expect(getSafeDeploymentCallSpy).toHaveBeenCalledTimes(1)
    expect(controller.userRequests).toHaveLength(1)
    expect(sendUiMessageSpy).toHaveBeenCalledWith({
      requestId: 'first-deploy-settings-request',
      ok: true,
      res: { alreadyDeployed: false }
    })
    expect(sendUiMessageSpy).toHaveBeenCalledWith({
      requestId: 'second-deploy-settings-request',
      ok: true,
      res: { alreadyDeployed: false }
    })

    const deploymentRequest = controller.userRequests[0]
    if (deploymentRequest?.kind !== 'calls') throw new Error('Expected a calls request')
    deploymentRequest.signAccountOp.destroy()
  })

  test('allows retrying a Safe deployment request after preparation fails', async () => {
    const { accountsCtrl, controller } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    const account = accountsCtrl.accounts.find((candidate) => candidate.addr === accountAddr)!
    account.safeCreation!.setupData = '0x1234'
    const accountState = accountsCtrl.accountStates[accountAddr]![chainId.toString()]!
    accountState.isDeployed = false
    const getSafeDeploymentCallSpy = jest
      .spyOn(safeLib, 'getSafeDeploymentCall')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        to: '0x1234567890123456789012345678901234567890',
        value: 0n,
        data: '0x1234'
      })

    await expect(controller.buildSafeDeploymentRequest(accountAddr, chainId)).resolves.toBe(false)
    await expect(controller.buildSafeDeploymentRequest(accountAddr, chainId)).resolves.toBe(true)

    expect(getSafeDeploymentCallSpy).toHaveBeenCalledTimes(2)
    expect(controller.userRequests).toHaveLength(1)

    const deploymentRequest = controller.userRequests[0]
    if (deploymentRequest?.kind !== 'calls') throw new Error('Expected a calls request')
    deploymentRequest.signAccountOp.destroy()
  })

  test('does not build a Safe deployment request for a non-Safe account', async () => {
    const { restore } = suppressConsole()
    const { controller, uiCtrl } = await prepareTest()
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const getSafeDeploymentCallSpy = jest.spyOn(safeLib, 'getSafeDeploymentCall')
    const sendUiMessageSpy = jest.spyOn(uiCtrl.message, 'sendUiMessage')

    await expect(
      controller.buildSafeDeploymentRequest(accountAddr, 1n, 'deploy-settings-request')
    ).resolves.toBe(false)

    expect(getSafeDeploymentCallSpy).not.toHaveBeenCalled()
    expect(controller.userRequests).toEqual([])
    expect(sendUiMessageSpy).toHaveBeenCalledWith({
      requestId: 'deploy-settings-request',
      ok: false,
      error: 'unavailable'
    })
    restore()
  })

  test('reports when a Safe deployment request cannot be prepared', async () => {
    const { accountsCtrl, controller, uiCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    const account = accountsCtrl.accounts.find((candidate) => candidate.addr === accountAddr)!
    account.safeCreation!.setupData = '0x1234'
    const accountState = accountsCtrl.accountStates[accountAddr]![chainId.toString()]!
    accountState.isDeployed = false
    jest.spyOn(safeLib, 'getSafeDeploymentCall').mockResolvedValue(null)
    const sendUiMessageSpy = jest.spyOn(uiCtrl.message, 'sendUiMessage')

    await expect(
      controller.buildSafeDeploymentRequest(accountAddr, chainId, 'deploy-settings-request')
    ).resolves.toBe(false)

    expect(controller.userRequests).toEqual([])
    expect(sendUiMessageSpy).toHaveBeenCalledWith({
      requestId: 'deploy-settings-request',
      ok: false,
      error: 'unavailable'
    })
  })

  test('does not build a deployment request when the Safe is already deployed', async () => {
    const { controller, uiCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    const getSafeDeploymentCallSpy = jest.spyOn(safeLib, 'getSafeDeploymentCall')
    const sendUiMessageSpy = jest.spyOn(uiCtrl.message, 'sendUiMessage')

    await expect(
      controller.buildSafeDeploymentRequest(accountAddr, chainId, 'deploy-settings-request')
    ).resolves.toBe(true)

    expect(getSafeDeploymentCallSpy).not.toHaveBeenCalled()
    expect(controller.userRequests).toEqual([])
    expect(sendUiMessageSpy).toHaveBeenCalledWith({
      requestId: 'deploy-settings-request',
      ok: true,
      res: { alreadyDeployed: true }
    })
  })

  test('asks to switch to a Safe that is not selected before building its deployment from Deploy settings', async () => {
    const { accountsCtrl, controller, selectedAccountCtrl, uiCtrl } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const chainId = 1n
    const safeAccount = accountsCtrl.accounts.find((candidate) => candidate.addr === accountAddr)!
    safeAccount.safeCreation!.setupData = '0x1234'
    await selectedAccountCtrl.select({
      account: accountsCtrl.accounts.find((candidate) => candidate.addr !== accountAddr)!
    })
    const accountState = accountsCtrl.accountStates[accountAddr]![chainId.toString()]!
    accountState.isDeployed = false
    const getSafeDeploymentCallSpy = jest
      .spyOn(safeLib, 'getSafeDeploymentCall')
      .mockResolvedValue({
        to: '0x1234567890123456789012345678901234567890',
        value: 0n,
        data: '0x1234'
      })
    const sendUiMessageSpy = jest.spyOn(uiCtrl.message, 'sendUiMessage')

    await expect(
      controller.buildSafeDeploymentRequest(accountAddr, chainId, 'deploy-settings-request')
    ).resolves.toBe(true)

    expect(controller.userRequests).toHaveLength(1)
    const switchAccountRequest = controller.userRequests[0]
    expect(switchAccountRequest?.kind).toBe('switchAccount')
    expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(1)
    const waitingDeployment = controller.userRequestsWaitingAccountSwitch[0]
    expect(waitingDeployment?.kind).toBe('calls')
    expect(waitingDeployment?.meta).toMatchObject({ accountAddr, chainId, isSafeDeploy: true })
    // Kept unbuilt while waiting, so nothing is estimated for an account the user isn't on
    expect(waitingDeployment).not.toHaveProperty('signAccountOp')
    expect(sendUiMessageSpy).toHaveBeenCalledWith({
      requestId: 'deploy-settings-request',
      ok: true,
      res: { alreadyDeployed: false }
    })

    // Asking again reuses the waiting deployment instead of queueing a second switch, and
    // brings the switch request back in case the user closed the request window
    const openRequestWindowSpy = jest.spyOn(controller, 'openRequestWindow')
    await expect(controller.buildSafeDeploymentRequest(accountAddr, chainId)).resolves.toBe(true)

    expect(controller.userRequests).toHaveLength(1)
    expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(1)
    expect(getSafeDeploymentCallSpy).toHaveBeenCalledTimes(1)
    expect(controller.currentUserRequest).toBe(switchAccountRequest)
    expect(openRequestWindowSpy).toHaveBeenCalledTimes(1)

    await selectedAccountCtrl.select({ account: safeAccount })
    await controller.resolveUserRequest(null, switchAccountRequest!.id)

    expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(0)
    expect(controller.userRequests).toHaveLength(1)
    const deploymentRequest = controller.userRequests[0]
    if (deploymentRequest?.kind !== 'calls') throw new Error('Expected a calls request')
    expect(deploymentRequest.meta).toMatchObject({ accountAddr, chainId, isSafeDeploy: true })
    expect(deploymentRequest.signAccountOp.accountOp.calls).toHaveLength(1)

    deploymentRequest.signAccountOp.destroy()
  })

  test('queues a Safe deployment before a transaction the wallet builds on an undeployed network', async () => {
    const { accountsCtrl, controller } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const account = accountsCtrl.accounts.find(({ addr }) => addr === accountAddr)!
    // Complete creation data, so the Safe can be deployed without recovering anything first
    account.safeCreation = { ...account.safeCreation!, setupData: '0x1234' }
    const accountState = accountsCtrl.accountStates[accountAddr]![1]!
    accountState.isDeployed = false
    const getSafeDeploymentCallSpy = jest
      .spyOn(safeLib, 'getSafeDeploymentCall')
      .mockResolvedValue({
        to: '0x1234567890123456789012345678901234567890',
        value: 0n,
        data: '0x1234'
      })

    await controller.build({
      type: 'calls',
      params: {
        userRequestParams: {
          calls: [{ to: ZeroAddress, data: '0x', value: 0n }],
          meta: { accountAddr, chainId: 1n }
        }
      }
    })

    expect(getSafeDeploymentCallSpy).toHaveBeenCalledTimes(1)
    const [deploymentRequest, transactionRequest] = controller.userRequests
    if (deploymentRequest?.kind !== 'calls' || transactionRequest?.kind !== 'calls') {
      throw new Error('Expected two calls requests')
    }
    expect(controller.userRequests).toHaveLength(2)
    expect(deploymentRequest.meta.isSafeDeploy).toBe(true)
    expect(transactionRequest.meta.isSafeDeploy).toBeUndefined()
    expect(controller.currentUserRequest).toBe(deploymentRequest)

    // a second transaction joins the waiting batch and reuses the pending deployment
    await controller.build({
      type: 'calls',
      params: {
        userRequestParams: {
          calls: [{ to: ZeroAddress, data: '0x', value: 0n }],
          meta: { accountAddr, chainId: 1n }
        }
      }
    })

    expect(getSafeDeploymentCallSpy).toHaveBeenCalledTimes(1)
    expect(
      controller.userRequests.filter((r) => r.kind === 'calls' && r.meta.isSafeDeploy)
    ).toHaveLength(1)
    expect(controller.currentUserRequest).toBe(deploymentRequest)

    await controller.rejectUserRequests('User rejected the Safe deployment.', [
      deploymentRequest.id
    ])

    expect(controller.userRequests).toEqual([])
  })

  test('rejects only the safs of the specified Safe on the specified chain', async () => {
    const { controller, getCallsRequest, portfolioCtrl } = await prepareTest(false, true)
    const safeAccountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const unsignedSafeRequest = await getCallsRequest({ addr: safeAccountAddr, chainId: 1n })
    unsignedSafeRequest.id = 'unsigned-safe-request'
    const signedSafeRequest = await getCallsRequest({ addr: safeAccountAddr, chainId: 1n })
    signedSafeRequest.id = 'signed-safe-request'
    updateAccountOp(signedSafeRequest, { signed: [SAFE_OWNER] })
    const otherChainSafeRequest = await getCallsRequest({ addr: safeAccountAddr, chainId: 10n })
    otherChainSafeRequest.id = 'other-chain-safe-request'
    const nonSafeRequest = await getCallsRequest({ addr: accounts[0]!.addr, chainId: 1n })
    nonSafeRequest.id = 'non-safe-request'
    const reject = jest.fn()
    unsignedSafeRequest.dappPromises[0]!.reject = reject
    const unsignedSafeDestroySpy = jest.spyOn(unsignedSafeRequest.signAccountOp, 'destroy')
    const signedSafeDestroySpy = jest.spyOn(signedSafeRequest.signAccountOp, 'destroy')
    const otherChainSafeDestroySpy = jest.spyOn(otherChainSafeRequest.signAccountOp, 'destroy')
    const nonSafeDestroySpy = jest.spyOn(nonSafeRequest.signAccountOp, 'destroy')
    jest.spyOn(portfolioCtrl, 'overrideSimulationResults').mockResolvedValue(undefined)
    controller.userRequests = [
      unsignedSafeRequest,
      signedSafeRequest,
      otherChainSafeRequest,
      nonSafeRequest
    ]

    await controller.rejectSameChainNotSignedSafeRequest(
      safeAccountAddr,
      1n,
      'Safe deployment failed'
    )

    expect(controller.userRequests).toEqual([
      signedSafeRequest,
      otherChainSafeRequest,
      nonSafeRequest
    ])
    expect(reject).toHaveBeenCalledTimes(1)
    expect(unsignedSafeDestroySpy).toHaveBeenCalledTimes(1)
    expect(signedSafeDestroySpy).not.toHaveBeenCalled()
    expect(otherChainSafeDestroySpy).not.toHaveBeenCalled()
    expect(nonSafeDestroySpy).not.toHaveBeenCalled()

    signedSafeRequest.signAccountOp.destroy()
    otherChainSafeRequest.signAccountOp.destroy()
    nonSafeRequest.signAccountOp.destroy()
  })

  describe('handleSafeDeployStatusUpdate', () => {
    const safeAccountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const makeSafeDeployOp = (status: AccountOpStatus, isSafeDeploy = true) =>
      ({
        id: 'safe-deploy-op',
        accountAddr: safeAccountAddr,
        chainId: 1n,
        status,
        calls: [],
        meta: { isSafeDeploy }
      }) as unknown as SubmittedAccountOp

    const setup = async (isDeployedOnChain: boolean) => {
      const testSetup = await prepareTest(false, true)
      const { controller, accountsCtrl } = testSetup
      accountsCtrl.accountStates[safeAccountAddr]!['1']!.isDeployed = false
      const rejectSpy = jest
        .spyOn(controller, 'rejectSameChainNotSignedSafeRequest')
        .mockResolvedValue(undefined)
      const updateAccountStateSpy = jest
        .spyOn(accountsCtrl, 'updateAccountState')
        .mockImplementation(async () => {
          accountsCtrl.accountStates[safeAccountAddr]!['1']!.isDeployed = isDeployedOnChain
        })

      return { ...testSetup, rejectSpy, updateAccountStateSpy }
    }

    test('rejects the unsigned safs of the Safe on that chain when the deployment fails', async () => {
      const { controller, getCallsRequest, portfolioCtrl, rejectSpy } = await setup(false)
      rejectSpy.mockRestore()
      jest.spyOn(portfolioCtrl, 'overrideSimulationResults').mockResolvedValue(undefined)
      const unsignedSafeRequest = await getCallsRequest({ addr: safeAccountAddr, chainId: 1n })
      unsignedSafeRequest.id = 'unsigned-safe-request'
      const reject = jest.fn()
      unsignedSafeRequest.dappPromises[0]!.reject = reject
      const otherChainSafeRequest = await getCallsRequest({ addr: safeAccountAddr, chainId: 10n })
      otherChainSafeRequest.id = 'other-chain-safe-request'
      controller.userRequests = [unsignedSafeRequest, otherChainSafeRequest]

      await controller.handleSafeDeployStatusUpdate(makeSafeDeployOp(AccountOpStatus.Failure))

      expect(controller.userRequests).toEqual([otherChainSafeRequest])
      expect(reject).toHaveBeenCalledTimes(1)

      otherChainSafeRequest.signAccountOp.destroy()
    })

    test.each([AccountOpStatus.Failure, AccountOpStatus.Rejected])(
      'rejects the safs without an on-chain check when the deployment is %s',
      async (status) => {
        const { controller, rejectSpy, updateAccountStateSpy } = await setup(true)

        await controller.handleSafeDeployStatusUpdate(makeSafeDeployOp(status))

        expect(updateAccountStateSpy).not.toHaveBeenCalled()
        expect(rejectSpy).toHaveBeenCalledWith(
          safeAccountAddr,
          1n,
          "Activating your Safe account failed, so this request can't be completed."
        )
      }
    )

    test.each([AccountOpStatus.UnknownButPastNonce, AccountOpStatus.BroadcastButStuck])(
      'keeps the safs when the deployment is %s but the Safe is deployed (e.g. sped up)',
      async (status) => {
        const { controller, rejectSpy, updateAccountStateSpy } = await setup(true)

        await controller.handleSafeDeployStatusUpdate(makeSafeDeployOp(status))

        expect(updateAccountStateSpy).toHaveBeenCalledWith(safeAccountAddr, 'latest', [1n], {
          force: true
        })
        expect(rejectSpy).not.toHaveBeenCalled()
      }
    )

    test('rejects the safs when the deployment was replaced and the Safe is not deployed', async () => {
      const { controller, rejectSpy } = await setup(false)

      await controller.handleSafeDeployStatusUpdate(
        makeSafeDeployOp(AccountOpStatus.UnknownButPastNonce)
      )

      expect(rejectSpy).toHaveBeenCalledWith(
        safeAccountAddr,
        1n,
        "Activating your Safe account failed, so this request can't be completed."
      )
    })

    test('rejects the safs with a "taking too long" message when the deployment is stuck', async () => {
      const { controller, rejectSpy } = await setup(false)

      await controller.handleSafeDeployStatusUpdate(
        makeSafeDeployOp(AccountOpStatus.BroadcastButStuck)
      )

      expect(rejectSpy).toHaveBeenCalledWith(
        safeAccountAddr,
        1n,
        'Activating your Safe account is taking too long, so this transaction was cancelled. Please try again.'
      )
    })

    test('rejects the safs when the on-chain check fails', async () => {
      const { restore } = suppressConsole()
      const { controller, rejectSpy, updateAccountStateSpy } = await setup(true)
      updateAccountStateSpy.mockRejectedValue(new Error('RPC down'))

      await controller.handleSafeDeployStatusUpdate(
        makeSafeDeployOp(AccountOpStatus.BroadcastButStuck)
      )

      expect(rejectSpy).toHaveBeenCalledTimes(1)
      restore()
    })

    test('does nothing on success or for non-deploy ops', async () => {
      const { controller, rejectSpy, updateAccountStateSpy } = await setup(false)

      await controller.handleSafeDeployStatusUpdate(makeSafeDeployOp(AccountOpStatus.Success))
      await controller.handleSafeDeployStatusUpdate(
        makeSafeDeployOp(AccountOpStatus.Failure, false)
      )

      expect(updateAccountStateSpy).not.toHaveBeenCalled()
      expect(rejectSpy).not.toHaveBeenCalled()
    })
  })

  test('rejecting the Safe deployment rejects every saf of that Safe on that chain', async () => {
    const { controller, getCallsRequest, portfolioCtrl } = await prepareTest(false, true)
    const safeAccountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const deploymentRequest = await getCallsRequest({ addr: safeAccountAddr, chainId: 1n })
    deploymentRequest.id = 'safe-deploy-request'
    deploymentRequest.meta.isSafeDeploy = true
    const firstSaf = await getCallsRequest({ addr: safeAccountAddr, chainId: 1n })
    firstSaf.id = 'first-saf'
    const secondSaf = await getCallsRequest({ addr: safeAccountAddr, chainId: 1n })
    secondSaf.id = 'second-saf'
    const signedSafeRequest = await getCallsRequest({ addr: safeAccountAddr, chainId: 1n })
    signedSafeRequest.id = 'signed-safe-request'
    updateAccountOp(signedSafeRequest, { signed: [SAFE_OWNER] })
    const otherChainSaf = await getCallsRequest({ addr: safeAccountAddr, chainId: 10n })
    otherChainSaf.id = 'other-chain-saf'
    const firstSafReject = jest.fn()
    const secondSafReject = jest.fn()
    firstSaf.dappPromises[0]!.reject = firstSafReject
    secondSaf.dappPromises[0]!.reject = secondSafReject
    jest.spyOn(portfolioCtrl, 'overrideSimulationResults').mockResolvedValue(undefined)
    controller.userRequests = [
      deploymentRequest,
      firstSaf,
      secondSaf,
      signedSafeRequest,
      otherChainSaf
    ]

    await controller.rejectUserRequests('User rejected the Safe deployment.', [
      deploymentRequest.id
    ])

    expect(controller.userRequests).toEqual([signedSafeRequest, otherChainSaf])
    expect(firstSafReject).toHaveBeenCalledTimes(1)
    expect(secondSafReject).toHaveBeenCalledTimes(1)

    signedSafeRequest.signAccountOp.destroy()
    otherChainSaf.signAccountOp.destroy()
  })

  test('rejecting a saf keeps the pending Safe deployment', async () => {
    const { controller, getCallsRequest, portfolioCtrl } = await prepareTest(false, true)
    const safeAccountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const deploymentRequest = await getCallsRequest({ addr: safeAccountAddr, chainId: 1n })
    deploymentRequest.id = 'safe-deploy-request'
    deploymentRequest.meta.isSafeDeploy = true
    const saf = await getCallsRequest({ addr: safeAccountAddr, chainId: 1n })
    saf.id = 'saf'
    jest.spyOn(portfolioCtrl, 'overrideSimulationResults').mockResolvedValue(undefined)
    controller.userRequests = [deploymentRequest, saf]

    await controller.rejectUserRequests('User rejected the request.', [saf.id])

    expect(controller.userRequests).toEqual([deploymentRequest])

    deploymentRequest.signAccountOp.destroy()
  })

  test.each([true, false])(
    'does not build a Safe deployment for a 7702 EOA when setDelegation is %s',
    async (setDelegation) => {
      const { accountsCtrl, controller } = await prepareTest(false)
      const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
      const account = accountsCtrl.accounts.find(({ addr }) => addr === accountAddr)!
      account.creation = null
      account.safeCreation = undefined

      Object.values(accountsCtrl.accountStates[accountAddr]!).forEach((state) => {
        state.isDeployed = false
      })
      accountsCtrl.accountStates[accountAddr]![10]!.isDeployed = true
      const accountState = accountsCtrl.accountStates[accountAddr]![1]!
      accountState.isSmarterEoa = true
      accountState.delegatedContract = '0x1234567890123456789012345678901234567890'
      jest.spyOn(accountsCtrl, 'updateAccountState').mockResolvedValue(undefined)
      const findDeployDataSpy = jest.spyOn(safeLib, 'findDeployData')
      const getSafeDeploymentCallSpy = jest.spyOn(safeLib, 'getSafeDeploymentCall')

      await controller.build({
        type: 'calls',
        params: {
          userRequestParams: {
            calls: [{ to: ZeroAddress, data: '0x', value: 0n }],
            meta: { accountAddr, chainId: 1n, setDelegation }
          }
        }
      })

      expect(findDeployDataSpy).not.toHaveBeenCalled()
      expect(getSafeDeploymentCallSpy).not.toHaveBeenCalled()
      expect(controller.userRequests).toHaveLength(1)
      expect(controller.userRequests[0]?.meta.isSafeDeploy).toBeUndefined()

      if (controller.userRequests[0]?.kind === 'calls') {
        controller.userRequests[0].signAccountOp.destroy()
      }
    }
  )

  test('refreshes the confirmed Safe state before opening the request paired with its deployment', async () => {
    const { accountsCtrl, accountAddr, benzinRequest, chainId, controller, transactionRequest } =
      await prepareSafeDeploymentHandoff()
    const updateAccountStateSpy = jest
      .spyOn(accountsCtrl, 'updateAccountState')
      .mockImplementation(async () => {
        accountsCtrl.accountStates[accountAddr]![chainId.toString()]!.isDeployed = true
      })
    const resumeSpy = jest.spyOn(transactionRequest.signAccountOp, 'resume')

    await controller.resolveUserRequest({}, benzinRequest.id)

    expect(updateAccountStateSpy).toHaveBeenCalledWith(accountAddr, 'latest', [chainId], {
      force: true
    })
    expect(controller.userRequests).toEqual([transactionRequest])
    expect(controller.currentUserRequest).toBe(transactionRequest)
    expect(resumeSpy).toHaveBeenCalledTimes(1)

    transactionRequest.signAccountOp.destroy()
  })

  test('keeps Benzin open while the Safe deployment is not confirmed', async () => {
    const { restore } = suppressConsole()
    const { benzinRequest, controller, transactionRequest } = await prepareSafeDeploymentHandoff()
    const onError = jest.fn()
    controller.onError(onError)
    const resumeSpy = jest.spyOn(transactionRequest.signAccountOp, 'resume')

    await controller.resolveUserRequest({}, benzinRequest.id)

    expect(controller.userRequests).toEqual([benzinRequest, transactionRequest])
    expect(controller.currentUserRequest).toBe(benzinRequest)
    expect(resumeSpy).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'expected',
        message:
          'Your Safe account is still being activated on this network. Wait a moment, then try again.'
      })
    )

    transactionRequest.signAccountOp.destroy()
    restore()
  })

  test('keeps Benzin open when refreshing the Safe state after its deployment fails', async () => {
    const { restore } = suppressConsole()
    const { accountsCtrl, benzinRequest, controller, transactionRequest } =
      await prepareSafeDeploymentHandoff()
    jest
      .spyOn(accountsCtrl, 'updateAccountState')
      .mockRejectedValue(new Error('account state fetch failed'))
    const onError = jest.fn()
    controller.onError(onError)
    const resumeSpy = jest.spyOn(transactionRequest.signAccountOp, 'resume')

    await controller.resolveUserRequest({}, benzinRequest.id)

    expect(controller.userRequests).toEqual([benzinRequest, transactionRequest])
    expect(controller.currentUserRequest).toBe(benzinRequest)
    expect(resumeSpy).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'major',
        message:
          "We couldn't check if your Safe account is active on this network. Wait a moment, then try again."
      })
    )

    transactionRequest.signAccountOp.destroy()
    restore()
  })

  test('recovers and stores incomplete Safe deployment data before building the deployment', async () => {
    const { accountsCtrl, controller, storageCtrl } = await prepareTest(true, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const account = accountsCtrl.accounts.find(({ addr }) => addr === accountAddr)!
    account.safeCreation = {
      factoryAddr: '0x',
      singleton: '0x',
      saltNonce: '0x',
      setupData: '0x'
    }

    Object.values(accountsCtrl.accountStates[accountAddr]!).forEach((state) => {
      state.isDeployed = false
    })
    accountsCtrl.accountStates[accountAddr]![10]!.isDeployed = true

    const recoveredSafeCreation = {
      factoryAddr: '0x1234567890123456789012345678901234567890' as Hex,
      singleton: '0x2345678901234567890123456789012345678901' as Hex,
      saltNonce: `0x${'0'.repeat(63)}1` as Hex,
      setupData: '0x1234' as Hex
    }
    const findDeployDataSpy = jest
      .spyOn(safeLib, 'findDeployData')
      .mockResolvedValue(recoveredSafeCreation)
    jest.spyOn(safeLib, 'getSafeDeploymentCall').mockResolvedValue({
      to: recoveredSafeCreation.factoryAddr,
      value: 0n,
      data: '0x1234'
    })

    await controller.build({
      type: 'dappRequest',
      params: {
        request: {
          method: 'eth_sendTransaction',
          params: [{ from: accountAddr, to: ZeroAddress, value: '0x0', data: '0x' }],
          session: MOCK_SESSION
        },
        dappPromise: {
          id: 'recover-safe-deploy-test',
          resolve: jest.fn(),
          reject: jest.fn(),
          session: MOCK_SESSION
        }
      }
    })

    expect(findDeployDataSpy).toHaveBeenCalledWith(accountAddr, 10n, expect.anything())
    expect(accountsCtrl.accounts.find(({ addr }) => addr === accountAddr)?.safeCreation).toEqual(
      recoveredSafeCreation
    )
    const storedAccounts = await storageCtrl.get('accounts', [])
    expect(storedAccounts.find(({ addr }) => addr === accountAddr)?.safeCreation).toEqual(
      recoveredSafeCreation
    )
    expect(controller.userRequests).toHaveLength(2)

    await controller.rejectUserRequests(
      'Test cleanup',
      controller.userRequests.map(({ id }) => id)
    )
  })

  test('does not ask the Safe API for missing deployment data while opted out of it', async () => {
    const { accountsCtrl, controller, mainCtrl } = await prepareTest(true, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const account = accountsCtrl.accounts.find(({ addr }) => addr === accountAddr)!
    account.safeCreation = {
      factoryAddr: '0x',
      singleton: '0x',
      saltNonce: '0x',
      setupData: '0x'
    }

    Object.values(accountsCtrl.accountStates[accountAddr]!).forEach((state) => {
      state.isDeployed = false
    })
    accountsCtrl.accountStates[accountAddr]![10]!.isDeployed = true
    await mainCtrl.featureFlags.setFeatureFlag('safeApi', false)
    const findDeployDataSpy = jest.spyOn(safeLib, 'findDeployData')
    const getSafeDeploymentCallSpy = jest.spyOn(safeLib, 'getSafeDeploymentCall')
    const reject = jest.fn()

    await controller.build({
      type: 'dappRequest',
      params: {
        request: {
          method: 'eth_sendTransaction',
          params: [{ from: accountAddr, to: ZeroAddress, value: '0x0', data: '0x' }],
          session: MOCK_SESSION
        },
        dappPromise: {
          id: 'safe-api-opted-out-deploy-test',
          resolve: jest.fn(),
          reject,
          session: MOCK_SESSION
        }
      }
    })

    expect(findDeployDataSpy).not.toHaveBeenCalled()
    expect(getSafeDeploymentCallSpy).not.toHaveBeenCalled()
    expect(controller.userRequests).toEqual([])
    expect(reject).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          "We can't activate this Safe account on this network. To use it here, activate it in the Safe app first."
      })
    )
  })

  test('waits for the opt-out to load before asking the Safe API for missing deployment data', async () => {
    const { accountsCtrl, controller, mainCtrl } = await prepareTest(true, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const account = accountsCtrl.accounts.find(({ addr }) => addr === accountAddr)!
    account.safeCreation = {
      factoryAddr: '0x',
      singleton: '0x',
      saltNonce: '0x',
      setupData: '0x'
    }

    Object.values(accountsCtrl.accountStates[accountAddr]!).forEach((state) => {
      state.isDeployed = false
    })
    accountsCtrl.accountStates[accountAddr]![10]!.isDeployed = true
    // e.g. a dapp request right after the background restarted: until the flags are loaded
    // from storage they are the defaults, where the Safe API is on
    let hasLoadedFlags = false
    const isFeatureEnabled = mainCtrl.featureFlags.isFeatureEnabled.bind(mainCtrl.featureFlags)
    jest.spyOn(mainCtrl.featureFlags, 'isFeatureEnabled').mockImplementation((flag) =>
      // on until loaded, then the user's stored opt-out
      flag === 'safeApi' ? !hasLoadedFlags : isFeatureEnabled(flag)
    )
    let finishLoadingFlags = () => {}
    mainCtrl.featureFlags.initialLoadPromise = new Promise<void>((resolve) => {
      finishLoadingFlags = () => {
        hasLoadedFlags = true
        mainCtrl.featureFlags.initialLoadPromise = undefined
        resolve()
      }
    })
    const findDeployDataSpy = jest
      .spyOn(safeLib, 'findDeployData')
      .mockResolvedValue(new Error('Not Found'))
    const reject = jest.fn()

    const buildPromise = controller.build({
      type: 'dappRequest',
      params: {
        request: {
          method: 'eth_sendTransaction',
          params: [{ from: accountAddr, to: ZeroAddress, value: '0x0', data: '0x' }],
          session: MOCK_SESSION
        },
        dappPromise: {
          id: 'safe-api-flags-loading-deploy-test',
          resolve: jest.fn(),
          reject,
          session: MOCK_SESSION
        }
      }
    })
    // Gives the request time to reach the Safe API, which it must not do before the flags load
    await wait(100)
    expect(findDeployDataSpy).not.toHaveBeenCalled()
    finishLoadingFlags()
    await buildPromise

    expect(findDeployDataSpy).not.toHaveBeenCalled()
    expect(controller.userRequests).toEqual([])
    expect(reject).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          "We can't activate this Safe account on this network. To use it here, activate it in the Safe app first."
      })
    )
  })

  test('rejects the app transaction when recovered Safe deployment data cannot be stored', async () => {
    const { accountsCtrl, controller } = await prepareTest(true, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const account = accountsCtrl.accounts.find(({ addr }) => addr === accountAddr)!
    account.safeCreation = {
      factoryAddr: '0x',
      singleton: '0x',
      saltNonce: '0x',
      setupData: '0x'
    }

    Object.values(accountsCtrl.accountStates[accountAddr]!).forEach((state) => {
      state.isDeployed = false
    })
    accountsCtrl.accountStates[accountAddr]![10]!.isDeployed = true
    jest.spyOn(safeLib, 'findDeployData').mockResolvedValue({
      factoryAddr: '0x1234567890123456789012345678901234567890' as Hex,
      singleton: '0x2345678901234567890123456789012345678901' as Hex,
      saltNonce: `0x${'0'.repeat(63)}1` as Hex,
      setupData: '0x1234' as Hex
    })
    jest
      .spyOn(accountsCtrl, 'updateSafeCreation')
      .mockRejectedValue(new Error('storage unavailable'))
    const getSafeDeploymentCallSpy = jest.spyOn(safeLib, 'getSafeDeploymentCall')
    const reject = jest.fn()

    await controller.build({
      type: 'dappRequest',
      params: {
        request: {
          method: 'eth_sendTransaction',
          params: [{ from: accountAddr, to: ZeroAddress, value: '0x0', data: '0x' }],
          session: MOCK_SESSION
        },
        dappPromise: {
          id: 'failed-safe-deploy-storage-test',
          resolve: jest.fn(),
          reject,
          session: MOCK_SESSION
        }
      }
    })

    expect(controller.userRequests).toEqual([])
    expect(getSafeDeploymentCallSpy).not.toHaveBeenCalled()
    expect(reject).toHaveBeenCalledTimes(1)
    expect(reject).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          "We can't activate this Safe account on this network. To use it here, activate it in the Safe app first."
      })
    )
  })

  test('rejects a Safe deployment when incomplete creation data cannot be recovered', async () => {
    const { restore } = suppressConsole()
    const { accountsCtrl, controller } = await prepareTest(true, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const account = accountsCtrl.accounts.find(({ addr }) => addr === accountAddr)!
    account.safeCreation = {
      factoryAddr: '0x',
      singleton: '0x',
      saltNonce: '0x',
      setupData: '0x'
    }

    Object.values(accountsCtrl.accountStates[accountAddr]!).forEach((state) => {
      state.isDeployed = false
    })
    accountsCtrl.accountStates[accountAddr]![10]!.isDeployed = true
    const incompleteSafeCreation = {
      factoryAddr: '0x' as Hex,
      singleton: '0x' as Hex,
      setupData: '0x' as Hex,
      saltNonce: '0x' as Hex
    }
    const findDeployDataSpy = jest
      .spyOn(safeLib, 'findDeployData')
      .mockResolvedValue(incompleteSafeCreation)
    // incomplete creation data cannot derive the Safe address
    const getSafeDeploymentCallSpy = jest
      .spyOn(safeLib, 'getSafeDeploymentCall')
      .mockResolvedValue(null)
    const updateSafeCreationSpy = jest.spyOn(accountsCtrl, 'updateSafeCreation')
    const reject = jest.fn()

    await controller.build({
      type: 'dappRequest',
      params: {
        request: {
          method: 'eth_sendTransaction',
          params: [{ from: accountAddr, to: ZeroAddress, value: '0x0', data: '0x' }],
          session: MOCK_SESSION
        },
        dappPromise: {
          id: 'failed-safe-deploy-recovery-test',
          resolve: jest.fn(),
          reject,
          session: MOCK_SESSION
        }
      }
    })

    expect(controller.userRequests).toEqual([])
    // Recovery is tried from the network the Safe is deployed on, but its data is still incomplete.
    // The latest info found is stored anyway, and the deployment call cannot be built from it
    expect(findDeployDataSpy).toHaveBeenCalledTimes(1)
    expect(findDeployDataSpy).toHaveBeenCalledWith(accountAddr, 10n, expect.anything())
    expect(updateSafeCreationSpy).toHaveBeenCalledWith(accountAddr, incompleteSafeCreation)
    expect(getSafeDeploymentCallSpy).toHaveBeenCalledTimes(1)
    expect(reject).toHaveBeenCalledTimes(1)
    expect(reject).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          "We can't activate this Safe account on this network. To use it here, activate it in the Safe app first."
      })
    )
    restore()
  })

  test('rejects the app transaction without creating requests when the Safe cannot be deployed', async () => {
    const { accountsCtrl, controller } = await prepareTest(true, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const accountState = accountsCtrl.accountStates[accountAddr]![1]!
    accountState.isDeployed = false
    jest.spyOn(safeLib, 'getSafeDeploymentCall').mockResolvedValue(null)
    const reject = jest.fn()

    await controller.build({
      type: 'dappRequest',
      params: {
        request: {
          method: 'eth_sendTransaction',
          params: [
            {
              from: accountAddr,
              to: ZeroAddress,
              value: '0x0',
              data: '0x'
            }
          ],
          session: MOCK_SESSION
        },
        dappPromise: {
          id: 'safe-deploy-failure-test',
          resolve: jest.fn(),
          reject,
          session: MOCK_SESSION
        }
      }
    })

    expect(controller.userRequests).toEqual([])
    expect(reject).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          "We can't activate this Safe account on this network. To use it here, activate it in the Safe app first."
      })
    )
  })
  describe('Safe deployment for message requests', () => {
    const safeAccountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const SAFE_DEPLOYMENT_CALL = {
      to: '0x1234567890123456789012345678901234567890',
      value: 0n,
      data: '0x1234' as Hex
    }

    const getMessageRequest = ({
      id,
      chainId = 1n,
      accountAddr = safeAccountAddr,
      reject = jest.fn(),
      signed
    }: {
      id: string
      chainId?: bigint
      accountAddr?: string
      reject?: jest.Mock
      signed?: string[]
    }): PlainTextMessageUserRequest => ({
      id,
      kind: 'message',
      meta: { params: { message: '0x74657374' }, accountAddr, chainId, signed },
      dappPromises: [{ id, resolve: jest.fn(), reject, session: MOCK_SESSION, meta: {} }]
    })

    const getTypedMessageRequest = ({
      id,
      chainId = 1n
    }: {
      id: string
      chainId?: bigint
    }): TypedMessageUserRequest => ({
      id,
      kind: 'typedMessage',
      meta: {
        params: {
          domain: { name: 'Test', version: '1', chainId },
          types: { Mail: [{ name: 'contents', type: 'string' }] },
          message: { contents: 'test' },
          primaryType: 'Mail'
        },
        accountAddr: safeAccountAddr,
        chainId
      },
      dappPromises: [{ id, resolve: jest.fn(), reject: jest.fn(), session: MOCK_SESSION, meta: {} }]
    })

    /**
     * A Safe with complete creation data that is not deployed on Ethereum, so a deployment
     * can be built without recovering anything first.
     */
    const prepareUndeployedSafe = async () => {
      const testSetup = await prepareTest(false, true)
      const { accountsCtrl, portfolioCtrl, safeCtrl } = testSetup
      const account = accountsCtrl.accounts.find(({ addr }) => addr === safeAccountAddr)!
      account.safeCreation = { ...account.safeCreation!, setupData: '0x1234' }
      const accountState = accountsCtrl.accountStates[safeAccountAddr]![1]!
      accountState.isDeployed = false
      // the onchain check confirms the Safe is still not deployed
      const updateAccountStateSpy = jest
        .spyOn(accountsCtrl, 'updateAccountState')
        .mockResolvedValue(undefined)
      const getSafeDeploymentCallSpy = jest
        .spyOn(safeLib, 'getSafeDeploymentCall')
        .mockResolvedValue(SAFE_DEPLOYMENT_CALL)
      jest.spyOn(portfolioCtrl, 'overrideSimulationResults').mockResolvedValue(undefined)
      jest.spyOn(safeCtrl, 'rejectTxnId').mockResolvedValue(undefined)

      return { ...testSetup, accountState, getSafeDeploymentCallSpy, updateAccountStateSpy }
    }

    const getSafeDeployRequests = (userRequests: UserRequest[]) =>
      userRequests.filter((r): r is CallsUserRequest => r.kind === 'calls' && !!r.meta.isSafeDeploy)

    test('queues a Safe deployment before a message on a network the Safe is not deployed on', async () => {
      const { controller, getSafeDeploymentCallSpy, updateAccountStateSpy } =
        await prepareUndeployedSafe()
      const reject = jest.fn()
      const messageRequest = getMessageRequest({ id: 'safe-message', reject })

      await controller.addUserRequests([messageRequest])

      expect(updateAccountStateSpy).toHaveBeenCalledWith(safeAccountAddr, 'latest', [1n], {
        force: false
      })
      expect(getSafeDeploymentCallSpy).toHaveBeenCalledTimes(1)
      const [deploymentRequest, addedMessageRequest] = controller.userRequests
      if (deploymentRequest?.kind !== 'calls') throw new Error('Expected a deployment request')
      expect(deploymentRequest.meta).toMatchObject({
        accountAddr: safeAccountAddr,
        chainId: 1n,
        isSafeDeploy: true
      })
      expect(deploymentRequest.dappPromises).toEqual([])
      expect(deploymentRequest.signAccountOp.accountOp.calls).toEqual([
        expect.objectContaining({ to: SAFE_DEPLOYMENT_CALL.to, data: SAFE_DEPLOYMENT_CALL.data })
      ])
      expect(addedMessageRequest).toBe(messageRequest)
      expect(controller.userRequests).toHaveLength(2)
      // the deployment is the one that opens, the message waits for it
      expect(controller.currentUserRequest).toBe(deploymentRequest)
      expect(reject).not.toHaveBeenCalled()

      await controller.rejectUserRequests('User rejected the Safe deployment.', [
        deploymentRequest.id
      ])

      // the message can't be signed without the deployment, so it's rejected with it
      expect(controller.userRequests).toEqual([])
      expect(reject).toHaveBeenCalledTimes(1)
    })

    test('keeps the deployment before the message when the message is added first in the list', async () => {
      const { controller } = await prepareUndeployedSafe()
      const messageRequest = getMessageRequest({ id: 'safe-message' })

      await controller.addUserRequests([messageRequest], { position: 'first' })

      const [deploymentRequest, addedMessageRequest] = controller.userRequests
      if (deploymentRequest?.kind !== 'calls') throw new Error('Expected a deployment request')
      expect(deploymentRequest.meta.isSafeDeploy).toBe(true)
      expect(addedMessageRequest).toBe(messageRequest)
      expect(controller.currentUserRequest).toBe(deploymentRequest)

      await controller.rejectUserRequests('User rejected the Safe deployment.', [
        deploymentRequest.id
      ])
    })

    test('queues a Safe deployment before a typed message as well', async () => {
      const { controller } = await prepareUndeployedSafe()
      const typedMessageRequest = getTypedMessageRequest({ id: 'safe-typed-message' })

      await controller.addUserRequests([typedMessageRequest])

      const [deploymentRequest, addedMessageRequest] = controller.userRequests
      if (deploymentRequest?.kind !== 'calls') throw new Error('Expected a deployment request')
      expect(deploymentRequest.meta.isSafeDeploy).toBe(true)
      expect(addedMessageRequest).toBe(typedMessageRequest)
      expect(controller.currentUserRequest).toBe(deploymentRequest)

      await controller.rejectUserRequests('User rejected the Safe deployment.', [
        deploymentRequest.id
      ])
    })

    test('reuses the pending Safe deployment for another message on the same network', async () => {
      const { controller, getSafeDeploymentCallSpy } = await prepareUndeployedSafe()
      const firstMessageRequest = getMessageRequest({ id: 'first-safe-message' })
      const secondMessageRequest = getMessageRequest({ id: 'second-safe-message' })

      await controller.addUserRequests([firstMessageRequest])
      await controller.addUserRequests([secondMessageRequest])

      expect(getSafeDeploymentCallSpy).toHaveBeenCalledTimes(1)
      const safeDeployRequests = getSafeDeployRequests(controller.userRequests)
      expect(safeDeployRequests).toHaveLength(1)
      expect(safeDeployRequests[0]!.signAccountOp.accountOp.calls).toHaveLength(1)
      expect(controller.userRequests).toEqual([
        safeDeployRequests[0],
        firstMessageRequest,
        secondMessageRequest
      ])

      await controller.rejectUserRequests('User rejected the Safe deployment.', [
        safeDeployRequests[0]!.id
      ])
      expect(controller.userRequests).toEqual([])
    })

    test('does not deploy a Safe that is already deployed on the network of the message', async () => {
      const { accountState, controller, getSafeDeploymentCallSpy, updateAccountStateSpy } =
        await prepareUndeployedSafe()
      accountState.isDeployed = true
      const messageRequest = getMessageRequest({ id: 'safe-message' })

      await controller.addUserRequests([messageRequest])

      expect(updateAccountStateSpy).not.toHaveBeenCalled()
      expect(getSafeDeploymentCallSpy).not.toHaveBeenCalled()
      expect(controller.userRequests).toEqual([messageRequest])
      expect(controller.currentUserRequest).toBe(messageRequest)
    })

    test('does not deploy a Safe the onchain check finds deployed despite an outdated state', async () => {
      const { accountState, controller, getSafeDeploymentCallSpy, updateAccountStateSpy } =
        await prepareUndeployedSafe()
      updateAccountStateSpy.mockImplementation(async () => {
        accountState.isDeployed = true
      })
      const messageRequest = getMessageRequest({ id: 'safe-message' })

      await controller.addUserRequests([messageRequest])

      expect(updateAccountStateSpy).toHaveBeenCalledWith(safeAccountAddr, 'latest', [1n], {
        force: false
      })
      expect(getSafeDeploymentCallSpy).not.toHaveBeenCalled()
      expect(controller.userRequests).toEqual([messageRequest])
    })

    test('does not deploy anything for a message of an account that is not a Safe', async () => {
      const { accountsCtrl, controller } = await prepareTest()
      const accountAddr = accounts[0]!.addr
      accountsCtrl.accountStates[accountAddr]![1]!.isDeployed = false
      const updateAccountStateSpy = jest.spyOn(accountsCtrl, 'updateAccountState')
      const getSafeDeploymentCallSpy = jest.spyOn(safeLib, 'getSafeDeploymentCall')
      const messageRequest = getMessageRequest({ id: 'smart-account-message', accountAddr })

      await controller.addUserRequests([messageRequest])

      expect(updateAccountStateSpy).not.toHaveBeenCalled()
      expect(getSafeDeploymentCallSpy).not.toHaveBeenCalled()
      expect(controller.userRequests).toEqual([messageRequest])
    })

    test('rejects the message without adding requests when the Safe cannot be deployed', async () => {
      const { restore } = suppressConsole()
      const { controller, getSafeDeploymentCallSpy } = await prepareUndeployedSafe()
      getSafeDeploymentCallSpy.mockResolvedValue(null)
      const onError = jest.fn()
      controller.onError(onError)
      const reject = jest.fn()

      await controller.addUserRequests([getMessageRequest({ id: 'safe-message', reject })])

      expect(controller.userRequests).toEqual([])
      expect(controller.currentUserRequest).toBeNull()
      expect(reject).toHaveBeenCalledTimes(1)
      expect(reject).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            "We can't activate this Safe account on this network. To use it here, activate it in the Safe app first."
        })
      )
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ level: 'expected' }))
      restore()
    })

    test('rejects the message when incomplete Safe creation data cannot be recovered', async () => {
      const { accountsCtrl, controller, getSafeDeploymentCallSpy } = await prepareUndeployedSafe()
      const account = accountsCtrl.accounts.find(({ addr }) => addr === safeAccountAddr)!
      account.safeCreation = { ...account.safeCreation!, setupData: '0x' }
      // no network the Safe is deployed on to recover the data from
      Object.values(accountsCtrl.accountStates[safeAccountAddr]!).forEach((state) => {
        state.isDeployed = false
      })
      const findDeployDataSpy = jest.spyOn(safeLib, 'findDeployData')
      const reject = jest.fn()

      await controller.addUserRequests([getMessageRequest({ id: 'safe-message', reject })])

      expect(findDeployDataSpy).not.toHaveBeenCalled()
      expect(getSafeDeploymentCallSpy).not.toHaveBeenCalled()
      expect(controller.userRequests).toEqual([])
      expect(reject).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            "We can't activate this Safe account on this network. To use it here, activate it in the Safe app first."
        })
      )
    })

    test('rejects only the unsigned messages of the Safe on the chain of the failed deployment', async () => {
      const { controller, safeCtrl } = await prepareTest(false, true)
      jest.spyOn(safeCtrl, 'rejectTxnId').mockResolvedValue(undefined)
      const unsignedReject = jest.fn()
      const signedReject = jest.fn()
      const otherChainReject = jest.fn()
      const nonSafeReject = jest.fn()
      const unsignedMessage = getMessageRequest({ id: 'unsigned', reject: unsignedReject })
      const signedMessage = getMessageRequest({
        id: 'signed',
        reject: signedReject,
        signed: [SAFE_OWNER]
      })
      const otherChainMessage = getMessageRequest({
        id: 'other-chain',
        chainId: 10n,
        reject: otherChainReject
      })
      const nonSafeMessage = getMessageRequest({
        id: 'non-safe',
        accountAddr: accounts[0]!.addr,
        reject: nonSafeReject
      })
      controller.userRequests = [unsignedMessage, signedMessage, otherChainMessage, nonSafeMessage]

      await controller.rejectSameChainNotSignedSafeRequest(
        safeAccountAddr,
        1n,
        'Safe deployment failed'
      )

      expect(controller.userRequests).toEqual([signedMessage, otherChainMessage, nonSafeMessage])
      expect(unsignedReject).toHaveBeenCalledTimes(1)
      expect(signedReject).not.toHaveBeenCalled()
      expect(otherChainReject).not.toHaveBeenCalled()
      expect(nonSafeReject).not.toHaveBeenCalled()
    })

    test('keeps Benzin open while the Safe deployment a message waits for is not confirmed', async () => {
      const { restore } = suppressConsole()
      const { accountsCtrl, controller } = await prepareTest(false, true)
      accountsCtrl.accountStates[safeAccountAddr]![1]!.isDeployed = false
      const updateAccountStateSpy = jest
        .spyOn(accountsCtrl, 'updateAccountState')
        .mockResolvedValue(undefined)
      const messageRequest = getMessageRequest({ id: 'safe-message' })
      const benzinRequest: BenzinUserRequest = {
        id: 'safe-deploy-benzin',
        kind: 'benzin',
        meta: {
          accountAddr: safeAccountAddr,
          chainId: 1n,
          txnId: null,
          userOpHash: null,
          submittedAccountOp: {
            ...getActivityAccountOp(safeAccountAddr, 1n, 0n),
            meta: { isSafeDeploy: true }
          }
        },
        dappPromises: []
      }
      controller.userRequests = [benzinRequest, messageRequest]
      controller.currentUserRequest = benzinRequest

      await controller.resolveUserRequest({}, benzinRequest.id)

      expect(updateAccountStateSpy).toHaveBeenCalledWith(safeAccountAddr, 'latest', [1n], {
        force: true
      })
      expect(controller.userRequests).toEqual([benzinRequest, messageRequest])
      expect(controller.currentUserRequest).toBe(benzinRequest)
      restore()
    })
  })

  test('resolve user request', async () => {
    const { controller, getCallsRequest } = await prepareTest()

    const resolveMock = jest.fn()
    const rejectMock = jest.fn()
    const req: UserRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })

    req.dappPromises = [
      { id: 'testID', resolve: resolveMock, reject: rejectMock, session: MOCK_SESSION, meta: {} }
    ]

    await controller.addUserRequests([req])
    expect(controller.userRequests.length).toBe(1)
    expect(controller.visibleUserRequests.length).toBe(1)

    await controller.resolveUserRequest(null, req.id)
    expect(controller.userRequests.length).toBe(0)
    expect(controller.visibleUserRequests.length).toBe(0)
    expect(resolveMock).toHaveBeenCalled()
    expect(rejectMock).not.toHaveBeenCalled()
  })
  test('reject user request', async () => {
    const { controller, getCallsRequest } = await prepareTest()

    const resolveMock = jest.fn()
    const rejectMock = jest.fn()

    const req: UserRequest = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 1n
    })

    req.dappPromises = [
      { id: 'testID', resolve: resolveMock, reject: rejectMock, session: MOCK_SESSION, meta: {} }
    ]

    await controller.addUserRequests([req])
    expect(controller.userRequests.length).toBe(1)
    expect(controller.visibleUserRequests.length).toBe(1)

    await controller.rejectUserRequests('User rejected', [req.id])
    expect(controller.userRequests.length).toBe(0)
    expect(controller.visibleUserRequests.length).toBe(0)
    expect(rejectMock).toHaveBeenCalled()
    expect(resolveMock).not.toHaveBeenCalled()
  })
  test('finds same-nonce Safe alternatives by their immutable Safe nonce and scope', async () => {
    const { controller, getCallsRequest } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const broadcastRequest = await getCallsRequest({ addr: accountAddr, chainId: 1n })
    const sameNonceRequest = await getCallsRequest({ addr: accountAddr, chainId: 1n })
    const nextNonceRequest = await getCallsRequest({ addr: accountAddr, chainId: 1n })
    const otherNetworkRequest = await getCallsRequest({ addr: accountAddr, chainId: 10n })

    broadcastRequest.id = 'broadcast-request'
    sameNonceRequest.id = 'same-nonce-request'
    nextNonceRequest.id = 'next-nonce-request'
    otherNetworkRequest.id = 'other-network-request'

    updateAccountOp(broadcastRequest, { nonce: 8n, safeTx: getSafeTx(7) })
    updateAccountOp(sameNonceRequest, { nonce: 8n, safeTx: getSafeTx('7') })
    updateAccountOp(nextNonceRequest, { nonce: 8n, safeTx: getSafeTx(8) })
    updateAccountOp(otherNetworkRequest, { nonce: 8n, safeTx: getSafeTx(7) })
    controller.userRequests = [
      broadcastRequest,
      sameNonceRequest,
      nextNonceRequest,
      otherNetworkRequest
    ]

    expect(controller.getSameNonceSafeRequests(broadcastRequest.id)).toEqual([sameNonceRequest])

    controller.userRequests.forEach((request) => {
      if (request.kind === 'calls') request.signAccountOp.destroy()
    })
  })
  test('silently retires all same-nonce Safe alternatives with their immutable nonce', async () => {
    const { controller, getCallsRequest } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const broadcastRequest = await getCallsRequest({ addr: accountAddr, chainId: 1n })
    const sameNonceRequest = await getCallsRequest({ addr: accountAddr, chainId: 1n })
    const nextNonceRequest = await getCallsRequest({ addr: accountAddr, chainId: 1n })

    broadcastRequest.id = 'broadcast-request'
    sameNonceRequest.id = 'same-nonce-request'
    nextNonceRequest.id = 'next-nonce-request'
    updateAccountOp(broadcastRequest, {
      txnId: '0xbroadcast',
      nonce: 8n,
      safeTx: getSafeTx(7)
    })
    updateAccountOp(sameNonceRequest, {
      txnId: '0xalternative',
      nonce: 8n,
      safeTx: getSafeTx(7)
    })
    updateAccountOp(nextNonceRequest, {
      txnId: '0xnext',
      nonce: 8n,
      safeTx: getSafeTx(8)
    })
    controller.userRequests = [broadcastRequest, sameNonceRequest, nextNonceRequest]
    await controller.setCurrentUserRequestById(broadcastRequest.id)
    const broadcastDestroySpy = jest.spyOn(broadcastRequest.signAccountOp, 'destroy')
    const sameNonceDestroySpy = jest.spyOn(sameNonceRequest.signAccountOp, 'destroy')
    const nextNonceDestroySpy = jest.spyOn(nextNonceRequest.signAccountOp, 'destroy')

    await controller.removeUserRequests([broadcastRequest.id, sameNonceRequest.id], {
      shouldOpenNextRequest: false
    })

    expect(controller.userRequests).toEqual([nextNonceRequest])
    expect(controller.currentUserRequest).toBe(null)
    expect(broadcastDestroySpy).toHaveBeenCalledTimes(1)
    expect(sameNonceDestroySpy).toHaveBeenCalledTimes(1)
    expect(nextNonceDestroySpy).not.toHaveBeenCalled()

    nextNonceRequest.signAccountOp.destroy()
  })
  test('silently retires a signed Safe transaction with nonce zero', async () => {
    const { controller, getCallsRequest } = await prepareTest(false, true)
    const accountAddr = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const request = await getCallsRequest({ addr: accountAddr, chainId: 1n })

    updateAccountOp(request, { txnId: '0xzero', nonce: 0n, safeTx: getSafeTx(0) })
    controller.userRequests = [request]
    const destroySpy = jest.spyOn(request.signAccountOp, 'destroy')

    await controller.removeUserRequests([request.id], {
      shouldOpenNextRequest: false
    })

    expect(destroySpy).toHaveBeenCalledTimes(1)
  })

  describe('wallet-built calls for an account that is not selected', () => {
    const OTHER_ACCOUNT_ADDR = accounts[0]!.addr
    const TRANSFER_CALLS = [
      { to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', data: '0x', value: 1n }
    ]

    const buildCallsForOtherAccount = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller']
    ) =>
      controller.build({
        type: 'calls',
        params: {
          allowAccountSwitch: true,
          userRequestParams: {
            calls: TRANSFER_CALLS,
            meta: { accountAddr: OTHER_ACCOUNT_ADDR, chainId: 1n }
          }
        }
      })

    test('refusing the switch leaves nothing behind', async () => {
      const { controller, selectedAccountCtrl, accountsCtrl } = await prepareTest()

      await buildCallsForOtherAccount(controller)

      const [switchAccountRequest] = controller.userRequests
      expect(controller.userRequests).toHaveLength(1)
      expect(switchAccountRequest!.kind).toBe('switchAccount')
      // Kept unbuilt while waiting, so nothing is estimated for an account the user isn't on
      expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(1)
      expect(controller.userRequestsWaitingAccountSwitch[0]).not.toHaveProperty('signAccountOp')

      await controller.rejectUserRequests('User rejected', [switchAccountRequest!.id])
      await selectedAccountCtrl.select({
        account: accountsCtrl.accounts.find((a) => a.addr === OTHER_ACCOUNT_ADDR)!
      })

      expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(0)
      expect(controller.userRequests).toHaveLength(0)
    })

    test('asks to switch only once for calls on several networks', async () => {
      const { controller, selectedAccountCtrl, accountsCtrl } = await prepareTest()
      const buildOnChain = (chainId: bigint) =>
        controller.build({
          type: 'calls',
          params: {
            allowAccountSwitch: true,
            userRequestParams: {
              calls: TRANSFER_CALLS,
              meta: { accountAddr: OTHER_ACCOUNT_ADDR, chainId }
            }
          }
        })

      await buildOnChain(1n)
      await buildOnChain(10n)

      const switchAccountRequests = controller.userRequests.filter(
        (r) => r.kind === 'switchAccount'
      )
      expect(switchAccountRequests).toHaveLength(1)
      expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(2)

      await selectedAccountCtrl.select({
        account: accountsCtrl.accounts.find((a) => a.addr === OTHER_ACCOUNT_ADDR)!
      })
      await controller.resolveUserRequest(null, switchAccountRequests[0]!.id)

      const callsRequests = controller.userRequests.filter(
        (r): r is CallsUserRequest => r.kind === 'calls'
      )
      expect(callsRequests.map((r) => r.meta.chainId).sort()).toEqual([1n, 10n])
      expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(0)

      callsRequests.forEach((r) => r.signAccountOp.destroy())
    })

    test('refusing a shared switch leaves none of its calls behind', async () => {
      const { controller } = await prepareTest()
      for (const chainId of [1n, 10n]) {
        await controller.build({
          type: 'calls',
          params: {
            allowAccountSwitch: true,
            userRequestParams: {
              calls: TRANSFER_CALLS,
              meta: { accountAddr: OTHER_ACCOUNT_ADDR, chainId }
            }
          }
        })
      }

      const [switchAccountRequest] = controller.userRequests
      await controller.rejectUserRequests('User rejected', [switchAccountRequest!.id])

      expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(0)
      expect(controller.userRequests).toHaveLength(0)
    })

    test('joins the batch the other account already has once the user switches', async () => {
      const { controller, selectedAccountCtrl, accountsCtrl, getCallsRequest } = await prepareTest()
      const existingBatch = await getCallsRequest({ addr: OTHER_ACCOUNT_ADDR, chainId: 1n })
      await controller.addUserRequests([existingBatch], { executionType: 'queue' })

      await buildCallsForOtherAccount(controller)

      // Asked first, not slipped into a batch the user isn't looking at
      expect(existingBatch.signAccountOp.accountOp.calls).toHaveLength(1)
      const switchAccountRequest = controller.userRequests.find((r) => r.kind === 'switchAccount')
      expect(switchAccountRequest).toBeDefined()

      await selectedAccountCtrl.select({
        account: accountsCtrl.accounts.find((a) => a.addr === OTHER_ACCOUNT_ADDR)!
      })
      await controller.resolveUserRequest(null, switchAccountRequest!.id)

      const otherAccountBatches = controller.userRequests.filter((r) => r.kind === 'calls')
      expect(otherAccountBatches).toEqual([existingBatch])
      expect(existingBatch.signAccountOp.accountOp.calls).toHaveLength(2)
      expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(0)

      existingBatch.signAccountOp.destroy()
    })
  })

  describe('speed up or cancel of a pending transaction of another account', () => {
    const STARTING_ACCOUNT_ADDR = accounts[2]!.addr
    const PENDING_ACCOUNT_ADDR = accounts[0]!.addr
    const THIRD_ACCOUNT_ADDR = accounts[1]!.addr
    const REPLACED_TXN_ID = '0x1111111111111111111111111111111111111111111111111111111111111111'
    const PENDING_CALL = { to: ZeroAddress, value: 1n, data: '0x' as const }

    type TestSetup = Awaited<ReturnType<typeof prepareTest>>

    const buildReplacementForPendingAccount = (
      { controller }: TestSetup,
      { isCancel = false, chainId = 1n }: { isCancel?: boolean; chainId?: bigint } = {}
    ) =>
      controller.build({
        type: 'calls',
        params: {
          allowAccountSwitch: true,
          userRequestParams: {
            calls: [PENDING_CALL],
            meta: { accountAddr: PENDING_ACCOUNT_ADDR, chainId },
            accountOp: {
              id: 'replaced-account-op-id',
              accountAddr: PENDING_ACCOUNT_ADDR,
              chainId,
              signingKeyAddr: null,
              signingKeyType: null,
              gasLimit: null,
              gasFeePayment: null,
              nonce: 7n,
              signature: null,
              calls: [{ ...PENDING_CALL, id: 'replaced-call-id' }],
              meta: {
                speedUp: {
                  enabled: true,
                  ...(isCancel && { isCancel: true }),
                  replacedIdentifiedBy: { type: 'Transaction', identifier: REPLACED_TXN_ID }
                }
              }
            } as AccountOp
          }
        }
      })

    const selectAccountAddr = (setup: TestSetup) => setup.selectedAccountCtrl.account?.addr

    const getSwitchAccountRequest = ({ controller }: TestSetup) =>
      controller.userRequests.find((r) => r.kind === 'switchAccount')

    /**
     * The user is on the starting account with a request of its own open, presses Speed up (or
     * Cancel) of a pending transaction of another account, and goes through the switch screen.
     */
    const startReplacementFromStartingAccount = async (
      setup: TestSetup,
      options?: { isCancel?: boolean; chainId?: bigint }
    ) => {
      const { mainCtrl, controller, getCallsRequest } = setup
      const startingAccountRequest = await getCallsRequest({
        addr: STARTING_ACCOUNT_ADDR,
        chainId: 10n
      })
      await controller.addUserRequests([startingAccountRequest], { executionType: 'queue' })
      expect(selectAccountAddr(setup)).toBe(STARTING_ACCOUNT_ADDR)

      await buildReplacementForPendingAccount(setup, options)
      const switchAccountRequest = getSwitchAccountRequest(setup)
      expect(switchAccountRequest?.kind).toBe('switchAccount')

      await mainCtrl.selectAccount(PENDING_ACCOUNT_ADDR)
      await controller.resolveUserRequest(null, switchAccountRequest!.id)

      const replacementRequest = controller.userRequests.find(
        (r): r is CallsUserRequest =>
          r.kind === 'calls' && r.signAccountOp.accountOp.accountAddr === PENDING_ACCOUNT_ADDR
      )

      return { startingAccountRequest, replacementRequest }
    }

    test('a speed up opens as a speed up of the same transaction after the switch', async () => {
      const setup = await prepareTest()

      const { replacementRequest } = await startReplacementFromStartingAccount(setup)

      expect(selectAccountAddr(setup)).toBe(PENDING_ACCOUNT_ADDR)
      expect(replacementRequest).toBeDefined()
      const { accountOp, isSpeedUpTransaction } = replacementRequest!.signAccountOp
      expect(isSpeedUpTransaction).toBe(true)
      expect(accountOp.meta?.speedUp?.replacedIdentifiedBy?.identifier).toBe(REPLACED_TXN_ID)
      expect(accountOp.calls.map(({ to, value }) => ({ to, value }))).toEqual([
        { to: PENDING_CALL.to, value: PENDING_CALL.value }
      ])
    })

    test('a cancel keeps its empty call after the switch, although it is made a cancel twice', async () => {
      const setup = await prepareTest()

      const { replacementRequest } = await startReplacementFromStartingAccount(setup, {
        isCancel: true
      })

      expect(replacementRequest).toBeDefined()
      const { accountOp } = replacementRequest!.signAccountOp
      expect(accountOp.meta?.speedUp).toMatchObject({
        enabled: true,
        isCancel: true,
        replacedNonce: 7n,
        replacedIdentifiedBy: { identifier: REPLACED_TXN_ID }
      })
      expect(accountOp.calls).toHaveLength(1)
      expect(accountOp.calls[0]).toMatchObject({ to: ZeroAddress, value: 0n, data: '0x' })
    })

    const getSwitchBackRequests = ({ controller }: TestSetup) =>
      controller.userRequests.filter(
        (r): r is SwitchAccountRequest =>
          r.kind === 'switchAccount' && r.meta.switchToAccountAddr === STARTING_ACCOUNT_ADDR
      )

    const sendReplacement = (
      { mainCtrl }: TestSetup,
      replacementRequest: CallsUserRequest | undefined
    ) =>
      mainCtrl.resolveAccountOpRequest(
        {
          ...getActivityAccountOp(PENDING_ACCOUNT_ADDR, 1n, 7n),
          calls: replacementRequest!.signAccountOp.accountOp.calls
        },
        replacementRequest!.id
      )

    test('a switch request to the starting account opens once the speed up is rejected', async () => {
      const setup = await prepareTest()
      const { startingAccountRequest, replacementRequest } =
        await startReplacementFromStartingAccount(setup)
      const { controller } = setup

      await controller.rejectUserRequests('User rejected', [replacementRequest!.id])

      const [switchBackRequest] = getSwitchBackRequests(setup)
      expect(switchBackRequest).toBeDefined()
      expect(switchBackRequest!.meta.nextRequestKind).toBe('calls')
      expect(controller.currentUserRequest).toBe(switchBackRequest)
      expect(controller.requestWindow.windowProps).not.toBe(null)
      // The user is not moved until they accept
      expect(selectAccountAddr(setup)).toBe(PENDING_ACCOUNT_ADDR)
      expect(controller.userRequests).not.toContain(replacementRequest)
      expect(controller.userRequests).toContain(startingAccountRequest)

      startingAccountRequest.signAccountOp.destroy()
    })

    test('the transaction page stays open after a speed up is sent and the switch request is next', async () => {
      const setup = await prepareTest()
      const { startingAccountRequest, replacementRequest } =
        await startReplacementFromStartingAccount(setup)
      const { controller } = setup

      await sendReplacement(setup, replacementRequest)

      const [switchBackRequest] = getSwitchBackRequests(setup)
      expect(switchBackRequest).toBeDefined()
      expect(controller.visibleUserRequests.map((r) => r.kind)).toEqual(['benzin', 'switchAccount'])
      expect(controller.currentUserRequest?.kind).toBe('benzin')
      expect(controller.requestWindow.windowProps).not.toBe(null)
      expect(selectAccountAddr(setup)).toBe(PENDING_ACCOUNT_ADDR)
      expect(controller.userRequests).not.toContain(replacementRequest)

      const benzinRequest = controller.currentUserRequest!
      await controller.resolveUserRequest(null, benzinRequest.id)

      expect(controller.currentUserRequest).toBe(switchBackRequest)
      expect(controller.requestWindow.windowProps).not.toBe(null)

      startingAccountRequest.signAccountOp.destroy()
    })

    test('rejecting the switch request keeps the user on the account with the speed up and the starting request queued', async () => {
      const setup = await prepareTest()
      const { startingAccountRequest, replacementRequest } =
        await startReplacementFromStartingAccount(setup)
      const { controller, mainCtrl } = setup
      const onError = jest.fn()
      controller.onError(onError)
      mainCtrl.onError(onError)
      await controller.rejectUserRequests('User rejected', [replacementRequest!.id])
      const [switchBackRequest] = getSwitchBackRequests(setup)

      await controller.rejectUserRequests('User rejected', [switchBackRequest!.id])

      expect(selectAccountAddr(setup)).toBe(PENDING_ACCOUNT_ADDR)
      expect(getSwitchBackRequests(setup)).toEqual([])
      expect(controller.userRequests).toEqual([startingAccountRequest])
      expect(controller.visibleUserRequests).toEqual([])
      expect(controller.currentUserRequest).toBe(null)
      expect(onError).not.toHaveBeenCalled()

      startingAccountRequest.signAccountOp.destroy()
    })

    test('accepting the switch request keeps the window open and opens the starting account request in it', async () => {
      const setup = await prepareTest()
      const { startingAccountRequest, replacementRequest } =
        await startReplacementFromStartingAccount(setup)
      const { controller, mainCtrl } = setup
      await sendReplacement(setup, replacementRequest)
      const [switchBackRequest] = getSwitchBackRequests(setup)
      await controller.resolveUserRequest(null, controller.currentUserRequest!.id)
      expect(controller.currentUserRequest).toBe(switchBackRequest)
      const windowId = controller.requestWindow.windowProps?.id
      expect(windowId).toBeDefined()

      // What the UI does: select the account, then resolve the switch request once it is selected
      await mainCtrl.selectAccount(STARTING_ACCOUNT_ADDR)
      expect(controller.requestWindow.windowProps?.id).toBe(windowId)
      expect(controller.currentUserRequest).toBe(switchBackRequest)
      await controller.resolveUserRequest(null, switchBackRequest!.id)

      expect(selectAccountAddr(setup)).toBe(STARTING_ACCOUNT_ADDR)
      expect(controller.requestWindow.windowProps?.id).toBe(windowId)
      expect(controller.currentUserRequest).toBe(startingAccountRequest)
      expect(getSwitchBackRequests(setup)).toEqual([])

      startingAccountRequest.signAccountOp.destroy()
    })

    test('one switch request is enough for speed ups of two transactions of the account', async () => {
      const setup = await prepareTest()
      const { mainCtrl, controller, getCallsRequest } = setup
      const startingAccountRequest = await getCallsRequest({
        addr: STARTING_ACCOUNT_ADDR,
        chainId: 10n
      })
      await controller.addUserRequests([startingAccountRequest], { executionType: 'queue' })
      await buildReplacementForPendingAccount(setup, { chainId: 1n })
      await buildReplacementForPendingAccount(setup, { chainId: 56n })
      // Both wait for the same switch, so the user is asked to switch only once
      const switchRequestIds = controller.userRequests
        .filter((r) => r.kind === 'switchAccount')
        .map((r) => r.id)
      expect(switchRequestIds).toHaveLength(1)
      await mainCtrl.selectAccount(PENDING_ACCOUNT_ADDR)
      await controller.resolveUserRequest(null, switchRequestIds[0]!)
      const replacementRequestIds = controller.userRequests
        .filter((r) => r.kind === 'calls' && r.meta.accountAddr === PENDING_ACCOUNT_ADDR)
        .map((r) => r.id)
      expect(replacementRequestIds).toHaveLength(2)

      await controller.rejectUserRequests('User rejected', [replacementRequestIds[0]!])
      await controller.rejectUserRequests('User rejected', [replacementRequestIds[1]!])

      expect(getSwitchBackRequests(setup)).toHaveLength(1)

      startingAccountRequest.signAccountOp.destroy()
    })

    test('no switch request is added if the user picked another account in between', async () => {
      const setup = await prepareTest()
      const { startingAccountRequest, replacementRequest } =
        await startReplacementFromStartingAccount(setup)
      const { controller, mainCtrl } = setup
      await mainCtrl.selectAccount(THIRD_ACCOUNT_ADDR)

      await controller.rejectUserRequests('User rejected', [replacementRequest!.id])

      expect(selectAccountAddr(setup)).toBe(THIRD_ACCOUNT_ADDR)
      expect(getSwitchBackRequests(setup)).toEqual([])

      startingAccountRequest.signAccountOp.destroy()
    })

    test('no switch request is added if the starting account was removed', async () => {
      const setup = await prepareTest()
      const { replacementRequest } = await startReplacementFromStartingAccount(setup)
      const { controller, mainCtrl } = setup
      await mainCtrl.removeAccount(STARTING_ACCOUNT_ADDR)
      expect(mainCtrl.accounts.accounts.map((a) => a.addr)).not.toContain(STARTING_ACCOUNT_ADDR)

      await controller.rejectUserRequests('User rejected', [replacementRequest!.id])

      expect(getSwitchBackRequests(setup)).toEqual([])
      expect(selectAccountAddr(setup)).toBe(PENDING_ACCOUNT_ADDR)
    })

    test('calls that are not a speed up leave the user on the account they switched to', async () => {
      const setup = await prepareTest()
      const { controller, mainCtrl } = setup

      await controller.build({
        type: 'calls',
        params: {
          allowAccountSwitch: true,
          userRequestParams: {
            calls: [PENDING_CALL],
            meta: { accountAddr: PENDING_ACCOUNT_ADDR, chainId: 1n }
          }
        }
      })
      const switchAccountRequest = getSwitchAccountRequest(setup)
      await mainCtrl.selectAccount(PENDING_ACCOUNT_ADDR)
      await controller.resolveUserRequest(null, switchAccountRequest!.id)
      const callsRequest = controller.userRequests.find((r) => r.kind === 'calls')
      expect(callsRequest).toBeDefined()

      await controller.rejectUserRequests('User rejected', [callsRequest!.id])

      expect(selectAccountAddr(setup)).toBe(PENDING_ACCOUNT_ADDR)
      expect(controller.userRequests.some((r) => r.kind === 'switchAccount')).toBe(false)
    })
  })

  test('add multiple user requests', async () => {
    const { controller, getCallsRequest } = await prepareTest()
    const SIGN_ACCOUNT_OP_REQUEST = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    await controller.addUserRequests([DAPP_CONNECT_REQUEST])
    await controller.addUserRequests([SIGN_ACCOUNT_OP_REQUEST])
    expect(controller.userRequests.length).toBe(2)
    expect(controller.visibleUserRequests.length).toBe(2)
    expect(controller.currentUserRequest).not.toBe(null)
    expect(controller.currentUserRequest!.kind).toBe(SIGN_ACCOUNT_OP_REQUEST.kind)
  })
  test('should set window loaded', async () => {
    const { controller } = await prepareTest()
    await controller.addUserRequests([DAPP_CONNECT_REQUEST])
    expect(controller.currentUserRequest).not.toBe(null)
    controller.setWindowLoaded()
    expect(controller.requestWindow.loaded).toEqual(true)
  })
  test('should reject calls and remove the user request', async () => {
    const { controller, getCallsRequest } = await prepareTest()
    const SIGN_ACCOUNT_OP_REQUEST = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })
    await controller.addUserRequests([SIGN_ACCOUNT_OP_REQUEST])
    expect(controller.currentUserRequest).not.toBe(null)
    expect(
      (controller.currentUserRequest as CallsUserRequest).signAccountOp.accountOp.calls.length
    ).toBe(1)
    await controller.rejectCalls({ callIds: ['testID'] })
    expect(controller.currentUserRequest).toBe(null)
    expect(controller.userRequests.length).toBe(0)
  })
  test('should add request with priority', async () => {
    const { controller } = await prepareTest()
    const BENZIN_REQUEST: BenzinUserRequest = {
      id: 'test',
      kind: 'benzin',
      meta: {
        accountAddr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
        chainId: 10n,
        txnId: 'id',
        userOpHash: 'hash'
      },
      dappPromises: []
    }

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])
    await controller.addUserRequests([BENZIN_REQUEST], { position: 'first' })
    expect(controller.visibleUserRequests[0]).not.toBe(null)
    expect(controller.visibleUserRequests[0]!.kind).toBe('benzin')
  })
  test('should have banners', async () => {
    const { controller, getCallsRequest } = await prepareTest()
    const SIGN_ACCOUNT_OP_REQUEST = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])
    await controller.addUserRequests([SIGN_ACCOUNT_OP_REQUEST])

    expect(controller.banners).toHaveLength(2)
    controller.banners.forEach((banner) => {
      expect(banner.meta?.accountAddr).toEqual('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8')
    })
  })
  test('should update visible requests on account change', async () => {
    const { controller, selectedAccountCtrl, getCallsRequest } = await prepareTest()
    const SIGN_ACCOUNT_OP_REQUEST = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])
    await controller.addUserRequests([SIGN_ACCOUNT_OP_REQUEST])

    expect(controller.visibleUserRequests).toHaveLength(2)
    await selectedAccountCtrl.select({ account: accounts[0]! as any })
    expect(controller.visibleUserRequests).toHaveLength(1)
  })
  test('should select request by id', async () => {
    const { controller, getCallsRequest } = await prepareTest()
    const SIGN_ACCOUNT_OP_REQUEST = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])
    await controller.addUserRequests([SIGN_ACCOUNT_OP_REQUEST])

    expect(controller.currentUserRequest).toBe(SIGN_ACCOUNT_OP_REQUEST)
    await controller.setCurrentUserRequestById(DAPP_CONNECT_REQUEST.id)
    expect(controller.currentUserRequest).toBe(DAPP_CONNECT_REQUEST)
  })
  test('should select request by index', async () => {
    const { controller, getCallsRequest } = await prepareTest()
    const SIGN_ACCOUNT_OP_REQUEST = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])
    await controller.addUserRequests([SIGN_ACCOUNT_OP_REQUEST])

    expect(controller.currentUserRequest).toBe(SIGN_ACCOUNT_OP_REQUEST)
    await controller.setCurrentUserRequestByIndex(0)
    expect(controller.currentUserRequest).toBe(DAPP_CONNECT_REQUEST)
  })
  test('should focus out and then focus on the current request window', async () => {
    const { controller, event, getWindowId } = await prepareTest()

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])
    event.emit('windowFocusChange', 'random-window-id')
    let emitCounter = 0
    const finishPromise = new Promise((resolve) => {
      emitCounter++

      if (emitCounter === 1) {
        expect(controller.requestWindow.windowProps).not.toBe(null)
        expect(controller.requestWindow.windowProps?.focused).toEqual(false)
        event.emit('windowFocusChange', getWindowId())
      }
      if (emitCounter === 1) {
        expect(controller.requestWindow.windowProps).not.toBe(null)
        expect(controller.requestWindow.windowProps?.focused).toEqual(true)
        resolve(null)
      }
    })
    await finishPromise
  })
  test('should close the request window', async () => {
    const { controller } = await prepareTest()

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])

    expect(controller.requestWindow.windowProps).not.toBe(null)
    await controller.closeRequestWindow()
    expect(controller.requestWindow.windowProps).toBe(null)
  })
  test('should not open a request window while the panel is open', async () => {
    const { controller, uiCtrl } = await prepareTest()
    uiCtrl.panel = { isOpen: () => true }

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])

    expect(controller.currentUserRequest).toBe(DAPP_CONNECT_REQUEST)
    expect(controller.requestWindow.windowProps).toBe(null)
  })
  test('should ask whether the panel is open in the window of the app that made the request', async () => {
    const { controller, uiCtrl } = await prepareTest()
    const isOpen = jest.fn(() => true)
    uiCtrl.panel = { isOpen }

    await controller.addUserRequests([getDappConnectRequestFromWindow(APP_WINDOW_ID)])

    expect(isOpen).toHaveBeenCalledWith(APP_WINDOW_ID)
  })
  test('should open a request window when the panel is open only in another window', async () => {
    const { controller, uiCtrl } = await prepareTest()
    uiCtrl.panel = { isOpen: (windowId) => windowId === OTHER_WINDOW_ID }
    const request = getDappConnectRequestFromWindow(APP_WINDOW_ID)

    await controller.addUserRequests([request])

    expect(controller.currentUserRequest).toBe(request)
    expect(controller.requestWindow.windowProps).not.toBe(null)
  })
  test('should show the request in the panel open in the window of the app', async () => {
    const { controller, uiCtrl } = await prepareTest()
    uiCtrl.panel = { isOpen: (windowId) => windowId === APP_WINDOW_ID }
    const request = getDappConnectRequestFromWindow(APP_WINDOW_ID)

    await controller.addUserRequests([request])

    expect(controller.currentUserRequest).toBe(request)
    expect(controller.requestWindow.windowProps).toBe(null)
  })
  test('should ask about any window when the request has no app window', async () => {
    const { controller, uiCtrl } = await prepareTest()
    const isOpen = jest.fn(() => true)
    uiCtrl.panel = { isOpen }

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])

    expect(isOpen).toHaveBeenCalledWith(undefined)
    expect(controller.requestWindow.windowProps).toBe(null)
  })
  test('should move the request from its window into the panel once the panel is open', async () => {
    const { controller, uiCtrl, getWindowId } = await prepareTest()

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])
    expect(controller.requestWindow.windowProps).not.toBe(null)

    uiCtrl.panel = { isOpen: () => true }
    const closeRequestView = jest.spyOn(uiCtrl.requestView, 'close')
    const focusRequestView = jest.spyOn(uiCtrl.requestView, 'focus')

    await controller.setCurrentUserRequestById(DAPP_CONNECT_REQUEST.id)

    expect(closeRequestView).toHaveBeenCalledWith(getWindowId())
    expect(focusRequestView).not.toHaveBeenCalled()
    expect(controller.requestWindow.windowProps).toBe(null)
    expect(controller.currentUserRequest).toBe(DAPP_CONNECT_REQUEST)
    expect(controller.userRequests).toContain(DAPP_CONNECT_REQUEST)
  })
  test('should keep the request window that must not be closed while the panel is open', async () => {
    const { controller, uiCtrl } = await prepareTest()

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])

    uiCtrl.panel = { isOpen: () => true }
    const closeRequestView = jest.spyOn(uiCtrl.requestView, 'close')

    await controller.focusRequestWindow({ reopenIfNeeded: false })

    expect(closeRequestView).not.toHaveBeenCalled()
    expect(controller.requestWindow.windowProps).not.toBe(null)
  })
  test('should reject the active request on close when there is no request window', async () => {
    const { controller, uiCtrl } = await prepareTest()
    uiCtrl.panel = { isOpen: () => true }

    await controller.addUserRequests([DAPP_CONNECT_REQUEST])
    await controller.closeRequestWindow()

    expect(controller.currentUserRequest).toBe(null)
    expect(controller.userRequests.length).toBe(0)
  })
  test('should keep transaction requests queued on close when there is no request window', async () => {
    const { controller, uiCtrl, getCallsRequest } = await prepareTest()
    uiCtrl.panel = { isOpen: () => true }
    const SIGN_ACCOUNT_OP_REQUEST = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })

    await controller.addUserRequests([SIGN_ACCOUNT_OP_REQUEST])
    await controller.closeRequestWindow()

    expect(controller.currentUserRequest).toBe(null)
    expect(controller.userRequests.length).toBe(1)
  })
  test('removeAccountData', async () => {
    const { controller, getCallsRequest } = await prepareTest()
    const SIGN_ACCOUNT_OP_REQUEST = await getCallsRequest({
      addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
      chainId: 10n
    })

    await controller.addUserRequests([DAPP_CONNECT_REQUEST], {
      position: 'last',
      executionType: 'queue'
    })
    await controller.addUserRequests([SIGN_ACCOUNT_OP_REQUEST], {
      position: 'last',
      executionType: 'open-request-window'
    })

    expect(controller.userRequests.length).toBeGreaterThanOrEqual(2)

    // Remove account data
    controller.removeAccountData('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8')

    const globalActions = controller.userRequests.filter((a) => !['calls'].includes(a?.kind))

    expect(controller.userRequests).toHaveLength(globalActions.length)
  })
  test('should toJSON()', async () => {
    const { controller } = await prepareTest()

    expect(controller.toJSON()).toBeDefined()
  })

  describe('concurrent dapp requests', () => {
    const ACCOUNT_ADDR = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const FROM = ACCOUNT_ADDR
    const TO = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
    const OTHER_DAPP_SESSION = new Session({ tabId: 3, url: 'https://another-dApp.com' })

    const TYPED_DATA = {
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' }
        ],
        Mail: [{ name: 'contents', type: 'string' }]
      },
      primaryType: 'Mail',
      domain: { name: 'Test Mail', version: '1', chainId: 1 },
      message: { contents: 'Hello!' }
    }

    const sendTransaction = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
      dappPromise: { id: string; reject: (err: any) => void },
      session = MOCK_SESSION,
      callOverrides: { data?: string; from?: string; to?: string } = {}
    ) =>
      controller.build({
        type: 'dappRequest',
        params: {
          request: {
            method: 'eth_sendTransaction',
            params: [{ from: FROM, to: TO, value: '0x0', data: '0x', ...callOverrides }],
            session
          },
          dappPromise: { resolve: () => {}, session, ...dappPromise }
        }
      })

    const signTypedData = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
      dappPromise: { id: string; reject: (err: any) => void }
    ) =>
      controller.build({
        type: 'dappRequest',
        params: {
          request: {
            method: 'eth_signTypedData_v4',
            params: [FROM, JSON.stringify(TYPED_DATA)],
            session: MOCK_SESSION
          },
          dappPromise: { resolve: () => {}, session: MOCK_SESSION, ...dappPromise }
        }
      })

    const makeRejectMocks = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ id: `promise-${index}`, reject: jest.fn() }))

    /**
     * What building the batch actually cost, rather than only what it ended up with. The end
     * state looked right even when every request was built on its own, so the counts are the
     * part worth asserting.
     */
    const watchSideEffects = (uiCtrl: Awaited<ReturnType<typeof prepareTest>>['uiCtrl']) => {
      const open = jest.spyOn(uiCtrl.requestView, 'open')
      const close = jest.spyOn(uiCtrl.requestView, 'close')
      const updateAccountOpCalls = jest.spyOn(SignAccountOpController.prototype, 'update')

      return {
        openCount: () => open.mock.calls.length,
        closeCount: () => close.mock.calls.length,
        /** How many times the batch on screen was rebuilt, which is one estimation each. */
        callsUpdateCount: () =>
          updateAccountOpCalls.mock.calls.filter((args) => !!args[0]?.accountOpData?.calls).length
      }
    }

    test('collects transactions fired at once into a single batch, keeping every promise', async () => {
      const { controller, uiCtrl } = await prepareTest(true)
      const sideEffects = watchSideEffects(uiCtrl)
      const promises = makeRejectMocks(10)

      await Promise.all(promises.map((promise) => sendTransaction(controller, promise)))

      const callsRequests = controller.userRequests.filter(
        (r) => r.kind === 'calls'
      ) as CallsUserRequest[]

      expect(callsRequests).toHaveLength(1)
      expect(callsRequests[0]!.signAccountOp.accountOp.calls).toHaveLength(10)
      // The promise of every transaction has to be on the batch - one that isn't would leave
      // the app waiting on an answer that never comes
      expect(callsRequests[0]!.dappPromises).toHaveLength(10)

      // One window for the ten of them, and it is never torn down on the way
      expect(sideEffects.openCount()).toBe(1)
      expect(sideEffects.closeCount()).toBe(0)
      // The first transaction opens the batch and the nine that pile up behind it join in one
      // go. Ten separate merges would mean ten estimations of a batch that is still growing.
      expect(sideEffects.callsUpdateCount()).toBe(1)

      await controller.rejectUserRequests('User rejected', [callsRequests[0]!.id])

      promises.forEach(({ reject }) => expect(reject).toHaveBeenCalled())
      expect(controller.userRequests).toHaveLength(0)
    })

    test('collects transactions from two apps on the same chain into one batch', async () => {
      const { controller, uiCtrl, dappsCtrl } = await prepareTest(true)
      await dappsCtrl.addDapp(
        makeDapp({
          id: OTHER_DAPP_SESSION.id,
          name: 'Another Dapp',
          url: OTHER_DAPP_SESSION.origin,
          chainId: 1,
          chainIds: [1]
        })
      )
      const sideEffects = watchSideEffects(uiCtrl)
      const [ours, theirs] = makeRejectMocks(2)

      await Promise.all([
        sendTransaction(controller, ours!),
        sendTransaction(controller, theirs!, OTHER_DAPP_SESSION)
      ])

      const callsRequests = controller.userRequests.filter(
        (r) => r.kind === 'calls'
      ) as CallsUserRequest[]

      expect(callsRequests).toHaveLength(1)
      expect(callsRequests[0]!.signAccountOp.accountOp.calls).toHaveLength(2)
      // Both apps are waiting on this one batch, so both promises have to be on it
      expect(callsRequests[0]!.dappPromises.map((p) => p.session.id).sort()).toEqual(
        [MOCK_SESSION.id, OTHER_DAPP_SESSION.id].sort()
      )
      expect(sideEffects.openCount()).toBe(1)
      expect(sideEffects.closeCount()).toBe(0)

      callsRequests[0]!.signAccountOp.destroy()
    })

    test.each([
      ['a smart account', false],
      ['an EOA', true]
    ])(
      'focuses a transaction on another chain over the one already open, for %s',
      async (_, isEOA) => {
        const { controller, dappsCtrl, accountsCtrl } = await prepareTest(true)
        if (isEOA) accountsCtrl.accounts.find((a) => a.addr === ACCOUNT_ADDR)!.creation = null
        const [onMainnet, onBase] = makeRejectMocks(2)

        await sendTransaction(controller, onMainnet!)
        dappsCtrl.updateDapp(MOCK_SESSION.id, { chainId: 8453 })
        await sendTransaction(controller, onBase!)

        const callsRequests = controller.userRequests.filter(
          (r) => r.kind === 'calls'
        ) as CallsUserRequest[]
        expect(callsRequests.map((r) => r.meta.chainId)).toEqual([1n, 8453n])
        expect(controller.currentUserRequest).toBe(callsRequests[1])

        callsRequests.forEach((r) => r.signAccountOp.destroy())
      }
    )

    test.each([
      ['a smart account', false],
      ['an EOA', true]
    ])('focuses a message request over the transaction already open, for %s', async (_, isEOA) => {
      const { controller, accountsCtrl } = await prepareTest(true)
      if (isEOA) accountsCtrl.accounts.find((a) => a.addr === ACCOUNT_ADDR)!.creation = null
      const [transaction, message] = makeRejectMocks(2)

      await sendTransaction(controller, transaction!)
      await signTypedData(controller, message!)

      expect(controller.currentUserRequest?.kind).toBe('typedMessage')

      const callsRequest = controller.userRequests.find((r) => r.kind === 'calls')
      ;(callsRequest as CallsUserRequest).signAccountOp.destroy()
    })

    test('a malformed transaction in the batch costs only the app that sent it', async () => {
      const { restore } = suppressConsole()
      const { controller, uiCtrl } = await prepareTest(true)
      const sideEffects = watchSideEffects(uiCtrl)
      const promises = makeRejectMocks(10)
      const malformed = promises[4]!

      const outcomes = await Promise.allSettled(
        promises.map((promise) =>
          // Odd-length hex data, which is rejected while the batch is being normalized
          sendTransaction(controller, promise, MOCK_SESSION, {
            data: promise === malformed ? '0xabc' : '0x'
          })
        )
      )

      const callsRequests = controller.userRequests.filter(
        (r) => r.kind === 'calls'
      ) as CallsUserRequest[]

      expect(callsRequests).toHaveLength(1)
      // The nine good ones are unaffected by the one that isn't
      expect(callsRequests[0]!.signAccountOp.accountOp.calls).toHaveLength(9)
      expect(callsRequests[0]!.dappPromises).toHaveLength(9)

      // Only the app that sent the bad payload is turned away, and it is told what was wrong
      const rejected = outcomes.filter((outcome) => outcome.status === 'rejected')
      expect(rejected).toHaveLength(1)
      expect((rejected[0] as PromiseRejectedResult).reason.message).toContain('hex data')
      expect(outcomes.indexOf(rejected[0]!)).toBe(promises.indexOf(malformed))

      expect(sideEffects.openCount()).toBe(1)
      expect(sideEffects.closeCount()).toBe(0)

      callsRequests[0]!.signAccountOp.destroy()
      restore()
    })

    test('a transaction with no parameters does not take its batch down with it', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(true)
      const sendRaw = (dappPromise: { id: string; reject: (err: any) => void }, params: any[]) =>
        controller.build({
          type: 'dappRequest',
          params: {
            request: { method: 'eth_sendTransaction', params, session: MOCK_SESSION },
            dappPromise: { resolve: () => {}, session: MOCK_SESSION, ...dappPromise }
          }
        })

      const [noParams, noFrom] = makeRejectMocks(2) as [
        { id: string; reject: jest.Mock },
        { id: string; reject: jest.Mock }
      ]

      // Neither payload yields a `from`, so both land on the same queue and are built together
      const outcomes = await Promise.allSettled([
        sendRaw(noParams, []),
        sendRaw(noFrom, [{ to: TO, value: '0x0', data: '0x' }])
      ])

      expect(outcomes.map((o) => o.status)).toEqual(['rejected', 'rejected'])

      const [noParamsReason, noFromReason] = outcomes.map(
        (o) => (o as PromiseRejectedResult).reason
      )

      // The empty payload is answered with what was wrong, not with a TypeError from reading it
      expect(noParamsReason.message).toContain('no parameters')
      // ...and the other app is told about its own payload rather than inheriting that failure
      expect(noFromReason.message).not.toBe(noParamsReason.message)

      expect(controller.userRequests.filter((r) => r.kind === 'calls')).toHaveLength(0)
      restore()
    })

    test('every transaction turned away for one already signing is answered', async () => {
      const { restore } = suppressConsole()
      const { controller, getCallsRequest } = await prepareTest()
      const inProgress = await getCallsRequest({ addr: FROM, chainId: 1n })

      await controller.addUserRequests([inProgress])

      // A signing/broadcasting run is under way for this account and chain
      ;(inProgress.signAccountOp as any).signAndBroadcastPromise = new Promise(() => {})

      const second = await getCallsRequest({ addr: FROM, chainId: 1n })
      const third = await getCallsRequest({ addr: FROM, chainId: 1n })
      const rejectSecond = jest.fn()
      const rejectThird = jest.fn()
      second.dappPromises[0]!.reject = rejectSecond
      third.dappPromises[0]!.reject = rejectThird

      await controller.addUserRequests([second, third])

      // Answering only the first leaves every app behind it waiting on a promise nobody settles
      expect(rejectSecond).toHaveBeenCalled()
      expect(rejectThird).toHaveBeenCalled()

      inProgress.signAccountOp.destroy()
      second.signAccountOp.destroy()
      third.signAccountOp.destroy()
      restore()
    })

    test('supersedes every message fired at once down to exactly one', async () => {
      const { controller, uiCtrl } = await prepareTest(true)
      const sideEffects = watchSideEffects(uiCtrl)
      const promises = makeRejectMocks(10)

      await Promise.all(promises.map((promise) => signTypedData(controller, promise)))

      expect(controller.userRequests.filter((r) => r.kind === 'typedMessage')).toHaveLength(1)
      // Nine were replaced and told so; the survivor is still waiting on the user
      expect(promises.filter(({ reject }) => reject.mock.calls.length)).toHaveLength(9)

      // The nine are turned away before they are ever added, so the window is opened once for
      // the survivor instead of being opened and closed around each one in turn
      expect(sideEffects.openCount()).toBe(1)
      expect(sideEffects.closeCount()).toBe(0)
    })

    test('a superseded message does not count against the app', async () => {
      const { controller, dappsCtrl } = await prepareTest(true)
      const promises = makeRejectMocks(10)

      await Promise.all(promises.map((promise) => signTypedData(controller, promise)))

      // Superseding is the wallet's own doing, not the user refusing the app, so none of the
      // nine may push it towards being treated as a spammer
      expect(dappsCtrl.shouldOfferToSilenceDapp(MOCK_SESSION.id)).toBe(false)
    })

    test('a message and a transaction fired at once do not hold each other up', async () => {
      const { controller } = await prepareTest(true)
      const [transaction, message] = makeRejectMocks(2)

      await Promise.all([
        sendTransaction(controller, transaction!),
        signTypedData(controller, message!)
      ])

      expect(controller.userRequests.filter((r) => r.kind === 'calls')).toHaveLength(1)
      expect(controller.userRequests.filter((r) => r.kind === 'typedMessage')).toHaveLength(1)
      expect(transaction!.reject).not.toHaveBeenCalled()
      expect(message!.reject).not.toHaveBeenCalled()

      const callsRequest = controller.userRequests.find(
        (r) => r.kind === 'calls'
      ) as CallsUserRequest
      callsRequest.signAccountOp.destroy()
    })

    test('one request that cannot be prepared does not abandon the others', async () => {
      const { restore } = suppressConsole()
      const { controller, accountsCtrl, getCallsRequest } = await prepareTest()
      const unfetchable = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 10n })
      const fine = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 1n })
      const rejectUnfetchable = jest.fn()
      const rejectFine = jest.fn()
      unfetchable.dappPromises[0]!.reject = rejectUnfetchable
      fine.dappPromises[0]!.reject = rejectFine

      // No cached state to fall back on and nothing to fetch, so this one cannot be prepared
      delete accountsCtrl.accountStates[ACCOUNT_ADDR]!['10']
      jest.spyOn(accountsCtrl, 'updateAccountState').mockResolvedValue(undefined)

      await controller.addUserRequests([unfetchable, fine])

      // Abandoning the rest of the batch would leave their apps waiting on promises nobody
      // will ever settle
      expect(controller.userRequests.map((r) => r.id)).toEqual([fine.id])
      expect(rejectUnfetchable).toHaveBeenCalled()
      expect(rejectFine).not.toHaveBeenCalled()

      unfetchable.signAccountOp.destroy()
      fine.signAccountOp.destroy()
      restore()
    })

    test('an empty transaction to the account itself joins the batch it already has', async () => {
      const { controller } = await prepareTest(true)
      const [transfer, emptyToSelf] = makeRejectMocks(2) as [
        { id: string; reject: jest.Mock },
        { id: string; reject: jest.Mock }
      ]

      await sendTransaction(controller, transfer)
      const [existingBatch] = controller.userRequests.filter(
        (r) => r.kind === 'calls'
      ) as CallsUserRequest[]
      const destroyExistingBatch = jest.spyOn(existingBatch!.signAccountOp, 'destroy')

      // Looks like a Safe cancellation, which only Safe accounts keep apart from the batch
      await sendTransaction(controller, emptyToSelf, MOCK_SESSION, { to: FROM })

      const callsRequests = controller.userRequests.filter((r) => r.kind === 'calls')
      expect(callsRequests).toEqual([existingBatch])
      expect(existingBatch!.signAccountOp.accountOp.calls).toHaveLength(2)
      expect(existingBatch!.dappPromises.map((p) => p.id)).toEqual([transfer.id, emptyToSelf.id])
      expect(destroyExistingBatch).not.toHaveBeenCalled()

      destroyExistingBatch.mockRestore()
      existingBatch!.signAccountOp.destroy()
    })

    const OTHER_ACCOUNT_ADDR = accounts[0]!.addr

    type TestContext = Awaited<ReturnType<typeof prepareTest>>

    const sendTransactionFromOtherAccount = (
      controller: TestContext['controller'],
      dappPromise: { id: string; reject: (err: any) => void }
    ) => sendTransaction(controller, dappPromise, MOCK_SESSION, { from: OTHER_ACCOUNT_ADDR })

    const selectAccount = ({ accountsCtrl, selectedAccountCtrl }: TestContext, addr: string) =>
      selectedAccountCtrl.select({ account: accountsCtrl.accounts.find((a) => a.addr === addr)! })

    const getSwitchAccountRequests = (controller: TestContext['controller']) =>
      controller.userRequests.filter((r) => r.kind === 'switchAccount')

    /** What the switch screen does once the user agrees to switch. */
    const acceptAccountSwitch = async (context: TestContext) => {
      const [switchAccountRequest] = getSwitchAccountRequests(context.controller)
      expect(switchAccountRequest).toBeDefined()

      await selectAccount(context, OTHER_ACCOUNT_ADDR)
      await context.controller.resolveUserRequest(null, switchAccountRequest!.id)
    }

    describe('transactions for an account that is not selected', () => {
      const getOtherAccountBatches = (controller: TestContext['controller']) =>
        controller.userRequests.filter(
          (r) => r.kind === 'calls' && r.meta.accountAddr === OTHER_ACCOUNT_ADDR
        ) as CallsUserRequest[]

      /** Leaves the other account with a batch of one transaction and goes back to the selected one. */
      const seedOtherAccountBatch = async (
        context: TestContext,
        dappPromise: { id: string; reject: (err: any) => void }
      ) => {
        await selectAccount(context, OTHER_ACCOUNT_ADDR)
        await sendTransactionFromOtherAccount(context.controller, dappPromise)
        await selectAccount(context, ACCOUNT_ADDR)

        const [seededBatch] = getOtherAccountBatches(context.controller)
        expect(seededBatch?.signAccountOp.accountOp.calls).toHaveLength(1)

        return seededBatch!
      }

      test('asks to switch accounts before adding to a batch the other account already has', async () => {
        const context = await prepareTest(true)
        const { controller } = context
        const [seeded, incoming] = makeRejectMocks(2) as [
          { id: string; reject: jest.Mock },
          { id: string; reject: jest.Mock }
        ]
        const seededBatch = await seedOtherAccountBatch(context, seeded)

        await sendTransactionFromOtherAccount(controller, incoming)

        const switchAccountRequests = getSwitchAccountRequests(controller)
        expect(switchAccountRequests).toHaveLength(1)
        expect(switchAccountRequests[0]!.meta.switchToAccountAddr).toBe(OTHER_ACCOUNT_ADDR)
        expect(controller.currentUserRequest?.id).toBe(switchAccountRequests[0]!.id)

        // Nothing joins the batch of an account the user isn't looking at
        expect(seededBatch.signAccountOp.accountOp.calls).toHaveLength(1)
        expect(seededBatch.dappPromises.map((p) => p.id)).toEqual([seeded.id])
        expect(incoming.reject).not.toHaveBeenCalled()

        seededBatch.signAccountOp.destroy()
      })

      test('adds the transaction to the batch the other account already has once the user switches', async () => {
        const context = await prepareTest(true)
        const { controller } = context
        const [seeded, incoming] = makeRejectMocks(2) as [
          { id: string; reject: jest.Mock },
          { id: string; reject: jest.Mock }
        ]
        const seededBatch = await seedOtherAccountBatch(context, seeded)

        await sendTransactionFromOtherAccount(controller, incoming)
        await acceptAccountSwitch(context)

        const otherAccountBatches = getOtherAccountBatches(controller)
        expect(otherAccountBatches).toHaveLength(1)
        // The batch is added to, not replaced - replacing it would drop the calls it already had
        expect(otherAccountBatches[0]).toBe(seededBatch)
        expect(seededBatch.signAccountOp.accountOp.calls).toHaveLength(2)
        expect(seededBatch.dappPromises.map((p) => p.id)).toEqual([seeded.id, incoming.id])
        expect(getSwitchAccountRequests(controller)).toHaveLength(0)
        expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(0)
        expect(seeded.reject).not.toHaveBeenCalled()
        expect(incoming.reject).not.toHaveBeenCalled()

        seededBatch.signAccountOp.destroy()
      })

      test('refusing the switch turns away only the new transaction', async () => {
        const context = await prepareTest(true)
        const { controller } = context
        const [seeded, incoming] = makeRejectMocks(2) as [
          { id: string; reject: jest.Mock },
          { id: string; reject: jest.Mock }
        ]
        const seededBatch = await seedOtherAccountBatch(context, seeded)
        const destroySeededBatch = jest.spyOn(seededBatch.signAccountOp, 'destroy')

        await sendTransactionFromOtherAccount(controller, incoming)
        await controller.rejectUserRequests('User rejected', [
          getSwitchAccountRequests(controller)[0]!.id
        ])

        expect(incoming.reject).toHaveBeenCalledTimes(1)
        expect(seeded.reject).not.toHaveBeenCalled()
        expect(destroySeededBatch).not.toHaveBeenCalled()
        expect(getOtherAccountBatches(controller)).toEqual([seededBatch])
        expect(seededBatch.signAccountOp.accountOp.calls).toHaveLength(1)
        expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(0)

        destroySeededBatch.mockRestore()
        seededBatch.signAccountOp.destroy()
      })

      test('transactions sent one after another end up in one batch once the user switches', async () => {
        const context = await prepareTest(true)
        const { controller } = context
        const [first, second] = makeRejectMocks(2) as [
          { id: string; reject: jest.Mock },
          { id: string; reject: jest.Mock }
        ]

        await sendTransactionFromOtherAccount(controller, first)
        await sendTransactionFromOtherAccount(controller, second)
        await acceptAccountSwitch(context)

        const otherAccountBatches = getOtherAccountBatches(controller)
        expect(otherAccountBatches).toHaveLength(1)
        expect(otherAccountBatches[0]!.signAccountOp.accountOp.calls).toHaveLength(2)
        expect(otherAccountBatches[0]!.dappPromises.map((p) => p.id)).toEqual([first.id, second.id])
        expect(getSwitchAccountRequests(controller)).toHaveLength(0)
        expect(first.reject).not.toHaveBeenCalled()
        expect(second.reject).not.toHaveBeenCalled()

        otherAccountBatches[0]!.signAccountOp.destroy()
      })

      test('prepares the transaction with the onchain state of the account it is from', async () => {
        const context = await prepareTest(true)
        const getOrFetchAccountOnChainState = jest.spyOn(
          context.accountsCtrl,
          'getOrFetchAccountOnChainState'
        )

        await sendTransactionFromOtherAccount(context.controller, makeRejectMocks(1)[0]!)

        expect(getOrFetchAccountOnChainState.mock.calls.map(([addr]) => addr)).toEqual([
          OTHER_ACCOUNT_ADDR
        ])
      })

      test('turns away a transaction from an account that is not in the wallet', async () => {
        const { restore } = suppressConsole()
        const { controller } = await prepareTest(true)
        const [unknownAccountPromise] = makeRejectMocks(1)

        await expect(
          sendTransaction(controller, unknownAccountPromise!, MOCK_SESSION, {
            from: Wallet.createRandom().address
          })
        ).rejects.toMatchObject({ code: errorCodes.provider.unauthorized })

        expect(controller.userRequests).toHaveLength(0)
        expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(0)
        restore()
      })

      test('answers an app connected only to the selected account as if the other one is not in the wallet', async () => {
        const { restore } = suppressConsole()
        const { controller, dappsCtrl } = await prepareTest(true)
        jest.spyOn(dappsCtrl, 'getDapp').mockReturnValue({
          ...TEST_DAPP,
          accountPreferences: {
            enabled: true,
            selectedAccount: ACCOUNT_ADDR,
            accounts: [ACCOUNT_ADDR]
          }
        })
        const [transaction, message] = makeRejectMocks(2)

        await expect(
          sendTransactionFromOtherAccount(controller, transaction!)
        ).rejects.toMatchObject({ code: errorCodes.provider.unauthorized })
        await expect(
          controller.build({
            type: 'dappRequest',
            params: {
              request: {
                method: 'personal_sign',
                params: ['0x48656c6c6f', OTHER_ACCOUNT_ADDR],
                session: MOCK_SESSION
              },
              dappPromise: { resolve: () => {}, session: MOCK_SESSION, ...message! }
            }
          })
        ).rejects.toMatchObject({ code: errorCodes.provider.unauthorized })

        expect(controller.userRequests).toHaveLength(0)
        expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(0)
        restore()
      })

      test('turns away too many transactions for another account before asking to switch', async () => {
        const { restore } = suppressConsole()
        const { controller } = await prepareTest(true)
        const reject = jest.fn()

        await controller.build({
          type: 'dappRequest',
          params: {
            request: {
              method: 'wallet_sendCalls',
              params: [
                {
                  from: OTHER_ACCOUNT_ADDR,
                  chainId: '0x1',
                  calls: Array.from({ length: MAX_DAPP_CALLS_PER_REQUEST + 1 }, () => ({
                    to: TO,
                    value: '0x0',
                    data: '0x'
                  }))
                }
              ],
              session: MOCK_SESSION
            },
            dappPromise: { id: 'too-many', resolve: () => {}, reject, session: MOCK_SESSION }
          }
        })

        expect(reject).toHaveBeenCalledWith(
          expect.objectContaining({ code: errorCodes.rpc.limitExceeded })
        )
        expect(getSwitchAccountRequests(controller)).toHaveLength(0)
        restore()
      })
    })

    describe('the request window when the user switches accounts', () => {
      const signMessageFromOtherAccount = (
        controller: TestContext['controller'],
        dappPromise: { id: string; reject: (err: any) => void }
      ) =>
        controller.build({
          type: 'dappRequest',
          params: {
            request: {
              method: 'personal_sign',
              params: ['0x48656c6c6f', OTHER_ACCOUNT_ADDR],
              session: MOCK_SESSION
            },
            dappPromise: { resolve: () => {}, session: MOCK_SESSION, ...dappPromise }
          }
        })

      test('shows the message in the same window once the user switches', async () => {
        const context = await prepareTest(true)
        const { controller, uiCtrl } = context
        const [message] = makeRejectMocks(1) as [{ id: string; reject: jest.Mock }]
        await signMessageFromOtherAccount(controller, message)
        const switchWindowId = controller.requestWindow.windowProps?.id
        expect(switchWindowId).toBeDefined()
        const sideEffects = watchSideEffects(uiCtrl)

        await acceptAccountSwitch(context)

        expect(message.reject).not.toHaveBeenCalled()
        expect(controller.currentUserRequest?.kind).toBe('message')
        expect(controller.currentUserRequest?.dappPromises.map((p) => p.id)).toEqual([message.id])
        // Going through a closed window on the way is what refused the message
        expect(sideEffects.closeCount()).toBe(0)
        expect(sideEffects.openCount()).toBe(0)
        expect(controller.requestWindow.windowProps?.id).toBe(switchWindowId)
      })

      test('shows the transaction in the same window once the user switches', async () => {
        const context = await prepareTest(true)
        const { controller, uiCtrl } = context
        const [transaction] = makeRejectMocks(1) as [{ id: string; reject: jest.Mock }]
        await sendTransactionFromOtherAccount(controller, transaction)
        const switchWindowId = controller.requestWindow.windowProps?.id
        expect(switchWindowId).toBeDefined()
        const sideEffects = watchSideEffects(uiCtrl)

        await acceptAccountSwitch(context)

        const batch = controller.currentUserRequest as CallsUserRequest
        expect(transaction.reject).not.toHaveBeenCalled()
        expect(batch.kind).toBe('calls')
        expect(batch.meta.accountAddr).toBe(OTHER_ACCOUNT_ADDR)
        expect(batch.dappPromises.map((p) => p.id)).toEqual([transaction.id])
        expect(sideEffects.closeCount()).toBe(0)
        expect(sideEffects.openCount()).toBe(0)
        expect(controller.requestWindow.windowProps?.id).toBe(switchWindowId)

        batch.signAccountOp.destroy()
      })

      test('refusing the switch closes the window and turns the message away', async () => {
        const context = await prepareTest(true)
        const { controller, uiCtrl } = context
        const [message] = makeRejectMocks(1) as [{ id: string; reject: jest.Mock }]
        await signMessageFromOtherAccount(controller, message)
        const sideEffects = watchSideEffects(uiCtrl)

        await controller.rejectUserRequests('User rejected', [
          getSwitchAccountRequests(controller)[0]!.id
        ])

        expect(message.reject).toHaveBeenCalledTimes(1)
        expect(controller.userRequests).toHaveLength(0)
        expect(controller.userRequestsWaitingAccountSwitch).toHaveLength(0)
        expect(controller.currentUserRequest).toBe(null)
        expect(sideEffects.closeCount()).toBe(1)
        expect(controller.requestWindow.windowProps).toBe(null)
      })
    })

    describe('for a disabled network', () => {
      const BASE_CHAIN_ID = 8453n

      /** Connects the app to Base and disables it, returning a switch that turns it back on */
      const prepareDisabledNetworkTest = async () => {
        const testCtx = await prepareTest(true)
        testCtx.dappsCtrl.updateDapp(MOCK_SESSION.id, { chainId: Number(BASE_CHAIN_ID) })
        const base = testCtx.networksCtrl.allNetworks.find((n) => n.chainId === BASE_CHAIN_ID)!
        base.disabled = true

        return {
          ...testCtx,
          enableNetwork: () => {
            base.disabled = false
          }
        }
      }

      test('holds a transaction behind a prompt and moves straight to it once the network is on', async () => {
        const { controller, uiCtrl, enableNetwork } = await prepareDisabledNetworkTest()
        const sideEffects = watchSideEffects(uiCtrl)
        const [promise] = makeRejectMocks(1)

        await sendTransaction(controller, promise!)

        // Nothing can be built for a disabled network, so only the prompt is there
        expect(controller.userRequests.map((r) => r.kind)).toEqual(['walletAddEthereumChain'])
        const prompt = controller.currentUserRequest!
        expect(prompt.kind).toBe('walletAddEthereumChain')
        expect(prompt.meta.hasNextRequest).toBe(true)
        expect(prompt.meta.params[0].chainId).toBe('0x2105')

        enableNetwork()
        await controller.resolveUserRequest(null, prompt.id)

        const [callsRequest] = controller.userRequests as CallsUserRequest[]
        expect(controller.userRequests).toHaveLength(1)
        expect(callsRequest!.meta.chainId).toBe(BASE_CHAIN_ID)
        expect(controller.currentUserRequest).toBe(callsRequest)
        // The view goes from the prompt to the transaction without closing on the way
        expect(sideEffects.openCount()).toBe(1)
        expect(sideEffects.closeCount()).toBe(0)
        expect(promise!.reject).not.toHaveBeenCalled()

        callsRequest!.signAccountOp.destroy()
      })

      test('holds requests arriving at once for the same network behind one prompt', async () => {
        const { controller, enableNetwork } = await prepareDisabledNetworkTest()
        const promises = makeRejectMocks(3)

        await Promise.all(promises.map((promise) => sendTransaction(controller, promise)))

        expect(controller.userRequests.map((r) => r.kind)).toEqual(['walletAddEthereumChain'])

        enableNetwork()
        await controller.resolveUserRequest(null, controller.currentUserRequest!.id)

        const [callsRequest] = controller.userRequests as CallsUserRequest[]
        expect(controller.userRequests).toHaveLength(1)
        // Built together, the way they would have been had the network been on
        expect(callsRequest!.signAccountOp.accountOp.calls).toHaveLength(3)
        expect(callsRequest!.dappPromises).toHaveLength(3)

        callsRequest!.signAccountOp.destroy()
      })

      test('builds the held requests on the network they were sent for, even after the app moves', async () => {
        const { controller, dappsCtrl, enableNetwork } = await prepareDisabledNetworkTest()
        const [txPromise, messagePromise, typedMessagePromise] = makeRejectMocks(3)

        await sendTransaction(controller, txPromise!)
        await controller.build({
          type: 'dappRequest',
          params: {
            request: {
              method: 'personal_sign',
              params: ['0x68656c6c6f', FROM],
              session: MOCK_SESSION
            },
            dappPromise: { resolve: () => {}, session: MOCK_SESSION, ...messagePromise! }
          }
        })
        await controller.build({
          type: 'dappRequest',
          params: {
            request: {
              method: 'eth_signTypedData_v4',
              params: [
                FROM,
                JSON.stringify({
                  ...TYPED_DATA,
                  domain: { ...TYPED_DATA.domain, chainId: Number(BASE_CHAIN_ID) }
                })
              ],
              session: MOCK_SESSION
            },
            dappPromise: { resolve: () => {}, session: MOCK_SESSION, ...typedMessagePromise! }
          }
        })
        const prompt = controller.currentUserRequest!

        // The app moves to Ethereum while the prompt for Base is open
        dappsCtrl.updateDapp(MOCK_SESSION.id, { chainId: 1 })
        enableNetwork()
        await controller.resolveUserRequest(null, prompt.id)

        const builtOn = controller.userRequests.map((r) => `${r.kind}:${String(r.meta.chainId)}`)
        expect(builtOn.sort()).toEqual(['calls:8453', 'message:8453', 'typedMessage:8453'])
        expect(typedMessagePromise!.reject).not.toHaveBeenCalled()

        controller.userRequests.forEach((r) => r.kind === 'calls' && r.signAccountOp.destroy())
      })

      test('rejects the held requests with the prompt, and prompts again for the next one', async () => {
        const { controller } = await prepareDisabledNetworkTest()
        const [rejected, next] = makeRejectMocks(2)

        await sendTransaction(controller, rejected!)
        await controller.rejectUserRequests('User rejected', [controller.currentUserRequest!.id])

        expect(rejected!.reject).toHaveBeenCalled()
        expect(controller.userRequests).toHaveLength(0)

        // Joining the rejected prompt would leave this one waiting forever
        await sendTransaction(controller, next!)
        expect(controller.userRequests.map((r) => r.kind)).toEqual(['walletAddEthereumChain'])
        expect(next!.reject).not.toHaveBeenCalled()
      })

      test('rejects the held requests when the view closes, even with the network turned on', async () => {
        const { controller, enableNetwork } = await prepareDisabledNetworkTest()
        const [promise] = makeRejectMocks(1)

        await sendTransaction(controller, promise!)
        enableNetwork()
        await controller.closeRequestWindow()

        expect(promise!.reject).toHaveBeenCalled()
        expect(controller.userRequests).toHaveLength(0)
      })
    })
  })

  describe('app request spam', () => {
    const ACCOUNT_ADDR = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const OTHER_SESSION = new Session({ tabId: 2, url: 'https://other-dApp.com' })

    const buildDappRequest = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
      dappPromise: { resolve: () => void; reject: (err: any) => void }
    ) =>
      controller.build({
        type: 'dappRequest',
        params: {
          request: {
            method: 'personal_sign',
            params: ['0x48656c6c6f', ACCOUNT_ADDR],
            session: MOCK_SESSION
          },
          dappPromise: { id: 'testID', session: MOCK_SESSION, ...dappPromise }
        }
      })

    test("counts one rejection however many of the app's requests it clears", async () => {
      const { controller, dappsCtrl, getCallsRequest } = await prepareTest()
      const first = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 1n })
      const second = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 10n })
      first.id = 'first-request'
      second.id = 'second-request'
      controller.userRequests = [first, second]

      // What closing the request window does - one user action, two requests from one app
      await controller.rejectUserRequests('User rejected', [first.id, second.id])

      expect(dappsCtrl.shouldOfferToSilenceDapp(MOCK_SESSION.id)).toBe(false)
    })

    test('counts a rejection against every app with something in a shared batch', async () => {
      const { controller, dappsCtrl, getCallsRequest } = await prepareTest()
      const request = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 1n })
      request.dappPromises = [
        { id: 'a', resolve: () => {}, reject: () => {}, session: MOCK_SESSION, meta: {} },
        { id: 'b', resolve: () => {}, reject: () => {}, session: OTHER_SESSION, meta: {} }
      ]
      controller.userRequests = [request]

      await controller.rejectUserRequests('User rejected', [request.id])
      await controller.addUserRequests([request])
      await controller.rejectUserRequests('User rejected', [request.id])

      expect(dappsCtrl.shouldOfferToSilenceDapp(MOCK_SESSION.id)).toBe(true)
      expect(dappsCtrl.shouldOfferToSilenceDapp(OTHER_SESSION.id)).toBe(true)
    })

    test('does not count a rejection the wallet made on its own behalf', async () => {
      const { controller, dappsCtrl, getCallsRequest } = await prepareTest()
      const first = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 1n })
      const second = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 10n })
      first.id = 'first-request'
      second.id = 'second-request'
      controller.userRequests = [first, second]

      await controller.rejectUserRequests('Superseded', [first.id], { isUserInitiated: false })
      await controller.rejectUserRequests('Superseded', [second.id], { isUserInitiated: false })

      expect(dappsCtrl.shouldOfferToSilenceDapp(MOCK_SESSION.id)).toBe(false)
    })

    test('does not count the requests the wallet drops when it closes the view itself', async () => {
      const { controller, dappsCtrl } = await prepareTest()
      await dappsCtrl.addDapp(TEST_DAPP)

      // Twice, because one rejection is never enough to offer silencing anyway
      for (let i = 0; i < DAPP_REJECTS_BEFORE_OFFERING_SILENCE; i++) {
        await buildDappRequest(controller, { resolve: () => {}, reject: () => {} })
        // What `selectAccount` does - the user acted on the wallet, not on the app

        await controller.closeRequestWindow({ isUserInitiated: false })
      }

      expect(dappsCtrl.shouldOfferToSilenceDapp(MOCK_SESSION.id)).toBe(false)

      // The same close, but this time it really is the user turning the app away
      for (let i = 0; i < DAPP_REJECTS_BEFORE_OFFERING_SILENCE; i++) {
        await buildDappRequest(controller, { resolve: () => {}, reject: () => {} })

        await controller.closeRequestWindow()
      }

      expect(dappsCtrl.shouldOfferToSilenceDapp(MOCK_SESSION.id)).toBe(true)
    })

    test('one approved request clears what was held against the app', async () => {
      const { controller, dappsCtrl, getCallsRequest } = await prepareTest()
      const rejected = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 1n })
      const resolved = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 10n })
      rejected.id = 'rejected-request'
      resolved.id = 'resolved-request'
      controller.userRequests = [rejected, resolved]

      await controller.rejectUserRequests('User rejected', [rejected.id])
      await controller.resolveUserRequest(null, resolved.id)

      expect(dappsCtrl.shouldOfferToSilenceDapp(MOCK_SESSION.id)).toBe(false)
    })

    test("reports how many of the app's requests are queued behind the open one", async () => {
      const { controller, getCallsRequest } = await prepareTest()
      const first = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 1n })
      const second = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 10n })
      first.id = 'first-request'
      second.id = 'second-request'
      controller.userRequests = [first, second]
      await controller.setCurrentUserRequestById(first.id, { skipFocus: true })

      expect(controller.currentRequestRejectOptions).toEqual({
        dappRequestsCount: 2,
        canSilenceDapp: false
      })

      first.signAccountOp.destroy()
      second.signAccountOp.destroy()
    })

    test('has no reject options for a request the wallet raised itself', async () => {
      const { controller, getCallsRequest } = await prepareTest()
      const request = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 1n })
      request.dappPromises = []
      controller.userRequests = [request]
      await controller.setCurrentUserRequestById(request.id, { skipFocus: true })

      expect(controller.currentRequestRejectOptions).toBe(null)

      request.signAccountOp.destroy()
    })

    test("rejecting everything from the app leaves another app's request alone", async () => {
      const { controller, getCallsRequest } = await prepareTest()
      const fromDapp = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 1n })
      const fromOtherDapp = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 10n })
      fromDapp.id = 'from-dapp'
      fromOtherDapp.id = 'from-other-dapp'
      fromOtherDapp.dappPromises = [
        { id: 'b', resolve: () => {}, reject: () => {}, session: OTHER_SESSION, meta: {} }
      ]
      controller.userRequests = [fromDapp, fromOtherDapp]
      await controller.setCurrentUserRequestById(fromDapp.id, { skipFocus: true })

      await controller.rejectAllRequestsFromCurrentDapp('User rejected')

      expect(controller.userRequests.map((r) => r.id)).toEqual(['from-other-dapp'])

      fromOtherDapp.signAccountOp.destroy()
    })

    test('silencing turns away what the app sends next, without an error toast', async () => {
      const { controller, dappsCtrl, event, getCallsRequest } = await prepareTest()
      await dappsCtrl.addDapp(TEST_DAPP)
      const request = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 1n })
      controller.userRequests = [request]
      await controller.setCurrentUserRequestById(request.id, { skipFocus: true })

      await controller.rejectAllRequestsFromCurrentDapp('User rejected', {
        shouldSilenceDapp: true
      })
      expect(dappsCtrl.isDappSilenced(MOCK_SESSION.id)).toBe(true)

      const errorMock = jest.fn()
      event.on('error', errorMock)
      const rejectMock = jest.fn()
      await buildDappRequest(controller, { resolve: () => {}, reject: rejectMock })

      expect(rejectMock).toHaveBeenCalled()
      expect(errorMock).not.toHaveBeenCalled()
      expect(controller.userRequests).toHaveLength(0)
    })

    test('lets the app through again once it has not been silenced for a minute', async () => {
      const { controller, dappsCtrl, getCallsRequest } = await prepareTest()
      await dappsCtrl.addDapp(TEST_DAPP)
      const request = await getCallsRequest({ addr: ACCOUNT_ADDR, chainId: 1n })
      controller.userRequests = [request]
      await controller.setCurrentUserRequestById(request.id, { skipFocus: true })

      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(NOW)
      await controller.rejectAllRequestsFromCurrentDapp('User rejected', {
        shouldSilenceDapp: true
      })

      nowSpy.mockReturnValue(NOW + DAPP_SILENCE_DURATION)
      expect(dappsCtrl.isDappSilenced(MOCK_SESSION.id)).toBe(false)

      const rejectMock = jest.fn()
      await buildDappRequest(controller, { resolve: () => {}, reject: rejectMock })

      expect(rejectMock).not.toHaveBeenCalled()
      expect(controller.userRequests.some((r) => r.kind === 'message')).toBe(true)

      nowSpy.mockRestore()
    })
  })

  describe('call data and "to" field validation', () => {
    const FROM = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
    const VALID_TO = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

    const buildEthSendTx = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
      txParams: { from: string; to?: string; value?: string; data?: string } & Record<
        string,
        unknown
      >
    ) =>
      controller.build({
        type: 'dappRequest',
        params: {
          request: {
            method: 'eth_sendTransaction',
            params: [txParams],
            session: MOCK_SESSION
          },
          dappPromise: {
            id: 'testID',
            resolve: () => {},
            reject: () => {},
            session: MOCK_SESSION
          }
        }
      })

    const buildWalletSendCalls = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
      calls: ({ to?: string; value?: string; data?: string } & Record<string, unknown>)[]
    ) =>
      controller.build({
        type: 'dappRequest',
        params: {
          request: {
            method: 'wallet_sendCalls',
            params: [{ from: FROM, chainId: '0x1', calls }],
            session: MOCK_SESSION
          },
          dappPromise: {
            id: 'testID',
            resolve: () => {},
            reject: () => {},
            session: MOCK_SESSION
          }
        }
      })

    test('rejects eth_sendTransaction with odd-length hex data', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(true)

      await expect(
        buildEthSendTx(controller, { from: FROM, to: VALID_TO, value: '0x0', data: '0x1' })
      ).rejects.toThrow('A call has uneven number of character in the hex data.')
      restore()
    })

    test('rejects eth_sendTransaction with non-hex data (even length, no 0x prefix)', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(true)

      // Even length so it passes the odd-length check; no 0x prefix so isHex returns false
      await expect(
        buildEthSendTx(controller, { from: FROM, to: VALID_TO, value: '0x0', data: 'aabbccdd' })
      ).rejects.toThrow('A call has invalid data.')
      restore()
    })

    test('rejects eth_sendTransaction with invalid "to" address', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(true)

      await expect(
        buildEthSendTx(controller, { from: FROM, to: 'not-an-address', value: '0x0' })
      ).rejects.toThrow('A call has invalid "to" field ')
      restore()
    })

    test('accepts eth_sendTransaction without a "to" field (contract deployment)', async () => {
      const { controller } = await prepareTest(true)

      await expect(
        buildEthSendTx(controller, { from: FROM, value: '0x0', data: '0x6080604052' })
      ).resolves.toBeUndefined()
    })

    test('accepts eth_sendTransaction without a data field', async () => {
      const { controller } = await prepareTest(true)

      await expect(
        buildEthSendTx(controller, { from: FROM, to: VALID_TO, value: '0x0' })
      ).resolves.toBeUndefined()
    })

    describe('internal call fields a dApp must not be able to set', () => {
      const INTERNAL_FIELDS = {
        fullVisualization: [{ type: 'action', content: 'Sign In with Ethereum' }],
        isFallback: false,
        warnings: [{ content: 'fake', code: 'fake' }],
        status: 'rejected',
        txnId: '0x1234',
        activeRouteId: 'some-route',
        recipientDomain: 'vitalik.eth',
        validationError: 'fake',
        gas: '0x5208'
      }
      const getBuiltCalls = (controller: Awaited<ReturnType<typeof prepareTest>>['controller']) =>
        controller.userRequests.flatMap((r) =>
          r.kind === 'calls' ? r.signAccountOp.accountOp.calls : []
        )

      test('eth_sendTransaction keeps only to, data and value', async () => {
        const { controller } = await prepareTest(true)

        await buildEthSendTx(controller, {
          from: FROM,
          to: VALID_TO,
          value: '0x1',
          data: '0xABCD',
          ...INTERNAL_FIELDS
        })

        const [call] = getBuiltCalls(controller)
        expect(call).toBeDefined()
        expect(call).toMatchObject({ to: VALID_TO, value: 1n, data: '0xabcd' })
        Object.keys(INTERNAL_FIELDS).forEach((field) => expect(call).not.toHaveProperty(field))
        expect(call).not.toHaveProperty('from')
      })

      test('wallet_sendCalls keeps only to, data and value', async () => {
        const { controller } = await prepareTest(true)

        await buildWalletSendCalls(controller, [
          { to: VALID_TO, value: '0x1', data: '0xabcd', ...INTERNAL_FIELDS }
        ])

        const [call] = getBuiltCalls(controller)
        expect(call).toBeDefined()
        expect(call).toMatchObject({ to: VALID_TO, value: 1n, data: '0xabcd' })
        Object.keys(INTERNAL_FIELDS).forEach((field) => expect(call).not.toHaveProperty(field))
      })
    })

    test('rejects wallet_sendCalls when any call has odd-length hex data', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(true)

      await expect(
        buildWalletSendCalls(controller, [
          { to: VALID_TO, value: '0x0', data: '0x1234' },
          { to: VALID_TO, value: '0x0', data: '0x1' }
        ])
      ).rejects.toThrow('A call has uneven number of character in the hex data.')
      restore()
    })

    test('rejects wallet_sendCalls when any call has an invalid "to" address', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(true)

      await expect(
        buildWalletSendCalls(controller, [
          { to: VALID_TO, value: '0x0' },
          { to: 'bad-address', value: '0x0' }
        ])
      ).rejects.toThrow('A call has invalid "to" field ')
      restore()
    })

    test('accepts wallet_sendCalls where a call omits "to" (contract deployment within batch)', async () => {
      const { controller } = await prepareTest(true)

      await expect(
        buildWalletSendCalls(controller, [
          { to: VALID_TO, value: '0x0' },
          { value: '0x0', data: '0x6080604052' }
        ])
      ).resolves.toBeUndefined()
    })
  })

  describe('eth_signTypedData_v4 typed data validation', () => {
    const FROM = '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'

    const VALID_TYPED_DATA = {
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' }
        ],
        Mail: [
          { name: 'from', type: 'address' },
          { name: 'to', type: 'address' },
          { name: 'contents', type: 'string' }
        ]
      },
      primaryType: 'Mail',
      domain: { name: 'Test Mail', version: '1', chainId: 1 },
      message: {
        from: '0xa07D75aacEFd11b425AF7181958F0F85c312f143',
        to: '0x6C0937c7a04487573673a47F22E4Af9e96b91ecd',
        contents: 'Hello!'
      }
    }

    const buildSignTypedDataRequest = (
      controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
      typedData: object,
      signerAddress: string = FROM
    ) =>
      controller.build({
        type: 'dappRequest',
        params: {
          request: {
            method: 'eth_signTypedData_v4',
            params: [signerAddress, JSON.stringify(typedData)],
            session: MOCK_SESSION
          },
          dappPromise: {
            id: 'testID',
            resolve: () => {},
            reject: () => {},
            session: MOCK_SESSION
          }
        }
      })

    test('rejects when primaryType is missing from types', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(true)
      const typedData = {
        ...VALID_TYPED_DATA,
        types: { EIP712Domain: VALID_TYPED_DATA.types.EIP712Domain }
      }
      await expect(buildSignTypedDataRequest(controller, typedData)).rejects.toThrow(
        'The primary data type is missing from the provided types'
      )
      restore()
    })

    test('rejects when message contents do not match the declared types', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(true)
      const typedData = {
        ...VALID_TYPED_DATA,
        message: {
          from: 'not-a-valid-address',
          to: '0x6C0937c7a04487573673a47F22E4Af9e96b91ecd',
          contents: 'Hello!'
        }
      }
      await expect(buildSignTypedDataRequest(controller, typedData)).rejects.toThrow(
        'The message contents did not match the provided types.'
      )
      restore()
    })

    test('accepts valid typed data and creates a typedMessage user request', async () => {
      const { controller } = await prepareTest(true)
      await expect(buildSignTypedDataRequest(controller, VALID_TYPED_DATA)).resolves.toBeUndefined()
      expect(controller.userRequests.length).toBe(1)
      expect(controller.userRequests[0]!.kind).toBe('typedMessage')
    })

    test('rejects when domain.chainId does not match the current network chainId', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(true)
      const typedData = {
        ...VALID_TYPED_DATA,
        domain: { ...VALID_TYPED_DATA.domain, chainId: 999 }
      }
      await expect(buildSignTypedDataRequest(controller, typedData)).rejects.toThrow(
        'The domain chainId (999) does not match the current network chainId (1)'
      )
      restore()
    })

    test('replaces domain.chainId with current network chainId when domain.chainId is 0', async () => {
      const { controller } = await prepareTest(true)
      const typedData = {
        ...VALID_TYPED_DATA,
        domain: { ...VALID_TYPED_DATA.domain, chainId: 0 }
      }
      await expect(buildSignTypedDataRequest(controller, typedData)).resolves.toBeUndefined()
      expect(controller.userRequests.length).toBe(1)
      const req = controller.userRequests[0]! as any
      expect(req.meta.params.domain.chainId).toBe(1n)
    })

    test('accepts typed data with no domain.chainId regardless of current network', async () => {
      const { controller } = await prepareTest(true)
      const typedData = {
        ...VALID_TYPED_DATA,
        types: {
          ...VALID_TYPED_DATA.types,
          EIP712Domain: VALID_TYPED_DATA.types.EIP712Domain.filter((f) => f.name !== 'chainId')
        },
        domain: { name: VALID_TYPED_DATA.domain.name, version: VALID_TYPED_DATA.domain.version }
      }
      await expect(buildSignTypedDataRequest(controller, typedData)).resolves.toBeUndefined()
      expect(controller.userRequests.length).toBe(1)
      const req = controller.userRequests[0]! as any
      expect(req.kind).toBe('typedMessage')
      expect(req.meta.params.domain.chainId).toBe(1n)
    })

    const SELECTED_ACCOUNT = FROM
    const OTHER_ACCOUNT = '0xa07D75aacEFd11b425AF7181958F0F85c312f143'

    const AMBIRE_OPERATION_TYPED_DATA = {
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
          { name: 'verifyingContract', type: 'address' },
          { name: 'salt', type: 'bytes32' }
        ],
        AmbireOperation: [
          { name: 'account', type: 'address' },
          { name: 'hash', type: 'bytes32' }
        ]
      },
      primaryType: 'AmbireOperation',
      domain: {
        name: 'Ambire',
        version: '1',
        chainId: 1,
        verifyingContract: SELECTED_ACCOUNT,
        salt: '0x0000000000000000000000000000000000000000000000000000000000000000'
      },
      message: {
        account: SELECTED_ACCOUNT,
        hash: '0x1111111111111111111111111111111111111111111111111111111111111111'
      }
    }

    test('rejects AmbireOperation typed data for the selected account', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(true)
      await expect(
        buildSignTypedDataRequest(controller, AMBIRE_OPERATION_TYPED_DATA, SELECTED_ACCOUNT)
      ).rejects.toThrow('Signing an AmbireOperation is not allowed')
      expect(controller.userRequests.length).toBe(0)
      restore()
    })

    test('rejects AmbireOperation typed data for a non-selected account', async () => {
      const { restore } = suppressConsole()
      const { controller } = await prepareTest(true)
      const otherAccountTypedData = {
        ...AMBIRE_OPERATION_TYPED_DATA,
        domain: {
          ...AMBIRE_OPERATION_TYPED_DATA.domain,
          verifyingContract: OTHER_ACCOUNT
        },
        message: {
          account: OTHER_ACCOUNT,
          hash: '0x1111111111111111111111111111111111111111111111111111111111111111'
        }
      }

      await expect(
        buildSignTypedDataRequest(controller, otherAccountTypedData, OTHER_ACCOUNT)
      ).rejects.toThrow('Signing an AmbireOperation is not allowed')
      expect(controller.userRequests.length).toBe(0)
      expect(controller.userRequestsWaitingAccountSwitch.length).toBe(0)
      restore()
    })
  })
})

describe('SIWE auto-login and signing authentication', () => {
  // A valid ERC-4361 message for the dapp behind MOCK_SESSION
  const SIWE_MESSAGE = [
    'test-dapp.com wants you to sign in with your Ethereum account:',
    '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
    '',
    'Sign in to the test dapp.',
    '',
    'URI: https://test-dapp.com',
    'Version: 1',
    'Chain ID: 1',
    'Nonce: 12345678',
    'Issued At: 2024-01-01T00:00:00.000Z'
  ].join('\n')

  const buildSiweRequest = async (
    controller: Awaited<ReturnType<typeof prepareTest>>['controller'],
    session = MOCK_SESSION,
    message = SIWE_MESSAGE
  ) => {
    const resolve = jest.fn()

    await controller.build({
      type: 'dappRequest',
      params: {
        request: {
          method: 'personal_sign',
          params: [message, '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'],
          session
        } as any,
        dappPromise: { id: 'testID', resolve, reject: () => {}, session }
      }
    })

    return resolve
  }

  test('does not sign on the user behalf for an app they have not confirmed for signing', async () => {
    const { controller, autoLoginCtrl } = await prepareTest(true, false, 'mobile-ios')

    jest.spyOn(autoLoginCtrl, 'getAutoLoginStatus').mockReturnValue('active')
    const autoLoginSpy = jest.spyOn(autoLoginCtrl, 'autoLogin')

    const resolve = await buildSiweRequest(controller)

    expect(autoLoginSpy).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
    // The request opens the sign message screen instead, which is where the confirmation is asked
    expect(controller.userRequests.length).toBe(1)
    expect(controller.userRequests[0]!.kind).toBe('siwe')

    jest.restoreAllMocks()
  })

  test('does not sign on the user behalf for an http origin, even with an active policy', async () => {
    const { controller, autoLoginCtrl } = await prepareTest(true, false, 'browser-webkit')
    const httpSession = new Session({ tabId: 1, url: 'http://test-dApp.com' })

    jest.spyOn(autoLoginCtrl, 'getAutoLoginStatus').mockReturnValue('active')
    const autoLoginSpy = jest
      .spyOn(autoLoginCtrl, 'autoLogin')
      .mockResolvedValue({ signature: '0xdeadbeef' } as any)

    const resolve = await buildSiweRequest(controller, httpSession)

    expect(autoLoginSpy).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
    expect(controller.userRequests.length).toBe(1)
    expect(controller.userRequests[0]!.kind).toBe('siwe')
    expect((controller.userRequests[0] as any).meta.params.autoLoginStatus).toBe('unsupported')
    expect((controller.userRequests[0] as any).meta.params.isAutoLoginEnabledByUser).toBe(false)

    jest.restoreAllMocks()
  })

  test('signs on the user behalf once they have confirmed for that app', async () => {
    const { controller, autoLoginCtrl, dappsCtrl } = await prepareTest(true, false, 'mobile-ios')

    dappsCtrl.updateDapp(MOCK_SESSION.id, { signingAuthenticated: true })

    jest.spyOn(autoLoginCtrl, 'getAutoLoginStatus').mockReturnValue('active')
    const autoLoginSpy = jest
      .spyOn(autoLoginCtrl, 'autoLogin')
      .mockResolvedValue({ signature: '0xdeadbeef' } as any)

    const resolve = await buildSiweRequest(controller)

    expect(autoLoginSpy).toHaveBeenCalled()
    expect(resolve).toHaveBeenCalledWith({ hash: '0xdeadbeef' })
    expect(controller.userRequests.length).toBe(0)

    jest.restoreAllMocks()
  })

  // The site of a WalletConnect app is the app's own claim, so only an app that WalletConnect
  // confirmed to be that site may use its auto-login
  test.each([['UNKNOWN'], ['INVALID'], ['SCAM'], [undefined]] as const)(
    'does not sign on the user behalf for a WalletConnect app not confirmed to be the site (%s)',
    async (wcOriginVerification) => {
      const { controller, autoLoginCtrl, dappsCtrl } = await prepareTest(true, false, 'mobile-ios')
      dappsCtrl.updateDapp(MOCK_SESSION.id, { signingAuthenticated: true })
      const wcSession = new Session({
        tabId: 1_000_001,
        url: 'https://test-dApp.com',
        wcTopic: 'wc-topic',
        wcOriginVerification
      })

      jest.spyOn(autoLoginCtrl, 'getAutoLoginStatus').mockReturnValue('active')
      const autoLoginSpy = jest
        .spyOn(autoLoginCtrl, 'autoLogin')
        .mockResolvedValue({ signature: '0xdeadbeef' } as any)

      const resolve = await buildSiweRequest(controller, wcSession)

      expect(autoLoginSpy).not.toHaveBeenCalled()
      expect(resolve).not.toHaveBeenCalled()
      expect(controller.userRequests.length).toBe(1)
      expect(controller.userRequests[0]!.kind).toBe('siwe')
      // Nor is it offered to turn auto-login on for the site it claims to be
      expect((controller.userRequests[0] as any).meta.params.autoLoginStatus).toBe('unsupported')
      expect((controller.userRequests[0] as any).meta.params.isAutoLoginEnabledByUser).toBe(false)

      jest.restoreAllMocks()
    }
  )

  test('signs on the user behalf for a WalletConnect app confirmed to be the site', async () => {
    const { controller, autoLoginCtrl, dappsCtrl } = await prepareTest(true, false, 'mobile-ios')
    dappsCtrl.updateDapp(MOCK_SESSION.id, { signingAuthenticated: true })
    const wcSession = new Session({
      tabId: 1_000_001,
      url: 'https://test-dApp.com',
      wcTopic: 'wc-topic',
      wcOriginVerification: 'VALID'
    })

    jest.spyOn(autoLoginCtrl, 'getAutoLoginStatus').mockReturnValue('active')
    const autoLoginSpy = jest
      .spyOn(autoLoginCtrl, 'autoLogin')
      .mockResolvedValue({ signature: '0xdeadbeef' } as any)

    const resolve = await buildSiweRequest(controller, wcSession)

    expect(autoLoginSpy).toHaveBeenCalled()
    expect(resolve).toHaveBeenCalledWith({ hash: '0xdeadbeef' })
    expect(controller.userRequests.length).toBe(0)

    jest.restoreAllMocks()
  })

  test('signs on the user behalf without a confirmation outside of mobile', async () => {
    const { controller, autoLoginCtrl } = await prepareTest(true, false, 'browser-webkit')

    jest.spyOn(autoLoginCtrl, 'getAutoLoginStatus').mockReturnValue('active')
    const autoLoginSpy = jest
      .spyOn(autoLoginCtrl, 'autoLogin')
      .mockResolvedValue({ signature: '0xdeadbeef' } as any)

    const resolve = await buildSiweRequest(controller)

    expect(autoLoginSpy).toHaveBeenCalled()
    expect(resolve).toHaveBeenCalledWith({ hash: '0xdeadbeef' })
    expect(controller.userRequests.length).toBe(0)

    jest.restoreAllMocks()
  })

  test.each([
    ['blacklisted', DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED],
    ['hosted on a suspicious platform', DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING]
  ])(
    'does not sign on the user behalf for an app that is %s, even with an active policy',
    async (_, bannerId) => {
      const { controller, autoLoginCtrl, dappsCtrl } = await prepareTest(
        true,
        false,
        'browser-webkit'
      )

      jest.spyOn(autoLoginCtrl, 'getAutoLoginStatus').mockReturnValue('active')
      const verificationBannerSpy = jest
        .spyOn(dappsCtrl, 'getDappVerificationBanner')
        .mockReturnValue({ id: bannerId, type: 'error', title: '', text: '' })
      const autoLoginSpy = jest
        .spyOn(autoLoginCtrl, 'autoLogin')
        .mockResolvedValue({ signature: '0xdeadbeef' } as any)

      const resolve = await buildSiweRequest(controller)

      // The verdict must be for the requesting page and its frame context, not some other app
      expect(verificationBannerSpy).toHaveBeenCalledWith([MOCK_SESSION.origin], {
        sessionId: MOCK_SESSION.sessionId
      })
      expect(autoLoginSpy).not.toHaveBeenCalled()
      expect(resolve).not.toHaveBeenCalled()
      // The request opens the sign message screen instead, where the warning is shown
      expect(controller.userRequests.length).toBe(1)
      expect(controller.userRequests[0]!.kind).toBe('siwe')

      jest.restoreAllMocks()
    }
  )

  test.each([
    ['still being verified', DAPP_VERIFICATION_BANNER_IDS.LOADING],
    ['not verified', DAPP_VERIFICATION_BANNER_IDS.FAILED_TO_GET_OR_UNKNOWN],
    ['not in the catalog', DAPP_VERIFICATION_BANNER_IDS.NOT_IN_CATALOG]
  ])('signs on the user behalf for an app that is %s', async (_, bannerId) => {
    const { controller, autoLoginCtrl, dappsCtrl } = await prepareTest(
      true,
      false,
      'browser-webkit'
    )

    jest.spyOn(autoLoginCtrl, 'getAutoLoginStatus').mockReturnValue('active')
    jest
      .spyOn(dappsCtrl, 'getDappVerificationBanner')
      .mockReturnValue({ id: bannerId, type: 'warning', title: '', text: '' })
    const autoLoginSpy = jest
      .spyOn(autoLoginCtrl, 'autoLogin')
      .mockResolvedValue({ signature: '0xdeadbeef' } as any)

    const resolve = await buildSiweRequest(controller)

    expect(autoLoginSpy).toHaveBeenCalled()
    expect(resolve).toHaveBeenCalledWith({ hash: '0xdeadbeef' })
    expect(controller.userRequests.length).toBe(0)

    jest.restoreAllMocks()
  })

  test('signs on the user behalf when the scam checker is turned off', async () => {
    const { controller, autoLoginCtrl, dappsCtrl } = await prepareTest(
      true,
      false,
      'browser-webkit'
    )

    jest.spyOn(autoLoginCtrl, 'getAutoLoginStatus').mockReturnValue('active')
    // A turned off scam checker reports no banner at all
    jest.spyOn(dappsCtrl, 'getDappVerificationBanner').mockReturnValue(null)
    const autoLoginSpy = jest
      .spyOn(autoLoginCtrl, 'autoLogin')
      .mockResolvedValue({ signature: '0xdeadbeef' } as any)

    const resolve = await buildSiweRequest(controller)

    expect(autoLoginSpy).toHaveBeenCalled()
    expect(resolve).toHaveBeenCalledWith({ hash: '0xdeadbeef' })

    jest.restoreAllMocks()
  })
})

describe('a request that arrives while the request window is closing', () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  /**
   * Mirrors the mobile request bottom sheet: opening and closing it animates, and once the close
   * animation ends `remove()` resolves and `windowRemoved` is emitted in the same tick, as the
   * controllers run in the same JS realm as the UI.
   */
  const mockMobileRequestSheet = (uiCtrl: Awaited<ReturnType<typeof prepareTest>>['uiCtrl']) => {
    const sheet = { isOpen: false }
    let nextWindowId = 100

    uiCtrl.window.open = async () => {
      await wait(20)
      sheet.isOpen = true
      return { id: nextWindowId++, focused: true } as any
    }
    uiCtrl.window.focus = async (windowProps: any) => windowProps
    uiCtrl.window.remove = async (winId: any) => {
      if (winId === 'popup') return

      await new Promise<void>((resolve) => {
        setTimeout(() => {
          sheet.isOpen = false
          resolve()
          uiCtrl.window.event.emit('windowRemoved', winId)
        }, 100)
      })
    }

    return sheet
  }

  test('shows a message the app asked to sign right after connecting, instead of rejecting it', async () => {
    const { controller, uiCtrl } = await prepareTest()
    const sheet = mockMobileRequestSheet(uiCtrl)

    await controller.addUserRequests([{ ...DAPP_CONNECT_REQUEST }])
    await controller.resolveUserRequest(null, DAPP_CONNECT_REQUEST.id)
    // The connect request is removed 300ms after it is resolved, which starts closing the sheet
    await wait(320)

    const rejectMessage = jest.fn()
    await controller.addUserRequests([makeMessageRequest('message-after-connect', rejectMessage)])
    await wait(300)

    expect(rejectMessage).not.toHaveBeenCalled()
    expect(controller.currentUserRequest?.id).toBe('message-after-connect')
    expect(sheet.isOpen).toBe(true)
  })
})

describe('dapp verification banners of the current request', () => {
  const BLACKLISTED_BANNER = {
    id: DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED,
    type: 'error' as const,
    title: 'Potentially harmful app',
    text: "This app didn't pass our safety check. Proceed at your own risk."
  }

  const makeDappRequest = (kind: UserRequest['kind'], session = MOCK_SESSION): UserRequest =>
    ({
      id: `${kind}-request`,
      kind,
      meta: { params: [] },
      dappPromises: [{ id: 'a', resolve: () => {}, reject: () => {}, session, meta: {} }]
    }) as unknown as UserRequest

  test.each([
    'walletAddEthereumChain',
    'walletWatchAsset',
    'ethGetEncryptionPublicKey',
    'ethDecrypt'
  ])('warns about a flagged app on a %s request', async (kind) => {
    const { controller, dappsCtrl } = await prepareTest()
    const getBanner = jest
      .spyOn(dappsCtrl, 'getDappVerificationBanner')
      .mockReturnValue(BLACKLISTED_BANNER)
    controller.currentUserRequest = makeDappRequest(kind as UserRequest['kind'])

    expect(controller.currentRequestDappVerificationBanners).toEqual([BLACKLISTED_BANNER])
    // Checks the page the request came from, so an embedded frame is judged by its context
    expect(getBanner).toHaveBeenCalledWith([MOCK_SESSION.origin], {
      includeDappNamesInText: false,
      sessionId: MOCK_SESSION.sessionId
    })
    expect(controller.toJSON().currentRequestDappVerificationBanners).toEqual([BLACKLISTED_BANNER])
  })

  test('leaves signing and connect requests to their own flows', async () => {
    const { controller, dappsCtrl } = await prepareTest()
    jest.spyOn(dappsCtrl, 'getDappVerificationBanner').mockReturnValue(BLACKLISTED_BANNER)

    controller.currentUserRequest = makeDappRequest('message')
    expect(controller.currentRequestDappVerificationBanners).toEqual([])

    controller.currentUserRequest = makeDappRequest('dappConnect')
    expect(controller.currentRequestDappVerificationBanners).toEqual([])
  })

  test('has no banners without a current request', async () => {
    const { controller, dappsCtrl } = await prepareTest()
    jest.spyOn(dappsCtrl, 'getDappVerificationBanner').mockReturnValue(BLACKLISTED_BANNER)
    controller.currentUserRequest = null

    expect(controller.currentRequestDappVerificationBanners).toEqual([])
  })

  test('has no banners when the request has no app behind it', async () => {
    const { controller, dappsCtrl } = await prepareTest()
    jest.spyOn(dappsCtrl, 'getDappVerificationBanner').mockReturnValue(BLACKLISTED_BANNER)
    controller.currentUserRequest = {
      ...makeDappRequest('walletWatchAsset'),
      dappPromises: []
    } as unknown as UserRequest

    expect(controller.currentRequestDappVerificationBanners).toEqual([])
  })

  test('skips the "not in catalog" banner, as on the sign message screen', async () => {
    const { controller, dappsCtrl } = await prepareTest()
    jest.spyOn(dappsCtrl, 'getDappVerificationBanner').mockReturnValue({
      id: DAPP_VERIFICATION_BANNER_IDS.NOT_IN_CATALOG,
      type: 'warning',
      text: 'Not in catalog'
    })
    controller.currentUserRequest = makeDappRequest('walletAddEthereumChain')

    expect(controller.currentRequestDappVerificationBanners).toEqual([])
  })

  test('has no banners when the app passes the check', async () => {
    const { controller, dappsCtrl } = await prepareTest()
    jest.spyOn(dappsCtrl, 'getDappVerificationBanner').mockReturnValue(null)
    controller.currentUserRequest = makeDappRequest('ethDecrypt')

    expect(controller.currentRequestDappVerificationBanners).toEqual([])
  })

  test('updates the screen when the verification of the app changes', async () => {
    const { controller, dappsCtrl } = await prepareTest()
    controller.currentUserRequest = makeDappRequest('walletWatchAsset')
    const onUpdate = jest.fn()
    const unsubscribe = controller.onUpdate(onUpdate)

    await dappsCtrl.addDapp(
      makeDapp({
        id: 'verification-update.com',
        name: 'Update',
        url: 'https://verification-update.com'
      })
    )
    unsubscribe()

    expect(onUpdate).toHaveBeenCalled()
  })

  test('does not re-emit for app updates while no such request is shown', async () => {
    const { controller, dappsCtrl } = await prepareTest()
    controller.currentUserRequest = makeDappRequest('dappConnect')
    const onUpdate = jest.fn()
    const unsubscribe = controller.onUpdate(onUpdate)

    await dappsCtrl.addDapp(
      makeDapp({
        id: 'verification-update.com',
        name: 'Update',
        url: 'https://verification-update.com'
      })
    )
    unsubscribe()

    expect(onUpdate).not.toHaveBeenCalled()
  })
})
