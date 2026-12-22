// SPDX-License-Identifier: agpl-3.0
pragma solidity ^0.8.19;

interface IPoolFinderToken {
  function balanceOf(address account) external view returns (uint256);
}

interface IUniswapV2Factory {
  function getPair(address tokenA, address tokenB) external view returns (address);
}

interface IUniswapV3Factory {
  function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address);
}

/// Velodrome v2, Aerodrome and their forks
interface ISolidlyFactory {
  function getPool(address tokenA, address tokenB, bool stable) external view returns (address);
}

/// Velodrome's and Aerodrome's concentrated liquidity (Slipstream)
interface ISlipstreamFactory {
  function getPool(address tokenA, address tokenB, int24 tickSpacing) external view returns (address);
}

/// Curve's stableswap-ng, twocrypto-ng and tricrypto-ng factories
interface ICurveFactory {
  /// The `i`th pool of the two coins, or no address once there are no more. Some revert instead.
  function find_pool_for_coins(address from, address to, uint256 i) external view returns (address);
}

/**
 * Finds a token's deepest pool against another token on the network's main DEXes: the pool that
 * holds the most of the other token. Shared by the deployless contracts that read pools, such as
 * `PriceGetter` and `SellChecker`.
 */
abstract contract PoolFinder {
  // The most Curve pools of two coins looked up in one factory, as each lookup costs gas. A
  // factory lists them in the order they were created, empty ones included, so a deep pool can
  // come after several empty ones (e.g. PYUSD and USDC on Ethereum: third, after two empty ones).
  uint256 private constant MAX_CURVE_POOLS_PER_PAIR = 10;

  /// How the factory looks up the pool of two tokens
  enum FactoryKind {
    /// `getPair(tokenA, tokenB)`
    UniswapV2,
    /// `getPool(tokenA, tokenB, fee)`, for each fee in `params`
    UniswapV3,
    /// `getPool(tokenA, tokenB, stable)`, for both a stable and a volatile pool
    Solidly,
    /// `getPool(tokenA, tokenB, tickSpacing)`, for each tick spacing in `params`
    Slipstream,
    /// `find_pool_for_coins(tokenA, tokenB, i)`, for up to MAX_CURVE_POOLS_PER_PAIR pools
    Curve
  }

  struct PoolFactory {
    address factory;
    FactoryKind kind;
    /// The fees (UniswapV3) or tick spacings (Slipstream) to look up pools for
    uint256[] params;
  }

  /// Where to look for a token's pools
  struct PoolSearch {
    address wrappedNative;
    /// USD stablecoins, each counted as worth $1
    address[] stablecoins;
    PoolFactory[] factories;
  }

  /// A pool found for a token, with how much it holds of the token it's paired with
  struct FoundPool {
    /// No address when no pool was found
    address pool;
    /// The kind of the factory that created it, which tells how to trade with it
    FactoryKind kind;
    uint256 reserve;
  }

  /**
   * The pool of `token` against `pairedToken` that holds the most of `pairedToken`, across the
   * factories. Curve's pools are left out when `includesCurve` is false.
   */
  function findDeepestPool(
    PoolFactory[] calldata factories,
    address token,
    address pairedToken,
    bool includesCurve
  ) internal view returns (FoundPool memory deepest) {
    for (uint256 i = 0; i < factories.length; i++) {
      if (!includesCurve && factories[i].kind == FactoryKind.Curve) continue;

      FoundPool memory pool = findFactoryDeepestPool(factories[i], token, pairedToken);
      if (pool.reserve > deepest.reserve) deepest = pool;
    }
  }

  function findFactoryDeepestPool(
    PoolFactory calldata poolFactory,
    address token,
    address pairedToken
  ) internal view returns (FoundPool memory deepest) {
    if (poolFactory.kind == FactoryKind.UniswapV2) {
      try IUniswapV2Factory(poolFactory.factory).getPair(token, pairedToken) returns (address pool) {
        return toFoundPool(pool, poolFactory.kind, pairedToken);
      } catch {
        return deepest;
      }
    }

    if (poolFactory.kind == FactoryKind.Solidly) {
      for (uint256 i = 0; i < 2; i++) {
        try ISolidlyFactory(poolFactory.factory).getPool(token, pairedToken, i == 1) returns (
          address pool
        ) {
          FoundPool memory solidlyPool = toFoundPool(pool, poolFactory.kind, pairedToken);
          if (solidlyPool.reserve > deepest.reserve) deepest = solidlyPool;
        } catch {}
      }
      return deepest;
    }

    if (poolFactory.kind == FactoryKind.Curve) {
      for (uint256 i = 0; i < MAX_CURVE_POOLS_PER_PAIR; i++) {
        try ICurveFactory(poolFactory.factory).find_pool_for_coins(token, pairedToken, i) returns (
          address pool
        ) {
          if (pool == address(0)) break;

          FoundPool memory curvePool = toFoundPool(pool, poolFactory.kind, pairedToken);
          if (curvePool.reserve > deepest.reserve) deepest = curvePool;
        } catch {
          break;
        }
      }
      return deepest;
    }

    for (uint256 i = 0; i < poolFactory.params.length; i++) {
      address pool = getConcentratedPool(poolFactory, token, pairedToken, poolFactory.params[i]);
      FoundPool memory concentratedPool = toFoundPool(pool, poolFactory.kind, pairedToken);
      if (concentratedPool.reserve > deepest.reserve) deepest = concentratedPool;
    }
  }

  /// The UniswapV3 or Slipstream pool for the fee or tick spacing, or no address
  function getConcentratedPool(
    PoolFactory calldata poolFactory,
    address token,
    address pairedToken,
    uint256 param
  ) internal view returns (address) {
    if (poolFactory.kind == FactoryKind.UniswapV3) {
      try IUniswapV3Factory(poolFactory.factory).getPool(token, pairedToken, uint24(param)) returns (
        address pool
      ) {
        return pool;
      } catch {
        return address(0);
      }
    }

    try
      ISlipstreamFactory(poolFactory.factory).getPool(token, pairedToken, int24(int256(param)))
    returns (address pool) {
      return pool;
    } catch {
      return address(0);
    }
  }

  /// The pool with what it holds of `pairedToken`, or an empty one when it holds none
  function toFoundPool(
    address pool,
    FactoryKind kind,
    address pairedToken
  ) internal view returns (FoundPool memory found) {
    uint256 reserve = getReserve(pool, pairedToken);
    if (reserve == 0) return found;

    found = FoundPool({ pool: pool, kind: kind, reserve: reserve });
  }

  /// How much of `pairedToken` the pool holds: what it really has, not what its liquidity
  /// suggests
  function getReserve(address pool, address pairedToken) internal view returns (uint256) {
    if (pool == address(0)) return 0;

    try IPoolFinderToken(pairedToken).balanceOf(pool) returns (uint256 balance) {
      return balance;
    } catch {
      return 0;
    }
  }
}
