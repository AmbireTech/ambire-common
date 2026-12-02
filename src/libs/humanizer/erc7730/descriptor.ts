import { Erc7730Descriptor, Erc7730Field } from './types'
import { isPlainObject } from './utils'

// The checks and the merge of ERC-7730 descriptors, shared by the wallet and by
// `scripts/updateErc7730Registry.ts`, which builds the registry the wallet ships with, so that
// both read descriptors the same way.

/** The message names no descriptor, as these errors are reported outside of the device */
function throwInvalidRegistryData(): never {
  throw new Error('Invalid ERC-7730 registry data')
}

/** The rules of a field's `visible` object that hold a list of values */
const VISIBLE_RULE_VALUE_LISTS = ['mustMatch', 'mustBe', 'ifNotIn'] as const

const validateDescriptorField = (field: unknown): field is Erc7730Field => {
  if (!isPlainObject(field)) throwInvalidRegistryData()

  const descriptorField = field

  if (descriptorField.path !== undefined && typeof descriptorField.path !== 'string')
    throwInvalidRegistryData()
  if (descriptorField.label !== undefined && typeof descriptorField.label !== 'string')
    throwInvalidRegistryData()
  if (descriptorField.format !== undefined && typeof descriptorField.format !== 'string') {
    throwInvalidRegistryData()
  }

  // A list of values that is not a list would be read as no rule: the field would show, and a
  // `mustMatch` condition would be skipped
  const { visible } = descriptorField
  if (isPlainObject(visible)) {
    const hasInvalidValueList = VISIBLE_RULE_VALUE_LISTS.some(
      (rule) => visible[rule] !== undefined && !Array.isArray(visible[rule])
    )
    if (hasInvalidValueList) throwInvalidRegistryData()
  }

  const { encryption } = descriptorField
  if (encryption !== undefined) {
    if (!isPlainObject(encryption)) throwInvalidRegistryData()
    if (encryption.fallbackLabel !== undefined && typeof encryption.fallbackLabel !== 'string')
      throwInvalidRegistryData()
  }

  const { fields } = descriptorField
  if (fields !== undefined) {
    if (!Array.isArray(fields)) throwInvalidRegistryData()

    const nestedFields = fields
    nestedFields.forEach((nestedField) => validateDescriptorField(nestedField))
  }

  return true
}

/**
 * The file name of the `$schema` a descriptor declares, which tells its version of ERC-7730, or
 * null if it declares none. Only the file name is read, as descriptors link to the same schema
 * through relative paths and through different URLs
 */
export const getSchemaFileName = (descriptor: unknown): string | null => {
  if (!isPlainObject(descriptor) || typeof descriptor.$schema !== 'string') return null

  return descriptor.$schema.split('/').pop() || null
}

/** Checks the shape of a descriptor the wallet reads. Throws if it is invalid */
export const validateDescriptor = (payload: unknown): payload is Erc7730Descriptor => {
  if (!isPlainObject(payload)) throwInvalidRegistryData()

  const descriptor = payload
  const { includes } = descriptor

  if (
    includes !== undefined &&
    typeof includes !== 'string' &&
    (!Array.isArray(includes) ||
      includes.some((includePath: unknown) => typeof includePath !== 'string'))
  ) {
    throwInvalidRegistryData()
  }

  const { display } = descriptor
  if (display === undefined) return true
  if (!isPlainObject(display)) throwInvalidRegistryData()

  const { formats, definitions } = display
  if (definitions !== undefined && !isPlainObject(definitions)) throwInvalidRegistryData()
  if (formats === undefined) return true
  if (!isPlainObject(formats)) throwInvalidRegistryData()

  const descriptorFormats = formats

  Object.values(descriptorFormats).forEach((format: unknown) => {
    if (!isPlainObject(format)) throwInvalidRegistryData()

    const descriptorFormat = format
    if (descriptorFormat.intent !== undefined && typeof descriptorFormat.intent !== 'string') {
      throwInvalidRegistryData()
    }

    const { fields } = descriptorFormat
    if (fields === undefined) return
    if (!Array.isArray(fields)) throwInvalidRegistryData()

    const descriptorFields = fields
    descriptorFields.forEach((field) => validateDescriptorField(field))
  })

  return true
}

/**
 * The primary type a typed message format is for: the name before the first `(` of its encoded
 * type (`Type(...)`), or null if the format is not written that way
 */
export const getEip712FormatPrimaryType = (format: string): string | null => {
  const bracketIndex = format.indexOf('(')

  return bracketIndex > 0 && format.endsWith(')') ? format.slice(0, bracketIndex) : null
}

/** The names of the descriptors a descriptor includes, as a list */
export const getIncludes = (descriptor: { includes?: unknown }): string[] => {
  const { includes } = descriptor
  if (typeof includes === 'string') return includes ? [includes] : []

  return Array.isArray(includes)
    ? includes.filter((include): include is string => typeof include === 'string')
    : []
}

/**
 * A descriptor merged over the one it includes: objects are merged key by key, and anything else
 * (arrays included) of `override` replaces the value of `base`
 */
export const mergeDescriptors = (
  base: Erc7730Descriptor,
  override: Erc7730Descriptor
): Erc7730Descriptor => {
  const merge = (left: unknown, right: unknown): unknown => {
    if (isPlainObject(left) && isPlainObject(right)) {
      return Object.keys(right).reduce<Record<string, unknown>>(
        (acc, key) => ({
          ...acc,
          [key]: merge(acc[key], right[key])
        }),
        { ...left }
      )
    }

    return right === undefined ? left : right
  }

  return merge(base, override) as Erc7730Descriptor
}

/**
 * A descriptor's path and the paths of everything it includes, at any depth, each once and after
 * everything it includes, so that merging them in this order (`combineDescriptors`) merges every
 * descriptor over what it includes and each include once. Includes that loop are followed once.
 * Null if any of them can't be used
 */
export const getIncludedPaths = (
  path: string,
  /** The paths a descriptor includes, or null if the descriptor can't be used */
  getIncludesOf: (path: string) => string[] | null
): string[] | null => {
  const visited = new Set<string>()
  const paths: string[] = []
  let canAllBeUsed = true

  const visit = (current: string) => {
    if (visited.has(current)) return
    visited.add(current)

    const includes = getIncludesOf(current)
    if (!includes) {
      canAllBeUsed = false
      return
    }

    includes.forEach(visit)
    paths.push(current)
  }
  visit(path)

  return canAllBeUsed ? paths : null
}

/**
 * One descriptor out of several, each merged over the ones before it. Given in the order of
 * `getIncludedPaths`, every descriptor overrides what it includes. The result includes nothing:
 * everything it included is merged into it
 */
export const combineDescriptors = (descriptors: Erc7730Descriptor[]): Erc7730Descriptor => {
  // A new object: the merge copies every object it merges into
  const combined = descriptors.reduce<Erc7730Descriptor>(mergeDescriptors, {})
  delete combined.includes

  return combined
}
