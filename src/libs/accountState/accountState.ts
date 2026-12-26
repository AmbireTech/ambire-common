import { concat, isAddress, ZeroAddress } from 'ethers'

import AmbireAccountState from '../../../contracts/compiled/AmbireAccountState.json'
import { ProviderError } from '../../classes/ProviderError'
import { EIP_7702_DELEGATION_PREFIX, eip7702AmbireContracts } from '../../consts/7702'
import { EIP_7702_METAMASK, ERC_4337_ENTRYPOINT, MAX_UINT256 } from '../../consts/deploy'
import { Account, AccountOnchainState } from '../../interfaces/account'
import { Key } from '../../interfaces/keystore'
import { Network } from '../../interfaces/network'
import { RPCProvider } from '../../interfaces/provider'
import { getPendingBlockTagIfSupported } from '../../utils/getBlockTag'
import { withTimeout } from '../../utils/with-timeout'
import { has7702 } from '../7702/7702'
import { getAccountDeployParams, isSmartAccount } from '../account/account'
import { fromDescriptor } from '../deployless/deployless'
import { RPC_HARDCODED_ERRORS } from '../errorDecoder/handlers/rpc'

/**
 * How long to wait for the nonces and codes of the EOAs. The deployless call has a
 * timeout of its own, but these requests don't, so an RPC that answers the call but
 * not them would keep the whole account state waiting for the ethers request timeout
 * (5 minutes). Matches the deployless timeout for custom RPCs.
 */
export const EOA_REQUESTS_TIMEOUT_MS = 20000

const hasAmbireDelegation = (code?: string) => {
  if (!code) return false

  let hasCode = false
  for (let i = 0; i < eip7702AmbireContracts.length; i++) {
    hasCode = code === concat([EIP_7702_DELEGATION_PREFIX, eip7702AmbireContracts[i]!])
    if (hasCode) break
  }
  return hasCode
}

/**
 * The singleton an undeployed Safe will be deployed with. Incomplete Safe creation
 * data stores '0x' placeholders, so fall back to the zero address to keep the call encodable
 */
const getSafeSingletonParam = (account: Account) => {
  const singleton = account.safeCreation?.singleton
  return singleton && isAddress(singleton) ? singleton : ZeroAddress
}

export async function getAccountState(
  provider: RPCProvider,
  network: Network,
  accounts: Account[],
  keys: Key[],
  blockTag: string | number = 'latest'
): Promise<AccountOnchainState[]> {
  const deploylessAccountState = fromDescriptor(
    provider,
    AmbireAccountState,
    !network.rpcNoStateOverride
  )

  const args = accounts.map((account) => {
    const associatedKeys = !account.associatedKeys.includes(ERC_4337_ENTRYPOINT)
      ? [...account.associatedKeys, ERC_4337_ENTRYPOINT]
      : account.associatedKeys

    return [
      account.addr,
      associatedKeys,
      ...(account.creation == null
        ? ['0x0000000000000000000000000000000000000000', '0x']
        : getAccountDeployParams(account)),
      ERC_4337_ENTRYPOINT,
      !!account.safeCreation,
      getSafeSingletonParam(account)
    ]
  })

  async function getEOAsNonce(eoaAccounts: any[]): Promise<{ [addr: string]: number }> {
    const nonces: any = await Promise.all(
      eoaAccounts.map((addr: string) => provider.getTransactionCount(addr))
    )
    return Object.assign(
      {},
      ...eoaAccounts.map((addr: string, index: string | number) => ({
        [addr]: BigInt(nonces[index])
      }))
    )
  }

  async function getEOAsCode(eoaAccounts: any[]): Promise<{ [addr: string]: string }> {
    // if the network doesn't support 7702, don't search for codes on it
    if (!has7702(network)) {
      return Object.assign(
        {},
        ...eoaAccounts.map((addr: string) => ({
          [addr]: null
        }))
      )
    }

    const codes: any = await Promise.all(eoaAccounts.map((addr: string) => provider.getCode(addr)))
    return Object.assign(
      {},
      ...eoaAccounts.map((addr: string, index: string | number) => ({
        [addr]: codes[index]
      }))
    )
  }

  const callBlockTag = blockTag === 'pending' ? getPendingBlockTagIfSupported(network) : blockTag

  /** What the account state contract returns for basic accounts, read without calling it */
  async function getEOAsStateWithoutContract() {
    const [currentBlock, balances, codes] = await Promise.all([
      provider.getBlockNumber(),
      Promise.all(accounts.map(({ addr }) => provider.getBalance(addr, callBlockTag))),
      Promise.all(accounts.map(({ addr }) => provider.getCode(addr, callBlockTag)))
    ])

    return accounts.map(({ associatedKeys }, index) => ({
      isDeployed: codes[index] !== '0x',
      associatedKeys,
      isV2: false,
      balance: balances[index],
      isEOA: true,
      // the contract returns this when it can't read the nonce from the entry point
      erc4337Nonce: MAX_UINT256,
      isErc4337Enabled: true,
      currentBlock: BigInt(currentBlock),
      threshold: 0n,
      safeVersion: ''
    }))
  }

  const eoas = accounts.filter((account) => !isSmartAccount(account)).map((account) => account.addr)
  // Without 7702 an EOA can't use ERC-4337, so regular requests can read all of its state
  const canReadWithoutContract = eoas.length === accounts.length && !has7702(network)
  const [accountStateResult, eoaNonces, eoaCodes] = await Promise.all([
    deploylessAccountState
      .call('getAccountsState', [args], { blockTag: callBlockTag })
      .catch((e) => {
        if (!canReadWithoutContract) throw e

        // Some networks can't execute the contract, e.g. zkSync chains without an EVM emulator
        console.warn(`Account state call failed on ${network.name}, using regular requests`, e)
        return withTimeout(getEOAsStateWithoutContract, {
          timeoutMs: EOA_REQUESTS_TIMEOUT_MS,
          message: RPC_HARDCODED_ERRORS.rpcTimeout
        }).catch((error) => {
          throw new ProviderError({
            originalError: error,
            providerUrl: provider._getConnection()?.url
          })
        })
      }),
    withTimeout(() => getEOAsNonce(eoas), {
      timeoutMs: EOA_REQUESTS_TIMEOUT_MS,
      message: RPC_HARDCODED_ERRORS.rpcTimeout
    }).catch((e) => {
      throw new ProviderError({ originalError: e, providerUrl: provider._getConnection()?.url })
    }),
    withTimeout(() => getEOAsCode(eoas), {
      timeoutMs: EOA_REQUESTS_TIMEOUT_MS,
      message: RPC_HARDCODED_ERRORS.rpcTimeout
    }).catch((e) => {
      throw new ProviderError({ originalError: e, providerUrl: provider._getConnection()?.url })
    })
  ])

  const result: AccountOnchainState[] = accountStateResult.map((accResult: any, index: number) => {
    const account = accounts[index]!
    const associatedKeys = accResult.associatedKeys.filter((k: string) => k !== ERC_4337_ENTRYPOINT)

    // an EOA is smarter if it either:
    // - has an active authorization
    // - has an active AMBIRE delegation
    const delegatedContract =
      eoaCodes[account.addr] && eoaCodes[account.addr]!.startsWith(EIP_7702_DELEGATION_PREFIX)
        ? `0x${eoaCodes[account.addr]!.substring(8)}`
        : null
    const isSmarterEoa = accResult.isEOA && hasAmbireDelegation(eoaCodes[account.addr])

    let delegatedContractName = null

    if (delegatedContract) {
      if (
        eip7702AmbireContracts
          .map((c) => c.toLowerCase())
          .indexOf(delegatedContract.toLowerCase()) !== -1
      ) {
        delegatedContractName = 'AMBIRE'
      } else if (delegatedContract.toLowerCase() === EIP_7702_METAMASK.toLowerCase()) {
        delegatedContractName = 'METAMASK'
      } else {
        delegatedContractName = 'UNKNOWN'
      }
    }

    return {
      accountAddr: account.addr,
      eoaNonce: accResult.isEOA ? eoaNonces[account.addr] : null,
      nonce: !isSmartAccount(account) && !isSmarterEoa ? eoaNonces[account.addr] : accResult.nonce,
      erc4337Nonce: accResult.erc4337Nonce,
      isDeployed: accResult.isDeployed,
      associatedKeys,
      importedAccountKeys: keys.filter((key) => associatedKeys.includes(key.addr)),
      isV2: accResult.isV2,
      balance: accResult.balance,
      isEOA: accResult.isEOA,
      isErc4337Enabled: accResult.isErc4337Enabled,
      currentBlock: accResult.currentBlock,
      isSmarterEoa,
      delegatedContract,
      delegatedContractName,
      threshold: Number(accResult.threshold),
      safeVersion: accResult.safeVersion || null,
      updatedAt: Date.now()
    }
  })

  return result
}
