import { getTypedData, wrapStandard } from '../signMessage/signMessage'
import { getUserOpHash } from '../userOperation/userOperation'
import { UserOpSigningData, UserOpSigningDataParams } from './types'

/**
 * The standard way to sign a userOp, which smart accounts validate: the userOp hash
 * as the AmbireOperation typed data of the account, wrapped in standard mode
 */
export function getStandardUserOpSigningData(
  chainId: bigint,
  { userOp, accountOp }: Pick<UserOpSigningDataParams, 'userOp' | 'accountOp'>
): UserOpSigningData {
  return {
    typedData: getTypedData(chainId, accountOp.accountAddr, getUserOpHash(userOp, chainId)),
    wrapSignature: wrapStandard
  }
}
