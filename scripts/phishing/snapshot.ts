import { toSortedUnique } from '../../src/libs/sortedList/sortedList'

// The checks and the file format of the phishing list snapshot that ships with the wallet (see
// `scripts/updatePhishingSnapshot.ts`). An update that passes is not reviewed, so each check fails
// the update on a list that is not in the shape the wallet expects, instead of shipping it.

/** The phishing list of the relayer, and the snapshot of it the wallet ships with */
export type PhishingSnapshot = { version: number; addresses: string[]; domains: string[] }

/**
 * The share of the domains or of the addresses that can disappear in one update. More likely means
 * that the relayer sent a partial list, and saving it would stop warning about those scams
 */
export const MAX_SHRINK_SHARE = 0.05

/** How many invalid entries an error lists, so that it stays readable */
const MAX_LISTED_PROBLEMS = 5

const HEX_CHARACTERS = '0123456789abcdefABCDEF'

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

/**
 * The version and the lists of a parsed phishing list (the response of the relayer or the
 * committed snapshot). Throws if `value` is not `{ version, addresses, domains }` with a positive
 * integer version and lists of strings. `label` names the source in the error
 */
export const parsePhishingSnapshot = (value: unknown, label: string): PhishingSnapshot => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} is not a JSON object`)
  }
  const version = 'version' in value ? value.version : undefined
  const addresses = 'addresses' in value ? value.addresses : undefined
  const domains = 'domains' in value ? value.domains : undefined
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version <= 0) {
    throw new Error(`${label} has no valid version: ${JSON.stringify(version)}`)
  }
  if (!isStringList(addresses)) throw new Error(`${label} has no list of addresses (strings)`)
  if (!isStringList(domains)) throw new Error(`${label} has no list of domains (strings)`)

  return { version, addresses, domains }
}

/**
 * Why `address` is not `0x` and 40 hexadecimal characters (in any case), or `undefined` when it is
 */
export const getAddressProblem = (address: string): string | undefined => {
  if (address.length !== 42) return `has ${address.length} characters instead of 42`
  if (!address.startsWith('0x')) return 'does not start with 0x'
  for (const character of address.slice(2)) {
    if (!HEX_CHARACTERS.includes(character)) return 'has a character that is not hexadecimal'
  }

  return undefined
}

/**
 * Why `domain` is not in the canonical form the relayer sends, or `undefined` when it is: a
 * lowercase ASCII hostname without a trailing dot or a leading `www.`, sometimes followed by a port
 * or a path, which are kept as they are (e.g. `sites.google.com/view/x`, `example.top:448`)
 */
export const getDomainProblem = (domain: string): string | undefined => {
  if (!domain.length) return 'is empty'
  for (let index = 0; index < domain.length; index++) {
    const code = domain.charCodeAt(index)
    if (code > 0x7f) return 'has a character that is not ASCII'
    if (code <= 0x20 || code === 0x7f) return 'has a space or a control character'
    if (code >= 0x41 && code <= 0x5a) return 'has an uppercase letter'
  }
  // The hostname is the part before the path and the port
  const hostname = domain.split('/')[0]!.split(':')[0]!
  if (!hostname.length) return 'has no hostname'
  if (hostname.endsWith('.')) return 'has a trailing dot'
  if (hostname.startsWith('www.')) return 'starts with www.'

  return undefined
}

/** Throws with the first few entries of `list` that `getProblem` rejects, if there are any */
const assertEntriesAreValid = (
  label: string,
  list: string[],
  getProblem: (entry: string) => string | undefined
) => {
  const problems = list.flatMap((entry) => {
    const problem = getProblem(entry)
    return problem ? [`${JSON.stringify(entry)} ${problem}`] : []
  })
  if (!problems.length) return

  const listed = problems.slice(0, MAX_LISTED_PROBLEMS)
  const notListedCount = problems.length - listed.length
  throw new Error(
    [
      `The relayer's list of ${label} has entries that are not valid (${problems.length}):`,
      ...listed.map((problem) => `- ${problem}`),
      ...(notListedCount > 0 ? [`- ...and ${notListedCount} more`] : [])
    ].join('\n')
  )
}

/**
 * The snapshot of `list`: the addresses in lowercase, both lists sorted in the default JS string
 * order (the order `sortedIncludes` searches) and without duplicates. The domains are not changed
 * otherwise. Throws if an address or a domain is not valid (see `getAddressProblem` and
 * `getDomainProblem`)
 */
export const buildPhishingSnapshot = ({
  version,
  addresses,
  domains
}: PhishingSnapshot): PhishingSnapshot => {
  assertEntriesAreValid('addresses', addresses, getAddressProblem)
  assertEntriesAreValid('domains', domains, getDomainProblem)

  return {
    version,
    addresses: toSortedUnique(addresses.map((address) => address.toLowerCase())),
    domains: toSortedUnique(domains)
  }
}

const areListsEqual = (left: string[], right: string[]) =>
  left.length === right.length && left.every((item, index) => item === right[index])

/**
 * Throws if `next` must not replace `previous`, the committed snapshot: its version is lower, it
 * has the same version but other domains or addresses (a version must always give the same list),
 * or it has more than `MAX_SHRINK_SHARE` fewer domains or addresses. Set `allowShrink` when they
 * really were removed. It does not allow the first two
 */
export const assertCanReplace = (
  previous: PhishingSnapshot | null,
  next: PhishingSnapshot,
  { allowShrink }: { allowShrink: boolean }
) => {
  if (!previous) return
  if (next.version < previous.version) {
    throw new Error(
      `The relayer sent version ${next.version}, which is lower than ${previous.version}, the version of the committed snapshot`
    )
  }
  if (
    next.version === previous.version &&
    (!areListsEqual(next.domains, previous.domains) ||
      !areListsEqual(next.addresses, previous.addresses))
  ) {
    throw new Error(
      `The relayer sent version ${next.version} again, but its domains or addresses are not the same as in the committed snapshot of that version. A version must always give the same list, so check the relayer`
    )
  }
  if (allowShrink) return

  const lists = [
    { label: 'domains', previousCount: previous.domains.length, nextCount: next.domains.length },
    {
      label: 'addresses',
      previousCount: previous.addresses.length,
      nextCount: next.addresses.length
    }
  ]
  lists.forEach(({ label, previousCount, nextCount }) => {
    if (!previousCount || (previousCount - nextCount) / previousCount <= MAX_SHRINK_SHARE) return

    throw new Error(
      `The relayer sent ${nextCount} ${label}, more than ${MAX_SHRINK_SHARE * 100}% fewer than the ${previousCount} of the committed snapshot. Check the list of the relayer, and if they really were removed, run again with PHISHING_SNAPSHOT_ALLOW_SHRINK=true`
    )
  })
}

/**
 * The snapshot as JSON, with one entry of a list per line, so that a diff shows the entries that
 * changed and git stores a small change as a small delta. Always the same bytes for the same
 * snapshot. Throws if the JSON does not parse back into the same snapshot
 */
export const serializePhishingSnapshot = ({
  version,
  addresses,
  domains
}: PhishingSnapshot): string => {
  // The keys are written in this order, which is the order of the file
  const serialized = `${JSON.stringify({ version, addresses, domains }, null, 2)}\n`

  const parsed = parsePhishingSnapshot(JSON.parse(serialized), 'The serialized snapshot')
  if (
    parsed.version !== version ||
    !areListsEqual(parsed.addresses, addresses) ||
    !areListsEqual(parsed.domains, domains)
  ) {
    throw new Error('The serialized snapshot does not parse back into the same snapshot')
  }

  return serialized
}

/** How many entries of `list` are not in `other` */
const countMissing = (list: string[], other: string[]) => {
  const otherSet = new Set(other)

  return list.filter((entry) => !otherSet.has(entry)).length
}

const getVersionLine = (previous: PhishingSnapshot | null, next: PhishingSnapshot) => {
  if (!previous) return `The phishing list snapshot is created at version ${next.version}.`
  if (previous.version === next.version) {
    return `The phishing list snapshot stays at version ${next.version}.`
  }

  return `The phishing list snapshot moves from version ${previous.version} to ${next.version}.`
}

/**
 * A short summary of the changes from `previous` (the committed snapshot, `null` if there is none)
 * to `next`. Plain lines, so that it reads the same in the terminal and in the body of a PR
 */
export const getPhishingSnapshotSummary = (
  previous: PhishingSnapshot | null,
  next: PhishingSnapshot
): string => {
  const formatList = (label: string, previousList: string[], nextList: string[]) =>
    `- ${label}: ${nextList.length} (${countMissing(nextList, previousList)} added, ${countMissing(previousList, nextList)} removed)`

  return [
    getVersionLine(previous, next),
    '',
    formatList('Domains', previous?.domains ?? [], next.domains),
    formatList('Addresses', previous?.addresses ?? [], next.addresses)
  ].join('\n')
}
