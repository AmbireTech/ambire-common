import { Hex } from '../interfaces/hex'

/**
 * ERC-5564 scheme 1: secp256k1 with view tags. The only scheme this wallet reads or writes.
 * https://eips.ethereum.org/EIPS/eip-5564
 */
export const STEALTH_SCHEME_ID = 1n

/**
 * The canonical ERC-5564 Announcer. A CREATE2 singleton, so it has the same address on every
 * chain it is deployed on. Senders log a stealth payment here, and recipients scan its logs.
 */
export const ERC5564_ANNOUNCER_ADDRESS: Hex = '0x55649E01B5Df198D18D95b5cc5051630cfD45564'

/**
 * The canonical ERC-6538 Registry. A CREATE2 singleton, so it has the same address on every chain
 * it is deployed on. Maps an account to its stealth meta-address, keyed by `msg.sender`, so a
 * smart account registers its own meta-address with a plain call.
 * https://eips.ethereum.org/EIPS/eip-6538
 */
export const ERC6538_REGISTRY_ADDRESS: Hex = '0x6538E6bf4B0eBd30A8Ea093027Ac2422ce5d6538'

/** The token ERC-5564 puts in an announcement's metadata for a native token transfer. */
export const STEALTH_NATIVE_TOKEN_ADDRESS: Hex = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'

/** The function selector ERC-5564 puts in an announcement's metadata for a native token transfer. */
export const STEALTH_NATIVE_TRANSFER_SELECTOR: Hex = '0xeeeeeeee'

/**
 * The branch of the phrase's key tree that holds the stealth keys. Hardened all the way down, so
 * neither key can reach the account keys at `m/44'/60'/0'/0/*`. The same paths as kohaku-cli
 * (`STEALTH_SPENDING_PATH`, `STEALTH_VIEWING_PATH`), so one phrase finds the same payments in both.
 */
export const STEALTH_KEY_ROOT_PATH = "m/44'/60'/0'/5564'/1'"

/** The spending key: the only key that can move funds out of a stealth address. */
export const STEALTH_SPENDING_KEY_PATH = `${STEALTH_KEY_ROOT_PATH}/0'`

/**
 * The viewing key: finds the payments to the meta-address, but can't move them. Whoever holds it
 * can see which payments are the user's, so it is as private as the payment history.
 */
export const STEALTH_VIEWING_KEY_PATH = `${STEALTH_KEY_ROOT_PATH}/1'`
