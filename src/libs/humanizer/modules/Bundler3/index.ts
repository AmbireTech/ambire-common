import { decodeFunctionData, Hex, toFunctionSelector, zeroAddress } from 'viem'

import isSameAddr from '../../../../utils/isSameAddr'
import { AccountOp } from '../../../accountOp/accountOp'
import {
  HumanizerCallModule,
  HumanizerRow,
  HumanizerVisualization,
  HumanizerWarning,
  IrCall
} from '../../interfaces'
import {
  dedupeWarnings,
  getAction,
  getAddressVisualization,
  getLabel,
  getStructuredVisualization,
  getToken,
  getWarning,
  isHexCall
} from '../../utils'
import { BUNDLER3_DEPLOYMENTS } from './deployments'
import { decodeGeneralAdapterCall, getCallbackBundle, isShownAsFor } from './generalAdapter'
import { decodeOtherAdapterCall } from './otherAdapters'
import { decodeParaswapAdapterCall } from './paraswapAdapter'

const multicallAbi = [
  {
    type: 'function',
    name: 'multicall',
    inputs: [
      {
        name: 'bundle',
        type: 'tuple[]',
        internalType: 'tuple[]',
        components: [
          { name: 'to', type: 'address', internalType: 'address' },
          { name: 'data', type: 'bytes', internalType: 'bytes' },
          { name: 'value', type: 'uint256', internalType: 'uint256' },
          { name: 'skipRevert', type: 'bool', internalType: 'bool' },
          { name: 'callbackHash', type: 'bytes32', internalType: 'bytes32' }
        ]
      }
    ],
    outputs: [],
    stateMutability: 'payable'
  }
] as const
const multicallSelector = toFunctionSelector(multicallAbi[0])

type BundleStep = { to: string; data: Hex; value: bigint }

type DecodedStep = { row: HumanizerRow; warnings: HumanizerWarning[] }

const toCallRow = (
  intent: HumanizerVisualization[],
  fields: HumanizerRow[] = []
): HumanizerRow => ({
  content: { type: 'call', call: getStructuredVisualization(intent, fields) }
})

/** A step that this module can't read: shows its function selector and target */
const getUnknownStepIntent = (step: BundleStep): HumanizerVisualization[] => [
  getAction('Call'),
  getLabel(step.data === '0x' ? 'with no data' : step.data.slice(0, 10)),
  getLabel('on'),
  getAddressVisualization(step.to),
  ...(step.value ? [getLabel('and send'), getToken(zeroAddress, step.value)] : [])
]

const getUnknownStepWarning = () =>
  getWarning(
    'This transaction runs more actions that Ambire cannot fully show. Continue only if you trust the app that made it.',
    'Morpho_unknown_step'
  )

/**
 * Decodes the steps of a Bundler3 bundle with the GeneralAdapter1 decoder, and the steps of their
 * Morpho callbacks as rows under them, at any depth. A step that can't be decoded, at any depth, is
 * shown by its function selector and target, with a warning: a bundle preview that leaves out a step
 * would hide what that step does. A step whose callback data can't be decoded is shown the same way,
 * so it can't hide the other steps.
 */
const decodeSteps = (
  bundle: readonly BundleStep[],
  decodeStep: (step: BundleStep) => IrCall | undefined
): DecodedStep[] => {
  const decodedSteps: DecodedStep[] = []

  for (const step of bundle) {
    const decodedStep = decodeStep(step)
    const intent = (decodedStep?.fullVisualization?.intent || []).filter(
      (part) => part.type !== 'break'
    )

    if (!decodedStep || !intent.length) {
      decodedSteps.push({
        row: toCallRow(getUnknownStepIntent(step)),
        warnings: [getUnknownStepWarning()]
      })
      continue
    }

    let callbackBundle: readonly BundleStep[]
    try {
      callbackBundle = getCallbackBundle(step.data)
    } catch (error) {
      // the step fails onchain, but with skipRevert the bundle runs its other steps
      console.error('Failed to decode the callback of a Bundler3 step', error)
      decodedSteps.push({
        row: toCallRow(getUnknownStepIntent(step)),
        warnings: [getUnknownStepWarning()]
      })
      continue
    }
    const callbackSteps = decodeSteps(callbackBundle, decodeStep)

    decodedSteps.push({
      row: toCallRow(
        intent,
        callbackSteps.map((callbackStep) => callbackStep.row)
      ),
      warnings: [
        ...(decodedStep.warnings || []),
        ...callbackSteps.flatMap((callbackStep) => callbackStep.warnings)
      ]
    })
  }

  return decodedSteps
}

const Bundler3Module: HumanizerCallModule = (accOp: AccountOp, call: IrCall): IrCall => {
  const matcher: { [sighash: string]: (call: IrCall) => IrCall | undefined } = {
    [multicallSelector]: (call) => {
      if (!call.to) return
      // only the real Bundler3 of the network: another contract can have the same function and do
      // something else than the steps say
      const deployment = BUNDLER3_DEPLOYMENTS[accOp.chainId.toString()]
      if (!deployment || !isSameAddr(call.to, deployment.bundler3)) return
      if (!isHexCall(call)) return
      const { args } = decodeFunctionData({ abi: multicallAbi, data: call.data })
      const [bundle] = args
      if (!bundle.length) return
      const isParaswapAdapter = (address: string) =>
        !!deployment.paraswapAdapter && isSameAddr(address, deployment.paraswapAdapter)
      const getOtherAdapter = (address: string) =>
        deployment.otherAdapters?.find((adapter) => isSameAddr(address, adapter.address))
      const isMorphoAdapter = (address: string) =>
        isSameAddr(address, deployment.generalAdapter1) ||
        isParaswapAdapter(address) ||
        !!getOtherAdapter(address)
      const decodeStep = (step: BundleStep): IrCall | undefined => {
        const stepCall = { to: step.to, data: step.data, value: step.value }
        // the step rows are read from the calldata alone, so they are true only for the contracts
        // whose functions they describe
        let decodedCall: IrCall | undefined
        if (
          isSameAddr(step.to, deployment.generalAdapter1) ||
          (!!deployment.publicAllocator && isSameAddr(step.to, deployment.publicAllocator))
        )
          decodedCall = decodeGeneralAdapterCall(accOp.accountAddr, stepCall)
        if (isParaswapAdapter(step.to))
          decodedCall = decodeParaswapAdapterCall(accOp.accountAddr, stepCall)
        const otherAdapter = getOtherAdapter(step.to)
        if (otherAdapter)
          decodedCall = decodeOtherAdapterCall(otherAdapter.kind, accOp.accountAddr, stepCall)
        if (!decodedCall) return

        // Tokens that a step sends to a Morpho adapter stay there for the next steps of the
        // bundle, so they are not for another address. The step still shows "To <adapter>".
        // A step done "For <adapter>" keeps its warning: the account can't use a loan or a
        // position that belongs to an adapter.
        const warnings = decodedCall.warnings?.filter(
          (warning) =>
            !warning.address ||
            !isMorphoAdapter(warning.address) ||
            isShownAsFor(decodedCall, warning.address)
        )
        return { ...decodedCall, warnings }
      }
      const decodedSteps = decodeSteps(bundle, decodeStep)

      // one row per step, the same layout the ERC-7730 Bundler3 descriptor gives its steps
      const stepRows = decodedSteps.map((step) => step.row)
      const stepWarnings = decodedSteps.flatMap((step) => step.warnings)
      return {
        ...call,
        fullVisualization: getStructuredVisualization([getAction('Run Morpho actions')], stepRows),
        warnings: dedupeWarnings([...(call.warnings || []), ...stepWarnings])
      }
    }
  }

  const match = matcher[call.data.slice(0, 10)]
  if (call.fullVisualization || !match) return call
  const newCall = match(call)
  if (!newCall) return call
  return newCall
}

export default Bundler3Module
