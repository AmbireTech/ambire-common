import { decodeFunctionData, toFunctionSelector } from 'viem'

import isSameAddr from '../../../../utils/isSameAddr'
import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, HumanizerRow, IrCall } from '../../interfaces'
import { dedupeWarnings, getAction, getStructuredVisualization, isHexCall } from '../../utils'
import { BUNDLER3_DEPLOYMENTS } from './deployments'
import { decodeGeneralAdapterCall } from './generalAdapter'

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

type BundleStep = { to: string; data: string; value: bigint }

/**
 * Decodes every step of a Bundler3 bundle with the GeneralAdapter1 decoder (the same one the
 * ERC-7730 Morpho descriptor uses). Returns null when any step can't be decoded: a bundle preview
 * that leaves out a step would hide what that step does, so the bundle is then left to the generic
 * humanization instead.
 */
const decodeBundle = (accAddr: string, bundle: readonly BundleStep[]): IrCall[] | null => {
  const decodedSteps: IrCall[] = []

  for (const step of bundle) {
    const decodedStep = decodeGeneralAdapterCall(accAddr, {
      to: step.to,
      data: step.data,
      value: step.value
    })
    if (!decodedStep.fullVisualization?.intent.length) return null

    decodedSteps.push(decodedStep)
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
      // the step rows are read from the calldata alone, so they are true only for the contracts
      // whose functions they describe
      const isKnownStepTarget = (to: string) =>
        isSameAddr(to, deployment.generalAdapter1) ||
        (!!deployment.publicAllocator && isSameAddr(to, deployment.publicAllocator))
      if (bundle.some((step) => !isKnownStepTarget(step.to))) return
      const decodedSteps = decodeBundle(accOp.accountAddr, bundle)
      if (!decodedSteps) return

      // one row per step, the same layout the ERC-7730 Bundler3 descriptor gives its steps
      const stepRows: HumanizerRow[] = decodedSteps.map((step) => ({
        content: {
          type: 'call',
          call: getStructuredVisualization(
            (step.fullVisualization?.intent || []).filter((part) => part.type !== 'break')
          )
        }
      }))
      const stepWarnings = decodedSteps.flatMap((step) => step.warnings || [])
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
