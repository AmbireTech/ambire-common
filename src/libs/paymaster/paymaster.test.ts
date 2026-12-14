import { beforeEach, describe, expect, jest, test } from '@jest/globals'

import { Account } from '../../interfaces/account'
import { Hex } from '../../interfaces/hex'
import { Network } from '../../interfaces/network'
import { RPCProvider } from '../../interfaces/provider'
import { failedPaymasters } from '../../services/paymaster/FailedPaymasters'
import { AccountOp } from '../accountOp/accountOp'
import { getPaymasterData, getPaymasterStubData } from '../erc7677/erc7677'
import { PaymasterEstimationData, PaymasterSuccessReponse } from '../erc7677/types'
import { UserOperation } from '../userOperation/types'
import { isSamePaymasterAsStub, Paymaster } from './paymaster'

jest.mock('../erc7677/erc7677', () => {
  const actual = jest.requireActual<typeof import('../erc7677/erc7677')>('../erc7677/erc7677')
  return {
    ...actual,
    getPaymasterStubData: jest.fn(),
    getPaymasterData: jest.fn()
  }
})

const mockedGetPaymasterStubData = jest.mocked(getPaymasterStubData)
const mockedGetPaymasterData = jest.mocked(getPaymasterData)

const STUB_PAYMASTER: Hex = '0x00000000000000000000000000000000000000aa'
const OTHER_PAYMASTER: Hex = '0x00000000000000000000000000000000000000bb'
const ACCOUNT_ADDR = '0x0000000000000000000000000000000000000001'

const stub: PaymasterEstimationData = {
  paymaster: STUB_PAYMASTER,
  paymasterData: '0x01'
}

const success = (paymaster: unknown): PaymasterSuccessReponse =>
  ({ success: true, paymaster, paymasterData: '0x02' }) as PaymasterSuccessReponse

describe('isSamePaymasterAsStub', () => {
  test('true when the final paymaster equals the stub paymaster', () => {
    expect(isSamePaymasterAsStub(success(STUB_PAYMASTER), stub)).toBe(true)
  })

  test('true when the addresses differ only in case', () => {
    const checksummedLike = STUB_PAYMASTER.replace('aa', 'AA')
    expect(isSamePaymasterAsStub(success(checksummedLike), stub)).toBe(true)
  })

  test('false when the final paymaster differs from the stub paymaster', () => {
    expect(isSamePaymasterAsStub(success(OTHER_PAYMASTER), stub)).toBe(false)
  })

  test.each([
    ['undefined', undefined],
    ['null', null],
    ['number', 1]
  ])('false when the final paymaster is not a string (%s)', (_name, paymaster) => {
    expect(isSamePaymasterAsStub(success(paymaster), stub)).toBe(false)
  })

  test('false when the stub paymaster is not a string', () => {
    const badStub = { ...stub, paymaster: undefined } as unknown as PaymasterEstimationData
    expect(isSamePaymasterAsStub(success(STUB_PAYMASTER), badStub)).toBe(false)
  })

  test('false for an error response', () => {
    expect(
      isSamePaymasterAsStub({ success: false, message: 'err', error: new Error('err') }, stub)
    ).toBe(false)
  })
})

describe('Paymaster ERC-7677 final data', () => {
  const network = { chainId: 10n } as unknown as Network
  const account = { addr: ACCOUNT_ADDR, creation: null } as unknown as Account
  const provider = {} as RPCProvider
  const userOp = { sender: ACCOUNT_ADDR, nonce: '0x1' } as unknown as UserOperation

  let serviceId = 0
  const getOp = (): AccountOp => {
    serviceId += 1
    return {
      accountAddr: ACCOUNT_ADDR,
      chainId: 10n,
      calls: [],
      meta: {
        paymasterService: {
          url: 'https://paymaster.example.com/rpc',
          id: `paymaster-service-${serviceId}`
        }
      }
    } as unknown as AccountOp
  }

  const createErc7677Paymaster = async (op: AccountOp) => {
    const paymaster = new Paymaster('https://relayer.example.com', jest.fn() as any, jest.fn())
    await paymaster.init(op, userOp, account, network, provider)
    return paymaster
  }

  beforeEach(() => {
    mockedGetPaymasterStubData.mockReset()
    mockedGetPaymasterData.mockReset()
    mockedGetPaymasterStubData.mockResolvedValue(stub)
  })

  test('the stub sponsorship is picked up', async () => {
    const paymaster = await createErc7677Paymaster(getOp())
    expect(paymaster.type).toBe('ERC7677')
    expect(paymaster.isSponsored()).toBe(true)
  })

  test('uses the final data when it keeps the stub paymaster', async () => {
    mockedGetPaymasterData.mockResolvedValue({ paymaster: STUB_PAYMASTER, paymasterData: '0x02' })
    const op = getOp()
    const paymaster = await createErc7677Paymaster(op)

    const response = await paymaster.call(account, op, userOp, network)

    expect(response).toEqual({
      success: true,
      paymaster: STUB_PAYMASTER,
      paymasterData: '0x02',
      signature: undefined
    })
    expect(failedPaymasters.hasFailedSponsorship(op.meta!.paymasterService!.id)).toBe(false)
  })

  test('refuses the sponsorship when the final data changes the paymaster', async () => {
    mockedGetPaymasterData.mockResolvedValue({ paymaster: OTHER_PAYMASTER, paymasterData: '0x02' })
    const op = getOp()
    const paymaster = await createErc7677Paymaster(op)

    const response = await paymaster.call(account, op, userOp, network)

    expect(response.success).toBe(false)
    expect('paymaster' in response).toBe(false)
    expect('message' in response && response.message).toBeTruthy()
    // marked as failed so the next attempt makes the user pay the fee instead
    expect(failedPaymasters.hasFailedSponsorship(op.meta!.paymasterService!.id)).toBe(true)
  })

  test('refuses the sponsorship when the final data has no paymaster', async () => {
    mockedGetPaymasterData.mockResolvedValue({ paymasterData: '0x02' } as any)
    const op = getOp()
    const paymaster = await createErc7677Paymaster(op)

    const response = await paymaster.call(account, op, userOp, network)

    expect(response.success).toBe(false)
    expect(failedPaymasters.hasFailedSponsorship(op.meta!.paymasterService!.id)).toBe(true)
  })

  test('does not request final data when the stub is final', async () => {
    mockedGetPaymasterStubData.mockResolvedValue({ ...stub, isFinal: true })
    const op = getOp()
    const paymaster = await createErc7677Paymaster(op)

    const response = await paymaster.call(account, op, userOp, network)

    expect(mockedGetPaymasterData).not.toHaveBeenCalled()
    expect(response).toEqual({
      success: true,
      paymaster: STUB_PAYMASTER,
      paymasterData: stub.paymasterData
    })
  })
})
