"use client";

import React, { useState } from "react";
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
  { labelEn: "KMS Liquidation + Re-Check", labelZh: "KMS 验签与同态复检清算", txHcu: 6_902_352, depthHcu: 2_803_128 },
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
  const defaultAuditor = protocol?.manifest?.demoParticipants?.authorizedAuditor || "";
  const [auditorInput, setAuditorInput] = useState<string>(defaultAuditor);
  const [busy, setBusy] = useState<"grant" | "revoke" | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string; txHash?: string } | null>(null);

  const activeAuditor = position?.position.authorizedAuditor || ZERO_ADDR;
  const hasAuditor = activeAuditor !== ZERO_ADDR;

  const copyAddr = (k: string, val: string) => {
    navigator.clipboard?.writeText(val);
    setCopiedKey(k);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleAclAction = async (mode: "grant" | "revoke") => {
    setBusy(mode);
    setMsg(null);
    try {
      const targetAddr = auditorInput.trim() || defaultAuditor;
      if (walletMode === "demo") {
        const res = await fetch("/api/demo/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: mode === "grant" ? "grantAuditorAccess" : "revokeAuditorAccess",
          }),
        });
        const data = await res.json();
        if (!res.ok || data.ok === false) throw new Error(data.error || "ACL update failed");
        setMsg({
          type: "ok",
          text:
            mode === "grant"
              ? locale === "zh"
                ? "已授予指定审计员只读解密权限。"
                : "Read-only auditor permission granted."
              : locale === "zh"
              ? "已撤销审计权限并即时轮换当前密文句柄。"
              : "Auditor permission revoked and active ciphertext handles rotated.",
          txHash: data.txHash,
        });
      } else {
        if (!connectedAddress || !protocol?.addresses) throw new Error("Connect MetaMask first.");
        const txHash = await walletSimpleWrite({
          account: connectedAddress,
          cipherLend: protocol.addresses.cipherLend,
          functionName: mode === "grant" ? "grantAuditorAccess" : "revokeAuditorAccess",
          args: mode === "grant" ? [targetAddr] : [],
        });
        setMsg({
          type: "ok",
          text: mode === "grant" ? "Auditor permission granted." : "Auditor revoked and handles rotated.",
          txHash,
        });
      }
      await onRefreshAll();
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
    a.download = `cipherlend-compliance-proof-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const scopeRows = [
    {
      item: locale === "zh" ? "金库抵押品与债务余额" : "Vault Collateral & Debt",
      badge: locale === "zh" ? "全链加密" : "Encrypted",
      desc: locale === "zh" ? "仅借款人与授权审计员可在本地解密" : "Decrypted locally only by borrower or permitted auditor",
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
      desc: locale === "zh" ? "判定时仅输出是否穿仓；清算执行方可见该笔实际代偿额" : "Reveals underwater boolean only; executing liquidator sees settled transfer",
      tone: "indigo",
    },
    {
      item: locale === "zh" ? "链上元数据与边界披露" : "Chain Metadata & Scope",
      badge: locale === "zh" ? "诚实披露" : "Disclosed",
      desc:
        locale === "zh"
          ? "地址与时间戳在公链可见；撤销会轮换当前句柄，撤销前已被抓取的历史句柄仍遵循 Zama 不可变句柄 ACL"
          : "Sender addresses & timing stay public; revocation rotates active handles while pre-captured historical handles remain readable",
      tone: "gold",
    },
  ];

  const manifest = protocol?.manifest;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Selective Auditor Access + Privacy Scope */}
        <div className="xl:col-span-6 space-y-5 flex flex-col">
          <div className="surface-card p-5">
            <div className="pb-4 border-b border-[var(--border-subtle)] flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[var(--accent-emerald)]" />
                  {t.compliance.aclTitle}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t.compliance.aclSub}
                </p>
              </div>
              <span
                className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full shrink-0 ${
                  hasAuditor
                    ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
                    : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                }`}
              >
                {hasAuditor ? (locale === "zh" ? "已授权" : "Active") : (locale === "zh" ? "未授权" : "None")}
              </span>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="surface-elevated p-3 flex items-center justify-between">
                <span className="text-[var(--text-muted)]">
                  {locale === "zh" ? "当前授权审计员" : "Active Auditor"}
                </span>
                <span className="font-mono-num text-[var(--text-primary)]">
                  {hasAuditor ? shortAddress(activeAuditor, 8, 6) : "—"}
                </span>
              </div>

              <div>
                <label className="text-[11px] text-[var(--text-muted)] block mb-1.5">
                  {t.compliance.auditorLabel}
                </label>
                <input
                  type="text"
                  value={walletMode === "demo" ? defaultAuditor : auditorInput}
                  disabled={walletMode === "demo"}
                  onChange={(e) => setAuditorInput(e.target.value)}
                  placeholder="0x..."
                  className="input-field w-full px-3 py-2.5 font-mono-num text-xs disabled:opacity-75"
                />
                {walletMode === "demo" && (
                  <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                    {locale === "zh"
                      ? "体验金库锁定至预设合规审计地址；连接 MetaMask 可指定任意审计员。"
                      : "Sandbox Vault uses the designated testnet auditor; connect MetaMask for custom addresses."}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  disabled={busy !== null || !protocol?.deployed}
                  onClick={() => handleAclAction("grant")}
                  className="py-2.5 px-3.5 rounded-xl text-xs font-semibold bg-[var(--accent-emerald)] text-black hover:opacity-95 disabled:opacity-40 transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {busy === "grant" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
                  {t.compliance.grantBtn}
                </button>
                <button
                  disabled={busy !== null || !hasAuditor}
                  onClick={() => handleAclAction("revoke")}
                  className="py-2.5 px-3.5 rounded-xl text-xs font-semibold bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent-danger)] disabled:opacity-40 transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {busy === "revoke" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserX className="w-3.5 h-3.5 text-[var(--accent-danger)]" />}
                  {t.compliance.revokeBtn}
                </button>
              </div>

              {msg && (
                <div
                  className={`p-3 rounded-xl border text-xs flex flex-col gap-1 ${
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

          <div className="surface-card p-5 flex-1">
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
                  <div className="flex items-center justify-between gap-2">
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
                  <p className="text-[11px] text-[var(--text-secondary)] mt-1 leading-relaxed">
                    {row.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Protocol Registry, Zama HCU Benchmarks & Proof Export */}
        <div className="xl:col-span-6 surface-card p-5 flex flex-col justify-between">
          <div>
            <div className="pb-4 border-b border-[var(--border-subtle)] flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <FileCheck2 className="w-4 h-4 text-[var(--accent-indigo)]" />
                  {t.compliance.registryTitle}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t.compliance.registrySub}
                </p>
              </div>
              <button
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[var(--accent-indigo)] text-white hover:opacity-95 transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {t.compliance.exportBtn}
              </button>
            </div>

            {/* Zama FHEVM Measured HCU Performance */}
            <div className="mt-4">
              <div className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-2 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[var(--accent-indigo)]" />
                {locale === "zh" ? "Zama FHEVM 单笔交易 HCU 实测预算" : "Verified Zama FHEVM Single-Tx HCU Budgets"}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {HCU_BENCHMARKS.map((m) => (
                  <div key={m.labelEn} className="surface-elevated p-3">
                    <div className="text-[11px] font-medium text-[var(--text-primary)] truncate">
                      {locale === "zh" ? m.labelZh : m.labelEn}
                    </div>
                    <div className="mt-1.5 text-sm font-semibold font-mono-num text-[var(--accent-emerald)]">
                      {(m.txHcu / 1_000_000).toFixed(2)}M
                      <span className="text-[10px] font-normal text-[var(--text-muted)]"> / 20M</span>
                    </div>
                    <div className="text-[10px] font-mono-num text-[var(--text-muted)] mt-0.5">
                      Depth {(m.depthHcu / 1_000_000).toFixed(2)}M / 5M
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Deployed Contracts & Zama Infrastructure */}
            {manifest && (
              <div className="mt-4 space-y-2 text-xs">
                <div className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                  {locale === "zh" ? "已验证链上合约（Chain 97）" : "Verified Contracts (BNB Testnet 97)"}
                </div>
                {(
                  [
                    ["CipherLend V2", manifest.contracts.cipherLend, manifest.runtimeBytecodeSha256.cipherLend],
                    ["ConfidentialWBNB (cWBNB)", manifest.contracts.confidentialWbnb, manifest.runtimeBytecodeSha256.confidentialWbnb],
                    ["Official cUSDCMock", manifest.zamaProtocol.officialCUsdcMock, "Zama Official ERC-7984 Wrapper"],
                    ["Zama ACL / KMS Verifier", manifest.zamaProtocol.kmsVerifier, `Protocol ID #${manifest.zamaProtocol.protocolId}`],
                  ] as const
                ).map(([name, addr, meta]) => (
                  <div key={name} className="surface-elevated p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[var(--text-primary)]">{name}</span>
                      <div className="flex items-center gap-1.5 font-mono-num text-[11px]">
                        <span>{shortAddress(addr, 8, 6)}</span>
                        <button
                          onClick={() => copyAddr(name, addr)}
                          className="p-1 rounded hover:bg-[var(--bg-canvas)] text-[var(--text-muted)] cursor-pointer"
                          title={t.common.copy}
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
                          className="p-1 rounded hover:bg-[var(--bg-canvas)] text-[var(--accent-emerald)]"
                          title={t.common.viewExplorer}
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                    <div className="mt-1 font-mono-num text-[10px] text-[var(--text-muted)] truncate">
                      {meta.length === 64 ? `sha256: ${meta}` : meta}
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
                ? "验证说明：已通过 20 项 Foundry FHEVM 抗攻击测试与 BNB 测试网实盘验证，尚未经过第三方安全公司审计，仅限测试网演示使用。"
                : "Testnet Disclosure: Verified via 20 Foundry FHEVM adversarial tests & live BNB Testnet execution. Not externally third-party audited — testnet demonstration only."}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
