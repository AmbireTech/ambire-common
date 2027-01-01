import { parseEther } from 'ethers'
import { ethers, network } from 'hardhat'

export const DAY = 24 * 60 * 60
export const INITIAL_BALANCE = parseEther('1000000')
// stkWALLET v2 constructor defaults used by the tests
export const TIME_TO_UNBOND = 30 * DAY
export const RAGE_RECEIVED_PROMILLES = 500n

export async function latestTimestamp(): Promise<number> {
  const block = await ethers.provider.getBlock('latest')
  if (!block) throw new Error('no latest block')
  return block.timestamp
}

export async function increaseTime(seconds: number) {
  await network.provider.send('evm_increaseTime', [seconds])
  await network.provider.send('evm_mine')
}

/** Makes the next transaction get mined exactly at `timestamp` */
export async function setNextTimestamp(timestamp: number) {
  await network.provider.send('evm_setNextBlockTimestamp', [timestamp])
}

/**
 * Deploys the whole local $WALLET staking setup, using the same sources as the mainnet contracts:
 * WALLETToken, WALLETSupplyController, xWALLET (legacy pool), stkWALLET (legacy wrapper) and the new stkWALLET v2
 */
export async function deployStaking() {
  const [deployer, governance, alice, bob, mallory] = await ethers.getSigners()
  if (!deployer || !governance || !alice || !bob || !mallory) throw new Error('not enough signers')

  // The deployer is the supply controller at first so it can mint the test balances
  const wallet: any = await (
    await ethers.getContractFactory('WALLETToken')
  ).deploy(deployer.address)
  for (const user of [alice, bob, mallory]) await wallet.mint(user.address, INITIAL_BALANCE)
  const supplyController: any = await (
    await ethers.getContractFactory('WALLETSupplyController')
  ).deploy(wallet.target, governance.address)
  await wallet.changeSupplyController(supplyController.target)

  const xWallet: any = await (
    await ethers.getContractFactory('contracts/WALLET/xWALLET.sol:StakingPool')
  ).deploy(wallet.target, governance.address)
  const legacyStkWallet: any = await (
    await ethers.getContractFactory('stkWALLET')
  ).deploy(wallet.target, xWallet.target)
  const pool: any = await (
    await ethers.getContractFactory('stkWALLETv2')
  ).deploy(wallet.target, governance.address, TIME_TO_UNBOND, RAGE_RECEIVED_PROMILLES)

  return {
    deployer,
    governance,
    alice,
    bob,
    mallory,
    wallet,
    supplyController,
    xWallet,
    legacyStkWallet,
    pool
  }
}

/**
 * Creates a vesting entry for `recipient` in the supply controller, starting now.
 * The recipient pool must then point to it with setVestingParams(end, amountPerSecond)
 */
export async function setVesting(
  supplyController: any,
  governance: any,
  recipient: string,
  duration: number,
  amountPerSecond: bigint
) {
  const start = await latestTimestamp()
  const end = start + duration
  await supplyController.connect(governance).setVesting(recipient, start, end, amountPerSecond)
  return { start, end }
}
