import { describe, expect, test } from '@jest/globals'

import { isSortedUnique, toSortedUnique } from './sortedList'

describe('sortedList', () => {
  describe('toSortedUnique', () => {
    test('sorts and drops duplicates without touching the input', () => {
      const input = ['b.com', 'a.com', 'b.com', 'c.com', 'a.com']
      expect(toSortedUnique(input)).toEqual(['a.com', 'b.com', 'c.com'])
      expect(input).toEqual(['b.com', 'a.com', 'b.com', 'c.com', 'a.com'])
    })
    test('handles an empty list', () => {
      expect(toSortedUnique([])).toEqual([])
    })
  })

  describe('isSortedUnique', () => {
    test('accepts empty, single and strictly ascending lists', () => {
      expect(isSortedUnique([])).toBe(true)
      expect(isSortedUnique(['a'])).toBe(true)
      expect(isSortedUnique(['a', 'b', 'c'])).toBe(true)
    })
    test('rejects unsorted lists and duplicates', () => {
      expect(isSortedUnique(['b', 'a'])).toBe(false)
      expect(isSortedUnique(['a', 'a'])).toBe(false)
    })
  })
})
