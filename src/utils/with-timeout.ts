export const DEFAULT_TIMEOUT_MESSAGE = 'timed out, race timer resolved first'
export const DEFAULT_TIMEOUT_MS = 5000

/**
 * Run an async task with a soft timeout using Promise.race. Notes:
 * - By default, this utility does not cancel the underlying task. If the timeout wins the race,
 *   the returned promise rejects, but the task may continue running in the background.
 * - To also signal cancellation to the underlying operation, pass `{ useAbort: true }`.
 *   In that case, a new `AbortController` is created, its `signal` is provided to the task,
 *   and on timeout the controller is aborted.
 * - Callers may ignore the signal if they don't support cancellation; behavior falls back to soft timeout.
 */
export async function withTimeout<T>(
  task: (args?: { signal?: AbortSignal | null }) => Promise<T>,
  options?: { timeoutMs?: number; message?: string; useAbort?: boolean }
): Promise<T> {
  const {
    timeoutMs = DEFAULT_TIMEOUT_MS,
    message = DEFAULT_TIMEOUT_MESSAGE,
    useAbort = false
  } = options || {}

  let timer: ReturnType<typeof setTimeout> | undefined
  const controller = useAbort ? new AbortController() : null

  try {
    return await Promise.race<T>([
      task({ signal: controller?.signal ?? null }),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          if (controller) controller.abort()
          reject(new Error(message))
        }, timeoutMs)
      })
    ])
  } catch (err: unknown) {
    const error = err as Error & { name?: string }
    if (error && error.name === 'AbortError') throw new Error(message)
    throw err as Error
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** How often `withResponsiveTimeout` counts the time that passed. */
const RESPONSIVE_TIMEOUT_TICK_MS = 1000

/**
 * Like `withTimeout`, but counts only the time the event loop was free: a timer that fires late,
 * because the thread was busy, adds no more than one tick. For a task whose own work blocks the
 * thread, as reading a large history does on a slow phone, so the timeout still catches a request
 * that hangs but never fires because the task was busy computing. On a free thread it times out
 * like `withTimeout`, give or take a tick. Does not cancel the task.
 */
export async function withResponsiveTimeout<T>(
  task: () => Promise<T>,
  options: { timeoutMs: number; message?: string }
): Promise<T> {
  const { timeoutMs, message = DEFAULT_TIMEOUT_MESSAGE } = options
  let timer: ReturnType<typeof setTimeout> | undefined
  let countedMs = 0

  try {
    return await Promise.race<T>([
      task(),
      new Promise<T>((_, reject) => {
        const tick = () => {
          countedMs += RESPONSIVE_TIMEOUT_TICK_MS
          if (countedMs >= timeoutMs) {
            reject(new Error(message))
            return
          }
          timer = setTimeout(tick, RESPONSIVE_TIMEOUT_TICK_MS)
        }
        timer = setTimeout(tick, RESPONSIVE_TIMEOUT_TICK_MS)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
