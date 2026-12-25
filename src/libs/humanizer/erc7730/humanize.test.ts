import { describe, expect, test } from '@jest/globals'

import { encodeFunctionData, getAddress, maxUint256, parseAbi, zeroAddress } from 'viem'

import { AccountOp } from '../../accountOp/accountOp'
import { Message } from '../../../interfaces/userRequest'
import { Call } from '../../accountOp/types'
import {
  getRowLabel,
  getRowValues,
  getUnlimitedApprovalWarning,
  UNLIMITED_APPROVAL_WARNING_CODE
} from '../utils'
import { humanizeCallWithErc7730, humanizeMessageWithErc7730 } from './humanize'
import { MULTICALL_DESCRIPTOR } from './multicall'
import { Erc7730Descriptor, Erc7730Field } from './types'

const STEAK_USDC_VAULT = '0xbeeF010f9cb27031ad51e3333f9aF9C6B1228183'
const USDC_ON_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const RECEIVER = '0x998f31d7403db347aed69186421e52ece492b36f'

// Mirrors registry/morpho/calldata-steakhouse_financial-steakUSDC.json merged with the
// ercs/calldata-erc4626-vaults.json file it includes
const erc4626VaultDescriptor: Erc7730Descriptor = {
  metadata: {
    constants: {
      underlyingToken: USDC_ON_BASE,
      underlyingTicker: 'USDC',
      vaultTicker: 'steakUSDC'
    }
  },
  display: {
    formats: {
      'deposit(uint256 assets, address receiver)': {
        intent: 'Deposit',
        fields: [
          {
            path: 'assets',
            label: 'Deposit asset',
            format: 'tokenAmount',
            params: { token: '$.metadata.constants.underlyingToken' },
            visible: 'always'
          },
          {
            label: 'Share ticker',
            format: 'raw',
            value: '$.metadata.constants.vaultTicker'
          },
          {
            path: 'receiver',
            label: 'Send shares to',
            format: 'addressName',
            params: { types: ['eoa', 'contract'] },
            visible: 'always'
          }
        ]
      }
    }
  }
}

const depositCall: Call = {
  to: STEAK_USDC_VAULT,
  value: 0n,
  data: '0x6e553f6500000000000000000000000000000000000000000000000000000000000f4240000000000000000000000000998f31d7403db347aed69186421e52ece492b36f'
}

describe('ERC-7730 descriptor path values', () => {
  test('resolves a field value that references a constant of the descriptor', () => {
    const humanizedCall = humanizeCallWithErc7730(
      depositCall,
      8453n as AccountOp['chainId'],
      RECEIVER,
      {
        descriptor: erc4626VaultDescriptor,
        path: 'registry/morpho/calldata-steakhouse_financial-steakUSDC.json'
      },
      'ETH'
    )
    const rows = humanizedCall?.fullVisualization?.fields

    expect(getRowLabel(rows![1]!)).toBe('Share ticker')
    expect(getRowValues(rows![1]!)[0]).toMatchObject({ type: 'text', content: 'steakUSDC' })
  })

  test('keeps a literal field value as it is', () => {
    const descriptorWithLiteralValue: Erc7730Descriptor = {
      ...erc4626VaultDescriptor,
      display: {
        formats: {
          'deposit(uint256 assets, address receiver)': {
            intent: 'Deposit',
            fields: [{ label: 'Share ticker', format: 'raw', value: 'steakUSDC' }]
          }
        }
      }
    }
    const humanizedCall = humanizeCallWithErc7730(
      depositCall,
      8453n as AccountOp['chainId'],
      RECEIVER,
      { descriptor: descriptorWithLiteralValue },
      'ETH'
    )
    const rows = humanizedCall?.fullVisualization?.fields

    expect(getRowValues(rows![0]!)[0]).toMatchObject({ type: 'text', content: 'steakUSDC' })
  })
})

describe('warnings from nested calls', () => {
  const approveAbi = parseAbi(['function approve(address spender, uint256 amount)'])
  const multicallAbi = parseAbi(['function multicall(bytes[] data)'])
  const usdt = '0xdac17f958d2ee523a2206206994597c13d831ec7'
  const spender = '0x46705dfff24256421a05d056c29e81bdc09723b8'
  const otherSpender = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'

  // A nested call becomes a row, and a row cannot hold a warning, so the warnings the modules
  // find while decoding the inner calls have to travel up to the call the user actually signs.
  const humanizeMulticall = (approvals: { amount: bigint; spender?: string }[]) => {
    const innerCalls = approvals.map(({ amount, spender: innerSpender }) =>
      encodeFunctionData({
        abi: approveAbi,
        args: [(innerSpender || spender) as `0x${string}`, amount]
      })
    )
    const call: Call = {
      to: usdt,
      value: 0n,
      data: encodeFunctionData({ abi: multicallAbi, args: [innerCalls] })
    }

    return humanizeCallWithErc7730(call, 1n as AccountOp['chainId'], RECEIVER, MULTICALL_DESCRIPTOR)
  }

  test('reports an unlimited approval hidden inside a multicall', () => {
    const humanizedCall = humanizeMulticall([{ amount: maxUint256 }])

    expect(humanizedCall?.warnings).toEqual([getUnlimitedApprovalWarning(spender)])
  })

  test('stays quiet when the approval inside the multicall has a limit', () => {
    const humanizedCall = humanizeMulticall([{ amount: 10n ** 18n }])

    expect(humanizedCall?.warnings).toEqual([])
  })

  test('reports the unlimited approval even when other calls surround it', () => {
    const humanizedCall = humanizeMulticall([{ amount: 10n ** 18n }, { amount: maxUint256 }])

    expect(humanizedCall?.warnings).toEqual([getUnlimitedApprovalWarning(spender)])
  })

  test('reports one warning for two unlimited approvals to the same spender', () => {
    const humanizedCall = humanizeMulticall([{ amount: maxUint256 }, { amount: maxUint256 }])

    expect(humanizedCall?.warnings).toEqual([getUnlimitedApprovalWarning(spender)])
  })

  test('reports both spenders when they differ', () => {
    const humanizedCall = humanizeMulticall([
      { amount: maxUint256 },
      { amount: maxUint256, spender: otherSpender }
    ])

    expect(humanizedCall?.warnings).toEqual([
      getUnlimitedApprovalWarning(spender),
      getUnlimitedApprovalWarning(otherSpender)
    ])
  })

  test('still shows the nested approval itself', () => {
    const humanizedCall = humanizeMulticall([{ amount: maxUint256 }])
    const multicallVisualization = humanizedCall?.fullVisualization
    if (!multicallVisualization) throw new Error('expected an ERC-7730 result')

    // The nested approval has no descriptor of its own, so the legacy module humanizes it and its
    // parts stay flat on a `call` row instead of becoming a nested visualization with its own rows.
    expect(multicallVisualization.fields[0]).toMatchObject({ content: { type: 'call' } })
    expect(getRowValues(multicallVisualization.fields[0]!)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'action', content: 'Grant approval' })
      ])
    )
  })

  test('a multicall with no approval carries no approval warning', () => {
    const call: Call = {
      to: usdt,
      value: 0n,
      data: encodeFunctionData({
        abi: multicallAbi,
        args: [[encodeFunctionData({ abi: approveAbi, args: [spender as `0x${string}`, 0n] })]]
      })
    }
    const humanizedCall = humanizeCallWithErc7730(
      call,
      1n as AccountOp['chainId'],
      RECEIVER,
      MULTICALL_DESCRIPTOR
    )

    expect(humanizedCall?.warnings?.some((w) => w.code === UNLIMITED_APPROVAL_WARNING_CODE)).toBe(
      false
    )
  })
})

describe('warnings from the inner calls of a SafeTx message', () => {
  const safeAddr = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
  const token = '0xdac17f958d2ee523a2206206994597c13d831ec7'
  const spender = '0x46705dfff24256421a05d056c29e81bdc09723b8'
  const approveAbi = parseAbi(['function approve(address spender, uint256 amount)'])
  const safeTxSignature =
    'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)'

  const safeTxDescriptor: Erc7730Descriptor = {
    display: {
      formats: {
        [safeTxSignature]: {
          intent: 'Safe',
          // No `data` field: a calldata field would collect the warnings of the call while it is
          // formatted, so the inner call rows added after it are the only source in this test
          fields: [{ path: 'operation', label: 'Operation type' }]
        }
      }
    }
  }

  const getSafeTxMessage = (approvalAmount: bigint): Message =>
    ({
      fromRequestId: 1,
      accountAddr: safeAddr,
      chainId: 1n,
      signature: null,
      content: {
        kind: 'typedMessage',
        types: {
          EIP712Domain: [
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          SafeTx: [
            { type: 'address', name: 'to' },
            { type: 'uint256', name: 'value' },
            { type: 'bytes', name: 'data' },
            { type: 'uint8', name: 'operation' },
            { type: 'uint256', name: 'safeTxGas' },
            { type: 'uint256', name: 'baseGas' },
            { type: 'uint256', name: 'gasPrice' },
            { type: 'address', name: 'gasToken' },
            { type: 'address', name: 'refundReceiver' },
            { type: 'uint256', name: 'nonce' }
          ]
        },
        domain: { verifyingContract: safeAddr, chainId: 1 },
        message: {
          to: token,
          value: '0',
          data: encodeFunctionData({
            abi: approveAbi,
            args: [spender as `0x${string}`, approvalAmount]
          }),
          operation: 0,
          baseGas: '0',
          gasPrice: '0',
          gasToken: '0x0000000000000000000000000000000000000000',
          refundReceiver: '0x0000000000000000000000000000000000000000',
          nonce: 1,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      }
    }) as Message

  // The inner call has no descriptor of its own, so the humanizer modules describe it. Unlike the
  // delegatecall and gas refund warnings of the SafeTx itself, only that humanization finds the
  // unlimited approval.
  test('reports an unlimited approval in the inner call', () => {
    const irMessage = humanizeMessageWithErc7730(getSafeTxMessage(maxUint256), {
      descriptor: safeTxDescriptor
    })

    expect(irMessage?.warnings).toEqual([getUnlimitedApprovalWarning(spender)])
  })

  test('stays quiet when the approval in the inner call has a limit', () => {
    const irMessage = humanizeMessageWithErc7730(getSafeTxMessage(10n ** 18n), {
      descriptor: safeTxDescriptor
    })

    expect(irMessage?.warnings).toEqual([])
  })
})

describe('encrypted values', () => {
  const confidentialTransferAbi = parseAbi([
    'function confidentialTransfer(address to, bytes32 amount)'
  ])
  const confidentialUsdc = '0xe978F22157048E5DB8E5d07971376e86671672B2'
  // An FHEVM ciphertext handle - read as a number it is 77 digits long
  const encryptedAmountHandle = '0x8411de8d5aaf1d2d0aa9a3c27d30ea1a85d9fca1d4d1ef4dc4b1a1c3e2a40500'

  // Mirrors registry/zama/calldata-ConfidentialWrapper.json
  const getConfidentialWrapperDescriptor = (fallbackLabel?: string): Erc7730Descriptor => ({
    display: {
      definitions: {
        encryptedAmount: {
          label: 'Amount',
          format: 'tokenAmount',
          params: { tokenPath: '@.to' },
          encryption: { scheme: 'fhevm', plaintextType: 'uint64', fallbackLabel }
        }
      },
      formats: {
        'confidentialTransfer(address to,bytes32 amount)': {
          intent: 'Confidential transfer',
          interpolatedIntent: 'Confidential transfer of {amount} to {to}',
          fields: [
            { path: 'amount', $ref: '$.display.definitions.encryptedAmount' },
            { path: 'to', label: 'Receiver', format: 'addressName' }
          ]
        }
      }
    }
  })

  const confidentialTransferCall: Call = {
    to: confidentialUsdc,
    value: 0n,
    data: encodeFunctionData({
      abi: confidentialTransferAbi,
      args: [RECEIVER, encryptedAmountHandle]
    })
  }

  const humanizeConfidentialTransfer = (fallbackLabel?: string) =>
    humanizeCallWithErc7730(confidentialTransferCall, 1n as AccountOp['chainId'], RECEIVER, {
      descriptor: getConfidentialWrapperDescriptor(fallbackLabel)
    })?.fullVisualization

  test('shows the fallback text in place of the encrypted amount in the interpolated intent', () => {
    const intent = humanizeConfidentialTransfer('[Encrypted Amount]')?.intent

    expect(intent?.map(({ type }) => type)).toEqual(['action', 'text', 'text', 'address'])
    expect(intent?.[1]).toMatchObject({ type: 'text', content: '[Encrypted Amount]' })
    expect(intent?.some(({ type }) => type === 'token')).toBe(false)
  })

  test('shows the fallback text in place of the encrypted amount in the rows', () => {
    const fields = humanizeConfidentialTransfer('[Encrypted Amount]')?.fields

    expect(fields?.[0]).toMatchObject({
      content: { type: 'single', value: { type: 'text', content: '[Encrypted Amount]' } }
    })
  })

  test('shows a default text when the descriptor gives no fallback text', () => {
    const intent = humanizeConfidentialTransfer()?.intent

    expect(intent?.[1]).toMatchObject({ type: 'text', content: '[Hidden value]' })
  })
})

describe('conditional visibility rules', () => {
  const getRowLabelsWithRule = (
    path: string,
    visible: Erc7730Field['visible'],
    call: Call = depositCall
  ) => {
    const humanizedCall = humanizeCallWithErc7730(
      call,
      8453n as AccountOp['chainId'],
      RECEIVER,
      {
        descriptor: {
          display: {
            formats: {
              'deposit(uint256 assets, address receiver)': {
                intent: 'Deposit',
                fields: [
                  { path, label: 'Checked value', format: 'raw', visible },
                  { path: 'receiver', label: 'Send shares to', format: 'addressName' }
                ]
              }
            }
          }
        },
        path: 'registry/example/calldata-vault.json'
      },
      'ETH'
    )

    const visualization = humanizedCall?.fullVisualization

    return visualization ? visualization.fields.map(getRowLabel) : null
  }

  const APPLIES = ['Send shares to']
  const DOES_NOT_APPLY = null

  test.each(['mustMatch', 'mustBe'] as const)(
    'applies the descriptor and hides the field when a `%s` value matches',
    (rule) => {
      expect(getRowLabelsWithRule('assets', { [rule]: [5, 1000000] })).toEqual(APPLIES)
    }
  )

  test.each(['mustMatch', 'mustBe'] as const)(
    'does not apply the descriptor when no `%s` value matches',
    (rule) => {
      expect(getRowLabelsWithRule('assets', { [rule]: [5, 1000001] })).toBe(DOES_NOT_APPLY)
    }
  )

  test('matches a number written as a string', () => {
    expect(getRowLabelsWithRule('assets', { mustMatch: ['1000000'] })).toEqual(APPLIES)
  })

  test('matches an address in any letter case', () => {
    const checksummedReceiver = getAddress(RECEIVER)

    expect(getRowLabelsWithRule('receiver', { mustMatch: [checksummedReceiver] })).toEqual(APPLIES)
  })

  test('does not apply the descriptor when the checked value is missing', () => {
    expect(getRowLabelsWithRule('missing', { mustMatch: ['0x'] })).toBe(DOES_NOT_APPLY)
  })

  test('hides a number that `ifNotIn` lists', () => {
    expect(getRowLabelsWithRule('assets', { ifNotIn: [1000000] })).toEqual(APPLIES)
  })

  test('shows a number that `ifNotIn` does not list', () => {
    expect(getRowLabelsWithRule('assets', { ifNotIn: [0] })).toEqual([
      'Checked value',
      'Send shares to'
    ])
  })

  describe('numbers of 1e21 and above', () => {
    const LARGE_ASSETS = 10n ** 21n
    const largeDepositCall: Call = {
      ...depositCall,
      data: encodeFunctionData({
        abi: parseAbi(['function deposit(uint256 assets, address receiver)']),
        args: [LARGE_ASSETS, RECEIVER]
      })
    }

    test('matches one written as a number', () => {
      expect(getRowLabelsWithRule('assets', { mustMatch: [1e21] }, largeDepositCall)).toEqual(
        APPLIES
      )
    })

    test('matches one written as a string', () => {
      expect(
        getRowLabelsWithRule('assets', { mustMatch: [LARGE_ASSETS.toString()] }, largeDepositCall)
      ).toEqual(APPLIES)
    })

    test('does not match another one', () => {
      expect(getRowLabelsWithRule('assets', { mustMatch: [1e22] }, largeDepositCall)).toBe(
        DOES_NOT_APPLY
      )
    })
  })
})

describe('token tickers', () => {
  const bridgeAbi = parseAbi(['function bridge(address token, uint256 amount)'])
  const NATIVE_E_ADDRESS = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'
  const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

  const getDescriptor = (
    fields: Erc7730Field[],
    interpolatedIntent?: string
  ): Erc7730Descriptor => ({
    metadata: { constants: { nativeToken: ZERO_ADDRESS } },
    display: {
      formats: {
        'bridge(address token,uint256 amount)': { intent: 'Bridge', interpolatedIntent, fields }
      }
    }
  })

  const humanizeBridge = (token: `0x${string}`, descriptor: Erc7730Descriptor) => {
    const visualization = humanizeCallWithErc7730(
      {
        to: STEAK_USDC_VAULT,
        value: 0n,
        data: encodeFunctionData({ abi: bridgeAbi, args: [token, 5n] })
      },
      8453n as AccountOp['chainId'],
      RECEIVER,
      { descriptor }
    )?.fullVisualization

    return visualization
  }

  test('shows a token address as the token alone, with no amount', () => {
    const visualization = humanizeBridge(
      USDC_ON_BASE,
      getDescriptor([{ path: 'token', label: 'Token', format: 'tokenTicker' }])
    )

    expect(getRowValues(visualization!.fields![0]!)[0]).toMatchObject({
      type: 'token',
      address: USDC_ON_BASE.toLowerCase(),
      value: 0n,
      chainId: 8453n,
      isTickerOnly: true
    })
  })

  test('shows 0xEeee… as the native token, and uses the chain of the chainId parameter', () => {
    const visualization = humanizeBridge(
      NATIVE_E_ADDRESS,
      getDescriptor([
        { path: 'token', label: 'Token', format: 'tokenTicker', params: { chainId: 56 } }
      ])
    )

    expect(getRowValues(visualization!.fields![0]!)[0]).toMatchObject({
      type: 'token',
      address: ZERO_ADDRESS,
      chainId: 56n,
      isTickerOnly: true
    })
  })

  test("shows the network's native token from a constant of the descriptor in the intent", () => {
    const visualization = humanizeBridge(
      USDC_ON_BASE,
      getDescriptor(
        [
          {
            path: '$.metadata.constants.nativeToken',
            label: 'Native token',
            format: 'tokenTicker'
          }
        ],
        'Wrap all {$.metadata.constants.nativeToken} held by the contract'
      )
    )

    expect(visualization?.intent?.map(({ type }) => type)).toEqual(['action', 'token', 'text'])
    expect(visualization?.intent?.[1]).toMatchObject({
      type: 'token',
      address: ZERO_ADDRESS,
      chainId: 8453n,
      value: 0n
    })
  })

  test('does not show an interpolated intent whose ticker is not an address', () => {
    const descriptor = getDescriptor(
      [{ path: '$.metadata.constants.tokenName', label: 'Token', format: 'tokenTicker' }],
      'Bridge {$.metadata.constants.tokenName}'
    )
    const visualization = humanizeBridge(USDC_ON_BASE, {
      ...descriptor,
      metadata: { constants: { tokenName: 'USDC' } }
    })

    // The plain intent is shown instead, and the value as text
    expect(visualization?.intent).toEqual([expect.objectContaining({ content: 'Bridge' })])
    expect(getRowValues(visualization!.fields![0]!)[0]).toMatchObject({ type: 'text' })
  })
})

describe('ERC-7730 token maps', () => {
  const SPOKE = '0x94e7A5dCbE816e498b89aB752661904E2F56c485'
  const ACCOUNT = '0x1111111111111111111111111111111111111111'
  const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
  const borrowAbi = parseAbi([
    'function borrow(uint256 reserveId, uint256 amount, address onBehalfOf)'
  ])

  const getBorrowDescriptor = (keyPath: string, values: Record<string, string>) => ({
    metadata: { maps: { reserveToken: { $keyType: 'Reserve ID', values } } },
    display: {
      formats: {
        'borrow(uint256 reserveId,uint256 amount,address onBehalfOf)': {
          intent: 'Borrow',
          interpolatedIntent: 'Borrow {amount}',
          fields: [
            {
              path: 'amount',
              label: 'Amount to borrow',
              format: 'tokenAmount',
              params: { token: { map: '$.metadata.maps.reserveToken', keyPath } }
            }
          ]
        }
      }
    }
  })

  const humanizeBorrow = (descriptor: Erc7730Descriptor, to: string = SPOKE) => {
    const data = encodeFunctionData({
      abi: borrowAbi,
      functionName: 'borrow',
      args: [7n, 22000000n, ACCOUNT]
    })

    return humanizeCallWithErc7730({ to, data, value: 0n }, 1n as AccountOp['chainId'], ACCOUNT, {
      descriptor
    })?.fullVisualization
  }

  const getShownToken = (descriptor: Erc7730Descriptor, to?: string) =>
    humanizeBorrow(descriptor, to)?.intent?.find((item) => item.type === 'token')

  test('takes the token from the values of the map', () => {
    const token = getShownToken(getBorrowDescriptor('reserveId', { '7': USDC }))

    expect(token).toMatchObject({ address: USDC.toLowerCase(), value: 22000000n })
  })

  test('matches an address key in any letter case', () => {
    const descriptor = getBorrowDescriptor('@.to', { [SPOKE]: USDC })
    const token = getShownToken(descriptor, SPOKE.toLowerCase())

    expect(token).toMatchObject({ address: USDC.toLowerCase(), value: 22000000n })
  })

  test('shows the native token when the map entry is the zero address', () => {
    const token = getShownToken(
      getBorrowDescriptor('reserveId', { '7': '0x0000000000000000000000000000000000000000' })
    )

    expect(token).toMatchObject({ address: '0x0000000000000000000000000000000000000000' })
  })

  test('does not show a token when the map does not have the key', () => {
    const visualization = humanizeBorrow(getBorrowDescriptor('reserveId', { '1': USDC }))

    // the interpolated intent needs a token, so there is none and the amount stays a plain number
    expect(visualization?.intent?.some((item) => item.type === 'token')).toBeFalsy()
    expect(getRowValues(visualization!.fields[0]!)).toEqual([
      expect.objectContaining({ type: 'text', content: '22000000' })
    ])
  })
})

describe('token amounts over the threshold of the descriptor', () => {
  const permit2Abi = parseAbi([
    'function approve(address token, address spender, uint160 amount, uint48 expiration)'
  ])
  const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
  const SPENDER = '0x66a9893cc07d91d95644aedd05d03f95e1dba8af'
  const MAX_UINT160 = 2n ** 160n - 1n
  const MAX_UINT160_HEX = `0x${'f'.repeat(40)}`

  // Mirrors registry/uniswap/calldata-Permit2.json
  const getDescriptor = (
    amountField: Erc7730Field,
    metadata?: Erc7730Descriptor['metadata']
  ): Erc7730Descriptor => ({
    ...(metadata && { metadata }),
    display: {
      formats: {
        'approve(address token, address spender, uint160 amount, uint48 expiration)': {
          intent: 'Approve through Permit2',
          fields: [amountField]
        }
      }
    }
  })

  const getAmountValues = (
    amount: bigint,
    amountField: Erc7730Field,
    metadata?: Erc7730Descriptor['metadata']
  ) => {
    const visualization = humanizeCallWithErc7730(
      {
        to: PERMIT2,
        value: 0n,
        data: encodeFunctionData({
          abi: permit2Abi,
          args: [USDC_ON_BASE, SPENDER, amount, 1_800_000_000]
        })
      },
      8453n as AccountOp['chainId'],
      RECEIVER,
      { descriptor: getDescriptor(amountField, metadata) }
    )?.fullVisualization

    return getRowValues(visualization!.fields[0]!)
  }

  const amountField: Erc7730Field = {
    path: 'amount',
    label: 'Amount',
    format: 'tokenAmount',
    params: { tokenPath: 'token', threshold: MAX_UINT160_HEX, message: 'Unlimited' }
  }

  test('keeps the token and its real amount, with the message in place of the number', () => {
    // At the threshold: the message replaces the number, and the token stays so it is seen,
    // checked and the approval can be edited
    expect(getAmountValues(MAX_UINT160, amountField)).toEqual([
      expect.objectContaining({
        type: 'token',
        address: USDC_ON_BASE.toLowerCase(),
        value: MAX_UINT160,
        amountLabel: 'Unlimited'
      })
    ])

    // Any message, for any amount from the threshold up, e.g. "Max USDC"
    const maxField: Erc7730Field = {
      ...amountField,
      params: { tokenPath: 'token', threshold: '0x1000', message: 'Max' }
    }
    expect(getAmountValues(0x2000n, maxField)).toEqual([
      expect.objectContaining({
        type: 'token',
        address: USDC_ON_BASE.toLowerCase(),
        value: 0x2000n,
        amountLabel: 'Max'
      })
    ])
  })

  test('uses "Unlimited", the default message of ERC-7730, when the descriptor gives none', () => {
    const fieldWithoutMessage: Erc7730Field = {
      ...amountField,
      params: { tokenPath: 'token', threshold: '0x1000' }
    }

    expect(getAmountValues(0x1000n, fieldWithoutMessage)).toEqual([
      expect.objectContaining({ type: 'token', value: 0x1000n, amountLabel: 'Unlimited' })
    ])
  })

  test('reads a threshold and a message that refer to constants of the descriptor', () => {
    // e.g. Aave's withdraw and repay, which show "Max" and "All" for the largest amount
    const maxField: Erc7730Field = {
      ...amountField,
      params: {
        tokenPath: 'token',
        threshold: '$.metadata.constants.max',
        message: '$.metadata.constants.maxLabel'
      }
    }
    const metadata = { constants: { max: MAX_UINT160_HEX, maxLabel: 'Max' } }
    const missingMessageField: Erc7730Field = {
      ...maxField,
      params: { ...maxField.params, message: '$.metadata.constants.missing' }
    }

    expect(getAmountValues(MAX_UINT160, maxField, metadata)).toEqual([
      expect.objectContaining({ type: 'token', value: MAX_UINT160, amountLabel: 'Max' })
    ])
    expect(getAmountValues(MAX_UINT160 - 1n, maxField, metadata)[0]).not.toHaveProperty(
      'amountLabel'
    )
    expect(getAmountValues(MAX_UINT160, missingMessageField, metadata)[0]).toHaveProperty(
      'amountLabel',
      'Unlimited'
    )
  })

  test('shows an amount under the threshold as the token, with no message', () => {
    const [value] = getAmountValues(MAX_UINT160 - 1n, amountField)

    expect(value).toEqual(
      expect.objectContaining({
        type: 'token',
        address: USDC_ON_BASE.toLowerCase(),
        value: MAX_UINT160 - 1n
      })
    )
    expect(value).not.toHaveProperty('amountLabel')
  })

  test("shows the descriptor's text alone for an amount of a token it does not name", () => {
    const fieldWithoutToken: Erc7730Field = {
      ...amountField,
      params: { threshold: MAX_UINT160_HEX, message: 'Unlimited' }
    }

    expect(getAmountValues(MAX_UINT160, fieldWithoutToken)).toEqual([
      expect.objectContaining({ type: 'text', content: 'Unlimited' })
    ])
  })

  test('uses "All", the default message of ERC-7730, for a native amount over the threshold', () => {
    const nativeAmountField: Erc7730Field = {
      path: 'amount',
      label: 'Amount',
      format: 'amount',
      params: { threshold: '0x1000' }
    }

    expect(getAmountValues(0x1000n, nativeAmountField)).toEqual([
      expect.objectContaining({
        type: 'token',
        address: zeroAddress,
        value: 0x1000n,
        amountLabel: 'All'
      })
    ])
    expect(getAmountValues(0xfffn, nativeAmountField)[0]).not.toHaveProperty('amountLabel')
  })
})
