// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title MockWBNB
 * @notice 6-decimal test collateral ERC-20 on BNB Smart Chain Testnet designed to wrap 1:1
 *         into ConfidentialWBNB (ERC-7984) alongside Zama's official 6-decimal USDCMock / cUSDCMock.
 * @dev    Strictly for BSC Testnet demonstration. Includes a per-call faucet cap so testnet
 *         evaluators can mint collateral without risking uint64 wrapper supply overflow.
 */
contract MockWBNB is ERC20 {
    uint256 public constant MAX_FAUCET_MINT = 1_000 * 10 ** 6; // 1,000 tWBNB per faucet call

    error FaucetAmountExceedsCap(uint256 requested, uint256 maxAllowed);

    constructor() ERC20("Wrapped BNB (CipherLend Testnet)", "tWBNB") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /**
     * @notice Permissionless testnet faucet mint, capped at 1,000 tWBNB per call.
     */
    function mint(address to, uint256 amount) external {
        if (amount > MAX_FAUCET_MINT) {
            revert FaucetAmountExceedsCap(amount, MAX_FAUCET_MINT);
        }
        _mint(to, amount);
    }
}
