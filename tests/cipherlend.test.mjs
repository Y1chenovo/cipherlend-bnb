import test from "node:test";
import assert from "node:assert/strict";

// Mirror pure Q32/Q40 fixed-point math & cross-multiplied solvency invariants
const SCALE_6 = 1_000_000n;
const BPS = 10_000n;
const LTV_SCALE = 10_000_000_000n;

function isWithinLtv(col, debt, priceUsd6, maxLtvBps) {
  return debt * LTV_SCALE <= col * priceUsd6 * maxLtvBps;
}

function isUnderwater(col, debt, priceUsd6, liqThresholdBps) {
  if (debt <= 0n) return false;
  return debt * LTV_SCALE > col * priceUsd6 * liqThresholdBps;
}

function simulateFixedPointLiquidation({ col, debt, reqRepay, priceUsd6, bonusBps }) {
  const bonusFactor100 = (BPS + bonusBps) * 100n;
  const usdPerCollatQ32 = (priceUsd6 << 32n) / bonusFactor100;
  const collatPerUsdQ40 = (bonusFactor100 << 40n) / priceUsd6;

  const maxCoverable = (col * usdPerCollatQ32) >> 32n;
  let actualRepaid = reqRepay < debt ? reqRepay : debt;
  if (maxCoverable < actualRepaid) actualRepaid = maxCoverable;

  const seizeRaw = (actualRepaid * collatPerUsdQ40) >> 40n;
  const seize = seizeRaw < col ? seizeRaw : col;
  return { maxCoverable, actualRepaid, seize };
}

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
  assert.equal(isUnderwater(2_000_000n, 742_500_000n, 450_000_000n, 8250n), false);
  assert.equal(isUnderwater(2_000_000n, 742_500_001n, 450_000_000n, 8250n), true);
  assert.equal(isUnderwater(2_000_000n, 800_000_000n, 450_000_000n, 8250n), true);
  assert.equal(isUnderwater(2_000_000n, 0n, 1_000_000n, 8250n), false);
});

test("Q32/Q40 fixed-point liquidation matches Solidity exact micro-units", () => {
  // 2 cWBNB @ $450, 800 cUSDC debt, 1,000 cUSDC maxRepay, 5% bonus
  const res = simulateFixedPointLiquidation({
    col: 2_000_000n,
    debt: 800_000_000n,
    reqRepay: 1_000_000_000n,
    priceUsd6: 450_000_000n,
    bonusBps: 500n,
  });
  assert.equal(res.actualRepaid, 800_000_000n);
  // Exact 800 * 1.05 / 450 = 1.8666666... -> floor = 1,866,666 raw cWBNB
  assert.equal(res.seize, 1_866_666n);
  assert.ok(res.seize < 2_000_000n, "borrower retains residual collateral");
});

test("Bad-debt flash crash caps repayment so liquidator never loses principal", () => {
  // 2 cWBNB @ $300 = $600 collateral < $800 debt
  const res = simulateFixedPointLiquidation({
    col: 2_000_000n,
    debt: 800_000_000n,
    reqRepay: 800_000_000n,
    priceUsd6: 300_000_000n,
    bonusBps: 500n,
  });
  // Max coverable = $600 / 1.05 = $571.428571
  assert.equal(res.actualRepaid, 571_428_571n);
  assert.ok(res.seize >= 1_999_999n && res.seize <= 2_000_000n);
  // Liquidator value received >= repaid * 1.0499 (5% bonus preserved!)
  const receivedUsd6 = (res.seize * 300_000_000n) / SCALE_6;
  assert.ok(receivedUsd6 > res.actualRepaid, "liquidator receives collateral worth more than repaid debt");
});

test("Extreme price range [$1, $1,000,000] remains overflow-free in uint128", () => {
  const UINT128_MAX = (1n << 128n) - 1n;
  const UINT64_MAX = (1n << 64n) - 1n;
  for (const price of [1_000_000n, 600_000_000n, 100_000_000_000n, 1_000_000_000_000n]) {
    const bonusFactor100 = 1_150_000n; // max 15% bonus
    const usdPerCollatQ32 = (price << 32n) / bonusFactor100;
    const collatPerUsdQ40 = (bonusFactor100 << 40n) / price;
    assert.ok(UINT64_MAX * usdPerCollatQ32 <= UINT128_MAX, `Q32 overflow at price=${price}`);
    assert.ok(UINT64_MAX * collatPerUsdQ40 <= UINT128_MAX, `Q40 overflow at price=${price}`);
    assert.ok(usdPerCollatQ32 > 0n && collatPerUsdQ40 > 0n, `zero fixed-point factor at price=${price}`);
  }
});
