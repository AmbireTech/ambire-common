// SPDX-License-Identifier: agpl-3.0
pragma solidity ^0.8.19;

import './PoolFinder.sol';

interface ISellCheckerToken {
  function balanceOf(address account) external view returns (uint256);
}

/// A Uniswap v2 pair, or a Solidly pool, which swaps the same way
interface ISellCheckerPair {
  function token0() external view returns (address);

  function getReserves() external view returns (uint256 reserve0, uint256 reserve1, uint256 time);

  function swap(uint256 amount0Out, uint256 amount1Out, address to, bytes calldata data) external;
}

interface ISellCheckerSolidlyPool {
  function getAmountOut(uint256 amountIn, address tokenIn) external view returns (uint256);
}

/// A Uniswap v3 pool, or one of its forks (PancakeSwap v3, Slipstream)
interface ISellCheckerConcentratedPool {
  function token0() external view returns (address);

  function swap(
    address recipient,
    bool zeroForOne,
    int256 amountSpecified,
    uint160 sqrtPriceLimitX96,
    bytes calldata data
  ) external returns (int256 amount0, int256 amount1);
}

/**
 * Tells whether tokens an account holds can be sold, and how much of their value the token keeps
 * when they are: each token is sold into its deepest pools on the network's main DEXes, taken from
 * the account with `transferFrom`, the way a DEX router takes it. Meant to be run in a simulation
 * only, after the account approves it, never deployed: a sale really happens in the simulation.
 *
 * It catches tokens that block selling (e.g. by reverting their transfers into the pool), and the
 * ones that keep part of what is sold, by measuring what arrives in the pool. It can't catch a
 * token that blocks only some sellers chosen later, or whose selling fee is raised later.
 */
contract SellChecker is PoolFinder {
  // Each sale gets at most this much gas, so one token can't use up the gas of the others
  uint256 private constant SALE_GAS_LIMIT = 3_000_000;
  // With less gas than this left, no further sale is tried
  uint256 private constant MIN_SALE_GAS = 500_000;
  // With less gas than this left, no further token is checked: finding its pools takes up to
  // about 1M gas (every factory, fee and tick spacing, against each paired token), plus a sale
  uint256 private constant MIN_TOKEN_GAS = 1_500_000;
  // Left for finishing the loop and returning the results
  uint256 private constant GAS_RESERVE = 200_000;
  // The most gas reading the owner's balance of a token may take
  uint256 private constant BALANCE_GAS_LIMIT = 100_000;
  // The lowest and highest prices a Uniswap v3 swap can move to, plus and minus one
  uint160 private constant MIN_SQRT_PRICE_LIMIT = 4295128740;
  uint160 private constant MAX_SQRT_PRICE_LIMIT =
    1461446703485210103287273052203988822378723970341;
  // A Uniswap v2 pair's fee is 0.3%, and the forks' fees are mostly lower. The sale asks for what
  // a 1% fee leaves, so that a fork with a higher fee doesn't reject it.
  uint256 private constant V2_AMOUNT_IN_AFTER_FEE = 990;
  uint256 private constant BPS = 10_000;

  /// A pool to sell into
  struct SalePool {
    address pool;
    FactoryKind kind;
    /// The token the pool pays out for the sold one
    address pairedToken;
  }

  enum SaleStatus {
    /// The account holds none of the token, the token has no pool to be sold into, or no sale
    /// could tell (e.g. too little to sell)
    Unknown,
    /// A sale went through
    Sold,
    /// Every sale that was tried failed
    Failed
  }

  struct SaleCheck {
    SaleStatus status;
    /// The share of the sold tokens, in basis points, that didn't reach the pool. Set only when
    /// the token was sold. 10000 when none of them did.
    uint256 sellFeeBps;
  }

  /// A sale that tells nothing about the token, e.g. one too small to get anything back
  error InconclusiveSale();
  error TransferFailed();
  error NotCalledBySelf();
  error UnexpectedCallback();

  // The sale into a concentrated liquidity pool in progress, which the pool's callback pays for
  address private activePool;
  address private activeOwner;
  address private activeToken;

  /**
   * @param owner the account whose tokens are sold. It must have approved this contract.
   * @param tokens the tokens to sell
   * @param amounts how much of each token to sell at most, in the order of `tokens`. Less is sold
   * when the owner holds less, e.g. when the transaction that brought them in now gets fewer.
   * @param search where to look for each token's pools
   * @return checks what selling each token did, in the order of `tokens`
   * @return checkedCount how many tokens, from the start of `tokens`, were checked before the gas
   * the call was given ran low. The rest were not checked and should be asked for again.
   */
  function checkSales(
    address owner,
    address[] calldata tokens,
    uint256[] calldata amounts,
    PoolSearch calldata search
  ) external returns (SaleCheck[] memory checks, uint256 checkedCount) {
    checks = new SaleCheck[](tokens.length);

    for (; checkedCount < tokens.length; checkedCount++) {
      if (gasleft() < MIN_TOKEN_GAS + GAS_RESERVE) break;

      (SaleCheck memory check, bool isChecked) = checkSale(
        owner,
        tokens[checkedCount],
        amounts[checkedCount],
        search
      );
      if (!isChecked) break;

      checks[checkedCount] = check;
    }
  }

  /**
   * Sells the token into its pools, deepest first, until a sale goes through
   * @return check what selling the token did
   * @return isChecked false when the gas ran low before a sale could tell, so the token should
   * be asked for again in a call with more gas
   */
  function checkSale(
    address owner,
    address token,
    uint256 amount,
    PoolSearch calldata search
  ) internal returns (SaleCheck memory check, bool isChecked) {
    uint256 amountToSell = getAmountToSell(owner, token, amount);
    if (amountToSell == 0) return (check, true);

    SalePool[] memory pools = findSalePools(token, search);
    bool hasFailedSale;

    for (uint256 i = 0; i < pools.length; i++) {
      if (pools[i].pool == address(0)) continue;

      uint256 available = gasleft();
      if (available < MIN_SALE_GAS + GAS_RESERVE) return (check, false);

      uint256 saleGas = available - GAS_RESERVE - available / 64;
      if (saleGas > SALE_GAS_LIMIT) saleGas = SALE_GAS_LIMIT;

      uint256 gasBeforeSale = gasleft();
      (bool isSold, bytes32 result, uint256 resultSize) = callWithShortResult(
        address(this),
        saleGas,
        abi.encodeCall(this.sell, (owner, token, amountToSell, pools[i])),
        false
      );
      if (isSold) {
        check.status = SaleStatus.Sold;
        check.sellFeeBps = uint256(result);
        return (check, true);
      }

      bool ranOutOfGas = gasBeforeSale - gasleft() >= saleGas;
      // With less than the full allowance, the sale may go through with more gas, so the token
      // is asked for again rather than reported
      if (ranOutOfGas && saleGas < SALE_GAS_LIMIT) return (check, false);
      // A sale that needs more than the full allowance, or that tells nothing, doesn't count as a
      // failed one
      bool isInconclusive = resultSize == 4 && bytes4(result) == InconclusiveSale.selector;
      if (ranOutOfGas || isInconclusive) continue;

      hasFailedSale = true;
    }

    if (hasFailedSale) check.status = SaleStatus.Failed;
    return (check, true);
  }

  /**
   * `amount`, or what the owner holds when it's less. 0 when the balance can't be read, e.g. the
   * token has no code or returns something that isn't a number.
   */
  function getAmountToSell(
    address owner,
    address token,
    uint256 amount
  ) internal returns (uint256) {
    (bool success, bytes32 result, uint256 resultSize) = callWithShortResult(
      token,
      BALANCE_GAS_LIMIT,
      abi.encodeCall(ISellCheckerToken.balanceOf, (owner)),
      true
    );
    if (!success || resultSize < 32) return 0;

    uint256 balance = uint256(result);
    return balance < amount ? balance : amount;
  }

  /**
   * Calls `target` with at most `gasLimit` gas, keeping only the first 32 bytes of what it
   * returns or reverts with. A token is called this way, directly or through a sale, so that it
   * can't make the whole check fail: a high-level call's return data that can't be decoded
   * reverts the caller, past any `catch`, and copying a huge return or revert payload costs the
   * caller gas.
   */
  function callWithShortResult(
    address target,
    uint256 gasLimit,
    bytes memory data,
    bool isStatic
  ) internal returns (bool success, bytes32 result, uint256 resultSize) {
    // Writes only to the scratch space, so the memory Solidity manages is left as it was
    // solhint-disable-next-line no-inline-assembly
    assembly ("memory-safe") {
      switch isStatic
      case 0 {
        success := call(gasLimit, target, 0, add(data, 32), mload(data), 0, 0)
      }
      default {
        success := staticcall(gasLimit, target, add(data, 32), mload(data), 0, 0)
      }
      resultSize := returndatasize()
      let copied := resultSize
      if gt(copied, 32) {
        copied := 32
      }
      mstore(0, 0)
      returndatacopy(0, 0, copied)
      result := mload(0)
    }
  }

  /**
   * Sells the owner's tokens into the pool. Called only by this contract, so that a failed sale is
   * undone.
   * @return sellFeeBps the share of the tokens, in basis points, that didn't reach the pool
   */
  function sell(
    address owner,
    address token,
    uint256 amount,
    SalePool memory pool
  ) external returns (uint256 sellFeeBps) {
    if (msg.sender != address(this)) revert NotCalledBySelf();
    if (pool.kind == FactoryKind.UniswapV3 || pool.kind == FactoryKind.Slipstream)
      return sellToConcentratedPool(owner, token, amount, pool);

    return sellToPair(owner, token, amount, pool);
  }

  function sellToPair(
    address owner,
    address token,
    uint256 amount,
    SalePool memory pool
  ) internal returns (uint256 sellFeeBps) {
    uint256 poolBalanceBefore = ISellCheckerToken(token).balanceOf(pool.pool);
    transferFrom(token, owner, pool.pool, amount);
    uint256 arrived = ISellCheckerToken(token).balanceOf(pool.pool) - poolBalanceBefore;
    // The token kept everything that was sold
    if (arrived == 0) return BPS;

    sellFeeBps = arrived >= amount ? 0 : ((amount - arrived) * BPS) / amount;

    bool isToken0 = ISellCheckerPair(pool.pool).token0() == token;
    (uint256 reserve0, uint256 reserve1, ) = ISellCheckerPair(pool.pool).getReserves();
    (uint256 reserveIn, uint256 reserveOut) = isToken0 ? (reserve0, reserve1) : (reserve1, reserve0);
    // What the pair sees as sold: all it holds of the token above its reserve
    uint256 amountIn = ISellCheckerToken(token).balanceOf(pool.pool) - reserveIn;
    uint256 amountOut = getPairAmountOut(pool, token, amountIn, reserveIn, reserveOut);
    if (amountOut == 0) revert InconclusiveSale();

    uint256 pairedBalanceBefore = ISellCheckerToken(pool.pairedToken).balanceOf(address(this));
    (uint256 amount0Out, uint256 amount1Out) = isToken0 ? (uint256(0), amountOut) : (amountOut, 0);
    ISellCheckerPair(pool.pool).swap(amount0Out, amount1Out, address(this), '');
    if (ISellCheckerToken(pool.pairedToken).balanceOf(address(this)) <= pairedBalanceBefore)
      revert InconclusiveSale();
  }

  function getPairAmountOut(
    SalePool memory pool,
    address token,
    uint256 amountIn,
    uint256 reserveIn,
    uint256 reserveOut
  ) internal view returns (uint256) {
    // A Solidly pool's own quote, less 0.1%, so that rounding doesn't get the sale rejected
    if (pool.kind == FactoryKind.Solidly)
      return (ISellCheckerSolidlyPool(pool.pool).getAmountOut(amountIn, token) * 999) / 1000;

    uint256 amountInAfterFee = amountIn * V2_AMOUNT_IN_AFTER_FEE;
    return (amountInAfterFee * reserveOut) / (reserveIn * 1000 + amountInAfterFee);
  }

  function sellToConcentratedPool(
    address owner,
    address token,
    uint256 amount,
    SalePool memory pool
  ) internal returns (uint256) {
    // 0.1% is held back to pay with, as tokens that move a wei or two less than asked (e.g. stETH)
    // would otherwise get the payment rejected
    uint256 amountToSell = amount - amount / 1000;
    if (amountToSell == 0) revert InconclusiveSale();

    bool zeroForOne = ISellCheckerConcentratedPool(pool.pool).token0() == token;
    uint256 pairedBalanceBefore = ISellCheckerToken(pool.pairedToken).balanceOf(address(this));
    activePool = pool.pool;
    activeOwner = owner;
    activeToken = token;
    ISellCheckerConcentratedPool(pool.pool).swap(
      address(this),
      zeroForOne,
      int256(amountToSell),
      zeroForOne ? MIN_SQRT_PRICE_LIMIT : MAX_SQRT_PRICE_LIMIT,
      ''
    );
    activePool = address(0);

    if (ISellCheckerToken(pool.pairedToken).balanceOf(address(this)) <= pairedBalanceBefore)
      revert InconclusiveSale();

    // The pool takes only the exact amount it asks for, so a token that keeps part of it can't
    // get here
    return 0;
  }

  function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
    payForSwap(amount0Delta, amount1Delta);
  }

  function pancakeV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
    payForSwap(amount0Delta, amount1Delta);
  }

  function payForSwap(int256 amount0Delta, int256 amount1Delta) internal {
    if (msg.sender != activePool || activePool == address(0)) revert UnexpectedCallback();

    uint256 owed = uint256(amount0Delta > 0 ? amount0Delta : amount1Delta);
    uint256 slack = owed / 1000 + 2;
    uint256 ownerBalance = ISellCheckerToken(activeToken).balanceOf(activeOwner);
    if (owed + slack > ownerBalance) slack = ownerBalance > owed ? ownerBalance - owed : 0;

    transferFrom(activeToken, activeOwner, msg.sender, owed + slack);
  }

  /// Like a DEX router, reverting when the token refuses the transfer
  function transferFrom(address token, address from, address to, uint256 amount) internal {
    // solhint-disable-next-line avoid-low-level-calls
    (bool success, bytes memory data) = token.call(
      abi.encodeWithSignature('transferFrom(address,address,uint256)', from, to, amount)
    );
    if (!success || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
  }

  /**
   * The token's deepest pool against the wrapped native token, then against each stablecoin, on
   * the factories whose pools can be sold into (Curve's can't). A slot is left empty when there's
   * no such pool.
   */
  function findSalePools(
    address token,
    PoolSearch calldata search
  ) internal view returns (SalePool[] memory pools) {
    pools = new SalePool[](search.stablecoins.length + 1);
    if (search.wrappedNative != token)
      pools[0] = toSalePool(
        findDeepestPool(search.factories, token, search.wrappedNative, false),
        search.wrappedNative
      );

    for (uint256 i = 0; i < search.stablecoins.length; i++) {
      address stablecoin = search.stablecoins[i];
      if (stablecoin == token) continue;

      pools[i + 1] = toSalePool(
        findDeepestPool(search.factories, token, stablecoin, false),
        stablecoin
      );
    }
  }

  function toSalePool(
    FoundPool memory found,
    address pairedToken
  ) internal pure returns (SalePool memory pool) {
    if (found.pool == address(0)) return pool;

    pool = SalePool({ pool: found.pool, kind: found.kind, pairedToken: pairedToken });
  }
}
