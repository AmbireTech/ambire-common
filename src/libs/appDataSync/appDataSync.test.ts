import { getBytes, getCreate2Address, keccak256, toUtf8Bytes } from 'ethers'
import { gzip } from 'pako'

import { AMBIRE_ACCOUNT_FACTORY } from '@/consts/deploy'
import { networks as predefinedNetworks } from '@/consts/networks'
import { CIPHER } from '@/libs/keystore/keystore'

import {
  APP_DATA_SYNC_PAYLOAD_VERSION,
  AppDataSyncNewerVersionError,
  AppDataSyncPayload,
  getAppDataSyncKeyAddrs,
  getAppDataSyncPayloadVersion,
  parseAppDataSyncPayload,
  serializeAppDataSyncPayload
} from './appDataSync'

const ACCOUNT_CREATION = {
  factoryAddr: AMBIRE_ACCOUNT_FACTORY,
  bytecode: `0x${'60'.repeat(120)}`,
  salt: `0x${'00'.repeat(32)}`
}
// The parser verifies the address against the creation data, so it can't be an arbitrary one
const ACCOUNT_ADDR = getCreate2Address(
  ACCOUNT_CREATION.factoryAddr,
  ACCOUNT_CREATION.salt,
  keccak256(ACCOUNT_CREATION.bytecode)
)
const EOA_ADDR = '0x8DC9b3e1F5b0Dc9F6b2e0d3D0Ba0A5a32B0E7C4B'
const KEY_ADDR = '0x085f8A348f6fBc6F8d8FC3f1e427473436506D65'
const EXTERNAL_KEY_ADDR = '0x1A2C3802A9eC12725678dAF23DbFD13134e5893A'

const gcmPayload = (byteLength: number) => ({
  cipherType: CIPHER as 'AES-GCM',
  ciphertext: `0x${'ab'.repeat(byteLength)}`,
  iv: `0x${'cd'.repeat(12)}`
})

const buildPayload = (): AppDataSyncPayload => ({
  v: APP_DATA_SYNC_PAYLOAD_VERSION,
  secret: {
    id: 'password',
    scryptParams: { salt: `0x${'ef'.repeat(32)}`, N: 131072, r: 8, p: 1, dkLen: 64 },
    aesEncrypted: gcmPayload(48)
  },
  accounts: [
    {
      addr: ACCOUNT_ADDR,
      associatedKeys: [KEY_ADDR],
      initialPrivileges: [
        [KEY_ADDR, '0x0000000000000000000000000000000000000000000000000000000000000002']
      ],
      creation: ACCOUNT_CREATION,
      preferences: { label: 'Account 1', pfp: ACCOUNT_ADDR }
    }
  ],
  keys: [
    {
      addr: KEY_ADDR,
      type: 'internal',
      label: 'Key 1',
      dedicatedToOneSA: true,
      meta: { createdAt: 1755000000000, fromSeedId: 'seed-1' },
      privKey: gcmPayload(48)
    },
    {
      addr: EXTERNAL_KEY_ADDR,
      type: 'ledger',
      label: 'Ledger Key 1',
      dedicatedToOneSA: false,
      meta: {
        deviceId: 'device-1',
        deviceModel: 'nanoX',
        hdPathTemplate: "m/44'/60'/0'/0/<account>",
        index: 0,
        createdAt: 1755000000000
      },
      privKey: null
    }
  ],
  seeds: [
    {
      id: 'seed-1',
      label: 'Recovery Phrase 1',
      hdPathTemplate: "m/44'/60'/0'/0/<account>",
      seed: gcmPayload(32),
      seedPassphrase: null
    }
  ]
})

const serializeAndParse = (payload: any) =>
  parseAppDataSyncPayload(getBytes(serializeAppDataSyncPayload(payload)))

describe('appDataSync payload', () => {
  it('round-trips a payload with internal keys, external keys and seeds', () => {
    const payload = buildPayload()

    expect(serializeAndParse(payload)).toEqual(payload)
  })

  it('rejects data that is not compressed at all', () => {
    expect(() => parseAppDataSyncPayload(new Uint8Array([1, 2, 3]))).toThrow(
      'failed to decompress the payload'
    )
  })

  it('rejects an uncompressed payload, which no Ambire product produces', () => {
    const uncompressed = toUtf8Bytes(JSON.stringify(buildPayload()))

    expect(() => parseAppDataSyncPayload(uncompressed)).toThrow('failed to decompress the payload')
  })

  it('rejects compressed data that is not a sync payload', () => {
    expect(() => parseAppDataSyncPayload(gzip(toUtf8Bytes('not json')))).toThrow(
      'not a valid sync payload'
    )
  })

  it('rejects a payload that decompresses to more than a sync payload could ever be', () => {
    // Compresses to a few KB but inflates past the 2MB limit, which is how a hostile QR
    // code would try to exhaust the memory of the device scanning it
    const bomb = gzip(new Uint8Array(3 * 1024 * 1024))

    expect(() => parseAppDataSyncPayload(bomb)).toThrow('too large to be a sync payload')
  })

  it('compresses the payload well below its JSON size', () => {
    const payload = buildPayload()
    const jsonSize = toUtf8Bytes(JSON.stringify(payload)).length
    // `serializeAppDataSyncPayload` returns a hex string, so 2 chars per wire byte
    const wireSize = (serializeAppDataSyncPayload(payload).length - 2) / 2

    expect(wireSize).toBeLessThan(jsonSize / 2)
  })

  it('rejects an unsupported payload version', () => {
    expect(() => serializeAndParse({ ...buildPayload(), v: 0 })).toThrow(
      'unsupported payload version 0'
    )
    expect(() => serializeAndParse({ ...buildPayload(), v: '2' })).toThrow(
      'unsupported payload version 2'
    )
    expect(() => serializeAndParse({ ...buildPayload(), v: 1.5 })).toThrow(
      'unsupported payload version 1.5'
    )
  })

  it('tells a payload from a newer app apart, so the user is asked to update', () => {
    expect(() =>
      serializeAndParse({ ...buildPayload(), v: APP_DATA_SYNC_PAYLOAD_VERSION + 1 } as any)
    ).toThrow(AppDataSyncNewerVersionError)
  })

  it('still reads the accounts-only payload that the released apps export', () => {
    const accountsOnly = { ...buildPayload(), v: 1 as const }

    expect(serializeAndParse(accountsOnly)).toEqual(accountsOnly)
  })

  it('rejects a payload without the password protected main key', () => {
    const withBiometricsSecret = buildPayload()
    withBiometricsSecret.secret.id = 'biometrics'

    expect(() => serializeAndParse(withBiometricsSecret)).toThrow(
      'missing the password protected main key'
    )
  })

  it('rejects invalid scrypt params', () => {
    const payload: any = buildPayload()
    delete payload.secret.scryptParams.N

    expect(() => serializeAndParse(payload)).toThrow('invalid scrypt params')
  })

  it('rejects scrypt params that would make deriving the key allocate gigabytes', () => {
    const payload: any = buildPayload()
    payload.secret.scryptParams = { ...payload.secret.scryptParams, N: 2 ** 21, p: 64 }

    expect(() => serializeAndParse(payload)).toThrow('invalid scrypt params')
  })

  it('rejects a main key that is not AES-GCM encrypted', () => {
    const payload: any = buildPayload()
    payload.secret.aesEncrypted = {
      cipherType: 'aes-128-ctr',
      ciphertext: '0xabab',
      iv: '0xcdcd',
      mac: '0xefef'
    }

    // `tryParseGcmPayload` rejects a known but unsupported cipher itself
    expect(() => serializeAndParse(payload)).toThrow('unsupported payload cipherType')
  })

  it('rejects a payload with nothing to sync', () => {
    expect(() =>
      serializeAndParse({ ...buildPayload(), accounts: [], keys: [], seeds: [] })
    ).toThrow('nothing to sync in the payload')
  })

  it('rejects encrypted keys that come without the password protected main key', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { secret, ...withoutSecret } = buildPayload()

    expect(() => serializeAndParse(withoutSecret)).toThrow(
      'missing the password protected main key'
    )
  })

  it('rejects an account with an invalid address', () => {
    const payload: any = buildPayload()
    payload.accounts[0].addr = '0xnot-an-address'

    expect(() => serializeAndParse(payload)).toThrow('invalid account addr')
  })

  it('rejects an account that does not match its creation data', () => {
    const payload: any = buildPayload()
    payload.accounts[0].creation = { ...ACCOUNT_CREATION, salt: `0x${'11'.repeat(32)}` }

    expect(() => serializeAndParse(payload)).toThrow(
      `account ${ACCOUNT_ADDR} does not match its creation data`
    )
  })

  it('rejects an account with a non-address in associatedKeys', () => {
    const payload: any = buildPayload()
    payload.accounts[0].associatedKeys = [KEY_ADDR, '0xnot-an-address']

    expect(() => serializeAndParse(payload)).toThrow('invalid account associatedKeys')
  })

  it('rejects an account with malformed initialPrivileges', () => {
    const payload: any = buildPayload()
    payload.accounts[0].initialPrivileges = [[KEY_ADDR, 'not-a-hex-privilege']]

    expect(() => serializeAndParse(payload)).toThrow('invalid account initialPrivileges')
  })

  it('accepts an EOA controlled by its own address', () => {
    const payload: any = buildPayload()
    payload.accounts[0] = {
      addr: EOA_ADDR,
      associatedKeys: [EOA_ADDR],
      initialPrivileges: [],
      creation: null,
      preferences: { label: 'Account 1', pfp: EOA_ADDR }
    }

    expect(serializeAndParse(payload)).toEqual(payload)
  })

  it('rejects an EOA that lists keys other than its own address', () => {
    const payload: any = buildPayload()
    payload.accounts[0] = {
      addr: EOA_ADDR,
      associatedKeys: [KEY_ADDR],
      initialPrivileges: [],
      creation: null,
      preferences: { label: 'Account 1', pfp: EOA_ADDR }
    }

    expect(() => serializeAndParse(payload)).toThrow(
      `account ${EOA_ADDR} has unexpected associatedKeys`
    )
  })

  it('rejects an internal key that is not AES-GCM encrypted', () => {
    const payload: any = buildPayload()
    payload.keys[0].privKey = '0xdeadbeef'

    expect(() => serializeAndParse(payload)).toThrow(
      `key ${KEY_ADDR} is not encrypted with AES-GCM`
    )
  })

  it('rejects an external key that carries a private key', () => {
    const payload: any = buildPayload()
    payload.keys[1].privKey = gcmPayload(48)

    expect(() => serializeAndParse(payload)).toThrow(
      `external key ${EXTERNAL_KEY_ADDR} has a privKey`
    )
  })

  it('rejects a seed that is not AES-GCM encrypted', () => {
    const payload: any = buildPayload()
    payload.seeds[0].seed = '0xdeadbeef'

    expect(() => serializeAndParse(payload)).toThrow('seed seed-1 is not encrypted with AES-GCM')
  })

  it('rejects a seed passphrase that is not AES-GCM encrypted', () => {
    const payload: any = buildPayload()
    payload.seeds[0].seedPassphrase = '0xdeadbeef'

    expect(() => serializeAndParse(payload)).toThrow(
      'seed passphrase seed-1 is not encrypted with AES-GCM'
    )
  })

  describe('a seed added with a passphrase that is not saved', () => {
    const withUnsavedPassphrase = () => {
      const payload: any = buildPayload()
      payload.v = getAppDataSyncPayloadVersion([{ passphraseFingerprint: '0x1234abcd' }])
      Object.assign(payload.seeds[0], { passphraseFingerprint: '0x1234abcd' })

      return payload
    }

    it('is synced with a version older apps refuse, as they would drop the passphrase', () => {
      expect(withUnsavedPassphrase().v).toBe(APP_DATA_SYNC_PAYLOAD_VERSION)
      expect(serializeAndParse(withUnsavedPassphrase())).toEqual(withUnsavedPassphrase())
    })

    it('leaves the version older apps read when every passphrase is saved', () => {
      const savedPassphrase = {
        seedPassphrase: gcmPayload(16),
        passphraseFingerprint: '0x1234abcd'
      }

      expect(getAppDataSyncPayloadVersion([savedPassphrase, { seedPassphrase: null }])).toBe(2)
      expect(getAppDataSyncPayloadVersion([])).toBe(2)
      expect(serializeAndParse({ ...buildPayload(), v: 2 as const })).toEqual({
        ...buildPayload(),
        v: 2
      })
    })

    it('rejects a fingerprint that is not 4 bytes of hex', () => {
      ;['0x1234', '1234abcd', '0x1234abcdef', 'not hex', 42].forEach((passphraseFingerprint) => {
        const payload = withUnsavedPassphrase()
        payload.seeds[0].passphraseFingerprint = passphraseFingerprint

        expect(() => serializeAndParse(payload)).toThrow(
          'invalid passphrase fingerprint of seed seed-1'
        )
      })
    })
  })

  it('accepts a payload with no keys and no seeds (view-only accounts)', () => {
    const viewOnlyPayload = { ...buildPayload(), keys: [], seeds: [] }

    expect(serializeAndParse(viewOnlyPayload)).toEqual(viewOnlyPayload)
  })

  it('rejects hardware wallet accounts that come without the password protected main key', () => {
    // Nothing needs decrypting, but the main key is still how the password gets confirmed
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { secret, ...withoutSecret } = {
      ...buildPayload(),
      keys: [buildPayload().keys[1]!],
      seeds: []
    }

    expect(() => serializeAndParse(withoutSecret)).toThrow(
      'missing the password protected main key'
    )
  })

  describe('keys that travel along with the accounts', () => {
    const eoa = (addr: string) => ({
      addr,
      associatedKeys: [addr],
      initialPrivileges: [],
      creation: null,
      preferences: { label: addr, pfp: addr }
    })
    const safe = {
      ...eoa('0x5afe000000000000000000000000000000005afE'),
      associatedKeys: [EOA_ADDR, KEY_ADDR],
      safeCreation: {
        factoryAddr: '0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67' as const,
        singleton: '0x29fcB43b46531BcA003ddC8FCB67FFE91900C762' as const,
        saltNonce: `0x${'00'.repeat(32)}` as const,
        setupData: '0x' as const,
        version: '1.4.1'
      }
    }

    it('takes the keys of every selected account, once', () => {
      const [account] = buildPayload().accounts

      expect(getAppDataSyncKeyAddrs([account!, eoa(EOA_ADDR), eoa(EOA_ADDR)])).toEqual([
        KEY_ADDR,
        EOA_ADDR
      ])
    })

    it('leaves out the owners of a Safe whose accounts are not selected', () => {
      expect(getAppDataSyncKeyAddrs([safe])).toEqual([])
    })

    it('takes only the Safe owners whose accounts are selected too', () => {
      expect(getAppDataSyncKeyAddrs([safe, eoa(EOA_ADDR)])).toEqual([EOA_ADDR])
    })
  })

  describe('settings, networks and contacts', () => {
    const buildFullPayload = (): AppDataSyncPayload => ({
      ...buildPayload(),
      settings: {
        featureFlags: { tokenPrices: false, ledgerSigningReports: true },
        disabledSwapProviderIds: ['lifi'],
        disabledNameServiceIds: ['wns'],
        app: { themeType: 'dark', crashAnalyticsEnabled: false }
      },
      networks: predefinedNetworks.slice(0, 2),
      contacts: [{ name: 'Alice', address: EOA_ADDR }]
    })

    it('round-trips them, keeping the bigints of the networks', () => {
      const payload = buildFullPayload()
      const parsed = serializeAndParse(payload)

      expect(parsed).toEqual(payload)
      expect(typeof parsed.networks![0]!.chainId).toBe('bigint')
    })

    it('accepts only the settings, networks and contacts, without accounts', () => {
      const payload = { ...buildFullPayload(), accounts: [], keys: [], seeds: [] }

      expect(serializeAndParse(payload)).toEqual(payload)
    })

    it('rejects them without the password protected main key', () => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { secret, ...payload } = {
        ...buildFullPayload(),
        accounts: [],
        keys: [],
        seeds: []
      }

      expect(() => serializeAndParse(payload)).toThrow('missing the password protected main key')
    })

    it('accepts just one of them', () => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { settings, networks, ...payload } = {
        ...buildFullPayload(),
        accounts: [],
        keys: [],
        seeds: []
      }

      expect(serializeAndParse(payload).contacts).toEqual(payload.contacts)
    })

    it('pins the scrypt params even when nothing encrypted is synced', () => {
      const payload: any = { ...buildFullPayload(), accounts: [], keys: [], seeds: [] }
      payload.secret.scryptParams = { ...payload.secret.scryptParams, N: 2 ** 21 }

      expect(() => serializeAndParse(payload)).toThrow('invalid scrypt params')
    })

    it('leaves out what the user did not choose to sync', () => {
      const parsed = serializeAndParse(buildPayload())

      expect(parsed.settings).toBeUndefined()
      expect(parsed.networks).toBeUndefined()
      expect(parsed.contacts).toBeUndefined()
    })

    it('rejects a feature flag that is not a boolean', () => {
      const payload: any = buildFullPayload()
      payload.settings.featureFlags.tokenPrices = 'no'

      expect(() => serializeAndParse(payload)).toThrow('invalid feature flags')
    })

    it('accepts settings from an older app without disabled name services', () => {
      const payload: any = buildFullPayload()
      delete payload.settings.disabledNameServiceIds

      expect(serializeAndParse(payload).settings).toEqual(payload.settings)
    })

    it('rejects disabled name services that are not a list of strings', () => {
      const payload: any = buildFullPayload()
      payload.settings.disabledNameServiceIds = [1]

      expect(() => serializeAndParse(payload)).toThrow('invalid disabled name services')
    })

    it('rejects a max privacy that is not a boolean', () => {
      const payload: any = buildFullPayload()
      payload.settings.maxPrivacy = 'yes'

      expect(() => serializeAndParse(payload)).toThrow('invalid max privacy')
    })

    it('rejects a max privacy state that is not a boolean', () => {
      const payload: any = buildFullPayload()
      payload.settings.isMaxPrivacyOn = 'yes'

      expect(() => serializeAndParse(payload)).toThrow('invalid max privacy state')
    })

    it('accepts the settings of an older version, without max privacy', () => {
      const payload = buildFullPayload()

      expect(serializeAndParse(payload).settings?.maxPrivacy).toBeUndefined()
    })

    it('rejects disabled swap providers that are not ids', () => {
      const payload: any = buildFullPayload()
      payload.settings.disabledSwapProviderIds = [{ id: 'lifi' }]

      expect(() => serializeAndParse(payload)).toThrow('invalid disabled swap providers')
    })

    it('rejects app settings that are not plain values', () => {
      const payload: any = buildFullPayload()
      payload.settings.app = { themeType: { nested: 'dark' } }

      expect(() => serializeAndParse(payload)).toThrow('invalid app settings')
    })

    it('rejects a network without a chainId it could be stored under', () => {
      const payload: any = buildFullPayload()
      payload.networks[0] = { ...payload.networks[0], chainId: '1' }

      expect(() => serializeAndParse(payload)).toThrow('invalid networks')
    })

    it('rejects a network whose RPC urls are not strings', () => {
      const payload: any = buildFullPayload()
      payload.networks[0] = { ...payload.networks[0], rpcUrls: [42] }

      expect(() => serializeAndParse(payload)).toThrow('invalid networks')
    })

    it('sends a network without a block explorer with an empty explorer URL', () => {
      const payload = buildFullPayload()
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { explorerUrl, ...networkWithoutExplorer } = payload.networks![0]!
      payload.networks![0] = networkWithoutExplorer

      const parsed = serializeAndParse(payload)

      // Older app versions reject the whole payload without an explorer URL string
      expect(parsed.networks![0]!.explorerUrl).toBe('')
      expect(parsed.networks![1]!.explorerUrl).toBe(payload.networks![1]!.explorerUrl)
    })

    it('rejects a contact with an invalid address', () => {
      const payload: any = buildFullPayload()
      payload.contacts[0].address = '0x1234'

      expect(() => serializeAndParse(payload)).toThrow('invalid contact address')
    })

    it('rejects a contact without a name', () => {
      const payload: any = buildFullPayload()
      payload.contacts[0].name = '   '

      expect(() => serializeAndParse(payload)).toThrow(`invalid name of contact ${EOA_ADDR}`)
    })
  })
})
