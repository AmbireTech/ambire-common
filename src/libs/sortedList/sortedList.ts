/**
 * Helpers for large string lists kept sorted (default JS string order, i.e. UTF-16 code units) and
 * free of duplicates. Used only by the `sortPhishingLists` storage migration, for the phishing list
 * stored by older versions.
 */

/** Whether the list is strictly ascending, i.e. sorted and free of duplicates. */
export const isSortedUnique = (list: readonly string[]): boolean => {
  for (let i = 1; i < list.length; i++) {
    if (!(list[i - 1]! < list[i]!)) return false
  }

  return true
}

/** A sorted copy of `values` without duplicates. */
export const toSortedUnique = (values: readonly string[]): string[] => {
  const sorted = [...values].sort()

  return sorted.filter((value, index) => index === 0 || value !== sorted[index - 1])
}
