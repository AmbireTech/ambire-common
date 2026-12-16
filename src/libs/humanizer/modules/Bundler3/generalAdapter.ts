import {
  decodeAbiParameters,
  decodeFunctionData,
  Hex,
  parseAbi,
  parseAbiParameters,
  toFunctionSelector,
  zeroAddress
} from 'viem'

import {
  HumanizerStructuredVisualization,
  HumanizerVisualization,
  HumanizerWarning,
  IrCall
} from '../../interfaces'
import {
  getAction,
  getAddressVisualization,
  getBreak,
  getLabel,
  getStructuredVisualization,
  getToken,
  getUnwrapping,
  getWarning,
  getWrapping,
  HexIrCall,
  isHexCall,
  padCallData
} from '../../utils'

export const erc20TransferFromAbi = parseAbi([
  'function erc20TransferFrom(address token, address receiver, uint256 amount)'
])
export const erc20TransferAbi = parseAbi([
  'function erc20Transfer(address token, address receiver, uint256 amount)'
])
export const nativeTransferAbi = parseAbi([
  'function nativeTransfer(address receiver, uint256 amount)'
])
export const wrapNativeAbi = parseAbi(['function wrapNative(uint256 amount, address receiver)'])
export const unwrapNativeAbi = parseAbi(['function unwrapNative(uint256 amount, address receiver)'])
export const permit2TransferFromAbi = parseAbi([
  'function permit2TransferFrom(address token, address receiver, uint256 amount)'
])
export const morphoSupplyAbi = parseAbi([
  'function morphoSupply((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams, uint256 assets, uint256 shares, uint256 maxSharePriceE27, address onBehalf, bytes data)'
])
export const morphoWithdrawAbi = parseAbi([
  'function morphoWithdraw((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams, uint256 assets, uint256 shares, uint256 minSharePriceE27, address receiver)'
])
export const morphoSupplyCollateralAbi = parseAbi([
  'function morphoSupplyCollateral((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams, uint256 assets, address onBehalf, bytes data)'
])
export const morphoBorrowAbi = parseAbi([
  'function morphoBorrow((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams, uint256 assets, uint256 shares, uint256 minSharePriceE27, address receiver)'
])
export const morphoRepayAbi = parseAbi([
  'function morphoRepay((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams, uint256 assets, uint256 shares, uint256 maxSharePriceE27, address onBehalf, bytes data)'
])
export const morphoWithdrawCollateralAbi = parseAbi([
  'function morphoWithdrawCollateral((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams, uint256 assets, address receiver)'
])
export const morphoFlashLoanAbi = parseAbi([
  'function morphoFlashLoan(address token, uint256 assets, bytes data)'
])
export const erc4626MintAbi = parseAbi([
  'function erc4626Mint(address vault, uint256 shares, uint256 maxSharePriceE27, address receiver)'
])
export const erc4626DepositAbi = parseAbi([
  'function erc4626Deposit(address vault, uint256 assets, uint256 maxSharePriceE27, address receiver)'
])
export const erc4626WithdrawAbi = parseAbi([
  'function erc4626Withdraw(address vault, uint256 assets, uint256 minSharePriceE27, address receiver, address owner)'
])
export const erc4626RedeemAbi = parseAbi([
  'function erc4626Redeem(address vault, uint256 shares, uint256 minSharePriceE27, address receiver, address owner)'
])
// EthereumGeneralAdapter1 functions (Ethereum only)
export const stakeEthAbi = parseAbi([
  'function stakeEth(uint256 amount, uint256 maxSharePriceE27, address referral, address receiver)'
])
export const wrapStEthAbi = parseAbi(['function wrapStEth(uint256 amount, address receiver)'])
export const unwrapStEthAbi = parseAbi(['function unwrapStEth(uint256 amount, address receiver)'])
export const morphoWrapperDepositForAbi = parseAbi([
  'function morphoWrapperDepositFor(address receiver, uint256 amount)'
])
export const morphoWrapperWithdrawToAbi = parseAbi([
  'function morphoWrapperWithdrawTo(address receiver, uint256 amount)'
])
export const publicAllocatorReallocateToAbi = parseAbi([
  'function reallocateTo(address vault, ((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams, uint128 amount)[] withdrawals, (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) supplyMarketParams) payable'
])

/**
 * Tokens that EthereumGeneralAdapter1 uses. The adapter is deployed only on Ethereum and reads
 * these addresses from its immutables (`ST_ETH`, `WST_ETH`, `MORPHO_TOKEN`, `MORPHO_TOKEN_LEGACY`).
 */
const ST_ETH = '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84'
const WST_ETH = '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0'
const MORPHO_TOKEN = '0x58D97B57BB95320F9a05dC918Aef65434969c2B2'
const MORPHO_TOKEN_LEGACY = '0x9994E35Db50125E0DF82e4c2dde62496CE330999'

export interface BundleCall {
  to: string
  data: string
  value: bigint
  skipRevert: boolean
  callbackHash: string
  fullVisualization?: HumanizerStructuredVisualization
  warnings?: HumanizerWarning[]
}

const isOtherAddress = (accAddr: string, address: string) =>
  address.toLowerCase() !== accAddr.toLowerCase()

export const getWarnings = (accAddr: string, onBehalf: string): HumanizerWarning[] => {
  return isOtherAddress(accAddr, onBehalf)
    ? [
        getWarning(
          'This step is done for another address, not for your account. Continue only if you trust this address.',
          'Morpho_diff_addr',
          false,
          onBehalf
        )
      ]
    : []
}

/**
 * Shows the receiver (or the `onBehalf` address) of a bundle step in its preview, but only when it
 * is not the account. A step for the account itself needs no extra text.
 */
export const getOtherAddressVisualization = (
  accAddr: string,
  address: string,
  label: 'To' | 'For'
): HumanizerVisualization[] =>
  isOtherAddress(accAddr, address) ? [getLabel(label), getAddressVisualization(address)] : []

/**
 * Whether the row of a bundle step shows the address as the one the step is done for ("For
 * <address>"). Then the loan or position belongs to that address, not to the account.
 */
export const isShownAsFor = (call: IrCall, address: string): boolean => {
  const intent = call.fullVisualization?.intent || []
  return intent.some((part, index) => {
    const previousPart = intent[index - 1]
    return (
      part.type === 'address' &&
      !!part.address &&
      part.address.toLowerCase() === address.toLowerCase() &&
      previousPart?.type === 'label' &&
      previousPart.content === 'For'
    )
  })
}

const toRepayAssets = (assets: bigint, shares: bigint, maxSharePriceE27: bigint): bigint => {
  if (assets > 0n) return assets
  if (shares <= 0n || maxSharePriceE27 <= 0n) return assets

  const precision = 10n ** 27n
  return (shares * maxSharePriceE27 + precision - 1n) / precision
}

const matcher: Record<string, (accAddr: string, call: HexIrCall) => IrCall | undefined> = {
  [toFunctionSelector(erc20TransferFromAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({
      abi: erc20TransferFromAbi,
      data: padCallData(call.data, 3)
    })
    const [token, receiver, amount] = args
    const fullVisualization = [
      getBreak(),
      getAction('Transfer'),
      getToken(token, amount),
      getLabel('To'),
      getAddressVisualization(receiver)
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(erc20TransferAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: erc20TransferAbi, data: padCallData(call.data, 3) })
    const [token, receiver, amount] = args
    const fullVisualization = [
      getBreak(),
      getAction('Transfer'),
      getToken(token, amount),
      getLabel('To'),
      getAddressVisualization(receiver)
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(nativeTransferAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: nativeTransferAbi, data: padCallData(call.data, 2) })
    const [receiver, amount] = args
    const fullVisualization = [
      getBreak(),
      getAction('Transfer'),
      getToken(zeroAddress, amount),
      getLabel('To'),
      getAddressVisualization(receiver)
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(wrapNativeAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: wrapNativeAbi, data: padCallData(call.data, 2) })
    const [amount, receiver] = args
    const fullVisualization = [
      getBreak(),
      ...getWrapping(zeroAddress, amount),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(unwrapNativeAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: unwrapNativeAbi, data: padCallData(call.data, 2) })
    const [amount, receiver] = args
    const fullVisualization = [
      getBreak(),
      ...getUnwrapping(zeroAddress, amount),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(permit2TransferFromAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({
      abi: permit2TransferFromAbi,
      data: padCallData(call.data, 3)
    })
    const [token, receiver, amount] = args
    const fullVisualization = [
      getBreak(),
      getAction('Transfer'),
      getToken(token, amount),
      getLabel('To'),
      getAddressVisualization(receiver)
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(morphoSupplyAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: morphoSupplyAbi, data: call.data })
    const [marketParams, assets, shares, maxSharePriceE27, onBehalf] = args
    const fullVisualization = [
      getBreak(),
      getAction('Supply'),
      getToken(marketParams.loanToken, toRepayAssets(assets, shares, maxSharePriceE27)),
      ...getOtherAddressVisualization(accAddr, onBehalf, 'For')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, onBehalf)
    }
  },
  [toFunctionSelector(morphoWithdrawAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: morphoWithdrawAbi, data: padCallData(call.data, 9) })
    const [marketParams, assets, shares, minSharePriceE27, receiver] = args
    const fullVisualization = [
      getBreak(),
      getAction('Withdraw'),
      getToken(marketParams.loanToken, toRepayAssets(assets, shares, minSharePriceE27)),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(morphoSupplyCollateralAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: morphoSupplyCollateralAbi, data: call.data })
    const [marketParams, assets, onBehalf] = args
    const fullVisualization = [
      getBreak(),
      getAction('Supply'),
      getToken(marketParams.collateralToken, assets),
      ...getOtherAddressVisualization(accAddr, onBehalf, 'For')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, onBehalf)
    }
  },
  [toFunctionSelector(morphoBorrowAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: morphoBorrowAbi, data: padCallData(call.data, 9) })
    const [marketParams, assets, , , receiver] = args
    const fullVisualization = [
      getBreak(),
      getAction('Borrow'),
      getToken(marketParams.loanToken, assets),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(morphoRepayAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: morphoRepayAbi, data: call.data })
    const [marketParams, assets, shares, maxSharePriceE27, onBehalf] = args
    const fullVisualization = [
      getBreak(),
      getAction('Repay'),
      getToken(marketParams.loanToken, toRepayAssets(assets, shares, maxSharePriceE27)),
      ...getOtherAddressVisualization(accAddr, onBehalf, 'For')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, onBehalf)
    }
  },
  [toFunctionSelector(morphoWithdrawCollateralAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({
      abi: morphoWithdrawCollateralAbi,
      data: padCallData(call.data, 7)
    })
    const [marketParams, assets, receiver] = args
    const fullVisualization = [
      getBreak(),
      getAction('Withdraw'),
      getToken(marketParams.collateralToken, assets),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(morphoFlashLoanAbi[0])]: (
    _accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: morphoFlashLoanAbi, data: call.data })
    const [token, assets] = args
    const fullVisualization = [
      getBreak(),
      getAction('Execute flash loan for'),
      getToken(token, assets)
    ]
    return { ...call, fullVisualization: getStructuredVisualization(fullVisualization) }
  },
  [toFunctionSelector(erc4626MintAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: erc4626MintAbi, data: padCallData(call.data, 4) })
    const [vault, , , receiver] = args
    const fullVisualization = [
      getBreak(),
      getAction('Supply to vault'),
      getAddressVisualization(vault),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(erc4626DepositAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: erc4626DepositAbi, data: padCallData(call.data, 4) })
    const [vault, , , receiver] = args
    const fullVisualization = [
      getBreak(),
      getAction('Mint from vault'),
      getAddressVisualization(vault),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(erc4626WithdrawAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({
      abi: erc4626WithdrawAbi,
      data: padCallData(call.data, 5)
    })
    const [vault, , , receiver] = args
    const fullVisualization = [
      getBreak(),
      getAction('Withdraw from vault'),
      getAddressVisualization(vault),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(erc4626RedeemAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: erc4626RedeemAbi, data: padCallData(call.data, 5) })
    const [vault, , , receiver] = args
    const fullVisualization = [
      getBreak(),
      getAction('Withdraw from vault'),
      getAddressVisualization(vault),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(stakeEthAbi[0])]: (accAddr: string, call: HexIrCall): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: stakeEthAbi, data: padCallData(call.data, 4) })
    const [amount, , , receiver] = args
    const fullVisualization = [
      getBreak(),
      getAction('Stake'),
      getToken(zeroAddress, amount),
      getLabel('with Lido'),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(wrapStEthAbi[0])]: (accAddr: string, call: HexIrCall): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: wrapStEthAbi, data: padCallData(call.data, 2) })
    const [amount, receiver] = args
    const fullVisualization = [
      getBreak(),
      ...getWrapping(ST_ETH, amount),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(unwrapStEthAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: unwrapStEthAbi, data: padCallData(call.data, 2) })
    const [amount, receiver] = args
    const fullVisualization = [
      getBreak(),
      ...getUnwrapping(WST_ETH, amount),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(morphoWrapperDepositForAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({
      abi: morphoWrapperDepositForAbi,
      data: padCallData(call.data, 2)
    })
    const [receiver, amount] = args
    const fullVisualization = [
      getBreak(),
      getAction('Convert'),
      getToken(MORPHO_TOKEN_LEGACY, amount),
      getLabel('to the new MORPHO token'),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(morphoWrapperWithdrawToAbi[0])]: (
    accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({
      abi: morphoWrapperWithdrawToAbi,
      data: padCallData(call.data, 2)
    })
    const [receiver, amount] = args
    const fullVisualization = [
      getBreak(),
      getAction('Convert'),
      getToken(MORPHO_TOKEN, amount),
      getLabel('to the legacy MORPHO token'),
      ...getOtherAddressVisualization(accAddr, receiver, 'To')
    ]
    return {
      ...call,
      fullVisualization: getStructuredVisualization(fullVisualization),
      warnings: getWarnings(accAddr, receiver)
    }
  },
  [toFunctionSelector(publicAllocatorReallocateToAbi[0])]: (
    _accAddr: string,
    call: HexIrCall
  ): IrCall | undefined => {
    const { args } = decodeFunctionData({ abi: publicAllocatorReallocateToAbi, data: call.data })
    const [vault] = args
    const fullVisualization = [
      getBreak(),
      getAction('Reallocate liquidity'),
      getLabel('To vault'),
      getAddressVisualization(vault)
    ]

    return { ...call, fullVisualization: getStructuredVisualization(fullVisualization) }
  }
}

const bundleParameters = parseAbiParameters(
  '(address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[]'
)

/** Reads the `data` argument of the GeneralAdapter1 functions that call back into Bundler3 */
const callbackDataReaders: Record<string, (data: Hex) => Hex> = {
  [toFunctionSelector(morphoSupplyAbi[0])]: (data) =>
    decodeFunctionData({ abi: morphoSupplyAbi, data }).args[5],
  [toFunctionSelector(morphoSupplyCollateralAbi[0])]: (data) =>
    decodeFunctionData({ abi: morphoSupplyCollateralAbi, data }).args[3],
  [toFunctionSelector(morphoRepayAbi[0])]: (data) =>
    decodeFunctionData({ abi: morphoRepayAbi, data }).args[5],
  [toFunctionSelector(morphoFlashLoanAbi[0])]: (data) =>
    decodeFunctionData({ abi: morphoFlashLoanAbi, data }).args[2]
}

/**
 * The steps that a bundle step runs from its Morpho callback. GeneralAdapter1 passes the `data`
 * argument of `morphoSupply`, `morphoSupplyCollateral`, `morphoRepay` and `morphoFlashLoan` to
 * Bundler3's `reenter`, which runs it only when it matches the step's `callbackHash`, so these are
 * the steps that run. Empty when the step has no callback. Throws when the data can't be decoded
 * (the step would then revert onchain).
 */
export const getCallbackBundle = (stepData: Hex) => {
  const readCallbackData = callbackDataReaders[stepData.slice(0, 10)]
  const callbackData = readCallbackData?.(stepData)
  if (!callbackData || callbackData === '0x') return []

  const [bundle] = decodeAbiParameters(bundleParameters, callbackData)
  return bundle
}

export const decodeGeneralAdapterCall = (accAddr: string, call: IrCall): IrCall => {
  if (!isHexCall(call)) return call

  // A step with no calldata only sends ETH to its target, e.g. to the adapter before `wrapNative`
  if (call.data === '0x' && call.to) {
    const fullVisualization = [
      getBreak(),
      getAction('Send'),
      getToken(zeroAddress, call.value),
      getLabel('to'),
      getAddressVisualization(call.to)
    ]
    return { ...call, fullVisualization: getStructuredVisualization(fullVisualization) }
  }

  const match = matcher[call.data.slice(0, 10)]
  if (!match) return call

  try {
    const decodedCall = match(accAddr, call)
    if (!decodedCall) return call

    // Tokens that a step sends to the adapter it calls stay there for the next steps of the
    // bundle, so they are not for another address. The step still shows "To <adapter>".
    // A step done "For <adapter>" keeps its warning: the account can't use a loan or a
    // position that belongs to an adapter.
    const warnings = decodedCall.warnings?.filter(
      (warning) =>
        !warning.address ||
        warning.address.toLowerCase() !== call.to?.toLowerCase() ||
        isShownAsFor(decodedCall, warning.address)
    )
    return { ...decodedCall, warnings }
  } catch (error) {
    console.error('Failed to decode GeneralAdapter calldata', error)
    return call
  }
}

export const decodeGeneralAdapter = (accAddr: string, bundle: BundleCall[]) =>
  bundle.map((call) => decodeGeneralAdapterCall(accAddr, call))
