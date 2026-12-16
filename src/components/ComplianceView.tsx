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
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string; txHash?: string } | null>(null);

  const activeAuditor = position?.position.authorizedAuditor || ZERO_ADDR;
  const hasAuditor = activeAuditor !== ZERO_ADDR;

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
            auditorAddress: mode === "grant" ? targetAddr : undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok || data.ok === false) throw new Error(data.error || "ACL update failed");
        setMsg({
          type: "ok",
          text:
            mode === "grant"
              ? locale === "zh"
                ? "已向合规审计员授予只读密文 ACL 权限。"
                : "Selective read-only auditor ACL granted on BSC Testnet."
              : locale === "zh"
              ? "已撤销审计员权限并通过同态 +0 立即轮换当前抵押品与债务句柄！"
              : "Auditor revoked and active ciphertext handles rotated immediately via homomorphic +0!",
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
          text: mode === "grant" ? "Auditor ACL granted!" : "Auditor revoked & active handles rotated!",
          txHash,
        });
      }
      await onRefreshAll();
    } catch (err) {
      setMsg({
        type: "err",
        text: err instanceof Error ? err.message : "ACL update failed",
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
      privacyDisclosures: {
        encryptedOnChain: [
          "Borrower collateral (euint64)",
          "Borrower debt (euint64)",
          "LP deposits & pool aggregate totals (euint64)",
          "ERC-7984 transfer amounts & balances",
        ],
        publicOrObservable: [
          "Caller wallet addresses and transaction timestamps",
          "Function selectors and gas usage",
          "1-bit isUnderwater boolean when liquidation check is requested",
          "Historical ciphertext handles observed by a revoked auditor prior to revocation",
        ],
      },
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cipherlend-bsc-testnet-proof-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const boundaryRows = [
    {
      item: locale === "zh" ? "抵押品与债务余额" : "Collateral & Debt Balances",
      state: locale === "zh" ? "全链加密 (euint64)" : "Fully Encrypted (euint64)",
      who: locale === "zh" ? "仅借款人 & 授权合规审计员" : "Borrower & Permitted Auditor only",
      tone: "emerald",
    },
    {
      item: locale === "zh" ? "池子聚合 TVL / 总债务" : "Pool Aggregate TVL / Total Debt",
      state: locale === "zh" ? "仅合约可读 (allowThis)" : "Contract-Private (allowThis)",
      who: locale === "zh" ? "外部无人可解密（防聚合差分推断）" : "No external party (anti-diff defense)",
      tone: "emerald",
    },
    {
      item: locale === "zh" ? "清算触发判定" : "Liquidation Eligibility",
      state: locale === "zh" ? "仅公开 1-Bit (ebool)" : "1-Bit Public Decrypt (ebool)",
      who: locale === "zh" ? "触发检查时仅暴露是否穿仓，不暴露仓位大小" : "Boolean only upon check; 0 balance bits leaked",
      tone: "indigo",
    },
    {
      item: locale === "zh" ? "链上元数据与历史句柄" : "Tx Metadata & Historical Handles",
      state: locale === "zh" ? "公链可见 / 需诚实披露" : "Public / Honest Disclosure",
      who:
        locale === "zh"
          ? "地址、时间戳与撤销前已被审计员抓取的旧句柄仍可观测；撤销会立刻轮换当前句柄"
          : "Addresses, tx timing, and pre-revocation handles remain observable; revoke rotates current handles",
      tone: "gold",
    },
  ];

  const manifest = protocol?.manifest;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Selective Auditor ACL & Honest Privacy Boundary Matrix */}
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
                className={`text-[11px] font-medium px-2 py-0.5 rounded shrink-0 ${
                  hasAuditor
                    ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
                    : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                }`}
              >
                {hasAuditor ? (locale === "zh" ? "已授权审计员" : "Auditor Active") : (locale === "zh" ? "未授权" : "No Auditor")}
              </span>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="surface-elevated p-3 flex items-center justify-between">
                <span className="text-[var(--text-muted)]">
                  {locale === "zh" ? "当前链上授权审计地址" : "Active On-Chain Auditor"}
                </span>
                <span className="font-mono-num text-[var(--text-primary)]">
                  {hasAuditor ? shortAddress(activeAuditor, 8, 6) : "0x0000…0000 (None)"}
                </span>
              </div>

              <div>
                <label className="text-[11px] text-[var(--text-muted)] block mb-1.5">
                  {t.compliance.auditorInput}
                </label>
                <input
                  type="text"
                  value={walletMode === "demo" ? defaultAuditor : auditorInput}
                  disabled={walletMode === "demo"}
                  onChange={(e) => setAuditorInput(e.target.value)}
                  placeholder="0x..."
                  className="input-field w-full px-3 py-2.5 font-mono-num text-xs disabled:opacity-70"
                />
                {walletMode === "demo" && (
                  <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                    {locale === "zh"
                      ? "演示模式锁定至测试网指定合规审计员地址；连接 MetaMask 可自定义任意审计员地址。"
                      : "Demo Mode locks ACL to the designated testnet compliance auditor; connect MetaMask to specify any custom auditor."}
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
                {t.compliance.boundaryTitle}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {t.compliance.boundarySub}
              </p>
            </div>
            <div className="mt-3 space-y-2.5 text-xs">
              {boundaryRows.map((row) => (
                <div key={row.item} className="surface-elevated p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--text-primary)]">{row.item}</span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded shrink-0 ${
                        row.tone === "emerald"
                          ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
                          : row.tone === "indigo"
                          ? "bg-[var(--accent-indigo-soft)] text-[var(--accent-indigo)]"
                          : "bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]"
                      }`}
                    >
                      {row.state}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-1 leading-relaxed">
                    {row.who}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Verified Deployment Manifest & Proof Export */}
        <div className="xl:col-span-6 surface-card p-5 flex flex-col justify-between">
          <div>
            <div className="pb-4 border-b border-[var(--border-subtle)] flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <FileCheck2 className="w-4 h-4 text-[var(--accent-indigo)]" />
                  {t.compliance.manifestTitle}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t.compliance.manifestSub}
                </p>
              </div>
              <button
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--accent-indigo)] text-white hover:opacity-95 transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {t.compliance.exportJson}
              </button>
            </div>

            {manifest ? (
              <div className="mt-4 space-y-4 text-xs">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold mb-2">
                    {locale === "zh" ? "合约地址与运行时字节码 SHA-256" : "Deployed Contracts & Runtime Bytecode SHA-256"}
                  </div>
                  <div className="space-y-2">
                    {(
                      [
                        ["CipherLend", manifest.contracts.cipherLend, manifest.runtimeBytecodeSha256.cipherLend],
                        ["ConfidentialWBNB", manifest.contracts.confidentialWbnb, manifest.runtimeBytecodeSha256.confidentialWbnb],
                        ["MockWBNB", manifest.contracts.mockWbnb, manifest.runtimeBytecodeSha256.mockWbnb],
                      ] as const
                    ).map(([name, addr, hash]) => (
                      <div key={name} className="surface-elevated p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--text-primary)]">{name}</span>
                          <a
                            href={addressUrl(addr)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono-num text-[11px] text-[var(--accent-emerald)] hover:underline"
                          >
                            {shortAddress(addr, 8, 6)}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                        <div className="mt-1 font-mono-num text-[10px] text-[var(--text-muted)] truncate">
                          sha256: {hash}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold mb-2">
                    {locale === "zh" ? "端到端链上验证交易哈希" : "End-to-End Verified BSC Testnet Transactions"}
                  </div>
                  <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] overflow-hidden">
                    {Object.entries(manifest.transactions).map(([label, hash]) => (
                      <div
                        key={label}
                        className="px-3 py-2 flex items-center justify-between bg-[var(--bg-elevated)]/40 text-[11px]"
                      >
                        <span className="text-[var(--text-secondary)] font-medium">{label}</span>
                        <a
                          href={txUrl(hash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono-num text-[var(--accent-emerald)] hover:underline"
                        >
                          {shortAddress(hash, 8, 6)}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                {locale === "zh"
                  ? "合约部署至 BSC 测试网后，完整字节码指纹与 BscScan 交易存证将自动展示。"
                  : "Complete bytecode fingerprints and BscScan receipts will populate immediately after BSC Testnet deployment."}
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <ShieldCheck className="w-4 h-4 text-[var(--accent-emerald)] shrink-0" />
            <span>
              {locale === "zh"
                ? "测试网验证声明：本合约已通过 20 项 Foundry FHEVM 抗攻击测试及 BSC 测试网实盘验证，尚未经过第三方外部安全公司审计，仅限测试网演示使用。"
                : "Honest Security Notice: Verified via 20 Foundry FHEVM adversarial tests & live BSC Testnet execution. Not externally third-party audited — testnet demonstration only."}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
