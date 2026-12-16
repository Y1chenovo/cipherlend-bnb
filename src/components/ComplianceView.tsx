"use client";

import React, { useState } from "react";
import { isAddress } from "viem";
import {
  FileCheck2,
  UserCheck,
  UserX,
  Download,
  ExternalLink,
  Loader2,
  ShieldCheck,
  AlertCircle,
  Cpu,
  Copy,
  Check,
} from "lucide-react";
import type { Locale, PositionApiResponse, ProtocolApiResponse, WalletMode } from "@/lib/types";
import { DICT } from "@/lib/i18n";
import { addressUrl, txUrl } from "@/lib/explorer";
import { shortAddress } from "@/lib/math";
import { walletSimpleWrite } from "@/lib/browser-zama";

interface ComplianceViewProps {
  locale: Locale;
  protocol: ProtocolApiResponse | null;
  position: PositionApiResponse | null;
  walletMode: WalletMode;
  connectedAddress: `0x${string}` | null;
  onRefreshAll: () => Promise<void>;
}

const ZERO_ADDR = "0x0000000000000000000000000000000000000000";

const HCU_BENCHMARKS = [
  { labelEn: "Confidential Borrow", labelZh: "隐私借款结算", txHcu: 3_702_128, depthHcu: 1_757_032 },
  { labelEn: "1-Bit Solvency Check", labelZh: "1-Bit 偿付力判定", txHcu: 1_610_064, depthHcu: 914_032 },
  { labelEn: "KMS Liquidation + Value Guard", labelZh: "KMS 验签与防亏清算", txHcu: 9_058_512, depthHcu: 3_991_160 },
];

export default function ComplianceView({
  locale,
  protocol,
  position,
  walletMode,
  connectedAddress,
  onRefreshAll,
}: ComplianceViewProps) {
  const t = DICT[locale];
  const zh = locale === "zh";
  const isDemo = walletMode === "demo";
  const defaultAuditor = protocol?.manifest?.demoParticipants?.authorizedAuditor || "";
  const [auditorInput, setAuditorInput] = useState("");
  const [busy, setBusy] = useState<"grant" | "revoke" | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string; txHash?: string } | null>(null);

  const activeAuditor = position?.position.authorizedAuditor || ZERO_ADDR;
  const hasAuditor = activeAuditor !== ZERO_ADDR;
  const targetAddr = isDemo ? defaultAuditor : auditorInput.trim();
  const canUpdate = Boolean(protocol?.deployed && position && (
    isDemo ? protocol.demoConfigured : connectedAddress && position.address.toLowerCase() === connectedAddress.toLowerCase()
  ));
  const validTarget = isAddress(targetAddr)
    && targetAddr !== ZERO_ADDR
    && targetAddr.toLowerCase() !== position?.address.toLowerCase();
  const alreadyGranted = hasAuditor && targetAddr.toLowerCase() === activeAuditor.toLowerCase();
  const auditorKeyAligned = !isDemo || protocol?.demoCapabilities?.auditorAligned !== false;
  const canGrant = canUpdate && auditorKeyAligned && validTarget && !alreadyGranted;
  const canRevoke = canUpdate && hasAuditor;

  const copyAddr = async (k: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(k);
      setTimeout(() => setCopiedKey((key) => key === k ? null : key), 1500);
    } catch {
      setCopiedKey(null);
      window.prompt(zh ? "请手动复制合约地址" : "Copy the contract address", val);
    }
  };

  const handleAclAction = async (mode: "grant" | "revoke") => {
    if (busy || !(mode === "grant" ? canGrant : canRevoke)) return;
    setBusy(mode);
    setMsg(null);
    try {
      let txHash: string;
      let pending = false;
      if (isDemo) {
        const res = await fetch("/api/demo/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: mode === "grant" ? "grantAuditorAccess" : "revokeAuditorAccess",
          }),
        });
        const data = await res.json();
        if (!res.ok || data.ok !== true) throw new Error(data.error || "ACL update failed");
        txHash = data.txHash;
        pending = Boolean(data.pending);
      } else {
        if (!connectedAddress || !protocol?.addresses) throw new Error("Connect MetaMask first.");
        txHash = await walletSimpleWrite({
          account: connectedAddress,
          cipherLend: protocol.addresses.cipherLend,
          functionName: mode === "grant" ? "grantAuditorAccess" : "revokeAuditorAccess",
          args: mode === "grant" ? [targetAddr] : [],
        });
      }
      setMsg({
        type: "ok",
        text: pending
          ? (zh ? "交易已广播至 BSC 测试网，等待确认后请刷新权限状态。" : "Transaction broadcast; refresh once confirmed.")
          : mode === "grant"
            ? (zh ? "已授予审计员只读解密权限。" : "Read-only auditor access granted.")
            : (zh ? "已撤销审计权限并轮换当前密文句柄。" : "Auditor access revoked and active handles rotated."),
        txHash,
      });
      setAuditorInput("");
      await onRefreshAll().catch(() => {
        setMsg({
          type: "err",
          text: zh ? "交易已确认，权限信息刷新失败，请手动刷新。"
                   : "Transaction confirmed. Refresh to reload permissions.",
          txHash,
        });
      });
    } catch (err) {
      setMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Permission update failed",
      });
    } finally {
      setBusy(null);
    }
  };

  const handleExportJson = () => {
    const bundle = {
      exportedAt: new Date().toISOString(),
      network: "BNB Smart Chain Testnet (Chain ID 97)",
      protocolBlockNumber: protocol?.snapshotBlock ?? protocol?.blockNumber ?? null,
      positionBlockNumber: position?.snapshotBlock ?? null,
      activeContracts: protocol?.addresses ?? null,
      protocolState: protocol?.liveState || null,
      deploymentManifest: protocol?.manifest || null,
      inspectedVault: position
        ? {
            address: position.address,
            positionNonce: position.position.positionNonce,
            authorizedAuditor: position.position.authorizedAuditor,
            collateralHandle: position.position.collateralHandle,
            debtHandle: position.position.debtHandle,
          }
        : null,
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cipherlend-testnet-snapshot-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const scopeRows = [
    {
      item: locale === "zh" ? "金库抵押品与债务余额" : "Vault Collateral & Debt",
      badge: zh ? "链上加密" : "Encrypted on-chain",
      desc: isDemo
        ? (zh ? "所有访客共用演示金库。服务器接收输入金额，并可代演示账户解密仓位。"
              : "Visitors share this demo vault. The server receives amounts and decrypts balances for the demo accounts.")
        : (zh ? "钱包在浏览器中加密金额。借款人与已授权的审计员可签名解密仓位。"
              : "Amounts are encrypted in your browser. The borrower and authorized auditor can sign to decrypt balances."),
      tone: "emerald",
    },
    {
      item: locale === "zh" ? "协议池子聚合规模" : "Aggregate Pool Totals",
      badge: locale === "zh" ? "合约私密" : "Contract-Private",
      desc: locale === "zh" ? "外部观测者无法直接读取池子总债务与流动性" : "External observers cannot read aggregate pool balances",
      tone: "emerald",
    },
    {
      item: locale === "zh" ? "清算触发验证" : "Liquidation Verification",
      badge: locale === "zh" ? "仅 1-Bit" : "1-Bit Only",
      desc: zh ? "每次判定都会公开是否触发清算。清算人可查看本次实际代偿与获得的抵押品数量。"
               : "Each check reveals whether the vault crossed the threshold. The liquidator can see the amounts settled.",
      tone: "indigo",
    },
    {
      item: zh ? "交易记录与历史权限" : "Transaction history",
      badge: zh ? "部分公开" : "Partly public",
      desc:
        locale === "zh"
          ? "地址、时间及封装前的代币金额公开可见。撤销授权后，原审计员仍能读取此前获权的历史密文。"
          : "Addresses, timestamps and unwrapped token amounts are public. Former auditors retain access to previously authorized ciphertexts.",
      tone: "gold",
    },
  ];

  const manifest = protocol?.manifest;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Selective Auditor Access + Privacy Scope */}
        <div className="xl:col-span-6 min-w-0 gap-5 flex flex-col">
          <div className="surface-card p-4 sm:p-5">
            <div className="pb-4 border-b border-[var(--border-subtle)] flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[var(--accent-emerald)]" />
                  {t.compliance.aclTitle}
                </h2>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)] mt-1">
                  {zh ? "审计员可查看抵押品和债务。更换或撤销审计员时会轮换当前密文句柄。"
                      : "Auditors can read collateral and debt. Changing or revoking access rotates the current ciphertext handles."}
                </p>
              </div>
              <span
                className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full shrink-0 ${
                  hasAuditor
                    ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
                    : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                }`}
              >
                {!position ? "—" : hasAuditor ? (zh ? "已授权" : "Active") : (zh ? "未授权" : "None")}
              </span>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="surface-elevated p-3 flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[var(--text-muted)]">
                  {locale === "zh" ? "当前授权审计员" : "Active Auditor"}
                </span>
                {hasAuditor ? (
                  <a href={addressUrl(activeAuditor)} target="_blank" rel="noreferrer"
                    className="font-mono-num inline-flex items-center gap-1 hover:underline" title={activeAuditor}>
                    {shortAddress(activeAuditor, 8, 6)}<ExternalLink className="w-3 h-3" />
                  </a>
                ) : <span>—</span>}
              </div>

              <div>
                <label htmlFor="auditor-address" className="text-xs text-[var(--text-secondary)] block mb-1.5">
                  {t.compliance.auditorLabel}
                </label>
                <input
                  id="auditor-address"
                  type="text"
                  spellCheck={false}
                  autoComplete="off"
                  value={isDemo ? defaultAuditor : auditorInput}
                  readOnly={isDemo}
                  disabled={busy !== null}
                  aria-invalid={targetAddr.length > 0 && !validTarget}
                  aria-describedby="auditor-help"
                  onChange={(e) => {
                    setAuditorInput(e.target.value);
                    setMsg(null);
                  }}
                  placeholder="0x..."
                  className="input-field w-full min-w-0 px-3 py-3 font-mono-num text-base sm:text-xs disabled:opacity-75"
                />
                <p id="auditor-help" aria-live="polite" className={`mt-2 text-xs leading-relaxed ${targetAddr && !validTarget ? "text-[var(--accent-danger)]" : "text-[var(--text-secondary)]"}`}>
                  {isDemo
                    ? (zh ? "共享金库只允许预设审计员。连接个人钱包后可以指定其他地址。"
                          : "The shared vault uses a preset auditor. Connect your wallet to choose your own.")
                    : alreadyGranted
                    ? (zh ? "该地址已获授权。" : "This address already has access.")
                    : targetAddr && !validTarget
                    ? (zh ? "请输入有效地址，不能使用零地址或自己的钱包地址。"
                          : "Enter a valid address other than the zero address or your wallet.")
                    : (zh ? "请核对完整地址。授权后，审计员可读取当前及后续仓位，直至撤销。"
                          : "Check the full address. The auditor can read current and future positions until you revoke access.")}
                </p>
                {!isDemo && canGrant && (
                  <p className="mt-2 break-all font-mono-num text-xs text-[var(--text-primary)]">{targetAddr}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  disabled={busy !== null || !canGrant}
                  onClick={() => handleAclAction("grant")}
                  className="min-h-11 py-2.5 px-3.5 rounded-xl text-xs font-semibold bg-[var(--accent-emerald)] text-black hover:opacity-95 disabled:opacity-40 transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {busy === "grant" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
                  {t.compliance.grantBtn}
                </button>
                <button
                  disabled={busy !== null || !canRevoke}
                  onClick={() => handleAclAction("revoke")}
                  className="min-h-11 py-2.5 px-3.5 rounded-xl text-xs font-semibold bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent-danger)] disabled:opacity-40 transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {busy === "revoke" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserX className="w-3.5 h-3.5 text-[var(--accent-danger)]" />}
                  {t.compliance.revokeBtn}
                </button>
              </div>

              {msg && (
                <div
                  role="status"
                  className={`p-3 rounded-xl border text-xs [overflow-wrap:anywhere] flex flex-col gap-1 ${
                    msg.type === "ok"
                      ? "bg-[var(--accent-emerald-soft)] border-[var(--accent-emerald)]/35"
                      : "bg-[var(--accent-danger-soft)] border-[var(--accent-danger)]/35"
                  }`}
                >
                  <span>{msg.text}</span>
                  {msg.txHash && (
                    <a
                      href={txUrl(msg.txHash)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-mono-num text-[11px] text-[var(--accent-emerald)] hover:underline"
                    >
                      BscScan: {shortAddress(msg.txHash, 10, 8)}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="surface-card p-4 sm:p-5 flex-1">
            <div className="pb-3 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-[var(--accent-gold)]" />
                {t.compliance.scopeTitle}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {t.compliance.scopeSub}
              </p>
            </div>
            <div className="mt-3 space-y-2.5 text-xs">
              {scopeRows.map((row) => (
                <div key={row.item} className="surface-elevated p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[var(--text-primary)]">{row.item}</span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                        row.tone === "emerald"
                          ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
                          : row.tone === "indigo"
                          ? "bg-[var(--accent-indigo-soft)] text-[var(--accent-indigo)]"
                          : "bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]"
                      }`}
                    >
                      {row.badge}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                    {row.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Deployment manifest and test benchmarks are historical records. */}
        <div className="xl:col-span-6 min-w-0 surface-card p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <div className="pb-4 border-b border-[var(--border-subtle)] flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-[12rem] flex-1">
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <FileCheck2 className="w-4 h-4 text-[var(--accent-indigo)]" />
                  {zh ? "部署记录与性能基准" : "Deployment & benchmarks"}
                </h2>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)] mt-1">
                  {zh ? "导出部署清单、协议状态和仓位密文句柄。"
                      : "Save the deployment manifest, protocol state and vault handles."}
                </p>
              </div>
              <button
                onClick={handleExportJson}
                disabled={!protocol?.liveState}
                className="inline-flex w-full sm:w-auto items-center justify-center gap-1.5 px-3 py-3 sm:py-2 rounded-xl text-xs font-semibold bg-[var(--accent-indigo)] text-white hover:opacity-95 transition cursor-pointer disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                {zh ? "导出 JSON 快照" : "Export JSON"}
              </button>
            </div>

            {/* Zama FHEVM Measured HCU Performance */}
            <div className="mt-4">
              <div className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-2 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[var(--accent-indigo)]" />
                {zh ? "Foundry 测试 · 单笔交易 HCU" : "Foundry benchmarks · HCU per transaction"}
              </div>
              <div className="surface-elevated px-3">
                <table className="w-full text-xs text-right">
                  <thead className="text-[var(--text-secondary)] text-[11px]">
                    <tr>
                      <th className="py-2.5 text-left font-medium">{zh ? "操作" : "Action"}</th>
                      <th className="pl-2 font-medium">{zh ? "交易" : "Tx"} / 20M</th>
                      <th className="pl-2 font-medium">{zh ? "深度" : "Depth"} / 5M</th>
                    </tr>
                  </thead>
                  <tbody>
                    {HCU_BENCHMARKS.map((m) => (
                      <tr key={m.labelEn} className="border-t border-[var(--border-subtle)]">
                        <th scope="row" className="py-3 text-left font-medium">{zh ? m.labelZh : m.labelEn}</th>
                        <td className="pl-2 font-mono-num text-[var(--accent-emerald)]">{(m.txHcu / 1_000_000).toFixed(2)}M</td>
                        <td className="pl-2 font-mono-num">{(m.depthHcu / 1_000_000).toFixed(2)}M</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Deployed Contracts & Zama Infrastructure */}
            {manifest && (
              <div className="mt-4 space-y-2 text-xs">
                <div className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                  {zh ? "测试网部署清单 · Chain 97" : "Deployment manifest · Chain 97"}
                </div>
                {(
                  [
                    ["CipherLend V2.1", manifest.contracts.cipherLend, manifest.runtimeBytecodeSha256.cipherLend],
                    ["ConfidentialWBNB (cWBNB)", manifest.contracts.confidentialWbnb, manifest.runtimeBytecodeSha256.confidentialWbnb],
                    ["MockWBNB", manifest.contracts.mockWbnb, manifest.runtimeBytecodeSha256.mockWbnb],
                    ["cUSDCMock", manifest.zamaProtocol.officialCUsdcMock, "Zama ERC-7984 Wrapper"],
                    ["Zama ACL", manifest.zamaProtocol.aclHost, `Protocol ID #${manifest.zamaProtocol.protocolId}`],
                    ["Zama KMS Verifier", manifest.zamaProtocol.kmsVerifier, `Protocol ID #${manifest.zamaProtocol.protocolId}`],
                  ] as const
                ).map(([name, addr, meta]) => (
                  <div key={name} className="surface-elevated px-3 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-x-2">
                      <span className="font-medium text-[var(--text-primary)]">{name}</span>
                      <div className="flex items-center font-mono-num text-xs">
                        <span title={addr} className="mr-1">{shortAddress(addr, 8, 6)}</span>
                        <button
                          onClick={() => copyAddr(name, addr)}
                          className="p-2.5 rounded-lg hover:bg-[var(--bg-canvas)] text-[var(--text-secondary)] cursor-pointer"
                          title={t.common.copy}
                          aria-label={`${t.common.copy} ${name}`}
                        >
                          {copiedKey === name ? (
                            <Check className="w-3 h-3 text-[var(--accent-emerald)]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                        <a
                          href={addressUrl(addr)}
                          target="_blank"
                          rel="noreferrer"
                          className="p-2.5 rounded-lg hover:bg-[var(--bg-canvas)] text-[var(--accent-emerald)]"
                          title={t.common.viewExplorer}
                          aria-label={`${t.common.viewExplorer} · ${name}`}
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                    <div className="font-mono-num text-[11px] leading-relaxed break-all select-all text-[var(--text-secondary)]">
                      {meta.length === 64 ? `SHA-256 ${meta}` : meta}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <ShieldCheck className="w-4 h-4 text-[var(--accent-emerald)] shrink-0" />
            <span>
              {locale === "zh"
                ? "仅供测试网演示。JSON 快照未经签名，部署指纹来自项目清单。项目尚未通过第三方安全审计。"
                : "Testnet only. Snapshots are unsigned and fingerprints come from the deployment manifest. No external audit has been completed."}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
