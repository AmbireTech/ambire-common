import { SUPPORTED_ERC7730_SCHEMA_FILES } from './consts'
import { getIncludes, getSchemaFileName, validateDescriptor } from './descriptor'
import { Erc7730Descriptor, Erc7730ErrorHandler, Erc7730Registry } from './types'
import { getOwn } from './utils'

// Reads the descriptors of a registry, validating each one the first time it is used

/** Where an error goes when the caller passes no handler of its own */
export const logErc7730Error: Erc7730ErrorHandler = ({ message, error }) =>
  console.error(message, error)

type RegistryCache = {
  /** By path: the descriptor once it passed validation, or null if it can't be used */
  descriptors: Map<string, Erc7730Descriptor | null>
  /** The typed message formats of each descriptor read so far, with those of its includes */
  eip712Formats: Map<string, string[]>
}

const cacheByRegistry = new WeakMap<Erc7730Registry, RegistryCache>()

const getCache = (registry: Erc7730Registry): RegistryCache => {
  let cache = cacheByRegistry.get(registry)
  if (!cache) {
    cache = { descriptors: new Map(), eip712Formats: new Map() }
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
 * The typed message formats of a descriptor, with those of everything it includes: the index
 * lists only the descriptors of a contract, and the format of a message is found among these.
 * An include already on the chain being read is skipped, so includes that loop still end
 */
export const getEip712Formats = (
  registry: Erc7730Registry,
  path: string,
  onError?: Erc7730ErrorHandler,
  chain: ReadonlySet<string> = new Set()
): string[] => {
  const cache = getCache(registry)
  const cached = cache.eip712Formats.get(path)
  if (cached) return cached

  const descriptor = getDescriptor(registry, path, onError)
  if (!descriptor) return []

  const nextChain = new Set(chain).add(path)
  const formats = [
    ...getIncludes(descriptor)
      .filter((includePath) => !nextChain.has(includePath))
      .flatMap((includePath) => getEip712Formats(registry, includePath, onError, nextChain)),
    ...Object.keys(descriptor.display?.formats ?? {})
  ]
  // Cached only when read from the start of a chain: an include read further down leaves out
  // the descriptors already on the chain, which another lookup of it must not
  if (!chain.size) cache.eip712Formats.set(path, formats)

  return formats
}
