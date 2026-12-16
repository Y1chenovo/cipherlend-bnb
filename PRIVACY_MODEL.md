# CipherLend — Cryptographic Privacy Model & Security Boundaries

This document explicitly specifies **what stays encrypted on-chain**, **who can decrypt each ciphertext**, **how V2 hardens against liquidation DoS**, and **what metadata or active side-channels remain observable** on BNB Smart Chain Testnet (Chain ID `97`) using **Zama FHEVM (`@fhevm/solidity@0.14.9`)** and **ERC-7984**.

---

## 1. Encryption & Access-Control Matrix

| Data Asset | Solidity Storage Type | On-Chain Visibility | Authorized Decryptors | Mechanism |
| --- | --- | --- | --- | --- |
| Borrower Collateral (`_collateral[user]`) | `euint64` | Opaque `bytes32` handle | Borrower (`user`) + optional `authorizedAuditor[user]` | `FHE.allow` + EIP-712 User Decryption |
| Borrower Debt (`_debt[user]`) | `euint64` | Opaque `bytes32` handle | Borrower (`user`) + optional `authorizedAuditor[user]` | `FHE.allow` + EIP-712 User Decryption |
| LP Deposit (`_lpDeposits[lp]`) | `euint64` | Opaque `bytes32` handle | LP (`lp`) only | `FHE.allow` + EIP-712 User Decryption |
| Aggregate Pool State (`_poolAvailableLiquidity`, `_totalLiquiditySupplied`, `_totalDebt`, `_totalCollateral`) | `euint64` | Opaque `bytes32` handle | **Contract only (`address(this)`)** | `FHE.allowThis` only — blocks passive observers & external auditors |
| Token Balances & Transfers (`cWBNB`, official `cUSDCMock`) | `euint64` | Opaque `bytes32` handles | Token holder / operator per ERC-7984 | OpenZeppelin `ERC7984ERC20Wrapper` |
| Liquidation Eligibility (`underwaterHandle`) | `ebool` | **1-Bit Public Decrypt** (only when checked) | Publicly decryptable via Zama KMS threshold proof | `FHE.makePubliclyDecryptable(ebool)` + `FHE.checkSignatures` |
| Oracle Price, Epoch, LTV / Liquidation BPS, Nonces | `uint64` / `uint16` | Public plaintext | Everyone | Required for transparent risk parameters & replay defense |

---

## 2. Anti-Side-Channel & Anti-DoS Engineering

1. **Branchless Solvency Execution**:
   - `CipherLend` evaluates solvency in `euint128` (`debt * 1e10 <= collateral * priceUsd6 * maxLtvBps`) and executes `FHE.select(canBorrow, requested, 0)`. Violating `borrow()` or `withdrawCollateral()` requests **never revert** — they settle silently as an encrypted `0`-transfer with identical event emission shape, preventing passive observers from distinguishing accepted vs. rejected requests.
2. **Contract-Private Pool Aggregates (`FHE.allowThis`)**:
   - Aggregate pool totals (`_totalDebt`, `_totalCollateral`, `_poolAvailableLiquidity`, `_totalLiquiditySupplied`) are intentionally restricted strictly to `FHE.allowThis`, blocking passive observers and external compliance auditors from directly decrypting pool totals.
3. **1-Bit Zero-Information Liquidation + Homomorphic Re-Verification (Anti-DoS)**:
   - `requestLiquidationCheck(borrower)` marks **only a single `ebool`** (`debt * 1e10 > collateral * priceUsd6 * liqThresholdBps`) publicly decryptable. Healthy vaults reveal **0 bits** of collateral, debt, or exact liquidation trigger price.
   - `executeLiquidation()` requires on-chain `FHE.checkSignatures` verification of Zama KMS threshold signatures, matching `oracleEpoch` (bumped on both `updatePrice` and `setRiskParams`), non-expiry (`CHECK_TTL = 15m`), and enforces a **60-second `REQUESTER_EXCLUSIVITY` window** preventing third-party 0-repay front-running.
   - **Zero-Capital Spam DoS Defense**: Instead of cancelling execution on `positionNonce` bumps (which an underwater borrower could abuse via `0`-value spam), `_settleLiquidationTransfer` **homomorphically re-evaluates `_isUnderwater(currentCollat, currentDebt)` at execution time**. Genuine collateral top-ups or repayments silently resolve seizure to `0`, while `0`-value spam cannot stall liquidation.
4. **Q32/Q40 Fixed-Point Homomorphic Arithmetic (HCU Budget Optimization)**:
   - Replacing chained `FHE.div(euint128, uint128)` calls with plaintext-reciprocal `FHE.mul` + `FHE.shr` keeps full KMS-verified + homomorphically re-checked `executeLiquidation()` inside Zama's production single-transaction HCU limits (`6.90M / 20M tx HCU`, `2.80M / 5M depth HCU`), while capping repayments on bad debt so liquidators never lose principal. Rounding is conservative (downward truncation `<= 0.9 ppm` even at `$1,000,000` collateral price).

---

## 3. Selective Compliance Auditor ACL & Honest Limitations

- Borrowers may opt in via `grantAuditorAccess(address auditor)` to grant a risk desk, fund administrator, or compliance officer read-only decryption permission on their active collateral and debt handles.
- Both `revokeAuditorAccess()` and switching directly to a new auditor via `grantAuditorAccess(newAuditor)` **immediately rotate active ciphertext handles** via homomorphic `+ 0` (`FHE.add(val, FHE.asEuint64(0))`), blocking the previous auditor from decrypting current or future vault states.
- **Honest Observable Boundaries & Design Scope (Zero Overclaiming)**:
  1. **Public Chain Metadata**: EVM sender addresses (`msg.sender`), block timestamps, function selectors, and gas usage remain visible on BNB Smart Chain.
  2. **Active Shared-Pool Liquidity Probing**: While passive observers cannot decrypt `_poolAvailableLiquidity`, an active LP (`withdrawLiquidity`) or collateralized borrower (`borrow`) holds `FHE.allow` on their own resulting balances and could actively probe available pool liquidity around another user's transaction. Eliminating active pool-probing requires batch-auction / epoch-netted settlement, which is out of scope for this synchronous lending MVP.
  3. **Post-Liquidation Liquidator Visibility**: Once a liquidation settles, the executing liquidator receives ERC-7984 transfer ACL on `actualRepaid` and `seizeAmount`, learning the seized amounts of that specific liquidation.
  4. **Historical Ciphertext Handles**: Per Zama FHEVM's immutable per-handle ACL design, if an authorized auditor recorded historical ciphertext handles prior to revocation/rotation, those archived historical handles remain readable by that auditor even though current and future rotated handles are blocked.
  5. **Testnet MVP Economic Scope**: Interest rate is `0% APR` on this testnet deployment, unpaid bad debt after a capped liquidation does not yet socialize losses across LPs, and `withdrawCollateral` requires an unpaused protocol with a fresh oracle. Production mainnet deployment requires formal external auditing, decentralized Chainlink/RedStone oracles, interest accrual, and bad-debt socialization.
