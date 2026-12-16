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
  shortHandle,
} from "@/lib/math";
import { txUrl } from "@/lib/explorer";
import {
  walletDecryptHandles,
  walletExecuteEncryptedAction,
  walletMintAndWrap,
} from "@/lib/browser-zama";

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

  // Compute live risk summary from decrypted position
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

  // Compute projected risk for the typed action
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
          throw new Error("Connect MetaMask on BSC Testnet first.");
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
      setStatusMsg({ type: "err", text: locale === "zh" ? "请输入大于 0 的有效金额" : "Enter a valid positive amount." });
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
        if (!res.ok || data.ok === false) throw new Error(data.error || "Demo transaction failed");
        setStatusMsg({
          type: "ok",
          text:
            willTriggerBranchlessZero
              ? locale === "zh"
                ? "交易已上链确认！合约无分支拦截超限请求，静默按密文 0 结算（零信息泄漏）。请点击重新解密验证。"
                : "Confirmed on BSC Testnet! Branchless LTV guard settled as encrypted 0 (zero leak). Re-decrypt to verify."
              : locale === "zh"
              ? "FHE 密文交易已在 BSC 测试网确认，正在刷新链上句柄。"
              : "Encrypted transaction confirmed on BSC Testnet. Refreshing ciphertext handles.",
          txHash: data.txHash,
        });
      } else {
        if (!connectedAddress || !protocol?.addresses) {
          throw new Error("Connect MetaMask on BSC Testnet first.");
        }
        const txHash = await walletExecuteEncryptedAction({
          account: connectedAddress,
          cipherLend: protocol.addresses.cipherLend,
          action: actionTab as "depositCollateral" | "withdrawCollateral" | "borrow" | "repay",
          amountRaw: parsedRaw,
        });
        setStatusMsg({
          type: "ok",
          text:
            locale === "zh"
              ? "MetaMask FHE 加密交易已在 BSC 测试网确认！"
              : "MetaMask FHE encrypted transaction confirmed on BSC Testnet!",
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
            ? "领水与封装仅需在连接自己的 MetaMask 钱包时操作；演示金库已预置充足余额。"
            : "Faucet & Wrap is for connected MetaMask wallets; the Demo Vault is already pre-funded.",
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
              ? "成功铸造并封装 10.00 cWBNB，且已完成 ERC-7984 操作授权！"
              : "Minted & wrapped 10.00 cWBNB and approved CipherLend operator!"
            : locale === "zh"
            ? "成功铸造并封装 2,000.00 官方 cUSDCMock，且已完成操作授权！"
            : "Minted & wrapped 2,000.00 official cUSDCMock and approved CipherLend operator!",
        txHash,
      });
      await onRefreshAll();
    } catch (err) {
      setStatusMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Faucet & Wrap failed",
      });
    } finally {
      setBusy(false);
    }
  };

  const isCollateralTab = actionTab === "depositCollateral" || actionTab === "withdrawCollateral";
  const unitLabel = isCollateralTab ? "cWBNB" : "cUSDC";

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
          { label: locale === "zh" ? "超限测试 (8 cWBNB)" : "Over-LTV Probe (8)", val: "8" },
        ]
      : actionTab === "borrow"
      ? [
          { label: "100 cUSDC", val: "100" },
          { label: "250 cUSDC", val: "250" },
          { label: locale === "zh" ? "超限测试 (5,000)" : "Over-LTV Probe (5,000)", val: "5000" },
        ]
      : [
          { label: "100 cUSDC", val: "100" },
          { label: "500 cUSDC", val: "500" },
          { label: "1,500 cUSDC", val: "1500" },
        ];

  const ltvPct = currentRisk ? Math.min(100, currentRisk.ltvBps / 100) : 0;

  return (
    <div className="space-y-5">
      {/* Mode Info Bar */}
      <div className="surface-card px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 text-[var(--text-secondary)]">
          <Info className="w-4 h-4 text-[var(--accent-emerald)] shrink-0" />
          <span>{walletMode === "demo" ? t.vault.modeNoticeDemo : t.vault.modeNoticeMetaMask}</span>
        </div>
        {position && (
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono-num text-[11px] px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
              Vault: {shortAddress(position.address)}
            </span>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                position.operators.cWbnbApproved && position.operators.cUsdcApproved
                  ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
                  : "bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]"
              }`}
            >
              {position.operators.cWbnbApproved && position.operators.cUsdcApproved
                ? t.vault.operatorsOk
                : t.vault.operatorsMissing}
            </span>
          </div>
        )}
      </div>

      {/* Main 2-Column Matched-Height Desk */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Vault Action Terminal */}
        <div className="xl:col-span-6 surface-card p-5 flex flex-col justify-between">
          <div>
            {/* Action Selector Tabs */}
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 p-1 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)]">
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
                    ? "在 BSC 测试网一键铸造明文测试币并封装为 Zama ERC-7984 机密代币（同时自动授予 CipherLend 合约 Operator 权限）。"
                    : "One-click BSC Testnet faucet: mints underlying ERC-20 tokens, wraps 1:1 into Zama ERC-7984 confidential wrappers, and sets CipherLend operator approval."}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="surface-elevated p-4 flex flex-col justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold flex items-center gap-1.5">
                        <Droplets className="w-4 h-4 text-[var(--accent-gold)]" />
                        MockWBNB → cWBNB
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                        {locale === "zh" ? "铸造并封装 10.00 cWBNB 抵押品" : "Mint & wrap 10.00 cWBNB collateral"}
                      </p>
                    </div>
                    <button
                      disabled={busy || walletMode !== "metamask"}
                      onClick={() => handleFaucetWrap("cWBNB")}
                      className="w-full py-2 rounded-lg text-xs font-semibold bg-[var(--accent-gold)] text-black hover:opacity-90 disabled:opacity-40 transition cursor-pointer"
                    >
                      {busy ? "..." : "Mint & Wrap 10 cWBNB"}
                    </button>
                  </div>

                  <div className="surface-elevated p-4 flex flex-col justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold flex items-center gap-1.5">
                        <Droplets className="w-4 h-4 text-[var(--accent-emerald)]" />
                        USDCMock → cUSDCMock
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                        {locale === "zh"
                          ? "铸造并封装 2,000 官方 cUSDCMock"
                          : "Mint & wrap 2,000 official cUSDCMock"}
                      </p>
                    </div>
                    <button
                      disabled={busy || walletMode !== "metamask"}
                      onClick={() => handleFaucetWrap("cUSDC")}
                      className="w-full py-2 rounded-lg text-xs font-semibold bg-[var(--accent-emerald)] text-black hover:opacity-90 disabled:opacity-40 transition cursor-pointer"
                    >
                      {busy ? "..." : "Mint & Wrap 2,000 cUSDC"}
                    </button>
                  </div>
                </div>

                {walletMode === "demo" && (
                  <div className="text-[11px] text-[var(--text-muted)] p-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                    {locale === "zh"
                      ? "提示：当前处于零钱包演示模式，演示金库已内置预充的 cWBNB 和 cUSDC，可直接切换回前 4 个操作标签体验真实链上 FHE 交易；若需用个人地址测试，请在右上角连接 MetaMask。"
                      : "Note: The Demo Vault is already pre-funded with cWBNB and cUSDCMock. Switch to Deposit/Borrow/Repay/Withdraw to run live BSC Testnet FHE transactions immediately, or connect MetaMask to mint for your own wallet."}
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <label className="font-medium text-[var(--text-secondary)]">
                      {t.vault.amountLabel}
                    </label>
                    <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                      {unitLabel} · euint64
                    </span>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder="0.00"
                      className="input-field w-full px-3.5 py-3 pr-20 text-lg font-mono-num font-semibold"
                    />
                    <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold px-2 py-1 rounded bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                      {unitLabel}
                    </span>
                  </div>

                  {/* Quick Presets */}
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {presets.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => setAmountInput(p.val)}
                        className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Live Solvency & Branchless Anti-Probing Pre-Check */}
                {decrypted && projectedRisk && (
                  <div
                    className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                      willTriggerBranchlessZero
                        ? "bg-[var(--accent-gold-soft)] border-[var(--accent-gold)]/40 text-[var(--text-primary)]"
                        : "bg-[var(--accent-emerald-soft)] border-[var(--accent-emerald)]/30 text-[var(--text-primary)]"
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {willTriggerBranchlessZero ? (
                        <ShieldAlert className="w-4 h-4 text-[var(--accent-gold)] shrink-0 mt-0.5" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 text-[var(--accent-emerald)] shrink-0 mt-0.5" />
                      )}
                      <span className="leading-relaxed">
                        {willTriggerBranchlessZero ? t.vault.branchlessWarning : t.vault.branchlessSafe}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 pt-1 font-mono-num text-[11px] text-[var(--text-secondary)]">
                      <span>
                        {locale === "zh" ? "预计 LTV:" : "Projected LTV:"}{" "}
                        <strong className="text-[var(--text-primary)]">
                          {(projectedRisk.ltvBps / 100).toFixed(2)}%
                        </strong>
                      </span>
                      <span>
                        {locale === "zh" ? "预计健康因子:" : "Projected HF:"}{" "}
                        <strong className="text-[var(--text-primary)]">
                          {projectedRisk.healthFactor === null
                            ? "∞"
                            : projectedRisk.healthFactor.toFixed(2)}
                        </strong>
                      </span>
                    </div>
                  </div>
                )}

                {!decrypted && (
                  <div className="surface-elevated p-3.5 text-xs text-[var(--text-secondary)] flex items-center gap-2">
                    <Lock className="w-4 h-4 text-[var(--accent-indigo)] shrink-0" />
                    <span>
                      {locale === "zh"
                        ? "输入金额将在提交前通过 Zama FHEVM SDK 加密为 euint64 密文 + ZK 输入证明。右侧可先解密查看当前私密 LTV。"
                        : "Amount is encrypted into an euint64 ciphertext + ZK inputProof via @zama-fhe/sdk before submission. Decrypt your vault on the right to preview projected LTV."}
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
                    {locale === "zh" ? "FHE 加密并等待 BSC 测试网确认..." : "Encrypting & Confirming on BSC Testnet..."}
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" />
                    {t.vault.executeBtn}
                  </>
                )}
              </button>
            )}

            {statusMsg && (
              <div
                className={`p-3 rounded-xl text-xs flex flex-col gap-1.5 border ${
                  statusMsg.type === "ok"
                    ? "bg-[var(--accent-emerald-soft)] border-[var(--accent-emerald)]/35 text-[var(--text-primary)]"
                    : "bg-[var(--accent-danger-soft)] border-[var(--accent-danger)]/35 text-[var(--text-primary)]"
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

        {/* Right: Private Position Health & EIP-712 Decryption Console */}
        <div className="xl:col-span-6 surface-card p-5 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
              <div>
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  {decrypted ? (
                    <Unlock className="w-4 h-4 text-[var(--accent-emerald)]" />
                  ) : (
                    <Lock className="w-4 h-4 text-[var(--accent-gold)]" />
                  )}
                  {t.vault.decryptTitle}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t.vault.decryptSub}
                </p>
              </div>
              <span className="font-mono-num text-[11px] px-2 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-muted)]">
                Nonce #{position?.position.positionNonce ?? 0}
              </span>
            </div>

            {/* Raw On-Chain Handles */}
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="surface-elevated p-3">
                <div className="text-[11px] text-[var(--text-muted)]">
                  {locale === "zh" ? "链上抵押品句柄 (euint64)" : "On-Chain Collateral Handle"}
                </div>
                <div className="mt-1 font-mono-num text-xs text-[var(--text-primary)] truncate">
                  {shortHandle(position?.position.collateralHandle || "")}
                </div>
              </div>
              <div className="surface-elevated p-3">
                <div className="text-[11px] text-[var(--text-muted)]">
                  {locale === "zh" ? "链上债务句柄 (euint64)" : "On-Chain Debt Handle"}
                </div>
                <div className="mt-1 font-mono-num text-xs text-[var(--text-primary)] truncate">
                  {shortHandle(position?.position.debtHandle || "")}
                </div>
              </div>
            </div>

            {/* Decrypted Metrics Grid */}
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="surface-elevated p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">{t.vault.collateralVal}</div>
                <div className="mt-1.5 text-lg font-semibold font-mono-num">
                  {decrypted ? `${formatUnits6(decrypted.collateralRaw, 4)} cWBNB` : "•••••• cWBNB"}
                </div>
                <div className="text-[11px] font-mono-num text-[var(--text-secondary)] mt-0.5">
                  {currentRisk ? formatUsd6(currentRisk.collateralUsd6, 2) : t.common.encrypted}
                </div>
              </div>

              <div className="surface-elevated p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">{t.vault.debtVal}</div>
                <div className="mt-1.5 text-lg font-semibold font-mono-num">
                  {decrypted ? `${formatUnits6(decrypted.debtRaw, 2)} cUSDC` : "•••••• cUSDC"}
                </div>
                <div className="text-[11px] font-mono-num text-[var(--text-secondary)] mt-0.5">
                  {currentRisk
                    ? `${locale === "zh" ? "可借额度" : "Avail:"} ${formatUsd6(currentRisk.availableToBorrowUsd6, 2)}`
                    : t.common.encrypted}
                </div>
              </div>

              <div className="surface-elevated p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">{t.vault.healthFactor}</div>
                <div
                  className={`mt-1.5 text-lg font-semibold font-mono-num ${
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
                    ? "∞ (Debt-Free)"
                    : currentRisk.healthFactor.toFixed(2)}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                  {decrypted
                    ? `${locale === "zh" ? "解密角色:" : "Role:"} ${decrypted.role.toUpperCase()}`
                    : locale === "zh"
                    ? "需要 EIP-712 签名许可"
                    : "Requires EIP-712 permit"}
                </div>
              </div>

              <div className="surface-elevated p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">{t.vault.liqPrice}</div>
                <div className="mt-1.5 text-lg font-semibold font-mono-num text-[var(--accent-gold)]">
                  {!currentRisk
                    ? "$••••"
                    : currentRisk.liquidationPriceUsd6 === null
                    ? "N/A"
                    : formatUsd6(currentRisk.liquidationPriceUsd6, 2)}
                </div>
                <div className="text-[10px] text-[var(--text-muted)] mt-0.5 leading-snug">
                  {t.vault.liqPriceHint}
                </div>
              </div>
            </div>

            {/* LTV Progress Bar */}
            <div className="mt-4 surface-elevated p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)] font-medium">{t.vault.ltvMeter}</span>
                <span className="font-mono-num font-semibold">
                  {currentRisk ? `${(currentRisk.ltvBps / 100).toFixed(2)}%` : "Encrypted"}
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
                {/* 75% Max LTV marker */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-[var(--accent-gold)]"
                  style={{ left: `${maxLtvBps / 100}%` }}
                  title="75% Max Borrow LTV"
                />
                {/* 82.5% Liq Threshold marker */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-[var(--accent-danger)]"
                  style={{ left: `${liqThreshBps / 100}%` }}
                  title="82.5% Liquidation Threshold"
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono-num text-[var(--text-muted)]">
                <span>0%</span>
                <span className="text-[var(--accent-gold)]">Max LTV {(maxLtvBps / 100).toFixed(1)}%</span>
                <span className="text-[var(--accent-danger)]">Liq {(liqThreshBps / 100).toFixed(1)}%</span>
                <span>100%</span>
              </div>
            </div>
          </div>

          {/* Decrypt Actions */}
          <div className="mt-5 pt-4 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              disabled={decryptBusy !== null || !protocol?.deployed}
              onClick={() => handleDecrypt("borrower")}
              className="py-2.5 px-3 rounded-xl text-[11px] font-semibold bg-[var(--accent-indigo)] text-white hover:opacity-95 disabled:opacity-40 transition flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {decryptBusy === "borrower" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Unlock className="w-3.5 h-3.5 shrink-0" />
              )}
              {t.vault.decryptBorrowerBtn}
            </button>

            {walletMode === "demo" && (
              <button
                disabled={decryptBusy !== null || !protocol?.deployed}
                onClick={() => handleDecrypt("auditor")}
                className="py-2.5 px-3 rounded-xl text-[11px] font-semibold bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent-emerald)] disabled:opacity-40 transition flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                {decryptBusy === "auditor" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-emerald)] shrink-0" />
                )}
                {t.vault.decryptAuditorBtn}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
