import type { Network, Storage } from '@kohaku-eth/plugins'
import type { EthereumProvider } from '@kohaku-eth/provider'

import { getPrivacyPoolsChainConfig } from '../../consts/privacyPools'

/**
 * Debug tracing of Privacy Pools work: how long each step takes and which one fails, to find what
 * to make faster on a platform. Off unless a platform installs a tracer with
 * `setPrivacyPoolsTracer`, in which case every helper here only runs the step.
 *
 * Details must hold public data only: contract names and addresses, block numbers, counts, sizes
 * and error messages. Never anything derived from a recovery phrase, nor which notes or deposits
 * are the user's.
 */

/** Public facts about a traced step, e.g. its block range or how many logs it read. */
export type PrivacyPoolsTraceDetails = { [key: string]: string | number | boolean | undefined }

/** Ends a step started with `PrivacyPoolsTracer.start`. Called once. */
export type PrivacyPoolsTraceEnd = (outcome?: {
  error?: unknown
  details?: PrivacyPoolsTraceDetails
}) => void

/** Receives the traced steps. Installed by a platform, see `setPrivacyPoolsTracer`. */
export type PrivacyPoolsTracer = {
  start: (name: string, details?: PrivacyPoolsTraceDetails) => PrivacyPoolsTraceEnd
  event: (name: string, details?: PrivacyPoolsTraceDetails) => void
}

/**
 * Where the tracer is kept: on the global object rather than in this module, so the patched
 * packages that report their own steps (the Privacy Pools SDK and the saga-sync client, see the
 * app's `patches/`) reach the same tracer without importing anything.
 */
export const PRIVACY_POOLS_TRACER_GLOBAL_KEY = '__ambirePrivacyPoolsTracer'

type TracerHolder = { [PRIVACY_POOLS_TRACER_GLOBAL_KEY]?: PrivacyPoolsTracer }

const getTracer = (): PrivacyPoolsTracer | undefined =>
  (globalThis as TracerHolder)[PRIVACY_POOLS_TRACER_GLOBAL_KEY]

/**
 * The installed tracer, if any, for a platform that runs the plugins elsewhere and reports their
 * steps into it.
 */
export const getPrivacyPoolsTracer = (): PrivacyPoolsTracer | null => getTracer() ?? null

/** Turns tracing on with `tracer`, or off with null. */
export const setPrivacyPoolsTracer = (tracer: PrivacyPoolsTracer | null) => {
  ;(globalThis as TracerHolder)[PRIVACY_POOLS_TRACER_GLOBAL_KEY] = tracer ?? undefined
}

/** Whether a tracer is installed, to skip work that only feeds the details. */
export const isPrivacyPoolsTracing = (): boolean => !!getTracer()

/**
 * Runs `run` as a traced step named `name`. `describe` adds details from its result, e.g. how
 * many logs it read. Rethrows what `run` throws, after reporting it.
 */
export const tracePrivacyPools = async <T>(
  name: string,
  run: () => Promise<T>,
  options: {
    details?: PrivacyPoolsTraceDetails
    describe?: (result: T) => PrivacyPoolsTraceDetails
  } = {}
): Promise<T> => {
  const tracer = getTracer()
  if (!tracer) return run()

  const end = tracer.start(name, options.details)
  try {
    const result = await run()
    end({ details: options.describe?.(result) })

    return result
  } catch (error: unknown) {
    end({ error })
    throw error
  }
}

/** `tracePrivacyPools` for a step that runs synchronously, e.g. parsing a large state. */
export const tracePrivacyPoolsSync = <T>(
  name: string,
  run: () => T,
  options: {
    details?: PrivacyPoolsTraceDetails
    describe?: (result: T) => PrivacyPoolsTraceDetails
  } = {}
): T => {
  const tracer = getTracer()
  if (!tracer) return run()

  const end = tracer.start(name, options.details)
  try {
    const result = run()
    end({ details: options.describe?.(result) })

    return result
  } catch (error: unknown) {
    end({ error })
    throw error
  }
}

/**
 * Starts a traced step that does not fit one function, e.g. one that catches its own errors.
 * The returned function ends it; a later call does nothing.
 */
export const startPrivacyPoolsTrace = (
  name: string,
  details?: PrivacyPoolsTraceDetails
): PrivacyPoolsTraceEnd => {
  const tracer = getTracer()
  if (!tracer) return () => {}

  const end = tracer.start(name, details)
  let isEnded = false

  return (outcome) => {
    if (isEnded) return
    isEnded = true
    end(outcome)
  }
}

/** Reports something that happened at one moment, e.g. a fallback taken. */
export const tracePrivacyPoolsEvent = (name: string, details?: PrivacyPoolsTraceDetails) => {
  getTracer()?.event(name, details)
}

/**
 * A readable name for an address the SDK reads, e.g. `pool:ETH` or `entrypoint`, so a trace
 * shows which pool a slow read was for. Falls back to the address, which is a public contract's.
 */
export const describePrivacyPoolsAddress = (chainId: bigint, address: unknown): string => {
  if (typeof address !== 'string') return String(address)

  const config = getPrivacyPoolsChainConfig(chainId)
  const lowerAddress = address.toLowerCase()
  if (!config) return lowerAddress
  if (config.entrypointAddress.toLowerCase() === lowerAddress) return 'entrypoint'

  const tokenAddress = config.pools[lowerAddress]
  if (!tokenAddress) return lowerAddress

  const asset = config.assets.find(
    ({ address: assetAddress }) => assetAddress.toLowerCase() === tokenAddress.toLowerCase()
  )

  return `pool:${asset?.symbol ?? tokenAddress}`
}

const toBlockDetail = (block: unknown): string | undefined =>
  block === undefined || block === null ? undefined : String(block)

/** What a provider call is about, from its arguments. Only public parts. */
const describeProviderCall = (
  chainId: bigint,
  method: string,
  args: unknown[]
): PrivacyPoolsTraceDetails => {
  const [firstArg] = args
  if (!firstArg || typeof firstArg !== 'object') return {}

  if (method === 'getLogs') {
    const filter = firstArg as { address?: unknown; fromBlock?: unknown; toBlock?: unknown }

    return {
      address: describePrivacyPoolsAddress(chainId, filter.address),
      from: toBlockDetail(filter.fromBlock),
      to: toBlockDetail(filter.toBlock)
    }
  }
  if (method === 'call') {
    const call = firstArg as { to?: unknown; input?: unknown }

    return {
      to: describePrivacyPoolsAddress(chainId, call.to),
      // The selector names the read, e.g. a pool's root
      selector: typeof call.input === 'string' ? call.input.slice(0, 10) : undefined
    }
  }
  if (method === 'request') return { rpcMethod: String((firstArg as { method?: unknown }).method) }

  return {}
}

const describeProviderResult = (result: unknown): PrivacyPoolsTraceDetails =>
  Array.isArray(result) ? { count: result.length } : {}

/**
 * Traces every call a plugin makes to the chain, as `rpc.<method>`. Returns the provider itself
 * when tracing is off, so nothing changes there.
 */
export const traceKohakuProvider = <P>(
  provider: EthereumProvider<P>,
  chainId: bigint
): EthereumProvider<P> => {
  if (!isPrivacyPoolsTracing()) return provider

  const traced: Record<string, unknown> = { ...provider }
  Object.entries(provider).forEach(([method, value]) => {
    if (typeof value !== 'function') return

    // A provider method, called with whatever the plugin passed
    const callMethod = value as (...methodArgs: unknown[]) => unknown
    traced[method] = (...args: unknown[]) =>
      tracePrivacyPools(`rpc.${method}`, async () => callMethod(...args), {
        details: describeProviderCall(chainId, method, args),
        describe: describeProviderResult
      })
  })

  // Every function key is wrapped with the same signature, so it is still the same provider
  return traced as unknown as EthereumProvider<P>
}

/** A request's URL without its query, which may carry what is asked for. */
const describeUrl = (input: unknown): string => {
  const rawUrl = input instanceof URL ? input.toString() : input
  if (typeof rawUrl !== 'string') return 'request'

  try {
    const url = new URL(rawUrl)

    return `${url.host}${url.pathname}`
  } catch {
    return 'unparsable url'
  }
}

/** Traces every HTTP request a plugin makes, e.g. to the ASP or a relayer, as `net.fetch`. */
export const traceKohakuNetwork = (network: Network): Network => {
  if (!isPrivacyPoolsTracing()) return network

  return {
    ...network,
    fetch: (input, init) =>
      tracePrivacyPools('net.fetch', () => network.fetch(input, init), {
        details: { url: describeUrl(input), method: init?.method ?? 'GET' },
        describe: (response) => ({ status: response.status })
      })
  }
}

/**
 * Traces the plugins' storage reads and writes, with the size of what is read or written, as the
 * chain's state is one large string.
 */
export const traceKohakuStorage = (storage: Storage): Storage => {
  if (!isPrivacyPoolsTracing()) return storage

  return {
    ...storage,
    get: (key) =>
      tracePrivacyPools('storage.get', async () => storage.get(key), {
        details: { key },
        describe: (value) => ({ chars: value?.length ?? 0 })
      }),
    set: (key, value) =>
      tracePrivacyPools('storage.set', async () => storage.set(key, value), {
        details: { key, chars: value.length }
      })
  }
}
