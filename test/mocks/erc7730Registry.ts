import { Erc7730Registry } from '../../src/libs/humanizer/erc7730/types'

/**
 * A registry for tests that don't test ERC-7730 humanization. It has no descriptors, so the
 * humanizer falls back to the built-in humanization the way it does for a transaction without one.
 *
 * Use it instead of the bundled registry, whose descriptors would change the humanization of any
 * real contract the test calls - and with it the test - whenever the registry is refreshed.
 */
export const EMPTY_ERC7730_REGISTRY: Erc7730Registry = {
  calldataIndex: {},
  eip712Index: {},
  descriptors: {}
}

/**
 * The registry with the supported `$schema` declared on every descriptor that declares none, so
 * that test descriptors don't each have to. A descriptor's own `$schema` is kept
 */
export const declareSupportedSchema = (registry: Erc7730Registry): Erc7730Registry => ({
  ...registry,
  descriptors: Object.fromEntries(
    Object.entries(registry.descriptors).map(([path, descriptor]) => [
      path,
      descriptor && typeof descriptor === 'object'
        ? { $schema: '../../specs/erc7730-v2.schema.json', ...descriptor }
        : descriptor
    ])
  )
})

/**
 * What the ERC-7730 mocks of a controller test read. A test mocks `consts/erc7730` to return
 * `registry` as the bundled one, and mocks `loadSafeSingletons` to wait for `safeReads` and find
 * no Safe, so that nothing is read from the chain
 */
export const erc7730TestState: { registry: Erc7730Registry; safeReads: Promise<void> } = {
  registry: EMPTY_ERC7730_REGISTRY,
  safeReads: Promise.resolve()
}

/** Holds the reads of the Safe singletons, and with them the humanization, until released */
export const holdSafeReads = () => {
  let release = () => {}
  erc7730TestState.safeReads = new Promise<void>((resolve) => {
    release = resolve
  })

  return () => release()
}
