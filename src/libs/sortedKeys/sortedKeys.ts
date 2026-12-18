/**
 * Lookup in a list of fixed-width byte keys (e.g. 6-byte domain hashes or 20-byte addresses) kept in
 * one `Uint8Array`, sorted byte by byte and free of duplicates. Membership is a binary search, and
 * the list costs no more memory than its bytes: a few hundred thousand keys are a few MB, where the
 * same number of strings costs tens of MB (see `libs/sortedList` for the string version).
 */

/**
 * Compares the key at `index` with `key`, byte by byte. Negative when the key at `index` sorts
 * first, zero when they are equal.
 */
const compareKeyAt = (keys: Uint8Array, width: number, index: number, key: Uint8Array): number => {
  const offset = index * width
  for (let i = 0; i < width; i++) {
    const difference = keys[offset + i]! - key[i]!
    if (difference) return difference
  }

  return 0
}

/** The number of keys of `width` bytes in `keys`. */
const getKeyCount = (keys: Uint8Array, width: number): number => keys.length / width

/** Index of the first key that is not smaller than `key`. */
const lowerBoundKey = (keys: Uint8Array, width: number, key: Uint8Array): number => {
  let low = 0
  let high = getKeyCount(keys, width)

  while (low < high) {
    const middle = (low + high) >>> 1
    if (compareKeyAt(keys, width, middle, key) < 0) low = middle + 1
    else high = middle
  }

  return low
}

/** Whether `keys` holds `key`. `keys` must be sorted and free of duplicates. */
export const includesKey = (keys: Uint8Array, width: number, key: Uint8Array): boolean => {
  if (key.length !== width) return false

  const index = lowerBoundKey(keys, width, key)

  return index < getKeyCount(keys, width) && compareKeyAt(keys, width, index, key) === 0
}
