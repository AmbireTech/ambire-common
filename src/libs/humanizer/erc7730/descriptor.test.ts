import { describe, expect, jest, test } from '@jest/globals'

import { combineDescriptors, getIncludedPaths } from './descriptor'

type Graph = Record<string, string[]>

const pathsOf = (graph: Graph, root: string) =>
  getIncludedPaths(root, (path) => (path in graph ? { includes: graph[path] } : null))

describe('getIncludedPaths', () => {
  test('lists a descriptor with no includes alone', () => {
    expect(pathsOf({ a: [] }, 'a')).toEqual(['a'])
  })

  test('lists each include before what includes it, in the order they are listed', () => {
    expect(pathsOf({ a: ['b', 'd'], b: ['c'], c: [], d: [] }, 'a')).toEqual(['c', 'b', 'd', 'a'])
  })

  test('lists a shared include once, before everything that includes it', () => {
    expect(pathsOf({ a: ['b', 'c'], b: ['d'], c: ['d'], d: [] }, 'a')).toEqual(['d', 'b', 'c', 'a'])
  })

  test('lists a repeated include once, at its first place', () => {
    expect(pathsOf({ a: ['b', 'c', 'b'], b: [], c: [] }, 'a')).toEqual(['b', 'c', 'a'])
  })

  test('ends when includes loop, listing each once', () => {
    expect(pathsOf({ a: ['b'], b: ['c', 'b'], c: ['a'] }, 'a')).toEqual(['c', 'b', 'a'])
  })

  test('is null when any of them cannot be read, after reading the others', () => {
    const read = jest.fn((path: string) =>
      path.startsWith('missing') ? null : { includes: ['missing-1', 'b', 'missing-2'].slice() }
    )

    expect(getIncludedPaths('a', read)).toBeNull()
    expect(read.mock.calls.map(([path]) => path)).toEqual(['a', 'missing-1', 'b', 'missing-2'])
  })

  test('reads each descriptor once, however many paths lead to it', () => {
    const graph: Graph = { 'level-40': [] }
    for (let level = 0; level < 40; level += 1) {
      graph[`level-${level}`] = [`level-${level + 1}`, `level-${level + 1}`]
    }
    const read = jest.fn((path: string) => ({ includes: graph[path] }))

    expect(getIncludedPaths('level-0', read)).toHaveLength(41)
    expect(read).toHaveBeenCalledTimes(41)
  })
})

describe('combineDescriptors', () => {
  test('merges objects key by key, and replaces lists and values', () => {
    const base = {
      metadata: { owner: 'Base', constants: { token: '0x0', ticker: 'BASE' } },
      display: { formats: { 'test()': { intent: 'Base', fields: [{ path: 'a' }] } } }
    }
    const override = {
      metadata: { constants: { token: '0x1' } },
      display: { formats: { 'test()': { fields: [{ path: 'b' }] } } }
    }

    expect(combineDescriptors([base, override])).toEqual({
      metadata: { owner: 'Base', constants: { token: '0x1', ticker: 'BASE' } },
      display: { formats: { 'test()': { intent: 'Base', fields: [{ path: 'b' }] } } }
    })
  })

  test('changes none of the descriptors it combines', () => {
    const base = { metadata: { constants: { token: '0x0' } } }
    const override = { metadata: { constants: { token: '0x1' } } }

    combineDescriptors([base, override])

    expect(base).toEqual({ metadata: { constants: { token: '0x0' } } })
    expect(override).toEqual({ metadata: { constants: { token: '0x1' } } })
  })
})
