// SPDX-License-Identifier: agpl-3.0
pragma solidity 0.8.19;

/// @notice The deployed xWALLET pool (../xWALLET.sol, mainnet 0x47Cd7E91C3CBaAF266369fe8518345fc4FC12935).
/// Its ERC-20 surface is denominated in shares: `balanceOf`/`transferFrom` move shares 1:1, with no `shareValue` conversion
interface IXWALLET {
	function WALLET() external view returns (address);
	function governance() external view returns (address);
	function balanceOf(address owner) external view returns (uint256);
	function shareValue() external view returns (uint256);
	function transfer(address to, uint256 amount) external returns (bool);
	function transferFrom(address from, address to, uint256 amount) external returns (bool);
	function rageReceivedPromilles() external view returns (uint256);
	/// @notice Governance only
	function setRageReceived(uint256 rageReceived) external;
	function rageLeave(uint256 shares, bool skipMint) external;
}

/// @notice The deployed (legacy) stkWALLET wrapper (../stkWALLET.sol, mainnet 0xE575cC6EC0B5d176127ac61aD2D3d9d19d1aa4a0).
/// It holds xWALLET 1:1 against `shares`, while its ERC-20 surface is denominated in $WALLET (shares * xWALLET.shareValue())
interface ILegacyStkWALLET {
	/// @notice xWALLET shares held on behalf of `owner`
	function shares(address owner) external view returns (uint256);
	function balanceOf(address owner) external view returns (uint256);
	/// @notice `amount` is in $WALLET; it is converted to `amount * 1e18 / xWALLET.shareValue()` shares (rounded down)
	function transferFrom(address from, address to, uint256 amount) external returns (bool);
	/// @notice Burns `shareAmount` of the caller's shares and sends the caller the same amount of xWALLET
	function unwrap(uint256 shareAmount) external;
}
