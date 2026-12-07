/**
 * HTTP statuses with which an RPC says it is briefly unavailable or is limiting the rate of
 * requests, so the same request can succeed when sent again. Other errors (e.g. 400, 404, 500)
 * come from the request itself and are passed on as they are.
 */
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504])

interface RpcRetryOptions {
  /** How many times a request is sent at most, the first time included */
  maxAttempts: number
  /** The wait before the first retry. Each next one waits twice as long */
  baseDelayMs: number
  /** The longest wait before a retry, also when the RPC asks for more with `Retry-After` */
  maxDelayMs: number
  /**
   * How long one attempt may wait for the RPC to answer. Well below the 25s Jest gives a test,
   * so a stalled RPC fails with an error that names it, instead of a test timeout
   */
  attemptTimeoutMs: number
  /**
   * How many attempts may run out of time before the request fails. Kept low, as each of them
   * takes `attemptTimeoutMs`
   */
  maxTimedOutAttempts: number
  /** Waits before a retry. Rejects when the signal of the request is aborted in the meantime */
  wait: (ms: number, signal?: AbortSignal | null) => Promise<void>
  /** Returns a number in [0, 1), used to spread the retries of parallel test workers */
  random: () => number
}

// Taken when this file loads, before a test can install fake timers, so that a retry waits
// for real time to pass even in tests that fake it. The response of the RPC comes in real
// time, so waiting in fake time would send the retry right away.
const realSetTimeout = setTimeout
const realClearTimeout = clearTimeout

/** Waits for the given time, or rejects with the reason of the signal once it is aborted. */
const waitInRealTime = (ms: number, signal?: AbortSignal | null): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }

    const onAbort = () => {
      realClearTimeout(timeoutId)
      reject(signal?.reason)
    }
    const timeoutId = realSetTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)

    signal?.addEventListener('abort', onAbort, { once: true })
  })

const DEFAULT_OPTIONS: RpcRetryOptions = {
  maxAttempts: 4,
  baseDelayMs: 250,
  maxDelayMs: 2000,
  attemptTimeoutMs: 10_000,
  maxTimedOutAttempts: 2,
  wait: waitInRealTime,
  random: Math.random
}

const getJsonRpcMethod = (value: unknown): string | null =>
  typeof value === 'object' &&
  value !== null &&
  'jsonrpc' in value &&
  'method' in value &&
  typeof value.method === 'string'
    ? value.method
    : null

/**
 * The methods of a JSON-RPC request or a batch of them, or `null` for any other body. Only a
 * string body counts, because a stream can not be sent a second time.
 */
const getJsonRpcMethods = (body: RequestInit['body']): string[] | null => {
  if (typeof body !== 'string') return null

  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }

  const messages = Array.isArray(parsed) ? parsed : [parsed]
  const methods = messages.map(getJsonRpcMethod)
  if (!methods.length || methods.some((method) => method === null)) return null

  return methods.filter((method): method is string => method !== null)
}

/** Whether the request body is a JSON-RPC request or a batch of them */
const isJsonRpcBody = (body: RequestInit['body']): body is string =>
  getJsonRpcMethods(body) !== null

/**
 * The wait before the given retry (1 for the first one): the `Retry-After` seconds the RPC
 * asked for, or an exponential backoff with jitter. Never longer than `maxDelayMs`.
 */
const getRetryDelayMs = (
  retry: number,
  retryAfterHeader: string | null,
  options: Pick<RpcRetryOptions, 'baseDelayMs' | 'maxDelayMs' | 'random'>
): number => {
  // An empty header would read as 0 seconds, so it counts as missing. A date is not supported
  // and falls back to the backoff
  const retryAfterSeconds = Number(retryAfterHeader?.trim() || NaN)
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
    return Math.min(retryAfterSeconds * 1000, options.maxDelayMs)
  }

  const backoff = options.baseDelayMs * 2 ** (retry - 1)
  // Between half and the whole backoff, so parallel workers that hit the limit together
  // do not all come back at the same moment
  const withJitter = backoff / 2 + (backoff / 2) * options.random()

  return Math.min(Math.round(withJitter), options.maxDelayMs)
}

/**
 * The failures of `fetch` that come from the connection (a dropped connection, a DNS hiccup).
 * The platform's `fetch` reports them as a `TypeError`, and `node-fetch` as a `FetchError` of
 * type `system`. An aborted request is not one of them: it was aborted on purpose, e.g. by the
 * timeout of the provider.
 *
 * Checked by name, not with `instanceof`: Jest runs each test file in its own context, while
 * the errors of the platform's `fetch` are made outside of it, so they are not an `instanceof`
 * the `TypeError` a test file sees.
 */
const isNetworkError = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null || !('name' in error)) return false
  if (error.name === 'TypeError') return true

  return error.name === 'FetchError' && 'type' in error && error.type === 'system'
}

/**
 * Whether the request sends a transaction (`eth_sendRawTransaction`, `eth_sendUserOperation`,
 * `eth_sendBundle`, etc.). Such a request is never sent again: the RPC may have taken it
 * before the answer was lost, and sending it again would fail with an error such as "already
 * known" that hides what happened.
 */
const sendsTransaction = (methods: string[]): boolean =>
  methods.some((method) => method.startsWith('eth_send'))

const getUrl = (input: Parameters<typeof fetch>[0]): string =>
  typeof input === 'string' ? input : 'url' in input ? input.url : input.href

/** The HTTP method of the request, in upper case. `GET` when none is set */
const getMethod = (input: Parameters<typeof fetch>[0], init?: RequestInit): string => {
  const method = init?.method ?? (typeof input === 'object' && 'method' in input && input.method)
  return (method || 'GET').toUpperCase()
}

/**
 * Frees the connection of an answer that is dropped. The body is a web stream for the
 * platform's `fetch` and a Node.js stream for `node-fetch`.
 */
const discardBody = async (response: Response, logPrefix: string) => {
  const body: unknown = response.body
  try {
    if (typeof body !== 'object' || body === null) return
    if ('cancel' in body && typeof body.cancel === 'function') await body.cancel()
    else if ('resume' in body && typeof body.resume === 'function') body.resume()
  } catch (error) {
    console.warn(`${logPrefix} could not discard the response body`, error)
  }
}

/**
 * Gives one attempt `timeoutMs` of real time. The returned signal aborts when the time runs
 * out or when the caller aborts the request. `clear` must be called once the attempt ends.
 */
const startAttemptTimer = (
  callerSignal: AbortSignal | null | undefined,
  timeoutMs: number,
  timeoutError: Error
) => {
  const controller = new AbortController()
  const timeoutId = realSetTimeout(() => controller.abort(timeoutError), timeoutMs)

  return {
    signal: callerSignal ? AbortSignal.any([callerSignal, controller.signal]) : controller.signal,
    /** Whether the attempt ran out of time, and not that the caller aborted it */
    hasTimedOut: () => controller.signal.aborted && !callerSignal?.aborted,
    clear: () => realClearTimeout(timeoutId)
  }
}

/**
 * Wraps a fetch so that a request is sent again when the server answers that it is rate
 * limited or briefly unavailable, when the connection drops, or when the server does not
 * answer within `attemptTimeoutMs`. `describeRequest` picks the requests that may be sent
 * again and names them in the messages: it returns `null` for any other request, which is
 * passed on untouched. When all attempts fail, the last answer or error is passed on, so a
 * test still fails with the real cause.
 */
const createRetryingFetch = (
  kind: string,
  baseFetch: typeof fetch,
  describeRequest: (input: Parameters<typeof fetch>[0], init?: RequestInit) => string | null,
  overrides: Partial<RpcRetryOptions>
): typeof fetch => {
  const options = { ...DEFAULT_OPTIONS, ...overrides }
  const logPrefix = `[test ${kind} retry]`

  return async (input, init) => {
    const description = describeRequest(input, init)
    if (description === null) return baseFetch(input, init)

    let timedOutAttempts = 0

    for (let attempt = 1; ; attempt++) {
      const isLastAttempt = attempt >= options.maxAttempts
      let retryAfterHeader: string | null = null
      const timeoutError = new Error(
        `[test ${kind}] ${getUrl(input)} did not answer ${description} within ${
          options.attemptTimeoutMs / 1000
        }s (attempt ${attempt}/${options.maxAttempts})`
      )
      const timer = startAttemptTimer(init?.signal, options.attemptTimeoutMs, timeoutError)

      try {
        const response = await baseFetch(input, { ...init, signal: timer.signal })
        if (isLastAttempt || !RETRYABLE_STATUSES.has(response.status)) return response

        retryAfterHeader = response.headers.get('retry-after')
        console.warn(
          `${logPrefix} ${getUrl(input)} answered ${response.status}, attempt ${attempt}/${options.maxAttempts}`
        )
        await discardBody(response, logPrefix)
      } catch (error) {
        const hasTimedOut = timer.hasTimedOut()
        if (hasTimedOut) timedOutAttempts++

        const canRetry = hasTimedOut
          ? timedOutAttempts < options.maxTimedOutAttempts
          : isNetworkError(error)
        // The platform's fetch rejects with the timeout error itself, while `node-fetch`
        // rejects with an AbortError of its own, which would hide that the time ran out
        if (isLastAttempt || !canRetry) throw hasTimedOut ? timeoutError : error

        console.warn(
          `${logPrefix} ${getUrl(input)} failed, attempt ${attempt}/${options.maxAttempts}`,
          error
        )
      } finally {
        timer.clear()
      }

      await options.wait(getRetryDelayMs(attempt, retryAfterHeader, options), init?.signal)
    }
  }
}

/**
 * Wraps a fetch so that a JSON-RPC request is sent again when the RPC answers that it is
 * rate limited or briefly unavailable, when the connection drops, or when the RPC does not
 * answer within `attemptTimeoutMs`. Tests talk to live RPCs, and without this a single such
 * hiccup fails a test that has nothing to do with it.
 *
 * For tests only: the wallet itself does not retry these requests. Requests that are not
 * JSON-RPC or that send a transaction, and any other error, are passed on untouched. When all
 * attempts fail, the last answer or error is passed on, so a test still fails with the real
 * cause.
 */
const createFetchWithRpcRetry = (
  baseFetch: typeof fetch,
  overrides: Partial<RpcRetryOptions> = {}
): typeof fetch =>
  createRetryingFetch(
    'RPC',
    baseFetch,
    (_input, init) => {
      const methods = getJsonRpcMethods(init?.body)
      return methods && !sendsTransaction(methods) ? methods.join(', ') : null
    },
    overrides
  )

/**
 * Wraps a fetch so that a GET request is sent again on the same hiccups as
 * `createFetchWithRpcRetry`. Meant for the services tests reach through `node-fetch` (the
 * relayer, velcro and cena), whose GET requests only read data. Any other method is passed on
 * untouched, as sending it twice could change data twice.
 *
 * For tests only: the wallet itself does not retry these requests.
 */
const createFetchWithGetRetry = (
  baseFetch: typeof fetch,
  overrides: Partial<RpcRetryOptions> = {}
): typeof fetch =>
  createRetryingFetch(
    'GET',
    baseFetch,
    (input, init) => (getMethod(input, init) === 'GET' ? 'GET' : null),
    overrides
  )

export {
  createFetchWithGetRetry,
  createFetchWithRpcRetry,
  getRetryDelayMs,
  isJsonRpcBody,
  RETRYABLE_STATUSES
}
export type { RpcRetryOptions }
