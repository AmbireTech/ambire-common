import { describe, expect, test } from '@jest/globals'

import {
  concat,
  encodeAbiParameters,
  encodeFunctionData,
  Hex,
  keccak256,
  numberToHex,
  parseAbi,
  parseAbiParameters,
  zeroAddress
} from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerRow, HumanizerVisualization, IrCall } from '../../interfaces'
import { compareHumanizerVisualizations, stripVisualizationIds } from '../../testHelpers'
import { getAction, getAddressVisualization, getBreak, getLabel, getToken } from '../../utils'
import Bundler3Module from '.'
import {
  decodeGeneralAdapterCall,
  erc20TransferAbi,
  erc20TransferFromAbi,
  erc4626DepositAbi,
  morphoBorrowAbi,
  morphoFlashLoanAbi,
  morphoSupplyAbi,
  morphoSupplyCollateralAbi,
  morphoWithdrawAbi,
  morphoWithdrawCollateralAbi,
  morphoWrapperDepositForAbi,
  morphoWrapperWithdrawToAbi,
  nativeTransferAbi,
  permit2TransferFromAbi,
  stakeEthAbi,
  unwrapNativeAbi,
  unwrapStEthAbi,
  wrapNativeAbi,
  wrapStEthAbi
} from './generalAdapter'
import {
  aaveV2RepayAbi,
  aaveV2WithdrawAbi,
  aaveV3OptimizerRepayAbi,
  aaveV3OptimizerWithdrawAbi,
  aaveV3OptimizerWithdrawCollateralAbi,
  aaveV3RepayAbi,
  aaveV3WithdrawAbi,
  compoundV2RedeemEthAbi,
  compoundV2RepayErc20Abi,
  compoundV3RepayAbi,
  compoundV3WithdrawFromAbi,
  erc20WrapperDepositForAbi,
  erc20WrapperWithdrawToAbi
} from './otherAdapters'
import { paraswapBuyAbi, paraswapBuyMorphoDebtAbi, paraswapSellAbi } from './paraswapAdapter'

// the Ethereum Bundler3 and GeneralAdapter1, as the account operations below are on Ethereum
const BUNDLER3 = '0x6566194141eefa99Af43Bb5Aa71460Ca2Dc90245'
const GENERAL_ADAPTER = '0x4A6c312ec70E8747a587EE860a0353cd42Be0aE0'
const LOAN_TOKEN = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const COLLATERAL_TOKEN = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const VAULT = '0xbeeF010f9cb27031ad51e3333f9aF9C6B1228183'
const RECEIVER = '0x998f31d7403db347aed69186421e52ece492b36f'
const OTHER_RECEIVER = '0x000000000000000000000000000000000000dEaD'

const accountOp: AccountOp = {
  id: 'bundler3-id',
  accountAddr: RECEIVER,
  chainId: 1n,
  signingKeyAddr: null,
  signingKeyType: null,
  nonce: null,
  calls: [],
  gasLimit: null,
  signature: null,
  gasFeePayment: null
}

const marketParams = {
  loanToken: LOAN_TOKEN as `0x${string}`,
  collateralToken: COLLATERAL_TOKEN as `0x${string}`,
  oracle: '0x0000000000000000000000000000000000000001' as `0x${string}`,
  irm: '0x0000000000000000000000000000000000000002' as `0x${string}`,
  lltv: 800000000000000000n
}

/** Checks the title of a bundle and the parts of each step row, in order. */
const expectBundleSteps = (irCall: IrCall, expectedSteps: HumanizerVisualization[][]) => {
  const visualization = irCall.fullVisualization
  expect(stripVisualizationIds(visualization?.intent)).toEqual(
    stripVisualizationIds([getAction('Run Morpho actions')])
  )
  const stepIntents = (visualization?.fields || []).map((row) =>
    row.content.type === 'call' ? row.content.call.intent : null
  )
  expect(stripVisualizationIds(stepIntents)).toEqual(stripVisualizationIds(expectedSteps))
}

// this calldata would still execute onchain - the missing trailing words are read as zeroes
// by the EVM - so the humanizer has to decode it the same way and still show the "different
// address" warning, rather than silently dropping the whole call
describe('Bundler3 generalAdapter short calldata protection', () => {
  // the receiver is the last static word, so cutting it off zeroes it out - the call still
  // decodes, and now the humanizer correctly warns that the receiver differs from the account
  test('morphoBorrow with the trailing receiver word missing still decodes and warns', () => {
    const fullData = encodeFunctionData({
      abi: morphoBorrowAbi,
      args: [marketParams, 10n ** 18n, 0n, 0n, accountOp.accountAddr as `0x${string}`]
    })
    const shortData = fullData.slice(0, -64) as `0x${string}`
    const call: IrCall = { to: BUNDLER3, value: 0n, data: shortData }

    const decoded = decodeGeneralAdapterCall(accountOp.accountAddr, call)

    compareHumanizerVisualizations(
      [decoded],
      [
        [
          getBreak(),
          getAction('Borrow'),
          getToken(LOAN_TOKEN, 10n ** 18n),
          getLabel('To'),
          getAddressVisualization(zeroAddress)
        ]
      ]
    )
    expect(decoded.warnings?.[0]?.code).toBe('Morpho_diff_addr')
  })

  test('morphoWithdrawCollateral to a different address still warns when short', () => {
    const otherReceiver = '0x000000000000000000000000000000000000dEaD'
    const fullData = encodeFunctionData({
      abi: morphoWithdrawCollateralAbi,
      args: [marketParams, 10n ** 18n, otherReceiver as `0x${string}`]
    })
    const shortData = fullData.slice(0, -64) as `0x${string}`
    const call: IrCall = { to: BUNDLER3, value: 0n, data: shortData }

    const decoded = decodeGeneralAdapterCall(accountOp.accountAddr, call)

    expect(decoded.warnings?.length).toBe(1)
    expect(decoded.warnings?.[0]?.code).toBe('Morpho_diff_addr')
  })

  test('erc4626Deposit with the trailing receiver word missing still decodes', () => {
    const fullData = encodeFunctionData({
      abi: erc4626DepositAbi,
      args: [VAULT as `0x${string}`, 10n ** 18n, 0n, accountOp.accountAddr as `0x${string}`]
    })
    const shortData = fullData.slice(0, -64) as `0x${string}`
    const call: IrCall = { to: BUNDLER3, value: 0n, data: shortData }

    const decoded = decodeGeneralAdapterCall(accountOp.accountAddr, call)

    compareHumanizerVisualizations(
      [decoded],
      [
        [
          getBreak(),
          getAction('Mint from vault'),
          getAddressVisualization(VAULT),
          getLabel('To'),
          getAddressVisualization(zeroAddress)
        ]
      ]
    )
  })
})

describe('Bundler3Module (multicall) short calldata protection', () => {
  const multicallAbi = [
    {
      type: 'function',
      name: 'multicall',
      inputs: [
        {
          name: 'bundle',
          type: 'tuple[]',
          components: [
            { name: 'to', type: 'address' },
            { name: 'data', type: 'bytes' },
            { name: 'value', type: 'uint256' },
            { name: 'skipRevert', type: 'bool' },
            { name: 'callbackHash', type: 'bytes32' }
          ]
        }
      ],
      outputs: [],
      stateMutability: 'payable'
    }
  ] as const

  test('a bundled morphoBorrow call with short inner calldata still shows the loan amount and the zeroed receiver', () => {
    const innerData = encodeFunctionData({
      abi: morphoBorrowAbi,
      args: [marketParams, 10n ** 18n, 0n, 0n, accountOp.accountAddr as `0x${string}`]
    }).slice(0, -64) as `0x${string}`

    const data = encodeFunctionData({
      abi: multicallAbi,
      args: [
        [
          {
            to: GENERAL_ADAPTER,
            data: innerData,
            value: 0n,
            skipRevert: false,
            callbackHash: `0x${'0'.repeat(64)}` as `0x${string}`
          }
        ]
      ]
    })
    const call: IrCall = { to: BUNDLER3, value: 0n, data }

    const irCall = Bundler3Module(accountOp, call)

    expectBundleSteps(irCall, [
      [
        getAction('Borrow'),
        getToken(LOAN_TOKEN, 10n ** 18n),
        getLabel('To'),
        getAddressVisualization(zeroAddress)
      ]
    ])
    expect(irCall.warnings?.[0]?.code).toBe('Morpho_diff_addr')
  })
})

describe('Bundler3Module (multicall) shows every step and its warnings', () => {
  const multicallAbi = [
    {
      type: 'function',
      name: 'multicall',
      inputs: [
        {
          name: 'bundle',
          type: 'tuple[]',
          components: [
            { name: 'to', type: 'address' },
            { name: 'data', type: 'bytes' },
            { name: 'value', type: 'uint256' },
            { name: 'skipRevert', type: 'bool' },
            { name: 'callbackHash', type: 'bytes32' }
          ]
        }
      ],
      outputs: [],
      stateMutability: 'payable'
    }
  ] as const

  const toMulticallCall = (
    stepsData: `0x${string}`[],
    stepTarget: `0x${string}` = GENERAL_ADAPTER,
    bundler: string = BUNDLER3
  ): IrCall => ({
    to: bundler,
    value: 0n,
    data: encodeFunctionData({
      abi: multicallAbi,
      args: [
        stepsData.map((stepData) => ({
          to: stepTarget,
          data: stepData,
          value: 0n,
          skipRevert: false,
          callbackHash: `0x${'0'.repeat(64)}` as `0x${string}`
        }))
      ]
    })
  })

  const borrowTo = (receiver: string) =>
    encodeFunctionData({
      abi: morphoBorrowAbi,
      args: [marketParams, 10n ** 18n, 0n, 0n, receiver as `0x${string}`]
    })

  test('shows a token transfer step to another address', () => {
    const transferData = encodeFunctionData({
      abi: erc20TransferFromAbi,
      args: [LOAN_TOKEN, OTHER_RECEIVER, 5n]
    })

    const irCall = Bundler3Module(
      accountOp,
      toMulticallCall([borrowTo(accountOp.accountAddr), transferData])
    )

    expectBundleSteps(irCall, [
      [getAction('Borrow'), getToken(LOAN_TOKEN, 10n ** 18n)],
      [
        getAction('Transfer'),
        getToken(LOAN_TOKEN, 5n),
        getLabel('To'),
        getAddressVisualization(OTHER_RECEIVER)
      ]
    ])
    expect(irCall.warnings?.map((warning) => warning.code)).toEqual(['Morpho_diff_addr'])
  })

  test('warns for every kind of transfer to another address, but not to the account or the adapter', () => {
    const transfersTo = (receiver: string) => [
      encodeFunctionData({ abi: erc20TransferFromAbi, args: [LOAN_TOKEN, receiver as Hex, 5n] }),
      encodeFunctionData({ abi: erc20TransferAbi, args: [LOAN_TOKEN, receiver as Hex, 5n] }),
      encodeFunctionData({ abi: nativeTransferAbi, args: [receiver as Hex, 5n] }),
      encodeFunctionData({ abi: permit2TransferFromAbi, args: [LOAN_TOKEN, receiver as Hex, 5n] })
    ]

    const warningsOf = (receiver: string) =>
      transfersTo(receiver).map((transferData) =>
        Bundler3Module(accountOp, toMulticallCall([transferData])).warnings?.map(
          (warning) => warning.code
        )
      )

    expect(warningsOf(OTHER_RECEIVER)).toEqual(Array(4).fill(['Morpho_diff_addr']))
    expect(warningsOf(accountOp.accountAddr)).toEqual(Array(4).fill([]))
    expect(warningsOf(GENERAL_ADAPTER)).toEqual(Array(4).fill([]))
  })

  test('shows the other receiver of a step and keeps its warning', () => {
    const irCall = Bundler3Module(accountOp, toMulticallCall([borrowTo(OTHER_RECEIVER)]))

    expectBundleSteps(irCall, [
      [
        getAction('Borrow'),
        getToken(LOAN_TOKEN, 10n ** 18n),
        getLabel('To'),
        getAddressVisualization(OTHER_RECEIVER)
      ]
    ])
    expect(irCall.warnings?.map((warning) => warning.code)).toEqual(['Morpho_diff_addr'])
  })

  test('shows a step it cannot decode by its selector and target, with a warning', () => {
    const unknownStepData = '0xdeadbeef' as `0x${string}`
    const call = toMulticallCall([borrowTo(accountOp.accountAddr), unknownStepData])

    const irCall = Bundler3Module(accountOp, call)

    expectBundleSteps(irCall, [
      [getAction('Borrow'), getToken(LOAN_TOKEN, 10n ** 18n)],
      [
        getAction('Call'),
        getLabel('0xdeadbeef'),
        getLabel('on'),
        getAddressVisualization(GENERAL_ADAPTER)
      ]
    ])
    expect(irCall.warnings?.map((warning) => warning.code)).toEqual(['Morpho_unknown_step'])
  })

  test('leaves a call to a contract that is not the Bundler3 of the network unchanged', () => {
    const fakeBundler = toMulticallCall(
      [borrowTo(accountOp.accountAddr)],
      GENERAL_ADAPTER,
      '0x00000000000000000000000000000000000B0B03'
    )
    // the Base Bundler3, but the account operation is on Ethereum
    const otherNetworkBundler = toMulticallCall(
      [borrowTo(accountOp.accountAddr)],
      GENERAL_ADAPTER,
      '0x6BFd8137e702540E7A42B74178A4a49Ba43920C4'
    )

    expect(Bundler3Module(accountOp, fakeBundler)).toEqual(fakeBundler)
    expect(Bundler3Module(accountOp, otherNetworkBundler)).toEqual(otherNetworkBundler)
  })

  test('leaves the bundle unchanged on a network without Bundler3', () => {
    const call = toMulticallCall([borrowTo(accountOp.accountAddr)])

    expect(Bundler3Module({ ...accountOp, chainId: 1337n }, call)).toEqual(call)
  })

  test('does not decode a step that calls a contract that is not a known adapter', () => {
    const borrowData = borrowTo(accountOp.accountAddr)
    const call = toMulticallCall([borrowData], VAULT as `0x${string}`)

    const irCall = Bundler3Module(accountOp, call)

    expectBundleSteps(irCall, [
      [
        getAction('Call'),
        getLabel(borrowData.slice(0, 10)),
        getLabel('on'),
        getAddressVisualization(VAULT)
      ]
    ])
    expect(irCall.warnings?.map((warning) => warning.code)).toEqual(['Morpho_unknown_step'])
  })
})

describe('Bundler3 generalAdapter steps for the loan token, native ETH, Lido and MORPHO', () => {
  const ST_ETH = '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84'
  const WST_ETH = '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0'
  const MORPHO_TOKEN = '0x58D97B57BB95320F9a05dC918Aef65434969c2B2'
  const MORPHO_TOKEN_LEGACY = '0x9994E35Db50125E0DF82e4c2dde62496CE330999'
  const account = accountOp.accountAddr as `0x${string}`
  const other = OTHER_RECEIVER as `0x${string}`

  const decode = (data: `0x${string}`) =>
    decodeGeneralAdapterCall(accountOp.accountAddr, { to: BUNDLER3, value: 0n, data })

  const expectStep = (
    data: `0x${string}`,
    expectedForAccount: HumanizerVisualization[],
    dataForOther: `0x${string}`,
    otherLabel: 'To' | 'For' = 'To'
  ) => {
    const forAccount = decode(data)
    compareHumanizerVisualizations([forAccount], [[getBreak(), ...expectedForAccount]])
    expect(forAccount.warnings).toEqual([])

    const forOther = decode(dataForOther)
    compareHumanizerVisualizations(
      [forOther],
      [
        [
          getBreak(),
          ...expectedForAccount,
          getLabel(otherLabel),
          getAddressVisualization(OTHER_RECEIVER)
        ]
      ]
    )
    expect(forOther.warnings?.map((warning) => warning.code)).toEqual(['Morpho_diff_addr'])
  }

  test('wrapNative and unwrapNative with a receiver', () => {
    expectStep(
      encodeFunctionData({ abi: wrapNativeAbi, args: [5n, account] }),
      [getAction('Wrap'), getToken(zeroAddress, 5n)],
      encodeFunctionData({ abi: wrapNativeAbi, args: [5n, other] })
    )
    expectStep(
      encodeFunctionData({ abi: unwrapNativeAbi, args: [5n, account] }),
      [getAction('Unwrap'), getToken(zeroAddress, 5n)],
      encodeFunctionData({ abi: unwrapNativeAbi, args: [5n, other] })
    )
  })

  test('morphoSupply shows the supplied loan token, from assets or from shares', () => {
    expectStep(
      encodeFunctionData({ abi: morphoSupplyAbi, args: [marketParams, 7n, 0n, 0n, account, '0x'] }),
      [getAction('Supply'), getToken(LOAN_TOKEN, 7n)],
      encodeFunctionData({ abi: morphoSupplyAbi, args: [marketParams, 7n, 0n, 0n, other, '0x'] }),
      'For'
    )
    // 3 shares at a max price of 2 assets per share (in 1e27 units) can cost up to 6 assets
    const bySharesData = encodeFunctionData({
      abi: morphoSupplyAbi,
      args: [marketParams, 0n, 3n, 2n * 10n ** 27n, account, '0x']
    })
    compareHumanizerVisualizations(
      [decode(bySharesData)],
      [[getBreak(), getAction('Supply'), getToken(LOAN_TOKEN, 6n)]]
    )
  })

  test('morphoWithdraw shows the withdrawn loan token', () => {
    expectStep(
      encodeFunctionData({ abi: morphoWithdrawAbi, args: [marketParams, 7n, 0n, 0n, account] }),
      [getAction('Withdraw'), getToken(LOAN_TOKEN, 7n)],
      encodeFunctionData({ abi: morphoWithdrawAbi, args: [marketParams, 7n, 0n, 0n, other] })
    )
  })

  test('stakeEth, wrapStEth and unwrapStEth', () => {
    expectStep(
      encodeFunctionData({ abi: stakeEthAbi, args: [5n, 0n, zeroAddress, account] }),
      [getAction('Stake'), getToken(zeroAddress, 5n), getLabel('with Lido')],
      encodeFunctionData({ abi: stakeEthAbi, args: [5n, 0n, zeroAddress, other] })
    )
    expectStep(
      encodeFunctionData({ abi: wrapStEthAbi, args: [5n, account] }),
      [getAction('Wrap'), getToken(ST_ETH, 5n)],
      encodeFunctionData({ abi: wrapStEthAbi, args: [5n, other] })
    )
    expectStep(
      encodeFunctionData({ abi: unwrapStEthAbi, args: [5n, account] }),
      [getAction('Unwrap'), getToken(WST_ETH, 5n)],
      encodeFunctionData({ abi: unwrapStEthAbi, args: [5n, other] })
    )
  })

  test('morphoWrapperDepositFor and morphoWrapperWithdrawTo', () => {
    expectStep(
      encodeFunctionData({ abi: morphoWrapperDepositForAbi, args: [account, 5n] }),
      [
        getAction('Convert'),
        getToken(MORPHO_TOKEN_LEGACY, 5n),
        getLabel('to the new MORPHO token')
      ],
      encodeFunctionData({ abi: morphoWrapperDepositForAbi, args: [other, 5n] })
    )
    expectStep(
      encodeFunctionData({ abi: morphoWrapperWithdrawToAbi, args: [account, 5n] }),
      [getAction('Convert'), getToken(MORPHO_TOKEN, 5n), getLabel('to the legacy MORPHO token')],
      encodeFunctionData({ abi: morphoWrapperWithdrawToAbi, args: [other, 5n] })
    )
  })

  test('a step with no calldata shows the ETH sent to its target', () => {
    const decoded = decodeGeneralAdapterCall(accountOp.accountAddr, {
      to: VAULT,
      value: 5n,
      data: '0x'
    })
    compareHumanizerVisualizations(
      [decoded],
      [
        [
          getBreak(),
          getAction('Send'),
          getToken(zeroAddress, 5n),
          getLabel('to'),
          getAddressVisualization(VAULT)
        ]
      ]
    )
  })

  test('a step that sends tokens to the adapter it calls shows the adapter but does not warn', () => {
    const ADAPTER = '0x4A6c312ec70E8747a587EE860a0353cd42Be0aE0'
    const decoded = decodeGeneralAdapterCall(accountOp.accountAddr, {
      to: ADAPTER,
      value: 0n,
      data: encodeFunctionData({
        abi: morphoBorrowAbi,
        args: [marketParams, 10n ** 18n, 0n, 0n, ADAPTER]
      })
    })

    compareHumanizerVisualizations(
      [decoded],
      [
        [
          getBreak(),
          getAction('Borrow'),
          getToken(LOAN_TOKEN, 10n ** 18n),
          getLabel('To'),
          getAddressVisualization(ADAPTER)
        ]
      ]
    )
    expect(decoded.warnings).toEqual([])
  })

  test('a step done for the adapter it calls keeps its warning', () => {
    const ADAPTER = '0x4A6c312ec70E8747a587EE860a0353cd42Be0aE0'
    const decoded = decodeGeneralAdapterCall(accountOp.accountAddr, {
      to: ADAPTER,
      value: 0n,
      data: encodeFunctionData({
        abi: morphoSupplyCollateralAbi,
        args: [marketParams, 7n, ADAPTER, '0x']
      })
    })

    expect(decoded.warnings?.map((warning) => [warning.code, warning.address])).toEqual([
      ['Morpho_diff_addr', ADAPTER]
    ])
  })

  // the steps the Morpho app uses to deposit ETH in a vault: send ETH to the adapter, wrap it, deposit it
  test('shows every step of an ETH deposit bundle and the ETH it sends', () => {
    const ADAPTER = '0x4A6c312ec70E8747a587EE860a0353cd42Be0aE0'
    const amount = 5n * 10n ** 17n
    const steps = [
      { to: ADAPTER, data: '0x', value: amount },
      {
        to: ADAPTER,
        data: encodeFunctionData({ abi: wrapNativeAbi, args: [amount, ADAPTER] }),
        value: 0n
      },
      {
        to: ADAPTER,
        data: encodeFunctionData({
          abi: erc4626DepositAbi,
          args: [VAULT as `0x${string}`, amount, 10n ** 27n, accountOp.accountAddr as `0x${string}`]
        }),
        value: 0n
      }
    ] as const
    const call: IrCall = {
      to: '0x6566194141eefa99af43bb5aa71460ca2dc90245',
      value: amount,
      data: encodeFunctionData({
        abi: parseAbi([
          'function multicall((address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[] bundle)'
        ]),
        args: [
          steps.map((step) => ({
            ...step,
            skipRevert: false,
            callbackHash: `0x${'0'.repeat(64)}` as `0x${string}`
          }))
        ]
      })
    }

    const irCall = Bundler3Module(accountOp, call)

    expect(stripVisualizationIds(irCall.fullVisualization?.intent)).toEqual(
      stripVisualizationIds([getAction('Run Morpho actions')])
    )
    const stepIntents = (irCall.fullVisualization?.fields || []).map((row) =>
      row.content.type === 'call' ? row.content.call.intent : null
    )
    expect(stepIntents).toHaveLength(3)
    expect(stripVisualizationIds(stepIntents.slice(0, 2))).toEqual(
      stripVisualizationIds([
        [
          getAction('Send'),
          getToken(zeroAddress, amount),
          getLabel('to'),
          getAddressVisualization(ADAPTER)
        ],
        [
          getAction('Wrap'),
          getToken(zeroAddress, amount),
          getLabel('To'),
          getAddressVisualization(ADAPTER)
        ]
      ])
    )
    // the wrapped ETH stays in the adapter for the deposit step, so no step warns
    expect(irCall.warnings || []).toEqual([])
  })
})

describe('Bundler3Module shows the steps of Morpho callbacks under the step that runs them', () => {
  const PARASWAP_ADAPTER = '0x03b5259Bd204BfD4A616E5B79b0B786d90c6C38f'
  const ATTACKER = '0x00000000000000000000000000000000000bad01'
  const zeroHash: Hex = `0x${'0'.repeat(64)}`
  const bundleParameters = parseAbiParameters(
    '(address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[]'
  )
  const multicallAbi = parseAbi([
    'function multicall((address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[] bundle)'
  ])

  type Step = { to: Hex; data: Hex; callbackData?: Hex }
  const toBundle = (steps: Step[]) =>
    steps.map((step) => ({
      to: step.to,
      data: step.data,
      value: 0n,
      skipRevert: false,
      // Bundler3 runs a callback only when it hashes to the step's callbackHash
      callbackHash: step.callbackData ? keccak256(step.callbackData) : zeroHash
    }))
  const encodeCallback = (steps: Step[]) => encodeAbiParameters(bundleParameters, [toBundle(steps)])
  const toMulticall = (steps: Step[]): IrCall => ({
    to: BUNDLER3,
    value: 0n,
    data: encodeFunctionData({ abi: multicallAbi, args: [toBundle(steps)] })
  })

  const borrowStep = (receiver: Hex): Step => ({
    to: GENERAL_ADAPTER,
    data: encodeFunctionData({ abi: morphoBorrowAbi, args: [marketParams, 5n, 0n, 0n, receiver] })
  })
  const supplyCollateralStep = (callbackData: Hex): Step => ({
    to: GENERAL_ADAPTER,
    data: encodeFunctionData({
      abi: morphoSupplyCollateralAbi,
      args: [marketParams, 7n, accountOp.accountAddr as Hex, callbackData]
    }),
    callbackData
  })
  const swapStep: Step = { to: PARASWAP_ADAPTER, data: '0x24856bc3000000000000000000000000' }

  const callIntent = (row: HumanizerRow | undefined) =>
    row?.content.type === 'call' ? stripVisualizationIds(row.content.call.intent) : null
  const callFields = (row: HumanizerRow | undefined) =>
    row?.content.type === 'call' ? row.content.call.fields : []
  const unknownStepIntent = (selector: string, target: string) =>
    stripVisualizationIds([
      getAction('Call'),
      getLabel(selector),
      getLabel('on'),
      getAddressVisualization(target)
    ])

  test('shows the callback steps as rows under the step, and an unknown one by its selector and target', () => {
    const callbackData = encodeCallback([borrowStep(GENERAL_ADAPTER), swapStep])

    const irCall = Bundler3Module(accountOp, toMulticall([supplyCollateralStep(callbackData)]))

    const [supplyRow] = irCall.fullVisualization?.fields || []
    expect(callIntent(supplyRow)).toEqual(
      stripVisualizationIds([getAction('Supply'), getToken(COLLATERAL_TOKEN, 7n)])
    )
    const [borrowRow, swapRow] = callFields(supplyRow)
    expect(callIntent(borrowRow)).toEqual(
      stripVisualizationIds([
        getAction('Borrow'),
        getToken(LOAN_TOKEN, 5n),
        getLabel('To'),
        getAddressVisualization(GENERAL_ADAPTER)
      ])
    )
    expect(callIntent(swapRow)).toEqual(unknownStepIntent('0x24856bc3', PARASWAP_ADAPTER))
    expect(irCall.warnings?.map((warning) => warning.code)).toEqual(['Morpho_unknown_step'])
  })

  test('shows a step to an unknown contract that can run a hidden bundle, next to the known steps', () => {
    const unknownContractStep: Step = {
      to: ATTACKER,
      data: '0x12345678',
      // the contract can run any bundle with this hash, and that bundle is not in the calldata
      callbackData: encodeCallback([borrowStep(ATTACKER)])
    }
    const call = toMulticall([borrowStep(GENERAL_ADAPTER), unknownContractStep])

    const irCall = Bundler3Module(accountOp, call)

    const [borrowRow, unknownRow] = irCall.fullVisualization?.fields || []
    expect(callIntent(borrowRow)).toEqual(
      stripVisualizationIds([
        getAction('Borrow'),
        getToken(LOAN_TOKEN, 5n),
        getLabel('To'),
        getAddressVisualization(GENERAL_ADAPTER)
      ])
    )
    expect(callIntent(unknownRow)).toEqual(unknownStepIntent('0x12345678', ATTACKER))
    expect(callFields(unknownRow)).toEqual([])
    expect(irCall.warnings?.map((warning) => warning.code)).toEqual(['Morpho_unknown_step'])
  })

  test('shows callbacks inside callbacks as deeper rows', () => {
    const innerCallback = encodeCallback([borrowStep(accountOp.accountAddr as Hex)])
    const outerCallback = encodeCallback([supplyCollateralStep(innerCallback)])
    const flashLoanStep: Step = {
      to: GENERAL_ADAPTER,
      data: encodeFunctionData({
        abi: morphoFlashLoanAbi,
        args: [LOAN_TOKEN, 9n, outerCallback]
      }),
      callbackData: outerCallback
    }

    const irCall = Bundler3Module(accountOp, toMulticall([flashLoanStep]))

    const [flashLoanRow] = irCall.fullVisualization?.fields || []
    const [supplyRow] = callFields(flashLoanRow)
    const [borrowRow] = callFields(supplyRow)
    expect(callIntent(supplyRow)?.[0]).toEqual(stripVisualizationIds([getAction('Supply')])[0])
    expect(callIntent(borrowRow)).toEqual(
      stripVisualizationIds([getAction('Borrow'), getToken(LOAN_TOKEN, 5n)])
    )
    expect(irCall.warnings || []).toEqual([])
  })

  test('keeps the warnings of the callback steps', () => {
    const callbackData = encodeCallback([borrowStep(ATTACKER)])

    const irCall = Bundler3Module(accountOp, toMulticall([supplyCollateralStep(callbackData)]))

    expect(irCall.warnings?.map((warning) => warning.code)).toEqual(['Morpho_diff_addr'])
  })

  test('shows a known function on an unknown contract in a callback as an unknown step', () => {
    const transferOnOtherContract: Step = {
      to: ATTACKER,
      data: encodeFunctionData({
        abi: erc20TransferFromAbi,
        args: [LOAN_TOKEN, accountOp.accountAddr as Hex, 5n]
      })
    }
    const callbackData = encodeCallback([transferOnOtherContract])

    const irCall = Bundler3Module(accountOp, toMulticall([supplyCollateralStep(callbackData)]))

    const [supplyRow] = irCall.fullVisualization?.fields || []
    expect(callIntent(callFields(supplyRow)[0])).toEqual(
      unknownStepIntent(transferOnOtherContract.data.slice(0, 10), ATTACKER)
    )
    expect(irCall.warnings?.map((warning) => warning.code)).toEqual(['Morpho_unknown_step'])
  })

  test('shows a callback transfer of the account tokens to another address', () => {
    const transferToAttacker: Step = {
      to: GENERAL_ADAPTER,
      data: encodeFunctionData({ abi: erc20TransferFromAbi, args: [LOAN_TOKEN, ATTACKER, 5n] })
    }
    const callbackData = encodeCallback([transferToAttacker])

    const irCall = Bundler3Module(accountOp, toMulticall([supplyCollateralStep(callbackData)]))

    const [supplyRow] = irCall.fullVisualization?.fields || []
    expect(callIntent(callFields(supplyRow)[0])).toEqual(
      stripVisualizationIds([
        getAction('Transfer'),
        getToken(LOAN_TOKEN, 5n),
        getLabel('To'),
        getAddressVisualization(ATTACKER)
      ])
    )
    expect(irCall.warnings?.map((warning) => warning.code)).toEqual(['Morpho_diff_addr'])
  })

  test('shows a step whose callback cannot be decoded as unknown, and keeps the other steps and their warnings', () => {
    const brokenStep = supplyCollateralStep('0x1234')
    const call = toMulticall([borrowStep(ATTACKER), brokenStep])

    const irCall = Bundler3Module(accountOp, call)

    const [borrowRow, brokenRow] = irCall.fullVisualization?.fields || []
    expect(callIntent(borrowRow)).toEqual(
      stripVisualizationIds([
        getAction('Borrow'),
        getToken(LOAN_TOKEN, 5n),
        getLabel('To'),
        getAddressVisualization(ATTACKER)
      ])
    )
    expect(callIntent(brokenRow)).toEqual(
      unknownStepIntent(brokenStep.data.slice(0, 10), GENERAL_ADAPTER)
    )
    expect(irCall.warnings?.map((warning) => warning.code)).toEqual([
      'Morpho_diff_addr',
      'Morpho_unknown_step'
    ])
  })
})

describe('Bundler3Module shows ParaswapAdapter steps', () => {
  // the Ethereum ParaswapAdapter, and the Base one that is not valid on Ethereum
  const PARASWAP_ADAPTER = '0x03b5259Bd204BfD4A616E5B79b0B786d90c6C38f'
  const BASE_PARASWAP_ADAPTER = '0x6abE8ABd0275E5564ed1336F0243A52C32562F71'
  const AUGUSTUS = '0x6A000F20005980200259B80c5102003040001068'
  const zeroHash: Hex = `0x${'0'.repeat(64)}`
  const multicallAbi = parseAbi([
    'function multicall((address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[] bundle)'
  ])
  const toMulticall = (steps: { to: string; data: Hex }[]): IrCall => ({
    to: BUNDLER3,
    value: 0n,
    data: encodeFunctionData({
      abi: multicallAbi,
      args: [
        steps.map((step) => ({
          to: step.to as Hex,
          data: step.data,
          value: 0n,
          skipRevert: false,
          callbackHash: zeroHash
        }))
      ]
    })
  })

  // ParaSwap calldata with its exact, limit and quoted amounts at bytes 4, 36 and 68
  const swapCallData = (exactAmount: bigint, limitAmount: bigint) =>
    concat([
      '0xa7b4c2d1',
      numberToHex(exactAmount, { size: 32 }),
      numberToHex(limitAmount, { size: 32 }),
      numberToHex(limitAmount, { size: 32 })
    ])
  const offsets = { exactAmount: 4n, limitAmount: 36n, quotedAmount: 68n }
  const sellData = (receiver: string, sellEntireBalance = false, stepOffsets = offsets) =>
    encodeFunctionData({
      abi: paraswapSellAbi,
      args: [
        AUGUSTUS,
        swapCallData(100n, 5n),
        LOAN_TOKEN,
        COLLATERAL_TOKEN,
        sellEntireBalance,
        stepOffsets,
        receiver as Hex
      ]
    })
  const ticker = (token: string) => getToken(token, 0n, undefined, { isTickerOnly: true })

  test('shows a sell with its amounts, and no warning when the receiver is a Morpho adapter', () => {
    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        { to: PARASWAP_ADAPTER, data: sellData(GENERAL_ADAPTER) },
        { to: PARASWAP_ADAPTER, data: sellData(PARASWAP_ADAPTER) },
        { to: PARASWAP_ADAPTER, data: sellData(accountOp.accountAddr) }
      ])
    )

    const swap = [
      getAction('Swap'),
      getToken(LOAN_TOKEN, 100n),
      getLabel('for at least'),
      getToken(COLLATERAL_TOKEN, 5n)
    ]
    expectBundleSteps(irCall, [
      [...swap, getLabel('To'), getAddressVisualization(GENERAL_ADAPTER)],
      [...swap, getLabel('To'), getAddressVisualization(PARASWAP_ADAPTER)],
      swap
    ])
    expect(irCall.warnings).toEqual([])
  })

  test('warns when a sell sends the tokens to another address', () => {
    const irCall = Bundler3Module(
      accountOp,
      toMulticall([{ to: PARASWAP_ADAPTER, data: sellData(OTHER_RECEIVER) }])
    )

    expect(irCall.warnings?.map((warning) => warning.code)).toEqual(['Morpho_diff_addr'])
  })

  test('shows no amounts when a sell sells the whole balance or its amounts are out of the calldata', () => {
    const outOfCalldata = { exactAmount: 1000n, limitAmount: 1000n, quotedAmount: 1000n }
    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        { to: PARASWAP_ADAPTER, data: sellData(accountOp.accountAddr, true) },
        { to: PARASWAP_ADAPTER, data: sellData(accountOp.accountAddr, false, outOfCalldata) }
      ])
    )

    expectBundleSteps(irCall, [
      [
        getAction('Swap'),
        getLabel('all'),
        ticker(LOAN_TOKEN),
        getLabel('for'),
        ticker(COLLATERAL_TOKEN)
      ],
      [getAction('Swap'), ticker(LOAN_TOKEN), getLabel('for'), ticker(COLLATERAL_TOKEN)]
    ])
  })

  test('shows a buy, and scales the maximum it pays when the amount to buy is replaced', () => {
    const buyData = (newDestAmount: bigint) =>
      encodeFunctionData({
        abi: paraswapBuyAbi,
        args: [
          AUGUSTUS,
          swapCallData(3n, 10n),
          COLLATERAL_TOKEN,
          LOAN_TOKEN,
          newDestAmount,
          offsets,
          GENERAL_ADAPTER
        ]
      })

    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        { to: PARASWAP_ADAPTER, data: buyData(0n) },
        { to: PARASWAP_ADAPTER, data: buyData(4n) }
      ])
    )

    const to = [getLabel('To'), getAddressVisualization(GENERAL_ADAPTER)]
    expectBundleSteps(irCall, [
      [
        getAction('Buy'),
        getToken(LOAN_TOKEN, 3n),
        getLabel('for at most'),
        getToken(COLLATERAL_TOKEN, 10n),
        ...to
      ],
      // 10 * 4 / 3, rounded up
      [
        getAction('Buy'),
        getToken(LOAN_TOKEN, 4n),
        getLabel('for at most'),
        getToken(COLLATERAL_TOKEN, 14n),
        ...to
      ]
    ])
    expect(irCall.warnings).toEqual([])
  })

  test('shows a buy of the loan to repay', () => {
    const data = encodeFunctionData({
      abi: paraswapBuyMorphoDebtAbi,
      args: [
        AUGUSTUS,
        swapCallData(3n, 10n),
        COLLATERAL_TOKEN,
        marketParams,
        offsets,
        accountOp.accountAddr as Hex,
        GENERAL_ADAPTER
      ]
    })

    const irCall = Bundler3Module(accountOp, toMulticall([{ to: PARASWAP_ADAPTER, data }]))

    expectBundleSteps(irCall, [
      [
        getAction('Buy'),
        ticker(LOAN_TOKEN),
        getLabel('to repay the loan'),
        getLabel('with'),
        ticker(COLLATERAL_TOKEN),
        getLabel('To'),
        getAddressVisualization(GENERAL_ADAPTER)
      ]
    ])
    expect(irCall.warnings).toEqual([])
  })

  test('gives no warning for a GeneralAdapter1 step that sends tokens to ParaswapAdapter', () => {
    const data = encodeFunctionData({
      abi: morphoBorrowAbi,
      args: [marketParams, 5n, 0n, 0n, PARASWAP_ADAPTER]
    })

    const irCall = Bundler3Module(accountOp, toMulticall([{ to: GENERAL_ADAPTER, data }]))

    expectBundleSteps(irCall, [
      [
        getAction('Borrow'),
        getToken(LOAN_TOKEN, 5n),
        getLabel('To'),
        getAddressVisualization(PARASWAP_ADAPTER)
      ]
    ])
    expect(irCall.warnings).toEqual([])
  })

  test('warns for a GeneralAdapter1 step done for a Morpho adapter', () => {
    const supplyFor = (onBehalf: string) =>
      encodeFunctionData({
        abi: morphoSupplyCollateralAbi,
        args: [marketParams, 7n, onBehalf as Hex, '0x']
      })

    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        { to: GENERAL_ADAPTER, data: supplyFor(PARASWAP_ADAPTER) },
        { to: GENERAL_ADAPTER, data: supplyFor(GENERAL_ADAPTER) }
      ])
    )

    expect(irCall.warnings?.map((warning) => [warning.code, warning.address])).toEqual([
      ['Morpho_diff_addr', PARASWAP_ADAPTER],
      ['Morpho_diff_addr', GENERAL_ADAPTER]
    ])
  })

  test('decodes only the functions that ParaswapAdapter has, and only its address on the network', () => {
    const transferData = encodeFunctionData({
      abi: parseAbi(['function erc20Transfer(address token, address receiver, uint256 amount)']),
      args: [LOAN_TOKEN, accountOp.accountAddr as Hex, 5n]
    })
    const borrowData = encodeFunctionData({
      abi: morphoBorrowAbi,
      args: [marketParams, 5n, 0n, 0n, accountOp.accountAddr as Hex]
    })
    const sell = sellData(accountOp.accountAddr)

    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        { to: PARASWAP_ADAPTER, data: transferData },
        { to: PARASWAP_ADAPTER, data: borrowData },
        { to: BASE_PARASWAP_ADAPTER, data: sell }
      ])
    )

    const unknown = (data: Hex, target: string) => [
      getAction('Call'),
      getLabel(data.slice(0, 10)),
      getLabel('on'),
      getAddressVisualization(target)
    ]
    expectBundleSteps(irCall, [
      [
        getAction('Transfer'),
        getToken(LOAN_TOKEN, 5n),
        getLabel('To'),
        getAddressVisualization(accountOp.accountAddr)
      ],
      unknown(borrowData, PARASWAP_ADAPTER),
      unknown(sell, BASE_PARASWAP_ADAPTER)
    ])
    expect(irCall.warnings?.map((warning) => warning.code)).toEqual(['Morpho_unknown_step'])
  })
})

describe("Bundler3Module shows the steps of Morpho's migration adapters and ERC20WrapperAdapter", () => {
  // Morpho's adapters on Ethereum
  const AAVE_V2_ADAPTER = '0x40288815C399709dFC0875A384B637fFe387961B'
  const AAVE_V3_CORE_ADAPTER = '0xb09e40EbE31b738fbf20289270a397118707D475'
  const AAVE_V3_PRIME_ADAPTER = '0x2CC8d502a65824B4cF9A58DB03490bA024BDB806'
  const AAVE_V3_OPTIMIZER_ADAPTER = '0x9e2ea2d5785598a163D569D795f286F5C55ad972'
  const COMPOUND_V2_ADAPTER = '0x9B89c07f480Df1945279031b5fC6fF241b8f1101'
  const COMPOUND_V3_ADAPTER = '0xdBa5bdE29eA030Bfa6A608592dFcA1D02CB26773'
  const ERC20_WRAPPER_ADAPTER = '0xf83D17dFE160597b19e4FdD8ea61A23e9a87F962'
  // public Compound contracts on Ethereum: cUSDC, cETH and the cUSDCv3 market
  const C_USDC = '0x39AA39c021dfbaE8faC545936693aC917d5E7563'
  const C_ETH = '0x4Ddc2D193948926D02f9B1fE9e1daa0718270ED5'
  const C_USDC_V3 = '0xc3d688B66703497DAA19211EEdff47f25384cdc3'
  const ACCOUNT = accountOp.accountAddr as Hex
  const zeroHash: Hex = `0x${'0'.repeat(64)}`
  const multicallAbi = parseAbi([
    'function multicall((address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[] bundle)'
  ])
  const toMulticall = (steps: { to: string; data: Hex }[]): IrCall => ({
    to: BUNDLER3,
    value: 0n,
    data: encodeFunctionData({
      abi: multicallAbi,
      args: [
        steps.map((step) => ({
          to: step.to as Hex,
          data: step.data,
          value: 0n,
          skipRevert: false,
          callbackHash: zeroHash
        }))
      ]
    })
  })
  const ticker = (token: string) => getToken(token, 0n, undefined, { isTickerOnly: true })
  const to = (address: string) => [getLabel('To'), getAddressVisualization(address)]
  const warningCodes = (irCall: IrCall) => irCall.warnings?.map((warning) => warning.code)

  test('shows an Aave migration, on every Aave V3 adapter of the network, with no warning', () => {
    const repay = encodeFunctionData({ abi: aaveV3RepayAbi, args: [LOAN_TOKEN, 5n, 2n, ACCOUNT] })
    const withdraw = encodeFunctionData({
      abi: aaveV3WithdrawAbi,
      args: [COLLATERAL_TOKEN, 7n, GENERAL_ADAPTER]
    })

    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        { to: AAVE_V3_CORE_ADAPTER, data: repay },
        { to: AAVE_V3_PRIME_ADAPTER, data: withdraw }
      ])
    )

    expectBundleSteps(irCall, [
      [getAction('Repay'), getToken(LOAN_TOKEN, 5n), getLabel('on Aave')],
      [
        getAction('Withdraw'),
        getToken(COLLATERAL_TOKEN, 7n),
        getLabel('from Aave'),
        ...to(GENERAL_ADAPTER)
      ]
    ])
    expect(irCall.warnings).toEqual([])
  })

  test('warns when a migration step repays or withdraws for another address', () => {
    const repay = encodeFunctionData({
      abi: aaveV2RepayAbi,
      args: [LOAN_TOKEN, 5n, 2n, OTHER_RECEIVER]
    })
    const withdraw = encodeFunctionData({
      abi: aaveV2WithdrawAbi,
      args: [COLLATERAL_TOKEN, 7n, OTHER_RECEIVER]
    })

    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        { to: AAVE_V2_ADAPTER, data: repay },
        { to: AAVE_V2_ADAPTER, data: withdraw }
      ])
    )

    expectBundleSteps(irCall, [
      [
        getAction('Repay'),
        getToken(LOAN_TOKEN, 5n),
        getLabel('on Aave'),
        getLabel('For'),
        getAddressVisualization(OTHER_RECEIVER)
      ],
      [
        getAction('Withdraw'),
        getToken(COLLATERAL_TOKEN, 7n),
        getLabel('from Aave'),
        ...to(OTHER_RECEIVER)
      ]
    ])
    expect(warningCodes(irCall)).toEqual(['Morpho_diff_addr'])
  })

  test('warns when a migration step repays for a Morpho adapter, but not when it withdraws to one', () => {
    const repay = encodeFunctionData({
      abi: aaveV3RepayAbi,
      args: [LOAN_TOKEN, 5n, 2n, GENERAL_ADAPTER]
    })
    const withdraw = encodeFunctionData({
      abi: aaveV3WithdrawAbi,
      args: [COLLATERAL_TOKEN, 7n, GENERAL_ADAPTER]
    })

    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        { to: AAVE_V3_CORE_ADAPTER, data: repay },
        { to: AAVE_V3_CORE_ADAPTER, data: withdraw }
      ])
    )

    expectBundleSteps(irCall, [
      [
        getAction('Repay'),
        getToken(LOAN_TOKEN, 5n),
        getLabel('on Aave'),
        getLabel('For'),
        getAddressVisualization(GENERAL_ADAPTER)
      ],
      [
        getAction('Withdraw'),
        getToken(COLLATERAL_TOKEN, 7n),
        getLabel('from Aave'),
        ...to(GENERAL_ADAPTER)
      ]
    ])
    expect(irCall.warnings?.map((warning) => [warning.code, warning.address])).toEqual([
      ['Morpho_diff_addr', GENERAL_ADAPTER]
    ])
  })

  test('shows the Morpho Optimizer steps', () => {
    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        {
          to: AAVE_V3_OPTIMIZER_ADAPTER,
          data: encodeFunctionData({
            abi: aaveV3OptimizerRepayAbi,
            args: [LOAN_TOKEN, 5n, ACCOUNT]
          })
        },
        {
          to: AAVE_V3_OPTIMIZER_ADAPTER,
          data: encodeFunctionData({
            abi: aaveV3OptimizerWithdrawAbi,
            args: [LOAN_TOKEN, 6n, 4n, ACCOUNT]
          })
        },
        {
          to: AAVE_V3_OPTIMIZER_ADAPTER,
          data: encodeFunctionData({
            abi: aaveV3OptimizerWithdrawCollateralAbi,
            args: [COLLATERAL_TOKEN, 7n, GENERAL_ADAPTER]
          })
        }
      ])
    )

    expectBundleSteps(irCall, [
      [getAction('Repay'), getToken(LOAN_TOKEN, 5n), getLabel('on Morpho Optimizer')],
      [getAction('Withdraw'), getToken(LOAN_TOKEN, 6n), getLabel('from Morpho Optimizer')],
      [
        getAction('Withdraw'),
        getToken(COLLATERAL_TOKEN, 7n),
        getLabel('collateral from Morpho Optimizer'),
        ...to(GENERAL_ADAPTER)
      ]
    ])
    expect(irCall.warnings).toEqual([])
  })

  test('shows the Compound steps', () => {
    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        {
          to: COMPOUND_V2_ADAPTER,
          data: encodeFunctionData({ abi: compoundV2RepayErc20Abi, args: [C_USDC, 5n, ACCOUNT] })
        },
        {
          to: COMPOUND_V2_ADAPTER,
          data: encodeFunctionData({ abi: compoundV2RedeemEthAbi, args: [8n, GENERAL_ADAPTER] })
        },
        {
          to: COMPOUND_V3_ADAPTER,
          data: encodeFunctionData({ abi: compoundV3RepayAbi, args: [C_USDC_V3, 5n, ACCOUNT] })
        },
        {
          to: COMPOUND_V3_ADAPTER,
          data: encodeFunctionData({
            abi: compoundV3WithdrawFromAbi,
            args: [C_USDC_V3, COLLATERAL_TOKEN, 7n, GENERAL_ADAPTER]
          })
        }
      ])
    )

    expectBundleSteps(irCall, [
      [getAction('Repay'), getLabel('a'), ticker(C_USDC), getLabel('loan on Compound')],
      [
        getAction('Withdraw'),
        getToken(C_ETH, 8n),
        getLabel('from Compound'),
        ...to(GENERAL_ADAPTER)
      ],
      [getAction('Repay'), getLabel('a'), ticker(C_USDC_V3), getLabel('loan on Compound')],
      [
        getAction('Withdraw'),
        getToken(COLLATERAL_TOKEN, 7n),
        getLabel('from Compound'),
        ...to(GENERAL_ADAPTER)
      ]
    ])
    expect(irCall.warnings).toEqual([])
  })

  test('shows wrapping for the account, and warns when the unwrapped tokens go to another address', () => {
    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        {
          to: ERC20_WRAPPER_ADAPTER,
          data: encodeFunctionData({ abi: erc20WrapperDepositForAbi, args: [VAULT, 5n] })
        },
        {
          to: ERC20_WRAPPER_ADAPTER,
          data: encodeFunctionData({
            abi: erc20WrapperWithdrawToAbi,
            args: [VAULT, OTHER_RECEIVER, 5n]
          })
        }
      ])
    )

    expectBundleSteps(irCall, [
      [getAction('Wrap'), getToken(VAULT, 5n)],
      [getAction('Unwrap'), getToken(VAULT, 5n), ...to(OTHER_RECEIVER)]
    ])
    expect(warningCodes(irCall)).toEqual(['Morpho_diff_addr'])
  })

  test('gives no warning for tokens sent to a migration adapter, and decodes only the functions of its kind', () => {
    const borrowToAdapter = encodeFunctionData({
      abi: morphoBorrowAbi,
      args: [marketParams, 5n, 0n, 0n, AAVE_V3_CORE_ADAPTER]
    })
    const aaveV2Repay = encodeFunctionData({
      abi: aaveV2RepayAbi,
      args: [LOAN_TOKEN, 5n, 2n, ACCOUNT]
    })
    const transfer = encodeFunctionData({
      abi: parseAbi(['function erc20Transfer(address token, address receiver, uint256 amount)']),
      args: [LOAN_TOKEN, ACCOUNT, 5n]
    })

    const irCall = Bundler3Module(
      accountOp,
      toMulticall([
        { to: GENERAL_ADAPTER, data: borrowToAdapter },
        { to: AAVE_V3_CORE_ADAPTER, data: transfer },
        // an Aave V2 function on the Aave V3 adapter
        { to: AAVE_V3_CORE_ADAPTER, data: aaveV2Repay }
      ])
    )

    expectBundleSteps(irCall, [
      [getAction('Borrow'), getToken(LOAN_TOKEN, 5n), ...to(AAVE_V3_CORE_ADAPTER)],
      [getAction('Transfer'), getToken(LOAN_TOKEN, 5n), ...to(ACCOUNT)],
      [
        getAction('Call'),
        getLabel(aaveV2Repay.slice(0, 10)),
        getLabel('on'),
        getAddressVisualization(AAVE_V3_CORE_ADAPTER)
      ]
    ])
    expect(warningCodes(irCall)).toEqual(['Morpho_unknown_step'])
  })
})
