# CipherLend — Confidential Liquidation-Proof Lending on BNB Smart Chain

**Built for the BNB Chain Privacy Hackathon — Zama Confidential Onchain Finance Track**

CipherLend is an institutional **encrypted collateralized lending & 1-bit liquidation shield** deployed on **BNB Smart Chain Testnet (Chain ID `97`)** using **Zama FHEVM (`@fhevm/solidity@0.14.9`)**, **OpenZeppelin ERC-7984**, official BSC Testnet **`cUSDCMock`**, and **`@zama-fhe/sdk@3.9.2`**.

---

## Why CipherLend Exists

On transparent DeFi money markets (Aave, Venus, Compound), every whale and treasury borrower's collateral size, debt balance, and exact liquidation price are broadcast in plaintext. MEV searchers and predatory desks routinely **hunt visible liquidation clusters**, triggering cascading price wicks against large borrowers.

**CipherLend shields borrower positions without sacrificing verifiable protocol solvency:**
- **Encrypted Vaults & Pools (`euint64`)**: Collateral (`cWBNB`), debt (official BSC Testnet `cUSDCMock`), LP deposits, and aggregate pool totals stay encrypted on-chain at all times.
- **Branchless Solvency Execution**: `borrow()` and `withdrawCollateral()` evaluate cross-multiplied `euint128` LTV constraints without reverting on encrypted failures — over-LTV requests silently settle as an encrypted `0`-transfer, preventing passive observers from distinguishing accepted vs. rejected calls.
- **1-Bit Solvency Check + Homomorphic Anti-DoS Re-Check + Dust-Rounding Non-Loss Guard (V2.1)**:
  - `requestLiquidationCheck(borrower)` marks **only a single `ebool`** (`isUnderwater`) publicly decryptable via Zama KMS, exposing the boolean relationship to the liquidation threshold without revealing exact vault balances.
  - `executeLiquidation()` verifies Zama KMS threshold signatures via `FHE.checkSignatures`, enforces a **60s requester exclusivity window**, and **homomorphically re-checks `_isUnderwater`** at execution time so genuine top-ups protect the borrower while `0`-value nonce spam cannot stall liquidation.
  - **V2.1 Dust-Rounding Value Guard**: Before pulling `cUSDCMock` from the liquidator, the contract verifies homomorphically that `candSeize > 0 && candSeize * priceUsd6 >= cappedTarget * 1e6` (quoted value excluding gas), ensuring residual dust rounds resolve to `0` repaid / `0` seized rather than charging a liquidator for zero or under-valued collateral.
  - **V2.1 Combined Risk-Parameter Bound**: Constructor and `setRiskParams` enforce `liquidationThresholdBps * (10_000 + liquidationBonusBps) <= 10_000 * 10_000`.
- **Q32/Q40 Fixed-Point HCU Engineering**: Uses plaintext-reciprocal `FHE.mul` + `FHE.shr` instead of chained `FHE.div`, achieving **9.06M tx HCU** (`45.3%` of 20M cap) and **3.99M depth HCU** (`79.8%` of 5M cap) for full KMS-verified + re-checked + value-guarded liquidation.
- **Selective Compliance Auditor ACL**: Borrowers can grant read-only decryption to an institutional auditor; both `revokeAuditorAccess()` and switching auditors via `grantAuditorAccess()` immediately rotate active ciphertext handles via homomorphic `+0`.

See [PRIVACY_MODEL.md](./PRIVACY_MODEL.md) for the complete encryption matrix, backend trust boundaries, and honest disclosure of observable metadata and active side-channels.

---

## Live BSC Testnet V2.1 Deployment (Chain ID `97`)

- **Live Web Workstation**: https://cipherlend-bnb.vercel.app
- **CipherLend Core (V2.1)**: [`0xB79fF79D36ea8A96AbF01d97d784DbA080d7729b`](https://testnet.bscscan.com/address/0xB79fF79D36ea8A96AbF01d97d784DbA080d7729b) (`17,915 B` runtime bytecode, `sha256: 930ba2d34a47962f3843c730ee5610971cd1144ceda287f4b29ec20f3715081b`)
- **ConfidentialWBNB (`cWBNB`, ERC-7984)**: [`0xf010B3B04686c97B56E7390861441E5aC9C4E892`](https://testnet.bscscan.com/address/0xf010B3B04686c97B56E7390861441E5aC9C4E892) (`10,467 B`)
- **MockWBNB (`tWBNB`, 6-decimal faucet)**: [`0x0e358bDDC8F37aC6113cC391444D577524979202`](https://testnet.bscscan.com/address/0x0e358bDDC8F37aC6113cC391444D577524979202) (`1,880 B`)
- **Official Zama `cUSDCMock` (Debt/Liquidity)**: [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78)

### Verified End-to-End BSC Testnet Transactions (Live Zama KMS)

| Flow | BscScan Testnet Transaction |
| --- | --- |
| Deploy `CipherLend` V2.1 | [`0x2b0f72cd…54b44183`](https://testnet.bscscan.com/tx/0x2b0f72cdf95caa8521feeb302f9f83ff2f565bb3b6f825f9a56bfbcf54b44183) |
| Supply `30,000` Encrypted Official `cUSDCMock` LP | [`0x08331d3e…7b1dc46`](https://testnet.bscscan.com/tx/0x08331d3eba2e6f28e49d13d7a6fafb7704148924c5803276c3b47dfaf7b1dc46) |
| Encrypted `5.00 cWBNB` Collateral Deposit | [`0x34fdad6f…5ba9a5e`](https://testnet.bscscan.com/tx/0x34fdad6f08b10f6987222cd4edcad3c8618fd53c78533196db6a6f0985ba9a5e) |
| Encrypted `1,500 cUSDC` Healthy Borrow (50% LTV) | [`0xa2bd9c9e…9706c0`](https://testnet.bscscan.com/tx/0xa2bd9c9efce2acc330e8040f0c1eda22b9ce29e5c879166280b49ac0899706c0) |
| Branchless Over-LTV Borrow (`5,000 cUSDC` → `0` Settled) | [`0x4f56bef7…1a038876`](https://testnet.bscscan.com/tx/0x4f56bef7190f4bfc4e7695a67889db9837e7bc624d202ec916cbd2841a038876) |
| Grant Selective Compliance Auditor ACL | [`0x1557de87…896950`](https://testnet.bscscan.com/tx/0x1557de8797dff605c62597bc483d8d4c2c9522d3ddada479b5c9355d24896950) |
| 1-Bit `requestLiquidationCheck` (`ebool`) | [`0xad025e92…8511904d`](https://testnet.bscscan.com/tx/0xad025e92a6c8ae7e378624ae464ec1503990c0c1a4fa397fed70302a8511904d) |
| KMS-Verified `executeLiquidation` (`489 B` Proof) | [`0x670ba78d…0e2809d27`](https://testnet.bscscan.com/tx/0x670ba78dab8b2254b56e0158538788e50156df82d4c4cd5dfcfab9a0e2809d27) |

Full deployment manifest: [`deployments/bsc-testnet.json`](./deployments/bsc-testnet.json).

---

## Architecture & Tech Stack

- **Smart Contracts (`contracts/src/`)**:
  - `CipherLend.sol` — Core confidential lending market (`ZamaBscConfig`, `Ownable2Step`, `ReentrancyGuard`, ERC-7984 native)
  - `ConfidentialWBNB.sol` — ERC-7984 confidential wrapper (`cWBNB`, 6 decimals, `rate() == 1`)
  - `MockWBNB.sol` — Rate-capped 6-decimal testnet collateral faucet (`1,000 tWBNB` per call)
- **Official Zama BSC Testnet Infrastructure (Chain ID `97`, Protocol ID `10001`)**:
  - `cUSDCMock`: `0xbD875FBC6048461f703691793049Da082CeF9e78`
  - `USDCMock`: `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`
  - `ACL Host`: `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36`
  - `FHEVM Executor`: `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08`
  - `KMS Verifier`: `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`
- **Web Workstation (`src/`)**:
  - Next.js 15 + React 19 + Tailwind CSS v4 + `viem` + `@zama-fhe/sdk@3.9.2` (`web()` in MetaMask self-custody mode, `node()` in Sandbox Demo Mode & scoped KMS Public Decrypt API)
  - Full bilingual UI (`EN / 中文`), Dark & Light themes, desktop + mobile responsive layout.

---

## Local Verification & Commands

```bash
# 1. Install dependencies
forge soldeer update
npm install --legacy-peer-deps

# 2. Run all 24 local Foundry FHEVM contract tests (local FHEVM mock stack + signature verification + HCU metering)
forge test -vv

# 3. Run all 16 Node math & liquidation-guard unit tests directly against src/lib/math.ts
npm test

# 4. Verify live BSC Testnet deployment, exact bytecode SHA-256, and live KMS receipts (read-only)
npm run verify:testnet

# 5. Start web workstation locally
npm run dev
```

---

## Test Coverage Summary

- **24/24 Local Foundry `@fhevm/forge` Tests (`forge test -vv`)**:
  - Full encrypted deposit -> borrow -> capped repay -> withdraw lifecycle
  - Branchless over-LTV borrow & withdraw silently settling to `0` (zero reverts)
  - Branchless LP liquidity cap & `uint64` rehypothecation wraparound protection
  - Unfunded ERC-7984 `0`-transfer anti-phantom-collateral defense
  - Healthy position cannot be liquidated & forged KMS cleartext rejected
  - Price shock -> 1-bit `requestLiquidationCheck` -> `decryptPublicWithSignatures` -> `executeLiquidation` (+5% bonus, replay blocked)
  - Extreme bad-debt crash capping repayment + **2-round residual dust non-loss guard (0 charged when seizure rounds to 0)**
  - **0% bonus & small non-zero seizure non-loss guard (`seize * price >= repaid * 1e6`)** + extreme `$1,000,000` price check
  - **Combined risk-parameter product constraint (`liquidationThresholdBps * (10000 + bonusBps) <= 1e8`)**
  - Genuine collateral top-up homomorphically zeroes seizure without reverting
  - 0-value borrower spam (`deposit(0)` / `borrow(0)` / `repay(0)`) CANNOT DoS liquidation
  - Third-party 0-repay front-running blocked during 60s requester exclusivity window
  - Oracle update, governance `setRiskParams`, and `CHECK_TTL` expiry invalidating stale checks
  - Selective compliance auditor grant, revocation, AND direct auditor switch rotating active handles
  - Stale oracle escape hatch (`depositCollateral` + `repay` open) & pause escape hatch (`repay` + `withdrawLiquidity` open)
  - Measured single-tx HCU budgets verified under production Zama limits (`9.06M / 20M tx`, `3.99M / 5M depth`)
- **16/16 Node Unit Tests (`npm test`)**: directly exercise `src/lib/math.ts` across exact LTV boundaries, uint64 limits, micro-unit precision, and C1 dust-rounding non-loss settlement.

---

## Security Notice

CipherLend is built and verified for **BNB Smart Chain Testnet (Chain ID 97)** demonstration. It has not undergone a third-party external security audit and must not be deployed with real mainnet funds without formal independent auditing, decentralized oracle integration, interest accrual, and bad-debt socialization.
