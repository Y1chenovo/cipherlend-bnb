"use client";

import React, { useState } from "react";
import { formatUsd6 } from "@/lib/math";

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden>
      <path d="M33 9 18 1 3 9v18l15 8 15-8-6-3.3-9 4.8-9-4.8V12.3l9-4.8 9 4.8z" fill="var(--accent-emerald)" />
      <path d="m18 11 11 6v2l-11 6-6-3.2v-7.6z" fill="var(--accent-emerald)" opacity=".65" />
    </svg>
  );
}

export function TokenBadge({ symbol, size = 24 }: { symbol: "cWBNB" | "cUSDC"; size?: number }) {
  const bnb = symbol === "cWBNB";
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="token">
      <circle cx="16" cy="16" r="15" fill={bnb ? "#f6bb21" : "#2877d5"} />
      {bnb ? (
        <path fill="white" d="m16 5 7 7-2.6 2.6L16 10.2l-4.4 4.4L9 12zm0 22 7-7-2.6-2.6-4.4 4.4-4.4-4.4L9 20zM5 16l2.7-2.7 2.7 2.7-2.7 2.7zm16.6 0 2.7-2.7L27 16l-2.7 2.7zM13 16l3-3 3 3-3 3z" />
      ) : (
        <path fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" d="M12 7a9.8 9.8 0 0 0 0 18M20 7a9.8 9.8 0 0 1 0 18M16 9v2m0 10v2m3.1-10c-.6-3-6.4-2.8-6.4.4 0 3.4 6.6 1.4 6.6 5 0 3.2-6 3.6-6.8.2" />
      )}
    </svg>
  );
}

// Decorative, isometric vault chip. Keep the circuit pattern independent of account data.
export function VaultChip() {
  return (
    <svg viewBox="0 0 250 148" className="vault-chip" fill="none" aria-hidden>
      <defs>
        <linearGradient id="lid" x2="0.9" y2="1">
          <stop stopColor="#44f3c7" stopOpacity=".6" /><stop offset="1" stopColor="#008673" stopOpacity=".2" />
        </linearGradient>
        <linearGradient id="edge">
          <stop stopColor="#0c826e" /><stop offset=".5" stopColor="#35e5b6" /><stop offset=".51" stopColor="#13af8c" /><stop offset="1" stopColor="#076a66" />
        </linearGradient>
        <pattern id="wires" width="48" height="24" patternUnits="userSpaceOnUse">
          <path d="M0 12 24 0 48 12 24 24Z" stroke="currentColor" strokeWidth=".6" />
          <circle cx="24" cy="0" r="1" fill="currentColor" />
        </pattern>
      </defs>
      <rect width="250" height="148" fill="url(#wires)" opacity=".18" />
      <g stroke="currentColor" opacity=".6">
        <path d="M10 60 50 80h28l56 28 64-32 20 10 32-16M40 28l52 26M67 119l48-24M167 46l40-20M185 92l36 18" />
        {[[50,80],[40,28],[67,119],[207,26],[221,110],[218,86]].map(([x,y]) => <circle key={x} cx={x} cy={y} r="2" fill="currentColor" />)}
      </g>
      <g transform="translate(135,62)" strokeLinejoin="round">
        {[28,14,0].map(d => (
          <g key={d} transform={`translate(0,${d})`} opacity={1 - d / 40}>
            <path d="M-54 0v7L0 35 54 7V0L0 28Z" fill="url(#edge)" />
            <path d="M-54 0 0-28 54 0 0 28Z" fill="#063b39" />
            <path d="M-54 0 0-28 54 0 0 28Z" fill="url(#lid)" stroke="#85ffe2" />
          </g>
        ))}
        <g transform="matrix(.96 -.5 .96 .5 0 0)">
          <rect x="-13" y="-5" width="26" height="19" rx="4" fill="#ccfff1" />
          <path d="M-8-4v-5a8 8 0 0 1 16 0v5" stroke="#ccfff1" strokeWidth="4" />
          <path d="M0 2v5" stroke="#0b7259" strokeWidth="4" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}

export function ProtectionCurveChart({ spot, cap, threshold, collateral, debt, trigger, zh }: {
  spot: number; cap: number; threshold: number; collateral: number; debt: number; trigger?: bigint | null; zh: boolean;
}) {
  const [scenario, setScenario] = useState(100);
  if (!debt || !collateral) {
    return <div className="empty-plot">{!debt
      ? zh ? "当前没有借款，无清算触发价。" : "No outstanding debt. No liquidation price."
      : zh ? "存在未偿债务，抵押余额为零。" : "Outstanding debt with no collateral."}</div>;
  }

  const price = spot * scenario / 100;
  const ltv = (p: number) => 100 * debt / (collateral * p);
  const max = Math.max(100, Math.ceil(ltv(spot / 2) / 25) * 25);
  const x = (pct: number) => 50 + (pct - 50) * 4.3;
  const y = (v: number) => 12 + 160 * (1 - Math.min(v, max) / max);
  const points = Array.from({length: 101}, (_, i) => {
    const pct = i + 50;
    return `${x(pct).toFixed(2)},${y(ltv(spot * pct / 100)).toFixed(2)}`;
  }).join(" ");
  const spotX = x(scenario);
  const spotY = y(ltv(price));
  const value = ltv(price);
  const triggerPct = 100 * Number(trigger ?? 0n) / (spot * 1e6);
  const triggerLabel = trigger ? formatUsd6(trigger) : "";
  const badgeY = Math.max(33, y(threshold));
  const badgeX = Math.min(425, Math.max(105, x(triggerPct)));
  const text = `${formatUsd6(BigInt(Math.round(price * 1e6)))} · ${value.toFixed(2)}% LTV`;
  const fmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
  return (
    <div className="plot">
      <div className="plot-value">
        <strong style={{ color: value > threshold ? "var(--accent-danger)" : "var(--accent-emerald)" }}>{value.toFixed(2)}%</strong>
        <span>LTV {zh ? "对应" : "at"} {formatUsd6(BigInt(Math.round(price * 1e6)))} / BNB</span>
        {scenario !== 100 && <button onClick={() => setScenario(100)}>{zh ? "重置" : "Reset"}</button>}
      </div>
      <div className="chart-body">
        <svg viewBox="0 0 508 206" className="w-full" role="img" aria-label={text}>
          <defs>
            <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="var(--accent-emerald)" stopOpacity=".36" />
              <stop offset="1" stopColor="var(--accent-emerald)" stopOpacity=".01" />
            </linearGradient>
          </defs>
          {[0,1,2,3,4].map(i => {
            const v = max * i / 4;
            return <g key={i}>
              <line x1="50" x2="480" y1={y(v)} y2={y(v)} stroke="var(--border-subtle)" />
              <text x="40" y={y(v) + 4} textAnchor="end">{fmt.format(v)}%</text>
            </g>;
          })}
          {[50,75,100,125,150].map(pct => (
            <g key={pct}>
              <line x1={x(pct)} x2={x(pct)} y1="12" y2="172" stroke="var(--border-subtle)" strokeDasharray="3 5" />
              <text x={x(pct)} y="196" textAnchor="middle">${fmt.format(spot * pct / 100)}</text>
            </g>
          ))}
          <rect x="50" width="430" y="12" height={y(threshold)-12} fill="var(--accent-danger)" opacity=".06" />
          <polygon points={`50,172 ${points} 480,172`} fill="url(#area)" />
          <line x1="50" x2="480" y1={y(cap)} y2={y(cap)} stroke="var(--accent-gold)" strokeDasharray="5 5" />
          <line x1="50" x2="480" y1={y(threshold)} y2={y(threshold)} stroke="var(--accent-danger)" strokeDasharray="5 4" />
          <polyline points={points} fill="none" stroke="var(--accent-emerald)" strokeWidth="2.8" strokeLinejoin="round" />
          {triggerPct >= 50 && triggerPct <= 150 && (
            <g>
              <line x1={x(triggerPct)} x2={x(triggerPct)} y1={y(threshold)} y2="172" stroke="var(--accent-danger)" strokeDasharray="2 4" />
              <circle cx={x(triggerPct)} cy={y(threshold)} r="4.5" fill="var(--accent-danger)" stroke="var(--bg-card)" strokeWidth="2" />
              <rect x={badgeX - 55} y={badgeY - 31} width="110" height="24" rx="5" fill="var(--bg-card)" stroke="var(--accent-danger)" />
              <text x={badgeX} y={badgeY - 14} textAnchor="middle" style={{fill: "var(--accent-danger)", fontSize: 14}}>{triggerLabel}</text>
            </g>
          )}
          <path d={`M${spotX} 12V172`} stroke="var(--accent-emerald)" strokeDasharray="3 3" opacity=".65" />
          <circle cx={spotX} cy={spotY} r="11" fill="var(--accent-emerald)" opacity=".22" />
          <circle cx={spotX} cy={spotY} r="5" fill="var(--accent-emerald)" stroke="var(--bg-card)" strokeWidth="2" />
        </svg>
        <input type="range" min="50" max="150" value={scenario} aria-valuetext={text}
          aria-label={zh ? "模拟 BNB 价格" : "Simulate BNB price"} onChange={e => setScenario(+e.target.value)} />
      </div>
      <div className="legend">
        <span>{zh ? "可借上限" : "Max LTV"} {cap}%</span>
        <span>{zh ? "清算线" : "Liquidation"} {threshold}%</span>
      </div>
    </div>
  );
}
