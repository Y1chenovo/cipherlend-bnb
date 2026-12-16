"use client";

import React, { useState } from "react";
import {
  ArrowDownLeft, ArrowRight, ArrowUpRight, ChartSpline, CheckCheck, ChevronDown,
  CircleDollarSign, Code2, ExternalLink, Eye, EyeOff, KeyRound, LoaderCircle,
  LockKeyhole, ShieldCheck, SlidersHorizontal, TrendingUp, Waves,
} from "lucide-react";
import type {
  DecryptedVaultState, Locale, OnChainEventItem, PositionApiResponse, ProtocolApiResponse, WalletMode,
} from "@/lib/types";
import { DICT } from "@/lib/i18n";
import { addressUrl, txUrl } from "@/lib/explorer";
import { computeRiskSummary, formatBalance, formatUsd6, shortAddress, shortHandle } from "@/lib/math";
import { ProtectionCurveChart, TokenBadge, VaultChip } from "./BrandAssets";

interface Props {
  locale: Locale;
  protocol: ProtocolApiResponse | null;
  position: PositionApiResponse | null;
  events: OnChainEventItem[] | null;
  eventsPartial?: boolean;
  eventsTruncated?: boolean;
  eventsFailed: boolean;
  walletMode: WalletMode;
  decrypted: DecryptedVaultState | null;
  onQuickDecrypt: () => Promise<void>;
  onHide: () => void;
  decrypting: boolean;
  refreshing: boolean;
  onNavigateVault: () => void;
}

export default function OverviewView({
  locale, protocol, position, events, eventsPartial = false, eventsTruncated = false, eventsFailed, walletMode,
  decrypted, onQuickDecrypt, onHide, decrypting, refreshing, onNavigateVault,
}: Props) {
  const zh = locale === "zh";
  const [handles, setHandles] = useState(false);
  const [sample, setSample] = useState(false);
  const live = protocol?.liveState;
  if (!live) return null;

  const demo = walletMode === "demo";
  const readOnly = demo && !protocol.demoConfigured;
  const example = protocol.manifest?.verifiedLiveResults;
  const demoData = example && {
    collateralRaw: BigInt(example.healthyVaultVerifiedCollateralRaw),
    debtRaw: BigInt(example.healthyVaultVerifiedDebtRaw),
  };
  const shown = decrypted ?? (sample && readOnly ? demoData : null);
  const priceUsd6 = BigInt(live.collateralPriceUsd6);
  const cap = live.maxLtvBps / 100;
  const threshold = live.liquidationThresholdBps / 100;
  const status = shown && computeRiskSummary({
    collateralRaw: shown.collateralRaw, debtRaw: shown.debtRaw, priceUsd6,
    maxLtvBps: live.maxLtvBps, liquidationThresholdBps: live.liquidationThresholdBps,
  });
  const chart = decrypted ?? demoData;
  const metrics = [
    [zh ? "预言机报价" : "Oracle price", formatUsd6(priceUsd6)],
    [zh ? "可借上限" : "Max LTV", cap + "%"],
    [zh ? "清算阈值" : "Liquidation threshold", threshold + "%"],
    [zh ? "清算奖励" : "Liquidation bonus", live.liquidationBonusBps / 100 + "%"],
  ];
  const values = [
    [zh ? "抵押资产" : "Collateral", shown ? formatBalance(shown.collateralRaw) : "••••••", "cWBNB"],
    [zh ? "借款余额" : "Debt", shown ? formatBalance(shown.debtRaw) : "••••••", "cUSDC"],
    [zh ? "借款比例" : "Loan-to-value", status ? Number.isFinite(status.ltvBps) ? (status.ltvBps / 100).toFixed(2) + "%" : "∞" : "••.••%", ""],
    [zh ? "清算触发价" : "Liquidation price", !status ? "$•••.••" : status.liquidationPriceUsd6 == null ? "—" : formatUsd6(status.liquidationPriceUsd6), ""],
  ];
  const encrypted = [
    [zh ? "抵押资产" : "Collateral", position?.position.collateralHandle],
    [zh ? "借款余额" : "Debt", position?.position.debtHandle],
    [zh ? "池内流动性" : "Pool liquidity", live.encryptedPoolHandles.poolAvailableHandle],
    [zh ? "市场总抵押" : "Total collateral", live.encryptedPoolHandles.totalCollateralHandle],
  ];

  return (
    <div className="overview">
      <section className="surface-card market-strip" aria-label={zh ? "市场参数" : "Market parameters"}>
        <div className="market-pair">
          <div className="flex -space-x-2"><TokenBadge symbol="cWBNB" size={38} /><TokenBadge symbol="cUSDC" size={38} /></div>
          <div><strong>cWBNB <span>/</span> cUSDC</strong><small>ERC-7984 · Zama FHE</small></div>
        </div>
        {metrics.map(([label, value]) => <div key={label} className="metric"><small>{label}</small><strong>{value}</strong></div>)}
      </section>

      <div className="spotlight">
        <section className="surface-card overview-vault">
          <VaultChip />
          <div className="vault-head">
            <h2>{zh ? "隐私仓位" : "Private position"}</h2>
            <div className="flex gap-2 items-center flex-wrap mt-2">
              <span className="mode">{demo ? zh ? "共享演示" : "Shared demo" : "MetaMask"}</span>
              {position && <a href={addressUrl(position.address)} target="_blank" rel="noreferrer"
                className="inline-flex gap-1 items-center text-xs text-[var(--text-secondary)] hover:underline">{shortAddress(position.address)}<ExternalLink size={12} /></a>}
            </div>
          </div>
          <div className="vault-data">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex gap-1.5 items-center text-xs text-[var(--text-secondary)]">
                {handles ? <Code2 size={14} /> : shown ? <Eye size={14} /> : <LockKeyhole size={14} />}
                {handles ? (zh ? "链上密文句柄" : "On-chain handles") : shown
                  ? readOnly ? (zh ? "部署时样例" : "Deployment sample") : (zh ? "已解密" : "Decrypted")
                  : (zh ? "余额已隐藏" : "Balances hidden")}
              </span>
              <button className="inline-link" onClick={() => setHandles(!handles)}>
                {handles ? (zh ? "查看仓位" : "View balances") : (zh ? "查看密文" : "View handles")} <ArrowRight size={13} />
              </button>
            </div>
            {handles ? <dl className="handle-list">
              {encrypted.map(([name, handle], index) => <div key={name}>
                <dt>{name}</dt>
                <dd title={handle}>{shortHandle(handle ?? "")}</dd>
                {decrypted && <dd className="text-[var(--accent-emerald)]">{index < 2
                  ? values[index][1] + " " + values[index][2]
                  : (zh ? "仅合约" : "Contract only")}</dd>}
              </div>)}
            </dl> : <dl className="position-grid">
              {values.map(([name, val, token]) => <div key={name}>
                <dt>{name}</dt>
                <dd className={shown ? "" : "masked"}>{val}{token && <span>{token}</span>}</dd>
              </div>)}
            </dl>}
          </div>
          <div className="vault-actions">
            <button className="primary-action" onClick={() => {
              setHandles(false);
              if (readOnly) setSample(!sample);
              else if (shown) onHide();
              else void onQuickDecrypt();
            }} disabled={refreshing || decrypting || (readOnly ? !demoData : !position)}>
              {decrypting ? <LoaderCircle size={17} className="animate-spin" /> : shown ? <EyeOff size={17} /> : <Eye size={17} />}
              {shown ? (zh ? "隐藏数据" : "Hide balances") : readOnly ? (zh ? "查看样例" : "View sample") : demo ? (zh ? "解密演示仓位" : "Reveal demo") : (zh ? "解密我的仓位" : "Reveal position")}
            </button>
            <button className="secondary-action" onClick={onNavigateVault}>
              {zh ? "进入金库" : "Open vault"}<ArrowUpRight size={17} />
            </button>
          </div>
        </section>

        <section className="surface-card risk-plot">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2>{zh ? "清算风险曲线" : "Liquidation curve"}</h2>
            <span className="mode"><ChartSpline size={14} />{decrypted ? (zh ? "解密仓位" : "Decrypted") : (zh ? "示例仓位" : "Example")}</span>
          </div>
          <p>{zh ? "拖动曲线模拟 BNB 价格变化" : "Drag across the chart to simulate BNB prices"}</p>
          {chart && <ProtectionCurveChart key={decrypted?.decryptedAt ?? "example"} spot={Number(priceUsd6) / 1e6}
            cap={cap} threshold={threshold} trigger={status?.liquidationPriceUsd6} collateral={Number(chart.collateralRaw) / 1e6}
            debt={Number(chart.debtRaw) / 1e6} zh={zh} />}
        </section>
      </div>
      <Activity locale={locale} events={events} partial={eventsPartial} truncated={eventsTruncated} failed={eventsFailed} />
      <div className="market-foot">
        <span>{zh ? "存款记录地址" : "Deposit addresses"} · {live.totalUniqueBorrowers}</span>
        <span>{zh ? "健康检查" : "Solvency checks"} · {live.totalCheckRequests}</span>
        <span>{zh ? "清算执行调用" : "Liquidation calls"} · {live.totalLiquidationsExecuted}</span>
        <span>{zh ? "预言机轮次" : "Oracle epoch"} · {live.oracleEpoch}</span>
      </div>
    </div>
  );
}

const operations = {
  CollateralDeposited: ["Collateral deposit", "抵押存入", ArrowDownLeft, "cWBNB", "vault"],
  CollateralWithdrawn: ["Collateral withdrawal", "抵押提取", ArrowUpRight, "cWBNB", "vault"],
  DebtBorrowed: ["Borrow request", "借款请求", ArrowUpRight, "cUSDC", "vault"],
  DebtRepaid: ["Repayment", "还款", ArrowDownLeft, "cUSDC", "vault"],
  LiquiditySupplied: ["Liquidity supply", "提供流动性", Waves, "cUSDC", "vault"],
  LiquidityWithdrawn: ["Liquidity withdrawal", "提取流动性", Waves, "cUSDC", "vault"],
  LiquidationCheckRequested: ["Solvency check", "健康检查", ShieldCheck, "1 bit", "risk"],
  LiquidationExecuted: ["Liquidation call", "执行清算", CheckCheck, "cUSDC → cWBNB", "risk"],
  AuditorAccessGranted: ["Auditor granted", "授予审计权限", KeyRound, "ACL", "system"],
  AuditorAccessRevoked: ["Auditor revoked", "撤销审计权限", KeyRound, "ACL", "system"],
  OraclePriceUpdated: ["Oracle update", "更新预言机", TrendingUp, "WBNB", "system"],
} as const;

function operation(ev: OnChainEventItem) {
  return operations[ev.eventName as keyof typeof operations] ?? [ev.eventName, ev.eventName, CircleDollarSign, "—", "system"] as const;
}

function Activity({
  locale, events, partial, truncated, failed,
}: {
  locale: Locale;
  events: OnChainEventItem[] | null;
  partial: boolean;
  truncated: boolean;
  failed: boolean;
}) {
  const zh = locale === "zh";
  const [filter, setFilter] = useState("all");
  const [expanded, setExpanded] = useState(false);
  const items = events?.filter(ev => filter === "all" || operation(ev)[4] === filter);
  return (
    <section className="surface-card activity">
      <div className="activity-heading">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h2>{zh ? "链上动态" : "Market activity"}</h2>
          {(partial || truncated) && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
              {partial && truncated
                ? (zh ? "部分区间 · 仅展示最新 60 条" : "Partial window · latest 60 shown")
                : partial
                  ? (zh ? "部分区间扫描" : "Partial block window")
                  : (zh ? "仅展示最新 60 条" : "Latest 60 shown")}
            </span>
          )}
        </div>
        <label className="activity-filter">
          <SlidersHorizontal size={14} />
          <select aria-label={zh ? "筛选动态" : "Filter events"} value={filter} onChange={e => { setFilter(e.target.value); setExpanded(false); }}>
            <option value="all">{zh ? "全部类型" : "All events"}</option>
            <option value="vault">{zh ? "借贷" : "Lending"}</option>
            <option value="risk">{zh ? "清算" : "Liquidation"}</option>
            <option value="system">{zh ? "协议" : "Protocol"}</option>
          </select>
          <ChevronDown size={14} />
        </label>
      </div>
      {items?.length ? (
        <>
          <table>
            <thead>
              <tr>{(zh ? ["操作", "账户 / 详情", "资产 / 数据", "区块高度", "交易"] : ["Operation", "Account / detail", "Asset / data", "Block", "Transaction"]).map(title => <th key={title}>{title}</th>)}</tr>
            </thead>
            <tbody>
              {items.slice(0, expanded ? items.length : 6).map(ev => {
                const [en, cn, Icon, unit, kind] = operation(ev);
                const { borrower, provider, auditor, oldPriceUsd6, newPriceUsd6 } = ev.args;
                const account = String(auditor ?? borrower ?? provider ?? "");
                return (
                  <tr key={ev.txHash + ev.logIndex}>
                    <td><div className="flex items-center gap-2.5"><span className={`event-icon ${kind}`}><Icon size={16} /></span>{zh ? cn : en}</div></td>
                    <td>{oldPriceUsd6 && newPriceUsd6
                      ? `${formatUsd6(String(oldPriceUsd6))} → ${formatUsd6(String(newPriceUsd6))}`
                      : shortAddress(account) || "—"}</td>
                    <td><span className="inline-flex items-center gap-1.5">{unit.startsWith("c") && <LockKeyhole size={12} />}{unit}</span></td>
                    <td>#{ev.blockNumber.toLocaleString("en-US")}</td>
                    <td><a href={txUrl(ev.txHash)} target="_blank" rel="noreferrer">{shortAddress(ev.txHash)} <ExternalLink size={13} /></a></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {items.length > 6 && <button className="show-events" onClick={() => setExpanded(!expanded)}>
            {expanded ? (zh ? "收起" : "Show less") : (zh ? "展开全部" : "Show all")} · {items.length}
          </button>}
        </>
      ) : <p role="status" className="p-6 text-center text-sm text-[var(--text-muted)]">{failed ? (zh ? "事件读取失败" : "Event feed unavailable") :
        items ? (zh ? "查询区间内未返回匹配事件" : "No matching events returned in these windows") : DICT[locale].common.loading}</p>}
    </section>
  );
}
