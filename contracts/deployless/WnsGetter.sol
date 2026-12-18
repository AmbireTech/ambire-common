// SPDX-License-Identifier: agpl-3.0
pragma solidity ^0.8.19;

interface IWns {
  function reverseResolve(address addr) external view returns (string memory);

  function expiresAt(uint256 id) external view returns (uint256);

  function primaryName(address addr) external view returns (uint256);

  function inGracePeriod(uint256 id) external view returns (bool);

  function ownerOf(uint256 id) external view returns (address);
}

contract WnsGetter {
  struct ReverseLookupResult {
    string resolvedName;
    // True when the reverse call for this address reverted, so the caller can retry it
    bool failed;
  }

  struct ExpiryResult {
    // Registration expiry, in seconds. 0 when the name is not registered
    uint256 expiry;
    // block.timestamp of the eth_call, so the caller's updatedAt is consistent with the expiry snapshot
    uint256 blockTimestamp;
  }

  function getNames(
    address wns,
    address[] calldata addresses
  ) external view returns (ReverseLookupResult[] memory results) {
    uint256 len = addresses.length;
    results = new ReverseLookupResult[](len);

    for (uint256 i = 0; i < len; i++) {
      if (addresses[i] == address(0)) continue;

      // A revert for one address should not fail the whole batch
      try this.getReverseName(wns, addresses[i]) returns (string memory resolvedName) {
        results[i].resolvedName = resolvedName;
      } catch {
        results[i].failed = true;
      }
    }
  }

  function getReverseName(
    address wns,
    address lookupAddress
  ) external view returns (string memory resolvedName) {
    resolvedName = IWns(wns).reverseResolve(lookupAddress);
  }

  function getExpiry(address wns, uint256 id) external view returns (ExpiryResult memory result) {
    result.blockTimestamp = block.timestamp;
    result.expiry = IWns(wns).expiresAt(id);
  }

  // WNS returns no name for an address once the name expires, so this reads the stored records.
  // The owner is checked because a transfer leaves the primary name of the previous owner in place
  function isHeldInGracePeriod(
    address wns,
    uint256 id,
    address holder
  ) external view returns (bool) {
    return
      IWns(wns).primaryName(holder) == id &&
      IWns(wns).inGracePeriod(id) &&
      IWns(wns).ownerOf(id) == holder;
  }
}
