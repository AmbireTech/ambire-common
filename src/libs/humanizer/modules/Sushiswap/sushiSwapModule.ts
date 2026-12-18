import { decodeFunctionData, parseAbi, toFunctionSelector } from 'viem'

import { AccountOp } from '../../../accountOp/accountOp'
import { HumanizerCallModule, IrCall } from '../../interfaces'
import {
  eToNative,
  getAction,
  getLabel,
  getRecipientText,
  getStructuredVisualization,
  getToken,
  HexIrCall,
  isHexCall
} from '../../utils'
import isSameAddr from '../../../../utils/isSameAddr'

const processRouteAbi = parseAbi([
  'function processRoute(address tokenIn, uint256 amountIn, address tokenOut, uint256 amountOutMin, address to, bytes route) payable returns (uint256 amountOut)'
])

const processRouteSelector = toFunctionSelector(processRouteAbi[0])

/**
 * The SushiSwap route processors of each network, current and older versions. Other contracts can
 * have functions with the same selectors, so the module describes only calls to these. From the
 * route processor config of the Sushi repository and its history.
 */
const SUSHISWAP_ROUTE_PROCESSORS = [
  // RouteProcessor 1
  '0x9c6522117e2ed1fE5bdb72bb0eD5E3f2bdE7DBe0',
  '0xaB235da7f52d35fb4551AfBa11BFB56e18774A65',
  '0x400d75dAb26bBc18D163AEA3e83D9Ea68F6c1804',
  '0x80C7DD17B01855a6D2347444a0FCC36136a314de',
  '0x7cf167390E2526Bc03F3CF6852A7AF1CEC3e243d',
  '0x2F255d3f3C0A3726c6c99E74566c4b18E36E3ce6',
  '0xf78031CBCA409F2FB6876BDFDBc1b2df24cF9bEf',
  '0x19dBa5df5383168f760617aaDD23322BC5F9Ff7b',
  '0x3D2f8ae0344d38525d2AE96Ab750B83480c0844F',
  '0x1be211D8DA40BC0ae8719c6663307Bfc987b1d6c',
  '0x1e9B24073183d5c6B7aE5FB4b8f0b1dd83FDC77a',
  '0xaa26771d497814E81D305c511Efbb3ceD90BF5bd',
  '0x6c5A9e667297b409B5dD9850b38889ab84110c2A',
  '0x9e4791ad13f14783C7B2A6A7bD8D6DDD1DC95847',
  '0x96E04591579f298681361C6122Dc4Ef405c19385',
  '0x0dc8E47a1196bcB590485eE8bF832c5c68A52f4B',
  // RouteProcessor 2
  '0xA7caC4207579A179c1069435d032ee0F9F150e5c',
  '0x1c5771e96C9d5524fb6e606f5B356d08C40Eb194',
  '0xbACEB8eC6b9355Dfc0269C18bac9d6E2Bdc29C4F',
  '0x2f686751b19a9d91cc3d57d90150Bc767f050066',
  '0xD75F5369724b513b497101fb15211160c1d96550',
  '0x044b75f554b886A065b9567891e45c79542d7357',
  '0x3e603C14aF37EBdaD31709C4f848Fc6aD5BEc715',
  '0x145d82bCa93cCa2AE057D1c6f26245d1b9522E6F',
  '0x1838b053E0223F05FB768fa79aA07Df3f0f27480',
  '0xF0cBce1942A68BEB3d1b73F0dd86C8DCc363eF49',
  '0x5097CBB61D3C75907656DC4e3bbA892Ff136649a',
  '0x93395129bd3fcf49d95730D3C2737c17990fF328',
  // RouteProcessor 3
  '0xfc506AaA1340b4dedFfd88bE278bEe058952D674',
  '0x05689fCfeE31FCe4a67FbC7Cab13E74F80A4E288',
  '0x717b7948AA264DeCf4D780aa6914482e5F46Da3e',
  '0x0BE808376Ecb75a5CF9bB6D237d16cd37893d904',
  '0xbE811A0D44E2553d25d11CB8DC0d3F0D0E6430E6',
  '0xF4d73326C13a4Fc5FD7A064217e12780e9Bd62c3',
  '0x7A4af156379f512DE147ed3b96393047226d923F',
  '0x827179dD56d07A7eeA32e3873493835da2866976',
  '0x2214A42d8e2A1d20635c2cb0664422c528B6A432',
  '0xBBDe1d67297329148Fe1ED5e6B00114842728e65',
  '0x0769fd68dFb93167989C6f7254cd0D766Fb2841F',
  '0x258f7E97149afd7D7F84fa63b10e4A3f0C38B788',
  '0x843D0AAD40295f2198ef528ad747CDF6AB9000e4',
  '0x7af71799C40F952237eAA4D81A77C1af49125113',
  '0x4C5D5234f232BD2D76B96aA33F5AE4FCF0E4BFAb',
  '0x0a6e511Fe663827b9cA7e2D2542b20B37fC217A6',
  '0x1b9d177CcdeA3c79B6c8F40761fc8Dc9d0500EAa',
  '0x0b17dF2CDEf8f0fCb7847e287726C6a8c1415A1f',
  // RouteProcessor 3.1
  '0x3c1fBA3bCEE7CE410B155a8C71F9fF1312852C82',
  '0x9B77032075806975B3bd3bcFc69E5DE36ee6D176',
  '0x8516944E89f296eb6473d79aED1Ba12088016c9e',
  '0x9cfEAdcC38377283aDB944205c5238d04d4dD8A1',
  // RouteProcessor 3.2
  '0x09bD2A33c47746fF03b86BCe4E885D03C74a8E8C',
  '0x3DB923FBaB372ab8c796Fef9bb8341CdB37cB9eC',
  '0x8f54301F315C56c112D492D9443047D4745dbe9e',
  '0x83eC81Ae54dD8dca17C3Dd4703141599090751D1',
  '0xd36990D74b947eC4Ad9f52Fe3D49d14AdDB51E44',
  '0x5550D13389bB70F45fCeF58f19f6b6e87F6e747d',
  '0xFB70AD5a200d784E7901230E6875d91d5Fa6B68c',
  '0xF70c086618dcf2b1A461311275e00D6B722ef914',
  '0xEb94EcA012eC0bbB254722FdDa2CE7475875A52B',
  '0xE7eb31f23A5BefEEFf76dbD2ED6AdC822568a5d2',
  '0xCA6Fe749878841b96F620Ec79638B13dAaD3D320',
  '0xCdBCd51a5E8728E0AF4895ce5771b7d17fF71959',
  '0xb46e319390De313B8cc95EA5aa30C7bBFD79Da94',
  // RouteProcessor 4
  '0xe43ca1Dee3F0fc1e2df73A0745674545F11A59F5',
  '0x544bA588efD839d2692Fc31EA991cD39993c135F',
  '0x1f2FCf1d036b375b384012e61D3AA33F8C256bbE',
  '0x0389879e0156033202C44BF784ac18fC02edeE4f',
  '0x46B3fDF7b5CDe91Ac049936bF0bDb12c5d22202e',
  '0x33d91116e0370970444B0281AB117e161fEbFcdD',
  '0x93c31c9C729A249b2877F7699e178F4720407733',
  '0xc3Ec4e1511c6935ed2F92b9A61881a1B95bB1566',
  '0xB45e53277a7e0F1D35f2a77160e91e25507f1763',
  '0x57bfFa72db682f7eb6C132DAE03FF36bBEB0c459',
  '0x734583f62Bb6ACe3c9bA9bd5A53143CA2Ce8C55A',
  '0x640129e6b5C31B3b12640A5b39FECdCa9F81C640',
  '0x9B3336186a38E1b6c21955d112dbb0343Ee061eE',
  '0x1400feFD6F9b897970f00Df6237Ff2B8b27Dc82C',
  '0xbA61F775730C0a3E3361717195ee86785ee33055',
  // RouteProcessor 5
  '0xf2614A233c7C3e7f08b1F887Ba133a13f1eb2c55',
  '0x9e55e562D40FD01f38cD4057e632352fE0758F16',
  // RouteProcessor 6
  '0x85CD07Ea01423b1E937929B44E4Ad8c40BbB5E71',
  '0xE6fD46600A97CE06703b58333B9C2399F4bF6FEc',
  '0xc55332b1d758e798a8dB1f255B029f045C4958b7',
  '0x70487a4CB3e097B90699e4B5AA35D75f2b7ad160',
  // RouteProcessor 7
  '0x3Ced11c610556e5292fBC2e75D68c3899098C14C',
  '0xd7C94C8C61628911C41141289af1D0dE17d7aC8d',
  // RouteProcessor 8
  '0x2905d7e4D048d29954F81b02171DD313F457a4a4',
  // RouteProcessor 9
  '0x3B0AA7d38Bf3C103bf02d1De2E37568cBED3D6e8',
  '0x861255aEf9aaD3E268Fb67a3c97aFD490BFf3d6B',
  '0xFb7EeDd827C4BeD92b9b6C5159bee11301F3Da8c',
  '0x81602EF321C46d73f5Ba7f476947AE1a862957dc',
  '0xE2eFedE921B3114fdde3F9529bc682dBAf742058'
]

export const sushiSwapModule: HumanizerCallModule = (accountOp: AccountOp, call: IrCall) => {
  const { to } = call
  if (!to || !SUSHISWAP_ROUTE_PROCESSORS.some((contract) => isSameAddr(contract, to))) return call
  const matcher = {
    [processRouteSelector]: (call: HexIrCall): IrCall => {
      const { args } = decodeFunctionData({ abi: processRouteAbi, data: call.data })
      const [tokenInRaw, amountIn, tokenOutRaw, amountOutMin, to] = args
      const tokenIn = eToNative(tokenInRaw)
      const tokenOut = eToNative(tokenOutRaw)

      return {
        ...call,
        fullVisualization: getStructuredVisualization([
          getAction('Swap'),
          getToken(tokenIn, amountIn),
          getLabel('for'),
          getToken(tokenOut, amountOutMin),
          ...getRecipientText(accountOp.accountAddr, to)
        ])
      }
    }
  }
  if (!isHexCall(call)) return call
  const match = matcher[call.data.slice(0, 10)]
  if (!match) return call
  return match(call)
}
