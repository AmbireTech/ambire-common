import isSameAddr from '../../../../utils/isSameAddr'

export type OneInchContractName =
  | 'routerV3'
  | 'routerV4'
  | 'routerV5'
  | 'routerV6'
  | 'nativeOrderFactory'
  | 'limitOrderProtocolV2'

/**
 * The 1inch contracts and the networks each one is on. Matched by network too, because some of these
 * addresses hold a different contract on another network. The addresses are from the 1inch
 * limit-order-protocol README and SDKs, and the contract at each one was checked on its network. A
 * new contract or network is not described by the 1inch modules until it is added here. The update of
 * the ERC-7730 registry fails when it adds a 1inch address that is not here (see
 * `scripts/erc7730/amendments.ts`).
 */
export const ONE_INCH_CONTRACTS: {
  name: OneInchContractName
  address: string
  chainIds: bigint[]
}[] = [
  {
    name: 'routerV6',
    address: '0x111111125421cA6dc452d289314280a0f8842A65',
    chainIds: [
      1n,
      10n,
      25n,
      56n,
      100n,
      130n,
      137n,
      143n,
      146n,
      250n,
      8217n,
      8453n,
      42161n,
      43114n,
      59144n,
      1313161554n
    ]
  },
  // zkSync
  {
    name: 'routerV6',
    address: '0x6fd4383cB451173D5f9304F041C7BCBf27d561fF',
    chainIds: [324n]
  },
  // HyperEVM
  {
    name: 'routerV6',
    address: '0x5281602aDc446A94eb48D055f514A6d8D5bee176',
    chainIds: [999n]
  },
  // Robinhood Chain
  {
    name: 'routerV6',
    address: '0x5A705DE8982235a7fa45bB83dCaCf03a211389C7',
    chainIds: [4663n]
  },
  // Arc
  {
    name: 'routerV6',
    address: '0xE08CAb0828a67291EC4Af1FB3e7f867e206A6bdA',
    chainIds: [5042n]
  },
  {
    name: 'routerV5',
    address: '0x1111111254EEB25477B68fb85Ed929f73A960582',
    chainIds: [1n, 10n, 56n, 100n, 137n, 250n, 8217n, 8453n, 42161n, 43114n, 1313161554n]
  },
  // zkSync
  {
    name: 'routerV5',
    address: '0x6e2B76966cbD9cF4cC2Fa0D76d24d5241E0ABC2F',
    chainIds: [324n]
  },
  {
    name: 'routerV4',
    address: '0x1111111254fb6c44bAC0beD2854e76F90643097d',
    chainIds: [1n, 56n, 100n, 137n, 250n, 8217n, 42161n, 43114n, 1313161554n]
  },
  {
    name: 'routerV3',
    address: '0x11111112542D85B3EF69AE05771c2dCCff4fAa26',
    chainIds: [1n, 10n, 56n, 137n, 42161n, 43114n]
  },
  {
    name: 'nativeOrderFactory',
    address: '0xe12E0f117d23a5ccc57f8935CD8c4E80cD91FF01',
    chainIds: [1n, 10n, 56n, 100n, 130n, 137n, 146n, 8453n, 42161n, 43114n, 59144n]
  },
  // zkSync
  {
    name: 'nativeOrderFactory',
    address: '0xfd1d18173d2f179a45bf21f755a261aae7c2d769',
    chainIds: [324n]
  },
  // Robinhood Chain
  {
    name: 'nativeOrderFactory',
    address: '0xc4d4d760b101eb6b2ae92fcf7bf3ff8bf0a9f75b',
    chainIds: [4663n]
  },
  // Cronos, Monad, HyperEVM and Arc
  {
    name: 'nativeOrderFactory',
    address: '0x14b19fccaf92862eddb2cf361718d300f171ab03',
    chainIds: [25n, 143n, 999n, 5042n]
  },
  {
    name: 'limitOrderProtocolV2',
    address: '0x119c71D3BbAC22029622cbaEc24854d3D32D2828',
    chainIds: [1n]
  },
  {
    name: 'limitOrderProtocolV2',
    address: '0x11431a89893025D2a48dCA4EddC396f8C8117187',
    chainIds: [10n]
  },
  {
    name: 'limitOrderProtocolV2',
    address: '0x1e38Eff998DF9d3669E32f4ff400031385Bf6362',
    chainIds: [56n]
  },
  {
    name: 'limitOrderProtocolV2',
    address: '0x94Bc2a1C732BcAd7343B25af48385Fe76E08734f',
    chainIds: [137n]
  },
  {
    name: 'limitOrderProtocolV2',
    address: '0x7F069df72b7A39bCE9806e3AfaF579E54D8CF2b9',
    chainIds: [42161n]
  }
]

/** Which 1inch contract is at this address on this network, or undefined when it is none of them */
export const getOneInchContractName = (
  chainId: bigint,
  address: string | null | undefined
): OneInchContractName | undefined =>
  ONE_INCH_CONTRACTS.find(
    (contract) =>
      !!address && contract.chainIds.includes(chainId) && isSameAddr(contract.address, address)
  )?.name
