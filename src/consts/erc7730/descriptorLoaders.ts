// Written by `npm run humanizer:update:erc7730Registry` (`scripts/updateErc7730Registry.ts`).
// Never edit it by hand.

/** A dynamic import of each bundled descriptor, by its path in the registry */
export const ERC7730_DESCRIPTOR_LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  'ambire/registry/cow-protocol/calldata-GPv2Settlement.json': () =>
    import(
      /* webpackChunkName: "erc7730-ambire-registry-cow-protocol" */ './descriptors/ambire/registry/cow-protocol/calldata-GPv2Settlement.json'
    ),
  'ambire/registry/cow-protocol/eip712-GPv2Settlement.json': () =>
    import(
      /* webpackChunkName: "erc7730-ambire-registry-cow-protocol" */ './descriptors/ambire/registry/cow-protocol/eip712-GPv2Settlement.json'
    ),
  'ercs/calldata-erc20-tokens.json': () =>
    import(/* webpackChunkName: "erc7730-ercs" */ './descriptors/ercs/calldata-erc20-tokens.json'),
  'ercs/calldata-erc4626-vaults.json': () =>
    import(
      /* webpackChunkName: "erc7730-ercs" */ './descriptors/ercs/calldata-erc4626-vaults.json'
    ),
  'ercs/eip712-erc2612-permit.json': () =>
    import(/* webpackChunkName: "erc7730-ercs" */ './descriptors/ercs/eip712-erc2612-permit.json'),
  'registry/10102/calldata-ShieldVault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-10102" */ './descriptors/registry/10102/calldata-ShieldVault.json'
    ),
  'registry/10102/calldata-TimeLockRouter.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-10102" */ './descriptors/registry/10102/calldata-TimeLockRouter.json'
    ),
  'registry/10102/calldata-TransferEOALegacyRouter.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-10102" */ './descriptors/registry/10102/calldata-TransferEOALegacyRouter.json'
    ),
  'registry/1inch/calldata-AggregationRouterV3.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-1inch" */ './descriptors/registry/1inch/calldata-AggregationRouterV3.json'
    ),
  'registry/1inch/calldata-AggregationRouterV4-eth.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-1inch" */ './descriptors/registry/1inch/calldata-AggregationRouterV4-eth.json'
    ),
  'registry/1inch/calldata-AggregationRouterV4.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-1inch" */ './descriptors/registry/1inch/calldata-AggregationRouterV4.json'
    ),
  'registry/1inch/calldata-AggregationRouterV5.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-1inch" */ './descriptors/registry/1inch/calldata-AggregationRouterV5.json'
    ),
  'registry/1inch/calldata-AggregationRouterV6.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-1inch" */ './descriptors/registry/1inch/calldata-AggregationRouterV6.json'
    ),
  'registry/1inch/calldata-NativeOrderFactory.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-1inch" */ './descriptors/registry/1inch/calldata-NativeOrderFactory.json'
    ),
  'registry/1inch/common-AggregationRouterV4.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-1inch" */ './descriptors/registry/1inch/common-AggregationRouterV4.json'
    ),
  'registry/1inch/common-AggregationRouterV6.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-1inch" */ './descriptors/registry/1inch/common-AggregationRouterV6.json'
    ),
  'registry/1inch/eip712-1inch-limit-order.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-1inch" */ './descriptors/registry/1inch/eip712-1inch-limit-order.json'
    ),
  'registry/1inch/eip712-AggregationRouterV6.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-1inch" */ './descriptors/registry/1inch/eip712-AggregationRouterV6.json'
    ),
  'registry/aave/calldata-lpv2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-aave" */ './descriptors/registry/aave/calldata-lpv2.json'
    ),
  'registry/aave/calldata-lpv3.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-aave" */ './descriptors/registry/aave/calldata-lpv3.json'
    ),
  'registry/aave/calldata-NativeTokenGateway.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-aave" */ './descriptors/registry/aave/calldata-NativeTokenGateway.json'
    ),
  'registry/aave/calldata-V4MainSpoke.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-aave" */ './descriptors/registry/aave/calldata-V4MainSpoke.json'
    ),
  'registry/aave/calldata-WrappedTokenGatewayV3.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-aave" */ './descriptors/registry/aave/calldata-WrappedTokenGatewayV3.json'
    ),
  'registry/across/calldata-Ethereum_SpokePool.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-across" */ './descriptors/registry/across/calldata-Ethereum_SpokePool.json'
    ),
  'registry/across/calldata-SpokePoolPeriphery.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-across" */ './descriptors/registry/across/calldata-SpokePoolPeriphery.json'
    ),
  'registry/arbitrum/calldata-L1TokenGateways.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-arbitrum" */ './descriptors/registry/arbitrum/calldata-L1TokenGateways.json'
    ),
  'registry/arbitrum/calldata-Outbox.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-arbitrum" */ './descriptors/registry/arbitrum/calldata-Outbox.json'
    ),
  'registry/aster/calldata-AstherusVault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-aster" */ './descriptors/registry/aster/calldata-AstherusVault.json'
    ),
  'registry/avvatar-labs-alia/calldata-AgentIdentityRegistry-base.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-avvatar-labs-alia" */ './descriptors/registry/avvatar-labs-alia/calldata-AgentIdentityRegistry-base.json'
    ),
  'registry/avvatar-labs-alia/calldata-AssetIdentityRegistry-base.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-avvatar-labs-alia" */ './descriptors/registry/avvatar-labs-alia/calldata-AssetIdentityRegistry-base.json'
    ),
  'registry/avvatar-labs-alia/calldata-ScoreEngineV2-base.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-avvatar-labs-alia" */ './descriptors/registry/avvatar-labs-alia/calldata-ScoreEngineV2-base.json'
    ),
  'registry/base/calldata-L1CrossDomainMessenger.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-base" */ './descriptors/registry/base/calldata-L1CrossDomainMessenger.json'
    ),
  'registry/base/calldata-L1StandardBridge.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-base" */ './descriptors/registry/base/calldata-L1StandardBridge.json'
    ),
  'registry/base/calldata-L2ToL1MessagePasser.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-base" */ './descriptors/registry/base/calldata-L2ToL1MessagePasser.json'
    ),
  'registry/base/calldata-OptimismPortal2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-base" */ './descriptors/registry/base/calldata-OptimismPortal2.json'
    ),
  'registry/bedrock/calldata-selini-airdrop.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-bedrock" */ './descriptors/registry/bedrock/calldata-selini-airdrop.json'
    ),
  'registry/bedrock/calldata-selini-delayRedeemRouter.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-bedrock" */ './descriptors/registry/bedrock/calldata-selini-delayRedeemRouter.json'
    ),
  'registry/bedrock/calldata-selini-vault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-bedrock" */ './descriptors/registry/bedrock/calldata-selini-vault.json'
    ),
  'registry/bedrock/calldata-uniBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-bedrock" */ './descriptors/registry/bedrock/calldata-uniBTC.json'
    ),
  'registry/bedrock/calldata-vault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-bedrock" */ './descriptors/registry/bedrock/calldata-vault.json'
    ),
  'registry/bedrock/calldata-vaultWithoutNative.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-bedrock" */ './descriptors/registry/bedrock/calldata-vaultWithoutNative.json'
    ),
  'registry/benqi/calldata-sAVAX.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-benqi" */ './descriptors/registry/benqi/calldata-sAVAX.json'
    ),
  'registry/blast/calldata-Airdrop.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-blast" */ './descriptors/registry/blast/calldata-Airdrop.json'
    ),
  'registry/blast/calldata-AirdropVesting.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-blast" */ './descriptors/registry/blast/calldata-AirdropVesting.json'
    ),
  'registry/blast/calldata-BlastExit.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-blast" */ './descriptors/registry/blast/calldata-BlastExit.json'
    ),
  'registry/blast/calldata-L1BlastBridge.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-blast" */ './descriptors/registry/blast/calldata-L1BlastBridge.json'
    ),
  'registry/blast/calldata-L1CrossDomainMessenger.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-blast" */ './descriptors/registry/blast/calldata-L1CrossDomainMessenger.json'
    ),
  'registry/blast/calldata-L1StandardBridge.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-blast" */ './descriptors/registry/blast/calldata-L1StandardBridge.json'
    ),
  'registry/blast/calldata-L2ToL1MessagePasser.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-blast" */ './descriptors/registry/blast/calldata-L2ToL1MessagePasser.json'
    ),
  'registry/blast/calldata-OptimismPortal.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-blast" */ './descriptors/registry/blast/calldata-OptimismPortal.json'
    ),
  'registry/blur/calldata-BlurPool.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-blur" */ './descriptors/registry/blur/calldata-BlurPool.json'
    ),
  'registry/bureaucrawl/calldata-BureaucrawlRuns.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-bureaucrawl" */ './descriptors/registry/bureaucrawl/calldata-BureaucrawlRuns.json'
    ),
  'registry/celo/calldata-celo_accounts.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-celo" */ './descriptors/registry/celo/calldata-celo_accounts.json'
    ),
  'registry/celo/calldata-celo_election.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-celo" */ './descriptors/registry/celo/calldata-celo_election.json'
    ),
  'registry/celo/calldata-celo_governance.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-celo" */ './descriptors/registry/celo/calldata-celo_governance.json'
    ),
  'registry/celo/calldata-celo_validators.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-celo" */ './descriptors/registry/celo/calldata-celo_validators.json'
    ),
  'registry/celo/calldata-locked_celo.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-celo" */ './descriptors/registry/celo/calldata-locked_celo.json'
    ),
  'registry/chainlink/calldata-CommunityStakingPool.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-chainlink" */ './descriptors/registry/chainlink/calldata-CommunityStakingPool.json'
    ),
  'registry/chainlink/calldata-LinkToken.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-chainlink" */ './descriptors/registry/chainlink/calldata-LinkToken.json'
    ),
  'registry/circle/calldata-TokenMessengerV2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-circle" */ './descriptors/registry/circle/calldata-TokenMessengerV2.json'
    ),
  'registry/circle/eip712-ReceiveWithAuthorization.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-circle" */ './descriptors/registry/circle/eip712-ReceiveWithAuthorization.json'
    ),
  'registry/circle/eip712-TransferWithAuthorization.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-circle" */ './descriptors/registry/circle/eip712-TransferWithAuthorization.json'
    ),
  'registry/cofund/eip712-cofund-treasury.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-cofund" */ './descriptors/registry/cofund/eip712-cofund-treasury.json'
    ),
  'registry/consensus-specs/calldata-DepositContract.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-consensus-specs" */ './descriptors/registry/consensus-specs/calldata-DepositContract.json'
    ),
  'registry/corestake/calldata-coreagent.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-corestake" */ './descriptors/registry/corestake/calldata-coreagent.json'
    ),
  'registry/corestake/calldata-corestake.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-corestake" */ './descriptors/registry/corestake/calldata-corestake.json'
    ),
  'registry/corestake/calldata-stakehub.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-corestake" */ './descriptors/registry/corestake/calldata-stakehub.json'
    ),
  'registry/cosmix/calldata-PredictionMarket.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-cosmix" */ './descriptors/registry/cosmix/calldata-PredictionMarket.json'
    ),
  'registry/cow-protocol/calldata-CoWSwapEthFlow.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-cow-protocol" */ './descriptors/registry/cow-protocol/calldata-CoWSwapEthFlow.json'
    ),
  'registry/degate/eip712-degate.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-degate" */ './descriptors/registry/degate/eip712-degate.json'
    ),
  'registry/disperse/calldata-Disperse.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-disperse" */ './descriptors/registry/disperse/calldata-Disperse.json'
    ),
  'registry/ekubo/calldata-MEVCaptureRouter.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ekubo" */ './descriptors/registry/ekubo/calldata-MEVCaptureRouter.json'
    ),
  'registry/ekubo/calldata-Orders.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ekubo" */ './descriptors/registry/ekubo/calldata-Orders.json'
    ),
  'registry/ekubo/calldata-Positions.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ekubo" */ './descriptors/registry/ekubo/calldata-Positions.json'
    ),
  'registry/ekubo/calldata-Ve33Periphery.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ekubo" */ './descriptors/registry/ekubo/calldata-Ve33Periphery.json'
    ),
  'registry/ekubo/calldata-Ve33Positions.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ekubo" */ './descriptors/registry/ekubo/calldata-Ve33Positions.json'
    ),
  'registry/ekubo/calldata-VeToken.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ekubo" */ './descriptors/registry/ekubo/calldata-VeToken.json'
    ),
  'registry/ens/calldata-ETHRegistrarController.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ens" */ './descriptors/registry/ens/calldata-ETHRegistrarController.json'
    ),
  'registry/enso/calldata-EnsoRouter.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-enso" */ './descriptors/registry/enso/calldata-EnsoRouter.json'
    ),
  'registry/ethena/calldata-ethena.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ethena" */ './descriptors/registry/ethena/calldata-ethena.json'
    ),
  'registry/ethos/calldata-EthosVouchV2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ethos" */ './descriptors/registry/ethos/calldata-EthosVouchV2.json'
    ),
  'registry/feral-file/calldata-feralfile-airdrop-v1-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-airdrop-v1-0.json'
    ),
  'registry/feral-file/calldata-feralfile-english-auction-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-english-auction-0.json'
    ),
  'registry/feral-file/calldata-feralfile-exhibition-v2-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-exhibition-v2-0.json'
    ),
  'registry/feral-file/calldata-feralfile-exhibition-v3_2-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-exhibition-v3_2-0.json'
    ),
  'registry/feral-file/calldata-feralfile-exhibition-v3_3-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-exhibition-v3_3-0.json'
    ),
  'registry/feral-file/calldata-feralfile-exhibition-v3-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-exhibition-v3-0.json'
    ),
  'registry/feral-file/calldata-feralfile-exhibition-v4_1-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-exhibition-v4_1-0.json'
    ),
  'registry/feral-file/calldata-feralfile-exhibition-v4_2-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-exhibition-v4_2-0.json'
    ),
  'registry/feral-file/calldata-feralfile-exhibition-v4_3-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-exhibition-v4_3-0.json'
    ),
  'registry/feral-file/calldata-feralfile-exhibition-v4_4-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-exhibition-v4_4-0.json'
    ),
  'registry/feral-file/calldata-feralfile-exhibition-v4_5-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-exhibition-v4_5-0.json'
    ),
  'registry/feral-file/calldata-feralfile-exhibition-v4-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-exhibition-v4-0.json'
    ),
  'registry/feral-file/calldata-feralfile-vault-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-vault-0.json'
    ),
  'registry/feral-file/calldata-feralfile-vault-v2-0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-feral-file" */ './descriptors/registry/feral-file/calldata-feralfile-vault-v2-0.json'
    ),
  'registry/figment/calldata-figment-batch-deposit.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-figment" */ './descriptors/registry/figment/calldata-figment-batch-deposit.json'
    ),
  'registry/figment/calldata-PoolDynamic-MUSDC-sepolia.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-figment" */ './descriptors/registry/figment/calldata-PoolDynamic-MUSDC-sepolia.json'
    ),
  'registry/figment/calldata-PoolDynamic-USDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-figment" */ './descriptors/registry/figment/calldata-PoolDynamic-USDC.json'
    ),
  'registry/figment/common-figment-pool-dynamic.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-figment" */ './descriptors/registry/figment/common-figment-pool-dynamic.json'
    ),
  'registry/flare/calldata-AssetManager-FXRP-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-AssetManager-FXRP-Flare.json'
    ),
  'registry/flare/calldata-AssetManager-FXRP-Songbird.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-AssetManager-FXRP-Songbird.json'
    ),
  'registry/flare/calldata-ClaimSetupManager-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-ClaimSetupManager-Flare.json'
    ),
  'registry/flare/calldata-ClaimSetupManager-Songbird.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-ClaimSetupManager-Songbird.json'
    ),
  'registry/flare/calldata-DistributionToDelegators-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-DistributionToDelegators-Flare.json'
    ),
  'registry/flare/calldata-EntityManager-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-EntityManager-Flare.json'
    ),
  'registry/flare/calldata-EntityManager-Songbird.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-EntityManager-Songbird.json'
    ),
  'registry/flare/calldata-FAsset-FXRP-Songbird.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-FAsset-FXRP-Songbird.json'
    ),
  'registry/flare/calldata-FXRP-OFT-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-FXRP-OFT-Flare.json'
    ),
  'registry/flare/calldata-FXRP.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-FXRP.json'
    ),
  'registry/flare/calldata-GovernanceVotePower-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-GovernanceVotePower-Flare.json'
    ),
  'registry/flare/calldata-GovernanceVotePower-Songbird.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-GovernanceVotePower-Songbird.json'
    ),
  'registry/flare/calldata-MintingTagManager-FXRP-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-MintingTagManager-FXRP-Flare.json'
    ),
  'registry/flare/calldata-MintingTagManager-FXRP-Songbird.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-MintingTagManager-FXRP-Songbird.json'
    ),
  'registry/flare/calldata-PollingFoundation-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-PollingFoundation-Flare.json'
    ),
  'registry/flare/calldata-PollingFoundation-Songbird.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-PollingFoundation-Songbird.json'
    ),
  'registry/flare/calldata-PollingManagementGroup-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-PollingManagementGroup-Flare.json'
    ),
  'registry/flare/calldata-PollingManagementGroup-Songbird.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-PollingManagementGroup-Songbird.json'
    ),
  'registry/flare/calldata-RewardManager-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-RewardManager-Flare.json'
    ),
  'registry/flare/calldata-RewardManager-Songbird.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-RewardManager-Songbird.json'
    ),
  'registry/flare/calldata-RNat-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-RNat-Flare.json'
    ),
  'registry/flare/calldata-ValidatorRewardManager-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-ValidatorRewardManager-Flare.json'
    ),
  'registry/flare/calldata-WNat-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-WNat-Flare.json'
    ),
  'registry/flare/calldata-WNat-Songbird.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/calldata-WNat-Songbird.json'
    ),
  'registry/flare/eip712-permit-FXRP.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flare" */ './descriptors/registry/flare/eip712-permit-FXRP.json'
    ),
  'registry/flyingtulip/calldata-EpochRewardsVault-dev-avalanche.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-EpochRewardsVault-dev-avalanche.json'
    ),
  'registry/flyingtulip/calldata-EpochRewardsVault-dev-bsc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-EpochRewardsVault-dev-bsc.json'
    ),
  'registry/flyingtulip/calldata-EpochRewardsVault-dev.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-EpochRewardsVault-dev.json'
    ),
  'registry/flyingtulip/calldata-EpochRewardsVault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-EpochRewardsVault.json'
    ),
  'registry/flyingtulip/calldata-MintAndRedeem-dev-avalanche.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-MintAndRedeem-dev-avalanche.json'
    ),
  'registry/flyingtulip/calldata-MintAndRedeem-dev-bsc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-MintAndRedeem-dev-bsc.json'
    ),
  'registry/flyingtulip/calldata-MintAndRedeem-dev.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-MintAndRedeem-dev.json'
    ),
  'registry/flyingtulip/calldata-MintAndRedeem.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-MintAndRedeem.json'
    ),
  'registry/flyingtulip/calldata-PftMarketplace.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-PftMarketplace.json'
    ),
  'registry/flyingtulip/calldata-PftNft.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-PftNft.json'
    ),
  'registry/flyingtulip/calldata-PositionsManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-PositionsManager.json'
    ),
  'registry/flyingtulip/calldata-PutManager-dev.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-PutManager-dev.json'
    ),
  'registry/flyingtulip/calldata-PutManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-PutManager.json'
    ),
  'registry/flyingtulip/calldata-SessionManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/calldata-SessionManager.json'
    ),
  'registry/flyingtulip/common-EpochRewardsVault-dev.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/common-EpochRewardsVault-dev.json'
    ),
  'registry/flyingtulip/common-MintAndRedeem-dev.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/common-MintAndRedeem-dev.json'
    ),
  'registry/flyingtulip/common-PutManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/common-PutManager.json'
    ),
  'registry/flyingtulip/eip712-LeverageRfqEngine.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/eip712-LeverageRfqEngine.json'
    ),
  'registry/flyingtulip/eip712-PftMarketplace-BuyOffer.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/eip712-PftMarketplace-BuyOffer.json'
    ),
  'registry/flyingtulip/eip712-SessionManager-FT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/eip712-SessionManager-FT.json'
    ),
  'registry/flyingtulip/eip712-SessionManager-ftUSD.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/eip712-SessionManager-ftUSD.json'
    ),
  'registry/flyingtulip/eip712-SpotOrderCancel.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-flyingtulip" */ './descriptors/registry/flyingtulip/eip712-SpotOrderCancel.json'
    ),
  'registry/glue/calldata-GlueHook.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-glue" */ './descriptors/registry/glue/calldata-GlueHook.json'
    ),
  'registry/gondi/calldata-AuctionLoanLiquidator-v3_1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/calldata-AuctionLoanLiquidator-v3_1.json'
    ),
  'registry/gondi/calldata-AuctionLoanLiquidator-v3_2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/calldata-AuctionLoanLiquidator-v3_2.json'
    ),
  'registry/gondi/calldata-MultiSourceLoan-v3_0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/calldata-MultiSourceLoan-v3_0.json'
    ),
  'registry/gondi/calldata-MultiSourceLoan-v3_1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/calldata-MultiSourceLoan-v3_1.json'
    ),
  'registry/gondi/calldata-MultiSourceLoan-v3_2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/calldata-MultiSourceLoan-v3_2.json'
    ),
  'registry/gondi/calldata-PurchaseBundler-v3_1-robinhood.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/calldata-PurchaseBundler-v3_1-robinhood.json'
    ),
  'registry/gondi/calldata-PurchaseBundler-v3_1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/calldata-PurchaseBundler-v3_1.json'
    ),
  'registry/gondi/calldata-PurchaseBundler-v3_2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/calldata-PurchaseBundler-v3_2.json'
    ),
  'registry/gondi/calldata-UserVault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/calldata-UserVault.json'
    ),
  'registry/gondi/common-gondi.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/common-gondi.json'
    ),
  'registry/gondi/eip712-ExecutionData-v3_1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/eip712-ExecutionData-v3_1.json'
    ),
  'registry/gondi/eip712-ExecutionData-v3_2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/eip712-ExecutionData-v3_2.json'
    ),
  'registry/gondi/eip712-LoanOffer-v3_1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/eip712-LoanOffer-v3_1.json'
    ),
  'registry/gondi/eip712-LoanOffer-v3_2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/eip712-LoanOffer-v3_2.json'
    ),
  'registry/gondi/eip712-RenegotiationOffer.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/eip712-RenegotiationOffer.json'
    ),
  'registry/gondi/eip712-SignableRepaymentData.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-gondi" */ './descriptors/registry/gondi/eip712-SignableRepaymentData.json'
    ),
  'registry/harbor/calldata-HarborRouterV5.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-harbor" */ './descriptors/registry/harbor/calldata-HarborRouterV5.json'
    ),
  'registry/HyperDiscipline/eip712-CommitIntent.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-HyperDiscipline" */ './descriptors/registry/HyperDiscipline/eip712-CommitIntent.json'
    ),
  'registry/hyperliquid/calldata-CctpExtension.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-hyperliquid" */ './descriptors/registry/hyperliquid/calldata-CctpExtension.json'
    ),
  'registry/hyperliquid/eip712-withdraw.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-hyperliquid" */ './descriptors/registry/hyperliquid/eip712-withdraw.json'
    ),
  'registry/kiln/calldata-kiln-batch-deposit-v2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-kiln-batch-deposit-v2.json'
    ),
  'registry/kiln/calldata-kiln-batch-exit.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-kiln-batch-exit.json'
    ),
  'registry/kiln/calldata-kiln-fee-splitter-factory.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-kiln-fee-splitter-factory.json'
    ),
  'registry/kiln/calldata-Native20-ocsETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Native20-ocsETH.json'
    ),
  'registry/kiln/calldata-Vault-cbBTC-Morpho-Gauntlet-Core.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-cbBTC-Morpho-Gauntlet-Core.json'
    ),
  'registry/kiln/calldata-Vault-EURC-Morpho-Gauntlet-Core.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-EURC-Morpho-Gauntlet-Core.json'
    ),
  'registry/kiln/calldata-Vault-RLUSD-Euler-Yield.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-RLUSD-Euler-Yield.json'
    ),
  'registry/kiln/calldata-Vault-USDC-AAVE-Arbitrum.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-AAVE-Arbitrum.json'
    ),
  'registry/kiln/calldata-Vault-USDC-Aave-v3.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-Aave-v3.json'
    ),
  'registry/kiln/calldata-Vault-USDC-Euler-Yield.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-Euler-Yield.json'
    ),
  'registry/kiln/calldata-Vault-USDC-Morpho-Gauntlet-Core-Base.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-Morpho-Gauntlet-Core-Base.json'
    ),
  'registry/kiln/calldata-Vault-USDC-Morpho-Gauntlet-Core.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-Morpho-Gauntlet-Core.json'
    ),
  'registry/kiln/calldata-Vault-USDC-Morpho-Gauntlet-Prime.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-Morpho-Gauntlet-Prime.json'
    ),
  'registry/kiln/calldata-Vault-USDC-Morpho-Gauntlet-USDC-Core-Base-multisig.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-Morpho-Gauntlet-USDC-Core-Base-multisig.json'
    ),
  'registry/kiln/calldata-Vault-USDC-Morpho-Gauntlet-USDC-Core-multisig.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-Morpho-Gauntlet-USDC-Core-multisig.json'
    ),
  'registry/kiln/calldata-Vault-USDC-Morpho-MEV-Capital.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-Morpho-MEV-Capital.json'
    ),
  'registry/kiln/calldata-Vault-USDC-Morpho-Re7-Base.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-Morpho-Re7-Base.json'
    ),
  'registry/kiln/calldata-Vault-USDC-Morpho-Smokehouse-USDC-multisig.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-Morpho-Smokehouse-USDC-multisig.json'
    ),
  'registry/kiln/calldata-Vault-USDC-Morpho-Steakhouse-USDC-multisig.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDC-Morpho-Steakhouse-USDC-multisig.json'
    ),
  'registry/kiln/calldata-Vault-USDe-Euler-Yield-USDE.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDe-Euler-Yield-USDE.json'
    ),
  'registry/kiln/calldata-Vault-USDT-Aave-v3.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDT-Aave-v3.json'
    ),
  'registry/kiln/calldata-Vault-USDT-Compound-v3.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDT-Compound-v3.json'
    ),
  'registry/kiln/calldata-Vault-USDT-Euler-Yield.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDT-Euler-Yield.json'
    ),
  'registry/kiln/calldata-Vault-USDT-Morpho-Gauntlet-Prime.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDT-Morpho-Gauntlet-Prime.json'
    ),
  'registry/kiln/calldata-Vault-USDT-Morpho-Gauntlet-USDT-Core-multisig.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDT-Morpho-Gauntlet-USDT-Core-multisig.json'
    ),
  'registry/kiln/calldata-Vault-USDT-Morpho-Gauntlet-USDT-Prime.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDT-Morpho-Gauntlet-USDT-Prime.json'
    ),
  'registry/kiln/calldata-Vault-USDT-Morpho-Smokehouse-USDT-multisig.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDT-Morpho-Smokehouse-USDT-multisig.json'
    ),
  'registry/kiln/calldata-Vault-USDT-Morpho-Steakhouse-USDT-multisig.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-USDT-Morpho-Steakhouse-USDT-multisig.json'
    ),
  'registry/kiln/calldata-Vault-WBTC-Morpho-Gauntlet-Core.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-WBTC-Morpho-Gauntlet-Core.json'
    ),
  'registry/kiln/calldata-Vault-WETH-Aave-v3.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-WETH-Aave-v3.json'
    ),
  'registry/kiln/calldata-Vault-WETH-Morpho-Gauntlet-Core.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-WETH-Morpho-Gauntlet-Core.json'
    ),
  'registry/kiln/calldata-Vault-WETH-Morpho-MEV-Capital.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/calldata-Vault-WETH-Morpho-MEV-Capital.json'
    ),
  'registry/kiln/common-KilnVaults.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kiln" */ './descriptors/registry/kiln/common-KilnVaults.json'
    ),
  'registry/kyberswap/calldata-MetaAggregationRouterV2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-kyberswap" */ './descriptors/registry/kyberswap/calldata-MetaAggregationRouterV2.json'
    ),
  'registry/layerswap/calldata-LayerswapDepository.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-layerswap" */ './descriptors/registry/layerswap/calldata-LayerswapDepository.json'
    ),
  'registry/ledgerquest/eip712-ledgerquest.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ledgerquest" */ './descriptors/registry/ledgerquest/eip712-ledgerquest.json'
    ),
  'registry/lens/eip712-lens-lenshub.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lens" */ './descriptors/registry/lens/eip712-lens-lenshub.json'
    ),
  'registry/lens/eip712-lens-token-handle-registry.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lens" */ './descriptors/registry/lens/eip712-lens-token-handle-registry.json'
    ),
  'registry/lido/calldata-stETH-L2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lido" */ './descriptors/registry/lido/calldata-stETH-L2.json'
    ),
  'registry/lido/calldata-stETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lido" */ './descriptors/registry/lido/calldata-stETH.json'
    ),
  'registry/lido/calldata-WithdrawalQueueERC721.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lido" */ './descriptors/registry/lido/calldata-WithdrawalQueueERC721.json'
    ),
  'registry/lido/calldata-wstETH-L2-bnb.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lido" */ './descriptors/registry/lido/calldata-wstETH-L2-bnb.json'
    ),
  'registry/lido/calldata-wstETH-L2-linea.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lido" */ './descriptors/registry/lido/calldata-wstETH-L2-linea.json'
    ),
  'registry/lido/calldata-wstETH-L2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lido" */ './descriptors/registry/lido/calldata-wstETH-L2.json'
    ),
  'registry/lido/calldata-wstETH-referral-staker.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lido" */ './descriptors/registry/lido/calldata-wstETH-referral-staker.json'
    ),
  'registry/lido/calldata-wstETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lido" */ './descriptors/registry/lido/calldata-wstETH.json'
    ),
  'registry/lifi/calldata-LIFIDiamond.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lifi" */ './descriptors/registry/lifi/calldata-LIFIDiamond.json'
    ),
  'registry/livepeer/calldata-BondingManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-livepeer" */ './descriptors/registry/livepeer/calldata-BondingManager.json'
    ),
  'registry/llamapay/calldata-LlamaPay-USDC-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-llamapay" */ './descriptors/registry/llamapay/calldata-LlamaPay-USDC-1.json'
    ),
  'registry/localcoinswap/calldata-ERC20EscrowV2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-localcoinswap" */ './descriptors/registry/localcoinswap/calldata-ERC20EscrowV2.json'
    ),
  'registry/localcoinswap/calldata-ETHEscrowV2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-localcoinswap" */ './descriptors/registry/localcoinswap/calldata-ETHEscrowV2.json'
    ),
  'registry/lombard/calldata-lbtc-mainnet.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lombard" */ './descriptors/registry/lombard/calldata-lbtc-mainnet.json'
    ),
  'registry/lombard/calldata-lbtc-sepolia.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lombard" */ './descriptors/registry/lombard/calldata-lbtc-sepolia.json'
    ),
  'registry/lombard/eip712-network-fee-authorization-mainnet.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lombard" */ './descriptors/registry/lombard/eip712-network-fee-authorization-mainnet.json'
    ),
  'registry/lombard/eip712-network-fee-authorization-sepolia.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-lombard" */ './descriptors/registry/lombard/eip712-network-fee-authorization-sepolia.json'
    ),
  'registry/m0/calldata-OrderBook.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-m0" */ './descriptors/registry/m0/calldata-OrderBook.json'
    ),
  'registry/maya/calldata-MAYAChainRouter.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-maya" */ './descriptors/registry/maya/calldata-MAYAChainRouter.json'
    ),
  'registry/metamask/calldata-EthFoxVault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-metamask" */ './descriptors/registry/metamask/calldata-EthFoxVault.json'
    ),
  'registry/midas/calldata-MinterVault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-midas" */ './descriptors/registry/midas/calldata-MinterVault.json'
    ),
  'registry/midas/calldata-RedemptionVault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-midas" */ './descriptors/registry/midas/calldata-RedemptionVault.json'
    ),
  'registry/morpho/calldata-9summits-9SETHc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-9summits-9SETHc.json'
    ),
  'registry/morpho/calldata-9summits-9SETHcore.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-9summits-9SETHcore.json'
    ),
  'registry/morpho/calldata-9summits-9SUSDC11Core.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-9summits-9SUSDC11Core.json'
    ),
  'registry/morpho/calldata-9summits-9SUSDCcore.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-9summits-9SUSDCcore.json'
    ),
  'registry/morpho/calldata-9summits-9SUSR.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-9summits-9SUSR.json'
    ),
  'registry/morpho/calldata-9summits-pikuUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-9summits-pikuUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-anthias_labs-mwcbBTC-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-anthias_labs-mwcbBTC-v2-8453.json'
    ),
  'registry/morpho/calldata-api3-Api3-dCOMP-USDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-api3-Api3-dCOMP-USDC-v2-1.json'
    ),
  'registry/morpho/calldata-api3-Api3CoreUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-api3-Api3CoreUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-api3-PurintaUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-api3-PurintaUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-apostro-aprUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-apostro-aprUSDC.json'
    ),
  'registry/morpho/calldata-apostro-aprUSR.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-apostro-aprUSR.json'
    ),
  'registry/morpho/calldata-architect-archGV1USDC-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-architect-archGV1USDC-v2-8453.json'
    ),
  'registry/morpho/calldata-armitage_by_wintermute-armUSDCp-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-armitage_by_wintermute-armUSDCp-v2-1.json'
    ),
  'registry/morpho/calldata-armitage_by_wintermute-armUSDCs-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-armitage_by_wintermute-armUSDCs-v2-1.json'
    ),
  'registry/morpho/calldata-armitage_by_wintermute-armUSDTp-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-armitage_by_wintermute-armUSDTp-v2-1.json'
    ),
  'registry/morpho/calldata-armitage_by_wintermute-armUSDTs-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-armitage_by_wintermute-armUSDTs-v2-1.json'
    ),
  'registry/morpho/calldata-armitage_by_wintermute-pendleUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-armitage_by_wintermute-pendleUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-august_digital-augustUSDCv2-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-august_digital-augustUSDCv2-v2-1.json'
    ),
  'registry/morpho/calldata-august_digital-AugustUSDCv2-v2-143.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-august_digital-AugustUSDCv2-v2-143.json'
    ),
  'registry/morpho/calldata-b_protocol-recbBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-b_protocol-recbBTC.json'
    ),
  'registry/morpho/calldata-b_protocol-reETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-b_protocol-reETH.json'
    ),
  'registry/morpho/calldata-b_protocol-reGOLD.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-b_protocol-reGOLD.json'
    ),
  'registry/morpho/calldata-b_protocol-reUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-b_protocol-reUSDC.json'
    ),
  'registry/morpho/calldata-bitwise-BPRIME-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-bitwise-BPRIME-v2-8453.json'
    ),
  'registry/morpho/calldata-bitwise-PAPY-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-bitwise-PAPY-v2-1.json'
    ),
  'registry/morpho/calldata-block_analitica-bbETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-block_analitica-bbETH.json'
    ),
  'registry/morpho/calldata-block_analitica-bbUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-block_analitica-bbUSDC.json'
    ),
  'registry/morpho/calldata-block_analitica-bbUSDT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-block_analitica-bbUSDT.json'
    ),
  'registry/morpho/calldata-block_analitica-mwcbBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-block_analitica-mwcbBTC.json'
    ),
  'registry/morpho/calldata-block_analitica-mwETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-block_analitica-mwETH.json'
    ),
  'registry/morpho/calldata-block_analitica-mwEURC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-block_analitica-mwEURC.json'
    ),
  'registry/morpho/calldata-block_analitica-mwUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-block_analitica-mwUSDC.json'
    ),
  'registry/morpho/calldata-BlueBundlesV1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-BlueBundlesV1.json'
    ),
  'registry/morpho/calldata-BlueBuyCallbackFactory.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-BlueBuyCallbackFactory.json'
    ),
  'registry/morpho/calldata-clearstar-CS3JANECO-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-CS3JANECO-v2-1.json'
    ),
  'registry/morpho/calldata-clearstar-CSAAUSD-v2-143.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-CSAAUSD-v2-143.json'
    ),
  'registry/morpho/calldata-clearstar-CSBUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-CSBUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-clearstar-CSCOREETH-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-CSCOREETH-v2-8453.json'
    ),
  'registry/morpho/calldata-clearstar-CSETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-CSETH.json'
    ),
  'registry/morpho/calldata-clearstar-CSRWAUSDC-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-CSRWAUSDC-v2-8453.json'
    ),
  'registry/morpho/calldata-clearstar-CSUSDC-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-CSUSDC-8453.json'
    ),
  'registry/morpho/calldata-clearstar-CSUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-CSUSDC.json'
    ),
  'registry/morpho/calldata-clearstar-CSUSDCCORE-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-CSUSDCCORE-v2-1.json'
    ),
  'registry/morpho/calldata-clearstar-NOONECOUSDC-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-NOONECOUSDC-v2-8453.json'
    ),
  'registry/morpho/calldata-clearstar-REECOUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-REECOUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-clearstar-YCSUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-clearstar-YCSUSDC.json'
    ),
  'registry/morpho/calldata-felix-feHYPEv2-v2-999.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-felix-feHYPEv2-v2-999.json'
    ),
  'registry/morpho/calldata-felix-feUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-felix-feUSDC.json'
    ),
  'registry/morpho/calldata-felix-feUSDCv2-v2-999.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-felix-feUSDCv2-v2-999.json'
    ),
  'registry/morpho/calldata-felix-feUSDEv2-v2-999.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-felix-feUSDEv2-v2-999.json'
    ),
  'registry/morpho/calldata-felix-feUSDhl.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-felix-feUSDhl.json'
    ),
  'registry/morpho/calldata-felix-feUSDT0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-felix-feUSDT0.json'
    ),
  'registry/morpho/calldata-felix-feUSDT02.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-felix-feUSDT02.json'
    ),
  'registry/morpho/calldata-felix-feUSDT0v2-v2-999.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-felix-feUSDT0v2-v2-999.json'
    ),
  'registry/morpho/calldata-fence-ERY.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-fence-ERY.json'
    ),
  'registry/morpho/calldata-flowdesk-fAUSDe-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-flowdesk-fAUSDe-v2-1.json'
    ),
  'registry/morpho/calldata-flowdesk-fcUSDT-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-flowdesk-fcUSDT-v2-1.json'
    ),
  'registry/morpho/calldata-galaxy_curation-gUSDCq-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-galaxy_curation-gUSDCq-v2-1.json'
    ),
  'registry/morpho/calldata-galaxy_curation-gUSDCq-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-galaxy_curation-gUSDCq-v2-8453.json'
    ),
  'registry/morpho/calldata-galaxy_curation-gUSDTq-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-galaxy_curation-gUSDTq-v2-1.json'
    ),
  'registry/morpho/calldata-galaxy_curation-gWETHq-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-galaxy_curation-gWETHq-v2-1.json'
    ),
  'registry/morpho/calldata-gauntlet-bitmxnbp-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-bitmxnbp-v2-8453.json'
    ),
  'registry/morpho/calldata-gauntlet-compUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-compUSDC.json'
    ),
  'registry/morpho/calldata-gauntlet-compUSDT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-compUSDT.json'
    ),
  'registry/morpho/calldata-gauntlet-compWETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-compWETH.json'
    ),
  'registry/morpho/calldata-gauntlet-elixirUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-elixirUSDC.json'
    ),
  'registry/morpho/calldata-gauntlet-exmWETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-exmWETH.json'
    ),
  'registry/morpho/calldata-gauntlet-gtAUSDc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtAUSDc.json'
    ),
  'registry/morpho/calldata-gauntlet-gtcbBTCc-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtcbBTCc-8453.json'
    ),
  'registry/morpho/calldata-gauntlet-gtcbBTCc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtcbBTCc.json'
    ),
  'registry/morpho/calldata-gauntlet-gtDAIcore.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtDAIcore.json'
    ),
  'registry/morpho/calldata-gauntlet-gteurcb-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gteurcb-v2-8453.json'
    ),
  'registry/morpho/calldata-gauntlet-gteurcc-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gteurcc-v2-1.json'
    ),
  'registry/morpho/calldata-gauntlet-gtEURCc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtEURCc.json'
    ),
  'registry/morpho/calldata-gauntlet-gteUSDc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gteUSDc.json'
    ),
  'registry/morpho/calldata-gauntlet-gtLBTCc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtLBTCc.json'
    ),
  'registry/morpho/calldata-gauntlet-gtLRTcore.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtLRTcore.json'
    ),
  'registry/morpho/calldata-gauntlet-gtmsETHc-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtmsETHc-8453.json'
    ),
  'registry/morpho/calldata-gauntlet-gtmsETHc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtmsETHc.json'
    ),
  'registry/morpho/calldata-gauntlet-gtmsUSDc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtmsUSDc.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDAcore.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDAcore.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDC-747474.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDC-747474.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDC.json'
    ),
  'registry/morpho/calldata-gauntlet-gtusdcb-v2-42161.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtusdcb-v2-42161.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDCc-42161.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDCc-42161.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDCc-999.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDCc-999.json'
    ),
  'registry/morpho/calldata-gauntlet-gtusdcc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtusdcc.04f73e9b.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDCc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDCc.5f74acda.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDCcore.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDCcore.json'
    ),
  'registry/morpho/calldata-gauntlet-gtusdcf-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtusdcf-v2-1.json'
    ),
  'registry/morpho/calldata-gauntlet-gtusdcf.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtusdcf.82483d6c.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDCf.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDCf.2a5151ee.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDCmkr.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDCmkr.json'
    ),
  'registry/morpho/calldata-gauntlet-gtusdcp-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtusdcp-v2-1.json'
    ),
  'registry/morpho/calldata-gauntlet-gtusdcp-v2-42161.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtusdcp-v2-42161.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDCp.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDCp.json'
    ),
  'registry/morpho/calldata-gauntlet-gtusdgp-v2-42161.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtusdgp-v2-42161.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDT-747474.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDT-747474.json'
    ),
  'registry/morpho/calldata-gauntlet-gtUSDT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtUSDT.json'
    ),
  'registry/morpho/calldata-gauntlet-gtusdtb-v2-988.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtusdtb-v2-988.json'
    ),
  'registry/morpho/calldata-gauntlet-gtusdtf-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtusdtf-v2-1.json'
    ),
  'registry/morpho/calldata-gauntlet-gtusdtp-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtusdtp-v2-1.json'
    ),
  'registry/morpho/calldata-gauntlet-gtWBTCc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtWBTCc.json'
    ),
  'registry/morpho/calldata-gauntlet-gtWETH-747474.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtWETH-747474.json'
    ),
  'registry/morpho/calldata-gauntlet-gtWETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtWETH.json'
    ),
  'registry/morpho/calldata-gauntlet-gtwethb-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtwethb-v2-1.json'
    ),
  'registry/morpho/calldata-gauntlet-gtwethb-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtwethb-v2-8453.json'
    ),
  'registry/morpho/calldata-gauntlet-gtwethc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtwethc.9c6f85e1.json'
    ),
  'registry/morpho/calldata-gauntlet-gtWETHc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtWETHc.9c07ebf5.json'
    ),
  'registry/morpho/calldata-gauntlet-gtWETHe.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtWETHe.json'
    ),
  'registry/morpho/calldata-gauntlet-gtwethp-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-gtwethp-v2-1.json'
    ),
  'registry/morpho/calldata-gauntlet-ionicUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-ionicUSDC.json'
    ),
  'registry/morpho/calldata-gauntlet-ionicWETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-ionicWETH.json'
    ),
  'registry/morpho/calldata-gauntlet-mhyETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-mhyETH.json'
    ),
  'registry/morpho/calldata-gauntlet-midasUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-midasUSDC.json'
    ),
  'registry/morpho/calldata-gauntlet-msolvbtcbbn.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-msolvbtcbbn.json'
    ),
  'registry/morpho/calldata-gauntlet-resolvUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-resolvUSDC.json'
    ),
  'registry/morpho/calldata-gauntlet-sbMorphotBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-sbMorphotBTC.json'
    ),
  'registry/morpho/calldata-gauntlet-sbMorphoUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-sbMorphoUSDC.json'
    ),
  'registry/morpho/calldata-gauntlet-smcbBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-smcbBTC.json'
    ),
  'registry/morpho/calldata-gauntlet-smUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-smUSDC.json'
    ),
  'registry/morpho/calldata-gauntlet-smWETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-smWETH.json'
    ),
  'registry/morpho/calldata-gauntlet-uniETH-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-uniETH-v2-1.json'
    ),
  'registry/morpho/calldata-gauntlet-uniUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-uniUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-gauntlet-uniUSDT-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-uniUSDT-v2-1.json'
    ),
  'registry/morpho/calldata-gauntlet-vbgtWBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-gauntlet-vbgtWBTC.json'
    ),
  'registry/morpho/calldata-hakutora-hUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-hakutora-hUSDC.json'
    ),
  'registry/morpho/calldata-hakutora-hUSDT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-hakutora-hUSDT.json'
    ),
  'registry/morpho/calldata-hyperithm-ApyxapxUSD-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-hyperithm-ApyxapxUSD-v2-1.json'
    ),
  'registry/morpho/calldata-hyperithm-ApyxUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-hyperithm-ApyxUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-hyperithm-hypercbBTCa-v2-143.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-hyperithm-hypercbBTCa-v2-143.json'
    ),
  'registry/morpho/calldata-hyperithm-hyperUSDCa-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-hyperithm-hyperUSDCa-v2-1.json'
    ),
  'registry/morpho/calldata-hyperithm-hyperUSDCa-v2-143.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-hyperithm-hyperUSDCa-v2-143.json'
    ),
  'registry/morpho/calldata-hyperithm-hyperUSDCa.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-hyperithm-hyperUSDCa.json'
    ),
  'registry/morpho/calldata-hyperithm-hyperUSDTc-v2-988.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-hyperithm-hyperUSDTc-v2-988.json'
    ),
  'registry/morpho/calldata-hyperithm-satUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-hyperithm-satUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-hyperithm-satUSDC-v2-143.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-hyperithm-satUSDC-v2-143.json'
    ),
  'registry/morpho/calldata-k3_capital-K3USDC-v2-999.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-k3_capital-K3USDC-v2-999.json'
    ),
  'registry/morpho/calldata-keyrock-kUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-keyrock-kUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-kpk-KPK_ETH_Prime-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-kpk-KPK_ETH_Prime-v2-1.json'
    ),
  'registry/morpho/calldata-kpk-KPK_ETH_Yield-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-kpk-KPK_ETH_Yield-v2-1.json'
    ),
  'registry/morpho/calldata-kpk-KPK_USDC_Prime_Core-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-kpk-KPK_USDC_Prime_Core-v2-1.json'
    ),
  'registry/morpho/calldata-kpk-KPK_USDC_Prime-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-kpk-KPK_USDC_Prime-v2-1.json'
    ),
  'registry/morpho/calldata-kpk-KPK_USDC_Yield-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-kpk-KPK_USDC_Yield-v2-1.json'
    ),
  'registry/morpho/calldata-kpk-KPK_USDC_Yield-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-kpk-KPK_USDC_Yield-v2-8453.json'
    ),
  'registry/morpho/calldata-kpk-KPK_USDT_Prime-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-kpk-KPK_USDT_Prime-v2-1.json'
    ),
  'registry/morpho/calldata-kpk-KPK_wARS_Yield-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-kpk-KPK_wARS_Yield-v2-1.json'
    ),
  'registry/morpho/calldata-leadblock-USDC-RWA.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-leadblock-USDC-RWA.json'
    ),
  'registry/morpho/calldata-llamarisk-llama-crvUSD.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-llamarisk-llama-crvUSD.json'
    ),
  'registry/morpho/calldata-mev_capital-MC_USD0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-MC_USD0.json'
    ),
  'registry/morpho/calldata-mev_capital-MC-USDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-MC-USDC-v2-1.json'
    ),
  'registry/morpho/calldata-mev_capital-MC-USR.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-MC-USR.json'
    ),
  'registry/morpho/calldata-mev_capital-MC.eUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-MC.eUSDC.json'
    ),
  'registry/morpho/calldata-mev_capital-MCcbBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-MCcbBTC.json'
    ),
  'registry/morpho/calldata-mev_capital-mcHYPE-v2-999.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-mcHYPE-v2-999.json'
    ),
  'registry/morpho/calldata-mev_capital-mcHYPE.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-mcHYPE.json'
    ),
  'registry/morpho/calldata-mev_capital-MCwBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-MCwBTC.json'
    ),
  'registry/morpho/calldata-mev_capital-MCwETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-MCwETH.json'
    ),
  'registry/morpho/calldata-mev_capital-pWBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-pWBTC.json'
    ),
  'registry/morpho/calldata-mev_capital-sgfEURCV.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-sgfEURCV.json'
    ),
  'registry/morpho/calldata-mev_capital-USUALUSDC+.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-mev_capital-USUALUSDC+.json'
    ),
  'registry/morpho/calldata-Midnight.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-Midnight.json'
    ),
  'registry/morpho/calldata-MidnightBundlesV1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-MidnightBundlesV1.json'
    ),
  'registry/morpho/calldata-MidnightBundlesV2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-MidnightBundlesV2.json'
    ),
  'registry/morpho/calldata-MorphoBlue.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-MorphoBlue.json'
    ),
  'registry/morpho/calldata-MorphoBundlerV3.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-MorphoBundlerV3.json'
    ),
  'registry/morpho/calldata-pangolins-pUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-pangolins-pUSDC.json'
    ),
  'registry/morpho/calldata-PriceRatifierV1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-PriceRatifierV1.json'
    ),
  'registry/morpho/calldata-RateRatifierV1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-RateRatifierV1.json'
    ),
  'registry/morpho/calldata-re7_labs-degenUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-degenUSDC.json'
    ),
  'registry/morpho/calldata-re7_labs-fxUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-fxUSDC.json'
    ),
  'registry/morpho/calldata-re7_labs-mDEGEN.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-mDEGEN.json'
    ),
  'registry/morpho/calldata-re7_labs-meUSD.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-meUSD.json'
    ),
  'registry/morpho/calldata-re7_labs-mMAI.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-mMAI.json'
    ),
  'registry/morpho/calldata-re7_labs-pythETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-pythETH.json'
    ),
  'registry/morpho/calldata-re7_labs-pythUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-pythUSDC.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7cbBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7cbBTC.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7cdxUSD1.1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7cdxUSD1.1.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7FRAX.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7FRAX.json'
    ),
  'registry/morpho/calldata-re7_labs-re7frxUSD-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-re7frxUSD-v2-1.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7RWA.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7RWA.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7USDA.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7USDA.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7USDC-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7USDC-v2-8453.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7USDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7USDC.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7USDT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7USDT.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7WBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7WBTC.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7WETH-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7WETH-1.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7WETH-v2-10.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7WETH-v2-10.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7WETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7WETH.json'
    ),
  'registry/morpho/calldata-re7_labs-Re7wstETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-Re7wstETH.json'
    ),
  'registry/morpho/calldata-re7_labs-uUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-re7_labs-uUSDC.json'
    ),
  'registry/morpho/calldata-rockawayx-figrUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-rockawayx-figrUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-rockawayx-humaUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-rockawayx-humaUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-rockawayx-roxFX-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-rockawayx-roxFX-v2-1.json'
    ),
  'registry/morpho/calldata-rockawayx-roxNUVA-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-rockawayx-roxNUVA-v2-1.json'
    ),
  'registry/morpho/calldata-rockawayx-roxpUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-rockawayx-roxpUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-rockawayx-roxTORI-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-rockawayx-roxTORI-v2-1.json'
    ),
  'registry/morpho/calldata-rockawayx-roxUSDCy-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-rockawayx-roxUSDCy-v2-1.json'
    ),
  'registry/morpho/calldata-rockawayx-roxWETH-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-rockawayx-roxWETH-v2-1.json'
    ),
  'registry/morpho/calldata-sentora-senPYUSDmain-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sentora-senPYUSDmain-v2-1.json'
    ),
  'registry/morpho/calldata-sentora-senPYUSDmWIN-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sentora-senPYUSDmWIN-v2-1.json'
    ),
  'registry/morpho/calldata-sentora-senPYUSDPRIMEv2-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sentora-senPYUSDPRIMEv2-v2-1.json'
    ),
  'registry/morpho/calldata-sentora-senPYUSDPST-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sentora-senPYUSDPST-v2-1.json'
    ),
  'registry/morpho/calldata-sentora-senRLUSDv2-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sentora-senRLUSDv2-v2-1.json'
    ),
  'registry/morpho/calldata-sharpbyte-sbAUSD-Tori-Mon-v2-143.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sharpbyte-sbAUSD-Tori-Mon-v2-143.json'
    ),
  'registry/morpho/calldata-sharpbyte-sbUSDT-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sharpbyte-sbUSDT-v2-1.json'
    ),
  'registry/morpho/calldata-singularv-svETH-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-singularv-svETH-v2-1.json'
    ),
  'registry/morpho/calldata-singularv-svETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-singularv-svETH.json'
    ),
  'registry/morpho/calldata-sky_money-skyMoneyUsdcRiskCapital-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sky_money-skyMoneyUsdcRiskCapital-v2-1.json'
    ),
  'registry/morpho/calldata-sky_money-skyMoneyUsdsFlagship-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sky_money-skyMoneyUsdsFlagship-v2-1.json'
    ),
  'registry/morpho/calldata-sky_money-skyMoneyUsdsRiskCapital-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sky_money-skyMoneyUsdsRiskCapital-v2-1.json'
    ),
  'registry/morpho/calldata-sky_money-skyMoneyUsdtRiskCapital-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sky_money-skyMoneyUsdtRiskCapital-v2-1.json'
    ),
  'registry/morpho/calldata-sky_money-skyMoneyUsdtSavings-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sky_money-skyMoneyUsdtSavings-v2-1.json'
    ),
  'registry/morpho/calldata-sparkdao-sparkUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sparkdao-sparkUSDC.json'
    ),
  'registry/morpho/calldata-sparkdao-sparkUSDCbc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sparkdao-sparkUSDCbc.json'
    ),
  'registry/morpho/calldata-sparkdao-sparkUSDTbc-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sparkdao-sparkUSDTbc-v2-1.json'
    ),
  'registry/morpho/calldata-sparkdao-spDAI.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-sparkdao-spDAI.json'
    ),
  'registry/morpho/calldata-stake_dao-sdFRXUSDv2-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-stake_dao-sdFRXUSDv2-v2-1.json'
    ),
  'registry/morpho/calldata-stake_dao-sdUSDCv2-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-stake_dao-sdUSDCv2-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-3F-steakUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-3F-steakUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqAUSD-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqAUSD-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqAUSD-v2-143.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqAUSD-v2-143.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqDAI.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqDAI.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqTGBP-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqTGBP-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqUSD1-v2-143.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqUSD1-v2-143.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqUSDC-42161.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqUSDC-42161.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqUSDC-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqUSDC-8453.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqUSDC-v2-143.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqUSDC-v2-143.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqUSDC.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqUSDG-v2-42161.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqUSDG-v2-42161.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqUSDT-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqUSDT-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqUSDT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqUSDT.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqUSDT0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqUSDT0.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bbqWSTETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bbqWSTETH.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bitgetUSDC-v2-42161.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bitgetUSDC-v2-42161.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-bitgetUSDT0-v2-42161.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-bitgetUSDT0-v2-42161.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-csUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-csUSDC.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-csUSDL.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-csUSDL.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-ethenaUSDC-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-ethenaUSDC-v2-8453.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-grove-bbqAUSD-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-grove-bbqAUSD-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-grove-bbqAUSD.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-grove-bbqAUSD.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-grove-bbqUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-grove-bbqUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakETH-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakETH-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakETH-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakETH-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakETH-v2-143.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakETH-v2-143.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakETH-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakETH-v2-8453.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakETH.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakEURA.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakEURA.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakEURC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakEURC-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakEURC-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakEURC-v2-8453.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakEURC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakEURC.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakEURCV-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakEURCV-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakPAXG.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakPAXG.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakPYUSD-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakPYUSD-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakPYUSD.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakPYUSD.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakRUSD.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakRUSD.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakSUSDS.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakSUSDS.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDA.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDA.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDC-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDC-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDC-747474.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDC-747474.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDC-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDC-8453.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDC.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDCrwa.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDCrwa.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDM.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDM.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDQ.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDQ.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDR.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDR.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDT-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDT-v2-1.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDT.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDTBethena.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDTBethena.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakUSDTlite.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakUSDTlite.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakWBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakWBTC.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-steakXSGD-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-steakXSGD-v2-8453.json'
    ),
  'registry/morpho/calldata-steakhouse_financial-vbshUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-steakhouse_financial-vbshUSDC.json'
    ),
  'registry/morpho/calldata-touchstone-tsXAUT-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-touchstone-tsXAUT-v2-1.json'
    ),
  'registry/morpho/calldata-ultrayield-edgeUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-ultrayield-edgeUSDC.json'
    ),
  'registry/morpho/calldata-unified_labs-urRWA-v2-143.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-unified_labs-urRWA-v2-143.json'
    ),
  'registry/morpho/calldata-VaultBundlesV1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-VaultBundlesV1.json'
    ),
  'registry/morpho/calldata-VaultExitBundlesV1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-VaultExitBundlesV1.json'
    ),
  'registry/morpho/calldata-waterline-infinifiUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-waterline-infinifiUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-waterline-infinifiUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-waterline-infinifiUSDC.json'
    ),
  'registry/morpho/calldata-waterline-m1USDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-waterline-m1USDC-v2-1.json'
    ),
  'registry/morpho/calldata-waterline-reservoirUSDC-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-waterline-reservoirUSDC-v2-1.json'
    ),
  'registry/morpho/calldata-waterline-reservoirUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-waterline-reservoirUSDC.json'
    ),
  'registry/morpho/calldata-yearn-ymvOG-USDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-yearn-ymvOG-USDC.json'
    ),
  'registry/morpho/calldata-yearn-ymvOG-vbUSDT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-yearn-ymvOG-vbUSDT.json'
    ),
  'registry/morpho/calldata-yearn-ymvOG-WETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-yearn-ymvOG-WETH.json'
    ),
  'registry/morpho/calldata-yearn-yOG-USDC-V2-v2-1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-yearn-yOG-USDC-V2-v2-1.json'
    ),
  'registry/morpho/calldata-yearn-yOG-USDC-V2-v2-8453.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/calldata-yearn-yOG-USDC-V2-v2-8453.json'
    ),
  'registry/morpho/common-VaultV1-NoMint.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/common-VaultV1-NoMint.json'
    ),
  'registry/morpho/common-VaultV2-NoMint.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/common-VaultV2-NoMint.json'
    ),
  'registry/morpho/common-VaultV2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-morpho" */ './descriptors/registry/morpho/common-VaultV2.json'
    ),
  'registry/nami/calldata-NonfungiblePositionManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-nami" */ './descriptors/registry/nami/calldata-NonfungiblePositionManager.json'
    ),
  'registry/ocarina-trade/calldata-OTCRegistry.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ocarina-trade" */ './descriptors/registry/ocarina-trade/calldata-OTCRegistry.json'
    ),
  'registry/ocarina-trade/eip712-OTCRegistry.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ocarina-trade" */ './descriptors/registry/ocarina-trade/eip712-OTCRegistry.json'
    ),
  'registry/okx/calldata-OkxDexRouterV1.0.7-multi-commission.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-okx" */ './descriptors/registry/okx/calldata-OkxDexRouterV1.0.7-multi-commission.json'
    ),
  'registry/okx/calldata-OkxDexRouterV1.0.8-suffix-compat.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-okx" */ './descriptors/registry/okx/calldata-OkxDexRouterV1.0.8-suffix-compat.json'
    ),
  'registry/ondo-finance/calldata-GMTokenLimitOrder.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ondo-finance" */ './descriptors/registry/ondo-finance/calldata-GMTokenLimitOrder.json'
    ),
  'registry/ondo-finance/calldata-GMTokenManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ondo-finance" */ './descriptors/registry/ondo-finance/calldata-GMTokenManager.json'
    ),
  'registry/ondo-finance/calldata-OUSGInstantManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ondo-finance" */ './descriptors/registry/ondo-finance/calldata-OUSGInstantManager.json'
    ),
  'registry/ondo-finance/calldata-USDYInstantManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ondo-finance" */ './descriptors/registry/ondo-finance/calldata-USDYInstantManager.json'
    ),
  'registry/opencover/calldata-Quote.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-opencover" */ './descriptors/registry/opencover/calldata-Quote.json'
    ),
  'registry/opensea/calldata-SeaDrop.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-opensea" */ './descriptors/registry/opensea/calldata-SeaDrop.json'
    ),
  'registry/opensea/calldata-Seaport-1.6.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-opensea" */ './descriptors/registry/opensea/calldata-Seaport-1.6.json'
    ),
  'registry/opensea/eip712-opensea.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-opensea" */ './descriptors/registry/opensea/eip712-opensea.json'
    ),
  'registry/ophis/calldata-Ophis-CoWSwapEthFlow.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ophis" */ './descriptors/registry/ophis/calldata-Ophis-CoWSwapEthFlow.json'
    ),
  'registry/ophis/calldata-Ophis-GPv2Settlement.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ophis" */ './descriptors/registry/ophis/calldata-Ophis-GPv2Settlement.json'
    ),
  'registry/ophis/eip712-Ophis-GPv2Settlement.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-ophis" */ './descriptors/registry/ophis/eip712-Ophis-GPv2Settlement.json'
    ),
  'registry/p2p/calldata-EigenPodManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-p2p" */ './descriptors/registry/p2p/calldata-EigenPodManager.json'
    ),
  'registry/p2p/calldata-NativeTokenVault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-p2p" */ './descriptors/registry/p2p/calldata-NativeTokenVault.json'
    ),
  'registry/p2p/calldata-P2pMessageSender.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-p2p" */ './descriptors/registry/p2p/calldata-P2pMessageSender.json'
    ),
  'registry/p2p/calldata-P2pOrgUnlimitedEthDepositor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-p2p" */ './descriptors/registry/p2p/calldata-P2pOrgUnlimitedEthDepositor.json'
    ),
  'registry/p2p/calldata-P2pSsvProxyFactory.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-p2p" */ './descriptors/registry/p2p/calldata-P2pSsvProxyFactory.json'
    ),
  'registry/paraswap/calldata-AugustusSwapper-v5.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-paraswap" */ './descriptors/registry/paraswap/calldata-AugustusSwapper-v5.json'
    ),
  'registry/paraswap/calldata-AugustusSwapper-v6.2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-paraswap" */ './descriptors/registry/paraswap/calldata-AugustusSwapper-v6.2.json'
    ),
  'registry/paraswap/eip712-paraswap.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-paraswap" */ './descriptors/registry/paraswap/eip712-paraswap.json'
    ),
  'registry/paraswap/eip712-Velora-DeltaV2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-paraswap" */ './descriptors/registry/paraswap/eip712-Velora-DeltaV2.json'
    ),
  'registry/pendle/calldata-PendleLimitRouter.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-pendle" */ './descriptors/registry/pendle/calldata-PendleLimitRouter.json'
    ),
  'registry/pendle/calldata-PendleRouterV4.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-pendle" */ './descriptors/registry/pendle/calldata-PendleRouterV4.json'
    ),
  'registry/permit/common-dai-permit.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/common-dai-permit.json'
    ),
  'registry/permit/eip712-permit-arbitrum-arb.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-arbitrum-arb.json'
    ),
  'registry/permit/eip712-permit-arbitrum-bridged-usdc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-arbitrum-bridged-usdc.json'
    ),
  'registry/permit/eip712-permit-arbitrum-dai.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-arbitrum-dai.json'
    ),
  'registry/permit/eip712-permit-arbitrum-link.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-arbitrum-link.json'
    ),
  'registry/permit/eip712-permit-arbitrum-usdc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-arbitrum-usdc.json'
    ),
  'registry/permit/eip712-permit-arbitrum-usds.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-arbitrum-usds.json'
    ),
  'registry/permit/eip712-permit-arbitrum-usdt.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-arbitrum-usdt.json'
    ),
  'registry/permit/eip712-permit-arbitrum-wbtc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-arbitrum-wbtc.json'
    ),
  'registry/permit/eip712-permit-arbitrum-weth.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-arbitrum-weth.json'
    ),
  'registry/permit/eip712-permit-arbitrum-wsteth.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-arbitrum-wsteth.json'
    ),
  'registry/permit/eip712-permit-avalanche_c_chain-pangolin.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-avalanche_c_chain-pangolin.json'
    ),
  'registry/permit/eip712-permit-avalanche_c_chain-usdc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-avalanche_c_chain-usdc.json'
    ),
  'registry/permit/eip712-permit-avalanche_c_chain-usdt.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-avalanche_c_chain-usdt.json'
    ),
  'registry/permit/eip712-permit-avalanche_c_chain-yetiswap.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-avalanche_c_chain-yetiswap.json'
    ),
  'registry/permit/eip712-permit-base-aero.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-base-aero.json'
    ),
  'registry/permit/eip712-permit-base-degen.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-base-degen.json'
    ),
  'registry/permit/eip712-permit-base-usdc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-base-usdc.json'
    ),
  'registry/permit/eip712-permit-base-usds.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-base-usds.json'
    ),
  'registry/permit/eip712-permit-bsc-1inch-token.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-bsc-1inch-token.json'
    ),
  'registry/permit/eip712-permit-bsc-polkastarter-token.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-bsc-polkastarter-token.json'
    ),
  'registry/permit/eip712-permit-ethereum-aave.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-ethereum-aave.json'
    ),
  'registry/permit/eip712-permit-ethereum-dai.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-ethereum-dai.json'
    ),
  'registry/permit/eip712-permit-ethereum-lido-steth.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-ethereum-lido-steth.json'
    ),
  'registry/permit/eip712-permit-ethereum-lido-wsteth.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-ethereum-lido-wsteth.json'
    ),
  'registry/permit/eip712-permit-ethereum-usdc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-ethereum-usdc.json'
    ),
  'registry/permit/eip712-permit-ethereum-usds.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-ethereum-usds.json'
    ),
  'registry/permit/eip712-permit-fantom-mimatic.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-fantom-mimatic.json'
    ),
  'registry/permit/eip712-permit-fantom-wootrade.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-fantom-wootrade.json'
    ),
  'registry/permit/eip712-permit-linea-dai.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-linea-dai.json'
    ),
  'registry/permit/eip712-permit-linea-frax.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-linea-frax.json'
    ),
  'registry/permit/eip712-permit-linea-lusd.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-linea-lusd.json'
    ),
  'registry/permit/eip712-permit-linea-usdc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-linea-usdc.json'
    ),
  'registry/permit/eip712-permit-linea-usdt.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-linea-usdt.json'
    ),
  'registry/permit/eip712-permit-linea-wbtc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-linea-wbtc.json'
    ),
  'registry/permit/eip712-permit-linea-wsteth.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-linea-wsteth.json'
    ),
  'registry/permit/eip712-permit-optimism-bob.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-optimism-bob.json'
    ),
  'registry/permit/eip712-permit-optimism-dai.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-optimism-dai.json'
    ),
  'registry/permit/eip712-permit-optimism-op.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-optimism-op.json'
    ),
  'registry/permit/eip712-permit-optimism-usdc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-optimism-usdc.json'
    ),
  'registry/permit/eip712-permit-optimism-velo.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-optimism-velo.json'
    ),
  'registry/permit/eip712-permit-optimism-wsteth.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-optimism-wsteth.json'
    ),
  'registry/permit/eip712-permit-polygon-aave-dai.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-polygon-aave-dai.json'
    ),
  'registry/permit/eip712-permit-polygon-aave-weth.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-polygon-aave-weth.json'
    ),
  'registry/permit/eip712-permit-polygon-bridged-usdc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-polygon-bridged-usdc.json'
    ),
  'registry/permit/eip712-permit-polygon-dai.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-polygon-dai.json'
    ),
  'registry/permit/eip712-permit-polygon-quick.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-polygon-quick.json'
    ),
  'registry/permit/eip712-permit-polygon-usdc.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-polygon-usdc.json'
    ),
  'registry/permit/eip712-permit-polygon-usdt.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-permit" */ './descriptors/registry/permit/eip712-permit-polygon-usdt.json'
    ),
  'registry/poap/calldata-PoapBridge.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-poap" */ './descriptors/registry/poap/calldata-PoapBridge.json'
    ),
  'registry/polygon/calldata-RootChainManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-polygon" */ './descriptors/registry/polygon/calldata-RootChainManager.json'
    ),
  'registry/porto/eip712-Orchestrator-0.5.5.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-porto" */ './descriptors/registry/porto/eip712-Orchestrator-0.5.5.json'
    ),
  'registry/propeller-heads/calldata-TychoRouterV3.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-propeller-heads" */ './descriptors/registry/propeller-heads/calldata-TychoRouterV3.json'
    ),
  'registry/puddleswap/calldata-StakingRewards.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-puddleswap" */ './descriptors/registry/puddleswap/calldata-StakingRewards.json'
    ),
  'registry/quickswap/calldata-QuickSwap.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-quickswap" */ './descriptors/registry/quickswap/calldata-QuickSwap.json'
    ),
  'registry/railgun/calldata-RailgunSmartWallet.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-railgun" */ './descriptors/registry/railgun/calldata-RailgunSmartWallet.json'
    ),
  'registry/railnet/calldata-Conduit.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-railnet" */ './descriptors/registry/railnet/calldata-Conduit.json'
    ),
  'registry/rarible/eip712-rarible-erc-1155.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rarible" */ './descriptors/registry/rarible/eip712-rarible-erc-1155.json'
    ),
  'registry/rarible/eip712-rarible-erc-721.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rarible" */ './descriptors/registry/rarible/eip712-rarible-erc-721.json'
    ),
  'registry/rarible/eip712-rarible-exchange-v2-meta-tx.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rarible" */ './descriptors/registry/rarible/eip712-rarible-exchange-v2-meta-tx.json'
    ),
  'registry/rarible/eip712-rarible-exchange-v2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rarible" */ './descriptors/registry/rarible/eip712-rarible-exchange-v2.json'
    ),
  'registry/relay/calldata-RelayDepository.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-relay" */ './descriptors/registry/relay/calldata-RelayDepository.json'
    ),
  'registry/robinhood/calldata-Inbox.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-robinhood" */ './descriptors/registry/robinhood/calldata-Inbox.json'
    ),
  'registry/rocketpool/calldata-rocketClaimDAO.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketClaimDAO.json'
    ),
  'registry/rocketpool/calldata-rocketDAONodeTrusted.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketDAONodeTrusted.json'
    ),
  'registry/rocketpool/calldata-rocketDAONodeTrustedActions.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketDAONodeTrustedActions.json'
    ),
  'registry/rocketpool/calldata-rocketDAONodeTrustedProposals.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketDAONodeTrustedProposals.json'
    ),
  'registry/rocketpool/calldata-rocketDAOProtocolProposal.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketDAOProtocolProposal.json'
    ),
  'registry/rocketpool/calldata-rocketDAOSecurityActions.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketDAOSecurityActions.json'
    ),
  'registry/rocketpool/calldata-rocketDAOSecurityProposals.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketDAOSecurityProposals.json'
    ),
  'registry/rocketpool/calldata-rocketDepositPool.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketDepositPool.json'
    ),
  'registry/rocketpool/calldata-rocketMegapoolManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketMegapoolManager.json'
    ),
  'registry/rocketpool/calldata-rocketMerkleDistributorMainnet-hoodi.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketMerkleDistributorMainnet-hoodi.json'
    ),
  'registry/rocketpool/calldata-rocketMerkleDistributorMainnet.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketMerkleDistributorMainnet.json'
    ),
  'registry/rocketpool/calldata-rocketNetworkVoting.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketNetworkVoting.json'
    ),
  'registry/rocketpool/calldata-rocketNodeDeposit.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketNodeDeposit.json'
    ),
  'registry/rocketpool/calldata-rocketNodeManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketNodeManager.json'
    ),
  'registry/rocketpool/calldata-rocketNodeStaking-hoodi.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketNodeStaking-hoodi.json'
    ),
  'registry/rocketpool/calldata-rocketNodeStaking.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketNodeStaking.json'
    ),
  'registry/rocketpool/calldata-rocketTokenRETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketTokenRETH.json'
    ),
  'registry/rocketpool/calldata-rocketTokenRPL-hoodi.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketTokenRPL-hoodi.json'
    ),
  'registry/rocketpool/calldata-rocketTokenRPL.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketTokenRPL.json'
    ),
  'registry/rocketpool/calldata-rocketTokenRPLFixedSupply.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/calldata-rocketTokenRPLFixedSupply.json'
    ),
  'registry/rocketpool/common-rocketMerkleDistributorMainnet.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/common-rocketMerkleDistributorMainnet.json'
    ),
  'registry/rocketpool/common-rocketNodeStaking.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/common-rocketNodeStaking.json'
    ),
  'registry/rocketpool/common-rocketTokenRPL.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-rocketpool" */ './descriptors/registry/rocketpool/common-rocketTokenRPL.json'
    ),
  'registry/safe/calldata-BatchExecutor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-BatchExecutor.json'
    ),
  'registry/safe/calldata-Safe-1.3.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-Safe-1.3.0.json'
    ),
  'registry/safe/calldata-Safe-1.4.1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-Safe-1.4.1.json'
    ),
  'registry/safe/calldata-Safe-1.5.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-Safe-1.5.0.json'
    ),
  'registry/safe/calldata-SafeL2-1.3.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-SafeL2-1.3.0.json'
    ),
  'registry/safe/calldata-SafeL2-1.4.1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-SafeL2-1.4.1.json'
    ),
  'registry/safe/calldata-SafeL2-1.5.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-SafeL2-1.5.0.json'
    ),
  'registry/safe/calldata-SafeMigration-1.4.1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-SafeMigration-1.4.1.json'
    ),
  'registry/safe/calldata-SafeMigration-1.5.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-SafeMigration-1.5.0.json'
    ),
  'registry/safe/calldata-SafeProxyFactory-1.3.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-SafeProxyFactory-1.3.0.json'
    ),
  'registry/safe/calldata-SafeProxyFactory-1.4.1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-SafeProxyFactory-1.4.1.json'
    ),
  'registry/safe/calldata-SafeProxyFactory-1.5.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-SafeProxyFactory-1.5.0.json'
    ),
  'registry/safe/calldata-SafeToL2Setup-1.4.1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-SafeToL2Setup-1.4.1.json'
    ),
  'registry/safe/calldata-SafeToL2Setup-1.5.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/calldata-SafeToL2Setup-1.5.0.json'
    ),
  'registry/safe/common-eip712-Safe.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/common-eip712-Safe.json'
    ),
  'registry/safe/common-Safe.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/common-Safe.json'
    ),
  'registry/safe/common-SafeMigration.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/common-SafeMigration.json'
    ),
  'registry/safe/common-SafeProxyFactory.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/common-SafeProxyFactory.json'
    ),
  'registry/safe/common-SafeToL2Setup.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/common-SafeToL2Setup.json'
    ),
  'registry/safe/eip712-Safe-1.3.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/eip712-Safe-1.3.0.json'
    ),
  'registry/safe/eip712-Safe-1.4.1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/eip712-Safe-1.4.1.json'
    ),
  'registry/safe/eip712-Safe-1.5.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/eip712-Safe-1.5.0.json'
    ),
  'registry/safe/eip712-Safe-Multisig.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/eip712-Safe-Multisig.json'
    ),
  'registry/safe/eip712-SafeL2-1.3.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/eip712-SafeL2-1.3.0.json'
    ),
  'registry/safe/eip712-SafeL2-1.4.1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/eip712-SafeL2-1.4.1.json'
    ),
  'registry/safe/eip712-SafeL2-1.5.0.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-safe" */ './descriptors/registry/safe/eip712-SafeL2-1.5.0.json'
    ),
  'registry/serenita/calldata-EthVault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-serenita" */ './descriptors/registry/serenita/calldata-EthVault.json'
    ),
  'registry/sky/calldata-sUSDS.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-sky" */ './descriptors/registry/sky/calldata-sUSDS.json'
    ),
  'registry/slice/eip712-erc8128-delegation.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-slice" */ './descriptors/registry/slice/eip712-erc8128-delegation.json'
    ),
  'registry/smartcredit/eip712-smartcredit.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-smartcredit" */ './descriptors/registry/smartcredit/eip712-smartcredit.json'
    ),
  'registry/stakedotlink/calldata-LINKMigrator.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-stakedotlink" */ './descriptors/registry/stakedotlink/calldata-LINKMigrator.json'
    ),
  'registry/starkgate/calldata-StarkGate-STRK.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-starkgate" */ './descriptors/registry/starkgate/calldata-StarkGate-STRK.json'
    ),
  'registry/superrare/calldata-SuperRareBazaar.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-superrare" */ './descriptors/registry/superrare/calldata-SuperRareBazaar.json'
    ),
  'registry/surge/calldata-AuctionHouse.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-surge" */ './descriptors/registry/surge/calldata-AuctionHouse.json'
    ),
  'registry/surge/calldata-LiquidityPoolV3.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-surge" */ './descriptors/registry/surge/calldata-LiquidityPoolV3.json'
    ),
  'registry/sushi/calldata-RedSnwapper.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-sushi" */ './descriptors/registry/sushi/calldata-RedSnwapper.json'
    ),
  'registry/swell/calldata-swell.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-swell" */ './descriptors/registry/swell/calldata-swell.json'
    ),
  'registry/swell/calldata-swEXIT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-swell" */ './descriptors/registry/swell/calldata-swEXIT.json'
    ),
  'registry/swft/calldata-SwftSwap.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-swft" */ './descriptors/registry/swft/calldata-SwftSwap.json'
    ),
  'registry/swissborg/calldata-ChsbToBorgMigrator.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-swissborg" */ './descriptors/registry/swissborg/calldata-ChsbToBorgMigrator.json'
    ),
  'registry/swissborg/calldata-NttManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-swissborg" */ './descriptors/registry/swissborg/calldata-NttManager.json'
    ),
  'registry/swissborg/calldata-WormholeTransceiver.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-swissborg" */ './descriptors/registry/swissborg/calldata-WormholeTransceiver.json'
    ),
  'registry/symbiotic/calldata-DefaultStakerRewards.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-DefaultStakerRewards.json'
    ),
  'registry/symbiotic/calldata-Reactor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-Reactor.json'
    ),
  'registry/symbiotic/calldata-RewardsV2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-RewardsV2.json'
    ),
  'registry/symbiotic/calldata-UniversalDelegator-USDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-UniversalDelegator-USDC.json'
    ),
  'registry/symbiotic/calldata-VaultV1-0G-OFT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-0G-OFT.json'
    ),
  'registry/symbiotic/calldata-VaultV1-AA_FalconXUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-AA_FalconXUSDC.json'
    ),
  'registry/symbiotic/calldata-VaultV1-BARD.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-BARD.json'
    ),
  'registry/symbiotic/calldata-VaultV1-BaseTHQInternal.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-BaseTHQInternal.json'
    ),
  'registry/symbiotic/calldata-VaultV1-BGBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-BGBTC.json'
    ),
  'registry/symbiotic/calldata-VaultV1-cbETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-cbETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1-CYC-OFT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-CYC-OFT.json'
    ),
  'registry/symbiotic/calldata-VaultV1-ENA.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-ENA.json'
    ),
  'registry/symbiotic/calldata-VaultV1-ETHFI.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-ETHFI.json'
    ),
  'registry/symbiotic/calldata-VaultV1-IBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-IBTC.json'
    ),
  'registry/symbiotic/calldata-VaultV1-LBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-LBTC.json'
    ),
  'registry/symbiotic/calldata-VaultV1-LINK.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-LINK.json'
    ),
  'registry/symbiotic/calldata-VaultV1-lskETH-OFT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-lskETH-OFT.json'
    ),
  'registry/symbiotic/calldata-VaultV1-lvlwaUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-lvlwaUSDC.json'
    ),
  'registry/symbiotic/calldata-VaultV1-lvlwaUSDT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-lvlwaUSDT.json'
    ),
  'registry/symbiotic/calldata-VaultV1-MANTA.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-MANTA.json'
    ),
  'registry/symbiotic/calldata-VaultV1-mETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-mETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1-osETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-osETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1-POND.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-POND.json'
    ),
  'registry/symbiotic/calldata-VaultV1-rETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-rETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1-rsLSK-OFT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-rsLSK-OFT.json'
    ),
  'registry/symbiotic/calldata-VaultV1-rsM-BTC-OFT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-rsM-BTC-OFT.json'
    ),
  'registry/symbiotic/calldata-VaultV1-rstFRAX-OFT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-rstFRAX-OFT.json'
    ),
  'registry/symbiotic/calldata-VaultV1-sfrxETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-sfrxETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1-sfrxUSD.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-sfrxUSD.json'
    ),
  'registry/symbiotic/calldata-VaultV1-SIS.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-SIS.json'
    ),
  'registry/symbiotic/calldata-VaultV1-SOLV-OFT.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-SOLV-OFT.json'
    ),
  'registry/symbiotic/calldata-VaultV1-SolvBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-SolvBTC.json'
    ),
  'registry/symbiotic/calldata-VaultV1-sUSDe.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-sUSDe.json'
    ),
  'registry/symbiotic/calldata-VaultV1-SWELL.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-SWELL.json'
    ),
  'registry/symbiotic/calldata-VaultV1-TANSSI.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-TANSSI.json'
    ),
  'registry/symbiotic/calldata-VaultV1-tBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-tBTC.json'
    ),
  'registry/symbiotic/calldata-VaultV1-uniBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-uniBTC.json'
    ),
  'registry/symbiotic/calldata-VaultV1-USBD.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-USBD.json'
    ),
  'registry/symbiotic/calldata-VaultV1-WBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-WBTC.json'
    ),
  'registry/symbiotic/calldata-VaultV1-weETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-weETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1-wOETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-wOETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1-wstETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-wstETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1-wstUSR.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-wstUSR.json'
    ),
  'registry/symbiotic/calldata-VaultV1-XAUM.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-XAUM.json'
    ),
  'registry/symbiotic/calldata-VaultV1-ZKL.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1-ZKL.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-cbETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-cbETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-GROVE.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-GROVE.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-HYPER.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-HYPER.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-LsETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-LsETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-mETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-mETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-rETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-rETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-sfrxETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-sfrxETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-SPK.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-SPK.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-sUSDe.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-sUSDe.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-swETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-swETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-wBETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-wBETH.json'
    ),
  'registry/symbiotic/calldata-VaultV1Tokenized-wstETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV1Tokenized-wstETH.json'
    ),
  'registry/symbiotic/calldata-VaultV2-USDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-VaultV2-USDC.json'
    ),
  'registry/symbiotic/calldata-WithdrawalQueue-CSWUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-WithdrawalQueue-CSWUSDC.json'
    ),
  'registry/symbiotic/calldata-WithdrawalQueue-ifUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-WithdrawalQueue-ifUSDC.json'
    ),
  'registry/symbiotic/calldata-WithdrawalQueue-KPK_USDC_LL.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-WithdrawalQueue-KPK_USDC_LL.json'
    ),
  'registry/symbiotic/calldata-WithdrawalQueue-krfUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-WithdrawalQueue-krfUSDC.json'
    ),
  'registry/symbiotic/calldata-WithdrawalQueue-LLCassaUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-WithdrawalQueue-LLCassaUSDC.json'
    ),
  'registry/symbiotic/calldata-WithdrawalQueue-prestoUSDCv.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-WithdrawalQueue-prestoUSDCv.json'
    ),
  'registry/symbiotic/calldata-WithdrawalQueue-vUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/calldata-WithdrawalQueue-vUSDC.json'
    ),
  'registry/symbiotic/common-VaultV1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/common-VaultV1.json'
    ),
  'registry/symbiotic/common-VaultV1Tokenized.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/common-VaultV1Tokenized.json'
    ),
  'registry/symbiotic/common-VaultV2Permit.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/common-VaultV2Permit.json'
    ),
  'registry/symbiotic/common-WithdrawalQueue.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/common-WithdrawalQueue.json'
    ),
  'registry/symbiotic/eip712-Reactor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/eip712-Reactor.json'
    ),
  'registry/symbiotic/eip712-VaultV2Permit-CSWUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/eip712-VaultV2Permit-CSWUSDC.json'
    ),
  'registry/symbiotic/eip712-VaultV2Permit-ifUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/eip712-VaultV2Permit-ifUSDC.json'
    ),
  'registry/symbiotic/eip712-VaultV2Permit-KPK_USDC_LL.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/eip712-VaultV2Permit-KPK_USDC_LL.json'
    ),
  'registry/symbiotic/eip712-VaultV2Permit-krfUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/eip712-VaultV2Permit-krfUSDC.json'
    ),
  'registry/symbiotic/eip712-VaultV2Permit-LLCassaUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/eip712-VaultV2Permit-LLCassaUSDC.json'
    ),
  'registry/symbiotic/eip712-VaultV2Permit-prestoUSDCv.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/eip712-VaultV2Permit-prestoUSDCv.json'
    ),
  'registry/symbiotic/eip712-VaultV2Permit-vUSDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-symbiotic" */ './descriptors/registry/symbiotic/eip712-VaultV2Permit-vUSDC.json'
    ),
  'registry/tally/eip712-tally-arbitrum-arb-token.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-arbitrum-arb-token.json'
    ),
  'registry/tally/eip712-tally-arbitrum-core-governor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-arbitrum-core-governor.json'
    ),
  'registry/tally/eip712-tally-arbitrum-treasury-governor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-arbitrum-treasury-governor.json'
    ),
  'registry/tally/eip712-tally-ethereum-bitcoin-governor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-ethereum-bitcoin-governor.json'
    ),
  'registry/tally/eip712-tally-ethereum-bravo-governor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-ethereum-bravo-governor.json'
    ),
  'registry/tally/eip712-tally-ethereum-ens-governor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-ethereum-ens-governor.json'
    ),
  'registry/tally/eip712-tally-ethereum-ens-token.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-ethereum-ens-token.json'
    ),
  'registry/tally/eip712-tally-ethereum-gtk-token.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-ethereum-gtk-token.json'
    ),
  'registry/tally/eip712-tally-ethereum-hop-governor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-ethereum-hop-governor.json'
    ),
  'registry/tally/eip712-tally-ethereum-hop-token.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-ethereum-hop-token.json'
    ),
  'registry/tally/eip712-tally-ethereum-pool-token.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-ethereum-pool-token.json'
    ),
  'registry/tally/eip712-tally-ethereum-pooltogether-governor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-ethereum-pooltogether-governor.json'
    ),
  'registry/tally/eip712-tally-ethereum-uni-token.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tally" */ './descriptors/registry/tally/eip712-tally-ethereum-uni-token.json'
    ),
  'registry/teraswap/calldata-TeraSwapFeeCollector.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-teraswap" */ './descriptors/registry/teraswap/calldata-TeraSwapFeeCollector.json'
    ),
  'registry/tesseract/calldata-vault-deployer-USDC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tesseract" */ './descriptors/registry/tesseract/calldata-vault-deployer-USDC.json'
    ),
  'registry/tesseract/calldata-vault-deployer-WBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tesseract" */ './descriptors/registry/tesseract/calldata-vault-deployer-WBTC.json'
    ),
  'registry/tesseract/calldata-vault-deployer-WETH.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tesseract" */ './descriptors/registry/tesseract/calldata-vault-deployer-WETH.json'
    ),
  'registry/tether/calldata-usdt-LegacyMesh-OFT-Ethereum.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tether" */ './descriptors/registry/tether/calldata-usdt-LegacyMesh-OFT-Ethereum.json'
    ),
  'registry/tether/calldata-usdt-polygon.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tether" */ './descriptors/registry/tether/calldata-usdt-polygon.json'
    ),
  'registry/tether/calldata-usdt.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tether" */ './descriptors/registry/tether/calldata-usdt.json'
    ),
  'registry/tether/calldata-usdt0-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tether" */ './descriptors/registry/tether/calldata-usdt0-Flare.json'
    ),
  'registry/tether/calldata-usdt0-OFT-Adapter-Ethereum.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tether" */ './descriptors/registry/tether/calldata-usdt0-OFT-Adapter-Ethereum.json'
    ),
  'registry/tether/calldata-usdt0-OFT-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tether" */ './descriptors/registry/tether/calldata-usdt0-OFT-Flare.json'
    ),
  'registry/tether/eip712-CancelAuthorization-usdt0-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tether" */ './descriptors/registry/tether/eip712-CancelAuthorization-usdt0-Flare.json'
    ),
  'registry/tether/eip712-permit-usdt0-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tether" */ './descriptors/registry/tether/eip712-permit-usdt0-Flare.json'
    ),
  'registry/tether/eip712-ReceiveWithAuthorization-usdt0-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tether" */ './descriptors/registry/tether/eip712-ReceiveWithAuthorization-usdt0-Flare.json'
    ),
  'registry/tether/eip712-TransferWithAuthorization-usdt0-Flare.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-tether" */ './descriptors/registry/tether/eip712-TransferWithAuthorization-usdt0-Flare.json'
    ),
  'registry/thorchain/calldata-THORChainRouter.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-thorchain" */ './descriptors/registry/thorchain/calldata-THORChainRouter.json'
    ),
  'registry/threshold/calldata-Bridge.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-threshold" */ './descriptors/registry/threshold/calldata-Bridge.json'
    ),
  'registry/threshold/calldata-L1BitcoinDepositor-address.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-threshold" */ './descriptors/registry/threshold/calldata-L1BitcoinDepositor-address.json'
    ),
  'registry/threshold/calldata-L1BitcoinDepositor-bytes32.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-threshold" */ './descriptors/registry/threshold/calldata-L1BitcoinDepositor-bytes32.json'
    ),
  'registry/threshold/calldata-L1BitcoinRedeemer.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-threshold" */ './descriptors/registry/threshold/calldata-L1BitcoinRedeemer.json'
    ),
  'registry/threshold/calldata-L2BitcoinDepositor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-threshold" */ './descriptors/registry/threshold/calldata-L2BitcoinDepositor.json'
    ),
  'registry/threshold/calldata-L2BitcoinRedeemer.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-threshold" */ './descriptors/registry/threshold/calldata-L2BitcoinRedeemer.json'
    ),
  'registry/threshold/calldata-L2WormholeGateway.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-threshold" */ './descriptors/registry/threshold/calldata-L2WormholeGateway.json'
    ),
  'registry/threshold/calldata-RebateStaking.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-threshold" */ './descriptors/registry/threshold/calldata-RebateStaking.json'
    ),
  'registry/threshold/calldata-TBTC.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-threshold" */ './descriptors/registry/threshold/calldata-TBTC.json'
    ),
  'registry/threshold/calldata-TBTCVault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-threshold" */ './descriptors/registry/threshold/calldata-TBTCVault.json'
    ),
  'registry/transient-labs/calldata-TLAuctionHouse.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-transient-labs" */ './descriptors/registry/transient-labs/calldata-TLAuctionHouse.json'
    ),
  'registry/transit/calldata-TransitSwapRouterV5.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-transit" */ './descriptors/registry/transit/calldata-TransitSwapRouterV5.json'
    ),
  'registry/uma/calldata-VotingV2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uma" */ './descriptors/registry/uma/calldata-VotingV2.json'
    ),
  'registry/uniswap/calldata-Permit2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uniswap" */ './descriptors/registry/uniswap/calldata-Permit2.json'
    ),
  'registry/uniswap/calldata-UniswapV2Router02.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uniswap" */ './descriptors/registry/uniswap/calldata-UniswapV2Router02.json'
    ),
  'registry/uniswap/calldata-UniswapV3NonfungiblePositionManager.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uniswap" */ './descriptors/registry/uniswap/calldata-UniswapV3NonfungiblePositionManager.json'
    ),
  'registry/uniswap/calldata-UniswapV3Router02.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uniswap" */ './descriptors/registry/uniswap/calldata-UniswapV3Router02.json'
    ),
  'registry/uniswap/calldata-UniswapV3SwapRouter.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uniswap" */ './descriptors/registry/uniswap/calldata-UniswapV3SwapRouter.json'
    ),
  'registry/uniswap/common-eip712-uniswap.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uniswap" */ './descriptors/registry/uniswap/common-eip712-uniswap.json'
    ),
  'registry/uniswap/eip712-uniswap-permit2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uniswap" */ './descriptors/registry/uniswap/eip712-uniswap-permit2.json'
    ),
  'registry/uniswap/eip712-uniswap-V2DutchOrder.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uniswap" */ './descriptors/registry/uniswap/eip712-uniswap-V2DutchOrder.json'
    ),
  'registry/uniswap/eip712-UniswapX-DutchOrder.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uniswap" */ './descriptors/registry/uniswap/eip712-UniswapX-DutchOrder.json'
    ),
  'registry/uniswap/eip712-UniswapX-ExclusiveDutchOrder.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uniswap" */ './descriptors/registry/uniswap/eip712-UniswapX-ExclusiveDutchOrder.json'
    ),
  'registry/uniswap/eip712-UniswapX-LimitOrder.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-uniswap" */ './descriptors/registry/uniswap/eip712-UniswapX-LimitOrder.json'
    ),
  'registry/walletconnect/calldata-stakeweight.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-walletconnect" */ './descriptors/registry/walletconnect/calldata-stakeweight.json'
    ),
  'registry/walletconnect/calldata-wct.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-walletconnect" */ './descriptors/registry/walletconnect/calldata-wct.json'
    ),
  'registry/weth/calldata-weth.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-weth" */ './descriptors/registry/weth/calldata-weth.json'
    ),
  'registry/wormhole/calldata-CircleIntegration.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-wormhole" */ './descriptors/registry/wormhole/calldata-CircleIntegration.json'
    ),
  'registry/wormhole/calldata-TokenBridge.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-wormhole" */ './descriptors/registry/wormhole/calldata-TokenBridge.json'
    ),
  'registry/yieldxyz/calldata-yieldxyz-pol-validator.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-yieldxyz" */ './descriptors/registry/yieldxyz/calldata-yieldxyz-pol-validator.json'
    ),
  'registry/yieldxyz/calldata-yieldxyz-usde-vault.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-yieldxyz" */ './descriptors/registry/yieldxyz/calldata-yieldxyz-usde-vault.json'
    ),
  'registry/zama/calldata-ACL.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zama" */ './descriptors/registry/zama/calldata-ACL.json'
    ),
  'registry/zama/calldata-ConfidentialWrapper.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zama" */ './descriptors/registry/zama/calldata-ConfidentialWrapper.json'
    ),
  'registry/zama/eip712-DelegatedUserDecryptRequestVerificationV1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zama" */ './descriptors/registry/zama/eip712-DelegatedUserDecryptRequestVerificationV1.json'
    ),
  'registry/zama/eip712-UserDecryptRequestVerificationV1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zama" */ './descriptors/registry/zama/eip712-UserDecryptRequestVerificationV1.json'
    ),
  'registry/zama/eip712-UserDecryptRequestVerificationV2.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zama" */ './descriptors/registry/zama/eip712-UserDecryptRequestVerificationV2.json'
    ),
  'registry/zkstables/calldata-ebswap.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zkstables" */ './descriptors/registry/zkstables/calldata-ebswap.json'
    ),
  'registry/zkstables/calldata-executor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zkstables" */ './descriptors/registry/zkstables/calldata-executor.json'
    ),
  'registry/zkstables/calldata-parswappool-base-sepolia.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zkstables" */ './descriptors/registry/zkstables/calldata-parswappool-base-sepolia.json'
    ),
  'registry/zkstables/calldata-parswappool-base.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zkstables" */ './descriptors/registry/zkstables/calldata-parswappool-base.json'
    ),
  'registry/zkstables/calldata-zkemt.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zkstables" */ './descriptors/registry/zkstables/calldata-zkemt.json'
    ),
  'registry/zkstables/calldata-zkhub.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zkstables" */ './descriptors/registry/zkstables/calldata-zkhub.json'
    ),
  'registry/zkstables/eip712-ebswap.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zkstables" */ './descriptors/registry/zkstables/eip712-ebswap.json'
    ),
  'registry/zkstables/eip712-executor.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zkstables" */ './descriptors/registry/zkstables/eip712-executor.json'
    ),
  'registry/zkstables/eip712-zkemt.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zkstables" */ './descriptors/registry/zkstables/eip712-zkemt.json'
    ),
  'registry/zkstables/eip712-zkhub.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zkstables" */ './descriptors/registry/zkstables/eip712-zkhub.json'
    ),
  'registry/zksync/calldata-ZkSyncLiteSunsetClaimDistributorL1.json': () =>
    import(
      /* webpackChunkName: "erc7730-registry-zksync" */ './descriptors/registry/zksync/calldata-ZkSyncLiteSunsetClaimDistributorL1.json'
    )
}
