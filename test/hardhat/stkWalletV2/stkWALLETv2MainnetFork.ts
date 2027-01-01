import '@nomicfoundation/hardhat-chai-matchers'

import { expect } from 'chai'
import { MaxUint256, parseEther, solidityPackedKeccak256, toBeHex } from 'ethers'
import { ethers, network } from 'hardhat'

import { DAY } from './setup'

// Validates stkWALLET v2 and the migrator against the contracts deployed on Ethereum mainnet (xWALLET, legacy stkWALLET,
// WALLET and its supply controller with xWALLET's live vesting).
// Needs network access, so it only runs with MAINNET_FORK=1 (optionally MAINNET_FORK_RPC_URL / MAINNET_FORK_BLOCK)
const describeFork = process.env.MAINNET_FORK ? describe : describe.skip

const RPC_URL = process.env.MAINNET_FORK_RPC_URL || 'https://invictus.ambire.com/ethereum'
const FORK_BLOCK = Number(process.env.MAINNET_FORK_BLOCK || 26735714)

const WALLET_ADDRESS = '0x88800092fF476844f74dC2FC427974BBee2794Ae'
const XWALLET_ADDRESS = '0x47Cd7E91C3CBaAF266369fe8518345fc4FC12935'
const LEGACY_STKWALLET_ADDRESS = '0xE575cC6EC0B5d176127ac61aD2D3d9d19d1aa4a0'
const GOVERNANCE_ADDRESS = '0xFDE6d7303868fD2046c15263C9268618092664d1'
// storage slot of WALLETToken.balances
const WALLET_BALANCES_SLOT = 1

describeFork('stkWALLET v2 migrator on a mainnet fork', function () {
  this.timeout(300_000)

  let user: any
  let governance: any
  let wallet: any
  let xWallet: any
  let legacyStkWallet: any
  let pool: any
  let migrator: any
  let rageReceivedBefore: bigint

  before(async () => {
    await network.provider.request({
      method: 'hardhat_reset',
      params: [{ forking: { jsonRpcUrl: RPC_URL, blockNumber: FORK_BLOCK } }]
    })
    const [firstSigner] = await ethers.getSigners()
    if (!firstSigner) throw new Error('no signers')
    user = firstSigner

    await network.provider.request({
      method: 'hardhat_impersonateAccount',
      params: [GOVERNANCE_ADDRESS]
    })
    await network.provider.send('hardhat_setBalance', [
      GOVERNANCE_ADDRESS,
      toBeHex(parseEther('10'))
    ])
    governance = await ethers.getSigner(GOVERNANCE_ADDRESS)

    // give the user 10k $WALLET
    await network.provider.send('hardhat_setStorageAt', [
      WALLET_ADDRESS,
      solidityPackedKeccak256(['uint256', 'uint256'], [user.address, WALLET_BALANCES_SLOT]),
      toBeHex(parseEther('10000'), 32)
    ])

    wallet = await ethers.getContractAt('WALLETToken', WALLET_ADDRESS)
    xWallet = await ethers.getContractAt(
      'contracts/WALLET/xWALLET.sol:StakingPool',
      XWALLET_ADDRESS
    )
    legacyStkWallet = await ethers.getContractAt('stkWALLET', LEGACY_STKWALLET_ADDRESS)
    expect(await wallet.balanceOf(user.address)).eq(parseEther('10000'))
    expect(await xWallet.governance()).eq(GOVERNANCE_ADDRESS)

    pool = await (
      await ethers.getContractFactory('stkWALLETv2')
    ).deploy(WALLET_ADDRESS, GOVERNANCE_ADDRESS, 30 * DAY, 500)
    migrator = await (
      await ethers.getContractFactory('stkWALLETv2Migrator')
    ).deploy(
      XWALLET_ADDRESS,
      LEGACY_STKWALLET_ADDRESS,
      pool.target,
      GOVERNANCE_ADDRESS,
      30 * DAY,
      60 * DAY,
      200
    )

    rageReceivedBefore = await xWallet.rageReceivedPromilles()
    await xWallet.connect(governance).setGovernance(migrator.target)
  })

  after(async () => {
    // back to the local network for the other test files
    await network.provider.request({ method: 'hardhat_reset', params: [] })
  })

  it('the deployed xWALLET vesting is live, so migrations mint its incentive', async () => {
    const supplyController: any = await ethers.getContractAt(
      'WALLETSupplyController',
      await wallet.supplyController()
    )
    expect(
      await supplyController.mintableVesting(
        XWALLET_ADDRESS,
        await xWallet.vestingEnd(),
        await xWallet.vestingAmountPerSec()
      )
    ).gt(0)
  })

  it('xWALLET -> stkWALLET v2', async () => {
    await wallet.connect(user).approve(XWALLET_ADDRESS, parseEther('1000'))
    await xWallet.connect(user).enter(parseEther('1000'))
    const shares: bigint = await xWallet.balanceOf(user.address)
    const valueBefore = (shares * (await xWallet.shareValue())) / 10n ** 18n
    // the rage leave penalty would cost this much without the migrator
    expect(rageReceivedBefore).lt(1000)

    await xWallet.connect(user).approve(migrator.target, shares)
    await expect(migrator.connect(user).migrateXWallet(shares, false)).to.emit(
      migrator,
      'LogMigrate'
    )

    const migrated = await pool.balanceOf(user.address)
    // full value, plus the incentive vested in the meantime
    expect(migrated).gte(valueBefore)
    expect(migrated).closeTo(valueBefore, parseEther('0.01'))
    expect(await xWallet.balanceOf(user.address)).eq(0)
    expect(await xWallet.rageReceivedPromilles()).eq(rageReceivedBefore)
    expect(await wallet.balanceOf(migrator.target)).eq(0)
  })

  it('legacy stkWALLET -> xWALLET -> stkWALLET v2', async () => {
    await wallet.connect(user).approve(XWALLET_ADDRESS, parseEther('1000'))
    await xWallet.connect(user).enter(parseEther('1000'))
    const shares: bigint = await xWallet.balanceOf(user.address)
    await xWallet.connect(user).approve(LEGACY_STKWALLET_ADDRESS, shares)
    await legacyStkWallet.connect(user).wrap(shares)
    expect(await legacyStkWallet.shares(user.address)).eq(shares)

    const legacyXWalletBefore = await xWallet.balanceOf(LEGACY_STKWALLET_ADDRESS)
    const legacyBalance = await legacyStkWallet.balanceOf(user.address)
    const poolBefore = await pool.balanceOf(user.address)

    await legacyStkWallet.connect(user).approve(migrator.target, MaxUint256)
    await expect(migrator.connect(user).migrateStkWallet(MaxUint256, false)).to.emit(
      migrator,
      'LogMigrate'
    )

    expect(await legacyStkWallet.shares(user.address)).eq(0)
    // only the user's xWALLET left the legacy wrapper, the other holders are untouched
    expect(legacyXWalletBefore - (await xWallet.balanceOf(LEGACY_STKWALLET_ADDRESS))).eq(shares)
    const migrated = (await pool.balanceOf(user.address)) - poolBefore
    expect(migrated).gte(legacyBalance)
    expect(migrated).closeTo(legacyBalance, parseEther('0.01'))
    expect(await xWallet.rageReceivedPromilles()).eq(rageReceivedBefore)
    expect(await xWallet.balanceOf(migrator.target)).eq(0)
    expect(await wallet.balanceOf(migrator.target)).eq(0)
  })

  it('governance keeps control of xWALLET and the legacy stkWALLET through the migrator', async () => {
    await migrator
      .connect(governance)
      .call(
        LEGACY_STKWALLET_ADDRESS,
        legacyStkWallet.interface.encodeFunctionData('setDeprecated', [true])
      )
    expect(await legacyStkWallet.symbol()).eq('stkWALLETLegacy')

    await migrator
      .connect(governance)
      .call(
        XWALLET_ADDRESS,
        xWallet.interface.encodeFunctionData('setGovernance', [GOVERNANCE_ADDRESS])
      )
    expect(await xWallet.governance()).eq(GOVERNANCE_ADDRESS)
  })
})
