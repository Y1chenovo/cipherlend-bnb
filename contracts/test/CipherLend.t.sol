// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {LibForgeFhevmHCU} from "@fhevm/forge/_host/LibForgeFhevmHCU.sol";
import {ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {MockWBNB} from "../src/MockWBNB.sol";
import {ConfidentialWBNB} from "../src/ConfidentialWBNB.sol";
import {CipherLend} from "../src/CipherLend.sol";

/// @dev Local test mirror of official BSC Testnet USDCMock (6 decimals).
contract LocalUSDCMock is ERC20 {
    constructor() ERC20("USD Coin Mock", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @dev Local test mirror of official BSC Testnet cUSDCMock (ERC7984ERC20Wrapper, 6 decimals, rate=1).
contract LocalCUSDCMock is ZamaBscConfig, ERC7984ERC20Wrapper {
    constructor(IERC20 underlyingToken)
        ERC7984("Confidential USDC", "cUSDC", "")
        ERC7984ERC20Wrapper(underlyingToken)
    {}
}

contract CipherLendTest is TestFhevm {
    MockWBNB internal wbnb;
    ConfidentialWBNB internal cWbnb;
    LocalUSDCMock internal usdc;
    LocalCUSDCMock internal cUsdc;
    CipherLend internal lend;

    uint256 internal constant OWNER_PK = 0xA11CE01;
    uint256 internal constant LP_PK = 0xA11CE02;
    uint256 internal constant ALICE_PK = 0xA11CE03;
    uint256 internal constant LIQUIDATOR_PK = 0xA11CE04;
    uint256 internal constant AUDITOR_PK = 0xA11CE05;
    uint256 internal constant STRANGER_PK = 0xA11CE06;

    address internal owner;
    address internal lp;
    address internal alice;
    address internal liquidator;
    address internal auditor;
    address internal stranger;

    uint64 internal constant INITIAL_WBNB_PRICE = 600_000_000; // $600.00 (6 decimals)
    uint16 internal constant MAX_LTV_BPS = 7_500; // 75.00%
    uint16 internal constant LIQ_THRESHOLD_BPS = 8_250; // 82.50%
    uint16 internal constant LIQ_BONUS_BPS = 500; // 5.00%
    uint64 internal constant MAX_STALENESS = 1 days;

    function setUp() public override {
        super.setUp();

        owner = vm.addr(OWNER_PK);
        lp = vm.addr(LP_PK);
        alice = vm.addr(ALICE_PK);
        liquidator = vm.addr(LIQUIDATOR_PK);
        auditor = vm.addr(AUDITOR_PK);
        stranger = vm.addr(STRANGER_PK);

        vm.startPrank(owner);
        wbnb = new MockWBNB();
        cWbnb = new ConfidentialWBNB(IERC20(address(wbnb)));
        usdc = new LocalUSDCMock();
        cUsdc = new LocalCUSDCMock(IERC20(address(usdc)));
        lend = new CipherLend(
            address(cWbnb),
            address(cUsdc),
            INITIAL_WBNB_PRICE,
            MAX_LTV_BPS,
            LIQ_THRESHOLD_BPS,
            LIQ_BONUS_BPS,
            MAX_STALENESS,
            owner
        );
        vm.stopPrank();

        // Provision LP with 20,000 cUSDC and supply 15,000 cUSDC into the CipherLend pool
        _mintAndWrapUsdc(lp, 20_000e6);
        _setOperators(lp);
        _supplyLiquidity(lp, 15_000e6);

        // Provision Alice with 10 cWBNB ($6,000 at $600/WBNB) and 1,000 cUSDC for repayments
        _mintAndWrapWbnb(alice, 10e6);
        _mintAndWrapUsdc(alice, 1_000e6);
        _setOperators(alice);

        // Provision Liquidator with 5,000 cUSDC
        _mintAndWrapUsdc(liquidator, 5_000e6);
        _setOperators(liquidator);
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    function _mintAndWrapUsdc(address user, uint256 amount) internal {
        vm.startPrank(user);
        usdc.mint(user, amount);
        usdc.approve(address(cUsdc), amount);
        cUsdc.wrap(user, amount);
        vm.stopPrank();
    }

    function _mintAndWrapWbnb(address user, uint256 amount) internal {
        vm.startPrank(user);
        wbnb.mint(user, amount);
        wbnb.approve(address(cWbnb), amount);
        cWbnb.wrap(user, amount);
        vm.stopPrank();
    }

    function _setOperators(address user) internal {
        vm.startPrank(user);
        uint48 until = uint48(block.timestamp + 30 days);
        cWbnb.setOperator(address(lend), until);
        cUsdc.setOperator(address(lend), until);
        vm.stopPrank();
    }

    function _supplyLiquidity(address provider, uint64 amount) internal {
        (externalEuint64 encAmt, bytes memory proof) = encryptUint64(amount, address(lend), provider);
        vm.prank(provider);
        lend.supplyLiquidity(encAmt, proof);
    }

    function _depositCollateral(address borrower, uint64 amount) internal {
        (externalEuint64 encAmt, bytes memory proof) = encryptUint64(amount, address(lend), borrower);
        vm.prank(borrower);
        lend.depositCollateral(encAmt, proof);
    }

    function _withdrawCollateral(address borrower, uint64 amount) internal {
        (externalEuint64 encAmt, bytes memory proof) = encryptUint64(amount, address(lend), borrower);
        vm.prank(borrower);
        lend.withdrawCollateral(encAmt, proof);
    }

    function _borrow(address borrower, uint64 amount) internal {
        (externalEuint64 encAmt, bytes memory proof) = encryptUint64(amount, address(lend), borrower);
        vm.prank(borrower);
        lend.borrow(encAmt, proof);
    }

    function _repay(address borrower, uint64 amount) internal {
        (externalEuint64 encAmt, bytes memory proof) = encryptUint64(amount, address(lend), borrower);
        vm.prank(borrower);
        lend.repay(encAmt, proof);
    }

    function _userPosition(address user, uint256 pk) internal returns (uint64 col, uint64 dbt) {
        (euint64 colHandle, euint64 dbtHandle,,,) = lend.getPositionHandles(user);
        col = decrypt(colHandle, address(lend), pk);
        dbt = decrypt(dbtHandle, address(lend), pk);
    }

    // -------------------------------------------------------------------------
    // 1. Core Encrypted Deposit / Borrow / Repay / Withdraw Lifecycle
    // -------------------------------------------------------------------------

    function test_FullConfidentialLifecycle() public {
        // Alice deposits 5 cWBNB ($3,000 value -> max borrow $2,250 at 75% LTV)
        _depositCollateral(alice, 5e6);

        (uint64 col, uint64 dbt) = _userPosition(alice, ALICE_PK);
        assertEq(col, 5e6, "collateral mismatch");
        assertEq(dbt, 0, "initial debt should be 0");

        // Alice borrows 1,500 cUSDC (50% LTV — healthy)
        _borrow(alice, 1_500e6);
        (col, dbt) = _userPosition(alice, ALICE_PK);
        assertEq(col, 5e6);
        assertEq(dbt, 1_500e6, "borrowed debt mismatch");

        uint64 aliceUsdc = decrypt(cUsdc.confidentialBalanceOf(alice), address(cUsdc), ALICE_PK);
        assertEq(aliceUsdc, 2_500e6, "alice should hold 1000 initial + 1500 borrowed");

        // Alice repays 2,000 cUSDC (exceeds her 1,500 debt -> must cap at 1,500 without overpayment!)
        _repay(alice, 2_000e6);
        (col, dbt) = _userPosition(alice, ALICE_PK);
        assertEq(dbt, 0, "debt should be fully repaid");

        aliceUsdc = decrypt(cUsdc.confidentialBalanceOf(alice), address(cUsdc), ALICE_PK);
        assertEq(aliceUsdc, 1_000e6, "overpayment must be prevented via FHE.min");

        // Alice withdraws all 5 cWBNB collateral
        _withdrawCollateral(alice, 5e6);
        (col, dbt) = _userPosition(alice, ALICE_PK);
        assertEq(col, 0, "collateral should be 0 after full withdrawal");

        uint64 aliceWbnb = decrypt(cWbnb.confidentialBalanceOf(alice), address(cWbnb), ALICE_PK);
        assertEq(aliceWbnb, 10e6, "alice should recover full 10 cWBNB");
    }

    // -------------------------------------------------------------------------
    // 2. Branchless Anti-Probing Solvency Enforcement (Zero Reverts on Violations)
    // -------------------------------------------------------------------------

    function test_BranchlessOverLtvBorrowAndWithdrawSilentlyZero() public {
        // Alice deposits 2 cWBNB ($1,200 -> 75% max borrow = $900)
        _depositCollateral(alice, 2e6);

        // Attempt to borrow 901 cUSDC ($1 over LTV) — MUST NOT REVERT, must settle 0!
        _borrow(alice, 901e6);
        (uint64 col, uint64 dbt) = _userPosition(alice, ALICE_PK);
        assertEq(col, 2e6);
        assertEq(dbt, 0, "over-LTV borrow must silently settle to 0");

        // Exact boundary borrow: 900 cUSDC (exact 75.00% LTV) — MUST SUCCEED!
        _borrow(alice, 900e6);
        (col, dbt) = _userPosition(alice, ALICE_PK);
        assertEq(dbt, 900e6, "exact 75% LTV borrow must succeed");

        // Attempt to withdraw even 0.000001 cWBNB at 75% LTV — MUST NOT REVERT, must settle 0!
        _withdrawCollateral(alice, 1);
        (col, dbt) = _userPosition(alice, ALICE_PK);
        assertEq(col, 2e6, "LTV-violating withdrawal must silently settle to 0");

        // Repay 300 cUSDC -> debt = 600 cUSDC -> needs $800 collateral = 1.333334 cWBNB -> can withdraw 0.5 cWBNB
        _repay(alice, 300e6);
        _withdrawCollateral(alice, 500_000); // 0.5 cWBNB -> remaining 1.5 cWBNB ($900), 600/900 = 66.7% <= 75%
        (col, dbt) = _userPosition(alice, ALICE_PK);
        assertEq(col, 1_500_000, "solvent partial withdrawal must succeed");
        assertEq(dbt, 600e6);
    }

    function test_BranchlessLpLiquidityCapProtectsUtilization() public {
        // Alice deposits 10 cWBNB ($6,000) and borrows 4,000 cUSDC from the 15,000 pool (11,000 available)
        _depositCollateral(alice, 10e6);
        _borrow(alice, 4_000e6);

        // LP attempts to withdraw all 15,000 cUSDC — must branchlessly cap at 11,000 available!
        (externalEuint64 encAmt, bytes memory proof) = encryptUint64(15_000e6, address(lend), lp);
        vm.prank(lp);
        lend.withdrawLiquidity(encAmt, proof);

        (euint64 lpDepHandle,,,,) = lend.getLiquidityHandles(lp);
        uint64 remainingLp = decrypt(lpDepHandle, address(lend), LP_PK);
        assertEq(remainingLp, 4_000e6, "LP remaining deposit should equal borrowed 4,000");

        uint64 lpUsdc = decrypt(cUsdc.confidentialBalanceOf(lp), address(cUsdc), LP_PK);
        assertEq(lpUsdc, 16_000e6, "LP should hold 5,000 unspent + 11,000 withdrawn");
    }

    function test_ZeroTransferInboundCannotCreatePhantomCollateral() public {
        // Stranger has 0 cWBNB, sets operator, tries to deposit 5 cWBNB -> ERC-7984 transfers 0
        _setOperators(stranger);
        _depositCollateral(stranger, 5e6);

        (uint64 col, uint64 dbt) = _userPosition(stranger, STRANGER_PK);
        assertEq(col, 0, "unfunded deposit must record 0 collateral");
        assertEq(dbt, 0);

        // Stranger tries to borrow 100 cUSDC -> must settle 0
        _borrow(stranger, 100e6);
        (, dbt) = _userPosition(stranger, STRANGER_PK);
        assertEq(dbt, 0, "phantom collateral borrow must settle 0");
    }

    // -------------------------------------------------------------------------
    // 3. 1-Bit Zero-Information Liquidation with Real KMS Proof Verification
    // -------------------------------------------------------------------------

    function test_HealthyPositionCannotBeLiquidated() public {
        // Alice deposits 2 cWBNB ($1,200) and borrows 720 cUSDC (60% LTV, well below 82.5% liq threshold)
        _depositCollateral(alice, 2e6);
        _borrow(alice, 720e6);

        vm.prank(liquidator);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);

        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);
        assertFalse(isUnderwater, "healthy position must decrypt to false");

        (externalEuint64 encRepay, bytes memory inputProof) = encryptUint64(720e6, address(lend), liquidator);
        vm.prank(liquidator);
        vm.expectRevert(CipherLend.PositionIsHealthy.selector);
        lend.executeLiquidation(alice, encRepay, inputProof, isUnderwater, decryptionProof);

        // Forging `isUnderwaterCleartext = true` with the false-handle's decryptionProof MUST revert!
        vm.prank(liquidator);
        vm.expectRevert();
        lend.executeLiquidation(alice, encRepay, inputProof, true, decryptionProof);
    }

    function test_PriceShock1BitLiquidationWithBonusAndKmsProof() public {
        // Alice deposits 2 cWBNB ($1,200 at $600) and borrows 800 cUSDC (66.67% LTV)
        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        // Market crash: WBNB drops to $450 -> collateral = $900, debt = $800 -> LTV = 88.89% > 82.50%!
        vm.prank(owner);
        lend.updatePrice(450_000_000);

        // Liquidator requests 1-bit underwater check
        vm.prank(liquidator);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);
        assertTrue(lend.isLiquidationCheckActive(alice));

        // Duplicate check while active must revert (anti-spam)
        vm.prank(stranger);
        vm.expectRevert();
        lend.requestLiquidationCheck(alice);

        // Real KMS threshold public decryption + signature proof
        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);
        assertTrue(isUnderwater, "underwater position must decrypt to true");

        // Liquidator submits 1,000 cUSDC maxRepay -> automatically capped to Alice's 800 cUSDC debt!
        // Expected seized cWBNB = (800e6 * 10500 * 100) / 450e6 = 1,866,666 raw (1.866666 cWBNB = $840 at $450)
        (externalEuint64 encRepay, bytes memory inputProof) = encryptUint64(1_000e6, address(lend), liquidator);
        vm.prank(liquidator);
        lend.executeLiquidation(alice, encRepay, inputProof, isUnderwater, decryptionProof);

        (uint64 aliceColAfter, uint64 aliceDebtAfter) = _userPosition(alice, ALICE_PK);
        assertEq(aliceDebtAfter, 0, "Alice debt must be cleared");
        assertEq(aliceColAfter, 2_000_000 - 1_866_666, "Alice must keep residual collateral");

        uint64 liqWbnb = decrypt(cWbnb.confidentialBalanceOf(liquidator), address(cWbnb), LIQUIDATOR_PK);
        uint64 liqUsdc = decrypt(cUsdc.confidentialBalanceOf(liquidator), address(cUsdc), LIQUIDATOR_PK);
        assertEq(liqWbnb, 1_866_666, "liquidator should receive collateral + 5% bonus");
        assertEq(liqUsdc, 5_000e6 - 800e6, "liquidator should only spend actual 800 debt");
        assertEq(lend.totalLiquidationsExecuted(), 1);

        // Replay of the executed proof MUST revert
        (externalEuint64 encRepay2, bytes memory inputProof2) = encryptUint64(100e6, address(lend), liquidator);
        vm.prank(liquidator);
        vm.expectRevert(abi.encodeWithSelector(CipherLend.LiquidationCheckAlreadyExecuted.selector, alice));
        lend.executeLiquidation(alice, encRepay2, inputProof2, isUnderwater, decryptionProof);
    }

    function test_BadDebtLiquidationCapsRepaymentToCoverableCollateral() public {
        // Alice deposits 2 cWBNB ($1,200) and borrows 800 cUSDC
        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        // Extreme flash crash: WBNB crashes to $300 -> 2 cWBNB = $600 < $800 debt!
        // Max coverable debt with 5% bonus = (2e6 * 300e6) / 1,050,000 = 571,428,571 ($571.428571)
        vm.prank(owner);
        lend.updatePrice(300_000_000);

        vm.prank(liquidator);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);
        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);
        assertTrue(isUnderwater);

        (externalEuint64 encRepay, bytes memory inputProof) = encryptUint64(800e6, address(lend), liquidator);
        vm.prank(liquidator);
        lend.executeLiquidation(alice, encRepay, inputProof, isUnderwater, decryptionProof);

        uint64 expectedMaxRepaid = uint64((uint256(2e6) * 300e6) / 1_050_000);
        uint64 expectedSeize = uint64((uint256(expectedMaxRepaid) * 1_050_000) / 300e6);

        uint64 liqUsdc = decrypt(cUsdc.confidentialBalanceOf(liquidator), address(cUsdc), LIQUIDATOR_PK);
        uint64 liqWbnb = decrypt(cWbnb.confidentialBalanceOf(liquidator), address(cWbnb), LIQUIDATOR_PK);
        assertEq(liqUsdc, 5_000e6 - expectedMaxRepaid, "liquidator must not overpay into bad debt");
        assertEq(liqWbnb, expectedSeize, "liquidator receives exact bonus-matched collateral");
    }

    function test_CollateralTopUpHomomorphicallyProtectsBorrower() public {
        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        vm.prank(owner);
        lend.updatePrice(450_000_000); // Underwater: 2 * 450 = $900, 800/900 = 88.9%

        vm.prank(liquidator);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);
        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);
        assertTrue(isUnderwater);

        // Alice rescues her vault by depositing +1 cWBNB before execution! (3 * 450 = $1350 -> 59.3% LTV < 82.5%)
        _depositCollateral(alice, 1e6);

        // Liquidation execution re-checks _isUnderwater homomorphically and silently settles to 0 seized / 0 repaid!
        (externalEuint64 encRepay, bytes memory inputProof) = encryptUint64(800e6, address(lend), liquidator);
        vm.prank(liquidator);
        lend.executeLiquidation(alice, encRepay, inputProof, isUnderwater, decryptionProof);

        (uint64 aliceCol, uint64 aliceDebt) = _userPosition(alice, ALICE_PK);
        assertEq(aliceCol, 3e6, "rescued borrower must lose 0 collateral");
        assertEq(aliceDebt, 800e6, "rescued borrower debt unchanged");

        uint64 liqUsdc = decrypt(cUsdc.confidentialBalanceOf(liquidator), address(cUsdc), LIQUIDATOR_PK);
        assertEq(liqUsdc, 5_000e6, "liquidator spends 0 cUSDC when borrower rescued vault");
    }

    function test_ZeroValueSpamCannotDoSLiquidation() public {
        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        vm.prank(owner);
        lend.updatePrice(450_000_000); // Underwater

        vm.prank(liquidator);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);
        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);
        assertTrue(isUnderwater);

        // Malicious borrower spams 0-value calls to bump positionNonce AND tries to overwrite check
        _depositCollateral(alice, 0);
        _borrow(alice, 0);
        _repay(alice, 0);
        vm.prank(alice);
        vm.expectRevert();
        lend.requestLiquidationCheck(alice);

        // Liquidator STILL succeeds and liquidates the underwater borrower!
        (externalEuint64 encRepay, bytes memory inputProof) = encryptUint64(1_000e6, address(lend), liquidator);
        vm.prank(liquidator);
        lend.executeLiquidation(alice, encRepay, inputProof, isUnderwater, decryptionProof);

        (, uint64 aliceDebtAfter) = _userPosition(alice, ALICE_PK);
        assertEq(aliceDebtAfter, 0, "0-value spam must NOT prevent liquidation");
    }

    function test_ThirdPartyFrontRunBlockedDuringExclusivityWindow() public {
        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        vm.prank(owner);
        lend.updatePrice(450_000_000);

        vm.prank(liquidator);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);
        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);

        // Stranger tries to front-run executeLiquidation with 0 repay during 60s exclusivity window -> MUST REVERT!
        _setOperators(stranger);
        (externalEuint64 encZero, bytes memory zeroProof) = encryptUint64(0, address(lend), stranger);
        vm.prank(stranger);
        vm.expectRevert();
        lend.executeLiquidation(alice, encZero, zeroProof, isUnderwater, decryptionProof);

        // Original requester succeeds immediately inside exclusivity window
        (externalEuint64 encRepay, bytes memory repayProof) = encryptUint64(1_000e6, address(lend), liquidator);
        vm.prank(liquidator);
        lend.executeLiquidation(alice, encRepay, repayProof, isUnderwater, decryptionProof);
        (, uint64 aliceDebtAfter) = _userPosition(alice, ALICE_PK);
        assertEq(aliceDebtAfter, 0);
    }

    function test_SetRiskParamsInvalidatesActiveLiquidationCheck() public {
        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        vm.prank(owner);
        lend.updatePrice(450_000_000); // epoch 2

        vm.prank(liquidator);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);
        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);

        // Governance raises liquidation threshold to 92% -> bumps epoch to 3!
        vm.prank(owner);
        lend.setRiskParams(7_500, 9_200, 500);

        (externalEuint64 encRepay, bytes memory inputProof) = encryptUint64(800e6, address(lend), liquidator);
        vm.prank(liquidator);
        vm.expectRevert(
            abi.encodeWithSelector(CipherLend.LiquidationCheckStaleOracle.selector, uint64(2), uint64(3))
        );
        lend.executeLiquidation(alice, encRepay, inputProof, isUnderwater, decryptionProof);
    }

    function test_DirectAuditorSwitchRotatesHandlesAndBlocksPreviousAuditor() public {
        _depositCollateral(alice, 4e6);
        _borrow(alice, 1_200e6);

        vm.prank(alice);
        lend.grantAuditorAccess(auditor);
        (euint64 oldCol,,,,) = lend.getPositionHandles(alice);
        assertEq(decrypt(oldCol, address(lend), AUDITOR_PK), 4e6);

        // Directly switch auditor to stranger without calling revokeAuditorAccess first
        vm.prank(alice);
        lend.grantAuditorAccess(stranger);
        (euint64 newCol, euint64 newDebt,, address activeAud,) = lend.getPositionHandles(alice);
        assertEq(activeAud, stranger);
        assertTrue(euint64.unwrap(newCol) != euint64.unwrap(oldCol), "switching auditor must rotate active handles");

        // New auditor can decrypt
        assertEq(decrypt(newCol, address(lend), STRANGER_PK), 4e6);
        assertEq(decrypt(newDebt, address(lend), STRANGER_PK), 1_200e6);

        // Old auditor MUST FAIL on rotated active handle
        vm.expectRevert();
        this.externalDecryptForTest(newCol, address(lend), AUDITOR_PK);
    }

    function test_OracleUpdateInvalidatesPendingLiquidationCheck() public {
        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        vm.prank(owner);
        lend.updatePrice(450_000_000); // epoch 2

        vm.prank(liquidator);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);
        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);
        assertTrue(isUnderwater);

        // Oracle rebounds back to $600 -> epoch 3!
        vm.prank(owner);
        lend.updatePrice(600_000_000);

        (externalEuint64 encRepay, bytes memory inputProof) = encryptUint64(800e6, address(lend), liquidator);
        vm.prank(liquidator);
        vm.expectRevert(
            abi.encodeWithSelector(CipherLend.LiquidationCheckStaleOracle.selector, uint64(2), uint64(3))
        );
        lend.executeLiquidation(alice, encRepay, inputProof, isUnderwater, decryptionProof);
    }

    function test_UnfundedLiquidatorSeizesZeroCollateral() public {
        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        vm.prank(owner);
        lend.updatePrice(450_000_000);

        _setOperators(stranger); // stranger has 0 cUSDC
        vm.prank(stranger);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);
        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);
        assertTrue(isUnderwater);

        (externalEuint64 encRepay, bytes memory inputProof) = encryptUint64(800e6, address(lend), stranger);
        vm.prank(stranger);
        lend.executeLiquidation(alice, encRepay, inputProof, isUnderwater, decryptionProof);

        (uint64 aliceCol, uint64 aliceDebt) = _userPosition(alice, ALICE_PK);
        assertEq(aliceCol, 2e6, "unfunded liquidator must seize 0 collateral");
        assertEq(aliceDebt, 800e6, "Alice debt must remain unchanged");
    }

    // -------------------------------------------------------------------------
    // 4. Selective Compliance Auditor ACL & Active Handle Rotation
    // -------------------------------------------------------------------------

    function test_SelectiveAuditorGrantAndRevokeRotatesHandles() public {
        _depositCollateral(alice, 4e6);
        _borrow(alice, 1_200e6);

        // Grant auditor selective read access
        vm.prank(alice);
        lend.grantAuditorAccess(auditor);

        (euint64 colHandle, euint64 dbtHandle,, address activeAuditor,) = lend.getPositionHandles(alice);
        assertEq(activeAuditor, auditor);

        // Auditor can decrypt both collateral and debt
        assertEq(decrypt(colHandle, address(lend), AUDITOR_PK), 4e6);
        assertEq(decrypt(dbtHandle, address(lend), AUDITOR_PK), 1_200e6);

        // Subsequent position update continues propagating ACL to authorized auditor
        _borrow(alice, 300e6);
        (, euint64 dbtHandleAfter,,,) = lend.getPositionHandles(alice);
        assertEq(decrypt(dbtHandleAfter, address(lend), AUDITOR_PK), 1_500e6);

        // Revoke auditor — active handles rotate immediately!
        vm.prank(alice);
        lend.revokeAuditorAccess();

        (euint64 rotatedCol, euint64 rotatedDbt,, address revokedAuditor,) = lend.getPositionHandles(alice);
        assertEq(revokedAuditor, address(0));
        assertTrue(euint64.unwrap(rotatedCol) != euint64.unwrap(colHandle), "collateral handle must rotate");
        assertTrue(euint64.unwrap(rotatedDbt) != euint64.unwrap(dbtHandleAfter), "debt handle must rotate");

        // Alice can still decrypt rotated handles
        assertEq(decrypt(rotatedCol, address(lend), ALICE_PK), 4e6);
        assertEq(decrypt(rotatedDbt, address(lend), ALICE_PK), 1_500e6);

        // Revoked auditor MUST FAIL to decrypt the rotated handles!
        vm.expectRevert();
        this.externalDecryptForTest(rotatedCol, address(lend), AUDITOR_PK);
    }

    function externalDecryptForTest(euint64 handle, address contractAddress, uint256 pk) external returns (uint64) {
        return decrypt(handle, contractAddress, pk);
    }

    // -------------------------------------------------------------------------
    // 5. Oracle Staleness, Pause Guardrails & Repayment Escape Hatch
    // -------------------------------------------------------------------------

    function test_StaleOracleBlocksBorrowAllowsDepositAndRepay() public {
        _depositCollateral(alice, 4e6);
        _borrow(alice, 1_000e6);

        // Advance time beyond MAX_STALENESS (1 day)
        vm.warp(block.timestamp + MAX_STALENESS + 1);

        // Borrow must revert with StaleOraclePrice
        (externalEuint64 encBorrow, bytes memory borrowProof) = encryptUint64(100e6, address(lend), alice);
        vm.prank(alice);
        vm.expectRevert();
        lend.borrow(encBorrow, borrowProof);

        // Deposit collateral & repay MUST STILL WORK (escape hatch!)
        _depositCollateral(alice, 1e6);
        _repay(alice, 400e6);
        (uint64 col, uint64 dbt) = _userPosition(alice, ALICE_PK);
        assertEq(col, 5e6);
        assertEq(dbt, 600e6);
    }

    function test_PausedProtocolAllowsRepayAndLpWithdraw() public {
        _depositCollateral(alice, 4e6);
        _borrow(alice, 1_000e6);

        vm.prank(owner);
        lend.setPaused(true);

        // Borrow blocked when paused
        (externalEuint64 encBorrow, bytes memory borrowProof) = encryptUint64(100e6, address(lend), alice);
        vm.prank(alice);
        vm.expectRevert(CipherLend.ProtocolPaused.selector);
        lend.borrow(encBorrow, borrowProof);

        // Repay still works when paused
        _repay(alice, 500e6);
        (, uint64 dbt) = _userPosition(alice, ALICE_PK);
        assertEq(dbt, 500e6);

        // LP withdraw of unborrowed funds still works when paused
        (externalEuint64 encW, bytes memory wProof) = encryptUint64(1_000e6, address(lend), lp);
        vm.prank(lp);
        lend.withdrawLiquidity(encW, wProof);
    }

    // -------------------------------------------------------------------------
    // 6. Expiry, Self-Liquidation Guard & Single-Tx Production HCU Telemetry
    // -------------------------------------------------------------------------

    function test_ExpiredLiquidationCheckRevertsAndAllowsFreshCheck() public {
        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        vm.prank(owner);
        lend.updatePrice(450_000_000);

        vm.prank(liquidator);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);
        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);
        assertTrue(isUnderwater);

        // Warp past CHECK_TTL (15 minutes)
        vm.warp(block.timestamp + lend.CHECK_TTL() + 1);
        assertFalse(lend.isLiquidationCheckActive(alice));

        (externalEuint64 encRepay, bytes memory inputProof) = encryptUint64(800e6, address(lend), liquidator);
        vm.prank(liquidator);
        vm.expectRevert();
        lend.executeLiquidation(alice, encRepay, inputProof, isUnderwater, decryptionProof);

        // Fresh check succeeds after expiry
        vm.prank(liquidator);
        ebool freshHandle = lend.requestLiquidationCheck(alice);
        assertTrue(ebool.unwrap(freshHandle) != bytes32(0));
        assertTrue(lend.isLiquidationCheckActive(alice));
    }

    function test_SelfLiquidationReverts() public {
        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        vm.prank(owner);
        lend.updatePrice(450_000_000);

        vm.prank(liquidator);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);
        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);

        (externalEuint64 encRepay, bytes memory inputProof) = encryptUint64(800e6, address(lend), alice);
        vm.prank(alice);
        vm.expectRevert(CipherLend.SelfLiquidationDisabled.selector);
        lend.executeLiquidation(alice, encRepay, inputProof, isUnderwater, decryptionProof);
    }

    function test_SingleTxProductionHCUBudgets() public {
        _depositCollateral(alice, 2e6);

        LibForgeFhevmHCU.resetHCU();
        _borrow(alice, 800e6);
        (uint256 borrowTxHcu, uint256 borrowDepthHcu) = LibForgeFhevmHCU.lastHCU();
        assertLt(borrowTxHcu, 20_000_000, "borrow tx HCU below 20M cap");
        assertLt(borrowDepthHcu, 5_000_000, "borrow depth HCU below 5M cap");

        vm.prank(owner);
        lend.updatePrice(450_000_000);

        LibForgeFhevmHCU.resetHCU();
        vm.prank(liquidator);
        ebool underwaterHandle = lend.requestLiquidationCheck(alice);
        (uint256 checkTxHcu, uint256 checkDepthHcu) = LibForgeFhevmHCU.lastHCU();
        assertLt(checkTxHcu, 5_000_000, "1-bit check tx HCU should be lightweight");
        assertLt(checkDepthHcu, 2_000_000, "1-bit check depth HCU should be lightweight");

        (bool isUnderwater, bytes memory decryptionProof) = decryptPublicWithSignatures(underwaterHandle);
        (externalEuint64 encRepay, bytes memory inputProof) = encryptUint64(800e6, address(lend), liquidator);

        LibForgeFhevmHCU.resetHCU();
        vm.prank(liquidator);
        lend.executeLiquidation(alice, encRepay, inputProof, isUnderwater, decryptionProof);
        (uint256 liqTxHcu, uint256 liqDepthHcu) = LibForgeFhevmHCU.lastHCU();
        assertLt(liqTxHcu, 20_000_000, "liquidation tx HCU below 20M cap");
        assertLt(liqDepthHcu, 5_000_000, "liquidation depth HCU below 5M cap");

        emit log_named_uint("borrow_tx_hcu", borrowTxHcu);
        emit log_named_uint("borrow_depth_hcu", borrowDepthHcu);
        emit log_named_uint("check_tx_hcu", checkTxHcu);
        emit log_named_uint("check_depth_hcu", checkDepthHcu);
        emit log_named_uint("liquidation_tx_hcu", liqTxHcu);
        emit log_named_uint("liquidation_depth_hcu", liqDepthHcu);
    }

    // -------------------------------------------------------------------------
    // 7. C1 Dust-Rounding Non-Loss Guard & C2 Combined Risk Parameter Bounds
    // -------------------------------------------------------------------------

    function test_TwoRoundResidualLiquidationDoesNotChargeForZeroCollateral() public {
        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        vm.prank(owner);
        lend.updatePrice(300_000_000);

        // Round 1: Liquidator covers max coverable ($571.428571) and seizes 1.999999 cWBNB
        LibForgeFhevmHCU.resetHCU();
        vm.prank(liquidator);
        ebool handle1 = lend.requestLiquidationCheck(alice);
        (bool underwater1, bytes memory proof1) = decryptPublicWithSignatures(handle1);
        assertTrue(underwater1);

        (externalEuint64 encRepay1, bytes memory inProof1) = encryptUint64(800e6, address(lend), liquidator);
        vm.prank(liquidator);
        lend.executeLiquidation(alice, encRepay1, inProof1, underwater1, proof1);

        uint64 liqUsdcAfterR1 = decrypt(cUsdc.confidentialBalanceOf(liquidator), address(cUsdc), LIQUIDATOR_PK);
        uint64 liqWbnbAfterR1 = decrypt(cWbnb.confidentialBalanceOf(liquidator), address(cWbnb), LIQUIDATOR_PK);
        (uint64 aliceColAfterR1, uint64 aliceDebtAfterR1) = _userPosition(alice, ALICE_PK);
        assertEq(aliceColAfterR1, 1, "expected 1 micro-unit residual collateral");
        assertGt(aliceDebtAfterR1, 0, "expected remaining bad debt");

        // Round 2: Residual 0.000001 cWBNB rounds seizure to 0 -> MUST charge 0 cUSDC!
        LibForgeFhevmHCU.resetHCU();
        vm.prank(liquidator);
        ebool handle2 = lend.requestLiquidationCheck(alice);
        (bool underwater2, bytes memory proof2) = decryptPublicWithSignatures(handle2);
        assertTrue(underwater2);

        (externalEuint64 encRepay2, bytes memory inProof2) = encryptUint64(800e6, address(lend), liquidator);
        vm.prank(liquidator);
        lend.executeLiquidation(alice, encRepay2, inProof2, underwater2, proof2);

        uint64 liqUsdcAfterR2 = decrypt(cUsdc.confidentialBalanceOf(liquidator), address(cUsdc), LIQUIDATOR_PK);
        uint64 liqWbnbAfterR2 = decrypt(cWbnb.confidentialBalanceOf(liquidator), address(cWbnb), LIQUIDATOR_PK);
        (uint64 aliceColAfterR2, uint64 aliceDebtAfterR2) = _userPosition(alice, ALICE_PK);

        assertEq(liqUsdcAfterR2, liqUsdcAfterR1, "C1: liquidator must pay 0 when seizure rounds to 0");
        assertEq(liqWbnbAfterR2, liqWbnbAfterR1, "C1: liquidator receives 0 collateral");
        assertEq(aliceColAfterR2, aliceColAfterR1, "C1: residual dust collateral unchanged");
        assertEq(aliceDebtAfterR2, aliceDebtAfterR1, "C1: borrower debt must not decrease without collateral transfer");
    }

    function test_ZeroBonusAndSmallNonZeroSeizureEnforcesValueNonLoss() public {
        // Set 0% liquidation bonus (75% LTV, 85% liq threshold, 0% bonus)
        vm.prank(owner);
        lend.setRiskParams(7_500, 8_500, 0);

        _depositCollateral(alice, 2e6);
        _borrow(alice, 800e6);

        // Drop price to $450 (LTV = 88.89% > 85%)
        vm.prank(owner);
        lend.updatePrice(450_000_000);

        // Request 600 micro-cUSDC ($0.000600) -> floor(600 / 450) = 1 micro-cWBNB ($0.000450 < $0.000600!)
        // Non-loss guard MUST block this under-valued non-zero seizure and settle 0!
        LibForgeFhevmHCU.resetHCU();
        vm.prank(liquidator);
        ebool h1 = lend.requestLiquidationCheck(alice);
        (bool u1, bytes memory p1) = decryptPublicWithSignatures(h1);
        assertTrue(u1);

        (externalEuint64 encSmall, bytes memory inSmall) = encryptUint64(600, address(lend), liquidator);
        vm.prank(liquidator);
        lend.executeLiquidation(alice, encSmall, inSmall, u1, p1);

        uint64 liqUsdc1 = decrypt(cUsdc.confidentialBalanceOf(liquidator), address(cUsdc), LIQUIDATOR_PK);
        uint64 liqWbnb1 = decrypt(cWbnb.confidentialBalanceOf(liquidator), address(cWbnb), LIQUIDATOR_PK);
        assertEq(liqUsdc1, 5_000e6, "under-valued small seizure must settle 0");
        assertEq(liqWbnb1, 0, "under-valued small seizure must transfer 0 collateral");

        // Now request exact multiple: 450_000_000 ($450) -> seizes 1_000_000 (1.0 cWBNB = $450 >= $450) -> SUCCEEDS!
        // Wait: Q40 floor(450e6 * floor(1e6*2^40/450e6) / 2^40) = 999_999 ($449.99955 < $450) at 0% bonus,
        // whereas with 1 bps (0.01%) bonus or 900 micro-cUSDC at $450 (exact divisor $450? Try $500 = power of 5 & 2!):
        // At $500? Even better: set bonus = 500 bps (5%) and check 1_000 micro-cUSDC at $450 -> seizes 2 ($900 < $1000 -> 0) vs 900 -> seizes 2 ($900 >= $900 -> PASS)!
        vm.prank(owner);
        lend.setRiskParams(7_500, 8_250, 500);

        LibForgeFhevmHCU.resetHCU();
        vm.prank(liquidator);
        ebool h2 = lend.requestLiquidationCheck(alice);
        (bool u2, bytes memory p2) = decryptPublicWithSignatures(h2);
        assertTrue(u2);

        (externalEuint64 encExact, bytes memory inExact) = encryptUint64(900, address(lend), liquidator);
        vm.prank(liquidator);
        lend.executeLiquidation(alice, encExact, inExact, u2, p2);

        uint64 liqUsdc2 = decrypt(cUsdc.confidentialBalanceOf(liquidator), address(cUsdc), LIQUIDATOR_PK);
        uint64 liqWbnb2 = decrypt(cWbnb.confidentialBalanceOf(liquidator), address(cWbnb), LIQUIDATOR_PK);
        assertEq(liqUsdc2, 5_000e6 - 900, "exact non-loss small liquidation must succeed");
        assertEq(liqWbnb2, 2, "2 micro-cWBNB ($0.000900) >= $0.000900 repaid");
    }

    function test_ExtremePriceLiquidationPassesNonLossGuard() public {
        // Test $1,000,000 collateral price (MAX_ORACLE_PRICE_USD6)
        vm.prank(owner);
        lend.updatePrice(1_000_000_000_000); // $1,000,000 per cWBNB

        // Deposit 0.002 cWBNB ($2,000) and borrow 1,400 cUSDC (70% LTV)
        _depositCollateral(alice, 2_000);
        _borrow(alice, 1_400e6);

        // Drop to $800,000 -> 0.002 cWBNB = $1,600, 1400/1600 = 87.5% > 82.5%
        vm.prank(owner);
        lend.updatePrice(800_000_000_000);

        LibForgeFhevmHCU.resetHCU();
        vm.prank(liquidator);
        ebool h = lend.requestLiquidationCheck(alice);
        (bool u, bytes memory p) = decryptPublicWithSignatures(h);
        assertTrue(u);

        (externalEuint64 encRepay, bytes memory inProof) = encryptUint64(1_400e6, address(lend), liquidator);
        vm.prank(liquidator);
        lend.executeLiquidation(alice, encRepay, inProof, u, p);

        uint64 liqWbnb = decrypt(cWbnb.confidentialBalanceOf(liquidator), address(cWbnb), LIQUIDATOR_PK);
        uint64 liqUsdc = decrypt(cUsdc.confidentialBalanceOf(liquidator), address(cUsdc), LIQUIDATOR_PK);
        uint64 repaid = 5_000e6 - liqUsdc;
        assertGt(repaid, 0, "extreme-price liquidation should execute");
        assertGe(uint256(liqWbnb) * 800_000_000_000, uint256(repaid) * 1_000_000, "non-loss invariant must hold");
    }

    function test_RiskParamsCombinedProductBoundEnforced() public {
        // 95% liq threshold * 115% bonus factor = 109.25% > 100% -> MUST REVERT in constructor & setter!
        vm.prank(owner);
        vm.expectRevert(CipherLend.InvalidRiskParameters.selector);
        lend.setRiskParams(7_500, 9_500, 1_500);

        vm.prank(owner);
        vm.expectRevert(CipherLend.InvalidRiskParameters.selector);
        new CipherLend(
            address(cWbnb),
            address(cUsdc),
            INITIAL_WBNB_PRICE,
            7_500,
            9_500,
            1_500,
            MAX_STALENESS,
            owner
        );

        // 90% * 110% = 99% <= 100% -> VALID!
        vm.prank(owner);
        lend.setRiskParams(7_500, 9_000, 1_000);
        assertEq(lend.liquidationThresholdBps(), 9_000);
        assertEq(lend.liquidationBonusBps(), 1_000);
    }
}
