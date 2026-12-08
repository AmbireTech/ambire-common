import { hexlify, toUtf8Bytes, ZeroAddress } from 'ethers'
import { createSiweMessage, CreateSiweMessageParameters } from 'viem/siwe'

import { mockInternalKeys } from '../../../test/helpers'
import { suppressConsoleBeforeEach } from '../../../test/helpers/console'
import { makeMainController } from '../../../test/helpers/mainController'
import { DEFAULT_ACCOUNT_LABEL } from '../../consts/account'
import { AutoLoginPolicy, AutoLoginSettings } from '../../interfaces/autoLogin'
import { StorageController } from '../storage/storage'
import { AutoLoginController } from './autoLogin'

const EOA_ACC = {
  addr: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8',
  associatedKeys: ['0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'],
  creation: null,
  initialPrivileges: [],
  preferences: {
    label: DEFAULT_ACCOUNT_LABEL,
    pfp: '0x77777777789A8BBEE6C64381e5E89E501fb0e4c8'
  }
}

const HW_ACC = {
  ...EOA_ACC,
  addr: '0xAa0e9a1E2D2CcF2B867fda047bb5394BEF1883E0',
  associatedKeys: ['0xAa0e9a1E2D2CcF2B867fda047bb5394BEF1883E0']
}

const accounts = [EOA_ACC, HW_ACC]

const prepareTest = async (
  initialSetStorage?: (storageCtrl: StorageController) => Promise<void>
) => {
  const mockEOAKeys = mockInternalKeys([EOA_ACC])
  const { mainCtrl, storageCtrl } = await makeMainController(async (storageCtrl) => {
    await storageCtrl.set('keystoreKeys', mockEOAKeys)
    await storageCtrl.set('accounts', accounts)
    if (initialSetStorage) await initialSetStorage(storageCtrl)
  })

  return {
    controller: mainCtrl.autoLogin,
    storageCtrl
  }
}

const generateSiweMessage = (
  overrides: Partial<CreateSiweMessageParameters> = {},
  modifyFunc?: (message: string) => string
) => {
  let message = createSiweMessage({
    domain: 'docs.fileverse.io',
    address: EOA_ACC.addr as `0x${string}`,
    statement: 'Sign in to docs.fileverse.io',
    uri: 'https://docs.fileverse.io/login',
    version: '1',
    chainId: 1,
    resources: ['https://privy.io'],
    nonce: hexlify(toUtf8Bytes('100')),
    ...overrides
  })

  if (modifyFunc) {
    message = modifyFunc(message)
  }

  return hexlify(toUtf8Bytes(message)) as `0x${string}`
}

describe('AutoLoginController', () => {
  suppressConsoleBeforeEach()

  it('Should load policies and settings from storage', async () => {
    const POLICIES: AutoLoginPolicy[] = [
      {
        domain: 'docs.fileverse.io',
        uriPrefix: 'https://docs.fileverse.io/login',
        allowedChains: [1, 137],
        allowedResources: ['https://privy.io'],
        supportsEIP6492: false,
        expiresAt: Date.now() + 60000,
        lastAuthenticated: Date.now()
      },
      {
        domain: 'sigtool.ambire.com',
        uriPrefix: 'https://sigtool.ambire.com/',
        allowedChains: [1, 10, 137, 42161],
        allowedResources: [],
        supportsEIP6492: false,
        expiresAt: Date.now() + 60000,
        lastAuthenticated: Date.now() - 30000
      }
    ]
    const SETTINGS: AutoLoginSettings = {
      enabled: true,
      duration: 60 * 60 * 60 * 24
    }

    const { controller } = await prepareTest(async (s) => {
      await s.set('autoLoginPolicies', {
        [EOA_ACC.addr]: POLICIES
      })
      await s.set('autoLoginSettings', SETTINGS)
    })

    expect(controller).toBeDefined()
    expect(controller.settings).toEqual(SETTINGS)
    expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual(POLICIES)
    expect(controller.getAccountPolicies(HW_ACC.addr)).toEqual([])
  })
  describe('getParsedSiweMessage', () => {
    suppressConsoleBeforeEach()

    it('text message - should return null', async () => {
      const message = AutoLoginController.getParsedSiweMessage('Hello world', '')

      expect(message).toBeNull()
    })
    it('invalid siwe - should return null', async () => {
      const malformedMessage = hexlify(
        toUtf8Bytes(
          createSiweMessage({
            domain: 'docs.fileverse.io',
            address: EOA_ACC.addr as `0x${string}`,
            statement: 'Sign in to docs.fileverse.io',
            uri: 'https://docs.fileverse.io/login',
            version: '1',
            chainId: 1,
            resources: ['https://privy.io'],
            nonce: hexlify(toUtf8Bytes('100'))
          }).slice(-50)
        )
      ) as `0x${string}`

      const message = AutoLoginController.getParsedSiweMessage(
        malformedMessage,
        'https://docs.fileverse.io'
      )

      expect(message).toBeNull()

      const malformedMessage2 = hexlify(
        toUtf8Bytes(
          `
docs.fileverse.io wants you to sign in with your Ethereum account:
0x6de5cD22bC8A54b028E54fC3a7D5b102C7F72109

By signing, you are proving you own this wallet and logging in. This does not initiate a transaction or cost any fees.

URI: https://docs.fileverse.io
          `
        )
      ) as `0x${string}`

      const message2 = AutoLoginController.getParsedSiweMessage(
        malformedMessage2,
        'https://docs.fileverse.io'
      )

      expect(message2).toBeNull()
    })
    it('lowercase address - should still parse the message', async () => {
      const malformedMessage = generateSiweMessage(undefined, (message) => {
        const newMessage = message.replace(EOA_ACC.addr, EOA_ACC.addr.toLowerCase())
        expect(newMessage).toContain(EOA_ACC.addr.toLowerCase())
        expect(newMessage).not.toContain(EOA_ACC.addr)

        return newMessage
      })

      const parsed = AutoLoginController.getParsedSiweMessage(
        malformedMessage,
        'https://docs.fileverse.io'
      )

      expect(parsed).toBeDefined()
    })
    it('non utf8 hex message - should return null', async () => {
      const message = AutoLoginController.getParsedSiweMessage(
        '0xcc843bfa94ca4cd39e4b72250386ae369142840c6760815d0d758922f1999a04',
        'https://docs.fileverse.io'
      )

      expect(message).toBeNull()
    })
    it('check whether the request origin matches the SIWE domain to protect against phishing', async () => {
      const siwe = generateSiweMessage()

      const status = AutoLoginController.getParsedSiweMessage(
        siwe,
        'https://some-phishing-site.com'
      )!.status

      expect(status).toBe('domain-mismatch')
    })
    it('sibling subdomain of the SIWE domain should be treated as a domain mismatch', async () => {
      const siwe = generateSiweMessage()

      const status = AutoLoginController.getParsedSiweMessage(
        siwe,
        'https://evil.fileverse.io'
      )!.status

      expect(status).toBe('domain-mismatch')
    })
    it('www. prefix on the request origin should still match the SIWE domain', async () => {
      const siwe = generateSiweMessage()

      const status = AutoLoginController.getParsedSiweMessage(
        siwe,
        'https://www.docs.fileverse.io'
      )!.status

      expect(status).toBe('valid')
    })
    it('mismatching ports should be treated as a domain mismatch', async () => {
      const siwe = generateSiweMessage({ domain: 'docs.fileverse.io:3000' })

      const status = AutoLoginController.getParsedSiweMessage(
        siwe,
        'https://docs.fileverse.io:4000'
      )!.status

      expect(status).toBe('domain-mismatch')
    })
    it('not before in the future - should return status invalid', async () => {
      const malformedMessage = generateSiweMessage({
        notBefore: new Date(Date.now() + 60000)
      })
      const message = AutoLoginController.getParsedSiweMessage(
        malformedMessage,
        'https://docs.fileverse.io'
      )

      expect(message?.status).toBe('invalid')
    })
    it('malformed siwe message - should return null', async () => {
      const malformedMessage = generateSiweMessage(undefined, (message) =>
        message.replace(/Resources:\n- https:\/\/privy.io/, 'Resources:\n- invaliduri')
      )
      const message = AutoLoginController.getParsedSiweMessage(
        malformedMessage,
        'https://docs.fileverse.io'
      )

      expect(message).toBeNull()
    })
    it('expired siwe - should return status invalid', async () => {
      const expiredSiwe = generateSiweMessage({
        expirationTime: new Date(Date.now() - 1000)
      })
      const message = AutoLoginController.getParsedSiweMessage(
        expiredSiwe,
        'https://docs.fileverse.io'
      )

      expect(message?.status).toBe('invalid')
    })
    it('typed message - should return null', async () => {
      const typedMessage = {
        types: {
          EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'version', type: 'string' },
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          Person: [
            { name: 'name', type: 'string' },
            { name: 'wallet', type: 'address' }
          ],
          Mail: [
            { name: 'from', type: 'Person' },
            { name: 'to', type: 'Person' },
            { name: 'contents', type: 'string' }
          ]
        },
        primaryType: 'Mail',
        domain: {
          name: 'Ether Mail',
          version: '1',
          chainId: 1,
          verifyingContract: ZeroAddress
        },
        message: {
          from: {
            name: 'Cow',
            wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826'
          },
          to: {
            name: 'Bob',
            wallet: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB'
          },
          contents: 'Hello, Bob!'
        }
      }

      const message = AutoLoginController.getParsedSiweMessage(
        typedMessage as any,
        'https://docs.fileverse.io'
      )

      expect(message).toBeNull()
    })
    it('valid siwe - should return parsed message', async () => {
      const siwe = generateSiweMessage()

      const resp = AutoLoginController.getParsedSiweMessage(siwe, 'https://docs.fileverse.io')

      const message = resp?.parsedSiwe

      expect(message).toBeDefined()
      expect(message?.domain).toBe('docs.fileverse.io')
      expect(message?.address).toBe(EOA_ACC.addr)
      expect(message?.uri).toBe('https://docs.fileverse.io/login')
      expect(message?.chainId).toBe(1)
      expect(message?.resources).toEqual(['https://privy.io'])
    })
  })
  it("autoLogin throws an error if there isn't an internal key", async () => {
    const { controller } = await prepareTest()

    const message = generateSiweMessage()

    await expect(
      controller.autoLogin({
        chainId: 1n,
        accountAddr: HW_ACC.addr,
        message
      })
    ).rejects.toThrow('No internal key available for signing')
  })
  describe('getAutoLoginStatus', () => {
    suppressConsoleBeforeEach()

    const MOCK_POLICY: AutoLoginPolicy = {
      domain: 'docs.fileverse.io',
      uriPrefix: 'https://docs.fileverse.io/login',
      allowedChains: [1, 137],
      allowedResources: ['https://privy.io'],
      supportsEIP6492: false,
      expiresAt: Date.now() + 60000,
      lastAuthenticated: Date.now()
    }
    it('returns "active" for valid policy', async () => {
      const { controller } = await prepareTest((s) => {
        return s.set('autoLoginPolicies', {
          [EOA_ACC.addr]: [MOCK_POLICY]
        })
      })

      expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([MOCK_POLICY])

      const siwe = generateSiweMessage()

      const status = controller.getAutoLoginStatus(
        AutoLoginController.getParsedSiweMessage(siwe, 'https://docs.fileverse.io')!.parsedSiwe
      )

      expect(status).toBe('active')
    })
    it('returns "no-policy" if there is no policy', async () => {
      const { controller } = await prepareTest((s) => {
        return s.set('autoLoginPolicies', {
          [EOA_ACC.addr]: [MOCK_POLICY]
        })
      })

      expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([MOCK_POLICY])

      const siwe = generateSiweMessage({
        domain: 'some-other-domain.com',
        uri: 'https://some-other-domain.com/login'
      })

      const status = controller.getAutoLoginStatus(
        AutoLoginController.getParsedSiweMessage(siwe, 'https://some-other-domain.com')!.parsedSiwe
      )

      expect(status).toBe('no-policy')
    })
    it('returns "expired" for expired policy', async () => {
      const expiredPolicy = {
        ...MOCK_POLICY,
        expiresAt: Date.now() - 1000
      }

      const { controller } = await prepareTest((s) => {
        return s.set('autoLoginPolicies', {
          [EOA_ACC.addr]: [expiredPolicy]
        })
      })

      expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([expiredPolicy])

      const siwe = generateSiweMessage()

      const status = controller.getAutoLoginStatus(
        AutoLoginController.getParsedSiweMessage(siwe, 'https://docs.fileverse.io')!.parsedSiwe
      )

      expect(status).toBe('expired')
    })
    it('returns "unsupported" if the account doesn\'t have an internal key', async () => {
      const { controller } = await prepareTest((s) => {
        return s.set('autoLoginPolicies', {
          [HW_ACC.addr]: [MOCK_POLICY]
        })
      })

      expect(controller.getAccountPolicies(HW_ACC.addr)).toEqual([MOCK_POLICY])

      const siwe = generateSiweMessage({
        address: HW_ACC.addr as `0x${string}`
      })

      const status = controller.getAutoLoginStatus(
        AutoLoginController.getParsedSiweMessage(siwe, 'https://docs.fileverse.io')!.parsedSiwe
      )

      expect(status).toBe('unsupported')
    })
  })
  it('onSiweMessageSigned creates a policy', async () => {
    const { controller } = await prepareTest()

    const { parsedSiwe } = AutoLoginController.getParsedSiweMessage(
      generateSiweMessage({
        domain: 'some-domain.com',
        uri: 'https://some-domain.com/login',
        chainId: 1
      }),
      'https://some-domain.com'
    )!

    const policy = await controller.onSiweMessageSigned(
      parsedSiwe,
      true,
      controller.settings.duration
    )

    if (!policy) throw new Error('Policy not created')

    expect(policy).toBeDefined()
    expect(policy.domain).toBe(parsedSiwe.domain)
    expect(policy.uriPrefix).toBe(parsedSiwe.uri)
    expect(policy.allowedChains).toEqual([Number(parsedSiwe.chainId)])
    expect(policy.allowedResources).toEqual(parsedSiwe.resources)
    expect(policy.supportsEIP6492).toBe(false)
    expect(policy.expiresAt).toBeGreaterThan(Date.now())
    expect(policy.lastAuthenticated).toBeLessThanOrEqual(Date.now())
  })
  it('onSiweMessageSigned updates existing policies', async () => {
    const EXISTING_POLICY: AutoLoginPolicy = {
      domain: 'docs.fileverse.io',
      uriPrefix: 'https://docs.fileverse.io/login',
      allowedChains: [1],
      allowedResources: ['https://privy.io'],
      supportsEIP6492: false,
      expiresAt: Date.now() + 60000,
      lastAuthenticated: Date.now()
    }

    const { controller } = await prepareTest((s) => {
      return s.set('autoLoginPolicies', {
        [EOA_ACC.addr]: [EXISTING_POLICY]
      })
    })

    const { parsedSiwe } = AutoLoginController.getParsedSiweMessage(
      generateSiweMessage({
        chainId: 137,
        resources: ['https://privy.io', 'https://fileverse.io']
      }),
      'https://docs.fileverse.io'
    )!

    const policy = await controller.onSiweMessageSigned(
      parsedSiwe,
      true,
      controller.settings.duration
    )

    if (!policy) throw new Error('Policy not created')

    expect(policy).toBeDefined()
    expect(policy.domain).toBe(EXISTING_POLICY.domain)
    expect(policy.uriPrefix).toBe(EXISTING_POLICY.uriPrefix)
    expect(policy.allowedChains).toEqual([1, 137])
    expect(policy.allowedResources).toEqual(['https://privy.io', 'https://fileverse.io'])
    expect(policy.supportsEIP6492).toBe(false)
    expect(policy.expiresAt).toBeGreaterThan(EXISTING_POLICY.expiresAt)
    expect(policy.lastAuthenticated).toBeGreaterThan(EXISTING_POLICY.lastAuthenticated)
  })
  it('onSiweMessageSigned does not create a policy if autoLogin is disabled', async () => {
    const { controller } = await prepareTest()

    const { parsedSiwe } = AutoLoginController.getParsedSiweMessage(
      generateSiweMessage(),
      'https://docs.fileverse.io'
    )!

    const policy = await controller.onSiweMessageSigned(
      parsedSiwe,
      false,
      controller.settings.duration
    )

    expect(policy).toBeNull()
  })
  it('revokePolicy works', async () => {
    const EXISTING_POLICY: AutoLoginPolicy = {
      domain: 'docs.fileverse.io',
      uriPrefix: 'https://docs.fileverse.io/login',
      allowedChains: [1],
      allowedResources: ['https://privy.io'],
      supportsEIP6492: false,
      expiresAt: Date.now() + 60000,
      lastAuthenticated: Date.now()
    }

    const { controller } = await prepareTest((s) => {
      return s.set('autoLoginPolicies', {
        [EOA_ACC.addr]: [EXISTING_POLICY]
      })
    })

    expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([EXISTING_POLICY])

    await controller.revokePolicy(EOA_ACC.addr, EXISTING_POLICY.domain, EXISTING_POLICY.uriPrefix)

    expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([])
  })
  it('revokeAllPoliciesForDomain works', async () => {
    const POLICY_1: AutoLoginPolicy = {
      domain: 'docs.fileverse.io',
      uriPrefix: 'https://docs.fileverse.io/login',
      allowedChains: [1],
      allowedResources: ['https://privy.io'],
      supportsEIP6492: false,
      expiresAt: Date.now() + 60000,
      lastAuthenticated: Date.now()
    }

    const POLICY_2: AutoLoginPolicy = {
      domain: 'docs.fileverse.io',
      uriPrefix: 'https://docs.fileverse.io/admin',
      allowedChains: [1, 137],
      allowedResources: ['https://privy.io'],
      supportsEIP6492: false,
      expiresAt: Date.now() + 60000,
      lastAuthenticated: Date.now()
    }

    const OTHER_DOMAIN_POLICY: AutoLoginPolicy = {
      domain: 'other-site.com',
      uriPrefix: 'https://other-site.com/login',
      allowedChains: [1],
      allowedResources: [],
      supportsEIP6492: false,
      expiresAt: Date.now() + 60000,
      lastAuthenticated: Date.now()
    }

    const { controller } = await prepareTest((s) => {
      return s.set('autoLoginPolicies', {
        [EOA_ACC.addr]: [POLICY_1, POLICY_2, OTHER_DOMAIN_POLICY]
      })
    })

    expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([
      POLICY_1,
      POLICY_2,
      OTHER_DOMAIN_POLICY
    ])

    await controller.revokeAllPoliciesForDomain('https://docs.fileverse.io')

    expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([OTHER_DOMAIN_POLICY])
  })

  it('revokeAllPoliciesForDomain removes policies across multiple accounts', async () => {
    const SHARED_POLICY: AutoLoginPolicy = {
      domain: 'docs.fileverse.io',
      uriPrefix: 'https://docs.fileverse.io/login',
      allowedChains: [1],
      allowedResources: ['https://privy.io'],
      supportsEIP6492: false,
      expiresAt: Date.now() + 60000,
      lastAuthenticated: Date.now()
    }

    const EOA_POLICY: AutoLoginPolicy = {
      domain: 'eoa-only.com',
      uriPrefix: 'https://eoa-only.com/login',
      allowedChains: [1],
      allowedResources: [],
      supportsEIP6492: false,
      expiresAt: Date.now() + 60000,
      lastAuthenticated: Date.now()
    }

    const HW_POLICY: AutoLoginPolicy = {
      domain: 'hw-only.com',
      uriPrefix: 'https://hw-only.com/login',
      allowedChains: [137],
      allowedResources: [],
      supportsEIP6492: false,
      expiresAt: Date.now() + 60000,
      lastAuthenticated: Date.now()
    }

    const { controller } = await prepareTest((s) => {
      return s.set('autoLoginPolicies', {
        [EOA_ACC.addr]: [SHARED_POLICY, EOA_POLICY],
        [HW_ACC.addr]: [SHARED_POLICY, HW_POLICY]
      })
    })

    // Verify initial state
    expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([SHARED_POLICY, EOA_POLICY])
    expect(controller.getAccountPolicies(HW_ACC.addr)).toEqual([SHARED_POLICY, HW_POLICY])

    // Remove the shared policy from all accounts
    await controller.revokeAllPoliciesForDomain('https://docs.fileverse.io')

    // Verify the shared policy is removed from both accounts, but other policies remain
    expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([EOA_POLICY])
    expect(controller.getAccountPolicies(HW_ACC.addr)).toEqual([HW_POLICY])
  })

  it('revokeAllPoliciesForDomain removes every policy of the host and keeps other hosts', async () => {
    const buildPolicy = (domain: string, uriPrefix: string): AutoLoginPolicy => ({
      domain,
      uriPrefix,
      allowedChains: [1],
      allowedResources: [],
      supportsEIP6492: false,
      expiresAt: Date.now() + 60000,
      lastAuthenticated: Date.now()
    })
    const ROOT_SLASH_POLICY = buildPolicy('app.example.com', 'https://app.example.com/')
    const PATH_POLICY = buildPolicy('app.example.com', 'https://app.example.com/login')
    const WWW_DOMAIN_POLICY = buildPolicy('www.app.example.com', 'https://www.app.example.com/')
    const PORT_POLICY = buildPolicy('app.example.com:8443', 'https://app.example.com:8443/')
    const OTHER_HOST_POLICY = buildPolicy(
      'app.example.com.other.tld',
      'https://app.example.com.other.tld/'
    )
    const SIBLING_POLICY = buildPolicy('sub.app.example.com', 'https://sub.app.example.com/')

    const { controller } = await prepareTest((s) =>
      s.set('autoLoginPolicies', {
        [EOA_ACC.addr]: [ROOT_SLASH_POLICY, PATH_POLICY, OTHER_HOST_POLICY],
        [HW_ACC.addr]: [WWW_DOMAIN_POLICY, PORT_POLICY, SIBLING_POLICY]
      })
    )

    await controller.revokeAllPoliciesForDomain('https://app.example.com')

    expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([OTHER_HOST_POLICY])
    expect(controller.getAccountPolicies(HW_ACC.addr)).toEqual([SIBLING_POLICY])
  })

  it('revokeAllPoliciesForDomain removes nothing when the url is invalid', async () => {
    const POLICY: AutoLoginPolicy = {
      domain: 'docs.fileverse.io',
      uriPrefix: 'https://docs.fileverse.io/login',
      allowedChains: [1],
      allowedResources: [],
      supportsEIP6492: false,
      expiresAt: Date.now() + 60000,
      lastAuthenticated: Date.now()
    }
    const { controller } = await prepareTest((s) =>
      s.set('autoLoginPolicies', { [EOA_ACC.addr]: [POLICY] })
    )

    await controller.revokeAllPoliciesForDomain('docs.fileverse.io')

    expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([POLICY])
  })

  it('onSiweMessageSigned does not create a policy for an http uri', async () => {
    const { controller } = await prepareTest()
    const { parsedSiwe } = AutoLoginController.getParsedSiweMessage(
      generateSiweMessage({ uri: 'http://docs.fileverse.io/login' }),
      'http://docs.fileverse.io'
    )!

    const policy = await controller.onSiweMessageSigned(
      parsedSiwe,
      true,
      controller.settings.duration
    )

    expect(policy).toBeNull()
    expect(controller.getAccountPolicies(EOA_ACC.addr)).toEqual([])
  })

  it('onSiweMessageSigned creates a policy for an http localhost uri', async () => {
    const { controller } = await prepareTest()
    const { parsedSiwe } = AutoLoginController.getParsedSiweMessage(
      generateSiweMessage({ domain: 'localhost:3000', uri: 'http://localhost:3000/login' }),
      'http://localhost:3000'
    )!

    const policy = await controller.onSiweMessageSigned(
      parsedSiwe,
      true,
      controller.settings.duration
    )

    expect(policy?.uriPrefix).toBe('http://localhost:3000/login')
  })

  describe('isAutoLoginAllowedForOrigin', () => {
    const parse = (overrides: Partial<CreateSiweMessageParameters>, origin: string) =>
      AutoLoginController.getParsedSiweMessage(generateSiweMessage(overrides), origin)!.parsedSiwe

    it('allows an https origin with a uri on the same origin', () => {
      const origin = 'https://docs.fileverse.io'

      expect(AutoLoginController.isAutoLoginAllowedForOrigin(parse({}, origin), origin)).toBe(true)
    })
    it('allows a uri that differs from the origin only by www.', () => {
      const origin = 'https://docs.fileverse.io'
      const parsedSiwe = parse({ uri: 'https://www.docs.fileverse.io/login' }, origin)

      expect(AutoLoginController.isAutoLoginAllowedForOrigin(parsedSiwe, origin)).toBe(true)
    })
    it('refuses an http origin that is not localhost', () => {
      const origin = 'http://docs.fileverse.io'
      const parsedSiwe = parse({ uri: 'http://docs.fileverse.io/login' }, origin)

      expect(AutoLoginController.isAutoLoginAllowedForOrigin(parsedSiwe, origin)).toBe(false)
    })
    it('refuses an http origin even when the message uri is https', () => {
      const origin = 'http://docs.fileverse.io'
      const parsedSiwe = parse({ uri: 'https://docs.fileverse.io/login' }, origin)

      expect(AutoLoginController.isAutoLoginAllowedForOrigin(parsedSiwe, origin)).toBe(false)
    })
    it('allows an http localhost origin', () => {
      const origin = 'http://localhost:3000'
      const parsedSiwe = parse(
        { domain: 'localhost:3000', uri: 'http://localhost:3000/login' },
        origin
      )

      expect(AutoLoginController.isAutoLoginAllowedForOrigin(parsedSiwe, origin)).toBe(true)
    })
    it('refuses a uri with a different protocol than the origin', () => {
      const origin = 'https://docs.fileverse.io'
      const parsedSiwe = parse({ uri: 'http://docs.fileverse.io/login' }, origin)

      expect(AutoLoginController.isAutoLoginAllowedForOrigin(parsedSiwe, origin)).toBe(false)
    })
    it('refuses a uri on a different host than the origin', () => {
      const origin = 'https://docs.fileverse.io'
      const parsedSiwe = parse({ uri: 'https://other-site.com/login' }, origin)

      expect(AutoLoginController.isAutoLoginAllowedForOrigin(parsedSiwe, origin)).toBe(false)
    })
    it('refuses a uri on a different port than the origin', () => {
      const origin = 'https://docs.fileverse.io'
      const parsedSiwe = parse({ uri: 'https://docs.fileverse.io:8443/login' }, origin)

      expect(AutoLoginController.isAutoLoginAllowedForOrigin(parsedSiwe, origin)).toBe(false)
    })
    it('refuses a uri that does not parse', () => {
      const origin = 'https://docs.fileverse.io'
      const parsedSiwe = parse({}, origin)

      expect(
        AutoLoginController.isAutoLoginAllowedForOrigin({ ...parsedSiwe, uri: 'not a url' }, origin)
      ).toBe(false)
    })
    it('refuses a scheme in the message that differs from the origin protocol', () => {
      const origin = 'https://docs.fileverse.io'
      const parsedSiwe = parse({ scheme: 'http' }, origin)

      expect(AutoLoginController.isAutoLoginAllowedForOrigin(parsedSiwe, origin)).toBe(false)
    })
  })

  describe('isPolicyMatchingDomainAndUri', () => {
    const POLICY = { domain: 'app.example.com', uriPrefix: 'https://app.example.com/login' }
    const buildSiwe = (uri: string) =>
      AutoLoginController.getParsedSiweMessage(
        generateSiweMessage({ domain: 'app.example.com', uri }),
        'https://app.example.com'
      )!.parsedSiwe

    it('matches the policy path and the paths below it', () => {
      expect(
        AutoLoginController.isPolicyMatchingDomainAndUri(
          buildSiwe('https://app.example.com/login'),
          POLICY
        )
      ).toBe(true)
      expect(
        AutoLoginController.isPolicyMatchingDomainAndUri(
          buildSiwe('https://app.example.com/login/x'),
          POLICY
        )
      ).toBe(true)
    })
    it('does not match a path that only shares the policy path as a text prefix', () => {
      expect(
        AutoLoginController.isPolicyMatchingDomainAndUri(
          buildSiwe('https://app.example.com/loginx'),
          POLICY
        )
      ).toBe(false)
    })
    it('matches every path on the origin when the policy path is the root', () => {
      expect(
        AutoLoginController.isPolicyMatchingDomainAndUri(
          buildSiwe('https://app.example.com/any/path'),
          { ...POLICY, uriPrefix: 'https://app.example.com/' }
        )
      ).toBe(true)
    })
    it('does not match a host that only starts with the policy host', () => {
      expect(
        AutoLoginController.isPolicyMatchingDomainAndUri(
          buildSiwe('https://app.example.com.other.tld/login'),
          { ...POLICY, uriPrefix: 'https://app.example.com' }
        )
      ).toBe(false)
    })
    it('does not match an http uri against an https policy', () => {
      expect(
        AutoLoginController.isPolicyMatchingDomainAndUri(
          buildSiwe('http://app.example.com/login'),
          POLICY
        )
      ).toBe(false)
    })
    it('does not match when the policy uri does not parse', () => {
      expect(
        AutoLoginController.isPolicyMatchingDomainAndUri(
          buildSiwe('https://app.example.com/login'),
          { ...POLICY, uriPrefix: 'app.example.com/login' }
        )
      ).toBe(false)
    })
  })

  it('handles messages with different address casing correctly', async () => {
    const { controller, storageCtrl } = await prepareTest()

    const siweWithChecksummedAddress = generateSiweMessage()

    const parsedSiwe1 = AutoLoginController.getParsedSiweMessage(
      siweWithChecksummedAddress,
      'https://docs.fileverse.io'
    )!.parsedSiwe

    const policy1 = await controller.onSiweMessageSigned(
      parsedSiwe1,
      true,
      controller.settings.duration
    )

    if (!policy1) throw new Error('Policy not created')

    expect(policy1).toBeDefined()

    const siweWithLowercaseAddress = generateSiweMessage(undefined, (message) => {
      const newMessage = message.replace(EOA_ACC.addr, EOA_ACC.addr.toLowerCase())
      expect(newMessage).toContain(EOA_ACC.addr.toLowerCase())
      expect(newMessage).not.toContain(EOA_ACC.addr)

      return newMessage
    })

    const parsedSiwe2 = AutoLoginController.getParsedSiweMessage(
      siweWithLowercaseAddress,
      'https://docs.fileverse.io'
    )!.parsedSiwe

    const policy2 = await controller.onSiweMessageSigned(
      parsedSiwe2,
      true,
      controller.settings.duration
    )

    if (!policy2) throw new Error('Policy not created')

    expect(policy2).toBeDefined()

    expect(controller.getAccountPolicies(EOA_ACC.addr).length).toBe(1)
    expect(controller.getAccountPolicies(EOA_ACC.addr.toLowerCase()).length).toBe(0)
    expect(await storageCtrl.get('autoLoginPolicies')).toEqual({
      [EOA_ACC.addr]: [
        {
          domain: 'docs.fileverse.io',
          uriPrefix: 'https://docs.fileverse.io/login',
          allowedChains: [1],
          allowedResources: ['https://privy.io'],
          supportsEIP6492: false,
          expiresAt: policy1.expiresAt,
          lastAuthenticated: policy2.lastAuthenticated
        }
      ]
    })
  })
})
