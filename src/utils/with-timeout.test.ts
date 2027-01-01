import { DEFAULT_TIMEOUT_MESSAGE, withResponsiveTimeout, withTimeout } from './with-timeout'

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

/** Keeps the thread busy, as a large computation does, so no timer can fire meanwhile. */
const blockThread = (ms: number) => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    // busy
  }
}

describe('withResponsiveTimeout', () => {
  afterEach(() => jest.useRealTimers())

  it('resolves with what the task resolves with', async () => {
    await expect(withResponsiveTimeout(async () => 42, { timeoutMs: 5000 })).resolves.toBe(42)
  })

  it('rejects with what the task rejects with', async () => {
    const error = new Error('boom')
    await expect(
      withResponsiveTimeout(
        async () => {
          throw error
        },
        { timeoutMs: 5000 }
      )
    ).rejects.toBe(error)
  })

  it('times out a task that hangs while the thread is free', async () => {
    jest.useFakeTimers()
    const result = withResponsiveTimeout(() => new Promise(() => {}), { timeoutMs: 3000 })
    const assertion = expect(result).rejects.toThrow(DEFAULT_TIMEOUT_MESSAGE)

    await jest.advanceTimersByTimeAsync(2999)
    expect(jest.getTimerCount()).toBe(1)
    await jest.advanceTimersByTimeAsync(1)
    await assertion
    expect(jest.getTimerCount()).toBe(0)
  })

  it('uses the given message', async () => {
    jest.useFakeTimers()
    const result = withResponsiveTimeout(() => new Promise(() => {}), {
      timeoutMs: 1000,
      message: 'too slow'
    })
    const assertion = expect(result).rejects.toThrow('too slow')

    await jest.advanceTimersByTimeAsync(1000)
    await assertion
  })

  it('clears its timer once the task settles', async () => {
    jest.useFakeTimers()
    await withResponsiveTimeout(async () => 'done', { timeoutMs: 60_000 })

    expect(jest.getTimerCount()).toBe(0)
  })

  it('does not count the time the thread was busy, unlike withTimeout', async () => {
    const startTask = () => wait(2600)

    const responsive = withResponsiveTimeout(startTask, { timeoutMs: 2000 })
    const plain = withTimeout(startTask, { timeoutMs: 2000 })
    const plainOutcome = plain.then(
      () => 'resolved',
      () => 'timed out'
    )
    blockThread(2500)

    await expect(responsive).resolves.toBeUndefined()
    await expect(plainOutcome).resolves.toBe('timed out')
  })
})
