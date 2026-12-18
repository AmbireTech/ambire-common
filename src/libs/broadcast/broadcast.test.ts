import { JsonRpcProvider, Network as EthersNetwork } from 'ethers'

import { afterAll, describe, expect, jest, test } from '@jest/globals'

import { Account, AccountOnchainState } from '../../interfaces/account'
import { Network } from '../../interfaces/network'
import { RPCProvider } from '../../interfaces/provider'
import { AccountOp } from '../accountOp/accountOp'
import {
  BROADCAST_OPTIONS,
  broadcastTransaction,
  buildRawTransaction,
  isTxnAlreadyKnown
} from './broadcast'

jest.mock('../../utils/wait', () => jest.fn(async () => undefined))

const safeAddr = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
const signerAddr = '0xe699999999999999999999999999999999996133'

const account = {
  addr: safeAddr,
  associatedKeys: [signerAddr],
  initialPrivileges: [],
  creation: null,
  safeCreation: {
    factoryAddr: '0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67',
    singleton: '0x29fcb43b46531bca003ddc8fcb67ffe91900c762',
    saltNonce: '0x00',
    setupData: '0x'
  },
  preferences: {
    label: 'Safe',
    pfp: safeAddr
  }
} as Account

const eoaAccount = {
  ...account,
  addr: signerAddr,
  associatedKeys: [signerAddr],
  safeCreation: undefined
} as Account

const accountState = {
  isDeployed: true,
  nonce: 0n
} as AccountOnchainState

const network = {
  chainId: 6342n,
  feeOptions: { is1559: true }
} as Network

function getAccountOp(
  simulatedGasLimit: bigint,
  isCustomGasLimit = false,
  chainId = network.chainId
): AccountOp {
  return {
    id: 'safe-op',
    accountAddr: safeAddr,
    chainId,
    signingKeyAddr: signerAddr,
    signingKeyType: 'internal',
    nonce: 0n,
    calls: [
      {
        to: signerAddr,
        value: 1n,
        data: '0x'
      }
    ],
    gasLimit: null,
    signature: '0x',
    gasFeePayment: {
      isGasTank: false,
      paidBy: signerAddr,
      paidByKeyType: 'internal',
      inToken: '0x0000000000000000000000000000000000000000',
      amount: 0n,
      simulatedGasLimit,
      isCustomGasLimit,
      gasPrice: 1n,
      maxPriorityFeePerGas: 1n,
      broadcastOption: BROADCAST_OPTIONS.byOtherEOA
    }
  }
}

function getProvider(estimatedGas: string) {
  return {
    send: jest.fn(async () => estimatedGas),
    getTransactionCount: jest.fn(async () => 7)
  } as unknown as RPCProvider
}

function getEoaBatchOp() {
  const op = getAccountOp(50000n)
  return {
    ...op,
    accountAddr: signerAddr,
    calls: [...op.calls, { to: safeAddr, value: 2n, data: '0x' }]
  }
}

describe('broadcast', () => {
  test.each([
    { chainId: 6342n, expectedGasLimit: 112500n },
    { chainId: 4663n, expectedGasLimit: 112500n }
  ])('adds 12% gas overhead on chain $chainId', async ({ chainId, expectedGasLimit }) => {
    const provider = getProvider('0x186a0')

    const rawTxn = await buildRawTransaction(
      account,
      getAccountOp(50000n, false, chainId),
      accountState,
      provider,
      { ...network, chainId },
      7,
      BROADCAST_OPTIONS.byOtherEOA
    )

    expect(rawTxn.gasLimit).toBe(expectedGasLimit)
    expect(provider.send).toHaveBeenCalledWith(
      'eth_estimateGas',
      expect.arrayContaining([
        expect.objectContaining({
          from: signerAddr,
          to: safeAddr,
          nonce: '0x7'
        })
      ])
    )
  })

  test('retries a failed estimate for a multi-call EOA broadcast', async () => {
    const provider = getProvider('0x186a0')
    const estimationError = new Error('estimate failed')
    jest.mocked(provider.send).mockRejectedValueOnce(estimationError)
    const op = getEoaBatchOp()

    const rawTxn = await buildRawTransaction(
      eoaAccount,
      op,
      accountState,
      provider,
      network,
      7,
      BROADCAST_OPTIONS.bySelf,
      op.calls[0]
    )

    expect(rawTxn.gasLimit).toBe(112500n)
    expect(provider.send).toHaveBeenCalledTimes(2)
  })

  test('keeps the simulated gas limit with 20% overhead for an EIP-7702 broadcast', async () => {
    const provider = getProvider('0x186a0')
    const op = getEoaBatchOp()
    op.gasFeePayment!.simulatedGasLimit = 112500n

    const rawTxn = await buildRawTransaction(
      eoaAccount,
      op,
      accountState,
      provider,
      network,
      7,
      BROADCAST_OPTIONS.bySelf7702
    )

    expect(rawTxn.gasLimit).toBe(112500n)
    expect(provider.send).not.toHaveBeenCalled()
  })

  test('stops retrying a failed estimate for a multi-call EOA broadcast at the threshold', async () => {
    const provider = getProvider('0x186a0')
    jest.mocked(provider.send).mockRejectedValue(new Error('estimate failed'))
    const op = getEoaBatchOp()

    await expect(
      buildRawTransaction(
        eoaAccount,
        op,
        accountState,
        provider,
        network,
        7,
        BROADCAST_OPTIONS.bySelf,
        op.calls[0]
      )
    ).rejects.toThrow('Failed estimating gas for broadcast')

    expect(provider.send).toHaveBeenCalledTimes(10)
  })

  test('returns an estimate error immediately for a broadcast that is not a multi-call EOA', async () => {
    const provider = getProvider('0x186a0')
    const estimationError = new Error('estimate failed')
    jest.mocked(provider.send).mockRejectedValue(estimationError)
    const op = getAccountOp(50000n)
    op.calls.push({ to: safeAddr, value: 2n, data: '0x' })

    await expect(
      buildRawTransaction(
        account,
        op,
        accountState,
        provider,
        network,
        7,
        BROADCAST_OPTIONS.byOtherEOA
      )
    ).rejects.toBe(estimationError)

    expect(provider.send).toHaveBeenCalledTimes(1)
  })

  test('keeps the simulated gas for Safe broadcasts when it is higher than the final RPC estimate', async () => {
    const rawTxn = await buildRawTransaction(
      account,
      getAccountOp(150000n),
      accountState,
      getProvider('0x186a0'),
      network,
      7,
      BROADCAST_OPTIONS.byOtherEOA
    )

    expect(rawTxn.gasLimit).toBe(150000n)
  })

  test('keeps custom gas for Safe broadcasts without re-estimating', async () => {
    const provider = getProvider('0x186a0')
    const rawTxn = await buildRawTransaction(
      account,
      getAccountOp(50000n, true),
      accountState,
      provider,
      network,
      7,
      BROADCAST_OPTIONS.byOtherEOA
    )

    expect(rawTxn.gasLimit).toBe(50000n)
    expect(provider.send).not.toHaveBeenCalled()
  })

  test('broadcasts a Safe deployment call directly instead of wrapping it in a Safe transaction', async () => {
    const provider = getProvider('0x186a0')
    const op = getAccountOp(50000n)
    const deploymentCall = {
      to: account.safeCreation!.factoryAddr,
      value: 0n,
      data: '0x1234' as const
    }
    op.calls = [deploymentCall]
    op.meta = { isSafeDeploy: true }

    const rawTxn = await buildRawTransaction(
      account,
      op,
      { ...accountState, isDeployed: false },
      provider,
      network,
      7,
      BROADCAST_OPTIONS.byOtherEOA
    )

    expect(rawTxn.to).toBe(deploymentCall.to)
    expect(rawTxn.value).toBe(deploymentCall.value)
    expect(rawTxn.data).toBe(deploymentCall.data)
    expect(provider.send).toHaveBeenCalledWith(
      'eth_estimateGas',
      expect.arrayContaining([
        expect.objectContaining({
          from: signerAddr,
          to: deploymentCall.to,
          data: deploymentCall.data
        })
      ])
    )
  })
})

describe('broadcastTransaction', () => {
  const rpcProvider = new JsonRpcProvider('http://127.0.0.1:1', EthersNetwork.from(1), {
    staticNetwork: EthersNetwork.from(1)
  })
  afterAll(() => rpcProvider.destroy())

  // Built the way ethers builds them from a node answer to eth_sendRawTransaction
  const nodeError = (message: string) =>
    rpcProvider.getRpcError(
      { method: 'eth_sendRawTransaction', params: ['0x00'], id: 1, jsonrpc: '2.0' },
      { id: 1, error: { code: -32000, message } }
    )

  const getFailingProvider = (...errors: Error[]) => {
    const send = jest.fn<RPCProvider['broadcastTransaction']>()
    errors.forEach((error) => send.mockRejectedValueOnce(error))

    return { send, provider: { broadcastTransaction: send } as unknown as RPCProvider }
  }

  test('throws the last error of the node as it is after 3 attempts', async () => {
    const lastError = nodeError('insufficient funds for gas * price + value')
    const { send, provider } = getFailingProvider(
      new Error('network down'),
      new Error('network down'),
      lastError
    )

    await expect(broadcastTransaction(provider, '0xsigned', 1n)).rejects.toBe(lastError)
    expect(send).toHaveBeenCalledTimes(3)
  })

  test('stops retrying once the node already has the txn', async () => {
    const alreadyKnown = nodeError('already known')
    // The answer to the first attempt got lost, so the txn went out. A third attempt could get
    // "nonce too low" and the sent txn would be reported as failed
    const { send, provider } = getFailingProvider(
      new Error('network down'),
      alreadyKnown,
      nodeError('nonce too low')
    )

    await expect(broadcastTransaction(provider, '0xsigned', 1n)).rejects.toBe(alreadyKnown)
    expect(send).toHaveBeenCalledTimes(2)
  })

  test('isTxnAlreadyKnown matches only a node that already has the txn', () => {
    expect(isTxnAlreadyKnown(nodeError('already known'))).toBe(true)
    expect(isTxnAlreadyKnown(new Error('already known'))).toBe(true)
    // The txn never went out, so it must not count as sent
    expect(isTxnAlreadyKnown(nodeError('unknown transaction type'))).toBe(false)
    expect(isTxnAlreadyKnown(nodeError('nonce too low'))).toBe(false)
    expect(isTxnAlreadyKnown(nodeError('replacement transaction underpriced'))).toBe(false)
    expect(isTxnAlreadyKnown('already known')).toBe(false)
  })
})
