// SPDX-License-Identifier: agpl-3.0
pragma solidity 0.8.19;

/// @notice The $WALLET token (`WALLETToken` in ../WALLET.sol), as seen by the staking contracts
interface IWALLET {
	function transfer(address to, uint256 amount) external returns (bool);
	function transferFrom(address from, address to, uint256 amount) external returns (bool);
	function approve(address spender, uint256 amount) external returns (bool);
	function balanceOf(address owner) external view returns (uint256);
	function allowance(address owner, address spender) external view returns (uint256);
	function totalSupply() external view returns (uint256);
	function supplyController() external view returns (address);
}

/// @notice The vesting part of `WALLETSupplyController` (../SupplyController.sol).
/// A vesting entry is keyed by (recipient, end, amountPerSecond) and is created by its governance with `setVesting`
interface IWALLETVestingController {
	/// @notice How much can be minted to `addr` right now. Reverts with VESTING_OVER once a vesting past its end was fully minted
	function mintableVesting(address addr, uint256 end, uint256 amountPerSecond) external view returns (uint256);
	/// @notice Permissionless: mints whatever is vested so far to `recipient`
	function mintVesting(address recipient, uint256 end, uint256 amountPerSecond) external;
}
