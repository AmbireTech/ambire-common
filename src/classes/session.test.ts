import { expect } from '@jest/globals'

import { getSessionConnectionSource, isWcOriginUnverified, Session } from './session'

describe('getSessionConnectionSource', () => {
  test('a session without a WalletConnect topic is injected', () => {
    expect(getSessionConnectionSource({})).toBe('injected')
    // The in-app flag alone must not turn an injected session into a WalletConnect one
    expect(getSessionConnectionSource({ isWcFromInAppBrowser: true })).toBe('injected')
  })

  test('a WalletConnect session is wc unless paired from the in-app browser', () => {
    expect(getSessionConnectionSource({ wcTopic: 'topic' })).toBe('wc')
    expect(getSessionConnectionSource({ wcTopic: 'topic', isWcFromInAppBrowser: false })).toBe('wc')
    expect(getSessionConnectionSource({ wcTopic: 'topic', isWcFromInAppBrowser: true })).toBe(
      'wc-in-app'
    )
  })
})

describe('Session', () => {
  test('keeps the in-app flag only for WalletConnect sessions', () => {
    const injected = new Session({ url: 'https://aave.com', tabId: 1, isWcFromInAppBrowser: true })
    expect(injected.isWcFromInAppBrowser).toBe(false)
    expect(getSessionConnectionSource(injected)).toBe('injected')

    const inApp = new Session({
      url: 'https://aave.com',
      tabId: 2,
      wcTopic: 'topic',
      isWcFromInAppBrowser: true
    })
    expect(inApp.isWcFromInAppBrowser).toBe(true)
    expect(getSessionConnectionSource(inApp)).toBe('wc-in-app')

    const external = new Session({ url: 'https://aave.com', tabId: 3, wcTopic: 'topic' })
    expect(external.isWcFromInAppBrowser).toBe(false)
    expect(getSessionConnectionSource(external)).toBe('wc')
  })
})

describe('isWcOriginUnverified', () => {
  test('an injected session is never a WalletConnect one to confirm', () => {
    expect(isWcOriginUnverified({})).toBe(false)
    expect(isWcOriginUnverified({ wcOriginVerification: 'INVALID' })).toBe(false)
  })

  test('a WalletConnect session is unconfirmed unless WalletConnect confirmed its site', () => {
    expect(isWcOriginUnverified({ wcTopic: 'topic', wcOriginVerification: 'VALID' })).toBe(false)
    expect(isWcOriginUnverified({ wcTopic: 'topic', wcOriginVerification: 'UNKNOWN' })).toBe(true)
    expect(isWcOriginUnverified({ wcTopic: 'topic', wcOriginVerification: 'INVALID' })).toBe(true)
    expect(isWcOriginUnverified({ wcTopic: 'topic', wcOriginVerification: 'SCAM' })).toBe(true)
    // e.g. a session restored after a restart, before its app sent a request
    expect(isWcOriginUnverified({ wcTopic: 'topic' })).toBe(true)
  })

  test('follows the check of the latest request, and keeps it when a caller did not check', () => {
    const session = new Session({
      url: 'https://aave.com',
      tabId: 1,
      wcTopic: 'topic',
      wcOriginVerification: 'VALID'
    })

    session.updateWcOriginVerification(undefined)
    expect(isWcOriginUnverified(session)).toBe(false)

    session.updateWcOriginVerification('UNKNOWN')
    expect(isWcOriginUnverified(session)).toBe(true)
  })
})
