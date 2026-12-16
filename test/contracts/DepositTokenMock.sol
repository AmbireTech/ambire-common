// SPDX-License-Identifier: agpl-3.0
pragma solidity 0.8.19;

interface IDepositTokenMockAsset {
  function transfer(address to, uint256 amount) external returns (bool);
}

/**
 * A token that names a lending pool like Aave's aTokens do, and refuses to be moved to
 * `blockedRecipient`. It can be its own lending pool, which pays out `paidPercent` of what is
 * withdrawn. `receivedPercent` of what is taken with `transferFrom` arrives, and no more than
 * `maxTransfer` can be moved at once, when it's set. Has no constructor, so its code can be set at
 * an address in a simulation.
 */
contract DepositTokenMock {
  mapping(address => uint256) public balanceOf;
  mapping(address => mapping(address => uint256)) public allowance;
  address public POOL;
  address public UNDERLYING_ASSET_ADDRESS;
  address public blockedRecipient;
  uint256 public paidPercent;
  uint256 public receivedPercent;
  uint256 public maxTransfer;

  function configure(
    address pool,
    address underlying,
    address blocked,
    uint256 paid,
    uint256 received
  ) external {
    POOL = pool;
    UNDERLYING_ASSET_ADDRESS = underlying;
    blockedRecipient = blocked;
    paidPercent = paid;
    receivedPercent = received;
  }

  function setMaxTransfer(uint256 max) external {
    maxTransfer = max;
  }

  function mint(address to, uint256 amount) external {
    balanceOf[to] += amount;
  }

  function approve(address spender, uint256 amount) external returns (bool) {
    allowance[msg.sender][spender] = amount;
    return true;
  }

  function transfer(address to, uint256 amount) external returns (bool) {
    move(msg.sender, to, amount);
    return true;
  }

  function transferFrom(address from, address to, uint256 amount) external returns (bool) {
    allowance[from][msg.sender] -= amount;
    move(from, to, (amount * receivedPercent) / 100);
    return true;
  }

  function withdraw(address asset, uint256 amount, address to) external returns (uint256) {
    balanceOf[msg.sender] -= amount;
    uint256 paid = (amount * paidPercent) / 100;
    IDepositTokenMockAsset(asset).transfer(to, paid);
    return paid;
  }

  function move(address from, address to, uint256 amount) internal {
    require(to != blockedRecipient, 'blocked');
    require(maxTransfer == 0 || amount <= maxTransfer, 'too much');
    balanceOf[from] -= amount;
    balanceOf[to] += amount;
  }
}
