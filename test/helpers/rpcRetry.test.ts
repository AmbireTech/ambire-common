import { describe, expect, it, jest } from '@jest/globals'
import { runInNewContext } from 'vm'

import { createFetchWithRpcRetry, getRetryDelayMs, isJsonRpcBody } from './rpcRetry'

import type { RpcRetryOptions } from './rpcRetry'

const RPC_URL = 'https://rpc.example.com/ethereum'
const RPC_BODY = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] })
const BATCH_BODY = JSON.stringify([
  { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] },
  { jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] }
])
const OK_BODY = JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x1' })

const respond = (status: number, headers: Record<string, string> = {}) =>
  new Response(status === 200 ? OK_BODY : '{"error":"x"}', { status, headers })

/** An answer of `sequenceFetch` that never comes, until the request is aborted */
const HANG = 'hang'

/** A fetch that answers with the given responses or errors, one per call, in order */
const sequenceFetch = (...answers: unknown[]) => {
  const answersLeft = [...answers]
  return jest.fn<typeof fetch>(async (_input, init) => {
    const answer = answersLeft.shift()
    if (!answer) throw new Error('No more answers')
    if (answer === HANG) {
      // Like fetch, rejects with the reason of the signal once the request is aborted
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
      })
    }
    // Checked this way because an error from another context, like a DOMException, is not an
    // `instanceof Error` in the test sandbox
    if (!(answer instanceof Response)) throw answer
    return answer
  })
}

const makeFetch = (
  baseFetch: ReturnType<typeof sequenceFetch>,
  overrides: Partial<RpcRetryOptions> = {}
) => {
  const wait = jest.fn<RpcRetryOptions['wait']>(async () => {})
  const fetchWithRetry = createFetchWithRpcRetry(baseFetch, {
    wait,
    random: () => 0.5,
    ...overrides
  })
  return { fetchWithRetry, wait }
}

const post = (body: string = RPC_BODY, signal?: AbortSignal): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body,
  signal
})

describe('createFetchWithRpcRetry', () => {
  it.each([429, 502, 503, 504])(
    'sends a JSON-RPC request answered with %i again and returns the later answer',
    async (status) => {
      const baseFetch = sequenceFetch(respond(status), respond(200))
      const { fetchWithRetry, wait } = makeFetch(baseFetch)
      const init = post()

      const response = await fetchWithRetry(RPC_URL, init)

      expect(response.status).toBe(200)
      expect(await response.text()).toBe(OK_BODY)
      expect(baseFetch).toHaveBeenCalledTimes(2)
      // The very same request is sent again. The signal is a new one for each attempt, which
      // also aborts with the signal of the caller (checked in its own test)
      const [url, sentInit] = baseFetch.mock.calls[1]!
      expect(url).toBe(RPC_URL)
      expect(sentInit).toEqual({ ...init, signal: expect.any(AbortSignal) })
      expect(wait).toHaveBeenCalledTimes(1)
    }
  )

  it('retries a batch of JSON-RPC requests', async () => {
    const baseFetch = sequenceFetch(respond(429), respond(200))
    const { fetchWithRetry } = makeFetch(baseFetch)

    expect((await fetchWithRetry(RPC_URL, post(BATCH_BODY))).status).toBe(200)
    expect(baseFetch).toHaveBeenCalledTimes(2)
  })

  it('retries when the connection fails', async () => {
    const baseFetch = sequenceFetch(new TypeError('fetch failed'), respond(200))
    const { fetchWithRetry } = makeFetch(baseFetch)

    expect((await fetchWithRetry(RPC_URL, post())).status).toBe(200)
    expect(baseFetch).toHaveBeenCalledTimes(2)
  })

  it('retries a connection error made outside the context of the test file, as fetch makes it', async () => {
    // The fetch of the platform makes its errors outside the context Jest runs a test file in,
    // so they are not an `instanceof` the TypeError of the test file
    const outsideError: unknown = runInNewContext('new TypeError("fetch failed")')
    expect(outsideError instanceof TypeError).toBe(false)
    const baseFetch = sequenceFetch(outsideError, respond(200))
    const { fetchWithRetry } = makeFetch(baseFetch)

    expect((await fetchWithRetry(RPC_URL, post())).status).toBe(200)
    expect(baseFetch).toHaveBeenCalledTimes(2)
  })

  it.each([
    'eth_sendRawTransaction',
    'eth_sendUserOperation',
    'eth_sendBundle',
    'eth_sendPrivateTransaction'
  ])('never sends a %s request again, as the RPC may have taken it already', async (method) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] })
    const baseFetch = sequenceFetch(respond(502), respond(200))
    const { fetchWithRetry } = makeFetch(baseFetch)

    expect((await fetchWithRetry(RPC_URL, post(body))).status).toBe(502)
    expect(baseFetch).toHaveBeenCalledTimes(1)
  })

  it('never sends a batch again when one of its requests sends a transaction', async () => {
    const body = JSON.stringify([
      JSON.parse(RPC_BODY),
      { jsonrpc: '2.0', id: 2, method: 'eth_sendRawTransaction', params: ['0x00'] }
    ])
    const baseFetch = sequenceFetch(new TypeError('fetch failed'), respond(200))
    const { fetchWithRetry } = makeFetch(baseFetch)

    await expect(fetchWithRetry(RPC_URL, post(body))).rejects.toThrow('fetch failed')
    expect(baseFetch).toHaveBeenCalledTimes(1)
  })

  it('passes on the last answer once all attempts are used, so the test fails with the real cause', async () => {
    const baseFetch = sequenceFetch(respond(429), respond(429), respond(503), respond(429))
    const { fetchWithRetry, wait } = makeFetch(baseFetch)

    const response = await fetchWithRetry(RPC_URL, post())

    expect(response.status).toBe(429)
    expect(baseFetch).toHaveBeenCalledTimes(4)
    expect(wait).toHaveBeenCalledTimes(3)
  })

  it('throws the last connection error once all attempts are used', async () => {
    const lastError = new TypeError('fetch failed: last')
    const baseFetch = sequenceFetch(
      new TypeError('fetch failed'),
      new TypeError('fetch failed'),
      new TypeError('fetch failed'),
      lastError
    )
    const { fetchWithRetry } = makeFetch(baseFetch)

    await expect(fetchWithRetry(RPC_URL, post())).rejects.toBe(lastError)
    expect(baseFetch).toHaveBeenCalledTimes(4)
  })

  it.each([200, 400, 401, 404, 500])('does not retry an answer with status %i', async (status) => {
    const baseFetch = sequenceFetch(respond(status), respond(200))
    const { fetchWithRetry, wait } = makeFetch(baseFetch)

    expect((await fetchWithRetry(RPC_URL, post())).status).toBe(status)
    expect(baseFetch).toHaveBeenCalledTimes(1)
    expect(wait).not.toHaveBeenCalled()
  })

  it('does not retry an aborted request', async () => {
    const abortError = new DOMException('This operation was aborted', 'AbortError')
    const baseFetch = sequenceFetch(abortError, respond(200))
    const { fetchWithRetry } = makeFetch(baseFetch)

    await expect(fetchWithRetry(RPC_URL, post())).rejects.toBe(abortError)
    expect(baseFetch).toHaveBeenCalledTimes(1)
  })

  it('does not retry an error that does not come from the connection', async () => {
    const error = new Error('something else')
    const baseFetch = sequenceFetch(error, respond(200))
    const { fetchWithRetry } = makeFetch(baseFetch)

    await expect(fetchWithRetry(RPC_URL, post())).rejects.toBe(error)
    expect(baseFetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['without a body', undefined],
    ['with a body that is not JSON-RPC', post(JSON.stringify({ method: 'eth_call' }))],
    ['with a JSON body for another service', post(JSON.stringify({ email: 'a@example.com' }))],
    ['with a body that is not JSON', post('not json')],
    ['with an empty batch', post('[]')],
    ['with a batch that is only partly JSON-RPC', post(JSON.stringify([JSON.parse(RPC_BODY), {}]))]
  ])('does not retry a request %s', async (_, init) => {
    const baseFetch = sequenceFetch(respond(429), respond(200))
    const { fetchWithRetry } = makeFetch(baseFetch)

    expect((await fetchWithRetry(RPC_URL, init)).status).toBe(429)
    expect(baseFetch).toHaveBeenCalledTimes(1)
  })

  it('stops waiting to retry once the request is aborted', async () => {
    const controller = new AbortController()
    const baseFetch = sequenceFetch(respond(429), respond(200))
    // The real wait, so the abort can cut it short
    const fetchWithRetry = createFetchWithRpcRetry(baseFetch, {
      baseDelayMs: 60_000,
      maxDelayMs: 60_000
    })

    const promise = fetchWithRetry(RPC_URL, post(RPC_BODY, controller.signal))
    // Let the first answer come in and the wait start
    await new Promise((resolve) => {
      setImmediate(resolve)
    })
    controller.abort()

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(baseFetch).toHaveBeenCalledTimes(1)
  })

  it('waits in real time even when a test fakes the timers', async () => {
    jest.useFakeTimers()
    try {
      const baseFetch = sequenceFetch(respond(429), respond(200))
      const fetchWithRetry = createFetchWithRpcRetry(baseFetch, {
        baseDelayMs: 10,
        maxDelayMs: 10
      })

      // Resolves without advancing the fake clock
      expect((await fetchWithRetry(RPC_URL, post())).status).toBe(200)
      expect(baseFetch).toHaveBeenCalledTimes(2)
    } finally {
      jest.useRealTimers()
    }
  })

  it('sends a request again when an attempt runs out of time', async () => {
    const baseFetch = sequenceFetch(HANG, respond(200))
    const { fetchWithRetry } = makeFetch(baseFetch, { attemptTimeoutMs: 20 })

    expect((await fetchWithRetry(RPC_URL, post())).status).toBe(200)
    expect(baseFetch).toHaveBeenCalledTimes(2)
  })

  it('fails with an error naming the RPC and the method once too many attempts run out of time', async () => {
    const baseFetch = sequenceFetch(HANG, HANG, respond(200))
    const { fetchWithRetry } = makeFetch(baseFetch, { attemptTimeoutMs: 20 })

    await expect(fetchWithRetry(RPC_URL, post(BATCH_BODY))).rejects.toThrow(
      `[test RPC] ${RPC_URL} did not answer eth_chainId, eth_blockNumber within 0.02s (attempt 2/4)`
    )
    // Two attempts ran out of time, so the third one is never sent
    expect(baseFetch).toHaveBeenCalledTimes(2)
  })

  it('passes on an abort of the caller during a request, without retrying', async () => {
    const controller = new AbortController()
    const baseFetch = sequenceFetch(HANG, respond(200))
    const { fetchWithRetry } = makeFetch(baseFetch, { attemptTimeoutMs: 60_000 })

    const promise = fetchWithRetry(RPC_URL, post(RPC_BODY, controller.signal))
    controller.abort(new Error('aborted by the caller'))

    await expect(promise).rejects.toThrow('aborted by the caller')
    expect(baseFetch).toHaveBeenCalledTimes(1)
  })

  it('gives an attempt real time even when a test fakes the timers', async () => {
    jest.useFakeTimers()
    try {
      let answer: (response: Response) => void = () => {}
      const baseFetch = jest.fn<typeof fetch>(
        () =>
          new Promise((resolve) => {
            answer = resolve
          })
      )
      const fetchWithRetry = createFetchWithRpcRetry(baseFetch, { attemptTimeoutMs: 1000 })

      const promise = fetchWithRetry(RPC_URL, post())
      // Far past the time limit in fake time, while the RPC is still answering in real time
      await jest.advanceTimersByTimeAsync(60_000)
      answer(respond(200))

      expect((await promise).status).toBe(200)
      expect(baseFetch).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })

  it('waits as long as the RPC asks with Retry-After', async () => {
    const baseFetch = sequenceFetch(respond(429, { 'retry-after': '1' }), respond(200))
    const { fetchWithRetry, wait } = makeFetch(baseFetch)

    await fetchWithRetry(RPC_URL, post())

    expect(wait).toHaveBeenCalledWith(1000, undefined)
  })
})

describe('getRetryDelayMs', () => {
  const options = { baseDelayMs: 250, maxDelayMs: 2000 }

  it('doubles the wait for each next retry, with jitter between half and the whole of it', () => {
    expect(getRetryDelayMs(1, null, { ...options, random: () => 0 })).toBe(125)
    expect(getRetryDelayMs(1, null, { ...options, random: () => 0.999999 })).toBe(250)
    expect(getRetryDelayMs(2, null, { ...options, random: () => 0 })).toBe(250)
    expect(getRetryDelayMs(3, null, { ...options, random: () => 0 })).toBe(500)
  })

  it('never waits longer than maxDelayMs', () => {
    expect(getRetryDelayMs(10, null, { ...options, random: () => 0.999999 })).toBe(2000)
    expect(getRetryDelayMs(1, '3600', { ...options, random: () => 0 })).toBe(2000)
  })

  it('uses Retry-After seconds, and falls back to the backoff for a value it can not read', () => {
    const random = () => 0
    expect(getRetryDelayMs(1, '0', { ...options, random })).toBe(0)
    expect(getRetryDelayMs(1, ' 1 ', { ...options, random })).toBe(1000)
    expect(getRetryDelayMs(1, '', { ...options, random })).toBe(125)
    expect(getRetryDelayMs(1, '-1', { ...options, random })).toBe(125)
    expect(getRetryDelayMs(1, 'Wed, 21 Oct 2015 07:28:00 GMT', { ...options, random })).toBe(125)
  })
})

describe('isJsonRpcBody', () => {
  it('accepts a JSON-RPC request and a batch of them', () => {
    expect(isJsonRpcBody(RPC_BODY)).toBe(true)
    expect(isJsonRpcBody(BATCH_BODY)).toBe(true)
  })

  it('rejects anything else, including bodies that can not be sent twice', () => {
    expect(isJsonRpcBody(undefined)).toBe(false)
    expect(isJsonRpcBody(null)).toBe(false)
    expect(isJsonRpcBody('null')).toBe(false)
    expect(isJsonRpcBody('"text"')).toBe(false)
    expect(isJsonRpcBody('{"jsonrpc":"2.0"}')).toBe(false)
    expect(isJsonRpcBody(new Blob([RPC_BODY]))).toBe(false)
    expect(isJsonRpcBody(new ReadableStream())).toBe(false)
  })
})
