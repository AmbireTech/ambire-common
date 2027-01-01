import '@nomicfoundation/hardhat-chai-matchers'

import { expect } from 'chai'
import { MaxUint256, parseEther, Signature, ZeroAddress } from 'ethers'
import { ethers } from 'hardhat'

import {
  DAY,
  deployStaking,
  increaseTime,
  latestTimestamp,
  RAGE_RECEIVED_PROMILLES,
  setVesting,
  TIME_TO_UNBOND
} from './setup'

describe('stkWALLET v2 (Wallet Staking Token v2)', () => {
  let s: Awaited<ReturnType<typeof deployStaking>>

  beforeEach(async () => {
    s = await deployStaking()
  })

  async function enter(user: any, amount: bigint) {
    await s.wallet.connect(user).approve(s.pool.target, amount)
    await s.pool.connect(user).enter(amount)
  }

  async function signPermit(owner: any, spender: string, value: bigint, deadline: number) {
    const { chainId } = await ethers.provider.getNetwork()
    const nonce = await s.pool.nonces(owner.address)
    const sig = await owner.signTypedData(
      { name: 'Wallet Staking Token v2', version: '1', chainId, verifyingContract: s.pool.target },
      {
        Permit: [
          { name: 'owner', type: 'address' },
          { name: 'spender', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'nonce', type: 'uint256' },
          { name: 'deadline', type: 'uint256' }
        ]
      },
      { owner: owner.address, spender, value, nonce, deadline }
    )
    return Signature.from(sig)
  }

  describe('constructor', () => {
    it('sets the metadata and the initial params', async () => {
      expect(await s.pool.name()).eq('Wallet Staking Token v2')
      expect(await s.pool.symbol()).eq('stkWALLET')
      expect(await s.pool.decimals()).eq(18)
      expect(await s.pool.baseToken()).eq(s.wallet.target)
      expect(await s.pool.governance()).eq(s.governance.address)
      expect(await s.pool.timeToUnbond()).eq(TIME_TO_UNBOND)
      expect(await s.pool.rageReceivedPromilles()).eq(RAGE_RECEIVED_PROMILLES)
      expect(await s.pool.totalSupply()).eq(0)
      expect(await s.pool.shareValue()).eq(0)
    })

    it('rejects invalid params', async () => {
      const Pool = await ethers.getContractFactory('stkWALLETv2')
      const gov = s.governance.address
      await expect(Pool.deploy(ZeroAddress, gov, TIME_TO_UNBOND, 500)).to.be.revertedWith(
        'INVALID_TOKEN'
      )
      await expect(
        Pool.deploy(s.wallet.target, ZeroAddress, TIME_TO_UNBOND, 500)
      ).to.be.revertedWith('INVALID_GOVERNANCE')
      await expect(Pool.deploy(s.wallet.target, gov, DAY - 1, 500)).to.be.revertedWith('BOUNDS')
      await expect(Pool.deploy(s.wallet.target, gov, 365 * DAY + 1, 500)).to.be.revertedWith(
        'BOUNDS'
      )
      await expect(Pool.deploy(s.wallet.target, gov, TIME_TO_UNBOND, 1001)).to.be.revertedWith(
        'TOO_LARGE'
      )
    })
  })

  describe('enter', () => {
    it('mints shares 1:1 for the first deposit and prices later deposits by the pool value', async () => {
      await enter(s.alice, parseEther('1000'))
      expect(await s.pool.shares(s.alice.address)).eq(parseEther('1000'))
      expect(await s.pool.balanceOf(s.alice.address)).eq(parseEther('1000'))

      // rewards: the pool grows by 50%
      await s.wallet.connect(s.mallory).transfer(s.pool.target, parseEther('500'))
      expect(await s.pool.shareValue()).eq(parseEther('1.5'))
      expect(await s.pool.balanceOf(s.alice.address)).eq(parseEther('1500'))

      await enter(s.bob, parseEther('300'))
      expect(await s.pool.shares(s.bob.address)).eq(parseEther('200'))
      expect(await s.pool.balanceOf(s.bob.address)).eq(parseEther('300'))
      expect(await s.pool.totalSupply()).eq(parseEther('1800'))
    })

    it('enterTo stakes the caller tokens for the recipient and emits a mint Transfer', async () => {
      await s.wallet.connect(s.alice).approve(s.pool.target, parseEther('10'))
      await expect(s.pool.connect(s.alice).enterTo(s.bob.address, parseEther('10')))
        .to.emit(s.pool, 'Transfer')
        .withArgs(ZeroAddress, s.bob.address, parseEther('10'))
      expect(await s.pool.balanceOf(s.bob.address)).eq(parseEther('10'))
      expect(await s.pool.balanceOf(s.alice.address)).eq(0)
      expect(await s.wallet.balanceOf(s.alice.address)).eq(parseEther('999990'))
    })

    it('reverts without enough allowance', async () => {
      await s.wallet.connect(s.alice).approve(s.pool.target, parseEther('1'))
      await expect(s.pool.connect(s.alice).enter(parseEther('2'))).to.be.revertedWithPanic(0x11)
    })

    it('reverts on a zero deposit', async () => {
      await expect(s.pool.connect(s.alice).enter(0)).to.be.revertedWith('zero shares minted')
    })

    it('SECURITY: blocks the first-depositor inflation attack (no deposit can mint zero shares)', async () => {
      // the attacker takes the first share and inflates its value with a donation
      await enter(s.mallory, 1n)
      await s.wallet.connect(s.mallory).transfer(s.pool.target, parseEther('1000'))
      // without the guard, alice's deposit would mint 0 shares and be absorbed by the attacker
      await s.wallet.connect(s.alice).approve(s.pool.target, parseEther('999'))
      await expect(s.pool.connect(s.alice).enter(parseEther('999'))).to.be.revertedWith(
        'zero shares minted'
      )
      expect(await s.wallet.balanceOf(s.alice.address)).eq(parseEther('1000000'))
    })

    it('BUG: an attacker who holds the only share of an empty pool takes part of the next deposit', async () => {
      // the attacker takes the first share and inflates its value with a donation
      await enter(s.mallory, 1n)
      await s.wallet.connect(s.mallory).transfer(s.pool.target, parseEther('1000'))
      // alice deposits 1500: 1500e18 * 1 / (1000e18 + 1) rounds down to 1 share
      await enter(s.alice, parseEther('1500'))
      expect(await s.pool.shares(s.alice.address)).eq(1n)
      // alice's stake is now worth ~1250, the attacker's ~1250 after donating ~1000: alice lost ~250 to the attacker
      expect(await s.pool.balanceOf(s.alice.address)).gte(parseEther('1499'))
    })
  })

  describe('transfer / transferFrom', () => {
    beforeEach(async () => {
      await enter(s.alice, parseEther('1000'))
      // share value 1.5
      await s.wallet.connect(s.mallory).transfer(s.pool.target, parseEther('500'))
    })

    it('transfer moves the token amount', async () => {
      await expect(s.pool.connect(s.alice).transfer(s.bob.address, parseEther('150')))
        .to.emit(s.pool, 'Transfer')
        .withArgs(s.alice.address, s.bob.address, parseEther('150'))
      expect(await s.pool.shares(s.bob.address)).eq(parseEther('100'))
      expect(await s.pool.balanceOf(s.bob.address)).eq(parseEther('150'))
      expect(await s.pool.balanceOf(s.alice.address)).eq(parseEther('1350'))
    })

    it('zero-value transfers succeed and move nothing (ERC-20)', async () => {
      await expect(s.pool.connect(s.alice).transfer(s.bob.address, 0))
        .to.emit(s.pool, 'Transfer')
        .withArgs(s.alice.address, s.bob.address, 0)
      await expect(s.pool.connect(s.bob).transferFrom(s.alice.address, s.bob.address, 0)).to.emit(
        s.pool,
        'Transfer'
      )
      expect(await s.pool.shares(s.alice.address)).eq(parseEther('1000'))
      expect(await s.pool.shares(s.bob.address)).eq(0)
    })

    it('rejects transfers worth less than one share', async () => {
      await expect(s.pool.connect(s.alice).transfer(s.bob.address, 1n)).to.be.revertedWith(
        'trying to transfer zero shares'
      )
    })

    it('rejects transfers to the pool and to the zero address', async () => {
      await expect(s.pool.connect(s.alice).transfer(s.pool.target, 1000n)).to.be.revertedWith(
        'cannot send to contract'
      )
      await expect(s.pool.connect(s.alice).transfer(ZeroAddress, 1000n)).to.be.revertedWith(
        'cannot send to contract'
      )
      await s.pool.connect(s.alice).approve(s.bob.address, MaxUint256)
      await expect(
        s.pool.connect(s.bob).transferFrom(s.alice.address, s.pool.target, 1000n)
      ).to.be.revertedWith('cannot send to contract')
    })

    it('reverts when moving more than the balance', async () => {
      await expect(
        s.pool.connect(s.alice).transfer(s.bob.address, parseEther('1501'))
      ).to.be.revertedWithPanic(0x11)
    })

    it('transferFrom deducts the moved token value from the allowance', async () => {
      await s.pool.connect(s.alice).approve(s.bob.address, parseEther('300'))
      await s.pool.connect(s.bob).transferFrom(s.alice.address, s.bob.address, parseEther('150'))
      expect(await s.pool.allowance(s.alice.address, s.bob.address)).eq(parseEther('150'))
      await s.pool.connect(s.bob).transferFrom(s.alice.address, s.bob.address, parseEther('150'))
      expect(await s.pool.allowance(s.alice.address, s.bob.address)).eq(0)
      // SECURITY: can't move more value than approved even though shares are worth more than 1 token
      await expect(
        s.pool.connect(s.bob).transferFrom(s.alice.address, s.bob.address, parseEther('1.5'))
      ).to.be.revertedWithPanic(0x11)
      expect(await s.pool.balanceOf(s.bob.address)).eq(parseEther('300'))
    })

    it('transferFrom does not decrease an infinite allowance', async () => {
      await s.pool.connect(s.alice).approve(s.bob.address, MaxUint256)
      await s.pool.connect(s.bob).transferFrom(s.alice.address, s.bob.address, parseEther('150'))
      expect(await s.pool.allowance(s.alice.address, s.bob.address)).eq(MaxUint256)
    })

    it('transferFrom reverts without allowance', async () => {
      await expect(
        s.pool.connect(s.bob).transferFrom(s.alice.address, s.bob.address, parseEther('1.5'))
      ).to.be.revertedWithPanic(0x11)
    })

    it('SECURITY: the unbonding lock is checked against the owner, not the spender', async () => {
      await s.pool.connect(s.alice).unstake(parseEther('100'), false)
      await s.pool.connect(s.alice).approve(s.bob.address, MaxUint256)
      // alice can't move her stake while unbonding, neither directly nor through a spender
      await expect(
        s.pool.connect(s.alice).transfer(s.bob.address, parseEther('1.5'))
      ).to.be.revertedWith('unstaking in progress')
      await expect(
        s.pool.connect(s.bob).transferFrom(s.alice.address, s.bob.address, parseEther('1.5'))
      ).to.be.revertedWith('unstaking in progress')

      // a spender that is itself unbonding can still move other users' stake
      await enter(s.bob, parseEther('15'))
      await s.pool.connect(s.bob).unstake(parseEther('1'), false)
      await enter(s.mallory, parseEther('15'))
      await s.pool.connect(s.mallory).approve(s.bob.address, MaxUint256)
      await expect(
        s.pool.connect(s.bob).transferFrom(s.mallory.address, s.alice.address, parseEther('1.5'))
      ).to.not.be.reverted
    })
  })

  describe('permit', () => {
    it('sets the allowance with a valid signature and cannot be replayed', async () => {
      const deadline = (await latestTimestamp()) + 3600
      const sig = await signPermit(s.alice, s.bob.address, parseEther('5'), deadline)
      await s.pool.permit(
        s.alice.address,
        s.bob.address,
        parseEther('5'),
        deadline,
        sig.v,
        sig.r,
        sig.s
      )
      expect(await s.pool.allowance(s.alice.address, s.bob.address)).eq(parseEther('5'))
      expect(await s.pool.nonces(s.alice.address)).eq(1)
      await expect(
        s.pool.permit(
          s.alice.address,
          s.bob.address,
          parseEther('5'),
          deadline,
          sig.v,
          sig.r,
          sig.s
        )
      ).to.be.revertedWith('INVALID_SIGNATURE')
    })

    it('rejects an expired deadline', async () => {
      const deadline = (await latestTimestamp()) - 1
      const sig = await signPermit(s.alice, s.bob.address, 1n, deadline)
      await expect(
        s.pool.permit(s.alice.address, s.bob.address, 1n, deadline, sig.v, sig.r, sig.s)
      ).to.be.revertedWith('DEADLINE_EXPIRED')
    })

    it('rejects a signature from someone other than the owner', async () => {
      const deadline = (await latestTimestamp()) + 3600
      const sig = await signPermit(s.mallory, s.mallory.address, MaxUint256, deadline)
      await expect(
        s.pool.permit(s.alice.address, s.mallory.address, MaxUint256, deadline, sig.v, sig.r, sig.s)
      ).to.be.revertedWith('INVALID_SIGNATURE')
    })

    it('exposes the EIP-712 domain separator of the current chain', async () => {
      const { chainId } = await ethers.provider.getNetwork()
      const expected = ethers.TypedDataEncoder.hashDomain({
        name: 'Wallet Staking Token v2',
        version: '1',
        chainId,
        verifyingContract: s.pool.target as string
      })
      expect(await s.pool.DOMAIN_SEPARATOR()).eq(expected)
    })
  })

  describe('unstake / withdraw', () => {
    beforeEach(async () => {
      await enter(s.alice, parseEther('1000'))
    })

    it('withdraws after the unbond time', async () => {
      await expect(s.pool.connect(s.alice).unstake(parseEther('400'), false)).to.emit(
        s.pool,
        'LogLeave'
      )
      const commitment = await s.pool.commitments(s.alice.address)
      expect(commitment.shareAmount).eq(parseEther('400'))
      expect(commitment.tokensToReceive).eq(parseEther('400'))
      expect(commitment.unlocksAt).eq((await latestTimestamp()) + TIME_TO_UNBOND)

      await expect(s.pool.connect(s.alice).withdraw(false)).to.be.revertedWith(
        'too early to withdraw'
      )
      await increaseTime(TIME_TO_UNBOND + 1)
      const before = await s.wallet.balanceOf(s.alice.address)
      await expect(s.pool.connect(s.alice).withdraw(false)).to.emit(s.pool, 'LogWithdraw')
      expect((await s.wallet.balanceOf(s.alice.address)) - before).eq(parseEther('400'))
      expect(await s.pool.shares(s.alice.address)).eq(parseEther('600'))
      expect((await s.pool.commitments(s.alice.address)).shareAmount).eq(0)
      await expect(s.pool.connect(s.alice).withdraw(false)).to.be.revertedWith(
        'no unbonding committment'
      )
    })

    it('does not pay the rewards earned while unbonding', async () => {
      await enter(s.bob, parseEther('1000'))
      await s.pool.connect(s.alice).unstake(parseEther('1000'), false)
      await s.wallet.connect(s.mallory).transfer(s.pool.target, parseEther('1000'))
      await increaseTime(TIME_TO_UNBOND + 1)
      const before = await s.wallet.balanceOf(s.alice.address)
      await s.pool.connect(s.alice).withdraw(false)
      expect((await s.wallet.balanceOf(s.alice.address)) - before).eq(parseEther('1000'))
      // the rewards stay with the remaining staker
      expect(await s.pool.balanceOf(s.bob.address)).eq(parseEther('2000'))
    })

    it('rejects invalid unstakes', async () => {
      await expect(s.pool.connect(s.alice).unstake(0, false)).to.be.revertedWith(
        'shareAmount must be greater than 0'
      )
      await expect(s.pool.connect(s.alice).unstake(parseEther('1001'), false)).to.be.revertedWith(
        'insufficient shares'
      )
      await s.pool.connect(s.alice).unstake(1n, false)
      await expect(s.pool.connect(s.alice).unstake(1n, false)).to.be.revertedWith(
        'unstaking already in progress'
      )
    })
  })

  describe('rageLeave', () => {
    beforeEach(async () => {
      await enter(s.alice, parseEther('1000'))
      await enter(s.bob, parseEther('1000'))
    })

    it('pays rageReceivedPromilles and leaves the rest to the other stakers', async () => {
      const before = await s.wallet.balanceOf(s.alice.address)
      await expect(s.pool.connect(s.alice).rageLeave(parseEther('1000'), false))
        .to.emit(s.pool, 'LogRageLeave')
        .withArgs(s.alice.address, parseEther('1000'), parseEther('1000'), parseEther('500'))
      expect((await s.wallet.balanceOf(s.alice.address)) - before).eq(parseEther('500'))
      expect(await s.pool.balanceOf(s.bob.address)).eq(parseEther('1500'))
    })

    it('resets a commitment that can no longer be honoured, so the account is not bricked', async () => {
      await s.pool.connect(s.alice).unstake(parseEther('1000'), false)
      await s.pool.connect(s.alice).rageLeave(parseEther('1000'), false)
      expect((await s.pool.commitments(s.alice.address)).shareAmount).eq(0)
      // alice can stake and move tokens again
      await enter(s.alice, parseEther('10'))
      await expect(s.pool.connect(s.alice).transfer(s.bob.address, parseEther('1'))).to.not.be
        .reverted
    })

    it('rejects zero shares and more than the balance', async () => {
      await expect(s.pool.connect(s.alice).rageLeave(0, false)).to.be.revertedWith(
        'shareAmount must be greater than 0'
      )
      await expect(
        s.pool.connect(s.alice).rageLeave(parseEther('1001'), false)
      ).to.be.revertedWithPanic(0x11)
    })
  })

  describe('enterWithUnbondTime', () => {
    it('uses the longer individual unbond time', async () => {
      await s.wallet.connect(s.alice).approve(s.pool.target, parseEther('10'))
      await s.pool.connect(s.alice).enterWithUnbondTime(parseEther('10'), 90 * DAY)
      expect(await s.pool.individualTimeToUnbond(s.alice.address)).eq(90 * DAY)
      await s.pool.connect(s.alice).unstake(parseEther('10'), false)
      expect((await s.pool.commitments(s.alice.address)).unlocksAt).eq(
        (await latestTimestamp()) + 90 * DAY
      )
    })

    it('cannot reduce the individual time while staked, can increase it', async () => {
      await s.wallet.connect(s.alice).approve(s.pool.target, parseEther('10'))
      await s.pool.connect(s.alice).enterWithUnbondTime(parseEther('10'), 90 * DAY)
      await expect(s.pool.connect(s.alice).enterWithUnbondTime(0, 60 * DAY)).to.be.revertedWith(
        'you cannot reduce individual time to unbond unless you have zero stake'
      )
      await s.pool.connect(s.alice).enterWithUnbondTime(0, 120 * DAY)
      expect(await s.pool.individualTimeToUnbond(s.alice.address)).eq(120 * DAY)
    })

    it('SECURITY: rejects an individual time above the max (would make unstake overflow)', async () => {
      await expect(s.pool.connect(s.alice).enterWithUnbondTime(0, MaxUint256)).to.be.revertedWith(
        'BOUNDS'
      )
      await expect(
        s.pool.connect(s.alice).enterWithUnbondTime(0, 365 * DAY + 1)
      ).to.be.revertedWith('BOUNDS')
    })
  })

  describe('vesting incentive', () => {
    const RATE = parseEther('1')

    it('counts the vested incentive in the balances and mints it on enter', async () => {
      await enter(s.alice, parseEther('1000'))
      const { end } = await setVesting(
        s.supplyController,
        s.governance,
        s.pool.target,
        1000 * DAY,
        RATE
      )
      await s.pool.connect(s.governance).setVestingParams(end, RATE)

      await increaseTime(100)
      const mintable = await s.pool.mintableIncentive()
      expect(mintable).gte(parseEther('100'))
      expect(await s.pool.totalSupply()).eq(parseEther('1000') + mintable)
      expect(await s.pool.balanceOf(s.alice.address)).eq(parseEther('1000') + mintable)

      // entering mints the incentive first, so bob doesn't get any of it
      await enter(s.bob, parseEther('1000'))
      expect(await s.wallet.balanceOf(s.pool.target)).gt(parseEther('2100'))
      expect(await s.pool.balanceOf(s.bob.address)).closeTo(parseEther('1000'), parseEther('1'))
    })

    it('unstake/withdraw/rageLeave mint the incentive unless skipMint', async () => {
      await enter(s.alice, parseEther('1000'))
      const { end } = await setVesting(
        s.supplyController,
        s.governance,
        s.pool.target,
        1000 * DAY,
        RATE
      )
      await s.pool.connect(s.governance).setVestingParams(end, RATE)
      await increaseTime(100)

      const balanceBefore = await s.wallet.balanceOf(s.pool.target)
      await s.pool.connect(s.alice).unstake(1n, true)
      expect(await s.wallet.balanceOf(s.pool.target)).eq(balanceBefore)
      await s.pool.connect(s.alice).rageLeave(1n, false)
      expect(await s.wallet.balanceOf(s.pool.target)).gt(balanceBefore)
    })

    it('mints what the current vesting has accrued before switching to new params', async () => {
      await enter(s.alice, parseEther('1000'))
      const { end } = await setVesting(
        s.supplyController,
        s.governance,
        s.pool.target,
        1000 * DAY,
        RATE
      )
      await s.pool.connect(s.governance).setVestingParams(end, RATE)
      await increaseTime(100)

      await s.pool.connect(s.governance).setVestingParams(0, 0)
      expect(await s.wallet.balanceOf(s.pool.target)).gte(parseEther('1100'))
      expect(await s.pool.mintableIncentive()).eq(0)
    })

    it('keeps working after the vesting is over and fully minted', async () => {
      await enter(s.alice, parseEther('1000'))
      const { end } = await setVesting(s.supplyController, s.governance, s.pool.target, 100, RATE)
      await s.pool.connect(s.governance).setVestingParams(end, RATE)
      await increaseTime(200)

      await s.pool.mintIncentive()
      // the supply controller now reverts with VESTING_OVER for this entry
      await expect(s.supplyController.mintableVesting(s.pool.target, end, RATE)).to.be.revertedWith(
        'VESTING_OVER'
      )
      expect(await s.pool.mintableIncentive()).eq(0)
      const total = await s.pool.totalSupply()
      expect(total).gte(parseEther('1099'))
      expect(await s.pool.balanceOf(s.alice.address)).eq(total)
      await enter(s.bob, parseEther('10'))
      await expect(s.pool.connect(s.alice).transfer(s.bob.address, parseEther('1'))).to.not.be
        .reverted
    })

    it('has no incentive when the vesting params do not match a vesting entry', async () => {
      await enter(s.alice, parseEther('1000'))
      await s.pool.connect(s.governance).setVestingParams((await latestTimestamp()) + DAY, RATE)
      await increaseTime(100)
      expect(await s.pool.mintableIncentive()).eq(0)
      await expect(s.pool.mintIncentive()).to.not.be.reverted
      expect(await s.pool.totalSupply()).eq(parseEther('1000'))
    })
  })

  describe('governance', () => {
    it('only governance can change the params', async () => {
      const pool = s.pool.connect(s.alice)
      await expect(pool.setGovernance(s.alice.address)).to.be.revertedWith('NOT_GOVERNANCE')
      await expect(pool.setRageReceived(1000)).to.be.revertedWith('NOT_GOVERNANCE')
      await expect(pool.setTimeToUnbond(DAY)).to.be.revertedWith('NOT_GOVERNANCE')
      await expect(pool.setVestingParams(1, 1)).to.be.revertedWith('NOT_GOVERNANCE')
    })

    it('enforces the bounds', async () => {
      const pool = s.pool.connect(s.governance)
      await expect(pool.setGovernance(ZeroAddress)).to.be.revertedWith('INVALID_GOVERNANCE')
      await expect(pool.setRageReceived(1001)).to.be.revertedWith('TOO_LARGE')
      await expect(pool.setTimeToUnbond(DAY - 1)).to.be.revertedWith('BOUNDS')
      await expect(pool.setTimeToUnbond(365 * DAY + 1)).to.be.revertedWith('BOUNDS')

      await pool.setRageReceived(1000)
      await pool.setTimeToUnbond(365 * DAY)
      expect(await s.pool.rageReceivedPromilles()).eq(1000)
      expect(await s.pool.timeToUnbond()).eq(365 * DAY)
    })

    it('hands over governance', async () => {
      await expect(s.pool.connect(s.governance).setGovernance(s.bob.address))
        .to.emit(s.pool, 'LogSetGovernance')
        .withArgs(s.bob.address)
      await expect(s.pool.connect(s.governance).setRageReceived(1)).to.be.revertedWith(
        'NOT_GOVERNANCE'
      )
      await s.pool.connect(s.bob).setRageReceived(1)
    })
  })
})
