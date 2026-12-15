import { HumanizerStructuredVisualization, HumanizerVisualization, IrCall } from './interfaces'

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype

/**
 * Removes the random `id`s and the `path` of every visualization and row (also nested ones), and
 * the keys that are `undefined`. `path` is an internal identity for matching against
 * `excludedFieldPaths`, not part of a fixture's expected content - most test fixtures don't set it,
 * so it's stripped the same way `id` is, rather than requiring every hand-built row everywhere to
 * specify a real path. Asymmetric matchers (e.g. `expect.objectContaining`) are kept as they are.
 */
export const stripVisualizationIds = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map(stripVisualizationIds) as T
  if (!isPlainObject(value)) return value

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, entry]) => key !== 'id' && key !== 'path' && entry !== undefined)
      .map(([key, entry]) => [key, stripVisualizationIds(entry)])
  ) as T
}

/** Compares the parts the humanizer modules produced for each call, which have no rows. */
export const compareHumanizerVisualizations = (
  calls: IrCall[],
  expectedVisualizations: HumanizerVisualization[][]
) => {
  expect(calls.length).toBe(expectedVisualizations.length)
  calls.forEach((call, i) => {
    expect(call.fullVisualization?.fields || []).toEqual([])
    expect(stripVisualizationIds(call.fullVisualization?.intent || [])).toEqual(
      stripVisualizationIds(expectedVisualizations[i])
    )
  })
}

type PartsOrVisualization = HumanizerVisualization[] | HumanizerStructuredVisualization | undefined

/** The parts of a visualization with no rows (e.g. a message humanized by a module). */
const getParts = (visualization: PartsOrVisualization): HumanizerVisualization[] => {
  if (!visualization) return []
  if (Array.isArray(visualization)) return visualization

  expect(visualization.fields).toEqual([])
  return visualization.intent
}

/** Compares the parts of two visualizations that have no rows. */
export const compareVisualizations = (
  visualizations: PartsOrVisualization,
  expectedVisualizations: PartsOrVisualization
) => {
  const parts = getParts(visualizations)
  const expectedParts = getParts(expectedVisualizations)

  expect(parts.length).toBe(expectedParts.length)
  expect(stripVisualizationIds(parts)).toMatchObject(stripVisualizationIds(expectedParts))
}

export const compareStructuredVisualization = (
  visualization: HumanizerStructuredVisualization | undefined,
  expectedVisualization: HumanizerStructuredVisualization
) => {
  expect(stripVisualizationIds(visualization)).toMatchObject(
    stripVisualizationIds(expectedVisualization)
  )
}

/** Compares the visualization of each call, rows included. */
export const compareStructuredVisualizations = (
  calls: IrCall[],
  expectedVisualizations: HumanizerStructuredVisualization[]
) => {
  expect(calls.length).toBe(expectedVisualizations.length)
  calls.forEach((call, i) => {
    compareStructuredVisualization(call.fullVisualization, expectedVisualizations[i]!)
  })
}
