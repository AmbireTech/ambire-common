import { decodeFunctionData, parseAbi, toFunctionSelector } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, IrCall } from '../../interfaces'
import {
  getAction,
  getChain,
  getDeadline,
  getLabel,
  getRecipientText,
  getStructuredVisualization,
  getToken,
  getTokenWithChain,
  HexIrCall,
  isHexCall
} from '../../utils'
import isSameAddr from '../../../../utils/isSameAddr'

const depositV3Abi = parseAbi([
  'function depositV3(address depositor,address recipient,address inputToken,address outputToken,uint256 inputAmount,uint256 outputAmount,uint256 destinationChainId,address exclusiveRelayer,uint32 quoteTimestamp,uint32 fillDeadline,uint32 exclusivityDeadline,bytes calldata message) payable'
])
const depositAbi = parseAbi([
  'function deposit(address recipient,address originToken,uint256 amount,uint256 destinationChainId,int64 relayerFeePct,uint32 quoteTimestamp,bytes memory message,uint256 maxCount) payable'
])
const depositWithSpokePoolAbi = parseAbi([
  'function deposit(address spokePool,address recipient,address originToken,uint256 amount,uint256 destinationChainId,int64 relayerFeePct,uint32 quoteTimestamp,bytes message,uint256 maxCount) payable'
])

const depositV3Selector = toFunctionSelector(depositV3Abi[0])
const depositSelector = toFunctionSelector(depositAbi[0])
const depositWithSpokePoolSelector = toFunctionSelector(depositWithSpokePoolAbi[0])

/**
 * The Across bridge contracts of each network that take deposits. Other contracts can have
 * functions with the same selectors, so the module describes only calls to these.
 */
const ACROSS_CONTRACTS = [
  // SpokePool on each network
  '0x5c7BCd6E7De5423a257D81B442095A1a6ced35C5',
  '0x6f26Bf09B1C792e3228e5467807a900A503c0281',
  '0x4e8E101924eDE233C13e2D8622DC8aED2872d505',
  '0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64',
  '0x9295ee1d8C5b022Be115A2AD3c30C72E34e7F096',
  '0xd2ecb3afe598b746F8123CaE365a598DA831A449',
  '0xb234cA484866c811d0e6D3318866F583781ED045',
  '0xBbc6009fEfFc27ce705322832Cb2068F8C1e0A58',
  '0xE0B015E54d54fc84a6cB9B666099c46adE9335FF',
  '0x35E63eA3eb0fb7A3bc543C71FB66412e1F6B0E04',
  '0x9552a0a6624A23B848060AE5901659CDDa1f83f8',
  '0x3baD7AD0728f9917d1Bf08af5782dCbD516cDd96',
  '0x2d4710F04Da90184255782d3715224A6C776955D',
  '0x3Db06DA8F0a24A525f314eeC954fC5c6a973d40E',
  '0xD29C85F15DF544bA632C9E25829fd29d767d7978',
  '0x9b4A302A548c7e313c2b74C461db7b84d3074A84',
  '0x50039fAEfebef707cFD94D6d462fE6D10B39207a',
  '0xe35e9842fceaCA96570B734083f4a58e8F7C5f2A',
  '0xFE9D541c92E4e90437C7152A00244886dE37a658',
  '0xeF684C38F94F48775959ECf2012D7E864ffb9dd4',
  '0x7E63A5f1a8F0B4d0934B2f2327DAED3F6bb2ee75',
  '0x2D509190Ed0172ba588407D4c2df918F955Cc6E1',
  '0x13fDac9F9b4777705db45291bbFF3c972c6d1d97',
  // SpokePoolVerifier
  '0x3Fb9cED51E968594C87963a371Ed90c39519f65A',
  // Older contracts
  '0xB4A8d45647445EA9FC3E1058096142390683dBC2',
  '0x4D9079Bb4165aeb4084c526a32695dCfd2F77381'
]

const AcrossModule: HumanizerCallModule = (accOp: AccountOp, call: IrCall) => {
  const { to } = call
  if (!to || !ACROSS_CONTRACTS.some((contract) => isSameAddr(contract, to))) return call
  const matcher: Record<string, (call: HexIrCall) => any> = {
    [depositV3Selector]: (call) => {
      const { args } = decodeFunctionData({ abi: depositV3Abi, data: call.data })
      const [
        ,
        recipient,
        inputToken,
        outputToken,
        inputAmount,
        outputAmount,
        destinationChainId,
        ,
        ,
        fillDeadline
      ] = args
      return [
        getAction('Bridge'),
        getToken(inputToken, inputAmount),
        getLabel('for'),
        getTokenWithChain(outputToken, outputAmount, destinationChainId),
        getLabel('to'),
        getChain(destinationChainId),
        getDeadline(fillDeadline),
        ...getRecipientText(accOp.accountAddr, recipient)
      ]
    },
    [depositSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: depositAbi, data: call.data })
      const [recipient, originToken, amount, destinationChainId] = args
      return [
        getAction('Bridge'),
        getToken(originToken, amount),
        getLabel('to'),
        getChain(destinationChainId),
        ...getRecipientText(accOp.accountAddr, recipient)
      ]
    },
    [depositWithSpokePoolSelector]: (call) => {
      const { args } = decodeFunctionData({ abi: depositWithSpokePoolAbi, data: call.data })
      const [spokePool, recipient, originToken, amount, destinationChainId] = args
      // The SpokePoolVerifier sends the deposit to the spokePool argument, so the call is described
      // only when that argument is also a known Across contract
      if (!ACROSS_CONTRACTS.some((contract) => isSameAddr(contract, spokePool))) return null

      return [
        getAction('Bridge'),
        getToken(originToken, amount),
        getLabel('to'),
        getChain(destinationChainId),
        ...getRecipientText(accOp.accountAddr, recipient)
      ]
    }
  }
  const selector = call.data.slice(0, 10)
  if (call.fullVisualization || !isHexCall(call) || !matcher[selector]) return call
  const visualization = matcher[selector](call)
  if (!visualization) return call
  return { ...call, fullVisualization: getStructuredVisualization(visualization) }
}

export default AcrossModule
