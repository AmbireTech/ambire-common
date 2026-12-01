import { SUPPORTED_ERC7730_SCHEMA_FILES } from './consts'
import { getIncludes, getSchemaFileName, mergeDescriptors, validateDescriptor } from './descriptor'
import { Erc7730Descriptor, Erc7730ErrorHandler, Erc7730Registry } from './types'
import { getOwn } from './utils'

// Reads the descriptors of a registry, validating each one the first time it is used

/** Where an error goes when the caller passes no handler of its own */
export const logErc7730Error: Erc7730ErrorHandler = ({ message, error }) =>
  console.error(message, error)

type RegistryCache = {
  /** By path: the descriptor once it passed validation, or null if it can't be used */
  descriptors: Map<string, Erc7730Descriptor | null>
  /** By path: the descriptor with its includes merged in, or null if it can't be used */
  mergedDescriptors: Map<string, Erc7730Descriptor | null>
}

const cacheByRegistry = new WeakMap<Erc7730Registry, RegistryCache>()

const getCache = (registry: Erc7730Registry): RegistryCache => {
  let cache = cacheByRegistry.get(registry)
  if (!cache) {
    cache = { descriptors: new Map(), mergedDescriptors: new Map() }
    cacheByRegistry.set(registry, cache)
  }

  return cache
}

/**
 * A descriptor by its path in the registry. Throws if it isn't there, is of a version of
 * ERC-7730 the wallet doesn't support or isn't valid. The errors are reported, so they name no
 * descriptor path
 */
const readDescriptor = (registry: Erc7730Registry, registryPath: string): Erc7730Descriptor => {
  const descriptor = getOwn(registry.descriptors, registryPath)
  if (descriptor === undefined) {
    throw new Error('An ERC-7730 descriptor is not in the registry')
  }
  // Checked before the shape, so that a newer version is reported as such, not as invalid
  const schemaFileName = getSchemaFileName(descriptor)
  if (!schemaFileName || !SUPPORTED_ERC7730_SCHEMA_FILES.has(schemaFileName)) {
    throw new Error(`Unsupported ERC-7730 schema: ${schemaFileName ?? 'none declared'}`)
  }
  // Throws if the descriptor is invalid
  if (!validateDescriptor(descriptor)) {
    throw new Error('An ERC-7730 descriptor is invalid')
  }

  return descriptor
}

/**
 * A descriptor by its path in the registry, validated the first time it is used, or null if it
 * isn't in the registry, isn't of a supported version or isn't valid. That is reported only the
 * first time, as the calls of an accountOp are humanized again on every update of it.
 */
export const getDescriptor = (
  registry: Erc7730Registry,
  registryPath: string,
  onError: Erc7730ErrorHandler = logErc7730Error
): Erc7730Descriptor | null => {
  const cache = getCache(registry)
  const readBefore = cache.descriptors.get(registryPath)
  if (readBefore !== undefined) return readBefore

  let descriptor: Erc7730Descriptor | null = null
  try {
    descriptor = readDescriptor(registry, registryPath)
  } catch (error: any) {
    onError({
      message:
        'Some transaction details could not be loaded. The transaction will still be readable, just with less detail.',
      error
    })
  }

  cache.descriptors.set(registryPath, descriptor)

  return descriptor
}

/**
 * A descriptor with everything its `includes` point at (by path, as the registry script writes
 * them) merged in, at any depth. Null if it or any of them can't be used, or if its includes loop.
 * Each result is saved, so a descriptor is merged only once, however many others include it
 */
export const getMergedDescriptor = (
  registry: Erc7730Registry,
  path: string,
  onError: Erc7730ErrorHandler = logErc7730Error,
  /** The descriptors being merged, down to the one that includes this one */
  chain: Set<string> = new Set()
): Erc7730Descriptor | null => {
  const { mergedDescriptors } = getCache(registry)
  const mergedBefore = mergedDescriptors.get(path)
  if (mergedBefore !== undefined) return mergedBefore

  // The includes loop. Nothing is saved here, as this descriptor is still being merged: it and
  // everything between are saved as unusable on the way back up the chain
  if (chain.has(path)) {
    onError({
      message:
        'Some transaction details could not be loaded. The transaction will still be readable, just with less detail.',
      error: new Error('The includes of an ERC-7730 descriptor loop')
    })

    return null
  }

  let merged = getDescriptor(registry, path, onError)
  // An include listed more than once is merged only at its last place, which sets the same values
  const includes = merged ? [...new Set(getIncludes(merged).reverse())].reverse() : []

  if (merged && includes.length) {
    chain.add(path)
    const included = includes.map((includePath) =>
      getMergedDescriptor(registry, includePath, onError, chain)
    )
    chain.delete(path)

    const mergedIncludes = included.reduce<Erc7730Descriptor | null>(
      (result, one) => result && one && mergeDescriptors(result, one),
      {}
    )
    merged = mergedIncludes && mergeDescriptors(mergedIncludes, merged)
  }

  mergedDescriptors.set(path, merged)

  return merged
}
