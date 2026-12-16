"use client";

import React, { useEffect, useState } from "react";
import { isAddress, zeroAddress, type Address } from "viem";
import {
  ShieldCheck,
  ShieldAlert,
  KeyRound,
  Loader2,
  ExternalLink,
  SlidersHorizontal,
  CheckCircle2,
  Lock,
} from "lucide-react";
import type { Locale, PositionApiResponse, ProtocolApiResponse, WalletMode } from "@/lib/types";
import { DICT } from "@/lib/i18n";
import {
  formatBalance,
  isPositionUnderwater,
  parseUnits6,
  shortAddress,
  shortHandle,
  simulateLiquidationMath,
} from "@/lib/math";
import { txUrl, ZERO_HANDLE } from "@/lib/explorer";
import { walletExecuteLiquidation, walletSimpleWrite } from "@/lib/browser-zama";

interface LiquidationViewProps {
  locale: Locale;
  protocol: ProtocolApiResponse | null;
  position: PositionApiResponse | null;
  walletMode: WalletMode;
  connectedAddress: `0x${string}` | null;
  onRefreshAll: () => Promise<void>;
}

function unixSeconds() {
  return Math.floor(Date.now() / 1000);
}

async function readTarget(address: Address, signal?: AbortSignal): Promise<PositionApiResponse> {
  const response = await fetch(`/api/position?address=${address}`, { cache: "no-store", signal });
  if (!response.ok) throw new Error("Vault lookup failed");
  const target: PositionApiResponse = await response.json();
  if (target.address.toLowerCase() !== address.toLowerCase()) throw new Error("Vault mismatch");
  return target;
}

function currentHandle(check: PositionApiResponse["liquidationCheck"] | undefined, epoch: number | undefined, now: number) {
  return check?.isActive && check.requestedAt > 0 && !check.executed && check.expiresAt >= now &&
    check.oracleEpoch === epoch && check.underwaterHandle !== ZERO_HANDLE
    ? check.underwaterHandle
    : null;
}

export default function LiquidationView({
  locale,
  protocol,
  position,
  walletMode,
  connectedAddress,
  onRefreshAll,
}: LiquidationViewProps) {
  const t = DICT[locale];
  const [stepBusy, setStepBusy] = useState<string | null>(null);
  const [targetInput, setTargetInput] = useState<string>("");
  const [maxRepayInput, setMaxRepayInput] = useState<string>("1000");
  const [customTarget, setCustomTarget] = useState<PositionApiResponse | null>(null);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [now, setNow] = useState(unixSeconds);
  const [proof, setProof] = useState<{
    borrower: Address;
    handle: string;
    isUnderwater: boolean;
    decryptionProof: `0x${string}`;
    proofBytes: number;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string; txHash?: string } | null>(null);

  const zh = locale === "zh";
  const demo = walletMode === "demo";
  const live = protocol?.liveState;
  const manifest = protocol?.manifest;
  const input = demo ? manifest?.demoParticipants.healthyVaultBorrower ?? "" : targetInput.trim();
  const borrower = isAddress(input) && input !== zeroAddress ? input : null;
  const candidate = demo ? position : customTarget;
  const target = candidate?.address.toLowerCase() === borrower?.toLowerCase() ? candidate : null;

  // A refresh from the app also reloads the selected third-party vault.
  useEffect(() => {
    if (demo || !borrower || !protocol?.deployed) return;
    const controller = new AbortController();
    setLookupFailed(false);
    readTarget(borrower, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setCustomTarget(data);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setCustomTarget(null);
        setLookupFailed(true);
      });
    return () => controller.abort();
  }, [borrower, demo, protocol]);

  const check = target?.liquidationCheck;
  const activeHandle = currentHandle(check, live?.oracleEpoch, now);
  const kmsProof = proof && proof.borrower === borrower && proof.handle === activeHandle ? proof : null;
  useEffect(() => {
    setNow(unixSeconds());
    const timer = window.setInterval(() => setNow(unixSeconds()), check?.isActive ? 1000 : 15_000);
    return () => window.clearInterval(timer);
  }, [check]);

  const isSelf = borrower?.toLowerCase() === connectedAddress?.toLowerCase();
  const exclusiveSeconds = check && activeHandle ? Math.max(0, check.requestedAt + 60 - now) : 0;
  const waiting = exclusiveSeconds > 0 && check?.requester.toLowerCase() !== connectedAddress?.toLowerCase();
  const oracleStale = live && now > live.lastOracleUpdate + live.maxOracleStaleness;
  const writable = protocol?.deployed && live && !live.paused && !oracleStale &&
    (demo ? protocol.demoConfigured : connectedAddress);
  const canRequest = writable && target?.position.hasPosition &&
    (!activeHandle || (exclusiveSeconds === 0 && check?.positionNonce !== target.position.positionNonce));
  const maxRepayRaw = parseUnits6(maxRepayInput);
  const approved = position?.address.toLowerCase() === connectedAddress?.toLowerCase() && position?.operators.cUsdcApproved;
  const canExecute = writable && !demo && !isSelf && !waiting && approved && kmsProof?.isUnderwater &&
    maxRepayRaw !== null && maxRepayRaw > 0n;

  const handleRequestCheck = async () => {
    if (!canRequest || !borrower) return;
    setStepBusy("check");
    setFeedback(null);
    setProof(null);
    try {
      let txHash: string;
      let pending = false;
      if (demo) {
        const res = await fetch("/api/demo/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "requestLiquidationCheck" }),
        });
        const data = await res.json();
        if (!res.ok || data.ok === false) throw new Error(data.error || "Check request failed");
        txHash = data.txHash;
        pending = Boolean(data.pending);
      } else {
        if (!connectedAddress || !protocol?.addresses) return;
        txHash = await walletSimpleWrite({
          account: connectedAddress,
          cipherLend: protocol.addresses.cipherLend,
          functionName: "requestLiquidationCheck",
          args: [borrower],
        });
        setCustomTarget(null);
      }
      setFeedback({
        type: "ok",
        text: pending
          ? (zh ? "判定交易已广播，等待区块确认后即可获取 KMS 证明。" : "Check transaction broadcast; fetch KMS proof once confirmed.")
          : (zh ? "已提交判定，约 10 秒后可获取 KMS 证明。" : "Check submitted. Allow about 10 seconds for the KMS proof."),
        txHash,
      });
      await onRefreshAll();
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "Failed to run check" });
    } finally {
      setStepBusy(null);
    }
  };

  const handleFetchKmsProof = async () => {
    if (!activeHandle || !borrower) return;
    setStepBusy("kms");
    setFeedback(null);
    setProof(null);
    try {
      const res = await fetch("/api/kms-public-decrypt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ borrower, handle: activeHandle }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "KMS proof fetch failed");
      if (data.borrower?.toLowerCase() !== borrower.toLowerCase() ||
          data.handle !== activeHandle || typeof data.isUnderwater !== "boolean" ||
          data.clearValue == null || !data.decryptionProof || activeHandle !== currentHandle(check, live?.oracleEpoch, unixSeconds())) {
        throw new Error(zh ? "判定已变化，请刷新后重试。" : "Check changed. Refresh and retry.");
      }
      setProof({
        borrower,
        handle: activeHandle,
        isUnderwater: data.isUnderwater,
        decryptionProof: data.decryptionProof,
        proofBytes: data.proofBytes,
      });
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "KMS proof unavailable" });
    } finally {
      setStepBusy(null);
    }
  };

  const handleExecuteLiquidation = async () => {
    if (!canExecute || !borrower || !connectedAddress || !protocol?.addresses || !kmsProof || !maxRepayRaw) return;
    setStepBusy("exec");
    setFeedback(null);
    try {
      // Another user may have consumed or replaced the check while the proof was displayed.
      const fresh = await readTarget(borrower);
      setCustomTarget(fresh);
      if (currentHandle(fresh.liquidationCheck, live?.oracleEpoch, unixSeconds()) !== kmsProof.handle) {
        setProof(null);
        throw new Error(zh ? "判定已失效，请刷新并重新获取证明。" : "Check no longer active. Refresh and obtain a new proof.");
      }
      const txHash = await walletExecuteLiquidation({
        account: connectedAddress,
        cipherLend: protocol.addresses.cipherLend,
        borrower,
        maxRepayRaw,
        isUnderwaterCleartext: true,
        decryptionProof: kmsProof.decryptionProof,
      });
      setProof(null);
      setCustomTarget(null);
      setFeedback({
        type: "ok",
        text: zh ? "已提交清算交易，实际转账可能为零，请解密余额核对。" : "Liquidation submitted. Decrypt balances to confirm any transfer.",
        txHash,
      });
      await onRefreshAll();
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "Settlement failed" });
    } finally {
      setStepBusy(null);
    }
  };

  const targetHint = () => {
    if (!demo && !borrower) return zh ? "请输入完整、有效的借款人地址。" : "Enter a valid borrower address.";
    if (lookupFailed) return zh ? "无法读取目标金库，请刷新重试。" : "Vault lookup failed. Refresh to retry.";
    if (!demo && !target) return zh ? "正在读取目标金库…" : "Loading vault…";
    if (target && !target.position.hasPosition) return zh ? "该地址没有金库记录。" : "No vault record for this address.";
    if (live?.paused) return zh ? "协议暂停，暂不可提交交易。" : "Transactions are paused.";
    if (oracleStale) return zh ? "参考价已过期，暂不可提交交易。" : "The reference price is stale. Transactions are disabled.";
    if (demo && !protocol?.demoConfigured) return zh ? "只能查看公开判定，无法发起新检查。" : "Public checks only. The demo cannot request a new check.";
    if (demo) return zh
      ? "体验模式可判定共享金库并读取证明。执行清算需用独立钱包。"
      : "Check the shared vault and read its proof here. Execution requires a separate wallet.";
    if (isSelf) return zh ? "可以查询自己的金库，不能自行清算。" : "You can check your own vault, but cannot liquidate it.";
    if (!kmsProof?.isUnderwater) return null;
    if (waiting) return zh ? `发起人独占期还剩 ${exclusiveSeconds} 秒。` : `Requester priority ends in ${exclusiveSeconds}s.`;
    if (!approved) return zh ? "执行前请在金库中为 cUSDC 授权。" : "Approve cUSDC in the vault before execution.";
    if (!maxRepayRaw) return zh ? "代偿上限应为正数，最多 6 位小数。" : "Enter a positive cap with up to six decimals.";
    return null;
  };

  const statusLabel = check?.executed
    ? (zh ? "已执行" : "Executed")
    : activeHandle
      ? (zh ? "有效" : "Active")
      : check?.requestedAt
        ? (zh ? "已失效" : "Inactive")
        : (zh ? "暂无判定" : "No check");

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-stretch">
        <div className="min-w-0 surface-card p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <div className="pb-4 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[var(--accent-emerald)]" />
                {zh ? "清算资格判定" : "Liquidation eligibility"}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                {zh ? "每次判定公开 1 位结果，表示检查时是否超过清算线。" : "Each check reveals one bit indicating whether the vault exceeded its liquidation threshold at that time."}
              </p>
            </div>

            {!demo && (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
                <div className="sm:col-span-8">
                  <label htmlFor="liquidation-target" className="text-[var(--text-secondary)] block mb-1">
                    {t.liquidation.targetVault}
                  </label>
                  <input
                    id="liquidation-target"
                    type="text"
                    value={targetInput}
                    disabled={stepBusy !== null}
                    aria-invalid={Boolean(input && !borrower)}
                    onChange={(e) => {
                      if (e.target.value.trim() !== input) {
                        setCustomTarget(null);
                        setLookupFailed(false);
                        setProof(null);
                        setFeedback(null);
                      }
                      setTargetInput(e.target.value);
                    }}
                    placeholder="0x…"
                    className="input-field w-full min-h-11 px-3 py-2 font-mono-num text-base sm:text-xs"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label htmlFor="max-repay" className="text-[var(--text-secondary)] block mb-1">
                    {zh ? "代偿上限 (cUSDC)" : "Max repay (cUSDC)"}
                  </label>
                  <input
                    id="max-repay"
                    type="text"
                    inputMode="decimal"
                    value={maxRepayInput}
                    disabled={stepBusy !== null}
                    aria-invalid={!maxRepayRaw}
                    onChange={(e) => setMaxRepayInput(e.target.value)}
                    className="input-field w-full min-h-11 px-3 py-2 font-mono-num text-base sm:text-xs"
                  />
                </div>
              </div>
            )}

            <div className="mt-4 surface-elevated px-3.5 text-xs divide-y divide-[var(--border-subtle)]">
              <div className="py-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">{t.liquidation.targetVault}</span>
                <span className="font-mono-num" title={borrower ?? undefined}>
                  {borrower ? shortAddress(borrower, 8, 6) : "—"}
                </span>
              </div>
              <div className="py-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">
                  {check?.requestedAt ? (zh ? "判定时的状态" : "At time of check") : (zh ? "当前状态" : "Current state")}
                </span>
                <span className="font-mono-num">
                  {check?.requestedAt
                    ? `Nonce #${check.positionNonce} · Epoch #${check.oracleEpoch}`
                    : target && live ? `Nonce #${target.position.positionNonce} · Epoch #${live.oracleEpoch}` : "—"}
                </span>
              </div>
              <div className="py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[var(--text-secondary)]">{zh ? "有效判定句柄" : "Active check handle"}</div>
                  <div className="mt-1 font-mono-num text-xs truncate">{activeHandle ? shortHandle(activeHandle) : "—"}</div>
                </div>
                <span className={`text-[11px] font-medium px-2.5 py-1 rounded-full ${
                  activeHandle
                    ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
                    : "bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                }`}>{statusLabel}</span>
              </div>
            </div>

            <p role="status" className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)] empty:hidden">
              {targetHint()}
            </p>

            {kmsProof && (
              <div
                className={`mt-4 p-3.5 rounded-xl border text-xs space-y-1.5 ${
                  kmsProof.isUnderwater
                    ? "bg-[var(--accent-danger-soft)] border-[var(--accent-danger)]/40"
                    : "bg-[var(--accent-emerald-soft)] border-[var(--accent-emerald)]/40"
                }`}
              >
                <div className="flex items-start gap-2 font-medium">
                  {kmsProof.isUnderwater ? (
                    <ShieldAlert className="w-4 h-4 text-[var(--accent-danger)] shrink-0 mt-0.5" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-[var(--accent-emerald)] shrink-0 mt-0.5" />
                  )}
                  <span>
                    {kmsProof.isUnderwater
                      ? zh ? "判定时已超过清算线，执行时将再次检查。" : "Above threshold at check time. The contract checks again at execution."
                      : zh ? "判定时未超过清算线。" : "Within the threshold at check time."}
                  </span>
                </div>
                <div className="font-mono-num text-[11px] text-[var(--text-secondary)] break-words">
                  {zh ? "KMS 证明" : "KMS proof"} · {kmsProof.proofBytes} B · {shortAddress(kmsProof.decryptionProof, 12, 8)}
                </div>
              </div>
            )}

            {feedback && (
              <div
                role="status" className={`mt-4 p-3 rounded-xl border text-xs flex flex-col gap-1 [overflow-wrap:anywhere] ${
                  feedback.type === "ok"
                    ? "bg-[var(--accent-emerald-soft)] border-[var(--accent-emerald)]/35"
                    : "bg-[var(--accent-danger-soft)] border-[var(--accent-danger)]/35"
                }`}
              >
                <span>{feedback.text}</span>
                {feedback.txHash && (
                  <a
                    href={txUrl(feedback.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono-num text-[11px] text-[var(--accent-emerald)] hover:underline"
                  >
                    BscScan: {shortAddress(feedback.txHash, 10, 8)}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}
          </div>

          <div className="mt-5 pt-4 border-t border-[var(--border-subtle)] space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                disabled={stepBusy !== null || !canRequest}
                onClick={handleRequestCheck}
                className="min-h-11 py-2.5 px-3.5 rounded-xl text-xs font-semibold bg-[var(--accent-indigo)] text-white hover:opacity-95 disabled:opacity-40 transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {stepBusy === "check" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t.liquidation.step1}
              </button>

              <button
                disabled={stepBusy !== null || !activeHandle}
                onClick={handleFetchKmsProof}
                className="min-h-11 py-2.5 px-3.5 rounded-xl text-xs font-semibold bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent-emerald)] disabled:opacity-40 transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {stepBusy === "kms" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t.liquidation.step2}
              </button>
            </div>

            {!demo && kmsProof?.isUnderwater && (
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                {zh
                  ? "尾差防亏损保护已启用：若扣押抵押品取整后价值低于代偿本金，链上将按 0 结算。"
                  : "Rounding non-loss guard active: dust settlements whose seized value falls below principal resolve to 0."}
              </p>
            )}
            {!demo && (
              <button
                disabled={stepBusy !== null || !canExecute}
                onClick={handleExecuteLiquidation}
                className="w-full min-h-11 py-2.5 px-4 rounded-xl text-xs font-semibold bg-[var(--accent-danger)] text-white hover:opacity-95 disabled:opacity-40 transition flex items-center justify-center gap-2 cursor-pointer"
              >
                {stepBusy === "exec" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <Lock className="w-3.5 h-3.5" />
                {t.liquidation.step3}
              </button>
            )}
          </div>
        </div>

        <div className="surface-card min-w-0 p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <div className="pb-4 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[var(--accent-emerald)]" />
                {zh ? "测试网清算记录" : "Testnet liquidation history"}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                {zh ? "来自部署清单的历史示例，点击交易哈希可查看回执。" : "Historical example from the deployment manifest. Open a transaction to view its receipt."}
              </p>
            </div>
            {manifest ? (
              <ol className="mt-4 space-y-2.5 text-xs">
                {[
                  {
                    step: "01",
                    title: zh ? "测试调价 · $600 → $450" : "Test price change · $600 → $450",
                    desc: zh ? "示例仓位的贷款价值比升至 88.9%" : "The example vault reaches 88.9% LTV",
                    tx: manifest.transactions.priceShockTo450,
                  },
                  {
                    step: "02",
                    title: zh ? "请求判定" : "Check requested",
                    desc: zh ? "公开是否超过清算线" : "Public yes/no result for the threshold check",
                    tx: manifest.transactions.requestLiquidationCheck,
                  },
                  {
                    step: "03",
                    title: zh ? "提交 KMS 证明并执行清算" : "Liquidation with a KMS proof",
                    desc: zh ? `清单记录的证明长度为 ${manifest.verifiedLiveResults.liquidationKmsProofBytes} 字节` : `Recorded proof length · ${manifest.verifiedLiveResults.liquidationKmsProofBytes} bytes`,
                    tx: manifest.transactions.executeLiquidation,
                  },
                  {
                    step: "04",
                    title: zh ? "恢复参考价 · $450 → $600" : "Price restored · $450 → $600",
                    desc: zh ? "测试网部署演示结束" : "End of the deployment demo",
                    tx: manifest.transactions.restorePriceTo600,
                  },
                ].map((item) => (
                  <li key={item.step} className="surface-elevated p-3 grid grid-cols-[auto_minmax(0,1fr)] sm:grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5 gap-y-1">
                    <span className="font-mono-num text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] text-[var(--accent-emerald)]">
                      {item.step}
                    </span>
                    <div>
                      <div className="font-medium">{item.title}</div>
                      <div className="text-[var(--text-secondary)] mt-1 leading-relaxed">{item.desc}</div>
                    </div>
                    {item.tx && (
                      <a
                        href={txUrl(item.tx)}
                        target="_blank"
                        rel="noreferrer"
                        className="col-start-2 sm:col-start-3 justify-self-start inline-flex items-center gap-1 font-mono-num text-xs text-[var(--accent-emerald)] hover:underline min-h-8"
                      >
                        {shortAddress(item.tx, 6, 4)}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                {zh ? "暂无部署清单" : "No deployment manifest available"}
              </div>
            )}
          </div>
          <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] text-xs leading-relaxed text-[var(--text-secondary)]">
            {zh
              ? "判定最多有效 15 分钟，前 60 秒仅发起人可执行。合约会复查仓位，交易成功也可能按零金额结算。"
              : "Checks last up to 15 minutes. Only the requester can execute in the first 60 seconds. Rechecking the vault can result in a zero transfer even when the transaction succeeds."}
          </div>
        </div>
      </div>
      <LiquidationSimulator locale={locale} protocol={protocol} />
    </div>
  );
}

function LiquidationSimulator({ locale, protocol }: Pick<LiquidationViewProps, "locale" | "protocol">) {
  const zh = locale === "zh";
  const [price, setPrice] = useState(450);
  const [collateral, setCollateral] = useState("2");
  const [debt, setDebt] = useState("800");
  const config = protocol?.liveState ?? protocol?.manifest?.riskConfig;
  const threshold = config?.liquidationThresholdBps ?? 8250;
  const bonus = config?.liquidationBonusBps ?? 500;
  const priceRaw = BigInt(price) * 1_000_000n;
  const colRaw = parseUnits6(collateral);
  const debtRaw = parseUnits6(debt);
  const valid = colRaw !== null && colRaw > 0n && debtRaw !== null;
  const eligible = valid && isPositionUnderwater(colRaw, debtRaw, priceRaw, BigInt(threshold));
  const estimate = valid ? simulateLiquidationMath({
    collateralRaw: colRaw,
    debtRaw,
    requestedRepayRaw: debtRaw,
    priceUsd6: priceRaw,
    liquidationBonusBps: BigInt(bonus),
  }) : null;
  const ltv = valid ? Number(debtRaw * 10_000_000_000n / (colRaw * priceRaw)) / 100 : null;
  const fields = [
    { id: "sim-collateral", label: zh ? "抵押数量" : "Collateral", unit: "cWBNB", value: collateral, set: setCollateral, invalid: !colRaw },
    { id: "sim-debt", label: zh ? "债务" : "Debt", unit: "cUSDC", value: debt, set: setDebt, invalid: debtRaw === null },
  ];
  const results = [
    { label: zh ? "贷款价值比" : "LTV", value: ltv === null ? "—" : `${ltv.toFixed(2)}%`, note: zh ? `清算线 ${threshold / 100}%` : `Threshold ${threshold / 100}%` },
    { label: zh ? "抵押品可覆盖上限" : "Coverable cap", value: estimate ? "$" + formatBalance(estimate.maxCoverableRaw) : "—", note: "cUSDC" },
    { label: zh ? "预计代偿" : "Est. repayment", value: estimate ? formatBalance(eligible ? estimate.actualRepaidRaw : 0n) : "—", note: "cUSDC" },
    { label: zh ? "预计扣押" : "Est. seizure", value: estimate ? formatBalance(eligible ? estimate.seizedCollateralRaw : 0n) : "—", note: `cWBNB (+${bonus / 100}%)` },
  ];

  return (
    <div className="surface-card min-w-0 p-4 sm:p-5">
      <div className="pb-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex-1 min-w-[min(16rem,100%)]">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-[var(--accent-gold)] shrink-0" />
            {DICT[locale].liquidation.simTitle}
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
            {zh
              ? "仅在本地按报价本金估算（不含 gas），假定清算人资金充足并尝试全额代偿。"
              : "Local principal-value estimate (excluding gas), assuming a fully funded liquidator requests full repayment."}
            {!protocol?.liveState && (zh ? " 使用示例风险参数。" : " Using example risk parameters.")}
          </p>
        </div>
        <span role="status" className={`text-xs font-medium px-2.5 py-1 rounded-full ${
          !valid || eligible
            ? "bg-[var(--accent-danger-soft)] text-[var(--accent-danger)]"
            : "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
        }`}>
          {!valid ? (zh ? "检查输入金额" : "Check amounts")
            : eligible ? (zh ? "模拟结果 · 超过清算线" : "Simulated · Above threshold")
            : (zh ? "模拟结果 · 未超过清算线" : "Simulated · Within threshold")}
        </span>
      </div>

      {eligible && estimate?.blockedByRoundingGuard && (
        <p role="status" className="notice mt-4">
          {zh
            ? "尾差防亏损保护已触发：扣押抵押品取整后的报价价值低于代偿本金（不含 gas），链上将静默按 0 结算。"
            : "Rounding non-loss guard active: truncated seized collateral value falls below repaid principal (excluding gas), so on-chain settlement resolves to 0."}
        </p>
      )}
      <div className="mt-4 grid grid-cols-1 xl:grid-cols-12 gap-5 items-center">
        <div className="xl:col-span-5 space-y-3 text-xs">
          <div>
            <div className="flex justify-between mb-1.5">
              <label htmlFor="sim-price" className="text-[var(--text-secondary)]">
                {zh ? "模拟 WBNB 参考价" : "Simulated WBNB price"}
              </label>
              <span className="font-mono-num font-semibold text-[var(--accent-gold)]">${price}</span>
            </div>
            <input
              id="sim-price"
              type="range"
              min={200}
              max={900}
              step={10}
              value={price}
              onChange={(e) => setPrice(Number(e.target.value))}
              className="w-full h-7 accent-amber-400 cursor-pointer"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            {fields.map((field) => (
              <div key={field.id}>
                <label htmlFor={field.id} className="text-[var(--text-secondary)] block mb-1">
                  {field.label} ({field.unit})
                </label>
                <input
                  id={field.id}
                  type="text"
                  inputMode="decimal"
                  aria-invalid={field.invalid}
                  value={field.value}
                  onChange={(e) => field.set(e.target.value)}
                  className="input-field w-full min-h-11 px-3 py-2 font-mono-num text-base sm:text-xs"
                />
              </div>
            ))}
          </div>
        </div>
        <div className="xl:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {results.map((result) => (
            <div key={result.label} className="surface-elevated p-3 [overflow-wrap:anywhere]">
              <div className="text-xs text-[var(--text-secondary)]">{result.label}</div>
              <div className="my-1 text-base font-semibold font-mono-num">{result.value}</div>
              <div className="text-[11px] text-[var(--text-muted)]">{result.note}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
