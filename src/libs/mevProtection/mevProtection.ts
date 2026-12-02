import { BaseError, hexToBigInt, RpcRequestError } from 'viem'

import type { Hex } from 'viem'

import type { MevProtectionClient } from '../../services/provider/mevProtectionClient'

/** An MEV protection service the user can pick without typing its URL */
export interface MevProtectionService {
  id: 'flashbots' | 'mevBlocker'
  name: string
  /** The URL with the service's default settings */
  rpcUrl: string
  /** The networks the service sends transactions on */
  chainIds: bigint[]
  /** Where the user can create a URL with their own settings, if the service offers that */
  personalUrlSetupUrl?: string
}

/**
 * The MEV protection services offered as presets. Every one of them is free and keeps the
 * transaction out of the public waiting room (mempool) until it is confirmed.
 */
export const MEV_PROTECTION_SERVICES: MevProtectionService[] = [
  {
    id: 'flashbots',
    name: 'Flashbots',
    // The `fast` mode shares the transaction with every block builder, so it confirms sooner
    rpcUrl: 'https://rpc.flashbots.net/fast',
    chainIds: [1n],
    personalUrlSetupUrl: 'https://protect.flashbots.net'
  },
  {
    id: 'mevBlocker',
    name: 'MEV Blocker',
    rpcUrl: 'https://rpc.mevblocker.io',
    chainIds: [1n]
  }
]

/**
 * The networks MEV protection is offered on: the ones where bots can watch transactions that
 * wait to be confirmed (a public mempool). Networks run by a single operator (e.g. Base,
 * Arbitrum, Optimism) don't have one, so the setting is hidden there and isn't applied.
 */
export const MEV_PROTECTION_CHAIN_IDS: bigint[] = [
  1n, // Ethereum
  56n // BNB Chain
]

/** Whether MEV protection can be set up and used on the network */
export const isMevProtectionSupported = (chainId: bigint): boolean =>
  MEV_PROTECTION_CHAIN_IDS.includes(chainId)

/** The preset MEV protection services available on the network */
export const getMevProtectionServices = (chainId: bigint): MevProtectionService[] =>
  MEV_PROTECTION_SERVICES.filter((service) => service.chainIds.includes(chainId))

const getHostname = (url: string): string | undefined => {
  try {
    return new URL(url).hostname
  } catch {
    return undefined
  }
}

/**
 * The preset service the URL belongs to, also when it is a personal URL of that service
 * (the same host with the user's own settings in the path or query).
 */
export const findMevProtectionService = (rpcUrl: string): MevProtectionService | undefined => {
  const hostname = getHostname(rpcUrl)
  if (!hostname) return undefined

  return MEV_PROTECTION_SERVICES.find((service) => getHostname(service.rpcUrl) === hostname)
}

/**
 * The outcome of checking an MEV protection URL:
 * - `ready` - it serves the network and accepts transactions
 * - `unreachable` - it didn't answer
 * - `wrongNetwork` - it serves another network
 * - `cannotSend` - it answered, but refuses to take transactions
 */
export type MevProtectionRpcCheckResult = 'ready' | 'unreachable' | 'wrongNetwork' | 'cannotSend'

/**
 * A raw transaction that no node can decode (a typed transaction with no fields). It is sent
 * to see whether the RPC takes transactions at all: one that does answers with a decoding
 * error, and nothing can ever be broadcast with it.
 */
export const UNSENDABLE_RAW_TXN: Hex = '0x02'

/** JSON-RPC error codes for a method the RPC doesn't serve (EIP-1474 and JSON-RPC 2.0) */
const METHOD_UNAVAILABLE_CODES = [-32601, -32004]

const METHOD_UNAVAILABLE_MESSAGES = [
  'not whitelisted',
  'not supported',
  'does not exist',
  'not available',
  'method not found'
]

/** What an MEV protection service answered a request with, when it refused it */
export type RpcErrorReply = { code: number; message: string }

/**
 * The JSON-RPC error the service answered with. Undefined when the request failed before the
 * service answered (e.g. it couldn't be reached, or it answered with something else than
 * JSON-RPC, like an error page).
 *
 * viem keeps it as an `RpcRequestError` somewhere in the error's causes, also when it came
 * with an HTTP error status, as with Flashbots (400).
 */
export const getRpcErrorReply = (error: unknown): RpcErrorReply | undefined => {
  if (!(error instanceof BaseError)) return undefined

  const rpcError = error.walk((cause) => cause instanceof RpcRequestError)
  if (!(rpcError instanceof RpcRequestError)) return undefined

  return { code: rpcError.code, message: rpcError.details }
}

const isMethodUnavailable = ({ code, message }: RpcErrorReply): boolean => {
  if (METHOD_UNAVAILABLE_CODES.includes(code)) return true

  const lowerCaseMessage = message.toLowerCase()
  return METHOD_UNAVAILABLE_MESSAGES.some((unavailable) => lowerCaseMessage.includes(unavailable))
}

/**
 * Checks that an MEV protection URL can be used on the network. It can't tell a private
 * service from a regular RPC, as both take transactions, so it only rules out the URLs that
 * would fail when sending.
 */
export async function checkMevProtectionRpc(
  client: MevProtectionClient,
  chainId: bigint
): Promise<MevProtectionRpcCheckResult> {
  let rpcChainId: bigint
  try {
    rpcChainId = hexToBigInt(await client.request({ method: 'eth_chainId' }))
  } catch {
    return 'unreachable'
  }

  if (rpcChainId !== chainId) return 'wrongNetwork'

  try {
    await client.request({ method: 'eth_sendRawTransaction', params: [UNSENDABLE_RAW_TXN] })
    // No RPC should take it, but if one does, it takes transactions
    return 'ready'
  } catch (error) {
    const reply = getRpcErrorReply(error)
    if (!reply) return 'unreachable'

    return isMethodUnavailable(reply) ? 'cannotSend' : 'ready'
  }
}
