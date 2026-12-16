# CipherLend — Cryptographic Privacy Model & Security Boundaries

This document explicitly specifies **what stays encrypted on-chain**, **who can decrypt each ciphertext**, **how V2.1 enforces liquidation solvency and dust-rounding protection**, and **what metadata, backend trust assumptions, or active side-channels remain observable** on BNB Smart Chain Testnet (Chain ID `97`) using **Zama FHEVM (`@fhevm/solidity@0.14.9`)** and **ERC-7984**.

---

## 1. Encryption & Access-Control Matrix

| Data Asset | Solidity Storage Type | On-Chain Visibility | Authorized Decryptors | Mechanism |
| --- | --- | --- | --- | --- |
| Borrower Collateral (`_collateral[user]`) | `euint64` | Opaque `bytes32` handle | Borrower (`user`) + optional `authorizedAuditor[user]` | `FHE.allow` + EIP-712 User Decryption |
| Borrower Debt (`_debt[user]`) | `euint64` | Opaque `bytes32` handle | Borrower (`user`) + optional `authorizedAuditor[user]` | `FHE.allow` + EIP-712 User Decryption |
| LP Deposit (`_lpDeposits[lp]`) | `euint64` | Opaque `bytes32` handle | LP (`lp`) only | `FHE.allow` + EIP-712 User Decryption |
| Aggregate Pool State (`_poolAvailableLiquidity`, `_totalLiquiditySupplied`, `_totalDebt`, `_totalCollateral`) | `euint64` | Opaque `bytes32` handle | **Contract only (`address(this)`)** | `FHE.allowThis` only — blocks passive observers & external auditors |
| Token Balances & Transfers (`cWBNB`, official `cUSDCMock`) | `euint64` | Opaque `bytes32` handles | Token holder / operator per ERC-7984 | OpenZeppelin `ERC7984ERC20Wrapper` |
| ERC-20 `wrap()` Amounts (`tWBNB -> cWBNB`, `USDCMock -> cUSDCMock`) | `uint256` (ERC-20 transfer) | **Public plaintext** | Everyone | Standard ERC-20 shielding entry point prior to confidential operations |
| Liquidation Eligibility (`underwaterHandle`) | `ebool` | **1-Bit Public Decrypt** (only when checked) | Publicly decryptable via Zama KMS threshold proof | `FHE.makePubliclyDecryptable(ebool)` + `FHE.checkSignatures` |
| Oracle Price, Epoch, LTV / Liquidation BPS, Nonces, Counters | `uint64` / `uint16` | Public plaintext | Everyone | Required for transparent risk parameters & replay defense |

---

## 2. Anti-Side-Channel, Anti-DoS & Non-Loss Liquidation Engineering (V2.1)

1. **Branchless Solvency Execution**:
   - `CipherLend` evaluates solvency in `euint128` (`debt * 1e10 <= collateral * priceUsd6 * maxLtvBps`) and executes `FHE.select(canBorrow, requested, 0)`. Violating `borrow()` or `withdrawCollateral()` requests **never revert** — they settle silently as an encrypted `0`-transfer with identical event emission shape, preventing passive observers from distinguishing accepted vs. rejected requests.
2. **Contract-Private Pool Aggregates (`FHE.allowThis`)**:
   - Aggregate pool totals (`_totalDebt`, `_totalCollateral`, `_poolAvailableLiquidity`, `_totalLiquiditySupplied`) are restricted strictly to `FHE.allowThis`, blocking passive observers and external compliance auditors from directly decrypting pool totals.
3. **1-Bit Solvency Predicate + Homomorphic Anti-DoS Re-Check + Dust-Rounding Non-Loss Guard**:
   - `requestLiquidationCheck(borrower)` marks **only a single `ebool`** (`debt * 1e10 > collateral * priceUsd6 * liqThresholdBps`) publicly decryptable. Calling it reveals the boolean relationship between the vault and the liquidation threshold without revealing exact collateral or debt balances.
   - `executeLiquidation()` verifies Zama KMS threshold signatures via `FHE.checkSignatures`, enforces matching `oracleEpoch` (bumped on both `updatePrice` and `setRiskParams`), checks `CHECK_TTL = 15m`, and enforces a **60-second `REQUESTER_EXCLUSIVITY` window** preventing third-party 0-repay front-running.
   - **Zero-Capital Spam DoS Defense**: `_settleLiquidationTransfer` homomorphically re-evaluates `_isUnderwater(currentCollat, currentDebt)` at execution time. Genuine collateral top-ups or repayments silently resolve seizure to `0`, while `0`-value nonce spam cannot cancel liquidation.
   - **Dust-Rounding Non-Loss Guard (V2.1)**: Before pulling `cUSDCMock` from the liquidator, `_settleLiquidationTransfer` computes `candSeize` via Q32/Q40 fixed-point arithmetic and requires homomorphically that `candSeize > 0 && candSeize * priceUsd6 >= cappedTarget * 1e6` (6-decimal quoted principal value excluding gas). Residual dust rounds that would yield zero or under-valued collateral settle cleanly as `0` repaid / `0` seized. Note: live deployment operates with a `5%` (`500 bps`) liquidation bonus; under an exact `0%` bonus configuration, repayments that are not cleanly divisible by the oracle price are conservatively zeroed by the strict principal-value guard rather than under-delivering collateral.
   - **Combined Risk-Parameter Guardrail (V2.1)**: Constructor and `setRiskParams` enforce `liquidationThresholdBps * (10_000 + liquidationBonusBps) <= 10_000 * 10_000`, preventing governance from setting a threshold/bonus combination that exceeds 100% of collateral value right at the liquidation line.
   - **Measured Zama FHEVM Single-Tx HCU Budgets (Local `@fhevm/forge` 24/24 suite)**:
     - `borrow()`: `3.70M / 20M` tx HCU · `1.76M / 5M` depth HCU
     - `requestLiquidationCheck()`: `1.61M / 20M` tx HCU · `0.91M / 5M` depth HCU
     - `executeLiquidation()` (V2.1 KMS + Re-Check + Value Non-Loss Guard): `9.06M / 20M` tx HCU · `3.99M / 5M` depth HCU

---

## 3. Selective Compliance Auditor ACL & Honest Limitations

- Borrowers may opt in via `grantAuditorAccess(address auditor)` to grant a risk desk, fund administrator, or compliance officer read-only decryption permission on their active collateral and debt handles.
- Both `revokeAuditorAccess()` and switching directly to a new auditor via `grantAuditorAccess(newAuditor)` **immediately rotate active ciphertext handles** via homomorphic `+ 0`, blocking the previous auditor from decrypting current or future vault states.
- **Honest Observable Boundaries, Backend Trust Model & Testnet MVP Scope**:
  1. **Public Chain Metadata & Shielding Entry**: EVM sender addresses (`msg.sender`), block timestamps, function selectors, gas usage, and underlying ERC-20 `wrap()` amounts remain visible on BNB Smart Chain.
  2. **1-Bit Liquidation Signal**: Calling `requestLiquidationCheck(borrower)` discloses 1 bit (`true` or `false`) indicating whether the vault is above the liquidation threshold at the current oracle price.
  3. **Shared Demo Backend vs. Self-Custody Wallet Mode**: In Sandbox / Demo Mode, the Next.js server holds the testnet-only demo borrower and auditor keys to encrypt inputs and perform server-assisted EIP-712 decryption for zero-wallet evaluation. In connected MetaMask mode, FHE encryption (`@zama-fhe/sdk/web`) and EIP-712 signing run directly in the user's browser.
  4. **Active Shared-Pool Liquidity Probing**: While passive observers cannot decrypt `_poolAvailableLiquidity`, an active LP (`withdrawLiquidity`) or collateralized borrower (`borrow`) holds `FHE.allow` on their own resulting balances and could actively probe available pool liquidity around another user's transaction.
  5. **Post-Liquidation Liquidator Visibility**: Once a liquidation settles, the executing liquidator receives ERC-7984 transfer ACL on `actualRepaid` and `seizeAmount`.
  6. **Historical Ciphertext Handles**: Per Zama FHEVM's immutable per-handle ACL design, if an authorized auditor recorded historical ciphertext handles prior to revocation/rotation, those archived historical handles remain readable by that auditor even though current and future rotated handles are blocked.
  7. **Testnet MVP Economic & Pause Scope**: This testnet deployment uses a manually updated oracle (30-day testnet staleness window), `0% APR` interest, and no bad-debt socialization across LPs. When paused, **`repay()` and `withdrawLiquidity()` remain available** while `depositCollateral`, `withdrawCollateral`, `borrow`, and liquidation are halted. Production mainnet deployment requires formal independent security auditing, decentralized oracles, interest accrual, and bad-debt accounting.
