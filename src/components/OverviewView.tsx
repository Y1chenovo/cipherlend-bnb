"use client";

import React, { useState } from "react";
import {
  ShieldCheck,
  Lock,
  Unlock,
  EyeOff,
  ExternalLink,
  Loader2,
  ArrowUpRight,
  Activity,
  Sparkles,
} from "lucide-react";
import type {
  DecryptedVaultState,
  Locale,
  OnChainEventItem,
  PositionApiResponse,
  ProtocolApiResponse,
  WalletMode,
} from "@/lib/types";
import { DICT } from "@/lib/i18n";
import { txUrl } from "@/lib/explorer";
import { computeRiskSummary, formatUnits6, formatUsd6, shortAddress, shortHandle } from "@/lib/math";
import { ProtectionCurveChart, TokenBadge } from "./BrandAssets";

interface OverviewViewProps {
  locale: Locale;
  protocol: ProtocolApiResponse | null;
  position: PositionApiResponse | null;
  events: OnChainEventItem[];
  walletMode: WalletMode;
  decrypted: DecryptedVaultState | null;
  onQuickDecrypt: () => Promise<void>;
  decrypting: boolean;
  onNavigateVault: () => void;
}

function formatEventRow(ev: OnChainEventItem, locale: Locale): {
  title: string;
  detail: string;
  badgeTone: "emerald" | "gold" | "indigo" | "neutral";
  amountDisplay: string;
} {
  const zh = locale === "zh";
  switch (ev.eventName) {
    case "CollateralDeposited":
      return {
        title: zh ? "抵押品存入" : "Collateral Deposit",
        detail: ev.args.borrower ? shortAddress(String(ev.args.borrower)) : "Shielded Vault",
        badgeTone: "emerald",
        amountDisplay: zh ? "●●●● cWBNB" : "●●●● cWBNB",
      };
    case "CollateralWithdrawn":
      return {
        title: zh ? "抵押品提取" : "Collateral Withdrawal",
        detail: ev.args.borrower ? shortAddress(String(ev.args.borrower)) : "Shielded Vault",
        badgeTone: "neutral",
        amountDisplay: "●●●● cWBNB",
      };
    case "DebtBorrowed":
      return {
        title: zh ? "隐私借款结算" : "Shielded Borrow",
        detail: ev.args.borrower ? shortAddress(String(ev.args.borrower)) : "Credit Vault",
        badgeTone: "indigo",
        amountDisplay: "●●●● cUSDC",
      };
    case "DebtRepaid":
      return {
        title: zh ? "隐私债务偿还" : "Debt Repayment",
        detail: ev.args.borrower ? shortAddress(String(ev.args.borrower)) : "Credit Vault",
        badgeTone: "emerald",
        amountDisplay: "●●●● cUSDC",
      };
    case "LiquiditySupplied":
      return {
        title: zh ? "流动性池注入" : "Liquidity Supplied",
        detail: ev.args.provider ? shortAddress(String(ev.args.provider)) : "Credit Pool",
        badgeTone: "emerald",
        amountDisplay: "●●●● cUSDC",
      };
    case "LiquidityWithdrawn":
      return {
        title: zh ? "流动性提取" : "Liquidity Withdrawn",
        detail: ev.args.provider ? shortAddress(String(ev.args.provider)) : "Credit Pool",
        badgeTone: "neutral",
        amountDisplay: "●●●● cUSDC",
      };
    case "LiquidationCheckRequested":
      return {
        title: zh ? "1-Bit 偿付力判定" : "1-Bit Solvency Check",
        detail: ev.args.borrower ? shortAddress(String(ev.args.borrower)) : "Vault Check",
        badgeTone: "gold",
        amountDisplay: zh ? "仅判定穿仓状态" : "1-Bit Predicate",
      };
    case "LiquidationExecuted":
      return {
        title: zh ? "KMS 门限清算结算" : "KMS Liquidation Settled",
        detail: ev.args.borrower ? shortAddress(String(ev.args.borrower)) : "Verified Settlement",
        badgeTone: "gold",
        amountDisplay: "●●●● cUSDC → cWBNB",
      };
    case "AuditorAccessGranted":
      return {
        title: zh ? "合规审计只读授权" : "Auditor Read Access Granted",
        detail: ev.args.auditor ? shortAddress(String(ev.args.auditor)) : "Selective ACL",
        badgeTone: "indigo",
        amountDisplay: zh ? "只读权限" : "Read-Only ACL",
      };
    case "AuditorAccessRevoked":
      return {
        title: zh ? "审计权限撤销并轮换" : "Auditor Revoked & Rotated",
        detail: ev.args.borrower ? shortAddress(String(ev.args.borrower)) : "Key Rotation",
        badgeTone: "neutral",
        amountDisplay: zh ? "句柄已轮换" : "Handles Rotated",
      };
    case "OraclePriceUpdated": {
      const oldP = ev.args.oldPriceUsd6 ? formatUsd6(String(ev.args.oldPriceUsd6), 0) : "";
      const newP = ev.args.newPriceUsd6 ? formatUsd6(String(ev.args.newPriceUsd6), 0) : "";
      return {
        title: zh ? "预言机参考价更新" : "Oracle Reference Price",
        detail: oldP && newP ? `WBNB ${oldP} → ${newP}` : "WBNB / USD Feed",
        badgeTone: "neutral",
        amountDisplay: newP || "—",
      };
    }
    default:
      return {
        title: ev.eventName,
        detail: zh ? "密文状态更新" : "Confidential State Update",
        badgeTone: "neutral",
        amountDisplay: zh ? "加密隐藏" : "Shielded",
      };
  }
}

export default function OverviewView({
  locale,
  protocol,
  position,
  events,
  walletMode,
  decrypted,
  onQuickDecrypt,
  decrypting,
  onNavigateVault,
}: OverviewViewProps) {
  const t = DICT[locale];
  const [viewLens, setViewLens] = useState<"split" | "public">("split");

  const live = protocol?.liveState;
  const priceUsd6 = BigInt(live?.collateralPriceUsd6 || "600000000");
  const spotPriceNum = Number(priceUsd6) / 1_000_000;
  const maxLtvPct = live ? live.maxLtvBps / 100 : 75;
  const liqThreshPct = live ? live.liquidationThresholdBps / 100 : 82.5;
  const liqBonusPct = live ? live.liquidationBonusBps / 100 : 5;

  const risk = decrypted
    ? computeRiskSummary({
        collateralRaw: decrypted.collateralRaw,
        debtRaw: decrypted.debtRaw,
        priceUsd6,
        maxLtvBps: live?.maxLtvBps || 7500,
        liquidationThresholdBps: live?.liquidationThresholdBps || 8250,
      })
    : null;

  const collateralUnits = decrypted ? Number(decrypted.collateralRaw) / 1_000_000 : 5;
  const debtUsdNum = decrypted ? Number(decrypted.debtRaw) / 1_000_000 : 1500;

  return (
    <div className="space-y-5">
      {/* Row 1: 4 Equal-Height Commercial Market KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
        <div className="surface-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              {t.overview.spotPrice}
            </span>
            <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] whitespace-nowrap">
              {locale === "zh" ? `第 ${live?.oracleEpoch ?? 1} 纪元` : `Epoch #${live?.oracleEpoch ?? 1}`}
            </span>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <div>
              <div className="text-2xl font-semibold font-mono-num tracking-tight">
                {formatUsd6(priceUsd6, 2)}
              </div>
              <div className="text-xs text-[var(--text-muted)] mt-1">
                {locale === "zh" ? "实时链上抵押品估值" : "Live on-chain collateral feed"}
              </div>
            </div>
            <TokenBadge symbol="cWBNB" size={32} />
          </div>
        </div>

        <div className="surface-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              {t.overview.marketPair}
            </span>
            <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)] whitespace-nowrap">
              ERC-7984
            </span>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <div>
              <div className="text-2xl font-semibold tracking-tight">cWBNB / cUSDC</div>
              <div className="text-xs text-[var(--text-muted)] mt-1">
                {locale === "zh" ? "抵押与借贷全链路加密" : "End-to-end encrypted market"}
              </div>
            </div>
            <div className="flex -space-x-2">
              <TokenBadge symbol="cWBNB" size={28} />
              <TokenBadge symbol="cUSDC" size={28} />
            </div>
          </div>
        </div>

        <div className="surface-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              {t.overview.borrowTerms}
            </span>
            <ShieldCheck className="w-4 h-4 text-[var(--accent-indigo)] shrink-0" />
          </div>
          <div className="mt-3">
            <div className="text-2xl font-semibold font-mono-num tracking-tight">
              {maxLtvPct.toFixed(1)}%{" "}
              <span className="text-sm font-normal text-[var(--text-muted)]">
                / {liqThreshPct.toFixed(1)}%
              </span>
            </div>
            <div className="text-xs text-[var(--text-muted)] mt-1">
              {locale === "zh"
                ? `可借上限 / 清算线 · 清算激励 ${liqBonusPct.toFixed(1)}%`
                : `Max LTV / Liquidation · ${liqBonusPct.toFixed(1)}% Bonus`}
            </div>
          </div>
        </div>

        <div className="surface-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              {t.overview.marketActivity}
            </span>
            <Activity className="w-4 h-4 text-[var(--accent-emerald)] shrink-0" />
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div>
              <div className="text-2xl font-semibold font-mono-num">
                {live?.totalUniqueBorrowers ?? 0}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                {locale === "zh" ? "加密金库" : "Vaults"}
              </div>
            </div>
            <div className="h-7 w-px bg-[var(--border-subtle)]" />
            <div>
              <div className="text-2xl font-semibold font-mono-num">
                {live?.totalCheckRequests ?? 0}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                {locale === "zh" ? "健康判定" : "Checks"}
              </div>
            </div>
            <div className="h-7 w-px bg-[var(--border-subtle)]" />
            <div>
              <div className="text-2xl font-semibold font-mono-num text-[var(--accent-emerald)]">
                {live?.totalLiquidationsExecuted ?? 0}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                {locale === "zh" ? "已清算" : "Settled"}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Institutional Product Showcase — Matched Height */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Shielded Position vs Public Ledger Comparison */}
        <div className="xl:col-span-7 surface-card p-5 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
              <div>
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <EyeOff className="w-4 h-4 text-[var(--accent-emerald)]" />
                  {t.overview.privacyCardTitle}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t.overview.privacyCardSub}
                </p>
              </div>
              <div className="inline-flex rounded-lg p-0.5 bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px]">
                <button
                  onClick={() => setViewLens("split")}
                  className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                    viewLens === "split"
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  {locale === "zh" ? "双视角对比" : "Side-by-Side"}
                </button>
                <button
                  onClick={() => setViewLens("public")}
                  className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                    viewLens === "public"
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  {locale === "zh" ? "公链原始密文" : "Ciphertext View"}
                </button>
              </div>
            </div>

            {viewLens === "split" ? (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {/* Column A: What Public Chain / MEV Sees */}
                <div className="surface-elevated p-4 flex flex-col justify-between space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {locale === "zh" ? "公链与 MEV 猎手视角" : "Public Chain & MEV View"}
                    </span>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]">
                      {locale === "zh" ? "完全不可见" : "Zero Visibility"}
                    </span>
                  </div>

                  <div className="space-y-2.5 text-xs">
                    {[
                      {
                        label: locale === "zh" ? "金库抵押资产" : "Vault Collateral",
                        val: "•••••• cWBNB",
                      },
                      {
                        label: locale === "zh" ? "当前借出金额" : "Outstanding Credit",
                        val: "•••••• cUSDC",
                      },
                      {
                        label: locale === "zh" ? "实时质押率 (LTV)" : "Position LTV",
                        val: "••.••%",
                      },
                      {
                        label: locale === "zh" ? "清算触发价格" : "Liquidation Price",
                        val: "$•••.••",
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between py-1.5 border-b border-[var(--border-subtle)] last:border-b-0"
                      >
                        <span className="text-[var(--text-secondary)]">{row.label}</span>
                        <span className="font-mono-num text-[var(--text-muted)] inline-flex items-center gap-1.5">
                          <Lock className="w-3 h-3 text-[var(--accent-gold)]" />
                          {row.val}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Column B: What Authorized Owner Sees */}
                <div className="surface-elevated p-4 border-[var(--accent-emerald)]/25 flex flex-col justify-between space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {locale === "zh" ? "借款人本地解密视角" : "Authorized Private View"}
                    </span>
                    <span
                      className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                        decrypted
                          ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
                          : "bg-[var(--accent-indigo-soft)] text-[var(--accent-indigo)]"
                      }`}
                    >
                      {decrypted
                        ? locale === "zh"
                          ? "已本地解密"
                          : "Decrypted"
                        : locale === "zh"
                        ? "待签名解锁"
                        : "Locked"}
                    </span>
                  </div>

                  <div className="space-y-2.5 text-xs">
                    {[
                      {
                        label: locale === "zh" ? "金库抵押资产" : "Vault Collateral",
                        val: decrypted ? `${formatUnits6(decrypted.collateralRaw, 2)} cWBNB` : "—",
                      },
                      {
                        label: locale === "zh" ? "当前借出金额" : "Outstanding Credit",
                        val: decrypted ? `${formatUnits6(decrypted.debtRaw, 2)} cUSDC` : "—",
                      },
                      {
                        label: locale === "zh" ? "实时质押率 (LTV)" : "Position LTV",
                        val: risk ? `${(risk.ltvBps / 100).toFixed(2)}%` : "—",
                      },
                      {
                        label: locale === "zh" ? "私密清算触发价" : "Private Liq Price",
                        val:
                          risk && risk.liquidationPriceUsd6
                            ? formatUsd6(risk.liquidationPriceUsd6, 2)
                            : "—",
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between py-1.5 border-b border-[var(--border-subtle)] last:border-b-0"
                      >
                        <span className="text-[var(--text-secondary)]">{row.label}</span>
                        <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                          {row.val}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-2 text-xs">
                {[
                  {
                    label: locale === "zh" ? "抵押资产密文" : "Shielded Collateral",
                    handle: position?.position.collateralHandle || "",
                    access: locale === "zh" ? "仅借款人与授权审计员" : "Borrower & Auditor",
                  },
                  {
                    label: locale === "zh" ? "借贷负债密文" : "Shielded Credit Balance",
                    handle: position?.position.debtHandle || "",
                    access: locale === "zh" ? "仅借款人与授权审计员" : "Borrower & Auditor",
                  },
                  {
                    label: locale === "zh" ? "池子可用流动性" : "Available Pool Liquidity",
                    handle: live?.encryptedPoolHandles.poolAvailableHandle || "",
                    access: locale === "zh" ? "协议合约私密托管" : "Protocol-Private",
                  },
                  {
                    label: locale === "zh" ? "市场总抵押规模" : "Aggregate Market Collateral",
                    handle: live?.encryptedPoolHandles.totalCollateralHandle || "",
                    access: locale === "zh" ? "协议合约私密托管" : "Protocol-Private",
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="surface-elevated px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <span className="font-medium text-[var(--text-primary)]">{item.label}</span>
                    <span className="font-mono-num text-[11px] text-[var(--text-secondary)]">
                      {shortHandle(item.handle)}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-[var(--bg-canvas)] text-[var(--text-muted)] shrink-0">
                      {item.access}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-4 pt-3.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2.5">
            <button
              onClick={onQuickDecrypt}
              disabled={decrypting || !protocol?.deployed}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[var(--accent-emerald)] text-black hover:opacity-95 disabled:opacity-40 transition cursor-pointer"
            >
              {decrypting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : decrypted ? (
                <Unlock className="w-3.5 h-3.5" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {decrypted
                ? locale === "zh"
                  ? "重新同步解密"
                  : "Refresh Decrypted View"
                : walletMode === "demo"
                ? locale === "zh"
                  ? "一键解密体验金库"
                  : "Reveal Sandbox Position"
                : locale === "zh"
                ? "本地签名解密仓位"
                : "Reveal My Position"}
            </button>

            <button
              onClick={onNavigateVault}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition cursor-pointer"
            >
              {locale === "zh" ? "进入隐私金库操作" : "Open Private Vault"}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Right: Visual Liquidation Protection Curve */}
        <div className="xl:col-span-5 surface-card p-5 flex flex-col justify-between">
          <div>
            <div className="pb-4 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm font-semibold">{t.overview.curveCardTitle}</h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {t.overview.curveCardSub}
              </p>
            </div>

            <div className="mt-4">
              <ProtectionCurveChart
                spotPriceUsd={spotPriceNum}
                maxLtvPct={maxLtvPct}
                liqThreshPct={liqThreshPct}
                collateralUnits={collateralUnits}
                debtUsd={debtUsdNum}
                isDecrypted={Boolean(decrypted)}
                locale={locale}
              />
            </div>
          </div>

          <div className="mt-4 pt-3.5 border-t border-[var(--border-subtle)] grid grid-cols-3 gap-2 text-center">
            <div className="surface-elevated py-2 px-2">
              <div className="text-[10px] text-[var(--text-muted)]">
                {locale === "zh" ? "链上状态" : "On-Chain"}
              </div>
              <div className="text-xs font-semibold text-[var(--accent-emerald)] mt-0.5">
                {locale === "zh" ? "全程加密" : "Shielded"}
              </div>
            </div>
            <div className="surface-elevated py-2 px-2">
              <div className="text-[10px] text-[var(--text-muted)]">
                {locale === "zh" ? "清算暴露" : "Liq Signal"}
              </div>
              <div className="text-xs font-semibold text-[var(--text-primary)] mt-0.5">
                {locale === "zh" ? "仅 1-Bit" : "1-Bit Only"}
              </div>
            </div>
            <div className="surface-elevated py-2 px-2">
              <div className="text-[10px] text-[var(--text-muted)]">
                {locale === "zh" ? "超限保护" : "Over-LTV"}
              </div>
              <div className="text-xs font-semibold text-[var(--accent-gold)] mt-0.5">
                {locale === "zh" ? "防探测零回滚" : "Silent Guard"}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Row 3: Clean Commercial Activity Ledger */}
      <div className="surface-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
          <div>
            <h2 className="text-sm font-semibold">{t.overview.activityTitle}</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t.overview.activitySub}</p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]">
            <ShieldCheck className="w-3.5 h-3.5" />
            {locale === "zh" ? "零明文金额泄漏" : "Zero Plaintext Exposed"}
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
                  <th className="py-2 pr-3 font-medium">{locale === "zh" ? "业务类型" : "Operation"}</th>
                  <th className="py-2 px-3 font-medium">{locale === "zh" ? "金额状态" : "Amount"}</th>
                  <th className="py-2 px-3 font-medium">{locale === "zh" ? "关联账户 / 摘要" : "Participant / Detail"}</th>
                  <th className="py-2 px-3 font-medium">{locale === "zh" ? "区块高度" : "Block"}</th>
                  <th className="py-2 pl-3 text-right font-medium">{locale === "zh" ? "链上记录" : "Explorer"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {events.slice(0, 10).map((ev) => {
                  const row = formatEventRow(ev, locale);
                  const dotColor =
                    row.badgeTone === "emerald"
                      ? "bg-[var(--accent-emerald)]"
                      : row.badgeTone === "gold"
                      ? "bg-[var(--accent-gold)]"
                      : row.badgeTone === "indigo"
                      ? "bg-[var(--accent-indigo)]"
                      : "bg-[var(--text-muted)]";
                  return (
                    <tr key={`${ev.txHash}:${ev.logIndex}`} className="hover:bg-[var(--bg-elevated)]/40">
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2 font-medium text-[var(--text-primary)]">
                          <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                          {row.title}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono-num text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
                        {row.amountDisplay}
                      </td>
                      <td className="py-3 px-3 font-mono-num text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
                        {row.detail}
                      </td>
                      <td className="py-3 px-3 font-mono-num text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                        #{ev.blockNumber.toLocaleString()}
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        <a
                          href={txUrl(ev.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono-num text-[11px] text-[var(--accent-emerald)] hover:underline"
                        >
                          {shortAddress(ev.txHash, 6, 4)}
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
