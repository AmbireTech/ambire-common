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
// The indexes are built from the `deployments` of the descriptors, not read from upstream's index
// files, which a bot writes after the descriptors are merged.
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
 * `eip155:{chainId}:{verifyingContract}` -> primary type -> the paths of the descriptors for it. The build checks Ambire's EIP-712 adds against it per primary type; the
 * bundled index keeps only the paths (see `toEip712PathIndex`)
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

/** The folders of a project of the registry that hold no descriptors: tests and attestations */
const NON_DESCRIPTOR_FOLDERS = ['tests', 'testsv2', 'sigs']

/**
 * Whether a file of the upstream registry is a descriptor to index by its `deployments`:
 * `registry/<project>/calldata-*.json` or `eip712-*.json`. Other files are only included. Throws for
 * a file of `registry/` in a place the registry does not use, so that a descriptor there fails the
 * build instead of being left out
 */
export const isIndexedDescriptorPath = (path: string): boolean => {
  const [root, project, name, fileInFolder, ...rest] = path.split('/')
  if (root !== 'registry') return false
  if (fileInFolder && !rest.length && NON_DESCRIPTOR_FOLDERS.includes(name!)) return false
  if (!project || fileInFolder !== undefined || !name?.endsWith('.json')) {
    throw new Error(`${path} is not where the registry keeps its descriptors`)
  }

  return name.startsWith('calldata-') || name.startsWith('eip712-')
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
 * The registry keys of a `deployments` list. Throws unless it is written as `[{ chainId, address }]`
 * with a positive whole chain id and a 20 byte address
 */
export const getDeploymentKeys = (deployments: unknown): string[] => {
  if (!Array.isArray(deployments)) throw new Error('it is not a list')

  return deployments.map((deployment) => {
    const { chainId, address } = isPlainObject(deployment) ? deployment : {}
    if (typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId <= 0) {
      throw new Error(`the chain id ${JSON.stringify(chainId)} is not a positive whole number`)
    }
    if (typeof address !== 'string' || !isHexString(address, 20)) {
      throw new Error(`the address ${JSON.stringify(address)} is not 20 bytes of hex`)
    }

    return getRegistryKey(chainId, address)
  })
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
 * The registry the wallet ships with: the descriptors of the upstream registry, indexed by their
 * `deployments`, with everything they include. Throws a `RegistryBuildError` with every problem
 * found - a missing, invalid or unsupported descriptor, a missing include, a file in an unexpected
 * place, invalid `deployments` or a contract that two descriptors claim - instead of leaving
 * anything out, so that a change upstream is never dropped unnoticed.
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

  const indexedPaths = [...upstream.paths].sort().filter((path) => {
    try {
      return isIndexedDescriptorPath(path)
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
      return false
    }
  })
  if (!indexedPaths.length) problems.push('The registry has no descriptors')
  indexedPaths.forEach((path) => load(path, 'registry'))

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

  /** A descriptor merged with everything it includes, as the wallet merges it */
  const mergedDescriptors = new Map<string, Erc7730Descriptor>()
  const merging = new Set<string>()
  const getMerged = (path: string): Erc7730Descriptor => {
    const cached = mergedDescriptors.get(path)
    if (cached) return cached
    if (merging.has(path)) throw new RegistryBuildError([`${path}: its includes loop back to it`])

    merging.add(path)
    const descriptor = descriptorsWithResolvedIncludes[path] as Erc7730Descriptor
    const included = getIncludes(descriptor).reduce<Erc7730Descriptor>(
      (merged, includePath) => mergeDescriptors(merged, getMerged(includePath)),
      {}
    )
    const merged = mergeDescriptors(included, descriptor)
    merging.delete(path)
    mergedDescriptors.set(path, merged)

    return merged
  }

  const calldataIndex: Erc7730CalldataIndex = {}
  const eip712Index: Eip712IndexByPrimaryType = {}
  /** Registry key -> encoded type hash -> the descriptor with that typed message format */
  const eip712FormatPaths: Record<string, Record<string, string>> = {}
  indexedPaths.forEach((path) => {
    const { context = {}, display } = getMerged(path)
    const { contract, eip712 } = context
    const calldataDeployments = isPlainObject(contract) ? contract.deployments : undefined
    const eip712Deployments = isPlainObject(eip712) ? eip712.deployments : undefined
    if (calldataDeployments !== undefined && eip712Deployments !== undefined) {
      problems.push(`${path}: it has both contract and typed message deployments`)
      return
    }

    try {
      if (calldataDeployments !== undefined) {
        getDeploymentKeys(calldataDeployments).forEach((key) => {
          const existing = calldataIndex[key]
          if (existing && existing !== path) {
            problems.push(`${key} is in the deployments of both ${existing} and ${path}`)
          }
          calldataIndex[key] = path
        })
      }
      if (eip712Deployments === undefined) return

      const formats = Object.keys(display?.formats ?? {})
      if (!formats.length || !formats.every(getEip712FormatPrimaryType)) {
        problems.push(
          `${path}: its typed message formats are missing or not written as \`Type(...)\``
        )
        return
      }
      getDeploymentKeys(eip712Deployments).forEach((key) => {
        // No prototype, as the primary types come from upstream (e.g. `__proto__`)
        eip712Index[key] ??= Object.create(null)
        eip712FormatPaths[key] ??= {}
        formats.forEach((format) => {
          const hash = getEip712EncodeTypeHashFromString(format)
          const existing = eip712FormatPaths[key]![hash]
          if (existing && existing !== path) {
            problems.push(`${key}: both ${existing} and ${path} describe ${format}`)
          }
          eip712FormatPaths[key]![hash] = path
          const paths = (eip712Index[key]![getEip712FormatPrimaryType(format)!] ??= [])
          if (!paths.includes(path)) paths.push(path)
        })
      })
    } catch (error) {
      const name = calldataDeployments !== undefined ? 'contract' : 'eip712'
      problems.push(
        `${path}: context.${name}.deployments: ${error instanceof Error ? error.message : error}`
      )
    }
  })
  if (problems.length) throw new RegistryBuildError(problems)
  return {
    calldataIndex: sortByKey(calldataIndex),
    eip712Index: sortByKey(eip712Index),
    descriptors: sortByKey(descriptorsWithResolvedIncludes)
  }
}
