/**
 * The kinds of Morpho's other Bundler3 adapters: one wraps tokens for markets that need a wrapped
 * token, the others move a loan from Aave or Compound to Morpho. Each kind has its own functions.
 */
export type OtherAdapterKind =
  | 'erc20Wrapper'
  | 'aaveV2Migration'
  | 'aaveV3Migration'
  | 'aaveV3OptimizerMigration'
  | 'compoundV2Migration'
  | 'compoundV3Migration'

/**
 * The Morpho Bundler3 contracts on each network (by chain id), and the contracts that its bundle
 * steps call and that this module decodes: GeneralAdapter1 (EthereumGeneralAdapter1 on Ethereum),
 * the Public Allocator and, where Morpho lists them, ParaswapAdapter, ERC20WrapperAdapter and the
 * migration adapters. Source: `@morpho-org/morpho-ts` (morpho-org/sdks commit d98eca535f,
 * `packages/morpho-ts/src/addresses.ts`), the last version that lists Bundler3. Morpho's docs no
 * longer list it. Checked on-chain (2026-12-09): the `BUNDLER3()` of every adapter returns the
 * Bundler3 address and the Public Allocator has code, on every network but Lisk, Corn and Camp (no
 * public RPC answered there).
 */
export const BUNDLER3_DEPLOYMENTS: Record<
  string,
  {
    bundler3: string
    generalAdapter1: string
    publicAllocator?: string
    paraswapAdapter?: string
    otherAdapters?: { address: string; kind: OtherAdapterKind }[]
  }
> = {
  // EthMainnet
  '1': {
    bundler3: '0x6566194141eefa99Af43Bb5Aa71460Ca2Dc90245',
    generalAdapter1: '0x4A6c312ec70E8747a587EE860a0353cd42Be0aE0',
    publicAllocator: '0xfd32fA2ca22c76dD6E550706Ad913FC6CE91c75D',
    paraswapAdapter: '0x03b5259Bd204BfD4A616E5B79b0B786d90c6C38f',
    otherAdapters: [
      { address: '0xf83D17dFE160597b19e4FdD8ea61A23e9a87F962', kind: 'erc20Wrapper' }, // ERC20WrapperAdapter
      { address: '0x9B89c07f480Df1945279031b5fC6fF241b8f1101', kind: 'compoundV2Migration' }, // CompoundV2MigrationAdapter
      { address: '0xdBa5bdE29eA030Bfa6A608592dFcA1D02CB26773', kind: 'compoundV3Migration' }, // CompoundV3MigrationAdapter
      { address: '0x40288815C399709dFC0875A384B637fFe387961B', kind: 'aaveV2Migration' }, // AaveV2MigrationAdapter
      { address: '0xb09e40EbE31b738fbf20289270a397118707D475', kind: 'aaveV3Migration' }, // AaveV3CoreMigrationAdapter
      { address: '0x2CC8d502a65824B4cF9A58DB03490bA024BDB806', kind: 'aaveV3Migration' }, // AaveV3PrimeMigrationAdapter
      { address: '0x4011dc6581fA05F9B0c7A12AdCd676e2b1a59ca3', kind: 'aaveV3Migration' }, // AaveV3EtherFiMigrationAdapter
      { address: '0x9e2ea2d5785598a163D569D795f286F5C55ad972', kind: 'aaveV3OptimizerMigration' } // AaveV3OptimizerMigrationAdapter
    ]
  },
  // BaseMainnet
  '8453': {
    bundler3: '0x6BFd8137e702540E7A42B74178A4a49Ba43920C4',
    generalAdapter1: '0xb98c948CFA24072e58935BC004a8A7b376AE746A',
    publicAllocator: '0xA090dD1a701408Df1d4d0B85b716c87565f90467',
    paraswapAdapter: '0x6abE8ABd0275E5564ed1336F0243A52C32562F71',
    otherAdapters: [
      { address: '0xdeEf55F0A7366cC3Baf5E04313269389Fe17E9AE', kind: 'erc20Wrapper' }, // ERC20WrapperAdapter
      { address: '0x85D4812Ef92c040d4270eD8547b6835e41FbbB70', kind: 'compoundV3Migration' }, // CompoundV3MigrationAdapter
      { address: '0xb27Aa2a964eAd5ed661D86974b37e4fB995b36f5', kind: 'aaveV3Migration' } // AaveV3CoreMigrationAdapter
    ]
  },
  // PolygonMainnet
  '137': {
    bundler3: '0x2d9C3A9E67c966C711208cc78b34fB9E9f8db589',
    generalAdapter1: '0xB261B51938A9767406ef83bbFbaAFE16691b7047',
    publicAllocator: '0xfac15aff53ADd2ff80C2962127C434E8615Df0d3',
    paraswapAdapter: '0x5F2617F12D1fDd1e43e72Cb80C92dFcE8124Db8d',
    otherAdapters: [
      { address: '0xB34D2f54139bA12defC315C0822aDf9A5eB9A9b7', kind: 'compoundV3Migration' }, // CompoundV3MigrationAdapter
      { address: '0x43980Ae597f12Ff64690506b2AEEFFb4D8BeAF2a', kind: 'aaveV2Migration' }, // AaveV2MigrationAdapter
      { address: '0xEcB1662a1dff5C20650CF98c3334d2fddcD50742', kind: 'aaveV3Migration' } // AaveV3CoreMigrationAdapter
    ]
  },
  // ArbitrumMainnet
  '42161': {
    bundler3: '0x1FA4431bC113D308beE1d46B0e98Cb805FB48C13',
    generalAdapter1: '0x9954aFB60BB5A222714c478ac86990F221788B88',
    publicAllocator: '0x769583Af5e9D03589F159EbEC31Cc2c23E8C355E',
    paraswapAdapter: '0xAA5c30C1482c189cA0d56057D3ac4dD7Af1e4726',
    otherAdapters: [
      { address: '0x1923670d4F4eB7435d865E7477d28FEAFfA40C93', kind: 'aaveV3Migration' }, // AaveV3CoreMigrationAdapter
      { address: '0x86Ca77a4a37A9CDBe9bBf4975F6d69531B96444b', kind: 'compoundV3Migration' } // CompoundV3MigrationAdapter
    ]
  },
  // OptimismMainnet
  '10': {
    bundler3: '0xFBCd3C258feB131D8E038F2A3a670A7bE0507C05',
    generalAdapter1: '0x79481C87f24A3C4332442A2E9faaf675e5F141f0',
    publicAllocator: '0x0d68a97324E602E02799CD83B42D337207B40658',
    paraswapAdapter: '0x31F539f4Ed14fA1fd18781e93f6739249692aDC5'
  },
  // WorldChainMainnet
  '480': {
    bundler3: '0x3D07BF2FFb23248034bF704F3a4786F1ffE2a448',
    generalAdapter1: '0x30fa9A3cF56931ACEea42E28D35519a97D90aA67',
    publicAllocator: '0xef9889B4e443DEd35FA0Bd060f2104Cca94e6A43'
  },
  // FraxtalMainnet
  '252': {
    bundler3: '0xA7a414823Ef0F8CFb2c4f67f2F445DA940641d91',
    generalAdapter1: '0x228dDF333DDf6D1895dA1dE8a846EDD27F1284eD',
    publicAllocator: '0x37a888192165fC39884f87c64E2476BfD2C09675'
  },
  // ScrollMainnet
  '534352': {
    bundler3: '0x60F9159d4dCd724e743212416FD57d8aC0B60768',
    generalAdapter1: '0xD2780fae0869cDc06EE202152304A39653361525',
    publicAllocator: '0x8a7f671E45E51dE245649Cf916cA0256FB8a9927'
  },
  // InkMainnet
  '57073': {
    bundler3: '0x7db0F1E2bf1f47ec82220090F388d75D8B9BB6BC',
    generalAdapter1: '0xB8B2aDdCDe1cdC94AaE18a0F8A19df03D8683610',
    publicAllocator: '0x85416891752a6B81106c1C2999AE1AF5d8Cd3357'
  },
  // Unichain
  '130': {
    bundler3: '0x7DD85759182495AF7F6757DA75036d24A9B58bc3',
    generalAdapter1: '0xC11329d19C2275c9E759867e879ECFcEeD7e30A0',
    publicAllocator: '0xB0c9a107fA17c779B3378210A7a593e88938C7C9',
    paraswapAdapter: '0xAa870Da2a9F611A3A53d0D2AEe5664B3700a59c9',
    otherAdapters: [
      { address: '0x617f8d7885CCE689115Af04576F7cB6F2534fA9a', kind: 'compoundV3Migration' } // CompoundV3MigrationAdapter
    ]
  },
  // SonicMainnet
  '146': {
    bundler3: '0xB06F1Ad8c908b958E596c42973f67F2f1d9a9afF',
    generalAdapter1: '0x31D5aee8D75EEab548cfA0d11C4f9843a5201eaf',
    publicAllocator: '0x6Cef2EDC70D87E8f1623f3096efF05d066E59B36'
  },
  // HemiMainnet
  '43111': {
    bundler3: '0x8eDa6E01a20E3Cd90B3B2AF6F790cB8FADEf3Ea8',
    generalAdapter1: '0x9623090C3943ad63F7d794378273610Dd0deeFD4',
    publicAllocator: '0x4107Ea1746909028d6212B315dE5fE9538F9eb39'
  },
  // ModeMainnet
  '34443': {
    bundler3: '0xFEA0edFa081C8D5960Ec9Bf6684981dB1834305d',
    generalAdapter1: '0xF53925b95Cc409447066cd5c1A7756084b2Ee0a4',
    publicAllocator: '0xEE868Bf3359DA30c10ea472EAEBFC0a06E8F0120'
  },
  // CornMainnet
  '21000000': {
    bundler3: '0x086889F9bdE8349512dD77088A7114E6C1c42Af7',
    generalAdapter1: '0x464a402244bCDdc0c2091D5193E8ffdb2be54Ca9',
    publicAllocator: '0xDFde06e2B2A2D718eE5560b73dA4F830E56A2f10'
  },
  // PlumeMainnet
  '98866': {
    bundler3: '0x5437C8788f4CFbaA55be6FBf30379bc7dd7f69C3',
    generalAdapter1: '0x65ff368930Cb7eB4CA5C5eBC58bb69E6Ed198BA5',
    publicAllocator: '0x58485338D93F4e3b4Bf2Af1C9f9C0aDF087AEf1C'
  },
  // CampMainnet
  '123420001114': {
    bundler3: '0x88A4038BB4A14ecD7301c8Fb1f1e8732c4355D53',
    generalAdapter1: '0x29dcA26F9862CFb8064163ddc3401aaB4D4D05c6',
    publicAllocator: '0x0b7a3A49dafd98363B428cEC966106f29c0eee75'
  },
  // KatanaMainnet
  '747474': {
    bundler3: '0xA8C5e23C9C0DF2b6fF716486c6bBEBB6661548C8',
    generalAdapter1: '0x916Aa175C36E845db45fF6DDB886AE437d403B61',
    publicAllocator: '0x39EB6Da5e88194C82B13491Df2e8B3E213eD2412'
  },
  // EtherlinkMainnet
  '42793': {
    bundler3: '0x69dc8086191437b55775b79C730BB3876397e7D1',
    generalAdapter1: '0xEabdAC78A7f0a9B3dF0e23D69A5a5fF7f580a910',
    publicAllocator: '0x8b8B1bd41d36c06253203CD21463994aB752c1e6'
  },
  // TacMainnet
  '239': {
    bundler3: '0x84b189823D0f84c36728Bb3335dD8C833564e72f',
    generalAdapter1: '0x6D94E7dCA6d8FAE2CF954633C2Cf9c286258E0af',
    publicAllocator: '0x414247afcf1fE3b94C617e7E3A7adB81D8D3208F'
  },
  // LiskMainnet
  '1135': {
    bundler3: '0xD96E5e02580C4EAfE15B5537b25eE3dEe5861e00',
    generalAdapter1: '0x76cFE4BF840C7b461772fE7CDE399f58c4173584',
    publicAllocator: '0xb1E5B1De2a54ab55C412B5ee1E38e46799588103'
  },
  // HyperliquidMainnet
  '999': {
    bundler3: '0xa3F50477AfA601C771874260A3B34B40e244Fa0e',
    generalAdapter1: '0xD7F48aDE56613E8605863832B7B8A1985B934aE4',
    publicAllocator: '0x517505be22D9068687334e69ae7a02fC77edf4Fc'
  },
  // SeiMainnet
  '1329': {
    bundler3: '0xF9457356F18A3349Bb317Ac144c3Bcc62e5761aD',
    generalAdapter1: '0x02e0e71e145f254820B9D89c9E6068f08256F601',
    publicAllocator: '0xD878509446bE2C601f0f032F501851001B159D6B'
  },
  // ZeroGMainnet
  '16661': {
    bundler3: '0xbDaFC7ceF85C5fF69164330F521089C9E15DDDae',
    generalAdapter1: '0xFaD987d0EedfbAC709EC27ee4a94f36A1300a054',
    publicAllocator: '0x28a80F3713735CAD44bD9d7E1da9Fa16b0244497'
  },
  // LineaMainnet
  '59144': {
    bundler3: '0x1Ee8Ec299E8014760D50A4E3CfC3b44Cc2242625',
    generalAdapter1: '0x454dAb6ce9891245696b239b4845a1cDC268255d',
    publicAllocator: '0x2d4cf00e18D48fD030d9b1E2FAAE6e0384C7610B'
  },
  // MonadMainnet
  '143': {
    bundler3: '0x82b684483e844422FD339df0b67b3B111F02c66E',
    generalAdapter1: '0x725AB8CAd931BCb80Fdbf10955a806765cCe00e5',
    publicAllocator: '0xfd70575B732F9482F4197FE1075492e114E97302'
  },
  // StableMainnet
  '988': {
    bundler3: '0xA0bb114F927dF03d9a1a639b9c71F71B0FaFDf1B',
    generalAdapter1: '0x59b1F4376a81e39c466A0A218447E4D36f39A96b',
    publicAllocator: '0xbCB063D4B6D479b209C186e462828CBACaC82DbE'
  },
  // CronosMainnet
  '25': {
    bundler3: '0xb1c59fE6A0DCE25b804F6113C441Bf4F3a4Ab6bC',
    generalAdapter1: '0xCa470cBBc3de56FDe336466f2107cC969174d513',
    publicAllocator: '0xFEAbEf95f3C937Ff4d5fD70005CF3392f8Ca02d5'
  },
  // CeloMainnet
  '42220': {
    bundler3: '0xbd142f98f847c170D51d8B23e5FEBc51FC9a67D9',
    generalAdapter1: '0x3E7544a07157D03a49359eE89f2fCac9a6467230',
    publicAllocator: '0x3Fe12193D178B76BaF4e23a083A64e49ACDE3188'
  },
  // AbstractMainnet
  '2741': {
    bundler3: '0xc13A3Ca3B0120EE6121d1E0ca9Da22fDD7ed28Cd',
    generalAdapter1: '0x3716AA06304D1bC70f553Da44904d13086A4a791',
    publicAllocator: '0x609f3DF49806B5617A0Bd3301f04Ac3CB26d9e82'
  },
  // BitlayerMainnet
  '200901': {
    bundler3: '0x82b3ea7558Fc383b949fa42Db7ee3eB101447B96',
    generalAdapter1: '0xa87F1422Df88B5f490203D71e2f8e7244843E62F',
    publicAllocator: '0x3A1db0038361528756bED147abe3d41255c7128c'
  },
  // BscMainnet
  '56': {
    bundler3: '0x16D40b9DF1497468195BFAfeb2718e486E15bF91',
    generalAdapter1: '0x87c93660ECe6E68C6492EabBbBdbaafA102ae3a3',
    publicAllocator: '0x842bEccF8eBC11006c4bE96DEfE09b60326D0495',
    paraswapAdapter: '0xBb12B012Fa31f7FE418236cAf625713Edc852F82'
  },
  // SoneiumMainnet
  '1868': {
    bundler3: '0x461378B79d400c963F48F57b3a99416bc3C5c6a6',
    generalAdapter1: '0xA47EeDE3Aac741B830E394B2e291f6774BD8bb48',
    publicAllocator: '0x76f93A21573014Ab7d634D3204818922A234249e'
  },
  // TempoMainnet
  '4217': {
    bundler3: '0x5A3B829dcDBE1979cdD9F648Afb6D39dCF805E33',
    generalAdapter1: '0x3a2A86bD16629B054f7f3d87F0a7570F3881a43c'
  },
  // EdenMainnet
  '714': {
    bundler3: '0x4D403d6a3D25A865Ed57caef884f076E0fa00eCa',
    generalAdapter1: '0x9B05CCA3299E3558a324f72aaB4D404625557B3D'
  },
  // PharosMainnet
  '1672': {
    bundler3: '0x3c90c09F8c5d927a117F681fB924952DbbD99120',
    generalAdapter1: '0x0A5819708bCAD9C716dFD58ecB58cF91399A53f8'
  },
  // GensynMainnet
  '685689': {
    bundler3: '0xE09314FE5Fc41FEc8f3e6042085dD3CeE24c877c',
    generalAdapter1: '0x79e6825ccb881d276f988a5dA8125e1c6BEa07Ae'
  },
  // FlareMainnet
  '14': {
    bundler3: '0xb371CFee69984D1F3447D49217889C7388bA2027',
    generalAdapter1: '0x43F4861c9E7f584cFDc9B6BA3F0c2462895BDd67'
  },
  // XdcMainnet
  '50': {
    bundler3: '0xed9bdc3E6081db528b6D5CDDf47EcB05337c62A7',
    generalAdapter1: '0xAB2Ab6A8bb1082C5d8400D6206c6A13cE413e0c0'
  },
  // KaiaMainnet
  '8217': {
    bundler3: '0x27880B18ae04a05F1D603B87AEb2a27491FfaBA9',
    generalAdapter1: '0x8e36C2c6d7771820BF14a75f725f3cf0374a7823'
  },
  // ArcMainnet
  '5042': {
    bundler3: '0x855dbe13C409Df75CAF6a985Cf6993a4D0319Feb',
    generalAdapter1: '0x0AF5BE7BD7B615e94e1d9275414482D028952466'
  },
  // MorphMainnet
  '2818': {
    bundler3: '0xDB83A44Bf8f53966f7A4F7dCE7F8CdAaBCf83628',
    generalAdapter1: '0xcaeec65c85Fe964c8Bd814cb8E4CaF8B06bde776'
  },
  // MegaEthMainnet
  '4326': {
    bundler3: '0xf53D4c8f0f83F697CD6bB303567400cCf411aA63',
    generalAdapter1: '0x74d3cbc721613C8461df92658d0a20dF275Ca31b'
  },
  // RobinhoodMainnet
  '4663': {
    bundler3: '0x6478e9393d4C5bB4d53ee881d1DE78786A0344a6',
    generalAdapter1: '0xc5E188541D107e8B79e43478bDE365F1406665D6'
  }
}
