import { BICONOMY, PIMLICO } from '../../consts/bundlers'
import { AMBIRE_ACCOUNT_FACTORY } from '../../consts/deploy'
import { networks } from '../../consts/networks'
import { Account, AccountStates } from '../../interfaces/account'
import { Network } from '../../interfaces/network'
import { getBaseAccount } from '../../libs/account/getBaseAccount'
import { getAccountState } from '../../libs/accountState/accountState'
import { getRpcProvider } from '../provider'
import { BundlerSwitcher } from './bundlerSwitcher'
import { DevBundlerSwitcher } from './DevBundlerSwitcher'

const base = networks.find((n) => n.chainId === 8453n)!
const avalanche = networks.find((n) => n.chainId === 43114n)!

const smartAccDeployed: Account = {
  addr: '0x8E5F6c1F0b134657A546932C3eC9169E1633a39b',
  initialPrivileges: [
    [
      '0xBd84Cc40a5b5197B5B61919c22A55e1c46d2A3bb',
      '0x0000000000000000000000000000000000000000000000000000000000000002'
    ]
  ],
  creation: {
    factoryAddr: AMBIRE_ACCOUNT_FACTORY,
    bytecode:
      '0x7f00000000000000000000000000000000000000000000000000000000000000027ff33cc417366b7e38d2706a67ab46f85465661c28b864b521441180d15df82251553d602d80604d3d3981f3363d3d373d3d3d363d731cde6a53e9a411eaaf9d11e3e8c653a3e379d5355af43d82803e903d91602b57fd5bf3',
    salt: '0x0000000000000000000000000000000000000000000000000000000000000000'
  },
  associatedKeys: ['0xBd84Cc40a5b5197B5B61919c22A55e1c46d2A3bb'],
  preferences: {
    label: 'test',
    pfp: '0x8E5F6c1F0b134657A546932C3eC9169E1633a39b'
  }
}
const providers = Object.fromEntries(
  networks.map((network) => [
    network.chainId,
    getRpcProvider(network.rpcUrls, network.chainId, network.selectedRpcUrl)
  ])
)
const getAccountsInfo = async (accounts: Account[]): Promise<AccountStates> => {
  const result = await Promise.all(
    networks.map((network) =>
      getAccountState(providers[network.chainId.toString()], network, accounts, [])
    )
  )
  const states = accounts.map((acc: Account, accIndex: number) => {
    return [
      acc.addr,
      Object.fromEntries(
        networks.map((network: Network, netIndex: number) => {
          return [network.chainId, result[netIndex]![accIndex]]
        })
      )
    ]
  })
  return Object.fromEntries(states)
}

describe('bundler switcher: switch cases', () => {
  // no bundlers to switch to atm
  it.skip('should switch when sign account op is in a ready to sign state and there are extra bundlers to switch to', async () => {
    const accountStates = await getAccountsInfo([smartAccDeployed])
    const accountState = accountStates[smartAccDeployed.addr]![base.chainId.toString()]!
    const baseAcc = getBaseAccount(smartAccDeployed, accountState, base, true, true)
    const switcher = new BundlerSwitcher(base, () => {
      return false
    })
    expect(switcher.hasControllerForbiddenUpdates()).toBe(false)
    expect(switcher.canSwitch(baseAcc)).toBe(true)
  })
})

describe('bundler switcher: no switch cases', () => {
  it.skip('should not switch when sign account op is in a signing state', async () => {
    const accountStates = await getAccountsInfo([smartAccDeployed])
    const accountState = accountStates[smartAccDeployed.addr]![base.chainId.toString()]!
    const baseAcc = getBaseAccount(smartAccDeployed, accountState, base, true, true)
    const switcher = new BundlerSwitcher(base, () => {
      return true
    })
    expect(switcher.hasControllerForbiddenUpdates()).toBe(true)
    expect(switcher.canSwitch(baseAcc)).toBe(false)
  })
  it.skip('should not switch when there is no extra bundler to switch to', async () => {
    const accountStates = await getAccountsInfo([smartAccDeployed])
    const accountState = accountStates[smartAccDeployed.addr]![base.chainId.toString()]!
    const baseAcc = getBaseAccount(smartAccDeployed, accountState, base, true, true)
    const switcher = new BundlerSwitcher(avalanche, () => {
      return false
    })
    expect(switcher.hasControllerForbiddenUpdates()).toBe(false)
    expect(switcher.canSwitch(baseAcc)).toBe(false)
  })
  it.skip('should not switch when there is no available bundler to switch to', async () => {
    const accountStates = await getAccountsInfo([smartAccDeployed])
    const accountState = accountStates[smartAccDeployed.addr]![base.chainId.toString()]!
    const baseAcc = getBaseAccount(smartAccDeployed, accountState, base, true, true)
    const switcher = new DevBundlerSwitcher(
      base,
      () => {
        return false
      },
      true
    )
    expect(switcher.hasControllerForbiddenUpdates()).toBe(false)
    expect(switcher.canSwitch(baseAcc)).toBe(false)
  })
  it.skip('should switch on an estimation error if there is a bundler available', async () => {
    const accountStates = await getAccountsInfo([smartAccDeployed])
    const accountState = accountStates[smartAccDeployed.addr]![base.chainId.toString()]!
    const baseAcc = getBaseAccount(smartAccDeployed, accountState, base, true, true)
    const switcher = new DevBundlerSwitcher(base, () => {
      return false
    })
    expect(switcher.hasControllerForbiddenUpdates()).toBe(false)
    expect(switcher.canSwitch(baseAcc)).toBe(true)
  })
})

describe('bundler switcher: running out of bundlers', () => {
  const baseWithTwoBundlers: Network = {
    ...base,
    erc4337: { ...base.erc4337, bundlers: [PIMLICO, BICONOMY], defaultBundler: PIMLICO }
  }
  const noUpdatesForbidden = () => false

  it('throws a clear error when every bundler was already used', () => {
    const switcher = new BundlerSwitcher(baseWithTwoBundlers, noUpdatesForbidden)
    switcher.switch()

    expect(() => switcher.switch()).toThrow('no available bundlers to switch')
  })
  it('starts over from the first bundler on a force switch after every bundler was used', () => {
    const switcher = new BundlerSwitcher(baseWithTwoBundlers, noUpdatesForbidden)
    switcher.switch()

    expect(switcher.forceSwitch().getName()).toBe(PIMLICO)
    expect(switcher.canSwitch()).toBe(true)
  })
  it('keeps the current bundler on a force switch when the network has no bundler support', () => {
    const noBundlerSupport: Network = {
      ...base,
      erc4337: { ...base.erc4337, hasBundlerSupport: false }
    }
    const switcher = new BundlerSwitcher(noBundlerSupport, noUpdatesForbidden)
    const currentBundler = switcher.getBundler()

    expect(switcher.forceSwitch()).toBe(currentBundler)
  })
})
