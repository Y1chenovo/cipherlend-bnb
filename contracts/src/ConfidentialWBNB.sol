// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";

/**
 * @title ConfidentialWBNB
 * @notice Zama FHEVM ERC-7984 confidential wrapper around MockWBNB (6 decimals, rate() == 1).
 * @dev    Inherits ZamaBscConfig so it automatically binds to the official Zama FHEVM coprocessor,
 *         ACL, and KMS verifier on BNB Smart Chain Mainnet (56), BSC Testnet (97), and local Foundry (31337).
 */
contract ConfidentialWBNB is ZamaBscConfig, ERC7984ERC20Wrapper {
    constructor(IERC20 underlyingToken)
        ERC7984("Confidential Wrapped BNB", "cWBNB", "https://cipherlend.bnb.privacy/metadata/cwbnb.json")
        ERC7984ERC20Wrapper(underlyingToken)
    {}
}
