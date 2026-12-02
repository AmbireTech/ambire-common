import { Call } from '../../accountOp/types'

/**
 * A resource the library found it needs but does not have yet. The library looks nothing up itself:
 * it reports wants, the controller answers them, and the library is asked again with more `known`.
 */
export type Erc7730Want =
  /**
   * The descriptor registered for a contract - the controller does the index lookup, and merges
   * what the descriptor includes into it.
   */
  | { kind: 'contractDescriptor'; chainId: bigint; address: string }
  /** The descriptor for a typed message, chosen by primary type and encode-type hash. */
  | {
      kind: 'eip712Descriptor'
      chainId: bigint
      verifyingContract: string
      primaryType: string
      encodeTypeHash: string | null
    }
  /** The implementation a Safe proxy delegates to, read over RPC. */
  | { kind: 'safeSingleton'; chainId: bigint; address: string }

/**
 * Everything the library has been given so far.
 *
 * A `null` value means "asked for, and there is none" - as opposed to a missing key, which means
 * "not asked yet". Recording those negatives is what stops the planning loop asking for the same
 * absent resource forever.
 */
export type Erc7730Known = {
  /** `eip155:{chainId}:{address}` -> the path its descriptor lives at, or null if unregistered. */
  contractDescriptors: Record<string, { path: string } | null>
  /** `eip155:{chainId}:{verifyingContract}:{primaryType}` -> path, or null if unregistered. */
  eip712Descriptors: Record<string, { path: string } | null>
  /**
   * Descriptors by path, with everything they include merged in (the controller merges each once);
   * null if it can't be had.
   */
  descriptorsByPath: Record<string, Erc7730Descriptor | null>
  /** `{chainId}:{address}` -> the singleton behind a proxy, or null if it isn't one. */
  safeSingletons: Record<string, string | null>
}

export const EMPTY_ERC7730_KNOWN: Erc7730Known = {
  contractDescriptors: {},
  eip712Descriptors: {},
  descriptorsByPath: {},
  safeSingletons: {}
}

/**
 * One traversal, two views. Walking a call decides what it can from `known` and records what it
 * still needs - so planning and resolving are the same code and cannot disagree about what a call
 * requires.
 */
export type Erc7730Resolution = {
  descriptor: Erc7730ResolvedDescriptor | null
  wants: Erc7730Want[]
}

export type Erc7730Primitive = string | number | boolean | null

export type Erc7730VisibleRule =
  | 'always'
  | 'never'
  | 'optional'
  | {
      ifNotIn?: Erc7730Primitive[]
      /** The field is hidden, and the descriptor applies only if its value is one of these */
      mustMatch?: Erc7730Primitive[]
      /** Another name for `mustMatch` */
      mustBe?: Erc7730Primitive[]
    }

export type Erc7730MapReference = {
  map: string
  keyPath: string
}

export type Erc7730Field = {
  path?: string
  value?: Erc7730Primitive
  visible?: Erc7730VisibleRule
  label?: string
  format?: string
  separator?: string
  params?: Record<string, unknown>
  fields?: Erc7730Field[]
  $ref?: string
  /**
   * ERC-7730 v2 `encryption` block. It tells that the field value is a ciphertext handle
   * (e.g. an FHEVM `bytes32`) and not the real value, so the wallet cannot read or format it.
   */
  encryption?: {
    scheme?: string
    plaintextType?: string
    /** The text to show in place of the value that the wallet cannot decrypt */
    fallbackLabel?: string
  }
}

export type Erc7730DisplayFormat = {
  $id?: string
  intent?: string
  interpolatedIntent?: string
  fields?: Erc7730Field[]
}

export type Erc7730Descriptor = {
  $schema?: string
  includes?: string | string[]
  context?: Record<string, unknown>
  metadata?: Record<string, unknown>
  display?: {
    definitions?: Record<string, Erc7730Field>
    formats?: Record<string, Erc7730DisplayFormat>
  }
}

export type Erc7730ResolvedDescriptor = {
  descriptor: Erc7730Descriptor
  path?: string
  /**
   * The calls this one only wraps, when the wrapper itself is not worth showing - the batch inside
   * a Safe `execTransaction`, for example. When present, these are rendered instead of the call.
   */
  innerCalls?: Call[]
  /** The descriptor of each entry of `innerCalls`, by its index in that array */
  innerCallDescriptors?: Record<number, Erc7730ResolvedDescriptor>
  /**
   * The descriptor of each call embedded in this one through a `format: 'calldata'` field, keyed by
   * `eip155:{chainId}:{address}`. Flat across every nesting level, so an embedded call is described
   * by its own contract's descriptor instead of by the descriptor of the call that carries it.
   */
  nestedCallDescriptors?: Record<string, Erc7730ResolvedDescriptor>
}

export type Erc7730CallDescriptors = Record<number, Erc7730ResolvedDescriptor>

export type Erc7730CalldataIndex = Record<string, string>

/**
 * `eip155:{chainId}:{verifyingContract}` -> the paths of the descriptors with typed message formats
 * for the contract. The format for a message is found by its primary type and encoded type hash
 */
export type Erc7730Eip712Index = Record<string, string[]>

export type Erc7730TypedDataTypes = Record<string, Array<{ name: string; type: string }>>

/** The indexes of an ERC-7730 registry: what tells which descriptor to load */
export type Erc7730RegistryIndexes = {
  /** `eip155:{chainId}:{address}` -> the path of the contract's descriptor */
  calldataIndex: Erc7730CalldataIndex
  /** `eip155:{chainId}:{verifyingContract}` -> the paths of the candidate descriptors */
  eip712Index: Erc7730Eip712Index
  /**
   * Path -> the paths of the descriptors it includes, for each descriptor that includes any. The
   * wallet reads includes only from here: a descriptor's own `includes` are relative paths, which
   * the registry script resolves to these
   */
  includes: Record<string, string[]>
}

/**
 * The ERC-7730 data descriptors are looked up in - the bundled one is `BUNDLED_ERC7730_REGISTRY`
 * (`consts/erc7730`). Descriptors are known by their path in the upstream registry (e.g.
 * `registry/safe/calldata-Safe-1.4.1.json`). Everything is loaded only when it is needed, as the
 * bundled descriptors are a few MB and most of them are never used
 */
export type Erc7730Registry = {
  loadIndexes: () => Promise<Erc7730RegistryIndexes>
  /**
   * The descriptor at a path, as its file has it (validated only when it is used), or undefined if
   * the registry has no descriptor at that path. Rejects if it could not be loaded
   */
  loadDescriptor: (path: string) => Promise<unknown>
}
