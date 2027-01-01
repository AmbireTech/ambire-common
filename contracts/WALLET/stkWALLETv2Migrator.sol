// SPDX-License-Identifier: agpl-3.0
pragma solidity 0.8.19;

import "./interfaces/IWALLET.sol";
import "./interfaces/IStkWALLETv2.sol";
import "./interfaces/ILegacyWALLETStaking.sol";

// Moves stake from the legacy pools into stkWALLET v2 without the rage-leave penalty.
// Ported from the AdEx StakingMigratorGovernance (adex-protocol-eth/contracts/StakingPoolMigratorGovernance.sol).
//
// Two migration paths:
// 1. xWALLET -> stkWALLET v2:                      migrateXWallet()
// 2. stkWALLET (legacy) -> xWALLET -> stkWALLET v2: migrateStkWallet(), which unwraps the legacy stkWALLET into xWALLET first
//
// How it works: this contract must be set as the governance of xWALLET (xWALLET.setGovernance(migrator)). For each migration it
// temporarily sets xWALLET's rage-leave to 100% so rageLeave() pays out the full value of the shares, restores it, and stakes
// the $WALLET it received into stkWALLET v2 for the caller. The real governance keeps full control of xWALLET through call().
//
// Differences from the AdEx version (see the stkADX v2 review, goodmorning 2026-08-30):
// - all pools are immutable constructor args instead of caller-supplied parameters (N-09)
// - the grace period and the burn ramp are both durations from deployment, and the burn is bounded to 100% (N-05)
// - every ERC-20 return value is checked (N-12), and the time params are immutable (N-18)
contract stkWALLETv2Migrator {
	address public immutable actualGovernance;
	IWALLET public immutable WALLET;
	IXWALLET public immutable xWALLET;
	ILegacyStkWALLET public immutable legacyStkWALLET;
	IStkWALLETv2 public immutable newPool;
	/// @notice Until this timestamp migrations burn nothing
	uint256 public immutable gracePeriodEnd;
	/// @notice From gracePeriodEnd until this timestamp the burned part grows linearly from 0 to maxPromillesToBurn; after it, it stays at the max
	uint256 public immutable deadline;
	/// @notice The max part of the migrated $WALLET that gets burned, in promilles (0 = never burn)
	uint256 public immutable maxPromillesToBurn;

	event LogMigrate(address indexed owner, address indexed fromPool, uint256 xWalletShares, uint256 tokenAmount, uint256 migrated, uint256 burned);

	constructor(
		IXWALLET _xWALLET,
		ILegacyStkWALLET _legacyStkWALLET,
		IStkWALLETv2 _newPool,
		address _governance,
		uint256 _gracePeriodDuration,
		uint256 _burnRampDuration,
		uint256 _maxPromillesToBurn
	) {
		require(_governance != address(0), "INVALID_GOVERNANCE");
		require(_maxPromillesToBurn <= 1000, "BURN_TOO_LARGE");
		IWALLET token = IWALLET(_xWALLET.WALLET());
		require(_newPool.baseToken() == address(token), "baseToken not the same");

		actualGovernance = _governance;
		WALLET = token;
		xWALLET = _xWALLET;
		legacyStkWALLET = _legacyStkWALLET;
		newPool = _newPool;
		gracePeriodEnd = block.timestamp + _gracePeriodDuration;
		deadline = block.timestamp + _gracePeriodDuration + _burnRampDuration;
		maxPromillesToBurn = _maxPromillesToBurn;
	}

	/// @notice The part of the migrated $WALLET burned by a migration right now, in promilles
	function currentPromillesToBurn() public view returns (uint256) {
		if (block.timestamp <= gracePeriodEnd) return 0;
		if (block.timestamp >= deadline) return maxPromillesToBurn;
		return ((block.timestamp - gracePeriodEnd) * maxPromillesToBurn) / (deadline - gracePeriodEnd);
	}

	/// @notice Migrates `shares` of the caller's xWALLET into stkWALLET v2. The caller must approve this contract for the xWALLET shares first.
	/// @param skipMint passed to xWALLET.rageLeave(): true skips minting xWALLET's pending incentive (only needed if that mint fails)
	/// @return migrated the $WALLET staked in stkWALLET v2 for the caller
	function migrateXWallet(uint256 shares, bool skipMint) external returns (uint256 migrated) {
		require(shares > 0, "no tokens to migrate");
		// xWALLET is share-denominated, so this moves exactly `shares`
		require(xWALLET.transferFrom(msg.sender, address(this), shares), "xWALLET transfer failed");
		return exitXWalletAndEnter(shares, skipMint, address(xWALLET));
	}

	/// @notice Migrates the caller's legacy stkWALLET into stkWALLET v2, through xWALLET.
	/// The caller must approve this contract for at least `amount` legacy stkWALLET first.
	/// @param amount legacy stkWALLET to migrate, in $WALLET (as shown by its balanceOf); type(uint256).max migrates the whole balance
	/// @param skipMint passed to xWALLET.rageLeave(): true skips minting xWALLET's pending incentive (only needed if that mint fails)
	/// @return migrated the $WALLET staked in stkWALLET v2 for the caller
	function migrateStkWallet(uint256 amount, bool skipMint) external returns (uint256 migrated) {
		if (amount == type(uint256).max) amount = legacyAmountForAllShares(msg.sender);
		require(amount > 0, "no tokens to migrate");

		// The legacy stkWALLET converts `amount` to shares with rounding, so measure what we actually got
		uint256 sharesBefore = legacyStkWALLET.shares(address(this));
		require(legacyStkWALLET.transferFrom(msg.sender, address(this), amount), "stkWALLET transfer failed");
		uint256 shares = legacyStkWALLET.shares(address(this)) - sharesBefore;
		require(shares > 0, "no tokens to migrate");

		// stkWALLET -> xWALLET, 1:1 in shares
		uint256 xWalletBefore = xWALLET.balanceOf(address(this));
		legacyStkWALLET.unwrap(shares);
		require(xWALLET.balanceOf(address(this)) - xWalletBefore == shares, "unwrap mismatch");

		return exitXWalletAndEnter(shares, skipMint, address(legacyStkWALLET));
	}

	// The legacy stkWALLET amount that moves all of `owner`'s shares. Its transferFrom converts back with
	// shares = amount * 1e18 / shareValue (rounded down), so rounding the amount up gives back exactly all shares
	// as long as shareValue >= 1e18 (it starts at 1e18 and only grows); otherwise round down and leave the dust
	function legacyAmountForAllShares(address owner) internal view returns (uint256) {
		uint256 ownerShares = legacyStkWALLET.shares(owner);
		uint256 xWalletValue = xWALLET.shareValue();
		uint256 value = ownerShares * xWalletValue;
		if (xWalletValue < 1e18) return value / 1e18;
		return (value + 1e18 - 1) / 1e18;
	}

	function exitXWalletAndEnter(uint256 shares, bool skipMint, address fromPool) internal returns (uint256 amountToMigrate) {
		uint256 startAmount = WALLET.balanceOf(address(this));

		// rage leave xWALLET at 100% so we receive the full value of the shares, then restore the original rage leave percentage
		uint256 rageReceived = xWALLET.rageReceivedPromilles();
		xWALLET.setRageReceived(1000);
		xWALLET.rageLeave(shares, skipMint);
		xWALLET.setRageReceived(rageReceived);

		// only migrate what this call produced, never residual $WALLET that is sitting in this contract
		uint256 tokenAmount = WALLET.balanceOf(address(this)) - startAmount;
		require(tokenAmount > 0, "no tokens to migrate");

		// Migration period math
		uint256 amountToBurn = (tokenAmount * currentPromillesToBurn()) / 1000;
		amountToMigrate = tokenAmount - amountToBurn;
		require(amountToMigrate > 0, "nothing to migrate");

		// exact approval: enterTo pulls all of it, so no allowance is left behind
		require(WALLET.approve(address(newPool), amountToMigrate), "approve failed");
		newPool.enterTo(msg.sender, amountToMigrate);
		if (amountToBurn > 0) {
			// $WALLET has no burn function, burning is done by sending to address(0)
			require(WALLET.transfer(address(0), amountToBurn), "burn failed");
		}

		emit LogMigrate(msg.sender, fromPool, shares, tokenAmount, amountToMigrate, amountToBurn);
	}

	// needed because we appoint this contract as the sole governance of xWALLET (and therefore of the legacy stkWALLET,
	// which reads its governance from xWALLET), so we need to be able to do arbitrary calls, e.g. to set the governance back
	function call(address to, bytes calldata data) external returns (bytes memory) {
		require(msg.sender == actualGovernance, "is not governance");
		(bool success, bytes memory returnData) = to.call{value: 0}(data);
		if (!success) {
			// forward the revert reason
			assembly {
				revert(add(returnData, 32), mload(returnData))
			}
		}
		return returnData;
	}
}
