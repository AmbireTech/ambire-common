// SPDX-License-Identifier: agpl-3.0
pragma solidity 0.8.19;

import "./interfaces/IWALLET.sol";
import "./interfaces/IStkWALLETv2.sol";

// Wallet Staking Token v2 (stkWALLET).
// Ported from the AdEx stkADX v2 StakingPool (adex-protocol-eth/contracts/StakingPool.sol), with these changes:
// - the incentive comes from WALLETSupplyController's vesting (mintVesting/mintableVesting with governance-set vesting params)
//   instead of ADXSupplyController's mintIncentive/mintableIncentive
// - fixes recommended by the stkADX v2 review (goodmorning, 2026-08-30) for new deployments:
//   N-02 (domain separator follows the chain id), N-06 (zero-value transfers), N-08 (no zero-share deposits),
//   N-14 (no zero-address governance), N-18 (no external self-calls), plus an upper bound on enterWithUnbondTime
// - pending incentive is minted before the vesting params change, so a change never destroys accrued rewards (N-03)
contract stkWALLETv2 is IStkWALLETv2 {
	// ERC20 stuff
	// Constants
	string public constant name = "Wallet Staking Token v2";
	uint8 public constant decimals = 18;
	string public constant symbol = "stkWALLET";

	// Mutable variables
	uint public totalShares;
	mapping(address => uint) public shares;
	mapping(address => mapping(address => uint)) private allowed;
	// EIP 2612
	// keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
	bytes32 public constant PERMIT_TYPEHASH = 0x6e71edae12b1b97f4d1f60370fef10105fa2faae0126114a169c64845d6126c9;
	mapping(address => uint) public nonces;
	// The domain separator is cached for the chain the pool was deployed on, and rebuilt if the chain id ever changes (chain split)
	bytes32 private immutable cachedDomainSeparator;
	uint private immutable cachedChainId;

	// ERC20 events
	event Approval(address indexed owner, address indexed spender, uint amount);
	event Transfer(address indexed from, address indexed to, uint amount);

	// ERC20 methods
	function balanceOf(address owner) external view returns (uint balance) {
		return (shares[owner] * innerShareValue()) / 1e18;
	}

	function totalSupply() public view returns (uint total) {
		return IWALLET(baseToken).balanceOf(address(this)) + mintableIncentive();
	}

	function transfer(address to, uint amount) external returns (bool success) {
		require(to != address(this) && to != address(0), "cannot send to contract");
		require(commitments[msg.sender].shareAmount == 0, "unstaking in progress");
		// ERC-20 requires zero-value transfers to succeed like any other transfer
		if (amount == 0) {
			emit Transfer(msg.sender, to, 0);
			return true;
		}
		uint shareAmount = (amount * 1e18) / innerShareValue();
		require(shareAmount > 0, "trying to transfer zero shares");
		shares[msg.sender] = shares[msg.sender] - shareAmount;
		shares[to] = shares[to] + shareAmount;
		emit Transfer(msg.sender, to, amount);
		return true;
	}

	function transferFrom(address from, address to, uint amount) external returns (bool success) {
		require(to != address(this) && to != address(0), "cannot send to contract");
		require(commitments[from].shareAmount == 0, "unstaking in progress");
		// ERC-20 requires zero-value transfers to succeed like any other transfer
		if (amount == 0) {
			emit Transfer(from, to, 0);
			return true;
		}
		uint _shareValue = innerShareValue();
		uint256 shareAmount = (amount * 1e18) / _shareValue;
		require(shareAmount > 0, "trying to transfer zero shares");
		shares[from] = shares[from] - shareAmount;
		uint256 prevAllowance = allowed[from][msg.sender];
		if (prevAllowance < type(uint256).max) allowed[from][msg.sender] = prevAllowance - (shareAmount * _shareValue) / 1e18;
		shares[to] = shares[to] + shareAmount;
		emit Transfer(from, to, amount);
		return true;
	}

	function approve(address spender, uint amount) external returns (bool success) {
		allowed[msg.sender][spender] = amount;
		emit Approval(msg.sender, spender, amount);
		return true;
	}

	function allowance(address owner, address spender) external view returns (uint remaining) {
		return allowed[owner][spender];
	}

	// EIP 2612
	/// @notice The EIP-712 domain separator for `permit`. Follows the current chain id, so signatures can't be replayed after a chain split
	// solhint-disable-next-line func-name-mixedcase
	function DOMAIN_SEPARATOR() public view returns (bytes32) {
		if (block.chainid == cachedChainId) return cachedDomainSeparator;
		return buildDomainSeparator();
	}

	function permit(address owner, address spender, uint amount, uint deadline, uint8 v, bytes32 r, bytes32 s) external {
		require(deadline >= block.timestamp, "DEADLINE_EXPIRED");
		bytes32 digest = keccak256(abi.encodePacked(
			"\x19\x01",
			DOMAIN_SEPARATOR(),
			keccak256(abi.encode(PERMIT_TYPEHASH, owner, spender, amount, nonces[owner]++, deadline))
		));
		address recoveredAddress = ecrecover(digest, v, r, s);
		require(recoveredAddress != address(0) && recoveredAddress == owner, "INVALID_SIGNATURE");
		allowed[owner][spender] = amount;
		emit Approval(owner, spender, amount);
	}

	// Inner
	function mintShares(address owner, uint shareAmount) internal {
		totalShares = totalShares + shareAmount;
		shares[owner] = shares[owner] + shareAmount;
	}
	function burnShares(address owner, uint shareAmount) internal {
		totalShares = totalShares - shareAmount;
		shares[owner] = shares[owner] - shareAmount;
	}
	function buildDomainSeparator() internal view returns (bytes32) {
		return keccak256(
			abi.encode(
				keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
				keccak256(bytes(name)),
				keccak256(bytes("1")),
				block.chainid,
				address(this)
			)
		);
	}

	// Pool functionality
	/// @notice Max for both the pool-wide and the individual time to unbond
	uint public constant MAX_TIME_TO_UNBOND = 365 days;
	uint public timeToUnbond;
	uint public rageReceivedPromilles;
	// Vesting parameters
	// we call .mintVesting to get the additional incentive tokens for this pool; both are 0 (no incentive) until governance sets them,
	// and they must match a vesting entry created with WALLETSupplyController.setVesting(address(this), start, end, amountPerSecond)
	uint public vestingEnd;
	uint public vestingAmountPerSec;

	address public immutable baseToken;
	address public governance;

	// Each user can only have one unbonding committment at a time
	mapping (address => UnbondCommitment) public commitments;
	mapping (address => uint) public individualTimeToUnbond;
	// Unbonding commitment from a staker
	struct UnbondCommitment {
		uint shareAmount;
		uint tokensToReceive;
		uint unlocksAt;
	}

	// Staking pool events
	// LogLeave/LogWithdraw must begin with the UnbondCommitment struct
	event LogLeave(address indexed owner, uint shareAmount, uint unlocksAt, uint maxTokens);
	event LogWithdraw(address indexed owner, uint shareAmount, uint unlocksAt, uint maxTokens, uint receivedTokens);
	event LogRageLeave(address indexed owner, uint shareAmount, uint maxTokens, uint receivedTokens);
	event LogSetGovernance(address indexed governance);
	event LogSetVestingParams(uint end, uint amountPerSecond);

	constructor(IWALLET token, address governanceAddr, uint initialTimeToUnbond, uint initialRageReceivedPromilles) {
		require(address(token) != address(0), "INVALID_TOKEN");
		require(governanceAddr != address(0), "INVALID_GOVERNANCE");
		require(initialTimeToUnbond >= 1 days && initialTimeToUnbond <= MAX_TIME_TO_UNBOND, "BOUNDS");
		require(initialRageReceivedPromilles <= 1000, "TOO_LARGE");
		baseToken = address(token);
		governance = governanceAddr;
		timeToUnbond = initialTimeToUnbond;
		rageReceivedPromilles = initialRageReceivedPromilles;

		// EIP 2612
		cachedChainId = block.chainid;
		cachedDomainSeparator = buildDomainSeparator();
	}

	// Governance functions
	function setGovernance(address addr) external {
		require(governance == msg.sender, "NOT_GOVERNANCE");
		require(addr != address(0), "INVALID_GOVERNANCE");
		governance = addr;
		emit LogSetGovernance(addr);
	}
	function setRageReceived(uint rageReceived) external {
		require(governance == msg.sender, "NOT_GOVERNANCE");
		// AUDIT: should there be a minimum here?
		require(rageReceived <= 1000, "TOO_LARGE");
		rageReceivedPromilles = rageReceived;
	}
	function setTimeToUnbond(uint time) external {
		require(governance == msg.sender, "NOT_GOVERNANCE");
		require(time >= 1 days && time <= MAX_TIME_TO_UNBOND, "BOUNDS");
		timeToUnbond = time;
	}
	/// @notice Switches the pool to another vesting entry of the supply controller.
	/// Whatever the current entry has vested so far is minted to the pool first, so stakers don't lose it
	function setVestingParams(uint end, uint amountPerSecond) external {
		require(governance == msg.sender, "NOT_GOVERNANCE");
		mintIncentive();
		vestingEnd = end;
		vestingAmountPerSec = amountPerSecond;
		emit LogSetVestingParams(end, amountPerSecond);
	}

	// Incentive
	/// @notice The incentive the pool can mint right now (already counted in totalSupply, balanceOf and shareValue).
	/// Never reverts: it is 0 when no vesting is set and when the vesting is over and fully minted, so the pool keeps working after that
	function mintableIncentive() public view returns (uint) {
		if (vestingAmountPerSec == 0) return 0;
		// The supply controller reverts with VESTING_OVER once a vesting past its end was fully minted, and the token's
		// supply controller can be replaced by one without vesting; in both cases there is nothing to mint
		try IWALLETVestingController(IWALLET(baseToken).supplyController()).mintableVesting(address(this), vestingEnd, vestingAmountPerSec)
			returns (uint amount)
		{
			return amount;
		} catch {
			return 0;
		}
	}

	/// @notice Permissionless: mints the vested incentive into the pool
	function mintIncentive() public {
		// Minting makes an external call but it's to a trusted contract (the WALLET supply controller)
		if (mintableIncentive() > 0) {
			IWALLETVestingController(IWALLET(baseToken).supplyController()).mintVesting(address(this), vestingEnd, vestingAmountPerSec);
		}
	}

	// Pool stuff
	function shareValue() external view returns (uint) {
		return innerShareValue();
	}

	function innerShareValue() internal view returns (uint) {
		if (totalShares == 0) return 0;
		return (totalSupply()
			* 1e18)
			/ totalShares;
	}

	function innerEnter(address recipient, uint amount) internal {
		// Please note that minting has to be in the beginning so that we take it into account
		// when using IWALLET(baseToken).balanceOf()
		// Minting makes an external call but it's to a trusted contract (the WALLET supply controller)
		mintIncentive();

		uint totalWALLET = IWALLET(baseToken).balanceOf(address(this));

		// The totalWALLET == 0 check here should be redudnant; the only way to get totalShares to a nonzero val is by adding WALLET
		uint newShares = (totalShares == 0 || totalWALLET == 0)
			? amount
			: (amount * totalShares) / totalWALLET;
		// Without this, a deposit worth less than one share would take the tokens and mint nothing (first-depositor inflation attack)
		require(newShares > 0, "zero shares minted");
		mintShares(recipient, newShares);
		require(IWALLET(baseToken).transferFrom(msg.sender, address(this), amount), "base token transfer failed");
		// @TODO: perhaps emit the share value here too
		// Because of https://github.com/ethereum/EIPs/blob/master/EIPS/eip-20.md#transfer-1
		emit Transfer(address(0), recipient, amount);
	}

	function enter(uint amount) external {
		innerEnter(msg.sender, amount);
	}

	// not allowed for enterTo because it would be unfair to set somebody else's time
	function enterWithUnbondTime(uint amount, uint time) external {
		require(time <= MAX_TIME_TO_UNBOND, "BOUNDS");
		require(time >= individualTimeToUnbond[msg.sender] || shares[msg.sender] == 0, "you cannot reduce individual time to unbond unless you have zero stake");
		individualTimeToUnbond[msg.sender] = time;
		// This method can be invoked with zero amount, just to adjust time
		if (amount > 0) innerEnter(msg.sender, amount);
	}

	function enterTo(address recipient, uint amount) external {
		innerEnter(recipient, amount);
	}

	function unstake(uint shareAmount, bool skipMint) external {
		if (!skipMint) mintIncentive();

		require(shareAmount > 0, "shareAmount must be greater than 0");
		require(commitments[msg.sender].shareAmount == 0, "unstaking already in progress");
		require(shareAmount <= shares[msg.sender], "insufficient shares");

		uint totalBase = IWALLET(baseToken).balanceOf(address(this));
		uint unbondTime = individualTimeToUnbond[msg.sender] > timeToUnbond ? individualTimeToUnbond[msg.sender] : timeToUnbond;

		commitments[msg.sender] = UnbondCommitment({
			tokensToReceive: (shareAmount * totalBase) / totalShares,
			unlocksAt: block.timestamp + unbondTime,
			shareAmount: shareAmount
		});

		emit LogLeave(msg.sender, shareAmount, commitments[msg.sender].unlocksAt, commitments[msg.sender].tokensToReceive);
	}

	function withdraw(bool skipMint) external {
		if (!skipMint) mintIncentive();

		uint shareAmount = commitments[msg.sender].shareAmount;
		require(shareAmount > 0, "no unbonding committment");

		uint unlocksAt = commitments[msg.sender].unlocksAt;
		require(block.timestamp > unlocksAt, "too early to withdraw");

		// This math only exists in case the pool goes DOWN in total tokens,
		// otherwise we can simply use .tokensToReceive
		uint maxTokens = commitments[msg.sender].tokensToReceive;
		uint totalBase = IWALLET(baseToken).balanceOf(address(this));
		uint currentTokens = (shareAmount * totalBase) / totalShares;
		uint receivedTokens = currentTokens > maxTokens ? maxTokens : currentTokens;

		burnShares(msg.sender, shareAmount);
		commitments[msg.sender] = UnbondCommitment({ unlocksAt: 0, tokensToReceive: 0, shareAmount: 0 });

		require(IWALLET(baseToken).transfer(msg.sender, receivedTokens), "base token transfer failed");

		emit Transfer(msg.sender, address(0), currentTokens);
		emit LogWithdraw(msg.sender, shareAmount, unlocksAt, maxTokens, receivedTokens);
	}

	function rageLeave(uint shareAmount, bool skipMint) external {
		if (!skipMint) mintIncentive();

		require(shareAmount > 0, "shareAmount must be greater than 0");
		uint totalBase = IWALLET(baseToken).balanceOf(address(this));
		uint currentTokens = (shareAmount * totalBase) / totalShares;
		uint receivedTokens = (currentTokens * rageReceivedPromilles) / 1000;
		burnShares(msg.sender, shareAmount);
		require(IWALLET(baseToken).transfer(msg.sender, receivedTokens), "base token transfer failed");

		if (commitments[msg.sender].shareAmount > shares[msg.sender]) {
			// reset that user's committment, otherwise they end up bricked until they deposit more tokens
			commitments[msg.sender] = UnbondCommitment({ unlocksAt: 0, tokensToReceive: 0, shareAmount: 0 });
		}

		emit Transfer(msg.sender, address(0), currentTokens);
		emit LogRageLeave(msg.sender, shareAmount, currentTokens, receivedTokens);
	}
}
