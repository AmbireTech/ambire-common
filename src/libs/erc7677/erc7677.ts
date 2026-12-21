import { toBeHex, toQuantity } from 'ethers'

import { generateUuid } from '@/utils/uuid'

import { ERC_4337_ENTRYPOINT } from '../../consts/deploy'
import { Network } from '../../interfaces/network'
import { getRpcProvider } from '../../services/provider'
import { BaseAccount } from '../account/BaseAccount'
import { UserOperation } from '../userOperation/types'
import { getCleanUserOp } from '../userOperation/userOperation'
import {
  PaymasterCapabilities,
  PaymasterData,
  PaymasterEstimationData,
  PaymasterService
} from './types'

export const AMBIRE_SWAP_POLICY = 'ambireSwapSponsorship'

/**
 * Currently, only the Gnosis chain is sponsored unconditionally
 */
export const AMBIRE_NETWORK_WIDE_SPONSORSHIP_POLICY = 'ambireGnosisSponsorship'

/**
 * Whether a paymaster service URL supplied by a dApp uses https.
 * Anything that isn't a parsable https URL (http, file, a relative path,
 * a non-string value) is rejected.
 */
export function isHttpsPaymasterUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false

  // `new URL` throws on a value it can't parse, which is not an https URL either
  try {
    return new URL(url).protocol === 'https:'
  } catch (e) {
    console.warn('ERC7677: invalid paymaster service URL', e)
    return false
  }
}

/**
 * Picks the ERC-7677 paymaster service a dApp requested for `chainId` from
 * the `wallet_sendCalls` capabilities. Returns undefined (no sponsorship,
 * the user pays the fee) when none is requested or its URL is not https.
 */
export function getPaymasterService(
  chainId: bigint,
  capabilities?: { paymasterService?: PaymasterCapabilities | PaymasterService }
): PaymasterService | undefined {
  if (!capabilities || !capabilities.paymasterService) return undefined

  // this means it's v2
  if ('url' in capabilities.paymasterService) {
    const paymasterService = capabilities.paymasterService
    if (!isHttpsPaymasterUrl(paymasterService.url)) return undefined

    paymasterService.id = generateUuid()
    return paymasterService
  }

  // hex may come with a leading zero or not. Prepare for both
  const chainIds = Object.keys(capabilities.paymasterService)
  const chainIdHex = toBeHex(chainId).toLowerCase() as `0x${string}`
  const chainIdQuantity = toQuantity(chainId).toLowerCase() as `0x${string}`
  const foundChainId: any = chainIds.find(
    (id) => id.toLowerCase() === chainIdHex || id.toLowerCase() === chainIdQuantity
  )
  if (!foundChainId) return undefined

  const paymasterService = capabilities.paymasterService[foundChainId]
  if (!paymasterService || !isHttpsPaymasterUrl(paymasterService.url)) return undefined
  paymasterService.id = generateUuid()
  return paymasterService
}

export function getAmbireSponsorshipUrl(relayerUrl: string): string {
  return `${relayerUrl}/v2/sponsorship`
}

export function getAmbirePaymasterService(
  baseAcc: BaseAccount,
  relayerUrl: string
): PaymasterService | undefined {
  if (!baseAcc.isSponsorable()) return undefined

  return {
    url: getAmbireSponsorshipUrl(relayerUrl),
    id: generateUuid(),
    context: {
      policyId: AMBIRE_NETWORK_WIDE_SPONSORSHIP_POLICY
    }
  }
}

export function getPaymasterStubData(
  service: PaymasterService,
  userOp: UserOperation,
  network: Network
): Promise<PaymasterEstimationData> {
  const provider = getRpcProvider([service.url], network.chainId)
  return provider.send('pm_getPaymasterStubData', [
    getCleanUserOp(userOp)[0],
    ERC_4337_ENTRYPOINT,
    toBeHex(network.chainId.toString()),
    service.context
  ])
}

export async function getPaymasterData(
  service: PaymasterService,
  userOp: UserOperation,
  network: Network
): Promise<PaymasterData> {
  const provider = getRpcProvider([service.url], network.chainId)
  // TODO<Bobby>: better way to send the bundler
  // send the whole userOp if the sponsorship is from ambire.com
  // so we could fetch the bundler used
  const reqUserOp: any = getCleanUserOp(userOp)[0]
  if (service.url.indexOf('ambire.com') !== -1) {
    reqUserOp.bundler = userOp.bundler
  }
  return provider.send('pm_getPaymasterData', [
    reqUserOp,
    ERC_4337_ENTRYPOINT,
    toBeHex(network.chainId.toString()),
    service.context
  ])
}
