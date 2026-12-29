/**
 * Shown when a message to sign declares names or types that EIP-712 does not allow. Such a message
 * can't be described reliably, so it is never signed
 */
export const INVALID_TYPED_DATA_TYPES_MESSAGE =
  'This message is not built the standard way, so Ambire can’t show exactly what signing it would allow. To keep your funds safe, it can’t be signed.'

const DYNAMIC_TYPES = new Set(['bytes', 'string'])
const ATOMIC_TYPES_WITHOUT_SIZE = new Set(['address', 'bool'])

const isAsciiLetter = (char: string) => (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z')
const isAsciiDigit = (char: string) => char >= '0' && char <= '9'
const isIdentifierStart = (char: string) => isAsciiLetter(char) || char === '_' || char === '$'

/** Whether a string is a whole number written with digits only, without leading zeros */
const isDecimalWithoutLeadingZero = (value: string) =>
  value.length > 0 && [...value].every(isAsciiDigit) && (value === '0' || value[0] !== '0')

/**
 * Whether a name is a valid identifier (letters, digits, `_` and `$`, not starting with a digit),
 * which EIP-712 requires of every struct and member name. Other characters, such as `,`, `(`, `)`
 * or spaces, would make the encoded type of the message ambiguous
 */
export const isTypedDataIdentifier = (name: unknown): name is string =>
  typeof name === 'string' &&
  name.length > 0 &&
  isIdentifierStart(name[0]!) &&
  [...name].every((char) => isIdentifierStart(char) || isAsciiDigit(char))

/** The size of a sized type such as `uint256` or `bytes32`, or null if it has no valid size */
const getTypeSize = (type: string, prefix: string): number | null => {
  if (!type.startsWith(prefix)) return null

  const size = type.slice(prefix.length)
  return isDecimalWithoutLeadingZero(size) ? Number(size) : null
}

/** Whether a type is one of the atomic or dynamic types of EIP-712, e.g. `address` or `uint256` */
const isElementaryType = (type: string): boolean => {
  if (DYNAMIC_TYPES.has(type) || ATOMIC_TYPES_WITHOUT_SIZE.has(type)) return true

  const bytesSize = getTypeSize(type, 'bytes')
  if (bytesSize !== null) return bytesSize >= 1 && bytesSize <= 32

  const intSize = getTypeSize(type, 'uint') ?? getTypeSize(type, 'int')
  return intSize !== null && intSize >= 8 && intSize <= 256 && intSize % 8 === 0
}

/**
 * The type of a member without its array suffixes (`Order[2][]` -> `Order`), or null if one of
 * them isn't `[]` or `[N]` with N greater than zero
 */
const getArrayBaseType = (type: string): string | null => {
  let baseType = type

  while (baseType.endsWith(']')) {
    const openingBracketIndex = baseType.lastIndexOf('[')
    if (openingBracketIndex === -1) return null

    const length = baseType.slice(openingBracketIndex + 1, -1)
    if (length !== '' && (!isDecimalWithoutLeadingZero(length) || length === '0')) return null

    baseType = baseType.slice(0, openingBracketIndex)
  }

  return baseType
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isValidStructMembers = (members: unknown, structNames: ReadonlySet<string>): boolean => {
  if (!Array.isArray(members)) return false

  const memberNames = new Set<string>()

  return members.every((member) => {
    if (!isPlainObject(member)) return false

    const { name, type } = member
    if (!isTypedDataIdentifier(name) || memberNames.has(name) || typeof type !== 'string') {
      return false
    }
    memberNames.add(name)

    const baseType = getArrayBaseType(type)
    if (baseType === null) return false

    return isElementaryType(baseType) || structNames.has(baseType)
  })
}

/**
 * Whether the `types` of an EIP-712 message are declared the way EIP-712 defines them: every
 * struct and member name is an identifier, the member names of a struct are unique, and every
 * member type is an atomic or dynamic type, a declared struct, or an array of one of them.
 *
 * Only then does the encoded type string of a message describe exactly one set of types, so a
 * message can be matched to a known format by its encoded type and shown by its member names.
 */
export const isValidTypedDataTypes = (types: unknown): boolean => {
  if (!isPlainObject(types)) return false

  const structNames = new Set(Object.keys(types))
  const areStructNamesValid = [...structNames].every(
    (structName) => isTypedDataIdentifier(structName) && !isElementaryType(structName)
  )
  if (!areStructNamesValid) return false

  return Object.values(types).every((members) => isValidStructMembers(members, structNames))
}
