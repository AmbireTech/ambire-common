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

  /// Returns more than the price, how much more depending on the fork. Only the price is read.
  function slot0() external view returns (uint160 sqrtPriceX96);

  function swap(
    address recipient,
    bool zeroForOne,
    int256 amountSpecified,
    uint160 sqrtPriceLimitX96,
    bytes calldata data
  ) external returns (int256 amount0, int256 amount1);
}

/// A token that stands for a deposit in a lending pool: Aave's aTokens, and its forks' (e.g. Spark)
interface ISellCheckerDepositToken {
  function POOL() external view returns (address);

  function UNDERLYING_ASSET_ADDRESS() external view returns (address);
}

/// The lending pool of a deposit token
interface ISellCheckerLendingPool {
  function withdraw(address asset, uint256 amount, address to) external returns (uint256);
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
 *
 * A lending deposit (e.g. an aToken) can fail to be sold while it secures a loan, though the
 * account can withdraw it. So when no sale of one goes through, a part of it is withdrawn and what
 * comes out is sold instead.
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
  // The most gas reading an address from a token may take
  uint256 private constant ADDRESS_GAS_LIMIT = 100_000;
  // The most gas withdrawing a lending deposit and selling what comes out may take: finding the
  // pools of what comes out (see MIN_TOKEN_GAS), the withdrawal and a sale
  uint256 private constant WITHDRAWAL_GAS_LIMIT = 4_000_000;
  // The share of a lending deposit that is withdrawn, 1%. Small, as the rest may secure a loan.
  uint256 private constant WITHDRAWN_SHARE = 100;
  // The lowest and highest prices a Uniswap v3 swap can move to, plus and minus one
  uint160 private constant MIN_SQRT_PRICE_LIMIT = 4295128740;
  uint160 private constant MAX_SQRT_PRICE_LIMIT =
    1461446703485210103287273052203988822378723970341;
  // How far a sale can move the square root of a concentrated liquidity pool's price, in basis
  // points: 0.5%, so the price itself by about 1%. Every price a sale goes through takes gas, so
  // without a limit, a sale that is large for the pool, or into a pool with little or no
  // liquidity, takes more than SALE_GAS_LIMIT.
  uint256 private constant MAX_SQRT_PRICE_MOVE_BPS = 50;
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
    /// A sale went through, of the token or of what a part of it was withdrawn for
    Sold,
    /// Every sale that was tried failed, and the token isn't a lending deposit that can be withdrawn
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
  error WithdrawalFailed();
  error NotCalledBySelf();
  error NotCalledByOwner();
  error UnexpectedCallback();

  // The sale into a concentrated liquidity pool in progress, which the pool's callback pays for
  address private activePool;
  address private activeOwner;
  address private activeToken;
  uint256 private activeAmount;

  /**
   * @param owner the account whose tokens are sold. It must have approved this contract and be the
   * caller, so that nothing the check calls can start another one and change its results.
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
    if (msg.sender != owner) revert NotCalledByOwner();

    checks = new SaleCheck[](tokens.length);

    for (; checkedCount < tokens.length; checkedCount++) {
      if (gasleft() < MIN_TOKEN_GAS + GAS_RESERVE) break;

      (SaleCheck memory check, bool isChecked) = checkSale(
        owner,
        tokens[checkedCount],
        amounts[checkedCount],
        search
      );
      // Asking again for the first token wouldn't give it more gas, so when its sales failed and
      // only the gas for the withdrawal is missing, it stays a failed one
      bool isFailedWithAllGas = checkedCount == 0 && check.status == SaleStatus.Failed;
      if (!isChecked && !isFailedWithAllGas) break;

      checks[checkedCount] = check;
    }
  }

  /**
   * Sells the token into its pools, deepest first, until a sale goes through. When they all fail,
   * tries to withdraw it as a lending deposit.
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

    if (!hasFailedSale) return (check, true);

    return checkWithdrawal(owner, token, amountToSell, search);
  }

  /**
   * Withdraws a part of a token that couldn't be sold from the lending pool it names, and sells
   * what comes out. Neither the token nor the pool is trusted: the check passes only when what was
   * withdrawn arrives and can be sold.
   * @return check `Sold` when it could, with the selling fee of what came out, `Failed` otherwise,
   * also when there's not enough gas left to tell
   * @return isChecked false when there's not enough gas left to tell, so the token should be asked
   * for again in a call with more gas
   */
  function checkWithdrawal(
    address owner,
    address token,
    uint256 amount,
    PoolSearch calldata search
  ) internal returns (SaleCheck memory check, bool isChecked) {
    check.status = SaleStatus.Failed;

    address lendingPool = readAddress(token, ISellCheckerDepositToken.POOL.selector);
    if (lendingPool == address(0)) return (check, true);
    address underlying = readAddress(
      token,
      ISellCheckerDepositToken.UNDERLYING_ASSET_ADDRESS.selector
    );
    if (underlying == address(0)) return (check, true);

    // A call can pass on at most 63/64 of the gas that is left
    if (gasleft() < (WITHDRAWAL_GAS_LIMIT * 64) / 63 + GAS_RESERVE) return (check, false);

    (bool isSold, bytes32 result, ) = callWithShortResult(
      address(this),
      WITHDRAWAL_GAS_LIMIT,
      abi.encodeCall(
        this.withdrawAndSell,
        (owner, token, amount / WITHDRAWN_SHARE, lendingPool, underlying, search)
      ),
      false
    );
    if (isSold) check = SaleCheck({ status: SaleStatus.Sold, sellFeeBps: uint256(result) });
    return (check, true);
  }

  /// The address a getter without arguments returns, or no address when it doesn't return one
  function readAddress(address target, bytes4 selector) internal returns (address) {
    (bool success, bytes32 result, uint256 resultSize) = callWithShortResult(
      target,
      ADDRESS_GAS_LIMIT,
      abi.encodeWithSelector(selector),
      true
    );
    if (!success || resultSize < 32) return address(0);

    return address(uint160(uint256(result)));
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

  /**
   * Takes `amount` of the owner's lending deposit, withdraws it from the lending pool and sells
   * what comes out, unless that's already what tokens are sold for. Called only by this contract,
   * so that a failed withdrawal is undone.
   * @return sellFeeBps the share, in basis points, of what came out that didn't reach the pool it
   * was sold into
   */
  function withdrawAndSell(
    address owner,
    address token,
    uint256 amount,
    address lendingPool,
    address underlying,
    PoolSearch calldata search
  ) external returns (uint256 sellFeeBps) {
    if (msg.sender != address(this)) revert NotCalledBySelf();

    transferFrom(token, owner, address(this), amount);
    uint256 deposited = ISellCheckerToken(token).balanceOf(address(this));
    uint256 balanceBefore = ISellCheckerToken(underlying).balanceOf(address(this));
    ISellCheckerLendingPool(lendingPool).withdraw(underlying, deposited, address(this));
    uint256 withdrawn = ISellCheckerToken(underlying).balanceOf(address(this)) - balanceBefore;
    // A deposit is withdrawn one for one, so what comes out is compared with what was taken from
    // the owner, not with what the token says has arrived. 1% is left for rounding.
    if (withdrawn == 0 || withdrawn < amount - amount / 100) revert WithdrawalFailed();

    if (isPairedToken(underlying, search)) return 0;

    // The sale takes what it sells with `transferFrom`, from this contract too
    // solhint-disable-next-line avoid-low-level-calls
    (bool isApproved, ) = underlying.call(
      abi.encodeWithSignature('approve(address,uint256)', address(this), type(uint256).max)
    );
    if (!isApproved) revert WithdrawalFailed();

    SalePool[] memory pools = findSalePools(underlying, search);
    for (uint256 i = 0; i < pools.length; i++) {
      if (pools[i].pool == address(0)) continue;

      try this.sell(address(this), underlying, withdrawn, pools[i]) returns (uint256 feeBps) {
        return feeBps;
      } catch {}
    }

    revert WithdrawalFailed();
  }

  /// Whether the token is one of those the others are sold for
  function isPairedToken(
    address token,
    PoolSearch calldata search
  ) internal pure returns (bool) {
    if (token == search.wrappedNative) return true;

    for (uint256 i = 0; i < search.stablecoins.length; i++) {
      if (token == search.stablecoins[i]) return true;
    }
    return false;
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
    // 0.1% and two wei are held back to pay with, as tokens that move a wei or two less than asked
    // (e.g. stETH) would otherwise get the payment rejected
    uint256 heldBack = amount / 1000 + 2;
    if (amount <= heldBack) revert InconclusiveSale();
    uint256 amountToSell = amount - heldBack;

    bool zeroForOne = ISellCheckerConcentratedPool(pool.pool).token0() == token;
    uint160 sqrtPriceLimit = getSqrtPriceLimit(pool.pool, zeroForOne);
    if (sqrtPriceLimit == 0) {
      // No token can be sold into the pool, but one that can't even be moved to it is still reported
      transferFrom(token, owner, pool.pool, amount);
      revert InconclusiveSale();
    }

    uint256 pairedBalanceBefore = ISellCheckerToken(pool.pairedToken).balanceOf(address(this));
    activePool = pool.pool;
    activeOwner = owner;
    activeToken = token;
    activeAmount = amount;
    uint256 poolBalanceBefore = ISellCheckerToken(token).balanceOf(pool.pool);
    ISellCheckerConcentratedPool(pool.pool).swap(
      address(this),
      zeroForOne,
      int256(amountToSell),
      sqrtPriceLimit,
      ''
    );
    activePool = address(0);

    if (ISellCheckerToken(pool.pairedToken).balanceOf(address(this)) <= pairedBalanceBefore)
      revert InconclusiveSale();

    // A DEX router pays the pool the exact amount it asks for, so the pool rejects the sale of a
    // token that keeps part of it
    uint256 arrived = ISellCheckerToken(token).balanceOf(pool.pool) - poolBalanceBefore;
    if (arrived < amountToSell) revert TransferFailed();

    return 0;
  }

  /// The price the sale stops at (see MAX_SQRT_PRICE_MOVE_BPS), or 0 when the price can't move
  function getSqrtPriceLimit(address pool, bool zeroForOne) internal view returns (uint160) {
    uint256 sqrtPrice = ISellCheckerConcentratedPool(pool).slot0();
    // The pool was created but never given a price, or its price can't move further, e.g. as all
    // its liquidity was bought. Nothing can be sold into it, whatever the token is.
    bool canMove = zeroForOne
      ? sqrtPrice > MIN_SQRT_PRICE_LIMIT
      : sqrtPrice != 0 && sqrtPrice < MAX_SQRT_PRICE_LIMIT;
    if (!canMove) return 0;

    if (zeroForOne) {
      uint256 lowest = (sqrtPrice * (BPS - MAX_SQRT_PRICE_MOVE_BPS)) / BPS;
      return lowest < MIN_SQRT_PRICE_LIMIT ? MIN_SQRT_PRICE_LIMIT : uint160(lowest);
    }

    uint256 highest = (sqrtPrice * (BPS + MAX_SQRT_PRICE_MOVE_BPS)) / BPS;
    return highest > MAX_SQRT_PRICE_LIMIT ? MAX_SQRT_PRICE_LIMIT : uint160(highest);
  }

  function uniswapV3SwapCallback(int256, int256, bytes calldata) external {
    payForSwap();
  }

  function pancakeV3SwapCallback(int256, int256, bytes calldata) external {
    payForSwap();
  }

  /**
   * Pays with all that is sold, though the pool asks for less when the sale stops at the price
   * limit, so that a token that refuses to be sold in that amount doesn't go unnoticed
   */
  function payForSwap() internal {
    if (msg.sender != activePool || activePool == address(0)) revert UnexpectedCallback();

    transferFrom(activeToken, activeOwner, msg.sender, activeAmount);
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
