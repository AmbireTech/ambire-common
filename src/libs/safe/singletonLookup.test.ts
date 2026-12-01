import { describe, expect, jest, test } from '@jest/globals'

import { SafeAddress, SafeSingletons } from '../../interfaces/safe'
import { getSafeSingletonKey, loadSafeSingletons } from './singletonLookup'

const FIRST = { chainId: 1n, address: '0xAbCdEf0000000000000000000000000000000001' }
const SECOND = { chainId: 10n, address: '0x0000000000000000000000000000000000000002' }
const SINGLETON = '0x41675c099f32341bf84bfc5382af534df5c7461a'

describe('loadSafeSingletons', () => {
  test('reads nothing when nothing is unknown', async () => {
    const readSafes = jest.fn(async () => ({}))

    await expect(loadSafeSingletons(() => [], readSafes)).resolves.toEqual({})
    expect(readSafes).not.toHaveBeenCalled()
  })

  test('asks again after an answer reveals another address', async () => {
    const getUnknownSafes = (known: SafeSingletons): SafeAddress[] => {
      if (!(getSafeSingletonKey(1n, FIRST.address) in known)) return [FIRST]
      if (!(getSafeSingletonKey(10n, SECOND.address) in known)) return [SECOND]

      return []
    }
    const readSafes = jest.fn(async ([safe]: SafeAddress[]) => ({
      [getSafeSingletonKey(safe!.chainId, safe!.address)]: SINGLETON
    }))

    await expect(loadSafeSingletons(getUnknownSafes, readSafes)).resolves.toEqual({
      [`1:${FIRST.address.toLowerCase()}`]: SINGLETON,
      [`10:${SECOND.address}`]: SINGLETON
    })
    expect(readSafes.mock.calls).toEqual([[[FIRST]], [[SECOND]]])
  })

  test('records an address that is not answered as not a Safe', async () => {
    const getUnknownSafes = (known: SafeSingletons) =>
      getSafeSingletonKey(1n, FIRST.address) in known ? [] : [FIRST]
    const readSafes = jest.fn(async () => ({}))

    await expect(loadSafeSingletons(getUnknownSafes, readSafes)).resolves.toEqual({
      [`1:${FIRST.address.toLowerCase()}`]: null
    })
    expect(readSafes).toHaveBeenCalledTimes(1)
  })

  test('stops after 5 rounds when something stays unknown', async () => {
    const readSafes = jest.fn(async () => ({}))

    await loadSafeSingletons(() => [FIRST], readSafes)

    expect(readSafes).toHaveBeenCalledTimes(5)
  })
})
