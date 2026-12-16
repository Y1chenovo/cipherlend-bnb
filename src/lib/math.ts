/**
 * Pure formatting and institutional lending risk calculation helpers.
 * Mirrors the exact cross-multiplied arithmetic inside CipherLend.sol (6 decimals + 10,000 BPS).
 */

const UINT64_MAX = (1n << 64n) - 1n;
export const TOKEN_DECIMALS = 6;
export const SCALE_6 = 1_000_000n;
export const BPS_DENOMINATOR = 10_000n;
export const LTV_SCALE = 10_000_000_000n; // 1e6 * 1e4

export interface RiskSummary {
  collateralUsd6: bigint;
  debtUsd6: bigint;
  ltvBps: number;
  healthFactor: number | null; // null when debt == 0 (infinite safety)
  maxBorrowUsd6: bigint;
  availableToBorrowUsd6: bigint;
  liquidationPriceUsd6: bigint | null;
  status: "idle" | "healthy" | "warning" | "underwater";
}

/**
 * Exact solvency check matching CipherLend._isWithinLtv:
 *   debt * 1e10 <= collateral * priceUsd6 * maxLtvBps
 */
export function isWithinLtv(
  collateralRaw: bigint,
  debtRaw: bigint,
  priceUsd6: bigint,
  maxLtvBps: bigint
): boolean {
  if (collateralRaw < 0n || debtRaw < 0n || priceUsd6 <= 0n || maxLtvBps <= 0n) {
    return false;
  }
  return debtRaw * LTV_SCALE <= collateralRaw * priceUsd6 * maxLtvBps;
}

/**
 * Exact underwater predicate matching CipherLend._isUnderwater:
 *   debt * 1e10 > collateral * priceUsd6 * liquidationThresholdBps
 */
export function isPositionUnderwater(
  collateralRaw: bigint,
  debtRaw: bigint,
  priceUsd6: bigint,
  liquidationThresholdBps: bigint
): boolean {
  if (debtRaw <= 0n) return false;
  if (collateralRaw <= 0n || priceUsd6 <= 0n || liquidationThresholdBps <= 0n) return true;
  return debtRaw * LTV_SCALE > collateralRaw * priceUsd6 * liquidationThresholdBps;
}

/**
 * Exact collateral seizure matching CipherLend V2.1 executeLiquidation:
 *   bonusFactor100 = (10_000 + liquidationBonusBps) * 100
 *   maxCoverable   = floor((collateral * usdPerCollatQ32) >> 32)
 *   cappedTarget   = min(requestedRepay, debt, maxCoverable)
 *   candSeize      = min(floor((cappedTarget * collatPerUsdQ40) >> 40), collateral)
 *   non-loss guard: candSeize > 0 && candSeize * priceUsd6 >= cappedTarget * 1e6
 */
export function simulateLiquidationMath(params: {
  collateralRaw: bigint;
  debtRaw: bigint;
  requestedRepayRaw: bigint;
  priceUsd6: bigint;
  liquidationBonusBps: bigint;
}): {
  maxCoverableRaw: bigint;
  actualRepaidRaw: bigint;
  seizedCollateralRaw: bigint;
  remainingDebtRaw: bigint;
  remainingCollateralRaw: bigint;
  blockedByRoundingGuard: boolean;
} {
  const { collateralRaw, debtRaw, requestedRepayRaw, priceUsd6, liquidationBonusBps } = params;
  const bonusFactor100 = (BPS_DENOMINATOR + liquidationBonusBps) * 100n;
  const usdPerCollatQ32 = (priceUsd6 << 32n) / bonusFactor100;
  const collatPerUsdQ40 = ((bonusFactor100 << 40n) + priceUsd6 - 1n) / priceUsd6;
  const maxCoverableRaw = (collateralRaw * usdPerCollatQ32) >> 32n;

  let cappedTarget = requestedRepayRaw < debtRaw ? requestedRepayRaw : debtRaw;
  if (maxCoverableRaw < cappedTarget) cappedTarget = maxCoverableRaw;

  const seizeRaw = (cappedTarget * collatPerUsdQ40) >> 40n;
  const candSeize = seizeRaw < collateralRaw ? seizeRaw : collateralRaw;

  const valueNonLoss = candSeize > 0n && candSeize * priceUsd6 >= cappedTarget * SCALE_6;
  const blockedByRoundingGuard = cappedTarget > 0n && !valueNonLoss;
  const actualRepaidRaw = valueNonLoss ? cappedTarget : 0n;
  const seizedCollateralRaw = valueNonLoss ? candSeize : 0n;

  return {
    maxCoverableRaw,
    actualRepaidRaw,
    seizedCollateralRaw,
    remainingDebtRaw: debtRaw - actualRepaidRaw,
    remainingCollateralRaw: collateralRaw - seizedCollateralRaw,
    blockedByRoundingGuard,
  };
}

export function computeRiskSummary(params: {
  collateralRaw: bigint;
  debtRaw: bigint;
  priceUsd6: bigint;
  maxLtvBps: number;
  liquidationThresholdBps: number;
}): RiskSummary {
  const { collateralRaw, debtRaw, priceUsd6, maxLtvBps, liquidationThresholdBps } = params;
  const collateralUsd6 = (collateralRaw * priceUsd6) / SCALE_6;
  const debtUsd6 = debtRaw;
  // Keep all 12 decimal places until the final division, just like the contract.
  const collateralValue = collateralRaw * priceUsd6;
  const cap = (collateralValue * BigInt(maxLtvBps)) / LTV_SCALE;
  const maxBorrowUsd6 = cap > UINT64_MAX ? UINT64_MAX : cap;
  const availableToBorrowUsd6 = maxBorrowUsd6 > debtUsd6 ? maxBorrowUsd6 - debtUsd6 : 0n;

  if (collateralRaw === 0n && debtRaw === 0n) {
    return {
      collateralUsd6: 0n,
      debtUsd6: 0n,
      ltvBps: 0,
      healthFactor: null,
      maxBorrowUsd6: 0n,
      availableToBorrowUsd6: 0n,
      liquidationPriceUsd6: null,
      status: "idle",
    };
  }

  const ltvBps =
    collateralValue > 0n ? Number((debtUsd6 * LTV_SCALE) / collateralValue) : debtUsd6 > 0n ? Infinity : 0;

  const healthFactor =
    debtUsd6 === 0n
      ? null
      : Number(collateralValue * BigInt(liquidationThresholdBps)) / Number(debtUsd6 * LTV_SCALE);

  const liquidationPriceUsd6 =
    debtUsd6 === 0n || collateralRaw === 0n
      ? null
      : (debtUsd6 * LTV_SCALE) / (collateralRaw * BigInt(liquidationThresholdBps));

  let status: RiskSummary["status"] = "healthy";
  if (isPositionUnderwater(collateralRaw, debtRaw, priceUsd6, BigInt(liquidationThresholdBps))) {
    status = "underwater";
  } else if (ltvBps >= Math.max(0, maxLtvBps - 500)) {
    status = "warning";
  }

  return {
    collateralUsd6,
    debtUsd6,
    ltvBps,
    healthFactor,
    maxBorrowUsd6,
    availableToBorrowUsd6,
    liquidationPriceUsd6,
    status,
  };
}

export function exceedsVaultLimit(
  action: string, amount: bigint, collateral: bigint, debt: bigint, price: bigint, maxBps: number
): boolean {
  if (action === "withdrawCollateral") {
    return amount > collateral || !isWithinLtv(collateral - amount, debt, price, BigInt(maxBps));
  }
  if (action === "borrow") {
    return debt + amount > UINT64_MAX || !isWithinLtv(collateral, debt + amount, price, BigInt(maxBps));
  }
  return false;
}

export function parseUnits6(input: string): bigint | null {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{0,6})?$/.test(trimmed)) return null;
  const [whole, frac = ""] = trimmed.split(".");
  const paddedFrac = frac.padEnd(6, "0").slice(0, 6);
  try {
    const val = BigInt(whole) * SCALE_6 + BigInt(paddedFrac);
    if (val > UINT64_MAX) return null; // uint64 max
    return val;
  } catch {
    return null;
  }
}

export function formatUnits6(raw: bigint | string | number, decimalsShown = 2): string {
  const n = typeof raw === "bigint" ? raw : BigInt(raw);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const whole = abs / SCALE_6;
  const frac = (abs % SCALE_6).toString().padStart(6, "0").slice(0, decimalsShown);
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const sign = neg ? "-" : "";
  return decimalsShown > 0 ? `${sign}${wholeFormatted}.${frac}` : `${sign}${wholeFormatted}`;
}

/** Keep non-zero fractions visible, down to the smallest token unit. */
export function formatBalance(raw: bigint): string {
  return formatUnits6(raw, 6).replace(/(\.\d{2}\d*?)0+$/, "$1");
}

export function formatUsd6(raw: bigint | string | number, decimalsShown = 2): string {
  return `$${formatUnits6(raw, decimalsShown)}`;
}

export function shortAddress(address: string, head = 6, tail = 4): string {
  if (!address || address.length <= head + tail + 2) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

export function shortHandle(handle: string): string {
  if (!handle) return "—";
  if (handle === "0x0000000000000000000000000000000000000000000000000000000000000000") {
    return "0x0000…0000 (Uninitialized)";
  }
  return `${handle.slice(0, 10)}…${handle.slice(-8)}`;
}
