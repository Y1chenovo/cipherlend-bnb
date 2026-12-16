# CipherLend — Confidential Liquidation-Proof Lending on BNB Smart Chain

**Built for the BNB Chain Privacy Hackathon — Zama Confidential Onchain Finance Track**

CipherLend is an institutional **encrypted collateralized lending & 1-bit zero-information liquidation engine** deployed on **BNB Smart Chain Testnet (Chain ID `97`)** using **Zama FHEVM (`@fhevm/solidity@0.14.9`)**, **OpenZeppelin ERC-7984**, official BSC Testnet **`cUSDCMock`**, and **`@zama-fhe/sdk@3.9.2`**.

---

## Why CipherLend Exists

On transparent DeFi money markets (Aave, Venus, Compound), every whale and treasury borrower's collateral size, debt balance, and exact liquidation price are broadcast in plaintext. MEV searchers and predatory desks routinely **hunt visible liquidation clusters**, triggering cascading price wicks against large borrowers.

**CipherLend eliminates liquidation hunting without sacrificing protocol solvency:**
- **Encrypted Vaults & Pools (`euint64`)**: Collateral (`cWBNB`), debt (official BSC Testnet `cUSDCMock`), LP deposits, and aggregate pool totals stay encrypted on-chain at all times.
- **Branchless Solvency Execution**: `borrow()` and `withdrawCollateral()` evaluate cross-multiplied `euint128` LTV constraints without reverting on encrypted failures — over-LTV requests silently settle as an encrypted `0`-transfer, preventing passive observers from distinguishing accepted vs. rejected calls.
- **1-Bit Zero-Information Liquidation + Homomorphic Anti-DoS Re-Check**: `requestLiquidationCheck(borrower)` marks **only a single `ebool`** (`isUnderwater`) publicly decryptable via Zama KMS. Healthy positions expose **0 bits** of collateral, debt, or trigger price. `executeLiquidation()` verifies Zama KMS threshold signatures via `FHE.checkSignatures`, enforces a **60s requester exclusivity window** against 3rd-party front-running, AND **homomorphically re-checks `_isUnderwater`** at execution time so genuine top-ups protect the borrower while `0`-value nonce spam cannot stall liquidation.
- **Q32/Q40 Fixed-Point HCU Engineering**: Uses plaintext-reciprocal `FHE.mul` + `FHE.shr` instead of chained `FHE.div`, achieving **6.90M tx HCU** (`34.5%` of 20M cap) and **2.80M depth HCU** (`56.1%` of 5M cap) for full KMS-verified + homomorphically re-checked liquidation with automatic bad-debt repayment capping.
- **Selective Compliance Auditor ACL**: Borrowers can grant read-only decryption to an institutional auditor; both `revokeAuditorAccess()` and switching auditors via `grantAuditorAccess()` immediately rotate active ciphertext handles via homomorphic `+0`.

See [PRIVACY_MODEL.md](./PRIVACY_MODEL.md) for the complete encryption matrix and honest disclosure of observable metadata and active side-channel boundaries.

---

## Live BSC Testnet V2 Deployment (Chain ID `97`)

- **Live Web Workstation**: https://cipherlend-bnb.vercel.app
- **CipherLend Core (V2)**: [`0xD6bd770B683b8f3eDeB7593f4F12249A83067925`](https://testnet.bscscan.com/address/0xD6bd770B683b8f3eDeB7593f4F12249A83067925) (`17,513 B` runtime bytecode, `sha256: 0f4287f4f8ed26d2b782afbdf66d6d1f1bf4126734f9fce89e450ae6f7daa5d9`)
- **ConfidentialWBNB (`cWBNB`, ERC-7984)**: [`0x7BC680bff46B9317d82a314992781d33648C8B71`](https://testnet.bscscan.com/address/0x7BC680bff46B9317d82a314992781d33648C8B71) (`10,467 B`)
- **MockWBNB (`tWBNB`, 6-decimal faucet)**: [`0xEd7A8682d9d89C7563894A0A9732E45820502d81`](https://testnet.bscscan.com/address/0xEd7A8682d9d89C7563894A0A9732E45820502d81) (`1,880 B`)
- **Official Zama `cUSDCMock` (Debt/Liquidity)**: [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78)

### Verified End-to-End BSC Testnet Transactions

| Flow | BscScan Testnet Transaction |
| --- | --- |
| Deploy `CipherLend` V2 | [`0x4656c97e…043ebef`](https://testnet.bscscan.com/tx/0x4656c97e65dce07857cbdca9fe4d9bb2d142d038b0c37274ac0371318043ebef) |
| Supply `30,000` Encrypted Official `cUSDCMock` LP | [`0xc2bd2c26…a95e2c91`](https://testnet.bscscan.com/tx/0xc2bd2c2644e9150f12980e4342697ddcfb15f3156d844d815cd46133a95e2c91) |
| Encrypted `5.00 cWBNB` Collateral Deposit | [`0x417e4485…e3ec96a8`](https://testnet.bscscan.com/tx/0x417e4485e942aa26df0f3f6c664cd9405d3e6a12f2185a9691685dfee3ec96a8) |
| Encrypted `1,500 cUSDC` Healthy Borrow (50% LTV) | [`0xc8a97e18…bc65f2c2`](https://testnet.bscscan.com/tx/0xc8a97e1809498115e566cba548ac482ae1f9386fa6757debaee43c85bc65f2c2) |
| Branchless Over-LTV Borrow (`5,000 cUSDC` → `0` Settled) | [`0x958c97a3…cc342a5`](https://testnet.bscscan.com/tx/0x958c97a364921d4d21b90f505043d099f0eb837027be64afbe677d057cc342a5) |
| Grant Selective Compliance Auditor ACL | [`0x582269ef…dbcd64`](https://testnet.bscscan.com/tx/0x582269effc52bdfa34ed1851848ea44fdd5b05533329d6d9bb3e2a6109dbcd64) |
| 1-Bit `requestLiquidationCheck` (`ebool`) | [`0xdd79424a…11ace4b`](https://testnet.bscscan.com/tx/0xdd79424a5771ebd81ba9c8408210ccab7e713ec7e86d6be734eaf35b311ace4b) |
| KMS-Verified `executeLiquidation` (`489 B` Proof) | [`0x0fc99c3b…f71386f`](https://testnet.bscscan.com/tx/0x0fc99c3b9122969d07159a54072d92e4440e984eda21828835423e939f71386f) |

Full deployment manifest: [`deployments/bsc-testnet.json`](./deployments/bsc-testnet.json).

---

## Architecture & Tech Stack

- **Smart Contracts (`contracts/src/`)**:
  - `CipherLend.sol` — Core confidential lending market (`ZamaBscConfig`, `Ownable2Step`, `ReentrancyGuard`, ERC-7984 native)
  - `ConfidentialWBNB.sol` — ERC-7984 confidential wrapper (`cWBNB`, 6 decimals, `rate() == 1`)
  - `MockWBNB.sol` — Rate-capped 6-decimal testnet collateral faucet
- **Official Zama BSC Testnet Infrastructure (Chain ID `97`, Protocol ID `10001`)**:
  - `cUSDCMock`: `0xbD875FBC6048461f703691793049Da082CeF9e78`
  - `USDCMock`: `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`
  - `ACL Host`: `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36`
  - `FHEVM Executor`: `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08`
  - `KMS Verifier`: `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`
- **Web Workstation (`src/`)**:
  - Next.js 15 + React 19 + Tailwind CSS v4 + `viem` + `@zama-fhe/sdk@3.9.2` (`web()` in MetaMask mode, `node()` in Zero-Wallet Testnet Demo Mode & scoped KMS Public Decrypt API)
  - Full bilingual UI (`EN / 中文`), Dark & Light institutional themes, desktop + mobile responsive layout.

---

## Local Verification & Commands

```bash
# 1. Install dependencies
forge soldeer update
npm install --legacy-peer-deps

# 2. Run all 20 Foundry FHEVM contract tests (with real KMS signature proofs & HCU budgets)
forge test -vv

# 3. Run unit tests for Q32/Q40 fixed-point & solvency math
npm test

# 4. Verify live BSC Testnet deployment, exact bytecode SHA-256, and receipts (read-only)
npm run verify:testnet

# 5. Start web workstation locally
npm run dev
```

---

## Test Coverage Summary

- **20/20 Foundry FHEVM tests passing (`forge test -vv`)**:
  - Full encrypted deposit -> borrow -> capped repay -> withdraw lifecycle
  - Branchless over-LTV borrow & withdraw silently settling to `0` (zero reverts)
  - Branchless LP liquidity cap & `uint64` rehypothecation wraparound protection
  - Unfunded ERC-7984 `0`-transfer anti-phantom-collateral defense
  - Healthy position cannot be liquidated & forged KMS cleartext rejected
  - Price shock -> 1-bit `requestLiquidationCheck` -> `decryptPublicWithSignatures` -> `executeLiquidation` (+5% bonus, replay blocked)
  - Extreme bad-debt crash capping repayment so liquidator never loses principal
  - Genuine collateral top-up homomorphically zeroes seizure without reverting
  - **0-value borrower spam (`deposit(0)` / `borrow(0)` / `repay(0)`) CANNOT DoS liquidation**
  - **Third-party 0-repay front-running blocked during 60s requester exclusivity window**
  - Oracle update, governance `setRiskParams`, and `CHECK_TTL` expiry invalidating stale checks
  - Selective compliance auditor grant, revocation, AND direct auditor switch rotating active handles
  - Stale oracle & emergency pause escape hatches (deposit/repay/LP exit always preserved)
  - Measured single-tx HCU budgets verified under production Zama limits

---

## Security Notice

CipherLend is built and verified for **BNB Smart Chain Testnet (Chain ID 97)** demonstration. It has not undergone a third-party external security audit and must not be deployed with real mainnet funds without formal external auditing, decentralized oracle integration, interest accrual, and bad-debt socialization.
