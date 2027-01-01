import { describe, expect, test } from '@jest/globals'

import { includesKey } from './sortedKeys'

const WIDTH = 3

const key = (...bytes: number[]) => Uint8Array.from(bytes)

describe('sortedKeys', () => {
  // Sorted byte by byte, free of duplicates
  const keys = Uint8Array.from([0, 0, 1, 5, 0, 0, 9, 9, 9])

  test('includesKey finds every key and misses absent keys, keys of another width and an empty list', () => {
    ;[key(0, 0, 1), key(5, 0, 0), key(9, 9, 9)].forEach((value) =>
      expect(includesKey(keys, WIDTH, value)).toBe(true)
    )
    ;[
      key(0, 0, 0),
      key(0, 0, 2),
      key(5, 0, 1),
      key(255, 255, 255),
      key(0, 0),
      key(0, 0, 1, 0)
    ].forEach((value) => expect(includesKey(keys, WIDTH, value)).toBe(false))
    expect(includesKey(new Uint8Array(0), WIDTH, key(0, 0, 1))).toBe(false)
  })

  test('includesKey agrees with a Set for every key of a small space', () => {
    const present = [key(0, 1, 0), key(0, 1, 1), key(1, 0, 0), key(1, 1, 1), key(2, 2, 2)]
    const sorted = Uint8Array.from(present.flatMap((value) => [...value]))
    const model = new Set(present.map((value) => value.join(',')))

    for (let a = 0; a < 3; a++)
      for (let b = 0; b < 3; b++)
        for (let c = 0; c < 3; c++)
          expect(includesKey(sorted, WIDTH, key(a, b, c))).toBe(model.has(`${a},${b},${c}`))
  })
})
