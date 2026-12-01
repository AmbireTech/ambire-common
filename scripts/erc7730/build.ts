import { isHexString } from 'ethers'

import { SUPPORTED_ERC7730_SCHEMA_FILES } from '../../src/libs/humanizer/erc7730/consts'
import {
  getEip712FormatPrimaryType,
  getIncludes,
  getSchemaFileName,
  mergeDescriptors,
  validateDescriptor
} from '../../src/libs/humanizer/erc7730/descriptor'
import { getEip712EncodeTypeHashFromString } from '../../src/libs/humanizer/erc7730/eip712'
import {
  Erc7730CalldataIndex,
  Erc7730Descriptor,
  Erc7730Eip712Index
} from '../../src/libs/humanizer/erc7730/types'
import { getRegistryKey, isPlainObject } from '../../src/libs/humanizer/erc7730/utils'

// Builds the ERC-7730 registry the wallet ships with from the files of the upstream registry. It
// reads nothing itself, so that the tests can run it on their own files: see
// `scripts/updateErc7730Registry.ts` for where the files come from.
//
// The indexes are built from the `deployments` of the descriptors in `registry/`, not read from
// upstream's index files: the descriptors are what upstream reviews, while its index files are
// written by a bot. A contract that two descriptors claim fails the build.
//
// The wallet knows each descriptor by its path in the upstream registry (e.g.
// `registry/uniswap/calldata-X.json` or `ercs/calldata-erc20-tokens.json`). Each `includes` is
// rewritten to the path of the descriptor it includes, so the wallet never resolves a relative
// path.

/** The files of one commit of the upstream registry */
export type UpstreamFiles = {
  /** The paths of all files of the commit, relative to the root of the repository */
  paths: ReadonlySet<string>
  /** The parsed JSON file at a path of `paths`. Throws if it isn't valid JSON */
  read: (path: string) => unknown
}

/**
 * `eip155:{chainId}:{verifyingContract}` -> primary type -> the paths of the descriptors with a
 * format of it. The build checks Ambire's EIP-712 adds against it per primary type; the bundled
 * index keeps only the paths (see `toEip712PathIndex`)
 */
export type Eip712IndexByPrimaryType = Record<string, Record<string, string[]>>

export type BuiltRegistry = {
  calldataIndex: Erc7730CalldataIndex
  eip712Index: Eip712IndexByPrimaryType
  descriptors: Record<string, Record<string, unknown>>
}

/** The registry as it is bundled */
export type BundledRegistry = Omit<BuiltRegistry, 'eip712Index'> & {
  eip712Index: Erc7730Eip712Index
}

/**
 * The bundled EIP-712 index: each contract with the paths of its descriptors. The primary types and
 * encoded type hashes are not kept: the wallet reads them from the descriptors' format keys, which
 * is also how upstream computes them, so they are not repeated for every contract
 */
export const toEip712PathIndex = (index: Eip712IndexByPrimaryType): Erc7730Eip712Index =>
  sortByKey(
    Object.fromEntries(
      Object.entries(index).map(([key, pathsByPrimaryType]) => [
        key,
        [...new Set(Object.values(pathsByPrimaryType).flat())].sort()
      ])
    )
  )

/** The folder of the upstream registry with a folder of descriptors for each project */
export const INDEXED_FOLDER = 'registry'

/** The subfolders of a project folder that hold no descriptors: test cases and auditor attestations */
export const NON_DESCRIPTOR_FOLDERS: ReadonlySet<string> = new Set(['tests', 'testsv2', 'sigs'])

/** The file name prefixes of the descriptors that are indexed. Other files are only included */
export const INDEXED_FILE_PREFIXES = ['calldata-', 'eip712-'] as const

/**
 * What a file of `registry/` is, by the layout of the upstream registry: its descriptors are in
 * `registry/<project>/`, and `registry/<project>/tests|testsv2|sigs/` hold the rest. A file anywhere
 * else is unexpected, so that a descriptor in a new place fails the build instead of being left out
 */
export const getRegistryFileKind = (
  path: string
): 'indexed' | 'included' | 'ignored' | 'unexpected' => {
  const segments = path.split('/')
  if (segments[0] !== INDEXED_FOLDER) return 'ignored'

  const [, project, folderOrFile, fileInFolder] = segments
  if (!project) return 'unexpected'
  if (segments.length === 4 && NON_DESCRIPTOR_FOLDERS.has(folderOrFile!) && fileInFolder) {
    return 'ignored'
  }
  if (segments.length !== 3 || !folderOrFile?.endsWith('.json')) return 'unexpected'

  return INDEXED_FILE_PREFIXES.some((prefix) => folderOrFile.startsWith(prefix))
    ? 'indexed'
    : 'included'
}

/** Thrown with every problem found, so that one run lists all of them */
export class RegistryBuildError extends Error {
  problems: string[]

  constructor(problems: string[]) {
    super(
      `The ERC-7730 registry has ${problems.length} problem(s):\n${problems
        .map((problem) => `- ${problem}`)
        .join('\n')}`
    )
    this.name = 'RegistryBuildError'
    this.problems = problems
  }
}

export const sortByKey = <T>(object: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))

/** Whether a key is written the way lookups build it: `eip155:{chainId}:{lowercase address}` */
export const isRegistryKey = (key: string): boolean => {
  const [namespace, chainId = '', address = '', ...rest] = key.split(':')
  if (namespace !== 'eip155' || rest.length || !chainId || !isHexString(address, 20)) return false

  try {
    return getRegistryKey(chainId, address) === key
  } catch {
    return false
  }
}

/**
 * The registry path of the descriptor an `includes` entry points at, resolved against the path of
 * the descriptor that includes it: `..` goes up a folder and a leading `/` starts at the root of
 * the registry. Throws for anything that is not a JSON file inside the registry, such as a URL
 */
export const resolveIncludePath = (includePath: string, parentPath: string): string => {
  if (includePath.startsWith('http://') || includePath.startsWith('https://')) {
    throw new Error(`it includes a URL instead of a file of the registry: ${includePath}`)
  }

  const parentFolderSegments = includePath.startsWith('/') ? [] : parentPath.split('/').slice(0, -1)
  const segments: string[] = []
  for (const segment of [...parentFolderSegments, ...includePath.split('/')]) {
    if (segment === '..' && !segments.length) {
      throw new Error(`it includes a file outside the registry: ${includePath}`)
    }
    if (segment === '..') segments.pop()
    else if (segment !== '' && segment !== '.') segments.push(segment)
  }

  const resolvedPath = segments.join('/')
  if (!resolvedPath.endsWith('.json')) {
    throw new Error(`it includes a file that is not JSON: ${includePath}`)
  }

  return resolvedPath
}

/**
 * The registry keys of a `deployments` list, or why the list is not written as
 * `[{ chainId, address }]` with a positive whole chain id and a 20 byte address
 */
export const getDeploymentKeys = (
  deployments: unknown
): { keys: string[]; problem?: never } | { keys?: never; problem: string } => {
  if (!Array.isArray(deployments)) return { problem: 'it is not a list' }

  const keys = new Set<string>()
  for (const deployment of deployments) {
    if (!isPlainObject(deployment)) return { problem: 'an entry is not a JSON object' }

    const { chainId, address } = deployment
    if (typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId <= 0) {
      return { problem: `the chain id ${JSON.stringify(chainId)} is not a positive whole number` }
    }
    if (typeof address !== 'string' || !isHexString(address, 20)) {
      return { problem: `the address ${JSON.stringify(address)} is not 20 bytes of hex` }
    }
    keys.add(getRegistryKey(chainId, address))
  }

  return { keys: [...keys] }
}

/** Why a descriptor can't be bundled, or null if it can */
export const getDescriptorProblem = (descriptor: unknown): string | null => {
  if (!isPlainObject(descriptor)) return 'it is not a JSON object'

  const schemaFileName = getSchemaFileName(descriptor)
  if (!schemaFileName || !SUPPORTED_ERC7730_SCHEMA_FILES.has(schemaFileName)) {
    return `its version of ERC-7730 is not supported: ${schemaFileName ?? 'it declares none'}`
  }

  try {
    validateDescriptor(descriptor)
  } catch {
    return 'it is not a valid descriptor'
  }

  const { includes } = descriptor
  if (includes === '' || (Array.isArray(includes) && includes.includes(''))) {
    return 'it includes an empty path'
  }

  return null
}

/**
 * The registry the wallet ships with: the descriptors of `registry/` indexed by their
 * `deployments`, with everything they include. Throws a `RegistryBuildError` with every problem
 * found - a missing, invalid or unsupported descriptor, a missing include, includes that loop, a
 * `deployments` list not written as expected, or a contract that two descriptors claim - instead of
 * leaving anything out, so that a change upstream is never dropped unnoticed.
 */
export const buildRegistry = (upstream: UpstreamFiles): BuiltRegistry => {
  const problems: string[] = []
  const descriptors = new Map<string, Record<string, unknown>>()
  const visited = new Set<string>()

  /** Reads a descriptor and everything it includes, recording what is wrong with any of them */
  const load = (path: string, reference: string) => {
    if (visited.has(path)) return
    visited.add(path)

    if (!upstream.paths.has(path)) {
      problems.push(`${reference} points at ${path}, which is not in the registry`)
      return
    }

    let descriptor: unknown
    try {
      descriptor = upstream.read(path)
    } catch (error) {
      problems.push(`${path} can't be read: ${error instanceof Error ? error.message : error}`)
      return
    }

    const problem = getDescriptorProblem(descriptor)
    if (problem || !isPlainObject(descriptor)) {
      problems.push(`${path}: ${problem}`)
      return
    }

    descriptors.set(path, descriptor)

    getIncludes(descriptor).forEach((includePath) => {
      try {
        load(resolveIncludePath(includePath, path), `${path} (includes)`)
      } catch (error) {
        problems.push(`${path}: ${error instanceof Error ? error.message : error}`)
      }
    })
  }

  const pathsByKind = {
    indexed: [] as string[],
    included: [] as string[],
    unexpected: [] as string[]
  }
  ;[...upstream.paths].sort().forEach((path) => {
    const kind = getRegistryFileKind(path)
    if (kind !== 'ignored') pathsByKind[kind].push(path)
  })
  pathsByKind.unexpected.forEach((path) =>
    problems.push(
      `${path} is not where the registry keeps its files (\`${INDEXED_FOLDER}/<project>/<file>.json\`, or ${[...NON_DESCRIPTOR_FOLDERS].join(', ')} in a project folder)`
    )
  )
  const registryPaths = pathsByKind.indexed
  if (!registryPaths.length) {
    problems.push(`The registry has no descriptors in ${INDEXED_FOLDER}/`)
  }
  // Every file of a project folder is read, also one that nothing includes: a file that can't be
  // read could be one that should be used
  ;[...registryPaths, ...pathsByKind.included].forEach((path) => load(path, INDEXED_FOLDER))

  if (problems.length) throw new RegistryBuildError(problems)

  const descriptorsWithResolvedIncludes = Object.fromEntries(
    [...descriptors].map(([path, descriptor]) => {
      if (descriptor.includes === undefined) return [path, descriptor]

      const toIncludedPath = (includePath: string) => resolveIncludePath(includePath, path)
      const includes = Array.isArray(descriptor.includes)
        ? getIncludes(descriptor).map(toIncludedPath)
        : toIncludedPath(getIncludes(descriptor)[0]!)

      return [path, { ...descriptor, includes }]
    })
  )
  const getResolvedIncludes = (path: string) =>
    getIncludes(descriptorsWithResolvedIncludes[path] ?? {})

  // Includes that loop are refused, so that every descriptor merges to one result. Each path is
  // searched once, so that includes shared by many descriptors don't make the search slow
  const loopSearch = new Map<string, 'searching' | 'done'>()
  const loopingPaths = new Set<string>()
  const findLoops = (path: string) => {
    const state = loopSearch.get(path)
    if (state === 'done') return
    if (state === 'searching') {
      loopingPaths.add(path)
      return
    }
    loopSearch.set(path, 'searching')
    getResolvedIncludes(path).forEach(findLoops)
    loopSearch.set(path, 'done')
  }
  Object.keys(descriptorsWithResolvedIncludes).sort().forEach(findLoops)
  ;[...loopingPaths]
    .sort()
    .forEach((path) => problems.push(`${path}: its includes loop back to it`))
  if (problems.length) throw new RegistryBuildError(problems)

  /** A descriptor merged with everything it includes, the same way the wallet merges it */
  const mergedDescriptors = new Map<string, Erc7730Descriptor>()
  const getMerged = (path: string): Erc7730Descriptor => {
    const cached = mergedDescriptors.get(path)
    if (cached) return cached

    const descriptor = descriptorsWithResolvedIncludes[path] as Erc7730Descriptor
    const mergedIncludes = getResolvedIncludes(path).reduce<Erc7730Descriptor>(
      (merged, includePath) => mergeDescriptors(merged, getMerged(includePath)),
      {}
    )
    const merged = mergeDescriptors(mergedIncludes, descriptor)
    mergedDescriptors.set(path, merged)

    return merged
  }

  // Maps, as the keys and primary types come from upstream: a primary type such as `__proto__`
  // must not reach the prototype of an object
  const calldataIndex = new Map<string, string>()
  const eip712Index = new Map<string, Map<string, Set<string>>>()
  /** Registry key -> encoded type hash -> the descriptor with that format, to find two of them */
  const eip712FormatOwners = new Map<string, Map<string, string>>()

  const addCalldataKeys = (path: string, keys: string[]) => {
    keys.forEach((key) => {
      const existing = calldataIndex.get(key)
      if (existing !== undefined && existing !== path) {
        problems.push(`${key} is in the deployments of both ${existing} and ${path}`)
        return
      }
      calldataIndex.set(key, path)
    })
  }

  const addEip712Keys = (path: string, keys: string[], formats: string[]) => {
    if (!formats.length) {
      problems.push(`${path}: it has typed message deployments but no format`)
      return
    }
    const invalidFormats = formats.filter((format) => !getEip712FormatPrimaryType(format))
    if (invalidFormats.length) {
      problems.push(
        `${path}: its typed message formats ${invalidFormats.map((format) => JSON.stringify(format)).join(', ')} are not written as \`Type(...)\``
      )
      return
    }

    keys.forEach((key) => {
      const pathsByPrimaryType = eip712Index.get(key) ?? new Map<string, Set<string>>()
      const formatOwners = eip712FormatOwners.get(key) ?? new Map<string, string>()
      formats.forEach((format) => {
        const hash = getEip712EncodeTypeHashFromString(format)
        const owner = formatOwners.get(hash)
        if (owner !== undefined && owner !== path) {
          // Written as JSON, so that a format key can't send control characters to the terminal
          problems.push(`${key}: both ${owner} and ${path} describe ${JSON.stringify(format)}`)
          return
        }
        formatOwners.set(hash, path)

        const primaryType = getEip712FormatPrimaryType(format)!
        pathsByPrimaryType.set(
          primaryType,
          (pathsByPrimaryType.get(primaryType) ?? new Set()).add(path)
        )
      })
      eip712Index.set(key, pathsByPrimaryType)
      eip712FormatOwners.set(key, formatOwners)
    })
  }

  registryPaths.forEach((path) => {
    const merged = getMerged(path)
    const context = isPlainObject(merged.context) ? merged.context : {}
    const places = [
      { name: 'context.contract.deployments', place: context.contract, kind: 'calldata' },
      { name: 'context.eip712.deployments', place: context.eip712, kind: 'eip712' }
    ] as const

    const listedPlaces = places.filter(
      ({ place }) => isPlainObject(place) && place.deployments !== undefined
    )
    if (listedPlaces.length > 1) {
      problems.push(`${path}: it has both contract and typed message deployments`)
      return
    }

    places.forEach(({ name, place, kind }) => {
      // A descriptor with no list is not indexed for that kind, e.g. one that only others include
      if (!isPlainObject(place) || place.deployments === undefined) return

      const { keys, problem } = getDeploymentKeys(place.deployments)
      if (problem !== undefined) {
        problems.push(`${path}: ${name}: ${problem}`)
        return
      }
      if (kind === 'calldata') addCalldataKeys(path, keys)
      else addEip712Keys(path, keys, Object.keys(merged.display?.formats ?? {}))
    })
  })

  if (problems.length) throw new RegistryBuildError(problems)

  // Only the indexed descriptors are bundled, with everything they include
  const bundledPaths = new Set<string>()
  const bundle = (path: string) => {
    if (bundledPaths.has(path)) return
    bundledPaths.add(path)
    getResolvedIncludes(path).forEach(bundle)
  }
  calldataIndex.forEach(bundle)
  eip712Index.forEach((pathsByPrimaryType) =>
    pathsByPrimaryType.forEach((paths) => paths.forEach(bundle))
  )

  return {
    calldataIndex: sortByKey(Object.fromEntries(calldataIndex)),
    eip712Index: sortByKey(
      Object.fromEntries(
        [...eip712Index].map(([key, pathsByPrimaryType]) => [
          key,
          sortByKey(
            Object.fromEntries(
              [...pathsByPrimaryType].map(([primaryType, paths]) => [
                primaryType,
                [...paths].sort()
              ])
            )
          )
        ])
      )
    ),
    descriptors: sortByKey(
      Object.fromEntries(
        Object.entries(descriptorsWithResolvedIncludes).filter(([path]) => bundledPaths.has(path))
      )
    )
  }
}
