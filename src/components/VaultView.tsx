"use client";

import React, { useMemo, useState } from "react";
import {
  Lock,
  Unlock,
  ShieldCheck,
  ShieldAlert,
  Loader2,
  ExternalLink,
  CheckCircle2,
  Droplets,
  Info,
} from "lucide-react";
import type {
  DecryptedVaultState,
  Locale,
  PositionApiResponse,
  ProtocolApiResponse,
  WalletMode,
} from "@/lib/types";
import { DICT } from "@/lib/i18n";
import {
  computeRiskSummary,
  formatUnits6,
  formatUsd6,
  parseUnits6,
  shortAddress,
} from "@/lib/math";
import { txUrl } from "@/lib/explorer";
import {
  walletDecryptHandles,
  walletExecuteEncryptedAction,
  walletMintAndWrap,
} from "@/lib/browser-zama";
import { TokenBadge } from "./BrandAssets";

interface VaultViewProps {
  locale: Locale;
  protocol: ProtocolApiResponse | null;
  position: PositionApiResponse | null;
  walletMode: WalletMode;
  connectedAddress: `0x${string}` | null;
  decrypted: DecryptedVaultState | null;
  onSetDecrypted: (v: DecryptedVaultState | null) => void;
  onRefreshAll: () => Promise<void>;
}

type ActionTab = "depositCollateral" | "borrow" | "repay" | "withdrawCollateral" | "faucet";

export default function VaultView({
  locale,
  protocol,
  position,
  walletMode,
  connectedAddress,
  decrypted,
  onSetDecrypted,
  onRefreshAll,
}: VaultViewProps) {
  const t = DICT[locale];
  const [actionTab, setActionTab] = useState<ActionTab>("borrow");
  const [amountInput, setAmountInput] = useState<string>("250");
  const [busy, setBusy] = useState(false);
  const [decryptBusy, setDecryptBusy] = useState<"borrower" | "auditor" | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string; txHash?: string } | null>(null);

  const live = protocol?.liveState;
  const priceUsd6 = BigInt(live?.collateralPriceUsd6 || "600000000");
  const maxLtvBps = live?.maxLtvBps || 7500;
  const liqThreshBps = live?.liquidationThresholdBps || 8250;

  const parsedRaw = useMemo(() => parseUnits6(amountInput), [amountInput]);

  const currentRisk = useMemo(() => {
    if (!decrypted) return null;
    return computeRiskSummary({
      collateralRaw: decrypted.collateralRaw,
      debtRaw: decrypted.debtRaw,
      priceUsd6,
      maxLtvBps,
      liquidationThresholdBps: liqThreshBps,
    });
  }, [decrypted, priceUsd6, maxLtvBps, liqThreshBps]);

  const projectedRisk = useMemo(() => {
    if (!decrypted || !parsedRaw || actionTab === "faucet") return null;
    let nextCol = decrypted.collateralRaw;
    let nextDebt = decrypted.debtRaw;
    if (actionTab === "depositCollateral") nextCol += parsedRaw;
    if (actionTab === "withdrawCollateral") {
      nextCol = parsedRaw <= nextCol ? nextCol - parsedRaw : 0n;
    }
    if (actionTab === "borrow") nextDebt += parsedRaw;
    if (actionTab === "repay") {
      nextDebt = parsedRaw <= nextDebt ? nextDebt - parsedRaw : 0n;
    }
    return computeRiskSummary({
      collateralRaw: nextCol,
      debtRaw: nextDebt,
      priceUsd6,
      maxLtvBps,
      liquidationThresholdBps: liqThreshBps,
    });
  }, [decrypted, parsedRaw, actionTab, priceUsd6, maxLtvBps, liqThreshBps]);

  const willTriggerBranchlessZero = useMemo(() => {
    if (!decrypted || !parsedRaw || !projectedRisk) return false;
    if (actionTab === "borrow") return projectedRisk.ltvBps > maxLtvBps;
    if (actionTab === "withdrawCollateral") {
      return parsedRaw > decrypted.collateralRaw || projectedRisk.ltvBps > maxLtvBps;
    }
    return false;
  }, [decrypted, parsedRaw, projectedRisk, actionTab, maxLtvBps]);

  const handleDecrypt = async (role: "borrower" | "auditor") => {
    setDecryptBusy(role);
    setStatusMsg(null);
    try {
      if (walletMode === "demo") {
        const res = await fetch("/api/demo/decrypt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Decryption failed");
        onSetDecrypted({
          collateralRaw: BigInt(data.decrypted.collateralRaw),
          debtRaw: BigInt(data.decrypted.debtRaw),
          walletCWbnbRaw:
            data.decrypted.walletCWbnbRaw !== null ? BigInt(data.decrypted.walletCWbnbRaw) : null,
          walletCUsdcRaw:
            data.decrypted.walletCUsdcRaw !== null ? BigInt(data.decrypted.walletCUsdcRaw) : null,
          role,
          decryptedAt: Date.now(),
        });
      } else {
        if (!connectedAddress || !protocol?.addresses || !position) {
          throw new Error("Connect MetaMask on BNB Testnet first.");
        }
        const items: Array<{ encryptedValue: `0x${string}`; contractAddress: `0x${string}` }> = [
          { encryptedValue: position.position.collateralHandle, contractAddress: protocol.addresses.cipherLend },
          { encryptedValue: position.position.debtHandle, contractAddress: protocol.addresses.cipherLend },
          { encryptedValue: position.walletBalances.cWbnbHandle, contractAddress: protocol.addresses.confidentialWbnb },
          { encryptedValue: position.walletBalances.cUsdcHandle, contractAddress: protocol.addresses.officialCUsdcMock },
        ];
        const out = await walletDecryptHandles({ account: connectedAddress, items });
        onSetDecrypted({
          collateralRaw: out[position.position.collateralHandle] ?? 0n,
          debtRaw: out[position.position.debtHandle] ?? 0n,
          walletCWbnbRaw: out[position.walletBalances.cWbnbHandle] ?? 0n,
          walletCUsdcRaw: out[position.walletBalances.cUsdcHandle] ?? 0n,
          role: "borrower",
          decryptedAt: Date.now(),
        });
      }
    } catch (err) {
      setStatusMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Decryption failed",
      });
    } finally {
      setDecryptBusy(null);
    }
  };

  const handleSubmitAction = async () => {
    if (!parsedRaw || parsedRaw <= 0n) {
      setStatusMsg({ type: "err", text: locale === "zh" ? "请输入大于 0 的有效数量" : "Enter a valid positive amount." });
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      if (walletMode === "demo") {
        const res = await fetch("/api/demo/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: actionTab, amountRaw: parsedRaw.toString() }),
        });
        const data = await res.json();
        if (!res.ok || data.ok === false) throw new Error(data.error || "Transaction failed");
        setStatusMsg({
          type: "ok",
          text: willTriggerBranchlessZero
            ? locale === "zh"
              ? "交易已确认。因超出 75% 上限，协议已静默按密文 0 结算以防止探测，可重新解密核验。"
              : "Transaction confirmed. Over-limit request silently settled as encrypted 0 to block balance probing."
            : locale === "zh"
            ? "加密交易已在 BNB 测试网确认，点击右侧可刷新最新解密余额。"
            : "Confidential transaction confirmed on BNB Testnet. Refresh decryption to inspect updated balances.",
          txHash: data.txHash,
        });
      } else {
        if (!connectedAddress || !protocol?.addresses) {
          throw new Error("Connect MetaMask on BNB Testnet first.");
        }
        const txHash = await walletExecuteEncryptedAction({
          account: connectedAddress,
          cipherLend: protocol.addresses.cipherLend,
          action: actionTab as "depositCollateral" | "withdrawCollateral" | "borrow" | "repay",
          amountRaw: parsedRaw,
        });
        setStatusMsg({
          type: "ok",
          text: locale === "zh" ? "钱包加密交易已在 BNB 测试网确认。" : "Encrypted transaction confirmed on BNB Testnet.",
          txHash,
        });
      }
      await onRefreshAll();
    } catch (err) {
      setStatusMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Transaction failed",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFaucetWrap = async (asset: "cWBNB" | "cUSDC") => {
    if (walletMode !== "metamask" || !connectedAddress || !protocol?.addresses) {
      setStatusMsg({
        type: "err",
        text:
          locale === "zh"
            ? "体验金库已内置测试余额；连接个人 MetaMask 后可一键领取测试币并封装。"
            : "Sandbox Vault is already funded. Connect MetaMask to mint and wrap test tokens for your own wallet.",
      });
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const txHash = await walletMintAndWrap({
        account: connectedAddress,
        underlyingToken:
          asset === "cWBNB" ? protocol.addresses.mockWbnb : protocol.addresses.officialUsdcMock,
        wrapperToken:
          asset === "cWBNB" ? protocol.addresses.confidentialWbnb : protocol.addresses.officialCUsdcMock,
        cipherLend: protocol.addresses.cipherLend,
        amountRaw: asset === "cWBNB" ? 10_000_000n : 2_000_000_000n,
      });
      setStatusMsg({
        type: "ok",
        text:
          asset === "cWBNB"
            ? locale === "zh"
              ? "已领取并封装 10.00 cWBNB，授权已完成。"
              : "Minted & wrapped 10.00 cWBNB with vault permissions ready."
            : locale === "zh"
            ? "已领取并封装 2,000.00 cUSDC，授权已完成。"
            : "Minted & wrapped 2,000.00 cUSDC with vault permissions ready.",
        txHash,
      });
      await onRefreshAll();
    } catch (err) {
      setStatusMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Mint & wrap failed",
      });
    } finally {
      setBusy(false);
    }
  };

  const isCollateralTab = actionTab === "depositCollateral" || actionTab === "withdrawCollateral";
  const unitSymbol: "cWBNB" | "cUSDC" = isCollateralTab ? "cWBNB" : "cUSDC";

  const presets =
    actionTab === "depositCollateral"
      ? [
          { label: "0.5 cWBNB", val: "0.5" },
          { label: "1.0 cWBNB", val: "1" },
          { label: "2.0 cWBNB", val: "2" },
        ]
      : actionTab === "withdrawCollateral"
      ? [
          { label: "0.25 cWBNB", val: "0.25" },
          { label: "0.5 cWBNB", val: "0.5" },
          { label: locale === "zh" ? "超限演示 (8)" : "Over-LTV Test (8)", val: "8" },
        ]
      : actionTab === "borrow"
      ? [
          { label: "100 cUSDC", val: "100" },
          { label: "250 cUSDC", val: "250" },
          { label: locale === "zh" ? "超限演示 (5,000)" : "Over-LTV Test (5,000)", val: "5000" },
        ]
      : [
          { label: "100 cUSDC", val: "100" },
          { label: "500 cUSDC", val: "500" },
          { label: "1,500 cUSDC", val: "1500" },
        ];

  const ltvPct = currentRisk ? Math.min(100, currentRisk.ltvBps / 100) : 0;

  return (
    <div className="space-y-5">
      {/* Subtle Context Strip */}
      <div className="surface-card px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 text-[var(--text-secondary)]">
          <Info className="w-4 h-4 text-[var(--accent-emerald)] shrink-0" />
          <span>{walletMode === "demo" ? t.vault.bannerSandbox : t.vault.bannerWallet}</span>
        </div>
        {position && (
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono-num text-[11px] px-2.5 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
              {shortAddress(position.address)}
            </span>
            <span
              className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full ${
                position.operators.cWbnbApproved && position.operators.cUsdcApproved
                  ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
                  : "bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]"
              }`}
            >
              {position.operators.cWbnbApproved && position.operators.cUsdcApproved
                ? t.vault.readyBadge
                : t.vault.approvalNeeded}
            </span>
          </div>
        )}
      </div>

      {/* Main 2-Column Matched-Height Desk */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Vault Action Desk */}
        <div className="xl:col-span-6 surface-card p-5 flex flex-col justify-between">
          <div>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1 p-1 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              {(
                [
                  ["depositCollateral", t.vault.deposit],
                  ["borrow", t.vault.borrow],
                  ["repay", t.vault.repay],
                  ["withdrawCollateral", t.vault.withdraw],
                  ["faucet", t.vault.faucet],
                ] as Array<[ActionTab, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => {
                    setActionTab(key);
                    setStatusMsg(null);
                    if (key === "depositCollateral") setAmountInput("0.5");
                    else if (key === "withdrawCollateral") setAmountInput("0.25");
                    else if (key === "borrow") setAmountInput("250");
                    else if (key === "repay") setAmountInput("250");
                  }}
                  className={`px-2 py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
                    actionTab === key
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-sm border border-[var(--border-strong)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {actionTab === "faucet" ? (
              <div className="mt-5 space-y-4">
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {locale === "zh"
                    ? "为个人 MetaMask 钱包一键领取 BNB 测试网资产并封装为机密 ERC-7984 代币，同时自动完成金库授权。"
                    : "Mint BNB Testnet assets and wrap them 1:1 into confidential ERC-7984 balances for your connected MetaMask wallet."}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="surface-elevated p-4 flex flex-col justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <TokenBadge symbol="cWBNB" size={28} />
                      <div>
                        <div className="text-xs font-semibold">10.00 cWBNB</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {locale === "zh" ? "隐私抵押资产" : "Shielded collateral"}
                        </div>
                      </div>
                    </div>
                    <button
                      disabled={busy || walletMode !== "metamask"}
                      onClick={() => handleFaucetWrap("cWBNB")}
                      className="w-full py-2 rounded-lg text-xs font-semibold bg-[var(--accent-gold)] text-black hover:opacity-90 disabled:opacity-40 transition cursor-pointer inline-flex items-center justify-center gap-1.5"
                    >
                      <Droplets className="w-3.5 h-3.5" />
                      {locale === "zh" ? "领取并封装 cWBNB" : "Get 10 cWBNB"}
                    </button>
                  </div>

                  <div className="surface-elevated p-4 flex flex-col justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <TokenBadge symbol="cUSDC" size={28} />
                      <div>
                        <div className="text-xs font-semibold">2,000 cUSDC</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {locale === "zh" ? "隐私借贷稳定币" : "Confidential stablecoin"}
                        </div>
                      </div>
                    </div>
                    <button
                      disabled={busy || walletMode !== "metamask"}
                      onClick={() => handleFaucetWrap("cUSDC")}
                      className="w-full py-2 rounded-lg text-xs font-semibold bg-[var(--accent-emerald)] text-black hover:opacity-90 disabled:opacity-40 transition cursor-pointer inline-flex items-center justify-center gap-1.5"
                    >
                      <Droplets className="w-3.5 h-3.5" />
                      {locale === "zh" ? "领取并封装 cUSDC" : "Get 2,000 cUSDC"}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                <div>
                  <div className="flex items-center justify-between text-xs mb-2">
                    <label className="font-medium text-[var(--text-secondary)]">
                      {t.vault.amountLabel}
                    </label>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {locale === "zh" ? "端到端密文传输" : "End-to-end encrypted"}
                    </span>
                  </div>

                  <div className="relative flex items-center">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder="0.00"
                      className="input-field w-full px-4 py-3.5 pr-28 text-xl font-mono-num font-semibold"
                    />
                    <div className="absolute right-3 flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                      <TokenBadge symbol={unitSymbol} size={18} />
                      <span className="text-xs font-semibold">{unitSymbol}</span>
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {presets.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => setAmountInput(p.val)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {decrypted && projectedRisk ? (
                  <div
                    className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                      willTriggerBranchlessZero
                        ? "bg-[var(--accent-gold-soft)] border-[var(--accent-gold)]/35"
                        : "bg-[var(--accent-emerald-soft)] border-[var(--accent-emerald)]/30"
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {willTriggerBranchlessZero ? (
                        <ShieldAlert className="w-4 h-4 text-[var(--accent-gold)] shrink-0 mt-0.5" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 text-[var(--accent-emerald)] shrink-0 mt-0.5" />
                      )}
                      <span className="leading-relaxed">
                        {willTriggerBranchlessZero ? t.vault.overLtvNotice : t.vault.withinLtvNotice}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 pt-1 font-mono-num text-[11px] text-[var(--text-secondary)]">
                      <span>
                        {locale === "zh" ? "预计质押率：" : "Projected LTV: "}
                        <strong className="text-[var(--text-primary)]">
                          {(projectedRisk.ltvBps / 100).toFixed(2)}%
                        </strong>
                      </span>
                      <span>
                        {locale === "zh" ? "预计健康因子：" : "Projected HF: "}
                        <strong className="text-[var(--text-primary)]">
                          {projectedRisk.healthFactor === null
                            ? "∞"
                            : projectedRisk.healthFactor.toFixed(2)}
                        </strong>
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="surface-elevated p-3.5 text-xs text-[var(--text-secondary)] flex items-center gap-2.5">
                    <Lock className="w-4 h-4 text-[var(--accent-indigo)] shrink-0" />
                    <span>
                      {locale === "zh"
                        ? "金额将在本地加密后上链；在右侧解锁当前仓位即可实时预览预计质押率。"
                        : "Amounts are encrypted locally before broadcast. Reveal your position on the right to preview projected LTV."}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="mt-5 pt-4 border-t border-[var(--border-subtle)] space-y-3">
            {actionTab !== "faucet" && (
              <button
                disabled={busy || !protocol?.deployed}
                onClick={handleSubmitAction}
                className="w-full py-3 px-4 rounded-xl text-xs font-semibold bg-[var(--accent-emerald)] text-black hover:opacity-95 disabled:opacity-40 transition flex items-center justify-center gap-2 cursor-pointer"
              >
                {busy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {locale === "zh" ? "加密并确认链上交易..." : "Encrypting & Confirming..."}
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" />
                    {t.vault.submitAction}
                  </>
                )}
              </button>
            )}

            {statusMsg && (
              <div
                className={`p-3 rounded-xl text-xs flex flex-col gap-1.5 border ${
                  statusMsg.type === "ok"
                    ? "bg-[var(--accent-emerald-soft)] border-[var(--accent-emerald)]/35"
                    : "bg-[var(--accent-danger-soft)] border-[var(--accent-danger)]/35"
                }`}
              >
                <div className="flex items-start gap-2">
                  {statusMsg.type === "ok" ? (
                    <CheckCircle2 className="w-4 h-4 text-[var(--accent-emerald)] shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-[var(--accent-danger)] shrink-0 mt-0.5" />
                  )}
                  <span>{statusMsg.text}</span>
                </div>
                {statusMsg.txHash && (
                  <a
                    href={txUrl(statusMsg.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono-num text-[11px] text-[var(--accent-emerald)] hover:underline ml-6"
                  >
                    BscScan: {shortAddress(statusMsg.txHash, 10, 8)}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Your Shielded Position */}
        <div className="xl:col-span-6 surface-card p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
              <div>
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  {decrypted ? (
                    <Unlock className="w-4 h-4 text-[var(--accent-emerald)]" />
                  ) : (
                    <Lock className="w-4 h-4 text-[var(--accent-gold)]" />
                  )}
                  {t.vault.positionTitle}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t.vault.positionSub}
                </p>
              </div>
              <span
                className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full shrink-0 ${
                  decrypted
                    ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
                    : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                }`}
              >
                {decrypted
                  ? decrypted.role === "auditor"
                    ? locale === "zh"
                      ? "审计只读"
                      : "Auditor View"
                    : locale === "zh"
                    ? "已解密"
                    : "Unlocked"
                  : t.common.shielded}
              </span>
            </div>

            {/* 4 Key Position Metrics */}
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="surface-elevated p-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--text-muted)]">{t.vault.collateralLabel}</span>
                  <TokenBadge symbol="cWBNB" size={20} />
                </div>
                <div className="mt-2 text-lg font-semibold font-mono-num">
                  {decrypted ? `${formatUnits6(decrypted.collateralRaw, 2)} cWBNB` : "•••• cWBNB"}
                </div>
                <div className="text-[11px] font-mono-num text-[var(--text-secondary)] mt-0.5">
                  {currentRisk ? formatUsd6(currentRisk.collateralUsd6, 2) : t.common.shielded}
                </div>
              </div>

              <div className="surface-elevated p-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--text-muted)]">{t.vault.debtLabel}</span>
                  <TokenBadge symbol="cUSDC" size={20} />
                </div>
                <div className="mt-2 text-lg font-semibold font-mono-num">
                  {decrypted ? `${formatUnits6(decrypted.debtRaw, 2)} cUSDC` : "•••• cUSDC"}
                </div>
                <div className="text-[11px] font-mono-num text-[var(--text-secondary)] mt-0.5">
                  {currentRisk
                    ? `${locale === "zh" ? "剩余可借" : "Avail"} ${formatUsd6(currentRisk.availableToBorrowUsd6, 2)}`
                    : t.common.shielded}
                </div>
              </div>

              <div className="surface-elevated p-4">
                <div className="text-[11px] text-[var(--text-muted)]">{t.vault.healthLabel}</div>
                <div
                  className={`mt-2 text-lg font-semibold font-mono-num ${
                    !currentRisk
                      ? ""
                      : currentRisk.status === "underwater"
                      ? "text-[var(--accent-danger)]"
                      : currentRisk.status === "warning"
                      ? "text-[var(--accent-gold)]"
                      : "text-[var(--accent-emerald)]"
                  }`}
                >
                  {!currentRisk
                    ? "••••"
                    : currentRisk.healthFactor === null
                    ? "∞"
                    : currentRisk.healthFactor.toFixed(2)}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                  {!currentRisk
                    ? locale === "zh"
                      ? "点击下方按钮解锁"
                      : "Sign to reveal"
                    : currentRisk.status === "underwater"
                    ? locale === "zh"
                      ? "高于清算线"
                      : "At liquidation risk"
                    : locale === "zh"
                    ? "健康安全区间"
                    : "Healthy buffer"}
                </div>
              </div>

              <div className="surface-elevated p-4">
                <div className="text-[11px] text-[var(--text-muted)]">{t.vault.liqPriceLabel}</div>
                <div className="mt-2 text-lg font-semibold font-mono-num text-[var(--accent-gold)]">
                  {!currentRisk
                    ? "$••••"
                    : currentRisk.liquidationPriceUsd6 === null
                    ? "—"
                    : formatUsd6(currentRisk.liquidationPriceUsd6, 2)}
                </div>
                <div className="text-[10px] text-[var(--text-muted)] mt-0.5 leading-snug">
                  {t.vault.liqPriceNote}
                </div>
              </div>
            </div>

            {/* LTV Bar */}
            <div className="mt-4 surface-elevated p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)] font-medium">{t.vault.ltvLabel}</span>
                <span className="font-mono-num font-semibold">
                  {currentRisk ? `${(currentRisk.ltvBps / 100).toFixed(2)}%` : t.common.shielded}
                </span>
              </div>
              <div className="relative mt-2.5 h-2.5 w-full rounded-full bg-[var(--bg-canvas)] overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${currentRisk ? Math.max(2, ltvPct) : 0}%`,
                    backgroundColor:
                      currentRisk?.status === "underwater"
                        ? "var(--accent-danger)"
                        : currentRisk?.status === "warning"
                        ? "var(--accent-gold)"
                        : "var(--accent-emerald)",
                  }}
                />
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-[var(--accent-gold)]"
                  style={{ left: `${maxLtvBps / 100}%` }}
                />
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-[var(--accent-danger)]"
                  style={{ left: `${liqThreshBps / 100}%` }}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono-num text-[var(--text-muted)]">
                <span>0%</span>
                <span className="text-[var(--accent-gold)]">
                  {locale === "zh" ? "可借上限" : "Cap"} {(maxLtvBps / 100).toFixed(1)}%
                </span>
                <span className="text-[var(--accent-danger)]">
                  {locale === "zh" ? "清算线" : "Liq"} {(liqThreshBps / 100).toFixed(1)}%
                </span>
                <span>100%</span>
              </div>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              disabled={decryptBusy !== null || !protocol?.deployed}
              onClick={() => handleDecrypt("borrower")}
              className="py-2.5 px-3 rounded-xl text-xs font-semibold bg-[var(--accent-indigo)] text-white hover:opacity-95 disabled:opacity-40 transition flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {decryptBusy === "borrower" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Unlock className="w-3.5 h-3.5 shrink-0" />
              )}
              {t.vault.revealOwner}
            </button>

            {walletMode === "demo" && (
              <button
                disabled={decryptBusy !== null || !protocol?.deployed}
                onClick={() => handleDecrypt("auditor")}
                className="py-2.5 px-3 rounded-xl text-xs font-semibold bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent-emerald)] disabled:opacity-40 transition flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                {decryptBusy === "auditor" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-emerald)] shrink-0" />
                )}
                {t.vault.revealAuditor}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
