"use client";

import React, { useState } from "react";
import {
  ShieldCheck,
  Lock,
  EyeOff,
  Activity,
  ExternalLink,
  Copy,
  Check,
  Cpu,
  Layers,
  AlertTriangle,
} from "lucide-react";
import type { Locale, OnChainEventItem, PositionApiResponse, ProtocolApiResponse } from "@/lib/types";
import { DICT } from "@/lib/i18n";
import { addressUrl, txUrl, ZERO_HANDLE } from "@/lib/explorer";
import { formatUsd6, shortAddress, shortHandle } from "@/lib/math";

interface OverviewViewProps {
  locale: Locale;
  protocol: ProtocolApiResponse | null;
  position: PositionApiResponse | null;
  events: OnChainEventItem[];
  onNavigateVault: () => void;
}

const HCU_METRICS = [
  { labelEn: "borrow() — Solvency + ERC-7984", labelZh: "borrow() — 密文偿付校验 + 转账", txHcu: 3_702_128, depthHcu: 1_757_032 },
  { labelEn: "requestLiquidationCheck() — 1-Bit ebool", labelZh: "requestLiquidationCheck() — 1-Bit 穿仓判定", txHcu: 1_610_064, depthHcu: 914_032 },
  { labelEn: "executeLiquidation() — Re-Check + Q32/Q40 + KMS", labelZh: "executeLiquidation() — 同态复检 + 定点清算 + KMS", txHcu: 6_902_352, depthHcu: 2_803_128 },
];

export default function OverviewView({
  locale,
  protocol,
  position,
  events,
  onNavigateVault,
}: OverviewViewProps) {
  const t = DICT[locale];
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyValue = (key: string, val: string) => {
    navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const live = protocol?.liveState;
  const priceDisplay = live ? formatUsd6(live.collateralPriceUsd6, 2) : "$600.00";
  const maxLtvPct = live ? (live.maxLtvBps / 100).toFixed(1) : "75.0";
  const liqThreshPct = live ? (live.liquidationThresholdBps / 100).toFixed(1) : "82.5";
  const liqBonusPct = live ? (live.liquidationBonusBps / 100).toFixed(1) : "5.0";

  const handleRows = [
    {
      field: locale === "zh" ? "金库抵押品密文 (_collateral)" : "Vault Collateral (_collateral)",
      handle: position?.position.collateralHandle || ZERO_HANDLE,
      scope: locale === "zh" ? "仅借款人 & 授权审计员" : "Borrower & Permitted Auditor",
    },
    {
      field: locale === "zh" ? "金库债务密文 (_debt)" : "Vault Debt (_debt)",
      handle: position?.position.debtHandle || ZERO_HANDLE,
      scope: locale === "zh" ? "仅借款人 & 授权审计员" : "Borrower & Permitted Auditor",
    },
    {
      field: locale === "zh" ? "资金池可用流动性 (_poolAvailable)" : "Pool Available (_poolAvailable)",
      handle: live?.encryptedPoolHandles.poolAvailableHandle || ZERO_HANDLE,
      scope: locale === "zh" ? "仅合约内部 (防聚合差分侧信道)" : "Contract-Private (Anti-Diff Side-Channel)",
    },
    {
      field: locale === "zh" ? "协议总债务 (_totalDebt)" : "Protocol Total Debt (_totalDebt)",
      handle: live?.encryptedPoolHandles.totalDebtHandle || ZERO_HANDLE,
      scope: locale === "zh" ? "仅合约内部 (FHE.allowThis)" : "Contract-Private (FHE.allowThis)",
    },
    {
      field: locale === "zh" ? "协议总抵押品 (_totalCollateral)" : "Protocol Total Collateral (_totalCollateral)",
      handle: live?.encryptedPoolHandles.totalCollateralHandle || ZERO_HANDLE,
      scope: locale === "zh" ? "仅合约内部 (FHE.allowThis)" : "Contract-Private (FHE.allowThis)",
    },
  ];

  const infraContracts = [
    {
      label: "CipherLend Core",
      addr: protocol?.addresses?.cipherLend,
      badge: "ERC-7984 Lending",
    },
    {
      label: "Official cUSDCMock (Debt)",
      addr: protocol?.zamaProtocol.cUsdcMock,
      badge: "Zama Official",
    },
    {
      label: "ConfidentialWBNB (cWBNB)",
      addr: protocol?.addresses?.confidentialWbnb,
      badge: "Collateral",
    },
    {
      label: "Zama ACL Host",
      addr: protocol?.zamaProtocol.aclHost,
      badge: "BSC 97",
    },
    {
      label: "Zama KMS Verifier",
      addr: protocol?.zamaProtocol.kmsVerifier,
      badge: "Threshold KMS",
    },
  ];

  return (
    <div className="space-y-5">
      {/* Row 1: 4 Equal-Height Institutional KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
        <div className="surface-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)] truncate">
              {t.overview.oraclePrice}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] whitespace-nowrap shrink-0">
              Epoch #{live?.oracleEpoch ?? "—"}
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-semibold font-mono-num tracking-tight">{priceDisplay}</div>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {locale === "zh" ? "WBNB / USD 6 位精度预言机" : "WBNB / USD 6-decimal live feed"}
            </p>
          </div>
        </div>

        <div className="surface-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              {t.overview.poolArchitecture}
            </span>
            <Layers className="w-4 h-4 text-[var(--accent-emerald)]" />
          </div>
          <div className="mt-3">
            <div className="text-2xl font-semibold tracking-tight">cWBNB / cUSDC</div>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {locale === "zh"
                ? "官方 cUSDCMock · 全链路 ERC-7984 密文"
                : "Official cUSDCMock · Native ERC-7984"}
            </p>
          </div>
        </div>

        <div className="surface-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              {t.overview.riskParameters}
            </span>
            <ShieldCheck className="w-4 h-4 text-[var(--accent-indigo)]" />
          </div>
          <div className="mt-3">
            <div className="text-2xl font-semibold font-mono-num tracking-tight">
              {maxLtvPct}% <span className="text-sm font-normal text-[var(--text-muted)]">/ {liqThreshPct}%</span>
            </div>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {locale === "zh"
                ? `最大 LTV / 清算线 · ${liqBonusPct}% 清算奖励`
                : `Max LTV / Liq Threshold · ${liqBonusPct}% Bonus`}
            </p>
          </div>
        </div>

        <div className="surface-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              {t.overview.telemetry}
            </span>
            <Activity className="w-4 h-4 text-[var(--accent-emerald)]" />
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="min-w-0">
              <div className="text-2xl font-semibold font-mono-num">
                {live?.totalUniqueBorrowers ?? 0}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
                {locale === "zh" ? "隐私金库" : "Vaults"}
              </div>
            </div>
            <div className="h-7 w-px bg-[var(--border-subtle)] shrink-0" />
            <div className="min-w-0">
              <div className="text-2xl font-semibold font-mono-num">
                {live?.totalCheckRequests ?? 0}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
                {locale === "zh" ? "1-Bit 检查" : "1-Bit Checks"}
              </div>
            </div>
            <div className="h-7 w-px bg-[var(--border-subtle)] shrink-0" />
            <div className="min-w-0">
              <div className="text-2xl font-semibold font-mono-num text-[var(--accent-emerald)]">
                {live?.totalLiquidationsExecuted ?? 0}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
                {locale === "zh" ? "KMS 清算" : "KMS Liqs"}
              </div>
            </div>
          </div>
        </div>
      </div>

      {!protocol?.deployed && (
        <div className="surface-card p-4 border-[var(--accent-gold)]/40 bg-[var(--accent-gold-soft)] flex items-center gap-3 text-sm">
          <AlertTriangle className="w-5 h-5 text-[var(--accent-gold)] shrink-0" />
          <span>{t.common.notDeployed}</span>
        </div>
      )}

      {/* Row 2: Matched-Height Bento Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Public Chain vs. Authorized Decryption Inspector */}
        <div className="xl:col-span-7 surface-card p-5 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
              <div>
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <EyeOff className="w-4 h-4 text-[var(--accent-emerald)]" />
                  {t.overview.publicVsPrivate}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t.overview.publicVsPrivateSub}
                </p>
              </div>
              <button
                onClick={onNavigateVault}
                className="text-xs font-medium px-3 py-1.5 rounded-lg bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)] hover:opacity-90 transition cursor-pointer"
              >
                {locale === "zh" ? "前往解密金库 →" : "Decrypt in Vault →"}
              </button>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2 pr-3 font-medium">
                      {locale === "zh" ? "链上加密状态槽" : "Encrypted Storage Slot"}
                    </th>
                    <th className="py-2 px-3 font-medium">{t.overview.mevSees}</th>
                    <th className="py-2 pl-3 font-medium">{t.overview.authorizedSees}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {handleRows.map((row) => (
                    <tr key={row.field} className="hover:bg-[var(--bg-elevated)]/40">
                      <td className="py-3 pr-3 font-medium text-[var(--text-primary)] whitespace-nowrap">
                        {row.field}
                      </td>
                      <td className="py-3 px-3 font-mono-num text-[var(--text-secondary)]">
                        <div className="inline-flex items-center gap-1.5">
                          <Lock className="w-3 h-3 text-[var(--accent-gold)] shrink-0" />
                          <span>{shortHandle(row.handle)}</span>
                        </div>
                      </td>
                      <td className="py-3 pl-3 text-[var(--text-secondary)]">
                        <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                          {row.scope}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
            <span>
              {locale === "zh"
                ? "反侧信道设计：聚合总量仅允许合约自身读取，阻断通过总债务差值反推单笔借款额。"
                : "Anti-Side-Channel: Aggregate pool totals use FHE.allowThis only, blocking before/after diff inference."}
            </span>
            <span className="font-mono-num text-[var(--accent-emerald)]">
              Block #{protocol?.blockNumber?.toLocaleString() ?? "—"}
            </span>
          </div>
        </div>

        {/* Right: Zama FHEVM Infrastructure & Foundry-Verified HCU Budgets */}
        <div className="xl:col-span-5 surface-card p-5 flex flex-col justify-between">
          <div>
            <div className="pb-4 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[var(--accent-indigo)]" />
                {t.overview.hcuTitle}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {t.overview.hcuSub}
              </p>
            </div>

            <div className="mt-4 space-y-3">
              {HCU_METRICS.map((m) => {
                const txPct = Math.min(100, (m.txHcu / 20_000_000) * 100);
                const depthPct = Math.min(100, (m.depthHcu / 5_000_000) * 100);
                return (
                  <div key={m.labelEn} className="surface-elevated p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[var(--text-primary)]">
                        {locale === "zh" ? m.labelZh : m.labelEn}
                      </span>
                      <span className="font-mono-num text-[11px] text-[var(--accent-emerald)]">
                        {(m.txHcu / 1_000_000).toFixed(2)}M / 20M
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full rounded-full bg-[var(--bg-canvas)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[var(--accent-emerald)] to-[var(--accent-indigo)]"
                        style={{ width: `${Math.max(8, txPct)}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>
                        {locale === "zh" ? "顺序深度 (Depth Cap 5M)" : "Sequential Depth (5M cap)"}
                      </span>
                      <span className="font-mono-num">
                        {(m.depthHcu / 1_000_000).toFixed(2)}M ({depthPct.toFixed(1)}%)
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] space-y-2">
            {infraContracts.map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between text-xs gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[var(--text-secondary)] truncate">{item.label}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0">
                    {item.badge}
                  </span>
                </div>
                {item.addr ? (
                  <div className="flex items-center gap-1.5 font-mono-num text-[11px] shrink-0">
                    <span className="text-[var(--text-primary)]">{shortAddress(item.addr)}</span>
                    <button
                      onClick={() => copyValue(item.label, item.addr!)}
                      className="p-1 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      title={t.common.copy}
                    >
                      {copiedKey === item.label ? (
                        <Check className="w-3 h-3 text-[var(--accent-emerald)]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                    <a
                      href={addressUrl(item.addr)}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--accent-emerald)]"
                      title={t.common.viewExplorer}
                    >
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                ) : (
                  <span className="text-[11px] text-[var(--text-muted)]">—</span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Row 3: Live BSC Testnet Encrypted Event Stream */}
      <div className="surface-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
          <div>
            <h2 className="text-sm font-semibold">{t.overview.recentEvents}</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t.overview.recentEventsSub}</p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]">
            <ShieldCheck className="w-3.5 h-3.5" />
            {t.common.zeroLeaked}
          </span>
        </div>

        {events.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--text-muted)]">
            {t.overview.noEvents}
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-medium">{locale === "zh" ? "事件类型" : "Event"}</th>
                  <th className="py-2 px-3 font-medium">{locale === "zh" ? "区块" : "Block"}</th>
                  <th className="py-2 px-3 font-medium">{locale === "zh" ? "公开元数据（零金额）" : "Public Metadata (Zero Amounts)"}</th>
                  <th className="py-2 pl-3 text-right font-medium">{locale === "zh" ? "链上交易" : "Transaction"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {events.slice(0, 12).map((ev) => {
                  const summaryPairs = Object.entries(ev.args)
                    .slice(0, 3)
                    .map(([k, v]) => {
                      const s = String(v);
                      const fmt = s.startsWith("0x") && s.length > 20 ? shortAddress(s, 6, 4) : s;
                      return `${k}=${fmt}`;
                    })
                    .join(" · ");
                  return (
                    <tr key={`${ev.txHash}:${ev.logIndex}`} className="hover:bg-[var(--bg-elevated)]/40">
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md font-medium text-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)]">
                          {ev.eventName}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono-num text-[var(--text-secondary)] whitespace-nowrap">
                        #{ev.blockNumber.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num text-[11px] text-[var(--text-secondary)]">
                        {summaryPairs || "Encrypted ciphertext state transition"}
                      </td>
                      <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                        <a
                          href={txUrl(ev.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono-num text-[11px] text-[var(--accent-emerald)] hover:underline"
                        >
                          {shortAddress(ev.txHash, 8, 6)}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
