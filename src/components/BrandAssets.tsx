"use client";

import React from "react";

export function BrandMark({ className = "w-8 h-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="cl-grad" x1="2" y1="2" x2="34" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#10B981" />
          <stop offset="55%" stopColor="#14B8A6" />
          <stop offset="100%" stopColor="#F0B90B" />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="10" fill="url(#cl-grad)" fillOpacity="0.14" />
      <rect x="0.75" y="0.75" width="34.5" height="34.5" rx="9.25" stroke="url(#cl-grad)" strokeWidth="1.2" strokeOpacity="0.55" />
      <path
        d="M18 7.5L26.5 11.4V18.1C26.5 23.15 22.92 27.6 18 29C13.08 27.6 9.5 23.15 9.5 18.1V11.4L18 7.5Z"
        stroke="url(#cl-grad)"
        strokeWidth="1.8"
        strokeLinejoin="round"
        fill="url(#cl-grad)"
        fillOpacity="0.12"
      />
      <rect x="15.1" y="16.4" width="5.8" height="4.8" rx="1.2" fill="url(#cl-grad)" />
      <path
        d="M16.2 16.4V14.9C16.2 13.9 17 13.1 18 13.1C19 13.1 19.8 13.9 19.8 14.9V16.4"
        stroke="url(#cl-grad)"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function TokenBadge({
  symbol,
  size = 24,
}: {
  symbol: "cWBNB" | "cUSDC";
  size?: number;
}) {
  if (symbol === "cWBNB") {
    return (
      <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true" className="shrink-0">
        <circle cx="14" cy="14" r="14" fill="#F0B90B" fillOpacity="0.16" />
        <circle cx="14" cy="14" r="13.25" stroke="#F0B90B" strokeOpacity="0.45" strokeWidth="1.2" />
        <path
          d="M14 7.5L17.9 11.4L16.45 12.85L14 10.4L11.55 12.85L10.1 11.4L14 7.5ZM7.5 14L8.95 12.55L10.4 14L8.95 15.45L7.5 14ZM14 20.5L10.1 16.6L11.55 15.15L14 17.6L16.45 15.15L17.9 16.6L14 20.5ZM17.6 14L19.05 12.55L20.5 14L19.05 15.45L17.6 14ZM14 12.4L15.6 14L14 15.6L12.4 14L14 12.4Z"
          fill="#F0B90B"
        />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true" className="shrink-0">
      <circle cx="14" cy="14" r="14" fill="#10B981" fillOpacity="0.15" />
      <circle cx="14" cy="14" r="13.25" stroke="#10B981" strokeOpacity="0.45" strokeWidth="1.2" />
      <path
        d="M14 8.2V19.8M16.6 11.2C16.6 10.1 15.45 9.4 14 9.4C12.55 9.4 11.4 10.1 11.4 11.2C11.4 12.3 12.4 12.85 14 13.3C15.6 13.75 16.7 14.3 16.7 15.55C16.7 16.75 15.5 17.5 14 17.5C12.45 17.5 11.3 16.75 11.3 15.6"
        stroke="#10B981"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Institutional LTV & Liquidation Protection Curve across WBNB spot price.
 * Visually illustrates why liquidation hunters cannot locate the trigger threshold.
 */
export function ProtectionCurveChart({
  spotPriceUsd,
  maxLtvPct,
  liqThreshPct,
  collateralUnits,
  debtUsd,
  isDecrypted,
  locale,
}: {
  spotPriceUsd: number;
  maxLtvPct: number;
  liqThreshPct: number;
  collateralUnits: number;
  debtUsd: number;
  isDecrypted: boolean;
  locale: "en" | "zh";
}) {
  const minPrice = 260;
  const maxPrice = 820;
  const width = 460;
  const height = 190;
  const padL = 40;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const toX = (p: number) => padL + ((p - minPrice) / (maxPrice - minPrice)) * innerW;
  const toY = (ltv: number) => padT + innerH - (Math.min(100, Math.max(0, ltv)) / 100) * innerH;

  // Use decrypted vault numbers when revealed; otherwise plot a representative 50% LTV reference curve (explicitly labeled)
  const effCol = isDecrypted && collateralUnits > 0 ? collateralUnits : 5;
  const effDebt = isDecrypted && debtUsd > 0 ? debtUsd : 1500;

  const pts: string[] = [];
  for (let p = minPrice; p <= maxPrice; p += 14) {
    const ltv = effCol * p > 0 ? (effDebt / (effCol * p)) * 100 : 100;
    pts.push(`${toX(p).toFixed(1)},${toY(ltv).toFixed(1)}`);
  }

  const spotLtv = effCol * spotPriceUsd > 0 ? (effDebt / (effCol * spotPriceUsd)) * 100 : 0;
  // Floor to cents to match on-chain integer liquidationPriceUsd6 calculation
  const liqPrice =
    effCol > 0 && effDebt > 0
      ? Math.floor((effDebt / (effCol * (liqThreshPct / 100))) * 100) / 100
      : 0;
  const clampedSpotX = toX(Math.min(maxPrice, Math.max(minPrice, spotPriceUsd)));
  const clampedSpotY = toY(spotLtv);
  const liqX = toX(Math.min(maxPrice, Math.max(minPrice, liqPrice)));

  const yMaxLtv = toY(maxLtvPct);
  const yLiq = toY(liqThreshPct);

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto block" role="img" aria-label="LTV protection curve">
        <defs>
          <linearGradient id="curve-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.01" />
          </linearGradient>
          <linearGradient id="danger-band" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#EF4444" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#EF4444" stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {/* Danger Zone Above Liquidation Threshold */}
        <rect x={padL} y={padT} width={innerW} height={yLiq - padT} fill="url(#danger-band)" rx="4" />

        {/* Horizontal Gridlines */}
        {[25, 50, 75, 100].map((tick) => (
          <g key={tick}>
            <line
              x1={padL}
              y1={toY(tick)}
              x2={width - padR}
              y2={toY(tick)}
              stroke="var(--border-subtle)"
              strokeDasharray="3 3"
            />
            <text
              x={padL - 8}
              y={toY(tick) + 3.5}
              textAnchor="end"
              fontSize="9.5"
              fill="var(--text-muted)"
              className="font-mono-num"
            >
              {tick}%
            </text>
          </g>
        ))}

        {/* Max LTV & Liquidation Threshold Lines */}
        <line x1={padL} y1={yMaxLtv} x2={width - padR} y2={yMaxLtv} stroke="var(--accent-gold)" strokeWidth="1" strokeDasharray="4 3" />
        <line x1={padL} y1={yLiq} x2={width - padR} y2={yLiq} stroke="var(--accent-danger)" strokeWidth="1.15" />

        <text x={width - padR - 4} y={yLiq - 4} textAnchor="end" fontSize="9.5" fill="var(--accent-danger)" fontWeight="600">
          {locale === "zh" ? `清算线 ${liqThreshPct}%` : `Liq ${liqThreshPct}%`}
        </text>
        <text x={width - padR - 4} y={yMaxLtv + 11} textAnchor="end" fontSize="9.5" fill="var(--accent-gold)" fontWeight="600">
          {locale === "zh" ? `上限 ${maxLtvPct}%` : `Cap ${maxLtvPct}%`}
        </text>

        {/* Curve Area + Stroke */}
        <polygon
          points={`${padL},${padT + innerH} ${pts.join(" ")} ${width - padR},${padT + innerH}`}
          fill="url(#curve-fill)"
        />
        <polyline
          points={pts.join(" ")}
          fill="none"
          stroke={isDecrypted ? "#10B981" : "#64748B"}
          strokeWidth="2.2"
          strokeDasharray={isDecrypted ? undefined : "5 4"}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Hidden Liquidation Point Marker */}
        {isDecrypted && liqPrice >= minPrice && liqPrice <= maxPrice && (
          <g>
            <line x1={liqX} y1={yLiq} x2={liqX} y2={padT + innerH} stroke="var(--accent-danger)" strokeDasharray="2 2" strokeOpacity="0.65" />
            <circle cx={liqX} cy={yLiq} r="4" fill="var(--accent-danger)" stroke="var(--bg-card)" strokeWidth="1.5" />
            <rect
              x={liqX + 7}
              y={Math.max(padT + 2, yLiq - 19)}
              width="52"
              height="16"
              rx="4"
              fill="var(--bg-card)"
              fillOpacity="0.92"
              stroke="var(--accent-danger)"
              strokeOpacity="0.5"
              strokeWidth="0.8"
            />
            <text
              x={liqX + 33}
              y={Math.max(padT + 13, yLiq - 8)}
              textAnchor="middle"
              fontSize="9"
              fill="var(--accent-danger)"
              fontWeight="600"
              className="font-mono-num"
            >
              ${liqPrice.toFixed(2)}
            </text>
          </g>
        )}

        {/* Current Spot Marker */}
        <line x1={clampedSpotX} y1={padT} x2={clampedSpotX} y2={padT + innerH} stroke="var(--accent-emerald)" strokeOpacity="0.35" strokeDasharray="3 3" />
        <circle cx={clampedSpotX} cy={clampedSpotY} r="4.5" fill="var(--accent-emerald)" stroke="var(--bg-card)" strokeWidth="2" />

        {/* X Axis Price Ticks */}
        {[300, 450, 600, 750].map((price) => (
          <text
            key={price}
            x={toX(price)}
            y={height - 8}
            textAnchor="middle"
            fontSize="9.5"
            fill="var(--text-muted)"
            className="font-mono-num"
          >
            ${price}
          </text>
        ))}
      </svg>

      <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
        <span>
          {isDecrypted
            ? locale === "zh"
              ? "已基于你本地解密的真实仓位绘制（公链不可见）"
              : "Plotted locally from your decrypted vault (invisible on-chain)"
            : locale === "zh"
            ? "未解密状态：外部仅见加密占位曲线，真实清算价完全隐藏"
            : "Encrypted view: external observers cannot see true liquidation price"}
        </span>
        <span className="font-mono-num text-[var(--accent-emerald)] font-medium">
          WBNB ${spotPriceUsd.toFixed(0)}
        </span>
      </div>
    </div>
  );
}
