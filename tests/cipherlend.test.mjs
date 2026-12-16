import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function loadMath() {
  if (process.features.typescript) return import("../src/lib/math.ts");
  // Older Node releases need TypeScript to load the same implementation.
  const { default: ts } = await import("typescript");
  const source = await readFile(new URL("../src/lib/math.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
}

const {
  SCALE_6, formatBalance, computeRiskSummary, exceedsVaultLimit, isWithinLtv,
  isPositionUnderwater, parseUnits6, simulateLiquidationMath,
} = await loadMath();
const UINT64_MAX = (1n << 64n) - 1n;
const policy = { priceUsd6: 600_000_000n, maxLtvBps: 7500, liquidationThresholdBps: 8250 };

test("Cross-multiplied LTV solvency exact boundary at 75.00%", () => {
  // 2 cWBNB @ $600 = $1,200 collateral -> exact 75% LTV = $900 debt
  assert.equal(isWithinLtv(2_000_000n, 900_000_000n, 600_000_000n, 7500n), true);
  // $900.000001 exceeds 75% LTV by 1 micro-unit
  assert.equal(isWithinLtv(2_000_000n, 900_000_001n, 600_000_000n, 7500n), false);
  // 0 debt is always solvent even with 0 collateral
  assert.equal(isWithinLtv(0n, 0n, 600_000_000n, 7500n), true);
});

test("1-bit underwater predicate triggers strictly above 82.50% threshold", () => {
  // 2 cWBNB @ $450 = $900 collateral -> 82.5% threshold = $742.50
  assert.equal(isPositionUnderwater(2_000_000n, 742_500_000n, 450_000_000n, 8250n), false);
  assert.equal(isPositionUnderwater(2_000_000n, 742_500_001n, 450_000_000n, 8250n), true);
  assert.equal(isPositionUnderwater(2_000_000n, 800_000_000n, 450_000_000n, 8250n), true);
  assert.equal(isPositionUnderwater(2_000_000n, 0n, 1_000_000n, 8250n), false);
});

test("Borrow preview catches a one-micro-unit excess even when LTV displays 75.00%", () => {
  const state = { ...policy, collateralRaw: 2_000_000n, debtRaw: 900_000_001n };
  const summary = computeRiskSummary(state);
  assert.equal(summary.ltvBps, 7500);
  assert.equal(summary.availableToBorrowUsd6, 0n);
  assert.equal(exceedsVaultLimit("borrow", 100_000_000n, state.collateralRaw, 800_000_000n, state.priceUsd6, 7500), false);
  assert.equal(exceedsVaultLimit("borrow", 100_000_001n, state.collateralRaw, 800_000_000n, state.priceUsd6, 7500), true);
});

test("Withdrawal preview checks both the collateral balance and exact post-withdrawal LTV", () => {
  const exceeds = (amount, debt) => exceedsVaultLimit("withdrawCollateral", amount, 3_000_000n, debt, policy.priceUsd6, 7500);
  assert.equal(exceeds(1_000_000n, 900_000_000n), false);
  assert.equal(exceeds(1_000_001n, 900_000_000n), true);
  assert.equal(exceeds(3_000_000n, 0n), false);
  assert.equal(exceeds(3_000_001n, 0n), true);
});

test("Fractional collateral value stays precise until the final borrow-cap division", () => {
  // 0.000001 cWBNB at $1.50 is worth 1.5 micro-dollars. 75% covers exactly one whole micro-unit.
  const state = { ...policy, collateralRaw: 1n, debtRaw: 0n, priceUsd6: 1_500_000n };
  const summary = computeRiskSummary(state);
  assert.equal(summary.maxBorrowUsd6, 1n);
  assert.equal(summary.availableToBorrowUsd6, 1n);
  const borrowed = computeRiskSummary({ ...state, debtRaw: 1n });
  assert.equal(borrowed.availableToBorrowUsd6, 0n);
  assert.equal(borrowed.ltvBps, 6666);
  assert.equal(borrowed.healthFactor, 1.2375);
  assert.equal(borrowed.status, "healthy");
});

test("Empty vault and debt-free collateral have no liquidation price", () => {
  const empty = computeRiskSummary({ ...policy, collateralRaw: 0n, debtRaw: 0n });
  assert.equal(empty.status, "idle");
  assert.equal(empty.ltvBps, 0);
  assert.equal(empty.healthFactor, null);
  assert.equal(empty.liquidationPriceUsd6, null);
  assert.equal(empty.availableToBorrowUsd6, 0n);
  assert.equal(exceedsVaultLimit("borrow", 1n, 0n, 0n, policy.priceUsd6, 7500), true);
  const funded = computeRiskSummary({ ...policy, collateralRaw: 2_000_000n, debtRaw: 0n });
  assert.equal(funded.status, "healthy");
  assert.equal(funded.availableToBorrowUsd6, 900_000_000n);
  assert.equal(funded.healthFactor, null);
  assert.equal(funded.liquidationPriceUsd6, null);
});

test("Uncovered debt has zero health and still permits top-up and repayment previews", () => {
  const summary = computeRiskSummary({ ...policy, collateralRaw: 0n, debtRaw: 1n });
  assert.equal(summary.status, "underwater");
  assert.equal(summary.ltvBps, Infinity);
  assert.equal(summary.healthFactor, 0);
  assert.equal(summary.liquidationPriceUsd6, null);
  assert.equal(summary.availableToBorrowUsd6, 0n);
  for (const action of ["depositCollateral", "repay"]) {
    assert.equal(exceedsVaultLimit(action, 1n, 0n, 1n, policy.priceUsd6, 7500), false);
  }
});

test("Borrow cap and debt addition respect the uint64 limit", () => {
  const debt = UINT64_MAX - 1n;
  const summary = computeRiskSummary({ ...policy, collateralRaw: UINT64_MAX, debtRaw: debt });
  assert.equal(summary.maxBorrowUsd6, UINT64_MAX);
  assert.equal(summary.availableToBorrowUsd6, 1n);
  assert.equal(exceedsVaultLimit("borrow", 1n, UINT64_MAX, debt, policy.priceUsd6, 7500), false);
  assert.equal(exceedsVaultLimit("borrow", 2n, UINT64_MAX, debt, policy.priceUsd6, 7500), true);
});

test("Decimal input preserves one micro-unit and rejects precision loss or overflow", () => {
  assert.equal(parseUnits6("0.000001"), 1n);
  assert.equal(parseUnits6("18446744073709.551615"), UINT64_MAX);
  for (const input of ["0.0000001", "18446744073709.551616", "-1", "1e2", ""]) {
    assert.equal(parseUnits6(input), null);
  }
});

test("Q32/Q40 fixed-point liquidation matches Solidity exact micro-units", () => {
  // 2 cWBNB @ $450, 800 cUSDC debt, 1,000 cUSDC maxRepay, 5% bonus
  const res = simulateLiquidationMath({
    collateralRaw: 2_000_000n,
    debtRaw: 800_000_000n,
    requestedRepayRaw: 1_000_000_000n,
    priceUsd6: 450_000_000n,
    liquidationBonusBps: 500n,
  });
  assert.equal(res.actualRepaidRaw, 800_000_000n);
  assert.equal(res.remainingDebtRaw, 0n);
  // Exact 800 * 1.05 / 450 = 1.8666666... -> floor = 1,866,666 raw cWBNB
  assert.equal(res.seizedCollateralRaw, 1_866_666n);
  assert.equal(res.remainingCollateralRaw, 133_334n);
});

test("At $300 the collateral cap leaves explicit bad debt", () => {
  // 2 cWBNB @ $300 = $600 collateral < $800 debt
  const res = simulateLiquidationMath({
    collateralRaw: 2_000_000n,
    debtRaw: 800_000_000n,
    requestedRepayRaw: 800_000_000n,
    priceUsd6: 300_000_000n,
    liquidationBonusBps: 500n,
  });
  // Max coverable = $600 / 1.05 = $571.428571
  assert.equal(res.actualRepaidRaw, 571_428_571n);
  assert.equal(res.remainingDebtRaw, 228_571_429n);
  assert.ok(res.seizedCollateralRaw >= 1_999_999n && res.seizedCollateralRaw <= 2_000_000n);
  const receivedUsd6 = (res.seizedCollateralRaw * 300_000_000n) / SCALE_6;
  assert.ok(receivedUsd6 > res.actualRepaidRaw);
});

test("Liquidation preserves balances with zero debt, no repayment, or no coverable unit", () => {
  const state = { collateralRaw: 1n, debtRaw: 1n, requestedRepayRaw: 1n, priceUsd6: 1_000_000n, liquidationBonusBps: 500n };
  for (const input of [state, { ...state, collateralRaw: 10n, debtRaw: 0n }, { ...state, collateralRaw: 10n, requestedRepayRaw: 0n }]) {
    const result = simulateLiquidationMath(input);
    assert.equal(result.actualRepaidRaw, 0n);
    assert.equal(result.seizedCollateralRaw, 0n);
    assert.equal(result.remainingDebtRaw, input.debtRaw);
    assert.equal(result.remainingCollateralRaw, input.collateralRaw);
  }
});

test("A partial repayment of 600 raw cUSDC at $600 covers one collateral unit", () => {
  const result = simulateLiquidationMath({
    collateralRaw: 2n, debtRaw: 1200n, requestedRepayRaw: 600n,
    priceUsd6: 600_000_000n, liquidationBonusBps: 500n,
  });
  assert.equal(result.actualRepaidRaw, 600n);
  assert.equal(result.seizedCollateralRaw, 1n);
  assert.ok(result.seizedCollateralRaw * 600_000_000n >= result.actualRepaidRaw * SCALE_6);
});

test("Extreme price range [$1, $1,000,000] remains overflow-free in uint128", () => {
  const UINT128_MAX = (1n << 128n) - 1n;
  for (const price of [1_000_000n, 600_000_000n, 100_000_000_000n, 1_000_000_000_000n]) {
    // Independent upper bounds on the intermediate products at 0% and 15% bonuses.
    assert.ok(UINT64_MAX * price * (1n << 32n) <= UINT128_MAX * SCALE_6);
    assert.ok(UINT64_MAX * 1_150_000n * (1n << 40n) <= UINT128_MAX * price);
    for (const bonus of [0n, 1500n]) {
      const result = simulateLiquidationMath({
        collateralRaw: UINT64_MAX, debtRaw: UINT64_MAX, requestedRepayRaw: UINT64_MAX,
        priceUsd6: price, liquidationBonusBps: bonus,
      });
      assert.ok(result.actualRepaidRaw > 0n && result.actualRepaidRaw <= UINT64_MAX);
      assert.ok(result.seizedCollateralRaw > 0n && result.seizedCollateralRaw <= UINT64_MAX);
    }
  }
});

test("Display retains micro-unit balances and hides only redundant zeroes", () => {
  assert.equal(formatBalance(0n), "0.00");
  assert.equal(formatBalance(285n), "0.000285");
  assert.equal(formatBalance(1n), "0.000001");
  assert.equal(formatBalance(1_500_000_000n), "1,500.00");
});

test("C1 rounding non-loss guard zeroes 2nd-round residual dust instead of charging liquidator", () => {
  const round2 = simulateLiquidationMath({
    collateralRaw: 1n,
    debtRaw: 228_571_429n,
    requestedRepayRaw: 800_000_000n,
    priceUsd6: 300_000_000n,
    liquidationBonusBps: 500n,
  });
  assert.equal(round2.maxCoverableRaw, 285n);
  assert.equal(round2.blockedByRoundingGuard, true);
  assert.equal(round2.actualRepaidRaw, 0n);
  assert.equal(round2.seizedCollateralRaw, 0n);
  assert.equal(round2.remainingDebtRaw, 228_571_429n);
  assert.equal(round2.remainingCollateralRaw, 1n);
});
