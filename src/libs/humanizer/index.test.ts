import { ethers, getAddress, ZeroAddress } from 'ethers'
import { encodeFunctionData } from 'viem'

import { beforeEach, describe, jest, test } from '@jest/globals'

import { suppressConsole } from '../../../test/helpers/console'
import { EMPTY_ERC7730_REGISTRY } from '../../../test/mocks/erc7730Registry'
import { DEFAULT_ACCOUNT_LABEL } from '../../consts/account'
import { BUNDLED_ERC7730_REGISTRY } from '../../consts/erc7730'
import { execTransactionAbi, multiSendAddr } from '../../consts/safe'
import {
  getTestErc7730Descriptors,
  getTestErc7730Errors,
  getTestErc7730MessageDescriptor,
  SAFE_PROXY_V1_4_1_RUNTIME_CODE
} from '../../controllers/erc7730/testDescriptors'
import { Account } from '../../interfaces/account'
import { Key } from '../../interfaces/keystore'
import { CowSwapOrderStruct } from '../../interfaces/swapAndBridge'
import { getCowSwapOrderUid } from '../../services/cowswap/helper'
import { AccountOp } from '../accountOp/accountOp'
import {
  EMPTY_ERC7730_KNOWN,
  Erc7730CallDescriptors,
  Erc7730Registry,
  resolveErc7730Descriptors
} from './erc7730'
import { getSafeTxCallsFromMessage } from './erc7730/utils'
import { humanizeAccountOp, humanizeMessage } from './index'
import {
  HumanizerRow,
  HumanizerStructuredVisualization,
  HumanizerVisualization,
  HumanizerWarning
} from './interfaces'
import {
  erc20TransferAbi,
  erc20TransferFromAbi,
  morphoBorrowAbi,
  morphoRepayAbi,
  morphoWithdrawCollateralAbi,
  publicAllocatorReallocateToAbi
} from './modules/Bundler3/generalAdapter'
import { getSafeTxNotBrokenDownWarning } from './modules/Safe'
import {
  compareHumanizerVisualizations,
  compareStructuredVisualization,
  compareStructuredVisualizations,
  stripVisualizationIds
} from './testHelpers'
import {
  getAction,
  getAddressVisualization,
  getBreak,
  getDeadline,
  getRowLabel,
  getRowCall,
  getRowValues,
  getStructuredVisualization,
  getErc7730Visualization,
  getLabel,
  getText,
  getToken,
  getUnlimitedApprovalWarning,
  getWarning
} from './utils'

// const address1 = '0x6942069420694206942069420694206942069420'
const address2 = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const WETH_ADDRESS = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'

const accountOp: AccountOp = {
  accountAddr: '0xB674F3fd5F43464dB0448a57529eAF37F04cceA5',
  chainId: 1n,
  // this may not be defined, in case the user has not picked a key yet
  signingKeyAddr: null,
  signingKeyType: null,
  // signingKeyType: 'internal',
  // this may not be set in case we haven't set it yet
  nonce: null,
  calls: [],
  gasLimit: null,
  signature: null,
  gasFeePayment: null
  // This is fed into the humanizer to help visualize the accountOp
  // This can contain info like the value of specific share tokens at the time of signing,
  // or any other data that needs to otherwise be retrieved in an async manner and/or needs to be
  // "remembered" at the time of signing in order to visualize history properly
  // humanizerMeta: {}
} as any

const accounts: Account[] = [
  {
    addr: '0xAAbBbC841F29Dc6b09EF9f6c8fd59DA807bc6248',
    associatedKeys: ['string[]'],
    initialPrivileges: [],
    creation: null,
    preferences: {
      label: DEFAULT_ACCOUNT_LABEL,
      pfp: '0xAAbBbC841F29Dc6b09EF9f6c8fd59DA807bc6248'
    }
  }
]
const keys: Key[] = [
  {
    addr: '0xABcdeF398CBb1285Eeb2DC42be2c429eB1d55f02',
    type: 'internal',
    label: 'Key 1',
    dedicatedToOneSA: true,
    isExternallyStored: true,
    meta: {
      createdAt: new Date().getTime()
    }
  }
]

const transactions = {
  generic: [
    // simple transafer
    { to: '0xc4ce03b36f057591b2a360d773edb9896255051e', value: BigInt(10 ** 18), data: '0x' },
    // simple contract call (WETH approve)
    {
      to: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      value: BigInt(0),
      data: '0x095ea7b3000000000000000000000000e5c783ee536cf5e63e792988335c4255169be4e1ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
      id: 'generic-one'
    }
  ],
  // currently with USDT
  erc20: [
    // approve erc-20 token USDT with hidden eth send
    {
      to: '0xdac17f958d2ee523a2206206994597c13d831ec7',
      value: 10n ** 18n,
      data: '0x095ea7b300000000000000000000000046705dfff24256421a05d056c29e81bdc09723b8000000000000000000000000000000000000000000000000000000003b9aca00',
      id: 'erc20-0'
    },
    // approve erc-20 token USDT
    {
      to: '0xdac17f958d2ee523a2206206994597c13d831ec7',
      value: BigInt(0),
      data: '0x095ea7b300000000000000000000000046705dfff24256421a05d056c29e81bdc09723b8000000000000000000000000000000000000000000000000000000003b9aca00',
      id: 'erc20-1'
    },
    // revoke approval  erc-20 token USDT
    {
      to: '0xdac17f958d2ee523a2206206994597c13d831ec7',
      value: BigInt(0),
      data: '0x095ea7b300000000000000000000000046705dfff24256421a05d056c29e81bdc09723b8000000000000000000000000000000000000000000000000000000003b9aca00',
      id: 'erc20-2'
    },
    // transferFrom A to me  erc-20 token USDT
    {
      to: '0xdac17f958d2ee523a2206206994597c13d831ec7',
      value: BigInt(0),
      data: `0x23b872dd00000000000000000000000046705dfff24256421a05d056c29e81bdc09723b8000000000000000000000000${accountOp.accountAddr.substring(
        2
      )}000000000000000000000000000000000000000000000000000000003b9aca00`,
      id: 'erc20-3'
    },
    // transferFrom A to B (bad example - B is USDT) erc-20 token USDT
    {
      to: '0xdac17f958d2ee523a2206206994597c13d831ec7',
      value: BigInt(0),
      data: '0x23b872dd00000000000000000000000046705dfff24256421a05d056c29e81bdc09723b8000000000000000000000000dac17f958d2ee523a2206206994597c13d831ec7000000000000000000000000000000000000000000000000000000003b9aca00'
    },
    // transferFrom me to A  erc-20 token USDT (bad example, in such case transfer will be used)
    {
      to: '0xdac17f958d2ee523a2206206994597c13d831ec7',
      value: BigInt(0),
      data: `0x23b872dd000000000000000000000000${accountOp.accountAddr.substring(
        2
      )}00000000000000000000000046705dfff24256421a05d056c29e81bdc09723b8000000000000000000000000000000000000000000000000000000003b9aca00`
    },
    // transfer erc-20 tokens USDT
    {
      to: '0xdac17f958d2ee523a2206206994597c13d831ec7',
      value: BigInt(0),
      data: '0xa9059cbb00000000000000000000000046705dfff24256421a05d056c29e81bdc09723b8000000000000000000000000000000000000000000000000000000003b9aca00'
    }
  ],
  erc721: [
    // grant approval nft 1
    {
      to: '0x59468516a8259058bad1ca5f8f4bff190d30e066',
      value: BigInt(0),
      data: '0x095ea7b300000000000000000000000046705dfff24256421a05d056c29e81bdc09723b80000000000000000000000000000000000000000000000000000000000000001'
    },
    // revoke approval nft 1
    {
      to: '0x59468516a8259058bad1ca5f8f4bff190d30e066',
      value: BigInt(0),
      data: `0x095ea7b3000000000000000000000000${ethers.ZeroAddress.substring(
        2
      )}0000000000000000000000000000000000000000000000000000000000000001`
    },
    // approve all
    {
      to: '0x59468516a8259058bad1ca5f8f4bff190d30e066',
      value: BigInt(0),
      data: '0xa22cb46500000000000000000000000046705dfff24256421a05d056c29e81bdc09723b80000000000000000000000000000000000000000000000000000000000000001'
    },
    // revoke all approvals
    {
      to: '0x59468516a8259058bad1ca5f8f4bff190d30e066',
      value: BigInt(0),
      data: '0xa22cb46500000000000000000000000046705dfff24256421a05d056c29e81bdc09723b80000000000000000000000000000000000000000000000000000000000000000'
    },
    // transfer from me to A
    {
      to: '0x59468516a8259058bad1ca5f8f4bff190d30e066',
      value: BigInt(0),
      data: '0x23b872dd000000000000000000000000B674F3fd5F43464dB0448a57529eAF37F04cceA500000000000000000000000046705dfff24256421a05d056c29e81bdc09723b80000000000000000000000000000000000000000000000000000000000000000'
    },
    // transfer from B to A
    {
      to: '0x59468516a8259058bad1ca5f8f4bff190d30e066',
      value: BigInt(0),
      data: '0x23b872dd000000000000000000000000C89B38119C58536d818f3Bf19a9E3870828C199400000000000000000000000046705dfff24256421a05d056c29e81bdc09723b80000000000000000000000000000000000000000000000000000000000000000'
    },
    // safe transfer from A to B
    {
      to: '0x59468516a8259058bad1ca5f8f4bff190d30e066',
      value: BigInt(0),
      data: '0x42842e0e000000000000000000000000C89B38119C58536d818f3Bf19a9E3870828C199400000000000000000000000046705dfff24256421a05d056c29e81bdc09723b80000000000000000000000000000000000000000000000000000000000000000'
    }
  ],
  toKnownAddresses: [
    // ETH to uniswap (bad example, sending eth to contract)
    {
      to: '0x7a250d5630b4cf539739df2c5dacb4c659f2488d',
      value: BigInt(10 * 18),
      data: '0x'
    },
    // USDT to uniswap (bad example, sending erc-20 to contract)
    {
      to: '0xdac17f958d2ee523a2206206994597c13d831ec7',
      value: BigInt(0),
      data: '0xa9059cbb000000000000000000000000B674F3fd5F43464dB0448a57529eAF37F04cceA5000000000000000000000000000000000000000000000000000000003b9aca00'
    }
  ],
  uniV3: [
    // Swap exact WALLET for at least x  USDC
    {
      to: '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45',
      value: BigInt(0),
      data: '0x5ae401dc0000000000000000000000000000000000000000000000000000000064c236530000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000124b858183f00000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000080000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea500000000000000000000000000000000000000000000003635c9adc5dea000000000000000000000000000000000000000000000000000000000000000835074000000000000000000000000000000000000000000000000000000000000004288800092ff476844f74dc2fc427974bbee2794ae002710c02aaa39b223fe8d0a0e5c4f27ead9083c756cc20001f4a0b86991c6218b36c1d19d4a2e9eb0ce3606eb4800000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000'
    },
    // Swap up to x Adex to exact DAI
    {
      to: '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45',
      value: BigInt(0),
      data: '0x5ae401dc0000000000000000000000000000000000000000000000000000000064c233bf000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000012409b8134600000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000080000000000000000000000000b674f3fd5f43464db0448a57529eaf37f04ccea50000000000000000000000000000000000000000000000056bc75e2d63100000000000000000000000000000000000000000000000000025faff1f58be30f6ec00000000000000000000000000000000000000000000000000000000000000426b175474e89094c44da98b954eedeac495271d0f000064dac17f958d2ee523a2206206994597c13d831ec7000bb8ade00c28244d5ce17d72e40330b1c318cd12b7c300000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000'
    }
  ],
  unknownFuncSelector: [
    {
      to: '0x519856887af544de7e67f51a4f2271521b01432b',
      value: BigInt(0),
      data: '0xd96a094a0000000000000000000000000000000000000000000000000000000064c233bf'
    }
  ],
  aave: [
    {
      to: '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2',
      value: 0n,
      data: '0xac9650d800000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000a0000000000000000000000000000000000000000000000000000000000000002428530a47000000000000000000000000000000000000000000000000000000000000002b000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000084617ba03700000000000000000000000068749665ff8d2d112fa859aa293f07a622782f3800000000000000000000000000000000000000000000000000000000000003e8000000000000000000000000084bb31443b6da9c6007e4b11a5a5c4a019ea5df000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000'
    }
  ],
  accountOrKeyArg: [
    // approve erc-20 token USDT
    {
      to: '0xdac17f958d2ee523a2206206994597c13d831ec7',
      value: BigInt(0),
      data: '0x095ea7b3000000000000000000000000aabbbC841f29Dc6B09eF9F6c8fD59da807Bc6248000000000000000000000000000000000000000000000000000000003b9aca00',
      id: 'key-0'
    },
    {
      to: '0xdac17f958d2ee523a2206206994597c13d831ec7',
      value: BigInt(0),
      data: '0x095ea7b3000000000000000000000000ABcdeF398CBb1285Eeb2DC42be2c429eB1d55f02000000000000000000000000000000000000000000000000000000003b9aca00',
      id: 'key-1'
    }
  ]
}

describe('Humanizer main function', () => {
  beforeEach(async () => {
    accountOp.calls = []
  })

  test('generic humanize', async () => {
    // const ir: Ir = []
    const expectedVisualizations = [
      [
        getAction('Send'),
        getToken('0x0000000000000000000000000000000000000000', 1000000000000000000n),
        getLabel('to'),
        getAddressVisualization('0xc4ce03b36f057591b2a360d773edb9896255051e')
      ],
      [
        getAction('Grant approval'),
        getLabel('for'),
        getToken(
          '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
          115792089237316195423570985008687907853269984665640564039457584007913129639935n
        ),
        getLabel('to'),
        getAddressVisualization('0xe5c783ee536cf5e63e792988335c4255169be4e1')
      ]
    ]

    accountOp.calls = [...transactions.generic]
    const irCalls = humanizeAccountOp(accountOp).calls
    compareHumanizerVisualizations(irCalls, expectedVisualizations)
  })

  test('humanizes Safe allowance with no reset instead of every 0 minutes', async () => {
    const allowanceInterface = new ethers.Interface([
      'function setAllowance(address delegate, address token, uint96 allowanceAmount, uint16 resetTimeMin, uint32 resetBaseMin)'
    ])
    const delegate = '0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01'

    accountOp.calls = [
      {
        // the Safe allowance module 0.1.1
        to: '0xAA46724893dedD72658219405185Fb0Fc91e091C',
        value: 0n,
        data: allowanceInterface.encodeFunctionData('setAllowance', [
          delegate,
          ZeroAddress,
          1000000000000000000n,
          0n,
          0n
        ])
      }
    ]

    const irCalls = humanizeAccountOp(accountOp).calls

    compareHumanizerVisualizations(irCalls, [
      [
        getAction('Allow'),
        getAddressVisualization(delegate),
        getLabel('to spend'),
        getToken(ZeroAddress, 1000000000000000000n),
        getLabel('No reset')
      ]
    ])
  })

  test('erc20 humanize end to end', async () => {
    // const ir: Ir = []
    const expectedVisualizations = [
      [
        getAction('Send'),
        getToken(ZeroAddress, 10n ** 18n),
        getLabel('and'),
        getAction('Grant approval'),
        getLabel('for'),
        getToken('0xdac17f958d2ee523a2206206994597c13d831ec7', 10n ** 9n),
        getLabel('to'),
        getAddressVisualization('0x46705dfff24256421a05d056c29e81bdc09723b8')
      ],
      [
        getAction('Grant approval'),
        getLabel('for'),
        getToken('0xdac17f958d2ee523a2206206994597c13d831ec7', 1000000000n),
        getLabel('to'),
        getAddressVisualization('0x46705dfff24256421a05d056c29e81bdc09723b8')
      ],
      [
        getAction('Grant approval'),
        getLabel('for'),
        getToken('0xdac17f958d2ee523a2206206994597c13d831ec7', 1000000000n),
        getLabel('to'),
        getAddressVisualization('0x46705dfff24256421a05d056c29e81bdc09723b8')
      ]
    ]
    accountOp.calls = [...transactions.erc20.slice(0, 3)]
    const irCalls = humanizeAccountOp(accountOp).calls
    compareHumanizerVisualizations(irCalls, expectedVisualizations)
  })

  test('setApprovalForAll on the Uniswap V3 Position Manager keeps the NFT approval humanization', async () => {
    // The Uniswap V3 NonfungiblePositionManager is an ERC-721 contract (LP positions are NFTs),
    // but it's also in the Uniswap module's address list. setApprovalForAll isn't one of the
    // Uniswap-specific actions that module recognizes, so it must not clobber the more specific
    // visualization genericErc721Humanizer already produced with the vague 'Uniswap action' fallback.
    const positionManager = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88'
    const operator = '0x77c417980798a3b6aa21b2b1d5f218a598eb0a83'
    accountOp.calls = [
      {
        to: positionManager,
        value: 0n,
        data: encodeFunctionData({
          abi: [
            {
              name: 'setApprovalForAll',
              type: 'function',
              inputs: [
                { name: 'operator', type: 'address' },
                { name: 'approved', type: 'bool' }
              ],
              outputs: [],
              stateMutability: 'nonpayable'
            }
          ],
          functionName: 'setApprovalForAll',
          args: [operator, true]
        })
      }
    ]

    const irCalls = humanizeAccountOp(accountOp).calls

    compareHumanizerVisualizations(irCalls, [
      [
        getAction('Grant approval'),
        getLabel('for all NFTs of'),
        getAddressVisualization(positionManager),
        getLabel('to'),
        getAddressVisualization(operator)
      ]
    ])
    expect(irCalls[0]!.warnings?.length).toBe(1)
  })

  test('aave not to be parsed by uniswap', async () => {
    // const ir: Ir = []
    const expectedVisualizations = [
      [
        getAction('Multicall'),
        getLabel('on'),
        getAddressVisualization('0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2')
      ]
    ]

    accountOp.calls = [...transactions.aave]
    const irCalls = humanizeAccountOp(accountOp).calls
    compareHumanizerVisualizations(irCalls, expectedVisualizations)
  })
})

describe('TypedMessages', () => {
  test('simple humanization', async () => {
    const message = {
      details: [
        {
          token: WETH_ADDRESS,
          amount: ethers.parseEther('1'),
          expiration: 968187600n,
          nonce: 1n
        },
        {
          token: WETH_ADDRESS,
          amount: ethers.parseEther('0.5'),
          expiration: 969187600n,
          nonce: 2n
        }
      ],
      spender: address2,
      sigDeadline: 968187600n
    }
    const tmTemplate: any = {
      kind: 'typedMessage',
      domain: {
        name: 'random contract',
        version: '1',
        chainId: 1n,
        verifyingContract: '0x000000000022d473030f116ddee9f6b43ac78ba3',
        salt: '1'
      },
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
          { name: 'verifyingContract', type: 'address' },
          { name: 'salt', type: 'bytes32' }
        ],
        PermitBatch: [
          { name: 'details', type: 'PermitDetails[]' },
          { name: 'spender', type: 'address' },
          { name: 'sigDeadline', type: 'uint256' }
        ],
        PermitDetails: [
          { name: 'token', type: 'address' },
          { name: 'amount', type: 'uint160' },
          { name: 'expiration', type: 'uint48' },
          { name: 'nonce', type: 'uint48' }
        ]
      },
      message,
      // primaryType must name a declared type - this message's only declared type is
      // PermitBatch, so that's the primaryType a real dapp would send
      primaryType: 'PermitBatch'
    }
    const fullMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
      content: tmTemplate,
      signature: null,
      chainId: 1n
    }

    const getRow = (label: string, value: HumanizerVisualization): HumanizerRow => ({
      content: { type: 'single', label, value }
    })
    // Each token is followed by the expiration of its own approval
    const expectedVisualization = getStructuredVisualization(
      [getAction('Grant approval')],
      [
        getRow('Spender', getAddressVisualization(address2)),
        getRow('Amount', getToken(WETH_ADDRESS, 1000000000000000000n)),
        getRow('Approval expiration', getDeadline(968187600n)),
        getRow('Amount', getToken(WETH_ADDRESS, 500000000000000000n)),
        getRow('Approval expiration', getDeadline(969187600n)),
        getRow('Signature expiration', getDeadline(968187600n))
      ]
    )

    const irMessage = humanizeMessage(fullMessage)
    expect(stripVisualizationIds(irMessage.fullVisualization)).toEqual(
      stripVisualizationIds(expectedVisualization)
    )
  })
})

describe('with (Account | Key)[] arg', () => {
  beforeEach(async () => {
    accountOp.calls = []
  })
  test('with calls', async () => {
    const expectedVisualizations = [
      [
        getAction('Grant approval'),
        getLabel('for'),
        getToken('0xdac17f958d2ee523a2206206994597c13d831ec7', 1000000000n),
        getLabel('to'),
        getAddressVisualization(accounts[0]!.addr.toLowerCase())
      ],
      [
        getAction('Grant approval'),
        getLabel('for'),
        getToken('0xdac17f958d2ee523a2206206994597c13d831ec7', 1000000000n),
        getLabel('to'),
        getAddressVisualization(keys[0]!.addr.toLowerCase())
      ]
    ]
    accountOp.calls = [...transactions.accountOrKeyArg]

    const irCalls = humanizeAccountOp(accountOp).calls
    compareHumanizerVisualizations(irCalls, expectedVisualizations)
  })
})

describe('ERC-7730 descriptors', () => {
  beforeEach(async () => {
    accountOp.calls = []
  })

  test('prioritizes descriptor calldata humanization over local modules', async () => {
    const call = transactions.erc20[1]!
    accountOp.calls = [call]

    const irCalls = humanizeAccountOp(accountOp, {
      erc7730Descriptors: {
        0: {
          descriptor: {
            display: {
              formats: {
                'approve(address _spender, uint256 _value)': {
                  intent: 'Authorize',
                  fields: [
                    {
                      path: '#._spender',
                      label: 'Spender',
                      format: 'addressName',
                      visible: 'always'
                    },
                    {
                      path: '#._value',
                      label: 'Amount allowance',
                      format: 'tokenAmount',
                      params: { tokenPath: '@.to' },
                      visible: 'always'
                    }
                  ]
                }
              }
            }
          }
        }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization('Authorize', [
        {
          content: {
            type: 'single',
            label: 'Spender',
            value: getAddressVisualization('0x46705dfff24256421a05d056c29e81bdc09723b8')
          }
        },
        {
          content: {
            type: 'single',
            label: 'Amount allowance',
            value: getToken('0xdac17f958d2ee523a2206206994597c13d831ec7', 1000000000n, 1n)
          }
        }
      ])
    ])
  })

  describe('CoW Swap pre-sign calls carrying their order', () => {
    const cowSwapSettlement = '0x9008D19f58AAbD9eD0D60971565AA8510560ab41'
    const sellToken = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
    const buyToken = WETH_ADDRESS
    const validTo = 1783581106
    const presignedOrder: CowSwapOrderStruct = {
      sellToken,
      buyToken,
      receiver: accountOp.accountAddr,
      sellAmount: '1000000',
      buyAmount: '400000000000000',
      validTo,
      appData: `0x${'11'.repeat(32)}`,
      feeAmount: '0',
      kind: 'sell',
      partiallyFillable: false,
      sellTokenBalance: 'erc20',
      buyTokenBalance: 'erc20'
    }
    const orderUid = getCowSwapOrderUid({
      chainId: accountOp.chainId,
      order: presignedOrder,
      owner: accountOp.accountAddr
    })
    const getPreSignCall = (cowSwapOrder: CowSwapOrderStruct) => ({
      to: cowSwapSettlement,
      value: 0n,
      data: new ethers.Interface([
        'function setPreSignature(bytes orderUid, bool signed)'
      ]).encodeFunctionData('setPreSignature', [orderUid, true]),
      cowSwapOrder
    })
    const getSetPreSignatureDescriptors = (): Erc7730CallDescriptors => ({
      0: {
        descriptor: {
          display: {
            formats: {
              'setPreSignature(bytes orderUid, bool signed)': {
                intent: 'Pre-sign CowSwap order',
                fields: [
                  {
                    path: '#.signed',
                    label: 'Pre-signature enabled',
                    format: 'raw',
                    visible: 'always'
                  }
                ]
              }
            }
          }
        }
      }
    })

    test('keeps the verified order over the descriptor that only knows the order ID', () => {
      accountOp.calls = [getPreSignCall(presignedOrder)]

      const { calls: irCalls, usedErc7730 } = humanizeAccountOp(accountOp, {
        erc7730Descriptors: getSetPreSignatureDescriptors()
      })

      compareHumanizerVisualizations(irCalls, [
        [
          getAction('Swap'),
          getToken(sellToken, 1000000n, 1n),
          getLabel('for at least'),
          getToken(buyToken, 400000000000000n, 1n),
          getDeadline(validTo)
        ]
      ])
      expect(usedErc7730).toBe(false)
    })

    test('still uses the descriptor when the attached order does not match the order ID', () => {
      accountOp.calls = [getPreSignCall({ ...presignedOrder, buyAmount: '1' })]

      const { calls: irCalls, usedErc7730 } = humanizeAccountOp(accountOp, {
        erc7730Descriptors: getSetPreSignatureDescriptors()
      })

      expect(usedErc7730).toBe(true)
      expect(irCalls[0]!.preferredOverErc7730).toBeUndefined()
    })
  })

  test('resolves the ERC-7730 call sender metadata used by 1inch unoswap2', () => {
    accountOp.calls = [
      {
        to: '0x111111125421cA6dc452d289314280a0f8842A65',
        value: 0n,
        data: '0x8770ba91000000000000000000000000ade00c28244d5ce17d72e40330b1c318cd12b7c3000000000000000000000000000000000000000000000000d02ab486cedc000000000000000000000000000000000000000000000000000000000000000ca06d08800000000000003b6d0340d3772a963790fede65646cfdae08734a17cd0f4700000000000000003b6d0340397ff1542f962076d0bfe58ea045ffa2d347aca0ab0003904a82836d'
      }
    ]

    const irCalls = humanizeAccountOp(accountOp, {
      erc7730Descriptors: {
        0: {
          path: 'registry/1inch/calldata-AggregationRouterV6.json',
          descriptor: {
            display: {
              definitions: {
                sendAmount: {
                  label: 'Amount to Send',
                  format: 'tokenAmount'
                },
                minReceiveAmount: {
                  label: 'Minimum to Receive',
                  format: 'tokenAmount',
                  params: {
                    nativeCurrencyAddress: [
                      '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE',
                      ZeroAddress
                    ]
                  }
                },
                beneficiary: {
                  label: 'Beneficiary',
                  format: 'addressName'
                },
                lastPool: {
                  label: 'Last pool',
                  format: 'addressName'
                }
              },
              formats: {
                'unoswap2(uint256 token, uint256 amount, uint256 minReturn, uint256 dex, uint256 dex2)':
                  {
                    intent: 'Swap',
                    fields: [
                      {
                        path: 'amount',
                        $ref: '$.display.definitions.sendAmount',
                        params: { tokenPath: 'token.[-20:]' },
                        visible: 'always'
                      },
                      {
                        path: 'minReturn',
                        $ref: '$.display.definitions.minReceiveAmount',
                        visible: 'always'
                      },
                      {
                        path: '@.from',
                        $ref: '$.display.definitions.beneficiary',
                        visible: 'always'
                      },
                      {
                        path: 'dex2.[-20:]',
                        $ref: '$.display.definitions.lastPool'
                      },
                      {
                        label: 'Dex',
                        path: 'dex',
                        visible: 'never'
                      }
                    ]
                  }
              }
            }
          }
        }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization('Swap', [
        {
          content: {
            type: 'single',
            label: 'Amount to Send',
            value: getToken('0xade00c28244d5ce17d72e40330b1c318cd12b7c3', 15000000000000000000n, 1n)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Beneficiary',
            value: getAddressVisualization(accountOp.accountAddr)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Last pool',
            value: getAddressVisualization('0x397ff1542f962076d0bfe58ea045ffa2d347aca0')
          }
        }
      ])
    ])
  })

  // Real world tx (mainnet) calling LI.FI Diamond's swapTokensSingleV3NativeToERC20
  // (selector 0xaf7060fd - confirmed via 4byte.directory). Descriptor fields below
  // are copied verbatim from the LI.FI entry in the ERC-7730 registry:
  // https://github.com/ethereum/clear-signing-erc7730-registry/blob/master/registry/lifi/calldata-LIFIDiamond.json
  // The descriptor's "interpolatedIntent" - "Swap {@.value} for at least
  // {_minAmountOut} to {_receiver}" - exercises interpolateIntentParts()'s
  // per-spec field lookup: {_minAmountOut} resolves through the "Minimum to
  // Receive" field's tokenAmount format/tokenPath, so it renders as a `type:
  // 'token'` intent item. Since every field referenced by the template
  // ("Amount to send", "Minimum to Receive", "Recipient") is fully rendered
  // inline in the intent, every field is excluded and no rows are left to display
  // below it (this is the exact scenario a LI.FI enum-formatted
  // destinationChainId field used to leak through on, before the displayed rows
  // started excluding fields by path at the source).
  test('humanizes a LI.FI swapTokensSingleV3NativeToERC20 call with its ERC-7730 registry descriptor', () => {
    accountOp.calls = [
      {
        to: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
        value: 5837776470906329n,
        data: '0xaf7060fdedbb23ef4269219df4d4d0183bea7af79cc46298a7df01a4e949e02b9384f19b00000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000001000000000000000000000000006969174fd72466430a46e18234d0b530c9fd5f490000000000000000000000000000000000000000000000000014bd6d40d395d900000000000000000000000000000000000000000000000000000000000001600000000000000000000000000000000000000000000000000000000000000015616d626972652d657874656e73696f6e2d70726f640000000000000000000000000000000000000000000000000000000000000000000000000000000000002a307830303030303030303030303030303030303030303030303030303030303030303030303030303030000000000000000000000000000000000000000000000000000000000000000000005c57cf61e473ae865e733a3a23fbb7618b4621f60000000000000000000000005c57cf61e473ae865e733a3a23fbb7618b4621f60000000000000000000000000000000000000000000000000000000000000000000000000000000000000000c02aaa39b223fe8d0a0e5c4f27ead9083c756cc20000000000000000000000000000000000000000000000000014bd6d40d395d900000000000000000000000000000000000000000000000000000000000000e000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000004d0e30db000000000000000000000000000000000000000000000000000000000'
      }
    ]

    const irCalls = humanizeAccountOp(accountOp, {
      erc7730Descriptors: {
        0: {
          path: 'registry/lifi/calldata-LIFIDiamond.json',
          descriptor: {
            display: {
              formats: {
                'swapTokensSingleV3NativeToERC20(bytes32 _transactionId, string _integrator, string _referrer, address _receiver, uint256 _minAmountOut, (address callTo, address approveTo, address sendingAssetId, address receivingAssetId, uint256 fromAmount, bytes callData, bool requiresDeposit) _swapData)':
                  {
                    intent: 'Swap',
                    interpolatedIntent:
                      'Swap {@.value} for at least {_minAmountOut} to {_receiver}',
                    fields: [
                      { path: '@.value', label: 'Amount to send', format: 'amount' },
                      {
                        path: '_minAmountOut',
                        label: 'Minimum to Receive',
                        format: 'tokenAmount',
                        params: { tokenPath: '_swapData.receivingAssetId' },
                        visible: 'always'
                      },
                      {
                        path: '_receiver',
                        label: 'Recipient',
                        format: 'addressName',
                        params: { types: ['eoa', 'contract'], sources: ['local', 'ens'] },
                        visible: 'always'
                      },
                      { path: '_transactionId', label: 'Transaction Id', visible: 'never' },
                      { path: '_integrator', label: 'Integrator', visible: 'never' },
                      { path: '_referrer', label: 'Referrer', visible: 'never' },
                      {
                        path: '_swapData.callData',
                        label: 'Swap Data Call Data',
                        visible: 'never'
                      },
                      { path: '_swapData.callTo', label: 'Swap Data Call To', visible: 'never' },
                      {
                        path: '_swapData.approveTo',
                        label: 'Swap Data Approve To',
                        visible: 'never'
                      },
                      {
                        path: '_swapData.requiresDeposit',
                        label: 'Swap Data Requires Deposit',
                        visible: 'never'
                      }
                    ]
                  }
              }
            }
          }
        }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization(
        'Swap',
        [
          {
            content: {
              type: 'single',
              label: 'Amount to send',
              value: getToken(ZeroAddress, 5837776470906329n, 1n)
            }
          },
          {
            content: {
              type: 'single',
              label: 'Minimum to Receive',
              value: getToken('0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', 5837776470906329n, 1n)
            }
          },
          {
            content: {
              type: 'single',
              label: 'Recipient',
              value: getAddressVisualization('0x6969174fd72466430a46e18234d0b530c9fd5f49')
            }
          }
        ],
        undefined,
        {
          // Structured intent parts, so the UI can render the two amounts as
          // `type: 'token'` items (live decimals/symbol lookup via TokenOrNft)
          // instead of relying on a static, possibly incomplete token registry.
          parts: [
            getAction('Swap'),
            getToken(ZeroAddress, 5837776470906329n, 1n),
            getText('for at least'),
            getToken('0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', 5837776470906329n, 1n),
            getText('to'),
            getAddressVisualization('0x6969174fd72466430a46e18234d0b530c9fd5f49')
          ],
          // Every field above is referenced by the template, so all of them
          // should be excluded from the detail rows below the intent.
          usedFieldPaths: ['@.value', '_minAmountOut', '_receiver']
        }
      )
    ])
  })

  test('adds the native transaction value when it is not already displayed', async () => {
    const call = {
      ...transactions.erc20[1]!,
      value: 1n
    }
    accountOp.calls = [call]

    const irCalls = humanizeAccountOp(accountOp, {
      nativeAssetSymbol: 'ETH',
      erc7730Descriptors: {
        0: {
          descriptor: {
            display: {
              formats: {
                'approve(address _spender, uint256 _value)': {
                  intent: 'Swap assets',
                  fields: [
                    {
                      path: '#._spender',
                      label: 'Spender',
                      format: 'addressName',
                      visible: 'always'
                    },
                    {
                      path: '#._value',
                      label: 'Amount',
                      format: 'tokenAmount',
                      params: { tokenPath: '@.to' },
                      visible: 'always'
                    }
                  ]
                }
              }
            }
          }
        }
      }
    }).calls

    expect(irCalls[0]!.fullVisualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Swap assets' })],
      fields: [
        { content: { label: 'Spender' } },
        { content: { label: 'Amount' } },
        {
          content: {
            type: 'single',
            label: 'Send',
            value: expect.objectContaining({ address: ZeroAddress, value: 1n })
          }
        }
      ]
    })
    expect(irCalls[0]!.warnings).toEqual([
      getWarning('This transaction will send ETH', 'ERC7730_REQUIRES_NATIVE_VALUE')
    ])
  })

  test('adds a native value row and warning for ERC-20 approve with transaction value', async () => {
    const token = '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf'
    const spender = '0xd8293ad21678c6f09da139b4b62d38e514a03b78'
    const nativeValue = ethers.parseEther('0.000000000001')
    const approveAccountOp: AccountOp = {
      ...accountOp,
      chainId: 1n,
      calls: [
        {
          to: token,
          value: nativeValue,
          data: '0x095ea7b3000000000000000000000000d8293ad21678c6f09da139b4b62d38e514a03b780000000000000000000000000000000000000000000000000000000000000001'
        }
      ]
    }
    const descriptors = resolveErc7730Descriptors(approveAccountOp, EMPTY_ERC7730_KNOWN)
    const irCalls = humanizeAccountOp(approveAccountOp, {
      erc7730Descriptors: descriptors,
      nativeAssetSymbol: 'ETH'
    }).calls

    expect(descriptors[0]?.path).toBe('built-in/erc20-approve')
    expect(irCalls[0]!.fullVisualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Approve' })],
      fields: [
        {
          content: {
            type: 'single',
            label: 'Spender',
            value: expect.objectContaining({ address: spender })
          }
        },
        {
          content: {
            type: 'single',
            label: 'Amount',
            value: expect.objectContaining({ address: token.toLowerCase(), value: 1n })
          }
        },
        {
          content: {
            type: 'single',
            label: 'Send',
            value: expect.objectContaining({ address: ZeroAddress, value: nativeValue })
          }
        }
      ]
    })
    expect(irCalls[0]!.warnings).toEqual([
      getWarning('This transaction will send ETH', 'ERC7730_REQUIRES_NATIVE_VALUE')
    ])
  })

  test('adds the native transaction value when an unrelated native amount is displayed', async () => {
    accountOp.calls = [
      {
        ...transactions.erc20[1]!,
        value: 1n
      }
    ]

    const irCalls = humanizeAccountOp(accountOp, {
      nativeAssetSymbol: 'ETH',
      erc7730Descriptors: {
        0: {
          descriptor: {
            display: {
              formats: {
                'approve(address _spender, uint256 _value)': {
                  intent: 'Authorize',
                  fields: [
                    {
                      path: '#._value',
                      label: 'Unrelated native amount',
                      format: 'amount',
                      visible: 'always'
                    }
                  ]
                }
              }
            }
          }
        }
      }
    }).calls

    expect(irCalls[0]!.fullVisualization).toMatchObject({
      fields: [
        {
          content: {
            type: 'single',
            label: 'Unrelated native amount',
            value: expect.objectContaining({ address: ZeroAddress, value: 1000000000n })
          }
        },
        {
          content: {
            type: 'single',
            label: 'Send',
            value: expect.objectContaining({ address: ZeroAddress, value: 1n })
          }
        }
      ]
    })
    expect(irCalls[0]!.warnings).toEqual([
      getWarning('This transaction will send ETH', 'ERC7730_REQUIRES_NATIVE_VALUE')
    ])
  })

  test('resolves descriptor root and bracket paths used by registry descriptors', async () => {
    const tokenOut = transactions.erc20[1]!.to
    const recipient = accountOp.accountAddr
    const uniswapRouter = '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45'
    const swapIface = new ethers.Interface([
      'function swapExactTokensForTokens(uint256 amountIn,uint256 amountOutMin,address[] path,address to)',
      'function exactInput((bytes path,address recipient,uint256 amountIn,uint256 amountOutMinimum) params)'
    ])
    const exactInputPath = ethers.concat([WETH_ADDRESS, '0x000bb8', tokenOut])

    accountOp.calls = [
      {
        to: uniswapRouter,
        value: 0n,
        data: swapIface.encodeFunctionData('swapExactTokensForTokens', [
          1000000000000000000n,
          1000000n,
          [WETH_ADDRESS, tokenOut],
          recipient
        ])
      },
      {
        to: uniswapRouter,
        value: 0n,
        data: swapIface.encodeFunctionData('exactInput', [
          {
            path: exactInputPath,
            recipient,
            amountIn: 2000000000000000000n,
            amountOutMinimum: 2000000n
          }
        ])
      }
    ]

    const descriptor = {
      display: {
        formats: {
          'swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to)':
            {
              intent: 'Swap',
              fields: [
                {
                  path: 'amountIn',
                  label: 'Amount to Send',
                  format: 'tokenAmount',
                  params: { tokenPath: 'path.[0]' }
                },
                {
                  path: 'amountOutMin',
                  label: 'Minimum to Receive',
                  format: 'tokenAmount',
                  params: { tokenPath: 'path.[-1]' }
                }
              ]
            },
          'exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params)':
            {
              intent: 'Swap',
              fields: [
                {
                  path: 'params.amountIn',
                  label: 'Amount to Send',
                  format: 'tokenAmount',
                  params: { tokenPath: 'params.path.[0:20]' }
                },
                {
                  path: 'params.amountOutMinimum',
                  label: 'Minimum to Receive',
                  format: 'tokenAmount',
                  params: { tokenPath: 'params.path.[-20:]' }
                }
              ]
            }
        }
      }
    }

    const irCalls = humanizeAccountOp(accountOp, {
      erc7730Descriptors: {
        0: { descriptor },
        1: { descriptor }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization('Swap', [
        {
          content: {
            type: 'single',
            label: 'Amount to Send',
            value: getToken(WETH_ADDRESS, 1000000000000000000n, 1n)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Minimum to Receive',
            value: getToken(tokenOut, 1000000n, 1n)
          }
        }
      ]),
      getErc7730Visualization('Swap', [
        {
          content: {
            type: 'single',
            label: 'Amount to Send',
            value: getToken(WETH_ADDRESS, 2000000000000000000n, 1n)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Minimum to Receive',
            value: getToken(tokenOut, 2000000n, 1n)
          }
        }
      ])
    ])
  })
  // Also for a descriptor Ambire amended, which keeps the 1inch handling
  test.each([
    'registry/1inch/calldata-AggregationRouterV6.json',
    'ambire-change/registry/1inch/calldata-AggregationRouterV6.json'
  ])('resolves uint byte slices and uint-encoded token addresses (%s)', async (oneInchPath) => {
    const maker = '0x4446adc0b8136ffc55ddb7a488ba5509ace2a5ef'
    const oneInchAccountOp = {
      ...accountOp,
      accountAddr: maker,
      chainId: 8453n,
      calls: [
        {
          to: '0x111111125421cA6dc452d289314280a0f8842A65',
          value: 0n,
          data: '0x9fda64bd000000000000000000000000000000000000000053dc0eddc512ea796b81a63b0000000000000000000000004446adc0b8136ffc55ddb7a488ba5509ace2a5ef0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000cbb7c0000ab88b473b1f5afd9ef808440eed33bf00000000000000000000000042000000000000000000000000000000000000060000000000000000000000000000000000000000000000000000000000000ca300000000000000000000000000000000000000000000000000042025afe2dc9a0000000000000000000000000000ae9d1b006a213db339b4b62d38e514a03b78971de43fda13dd255b976f1a611cc28cfcd418db951a07e107a85a0aa534ef8cf175f9598b8fdfd328af71786a6fe537d7e29938372c7b39e9fc0109c7029de300000000000000000000000000000000000000000000000000042025afe2dc9a6000000000000000000000000000000000000000000000000000000000000000ab0003904a82836d'
        }
      ]
    }
    const makerAsset = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'
    const takerAsset = '0x4200000000000000000000000000000000000006'

    const irCalls = humanizeAccountOp(oneInchAccountOp, {
      erc7730Descriptors: {
        0: {
          path: oneInchPath,
          descriptor: {
            metadata: {
              enums: {
                takerTraits: {
                  '96': 'Unwrap'
                }
              }
            },
            display: {
              definitions: {
                makingAmount: {
                  label: 'Order purchasing amt',
                  format: 'tokenAmount',
                  params: {}
                },
                takingAmount: {
                  label: 'Order selling amount',
                  format: 'tokenAmount',
                  params: {}
                },
                fillAmount: {
                  label: 'Amount to sell',
                  format: 'tokenAmount',
                  params: {}
                },
                takerTraits: {
                  label: 'Additional action',
                  format: 'enum',
                  params: {
                    $ref: '$.metadata.enums.takerTraits'
                  }
                }
              },
              formats: {
                'fillOrder((uint256 salt, uint256 maker, uint256 receiver, uint256 makerAsset, uint256 takerAsset, uint256 makingAmount, uint256 takingAmount, uint256 makerTraits) order, bytes32 r, bytes32 vs, uint256 amount, uint256 takerTraits)':
                  {
                    intent: 'Fill order',
                    fields: [
                      {
                        path: 'order.takingAmount',
                        $ref: '$.display.definitions.takingAmount',
                        params: {
                          tokenPath: 'order.takerAsset'
                        },
                        visible: 'always'
                      },
                      {
                        path: 'order.makingAmount',
                        $ref: '$.display.definitions.makingAmount',
                        params: {
                          tokenPath: 'order.makerAsset'
                        },
                        visible: 'always'
                      },
                      {
                        path: 'amount',
                        $ref: '$.display.definitions.fillAmount',
                        params: {
                          tokenPath: 'order.takerAsset'
                        },
                        visible: 'always'
                      },
                      {
                        path: 'takerTraits.[:1]',
                        $ref: '$.display.definitions.takerTraits'
                      }
                    ]
                  }
              }
            }
          }
        }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization('Fill order', [
        {
          content: {
            type: 'single',
            label: 'Amount to Send',
            value: getToken(makerAsset, 3235n, 8453n)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Minimum to Receive',
            value: getToken(takerAsset, 1161246143601818n, 8453n)
          }
        },
        { content: { type: 'single', label: 'Additional action', value: getText('Unwrap') } }
      ])
    ])
  })
  test('does not assume the native token when a token reference does not resolve', async () => {
    const uniswapRouter = '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45'
    const tokenIn = transactions.erc20[1]!.to
    const swapIface = new ethers.Interface([
      'function exactInput((bytes path,address recipient,uint256 amountIn,uint256 amountOutMinimum) params)'
    ])
    const exactInputPath = ethers.concat([tokenIn, '0x000bb8', WETH_ADDRESS])

    accountOp.calls = [
      {
        to: uniswapRouter,
        value: 0n,
        data: swapIface.encodeFunctionData('exactInput', [
          {
            path: exactInputPath,
            recipient: accountOp.accountAddr,
            amountIn: 1000000n,
            amountOutMinimum: 1341586354762554134n
          }
        ])
      }
    ]

    const descriptor = {
      display: {
        formats: {
          'exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params)':
            {
              intent: 'Swap',
              fields: [
                {
                  path: 'params.amountIn',
                  label: 'Amount to Send',
                  format: 'tokenAmount',
                  params: { tokenPath: 'params.path.[0:20]' }
                },
                {
                  path: 'params.amountOutMinimum',
                  label: 'Minimum to Receive',
                  format: 'tokenAmount',
                  params: { tokenPath: 'params.nativeToken' }
                }
              ]
            }
        }
      }
    }

    const irCalls = humanizeAccountOp(accountOp, {
      erc7730Descriptors: {
        0: { descriptor }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization('Swap', [
        {
          content: {
            type: 'single',
            label: 'Amount to Send',
            value: getToken(tokenIn, 1000000n, 1n)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Minimum to Receive',
            value: getText('1341586354762554134')
          }
        }
      ])
    ])
  })
  test('does not assume the native token for nativeCurrencyAddress-only fields', async () => {
    const uniswapRouter = '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45'
    const tokenIn = transactions.erc20[1]!.to
    const swapIface = new ethers.Interface([
      'function exactInput((bytes path,address recipient,uint256 amountIn,uint256 amountOutMinimum) params)'
    ])

    accountOp.calls = [
      {
        to: uniswapRouter,
        value: 0n,
        data: swapIface.encodeFunctionData('exactInput', [
          {
            path: ethers.concat([tokenIn, '0x000bb8', WETH_ADDRESS]),
            recipient: accountOp.accountAddr,
            amountIn: 1000000n,
            amountOutMinimum: 1341586354762554134n
          }
        ])
      }
    ]

    const descriptor = {
      display: {
        formats: {
          'exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params)':
            {
              intent: 'Swap',
              fields: [
                {
                  path: 'params.amountIn',
                  label: 'Amount to Send',
                  format: 'tokenAmount',
                  params: { tokenPath: 'params.path.[0:20]' }
                },
                {
                  path: 'params.amountOutMinimum',
                  label: 'Minimum to Receive',
                  format: 'tokenAmount',
                  params: { nativeCurrencyAddress: ZeroAddress }
                }
              ]
            }
        }
      }
    }

    const irCalls = humanizeAccountOp(accountOp, {
      erc7730Descriptors: {
        0: { descriptor }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization('Swap', [
        {
          content: {
            type: 'single',
            label: 'Amount to Send',
            value: getToken(tokenIn, 1000000n, 1n)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Minimum to Receive',
            value: getText('1341586354762554134')
          }
        }
      ])
    ])
  })
  test('shows the native token for a nativeCurrencyAddress-only field of 1inch when the call sends it', async () => {
    const uniswapRouter = '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45'
    const tokenIn = transactions.erc20[1]!.to
    const swapIface = new ethers.Interface([
      'function exactInput((bytes path,address recipient,uint256 amountIn,uint256 amountOutMinimum) params)'
    ])

    accountOp.calls = [
      {
        to: uniswapRouter,
        value: 1000000n,
        data: swapIface.encodeFunctionData('exactInput', [
          {
            path: ethers.concat([tokenIn, '0x000bb8', WETH_ADDRESS]),
            recipient: accountOp.accountAddr,
            amountIn: 1000000n,
            amountOutMinimum: 1341586354762554134n
          }
        ])
      }
    ]

    const descriptor = {
      display: {
        formats: {
          'exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params)':
            {
              intent: 'Swap',
              fields: [
                {
                  path: 'params.amountIn',
                  label: 'Amount to Send',
                  format: 'tokenAmount',
                  params: { nativeCurrencyAddress: ZeroAddress }
                },
                {
                  path: 'params.amountOutMinimum',
                  label: 'Minimum to Receive',
                  format: 'tokenAmount',
                  params: { nativeCurrencyAddress: ZeroAddress }
                }
              ]
            }
        }
      }
    }

    const irCalls = humanizeAccountOp(accountOp, {
      erc7730Descriptors: {
        0: { descriptor, path: 'registry/1inch/calldata-test.json' }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization('Swap', [
        {
          content: {
            type: 'single',
            label: 'Amount to Send',
            value: getToken(ZeroAddress, 1000000n, 1n)
          }
        }
      ])
    ])
  })
  test('does not assume the native token for other descriptors when the call sends the amount', async () => {
    const uniswapRouter = '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45'
    const tokenIn = transactions.erc20[1]!.to
    const swapIface = new ethers.Interface([
      'function exactInput((bytes path,address recipient,uint256 amountIn,uint256 amountOutMinimum) params)'
    ])

    accountOp.calls = [
      {
        to: uniswapRouter,
        value: 1341586354762554134n,
        data: swapIface.encodeFunctionData('exactInput', [
          {
            path: ethers.concat([tokenIn, '0x000bb8', WETH_ADDRESS]),
            recipient: accountOp.accountAddr,
            amountIn: 1000000n,
            amountOutMinimum: 1341586354762554134n
          }
        ])
      }
    ]

    const descriptor = {
      display: {
        formats: {
          'exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params)':
            {
              intent: 'Swap',
              fields: [
                {
                  path: 'params.amountIn',
                  label: 'Amount to Send',
                  format: 'tokenAmount',
                  params: { tokenPath: 'params.path.[0:20]' }
                },
                {
                  path: 'params.amountOutMinimum',
                  label: 'Minimum to Receive',
                  format: 'tokenAmount',
                  params: { nativeCurrencyAddress: ZeroAddress }
                }
              ]
            }
        }
      }
    }

    const irCalls = humanizeAccountOp(accountOp, {
      erc7730Descriptors: {
        0: { descriptor }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization('Swap', [
        {
          content: {
            type: 'single',
            label: 'Amount to Send',
            value: getToken(tokenIn, 1000000n, 1n)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Minimum to Receive',
            value: getText('1341586354762554134')
          }
        },
        // the sent value is still listed on its own
        {
          content: {
            type: 'single',
            label: 'Send',
            value: getToken(ZeroAddress, 1341586354762554134n, 1n)
          }
        }
      ])
    ])
  })
  test('formats the native transaction value in ERC-7730 interpolated intents', () => {
    accountOp.calls = [
      {
        to: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84',
        value: ethers.parseEther('0.001'),
        data: '0xa1903eab00000000000000000000000011d00000000000000000000000000000000011d0'
      }
    ]

    const descriptor = {
      display: {
        formats: {
          'submit(address _referral)': {
            intent: 'Stake ETH',
            interpolatedIntent: 'Stake {@.value} ETH',
            fields: [
              {
                label: 'Amount',
                format: 'amount',
                path: '@.value'
              },
              {
                label: 'Referral',
                path: '#._referral',
                visible: 'never' as const
              }
            ]
          }
        }
      }
    }

    const irCalls = humanizeAccountOp(accountOp, {
      nativeAssetSymbol: 'ETH',
      erc7730Descriptors: {
        0: { descriptor }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization(
        'Stake ETH',
        [
          {
            content: {
              type: 'single',
              label: 'Amount',
              value: getToken(ZeroAddress, 1000000000000000n, 1n)
            }
          }
        ],
        undefined,
        {
          parts: [getAction('Stake'), getToken(ZeroAddress, 1000000000000000n, 1n), getText('ETH')],
          // The only field is the one referenced by the template, so it shouldn't
          // repeat as a detail row below the intent.
          usedFieldPaths: ['@.value']
        }
      )
    ])
    expect(irCalls[0]!.warnings).toEqual([])
  })

  test.each([
    {
      name: 'malformed braces',
      interpolatedIntent: 'Stake {@.value ETH',
      fields: [{ label: 'Amount', format: 'amount', path: '@.value' }]
    },
    {
      name: 'a missing field formatter',
      interpolatedIntent: 'Stake {_referral}',
      fields: [{ label: 'Amount', format: 'amount', path: '@.value' }]
    },
    {
      name: 'a field that is not always visible',
      interpolatedIntent: 'Stake {@.value} ETH',
      fields: [{ label: 'Amount', format: 'amount', path: '@.value', visible: 'optional' as const }]
    },
    {
      name: 'a token amount with an invalid token reference',
      interpolatedIntent: 'Stake {_referral}',
      fields: [
        {
          label: 'Amount',
          format: 'tokenAmount',
          path: '_referral',
          params: { token: 'not-an-address' }
        }
      ]
    }
  ])(
    'falls back to the static intent when interpolation has $name',
    ({ interpolatedIntent, fields }) => {
      accountOp.calls = [
        {
          to: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84',
          value: ethers.parseEther('0.001'),
          data: '0xa1903eab00000000000000000000000011d00000000000000000000000000000000011d0'
        }
      ]

      const irCalls = humanizeAccountOp(accountOp, {
        erc7730Descriptors: {
          0: {
            descriptor: {
              display: {
                formats: {
                  'submit(address _referral)': {
                    intent: 'Stake ETH',
                    interpolatedIntent,
                    fields
                  }
                }
              }
            }
          }
        }
      }).calls
      const visualization = irCalls[0]!.fullVisualization

      expect(visualization).toMatchObject({
        intent: [expect.objectContaining({ content: 'Stake ETH' })]
      })
      if (!visualization) throw new Error('Expected ERC-7730 visualization')
      // Interpolation failed, so `intent` falls back to the plain `[action]` form -
      // just the one part, not the richer interpolated breakdown.
      expect(visualization.intent).toHaveLength(1)
    }
  )

  test('supports escaped braces in an interpolated intent', () => {
    accountOp.calls = [
      {
        to: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84',
        value: ethers.parseEther('0.001'),
        data: '0xa1903eab00000000000000000000000011d00000000000000000000000000000000011d0'
      }
    ]

    const irCalls = humanizeAccountOp(accountOp, {
      erc7730Descriptors: {
        0: {
          descriptor: {
            display: {
              formats: {
                'submit(address _referral)': {
                  intent: 'Stake ETH',
                  interpolatedIntent: 'Stake {{ETH}} {@.value}',
                  fields: [{ label: 'Amount', format: 'amount', path: '@.value' }]
                }
              }
            }
          }
        }
      }
    }).calls
    const visualization = irCalls[0]!.fullVisualization

    if (!visualization) throw new Error('Expected ERC-7730 visualization')
    // One part per contiguous run of literal text, so the escaped braces stay
    // attached to the text between them instead of becoming parts of their own
    expect(visualization.intent.map((item) => item.content || item.type)).toEqual([
      'Stake {ETH}',
      'token'
    ])
  })

  test('does not warn when an ERC-7730 descriptor displays the native transaction value', () => {
    accountOp.calls = [
      {
        to: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84',
        value: ethers.parseEther('0.001'),
        data: '0xa1903eab00000000000000000000000011d00000000000000000000000000000000011d0'
      }
    ]

    const descriptor = {
      display: {
        formats: {
          'submit(address _referral)': {
            intent: 'Stake ETH',
            fields: [
              {
                label: 'Send',
                format: 'amount',
                path: '@.value'
              },
              {
                label: 'Referral',
                path: '#._referral',
                visible: 'never' as const
              }
            ]
          }
        }
      }
    }

    const irCalls = humanizeAccountOp(accountOp, {
      nativeAssetSymbol: 'ETH',
      erc7730Descriptors: {
        0: { descriptor }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization('Stake ETH', [
        {
          content: {
            type: 'single',
            label: 'Send',
            value: getToken(ZeroAddress, 1000000000000000n, 1n)
          }
        }
      ])
    ])
    expect(irCalls[0]!.warnings).toEqual([])
  })

  test('humanizes nested calldata in execute with permit descriptors', async () => {
    const router = '0x111111125421cA6dc452d289314280a0f8842A65'
    const aave = '0x76fb31fb4af56892a25e32cfc43de717950c9278'
    const uni = '0x6fd9d7AD17242c41f7131d257212c54A0e816691'

    accountOp.calls = [
      {
        to: router,
        value: 0n,
        data: '0x5816d7230000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000016000000000000000000000000000000000000000000000000000000000000000f476fb31fb4af56892a25e32cfc43de717950c9278000000000000000000000000d8293ad21678c6f09da139b4b62d38e514a03b78000000000000000000000000111111125421ca6dc452d289314280a0f8842a65ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff000000000000000000000000000000000000000000000000000000006a13cf37000000000000000000000000000000000000000000000000000000000000001c1d4b8b137bc2b190c4cdd763daf3a632def588253947eb17c1f4500633acec530f631e7f60adb923b939e9c581487490c717ac1334618ee2297710ad5fcbd77c000000000000000000000000000000000000000000000000000000000000000000000000000000000000020407ed23790000000000000000000000004c3ccc98c01103be72bcfd29e1d2454c98d1a6e300000000000000000000000076fb31fb4af56892a25e32cfc43de717950c92780000000000000000000000006fd9d7ad17242c41f7131d257212c54a0e8166910000000000000000000000004c3ccc98c01103be72bcfd29e1d2454c98d1a6e3000000000000000000000000d8293ad21678c6f09da139b4b62d38e514a03b78000000000000000000000000000000000000000000000000008b7a659c7c71c20000000000000000000000000000000000000000000000000d8913fd9b88e3c40000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000012000000000000000000000000000000000000000000000000000000000000000b700000000000000000000000000000000000000000000000000009900006b02a00000000000000000000000000000000000000000000000000d77aa671b6577d948c95033806fd9d7ad17242c41f7131d257212c54a0e81669176fb31fb4af56892a25e32cfc43de717950c9278000bb800003c0000111111125421ca6dc452d289314280a0f8842a650020d6bdbf786fd9d7ad17242c41f7131d257212c54a0e816691111111125421ca6dc452d289314280a0f8842a6500000000000000000000000000000000000000000000000000000000000000000000000000ab0003904a82836d'
      }
    ]

    const descriptor = {
      display: {
        formats: {
          'permitAndCall(bytes permit, bytes action)': {
            intent: 'Execute with permit',
            fields: [
              {
                path: 'action',
                label: '',
                format: 'calldata',
                params: { calleePath: '@.to' }
              }
            ]
          },
          'swap(address executor, (address srcToken, address dstToken, address srcReceiver, address dstReceiver, uint256 amount, uint256 minReturnAmount, uint256 flags) desc, bytes data)':
            {
              intent: 'Swap',
              fields: [
                {
                  path: 'desc.amount',
                  label: 'Amount to Send',
                  format: 'tokenAmount',
                  params: { tokenPath: 'desc.srcToken' }
                },
                {
                  path: 'desc.minReturnAmount',
                  label: 'Minimum to Receive',
                  format: 'tokenAmount',
                  params: { tokenPath: 'desc.dstToken' }
                }
              ]
            }
        }
      }
    }

    const irCalls = humanizeAccountOp(
      { ...accountOp, chainId: 10n },
      {
        erc7730Descriptors: {
          0: { descriptor }
        }
      }
    ).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization('Execute with permit', [
        {
          content: {
            type: 'call',
            call: getErc7730Visualization('Swap', [
              {
                content: {
                  type: 'single',
                  label: 'Amount to Send',
                  value: getToken(aave, 39259598598468034n, 10n)
                }
              },
              {
                content: {
                  type: 'single',
                  label: 'Minimum to Receive',
                  value: getToken(uni, 975332774259516356n, 10n)
                }
              }
            ])
          }
        }
      ])
    ])
  })
  test('falls back to local modules for nested Aave calldata that has no ERC-7730 match', async () => {
    const aavePool = '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5'
    const cbBtc = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'
    const aaveInterface = new ethers.Interface([
      'function multicall(bytes[] data)',
      'function setUserEMode(uint8 categoryId)',
      'function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)'
    ])

    const aaveAccountOp: AccountOp = {
      ...accountOp,
      chainId: 8453n,
      calls: [
        {
          to: aavePool,
          value: 0n,
          data: aaveInterface.encodeFunctionData('multicall', [
            [
              aaveInterface.encodeFunctionData('setUserEMode', [10]),
              aaveInterface.encodeFunctionData('supply', [cbBtc, 2838n, accountOp.accountAddr, 0])
            ]
          ])
        }
      ]
    }

    const irCalls = humanizeAccountOp(aaveAccountOp, {
      erc7730Descriptors: {
        0: {
          descriptor: {
            display: {
              formats: {
                'multicall(bytes[] data)': {
                  intent: 'Multicall',
                  fields: [
                    {
                      path: 'data',
                      label: 'Call',
                      format: 'calldata',
                      params: {
                        calleePath: '@.to'
                      },
                      visible: 'always'
                    }
                  ]
                },
                'supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)': {
                  intent: 'Supply',
                  fields: [
                    {
                      path: 'amount',
                      label: 'Amount',
                      format: 'tokenAmount',
                      params: {
                        tokenPath: 'asset'
                      },
                      visible: 'always'
                    }
                  ]
                }
              }
            }
          }
        }
      }
    }).calls

    compareStructuredVisualizations(irCalls, [
      getErc7730Visualization('Multicall', [
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Enable cbBTC stablecoin efficiency mode'),
              getLabel('Category'),
              getText('cbBTC / stablecoins')
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getErc7730Visualization('Supply', [
              {
                content: {
                  type: 'single',
                  label: 'Amount',
                  value: getToken('0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', 2838n, 8453n)
                }
              }
            ])
          }
        }
      ])
    ])

    expect(
      irCalls[0]!.fullVisualization?.fields
        .flatMap(getRowValues)
        .some((visualization) => visualization.content === '0x28530a47')
    ).toBe(false)
  })
  test('humanizes the nested approval from a multicall transaction', async () => {
    const victim = '0x3E1B8F98Ed69C6A97A8540E1D7AeD33FdF4509aA'
    const token = '0x0bF0164D17469241B6E086dA4016DCc54FEAA334'
    const spender = '0x0012b7C5D4310915bB2d58C0b14C72546D320C05'
    const maliciousMulticallAccountOp: AccountOp = {
      ...accountOp,
      accountAddr: victim,
      calls: [
        {
          to: token,
          value: 0n,
          data: '0xac9650d80000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000044095ea7b30000000000000000000000000012b7c5d4310915bb2d58c0b14c72546d320c05ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00000000000000000000000000000000000000000000000000000000'
        }
      ]
    }

    const descriptors = resolveErc7730Descriptors(maliciousMulticallAccountOp, EMPTY_ERC7730_KNOWN)
    const irCalls = humanizeAccountOp(maliciousMulticallAccountOp, {
      erc7730Descriptors: descriptors
    }).calls
    const multicallVisualization = irCalls[0]?.fullVisualization

    expect(descriptors[0]?.path).toBe('built-in/multicall')
    expect(multicallVisualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Multicall' })]
    })
    if (!multicallVisualization) {
      throw new Error('Expected ERC-7730 multicall visualization')
    }

    expect(multicallVisualization.fields).toHaveLength(1)
    expect(getRowLabel(multicallVisualization.fields[0]!)).toBe('')
    expect(multicallVisualization.fields[0]!.content.type).toBe('call')
    expect(getRowCall(multicallVisualization.fields[0]!)).toMatchObject({
      // The embedded approval goes to the token, not to the multicall contract, so it is
      // described by the token's own descriptor - the multicall descriptor only happens to
      // declare a format with the same selector
      intent: [expect.objectContaining({ content: 'Approve' })],
      fields: [
        {
          content: {
            type: 'single',
            label: 'Spender',
            value: { type: 'address', address: spender.toLowerCase() }
          }
        },
        {
          content: {
            type: 'single',
            label: 'Amount',
            value: {
              type: 'token',
              address: token.toLowerCase(),
              value: ethers.MaxUint256
            }
          }
        }
      ]
    })
  })
  test('describes a call embedded in another with the descriptor of the contract it goes to', async () => {
    const router = '0x1111111111111111111111111111111111111111'
    const vault = '0x2222222222222222222222222222222222222222'
    const routerPath = 'registry/test/router.json'
    const vaultPath = 'registry/test/vault.json'
    const routerInterface = new ethers.Interface([
      'function execute(address target, bytes data)',
      'function deposit(uint256 amount)'
    ])
    const embeddedCallAccountOp: AccountOp = {
      ...accountOp,
      chainId: 1n,
      calls: [
        {
          to: router,
          value: 0n,
          data: routerInterface.encodeFunctionData('execute', [
            vault,
            routerInterface.encodeFunctionData('deposit', [1000n])
          ])
        }
      ]
    }
    const registry: Erc7730Registry = {
      calldataIndex: {
        [`eip155:1:${router.toLowerCase()}`]: routerPath,
        [`eip155:1:${vault.toLowerCase()}`]: vaultPath
      },
      eip712Index: {},
      descriptors: {
        [routerPath]: {
          display: {
            formats: {
              'execute(address target, bytes data)': {
                intent: 'Run',
                fields: [
                  {
                    path: 'data',
                    label: 'Call',
                    format: 'calldata',
                    params: { calleePath: 'target' },
                    visible: 'always'
                  }
                ]
              }
            }
          }
        },
        [vaultPath]: {
          display: {
            formats: {
              'deposit(uint256 amount)': {
                intent: 'Deposit',
                fields: [{ path: 'amount', label: 'Amount', visible: 'always' }]
              }
            }
          }
        }
      }
    }

    const descriptors = await getTestErc7730Descriptors(embeddedCallAccountOp, registry)
    const irCalls = humanizeAccountOp(embeddedCallAccountOp, {
      erc7730Descriptors: descriptors
    }).calls

    expect(descriptors[0]?.path).toBe(routerPath)
    // The descriptor of the embedded call is looked up only because the router descriptor declares
    // it, in a later round of the same lookup
    expect(descriptors[0]?.nestedCallDescriptors?.[`eip155:1:${vault.toLowerCase()}`]?.path).toBe(
      vaultPath
    )

    compareStructuredVisualization(
      irCalls[0]!.fullVisualization,
      getErc7730Visualization('Run', [
        {
          content: {
            type: 'call',
            call: getErc7730Visualization('Deposit', [
              { content: { type: 'single', label: 'Amount', value: getText('1000') } }
            ])
          }
        }
      ])
    )
  })
  test('humanizes approval and increase allowance calls nested in a multicall', async () => {
    const token = '0x0bF0164D17469241B6E086dA4016DCc54FEAA334'
    const spender = '0x0012b7C5D4310915bB2d58C0b14C72546D320C05'
    const approvalAmount = 10n ** 18n
    const allowanceIncrease = 10n ** 18n
    const multicallInterface = new ethers.Interface([
      'function multicall(bytes[] data)',
      'function approve(address _spender, uint256 _value)',
      'function increaseAllowance(address spender, uint256 addedValue)'
    ])
    const multicallAccountOp: AccountOp = {
      ...accountOp,
      accountAddr: '0x3E1B8F98Ed69C6A97A8540E1D7AeD33FdF4509aA',
      calls: [
        {
          to: token,
          value: 0n,
          data: multicallInterface.encodeFunctionData('multicall', [
            [
              multicallInterface.encodeFunctionData('approve', [spender, approvalAmount]),
              multicallInterface.encodeFunctionData('increaseAllowance', [
                spender,
                allowanceIncrease
              ])
            ]
          ])
        }
      ]
    }

    const descriptors = resolveErc7730Descriptors(multicallAccountOp, EMPTY_ERC7730_KNOWN)
    const irCalls = humanizeAccountOp(multicallAccountOp, { erc7730Descriptors: descriptors }).calls
    const multicallVisualization = irCalls[0]?.fullVisualization

    expect(multicallVisualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Multicall' })]
    })
    if (!multicallVisualization) {
      throw new Error('Expected ERC-7730 multicall visualization')
    }

    expect(multicallVisualization.fields).toHaveLength(2)
    expect(multicallVisualization.fields.map(getRowLabel)).toEqual(['', ''])
    const approvalVisualization = getRowCall(multicallVisualization.fields[0]!)
    if (!approvalVisualization) {
      throw new Error('Expected a nested ERC-7730 visualization')
    }

    // The approval is described by the token's own descriptor, so it keeps its own rows
    expect(approvalVisualization.intent[0]?.content).toBe('Approve')
    expect(approvalVisualization).toMatchObject({
      fields: [
        {
          content: {
            type: 'single',
            label: 'Spender',
            value: { type: 'address', address: spender.toLowerCase() }
          }
        },
        {
          content: {
            type: 'single',
            label: 'Amount',
            value: {
              type: 'token',
              address: token.toLowerCase(),
              value: approvalAmount
            }
          }
        }
      ]
    })
    // The allowance increase has no descriptor anywhere and falls through to the plain humanizer
    // modules, so its own wording is kept flat on the row instead of being split into rows
    expect(getRowValues(multicallVisualization.fields[1]!)).toMatchObject([
      { type: 'action', content: 'Increase allowance' },
      { type: 'label', content: 'of' },
      { type: 'address', address: spender.toLowerCase() },
      { type: 'label', content: 'with' },
      { type: 'token', address: token.toLowerCase(), value: allowanceIncrease }
    ])
  })
  test('humanizes known protocol calls nested in a multicall', async () => {
    const nativeValue = ethers.parseEther('0.000097814288231747')
    const multicallAccountOp: AccountOp = {
      ...accountOp,
      accountAddr: '0x7547079620B30DA0f76Ff762889a0F8Eed204ff7',
      chainId: 8453n,
      calls: [
        {
          to: '0x03a520b32C04BF3bEEf7BEb72E919cf822Ed34f1',
          value: nativeValue,
          data: '0xac9650d800000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000001e00000000000000000000000000000000000000000000000000000000000000164883164560000000000000000000000004200000000000000000000000000000000000006000000000000000000000000cbb7c0000ab88b473b1f5afd9ef808440eed33bf00000000000000000000000000000000000000000000000000000000000001f4fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffbf082fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffbf65e000000000000000000000000000000000000000000000000000058f629e76d43000000000000000000000000000000000000000000000000000000000000013a00000000000000000000000000000000000000000000000000003a445ea91f0500000000000000000000000000000000000000000000000000000000000000d30000000000000000000000007547079620b30da0f76ff762889a0f8eed204ff7000000000000000000000000000000000000000000000000000000006a6700e500000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000412210e8a00000000000000000000000000000000000000000000000000000000'
        }
      ]
    }

    const descriptors = resolveErc7730Descriptors(multicallAccountOp, EMPTY_ERC7730_KNOWN)
    const irCalls = humanizeAccountOp(multicallAccountOp, {
      erc7730Descriptors: descriptors,
      nativeAssetSymbol: 'ETH'
    }).calls
    const multicallVisualization = irCalls[0]?.fullVisualization

    expect(descriptors[0]?.path).toBe('built-in/multicall')
    expect(multicallVisualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Multicall' })]
    })
    if (!multicallVisualization) {
      throw new Error('Expected ERC-7730 multicall visualization')
    }

    // Neither nested call has a descriptor, so each is humanized by the plain modules and its
    // wording stays flat on its own `call` row
    const nestedActions = multicallVisualization.fields
      .flatMap(getRowValues)
      .filter((visualization) => visualization.type === 'action')

    expect(nestedActions.map((visualization) => visualization.content)).toEqual([
      'Add liquidity',
      'Withdraw'
    ])
    expect(multicallVisualization.fields.at(-1)).toMatchObject({
      content: {
        type: 'single',
        label: 'Send',
        value: expect.objectContaining({ address: ZeroAddress, value: nativeValue })
      }
    })
    expect(irCalls[0]!.warnings).toEqual([
      getWarning('This transaction will send ETH', 'ERC7730_REQUIRES_NATIVE_VALUE')
    ])
    const serializedVisualization = JSON.stringify(multicallVisualization, (_, value) =>
      typeof value === 'bigint' ? value.toString() : value
    )
    expect(serializedVisualization).not.toContain('0x88316456')
    expect(serializedVisualization).not.toContain('0x12210e8a')
  })
  test('humanizes Aave Base eMode categories', async () => {
    const aavePool = '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5'
    const aaveInterface = new ethers.Interface(['function setUserEMode(uint8 categoryId)'])
    const eModeAccountOp: AccountOp = {
      ...accountOp,
      chainId: 8453n,
      calls: [
        {
          to: aavePool,
          value: 0n,
          data: aaveInterface.encodeFunctionData('setUserEMode', [0])
        },
        {
          to: aavePool,
          value: 0n,
          data: aaveInterface.encodeFunctionData('setUserEMode', [1])
        },
        {
          to: aavePool,
          value: 0n,
          data: aaveInterface.encodeFunctionData('setUserEMode', [10])
        }
      ]
    }

    const irCalls = humanizeAccountOp(eModeAccountOp).calls

    compareHumanizerVisualizations(irCalls, [
      [getAction('Disable efficiency mode'), getLabel('Category'), getText('None')],
      [
        getAction('Enable ETH-correlated efficiency mode'),
        getLabel('Category'),
        getText('ETH correlated')
      ],
      [
        getAction('Enable cbBTC stablecoin efficiency mode'),
        getLabel('Category'),
        getText('cbBTC / stablecoins')
      ]
    ])
  })
  test('humanizes a Base Bundler3 multicall with the Bundler3 module, as the bundled descriptor has no formats', async () => {
    const morphoBundler = '0x6BFd8137e702540E7A42B74178A4a49Ba43920C4'
    const generalAdapter = '0xb98c948cfa24072e58935bc004a8a7b376ae746a'
    const baseUsdc = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
    const baseCbBtc = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'
    const owner = '0xd8293ad21678c6f09da139b4b62d38e514a03b78'
    const registryPath = 'registry/morpho/calldata-MorphoBundlerV3.json'
    const iface = new ethers.Interface([
      'function multicall((address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[] bundle)'
    ])
    const marketParams = {
      loanToken: baseUsdc,
      collateralToken: baseCbBtc,
      oracle: '0x663becd10dae6c4a3dcd89f1d76c1174199639b9',
      irm: '0x46415998764c29ab2a25cbea6254146d50d22687',
      lltv: 86145408065551n
    } as const
    const morphoAccountOp: AccountOp = {
      ...accountOp,
      accountAddr: owner,
      chainId: 8453n,
      calls: [
        {
          to: morphoBundler,
          value: 0n,
          data: iface.encodeFunctionData('multicall', [
            [
              {
                to: generalAdapter,
                data: encodeFunctionData({
                  abi: erc20TransferFromAbi,
                  args: [baseUsdc, generalAdapter, 2n]
                }),
                value: 0n,
                skipRevert: false,
                callbackHash: ethers.ZeroHash
              },
              {
                to: generalAdapter,
                data: encodeFunctionData({
                  abi: morphoRepayAbi,
                  args: [marketParams, 0n, 220292767985000000n, 10n ** 27n, owner, '0x']
                }),
                value: 0n,
                skipRevert: false,
                callbackHash: ethers.ZeroHash
              },
              {
                to: generalAdapter,
                data: encodeFunctionData({
                  abi: morphoWithdrawCollateralAbi,
                  args: [marketParams, 2n, owner]
                }),
                value: 0n,
                skipRevert: false,
                callbackHash: ethers.ZeroHash
              },
              {
                to: generalAdapter,
                data: encodeFunctionData({
                  abi: erc20TransferAbi,
                  args: [baseUsdc, owner, ethers.MaxUint256]
                }),
                value: 0n,
                skipRevert: false,
                callbackHash: ethers.ZeroHash
              },
              {
                to: generalAdapter,
                data: encodeFunctionData({
                  abi: erc20TransferAbi,
                  args: [baseCbBtc, owner, ethers.MaxUint256]
                }),
                value: 0n,
                skipRevert: false,
                callbackHash: ethers.ZeroHash
              }
            ]
          ])
        }
      ]
    }
    const descriptors = await getTestErc7730Descriptors(morphoAccountOp, BUNDLED_ERC7730_REGISTRY)
    const { calls: irCalls, usedErc7730 } = humanizeAccountOp(morphoAccountOp, {
      erc7730Descriptors: descriptors
    })

    expect(descriptors[0]?.path).toBe(`ambire-change/${registryPath}`)
    expect(usedErc7730).toBe(false)
    const visualization = irCalls[0]!.fullVisualization
    expect(visualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Run Morpho actions' })]
    })
    if (!visualization) throw new Error('Expected the Bundler3 module visualization')

    expect(visualization.fields).toHaveLength(5)
    expect(visualization.fields.every((row) => row.content.type === 'call')).toBe(true)
    expect(
      visualization.fields.map(
        (row) => getRowValues(row).find((value) => value.type === 'action')?.content
      )
    ).toEqual(['Transfer', 'Repay', 'Withdraw', 'Transfer', 'Transfer'])
    expect(
      visualization.fields.map((row) => getRowValues(row).find((value) => value.type === 'token'))
    ).toEqual([
      expect.objectContaining({ address: baseUsdc, value: 2n }),
      expect.objectContaining({ address: baseUsdc, value: 220292767985000000n }),
      expect.objectContaining({ address: baseCbBtc, value: 2n }),
      expect.objectContaining({ address: baseUsdc, value: ethers.MaxUint256 }),
      expect.objectContaining({ address: baseCbBtc, value: ethers.MaxUint256 })
    ])
    expect(visualization.fields.flatMap(getRowValues).some((value) => value.type === 'text')).toBe(
      false
    )
    expect(
      visualization.fields
        .flatMap(getRowValues)
        .some((value) =>
          ['0xd96ca0b9', '0x4d5fcf68', '0x1af3bbc6', '0x3790767d'].includes(value.content || '')
        )
    ).toBe(false)
  })

  test('humanizes Morpho PublicAllocator reallocateTo in a mainnet Bundler3 multicall', async () => {
    const morphoBundler = '0x6566194141eefa99Af43Bb5Aa71460Ca2Dc90245'
    const publicAllocator = '0xfd32fA2ca22c76dD6E550706Ad913FC6CE91c75D'
    const vault = '0xbeef01735c132ada46aa9aa4c54623caa92a64cb'
    const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
    const wbtc = '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599'
    const supplyMarketParams = {
      loanToken: usdc,
      collateralToken: wbtc,
      oracle: '0xf1561bc4b3d1ba49053986fb9ee88d4fe22d0cf4',
      irm: '0x870ac11d48b15db9a138cf899d20f13f79ba00bc',
      lltv: 86145408065551n
    } as const
    const withdrawalMarketParams = {
      ...supplyMarketParams,
      collateralToken: '0xdddd770badd886df3864029e4b377b5f6a2b6b83'
    } as const
    const iface = new ethers.Interface([
      'function multicall((address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[] bundle)'
    ])
    const morphoAccountOp: AccountOp = {
      ...accountOp,
      chainId: 1n,
      calls: [
        {
          to: morphoBundler,
          value: 0n,
          data: iface.encodeFunctionData('multicall', [
            [
              {
                to: publicAllocator,
                data: encodeFunctionData({
                  abi: publicAllocatorReallocateToAbi,
                  args: [
                    vault,
                    [{ marketParams: withdrawalMarketParams, amount: 1000000n }],
                    supplyMarketParams
                  ]
                }),
                value: 0n,
                skipRevert: false,
                callbackHash: ethers.ZeroHash
              }
            ]
          ])
        }
      ]
    }
    const descriptors = await getTestErc7730Descriptors(morphoAccountOp, BUNDLED_ERC7730_REGISTRY)
    const { calls: irCalls, usedErc7730 } = humanizeAccountOp(morphoAccountOp, {
      erc7730Descriptors: descriptors
    })
    expect(usedErc7730).toBe(false)
    const visualization = irCalls[0]!.fullVisualization

    expect(visualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Run Morpho actions' })]
    })
    if (!visualization) throw new Error('Expected the Bundler3 module visualization')

    expect(visualization.fields).toHaveLength(1)
    expect(visualization.fields[0]!.content.type).toBe('call')
    expect(
      getRowValues(visualization.fields[0]!).find((value) => value.type === 'action')?.content
    ).toBe('Reallocate liquidity')
    expect(getRowValues(visualization.fields[0]!)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'label', content: 'To vault' }),
        expect.objectContaining({ type: 'address', address: vault })
      ])
    )
    expect(
      getRowValues(visualization.fields[0]!).some((value) =>
        ['0x833947fd', 'reallocateTo'].includes(value.content || '')
      )
    ).toBe(false)
  })

  test('humanizes a Bundler3 multicall embedded in another descriptor with the Bundler3 module and keeps its warnings', async () => {
    const morphoBundler = '0x6566194141eefa99Af43Bb5Aa71460Ca2Dc90245'
    const generalAdapter = '0x4a6c312ec70e8747a587ee860a0353cd42be0ae0'
    const executor = '0x00000000000000000000000000000000000e0ec0'
    const otherReceiver = '0x000000000000000000000000000000000000dEaD'
    const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
    const executorPath = 'registry/test/calldata-Executor.json'
    const bundler3Path = 'ambire-change/registry/morpho/calldata-MorphoBundlerV3.json'
    const marketParams = {
      loanToken: usdc,
      collateralToken: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599',
      oracle: '0x0000000000000000000000000000000000000001',
      irm: '0x0000000000000000000000000000000000000002',
      lltv: 86145408065551n
    } as const
    const multicallData = new ethers.Interface([
      'function multicall((address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[] bundle)'
    ]).encodeFunctionData('multicall', [
      [
        {
          to: generalAdapter,
          data: encodeFunctionData({
            abi: morphoBorrowAbi,
            args: [marketParams, 10n ** 6n, 0n, 0n, otherReceiver]
          }),
          value: 0n,
          skipRevert: false,
          callbackHash: ethers.ZeroHash
        }
      ]
    ])
    const executorAccountOp: AccountOp = {
      ...accountOp,
      chainId: 1n,
      calls: [
        {
          to: executor,
          value: 0n,
          data: new ethers.Interface([
            'function execute(address target, bytes data)'
          ]).encodeFunctionData('execute', [morphoBundler, multicallData])
        }
      ]
    }
    // a made-up contract whose descriptor embeds a call, next to the bundled Bundler3 descriptor
    const registry: Erc7730Registry = {
      calldataIndex: {
        [`eip155:1:${executor}`]: executorPath,
        [`eip155:1:${morphoBundler.toLowerCase()}`]: bundler3Path
      },
      eip712Index: {},
      descriptors: {
        [executorPath]: {
          display: {
            formats: {
              'execute(address target, bytes data)': {
                intent: 'Execute',
                fields: [
                  {
                    path: 'data',
                    label: 'Call',
                    format: 'calldata',
                    params: { calleePath: 'target' }
                  }
                ]
              }
            }
          }
        },
        [bundler3Path]: BUNDLED_ERC7730_REGISTRY.descriptors[bundler3Path]
      }
    }

    const descriptors = await getTestErc7730Descriptors(executorAccountOp, registry)
    const { calls: irCalls, usedErc7730 } = humanizeAccountOp(executorAccountOp, {
      erc7730Descriptors: descriptors
    })

    expect(usedErc7730).toBe(true)
    const [bundleRow] = irCalls[0]!.fullVisualization!.fields
    if (bundleRow?.content.type !== 'call') throw new Error('Expected the embedded bundle row')
    const bundle = bundleRow.content.call
    expect(bundle.intent).toEqual([expect.objectContaining({ content: 'Run Morpho actions' })])
    expect(bundle.fields).toHaveLength(1)
    expect(getRowValues(bundle.fields[0]!)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'action', content: 'Borrow' }),
        expect.objectContaining({ type: 'token', address: usdc, value: 10n ** 6n }),
        expect.objectContaining({ type: 'address', address: otherReceiver.toLowerCase() })
      ])
    )
    expect(irCalls[0]!.warnings?.map((warning) => warning.code)).toContain('Morpho_diff_addr')
  })

  test('uses standard ERC-7730 approval descriptors in a Permit2 + Universal Router batch', async () => {
    const baseCbBtc = '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf'
    const permit2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
    const universalRouter = '0xFdf682F51FE81Aa4898F0AE2163d8A55c127fbC7'
    const nativeValue = ethers.parseEther('0.00001')
    const batchAccountOp: AccountOp = {
      ...accountOp,
      chainId: 8453n,
      calls: [
        {
          to: baseCbBtc,
          value: nativeValue,
          data: '0x095ea7b3000000000000000000000000000000000022d473030f116ddee9f6b43ac78ba3ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'
        },
        {
          to: permit2,
          value: nativeValue,
          data: '0x87517c45000000000000000000000000cbb7c0000ab88b473b1f5afd9ef808440eed33bf000000000000000000000000fdf682f51fe81aa4898f0ae2163d8a55c127fbc7000000000000000000000000ffffffffffffffffffffffffffffffffffffffff000000000000000000000000000000000000000000000000000000006a2c1c44'
        },
        {
          to: universalRouter,
          value: 0n,
          data: '0x3593564c000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000a0000000000000000000000000000000000000000000000000000000006a04964d00000000000000000000000000000000000000000000000000000000000000011000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000800000000000000000000000000000000000000000000000000000000000000003070b0e000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000030000000000000000000000000000000000000000000000000000000000000060000000000000000000000000000000000000000000000000000000000000026000000000000000000000000000000000000000000000000000000000000002e000000000000000000000000000000000000000000000000000000000000001e00000000000000000000000000000000000000000000000000000000000000020000000000000000000000000cbb7c0000ab88b473b1f5afd9ef808440eed33bf00000000000000000000000000000000000000000000000000000000000000a000000000000000000000000000000000000000000000000000000000000001a000000000000000000000000000000000000000000000000000000000000009bb00000000000000000000000000000000000000000000000000000000001d84ef00000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000020000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda0291300000000000000000000000000000000000000000000000000000000000001f4000000000000000000000000000000000000000000000000000000000000000a000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000a0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000060000000000000000000000000cbb7c0000ab88b473b1f5afd9ef808440eed33bf000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000060000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda02913000000000000000000000000d8293ad21678c6f09da139b4b62d38e514a03b780000000000000000000000000000000000000000000000000000000000000000756e697800000000000c'
        }
      ]
    }
    const descriptors = resolveErc7730Descriptors(batchAccountOp, EMPTY_ERC7730_KNOWN)
    const irCalls = humanizeAccountOp(batchAccountOp, {
      erc7730Descriptors: descriptors,
      nativeAssetSymbol: 'ETH'
    }).calls

    expect(Object.keys(descriptors)).toEqual(['0', '1'])
    expect(irCalls[0]!.fullVisualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Approve' })],
      fields: [
        { content: { label: 'Spender' } },
        { content: { label: 'Amount' } },
        {
          content: {
            type: 'single',
            label: 'Send',
            value: expect.objectContaining({ address: ZeroAddress, value: nativeValue })
          }
        }
      ]
    })
    // both approvals in this batch are for the maximum amount, and the modules that found them
    // keep their warnings even though the ERC-7730 descriptors replaced the visualization
    expect(irCalls[0]!.warnings).toEqual([
      getUnlimitedApprovalWarning(permit2),
      getWarning('This transaction will send ETH', 'ERC7730_REQUIRES_NATIVE_VALUE')
    ])
    expect(irCalls[1]!.fullVisualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Approve' })],
      fields: [
        { content: { label: 'Spender' } },
        { content: { label: 'Amount' } },
        { content: { label: 'Approval expires' } },
        {
          content: {
            type: 'single',
            label: 'Send',
            value: expect.objectContaining({ address: ZeroAddress, value: nativeValue })
          }
        }
      ]
    })
    expect(irCalls[1]!.warnings).toEqual([
      getUnlimitedApprovalWarning(universalRouter),
      getWarning('This transaction will send ETH', 'ERC7730_REQUIRES_NATIVE_VALUE')
    ])
    expect(irCalls[2]!.fullVisualization?.intent[0]).toMatchObject({
      type: 'action',
      content: 'Swap'
    })
  })

  test('names the token of an unlimited approval that the bundled registry describes', async () => {
    const usdc = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
    const permit2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
    const spender = '0x46705dfff24256421a05d056c29e81bdc09723b8'
    const maxUint160 = 2n ** 160n - 1n
    const permit2AccountOp: AccountOp = {
      ...accountOp,
      chainId: 8453n,
      calls: [
        {
          to: permit2,
          value: 0n,
          data: new ethers.Interface([
            'function approve(address token, address spender, uint160 amount, uint48 expiration)'
          ]).encodeFunctionData('approve', [usdc, spender, maxUint160, 1781335603])
        }
      ]
    }
    const descriptors = await getTestErc7730Descriptors(permit2AccountOp, BUNDLED_ERC7730_REGISTRY)
    const [irCall] = humanizeAccountOp(permit2AccountOp, {
      erc7730Descriptors: descriptors
    }).calls

    expect(descriptors[0]?.path).toBe('registry/uniswap/calldata-Permit2.json')
    expect(irCall!.fullVisualization?.fields[1]).toMatchObject({
      content: {
        type: 'single',
        label: 'Amount',
        value: { type: 'token', address: usdc, value: maxUint160, chainId: 8453n }
      }
    })
    expect(irCall!.warnings).toEqual([getUnlimitedApprovalWarning(spender)])
  })

  test('uses revoke wording for standard ERC-7730 ERC-20 approvals with a zero amount', async () => {
    const usdt = '0xdac17f958d2ee523a2206206994597c13d831ec7'
    const spender = '0x46705dfff24256421a05d056c29e81bdc09723b8'
    const revokeApprovalAccountOp: AccountOp = {
      ...accountOp,
      chainId: 1n,
      calls: [
        {
          to: usdt,
          value: 0n,
          data: '0x095ea7b300000000000000000000000046705dfff24256421a05d056c29e81bdc09723b80000000000000000000000000000000000000000000000000000000000000000'
        }
      ]
    }
    const descriptors = resolveErc7730Descriptors(revokeApprovalAccountOp, EMPTY_ERC7730_KNOWN)
    const irCalls = humanizeAccountOp(revokeApprovalAccountOp, {
      erc7730Descriptors: descriptors
    }).calls

    expect(descriptors[0]?.path).toBe('built-in/erc20-revoke-approval')
    compareStructuredVisualization(
      irCalls[0]!.fullVisualization,
      getErc7730Visualization('Revoke approval', [
        { content: { type: 'single', label: 'Spender', value: getAddressVisualization(spender) } },
        { content: { type: 'single', label: 'Amount', value: getToken(usdt, 0n, 1n) } }
      ])
    )
    expect(irCalls[0]!.warnings).toEqual([])
  })

  test('keeps revoke wording for a zero USDT approval when its registry descriptor says approve', async () => {
    const usdt = '0xdac17f958d2ee523a2206206994597c13d831ec7'
    const aggregationRouterV6 = '0x111111125421ca6dc452d289314280a0f8842a65'
    const registryPath = 'registry/tether/calldata-usdt.json'
    const revokeApprovalAccountOp: AccountOp = {
      ...accountOp,
      chainId: 1n,
      calls: [
        {
          to: usdt,
          value: 0n,
          data: '0x095ea7b3000000000000000000000000111111125421ca6dc452d289314280a0f8842a650000000000000000000000000000000000000000000000000000000000000000'
        }
      ]
    }
    const registry: Erc7730Registry = {
      calldataIndex: {
        [`eip155:1:${usdt}`]: registryPath
      },
      eip712Index: {},
      descriptors: {
        [registryPath]: {
          display: {
            formats: {
              'approve(address _spender, uint256 _value)': {
                intent: 'Approve',
                fields: [
                  {
                    path: '#._spender',
                    label: 'Spender',
                    format: 'addressName',
                    visible: 'always'
                  },
                  {
                    path: '#._value',
                    label: 'Amount',
                    format: 'tokenAmount',
                    params: { tokenPath: '@.to' },
                    visible: 'always'
                  }
                ]
              }
            }
          }
        }
      }
    }

    const descriptors = await getTestErc7730Descriptors(revokeApprovalAccountOp, registry)
    const irCalls = humanizeAccountOp(revokeApprovalAccountOp, {
      erc7730Descriptors: descriptors
    }).calls

    expect(descriptors[0]?.path).toBe(registryPath)
    compareStructuredVisualization(
      irCalls[0]!.fullVisualization,
      getErc7730Visualization('Revoke approval', [
        {
          content: {
            type: 'single',
            label: 'Spender',
            value: getAddressVisualization(aggregationRouterV6)
          }
        },
        { content: { type: 'single', label: 'Amount', value: getToken(usdt, 0n, 1n) } }
      ])
    )
    expect(irCalls[0]!.warnings).toEqual([])
  })

  test('uses revoke wording for standard ERC-7730 Permit2 approvals with a zero amount', async () => {
    const baseCbBtc = '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf'
    const permit2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
    const universalRouter = '0xFdf682F51FE81Aa4898F0AE2163d8A55c127fbC7'
    const permit2ApproveInterface = new ethers.Interface([
      'function approve(address token, address spender, uint160 amount, uint48 expiration)'
    ])
    const revokePermitAccountOp: AccountOp = {
      ...accountOp,
      chainId: 8453n,
      calls: [
        {
          to: permit2,
          value: 0n,
          data: permit2ApproveInterface.encodeFunctionData('approve', [
            baseCbBtc,
            universalRouter,
            0n,
            0x6a2c1c44n
          ])
        }
      ]
    }
    const descriptors = resolveErc7730Descriptors(revokePermitAccountOp, EMPTY_ERC7730_KNOWN)
    const irCalls = humanizeAccountOp(revokePermitAccountOp, {
      erc7730Descriptors: descriptors
    }).calls

    expect(descriptors[0]?.path).toBe('built-in/permit2-revoke-approval')
    expect(irCalls[0]!.fullVisualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Revoke approval' })],
      fields: [
        {
          content: {
            type: 'single',
            label: 'Spender',
            value: expect.objectContaining({ address: universalRouter.toLowerCase() })
          }
        },
        {
          content: {
            type: 'single',
            label: 'Amount',
            value: expect.objectContaining({ address: baseCbBtc.toLowerCase(), value: 0n })
          }
        },
        { content: { label: 'Approval expires' } }
      ]
    })
    expect(irCalls[0]!.warnings).toEqual([])
  })

  test('uses the standard ERC-7730 transfer descriptor for ERC-20 transfers', async () => {
    const usdt = '0xdac17f958d2ee523a2206206994597c13d831ec7'
    const recipient = '0x46705dfff24256421a05d056c29e81bdc09723b8'
    const transferAccountOp: AccountOp = {
      ...accountOp,
      chainId: 1n,
      calls: [
        {
          to: usdt,
          value: 0n,
          data: '0xa9059cbb00000000000000000000000046705dfff24256421a05d056c29e81bdc09723b8000000000000000000000000000000000000000000000000000000003b9aca00'
        }
      ]
    }
    const descriptors = resolveErc7730Descriptors(transferAccountOp, EMPTY_ERC7730_KNOWN)
    const irCalls = humanizeAccountOp(transferAccountOp, { erc7730Descriptors: descriptors }).calls

    expect(Object.keys(descriptors)).toEqual(['0'])
    compareStructuredVisualization(
      irCalls[0]!.fullVisualization,
      getErc7730Visualization('Send', [
        { content: { type: 'single', label: 'Amount', value: getToken(usdt, 1000000000n, 1n) } },
        { content: { type: 'single', label: 'To', value: getAddressVisualization(recipient) } }
      ])
    )
  })

  test('keeps the standard ERC-20 transfer descriptor for WETH when a registry descriptor exists', async () => {
    const recipient = '0x46705dfff24256421a05d056c29e81bdc09723b8'
    const wethRegistryPath = 'registry/weth/calldata-weth.json'
    const transferAccountOp: AccountOp = {
      ...accountOp,
      chainId: 1n,
      calls: [
        {
          to: WETH_ADDRESS,
          value: 0n,
          data: '0xa9059cbb00000000000000000000000046705dfff24256421a05d056c29e81bdc09723b8000000000000000000000000000000000000000000000000000000003b9aca00'
        }
      ]
    }
    const registry: Erc7730Registry = {
      calldataIndex: {
        [`eip155:1:${WETH_ADDRESS}`]: wethRegistryPath
      },
      eip712Index: {},
      descriptors: {
        [wethRegistryPath]: {
          display: {
            formats: {
              'deposit()': {
                intent: 'Wrap',
                fields: [
                  {
                    path: '@.value',
                    label: 'Amount',
                    format: 'amount'
                  }
                ]
              }
            }
          }
        }
      }
    }

    const descriptors = await getTestErc7730Descriptors(transferAccountOp, registry)
    const irCalls = humanizeAccountOp(transferAccountOp, { erc7730Descriptors: descriptors }).calls

    expect(Object.keys(descriptors)).toEqual(['0'])
    compareStructuredVisualization(
      irCalls[0]!.fullVisualization,
      getErc7730Visualization('Send', [
        {
          content: {
            type: 'single',
            label: 'Amount',
            value: getToken(WETH_ADDRESS, 1000000000n, 1n)
          }
        },
        { content: { type: 'single', label: 'To', value: getAddressVisualization(recipient) } }
      ])
    )
  })

  test('uses the registry descriptor of the called contract and shows the value the call sends', async () => {
    const nativeValue = ethers.parseEther('0.00001')
    const call = {
      ...transactions.erc20[1]!,
      value: nativeValue
    }
    const registryPath = 'registry/test/calldata-approval.json'
    const registryAccountOp: AccountOp = {
      ...accountOp,
      chainId: 1n,
      calls: [call]
    }
    const registry: Erc7730Registry = {
      calldataIndex: {
        [`eip155:1:${call.to.toLowerCase()}`]: registryPath
      },
      eip712Index: {},
      descriptors: {
        [registryPath]: {
          display: {
            formats: {
              'approve(address _spender, uint256 _value)': {
                intent: 'Authorize from the registry',
                fields: [
                  {
                    path: '#._spender',
                    label: 'Spender',
                    format: 'addressName',
                    visible: 'always'
                  },
                  {
                    path: '#._value',
                    label: 'Amount allowance',
                    format: 'tokenAmount',
                    params: { tokenPath: '@.to' },
                    visible: 'always'
                  }
                ]
              }
            }
          }
        }
      }
    }

    const descriptors = await getTestErc7730Descriptors(registryAccountOp, registry)
    const irCalls = humanizeAccountOp(registryAccountOp, { erc7730Descriptors: descriptors }).calls

    expect(descriptors[0]?.path).toBe(registryPath)
    compareStructuredVisualization(
      irCalls[0]!.fullVisualization,
      getErc7730Visualization('Authorize from the registry', [
        {
          content: {
            type: 'single',
            label: 'Spender',
            value: getAddressVisualization('0x46705dfff24256421a05d056c29e81bdc09723b8')
          }
        },
        {
          content: {
            type: 'single',
            label: 'Amount allowance',
            value: getToken('0xdac17f958d2ee523a2206206994597c13d831ec7', 1000000000n, 1n)
          }
        },
        {
          content: { type: 'single', label: 'Send', value: getToken(ZeroAddress, nativeValue, 1n) }
        }
      ])
    )
  })

  test('falls back to the built-in calldata descriptor when the registry descriptor is missing', async () => {
    const { restore } = suppressConsole()
    const call = transactions.erc20[1]!
    const fallbackAccountOp: AccountOp = {
      ...accountOp,
      chainId: 1n,
      calls: [call]
    }
    const registry: Erc7730Registry = {
      calldataIndex: {
        [`eip155:1:${call.to.toLowerCase()}`]: 'registry/test/missing.json'
      },
      eip712Index: {},
      descriptors: {}
    }

    try {
      const descriptors = await getTestErc7730Descriptors(fallbackAccountOp, registry)
      expect(Object.keys(descriptors)).toEqual(['0'])
      expect(descriptors[0]?.path).toBe('built-in/erc20-approve')
      expect(getTestErc7730Errors(registry)).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('resolves Safe execTransaction through the Safe singleton and humanizes inner calls only', async () => {
    const safeProxy = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
    const safeSingleton = '0x29fcb43b46531bca003ddc8fcb67ffe91900c762'
    const multiSend = '0x9641d764fc13c8b624c04430c7356c1c7c8102e2'
    const tokenAddress = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'
    const spender = '0xc92e8bdf79f0507f65a392b0ab4667716bfe0110'
    const multiSendData =
      '0x8d80ff0a0000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000019200cbb7c0000ab88b473b1f5afd9ef808440eed33bf00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000044095ea7b3000000000000000000000000c92e8bdf79f0507f65a392b0ab4667716bfe011000000000000000000000000000000000000000000000000000000000000005ea009008d19f58aabd9ed0d60971565aa8510560ab41000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000a4ec6cb13f000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000038cc9abd7869bc44faf6552057bc09b84f0d691eb0b0e484600012cca91d529763714fd3db837e72bd49b8eda02b8f4d53dfdde5ce6a11965300000000000000000000000000000000'
    const execTransactionData = new ethers.Interface(execTransactionAbi).encodeFunctionData(
      'execTransaction',
      [multiSend, 0, multiSendData, 1, 0, 0, 0, ZeroAddress, ZeroAddress, '0x']
    )
    const safeExecAccountOp: AccountOp = {
      ...accountOp,
      chainId: 8453n,
      calls: [
        {
          to: safeProxy,
          value: 0n,
          data: execTransactionData
        }
      ]
    }
    const provider = {
      getCode: jest.fn(async () => SAFE_PROXY_V1_4_1_RUNTIME_CODE),
      getStorage: jest.fn(async (address: string) => {
        expect(address.toLowerCase()).toBe(safeProxy)

        return ethers.zeroPadValue(safeSingleton, 32)
      })
    }
    const descriptorPath = 'registry/safe/calldata-SafeL2-1.4.1.json'
    const registry: Erc7730Registry = {
      calldataIndex: {
        [`eip155:8453:${safeSingleton}`]: descriptorPath
      },
      eip712Index: {},
      descriptors: {
        [descriptorPath]: {
          display: {
            formats: {}
          }
        }
      }
    }

    const descriptors = await getTestErc7730Descriptors(
      safeExecAccountOp,
      registry,
      provider as any
    )
    const irCalls = humanizeAccountOp(safeExecAccountOp, { erc7730Descriptors: descriptors }).calls

    expect(provider.getStorage).toHaveBeenCalledTimes(1)
    expect(descriptors[0]?.innerCalls).toHaveLength(2)
    compareStructuredVisualization(
      irCalls[0]!.fullVisualization,
      getErc7730Visualization('Execute a Safe{Wallet} Transaction', [
        {
          content: {
            type: 'single',
            label: 'Safe',
            value: getAddressVisualization('0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce')
          }
        },
        {
          content: {
            type: 'call',
            call: getErc7730Visualization('Approve', [
              {
                content: {
                  type: 'single',
                  label: 'Spender',
                  value: getAddressVisualization(spender)
                }
              },
              {
                content: {
                  type: 'single',
                  label: 'Amount',
                  value: getToken(tokenAddress, 1514n, 8453n)
                }
              }
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Pre-sign CowSwap order'),
              getLabel('with order ID 0xcc9abd...119653'),
              getDeadline(1779537491n)
            ])
          }
        }
      ])
    )
  })

  // Regression test for Attack A from the leaked safe-poc.html on the AccountOp/tx path (a
  // broadcast execTransaction call resolved through the Safe singleton, not a signed EIP-712
  // message). baseGas/gasPrice/gasToken/refundReceiver are static execTransaction fields, decoded
  // directly from call.data by getExecTransactionGasRefund (erc7730/humanize.ts) - the "Gas
  // refund to" row and warning must appear even though the resolved descriptor's own `formats`
  // never mention them (they only ever describe the inner Safe singleton calls, not the outer
  // execTransaction wrapper).
  test('shows the gas refund receiver and amount for a broadcast execTransaction call', async () => {
    const safeProxy = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
    const safeSingleton = '0x29fcb43b46531bca003ddc8fcb67ffe91900c762'
    const multiSend = '0x9641d764fc13c8b624c04430c7356c1c7c8102e2'
    const tokenAddress = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'
    const spender = '0xc92e8bdf79f0507f65a392b0ab4667716bfe0110'
    const refundReceiver = getAddress('0x1234567890123456789012345678901234567890')
    const gasToken = getAddress('0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf')
    const multiSendData =
      '0x8d80ff0a0000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000019200cbb7c0000ab88b473b1f5afd9ef808440eed33bf00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000044095ea7b3000000000000000000000000c92e8bdf79f0507f65a392b0ab4667716bfe011000000000000000000000000000000000000000000000000000000000000005ea009008d19f58aabd9ed0d60971565aa8510560ab41000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000a4ec6cb13f000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000038cc9abd7869bc44faf6552057bc09b84f0d691eb0b0e484600012cca91d529763714fd3db837e72bd49b8eda02b8f4d53dfdde5ce6a11965300000000000000000000000000000000'
    const execTransactionData = new ethers.Interface(execTransactionAbi).encodeFunctionData(
      'execTransaction',
      [multiSend, 0, multiSendData, 1, 0, 500000, 1, gasToken, refundReceiver, '0x']
    )
    const safeExecAccountOp: AccountOp = {
      ...accountOp,
      chainId: 8453n,
      calls: [
        {
          to: safeProxy,
          value: 0n,
          data: execTransactionData
        }
      ]
    }
    const provider = {
      getCode: jest.fn(async () => SAFE_PROXY_V1_4_1_RUNTIME_CODE),
      getStorage: jest.fn(async () => ethers.zeroPadValue(safeSingleton, 32))
    }
    const descriptorPath = 'registry/safe/calldata-SafeL2-1.4.1.json'
    const registry: Erc7730Registry = {
      calldataIndex: { [`eip155:8453:${safeSingleton}`]: descriptorPath },
      eip712Index: {},
      descriptors: { [descriptorPath]: { display: { formats: {} } } }
    }

    const descriptors = await getTestErc7730Descriptors(safeExecAccountOp, registry, provider)
    const irCalls = humanizeAccountOp(safeExecAccountOp, { erc7730Descriptors: descriptors }).calls

    compareStructuredVisualization(
      irCalls[0]!.fullVisualization,
      getErc7730Visualization('Execute a Safe{Wallet} Transaction', [
        { content: { type: 'single', label: 'Safe', value: getAddressVisualization(safeProxy) } },
        {
          content: {
            type: 'call',
            call: getErc7730Visualization('Approve', [
              {
                content: {
                  type: 'single',
                  label: 'Spender',
                  value: getAddressVisualization(spender)
                }
              },
              {
                content: {
                  type: 'single',
                  label: 'Amount',
                  value: getToken(tokenAddress, 1514n, 8453n)
                }
              }
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Pre-sign CowSwap order'),
              getLabel('with order ID 0xcc9abd...119653'),
              getDeadline(1779537491n)
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getLabel('Gas refund to'),
              getAddressVisualization(refundReceiver),
              getToken(gasToken, 500000n)
            ])
          }
        }
      ])
    )
    expect(irCalls[0]?.warnings).toEqual(
      expect.arrayContaining([
        getWarning(
          'This transaction also sends a separate payment to the address below as a "gas refund", on top of what is shown above. Only proceed if you expect this',
          'SAFE{WALLET}_GAS_REFUND',
          undefined,
          refundReceiver
        )
      ])
    )
  })

  test('humanizes a Safe execTransaction reject call with ERC-7730', async () => {
    const safeProxy = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
    const safeSingleton = '0x29fcb43b46531bca003ddc8fcb67ffe91900c762'
    const safeExecAccountOp: AccountOp = {
      ...accountOp,
      chainId: 8453n,
      calls: [
        {
          to: safeProxy,
          value: 0n,
          data: '0x6a761202000000000000000000000000714fd3db837e72bd49b8eda02b8f4d53dfdde5ce000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001400000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000160000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000829829d2364ba9c5fc4e5dae8915dc34bcfe2c6f3198d5d616cc3163362339f1c729972967c47cb4a0fc74a996e3e431628e43e6838c821a7c933dff90a31656771c000000000000000000000000E691cDAbc7dC1CD2138e21F75caF0bd048696133000000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000'
        }
      ]
    }
    const provider = {
      getCode: jest.fn(async () => SAFE_PROXY_V1_4_1_RUNTIME_CODE),
      getStorage: jest.fn(async (address: string) => {
        expect(address.toLowerCase()).toBe(safeProxy)

        return ethers.zeroPadValue(safeSingleton, 32)
      })
    }
    const descriptorPath = 'registry/safe/calldata-SafeL2-1.4.1.json'
    const registry: Erc7730Registry = {
      calldataIndex: {
        [`eip155:8453:${safeSingleton}`]: descriptorPath
      },
      eip712Index: {},
      descriptors: {
        [descriptorPath]: {
          display: {
            formats: {}
          }
        }
      }
    }

    const descriptors = await getTestErc7730Descriptors(
      safeExecAccountOp,
      registry,
      provider as any
    )
    const irCalls = humanizeAccountOp(safeExecAccountOp, { erc7730Descriptors: descriptors }).calls

    expect(provider.getStorage).toHaveBeenCalledTimes(1)
    expect(descriptors[0]?.innerCalls).toHaveLength(1)
    expect(irCalls[0]!.fullVisualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Execute a Safe{Wallet} Transaction' })],
      fields: [
        {
          content: {
            type: 'single',
            label: 'Safe',
            value: expect.objectContaining({
              type: 'address',
              address: safeProxy
            })
          }
        },
        {
          content: {
            type: 'call',
            call: expect.objectContaining({
              intent: [
                expect.objectContaining({ type: 'action', content: 'Cancel' }),
                expect.objectContaining({ type: 'label', content: 'currently queued transaction' })
              ]
            })
          }
        }
      ]
    })
  })

  test('keeps the Safe delegatecall warning after ERC-7730 execTransaction humanization', () => {
    const safeProxy = '0x043faB48aCC3DD066fcf33cA3e3f2E2Ba5be9018'
    const recipeExecutor = '0xc91305DdE651c899EF8eE1D0C33E7dab1B5ABF0D'
    const execTransactionData = new ethers.Interface(execTransactionAbi).encodeFunctionData(
      'execTransaction',
      [recipeExecutor, 0, '0x0c2c8750', 1, 0, 0, 0, ZeroAddress, ZeroAddress, '0x']
    )
    const safeExecAccountOp: AccountOp = {
      ...accountOp,
      chainId: 8453n,
      calls: [
        {
          to: safeProxy,
          value: 0n,
          data: execTransactionData
        }
      ]
    }
    const irCalls = humanizeAccountOp(safeExecAccountOp, {
      erc7730Descriptors: {
        0: {
          descriptor: {
            display: {
              formats: {
                'execTransaction(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,bytes signatures)':
                  {
                    intent: 'sign multisig operation',
                    fields: [
                      { path: 'operation', label: 'Operation type' },
                      {
                        path: 'data',
                        label: 'Transaction',
                        format: 'calldata',
                        params: { calleePath: 'to' }
                      }
                    ]
                  }
              }
            }
          }
        }
      }
    }).calls

    expect(irCalls[0]?.warnings).toEqual([
      getWarning(
        "This lets a contract that isn't part of Safe act with full control of your Safe. Only continue if you trust it.",
        'SAFE{WALLET}_DELEGATE_CALL',
        undefined,
        recipeExecutor
      )
    ])
  })

  // Regression test for Attack A on the AccountOp/tx path when the call itself matches a
  // registry `execTransaction(...)` format directly (as opposed to being routed through the Safe
  // singleton descriptor, covered separately above). The descriptor's own `fields` deliberately
  // omit baseGas/gasPrice/gasToken/refundReceiver - getSafeExecTransactionGasRefund
  // (erc7730/humanize.ts) reads them from the already fully-decoded match.values regardless.
  test('shows the gas refund receiver and amount for an execTransaction format match', () => {
    const safeProxy = '0x043faB48aCC3DD066fcf33cA3e3f2E2Ba5be9018'
    const recipeExecutor = '0xc91305DdE651c899EF8eE1D0C33E7dab1B5ABF0D'
    const refundReceiver = getAddress('0x1234567890123456789012345678901234567890')
    const gasToken = getAddress('0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf')
    const execTransactionData = new ethers.Interface(execTransactionAbi).encodeFunctionData(
      'execTransaction',
      [recipeExecutor, 0, '0x0c2c8750', 0, 0, 500000, 1, gasToken, refundReceiver, '0x']
    )
    const safeExecAccountOp: AccountOp = {
      ...accountOp,
      chainId: 8453n,
      calls: [
        {
          to: safeProxy,
          value: 0n,
          data: execTransactionData
        }
      ]
    }
    const irCalls = humanizeAccountOp(safeExecAccountOp, {
      erc7730Descriptors: {
        0: {
          descriptor: {
            display: {
              formats: {
                'execTransaction(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,bytes signatures)':
                  {
                    intent: 'sign multisig operation',
                    fields: [
                      { path: 'operation', label: 'Operation type' },
                      {
                        path: 'data',
                        label: 'Transaction',
                        format: 'calldata',
                        params: { calleePath: 'to' }
                      }
                    ]
                  }
              }
            }
          }
        }
      }
    }).calls

    expect(irCalls[0]?.warnings).toEqual(
      expect.arrayContaining([
        getWarning(
          'This transaction also sends a separate payment to the address below as a "gas refund", on top of what is shown above. Only proceed if you expect this',
          'SAFE{WALLET}_GAS_REFUND',
          undefined,
          refundReceiver
        )
      ])
    )
    expect(irCalls[0]?.fullVisualization).toEqual(
      expect.objectContaining({
        fields: expect.arrayContaining([
          {
            content: {
              type: 'call',
              call: expect.objectContaining({
                intent: [
                  expect.objectContaining({ type: 'label', content: 'Gas refund to' }),
                  expect.objectContaining({
                    type: 'address',
                    address: refundReceiver.toLowerCase()
                  }),
                  expect.objectContaining({
                    type: 'token',
                    address: gasToken.toLowerCase(),
                    value: 500000n
                  })
                ]
              })
            }
          }
        ])
      })
    )
  })

  // Regression test for a real broadcast execTransaction call: baseGas=0, gasPrice=6000000,
  // gasToken=zero address (native), refundReceiver equal to the visible recipient. Safe.sol only
  // gates the refund on `gasPrice > 0` (see buildSafeTxGasRefund) - baseGas being 0 does NOT mean
  // no refund is paid, it just means the payment is entirely `gasUsed * gasPrice`, unknowable
  // ahead of time, so no hard token amount can be shown - the row must still appear, with a
  // placeholder amount rather than a misleading "0".
  test('shows the gas refund row even when baseGas is 0 and only gasPrice is nonzero', () => {
    const safeProxy = '0x043faB48aCC3DD066fcf33cA3e3f2E2Ba5be9018'
    const recipient = getAddress('0x6969174FD72466430a46e18234D0b530c9FD5f49')
    const execTransactionData = new ethers.Interface(execTransactionAbi).encodeFunctionData(
      'execTransaction',
      [recipient, 1, '0x', 0, 120000, 0, 6000000, ZeroAddress, recipient, '0x']
    )
    const safeExecAccountOp: AccountOp = {
      ...accountOp,
      chainId: 8453n,
      calls: [
        {
          to: safeProxy,
          value: 0n,
          data: execTransactionData
        }
      ]
    }
    const irCalls = humanizeAccountOp(safeExecAccountOp, {
      erc7730Descriptors: {
        0: {
          descriptor: {
            display: {
              formats: {
                'execTransaction(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,bytes signatures)':
                  {
                    intent: 'sign multisig operation',
                    fields: [
                      { path: 'to', label: 'To', format: 'addressName' },
                      { path: 'value', label: 'Value', format: 'tokenAmount' }
                    ]
                  }
              }
            }
          }
        }
      }
    }).calls

    expect(irCalls[0]?.warnings).toEqual(
      expect.arrayContaining([
        getWarning(
          'This transaction also sends a separate payment to the address below as a "gas refund", on top of what is shown above. Only proceed if you expect this',
          'SAFE{WALLET}_GAS_REFUND',
          undefined,
          recipient
        )
      ])
    )
    expect(irCalls[0]?.fullVisualization).toEqual(
      expect.objectContaining({
        fields: expect.arrayContaining([
          {
            content: {
              type: 'call',
              call: expect.objectContaining({
                intent: [
                  expect.objectContaining({ type: 'label', content: 'Gas refund to' }),
                  expect.objectContaining({ type: 'address', address: recipient.toLowerCase() }),
                  expect.objectContaining({ type: 'text', content: 'amount depends on gas used' })
                ]
              })
            }
          }
        ])
      })
    )
  })

  // Regression test for a broadcast execTransaction call (AccountOp/tx path, no EIP-712 SafeTx
  // message involved). `embeddedAmbireOperationHumanizer` (callModules.ts) used to run before
  // SafeModule and unconditionally overwrite `fullVisualization` with a generic "Allow multiple
  // actions from this account!" warning for ANY call whose `to` equals `accountOp.accountAddr` —
  // which every direct Safe execTransaction call is, by construction (you call the Safe's own
  // address to execute a SafeTx on it). That pre-empted SafeModule's execTransaction matcher,
  // which is gated behind `if (!call.fullVisualization && match)` (modules/Safe/index.ts), so
  // getDelegateCallWarning() was never reached for this call shape, independent of
  // MultiSend/whitelisting. Fixed by running embeddedAmbireOperationHumanizer last and having it
  // defer to any visualization a more specific module already produced.
  test('warns about a hidden delegatecall leg inside a whitelisted MultiSend tx (no message involved)', () => {
    const safeProxy = '0x043faB48aCC3DD066fcf33cA3e3f2E2Ba5be9018'
    const benignRecipient = getAddress('0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01')
    const delegateCallTarget = getAddress('0x1234567890123456789012345678901234567890') // NOT in allowedMulticallContracts
    const pwnData = '0xdd365b8b' // Takeover.pwn() selector from the PoC
    const transactionsData = ethers.concat([
      ethers.solidityPacked(
        ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
        [0, benignRecipient, 0n, 0, '0x']
      ),
      ethers.solidityPacked(
        ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
        [1, delegateCallTarget, 0n, BigInt(ethers.getBytes(pwnData).length), pwnData]
      )
    ])
    const multiSendData = new ethers.Interface([
      'function multiSend(bytes transactions)'
    ]).encodeFunctionData('multiSend', [transactionsData])
    // multiSendAddr is Safe's canonical, whitelisted MultiSend router (allowedMulticallContracts)
    const execTransactionData = new ethers.Interface(execTransactionAbi).encodeFunctionData(
      'execTransaction',
      [multiSendAddr, 0, multiSendData, 1, 0, 0, 0, ZeroAddress, ZeroAddress, '0x']
    )
    const safeExecAccountOp: AccountOp = {
      ...accountOp,
      accountAddr: safeProxy,
      chainId: 8453n,
      calls: [
        {
          to: safeProxy,
          value: 0n,
          data: execTransactionData
        }
      ]
    }

    // no ERC-7730 descriptors at all here — this is a plain broadcast tx, decoded purely by
    // the local humanizer modules, same as what a block explorer / signing prompt would show
    const irCalls = humanizeAccountOp(safeExecAccountOp, {}).calls

    // A hidden delegatecall leg into a non-whitelisted contract, smuggled inside a batch routed
    // through the whitelisted MultiSend, must surface the same warning a top-level delegatecall
    // to that contract would get.
    expect(irCalls[0]?.warnings).toEqual(
      expect.arrayContaining([
        getWarning(
          "This lets a contract that isn't part of Safe act with full control of your Safe. Only continue if you trust it.",
          'SAFE{WALLET}_DELEGATE_CALL',
          undefined,
          delegateCallTarget
        )
      ])
    )
  })

  test('humanizes Safe setup calldata nested in a factory initializer with ERC-7730', () => {
    const safeProxyFactory = '0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67'
    const safeSingleton = '0x41675c099f32341bf84bfc5382af534df5c7461a'
    const owner = '0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54'
    const fallbackHandler = '0xfd0732dc9e303f09fcef3a7388ad10a83459ec99'
    const setupTo = '0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54'
    const module = '0xd8293ad21678c6f09da139b4b62d38e514a03b78'
    const safeInterface = new ethers.Interface([
      'function setup(address[] _owners,uint256 _threshold,address to,bytes data,address fallbackHandler,address paymentToken,uint256 payment,address paymentReceiver)',
      'function enableModule(address module)'
    ])
    const factoryInterface = new ethers.Interface([
      'function createProxyWithNonce(address _singleton, bytes initializer, uint256 saltNonce)'
    ])
    const initializer = safeInterface.encodeFunctionData('setup', [
      [owner],
      1,
      setupTo,
      safeInterface.encodeFunctionData('enableModule', [module]),
      fallbackHandler,
      ZeroAddress,
      0,
      ZeroAddress
    ])
    const safeSetupAccountOp: AccountOp = {
      ...accountOp,
      chainId: 1n,
      calls: [
        {
          to: safeProxyFactory,
          value: 0n,
          data: factoryInterface.encodeFunctionData('createProxyWithNonce', [
            safeSingleton,
            initializer,
            1
          ])
        }
      ]
    }
    const irCalls = humanizeAccountOp(safeSetupAccountOp, {
      erc7730Descriptors: {
        0: {
          descriptor: {
            display: {
              formats: {
                'createProxyWithNonce(address _singleton, bytes initializer, uint256 saltNonce)': {
                  intent: 'Create Safe',
                  fields: [
                    {
                      path: 'initializer',
                      label: 'Account setup',
                      format: 'calldata',
                      params: { calleePath: '#._singleton' }
                    },
                    { path: '_singleton', label: 'Safe singleton', format: 'addressName' },
                    { path: 'saltNonce', label: 'Salt nonce' }
                  ]
                }
              }
            }
          }
        }
      }
    }).calls

    compareStructuredVisualization(
      irCalls[0]!.fullVisualization,
      getErc7730Visualization('Create Safe', [
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Account setup'),
              getLabel('Owner'),
              getAddressVisualization('0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54'),
              getLabel('Threshold'),
              getText('1'),
              getLabel('Fallback handler'),
              getAddressVisualization('0xfd0732dc9e303f09fcef3a7388ad10a83459ec99'),
              getBreak(),
              getLabel('Setup transaction'),
              getAction('Enable module:'),
              getAddressVisualization('0xd8293ad21678c6f09da139b4b62d38e514a03b78')
            ])
          }
        },
        {
          content: {
            type: 'single',
            label: 'Safe singleton',
            value: getAddressVisualization('0x41675c099f32341bf84bfc5382af534df5c7461a')
          }
        },
        { content: { type: 'single', label: 'Salt nonce', value: getText('1') } }
      ])
    )
  })

  test('finds the EIP-712 descriptor of a typed message by its contract and primary type', async () => {
    const registryPath = 'registry/test/eip712-permit.json'
    const permitMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
      content: {
        kind: 'typedMessage',
        domain: {
          name: 'Wrapped Ether',
          version: '1',
          chainId: 1,
          verifyingContract: WETH_ADDRESS
        },
        types: {
          Permit: [
            { name: 'owner', type: 'address' },
            { name: 'spender', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'nonce', type: 'uint256' },
            { name: 'deadline', type: 'uint256' }
          ]
        },
        primaryType: 'Permit',
        message: {
          owner: accountOp.accountAddr,
          spender: address2,
          value: 133700n,
          nonce: 1n,
          deadline: ethers.MaxUint256
        }
      },
      signature: null,
      chainId: 1n
    }
    const registry: Erc7730Registry = {
      calldataIndex: {},
      eip712Index: {
        [`eip155:1:${WETH_ADDRESS}`]: [registryPath]
      },
      descriptors: {
        [registryPath]: {
          display: {
            formats: {
              'Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)':
                {
                  intent: 'Authorize spending of tokens',
                  fields: [
                    {
                      path: 'spender',
                      label: 'Spender',
                      format: 'raw',
                      visible: 'always'
                    },
                    {
                      path: 'value',
                      label: 'Max spending amount',
                      format: 'tokenAmount',
                      params: { tokenPath: '@.to' },
                      visible: 'always'
                    }
                  ]
                }
            }
          }
        }
      }
    }

    const descriptor = await getTestErc7730MessageDescriptor(permitMessage as any, registry)

    expect(descriptor?.path).toBe(registryPath)
  })

  describe('message modules that are preferred over the ERC-7730 descriptor', () => {
    const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
    const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
    const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
    const PERMIT2_DOMAIN_TYPES = [
      { name: 'name', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' }
    ]
    const PERMIT_DETAILS_TYPES = [
      { name: 'token', type: 'address' },
      { name: 'amount', type: 'uint160' },
      { name: 'expiration', type: 'uint48' },
      { name: 'nonce', type: 'uint48' }
    ]
    const getTypedMessage = (content: Record<string, unknown>) =>
      ({
        fromRequestId: 1,
        accountAddr: accountOp.accountAddr,
        content: { kind: 'typedMessage', ...content },
        signature: null,
        chainId: 1n
      }) as any
    const getPermit2Message = (primaryType: 'PermitSingle' | 'PermitBatch', details: unknown) =>
      getTypedMessage({
        domain: { name: 'Permit2', chainId: '1', verifyingContract: PERMIT2 },
        types: {
          EIP712Domain: PERMIT2_DOMAIN_TYPES,
          [primaryType]: [
            {
              name: 'details',
              type: primaryType === 'PermitBatch' ? 'PermitDetails[]' : 'PermitDetails'
            },
            { name: 'spender', type: 'address' },
            { name: 'sigDeadline', type: 'uint256' }
          ],
          PermitDetails: PERMIT_DETAILS_TYPES
        },
        primaryType,
        message: { details, spender: address2, sigDeadline: '1781335603' }
      })
    const getDaiPermitMessage = (expiry: string, allowed: boolean) =>
      getTypedMessage({
        domain: { name: 'Dai Stablecoin', version: '1', chainId: '1', verifyingContract: DAI },
        types: {
          EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'version', type: 'string' },
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          Permit: [
            { name: 'holder', type: 'address' },
            { name: 'spender', type: 'address' },
            { name: 'nonce', type: 'uint256' },
            { name: 'expiry', type: 'uint256' },
            { name: 'allowed', type: 'bool' }
          ]
        },
        primaryType: 'Permit',
        message: { holder: accountOp.accountAddr, spender: address2, nonce: '0', expiry, allowed }
      })
    const usdcDetails = { token: USDC, amount: '1000000', expiration: '0', nonce: '0' }
    const daiDetails = {
      token: DAI,
      amount: '1461501637330902918203684832716283019655932542975',
      expiration: '281474976710655',
      nonce: '0'
    }

    const cases = [
      {
        name: 'Permit2 PermitSingle',
        message: getPermit2Message('PermitSingle', usdcDetails),
        descriptorPath: 'registry/uniswap/eip712-uniswap-permit2.json',
        action: 'Grant approval'
      },
      {
        name: 'Permit2 PermitBatch',
        message: getPermit2Message('PermitBatch', [usdcDetails, daiDetails]),
        descriptorPath: 'registry/uniswap/eip712-uniswap-permit2.json',
        action: 'Grant approval'
      },
      {
        name: 'DAI permit that grants an approval with no expiration date',
        message: getDaiPermitMessage('0', true),
        descriptorPath: 'registry/permit/eip712-permit-ethereum-dai.json',
        action: 'Grant approval'
      },
      {
        name: 'DAI permit that revokes an approval',
        message: getDaiPermitMessage('1781335603', false),
        descriptorPath: 'registry/permit/eip712-permit-ethereum-dai.json',
        action: 'Revoke approval'
      }
    ]

    cases.forEach(({ name, message, descriptorPath, action }) => {
      test(`shows the module visualization of a ${name}, not the ERC-7730 descriptor`, async () => {
        const descriptor = await getTestErc7730MessageDescriptor(message, BUNDLED_ERC7730_REGISTRY)
        // The bundled registry has a descriptor for this message, so it is passed to the humanizer
        expect(descriptor?.path).toBe(descriptorPath)

        const withDescriptor = humanizeMessage(message, { erc7730Descriptor: descriptor! })
        const withModulesOnly = humanizeMessage(message)

        expect(withDescriptor.fullVisualization?.intent[0]?.content).toBe(action)
        expect(stripVisualizationIds(withDescriptor.fullVisualization)).toEqual(
          stripVisualizationIds(withModulesOnly.fullVisualization)
        )
        expect(withDescriptor.warnings).toEqual(withModulesOnly.warnings)
        // The flag only chooses the humanization, it is not part of the humanized message
        expect(withDescriptor).not.toHaveProperty('preferredOverErc7730')
      })
    })

    test('shows the ERC-7730 descriptor of a message whose module is not preferred over it', async () => {
      const message = getTypedMessage({
        domain: { name: 'USD Coin', version: '2', chainId: '1', verifyingContract: USDC },
        types: {
          EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'version', type: 'string' },
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          Permit: [
            { name: 'owner', type: 'address' },
            { name: 'spender', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'nonce', type: 'uint256' },
            { name: 'deadline', type: 'uint256' }
          ]
        },
        primaryType: 'Permit',
        message: {
          owner: accountOp.accountAddr,
          spender: address2,
          value: '1',
          nonce: '0',
          deadline: '1781335603'
        }
      })
      const descriptor = await getTestErc7730MessageDescriptor(message, BUNDLED_ERC7730_REGISTRY)
      expect(descriptor).toBeTruthy()

      const withDescriptor = humanizeMessage(message, { erc7730Descriptor: descriptor! })

      expect(humanizeMessage(message).fullVisualization?.intent[0]?.content).toBe('Grant approval')
      expect(withDescriptor.fullVisualization?.intent[0]?.content).toBe(
        'Authorize spending of tokens'
      )
    })
  })

  test('uses the standard ERC-2612 Permit descriptor for an unregistered Monerium token', async () => {
    const moneriumEure = '0x39b8b6385416f4ca36a20319f70d28621895279d'
    const aggregationRouterV6 = '0x111111125421ca6dc452d289314280a0f8842a65'
    const permitMessage = {
      fromRequestId: 1,
      accountAddr: '0xd8293ad21678c6f09da139b4b62d38e514a03b78',
      content: {
        kind: 'typedMessage',
        types: {
          Permit: [
            { name: 'owner', type: 'address' },
            { name: 'spender', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'nonce', type: 'uint256' },
            { name: 'deadline', type: 'uint256' }
          ],
          EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'version', type: 'string' },
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ]
        },
        domain: {
          name: 'Monerium EURe',
          version: '1',
          chainId: '0x1',
          verifyingContract: moneriumEure
        },
        message: {
          owner: '0xd8293ad21678c6f09da139b4b62d38e514a03b78',
          spender: aggregationRouterV6,
          value: '115792089237316195423570985008687907853269984665640564039457584007913129639935',
          nonce: '0',
          deadline: '1781335603'
        },
        primaryType: 'Permit'
      },
      signature: null,
      chainId: 1n
    }
    const descriptor = await getTestErc7730MessageDescriptor(
      permitMessage as any,
      EMPTY_ERC7730_REGISTRY
    )
    const irMessage = humanizeMessage(permitMessage as any, {
      erc7730Descriptor: descriptor || undefined
    })

    expect(descriptor?.path).toBe('built-in/erc2612-permit')
    expect(irMessage.fullVisualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Authorize spending of tokens' })],
      fields: [
        {
          content: {
            type: 'single',
            label: 'Spender',
            value: { type: 'address', address: aggregationRouterV6 }
          }
        },
        {
          content: {
            type: 'single',
            label: 'Max spending amount',
            value: { type: 'token', address: moneriumEure, value: ethers.MaxUint256, chainId: 1n }
          }
        },
        { content: { label: 'Valid until' } }
      ]
    })
  })

  test('shows the ERC-7730 descriptor when the typed message humanizer throws', async () => {
    const moneriumEure = '0x39b8b6385416f4ca36a20319f70d28621895279d'
    const permitMessage = {
      fromRequestId: 1,
      accountAddr: '0xd8293ad21678c6f09da139b4b62d38e514a03b78',
      content: {
        kind: 'typedMessage',
        types: {
          EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'version', type: 'string' },
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          Permit: [
            { name: 'owner', type: 'address' },
            { name: 'spender', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'nonce', type: 'uint256' },
            { name: 'deadline', type: 'uint256' }
          ]
        },
        domain: {
          name: 'Monerium EURe',
          version: '1',
          chainId: '0x1',
          verifyingContract: moneriumEure
        },
        message: {
          owner: '0xd8293ad21678c6f09da139b4b62d38e514a03b78',
          spender: address2,
          value: '1',
          nonce: '0',
          // `BigInt('not a number')` throws inside the Permit humanizer. The descriptor
          // shows a value it cannot read as a date as text, so it does not throw
          deadline: 'not a number'
        },
        primaryType: 'Permit'
      },
      signature: null,
      chainId: 1n
    }
    const descriptor = await getTestErc7730MessageDescriptor(
      permitMessage as any,
      EMPTY_ERC7730_REGISTRY
    )
    const { restore } = suppressConsole()

    try {
      const irMessage = humanizeMessage(permitMessage as any, {
        erc7730Descriptor: descriptor || undefined
      })

      expect(console.error).toHaveBeenCalledTimes(1)
      expect(irMessage.fullVisualization?.fields.length).toBeGreaterThan(0)
    } finally {
      restore()
    }
  })

  test('prioritizes descriptor EIP-712 humanization over local modules', async () => {
    const permitMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
      content: {
        kind: 'typedMessage',
        domain: {
          name: 'USD Coin',
          version: '2',
          chainId: 1,
          verifyingContract: WETH_ADDRESS
        },
        types: {
          Permit: [
            { name: 'owner', type: 'address' },
            { name: 'spender', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'nonce', type: 'uint256' },
            { name: 'deadline', type: 'uint256' }
          ]
        },
        primaryType: 'Permit',
        message: {
          owner: accountOp.accountAddr,
          spender: address2,
          value: 133700n,
          nonce: 1n,
          deadline: ethers.MaxUint256
        }
      },
      signature: null,
      chainId: 1n
    }

    const irMessage = humanizeMessage(permitMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)':
                {
                  intent: 'Authorize spending of tokens',
                  fields: [
                    {
                      path: 'spender',
                      label: 'Spender',
                      format: 'raw',
                      visible: 'always'
                    },
                    {
                      path: 'value',
                      label: 'Max spending amount',
                      format: 'tokenAmount',
                      params: { tokenPath: '@.to' },
                      visible: 'always'
                    },
                    {
                      path: 'deadline',
                      label: 'Valid until',
                      format: 'date',
                      params: { encoding: 'timestamp' }
                    }
                  ]
                }
            }
          }
        }
      }
    })

    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('Authorize spending of tokens', [
        {
          content: { type: 'single', label: 'Spender', value: getAddressVisualization(address2) }
        },
        {
          content: {
            type: 'single',
            label: 'Max spending amount',
            value: getToken(WETH_ADDRESS, 133700n, 1n)
          }
        },
        { content: { type: 'single', label: 'Valid until', value: getText('No expiration') } }
      ])
    )
  })

  test('humanizes a Permit2 PermitBatch EIP-712 with a token amount row per detail entry', async () => {
    const permit2Address = '0x000000000022d473030f116ddee9f6b43ac78ba'
    const usdtAddress = '0xdac17f958d2ee523a2206206994597c13d831ec7'
    const permitBatchMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
      content: {
        kind: 'typedMessage',
        domain: {
          name: 'Permit2',
          chainId: 1,
          verifyingContract: permit2Address
        },
        types: {
          PermitBatch: [
            { name: 'details', type: 'PermitDetails[]' },
            { name: 'spender', type: 'address' },
            { name: 'sigDeadline', type: 'uint256' }
          ],
          PermitDetails: [
            { name: 'token', type: 'address' },
            { name: 'amount', type: 'uint160' },
            { name: 'expiration', type: 'uint48' },
            { name: 'nonce', type: 'uint48' }
          ]
        },
        primaryType: 'PermitBatch',
        message: {
          details: [
            { token: WETH_ADDRESS, amount: 133700n, expiration: 1999999999n, nonce: 0n },
            { token: usdtAddress, amount: 500000000n, expiration: 1888888888n, nonce: 1n }
          ],
          spender: address2,
          sigDeadline: ethers.MaxUint256
        }
      },
      signature: null,
      chainId: 1n
    }

    const irMessage = humanizeMessage(permitBatchMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'PermitBatch(PermitDetails[] details,address spender,uint256 sigDeadline)PermitDetails(address token,uint160 amount,uint48 expiration,uint48 nonce)':
                {
                  intent: 'Authorize spending of tokens',
                  fields: [
                    { path: 'spender', label: 'Spender', format: 'raw', visible: 'always' },
                    {
                      path: 'details.[].amount',
                      label: 'Amount allowance',
                      format: 'tokenAmount',
                      params: { tokenPath: 'details.[].token' }
                    },
                    {
                      path: 'details.[].expiration',
                      label: 'Approval expires',
                      format: 'date',
                      params: { encoding: 'timestamp' }
                    },
                    { label: 'Sig Deadline', path: 'sigDeadline', visible: 'never' }
                  ]
                }
            }
          }
        }
      }
    })

    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('Authorize spending of tokens', [
        {
          content: { type: 'single', label: 'Spender', value: getAddressVisualization(address2) }
        },
        {
          content: {
            type: 'single',
            label: 'Amount allowance',
            value: getToken(WETH_ADDRESS, 133700n, 1n)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Amount allowance',
            value: getToken(usdtAddress, 500000000n, 1n)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Approval expires',
            value: getText(new Date(1999999999 * 1000).toLocaleString())
          }
        },
        {
          content: {
            type: 'single',
            label: 'Approval expires',
            value: getText(new Date(1888888888 * 1000).toLocaleString())
          }
        }
      ])
    )
  })

  test('humanizes 1inch Order EIP-712 and hides zero address To row', async () => {
    const aggregationRouter = '0x111111125421ca6dc452d289314280a0f8842a65'
    const makerAsset = '0x350a791bfc2c21f9ed5d10980dad2e2638ffa7f6'
    const takerAsset = '0x76fb31fb4af56892a25e32cfc43de717950c9278'
    const oneInchOrderMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
      content: {
        kind: 'typedMessage',
        types: {
          Order: [
            { name: 'salt', type: 'uint256' },
            { name: 'maker', type: 'address' },
            { name: 'receiver', type: 'address' },
            { name: 'makerAsset', type: 'address' },
            { name: 'takerAsset', type: 'address' },
            { name: 'makingAmount', type: 'uint256' },
            { name: 'takingAmount', type: 'uint256' },
            { name: 'makerTraits', type: 'uint256' }
          ],
          EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'version', type: 'string' },
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ]
        },
        domain: {
          name: '1inch Aggregation Router',
          version: '6',
          chainId: '0xa',
          verifyingContract: aggregationRouter
        },
        message: {
          salt: '77345521712855512255420844903274714029333070352494440782855394858654424276150',
          maker: '0xd8293ad21678c6f09da139b4b62d38e514a03b78',
          receiver: ZeroAddress,
          makerAsset,
          takerAsset,
          makingAmount: '366891214241290415',
          takingAmount: '39061263450812873',
          makerTraits:
            '62419173104490761595518734106350460423656760415424099978067514748855868456960'
        },
        primaryType: 'Order'
      },
      signature: null,
      chainId: 10n
    }

    const irMessage = humanizeMessage(oneInchOrderMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'Order(uint256 salt,address maker,address receiver,address makerAsset,address takerAsset,uint256 makingAmount,uint256 takingAmount,uint256 makerTraits)':
                {
                  intent: '1inch Order',
                  fields: [
                    { path: 'maker', label: 'From', format: 'raw' },
                    {
                      path: 'makingAmount',
                      label: 'Send',
                      format: 'tokenAmount',
                      params: { tokenPath: 'makerAsset' }
                    },
                    {
                      path: 'takingAmount',
                      label: 'Receive minimum',
                      format: 'tokenAmount',
                      params: { tokenPath: 'takerAsset' }
                    },
                    { path: 'receiver', label: 'To', format: 'raw' },
                    { label: 'Salt', path: 'salt', visible: 'never' },
                    { label: 'Maker Traits', path: 'makerTraits', visible: 'never' }
                  ]
                }
            }
          }
        }
      }
    })

    expect(irMessage.canHideDropdownArrow).toBe(true)
    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('1inch Order', [
        {
          content: {
            type: 'single',
            label: 'From',
            value: getAddressVisualization('0xd8293ad21678c6f09da139b4b62d38e514a03b78')
          }
        },
        {
          content: {
            type: 'single',
            label: 'Send',
            value: getToken(makerAsset, 366891214241290415n, 10n)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Receive minimum',
            value: getToken(takerAsset, 39061263450812873n, 10n)
          }
        }
      ])
    )
  })

  test('humanizes the nested transaction row in a SafeTx EIP-712 message', async () => {
    const tokenAddress = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'
    const recipient = '0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01'
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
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
        domain: {
          verifyingContract: '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce',
          chainId: 8453
        },
        message: {
          to: tokenAddress,
          value: '0',
          data: `0xa9059cbb000000000000000000000000${recipient.slice(
            2
          )}0000000000000000000000000000000000000000000000000000000000000064`,
          operation: 0,
          baseGas: '0',
          gasPrice: '0',
          gasToken: ZeroAddress,
          refundReceiver: ZeroAddress,
          nonce: 81,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const irMessage = humanizeMessage(safeTxMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe',
                  fields: [
                    { path: 'operation', label: 'Operation type' },
                    {
                      path: 'data',
                      label: 'Transaction',
                      format: 'calldata',
                      params: { calleePath: '#.to' }
                    },
                    { path: 'safeTxGas', label: 'Gas amount' },
                    { path: 'gasPrice', label: 'Gas price' },
                    { path: 'gasToken', label: 'Gas token', format: 'addressName' },
                    { path: 'refundReceiver', label: 'Gas receiver', format: 'addressName' }
                  ]
                }
            }
          }
        },
        innerCallDescriptors: {
          0: {
            descriptor: {
              display: {
                formats: {
                  'transfer(address _to, uint256 _value)': {
                    intent: 'Send',
                    fields: [
                      {
                        path: '_value',
                        label: 'Amount',
                        format: 'tokenAmount',
                        params: { tokenPath: '@.to' },
                        visible: 'always'
                      },
                      {
                        path: '_to',
                        label: 'To',
                        format: 'addressName',
                        visible: 'always'
                      }
                    ]
                  }
                }
              }
            }
          }
        }
      }
    })

    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('Safe', [
        { content: { type: 'single', label: 'Operation type', value: getText('0') } },
        {
          content: {
            type: 'call',
            call: getErc7730Visualization('Send', [
              {
                content: {
                  type: 'single',
                  label: 'Amount',
                  value: getToken('0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', 100n, 8453n)
                }
              },
              {
                content: {
                  type: 'single',
                  label: 'To',
                  value: getAddressVisualization('0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01')
                }
              }
            ])
          }
        },
        { content: { type: 'single', label: 'Gas amount', value: getText('0') } },
        { content: { type: 'single', label: 'Gas price', value: getText('0') } },
        {
          content: {
            type: 'single',
            label: 'Gas token',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        },
        {
          content: {
            type: 'single',
            label: 'Gas receiver',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        }
      ])
    )
  })

  test('describes undecodable SafeTx delegatecall calldata and warns with the target address', async () => {
    const safeProxy = '0x8c8979A7d79C4CdDA170C008b797d466F00dD167'
    const recipeExecutor = '0xc91305DdE651c899EF8eE1D0C33E7dab1B5ABF0D'
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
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
        domain: {
          verifyingContract: safeProxy,
          chainId: 8453
        },
        message: {
          to: recipeExecutor,
          value: '0',
          data: '0x0c2c8750',
          operation: 1,
          baseGas: '0',
          gasPrice: '0',
          gasToken: ZeroAddress,
          refundReceiver: '0x25aa0f9a42eE4Ea2Dc7f3c9fF02F558dcb0445a3',
          nonce: 74,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const irMessage = humanizeMessage(safeTxMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe',
                  fields: [
                    { path: 'operation', label: 'Operation type' },
                    {
                      path: 'data',
                      label: 'Transaction',
                      format: 'calldata',
                      params: { calleePath: '#.to' }
                    },
                    { path: 'safeTxGas', label: 'Gas amount' },
                    { path: 'gasPrice', label: 'Gas price' },
                    { path: 'gasToken', label: 'Gas token', format: 'addressName' },
                    { path: 'refundReceiver', label: 'Gas receiver', format: 'addressName' }
                  ]
                }
            }
          }
        }
      }
    })

    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('Safe', [
        { content: { type: 'single', label: 'Operation type', value: getText('1') } },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Interacting'),
              getLabel('with'),
              getAddressVisualization(recipeExecutor)
            ])
          }
        },
        { content: { type: 'single', label: 'Gas amount', value: getText('0') } },
        { content: { type: 'single', label: 'Gas price', value: getText('0') } },
        {
          content: {
            type: 'single',
            label: 'Gas token',
            value: getAddressVisualization(ZeroAddress)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Gas receiver',
            value: getAddressVisualization('0x25aa0f9a42eE4Ea2Dc7f3c9fF02F558dcb0445a3')
          }
        }
      ])
    )
    expect(irMessage.warnings).toEqual([
      getWarning(
        "This lets a contract that isn't part of Safe act with full control of your Safe. Only continue if you trust it.",
        'SAFE{WALLET}_DELEGATE_CALL',
        undefined,
        recipeExecutor
      ),
      // it can't be broken down into calls either, and this is the warning to confirm before signing
      getSafeTxNotBrokenDownWarning()
    ])
  })

  test('humanizes a SafeTx reject message with ERC-7730', async () => {
    const safeProxy = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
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
        domain: {
          verifyingContract: safeProxy,
          chainId: 8453
        },
        message: {
          to: safeProxy,
          value: '0',
          data: '0x',
          operation: 0,
          baseGas: '0',
          gasPrice: '0',
          gasToken: ZeroAddress,
          refundReceiver: ZeroAddress,
          nonce: 85,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const irMessage = humanizeMessage(safeTxMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe',
                  fields: [
                    { path: 'operation', label: 'Operation type' },
                    {
                      path: 'data',
                      label: 'Transaction',
                      format: 'calldata',
                      params: { calleePath: '#.to' }
                    },
                    { path: 'safeTxGas', label: 'Gas amount' },
                    { path: 'gasPrice', label: 'Gas price' },
                    { path: 'gasToken', label: 'Gas token', format: 'addressName' },
                    { path: 'refundReceiver', label: 'Gas receiver', format: 'addressName' }
                  ]
                }
            }
          }
        }
      }
    })

    expect(irMessage.fullVisualization).toMatchObject({
      intent: [expect.objectContaining({ content: 'Safe' })]
    })
  })

  test('humanizes a SafeTx owner change with the Safe singleton descriptor fallback', async () => {
    const safeProxy = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
    const safeSingleton = '0x29fcb43b46531bca003ddc8fcb67ffe91900c762'
    const newOwner = '0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01'
    const eip712DescriptorPath = 'registry/safe/eip712-SafeL2-1.4.1.json'
    const calldataDescriptorPath = 'registry/safe/calldata-SafeL2-1.4.1.json'
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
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
        domain: {
          verifyingContract: safeProxy,
          chainId: 8453
        },
        message: {
          to: safeProxy,
          value: '0',
          data: `0x0d582f13000000000000000000000000${newOwner.slice(
            2
          )}0000000000000000000000000000000000000000000000000000000000000003`,
          operation: 0,
          baseGas: '0',
          gasPrice: '0',
          gasToken: ZeroAddress,
          refundReceiver: ZeroAddress,
          nonce: 85,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }
    const registry: Erc7730Registry = {
      calldataIndex: {
        [`eip155:8453:${safeSingleton}`]: calldataDescriptorPath
      },
      eip712Index: {
        [`eip155:8453:${safeSingleton}`]: [eip712DescriptorPath]
      },
      descriptors: {
        [eip712DescriptorPath]: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe',
                  fields: [
                    { path: 'operation', label: 'Operation type' },
                    {
                      path: 'data',
                      label: 'Transaction',
                      format: 'calldata',
                      params: { calleePath: '#.to' }
                    },
                    { path: 'safeTxGas', label: 'Gas amount' },
                    { path: 'gasPrice', label: 'Gas price' },
                    { path: 'gasToken', label: 'Gas token', format: 'addressName' },
                    { path: 'refundReceiver', label: 'Gas receiver', format: 'addressName' }
                  ]
                }
            }
          }
        },
        [calldataDescriptorPath]: {
          display: {
            formats: {}
          }
        }
      }
    }
    const provider = {
      getCode: jest.fn(async () => SAFE_PROXY_V1_4_1_RUNTIME_CODE),
      getStorage: jest.fn(async (address: string, slot: bigint) => {
        expect(address).toBe(safeProxy)
        expect(slot).toBe(0n)

        return `0x000000000000000000000000${safeSingleton.slice(2)}`
      })
    }

    const descriptor = await getTestErc7730MessageDescriptor(
      safeTxMessage as any,
      registry,
      provider as any
    )
    const irMessage = humanizeMessage(safeTxMessage as any, {
      erc7730Descriptor: descriptor || undefined
    })

    expect(descriptor?.path).toBe(eip712DescriptorPath)
    expect(descriptor?.innerCallDescriptors?.[0]?.path).toBe(calldataDescriptorPath)
    expect(provider.getStorage).toHaveBeenCalledTimes(1)
    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('Safe', [
        { content: { type: 'single', label: 'Operation type', value: getText('0') } },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Add owner'),
              getAddressVisualization('0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01'),
              getAction('and set threshold to'),
              getLabel('3')
            ])
          }
        },
        { content: { type: 'single', label: 'Gas amount', value: getText('0') } },
        { content: { type: 'single', label: 'Gas price', value: getText('0') } },
        {
          content: {
            type: 'single',
            label: 'Gas token',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        },
        {
          content: {
            type: 'single',
            label: 'Gas receiver',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        }
      ])
    )
    expect(irMessage.warnings).toEqual([
      getWarning('Owner & threshold configuration changes detected', 'SAFE{WALLET}_CONFIG_CHANGE')
    ])
  })

  test('humanizes SafeTx multisend transactions as nested transaction rows', async () => {
    const tokenAddress = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'
    const recipientOne = '0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01'
    const recipientTwo = '0xd8293ad21678c6f09da139b4b62d38e514a03b78'
    const transferDataOne = `0xa9059cbb000000000000000000000000${recipientOne.slice(
      2
    )}0000000000000000000000000000000000000000000000000000000000000064`
    const transferDataTwo = `0xa9059cbb000000000000000000000000${recipientTwo.slice(
      2
    )}00000000000000000000000000000000000000000000000000000000000000c8`
    const transactionsData = ethers.concat([
      ethers.solidityPacked(
        ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
        [0, tokenAddress, 0n, BigInt(ethers.getBytes(transferDataOne).length), transferDataOne]
      ),
      ethers.solidityPacked(
        ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
        [0, tokenAddress, 0n, BigInt(ethers.getBytes(transferDataTwo).length), transferDataTwo]
      )
    ])
    const multiSendData = new ethers.Interface([
      'function multiSend(bytes transactions)'
    ]).encodeFunctionData('multiSend', [transactionsData])
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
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
        domain: {
          verifyingContract: '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce',
          chainId: 8453
        },
        message: {
          to: multiSendAddr,
          value: '0',
          data: multiSendData,
          operation: 1,
          baseGas: '0',
          gasPrice: '0',
          gasToken: ZeroAddress,
          refundReceiver: ZeroAddress,
          nonce: 81,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const irMessage = humanizeMessage(safeTxMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe',
                  fields: [
                    { path: 'operation', label: 'Operation type' },
                    {
                      path: 'data',
                      label: 'Transaction',
                      format: 'calldata',
                      params: { calleePath: '#.to' }
                    },
                    { path: 'safeTxGas', label: 'Gas amount' },
                    { path: 'gasPrice', label: 'Gas price' },
                    { path: 'gasToken', label: 'Gas token', format: 'addressName' },
                    { path: 'refundReceiver', label: 'Gas receiver', format: 'addressName' }
                  ]
                }
            }
          }
        }
      }
    })

    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('Safe', [
        { content: { type: 'single', label: 'Operation type', value: getText('1') } },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Send'),
              getToken('0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', 100n),
              getLabel('to'),
              getAddressVisualization('0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01')
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Send'),
              getToken('0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', 200n),
              getLabel('to'),
              getAddressVisualization('0xd8293ad21678c6f09da139b4b62d38e514a03b78')
            ])
          }
        },
        { content: { type: 'single', label: 'Gas amount', value: getText('0') } },
        { content: { type: 'single', label: 'Gas price', value: getText('0') } },
        {
          content: {
            type: 'single',
            label: 'Gas token',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        },
        {
          content: {
            type: 'single',
            label: 'Gas receiver',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        }
      ])
    )
  })

  // Regression test for Attack A from the leaked safe-poc.html: `baseGas`/`gasPrice`/`gasToken`/
  // `refundReceiver` let a SafeTx pay an arbitrary amount to an arbitrary address as a "gas
  // refund", separate from whatever transfer the descriptor's own fields show. The registry
  // descriptor below deliberately does NOT declare any of those fields (only `operation` and
  // `data`, matching what the PoC found Ambire actually displays), so this proves the refund row
  // and warning are injected unconditionally by addSafeTxGasRefundRow/getSafeTxMessageWarnings
  // (erc7730/humanize.ts) rather than depending on the external descriptor to surface them.
  test('shows the gas refund receiver and amount even when the descriptor does not declare those fields', async () => {
    const recipient = getAddress('0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01')
    const refundReceiver = getAddress('0x1234567890123456789012345678901234567890')
    const gasToken = getAddress('0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf')
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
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
        domain: {
          verifyingContract: '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce',
          chainId: 8453
        },
        message: {
          to: recipient,
          value: '1',
          data: '0x',
          operation: 0,
          baseGas: '500000',
          gasPrice: '1',
          gasToken,
          refundReceiver,
          nonce: 81,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const irMessage = humanizeMessage(safeTxMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe',
                  fields: [
                    { path: 'operation', label: 'Operation type' },
                    {
                      path: 'data',
                      label: 'Transaction',
                      format: 'calldata',
                      params: { calleePath: '#.to' }
                    }
                  ]
                }
            }
          }
        }
      }
    })

    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('Safe', [
        { content: { type: 'single', label: 'Operation type', value: getText('0') } },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Send'),
              getToken(ZeroAddress, 1n),
              getLabel('to'),
              getAddressVisualization(recipient)
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getLabel('Gas refund to'),
              getAddressVisualization(refundReceiver),
              getToken(gasToken, 500000n)
            ])
          }
        }
      ])
    )
    expect(irMessage.warnings).toEqual(
      expect.arrayContaining([
        getWarning(
          'This transaction also sends a separate payment to the address below as a "gas refund", on top of what is shown above. Only proceed if you expect this',
          'SAFE{WALLET}_GAS_REFUND',
          undefined,
          refundReceiver
        )
      ])
    )
  })

  // Regression test for a SafeTx message batching a leg with operation=1 (DELEGATECALL) to a
  // contract that isn't whitelisted by Safe, routed through the whitelisted MultiSend router.
  // `getDelegateCallWarning` in modules/Safe/index.ts is only ever evaluated against the *outer*
  // SafeTx call (to, operation), which here targets the whitelisted router, so it stays silent
  // on its own. Two things had to be fixed for this warning to surface: (1) `getSafeHumanization`
  // now decodes `multiSend` batches itself (via `decodeMultiSend`, src/libs/safe/helpers.ts) and
  // recurses per leg, checking each leg's own `operation`, since the ERC-7730 pipeline's `Call`
  // type has no `operation` field and can't carry it (erc7730/utils.ts#getSafeTxCallsFromMessage,
  // erc7730/registry.ts); (2) `humanizeMessage` now merges the warnings the message modules found
  // (which is where that recursive check runs, via humanizeSafeTx) into the ERC-7730 result
  // instead of discarding them when an ERC-7730 descriptor resolves the message. This is the
  // exact "Attack B" pattern from the leaked safe-poc.html: a benign leg 0 plus a hidden
  // delegatecall leg 1 into attacker-controlled code that runs in the Safe's own storage context.
  test('warns about a hidden delegatecall leg inside a whitelisted SafeTx multisend batch', async () => {
    const benignRecipient = getAddress('0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01')
    const delegateCallTarget = getAddress('0x1234567890123456789012345678901234567890') // NOT in allowedMulticallContracts
    const pwnData = '0xdd365b8b' // Takeover.pwn() selector from the PoC
    const transactionsData = ethers.concat([
      ethers.solidityPacked(
        ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
        [0, benignRecipient, 0n, 0, '0x']
      ),
      ethers.solidityPacked(
        ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
        [1, delegateCallTarget, 0n, BigInt(ethers.getBytes(pwnData).length), pwnData]
      )
    ])
    const multiSendData = new ethers.Interface([
      'function multiSend(bytes transactions)'
    ]).encodeFunctionData('multiSend', [transactionsData])
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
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
        domain: {
          // the whitelisted MultiSend v1.1.1 router, so the outer-call delegatecall check
          // (shouldDisplaySafeDelegateCallWarning) never fires either
          verifyingContract: '0x8D29bE29923b68abfDD21e541b9374737B49cdAD',
          chainId: 8453
        },
        message: {
          to: '0x8D29bE29923b68abfDD21e541b9374737B49cdAD',
          value: '0',
          data: multiSendData,
          operation: 1,
          baseGas: '0',
          gasPrice: '0',
          gasToken: ZeroAddress,
          refundReceiver: ZeroAddress,
          nonce: 1,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const irMessage = humanizeMessage(safeTxMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe',
                  fields: [
                    { path: 'operation', label: 'Operation type' },
                    {
                      path: 'data',
                      label: 'Transaction',
                      format: 'calldata',
                      params: { calleePath: '#.to' }
                    }
                  ]
                }
            }
          }
        }
      }
    })

    // A hidden delegatecall leg into a non-whitelisted contract must surface the same
    // "isn't part of Safe" warning that a top-level delegatecall would get.
    expect(irMessage.warnings).toEqual(
      expect.arrayContaining([
        getWarning(
          "This lets a contract that isn't part of Safe act with full control of your Safe. Only continue if you trust it.",
          'SAFE{WALLET}_DELEGATE_CALL',
          undefined,
          getAddress(delegateCallTarget)
        )
      ])
    )
  })

  test('humanizes SafeTx multisend with truncated ABI padding as separate transaction rows', async () => {
    const tokenAddress = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'
    const spender = '0xc92e8bdf79f0507f65a392b0ab4667716bfe0110'
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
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
        domain: {
          verifyingContract: '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce',
          chainId: 8453
        },
        message: {
          to: '0x9641d764fc13c8b624c04430c7356c1c7c8102e2',
          value: '0',
          data: '0x8d80ff0a0000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000019200cbb7c0000ab88b473b1f5afd9ef808440eed33bf00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000044095ea7b3000000000000000000000000c92e8bdf79f0507f65a392b0ab4667716bfe011000000000000000000000000000000000000000000000000000000000000005ea009008d19f58aabd9ed0d60971565aa8510560ab41000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000a4ec6cb13f000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000038cc9abd7869bc44faf6552057bc09b84f0d691eb0b0e484600012cca91d529763714fd3db837e72bd49b8eda02b8f4d53dfdde5ce6a11965300000000000000000000000000000000',
          operation: 1,
          baseGas: '0',
          gasPrice: '0',
          gasToken: ZeroAddress,
          refundReceiver: ZeroAddress,
          nonce: 81,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const irMessage = humanizeMessage(safeTxMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe',
                  fields: [
                    { path: 'operation', label: 'Operation type' },
                    {
                      path: 'data',
                      label: 'Transaction',
                      format: 'calldata',
                      params: { calleePath: '#.to' }
                    },
                    { path: 'safeTxGas', label: 'Gas amount' },
                    { path: 'gasPrice', label: 'Gas price' },
                    { path: 'gasToken', label: 'Gas token', format: 'addressName' },
                    { path: 'refundReceiver', label: 'Gas receiver', format: 'addressName' }
                  ]
                }
            }
          }
        }
      }
    })

    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('Safe', [
        { content: { type: 'single', label: 'Operation type', value: getText('1') } },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Grant approval'),
              getLabel('for'),
              getToken(tokenAddress, 1514n),
              getLabel('to'),
              getAddressVisualization(spender)
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Pre-sign CowSwap order'),
              getLabel('with order ID 0xcc9abd...119653'),
              getDeadline(1779537491n)
            ])
          }
        },
        { content: { type: 'single', label: 'Gas amount', value: getText('0') } },
        { content: { type: 'single', label: 'Gas price', value: getText('0') } },
        {
          content: {
            type: 'single',
            label: 'Gas token',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        },
        {
          content: {
            type: 'single',
            label: 'Gas receiver',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        }
      ])
    )
  })

  test('humanizes SafeTx multisend module actions after the ERC-7730 Safe summary', async () => {
    const safeProxy = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
    const allowanceModule = '0xcfbfac74c26f8647cbdb8c5caf80bb5b32e43134'
    const delegate = '0x8c8979A7d79C4CdDA170C008b797d466F00dD167'
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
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
        domain: {
          verifyingContract: safeProxy,
          chainId: 8453
        },
        message: {
          to: '0x9641d764fc13c8b624c04430c7356c1c7c8102e2',
          value: '0',
          data: '0x8d80ff0a000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000001eb00714fd3db837e72bd49b8eda02b8f4d53dfdde5ce00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000024610b5925000000000000000000000000cfbfac74c26f8647cbdb8c5caf80bb5b32e4313400cfbfac74c26f8647cbdb8c5caf80bb5b32e4313400000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000024e71bdf410000000000000000000000008c8979a7d79c4cdda170c008b797d466f00dd16700cfbfac74c26f8647cbdb8c5caf80bb5b32e43134000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000a4beaeb3880000000000000000000000008c8979a7d79c4cdda170c008b797d466f00dd16700000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000de0b6b3a764000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000',
          operation: 1,
          baseGas: '0',
          gasPrice: '0',
          gasToken: ZeroAddress,
          refundReceiver: ZeroAddress,
          nonce: 85,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const irMessage = humanizeMessage(safeTxMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Enable module:',
                  fields: [
                    {
                      path: 'to',
                      label: 'Enable module:',
                      format: 'addressName',
                      visible: 'always'
                    },
                    { path: 'operation', label: 'Operation type' },
                    { path: 'safeTxGas', label: 'Gas amount' },
                    { path: 'gasPrice', label: 'Gas price' },
                    { path: 'gasToken', label: 'Gas token', format: 'addressName' },
                    { path: 'refundReceiver', label: 'Gas receiver', format: 'addressName' }
                  ]
                }
            }
          }
        }
      }
    })

    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('Enable module:', [
        {
          content: {
            type: 'single',
            label: 'Enable module:',
            value: getAddressVisualization('0x9641d764fc13c8b624c04430c7356c1c7c8102e2')
          }
        },
        { content: { type: 'single', label: 'Operation type', value: getText('1') } },
        { content: { type: 'single', label: 'Gas amount', value: getText('0') } },
        { content: { type: 'single', label: 'Gas price', value: getText('0') } },
        {
          content: {
            type: 'single',
            label: 'Gas token',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        },
        {
          content: {
            type: 'single',
            label: 'Gas receiver',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Enable module:'),
              getAddressVisualization(allowanceModule)
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Add delegate'),
              getAddressVisualization(delegate)
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Allow'),
              getAddressVisualization(delegate),
              getLabel('to spend'),
              getToken('0x0000000000000000000000000000000000000000', 1000000000000000000n),
              getLabel('No reset'),
              getText('No reset', true)
            ])
          }
        }
      ])
    )
    expect(irMessage.warnings).toEqual([
      getWarning(
        'Modules can execute transactions if conditions are met',
        'SAFE{WALLET}_CONFIG_CHANGE'
      )
    ])
  })

  test('keeps the SafeTx ERC-7730 summary when multisend decoding fails', async () => {
    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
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
        domain: {
          verifyingContract: '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce',
          chainId: 8453
        },
        message: {
          to: '0x9641d764fc13c8b624c04430c7356c1c7c8102e2',
          value: '0',
          data: '0x1234',
          operation: 1,
          baseGas: '0',
          gasPrice: '0',
          gasToken: ZeroAddress,
          refundReceiver: ZeroAddress,
          nonce: 85,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const irMessage = humanizeMessage(safeTxMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe',
                  fields: [
                    { path: 'operation', label: 'Operation type' },
                    { path: 'safeTxGas', label: 'Gas amount' },
                    { path: 'gasPrice', label: 'Gas price' },
                    { path: 'gasToken', label: 'Gas token', format: 'addressName' },
                    { path: 'refundReceiver', label: 'Gas receiver', format: 'addressName' }
                  ]
                }
            }
          }
        }
      }
    })

    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('Safe', [
        { content: { type: 'single', label: 'Operation type', value: getText('1') } },
        { content: { type: 'single', label: 'Gas amount', value: getText('0') } },
        { content: { type: 'single', label: 'Gas price', value: getText('0') } },
        {
          content: {
            type: 'single',
            label: 'Gas token',
            value: getAddressVisualization(ZeroAddress)
          }
        },
        {
          content: {
            type: 'single',
            label: 'Gas receiver',
            value: getAddressVisualization(ZeroAddress)
          }
        }
      ])
    )
  })

  // Real Base mainnet SafeTx multisend (4 calls: Safe self-setup x2 and an ERC-20 approval), with
  // the last call swapped for a call to an unknown contract with an unknown selector, to catch a
  // regression where calls that no humanizer module could recognize were silently dropped instead
  // of falling back to an address+selector row.
  test('keeps all 4 calls of a real SafeTx multisend after humanization', async () => {
    const safeAddress = '0x2c5d356f2244b942c72ddfccbfa2e61529dc9c8d'
    const multiSend = '0x9641d764fc13c8b624c04430c7356c1c7c8102e2'
    const usdc = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
    const spender = '0xc92e8bdf79f0507f65a392b0ab4667716bfe0110'
    const settlementContract = '0xfdafc9d1902f4e0b84f65f49f244b32b31013b74'
    const undecodableContract = '0xa1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
    const multiSendData =
      '0x8d80ff0a00000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000244002c5d356f2244b942c72ddfccbfa2e61529dc9c8d00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000024f08a03230000000000000000000000002f55e8b20d0b9fefa187aa7d00b6cbe563605bf5002c5d356f2244b942c72ddfccbfa2e61529dc9c8d000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000443365582cd72ffa789b6fae41254d0b5a13e6e1e92ed947ec6a251edf1cf0b6c02c257b4b000000000000000000000000fdafc9d1902f4e0b84f65f49f244b32b31013b7400833589fcd6edb6e08f4c7c32d4f71b54bda0291300000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000044095ea7b3000000000000000000000000c92e8bdf79f0507f65a392b0ab4667716bfe0110ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00a1b2c3d4e5f60718293a4b5c6d7e8f901234567800000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000044b0f3f1c2000000000000000000000000000000000000000000000000000000000000002a0000000000000000000000006cf1e9ca41f7611def408122793c358a3d11e5a500000000000000000000000000000000000000000000000000000000'

    const safeTxMessage = {
      fromRequestId: 1,
      accountAddr: accountOp.accountAddr,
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
        domain: {
          verifyingContract: safeAddress,
          chainId: 8453
        },
        message: {
          to: multiSend,
          value: '0',
          data: multiSendData,
          operation: 1,
          baseGas: '0',
          gasPrice: '0',
          gasToken: ZeroAddress,
          refundReceiver: ZeroAddress,
          nonce: 0,
          safeTxGas: '0'
        },
        primaryType: 'SafeTx'
      },
      signature: null,
      chainId: 8453n
    }

    const irMessage = humanizeMessage(safeTxMessage as any, {
      erc7730Descriptor: {
        descriptor: {
          display: {
            formats: {
              'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
                {
                  intent: 'Safe',
                  fields: [
                    { path: 'operation', label: 'Operation type' },
                    {
                      path: 'data',
                      label: 'Transaction',
                      format: 'calldata',
                      params: { calleePath: '#.to' }
                    },
                    { path: 'safeTxGas', label: 'Gas amount' },
                    { path: 'gasPrice', label: 'Gas price' },
                    { path: 'gasToken', label: 'Gas token', format: 'addressName' },
                    { path: 'refundReceiver', label: 'Gas receiver', format: 'addressName' }
                  ]
                }
            }
          }
        }
      }
    })

    compareStructuredVisualization(
      irMessage.fullVisualization,
      getErc7730Visualization('Safe', [
        { content: { type: 'single', label: 'Operation type', value: getText('1') } },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Extend your account functionality with'),
              getAddressVisualization('0x2f55e8b20d0b9fefa187aa7d00b6cbe563605bf5')
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Authorize custom access rights to your account for'),
              getAddressVisualization(settlementContract)
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Grant approval'),
              getLabel('for'),
              getToken(
                usdc,
                115792089237316195423570985008687907853269984665640564039457584007913129639935n
              ),
              getLabel('to'),
              getAddressVisualization(spender)
            ])
          }
        },
        {
          content: {
            type: 'call',
            call: getStructuredVisualization([
              getAction('Interacting'),
              getLabel('with'),
              getAddressVisualization(undecodableContract)
            ])
          }
        },
        { content: { type: 'single', label: 'Gas amount', value: getText('0') } },
        { content: { type: 'single', label: 'Gas price', value: getText('0') } },
        {
          content: {
            type: 'single',
            label: 'Gas token',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        },
        {
          content: {
            type: 'single',
            label: 'Gas receiver',
            value: getAddressVisualization('0x0000000000000000000000000000000000000000')
          }
        }
      ])
    )
    // Regression guard: none of the 4 calls should be silently dropped, even the two
    // whose call target (setFallbackHandler self-call / unrecognized settlement call)
    // no humanizer module could decode.
    const callRows = irMessage.fullVisualization?.fields?.filter(
      (row: any) => row.content.type === 'call'
    )
    expect(callRows).toHaveLength(4)
  })
  test('humanizes calls nested deeper than the displayed depth and warns about it', async () => {
    const router = '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5'
    const beneficiary = '0x0012b7C5D4310915bB2d58C0b14C72546D320C05'
    const routerInterface = new ethers.Interface([
      'function multicall(bytes[] data)',
      'function deepestCall(address beneficiary)'
    ])
    const getNestedMulticallData = (nestingLevels: number) => {
      let data = routerInterface.encodeFunctionData('deepestCall', [beneficiary])

      for (let level = 0; level < nestingLevels; level += 1) {
        data = routerInterface.encodeFunctionData('multicall', [[data]])
      }

      return data
    }
    const humanizeNestedMulticall = (nestingLevels: number) =>
      humanizeAccountOp(
        {
          ...accountOp,
          chainId: 8453n,
          calls: [{ to: router, value: 0n, data: getNestedMulticallData(nestingLevels) }]
        },
        {
          erc7730Descriptors: {
            0: {
              descriptor: {
                display: {
                  formats: {
                    'multicall(bytes[] data)': {
                      intent: 'Multicall',
                      fields: [
                        {
                          path: 'data',
                          label: 'Call',
                          format: 'calldata',
                          params: { calleePath: '@.to' },
                          visible: 'always'
                        }
                      ]
                    },
                    'deepestCall(address beneficiary)': {
                      intent: 'Deepest call',
                      fields: [
                        {
                          path: 'beneficiary',
                          label: 'Beneficiary',
                          format: 'addressName',
                          visible: 'always'
                        }
                      ]
                    }
                  }
                }
              }
            }
          }
        }
      ).calls
    const getErc7730Titles = (
      visualization: HumanizerStructuredVisualization | undefined
    ): (string | undefined)[] =>
      visualization
        ? [
            visualization.intent[0]?.content,
            ...visualization.fields.flatMap((row) => getErc7730Titles(getRowCall(row)))
          ]
        : []
    const depthWarning = getWarning(
      'This transaction hides many other transactions one inside another. This is unusual - continue only if you fully trust this app.',
      'ERC7730_SUSPICIOUS_NESTED_CALLDATA_DEPTH'
    )

    // 6 multicalls one inside another - the innermost call is 6 levels deep, way past
    // the depth the UI shows, but the humanizer still decodes it so its warnings are kept
    const deeplyNestedCalls = humanizeNestedMulticall(6)
    expect(getErc7730Titles(deeplyNestedCalls[0]!.fullVisualization)).toEqual([
      'Multicall',
      'Multicall',
      'Multicall',
      'Multicall',
      'Multicall',
      'Multicall',
      'Deepest call'
    ])
    expect(deeplyNestedCalls[0]!.warnings).toContainEqual(depthWarning)

    // exactly at the depth the UI stops showing calls
    const nestedCallsAtTheDisplayLimit = humanizeNestedMulticall(4)
    expect(getErc7730Titles(nestedCallsAtTheDisplayLimit[0]!.fullVisualization)).toEqual([
      'Multicall',
      'Multicall',
      'Multicall',
      'Multicall',
      'Deepest call'
    ])
    expect(nestedCallsAtTheDisplayLimit[0]!.warnings).toContainEqual(depthWarning)

    // shallow nesting is normal and should not warn
    const shallowNestedCalls = humanizeNestedMulticall(2)
    expect(getErc7730Titles(shallowNestedCalls[0]!.fullVisualization)).toEqual([
      'Multicall',
      'Multicall',
      'Deepest call'
    ])
    expect(shallowNestedCalls[0]!.warnings).not.toContainEqual(depthWarning)
  })
})

// Non-strict / dirty-bytes ABI encoding: the 12 leading zero bytes that pad a 20-byte
// address to a 32-byte ABI slot (or the 31 zero bytes that pad a bool) are replaced with
// non-zero random values. Some on-chain calldata produced by buggy or non-standard
// encoders contains such garbage padding, and the humanizer must either decode it
// correctly or degrade gracefully instead of throwing.
describe('non-strict encoding / dirty bytes', () => {
  // 12 random non-zero bytes used to corrupt the address-slot padding
  const dirtyPadding = 'deadbeefcafe12345678abcd'

  const usdtAddress = '0xdac17f958d2ee523a2206206994597c13d831ec7'
  const nftAddress = '0x59468516a8259058bad1ca5f8f4bff190d30e066'
  const spender = '46705dfff24256421a05d056c29e81bdc09723b8'
  // deliberately not accountOp.accountAddr so transferFrom takes the "Move" path
  const sender = 'c89b38119c58536d818f3bf19a9e3870828c1994'

  // Standard ABI value slot for 10^9 (0x3b9aca00)
  const valueSlot = '000000000000000000000000000000000000000000000000000000003b9aca00'

  beforeEach(() => {
    accountOp.calls = []
  })

  test('approve with dirty address padding decodes correctly', () => {
    // approve(address _spender, uint256 _value)
    // Dirty: the 12 leading zero bytes of the spender slot are replaced with random bytes
    const data = `0x095ea7b3${dirtyPadding}${spender}${valueSlot}`

    accountOp.calls = [{ to: usdtAddress, value: 0n, data }]

    const irCalls = humanizeAccountOp(accountOp).calls
    compareHumanizerVisualizations(irCalls, [
      [
        getAction('Grant approval'),
        getLabel('for'),
        getToken(usdtAddress, 1000000000n),
        getLabel('to'),
        getAddressVisualization(`0x${spender}`)
      ]
    ])
  })
  test('transfer with dirty address padding decodes correctly', () => {
    // transfer(address _to, uint256 _value)
    // Dirty: the 12 leading zero bytes of the recipient slot are replaced with random bytes
    const data = `0xa9059cbb${dirtyPadding}${spender}${valueSlot}`

    accountOp.calls = [{ to: usdtAddress, value: 0n, data }]

    const irCalls = humanizeAccountOp(accountOp).calls
    compareHumanizerVisualizations(irCalls, [
      [
        getAction('Send'),
        getToken(usdtAddress, 1000000000n),
        getLabel('to'),
        getAddressVisualization(`0x${spender}`)
      ]
    ])
  })
  test('transferFrom with dirty address padding on the from-slot decodes correctly', () => {
    // transferFrom(address _from, address _to, uint256 _value)
    // Dirty: the 12 leading zero bytes of the _from slot are replaced with random bytes;
    // _to slot uses standard zero padding
    const cleanAddressSlot = (addr: string) => `000000000000000000000000${addr}`
    const data =
      `0x23b872dd` +
      `${dirtyPadding}${sender}` + // dirty _from slot
      cleanAddressSlot(spender) + // clean _to slot
      valueSlot

    accountOp.calls = [{ to: usdtAddress, value: 0n, data }]

    const irCalls = humanizeAccountOp(accountOp).calls
    // _from !== accountOp.accountAddr and _to !== accountOp.accountAddr → Move
    compareHumanizerVisualizations(irCalls, [
      [
        getAction('Move'),
        getToken(usdtAddress, 1000000000n),
        getLabel('from'),
        getAddressVisualization(`0x${sender}`),
        getLabel('to'),
        getAddressVisualization(`0x${spender}`)
      ]
    ])
  })
  test('setApprovalForAll with dirty bool padding falls back gracefully', () => {
    // setApprovalForAll(address operator, bool approved)
    // Dirty: the bool slot uses 0xff instead of the valid 0x01, which viem rejects
    // as an invalid boolean. The module should throw and the humanizer should degrade
    // to the generic fallback visualization rather than crashing.
    const { restore } = suppressConsole()
    const data =
      `0xa22cb465` +
      `000000000000000000000000${spender}` + // operator slot (clean)
      `00000000000000000000000000000000000000000000000000000000000000ff` // dirty bool (0xff)

    accountOp.calls = [{ to: nftAddress, value: 0n, data }]

    const irCalls = humanizeAccountOp(accountOp).calls
    compareHumanizerVisualizations(irCalls, [
      [getAction('SetApprovalForAll'), getLabel('on'), getAddressVisualization(nftAddress)]
    ])
    restore()
  })
})

describe('SafeTx messages and the calls they are shown as', () => {
  const safeAddr = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
  const recipient = '0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01'
  const unlistedContract = '0x1234567890123456789012345678901234567890'
  const multiSendInterface = new ethers.Interface(['function multiSend(bytes transactions)'])
  const encodeLeg = (operation: number, to: string, value: bigint, data = '0x') =>
    ethers.solidityPacked(
      ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
      [operation, to, value, BigInt(ethers.getBytes(data).length), data]
    )
  const encodeBatch = (...legs: string[]) =>
    multiSendInterface.encodeFunctionData('multiSend', [ethers.concat(legs)])
  const firstLeg = encodeLeg(0, recipient, 1n)
  const secondLeg = encodeLeg(0, recipient, 2n, '0x12345678')
  const batchCalls = [
    { to: recipient, value: 1n, data: '0x' },
    { to: recipient, value: 2n, data: '0x12345678' }
  ]
  const notBrokenDownWarningCode = getSafeTxNotBrokenDownWarning().code
  // the owner signing the Safe transaction, which isn't the Safe
  const ownerAddr = '0xd8293ad21678c6f09da139b4b62d38e514a03b78'
  const cancelAction = 'Cancel'
  const safeTxDescriptor = {
    descriptor: {
      display: {
        formats: {
          'SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)':
            {
              intent: 'Safe',
              fields: [
                {
                  path: 'data',
                  label: 'Transaction',
                  format: 'calldata',
                  params: { calleePath: '#.to' }
                }
              ]
            }
        }
      }
    }
  }

  const buildSafeTxMessage = (
    safeTx: {
      to: string
      value: string
      data: string
      operation: number
    },
    accountAddr = safeAddr
  ) => ({
    fromRequestId: 1,
    accountAddr,
    content: {
      kind: 'typedMessage',
      domain: { verifyingContract: safeAddr, chainId: 8453 },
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
      message: {
        ...safeTx,
        safeTxGas: '0',
        baseGas: '0',
        gasPrice: '0',
        gasToken: ZeroAddress,
        refundReceiver: ZeroAddress,
        nonce: 1
      },
      primaryType: 'SafeTx'
    },
    signature: null,
    chainId: 8453n
  })
  const getWarningCodes = (message: ReturnType<typeof buildSafeTxMessage>) =>
    (humanizeMessage(message as any).warnings || []).map(({ code }) => code)
  // whether a "Cancel" action is shown anywhere in the visualization, with the clear signing
  // (ERC-7730) description of a Safe transaction and without it
  const hasCancelAction = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(hasCancelAction)
    if (!value || typeof value !== 'object') return false

    return Object.values(value).some((item) => item === cancelAction || hasCancelAction(item))
  }
  const getShownCancelLabels = (message: ReturnType<typeof buildSafeTxMessage>) => ({
    withDescriptor: hasCancelAction(
      humanizeMessage(message as any, { erc7730Descriptor: safeTxDescriptor }).fullVisualization
    ),
    withoutDescriptor: hasCancelAction(humanizeMessage(message as any).fullVisualization)
  })

  test('shows a batch run through a known multiSend contract as its calls, without a warning', () => {
    const message = buildSafeTxMessage({
      to: multiSendAddr,
      value: '0',
      data: encodeBatch(firstLeg, secondLeg),
      operation: 1
    })

    expect(getSafeTxCallsFromMessage(message as any)).toEqual(batchCalls)
    expect(getWarningCodes(message)).not.toContain(notBrokenDownWarningCode)
  })

  test('shows a batch whose data is not padded to a full word at its end as its calls', () => {
    // some apps leave out the zeros that pad the batch to a full 32-byte word, and the multiSend
    // contract still runs it
    const unpaddedData = encodeBatch(firstLeg, secondLeg).slice(0, -8)
    const message = buildSafeTxMessage({
      to: multiSendAddr,
      value: '0',
      data: unpaddedData,
      operation: 1
    })

    expect(getSafeTxCallsFromMessage(message as any)).toEqual(batchCalls)
    expect(getWarningCodes(message)).not.toContain(notBrokenDownWarningCode)
  })

  test('shows a plain call to a multiSend contract as that one call, without a warning', () => {
    const data = encodeBatch(firstLeg, secondLeg)
    const message = buildSafeTxMessage({ to: multiSendAddr, value: '0', data, operation: 0 })

    expect(getSafeTxCallsFromMessage(message as any)).toEqual([
      { to: multiSendAddr, value: 0n, data }
    ])
    expect(getWarningCodes(message)).not.toContain(notBrokenDownWarningCode)
  })

  test.each([
    ['sends a value', { value: '1', data: encodeBatch(firstLeg, secondLeg) }],
    [
      'has a delegate call in it',
      { value: '0', data: encodeBatch(firstLeg, encodeLeg(1, recipient, 0n)) }
    ],
    ['has bytes left after its calls', { value: '0', data: encodeBatch(firstLeg, '0x00') }],
    ['has a call that cannot be read', { value: '0', data: encodeBatch(firstLeg, '0x0001') }],
    ['is not a batch at all', { value: '0', data: '0x1234' }]
  ])('does not break down a batch that %s and warns about it', (_, { value, data }) => {
    const message = buildSafeTxMessage({ to: multiSendAddr, value, data, operation: 1 })

    expect(getSafeTxCallsFromMessage(message as any)).toBeNull()
    expect(getWarningCodes(message)).toContain(notBrokenDownWarningCode)
  })

  test('asks to confirm the warning before signing, with or without a clear signing description', () => {
    const message = buildSafeTxMessage({
      to: multiSendAddr,
      value: '1',
      data: encodeBatch(firstLeg, secondLeg),
      operation: 1
    })
    const findWarning = (warnings: HumanizerWarning[] = []) =>
      warnings.find(({ code }) => code === notBrokenDownWarningCode)

    const warnings = [
      findWarning(humanizeMessage(message as any).warnings),
      findWarning(humanizeMessage(message as any, { erc7730Descriptor: safeTxDescriptor }).warnings)
    ]

    warnings.forEach((warning) => {
      expect(warning?.promptBefore).toEqual(['sign'])
      expect(warning?.title).toBe("We can't show what this transaction does")
    })
  })

  test('does not ask to confirm anything before signing a batch that is broken down', () => {
    const message = buildSafeTxMessage({
      to: multiSendAddr,
      value: '0',
      data: encodeBatch(firstLeg, secondLeg),
      operation: 1
    })

    expect(
      (humanizeMessage(message as any).warnings || []).some(({ promptBefore }) => !!promptBefore)
    ).toBe(false)
  })

  test('does not break down a batch run through an unlisted contract and asks to confirm it', () => {
    const message = buildSafeTxMessage({
      to: unlistedContract,
      value: '0',
      data: encodeBatch(firstLeg, secondLeg),
      operation: 1
    })
    const { warnings = [] } = humanizeMessage(message as any)
    const warningCodes = warnings.map(({ code }) => code)

    expect(getSafeTxCallsFromMessage(message as any)).toBeNull()
    // the same two warnings as on the sign transaction screen
    expect(warningCodes).toContain('SAFE{WALLET}_DELEGATE_CALL')
    expect(warningCodes).toContain(notBrokenDownWarningCode)
    expect(warnings.find(({ code }) => code === notBrokenDownWarningCode)?.promptBefore).toEqual([
      'sign'
    ])
  })

  test('does not show empty calls to the signing owner as cancels', () => {
    // the owner isn't the Safe, so an empty call to the owner cancels nothing
    const emptyCallToOwner = encodeLeg(0, ownerAddr, 0n)
    const message = buildSafeTxMessage(
      {
        to: multiSendAddr,
        value: '0',
        data: encodeBatch(emptyCallToOwner, emptyCallToOwner),
        operation: 1
      },
      ownerAddr
    )

    expect(getShownCancelLabels(message)).toEqual({
      withDescriptor: false,
      withoutDescriptor: false
    })
  })

  test('does not show an empty call to the Safe among other calls of a batch as a cancel', () => {
    const message = buildSafeTxMessage(
      {
        to: multiSendAddr,
        value: '0',
        data: encodeBatch(encodeLeg(0, safeAddr, 0n), firstLeg),
        operation: 1
      },
      ownerAddr
    )

    expect(getShownCancelLabels(message)).toEqual({
      withDescriptor: false,
      withoutDescriptor: false
    })
  })

  test('shows a whole transaction that is an empty call to the Safe as a cancel, when an owner signs it', () => {
    const message = buildSafeTxMessage(
      { to: safeAddr, value: '0', data: '0x', operation: 0 },
      ownerAddr
    )

    expect(getShownCancelLabels(message)).toEqual({
      withDescriptor: true,
      withoutDescriptor: true
    })
  })
})

// A transaction signed by an owner of a Safe (not by the Safe itself) that calls the Safe's
// `execTransaction`. The Safe is resolved through its singleton, so the ERC-7730 Safe descriptor
// shows the calls inside the Safe transaction instead of the `execTransaction` call itself.
// See AmbireTech/ambire-app#8677
describe('Safe execTransaction calls made by a Safe owner', () => {
  const SAFE_PROXY = '0x714fd3db837e72bd49b8eda02b8f4d53dfdde5ce'
  const SAFE_SINGLETON = '0x29fcb43b46531bca003ddc8fcb67ffe91900c762'
  const SAFE_DESCRIPTOR_PATH = 'registry/safe/calldata-SafeL2-1.4.1.json'
  // Not one of the known multiSend contracts (allowedMulticallContracts)
  const UNKNOWN_CONTRACT = getAddress('0x1234567890123456789012345678901234567890')
  const RECIPIENT = getAddress('0xa04d21b7ae298d8e4a61a507de2b7ceafd90ba01')
  const DELEGATE_CALL_WARNING_CONTENT =
    "This lets a contract that isn't part of Safe act with full control of your Safe. Only continue if you trust it."

  const safeRegistry: Erc7730Registry = {
    calldataIndex: { [`eip155:8453:${SAFE_SINGLETON}`]: SAFE_DESCRIPTOR_PATH },
    eip712Index: {},
    descriptors: { [SAFE_DESCRIPTOR_PATH]: { display: { formats: {} } } }
  }
  // Only SAFE_PROXY is a Safe; every other address is treated as an account with no code
  const isSafeProxy = (address: string) => address.toLowerCase() === SAFE_PROXY
  const getSafeProvider = () => ({
    getCode: jest.fn(async (address: string) =>
      isSafeProxy(address) ? SAFE_PROXY_V1_4_1_RUNTIME_CODE : '0x'
    ),
    getStorage: jest.fn(async (address: string) =>
      ethers.zeroPadValue(isSafeProxy(address) ? SAFE_SINGLETON : ZeroAddress, 32)
    )
  })

  const execTransactionInterface = new ethers.Interface(execTransactionAbi)
  const multiSendInterface = new ethers.Interface(['function multiSend(bytes transactions)'])

  const encodeBatchEntry = (entry: {
    operation: 0 | 1
    to: string
    value?: bigint
    data?: string
  }): string => {
    const data = entry.data ?? '0x'
    return ethers.solidityPacked(
      ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
      [entry.operation, entry.to, entry.value ?? 0n, ethers.getBytes(data).length, data]
    )
  }
  const encodeMultiSend = (transactions: string[]): string =>
    multiSendInterface.encodeFunctionData('multiSend', [ethers.concat(transactions)])
  const encodeExecTransaction = (safeTx: {
    to: string
    data: string
    operation: 0 | 1
    value?: bigint
    baseGas?: bigint
    gasPrice?: bigint
    gasToken?: string
    refundReceiver?: string
    signatures?: string
  }): string =>
    execTransactionInterface.encodeFunctionData('execTransaction', [
      safeTx.to,
      safeTx.value ?? 0n,
      safeTx.data,
      safeTx.operation,
      0n,
      safeTx.baseGas ?? 0n,
      safeTx.gasPrice ?? 0n,
      safeTx.gasToken ?? ZeroAddress,
      safeTx.refundReceiver ?? ZeroAddress,
      safeTx.signatures ?? '0x'
    ])

  // `accountOp.accountAddr` is the owner signing the transaction; the call goes to the Safe
  const buildOwnerAccountOp = (data: string, value = 0n): AccountOp => ({
    ...accountOp,
    chainId: 8453n,
    calls: [{ to: SAFE_PROXY, value, data }]
  })

  const humanizeOwnerAccountOp = async (ownerAccountOp: AccountOp) => {
    const descriptors = await getTestErc7730Descriptors(
      ownerAccountOp,
      safeRegistry,
      getSafeProvider()
    )
    const irCalls = humanizeAccountOp(ownerAccountOp, {
      erc7730Descriptors: descriptors,
      nativeAssetSymbol: 'ETH'
    }).calls

    return { descriptor: descriptors[0], irCall: irCalls[0]! }
  }

  const getWarningCodes = (warnings?: HumanizerWarning[]) =>
    (warnings || []).map((warning) => warning.code)

  /** Every native token amount shown anywhere in the visualization, however deeply nested */
  const getShownNativeAmounts = (value: unknown): bigint[] => {
    if (Array.isArray(value)) return value.flatMap(getShownNativeAmounts)
    if (typeof value !== 'object' || value === null) return []

    const record = value as Record<string, unknown>
    const ownAmount =
      record.type === 'token' &&
      record.address === ZeroAddress.toLowerCase() &&
      typeof record.value === 'bigint'
        ? [record.value]
        : []

    return [...ownAmount, ...Object.values(record).flatMap(getShownNativeAmounts)]
  }

  const benignBatch = [encodeBatchEntry({ operation: 0, to: RECIPIENT, value: 1n })]

  test('shows a batch through a known multiSend contract as its calls (control case)', async () => {
    const data = encodeExecTransaction({
      to: multiSendAddr,
      data: encodeMultiSend(benignBatch),
      operation: 1
    })

    const { descriptor, irCall } = await humanizeOwnerAccountOp(buildOwnerAccountOp(data))

    expect(descriptor?.innerCalls).toHaveLength(1)
    expect(getWarningCodes(irCall.warnings)).not.toContain('SAFE{WALLET}_DELEGATE_CALL')
  })

  test('shows a delegate call as a batch only when it goes through a known multiSend contract', async () => {
    const data = encodeExecTransaction({
      to: UNKNOWN_CONTRACT,
      data: encodeMultiSend(benignBatch),
      operation: 1
    })

    const { descriptor, irCall } = await humanizeOwnerAccountOp(buildOwnerAccountOp(data))

    expect(irCall.warnings).toEqual(
      expect.arrayContaining([
        getWarning(
          DELEGATE_CALL_WARNING_CONTENT,
          'SAFE{WALLET}_DELEGATE_CALL',
          undefined,
          UNKNOWN_CONTRACT
        )
      ])
    )
    expect(descriptor?.innerCalls).toBeUndefined()
  })

  test('keeps the delegate call warning when the execTransaction call also sends value', async () => {
    const data = encodeExecTransaction({
      to: UNKNOWN_CONTRACT,
      data: encodeMultiSend(benignBatch),
      operation: 1
    })

    const { irCall } = await humanizeOwnerAccountOp(buildOwnerAccountOp(data, 1n))

    expect(irCall.warnings).toEqual(
      expect.arrayContaining([
        getWarning(
          DELEGATE_CALL_WARNING_CONTENT,
          'SAFE{WALLET}_DELEGATE_CALL',
          undefined,
          UNKNOWN_CONTRACT
        )
      ])
    )
  })

  test('shows the value sent with the execTransaction call', async () => {
    const sentValue = 123456789n
    const data = encodeExecTransaction({
      to: multiSendAddr,
      data: encodeMultiSend(benignBatch),
      operation: 1
    })

    const { irCall } = await humanizeOwnerAccountOp(buildOwnerAccountOp(data, sentValue))

    expect(getShownNativeAmounts(irCall.fullVisualization)).toContain(sentValue)
  })

  test("doesn't show a batch as its calls when part of it can't be read", async () => {
    // Two bytes after the last entry are too few for another entry, so they can't be read
    const data = encodeExecTransaction({
      to: multiSendAddr,
      data: encodeMultiSend([...benignBatch, '0x0102']),
      operation: 1
    })

    const { descriptor, irCall } = await humanizeOwnerAccountOp(buildOwnerAccountOp(data))

    expect(getWarningCodes(irCall.warnings)).toContain('SAFE{WALLET}_MULTISEND_PARSE_FAILED')
    expect(descriptor?.innerCalls).toBeUndefined()
  })

  test("doesn't show a batch as its calls when one of them is a delegate call", async () => {
    const data = encodeExecTransaction({
      to: multiSendAddr,
      data: encodeMultiSend([
        ...benignBatch,
        encodeBatchEntry({ operation: 1, to: UNKNOWN_CONTRACT, data: '0xdd365b8b' })
      ]),
      operation: 1
    })

    const { descriptor, irCall } = await humanizeOwnerAccountOp(buildOwnerAccountOp(data))

    expect(irCall.warnings).toEqual(
      expect.arrayContaining([
        getWarning(
          DELEGATE_CALL_WARNING_CONTENT,
          'SAFE{WALLET}_DELEGATE_CALL',
          undefined,
          UNKNOWN_CONTRACT
        )
      ])
    )
    expect(descriptor?.innerCalls).toBeUndefined()
  })

  test("keeps the gas refund warning when the signatures aren't padded", async () => {
    // 65 bytes of signature are padded to 96 in strict ABI encoding. Safe reads them without the
    // padding, so the 31 trailing zero bytes are dropped, as in the Safe reject test above
    const paddedData = encodeExecTransaction({
      to: RECIPIENT,
      data: '0x',
      operation: 0,
      baseGas: 500000n,
      gasPrice: 1n,
      refundReceiver: RECIPIENT,
      signatures: ethers.hexlify(new Uint8Array(65).fill(1))
    })
    const unpaddedData = paddedData.slice(0, paddedData.length - 31 * 2)

    const { descriptor, irCall } = await humanizeOwnerAccountOp(buildOwnerAccountOp(unpaddedData))

    // The Safe transaction is still read and shown as its single call
    expect(descriptor?.innerCalls).toHaveLength(1)
    expect(getWarningCodes(irCall.warnings)).toContain('SAFE{WALLET}_GAS_REFUND')
  })

  const DATA_OFFSET_WORD = 2
  /** Sets one of the first words of the calldata to `word`, padded to 32 bytes */
  const setAbiWord = (callData: string, wordIndex: number, word: string): string => {
    const wordStart = 10 + wordIndex * 64
    return `${callData.slice(0, wordStart)}${word.padStart(64, '0')}${callData.slice(
      wordStart + 64
    )}`
  }

  test.each([
    ['is strictly encoded', false],
    ["has signatures that aren't padded", true]
  ])(
    'shows the call Safe runs when the data offset points at the value word and the calldata %s',
    async (_name, trimSignaturePadding) => {
      // Safe reads the value word (0) as the length of the data, so it runs an empty call. The
      // 0xdeadbeef bytes where the data is usually encoded aren't part of the call Safe runs
      const strictData = setAbiWord(
        encodeExecTransaction({
          to: RECIPIENT,
          data: '0xdeadbeef',
          operation: 0,
          signatures: ethers.hexlify(new Uint8Array(65).fill(1))
        }),
        DATA_OFFSET_WORD,
        '20'
      )
      const data = trimSignaturePadding
        ? strictData.slice(0, strictData.length - 31 * 2)
        : strictData

      const { descriptor } = await humanizeOwnerAccountOp(buildOwnerAccountOp(data))

      expect(descriptor?.innerCalls).toEqual([{ to: RECIPIENT, value: 0n, data: '0x' }])
    }
  )

  test("doesn't show a call as its inner call when the data offset points at a length past the end of the calldata", async () => {
    // At offset 0 the `to` word is read as the length of the data, far more than there is
    const data = setAbiWord(
      encodeExecTransaction({ to: RECIPIENT, data: '0xdeadbeef', operation: 0 }),
      DATA_OFFSET_WORD,
      '0'
    )

    const { descriptor } = await humanizeOwnerAccountOp(buildOwnerAccountOp(data))

    expect(descriptor?.innerCalls).toBeUndefined()
  })

  /** Sets the 12 bytes in front of the address in an ABI word, which an address leaves empty */
  const setBytesInFrontOfAddress = (callData: string, wordIndex: number): string => {
    const wordStart = 10 + wordIndex * 64
    return `${callData.slice(0, wordStart)}${'f'.repeat(24)}${callData.slice(wordStart + 24)}`
  }
  const REFUND_RECEIVER_WORD = 8
  const GAS_TOKEN_WORD = 7

  test('warns about the gas refund when its receiver word has other bytes in front of the address', async () => {
    const data = encodeExecTransaction({
      to: multiSendAddr,
      data: encodeMultiSend(benignBatch),
      operation: 1,
      baseGas: 500000n,
      gasPrice: 1n,
      refundReceiver: RECIPIENT
    })

    const { irCall } = await humanizeOwnerAccountOp(
      buildOwnerAccountOp(setBytesInFrontOfAddress(data, REFUND_RECEIVER_WORD))
    )

    expect(irCall.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'SAFE{WALLET}_GAS_REFUND', address: RECIPIENT })
      ])
    )
  })

  test('warns about the gas refund when its token word has other bytes in front of the address', async () => {
    const data = encodeExecTransaction({
      to: multiSendAddr,
      data: encodeMultiSend(benignBatch),
      operation: 1,
      baseGas: 500000n,
      gasPrice: 1n,
      gasToken: RECIPIENT,
      refundReceiver: RECIPIENT
    })

    const { irCall } = await humanizeOwnerAccountOp(
      buildOwnerAccountOp(setBytesInFrontOfAddress(data, GAS_TOKEN_WORD))
    )

    expect(getWarningCodes(irCall.warnings)).toContain('SAFE{WALLET}_GAS_REFUND')
  })

  test('warns about the gas refund and shows it without any ERC-7730 descriptor', () => {
    const data = encodeExecTransaction({
      to: UNKNOWN_CONTRACT,
      data: '0x',
      operation: 0,
      baseGas: 500000n,
      gasPrice: 1n,
      refundReceiver: RECIPIENT
    })

    const [irCall] = humanizeAccountOp(buildOwnerAccountOp(data), {}).calls

    expect(getWarningCodes(irCall!.warnings)).toContain('SAFE{WALLET}_GAS_REFUND')
    expect(irCall!.fullVisualization?.intent).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'label', content: 'Gas refund to' })])
    )
  })

  test('warns about a delegate call when the operation word holds more than a 0 or a 1', () => {
    const OPERATION_WORD = 3
    const data = encodeExecTransaction({
      to: UNKNOWN_CONTRACT,
      data: '0x',
      operation: 1
    })
    // Safe reads `operation` as a uint8, but the word can hold more: 0x0101 instead of 0x01
    const operationWordEnd = 10 + (OPERATION_WORD + 1) * 64
    const dataWithWideOperation = `${data.slice(0, operationWordEnd - 4)}0101${data.slice(
      operationWordEnd
    )}`

    const [irCall] = humanizeAccountOp(buildOwnerAccountOp(dataWithWideOperation), {}).calls

    expect(irCall!.warnings).toEqual(
      expect.arrayContaining([
        getWarning(
          DELEGATE_CALL_WARNING_CONTENT,
          'SAFE{WALLET}_DELEGATE_CALL',
          undefined,
          UNKNOWN_CONTRACT
        )
      ])
    )
  })

  test("doesn't list the calls of a batch for a contract that isn't a known multiSend contract", () => {
    const data = encodeExecTransaction({
      to: UNKNOWN_CONTRACT,
      data: encodeMultiSend(benignBatch),
      operation: 1
    })

    const [irCall] = humanizeAccountOp(buildOwnerAccountOp(data), {}).calls

    expect(irCall!.fullVisualization?.intent).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'action', content: 'Batch of transactions' })
      ])
    )
    expect(getWarningCodes(irCall!.warnings)).toContain('SAFE{WALLET}_DELEGATE_CALL')
  })

  test('lists the calls of a batch for a known multiSend contract', () => {
    const data = encodeExecTransaction({
      to: multiSendAddr,
      data: encodeMultiSend(benignBatch),
      operation: 1
    })

    const [irCall] = humanizeAccountOp(buildOwnerAccountOp(data), {}).calls

    expect(irCall!.fullVisualization?.intent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'action', content: 'Batch of transactions' })
      ])
    )
  })

  test('shows an owner executing an empty call to the Safe as a cancel', () => {
    const data = encodeExecTransaction({ to: SAFE_PROXY, data: '0x', operation: 0 })

    const [irCall] = humanizeAccountOp(buildOwnerAccountOp(data), {}).calls

    expect(irCall!.fullVisualization?.intent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'action', content: 'Cancel' }),
        expect.objectContaining({ type: 'label', content: 'currently queued transaction' })
      ])
    )
  })

  test("doesn't show the owner's own nonce as the nonce of the Safe transaction it cancels", () => {
    const data = encodeExecTransaction({ to: ZeroAddress, data: '0x', operation: 0 })
    // The nonce of the owner's own account, not of the Safe
    const ownerAccountOp: AccountOp = { ...buildOwnerAccountOp(data), nonce: 7n }

    const [irCall] = humanizeAccountOp(ownerAccountOp, {}).calls

    expect(irCall!.fullVisualization?.intent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'action', content: 'Cancel' }),
        expect.objectContaining({ type: 'label', content: 'currently queued transaction' })
      ])
    )
    expect(irCall!.fullVisualization?.intent).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'label', content: 'nonce 7' })])
    )
  })

  // Every MultiSend and MultiSendCallOnly deployment in `@safe-global/safe-deployments`, listed
  // here on their own so dropping one from allowedMulticallContracts fails this test
  test.each([
    ['v1.1.1 MultiSend', '0x8D29bE29923b68abfDD21e541b9374737B49cdAD'],
    ['v1.3.0 MultiSend', '0xA238CBeb142c10Ef7Ad8442C6D1f9E89e07e7761'],
    ['v1.3.0 MultiSend (eip155)', '0x998739BFdAAdde7C933B942a68053933098f9EDa'],
    ['v1.3.0 MultiSend (zksync)', '0x0dFcccB95225ffB03c6FBB2559B530C2B7C8A912'],
    ['v1.3.0 MultiSendCallOnly', '0x40A2aCCbd92BCA938b02010E17A5b8929b49130D'],
    ['v1.3.0 MultiSendCallOnly (eip155)', '0xA1dabEF33b3B82c7814B6D82A79e50F4AC44102B'],
    ['v1.3.0 MultiSendCallOnly (zksync)', '0xf220D3b4DFb23C4ade8C88E526C1353AbAcbC38F'],
    ['v1.4.1 MultiSend', '0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526'],
    ['v1.4.1 MultiSend (zksync)', '0x309D0B190FeCCa8e1D5D8309a16F7e3CB133E885'],
    ['v1.4.1 MultiSendCallOnly', '0x9641d764fc13c8B624c04430C7356C1C7C8102e2'],
    ['v1.4.1 MultiSendCallOnly (zksync)', '0x0408EF011960d02349d50286D20531229BCef773'],
    ['v1.5.0 MultiSend', '0x218543288004CD07832472D464648173c77D7eB7'],
    ['v1.5.0 MultiSendCallOnly', '0xA83c336B20401Af773B6219BA5027174338D1836']
  ])(
    'shows a batch through Safe %s as its calls, without a warning',
    async (_name, batchContract) => {
      const data = encodeExecTransaction({
        to: batchContract,
        data: encodeMultiSend(benignBatch),
        operation: 1
      })

      const { descriptor, irCall } = await humanizeOwnerAccountOp(buildOwnerAccountOp(data))

      expect(descriptor?.innerCalls).toHaveLength(1)
      expect(getWarningCodes(irCall.warnings)).not.toContain('SAFE{WALLET}_DELEGATE_CALL')
    }
  )

  describe('with the bundled Safe descriptor', () => {
    const humanizeWithBundledRegistry = async (ownerAccountOp: AccountOp) => {
      const descriptors = await getTestErc7730Descriptors(
        ownerAccountOp,
        BUNDLED_ERC7730_REGISTRY,
        getSafeProvider()
      )
      const irCalls = humanizeAccountOp(ownerAccountOp, {
        erc7730Descriptors: descriptors,
        nativeAssetSymbol: 'ETH'
      }).calls

      return { descriptor: descriptors[0], irCall: irCalls[0]! }
    }

    const getRowLabels = (fullVisualization?: HumanizerStructuredVisualization): string[] =>
      (fullVisualization?.fields || []).flatMap((row) =>
        row.content.type === 'single' ? [row.content.label] : []
      )

    test('shows a batch through a known multiSend contract as its calls', async () => {
      const data = encodeExecTransaction({
        to: multiSendAddr,
        data: encodeMultiSend(benignBatch),
        operation: 1
      })

      const { descriptor, irCall } = await humanizeWithBundledRegistry(buildOwnerAccountOp(data))

      expect(descriptor?.innerCalls).toHaveLength(1)
      expect(getWarningCodes(irCall.warnings)).not.toContain('SAFE{WALLET}_DELEGATE_CALL')
    })

    test('shows a delegate call to an unknown contract as the execTransaction call, with its operation and warning', async () => {
      const data = encodeExecTransaction({
        to: UNKNOWN_CONTRACT,
        data: encodeMultiSend(benignBatch),
        operation: 1
      })

      const { descriptor, irCall } = await humanizeWithBundledRegistry(buildOwnerAccountOp(data))

      expect(descriptor?.innerCalls).toBeUndefined()
      expect(descriptor?.path).toBe('registry/safe/calldata-SafeL2-1.4.1.json')
      expect(getRowLabels(irCall.fullVisualization)).toEqual(
        expect.arrayContaining(['Operation type', 'To'])
      )
      expect(irCall.warnings).toEqual(
        expect.arrayContaining([
          getWarning(
            DELEGATE_CALL_WARNING_CONTENT,
            'SAFE{WALLET}_DELEGATE_CALL',
            undefined,
            UNKNOWN_CONTRACT
          )
        ])
      )
    })

    test('shows a call whose operation word holds more than a 0 or a 1 as the execTransaction call, with the delegate call warning', async () => {
      const OPERATION_WORD = 3
      const data = encodeExecTransaction({ to: RECIPIENT, data: '0x', operation: 0 })
      // Safe keeps only the last byte of the word, so 0x0100 runs as a plain call, but the
      // Safe module reads all of it (256) and warns about a delegate call
      const operationWordEnd = 10 + (OPERATION_WORD + 1) * 64
      const dataWithWideOperation = `${data.slice(0, operationWordEnd - 4)}0100${data.slice(
        operationWordEnd
      )}`

      const { descriptor, irCall } = await humanizeWithBundledRegistry(
        buildOwnerAccountOp(dataWithWideOperation)
      )

      expect(descriptor?.innerCalls).toBeUndefined()
      expect(descriptor?.path).toBe('registry/safe/calldata-SafeL2-1.4.1.json')
      expect(getRowLabels(irCall.fullVisualization)).toEqual(
        expect.arrayContaining(['Operation type', 'To'])
      )
      expect(irCall.warnings).toEqual(
        expect.arrayContaining([
          getWarning(
            DELEGATE_CALL_WARNING_CONTENT,
            'SAFE{WALLET}_DELEGATE_CALL',
            undefined,
            RECIPIENT
          )
        ])
      )
    })

    test('shows the value sent with the execTransaction call', async () => {
      const sentValue = 123456789n
      const data = encodeExecTransaction({
        to: multiSendAddr,
        data: encodeMultiSend(benignBatch),
        operation: 1
      })

      const { descriptor, irCall } = await humanizeWithBundledRegistry(
        buildOwnerAccountOp(data, sentValue)
      )

      expect(descriptor?.innerCalls).toBeUndefined()
      expect(getShownNativeAmounts(irCall.fullVisualization)).toContain(sentValue)
    })

    test("warns about the gas refund of a call that isn't shown as its inner calls", async () => {
      const data = encodeExecTransaction({
        to: UNKNOWN_CONTRACT,
        data: encodeMultiSend(benignBatch),
        operation: 1,
        baseGas: 500000n,
        gasPrice: 1n,
        refundReceiver: RECIPIENT
      })

      const { descriptor, irCall } = await humanizeWithBundledRegistry(buildOwnerAccountOp(data))

      expect(descriptor?.innerCalls).toBeUndefined()
      expect(getWarningCodes(irCall.warnings)).toContain('SAFE{WALLET}_GAS_REFUND')
    })
  })
})

describe('1inch Limit Order Protocol orders with the bundled descriptors', () => {
  const ROUTER = '0x111111125421cA6dc452d289314280a0f8842A65'
  const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
  const WETH = WETH_ADDRESS
  const OTHER_SIDE = '0x2b5ad5c4795c026514f8317c7a215e218dccd6cf'
  const HAS_EXTENSION = 1n << 249n
  const POST_INTERACTION = 1n << 251n
  const NO_PARTIAL_FILLS = 1n << 255n
  const MAKER_AMOUNT = 1n << 255n
  const SELL = 1000_000000n // 1,000 USDC
  const WANT = 300000000000000000n // 0.3 WETH

  /** The token rows of a visualization, as `label: amount of token` */
  const getTokenRows = (visualization: HumanizerStructuredVisualization | undefined) =>
    (visualization?.fields || []).flatMap((row) =>
      getRowValues(row)
        .filter((value) => value.type === 'token')
        .map((value) => `${getRowLabel(row)}: ${value.value} of ${value.address}`)
    )

  describe('signing an order', () => {
    const getOrderMessage = (salt: bigint, makerTraits: bigint) =>
      ({
        fromRequestId: 1,
        accountAddr: accountOp.accountAddr,
        chainId: 1n,
        signature: null,
        content: {
          kind: 'typedMessage',
          types: {
            EIP712Domain: [
              { name: 'name', type: 'string' },
              { name: 'version', type: 'string' },
              { name: 'chainId', type: 'uint256' },
              { name: 'verifyingContract', type: 'address' }
            ],
            Order: [
              { name: 'salt', type: 'uint256' },
              { name: 'maker', type: 'address' },
              { name: 'receiver', type: 'address' },
              { name: 'makerAsset', type: 'address' },
              { name: 'takerAsset', type: 'address' },
              { name: 'makingAmount', type: 'uint256' },
              { name: 'takingAmount', type: 'uint256' },
              { name: 'makerTraits', type: 'uint256' }
            ]
          },
          domain: {
            name: '1inch Aggregation Router',
            version: '6',
            chainId: '1',
            verifyingContract: ROUTER
          },
          primaryType: 'Order',
          message: {
            salt: salt.toString(),
            maker: accountOp.accountAddr,
            receiver: ZeroAddress,
            makerAsset: USDC,
            takerAsset: WETH,
            makingAmount: SELL.toString(),
            takingAmount: WANT.toString(),
            makerTraits: makerTraits.toString()
          }
        }
      }) as any

    const humanizeOrder = async (salt: bigint, makerTraits: bigint) => {
      const message = getOrderMessage(salt, makerTraits)
      const descriptor = await getTestErc7730MessageDescriptor(message, BUNDLED_ERC7730_REGISTRY)
      expect(descriptor?.path).toBe('registry/1inch/eip712-AggregationRouterV6.json')

      return humanizeMessage(message, { erc7730Descriptor: descriptor! })
    }

    test('shows the amount asked for an order without an extension, with no warning', async () => {
      const irMessage = await humanizeOrder(7n, NO_PARTIAL_FILLS)

      expect(getTokenRows(irMessage.fullVisualization)).toEqual([
        `Send: ${SELL} of ${USDC}`,
        `Receive minimum: ${WANT} of ${WETH}`
      ])
      expect(irMessage.warnings).toEqual([])
    })

    // The salt of an order with an extension ends with the hash of the extension, which isn't part
    // of the message. An extension can set the amount the order receives when it is filled.
    test.each([
      ['an extension', HAS_EXTENSION],
      ['a call after the fill', POST_INTERACTION],
      [
        'an extension and a call after the fill',
        HAS_EXTENSION | POST_INTERACTION | NO_PARTIAL_FILLS
      ]
    ])(
      "doesn't promise the amount asked for an order with %s, and warns",
      async (_, makerTraits) => {
        const salt = (7n << 160n) | 0xcfa510ca35732dad323788bd714067652d2e9cb6n
        const irMessage = await humanizeOrder(salt, makerTraits)

        expect(getTokenRows(irMessage.fullVisualization)).toEqual([`Send: ${SELL} of ${USDC}`])
        expect(irMessage.warnings?.map((warning) => warning.code)).toEqual([
          'ONE_INCH_ORDER_AMOUNT_NOT_GUARANTEED'
        ])
      }
    )
  })

  describe('filling an order', () => {
    const ORDER =
      '(uint256 salt,uint256 maker,uint256 receiver,uint256 makerAsset,uint256 takerAsset,uint256 makingAmount,uint256 takingAmount,uint256 makerTraits)'
    const routerInterface = new ethers.Interface([
      `function fillOrder(${ORDER} order,bytes32 r,bytes32 vs,uint256 amount,uint256 takerTraits) payable returns (uint256,uint256,bytes32)`
    ])

    // The account fills an order of the other side, which gives WETH for USDC
    const humanizeFill = async (
      order: { makingAmount: bigint; takingAmount: bigint; makerTraits?: bigint },
      amount: bigint,
      takerTraits: bigint
    ) => {
      const data = routerInterface.encodeFunctionData('fillOrder', [
        [
          101n,
          BigInt(OTHER_SIDE),
          0n,
          BigInt(WETH),
          BigInt(USDC),
          order.makingAmount,
          order.takingAmount,
          order.makerTraits ?? 0n
        ],
        ethers.ZeroHash,
        ethers.ZeroHash,
        amount,
        takerTraits
      ])
      const fillAccountOp = { ...accountOp, chainId: 1n, calls: [{ to: ROUTER, value: 0n, data }] }
      const descriptors = await getTestErc7730Descriptors(fillAccountOp, BUNDLED_ERC7730_REGISTRY)
      expect(descriptors[0]?.path).toBe('registry/1inch/calldata-AggregationRouterV6.json')

      return humanizeAccountOp(fillAccountOp, { erc7730Descriptors: descriptors }).calls[0]!
    }

    test('shows what the account sends and receives for the whole order', async () => {
      const irCall = await humanizeFill({ makingAmount: WANT, takingAmount: SELL }, SELL, 0n)

      expect(getTokenRows(irCall.fullVisualization)).toEqual([
        `Amount to Send: ${SELL} of ${USDC}`,
        `Amount to Receive: ${WANT} of ${WETH}`
      ])
    })

    test('shows what the account receives when it fills only a small part of a large order', async () => {
      const irCall = await humanizeFill({ makingAmount: WANT, takingAmount: SELL * WANT }, SELL, 0n)

      expect(getTokenRows(irCall.fullVisualization)).toEqual([
        `Amount to Send: ${SELL} of ${USDC}`,
        `Amount to Receive: 1 of ${WETH}`
      ])
    })

    test('counts the fill amount in the token the order gives when the fill says so', async () => {
      // 1 WETH for 10,000 USDC, of which the account takes 1,000,000 wei of WETH
      const irCall = await humanizeFill(
        { makingAmount: WANT, takingAmount: (WANT * 10000_000000n) / 1_000000n },
        1_000000n,
        MAKER_AMOUNT
      )

      expect(getTokenRows(irCall.fullVisualization)).toEqual([
        `Amount to Send: ${10000_000000n} of ${USDC}`,
        `Amount to Receive: ${1_000000n} of ${WETH}`
      ])
    })

    test('shows the limit the fill enforces as the minimum or the maximum', async () => {
      const minimumToReceive = WANT - 1n
      const sellFill = await humanizeFill(
        { makingAmount: WANT, takingAmount: SELL },
        SELL,
        minimumToReceive
      )
      expect(getTokenRows(sellFill.fullVisualization)).toEqual([
        `Amount to Send: ${SELL} of ${USDC}`,
        `Minimum to Receive: ${minimumToReceive} of ${WETH}`
      ])

      const maximumToSend = SELL + 1n
      const buyFill = await humanizeFill(
        { makingAmount: WANT, takingAmount: SELL },
        WANT,
        MAKER_AMOUNT | maximumToSend
      )
      expect(getTokenRows(buyFill.fullVisualization)).toEqual([
        `Maximum to Send: ${maximumToSend} of ${USDC}`,
        `Amount to Receive: ${WANT} of ${WETH}`
      ])
    })

    test("doesn't work out an amount set by the extension of an order", async () => {
      const irCall = await humanizeFill(
        { makingAmount: WANT, takingAmount: SELL, makerTraits: HAS_EXTENSION },
        SELL,
        0n
      )

      expect(getTokenRows(irCall.fullVisualization)).toEqual([`Amount to Send: ${SELL} of ${USDC}`])
    })
  })
})
