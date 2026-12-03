import { describe, expect, test } from '@jest/globals'

import { getPaymasterService, isHttpsPaymasterUrl } from './erc7677'
import { PaymasterService } from './types'

const HTTPS_URL = 'https://paymaster.example.com/rpc'

describe('isHttpsPaymasterUrl', () => {
  test('accepts an https URL', () => {
    expect(isHttpsPaymasterUrl(HTTPS_URL)).toBe(true)
  })

  test('accepts an https URL regardless of the protocol case', () => {
    expect(isHttpsPaymasterUrl('HTTPS://paymaster.example.com')).toBe(true)
  })

  test.each([
    ['http', 'http://paymaster.example.com/rpc'],
    ['http loopback', 'http://127.0.0.1:8545'],
    ['file', 'file:///etc/passwd'],
    ['ws', 'wss://paymaster.example.com'],
    ['data', 'data:text/plain,hello'],
    ['relative path', '/paymaster/rpc'],
    ['host without protocol', 'paymaster.example.com'],
    ['empty string', ''],
    ['https-looking but unparsable', 'https://']
  ])('rejects %s', (_name, url) => {
    expect(isHttpsPaymasterUrl(url)).toBe(false)
  })

  test.each([
    ['undefined', undefined],
    ['null', null],
    ['number', 1],
    ['object', { toString: () => HTTPS_URL }]
  ])('rejects a non-string value (%s)', (_name, url) => {
    expect(isHttpsPaymasterUrl(url)).toBe(false)
  })
})

describe('getPaymasterService', () => {
  test('returns undefined when no paymaster service is requested', () => {
    expect(getPaymasterService(1n)).toBeUndefined()
    expect(getPaymasterService(1n, {})).toBeUndefined()
  })

  describe('v2 capabilities (single service)', () => {
    test('returns an https service with a generated id', () => {
      const service = getPaymasterService(1n, {
        paymasterService: { url: HTTPS_URL, id: '' }
      })
      expect(service?.url).toBe(HTTPS_URL)
      expect(service?.id).toBeTruthy()
    })

    test('ignores a service that is not https', () => {
      expect(
        getPaymasterService(1n, {
          paymasterService: { url: 'http://paymaster.example.com/rpc', id: '' }
        })
      ).toBeUndefined()
    })

    test('ignores a service with a non-string url', () => {
      const paymasterService = { url: 123, id: '' } as unknown as PaymasterService
      expect(getPaymasterService(1n, { paymasterService })).toBeUndefined()
    })
  })

  describe('per-chain capabilities', () => {
    test('returns the https service for the requested chain (hex with or without leading zero)', () => {
      expect(
        getPaymasterService(10n, { paymasterService: { '0xa': { url: HTTPS_URL, id: '' } } })?.url
      ).toBe(HTTPS_URL)
      expect(
        getPaymasterService(10n, { paymasterService: { '0x0a': { url: HTTPS_URL, id: '' } } })
          ?.url
      ).toBe(HTTPS_URL)
    })

    test('ignores a service that is not https', () => {
      expect(
        getPaymasterService(10n, {
          paymasterService: { '0xa': { url: 'http://localhost:3000', id: '' } }
        })
      ).toBeUndefined()
    })

    test('returns undefined when the requested chain has no service', () => {
      expect(
        getPaymasterService(1n, { paymasterService: { '0xa': { url: HTTPS_URL, id: '' } } })
      ).toBeUndefined()
    })
  })
})
