import { getAddress, Wallet, ZeroAddress } from 'ethers'

import { afterEach, describe, expect, jest, test } from '@jest/globals'

import {
  blacklistedDapp,
  customDapp,
  failedDapp,
  getDappRequestData,
  getDappVerificationTestDapps,
  loadingDapp,
  makeDapp,
  suspiciousHostingDapp,
  verifiedDapp
} from '../../../test/helpers/dapps'
import { suppressConsole } from '../../../test/helpers/console'
import { makeMainController } from '../../../test/helpers/mainController'
import { mockUiManager } from '../../../test/helpers/ui'
import { declareSupportedSchema } from '../../../test/mocks/erc7730Registry'
import { InternalSigner } from '../../../test/keystore'
import ExternalSignerError from '../../classes/ExternalSignerError'
import { Session } from '../../classes/session'
import { DEFAULT_ACCOUNT_LABEL } from '../../consts/account'
import { Account, AccountOnchainState, IAccountsController } from '../../interfaces/account'
import { DAPP_VERIFICATION_BANNER_IDS, IDappsController } from '../../interfaces/dapp'
import { Hex } from '../../interfaces/hex'
import { IInviteController } from '../../interfaces/invite'
import { IKeystoreController, Key } from '../../interfaces/keystore'
import { INetworksController } from '../../interfaces/network'
import { ADDRESS_CHECK_BANNER_IDS } from '../../interfaces/phishing'
import { IProvidersController } from '../../interfaces/provider'
import { ISafeController } from '../../interfaces/safe'
import { ISignMessageController } from '../../interfaces/signMessage'
import { Message } from '../../interfaces/userRequest'
import { Erc7730Registry } from '../../libs/humanizer/erc7730/types'
import { flattenHumanizerVisualizations } from '../../libs/humanizer/utils'
import * as safeLib from '../../libs/safe/safe'
import { Erc7730Controller } from '../erc7730/erc7730'
import { PhishingController } from '../phishing/phishing'
import { UiController } from '../ui/ui'
import { SignMessageController } from './signMessage'

const account: Account = {
  addr: '0x9188fdd757Df66B4F693D624Ed6A13a15Cf717D7',
  associatedKeys: ['0x9188fdd757Df66B4F693D624Ed6A13a15Cf717D7'],
  initialPrivileges: [
    [
      '0x9188fdd757Df66B4F693D624Ed6A13a15Cf717D7',
      '0x0000000000000000000000000000000000000000000000000000000000000001'
    ]
  ],
  creation: null,
  preferences: {
    label: DEFAULT_ACCOUNT_LABEL,
    pfp: '0x9188fdd757Df66B4F693D624Ed6A13a15Cf717D7'
  }
}

const messageToSign: Message = {
  fromRequestId: 1,
  content: { kind: 'message', message: '0x74657374' },
  accountAddr: account.addr,
  chainId: 1n,
  signature: null
}

const accountOnchainState: AccountOnchainState = {
  accountAddr: account.addr,
  isDeployed: true,
  eoaNonce: null,
  nonce: 0n,
  erc4337Nonce: 0n,
  associatedKeys: account.associatedKeys,
  importedAccountKeys: [],
  balance: 0n,
  isEOA: false,
  isErc4337Enabled: false,
  isErc4337Nonce: false,
  isV2: false,
  currentBlock: 0n,
  isSmarterEoa: false,
  delegatedContract: null,
  delegatedContractName: null,
  threshold: 1,
  safeVersion: null,
  updatedAt: 0
}

const createDeferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve
  })

  return { promise, resolve }
}

/**
 * Providers for the `Erc7730Controller` that hold its descriptor lookups until `releaseLookups` is
 * called, as it waits for the providers to load before looking anything up. They have no network,
 * so nothing is read from the chain.
 */
const makeHeldErc7730Providers = () => {
  const initialLoad = createDeferred<void>()
  const providers = { initialLoadPromise: initialLoad.promise, providers: {} }

  return {
    providers: providers as unknown as IProvidersController,
    releaseLookups: () => initialLoad.resolve()
  }
}

const createPermitTypedMessage = (): Message => ({
  fromRequestId: 2,
  accountAddr: account.addr,
  chainId: 1n,
  signature: null,
  content: {
    kind: 'typedMessage',
    domain: {
      name: 'USD Coin',
      chainId: 1,
      verifyingContract: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      version: '2'
    },
    types: {
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' }
      ]
    },
    primaryType: 'Permit',
    message: {
      owner: account.addr,
      spender: '0x0000000000000000000000000000000000000000',
      value: '133700',
      nonce: '0',
      deadline: '0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'
    }
  }
})

/**
 * `SignMessageController` gets its ERC-7730 descriptors only through `Erc7730Controller`, which
 * looks them up in the registry - so the tests give it a real one over a registry of their own.
 */
const { uiManager } = mockUiManager()
const uiCtrl = new UiController({ uiManager })

const makeErc7730Controller = (registry: Erc7730Registry, providers?: IProvidersController) =>
  new Erc7730Controller({
    registry: declareSupportedSchema(registry),
    providers,
    ui: uiCtrl
  })

describe('SignMessageController', () => {
  let signMessageController: ISignMessageController
  let keystoreCtrl: IKeystoreController
  let accountsCtrl: IAccountsController
  let networksCtrl: INetworksController
  let providersCtrl: IProvidersController
  let inviteCtrl: IInviteController
  let dappsCtrl: IDappsController

  beforeEach(() => {})
  beforeAll(async () => {
    const { mainCtrl } = await makeMainController(
      async (storageCtrl) => {
        await storageCtrl.set('accounts', [account])
        await storageCtrl.set('selectedAccount', account.addr)
        await storageCtrl.set('dappsV2', getDappVerificationTestDapps())
        await storageCtrl.set('lastDappsUpdateVersion', '1.0.0')
      },
      { skipAccountStateLoad: false, overrides: { keystoreSigners: { internal: InternalSigner } } }
    )
    keystoreCtrl = mainCtrl.keystore
    networksCtrl = mainCtrl.networks
    providersCtrl = mainCtrl.providers
    accountsCtrl = mainCtrl.accounts
    inviteCtrl = mainCtrl.invite
    dappsCtrl = mainCtrl.dapps
  })

  beforeEach(async () => {
    signMessageController = new SignMessageController(
      keystoreCtrl,
      providersCtrl,
      networksCtrl,
      accountsCtrl,
      {},
      inviteCtrl,
      undefined,
      dappsCtrl,
      undefined,
      'mobile-ios'
    )
  })

  test('should initialize with a valid message and then - reset', async () => {
    await signMessageController.init({ messageToSign })
    expect(signMessageController.isInitialized).toBeTruthy()
    expect(signMessageController.messageToSign).toEqual(messageToSign)

    signMessageController.reset()
    expect(signMessageController.isInitialized).toBeFalsy()
    expect(signMessageController.messageToSign).toBeNull()
    expect(signMessageController.signedMessage).toBeNull()
    expect(signMessageController.signingKeyType).toBeUndefined()
  })

  test('does not initialize after being reset while accounts are loading', async () => {
    const initialLoad = createDeferred<void>()
    const accountsController = {
      initialLoadPromise: initialLoad.promise,
      accounts: [account],
      getOrFetchAccountOnChainState: jest.fn()
    } as unknown as IAccountsController
    const controller = new SignMessageController(
      keystoreCtrl,
      providersCtrl,
      networksCtrl,
      accountsController,
      {},
      inviteCtrl
    )

    const initPromise = controller.init({ messageToSign })
    controller.reset()
    initialLoad.resolve(undefined)

    await expect(initPromise).resolves.toBeUndefined()
    expect(controller.isInitialized).toBeFalsy()
    expect(controller.messageToSign).toBeNull()
    expect(accountsController.getOrFetchAccountOnChainState).not.toHaveBeenCalled()
  })

  test('does not finish initialization after being reset while fetching account state', async () => {
    const accountState = createDeferred<AccountOnchainState | undefined>()
    const accountsController = {
      initialLoadPromise: Promise.resolve(),
      accounts: [account],
      getOrFetchAccountOnChainState: jest.fn(() => accountState.promise)
    } as unknown as IAccountsController
    const controller = new SignMessageController(
      keystoreCtrl,
      providersCtrl,
      networksCtrl,
      accountsController,
      {},
      inviteCtrl
    )

    const initPromise = controller.init({ messageToSign })
    await Promise.resolve()
    expect(accountsController.getOrFetchAccountOnChainState).toHaveBeenCalled()

    controller.reset()
    accountState.resolve(accountOnchainState)

    await expect(initPromise).resolves.toBeUndefined()
    expect(controller.isInitialized).toBeFalsy()
    expect(controller.messageToSign).toBeNull()
  })

  describe('cancelling the signing request', () => {
    test('works before anything was signed', () => {
      expect(signMessageController.signingKeyType).toBeUndefined()

      expect(() => signMessageController.cancelSignReq()).not.toThrow()
      expect(signMessageController.statuses.sign).toBe('INITIAL')
    })

    describe('while the device is signing', () => {
      const signingKey = { addr: account.addr, type: 'internal' as const }
      const deviceSignature = `0x${'11'.repeat(65)}`

      /**
       * A hardware wallet signer whose device answers when the test says so. Its cleanup does
       * what the device does when the request is cancelled, if `rejectOnCleanup` is set.
       */
      const mockDeviceSigner = ({ rejectOnCleanup }: { rejectOnCleanup: boolean }) => {
        const signingStarted = createDeferred<void>()
        let resolveRequest: (signature: string) => void = () => {}
        let rejectRequest: (error: Error) => void = () => {}
        const mockSigner = {
          signMessage: jest.fn<() => Promise<string>>().mockImplementationOnce(
            () =>
              new Promise<string>((resolve, reject) => {
                resolveRequest = resolve
                rejectRequest = reject
                signingStarted.resolve()
              })
          ),
          signingCleanup: jest.fn(async () => {
            if (rejectOnCleanup) rejectRequest(new Error('Operation cancelled by user'))
          }),
          key: { ...signingKey, dedicatedToOneSA: true, meta: {} }
        }
        // @ts-expect-error mocked signer shape
        jest.spyOn(keystoreCtrl, 'getSigner').mockResolvedValue(mockSigner)
        // A plain EOA: the signature is used as it is, without verifying it on chain
        jest.spyOn(accountsCtrl, 'getOrFetchAccountOnChainState').mockResolvedValue({
          ...accountOnchainState,
          isEOA: true,
          importedAccountKeys: [mockSigner.key]
        } as AccountOnchainState)

        return {
          mockSigner,
          signingStarted: signingStarted.promise,
          approveOnDevice: (signature: string) => resolveRequest(signature),
          rejectOnDevice: (error: Error) => rejectRequest(error)
        }
      }

      /** The errors the user sees as a toast, without the ones only reported */
      const shownErrors = () =>
        signMessageController.emittedErrors.filter((error) => error.level !== 'silent')

      const startSigning = async (signingStarted: Promise<void>) => {
        await signMessageController.init({ messageToSign })
        signMessageController.setSigners([signingKey])
        const signPromise = signMessageController.sign()
        await signingStarted
        return signPromise
      }

      // Not jest.restoreAllMocks(), which also removes the stubs that makeMainController
      // put on the shared controllers
      afterEach(() => {
        jest.spyOn(keystoreCtrl, 'getSigner').mockRestore()
        jest.spyOn(accountsCtrl, 'getOrFetchAccountOnChainState').mockRestore()
      })

      test('stops the request waiting on the device, so the next signature can use it', async () => {
        const { mockSigner, signingStarted } = mockDeviceSigner({ rejectOnCleanup: true })
        const signPromise = startSigning(signingStarted)
        await signingStarted
        signMessageController.hardwareWalletSigningRequest = {
          type: 'message',
          data: messageToSign.content,
          signerAddr: account.addr
        }

        signMessageController.cancelSignReq()

        expect(mockSigner.signingCleanup).toHaveBeenCalledTimes(1)
        expect(signMessageController.statuses.sign).toBe('INITIAL')
        expect(signMessageController.hardwareWalletSigningRequest).toBeNull()
        await signPromise
      })

      test('works for a signer without a device to clean up', async () => {
        const { mockSigner, signingStarted, approveOnDevice } = mockDeviceSigner({
          rejectOnCleanup: false
        })
        // @ts-expect-error mocked signer shape
        jest.spyOn(keystoreCtrl, 'getSigner').mockResolvedValue({
          ...mockSigner,
          signingCleanup: undefined
        })
        const signPromise = startSigning(signingStarted)
        await signingStarted

        expect(() => signMessageController.cancelSignReq()).not.toThrow()
        expect(signMessageController.statuses.sign).toBe('INITIAL')
        approveOnDevice(deviceSignature)
        await signPromise
        expect(signMessageController.signedMessage).toBeNull()
      })

      test('shows no error when the device rejects the cancelled request', async () => {
        const { mockSigner, signingStarted } = mockDeviceSigner({ rejectOnCleanup: true })
        const signPromise = startSigning(signingStarted)
        await signingStarted

        signMessageController.cancelSignReq()
        await signPromise

        expect(mockSigner.signingCleanup).toHaveBeenCalledTimes(1)
        // Reported, not shown
        expect(signMessageController.emittedErrors).toEqual([
          {
            level: 'silent',
            message: 'The cancelled signing ended.',
            error: new Error('Operation cancelled by user'),
            sendCrashReport: false
          }
        ])
        expect(signMessageController.signedMessage).toBeNull()
        expect(signMessageController.statuses.sign).toBe('INITIAL')
      })

      test('shows no error when the device rejects a message that was closed', async () => {
        const { mockSigner, signingStarted } = mockDeviceSigner({ rejectOnCleanup: true })
        const signPromise = startSigning(signingStarted)
        await signingStarted

        // The user rejected the request, or the dapp replaced the message
        signMessageController.reset()
        await signPromise

        expect(mockSigner.signingCleanup).toHaveBeenCalledTimes(1)
        expect(shownErrors()).toEqual([])
        expect(signMessageController.emittedErrors).toEqual([
          expect.objectContaining({ level: 'silent', sendCrashReport: false })
        ])
      })

      test('signs again after a cancel', async () => {
        const { mockSigner, signingStarted } = mockDeviceSigner({ rejectOnCleanup: true })
        const signPromise = startSigning(signingStarted)
        await signingStarted
        signMessageController.cancelSignReq()
        await signPromise
        mockSigner.signMessage.mockResolvedValueOnce(deviceSignature)

        await signMessageController.sign()

        expect(signMessageController.signedMessage?.signature).toBe(deviceSignature)
        expect(signMessageController.signatures).toEqual([deviceSignature])
        expect(shownErrors()).toEqual([])
      })

      test('shows the error of the next signing after a cancel', async () => {
        const { mockSigner, signingStarted } = mockDeviceSigner({ rejectOnCleanup: true })
        const signPromise = startSigning(signingStarted)
        await signingStarted
        signMessageController.cancelSignReq()
        await signPromise
        mockSigner.signMessage.mockRejectedValueOnce(new Error('The device rejected the request'))

        await signMessageController.sign()

        expect(shownErrors()).toEqual([
          expect.objectContaining({ level: 'major', message: 'The device rejected the request' })
        ])
      })

      test('still shows the error of a signature that was not cancelled', async () => {
        const { signingStarted, rejectOnDevice } = mockDeviceSigner({ rejectOnCleanup: false })
        const signPromise = startSigning(signingStarted)
        await signingStarted

        rejectOnDevice(new Error('The device rejected the request'))
        await signPromise

        expect(signMessageController.emittedErrors).toEqual([
          expect.objectContaining({ message: 'The device rejected the request' })
        ])
        expect(signMessageController.signedMessage).toBeNull()
      })

      test('drops the signature the device gives after a cancel', async () => {
        // A device that can't take the request off its screen, so the user can still approve it
        const { mockSigner, signingStarted, approveOnDevice } = mockDeviceSigner({
          rejectOnCleanup: false
        })
        const signPromise = startSigning(signingStarted)
        await signingStarted

        signMessageController.cancelSignReq()
        approveOnDevice(deviceSignature)
        await signPromise

        expect(mockSigner.signingCleanup).toHaveBeenCalledTimes(1)
        expect(signMessageController.signedMessage).toBeNull()
        expect(signMessageController.signatures).toEqual([])
        expect(signMessageController.signed).toEqual([])
        expect(shownErrors()).toEqual([])
      })
    })

    describe('before it reaches the device', () => {
      const signingKey = { addr: account.addr, type: 'internal' as const }
      const deviceSignature = `0x${'22'.repeat(65)}`

      /**
       * A hardware wallet signer that signs right away, and an account state that the signing
       * waits for until the test says so (`init` gets it right away). The signing has the signer
       * by then, so a cancel reaches its cleanup.
       */
      const mockSlowAccountState = () => {
        const accountStateRequested = createDeferred<void>()
        const heldAccountState = createDeferred<AccountOnchainState>()
        const mockSigner = {
          signMessage: jest.fn(async () => deviceSignature),
          signingCleanup: jest.fn(async () => {}),
          key: { ...signingKey, dedicatedToOneSA: true, meta: {} }
        }
        // A plain EOA: the signature is used as it is, without verifying it on chain
        const accountState = {
          ...accountOnchainState,
          isEOA: true,
          importedAccountKeys: [mockSigner.key]
        } as AccountOnchainState
        let accountStateRequests = 0
        // @ts-expect-error mocked signer shape
        jest.spyOn(keystoreCtrl, 'getSigner').mockResolvedValue(mockSigner)
        jest.spyOn(accountsCtrl, 'getOrFetchAccountOnChainState').mockImplementation(async () => {
          accountStateRequests += 1
          // The 1st is for init(), the 2nd for the signing the test holds, any later one for a
          // signing started after it
          if (accountStateRequests !== 2) return accountState
          accountStateRequested.resolve()
          return heldAccountState.promise
        })

        return {
          mockSigner,
          accountStateRequested: accountStateRequested.promise,
          releaseAccountState: () => heldAccountState.resolve(accountState)
        }
      }

      /** The errors the user sees as a toast, without the ones only reported */
      const shownErrors = () =>
        signMessageController.emittedErrors.filter((error) => error.level !== 'silent')

      const initForSigning = async () => {
        await signMessageController.init({ messageToSign })
        signMessageController.setSigners([signingKey])
      }

      // Not jest.restoreAllMocks(), which also removes the stubs that makeMainController
      // put on the shared controllers
      afterEach(() => {
        jest.spyOn(keystoreCtrl, 'getSigner').mockRestore()
        jest.spyOn(accountsCtrl, 'getOrFetchAccountOnChainState').mockRestore()
      })

      test('BUG: a cancel while the account state loads never sends the request to the device', async () => {
        const { mockSigner, accountStateRequested, releaseAccountState } = mockSlowAccountState()
        await initForSigning()
        const signPromise = signMessageController.sign()
        await accountStateRequested

        signMessageController.cancelSignReq()
        releaseAccountState()
        await signPromise

        expect(mockSigner.signingCleanup).toHaveBeenCalledTimes(1)
        expect(mockSigner.signMessage).not.toHaveBeenCalled()
        expect(signMessageController.signedMessage).toBeNull()
        expect(signMessageController.signatures).toEqual([])
        expect(shownErrors()).toEqual([])
      })

      test('a cancel right after sign() is called stops the signing before it starts', async () => {
        const { mockSigner } = mockSlowAccountState()
        await initForSigning()

        // `withStatus` waits for an update before it starts the signing
        const signPromise = signMessageController.sign()
        signMessageController.cancelSignReq()
        await signPromise

        expect(keystoreCtrl.getSigner).not.toHaveBeenCalled()
        expect(mockSigner.signMessage).not.toHaveBeenCalled()
        expect(signMessageController.signedMessage).toBeNull()
        expect(shownErrors()).toEqual([])
      })

      test('a signing started right after a cancel does not let the cancelled one go on', async () => {
        const { mockSigner, accountStateRequested, releaseAccountState } = mockSlowAccountState()
        await initForSigning()
        const cancelledSignPromise = signMessageController.sign()
        await accountStateRequested
        signMessageController.cancelSignReq()

        // The user signs again before the cancelled signing gets the account state
        await signMessageController.sign()
        expect(mockSigner.signMessage).toHaveBeenCalledTimes(1)
        expect(signMessageController.signedMessage?.signature).toBe(deviceSignature)

        releaseAccountState()
        await cancelledSignPromise

        // Only the signing that wasn't cancelled reached the device and was added
        expect(mockSigner.signMessage).toHaveBeenCalledTimes(1)
        expect(signMessageController.signatures).toEqual([deviceSignature])
        expect(signMessageController.signed).toEqual([signingKey.addr])
        expect(shownErrors()).toEqual([])
      })

      test('BUG: the signer of a cancelled signing does not replace the one of the next signing', async () => {
        const cancelledSigner = {
          signMessage: jest.fn(async () => `0x${'33'.repeat(65)}`),
          signingCleanup: jest.fn(async () => {}),
          key: { ...signingKey, dedicatedToOneSA: true, meta: {} }
        }
        const nextSigner = {
          ...cancelledSigner,
          signMessage: jest.fn(async () => deviceSignature),
          signingCleanup: jest.fn(async () => {})
        }
        const cancelledSignerFetch = createDeferred<typeof cancelledSigner>()
        let isNextSignerHandedOut = false
        const signerRequested = createDeferred<void>()
        jest
          .spyOn(keystoreCtrl, 'getSigner')
          // @ts-expect-error mocked signer shape
          .mockImplementationOnce(() => {
            signerRequested.resolve()
            return cancelledSignerFetch.promise
          })
          // @ts-expect-error mocked signer shape
          .mockImplementationOnce(async () => {
            isNextSignerHandedOut = true
            return nextSigner
          })
        const accountState = {
          ...accountOnchainState,
          isEOA: true,
          importedAccountKeys: [cancelledSigner.key]
        } as AccountOnchainState
        const heldAccountState = createDeferred<AccountOnchainState>()
        const accountStateRequested = createDeferred<void>()
        jest.spyOn(accountsCtrl, 'getOrFetchAccountOnChainState').mockImplementation(async () => {
          // Held only for the next signing, once it has its signer
          if (!isNextSignerHandedOut) return accountState
          accountStateRequested.resolve()
          return heldAccountState.promise
        })
        await initForSigning()
        // Cancelled while the keystore hands out its signer
        const cancelledSignPromise = signMessageController.sign()
        await signerRequested.promise
        signMessageController.cancelSignReq()
        const nextSignPromise = signMessageController.sign()
        await accountStateRequested.promise

        // The cancelled signing gets its signer while the next one waits for the account state
        cancelledSignerFetch.resolve(cancelledSigner)
        await cancelledSignPromise
        heldAccountState.resolve(accountState)
        await nextSignPromise

        expect(cancelledSigner.signMessage).not.toHaveBeenCalled()
        expect(nextSigner.signMessage).toHaveBeenCalledTimes(1)
        expect(signMessageController.signedMessage?.signature).toBe(deviceSignature)
        expect(shownErrors()).toEqual([])
        // The signer is private, so tell which one it kept by the one a cancel cleans up
        signMessageController.cancelSignReq()
        expect(nextSigner.signingCleanup).toHaveBeenCalledTimes(1)
        expect(cancelledSigner.signingCleanup).not.toHaveBeenCalled()
      })
    })
  })

  describe('the signatures of a Safe message that needs more owners', () => {
    const safeSignature = `0x${'11'.repeat(65)}`
    const safeAccount: Account = {
      ...account,
      safeCreation: {
        factoryAddr: account.addr as Hex,
        singleton: account.addr as Hex,
        saltNonce: '0x00',
        setupData: '0x'
      }
    }

    /** Signs the message with one owner of a Safe that needs two */
    const signWithOneOfTwoOwners = async (safe?: ISafeController) => {
      const safeAccountsCtrl = {
        initialLoadPromise: Promise.resolve(),
        accounts: [safeAccount],
        getOrFetchAccountOnChainState: jest.fn(() =>
          Promise.resolve({ ...accountOnchainState, threshold: 2 })
        )
      } as unknown as IAccountsController
      const controller = new SignMessageController(
        keystoreCtrl,
        providersCtrl,
        networksCtrl,
        safeAccountsCtrl,
        {},
        inviteCtrl,
        undefined,
        undefined,
        undefined,
        undefined,
        safe
      )
      const mockSigner = {
        // @ts-expect-error for mocking purposes only
        signTypedData: jest.fn().mockResolvedValue(safeSignature),
        key: { addr: account.addr, type: 'internal', dedicatedToOneSA: true, meta: {} }
      }
      // @ts-expect-error spy on the getSigner method and mock its implementation
      const getSignerSpy = jest.spyOn(keystoreCtrl, 'getSigner').mockResolvedValue(mockSigner)

      try {
        await controller.init({
          messageToSign: { ...messageToSign, accountAddr: safeAccount.addr }
        })
        controller.setSigners([{ addr: account.addr, type: 'internal' }])
        await controller.sign()
      } finally {
        getSignerSpy.mockRestore()
      }

      return controller
    }

    test('are shared with the other owners through the SafeController', async () => {
      const safe = {
        addMsgToSafeGlobal: jest.fn<ISafeController['addMsgToSafeGlobal']>(async () => {}),
        addSigToSafeGlobal: jest.fn<ISafeController['addSigToSafeGlobal']>(async () => {})
      }

      await signWithOneOfTwoOwners(safe as unknown as ISafeController)

      expect(safe.addMsgToSafeGlobal).toHaveBeenCalledWith(
        expect.objectContaining({
          chainId: messageToSign.chainId,
          safeAddr: safeAccount.addr,
          message: 'test',
          signature: safeSignature
        })
      )
      expect(safe.addSigToSafeGlobal).not.toHaveBeenCalled()
    })

    test('are not sent anywhere without a SafeController, as for the auto login', async () => {
      // stubbed, so a regression fails here instead of reaching the Safe API
      const addMessageSpy = jest.spyOn(safeLib, 'addMessage').mockResolvedValue(undefined)
      const addMessageSignatureSpy = jest
        .spyOn(safeLib, 'addMessageSignature')
        .mockResolvedValue(undefined as never)

      try {
        const controller = await signWithOneOfTwoOwners()

        expect(controller.signatures).toEqual([safeSignature])
        expect(addMessageSpy).not.toHaveBeenCalled()
        expect(addMessageSignatureSpy).not.toHaveBeenCalled()
      } finally {
        addMessageSpy.mockRestore()
        addMessageSignatureSpy.mockRestore()
      }
    })
  })

  test('should expose Safe EIP-712 data when initializing a Safe message', async () => {
    const safeAccount: Account = {
      ...account,
      safeCreation: {
        factoryAddr: account.addr as Hex,
        singleton: account.addr as Hex,
        saltNonce: '0x00',
        setupData: '0x'
      }
    }
    const safeAccountsCtrl = {
      initialLoadPromise: Promise.resolve(),
      accounts: [safeAccount],
      getOrFetchAccountOnChainState: jest.fn(() => Promise.resolve(accountOnchainState))
    } as unknown as IAccountsController
    const safeSignMessageController = new SignMessageController(
      keystoreCtrl,
      providersCtrl,
      networksCtrl,
      safeAccountsCtrl,
      {},
      inviteCtrl
    )

    await safeSignMessageController.init({
      messageToSign: { ...messageToSign, accountAddr: safeAccount.addr }
    })

    expect(safeSignMessageController.safeEip712Data).toMatchObject({
      primaryType: 'SafeMessage',
      safeMessageHash: expect.stringMatching(/^0x/),
      domainHash: expect.stringMatching(/^0x/),
      messageHash: expect.stringMatching(/^0x/)
    })

    safeSignMessageController.reset()
    expect(safeSignMessageController.safeEip712Data).toBeNull()
  })

  test('should not initialize with an invalid message kind', async () => {
    const invalidMessageToSign: Message = {
      id: 1,
      content: {
        // @ts-expect-error that's on purpose, for the test
        kind: 'unsupportedKind',
        message: '0x74657374'
      }
    }

    // Mock the emitError method to capture the emitted error
    const mockEmitError = jest.fn()
    // 'any' is on purpose, to override 'emitError' prop (which is protected)
    ;(signMessageController as any).emitError = mockEmitError

    await signMessageController.init({ messageToSign: invalidMessageToSign })

    expect(signMessageController.isInitialized).toBeFalsy()
    expect(mockEmitError).toHaveBeenCalled()
  })

  test('should set signing key address', async () => {
    const signingKeyAddr = account.addr

    await signMessageController.init({ messageToSign })
    signMessageController.setSigners([{ addr: signingKeyAddr, type: 'internal' }])

    expect(signMessageController.signers).not.toBe(undefined)
    expect(signMessageController.signers?.length).toBe(1)
    expect(signMessageController.signers![0]!.addr).toBe(signingKeyAddr)
    expect(signMessageController.signers![0]!.type).toBe('internal')
  })

  test('shows loading, then humanizes an EIP-712 message with its ERC-7730 descriptor from the registry', async () => {
    const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
    const registryPath = 'registry/permit/eip712-permit-ethereum-usdc.json'
    const typedMessageToSign = createPermitTypedMessage()
    const registry: Erc7730Registry = {
      calldataIndex: {},
      eip712Index: { [`eip155:1:${usdc}`]: [registryPath] },
      descriptors: {
        [registryPath]: {
          display: {
            formats: {
              'Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)':
                {
                  intent: 'Authorize spending of tokens',
                  fields: [
                    {
                      path: 'spender',
                      label: 'Spender',
                      format: 'addressName',
                      visible: 'always'
                    },
                    {
                      path: 'value',
                      label: 'Max spending amount',
                      format: 'tokenAmount',
                      params: { tokenPath: '@.to' },
                      visible: 'always'
                    }
                  ]
                }
            }
          }
        }
      }
    }
    const heldProviders = makeHeldErc7730Providers()

    signMessageController = new SignMessageController(
      keystoreCtrl,
      providersCtrl,
      networksCtrl,
      accountsCtrl,
      {},
      inviteCtrl,
      undefined,
      dappsCtrl,
      makeErc7730Controller(registry, heldProviders.providers)
    )

    await signMessageController.init({ messageToSign: typedMessageToSign })

    expect(signMessageController.isHumanizing).toBe(true)
    expect(signMessageController.humanizedMessage).toBeUndefined()

    heldProviders.releaseLookups()
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })

    expect(signMessageController.isHumanizing).toBe(false)
    expect(signMessageController.humanizedMessage?.fullVisualization).toMatchObject({
      intent: [{ type: 'action', content: 'Authorize spending of tokens' }],
      fields: [
        {
          content: {
            type: 'single',
            label: 'Spender',
            value: { type: 'address', address: '0x0000000000000000000000000000000000000000' }
          }
        },
        {
          content: {
            type: 'single',
            label: 'Max spending amount',
            value: { type: 'token', address: usdc, value: 133700n, chainId: 1n }
          }
        }
      ]
    })
  })

  test('applies nothing from a humanization that was still in progress when it was reset', async () => {
    const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
    const registryPath = 'registry/permit/eip712-permit-ethereum-usdc.json'
    const registry: Erc7730Registry = {
      calldataIndex: {},
      eip712Index: { [`eip155:1:${usdc}`]: [registryPath] },
      descriptors: {
        [registryPath]: {
          display: {
            formats: {
              'Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)':
                {
                  intent: 'Authorize spending of tokens',
                  fields: [
                    { path: 'spender', label: 'Spender', format: 'addressName', visible: 'always' }
                  ]
                }
            }
          }
        }
      }
    }
    const heldProviders = makeHeldErc7730Providers()
    const erc7730Ctrl = makeErc7730Controller(registry, heldProviders.providers)
    const getDescriptorForMessage = jest.spyOn(erc7730Ctrl, 'getDescriptorForMessage')
    signMessageController = new SignMessageController(
      keystoreCtrl,
      providersCtrl,
      networksCtrl,
      accountsCtrl,
      {},
      inviteCtrl,
      undefined,
      dappsCtrl,
      erc7730Ctrl
    )
    await signMessageController.init({ messageToSign: createPermitTypedMessage() })
    expect(signMessageController.isHumanizing).toBe(true)

    signMessageController.reset()
    heldProviders.releaseLookups()
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })

    // The descriptor did arrive, only after the reset
    await expect(getDescriptorForMessage.mock.results[0]!.value).resolves.toMatchObject({
      path: registryPath
    })
    expect(signMessageController.humanizedMessage).toBeUndefined()
    expect(signMessageController.isHumanizing).toBe(false)
  })

  test('humanizes a 1inch Order EIP-712 message with the 1inch module and not its ERC-7730 descriptor', async () => {
    const aggregationRouter = '0x111111125421ca6dc452d289314280a0f8842a65'
    const registryPath = 'registry/1inch/eip712-AggregationRouterV6.json'
    const typedMessageToSign: Message = {
      fromRequestId: 3,
      accountAddr: account.addr,
      chainId: 10n,
      signature: null,
      content: {
        kind: 'typedMessage',
        types: {
          Order: [
            { name: 'salt', type: 'uint256' },
            { name: 'maker', type: 'address' },
            { name: 'receiver', type: 'address' },
            { name: 'makerAsset', type: 'address' },
            { name: 'takerAsset', type: 'address' },
            { name: 'makingAmount', type: 'uint256' },
            { name: 'takingAmount', type: 'uint256' },
            { name: 'makerTraits', type: 'uint256' }
          ],
          EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'version', type: 'string' },
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ]
        },
        domain: {
          name: '1inch Aggregation Router',
          version: '6',
          chainId: '0xa',
          verifyingContract: aggregationRouter
        },
        message: {
          salt: '77345521712855512255420844903274714029333070352494440782855394858654424276150',
          maker: '0xd8293ad21678c6f09da139b4b62d38e514a03b78',
          receiver: '0x0000000000000000000000000000000000000000',
          makerAsset: '0x350a791bfc2c21f9ed5d10980dad2e2638ffa7f6',
          takerAsset: '0x76fb31fb4af56892a25e32cfc43de717950c9278',
          makingAmount: '366891214241290415',
          takingAmount: '39061263450812873',
          makerTraits:
            '62419173104490761595518734106350460423656760415424099978067514748855868456960'
        },
        primaryType: 'Order'
      }
    }
    const registry: Erc7730Registry = {
      calldataIndex: {},
      eip712Index: {
        [`eip155:10:${aggregationRouter}`]: [registryPath]
      },
      descriptors: {
        [registryPath]: {
          $schema: '../../specs/erc7730-v2.schema.json',
          context: {
            eip712: {
              deployments: [{ chainId: 10, address: aggregationRouter }],
              domain: { name: '1inch Aggregation Router', version: '6' }
            }
          },
          metadata: { owner: '1inch AggregationRouterV6' },
          display: {
            formats: {
              'Order(uint256 salt,address maker,address receiver,address makerAsset,address takerAsset,uint256 makingAmount,uint256 takingAmount,uint256 makerTraits)':
                {
                  intent: '1inch Order',
                  fields: [
                    { path: 'maker', label: 'From', format: 'raw' },
                    {
                      path: 'makingAmount',
                      label: 'Send',
                      format: 'tokenAmount',
                      params: { tokenPath: 'makerAsset' }
                    },
                    {
                      path: 'takingAmount',
                      label: 'Receive minimum',
                      format: 'tokenAmount',
                      params: { tokenPath: 'takerAsset' }
                    },
                    { path: 'receiver', label: 'To', format: 'raw' },
                    { label: 'Salt', path: 'salt', visible: 'never' },
                    { label: 'Maker Traits', path: 'makerTraits', visible: 'never' }
                  ]
                }
            }
          }
        }
      }
    }

    signMessageController = new SignMessageController(
      keystoreCtrl,
      providersCtrl,
      networksCtrl,
      accountsCtrl,
      {},
      inviteCtrl,
      undefined,
      dappsCtrl,
      makeErc7730Controller(registry)
    )

    await signMessageController.init({ messageToSign: typedMessageToSign })
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })

    expect(signMessageController.humanizedMessage?.fullVisualization).toMatchObject({
      intent: [{ type: 'action', content: '1inch Order' }]
    })
    const visualization = signMessageController.humanizedMessage?.fullVisualization as any

    expect(visualization.fields.map((row: any) => row.content.label)).toEqual([
      'From',
      'Send',
      'Token to Receive'
    ])
    // The order has an extension (see its `makerTraits`), which can change the amount it asks for
    expect(
      signMessageController.humanizedMessage?.warnings?.map((warning) => warning.code)
    ).toEqual(['ONE_INCH_ORDER_AMOUNT_NOT_GUARANTEED'])
    expect(visualization.fields).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          content: expect.objectContaining({ label: 'To' })
        })
      ])
    )
    expect(visualization.fields[1].content.value).toMatchObject({
      type: 'token',
      address: '0x350a791bfc2c21f9ed5d10980dad2e2638ffa7f6',
      value: 366891214241290415n,
      chainId: 10n
    })
    expect(visualization.fields[2].content.value).toMatchObject({
      type: 'token',
      address: '0x76fb31fb4af56892a25e32cfc43de717950c9278',
      value: 0n,
      isTickerOnly: true,
      chainId: 10n
    })
  })

  // TODO: Would be better to test the signing via the Main controller -> handleSignMessage instead
  test('should sign a message', async () => {
    const signingKeyAddr = account.addr
    const dummySignature =
      '0x5b2dce98c7179051d21407be04bcd088243cd388ed51c4c64ccae115ca8787d85cff933dcde45220c3adfcc40f7958305e195dbd4c54580dfbf61e43438cbe9a1c'

    const mockSigner = {
      // @ts-expect-error for mocking purposes only
      signMessage: jest.fn().mockResolvedValue(dummySignature),
      key: { addr: signingKeyAddr, type: 'internal', dedicatedToOneSA: true, meta: {} }
    }

    // @ts-expect-error spy on the getSigner method and mock its implementation
    const getSignerSpy = jest.spyOn(keystoreCtrl, 'getSigner').mockResolvedValue(mockSigner)

    await signMessageController.init({ messageToSign })
    signMessageController.setSigners([{ addr: signingKeyAddr, type: 'internal' }])

    await accountsCtrl.updateAccountState(messageToSign.accountAddr, 'latest')

    await signMessageController.sign()

    expect(signMessageController.signedMessage?.signature).toBe(dummySignature)

    getSignerSpy.mockRestore() // cleans up the spy
  })

  test.each([
    {
      description: "shows a rejection on the device as the user's choice, not as a failure",
      signerError: new ExternalSignerError('Rejected by your Ledger device.', {
        isRejectedOnDevice: true
      }),
      expectedLevel: 'expected'
    },
    {
      description: 'shows any other signer error as a failure',
      signerError: new ExternalSignerError('Ledger device got disconnected.'),
      expectedLevel: 'major'
    }
  ])('$description', async ({ signerError, expectedLevel }) => {
    const signingKeyAddr = account.addr
    const mockSigner = {
      // @ts-expect-error for mocking purposes only
      signMessage: jest.fn().mockRejectedValue(signerError),
      key: { addr: signingKeyAddr, type: 'internal', dedicatedToOneSA: true, meta: {} }
    }
    // @ts-expect-error spy on the getSigner method and mock its implementation
    const getSignerSpy = jest.spyOn(keystoreCtrl, 'getSigner').mockResolvedValue(mockSigner)
    const levels: string[] = []
    const unsubscribe = signMessageController.onError(({ level }) => levels.push(level))

    await signMessageController.init({ messageToSign })
    signMessageController.setSigners([{ addr: signingKeyAddr, type: 'internal' }])
    await accountsCtrl.updateAccountState(messageToSign.accountAddr, 'latest')
    await signMessageController.sign()

    expect(levels).toEqual([expectedLevel])

    unsubscribe()
    getSignerSpy.mockRestore()
  })

  // Regression: a same-kind request replacing the installed message via init()
  // while signing awaits getSigner() must NOT be signed under the previous approval.
  describe('a request that replaces the one being signed', () => {
    const r1 = messageToSign
    const r2: Message = {
      ...messageToSign,
      fromRequestId: 99,
      content: { kind: 'message', message: '0x6576696c' } // "evil"
    }
    const signingKey = { addr: account.addr, type: 'internal' as const }

    /** A signer whose `getSigner()` call waits until `release` is called. */
    const mockGatedSigner = () => {
      const mockSigner = {
        signMessage: jest
          .fn<() => Promise<string>>()
          .mockResolvedValue(
            '0x5b2dce98c7179051d21407be04bcd088243cd388ed51c4c64ccae115ca8787d85cff933dcde45220c3adfcc40f7958305e195dbd4c54580dfbf61e43438cbe9a1c'
          ),
        key: { ...signingKey, dedicatedToOneSA: true, meta: {} }
      }
      const gate = createDeferred<void>()
      const requested = createDeferred<void>()
      jest
        .spyOn(keystoreCtrl, 'getSigner')
        // @ts-expect-error mocked signer shape
        .mockImplementation(async () => {
          requested.resolve()
          await gate.promise
          return mockSigner
        })

      return { mockSigner, getSignerRequested: requested.promise, release: gate.resolve }
    }

    // Not jest.restoreAllMocks(), which also removes the stubs that makeMainController
    // put on the shared controllers
    afterEach(() => {
      jest.spyOn(keystoreCtrl, 'getSigner').mockRestore()
      jest.spyOn(accountsCtrl, 'getOrFetchAccountOnChainState').mockRestore()
    })

    test('is not signed when it arrives while the signer is being loaded', async () => {
      const { mockSigner, getSignerRequested, release } = mockGatedSigner()

      await accountsCtrl.updateAccountState(r1.accountAddr, 'latest')
      await signMessageController.init({ messageToSign: r1 })
      signMessageController.setSigners([signingKey])

      // Approval for R1 starts and blocks inside getSigner()
      const signPromise = signMessageController.sign()
      await getSignerRequested

      await signMessageController.init({ messageToSign: r2 })
      release()
      await signPromise

      // The stale R1 operation must abort: nothing signed, no message resolved
      expect(mockSigner.signMessage).not.toHaveBeenCalled()
      expect(signMessageController.signedMessage).toBeNull()
    })

    test('is not signed when it arrives before signing starts', async () => {
      const { mockSigner, release } = mockGatedSigner()
      release()
      // R2 comes with an account that has a key, so nothing else stops it from being signed
      jest.spyOn(accountsCtrl, 'getOrFetchAccountOnChainState').mockResolvedValue({
        ...accountOnchainState,
        importedAccountKeys: [mockSigner.key]
      } as AccountOnchainState)

      await signMessageController.init({ messageToSign: r1 })
      signMessageController.setSigners([signingKey])

      // The approval of R1, then R2 lands before the controller gets to sign
      const signPromise = signMessageController.sign()
      await signMessageController.init({ messageToSign: r2 })
      await signPromise

      expect(mockSigner.signMessage).not.toHaveBeenCalled()
      expect(signMessageController.signedMessage).toBeNull()
    })

    test('is not signed when it arrives while the account state is being loaded', async () => {
      const { mockSigner, release } = mockGatedSigner()
      release()
      const accountStateWithKey = {
        ...accountOnchainState,
        importedAccountKeys: [mockSigner.key]
      } as AccountOnchainState
      const getAccountStateSpy = jest
        .spyOn(accountsCtrl, 'getOrFetchAccountOnChainState')
        .mockResolvedValue(accountStateWithKey)

      await signMessageController.init({ messageToSign: r1 })
      signMessageController.setSigners([signingKey])

      // Approval for R1 starts and blocks while it loads the account state
      const accountStateRequested = createDeferred<void>()
      const accountStateGate = createDeferred<void>()
      getAccountStateSpy.mockImplementationOnce(async () => {
        accountStateRequested.resolve()
        await accountStateGate.promise
        return accountStateWithKey
      })
      const signPromise = signMessageController.sign()
      await accountStateRequested.promise

      await signMessageController.init({ messageToSign: r2 })
      accountStateGate.resolve()
      await signPromise

      // The stale R1 operation must abort quietly, without an error about R2
      expect(mockSigner.signMessage).not.toHaveBeenCalled()
      expect(signMessageController.signedMessage).toBeNull()
      expect(signMessageController.emittedErrors).toEqual([])
    })

    const createTypedMessage = (fromRequestId: number, contents: string): Message => ({
      fromRequestId,
      accountAddr: account.addr,
      chainId: 1n,
      signature: null,
      content: {
        kind: 'typedMessage',
        domain: { chainId: 1, verifyingContract: ZeroAddress },
        types: {
          EIP712Domain: [
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          Message: [{ name: 'contents', type: 'string' }]
        },
        primaryType: 'Message',
        message: { contents }
      }
    })

    test.each([
      { kind: 'message', signMethod: 'signMessage', replaced: r1, replacement: r2 },
      {
        kind: 'typedMessage',
        signMethod: 'signTypedData',
        replaced: createTypedMessage(1, 'test'),
        replacement: createTypedMessage(99, 'evil')
      }
    ] as const)(
      'a $kind gets its own signature when the replaced one finishes signing after it arrives',
      async ({ signMethod, replaced, replacement }) => {
        const replacedSignature = `0x${'11'.repeat(65)}`
        const replacementSignature = `0x${'22'.repeat(65)}`
        const replacedSigning = createDeferred<string>()
        const replacedSigningStarted = createDeferred<void>()
        const mockSigner = {
          [signMethod]: jest
            .fn<() => Promise<string>>()
            .mockImplementationOnce(async () => {
              replacedSigningStarted.resolve()
              return replacedSigning.promise
            })
            .mockResolvedValueOnce(replacementSignature),
          key: { ...signingKey, dedicatedToOneSA: true, meta: {} }
        }
        // @ts-expect-error mocked signer shape
        jest.spyOn(keystoreCtrl, 'getSigner').mockResolvedValue(mockSigner)
        // A plain EOA: the final signature is picked as `signatures[0]`
        jest.spyOn(accountsCtrl, 'getOrFetchAccountOnChainState').mockResolvedValue({
          ...accountOnchainState,
          isEOA: true,
          importedAccountKeys: [mockSigner.key]
        } as AccountOnchainState)

        await signMessageController.init({ messageToSign: replaced })
        signMessageController.setSigners([signingKey])

        // Approval for R1 starts and blocks inside the signer itself
        const replacedSignPromise = signMessageController.sign()
        await replacedSigningStarted.promise

        await signMessageController.init({ messageToSign: replacement })
        replacedSigning.resolve(replacedSignature)
        await replacedSignPromise

        // The stale R1 operation must not leave its signature in R2's state
        expect(signMessageController.signatures).toEqual([])
        expect(signMessageController.signed).toEqual([])
        expect(signMessageController.signedMessage).toBeNull()

        signMessageController.setSigners([signingKey])
        await signMessageController.sign()

        expect(signMessageController.signedMessage?.fromRequestId).toBe(99)
        expect(signMessageController.signedMessage?.signature).toBe(replacementSignature)
        expect(signMessageController.signatures).toEqual([replacementSignature])
      }
    )
  })

  test('clears the signatures of the previous message on reset', async () => {
    const getAccountStateSpy = jest
      .spyOn(accountsCtrl, 'getOrFetchAccountOnChainState')
      .mockResolvedValue(accountOnchainState)

    try {
      await signMessageController.init({ messageToSign, signatures: [`0x${'11'.repeat(65)}`] })
      expect(signMessageController.signatures).toHaveLength(1)

      signMessageController.reset()

      expect(signMessageController.signatures).toEqual([])
    } finally {
      getAccountStateSpy.mockRestore()
    }
  })

  test('selects no signer for an account without imported keys', async () => {
    const getAccountStateSpy = jest
      .spyOn(accountsCtrl, 'getOrFetchAccountOnChainState')
      .mockResolvedValue({ ...accountOnchainState, importedAccountKeys: [] })

    try {
      await signMessageController.init({ messageToSign })

      expect(signMessageController.signers).toBeUndefined()
    } finally {
      getAccountStateSpy.mockRestore()
    }
  })

  test('should expose hardware wallet EIP-712 data while signing a typed message', async () => {
    const signingKeyAddr = account.addr
    const dummySignature =
      '0x5b2dce98c7179051d21407be04bcd088243cd388ed51c4c64ccae115ca8787d85cff933dcde45220c3adfcc40f7958305e195dbd4c54580dfbf61e43438cbe9a1c'
    const typedMessageToSign: Message = {
      fromRequestId: 3,
      accountAddr: account.addr,
      chainId: 1n,
      signature: null,
      content: {
        kind: 'typedMessage',
        domain: {
          chainId: 1,
          verifyingContract: ZeroAddress
        },
        types: {
          EIP712Domain: [
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          Message: [{ name: 'contents', type: 'string' }]
        },
        primaryType: 'Message',
        message: {
          contents: 'Sign me'
        }
      }
    }
    let resolveSignature!: (signature: string) => void
    let notifySigningStarted!: () => void
    const signingStarted = new Promise<void>((resolve) => {
      notifySigningStarted = resolve
    })
    const mockSigner = {
      signTypedData: jest.fn().mockImplementation(
        () =>
          new Promise<string>((resolve) => {
            resolveSignature = resolve
            notifySigningStarted()
          })
      ),
      key: { addr: signingKeyAddr, type: 'internal', dedicatedToOneSA: true, meta: {} }
    }

    // @ts-expect-error spy on the getSigner method and mock its implementation
    const getSignerSpy = jest.spyOn(keystoreCtrl, 'getSigner').mockResolvedValue(mockSigner)

    await signMessageController.init({ messageToSign: typedMessageToSign })
    signMessageController.setSigners([{ addr: signingKeyAddr, type: 'internal' }])

    const signPromise = signMessageController.sign()
    await signingStarted

    expect(signMessageController.hardwareWalletSigningRequest).toMatchObject({
      type: 'eip-712',
      data: {
        primaryType: 'Message',
        domainHash: expect.stringMatching(/^0x/),
        messageHash: expect.stringMatching(/^0x/)
      }
    })

    resolveSignature(dummySignature)
    await signPromise

    expect(signMessageController.hardwareWalletSigningRequest).toBeNull()

    getSignerSpy.mockRestore()
  })

  test('removeAccountData', async () => {
    await signMessageController.init({ messageToSign })
    expect(signMessageController.isInitialized).toBeTruthy()

    signMessageController.removeAccountData(account.addr)
    expect(signMessageController.isInitialized).toBeFalsy()
  })

  describe('a picked signer removed while the message waits', () => {
    const [walletA, walletB] = [Wallet.createRandom(), Wallet.createRandom()]
    const toKey = (wallet: typeof walletA, label: string): Key => ({
      addr: wallet.address,
      type: 'internal',
      label,
      dedicatedToOneSA: false,
      meta: { createdAt: Date.now() },
      isExternallyStored: false
    })
    const keyA = toKey(walletA, 'Key A')
    const keyB = toKey(walletB, 'Key B')
    let restoreAccountState: () => void = () => {}

    beforeAll(async () => {
      await keystoreCtrl.addSecret('password', 'password', '', true)
    })

    beforeEach(async () => {
      await keystoreCtrl.addKeys(
        [keyA, keyB].map(({ addr, label }, index) => ({
          addr,
          label,
          type: 'internal' as const,
          privateKey: [walletA, walletB][index]!.privateKey,
          dedicatedToOneSA: false,
          meta: { createdAt: Date.now() }
        }))
      )
      // Both keys sign for the account, Key A first, so it is the default signer
      const accountState = { ...accountOnchainState, importedAccountKeys: [keyA, keyB] }
      const getAccountStateSpy = jest
        .spyOn(accountsCtrl, 'getOrFetchAccountOnChainState')
        .mockResolvedValue(accountState)
      const previousAccountStates = accountsCtrl.accountStates
      accountsCtrl.accountStates = { [account.addr]: { '1': accountState } }
      restoreAccountState = () => {
        getAccountStateSpy.mockRestore()
        accountsCtrl.accountStates = previousAccountStates
      }
      await signMessageController.init({ messageToSign })
    })

    afterEach(async () => {
      restoreAccountState()
      const leftKeys = keystoreCtrl.keys.filter(({ addr }) => [keyA.addr, keyB.addr].includes(addr))
      for (const { addr, type } of leftKeys) {
        await keystoreCtrl.deleteKey(addr, type)
      }
    })

    test('picks the default signer again', async () => {
      expect(signMessageController.signers).toEqual([keyA])

      await keystoreCtrl.deleteKey(keyA.addr, 'internal')

      expect(signMessageController.signers?.map(({ addr }) => addr)).toEqual([keyB.addr])
    })

    test('keeps the picked signer when another key is removed', async () => {
      signMessageController.setSigners([{ addr: keyB.addr, type: 'internal' }])

      await keystoreCtrl.deleteKey(keyA.addr, 'internal')

      expect(signMessageController.signers).toEqual([{ addr: keyB.addr, type: 'internal' }])
    })

    test('leaves no signer when no key is left', async () => {
      await keystoreCtrl.deleteKey(keyB.addr, 'internal')
      await keystoreCtrl.deleteKey(keyA.addr, 'internal')

      expect(signMessageController.signers).toBeUndefined()
    })

    test('refuses to sign with a removed key the UI still picks', async () => {
      const { restore } = suppressConsole()
      await keystoreCtrl.deleteKey(keyA.addr, 'internal')
      // Like the UI does from an account state that has not reloaded yet
      signMessageController.setSigners([{ addr: keyA.addr, type: 'internal' }])
      const getSignerSpy = jest.spyOn(keystoreCtrl, 'getSigner')
      const errors: string[] = []
      const unsubscribe = signMessageController.onError(({ message }) => errors.push(message))

      await signMessageController.sign()
      unsubscribe()
      restore()

      expect(errors).toContain(
        'The key picked to sign this message was removed from the wallet. Pick another key, or import it again to sign.'
      )
      expect(getSignerSpy).toHaveBeenCalledTimes(1)
      expect(signMessageController.signedMessage).toBeNull()
      getSignerSpy.mockRestore()
    })

    test('changes nothing while signing', async () => {
      signMessageController.statuses.sign = 'LOADING'

      await keystoreCtrl.deleteKey(keyA.addr, 'internal')

      expect(signMessageController.signers).toEqual([keyA])
      signMessageController.statuses.sign = 'INITIAL'
    })
  })

  describe('signing authentication', () => {
    test('a dapp that has not been confirmed for yet requires it', async () => {
      await signMessageController.init({
        messageToSign,
        dapp: getDappRequestData(verifiedDapp)
      })

      expect(signMessageController.signingAuthRequirement).toEqual({
        firstTimeRecipients: [],
        unauthenticatedDapps: [{ id: verifiedDapp.id, name: verifiedDapp.name }]
      })
    })

    test('a SIWE sign in requires it the same way a plain message does', async () => {
      await signMessageController.init({
        messageToSign: { ...messageToSign, content: { kind: 'siwe', message: '0x74657374' } },
        dapp: getDappRequestData(verifiedDapp)
      })

      expect(signMessageController.signingAuthRequirement).toEqual({
        firstTimeRecipients: [],
        unauthenticatedDapps: [{ id: verifiedDapp.id, name: verifiedDapp.name }]
      })
    })

    test('a dapp that has already been confirmed for does not require it', async () => {
      dappsCtrl.updateDapp(verifiedDapp.id, { signingAuthenticated: true })

      await signMessageController.init({
        messageToSign,
        dapp: getDappRequestData(verifiedDapp)
      })

      expect(signMessageController.signingAuthRequirement).toBe(null)

      dappsCtrl.updateDapp(verifiedDapp.id, { signingAuthenticated: false })
    })

    // The site of a WalletConnect app is the app's own claim, so a confirmation the user gave to
    // that site must not carry over to an app that could not be confirmed to be it
    test.each([['UNKNOWN'], ['INVALID'], [undefined]] as const)(
      'a confirmed dapp requires it again over WalletConnect when the app is not confirmed to be it (%s)',
      async (wcOriginVerification) => {
        const wcSession = new Session({
          tabId: 300,
          url: verifiedDapp.url,
          wcTopic: 'wc-topic',
          wcOriginVerification
        })
        dappsCtrl.dappSessions[wcSession.sessionId] = wcSession
        dappsCtrl.updateDapp(verifiedDapp.id, { signingAuthenticated: true })

        try {
          await signMessageController.init({
            messageToSign,
            dapp: { ...getDappRequestData(verifiedDapp), sessionId: wcSession.sessionId }
          })

          expect(signMessageController.signingAuthRequirement).toEqual({
            firstTimeRecipients: [],
            unauthenticatedDapps: [{ id: verifiedDapp.id, name: verifiedDapp.name }]
          })
        } finally {
          dappsCtrl.updateDapp(verifiedDapp.id, { signingAuthenticated: false })
          delete dappsCtrl.dappSessions[wcSession.sessionId]
        }
      }
    )

    test('a confirmed dapp does not require it again over WalletConnect when the app is confirmed to be it', async () => {
      const wcSession = new Session({
        tabId: 301,
        url: verifiedDapp.url,
        wcTopic: 'wc-topic',
        wcOriginVerification: 'VALID'
      })
      dappsCtrl.dappSessions[wcSession.sessionId] = wcSession
      dappsCtrl.updateDapp(verifiedDapp.id, { signingAuthenticated: true })

      try {
        await signMessageController.init({
          messageToSign,
          dapp: { ...getDappRequestData(verifiedDapp), sessionId: wcSession.sessionId }
        })

        expect(signMessageController.signingAuthRequirement).toBe(null)
      } finally {
        dappsCtrl.updateDapp(verifiedDapp.id, { signingAuthenticated: false })
        delete dappsCtrl.dappSessions[wcSession.sessionId]
      }
    })

    // The dapp id is the hostname while the domain is the registrable one, so the two differ for
    // anything not sitting on a bare domain - which is most real dapps
    test('a dapp on a subdomain requires it, the same as one on a bare domain', async () => {
      const subdomainDapp = makeDapp({
        id: 'app.sub-dapp-test.com',
        name: 'Subdomain Dapp',
        url: 'https://app.sub-dapp-test.com'
      })
      await dappsCtrl.addDapp(subdomainDapp)

      await signMessageController.init({
        messageToSign,
        dapp: getDappRequestData(subdomainDapp)
      })

      expect(signMessageController.signingAuthRequirement).toEqual({
        firstTimeRecipients: [],
        unauthenticatedDapps: [{ id: subdomainDapp.id, name: subdomainDapp.name }]
      })
    })

    test('a dapp the catalog does not know does not require it, as it cannot be remembered', async () => {
      await signMessageController.init({
        messageToSign,
        dapp: { name: 'Unknown', icon: '', url: 'https://not-in-the-catalog.example' }
      })

      expect(signMessageController.signingAuthRequirement).toBe(null)
    })

    test('a message with no dapp behind it does not require it', async () => {
      await signMessageController.init({ messageToSign })

      expect(signMessageController.signingAuthRequirement).toBe(null)
    })

    test('a dapp that has not been confirmed for does not require it outside of mobile', async () => {
      const extensionSignMessageController = new SignMessageController(
        keystoreCtrl,
        providersCtrl,
        networksCtrl,
        accountsCtrl,
        {},
        inviteCtrl,
        undefined,
        dappsCtrl,
        undefined,
        'browser-webkit'
      )
      await extensionSignMessageController.init({
        messageToSign,
        dapp: getDappRequestData(verifiedDapp)
      })

      expect(extensionSignMessageController.signingAuthRequirement).toBe(null)
    })
  })

  describe('scam check of the addresses in the message', () => {
    const SCAM_ADDRESS = '0x20a9ff01b49cd8967cdd8081c547236eed1d1a4e'
    const SCAM_LIST = {
      version: 1,
      updatedAt: Date.now(),
      domains: [],
      addresses: [SCAM_ADDRESS]
    }
    const FLAGGED_BANNER = {
      id: ADDRESS_CHECK_BANNER_IDS.BLACKLISTED,
      type: 'error',
      title: 'Potentially harmful message',
      text: 'The address in this message was flagged as dangerous. Proceed at your own risk.'
    }

    const makePermit = (spender: string): Message => {
      const permit = createPermitTypedMessage()
      if (permit.content.kind !== 'typedMessage') throw new Error('The permit is not typed data')

      permit.content.message.spender = spender
      permit.content.types.EIP712Domain = [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' }
      ]
      return permit
    }

    /** A message no humanizer knows, with an address in a text field of a nested list */
    const makeUnknownTypedMessage = (recipient: string): Message => ({
      fromRequestId: 3,
      accountAddr: account.addr,
      chainId: 1n,
      signature: null,
      content: {
        kind: 'typedMessage',
        domain: { name: 'Unknown app' },
        types: {
          EIP712Domain: [{ name: 'name', type: 'string' }],
          Payout: [
            { name: 'destination', type: 'string' },
            { name: 'amount', type: 'uint256' }
          ],
          UnknownBatch: [{ name: 'payouts', type: 'Payout[]' }]
        },
        primaryType: 'UnknownBatch',
        message: { payouts: [{ destination: recipient, amount: '1' }] }
      }
    })

    const makeControllers = async ({
      scamList,
      isListLoaded = true,
      otherAccounts = []
    }: {
      scamList?: typeof SCAM_LIST
      isListLoaded?: boolean
      otherAccounts?: Account[]
    } = {}) => {
      const { mainCtrl } = await makeMainController(
        async (storageCtrl) => {
          await storageCtrl.set('accounts', [account, ...otherAccounts])
          await storageCtrl.set('selectedAccount', account.addr)
          if (scamList) await storageCtrl.set('phishing', scamList)
        },
        {
          skipDappsAndPhishingInit: true,
          overrides: {
            fetch: async () => {
              throw new Error('No network in this test')
            }
          }
        }
      )
      if (isListLoaded) await mainCtrl.phishing.init()

      const accounts = {
        initialLoadPromise: Promise.resolve(),
        accounts: [account],
        getOrFetchAccountOnChainState: async () => accountOnchainState
      } as unknown as IAccountsController
      const controller = new SignMessageController(
        mainCtrl.keystore,
        mainCtrl.providers,
        mainCtrl.networks,
        accounts,
        {},
        mainCtrl.invite,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        mainCtrl.phishing
      )

      return { controller, phishing: mainCtrl.phishing }
    }

    const waitForSafetyChecks = async (controller: SignMessageController) => {
      while (controller.safetyChecksLoading)
        await new Promise((resolve) => {
          setTimeout(resolve, 0)
        })
    }

    test('flags a permit that lets a listed address spend a token', async () => {
      const { controller } = await makeControllers({ scamList: SCAM_LIST })

      await controller.init({ messageToSign: makePermit(SCAM_ADDRESS) })
      expect(controller.safetyChecksLoading).toBe(true)
      await waitForSafetyChecks(controller)

      expect(controller.banners).toEqual([FLAGGED_BANNER])
      // What the screen colors the spender with
      const shownSpender = flattenHumanizerVisualizations(
        controller.humanizedMessage?.fullVisualization
      ).find(({ address }) => address === SCAM_ADDRESS)
      expect(shownSpender).toMatchObject({ type: 'address', verification: 'BLACKLISTED' })
    })

    test('calls a listed token a token, even though it is also an address of the raw message', async () => {
      const token = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
      const { controller } = await makeControllers({
        scamList: { ...SCAM_LIST, addresses: [token] }
      })

      await controller.init({
        messageToSign: makePermit('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8')
      })
      await waitForSafetyChecks(controller)

      expect(controller.banners).toEqual([
        {
          ...FLAGGED_BANNER,
          text: 'The token in this message was flagged as dangerous. Proceed at your own risk.'
        }
      ])
    })

    test.each([
      { description: 'in lower case', recipient: SCAM_ADDRESS },
      {
        description: 'with a casing that breaks its checksum',
        recipient: `0x${SCAM_ADDRESS.slice(2).toUpperCase()}`
      }
    ])(
      'flags a listed address $description in a message that cannot be humanized',
      async ({ recipient }) => {
        const { controller } = await makeControllers({ scamList: SCAM_LIST })

        await controller.init({ messageToSign: makeUnknownTypedMessage(recipient) })
        await waitForSafetyChecks(controller)

        expect(controller.humanizedMessage?.fullVisualization).toBeUndefined()
        expect(controller.banners).toEqual([FLAGGED_BANNER])
        expect(controller.addressesStatus).toEqual({ [SCAM_ADDRESS]: 'BLACKLISTED' })
      }
    )

    test('checks the other accounts of the wallet too', async () => {
      const otherAccount: Account = {
        ...account,
        addr: getAddress(SCAM_ADDRESS),
        associatedKeys: [getAddress(SCAM_ADDRESS)]
      }
      const { controller } = await makeControllers({
        scamList: SCAM_LIST,
        otherAccounts: [otherAccount]
      })

      await controller.init({ messageToSign: makePermit(otherAccount.addr) })
      await waitForSafetyChecks(controller)

      expect(controller.banners).toEqual([FLAGGED_BANNER])
    })

    test('shows nothing when only the account that signs is listed', async () => {
      const { controller } = await makeControllers({
        scamList: { ...SCAM_LIST, addresses: [SCAM_ADDRESS, account.addr.toLowerCase()].sort() }
      })

      await controller.init({
        messageToSign: makePermit('0x77777777789A8BBEE6C64381e5E89E501fb0e4c8')
      })
      await waitForSafetyChecks(controller)

      // The account is the owner in the permit
      expect(controller.addressesStatus).not.toHaveProperty(account.addr.toLowerCase())
      expect(controller.banners).toEqual([])
    })

    test('warns that the addresses could not be checked when there is no scam list', async () => {
      const { restore } = suppressConsole()
      const { controller, phishing } = await makeControllers({ isListLoaded: false })
      // makeMainController stubs the download out, but this test is about it failing
      jest.mocked(PhishingController.prototype.continuouslyUpdatePhishing).mockRestore()

      await controller.init({ messageToSign: makePermit(SCAM_ADDRESS) })
      expect(controller.safetyChecksLoading).toBe(true)
      // Starts the download of the list, which fails
      await phishing.init()
      await waitForSafetyChecks(controller)
      phishing.updatePhishingInterval.stop()
      restore()

      expect(controller.banners).toEqual([
        {
          id: ADDRESS_CHECK_BANNER_IDS.FAILED_TO_GET,
          type: 'warning',
          title: 'Safety check unavailable',
          text: "We couldn't check the addresses or tokens in this message for malicious activity. Proceed with caution."
        }
      ])
    })

    test('a late result of a replaced message changes nothing on the next one', async () => {
      const { controller, phishing } = await makeControllers({
        scamList: SCAM_LIST,
        isListLoaded: false
      })
      const checkSpy = jest.spyOn(phishing, 'updateAddressesBlacklistedStatus')

      await controller.init({ messageToSign: makePermit(SCAM_ADDRESS) })
      expect(controller.safetyChecksLoading).toBe(true)
      await controller.init({ messageToSign })
      expect(controller.safetyChecksLoading).toBe(false)

      // The list arrives, so the check of the first message finishes
      await phishing.init()
      await checkSpy.mock.results[0]!.value

      expect(controller.messageToSign).toEqual(messageToSign)
      expect(controller.banners).toEqual([])
      expect(controller.addressesStatus).toEqual({})

      // The same list does flag the first message, so the result above was dropped, not missing
      await controller.init({ messageToSign: makePermit(SCAM_ADDRESS) })
      await waitForSafetyChecks(controller)
      expect(controller.banners).toEqual([FLAGGED_BANNER])
    })
  })

  describe('dapp verification banners', () => {
    test('should return loading banners', () => {
      signMessageController.dapp = getDappRequestData(loadingDapp)

      expect(signMessageController.banners).toEqual([
        {
          id: DAPP_VERIFICATION_BANNER_IDS.LOADING,
          type: 'warning',
          title: 'Safety check in progress',
          text: "We're still verifying the app. Please wait, or make sure you trust it before signing requests."
        }
      ])
    })

    test('should return failed verification banners', () => {
      signMessageController.dapp = getDappRequestData(failedDapp)

      expect(signMessageController.banners).toEqual([
        {
          id: DAPP_VERIFICATION_BANNER_IDS.FAILED_TO_GET_OR_UNKNOWN,
          type: 'warning',
          title: "App couldn't be verified",
          text: "We couldn't verify the app. Make sure you trust it before signing requests."
        }
      ])
    })

    test('should return blacklisted banners', () => {
      signMessageController.dapp = getDappRequestData(blacklistedDapp)

      expect(signMessageController.banners).toEqual([
        {
          id: DAPP_VERIFICATION_BANNER_IDS.BLACKLISTED,
          type: 'error',
          title: 'Potentially harmful app',
          text: "This app didn't pass our safety check. Proceed at your own risk."
        }
      ])
    })

    test('should not return not-in-catalog banners', () => {
      signMessageController.dapp = getDappRequestData(customDapp)

      expect(signMessageController.banners).toEqual([])
    })

    test('should not return banners when the dapp is verified and in the default catalog', () => {
      signMessageController.dapp = getDappRequestData(verifiedDapp)

      expect(signMessageController.banners).toEqual([])
    })

    // Scenario: dApp's own domain is in SUSPICIOUS_HOSTING_DOMAINS (e.g. my-dapp.vercel.app)
    // intrinsic=SUSPICIOUS_HOSTING → SUSPICIOUS_HOSTING warning banner
    test('should return SUSPICIOUS_HOSTING warning banner for dapps on suspicious hosting platforms', () => {
      signMessageController.dapp = getDappRequestData(suspiciousHostingDapp)

      expect(signMessageController.banners).toEqual([
        {
          id: DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING,
          type: 'warning',
          title: 'Suspicious app hosting',
          text: 'This app is hosted on a shared platform commonly used for phishing. Be careful - do not sign unless you are certain you trust it.',
          // The dApp is on its own vercel.app subdomain, so the user may mark it as trusted.
          trustableDappUrls: [suspiciousHostingDapp.url]
        }
      ])
    })

    // Scenario: VERIFIED dApp loaded as iframe inside a sites.google.com tab
    // intrinsic=VERIFIED, context=SUSPICIOUS_HOSTING → SUSPICIOUS_HOSTING warning banner
    // The context comes from the session's own top frame, which the browser reports on every
    // request, so the hosting page does not need a session of its own.
    test('should return SUSPICIOUS_HOSTING banner from frame context when dApp is an iframe in a suspicious hosting tab', () => {
      const verifiedDappSession = new Session({
        tabId: 200,
        windowId: 1,
        url: verifiedDapp.url,
        frameId: 2,
        topFrameUrl: 'https://sites.google.com/view/fake-dapp'
      })
      dappsCtrl.dappSessions[verifiedDappSession.sessionId] = verifiedDappSession

      signMessageController.dapp = {
        ...getDappRequestData(verifiedDapp),
        sessionId: verifiedDappSession.sessionId
      }

      try {
        expect(signMessageController.banners[0]?.id).toBe(
          DAPP_VERIFICATION_BANNER_IDS.SUSPICIOUS_HOSTING
        )
        expect(signMessageController.banners[0]?.type).toBe('warning')
      } finally {
        delete dappsCtrl.dappSessions[verifiedDappSession.sessionId]
      }
    })

    test('shows the loading banner while the dapps controller is still loading and clears it once resolved', async () => {
      const signMessageCtrl = new SignMessageController(
        keystoreCtrl,
        providersCtrl,
        networksCtrl,
        accountsCtrl,
        {},
        inviteCtrl,
        undefined,
        dappsCtrl
      )

      // Until the dapps controller finishes its initial storage load (e.g. right after a service
      // worker restart), verification is unknown and must be reported as in progress, never as
      // failed. A never-resolving promise holds it in that pending state.
      dappsCtrl.initialLoadPromise = new Promise<void>(() => {})

      try {
        await signMessageCtrl.init({ messageToSign, dapp: getDappRequestData(verifiedDapp) })
        // Flush the background humanization so its emit can't be mistaken for the one we assert on
        await new Promise((resolve) => {
          setTimeout(resolve, 0)
        })
        expect(signMessageCtrl.banners).toEqual([
          {
            id: DAPP_VERIFICATION_BANNER_IDS.LOADING,
            type: 'warning',
            title: 'Safety check in progress',
            text: "We're still verifying the app. Please wait, or make sure you trust it before signing requests."
          }
        ])

        let emitsCount = 0
        const unsubscribe = signMessageCtrl.onUpdate(() => {
          emitsCount++
        })

        // The load completes and the dapps controller emits; the controller must re-emit so the
        // loading banner is replaced by the resolved state (verified dapp in catalog → no banner).
        dappsCtrl.initialLoadPromise = undefined
        await dappsCtrl.forceEmitUpdate()

        expect(emitsCount).toBeGreaterThan(0)
        expect(signMessageCtrl.banners).toEqual([])

        unsubscribe()
      } finally {
        dappsCtrl.initialLoadPromise = undefined
      }
    })
  })
})
