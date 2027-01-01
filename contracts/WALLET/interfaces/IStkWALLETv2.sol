// SPDX-License-Identifier: agpl-3.0
pragma solidity 0.8.19;

/// @notice The part of the stkWALLET v2 pool (../stkWALLETv2.sol) used by other contracts (the migrator, WALLETSupplyController.claim)
interface IStkWALLETv2 {
	function baseToken() external view returns (address);
	function shareValue() external view returns (uint256);
	function enterTo(address recipient, uint256 amount) external;
	function governance() external view returns (address);
}
