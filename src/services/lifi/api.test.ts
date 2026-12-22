import { ZeroAddress } from 'ethers'

import { ProviderQuoteParams } from '../../interfaces/swapAndBridge'
import { LiFiAPI } from './api'

const OPTIMISM_CHAIN_ID = 10
const BASE_CHAIN_ID = 8453
const USER_ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const OPTIMISM_USDC = '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85'
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const BRIDGE_FEE_AMOUNT = '177175884814299'
const BRIDGE_FEE_AMOUNT_USD = '0.2680'

const getLiFiToken = (address: string, chainId: number, symbol: string, decimals: number) => ({
  address,
  chainId,
  symbol,
  decimals,
  name: symbol,
  coinKey: symbol,
  logoURI: '',
  priceUSD: '1'
})

const optimismUsdc = getLiFiToken(OPTIMISM_USDC, OPTIMISM_CHAIN_ID, 'USDC', 6)
const baseUsdc = getLiFiToken(BASE_USDC, BASE_CHAIN_ID, 'USDC', 6)

// A bridge whose provider charges its fee in ETH, outside of the quoted amounts
const bridgeRouteWithSeparateFee = {
  id: 'route-with-separate-fee',
  fromChainId: OPTIMISM_CHAIN_ID,
  toChainId: BASE_CHAIN_ID,
  fromAmount: '10000',
  toAmount: '9900',
  fromAmountUSD: '0.01',
  toAmountUSD: '0.0099',
  fromAddress: USER_ADDRESS,
  toToken: baseUsdc,
  containsSwitchChain: false,
  steps: [
    {
      toolDetails: { key: 'glacis', name: 'Glacis', logoURI: '' },
      action: { fromAmount: '10000' },
      estimate: {
        executionDuration: 60,
        feeCosts: [
          {
            name: 'Bridge Fee',
            description: 'Paid to the bridge in the native token',
            percentage: '0',
            token: getLiFiToken(ZeroAddress, OPTIMISM_CHAIN_ID, 'ETH', 18),
            amount: BRIDGE_FEE_AMOUNT,
            amountUSD: BRIDGE_FEE_AMOUNT_USD,
            included: false
          }
        ]
      },
      includedSteps: [
        {
          type: 'cross',
          toolDetails: { key: 'glacis', name: 'Glacis', logoURI: '' },
          action: {
            fromChainId: OPTIMISM_CHAIN_ID,
            toChainId: BASE_CHAIN_ID,
            fromToken: optimismUsdc,
            toToken: baseUsdc,
            slippage: 0.01
          },
          estimate: { fromAmount: '10000', toAmount: '9900', toAmountMin: '9800' }
        }
      ]
    }
  ]
}

const quoteParams: ProviderQuoteParams = {
  fromAsset: {
    address: OPTIMISM_USDC,
    chainId: BigInt(OPTIMISM_CHAIN_ID),
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: 6,
    amount: 10000000n,
    priceIn: [{ baseCurrency: 'usd', price: 1 }],
    marketDataIn: [],
    flags: {
      onGasTank: false,
      rewardsType: null,
      canTopUpGasTank: true,
      isFeeToken: true
    }
  },
  fromChainId: OPTIMISM_CHAIN_ID,
  fromTokenAddress: OPTIMISM_USDC,
  toAsset: {
    address: BASE_USDC,
    chainId: BASE_CHAIN_ID,
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: 6,
    icon: ''
  },
  toChainId: BASE_CHAIN_ID,
  toTokenAddress: BASE_USDC,
  fromAmount: 10000n,
  userAddress: USER_ADDRESS,
  sort: 'output',
  isWrapOrUnwrap: false,
  accountNativeBalance: 10n ** 18n,
  nativeSymbol: 'ETH',
  feePercent: 0
}

describe('LiFiAPI', () => {
  it('keeps only the amounts of a bridge fee that the quote leaves out', async () => {
    const fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({ routes: [bridgeRouteWithSeparateFee] })
    })
    const api = new LiFiAPI({
      fetch,
      apiKey: 'test-api-key',
      featureFlags: { isFeatureEnabled: () => false }
    })

    const quote = await api.quote(quoteParams)

    // The UI shows the fee with the token of `serviceFee` when there is one, so LiFi's token,
    // which has none of the fields of a portfolio token, must not get through
    expect(quote.routes[0]!.serviceFee).toStrictEqual({
      amount: BRIDGE_FEE_AMOUNT,
      amountUSD: BRIDGE_FEE_AMOUNT_USD
    })
  })
})
