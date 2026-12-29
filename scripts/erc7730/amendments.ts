import { ZeroAddress } from 'ethers'
import { isDeepStrictEqual } from 'util'

import { Erc7730DisplayFormat } from '../../src/libs/humanizer/erc7730/types'
import { getRegistryKey } from '../../src/libs/humanizer/erc7730/utils'
import { BUNDLER3_DEPLOYMENTS } from '../../src/libs/humanizer/modules/Bundler3/deployments'
import {
  ONE_INCH_CONTRACTS,
  OneInchContractName
} from '../../src/libs/humanizer/modules/1Inch/contracts'
import { Amendment, Amendments } from './amend'
import cowSwapEthFlowFormats from './amendments/cowSwapEthFlow.json'
import lifi from './amendments/lifi.json'

// Ambire's changes to the ERC-7730 registry, applied by `npm run humanizer:update:erc7730Registry`
// (see `./amend.ts` for what each kind of change checks). Ambire's own descriptors are the JSON
// files in `./descriptors`, laid out like the upstream registry (`registry/<project>/...`) so they
// can be proposed upstream as they are. They are bundled as `ambire-new/<path>` and indexed by
// their `deployments`.

// Formats read from the JSON files of `./amendments`. TypeScript reads their `visible` rules as
// any string; `applyAmendments` checks each descriptor once they are added to it
const LIFI_LEGACY_FORMATS = lifi.legacyFormats as Record<string, Erc7730DisplayFormat>
const COW_SWAP_ETH_FLOW_FORMATS = cowSwapEthFlowFormats as Record<string, Erc7730DisplayFormat>

const LIFI_DIAMOND_NAME = 'registry/lifi/calldata-LIFIDiamond.json'
/** The LiFi Diamond as the registry lists it, with the address of each network */
const LIFI_DIAMOND_KEYS = [
  'eip155:1:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:10:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:14:0x198fc70dfe05e755c81e54bd67bff3f729344b9b',
  'eip155:25:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:30:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:40:0xa7cd44521903c65915648385e3fe881e49171582',
  'eip155:50:0x055d4612ec74ad799c6cb4df72c0ab8dbdbcbafa',
  'eip155:56:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:88:0x198fc70dfe05e755c81e54bd67bff3f729344b9b',
  'eip155:100:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:122:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:130:0x864b314d4c5a0399368609581d3e8933a63b9232',
  'eip155:137:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:143:0x026f252016a7c47cdef1f05a3fc9e20c92a49c37',
  'eip155:146:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:196:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:252:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:480:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:747:0x026f252016a7c47cdef1f05a3fc9e20c92a49c37',
  'eip155:988:0x026f252016a7c47cdef1f05a3fc9e20c92a49c37',
  'eip155:999:0x0a0758d937d1059c356d4714e57f5df0239bce1a',
  'eip155:1088:0x24ca98fb6972f5ee05f0db00595c7f68d9fafd68',
  'eip155:1329:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:1480:0x198fc70dfe05e755c81e54bd67bff3f729344b9b',
  'eip155:1672:0xff70f4a1d11995621854f3692acf286d8acd04b2',
  'eip155:1776:0xecec3970ca674278da8d9b1c484acaf6b20181f5',
  'eip155:1868:0x864b314d4c5a0399368609581d3e8933a63b9232',
  'eip155:2020:0x452cf1b8597e6319cd21abd847312bf17e26d8d1',
  'eip155:2818:0xf7ab42d00d2399f8a4fba2f15466be40709fe307',
  'eip155:4326:0x026f252016a7c47cdef1f05a3fc9e20c92a49c37',
  'eip155:4663:0xb477751b76cf82d00a686a1232f5fcd772414af3',
  'eip155:5000:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:5042:0xa4072583658fae592a3506a42431cb6316a8d40b',
  'eip155:8217:0x1255d17c1bc2f764d087536410879f2d0d8772fd',
  'eip155:8453:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:9745:0x026f252016a7c47cdef1f05a3fc9e20c92a49c37',
  'eip155:13371:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:16661:0x213a83c67e1fc0334ef684571abcb820708a6536',
  'eip155:33139:0x2dea447e7dc6cd2f10b31bf10dcb30f87e838417',
  'eip155:34443:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:42161:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:42170:0xff70f4a1d11995621854f3692acf286d8acd04b2',
  'eip155:42220:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:42793:0x977474593c982cfa8b197cae302e6d01f789435b',
  'eip155:43111:0x026f252016a7c47cdef1f05a3fc9e20c92a49c37',
  'eip155:43114:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:57073:0x864b314d4c5a0399368609581d3e8933a63b9232',
  'eip155:59144:0xde1e598b81620773454588b85d6b5d4eec32573e',
  'eip155:80094:0xf909c4ae16622898b885b89d7f839e0244851c66',
  'eip155:98866:0x6f5c8bb0c5fe4eceac40ee1c238eab6bbb29761c',
  'eip155:534352:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae',
  'eip155:747474:0xc59fe32c9549e3e8b5dccdabc45bd287bd5ba2bc',
  'eip155:5734951:0x026f252016a7c47cdef1f05a3fc9e20c92a49c37'
]
const COW_SWAP_ETH_FLOW_NAME = 'registry/cow-protocol/calldata-CoWSwapEthFlow.json'

const SAFE_1_4_1_NAME = 'registry/safe/calldata-Safe-1.4.1.json'
const SAFE_PROXY_FACTORY_1_4_1_NAME = 'registry/safe/calldata-SafeProxyFactory-1.4.1.json'
const SAFE_TO_L2_SETUP_1_4_1_NAME = 'registry/safe/calldata-SafeToL2Setup-1.4.1.json'

const MORPHO_BUNDLER3_NAME = 'registry/morpho/calldata-MorphoBundlerV3.json'
// A Bundler3 step: the call Bundler3 makes, as the descriptor's formats take it
const MORPHO_BUNDLER3_BUNDLE =
  '(address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[] bundle'
const MORPHO_BUNDLER3_STEP_FIELD = {
  path: '#.bundle.[].data',
  label: 'Action',
  format: 'calldata',
  params: { calleePath: '#.bundle.[].to', amountPath: '#.bundle.[].value' },
  visible: 'always'
}

/** The registry keys of a 1inch contract that the 1inch humanizer modules know */
const getOneInchKeys = (name: OneInchContractName): string[] =>
  ONE_INCH_CONTRACTS.filter((contract) => contract.name === name).flatMap(({ address, chainIds }) =>
    chainIds.map((chainId) => getRegistryKey(chainId, address))
  )

/**
 * Leaves functions of a 1inch contract to the 1inch humanizer module, which shows only what the
 * contract enforces. The module knows the contract only at the addresses in its `contracts.ts`, so
 * the update fails when the registry adds another one
 */
const leaveToOneInchModule = (
  name: OneInchContractName,
  addresses: string[],
  functionNames: string[]
): Amendment => ({
  reason:
    'leave the functions that the 1inch humanizer module describes to it: the descriptor shows amounts that an order does not guarantee, or a minimum without its token (drop this if upstream fixes both)',
  addresses,
  allowedAddresses: getOneInchKeys(name),
  amend: ({ descriptor, expectMatches }) => {
    const formats = descriptor.display?.formats ?? {}
    functionNames.forEach((functionName) =>
      expectMatches(
        `${functionName} formats`,
        Object.keys(formats).filter((signature) => signature.startsWith(`${functionName}(`)),
        1
      ).forEach((signature) => {
        delete formats[signature]
      })
    )
  }
})

const ONE_INCH_ROUTER_V4 = '0x1111111254fb6c44bac0bed2854e76f90643097d'
const ONE_INCH_ROUTER_V4_FUNCTIONS = [
  'unoswap',
  'unoswapWithPermit',
  'uniswapV3Swap',
  'uniswapV3SwapTo',
  'uniswapV3SwapToWithPermit'
]

export const amendments: Amendments = {
  amendCalldataDescriptors: {
    'registry/1inch/calldata-AggregationRouterV3.json': leaveToOneInchModule(
      'routerV3',
      ['eip155:1:0x11111112542d85b3ef69ae05771c2dccff4faa26'],
      ['unoswap', 'unoswapWithPermit']
    ),
    // The registry has two descriptors of the Aggregation Router V4
    'registry/1inch/calldata-AggregationRouterV4-eth.json': leaveToOneInchModule(
      'routerV4',
      [`eip155:1:${ONE_INCH_ROUTER_V4}`],
      ONE_INCH_ROUTER_V4_FUNCTIONS
    ),
    'registry/1inch/calldata-AggregationRouterV4.json': leaveToOneInchModule(
      'routerV4',
      [`eip155:56:${ONE_INCH_ROUTER_V4}`],
      ONE_INCH_ROUTER_V4_FUNCTIONS
    ),
    'registry/1inch/calldata-AggregationRouterV5.json': leaveToOneInchModule(
      'routerV5',
      ['eip155:1:0x1111111254eeb25477b68fb85ed929f73a960582'],
      [
        'unoswap',
        'unoswapTo',
        'unoswapToWithPermit',
        'uniswapV3Swap',
        'uniswapV3SwapTo',
        'uniswapV3SwapToWithPermit'
      ]
    ),
    'registry/1inch/calldata-AggregationRouterV6.json': leaveToOneInchModule(
      'routerV6',
      ['eip155:1:0x111111125421ca6dc452d289314280a0f8842a65'],
      [
        'unoswap',
        'unoswap2',
        'unoswap3',
        'unoswapTo',
        'unoswapTo2',
        'unoswapTo3',
        'ethUnoswap',
        'ethUnoswap2',
        'ethUnoswap3',
        'ethUnoswapTo',
        'ethUnoswapTo2',
        'ethUnoswapTo3',
        'fillOrder',
        'fillOrderArgs',
        'fillContractOrder',
        'fillContractOrderArgs'
      ]
    ),
    'registry/1inch/calldata-NativeOrderFactory.json': leaveToOneInchModule(
      'nativeOrderFactory',
      ['eip155:1:0xe12e0f117d23a5ccc57f8935cd8c4e80cd91ff01'],
      ['create']
    ),
    'registry/uniswap/calldata-UniswapV3NonfungiblePositionManager.json': {
      reason:
        'show the ETH sent instead of refusing the call, as `multicall` passes its ETH on to each call it makes (upstream PR #3185; drop this once it is merged)',
      addresses: ['eip155:1:0xc36442b4a4522e871399cd717abdd847ab11fe88'],
      amend: ({ fields, expectMatches }) => {
        const valueFields = fields(
          (field) =>
            field.path === '@.value' &&
            typeof field.visible === 'object' &&
            isDeepStrictEqual(field.visible.mustMatch, [0])
        )
        expectMatches('`@.value` fields that must be 0', valueFields, 14).forEach(({ field }) => {
          field.visible = { ifNotIn: [0] }
          field.label = 'Transaction Value'
        })
        expectMatches(
          'other fields that must match a value',
          fields((field) => typeof field.visible === 'object' && !!field.visible.mustMatch),
          0
        )
      }
    },
    [MORPHO_BUNDLER3_NAME]: {
      reason:
        'leave Bundler3 bundles to the Bundler3 humanizer module, which shows every step and warns when a step acts for another address. The steps go to Morpho adapters, which have no descriptor, so the descriptor shows them only as contract calls (upstream audit issue #2838 suggests removing these formats; drop this if upstream describes the steps)',
      addresses: [
        'eip155:1:0x6566194141eefa99af43bb5aa71460ca2dc90245',
        'eip155:8453:0x6bfd8137e702540e7a42b74178a4a49ba43920c4'
      ],
      // The contracts that the module knows. On any other one, the steps would not be shown
      allowedAddresses: Object.entries(BUNDLER3_DEPLOYMENTS).map(([chainId, { bundler3 }]) =>
        getRegistryKey(chainId, bundler3)
      ),
      amend: ({ descriptor, expectEqual }) => {
        // `reenter` is listed only to be removed with `multicall`: Bundler3 accepts it only from
        // the adapter that a step of a running `multicall` calls, never in a signed transaction
        expectEqual('the Bundler3 formats', descriptor.display?.formats, {
          [`multicall(${MORPHO_BUNDLER3_BUNDLE})`]: {
            intent: 'Bundler3 Multicall',
            fields: [MORPHO_BUNDLER3_STEP_FIELD]
          },
          [`reenter(${MORPHO_BUNDLER3_BUNDLE})`]: {
            intent: 'Reenter Bundler3',
            fields: [MORPHO_BUNDLER3_STEP_FIELD]
          }
        })
        descriptor.display!.formats = {}
      }
    },
    [LIFI_DIAMOND_NAME]: {
      reason:
        'show the destination network by its name, and keep describing functions LiFi no longer uses, for older transactions',
      addresses: LIFI_DIAMOND_KEYS,
      amend: ({ descriptor, fields, expectMatches, expectEqual }) => {
        const metadata = descriptor.metadata ?? {}
        const enums = (metadata.enums ?? {}) as Record<string, unknown>
        expectEqual(
          'the destination network enum of the registry',
          enums.destinationChainId,
          undefined
        )

        const chainIdFields = fields((field) => !!field.path?.endsWith('destinationChainId'))
        expectMatches('destination network fields', chainIdFields, { min: 1 })
        expectEqual(
          'the format of every destination network field',
          [...new Set(chainIdFields.map(({ field }) => field.format))],
          ['raw']
        )
        descriptor.metadata = {
          ...metadata,
          enums: { ...enums, destinationChainId: lifi.chainNames }
        }
        chainIdFields.forEach(({ field }) => {
          field.format = 'enum'
          field.params = { $ref: '$.metadata.enums.destinationChainId' }
        })

        const formats = descriptor.display!.formats!
        Object.entries(LIFI_LEGACY_FORMATS).forEach(([signature, format]) => {
          expectEqual(`${signature} of the registry`, formats[signature], undefined)
          formats[signature] = format
        })
      }
    },
    [COW_SWAP_ETH_FLOW_NAME]: {
      reason:
        "name each network's native token instead of ETH (the descriptor is used on all CoW networks), and describe cancelling many orders",
      addresses: ['eip155:1:0xba3cb449bd2b4adddbc894d8697f5170800eadec'],
      amend: ({ descriptor, fields, expectMatches, expectEqual }) => {
        const formats = descriptor.display!.formats!
        const getFormat = (name: string) => {
          const [signature] = expectMatches(
            `${name} formats`,
            Object.keys(formats).filter((key) => key.startsWith(`${name}(`)),
            1
          )
          return formats[signature!]!
        }
        const setIntents = (
          name: string,
          [oldIntent, oldInterpolatedIntent]: [string, string | undefined],
          [intent, interpolatedIntent]: [string, string]
        ) => {
          const format = getFormat(name)
          expectEqual(`the ${name} intent`, format.intent, oldIntent)
          expectEqual(
            `the ${name} interpolated intent`,
            format.interpolatedIntent,
            oldInterpolatedIntent
          )
          format.intent = intent
          format.interpolatedIntent = interpolatedIntent
        }
        const getField = (name: string, path: string) => {
          const [match] = expectMatches(
            `${name} ${path} fields`,
            fields((field, format) => format.startsWith(`${name}(`) && field.path === path),
            1
          )
          return match!.field
        }

        // The native token of the network, for the intents that have no amount to show it with
        const metadata = descriptor.metadata ?? {}
        const constants = (metadata.constants ?? {}) as Record<string, unknown>
        expectEqual('the native token constant of the registry', constants.nativeToken, undefined)
        descriptor.metadata = { ...metadata, constants: { ...constants, nativeToken: ZeroAddress } }
        const nativeTokenField = {
          path: '$.metadata.constants.nativeToken',
          label: 'Token',
          format: 'tokenTicker'
        }

        setIntents(
          'createOrder',
          ['Create ETH sell order', undefined],
          ['Create sell order', 'Sell {order.sellAmount} for at least {order.buyAmount}']
        )
        const totalSent = getField('createOrder', '@.value')
        expectEqual('the createOrder total label', totalSent.label, 'Total ETH Sent')
        totalSent.label = 'Total Sent'

        setIntents(
          'invalidateOrder',
          ['Cancel ETH order, refund owner', undefined],
          ['Cancel order, refund owner', 'Cancel the order and refund {order.sellAmount}']
        )

        // Unwrapping gives the native token, so show the amount as that (the descriptor names
        // Ethereum WETH, which is wrong on every other network)
        setIntents(
          'unwrap',
          ["Unwrap EthFlow's WETH", 'Unwrap {amount} in EthFlow'],
          ["Unwrap EthFlow's wrapped native token", 'Unwrap {amount} in EthFlow']
        )
        const unwrapAmount = getField('unwrap', 'amount')
        expectEqual('the unwrap amount format', unwrapAmount.format, 'tokenAmount')
        unwrapAmount.label = 'Amount to Unwrap'
        unwrapAmount.format = 'amount'
        delete unwrapAmount.params

        setIntents(
          'wrap',
          ["Wrap EthFlow's ETH", 'Wrap {amount} in EthFlow'],
          ["Wrap EthFlow's native token", 'Wrap {amount} in EthFlow']
        )
        const wrapAmount = getField('wrap', 'amount')
        expectEqual('the wrap amount label', wrapAmount.label, 'ETH to Wrap')
        wrapAmount.label = 'Amount to Wrap'

        setIntents(
          'wrapAll',
          ["Wrap all EthFlow's ETH", 'Wrap all ETH held by EthFlow'],
          [
            "Wrap all EthFlow's native token",
            'Wrap all {$.metadata.constants.nativeToken} held by EthFlow'
          ]
        )
        const wrapAll = getFormat('wrapAll')
        expectEqual('the wrapAll fields', wrapAll.fields, [])
        wrapAll.fields = [nativeTokenField]

        Object.entries(COW_SWAP_ETH_FLOW_FORMATS).forEach(([signature, format]) => {
          expectEqual(`${signature} of the registry`, formats[signature], undefined)
          formats[signature] = {
            ...format,
            fields: [...(format.fields ?? []), nativeTokenField]
          }
        })
      }
    }
  },
  addCalldataDescriptors: {
    // LiFi Diamond on networks the registry doesn't list, so that LiFi bridges there are
    // clear-signed. Remove a key once the registry lists its network (the update fails then)
    'eip155:204:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae': LIFI_DIAMOND_NAME,
    'eip155:232:0xf3b20515d9b193531c48e47c18af16d1e5d28f9a': LIFI_DIAMOND_NAME,
    'eip155:288:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae': LIFI_DIAMOND_NAME,
    'eip155:324:0x341e94069f53234fe6dabef707ad424830525715': LIFI_DIAMOND_NAME,
    'eip155:1284:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae': LIFI_DIAMOND_NAME,
    'eip155:2741:0x4f8c9056bb8a3616693a76922fa35d53c056e5b3': LIFI_DIAMOND_NAME,
    'eip155:4217:0x2cacae8e22418e65dcf7651c67aebe6288eb8243': LIFI_DIAMOND_NAME,
    'eip155:5031:0x0bc413cae89c5b3ba3aa87fb98dca23425e1828f': LIFI_DIAMOND_NAME,
    'eip155:6900:0x926c22dc753e543cf9cab75ceeb46ecf865d006a': LIFI_DIAMOND_NAME,
    'eip155:60808:0x452cf1b8597e6319cd21abd847312bf17e26d8d1': LIFI_DIAMOND_NAME,
    'eip155:81457:0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae': LIFI_DIAMOND_NAME,
    // CoW Swap EthFlow on the CoW networks besides Ethereum (the only one the registry lists), so
    // that ETH orders there are clear-signed. Remove a key once the registry lists its network
    'eip155:56:0xba3cb449bd2b4adddbc894d8697f5170800eadec': COW_SWAP_ETH_FLOW_NAME,
    'eip155:100:0xba3cb449bd2b4adddbc894d8697f5170800eadec': COW_SWAP_ETH_FLOW_NAME,
    'eip155:137:0xba3cb449bd2b4adddbc894d8697f5170800eadec': COW_SWAP_ETH_FLOW_NAME,
    'eip155:8453:0xba3cb449bd2b4adddbc894d8697f5170800eadec': COW_SWAP_ETH_FLOW_NAME,
    'eip155:9745:0xba3cb449bd2b4adddbc894d8697f5170800eadec': COW_SWAP_ETH_FLOW_NAME,
    'eip155:42161:0xba3cb449bd2b4adddbc894d8697f5170800eadec': COW_SWAP_ETH_FLOW_NAME,
    'eip155:43114:0xba3cb449bd2b4adddbc894d8697f5170800eadec': COW_SWAP_ETH_FLOW_NAME,
    'eip155:57073:0xba3cb449bd2b4adddbc894d8697f5170800eadec': COW_SWAP_ETH_FLOW_NAME,
    'eip155:59144:0xba3cb449bd2b4adddbc894d8697f5170800eadec': COW_SWAP_ETH_FLOW_NAME,
    'eip155:11155111:0xba3cb449bd2b4adddbc894d8697f5170800eadec': COW_SWAP_ETH_FLOW_NAME,
    // Safe 1.4.1 on networks the registry doesn't list, so that Safe transactions there are
    // clear-signed. Remove a key once the registry lists its network (also for the two below)
    'eip155:130:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:143:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:480:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:999:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:4326:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:4663:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:5000:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:8217:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:42220:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:43114:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:57073:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:59144:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    'eip155:534352:0x41675c099f32341bf84bfc5382af534df5c7461a': SAFE_1_4_1_NAME,
    // SafeProxyFactory 1.4.1 on the same networks, for creating a Safe
    'eip155:130:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:143:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:480:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:999:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:4326:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:4663:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:5000:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:8217:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:42220:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:43114:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:57073:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:59144:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    'eip155:534352:0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67': SAFE_PROXY_FACTORY_1_4_1_NAME,
    // SafeToL2Setup 1.4.1 on the same networks, for setting up a new Safe
    'eip155:130:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:143:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:480:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:999:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:4326:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:4663:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:5000:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:8217:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:42220:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:43114:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:57073:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:59144:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME,
    'eip155:534352:0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54': SAFE_TO_L2_SETUP_1_4_1_NAME
  },
  amendEip712Descriptors: {
    'registry/1inch/eip712-AggregationRouterV6.json': {
      reason:
        'say that the amount an order asks for is not guaranteed, as an extension can change it when the order is filled. The 1inch humanizer module describes these orders better on the contracts it knows (drop this if upstream tells apart orders with an extension)',
      addresses: ['eip155:1:0x111111125421ca6dc452d289314280a0f8842a65'],
      allowedAddresses: getOneInchKeys('routerV6'),
      amend: ({ fields, expectMatches }) => {
        expectMatches(
          'rows with the amount the order asks for',
          fields((field) => field.path === 'takingAmount' && field.label === 'Receive minimum'),
          1
        ).forEach(({ field }) => {
          field.label = 'Asked amount (not guaranteed)'
        })
      }
    }
  },
  addEip712Descriptors: {}
}
