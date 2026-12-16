// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, euint128, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {FHESafeMath} from "@openzeppelin/confidential-contracts/utils/FHESafeMath.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title CipherLend
 * @notice Confidential Liquidation-Proof Lending & Private Collateral Health Engine on BNB Smart Chain.
 * @dev    Built on Zama FHEVM + ERC-7984 confidential tokens (cWBNB collateral, official BSC Testnet cUSDCMock debt).
 *
 * Security & Privacy Properties:
 * 1. Encrypted Positions & Liquidity: Borrower collateral, borrower debt, LP deposits, and aggregate
 *    protocol totals are stored exclusively as Zama FHEVM `euint64` ciphertexts.
 * 2. Aggregate-Diff Side-Channel Defense: Aggregate totals (`_totalCollateral`, `_totalDebt`,
 *    `_poolAvailableLiquidity`, `_totalLiquiditySupplied`) are restricted strictly to `address(this)`
 *    via `FHE.allowThis`, preventing observers from diffing pool totals around a borrower transaction.
 * 3. Branchless Solvency & Anti-Probing Execution: `borrow`, `withdrawCollateral`, `repay`,
 *    `supplyLiquidity`, and `withdrawLiquidity` never revert on encrypted balance or LTV checks;
 *    ineligible requests silently settle as an encrypted 0-transfer, blocking binary-search balance probing.
 * 4. Exact Cross-Multiplied FHE Math: LTV and liquidation checks run in `euint128` without division rounding
 *    (`debt * 1e10 <= collateral * priceUsd6 * bps`).
 * 5. 1-Bit Zero-Information Liquidation: `requestLiquidationCheck` evaluates only a single `ebool`
 *    (`isUnderwater`) and marks only that 1-bit handle publicly decryptable. Healthy positions reveal
 *    zero bits of collateral, debt, or liquidation price. Execution requires verified Zama KMS
 *    decryption signatures (`FHE.checkSignatures`), matching `(positionNonce, oracleEpoch)`, and non-expiry.
 * 6. Selective Compliance Auditor ACL: Borrowers can grant or revoke a designated compliance auditor.
 *    Revocation immediately rotates active ciphertext handles so future/current reads are blocked
 *    (historical handles observed prior to revocation remain subject to Zama's immutable handle ACL).
 */
contract CipherLend is ZamaBscConfig, Ownable2Step, ReentrancyGuard {
    // -------------------------------------------------------------------------
    // Constants
    // -------------------------------------------------------------------------

    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant MIN_LTV_BPS = 1_000; // 10.00%
    uint16 public constant MIN_LTV_LIQ_BUFFER_BPS = 250; // 2.50% minimum gap between LTV and liq threshold
    uint16 public constant MAX_LIQ_THRESHOLD_BPS = 9_500; // 95.00%
    uint16 public constant MAX_LIQ_BONUS_BPS = 1_500; // 15.00%
    uint64 public constant MIN_ORACLE_PRICE_USD6 = 1_000_000; // $1.00
    uint64 public constant MAX_ORACLE_PRICE_USD6 = 1_000_000_000_000; // $1,000,000.00
    uint64 public constant CHECK_TTL = 15 minutes;
    uint64 public constant REQUESTER_EXCLUSIVITY = 60 seconds;
    uint64 public constant MIN_ORACLE_STALENESS = 5 minutes;
    uint64 public constant MAX_ORACLE_STALENESS = 30 days;
    uint128 private constant LTV_SCALE = 10_000_000_000; // 1e6 (priceUsd6) * 1e4 (BPS_DENOMINATOR)

    // -------------------------------------------------------------------------
    // Structs
    // -------------------------------------------------------------------------

    struct LiquidationCheck {
        ebool underwaterHandle;
        address requester;
        uint64 positionNonce;
        uint64 oracleEpoch;
        uint64 requestedAt;
        uint64 expiresAt;
        bool executed;
    }

    // -------------------------------------------------------------------------
    // Immutables & Public Configuration
    // -------------------------------------------------------------------------

    IERC7984 public immutable collateralToken; // cWBNB (6 decimals)
    IERC7984 public immutable debtToken; // official cUSDCMock (6 decimals)

    address public oracleUpdater;
    uint64 public collateralPriceUsd6;
    uint64 public oracleEpoch;
    uint64 public lastOracleUpdate;
    uint64 public maxOracleStaleness;

    uint16 public maxLtvBps;
    uint16 public liquidationThresholdBps;
    uint16 public liquidationBonusBps;
    bool public paused;

    // Non-sensitive aggregate telemetry counters (never expose amounts)
    uint64 public totalUniqueBorrowers;
    uint64 public totalCheckRequests;
    uint64 public totalLiquidationsExecuted;

    // -------------------------------------------------------------------------
    // Encrypted Vault & Pool State
    // -------------------------------------------------------------------------

    mapping(address user => euint64) private _collateral;
    mapping(address user => euint64) private _debt;
    mapping(address user => euint64) private _lpDeposits;

    euint64 private _totalCollateral;
    euint64 private _totalDebt;
    euint64 private _poolAvailableLiquidity;
    euint64 private _totalLiquiditySupplied;

    // -------------------------------------------------------------------------
    // Non-Sensitive Position Metadata & ACL Registry
    // -------------------------------------------------------------------------

    mapping(address borrower => uint64) public positionNonce;
    mapping(address borrower => bool) public hasPositionRecord;
    mapping(address borrower => address) public authorizedAuditor;
    mapping(address borrower => LiquidationCheck) private _liquidationChecks;

    // -------------------------------------------------------------------------
    // Events (Strictly Zero Plaintext Amounts)
    // -------------------------------------------------------------------------

    event LiquiditySupplied(address indexed provider);
    event LiquidityWithdrawn(address indexed provider);
    event CollateralDeposited(address indexed borrower, uint64 positionNonce);
    event CollateralWithdrawn(address indexed borrower, uint64 positionNonce);
    event DebtBorrowed(address indexed borrower, uint64 positionNonce);
    event DebtRepaid(address indexed borrower, uint64 positionNonce);

    event LiquidationCheckRequested(
        address indexed borrower,
        address indexed requester,
        bytes32 indexed underwaterHandle,
        uint64 positionNonce,
        uint64 oracleEpoch,
        uint64 expiresAt
    );
    event LiquidationExecuted(
        address indexed borrower,
        address indexed liquidator,
        uint64 newPositionNonce,
        uint64 oracleEpoch
    );

    event AuditorAccessGranted(address indexed borrower, address indexed auditor);
    event AuditorAccessRevoked(address indexed borrower, address indexed previousAuditor);

    event OraclePriceUpdated(
        uint64 oldPriceUsd6,
        uint64 newPriceUsd6,
        uint64 oracleEpoch,
        uint64 updatedAt
    );
    event OracleUpdaterChanged(address indexed previousUpdater, address indexed newUpdater);
    event RiskParamsUpdated(uint16 maxLtvBps, uint16 liquidationThresholdBps, uint16 liquidationBonusBps);
    event MaxOracleStalenessUpdated(uint64 newMaxOracleStaleness);
    event PausedStateChanged(bool isPaused);

    // -------------------------------------------------------------------------
    // Errors
    // -------------------------------------------------------------------------

    error ZeroAddress();
    error InvalidTokenDecimals(uint8 collateralDecimals, uint8 debtDecimals);
    error InvalidRiskParameters();
    error InvalidOraclePrice(uint64 priceUsd6);
    error InvalidOracleStaleness(uint64 staleness);
    error UnauthorizedOracleUpdater(address caller);
    error ProtocolPaused();
    error StaleOraclePrice(uint64 lastUpdated, uint64 maxStaleness);
    error InvalidAuditor(address auditor);
    error SelfLiquidationDisabled();
    error NoActivePosition(address borrower);
    error ActiveLiquidationCheckExists(address borrower, uint64 expiresAt);
    error LiquidationCheckNotFound(address borrower);
    error LiquidationCheckAlreadyExecuted(address borrower);
    error LiquidationCheckStalePosition(uint64 expectedNonce, uint64 currentNonce);
    error LiquidationCheckStaleOracle(uint64 expectedEpoch, uint64 currentEpoch);
    error LiquidationCheckExpired(uint64 expiresAt, uint64 currentTimestamp);
    error LiquidationRequesterExclusive(address requester, uint64 exclusiveUntil);
    error PositionIsHealthy();

    // -------------------------------------------------------------------------
    // Modifiers
    // -------------------------------------------------------------------------

    modifier whenNotPaused() {
        if (paused) revert ProtocolPaused();
        _;
    }

    modifier withFreshOracle() {
        if (block.timestamp > uint256(lastOracleUpdate) + uint256(maxOracleStaleness)) {
            revert StaleOraclePrice(lastOracleUpdate, maxOracleStaleness);
        }
        _;
    }

    modifier onlyOracleUpdater() {
        if (msg.sender != oracleUpdater && msg.sender != owner()) {
            revert UnauthorizedOracleUpdater(msg.sender);
        }
        _;
    }

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------

    constructor(
        address collateralToken_,
        address debtToken_,
        uint64 initialPriceUsd6_,
        uint16 maxLtvBps_,
        uint16 liquidationThresholdBps_,
        uint16 liquidationBonusBps_,
        uint64 maxOracleStaleness_,
        address initialOwner_
    ) Ownable(initialOwner_) {
        if (collateralToken_ == address(0) || debtToken_ == address(0) || initialOwner_ == address(0)) {
            revert ZeroAddress();
        }

        uint8 cDec = IERC7984(collateralToken_).decimals();
        uint8 dDec = IERC7984(debtToken_).decimals();
        if (cDec != 6 || dDec != 6) {
            revert InvalidTokenDecimals(cDec, dDec);
        }

        _validateRiskParams(maxLtvBps_, liquidationThresholdBps_, liquidationBonusBps_);
        _validateOraclePrice(initialPriceUsd6_);
        if (maxOracleStaleness_ < MIN_ORACLE_STALENESS || maxOracleStaleness_ > MAX_ORACLE_STALENESS) {
            revert InvalidOracleStaleness(maxOracleStaleness_);
        }

        collateralToken = IERC7984(collateralToken_);
        debtToken = IERC7984(debtToken_);
        oracleUpdater = initialOwner_;

        collateralPriceUsd6 = initialPriceUsd6_;
        oracleEpoch = 1;
        lastOracleUpdate = uint64(block.timestamp);
        maxOracleStaleness = maxOracleStaleness_;

        maxLtvBps = maxLtvBps_;
        liquidationThresholdBps = liquidationThresholdBps_;
        liquidationBonusBps = liquidationBonusBps_;

        // Initialize aggregate encrypted zeroes owned strictly by this contract
        _totalCollateral = FHE.asEuint64(0);
        _totalDebt = FHE.asEuint64(0);
        _poolAvailableLiquidity = FHE.asEuint64(0);
        _totalLiquiditySupplied = FHE.asEuint64(0);
        _allowThisPoolState();
    }

    // -------------------------------------------------------------------------
    // Liquidity Provider Operations (Confidential cUSDC Pool)
    // -------------------------------------------------------------------------

    /**
     * @notice Supplies confidential debt-asset liquidity (`cUSDCMock`) to the lending pool.
     * @dev    Caller must first grant operator approval on `debtToken` (`setOperator(address(this), until)`).
     *         Accounting strictly uses the actual `euint64` transferred by ERC-7984.
     */
    function supplyLiquidity(externalEuint64 encryptedAmount, bytes calldata inputProof)
        external
        nonReentrant
        whenNotPaused
    {
        euint64 requested = FHE.fromExternal(encryptedAmount, inputProof);
        euint64 currentLp = _zeroIfUninit(_lpDeposits[msg.sender]);
        euint64 currentTotalSupplied = _zeroIfUninit(_totalLiquiditySupplied);

        // Guard against uint64 wraparound under rehypothecation loops before pulling tokens
        (ebool lpSafe,) = FHESafeMath.tryIncrease(currentLp, requested);
        (ebool totalSafe,) = FHESafeMath.tryIncrease(currentTotalSupplied, requested);
        euint64 safeRequested = FHE.select(FHE.and(lpSafe, totalSafe), requested, FHE.asEuint64(0));

        FHE.allowTransient(safeRequested, address(debtToken));
        euint64 transferred = debtToken.confidentialTransferFrom(msg.sender, address(this), safeRequested);

        euint64 newLp = FHE.add(currentLp, transferred);
        _lpDeposits[msg.sender] = newLp;
        FHE.allowThis(newLp);
        FHE.allow(newLp, msg.sender);

        _poolAvailableLiquidity = FHE.add(_zeroIfUninit(_poolAvailableLiquidity), transferred);
        _totalLiquiditySupplied = FHE.add(currentTotalSupplied, transferred);
        _allowThisPoolState();

        emit LiquiditySupplied(msg.sender);
    }

    /**
     * @notice Withdraws confidential LP liquidity, branchlessly capped at `min(lpDeposit, poolAvailable)`.
     * @dev    Remains open even when paused so LPs can always exit unborrowed liquidity.
     */
    function withdrawLiquidity(externalEuint64 encryptedAmount, bytes calldata inputProof)
        external
        nonReentrant
    {
        euint64 requested = FHE.fromExternal(encryptedAmount, inputProof);
        euint64 currentLp = _zeroIfUninit(_lpDeposits[msg.sender]);
        euint64 available = _zeroIfUninit(_poolAvailableLiquidity);

        euint64 maxWithdrawable = FHE.min(currentLp, available);
        euint64 actualWithdraw = FHE.min(requested, maxWithdrawable);

        euint64 newLp = FHE.sub(currentLp, actualWithdraw);
        _lpDeposits[msg.sender] = newLp;
        FHE.allowThis(newLp);
        FHE.allow(newLp, msg.sender);

        _poolAvailableLiquidity = FHE.sub(available, actualWithdraw);
        _totalLiquiditySupplied = FHESafeMath.saturatingSub(_zeroIfUninit(_totalLiquiditySupplied), actualWithdraw);
        _allowThisPoolState();

        FHE.allowTransient(actualWithdraw, address(debtToken));
        debtToken.confidentialTransfer(msg.sender, actualWithdraw);

        emit LiquidityWithdrawn(msg.sender);
    }

    // -------------------------------------------------------------------------
    // Borrower Vault Operations (Confidential cWBNB Collateral & cUSDC Debt)
    // -------------------------------------------------------------------------

    /**
     * @notice Deposits confidential `cWBNB` collateral into the caller's encrypted vault.
     * @dev    Always permitted when not paused (even if oracle is stale) so borrowers can reinforce collateral.
     *         Pending liquidation checks are homomorphically re-verified against live balances at execution time.
     */
    function depositCollateral(externalEuint64 encryptedAmount, bytes calldata inputProof)
        external
        nonReentrant
        whenNotPaused
    {
        euint64 requested = FHE.fromExternal(encryptedAmount, inputProof);
        FHE.allowTransient(requested, address(collateralToken));

        euint64 transferred = collateralToken.confidentialTransferFrom(msg.sender, address(this), requested);

        if (!hasPositionRecord[msg.sender]) {
            hasPositionRecord[msg.sender] = true;
            totalUniqueBorrowers += 1;
        }

        _collateral[msg.sender] = FHE.add(_zeroIfUninit(_collateral[msg.sender]), transferred);
        if (!FHE.isInitialized(_debt[msg.sender])) {
            _debt[msg.sender] = FHE.asEuint64(0);
        }
        _totalCollateral = FHE.add(_zeroIfUninit(_totalCollateral), transferred);

        uint64 newNonce = ++positionNonce[msg.sender];
        _syncPositionACL(msg.sender);
        _allowThisPoolState();

        emit CollateralDeposited(msg.sender, newNonce);
    }

    /**
     * @notice Withdraws confidential `cWBNB` collateral if the remaining vault stays within `maxLtvBps`.
     * @dev    Strictly branchless: insufficient collateral or LTV violation silently resolves to 0 withdrawn.
     */
    function withdrawCollateral(externalEuint64 encryptedAmount, bytes calldata inputProof)
        external
        nonReentrant
        whenNotPaused
        withFreshOracle
    {
        euint64 requested = FHE.fromExternal(encryptedAmount, inputProof);
        euint64 currentCollat = _zeroIfUninit(_collateral[msg.sender]);
        euint64 currentDebt = _zeroIfUninit(_debt[msg.sender]);

        ebool hasEnoughCollat = FHE.ge(currentCollat, requested);
        euint64 candidateCollat = FHE.select(hasEnoughCollat, FHE.sub(currentCollat, requested), currentCollat);
        ebool remainsSolvent = _isWithinLtv(candidateCollat, currentDebt, maxLtvBps);
        ebool canWithdraw = FHE.and(hasEnoughCollat, remainsSolvent);

        euint64 actualWithdraw = FHE.select(canWithdraw, requested, FHE.asEuint64(0));

        _collateral[msg.sender] = FHE.sub(currentCollat, actualWithdraw);
        _debt[msg.sender] = currentDebt;
        _totalCollateral = FHESafeMath.saturatingSub(_zeroIfUninit(_totalCollateral), actualWithdraw);

        uint64 newNonce = ++positionNonce[msg.sender];
        _syncPositionACL(msg.sender);
        _allowThisPoolState();

        FHE.allowTransient(actualWithdraw, address(collateralToken));
        collateralToken.confidentialTransfer(msg.sender, actualWithdraw);

        emit CollateralWithdrawn(msg.sender, newNonce);
    }

    /**
     * @notice Borrows confidential `cUSDCMock` against encrypted `cWBNB` collateral.
     * @dev    Strictly branchless: verifies uint64 debt overflow safety, pool liquidity, and `maxLtvBps`.
     *         Any request violating LTV or liquidity silently transfers 0 without reverting or leaking limits.
     */
    function borrow(externalEuint64 encryptedAmount, bytes calldata inputProof)
        external
        nonReentrant
        whenNotPaused
        withFreshOracle
    {
        euint64 requested = FHE.fromExternal(encryptedAmount, inputProof);
        euint64 currentCollat = _zeroIfUninit(_collateral[msg.sender]);
        euint64 currentDebt = _zeroIfUninit(_debt[msg.sender]);
        euint64 available = _zeroIfUninit(_poolAvailableLiquidity);
        euint64 currentTotalDebt = _zeroIfUninit(_totalDebt);

        (ebool userDebtSafe, euint64 candidateDebt) = FHESafeMath.tryIncrease(currentDebt, requested);
        (ebool totalDebtSafe,) = FHESafeMath.tryIncrease(currentTotalDebt, requested);
        ebool hasLiquidity = FHE.ge(available, requested);
        ebool withinLtv = _isWithinLtv(currentCollat, candidateDebt, maxLtvBps);

        ebool canBorrow = FHE.and(FHE.and(userDebtSafe, totalDebtSafe), FHE.and(hasLiquidity, withinLtv));
        euint64 actualBorrow = FHE.select(canBorrow, requested, FHE.asEuint64(0));

        _collateral[msg.sender] = currentCollat;
        _debt[msg.sender] = FHE.add(currentDebt, actualBorrow);
        _totalDebt = FHE.add(currentTotalDebt, actualBorrow);
        _poolAvailableLiquidity = FHE.sub(available, actualBorrow);

        uint64 newNonce = ++positionNonce[msg.sender];
        _syncPositionACL(msg.sender);
        _allowThisPoolState();

        FHE.allowTransient(actualBorrow, address(debtToken));
        debtToken.confidentialTransfer(msg.sender, actualBorrow);

        emit DebtBorrowed(msg.sender, newNonce);
    }

    /**
     * @notice Repays confidential `cUSDCMock` debt, automatically capped at the borrower's encrypted debt.
     * @dev    Always permitted (even when paused or oracle stale) so borrowers are never trapped.
     *         Pending liquidation checks are homomorphically re-verified against live debt at execution time.
     */
    function repay(externalEuint64 encryptedAmount, bytes calldata inputProof) external nonReentrant {
        euint64 requested = FHE.fromExternal(encryptedAmount, inputProof);
        euint64 currentDebt = _zeroIfUninit(_debt[msg.sender]);

        euint64 repayTarget = FHE.min(requested, currentDebt);
        FHE.allowTransient(repayTarget, address(debtToken));

        euint64 actualRepaid = debtToken.confidentialTransferFrom(msg.sender, address(this), repayTarget);

        _collateral[msg.sender] = _zeroIfUninit(_collateral[msg.sender]);
        _debt[msg.sender] = FHESafeMath.saturatingSub(currentDebt, actualRepaid);
        _totalDebt = FHESafeMath.saturatingSub(_zeroIfUninit(_totalDebt), actualRepaid);
        _poolAvailableLiquidity = FHE.add(_zeroIfUninit(_poolAvailableLiquidity), actualRepaid);

        uint64 newNonce = ++positionNonce[msg.sender];
        _syncPositionACL(msg.sender);
        _allowThisPoolState();

        emit DebtRepaid(msg.sender, newNonce);
    }

    // -------------------------------------------------------------------------
    // 1-Bit Zero-Information Liquidation Protocol (Zama Public Decrypt + KMS Proof)
    // -------------------------------------------------------------------------

    /**
     * @notice Computes ONLY a 1-bit `ebool` (`isUnderwater`) for `borrower` and enables Zama public decryption.
     * @dev    Never discloses collateral, debt, or health factor. Bound to `(positionNonce, oracleEpoch, CHECK_TTL)`.
     *         Prevents duplicate check spam while an unexecuted check for the same `(nonce, epoch)` is still active.
     */
    function requestLiquidationCheck(address borrower)
        external
        nonReentrant
        whenNotPaused
        withFreshOracle
        returns (ebool underwaterHandle)
    {
        if (borrower == address(0)) revert ZeroAddress();
        if (!hasPositionRecord[borrower]) revert NoActivePosition(borrower);

        LiquidationCheck storage existing = _liquidationChecks[borrower];
        uint64 currentNonce = positionNonce[borrower];
        if (existing.requestedAt != 0 && !existing.executed && existing.oracleEpoch == oracleEpoch) {
            bool withinExclusivity = block.timestamp < existing.requestedAt + REQUESTER_EXCLUSIVITY;
            bool stillActiveSameNonce = existing.positionNonce == currentNonce && block.timestamp <= existing.expiresAt;
            if (withinExclusivity || stillActiveSameNonce) {
                revert ActiveLiquidationCheckExists(borrower, existing.expiresAt);
            }
        }

        euint64 currentCollat = _zeroIfUninit(_collateral[borrower]);
        euint64 currentDebt = _zeroIfUninit(_debt[borrower]);

        // Strictly 1-bit predicate: debt * 1e10 > collateral * priceUsd6 * liquidationThresholdBps
        underwaterHandle = _isUnderwater(currentCollat, currentDebt);
        FHE.allowThis(underwaterHandle);
        FHE.makePubliclyDecryptable(underwaterHandle);

        uint64 nowTs = uint64(block.timestamp);
        uint64 expTs = nowTs + CHECK_TTL;

        _liquidationChecks[borrower] = LiquidationCheck({
            underwaterHandle: underwaterHandle,
            requester: msg.sender,
            positionNonce: currentNonce,
            oracleEpoch: oracleEpoch,
            requestedAt: nowTs,
            expiresAt: expTs,
            executed: false
        });

        totalCheckRequests += 1;

        emit LiquidationCheckRequested(
            borrower,
            msg.sender,
            ebool.unwrap(underwaterHandle),
            currentNonce,
            oracleEpoch,
            expTs
        );
    }

    /**
     * @notice Executes an encrypted liquidation once Zama KMS verifies `isUnderwater == true`.
     * @dev    Verifies KMS threshold signatures on-chain via `FHE.checkSignatures`.
     *         Caps repayment by `min(requestedRepay, debt, maxCoverableDebt)` so liquidators cannot
     *         overpay into bad debt, and computes seized `cWBNB` strictly from `actualRepaid` returned
     *         by `debtToken.confidentialTransferFrom`.
     */
    function executeLiquidation(
        address borrower,
        externalEuint64 encryptedMaxRepay,
        bytes calldata inputProof,
        bool isUnderwaterCleartext,
        bytes calldata decryptionProof
    ) external nonReentrant whenNotPaused withFreshOracle {
        if (borrower == address(0)) revert ZeroAddress();
        if (borrower == msg.sender) revert SelfLiquidationDisabled();

        _verifyAndConsumeLiquidationCheck(borrower, isUnderwaterCleartext, decryptionProof);

        uint64 newNonce = ++positionNonce[borrower];
        totalLiquidationsExecuted += 1;

        euint64 requestedRepay = FHE.fromExternal(encryptedMaxRepay, inputProof);
        _settleLiquidationTransfer(borrower, msg.sender, requestedRepay);

        emit LiquidationExecuted(borrower, msg.sender, newNonce, oracleEpoch);
    }

    function _verifyAndConsumeLiquidationCheck(
        address borrower,
        bool isUnderwaterCleartext,
        bytes calldata decryptionProof
    ) internal {
        LiquidationCheck storage check = _liquidationChecks[borrower];
        if (check.requestedAt == 0) revert LiquidationCheckNotFound(borrower);
        if (check.executed) revert LiquidationCheckAlreadyExecuted(borrower);
        if (check.oracleEpoch != oracleEpoch) {
            revert LiquidationCheckStaleOracle(check.oracleEpoch, oracleEpoch);
        }
        if (block.timestamp > check.expiresAt) {
            revert LiquidationCheckExpired(check.expiresAt, uint64(block.timestamp));
        }
        uint64 exclusiveUntil = check.requestedAt + REQUESTER_EXCLUSIVITY;
        if (block.timestamp < exclusiveUntil && msg.sender != check.requester) {
            revert LiquidationRequesterExclusive(check.requester, exclusiveUntil);
        }
        if (!isUnderwaterCleartext) {
            revert PositionIsHealthy();
        }

        // On-chain cryptographic verification of Zama KMS public decryption proof
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(check.underwaterHandle);
        FHE.checkSignatures(handles, abi.encode(isUnderwaterCleartext), decryptionProof);

        check.executed = true;
    }

    function _liquidationRates() internal view returns (uint128 usdPerCollatQ32, uint128 collatPerUsdQ40) {
        uint256 bonusFactor100 = uint256(BPS_DENOMINATOR + liquidationBonusBps) * 100;
        uint256 price = uint256(collateralPriceUsd6);
        usdPerCollatQ32 = uint128((price << 32) / bonusFactor100);
        // Round Q40 seizure rate up by <= 1 LSB so 0% bonus at non-power-of-two prices stays >= 1.0x principal
        collatPerUsdQ40 = uint128(((bonusFactor100 << 40) + price - 1) / price);
    }

    function _settleLiquidationTransfer(address borrower, address liquidator, euint64 requestedRepay) internal {
        euint64 currentDebt = _zeroIfUninit(_debt[borrower]);
        euint64 currentCollat = _zeroIfUninit(_collateral[borrower]);
        (uint128 usdPerCollatQ32, uint128 collatPerUsdQ40) = _liquidationRates();

        euint64 repayTarget;
        euint64 candSeize;
        {
            // 1. Homomorphically re-verify underwater status at execution time (DoS-resistant against 0-spam,
            //    while protecting borrowers who genuinely topped up or repaid before execution).
            ebool stillUnderwater = _isUnderwater(currentCollat, currentDebt);
            euint128 maxCoverable128 = FHE.shr(FHE.mul(FHE.asEuint128(currentCollat), usdPerCollatQ32), uint8(32));
            euint64 cappedTarget = FHE.min(
                FHE.min(requestedRepay, currentDebt),
                FHE.asEuint64(FHE.min(maxCoverable128, uint128(type(uint64).max)))
            );

            // 2. Compute candidate seizure BEFORE charging liquidator and enforce the quoted non-loss guard:
            //    candSeize > 0 && candSeize * priceUsd6 >= cappedTarget * 1e6 (prevents dust rounding loss).
            euint128 candSeize128 = FHE.shr(FHE.mul(FHE.asEuint128(cappedTarget), collatPerUsdQ40), uint8(40));
            candSeize = FHE.asEuint64(FHE.min(candSeize128, FHE.asEuint128(currentCollat)));

            ebool nonZeroSeize = FHE.gt(candSeize, FHE.asEuint64(0));
            ebool valueNonLoss = FHE.ge(
                FHE.mul(FHE.asEuint128(candSeize), uint128(collateralPriceUsd6)),
                FHE.mul(FHE.asEuint128(cappedTarget), uint128(1_000_000))
            );
            ebool executable = FHE.and(stillUnderwater, FHE.and(nonZeroSeize, valueNonLoss));
            repayTarget = FHE.select(executable, cappedTarget, FHE.asEuint64(0));
        }

        FHE.allowTransient(repayTarget, address(debtToken));
        euint64 actualRepaid = debtToken.confidentialTransferFrom(liquidator, address(this), repayTarget);

        // ERC-7984 confidentialTransferFrom is atomic (transfers repayTarget or 0).
        // Release candSeize strictly when actualRepaid > 0 and equals repayTarget.
        euint64 seizeAmount = FHE.select(
            FHE.and(FHE.gt(actualRepaid, FHE.asEuint64(0)), FHE.eq(actualRepaid, repayTarget)),
            candSeize,
            FHE.asEuint64(0)
        );

        _debt[borrower] = FHESafeMath.saturatingSub(currentDebt, actualRepaid);
        _collateral[borrower] = FHESafeMath.saturatingSub(currentCollat, seizeAmount);
        _totalDebt = FHESafeMath.saturatingSub(_zeroIfUninit(_totalDebt), actualRepaid);
        _totalCollateral = FHESafeMath.saturatingSub(_zeroIfUninit(_totalCollateral), seizeAmount);
        _poolAvailableLiquidity = FHE.add(_zeroIfUninit(_poolAvailableLiquidity), actualRepaid);

        _syncPositionACL(borrower);
        _allowThisPoolState();

        FHE.allowTransient(seizeAmount, address(collateralToken));
        collateralToken.confidentialTransfer(liquidator, seizeAmount);
    }

    // -------------------------------------------------------------------------
    // Selective Compliance Auditor ACL (Institutional Disclosure)
    // -------------------------------------------------------------------------

    /**
     * @notice Grants selective decryption permission on the caller's collateral and debt handles to an auditor.
     */
    function grantAuditorAccess(address auditor) external {
        if (auditor == address(0) || auditor == msg.sender) {
            revert InvalidAuditor(auditor);
        }

        address previous = authorizedAuditor[msg.sender];
        authorizedAuditor[msg.sender] = auditor;

        // If switching from an existing auditor, rotate active handles immediately so previous auditor loses live access
        if (previous != address(0) && previous != auditor) {
            euint64 zero = FHE.asEuint64(0);
            if (FHE.isInitialized(_collateral[msg.sender])) {
                _collateral[msg.sender] = FHE.add(_collateral[msg.sender], zero);
            }
            if (FHE.isInitialized(_debt[msg.sender])) {
                _debt[msg.sender] = FHE.add(_debt[msg.sender], zero);
            }
            emit AuditorAccessRevoked(msg.sender, previous);
        }

        // Ensure handles exist so auditor can verify even zero-balance vaults
        if (!FHE.isInitialized(_collateral[msg.sender])) {
            _collateral[msg.sender] = FHE.asEuint64(0);
        }
        if (!FHE.isInitialized(_debt[msg.sender])) {
            _debt[msg.sender] = FHE.asEuint64(0);
        }

        _syncPositionACL(msg.sender);

        emit AuditorAccessGranted(msg.sender, auditor);
    }

    /**
     * @notice Revokes the caller's compliance auditor and rotates active ciphertext handles immediately.
     * @dev    Handle rotation via homomorphic +0 creates fresh handles that the revoked auditor cannot decrypt.
     *         Note: Per Zama FHEVM ACL semantics, previously emitted historical handles remain readable
     *         by the old auditor if already captured off-chain.
     */
    function revokeAuditorAccess() external {
        address previous = authorizedAuditor[msg.sender];
        if (previous == address(0)) {
            revert InvalidAuditor(address(0));
        }

        authorizedAuditor[msg.sender] = address(0);

        // Rotate active handles so current storage slots are immediately unreadable by previous auditor
        euint64 zero = FHE.asEuint64(0);
        if (FHE.isInitialized(_collateral[msg.sender])) {
            _collateral[msg.sender] = FHE.add(_collateral[msg.sender], zero);
        }
        if (FHE.isInitialized(_debt[msg.sender])) {
            _debt[msg.sender] = FHE.add(_debt[msg.sender], zero);
        }

        _syncPositionACL(msg.sender);

        emit AuditorAccessRevoked(msg.sender, previous);
    }

    // -------------------------------------------------------------------------
    // Oracle & Governance Controls
    // -------------------------------------------------------------------------

    function updatePrice(uint64 newPriceUsd6) external onlyOracleUpdater {
        _validateOraclePrice(newPriceUsd6);
        uint64 oldPrice = collateralPriceUsd6;
        collateralPriceUsd6 = newPriceUsd6;
        oracleEpoch += 1;
        lastOracleUpdate = uint64(block.timestamp);

        emit OraclePriceUpdated(oldPrice, newPriceUsd6, oracleEpoch, lastOracleUpdate);
    }

    function setOracleUpdater(address newUpdater) external onlyOwner {
        if (newUpdater == address(0)) revert ZeroAddress();
        address previous = oracleUpdater;
        oracleUpdater = newUpdater;
        emit OracleUpdaterChanged(previous, newUpdater);
    }

    function setRiskParams(
        uint16 newMaxLtvBps,
        uint16 newLiquidationThresholdBps,
        uint16 newLiquidationBonusBps
    ) external onlyOwner {
        _validateRiskParams(newMaxLtvBps, newLiquidationThresholdBps, newLiquidationBonusBps);
        maxLtvBps = newMaxLtvBps;
        liquidationThresholdBps = newLiquidationThresholdBps;
        liquidationBonusBps = newLiquidationBonusBps;
        // Advance epoch so any pending liquidation checks evaluated under old thresholds are invalidated
        oracleEpoch += 1;
        emit RiskParamsUpdated(newMaxLtvBps, newLiquidationThresholdBps, newLiquidationBonusBps);
    }

    function setMaxOracleStaleness(uint64 newMaxOracleStaleness) external onlyOwner {
        if (newMaxOracleStaleness < MIN_ORACLE_STALENESS || newMaxOracleStaleness > MAX_ORACLE_STALENESS) {
            revert InvalidOracleStaleness(newMaxOracleStaleness);
        }
        maxOracleStaleness = newMaxOracleStaleness;
        emit MaxOracleStalenessUpdated(newMaxOracleStaleness);
    }

    function setPaused(bool isPaused) external onlyOwner {
        paused = isPaused;
        emit PausedStateChanged(isPaused);
    }

    // -------------------------------------------------------------------------
    // View Functions (Ciphertext Handles & Public Parameters Only)
    // -------------------------------------------------------------------------

    function getPositionHandles(address user)
        external
        view
        returns (
            euint64 collateralHandle,
            euint64 debtHandle,
            uint64 nonce,
            address auditor,
            bool hasPosition
        )
    {
        return (
            _collateral[user],
            _debt[user],
            positionNonce[user],
            authorizedAuditor[user],
            hasPositionRecord[user]
        );
    }

    function getLiquidityHandles(address provider)
        external
        view
        returns (
            euint64 lpDepositHandle,
            euint64 poolAvailableHandle,
            euint64 totalSuppliedHandle,
            euint64 totalDebtHandle,
            euint64 totalCollateralHandle
        )
    {
        return (
            _lpDeposits[provider],
            _poolAvailableLiquidity,
            _totalLiquiditySupplied,
            _totalDebt,
            _totalCollateral
        );
    }

    function getLiquidationCheck(address borrower) external view returns (LiquidationCheck memory) {
        return _liquidationChecks[borrower];
    }

    function isLiquidationCheckActive(address borrower) external view returns (bool) {
        LiquidationCheck storage check = _liquidationChecks[borrower];
        return (
            check.requestedAt != 0 &&
            !check.executed &&
            check.oracleEpoch == oracleEpoch &&
            block.timestamp <= check.expiresAt
        );
    }

    function getProtocolConfig()
        external
        view
        returns (
            address collateralTokenAddr,
            address debtTokenAddr,
            uint64 priceUsd6,
            uint64 epoch,
            uint64 updatedAt,
            uint64 maxStaleness,
            uint16 ltvBps,
            uint16 liqThresholdBps,
            uint16 liqBonusBps,
            bool isPaused
        )
    {
        return (
            address(collateralToken),
            address(debtToken),
            collateralPriceUsd6,
            oracleEpoch,
            lastOracleUpdate,
            maxOracleStaleness,
            maxLtvBps,
            liquidationThresholdBps,
            liquidationBonusBps,
            paused
        );
    }

    // -------------------------------------------------------------------------
    // Internal FHE Math & ACL Helpers
    // -------------------------------------------------------------------------

    function _zeroIfUninit(euint64 value) internal returns (euint64) {
        return FHE.isInitialized(value) ? value : FHE.asEuint64(0);
    }

    function _isWithinLtv(euint64 collateralAmt, euint64 debtAmt, uint16 bps) internal returns (ebool) {
        euint128 lhs = FHE.mul(FHE.asEuint128(debtAmt), LTV_SCALE);
        uint128 priceByBps = uint128(collateralPriceUsd6) * uint128(bps);
        euint128 rhs = FHE.mul(FHE.asEuint128(collateralAmt), priceByBps);
        return FHE.le(lhs, rhs);
    }

    function _isUnderwater(euint64 collateralAmt, euint64 debtAmt) internal returns (ebool) {
        euint128 lhs = FHE.mul(FHE.asEuint128(debtAmt), LTV_SCALE);
        uint128 priceByLiqBps = uint128(collateralPriceUsd6) * uint128(liquidationThresholdBps);
        euint128 rhs = FHE.mul(FHE.asEuint128(collateralAmt), priceByLiqBps);
        return FHE.gt(lhs, rhs);
    }

    function _syncPositionACL(address user) internal {
        euint64 col = _collateral[user];
        euint64 dbt = _debt[user];
        address auditor = authorizedAuditor[user];

        if (FHE.isInitialized(col)) {
            FHE.allowThis(col);
            FHE.allow(col, user);
            if (auditor != address(0)) {
                FHE.allow(col, auditor);
            }
        }

        if (FHE.isInitialized(dbt)) {
            FHE.allowThis(dbt);
            FHE.allow(dbt, user);
            if (auditor != address(0)) {
                FHE.allow(dbt, auditor);
            }
        }
    }

    function _allowThisPoolState() internal {
        FHE.allowThis(_totalCollateral);
        FHE.allowThis(_totalDebt);
        FHE.allowThis(_poolAvailableLiquidity);
        FHE.allowThis(_totalLiquiditySupplied);
    }

    function _validateRiskParams(uint16 ltvBps, uint16 liqThresholdBps, uint16 liqBonusBps) internal pure {
        if (
            ltvBps < MIN_LTV_BPS ||
            liqThresholdBps > MAX_LIQ_THRESHOLD_BPS ||
            uint256(ltvBps) + uint256(MIN_LTV_LIQ_BUFFER_BPS) > uint256(liqThresholdBps) ||
            liqBonusBps > MAX_LIQ_BONUS_BPS ||
            uint256(liqThresholdBps) * uint256(BPS_DENOMINATOR + liqBonusBps) >
                uint256(BPS_DENOMINATOR) * uint256(BPS_DENOMINATOR)
        ) {
            revert InvalidRiskParameters();
        }
    }

    function _validateOraclePrice(uint64 priceUsd6) internal pure {
        if (priceUsd6 < MIN_ORACLE_PRICE_USD6 || priceUsd6 > MAX_ORACLE_PRICE_USD6) {
            revert InvalidOraclePrice(priceUsd6);
        }
    }
}
