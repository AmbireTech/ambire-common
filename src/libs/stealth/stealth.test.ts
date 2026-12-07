import { computeAddress, getAddress, HDNodeWallet, Mnemonic, SigningKey, toBeHex } from 'ethers'

import { describe, expect, test } from '@jest/globals'

import {
  ERC5564_ANNOUNCER_ADDRESS,
  ERC6538_REGISTRY_ADDRESS,
  STEALTH_KEY_ROOT_PATH,
  STEALTH_SCHEME_ID,
  STEALTH_SPENDING_KEY_PATH,
  STEALTH_VIEWING_KEY_PATH
} from '../../consts/stealth'
import { Hex } from '../../interfaces/hex'
import {
  checkStealthAddress,
  computeStealthPrivateKey,
  decodeStealthMetaAddressOfResult,
  deriveStealthKeys,
  encodeStealthMetaAddress,
  ERC5564_ANNOUNCEMENT_TOPIC,
  ERC5564_ANNOUNCER_INTERFACE,
  ERC6538_REGISTRY_INTERFACE,
  generateStealthAddress,
  getRegisterStealthMetaAddressCall,
  getStealthAnnounceCall,
  getStealthAnnouncementLogFilter,
  getStealthMetaAddressBytes,
  getStealthMetaAddressOfCallData,
  getStealthNativeTransferMetadata,
  isCompressedPublicKey,
  parseStealthAnnouncementLog,
  parseStealthMetaAddress,
  StealthAnnouncement
} from './stealth'

/**
 * Computed with two other implementations of scheme 1, both on `@noble/curves`: the
 * `@kohaku-eth/stealth` helpers proposed in ethereum/kohaku pull 459, and a standalone SDK. Test keys.
 */
const VECTOR = {
  spendingPrivateKey: `0x${'11'.repeat(32)}` as Hex,
  viewingPrivateKey: `0x${'22'.repeat(32)}` as Hex,
  ephemeralPrivateKey: `0x${'33'.repeat(32)}` as Hex,
  spendingPublicKey: '0x034f355bdcb7cc0af728ef3cceb9615d90684bb5b2ca5f859ab0f0b704075871aa' as Hex,
  viewingPublicKey: '0x02466d7fcae563e5cb09a0d1870bb580344804617879a14949cf22285f1bae3f27' as Hex,
  ephemeralPublicKey: '0x023c72addb4fdf09af94f0c94d7fe92a386a7e70cf8a1d85916386bb2535c7b1b1' as Hex,
  viewTag: 0x20,
  stealthAddress: '0xD8606eD2ecDB71fdcb8cCA8fA1925ff84238f2a9' as Hex,
  stealthPrivateKey: '0x32074def70f9689560d0eb1b86aa895b735ed5852c9ce187ff0dcd968e8a19d3' as Hex,
  registerKeysData:
    '0x042c7aa3000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000042034f355bdcb7cc0af728ef3cceb9615d90684bb5b2ca5f859ab0f0b704075871aa02466d7fcae563e5cb09a0d1870bb580344804617879a14949cf22285f1bae3f27000000000000000000000000000000000000000000000000000000000000',
  nativeMetadata:
    '0x20eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee00000000000000000000000000000000000000000000000000038d7ea4c68000',
  announceData:
    '0x4d1f95830000000000000000000000000000000000000000000000000000000000000001000000000000000000000000d8606ed2ecdb71fdcb8cca8fa1925ff84238f2a9000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000e00000000000000000000000000000000000000000000000000000000000000021023c72addb4fdf09af94f0c94d7fe92a386a7e70cf8a1d85916386bb2535c7b1b100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000003920eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee00000000000000000000000000000000000000000000000000038d7ea4c6800000000000000000'
}

const META = {
  spendingPublicKey: VECTOR.spendingPublicKey,
  viewingPublicKey: VECTOR.viewingPublicKey
}
const META_HEX = `${VECTOR.spendingPublicKey}${VECTOR.viewingPublicKey.slice(2)}`
const SECP256K1_N = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141')

const PHRASE = 'fashion blossom click cost club ring vapor know wisdom enlist neither receive'
const masterNode = HDNodeWallet.fromMnemonic(Mnemonic.fromPhrase(PHRASE), 'm')

const announcementOf = (
  generated: ReturnType<typeof generateStealthAddress>
): Pick<StealthAnnouncement, 'schemeId' | 'stealthAddress' | 'ephemeralPublicKey' | 'viewTag'> => ({
  schemeId: STEALTH_SCHEME_ID,
  ...generated
})

/** An `Announcement` log as the Announcer emits it, for `parseStealthAnnouncementLog`. */
const announcementLogOf = (args: {
  schemeId?: bigint
  stealthAddress: string
  caller: string
  ephemeralPublicKey: string
  metadata: string
}) => ({
  address: ERC5564_ANNOUNCER_ADDRESS,
  ...ERC5564_ANNOUNCER_INTERFACE.encodeEventLog('Announcement', [
    args.schemeId ?? STEALTH_SCHEME_ID,
    args.stealthAddress,
    args.caller,
    args.ephemeralPublicKey,
    args.metadata
  ])
})

describe('stealth meta-address', () => {
  test('parses the URI and the bare hex of the registry alike', () => {
    expect(parseStealthMetaAddress(`st:eth:${META_HEX}`)).toEqual(META)
    expect(parseStealthMetaAddress(META_HEX)).toEqual(META)
    expect(
      parseStealthMetaAddress(`  ST:base:${META_HEX.toUpperCase().replace('0X', '0x')}  `)
    ).toEqual(META)
  })

  test('encodes to the ERC-5564 URI and the 66 bytes the registry stores', () => {
    expect(encodeStealthMetaAddress(META)).toBe(`st:eth:${META_HEX}`)
    expect(encodeStealthMetaAddress(META, 'base')).toBe(`st:base:${META_HEX}`)
    expect(getStealthMetaAddressBytes(META)).toBe(META_HEX)
    expect(parseStealthMetaAddress(encodeStealthMetaAddress(META))).toEqual(META)
  })

  test('refuses anything that is not two compressed keys on the curve', () => {
    const uncompressedSpending = SigningKey.computePublicKey(VECTOR.spendingPrivateKey, false)
    // x = 5 has no point on secp256k1
    const offCurveKey = `0x02${'00'.repeat(31)}05`
    ;[
      '',
      'st:eth:',
      `st::${META_HEX}`,
      `st:eth:eth:${META_HEX}`,
      `eth:${META_HEX}`,
      `xx:eth:${META_HEX}`,
      META_HEX.slice(0, -2),
      `${META_HEX}00`,
      `${uncompressedSpending}${VECTOR.viewingPublicKey.slice(2)}`,
      `0x04${VECTOR.spendingPublicKey.slice(4)}${VECTOR.viewingPublicKey.slice(2)}`,
      `${offCurveKey}${VECTOR.viewingPublicKey.slice(2)}`,
      `${VECTOR.spendingPublicKey}${offCurveKey.slice(2)}`,
      `0x${'zz'.repeat(66)}`
    ].forEach((value) => expect(() => parseStealthMetaAddress(value)).toThrow('stealth:'))
  })

  test('isCompressedPublicKey refuses non-strings, wrong lengths and points off the curve', () => {
    expect(isCompressedPublicKey(VECTOR.spendingPublicKey)).toBe(true)
    ;[
      undefined,
      null,
      42,
      VECTOR.spendingPublicKey.slice(0, -2),
      SigningKey.computePublicKey(VECTOR.spendingPrivateKey, false),
      `0x02${'00'.repeat(31)}05`,
      `0x02${'ff'.repeat(32)}`
    ].forEach((value) => expect(isCompressedPublicKey(value)).toBe(false))
  })
})

describe('stealth keys of a recovery phrase', () => {
  const keys = deriveStealthKeys(masterNode)

  test('are the keys at the stealth paths, which are hardened all the way down', () => {
    expect(keys.spendingPrivateKey).toBe(
      masterNode.derivePath(STEALTH_SPENDING_KEY_PATH).privateKey
    )
    expect(keys.viewingPrivateKey).toBe(masterNode.derivePath(STEALTH_VIEWING_KEY_PATH).privateKey)
    expect(keys.spendingPublicKey).toBe(SigningKey.computePublicKey(keys.spendingPrivateKey, true))
    expect(keys.viewingPublicKey).toBe(SigningKey.computePublicKey(keys.viewingPrivateKey, true))
    ;[STEALTH_KEY_ROOT_PATH, STEALTH_SPENDING_KEY_PATH, STEALTH_VIEWING_KEY_PATH].forEach((path) =>
      path
        .split('/')
        .slice(1)
        .forEach((segment) => expect(segment.endsWith("'")).toBe(true))
    )
  })

  test('are deterministic, distinct from each other and from the account keys', () => {
    expect(deriveStealthKeys(masterNode)).toEqual(keys)
    expect(keys.spendingPrivateKey).not.toBe(keys.viewingPrivateKey)
    const accountKeys = [0, 1, 2].map(
      (index) => masterNode.derivePath(`m/44'/60'/0'/0/${index}`).privateKey
    )
    expect(accountKeys).not.toContain(keys.spendingPrivateKey)
    expect(accountKeys).not.toContain(keys.viewingPrivateKey)
  })

  test('refuse a node that is not the master node, as its paths would point elsewhere', () => {
    expect(() => deriveStealthKeys(masterNode.derivePath("m/44'/60'/0'"))).toThrow(
      'expected the master node'
    )
  })

  test('give a meta-address whose payments the same keys find and spend', () => {
    const generated = generateStealthAddress(keys)
    expect(
      checkStealthAddress({
        announcement: announcementOf(generated),
        viewingPrivateKey: keys.viewingPrivateKey,
        spendingPublicKey: keys.spendingPublicKey
      })
    ).toBe(generated.stealthAddress)
  })
})

describe('stealth address, sender and recipient', () => {
  test('matches the cross-implementation vector', () => {
    const generated = generateStealthAddress(META, VECTOR.ephemeralPrivateKey)

    expect(generated).toEqual({
      stealthAddress: VECTOR.stealthAddress,
      ephemeralPublicKey: VECTOR.ephemeralPublicKey,
      viewTag: VECTOR.viewTag
    })
    expect(
      checkStealthAddress({
        announcement: announcementOf(generated),
        viewingPrivateKey: VECTOR.viewingPrivateKey,
        spendingPublicKey: VECTOR.spendingPublicKey
      })
    ).toBe(VECTOR.stealthAddress)
    const stealthPrivateKey = computeStealthPrivateKey({
      ephemeralPublicKey: generated.ephemeralPublicKey,
      viewingPrivateKey: VECTOR.viewingPrivateKey,
      spendingPrivateKey: VECTOR.spendingPrivateKey
    })
    expect(stealthPrivateKey).toBe(VECTOR.stealthPrivateKey)
    expect(computeAddress(stealthPrivateKey)).toBe(VECTOR.stealthAddress)
  })

  test('gives a new address for every payment, each found and spendable by the recipient', () => {
    const keys = deriveStealthKeys(masterNode)
    const payments = Array.from({ length: 20 }, () => generateStealthAddress(keys))

    expect(new Set(payments.map(({ stealthAddress }) => stealthAddress)).size).toBe(20)
    expect(new Set(payments.map(({ ephemeralPublicKey }) => ephemeralPublicKey)).size).toBe(20)
    payments.forEach((payment) => {
      expect(
        checkStealthAddress({
          announcement: announcementOf(payment),
          viewingPrivateKey: keys.viewingPrivateKey,
          spendingPublicKey: keys.spendingPublicKey
        })
      ).toBe(payment.stealthAddress)
      expect(
        computeAddress(
          computeStealthPrivateKey({
            ephemeralPublicKey: payment.ephemeralPublicKey,
            viewingPrivateKey: keys.viewingPrivateKey,
            spendingPrivateKey: keys.spendingPrivateKey
          })
        )
      ).toBe(payment.stealthAddress)
    })
  })

  test('a stealth address is not the address of either public key', () => {
    expect(VECTOR.stealthAddress).not.toBe(computeAddress(VECTOR.spendingPublicKey))
    expect(VECTOR.stealthAddress).not.toBe(computeAddress(VECTOR.viewingPublicKey))
  })

  test('does not match a payment to someone else', () => {
    const someoneElse = deriveStealthKeys(masterNode)
    const payment = generateStealthAddress(someoneElse)

    expect(
      checkStealthAddress({
        announcement: announcementOf(payment),
        viewingPrivateKey: VECTOR.viewingPrivateKey,
        spendingPublicKey: VECTOR.spendingPublicKey
      })
    ).toBeNull()
  })

  test('does not match with a wrong viewing key, a wrong spending key or a wrong address', () => {
    const payment = generateStealthAddress(META, VECTOR.ephemeralPrivateKey)
    const wrongKey = `0x${'44'.repeat(32)}` as Hex

    expect(
      checkStealthAddress({
        announcement: announcementOf(payment),
        viewingPrivateKey: wrongKey,
        spendingPublicKey: VECTOR.spendingPublicKey
      })
    ).toBeNull()
    expect(
      checkStealthAddress({
        announcement: announcementOf(payment),
        viewingPrivateKey: VECTOR.viewingPrivateKey,
        spendingPublicKey: SigningKey.computePublicKey(wrongKey, true) as Hex
      })
    ).toBeNull()
    expect(
      checkStealthAddress({
        announcement: {
          ...announcementOf(payment),
          stealthAddress: '0x000000000000000000000000000000000000dEaD'
        },
        viewingPrivateKey: VECTOR.viewingPrivateKey,
        spendingPublicKey: VECTOR.spendingPublicKey
      })
    ).toBeNull()
  })

  test('does not match an announcement of another scheme, with another view tag or malformed', () => {
    const announcement = announcementOf(generateStealthAddress(META, VECTOR.ephemeralPrivateKey))
    const check = (changes: Partial<typeof announcement>) =>
      checkStealthAddress({
        announcement: { ...announcement, ...changes },
        viewingPrivateKey: VECTOR.viewingPrivateKey,
        spendingPublicKey: VECTOR.spendingPublicKey
      })

    expect(check({})).toBe(VECTOR.stealthAddress)
    expect(check({ schemeId: 0n })).toBeNull()
    expect(check({ schemeId: 3n })).toBeNull()
    expect(check({ viewTag: (VECTOR.viewTag + 1) % 256 })).toBeNull()
    expect(check({ ephemeralPublicKey: '0x' })).toBeNull()
    expect(check({ ephemeralPublicKey: `0x02${'00'.repeat(31)}05` })).toBeNull()
    expect(
      check({
        ephemeralPublicKey: SigningKey.computePublicKey(VECTOR.ephemeralPrivateKey, false) as Hex
      })
    ).toBeNull()
    expect(check({ stealthAddress: '0x1234' })).toBeNull()
  })

  test('refuses an ephemeral key that is out of range', () => {
    ;[0n, SECP256K1_N, SECP256K1_N + 1n].forEach((value) =>
      expect(() => generateStealthAddress(META, toBeHex(value, 32) as Hex)).toThrow(
        'invalid ephemeral key'
      )
    )
    expect(() =>
      computeStealthPrivateKey({
        ephemeralPublicKey: '0x1234',
        viewingPrivateKey: VECTOR.viewingPrivateKey,
        spendingPrivateKey: VECTOR.spendingPrivateKey
      })
    ).toThrow('invalid ephemeral key')
  })
})

describe('ERC-5564 announcements', () => {
  const stealth = generateStealthAddress(META, VECTOR.ephemeralPrivateKey)
  const caller = '0x000000000000000000000000000000000000bEEF'

  test('native transfer metadata is the view tag, 0xeeeeeeee, the 0xEeee token and the amount', () => {
    expect(getStealthNativeTransferMetadata(VECTOR.viewTag, 10n ** 15n)).toBe(VECTOR.nativeMetadata)
    expect(getStealthNativeTransferMetadata(0, 0n).length).toBe(2 + 57 * 2)
    ;[-1, 256, 1.5].forEach((viewTag) =>
      expect(() => getStealthNativeTransferMetadata(viewTag, 1n)).toThrow('invalid view tag')
    )
    expect(() => getStealthNativeTransferMetadata(0, -1n)).toThrow('invalid amount')
  })

  test('the announce call matches the cross-implementation vector', () => {
    const call = getStealthAnnounceCall({
      ...stealth,
      metadata: getStealthNativeTransferMetadata(stealth.viewTag, 10n ** 15n)
    })

    expect(call).toEqual({ to: ERC5564_ANNOUNCER_ADDRESS, value: 0n, data: VECTOR.announceData })
  })

  test('a log is decoded and then found by the recipient', () => {
    const announcement = parseStealthAnnouncementLog(
      announcementLogOf({
        ...stealth,
        caller,
        metadata: getStealthNativeTransferMetadata(stealth.viewTag, 10n ** 15n)
      })
    )

    expect(announcement).toEqual({
      schemeId: STEALTH_SCHEME_ID,
      stealthAddress: VECTOR.stealthAddress,
      caller,
      ephemeralPublicKey: VECTOR.ephemeralPublicKey,
      metadata: VECTOR.nativeMetadata,
      viewTag: VECTOR.viewTag
    })
    expect(
      checkStealthAddress({
        announcement: announcement!,
        viewingPrivateKey: VECTOR.viewingPrivateKey,
        spendingPublicKey: VECTOR.spendingPublicKey
      })
    ).toBe(VECTOR.stealthAddress)
  })

  test('ignores logs of other contracts, other events, without a view tag or malformed', () => {
    const log = announcementLogOf({ ...stealth, caller, metadata: '0x20' })

    expect(parseStealthAnnouncementLog(log)?.viewTag).toBe(0x20)
    expect(
      parseStealthAnnouncementLog({ ...log, address: '0x000000000000000000000000000000000000dEaD' })
    ).toBeNull()
    expect(parseStealthAnnouncementLog({ ...log, address: 'not an address' })).toBeNull()
    expect(
      parseStealthAnnouncementLog(announcementLogOf({ ...stealth, caller, metadata: '0x' }))
    ).toBeNull()
    expect(
      parseStealthAnnouncementLog({
        ...log,
        topics: [`0x${'00'.repeat(32)}`, ...log.topics.slice(1)]
      })
    ).toBeNull()
    expect(parseStealthAnnouncementLog({ ...log, data: '0x1234' })).toBeNull()
  })

  test('another scheme is decoded as is and then not matched', () => {
    const announcement = parseStealthAnnouncementLog(
      announcementLogOf({ ...stealth, schemeId: 3n, caller, metadata: '0x20' })
    )

    expect(announcement?.schemeId).toBe(3n)
    expect(
      checkStealthAddress({
        announcement: announcement!,
        viewingPrivateKey: VECTOR.viewingPrivateKey,
        spendingPublicKey: VECTOR.spendingPublicKey
      })
    ).toBeNull()
  })

  test('the log filter reads scheme 1 announcements of the canonical Announcer only', () => {
    expect(getStealthAnnouncementLogFilter({ fromBlock: 100n, toBlock: 'latest' })).toEqual({
      address: ERC5564_ANNOUNCER_ADDRESS,
      topics: [
        '0x5f0eab8057630ba7676c49b4f21a0231414e79474595be8e4c432fbf6bf0f4e7',
        `0x${'00'.repeat(31)}01`
      ],
      fromBlock: '0x64',
      toBlock: 'latest'
    })
    expect(getStealthAnnouncementLogFilter({ fromBlock: 0n, toBlock: 255n }).fromBlock).toBe('0x0')
    expect(getStealthAnnouncementLogFilter({ fromBlock: 0n, toBlock: 255n }).toBlock).toBe('0xff')
    expect(ERC5564_ANNOUNCEMENT_TOPIC).toBe(
      ERC5564_ANNOUNCER_INTERFACE.getEvent('Announcement')?.topicHash
    )
  })
})

describe('ERC-6538 registry', () => {
  test('the register call matches the cross-implementation vector and is a plain call', () => {
    expect(getRegisterStealthMetaAddressCall(META)).toEqual({
      to: ERC6538_REGISTRY_ADDRESS,
      value: 0n,
      data: VECTOR.registerKeysData
    })
  })

  test('reads back a registered meta-address, and null when there is none', () => {
    const registrant = '0x000000000000000000000000000000000000dEaD'
    const callData = getStealthMetaAddressOfCallData(registrant.toLowerCase())

    expect(
      ERC6538_REGISTRY_INTERFACE.decodeFunctionData('stealthMetaAddressOf', callData).toArray()
    ).toEqual([getAddress(registrant), STEALTH_SCHEME_ID])
    expect(
      decodeStealthMetaAddressOfResult(
        ERC6538_REGISTRY_INTERFACE.encodeFunctionResult('stealthMetaAddressOf', [META_HEX])
      )
    ).toEqual(META)
    expect(
      decodeStealthMetaAddressOfResult(
        ERC6538_REGISTRY_INTERFACE.encodeFunctionResult('stealthMetaAddressOf', ['0x'])
      )
    ).toBeNull()
  })

  test('refuses a registered value that is not a meta-address, as anyone can register any bytes', () => {
    ;['0x1234', `0x04${META_HEX.slice(4)}`].forEach((registered) =>
      expect(() =>
        decodeStealthMetaAddressOfResult(
          ERC6538_REGISTRY_INTERFACE.encodeFunctionResult('stealthMetaAddressOf', [registered])
        )
      ).toThrow('stealth:')
    )
    expect(() => getStealthMetaAddressOfCallData('not an address')).toThrow()
  })
})
