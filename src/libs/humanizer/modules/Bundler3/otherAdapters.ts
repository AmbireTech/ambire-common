import { decodeFunctionData, parseAbi, toFunctionSelector, zeroAddress } from 'viem'

import { HumanizerVisualization, IrCall } from '../../interfaces'
import {
  getAction,
  getBreak,
  getLabel,
  getStructuredVisualization,
  getToken,
  HexIrCall,
  isHexCall
} from '../../utils'
import { OtherAdapterKind } from './deployments'
import {
  decodeGeneralAdapterCall,
  erc20TransferAbi,
  getOtherAddressVisualization,
  getWarnings,
  nativeTransferAbi
} from './generalAdapter'

export const erc20WrapperDepositForAbi = parseAbi([
  'function erc20WrapperDepositFor(address wrapper, uint256 amount)'
])
export const erc20WrapperWithdrawToAbi = parseAbi([
  'function erc20WrapperWithdrawTo(address wrapper, address receiver, uint256 amount)'
])
export const aaveV2RepayAbi = parseAbi([
  'function aaveV2Repay(address token, uint256 amount, uint256 interestRateMode, address onBehalf)'
])
export const aaveV2WithdrawAbi = parseAbi([
  'function aaveV2Withdraw(address token, uint256 amount, address receiver)'
])
export const aaveV3RepayAbi = parseAbi([
  'function aaveV3Repay(address token, uint256 amount, uint256 interestRateMode, address onBehalf)'
])
export const aaveV3WithdrawAbi = parseAbi([
  'function aaveV3Withdraw(address token, uint256 amount, address receiver)'
])
export const aaveV3OptimizerRepayAbi = parseAbi([
  'function aaveV3OptimizerRepay(address underlying, uint256 amount, address onBehalf)'
])
export const aaveV3OptimizerWithdrawAbi = parseAbi([
  'function aaveV3OptimizerWithdraw(address underlying, uint256 amount, uint256 maxIterations, address receiver)'
])
export const aaveV3OptimizerWithdrawCollateralAbi = parseAbi([
  'function aaveV3OptimizerWithdrawCollateral(address underlying, uint256 amount, address receiver)'
])
export const compoundV2RepayErc20Abi = parseAbi([
  'function compoundV2RepayErc20(address cToken, uint256 amount, address onBehalf)'
])
export const compoundV2RepayEthAbi = parseAbi([
  'function compoundV2RepayEth(uint256 amount, address onBehalf)'
])
export const compoundV2RedeemErc20Abi = parseAbi([
  'function compoundV2RedeemErc20(address cToken, uint256 amount, address receiver)'
])
export const compoundV2RedeemEthAbi = parseAbi([
  'function compoundV2RedeemEth(uint256 amount, address receiver)'
])
export const compoundV3RepayAbi = parseAbi([
  'function compoundV3Repay(address instance, uint256 amount, address onBehalf)'
])
export const compoundV3WithdrawFromAbi = parseAbi([
  'function compoundV3WithdrawFrom(address instance, address asset, uint256 amount, address receiver)'
])

/** Compound V2 cETH, from the `C_ETH` immutable of the Ethereum CompoundV2MigrationAdapter */
const C_ETH = '0x4Ddc2D193948926D02f9B1fE9e1daa0718270ED5'

type StepDecoder = (accAddr: string, call: HexIrCall) => IrCall

/**
 * Builds the row of a step. When the step is for an address that is not the account (its receiver
 * or the owner of the loan it repays), the row shows that address and the step gets a warning.
 */
const toStep = (
  accAddr: string,
  call: HexIrCall,
  parts: HumanizerVisualization[],
  otherAddress: { address: string; label: 'To' | 'For' }
): IrCall => ({
  ...call,
  fullVisualization: getStructuredVisualization([
    getBreak(),
    ...parts,
    ...getOtherAddressVisualization(accAddr, otherAddress.address, otherAddress.label)
  ]),
  warnings: getWarnings(accAddr, otherAddress.address)
})

/** The symbol of a token, for a step whose amount is in another token */
const getTicker = (token: string) => getToken(token, 0n, undefined, { isTickerOnly: true })

const aaveRepay =
  (abi: typeof aaveV2RepayAbi | typeof aaveV3RepayAbi): StepDecoder =>
  (accAddr, call) => {
    const [token, amount, , onBehalf] = decodeFunctionData({ abi, data: call.data }).args
    return toStep(
      accAddr,
      call,
      [getAction('Repay'), getToken(token, amount), getLabel('on Aave')],
      { address: onBehalf, label: 'For' }
    )
  }

const aaveWithdraw =
  (abi: typeof aaveV2WithdrawAbi | typeof aaveV3WithdrawAbi): StepDecoder =>
  (accAddr, call) => {
    const [token, amount, receiver] = decodeFunctionData({ abi, data: call.data }).args
    return toStep(
      accAddr,
      call,
      [getAction('Withdraw'), getToken(token, amount), getLabel('from Aave')],
      { address: receiver, label: 'To' }
    )
  }

const decodersByKind: Record<OtherAdapterKind, Record<string, StepDecoder>> = {
  erc20Wrapper: {
    // the wrapped tokens always go to the account that runs the bundle
    [toFunctionSelector(erc20WrapperDepositForAbi[0])]: (accAddr, call) => {
      const { args } = decodeFunctionData({ abi: erc20WrapperDepositForAbi, data: call.data })
      const [wrapper, amount] = args
      return toStep(accAddr, call, [getAction('Wrap'), getToken(wrapper, amount)], {
        address: accAddr,
        label: 'To'
      })
    },
    [toFunctionSelector(erc20WrapperWithdrawToAbi[0])]: (accAddr, call) => {
      const { args } = decodeFunctionData({ abi: erc20WrapperWithdrawToAbi, data: call.data })
      const [wrapper, receiver, amount] = args
      return toStep(accAddr, call, [getAction('Unwrap'), getToken(wrapper, amount)], {
        address: receiver,
        label: 'To'
      })
    }
  },
  aaveV2Migration: {
    [toFunctionSelector(aaveV2RepayAbi[0])]: aaveRepay(aaveV2RepayAbi),
    [toFunctionSelector(aaveV2WithdrawAbi[0])]: aaveWithdraw(aaveV2WithdrawAbi)
  },
  aaveV3Migration: {
    [toFunctionSelector(aaveV3RepayAbi[0])]: aaveRepay(aaveV3RepayAbi),
    [toFunctionSelector(aaveV3WithdrawAbi[0])]: aaveWithdraw(aaveV3WithdrawAbi)
  },
  aaveV3OptimizerMigration: {
    [toFunctionSelector(aaveV3OptimizerRepayAbi[0])]: (accAddr, call) => {
      const { args } = decodeFunctionData({ abi: aaveV3OptimizerRepayAbi, data: call.data })
      const [underlying, amount, onBehalf] = args
      return toStep(
        accAddr,
        call,
        [getAction('Repay'), getToken(underlying, amount), getLabel('on Morpho Optimizer')],
        { address: onBehalf, label: 'For' }
      )
    },
    [toFunctionSelector(aaveV3OptimizerWithdrawAbi[0])]: (accAddr, call) => {
      const { args } = decodeFunctionData({ abi: aaveV3OptimizerWithdrawAbi, data: call.data })
      const [underlying, amount, , receiver] = args
      return toStep(
        accAddr,
        call,
        [getAction('Withdraw'), getToken(underlying, amount), getLabel('from Morpho Optimizer')],
        { address: receiver, label: 'To' }
      )
    },
    [toFunctionSelector(aaveV3OptimizerWithdrawCollateralAbi[0])]: (accAddr, call) => {
      const { args } = decodeFunctionData({
        abi: aaveV3OptimizerWithdrawCollateralAbi,
        data: call.data
      })
      const [underlying, amount, receiver] = args
      return toStep(
        accAddr,
        call,
        [
          getAction('Withdraw'),
          getToken(underlying, amount),
          getLabel('collateral from Morpho Optimizer')
        ],
        { address: receiver, label: 'To' }
      )
    }
  },
  compoundV2Migration: {
    // the amount is in the borrowed token, which only the cToken knows
    [toFunctionSelector(compoundV2RepayErc20Abi[0])]: (accAddr, call) => {
      const { args } = decodeFunctionData({ abi: compoundV2RepayErc20Abi, data: call.data })
      const [cToken, , onBehalf] = args
      return toStep(
        accAddr,
        call,
        [getAction('Repay'), getLabel('a'), getTicker(cToken), getLabel('loan on Compound')],
        { address: onBehalf, label: 'For' }
      )
    },
    [toFunctionSelector(compoundV2RepayEthAbi[0])]: (accAddr, call) => {
      const { args } = decodeFunctionData({ abi: compoundV2RepayEthAbi, data: call.data })
      const [amount, onBehalf] = args
      return toStep(
        accAddr,
        call,
        [getAction('Repay'), getToken(zeroAddress, amount), getLabel('on Compound')],
        { address: onBehalf, label: 'For' }
      )
    },
    [toFunctionSelector(compoundV2RedeemErc20Abi[0])]: (accAddr, call) => {
      const { args } = decodeFunctionData({ abi: compoundV2RedeemErc20Abi, data: call.data })
      const [cToken, amount, receiver] = args
      return toStep(
        accAddr,
        call,
        [getAction('Withdraw'), getToken(cToken, amount), getLabel('from Compound')],
        { address: receiver, label: 'To' }
      )
    },
    [toFunctionSelector(compoundV2RedeemEthAbi[0])]: (accAddr, call) => {
      const { args } = decodeFunctionData({ abi: compoundV2RedeemEthAbi, data: call.data })
      const [amount, receiver] = args
      return toStep(
        accAddr,
        call,
        [getAction('Withdraw'), getToken(C_ETH, amount), getLabel('from Compound')],
        { address: receiver, label: 'To' }
      )
    }
  },
  compoundV3Migration: {
    // the amount is in the borrowed token of the Compound market
    [toFunctionSelector(compoundV3RepayAbi[0])]: (accAddr, call) => {
      const { args } = decodeFunctionData({ abi: compoundV3RepayAbi, data: call.data })
      const [instance, , onBehalf] = args
      return toStep(
        accAddr,
        call,
        [getAction('Repay'), getLabel('a'), getTicker(instance), getLabel('loan on Compound')],
        { address: onBehalf, label: 'For' }
      )
    },
    [toFunctionSelector(compoundV3WithdrawFromAbi[0])]: (accAddr, call) => {
      const { args } = decodeFunctionData({ abi: compoundV3WithdrawFromAbi, data: call.data })
      const [, asset, amount, receiver] = args
      return toStep(
        accAddr,
        call,
        [getAction('Withdraw'), getToken(asset, amount), getLabel('from Compound')],
        { address: receiver, label: 'To' }
      )
    }
  }
}

/** The functions that every adapter has from Morpho's CoreAdapter, the same as GeneralAdapter1's */
const coreAdapterSelectors: string[] = [
  toFunctionSelector(erc20TransferAbi[0]),
  toFunctionSelector(nativeTransferAbi[0])
]

/**
 * Decodes a Bundler3 step that calls one of Morpho's other adapters (ERC20WrapperAdapter or a
 * migration adapter), by the adapter's kind. Returns the call unchanged for a function that this
 * kind of adapter does not have, so that the step shows as one that can't be decoded.
 */
export const decodeOtherAdapterCall = (
  kind: OtherAdapterKind,
  accAddr: string,
  call: IrCall
): IrCall => {
  if (!isHexCall(call)) return call
  const selector = call.data.slice(0, 10)
  if (coreAdapterSelectors.includes(selector)) return decodeGeneralAdapterCall(accAddr, call)
  const decode = decodersByKind[kind][selector]
  if (!decode) return call

  try {
    return decode(accAddr, call)
  } catch (error) {
    console.error('Failed to decode the calldata of a Morpho adapter', error)
    return call
  }
}
