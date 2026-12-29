import '@nomicfoundation/hardhat-chai-matchers'

import { expect } from 'chai'
import { MaxUint256, parseEther, ZeroAddress } from 'ethers'
import { ethers } from 'hardhat'

import { DAY, deployStaking, increaseTime, setNextTimestamp, setVesting } from './setup'

const GRACE_PERIOD = 30 * DAY
const BURN_RAMP = 60 * DAY
const MAX_PROMILLES_TO_BURN = 200n
// xWALLET's hardcoded default
const XWALLET_RAGE_RECEIVED = 700n

describe('stkWALLET v2 migrator', () => {
  let s: Awaited<ReturnType<typeof deployStaking>>
  let migrator: any

  async function deployMigrator(overrides: Partial<Record<string, any>> = {}) {
    const args = {
      xWallet: s.xWallet.target,
      legacyStkWallet: s.legacyStkWallet.target,
      pool: s.pool.target,
      governance: s.governance.address,
      gracePeriod: GRACE_PERIOD,
      burnRamp: BURN_RAMP,
      maxBurn: MAX_PROMILLES_TO_BURN,
      ...overrides
    }
    return (await ethers.getContractFactory('stkWALLETv2Migrator')).deploy(
      args.xWallet,
      args.legacyStkWallet,
      args.pool,
      args.governance,
      args.gracePeriod,
      args.burnRamp,
      args.maxBurn
    )
  }

  async function enterXWallet(user: any, amount: bigint) {
    await s.wallet.connect(user).approve(s.xWallet.target, amount)
    await s.xWallet.connect(user).enter(amount)
    return s.xWallet.balanceOf(user.address)
  }

  async function wrapIntoLegacyStkWallet(user: any, amount: bigint) {
    const shares = await enterXWallet(user, amount)
    await s.xWallet.connect(user).approve(s.legacyStkWallet.target, shares)
    await s.legacyStkWallet.connect(user).wrap(shares)
    return shares
  }

  // The $WALLET that xWALLET.rageLeave pays for `shares` at 100%, when no vesting is pending
  async function xWalletValueOf(shares: bigint) {
    return (shares * (await s.wallet.balanceOf(s.xWallet.target))) / (await s.xWallet.totalSupply())
  }

  beforeEach(async () => {
    s = await deployStaking()
    migrator = await deployMigrator()
    await s.xWallet.connect(s.governance).setGovernance(migrator.target)

    // bob is a long-time staker, then xWALLET earns rewards so a share is worth 4/3 $WALLET
    await enterXWallet(s.bob, parseEther('3000'))
    await s.wallet.connect(s.mallory).transfer(s.xWallet.target, parseEther('1000'))
  })

  describe('constructor', () => {
    it('sets the immutables', async () => {
      expect(await migrator.actualGovernance()).eq(s.governance.address)
      expect(await migrator.WALLET()).eq(s.wallet.target)
      expect(await migrator.xWALLET()).eq(s.xWallet.target)
      expect(await migrator.legacyStkWALLET()).eq(s.legacyStkWallet.target)
      expect(await migrator.newPool()).eq(s.pool.target)
      expect((await migrator.deadline()) - (await migrator.gracePeriodEnd())).eq(BURN_RAMP)
      expect(await migrator.maxPromillesToBurn()).eq(MAX_PROMILLES_TO_BURN)
      expect(await migrator.currentPromillesToBurn()).eq(0)
    })

    it('rejects invalid params', async () => {
      await expect(deployMigrator({ governance: ZeroAddress })).to.be.revertedWith(
        'INVALID_GOVERNANCE'
      )
      await expect(deployMigrator({ maxBurn: 1001 })).to.be.revertedWith('BURN_TOO_LARGE')
      // a stkWALLET v2 pool for another token
      const otherToken: any = await (
        await ethers.getContractFactory('WALLETToken')
      ).deploy(s.deployer.address)
      const otherPool: any = await (
        await ethers.getContractFactory('stkWALLETv2')
      ).deploy(otherToken.target, s.governance.address, 30 * DAY, 500)
      await expect(deployMigrator({ pool: otherPool.target })).to.be.revertedWith(
        'baseToken not the same'
      )
    })
  })

  describe('xWALLET -> stkWALLET v2', () => {
    let aliceShares: bigint

    beforeEach(async () => {
      aliceShares = await enterXWallet(s.alice, parseEther('1000'))
      await s.xWallet.connect(s.alice).approve(migrator.target, MaxUint256)
    })

    it('migrates the full value of the shares, without the rage leave penalty', async () => {
      const expected = await xWalletValueOf(aliceShares)
      expect(expected).closeTo(parseEther('1000'), 10n)

      await expect(migrator.connect(s.alice).migrateXWallet(aliceShares, false))
        .to.emit(migrator, 'LogMigrate')
        .withArgs(s.alice.address, s.xWallet.target, aliceShares, expected, expected, 0)

      expect(await s.xWallet.balanceOf(s.alice.address)).eq(0)
      expect(await s.pool.balanceOf(s.alice.address)).eq(expected)
      expect(await s.pool.shares(s.alice.address)).eq(expected)
    })

    it('leaves nothing behind and restores the xWALLET rage leave percentage', async () => {
      await migrator.connect(s.alice).migrateXWallet(aliceShares, false)
      expect(await s.xWallet.rageReceivedPromilles()).eq(XWALLET_RAGE_RECEIVED)
      expect(await s.wallet.balanceOf(migrator.target)).eq(0)
      expect(await s.xWallet.balanceOf(migrator.target)).eq(0)
      expect(await s.wallet.allowance(migrator.target, s.pool.target)).eq(0)
    })

    it('does not change the value of the remaining xWALLET stakers', async () => {
      const bobShares = await s.xWallet.balanceOf(s.bob.address)
      const bobValueBefore = await xWalletValueOf(bobShares)
      await migrator.connect(s.alice).migrateXWallet(aliceShares, false)
      // only the rounding dust of the migration stays in xWALLET
      const bobValueAfter = await xWalletValueOf(bobShares)
      expect(bobValueAfter).gte(bobValueBefore)
      expect(bobValueAfter).closeTo(bobValueBefore, 10n)
    })

    it('migrates partially', async () => {
      const half = aliceShares / 2n
      const expected = await xWalletValueOf(half)
      await migrator.connect(s.alice).migrateXWallet(half, false)
      expect(await s.xWallet.balanceOf(s.alice.address)).eq(aliceShares - half)
      expect(await s.pool.balanceOf(s.alice.address)).eq(expected)
    })

    it('prices the migrated stake correctly when stkWALLET v2 already has stakers and rewards', async () => {
      await s.wallet.connect(s.bob).approve(s.pool.target, parseEther('1000'))
      await s.pool.connect(s.bob).enter(parseEther('1000'))
      await s.wallet.connect(s.mallory).transfer(s.pool.target, parseEther('777'))

      const expected = await xWalletValueOf(aliceShares)
      await migrator.connect(s.alice).migrateXWallet(aliceShares, false)
      expect(await s.pool.balanceOf(s.alice.address)).closeTo(expected, 10n)
      expect(await s.pool.balanceOf(s.bob.address)).closeTo(parseEther('1777'), 10n)
    })

    it('includes the pending xWALLET incentive unless skipMint', async () => {
      const rate = parseEther('1')
      const { end } = await setVesting(
        s.supplyController,
        s.governance,
        s.xWallet.target,
        1000 * DAY,
        rate
      )
      await migrator
        .connect(s.governance)
        .call(
          s.xWallet.target,
          s.xWallet.interface.encodeFunctionData('setVestingParams', [end, rate])
        )
      await increaseTime(1000)

      const half = aliceShares / 2n
      const withoutIncentive = await xWalletValueOf(half)
      await migrator.connect(s.alice).migrateXWallet(half, true)
      expect(await s.pool.balanceOf(s.alice.address)).eq(withoutIncentive)

      // now the ~1000s of vested $WALLET is minted to xWALLET first, and alice gets her part of it
      const migrated = await s.pool.balanceOf(s.alice.address)
      await migrator.connect(s.alice).migrateXWallet(aliceShares - half, false)
      const secondMigration = (await s.pool.balanceOf(s.alice.address)) - migrated
      expect(secondMigration).gt(withoutIncentive + parseEther('50'))
    })

    it('SECURITY: cannot migrate shares the caller does not own or did not approve', async () => {
      await expect(
        migrator.connect(s.mallory).migrateXWallet(aliceShares, false)
      ).to.be.revertedWithPanic(0x11)
      await s.xWallet.connect(s.alice).approve(migrator.target, aliceShares - 1n)
      await expect(
        migrator.connect(s.alice).migrateXWallet(aliceShares, false)
      ).to.be.revertedWithPanic(0x11)
    })

    it('SECURITY: never gives away $WALLET that is sitting in the migrator', async () => {
      await s.wallet.connect(s.mallory).transfer(migrator.target, parseEther('50'))
      const expected = await xWalletValueOf(aliceShares)
      await migrator.connect(s.alice).migrateXWallet(aliceShares, false)
      expect(await s.pool.balanceOf(s.alice.address)).eq(expected)
      expect(await s.wallet.balanceOf(migrator.target)).eq(parseEther('50'))
    })

    it('SECURITY: stake pending a leave() in xWALLET migrates once and cannot be withdrawn again', async () => {
      await s.xWallet.connect(s.alice).leave(aliceShares, false)
      const leaveBlock = await ethers.provider.getBlock('latest')
      const unlocksAt = BigInt(leaveBlock!.timestamp) + (await s.xWallet.timeToUnbond())

      await migrator.connect(s.alice).migrateXWallet(aliceShares, false)
      expect(await s.pool.balanceOf(s.alice.address)).gt(0)

      await increaseTime(31 * DAY)
      await expect(s.xWallet.connect(s.alice).withdraw(aliceShares, unlocksAt, false)).to.be
        .reverted
    })

    it('rejects zero shares', async () => {
      await expect(migrator.connect(s.alice).migrateXWallet(0, false)).to.be.revertedWith(
        'no tokens to migrate'
      )
    })

    it('does not work until the migrator is the xWALLET governance', async () => {
      await migrator
        .connect(s.governance)
        .call(
          s.xWallet.target,
          s.xWallet.interface.encodeFunctionData('setGovernance', [s.governance.address])
        )
      await expect(migrator.connect(s.alice).migrateXWallet(aliceShares, false)).to.be.revertedWith(
        'NOT_GOVERNANCE'
      )
    })
  })

  describe('legacy stkWALLET -> xWALLET -> stkWALLET v2', () => {
    let aliceShares: bigint

    beforeEach(async () => {
      aliceShares = await wrapIntoLegacyStkWallet(s.alice, parseEther('1000'))
      await s.legacyStkWallet.connect(s.alice).approve(migrator.target, MaxUint256)
    })

    it('migrates the whole balance with type(uint256).max', async () => {
      expect(await s.legacyStkWallet.shares(s.alice.address)).eq(aliceShares)
      const expected = await xWalletValueOf(aliceShares)

      await expect(migrator.connect(s.alice).migrateStkWallet(MaxUint256, false))
        .to.emit(migrator, 'LogMigrate')
        .withArgs(s.alice.address, s.legacyStkWallet.target, aliceShares, expected, expected, 0)

      expect(await s.legacyStkWallet.shares(s.alice.address)).eq(0)
      expect(await s.legacyStkWallet.balanceOf(s.alice.address)).eq(0)
      expect(await s.pool.balanceOf(s.alice.address)).eq(expected)
      // nothing stays in the migrator or the legacy wrapper
      expect(await s.legacyStkWallet.shares(migrator.target)).eq(0)
      expect(await s.xWallet.balanceOf(s.legacyStkWallet.target)).eq(0)
      expect(await s.xWallet.balanceOf(migrator.target)).eq(0)
      expect(await s.wallet.balanceOf(migrator.target)).eq(0)
      expect(await s.xWallet.rageReceivedPromilles()).eq(XWALLET_RAGE_RECEIVED)
    })

    it('migrates a partial $WALLET-denominated amount', async () => {
      const amount = (await s.legacyStkWallet.balanceOf(s.alice.address)) / 3n
      const shareValue = await s.xWallet.shareValue()
      const expectedShares = (amount * 10n ** 18n) / shareValue
      const expected = await xWalletValueOf(expectedShares)

      await migrator.connect(s.alice).migrateStkWallet(amount, false)
      expect(await s.legacyStkWallet.shares(s.alice.address)).eq(aliceShares - expectedShares)
      expect(await s.pool.balanceOf(s.alice.address)).eq(expected)
      // the legacy stkWALLET values shares with xWALLET.shareValue(), which is rounded down to 1e18 precision,
      // so its balance shows a few wei less than the value rageLeave actually pays
      expect(await s.pool.balanceOf(s.alice.address)).gte(amount)
      expect(await s.pool.balanceOf(s.alice.address)).closeTo(amount, 1000n)
    })

    it('migrates the whole balance with an exact approval of the rounded-up amount', async () => {
      const shareValue = await s.xWallet.shareValue()
      const amountForAll = (aliceShares * shareValue + 10n ** 18n - 1n) / 10n ** 18n
      await s.legacyStkWallet.connect(s.alice).approve(migrator.target, amountForAll)
      await migrator.connect(s.alice).migrateStkWallet(MaxUint256, false)
      expect(await s.legacyStkWallet.shares(s.alice.address)).eq(0)
      expect(await s.legacyStkWallet.allowance(s.alice.address, migrator.target)).eq(0)
    })

    it('SECURITY: cannot migrate legacy stkWALLET without the owner approval', async () => {
      await s.legacyStkWallet.connect(s.alice).approve(migrator.target, 0)
      await expect(migrator.connect(s.alice).migrateStkWallet(parseEther('1'), false)).to.be
        .reverted
      // mallory has no legacy stkWALLET
      await expect(
        migrator.connect(s.mallory).migrateStkWallet(MaxUint256, false)
      ).to.be.revertedWith('no tokens to migrate')
    })

    it('does not affect the other legacy stkWALLET holders', async () => {
      const bobShares = await wrapIntoLegacyStkWallet(s.bob, parseEther('500'))
      await migrator.connect(s.alice).migrateStkWallet(MaxUint256, false)
      expect(await s.legacyStkWallet.shares(s.bob.address)).eq(bobShares)
      expect(await s.xWallet.balanceOf(s.legacyStkWallet.target)).eq(bobShares)
      // bob can still unwrap
      await s.legacyStkWallet.connect(s.bob).unwrap(bobShares)
      expect(await s.xWallet.balanceOf(s.bob.address)).gte(bobShares)
    })

    it('rejects zero amounts', async () => {
      await expect(migrator.connect(s.alice).migrateStkWallet(0, false)).to.be.revertedWith(
        'no tokens to migrate'
      )
      // worth less than one share
      await expect(migrator.connect(s.alice).migrateStkWallet(1n, false)).to.be.revertedWith(
        'no tokens to migrate'
      )
    })
  })

  describe('burn ramp', () => {
    let aliceShares: bigint

    beforeEach(async () => {
      aliceShares = await enterXWallet(s.alice, parseEther('1000'))
      await s.xWallet.connect(s.alice).approve(migrator.target, MaxUint256)
    })

    it('burns a linearly growing part during the ramp', async () => {
      const gracePeriodEnd = Number(await migrator.gracePeriodEnd())
      // half way through the ramp: half of the max
      await setNextTimestamp(gracePeriodEnd + BURN_RAMP / 2)
      const expected = await xWalletValueOf(aliceShares)
      const burned = (expected * (MAX_PROMILLES_TO_BURN / 2n)) / 1000n
      const zeroBefore = await s.wallet.balanceOf(ZeroAddress)

      await expect(migrator.connect(s.alice).migrateXWallet(aliceShares, false))
        .to.emit(migrator, 'LogMigrate')
        .withArgs(
          s.alice.address,
          s.xWallet.target,
          aliceShares,
          expected,
          expected - burned,
          burned
        )
      expect(await s.pool.balanceOf(s.alice.address)).eq(expected - burned)
      expect((await s.wallet.balanceOf(ZeroAddress)) - zeroBefore).eq(burned)
    })

    it('burns the max after the deadline', async () => {
      await setNextTimestamp(Number(await migrator.deadline()) + DAY)
      const expected = await xWalletValueOf(aliceShares)
      const burned = (expected * MAX_PROMILLES_TO_BURN) / 1000n
      await migrator.connect(s.alice).migrateXWallet(aliceShares, false)
      expect(await s.pool.balanceOf(s.alice.address)).eq(expected - burned)
      expect(await migrator.currentPromillesToBurn()).eq(MAX_PROMILLES_TO_BURN)
    })

    it('never burns when the max burn is 0', async () => {
      const noBurn = await deployMigrator({ maxBurn: 0, gracePeriod: 0, burnRamp: 0 })
      await migrator
        .connect(s.governance)
        .call(
          s.xWallet.target,
          s.xWallet.interface.encodeFunctionData('setGovernance', [noBurn.target])
        )
      await s.xWallet.connect(s.alice).approve(noBurn.target, MaxUint256)
      await increaseTime(365 * DAY)
      const expected = await xWalletValueOf(aliceShares)
      await (noBurn.connect(s.alice) as any).migrateXWallet(aliceShares, false)
      expect(await s.pool.balanceOf(s.alice.address)).eq(expected)
    })

    it('a 100% burn leaves nothing to migrate', async () => {
      const fullBurn = await deployMigrator({ maxBurn: 1000, gracePeriod: 0, burnRamp: 0 })
      await migrator
        .connect(s.governance)
        .call(
          s.xWallet.target,
          s.xWallet.interface.encodeFunctionData('setGovernance', [fullBurn.target])
        )
      await s.xWallet.connect(s.alice).approve(fullBurn.target, MaxUint256)
      await increaseTime(1)
      await expect(
        (fullBurn.connect(s.alice) as any).migrateXWallet(aliceShares, false)
      ).to.be.revertedWith('nothing to migrate')
    })
  })

  describe('call (governance escape hatch)', () => {
    it('only the actual governance can use it', async () => {
      await expect(
        migrator
          .connect(s.alice)
          .call(s.xWallet.target, s.xWallet.interface.encodeFunctionData('setRageReceived', [0]))
      ).to.be.revertedWith('is not governance')
    })

    it('controls xWALLET and the legacy stkWALLET', async () => {
      await migrator
        .connect(s.governance)
        .call(
          s.xWallet.target,
          s.xWallet.interface.encodeFunctionData('setTimeToUnbond', [10 * DAY])
        )
      expect(await s.xWallet.timeToUnbond()).eq(10 * DAY)

      // the legacy stkWALLET reads its governance from xWALLET
      expect(await s.legacyStkWallet.governance()).eq(migrator.target)
      await migrator
        .connect(s.governance)
        .call(
          s.legacyStkWallet.target,
          s.legacyStkWallet.interface.encodeFunctionData('setDeprecated', [true])
        )
      expect(await s.legacyStkWallet.symbol()).eq('stkWALLETLegacy')

      await migrator
        .connect(s.governance)
        .call(
          s.xWallet.target,
          s.xWallet.interface.encodeFunctionData('setGovernance', [s.governance.address])
        )
      expect(await s.xWallet.governance()).eq(s.governance.address)
    })

    it('forwards the revert reason', async () => {
      await expect(
        migrator
          .connect(s.governance)
          .call(s.xWallet.target, s.xWallet.interface.encodeFunctionData('setTimeToUnbond', [0]))
      ).to.be.revertedWith('BOUNDS')
    })
  })
})
