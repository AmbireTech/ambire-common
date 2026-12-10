import { decodeFunctionData, parseAbi, toFunctionSelector } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, IrCall } from '../../interfaces'
import { getAction, getLabel, getStructuredVisualization, HexIrCall, isHexCall } from '../../utils'
import isSameAddr from '../../../../utils/isSameAddr'

const claimAbi = parseAbi([
  'function claim((address receiver, uint8 guildAction, uint256 userId, uint256 guildId, string guildName, uint256 createdAt) pinData, address adminTreasury, uint256 adminFee, uint256 signedAt, string cid, bytes signature) payable'
])

const claimSelector = toFunctionSelector(claimAbi[0])

/**
 * The Guild Pin contracts of each network. Other contracts can have functions with the same
 * selectors, so the module describes only calls to these. From the deployment manifests of the
 * guild-pin-contract repository.
 */
const GUILD_PIN_CONTRACTS = [
  // Guild Pin on each network
  '0x0e6a14106497A7de36fba446628860c062E9E302',
  '0x807F16Eba4A2c51b86Cb8EC8be8eAb34305c2bFD',
  '0x6c2c223b84724c4b8fD41ae0142c2369DFa7E319',
  '0xFF04820c36759C9F5203021fe051239aD2dcca8a',
  '0x73d1a63bce3083be47597E2Ef0646BbFd1907f1C',
  '0x13ec6B98362E43Add08f7CC4f6befd02fa52eE01',
  '0x4205e56A69a0130a9e0828D45d0c84e45340a196',
  '0x326f14942f8899406e3224bd63E9f250D275a52e'
]

const GuildModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall) => {
  const { to } = call
  if (!to || !GUILD_PIN_CONTRACTS.some((contract) => isSameAddr(contract, to))) return call
  const matcher = {
    [claimSelector]: (call: HexIrCall) => {
      const { args } = decodeFunctionData({ abi: claimAbi, data: call.data })
      const [pinData] = args
      return [getAction('Claim Guild badge'), getLabel('for'), getLabel(pinData.guildName, true)]
    }
  }
  const match = matcher[call.data.slice(0, 10)]
  if (call.fullVisualization || !isHexCall(call) || !match) return call
  return { ...call, fullVisualization: getStructuredVisualization(match(call)) }
}

export default GuildModule
