import { SafeAddress, SafeSingletons } from '../../interfaces/safe'

// What a library that needs to know about Safe proxies, such as the ERC-7730 humanizer, shares
// with whoever reads them for it. Nothing here does any I/O

/** How many rounds of questions are answered: a singleton can reveal calls to another Safe */
const MAX_LOOKUP_ROUNDS = 5

/** The key the singleton behind a Safe proxy is recorded under */
export const getSafeSingletonKey = (chainId: bigint, address: string): string =>
  `${chainId.toString()}:${address.toLowerCase()}`

/**
 * Asks `getUnknownSafes` which addresses it needs to know about, has `readSafes` answer, and asks
 * again until nothing is unknown. An address that isn't answered is recorded as not a Safe, so it
 * isn't asked about again. The round cap is a backstop
 */
export const loadSafeSingletons = async (
  getUnknownSafes: (safeSingletons: SafeSingletons) => SafeAddress[],
  readSafes: (safes: SafeAddress[]) => Promise<SafeSingletons>
): Promise<SafeSingletons> => {
  const safeSingletons: SafeSingletons = {}

  for (let round = 0; round < MAX_LOOKUP_ROUNDS; round++) {
    const unknownSafes = getUnknownSafes(safeSingletons)
    if (!unknownSafes.length) break

    const answers = await readSafes(unknownSafes)
    unknownSafes.forEach(({ chainId, address }) => {
      const key = getSafeSingletonKey(chainId, address)
      safeSingletons[key] = answers[key] ?? null
    })
  }

  return safeSingletons
}
