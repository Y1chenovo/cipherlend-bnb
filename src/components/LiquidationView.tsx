"use client";

import React, { useMemo, useState } from "react";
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
  formatUnits6,
  formatUsd6,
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
  const [customCheck, setCustomCheck] = useState<PositionApiResponse["liquidationCheck"] | null>(null);
  const [kmsProof, setKmsProof] = useState<{
    handle: string;
    isUnderwater: boolean;
    decryptionProof: `0x${string}`;
    proofBytes: number;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string; txHash?: string } | null>(null);

  const [simPriceUsd, setSimPriceUsd] = useState<number>(450);
  const [simCollatWbnb, setSimCollatWbnb] = useState<number>(2);
  const [simDebtUsdc, setSimDebtUsdc] = useState<number>(800);

  const live = protocol?.liveState;
  const liqThreshBps = BigInt(live?.liquidationThresholdBps || 8250);
  const liqBonusBps = BigInt(live?.liquidationBonusBps || 500);

  const defaultBorrower =
    protocol?.manifest?.demoParticipants?.healthyVaultBorrower || position?.address || "";
  const effectiveBorrower = (
    walletMode === "metamask" && targetInput.trim().length === 42
      ? targetInput.trim()
      : position?.address || defaultBorrower
  ) as `0x${string}` | "";

  const loadCustomTarget = async (addr: string) => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) return;
    const res = await fetch(`/api/position?address=${addr}`, { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as PositionApiResponse;
      setCustomCheck(data.liquidationCheck);
    }
  };

  const simMetrics = useMemo(() => {
    const colRaw = BigInt(Math.round(simCollatWbnb * 1_000_000));
    const debtRaw = BigInt(Math.round(simDebtUsdc * 1_000_000));
    const priceRaw = BigInt(Math.round(simPriceUsd * 1_000_000));
    const underwater = isPositionUnderwater(colRaw, debtRaw, priceRaw, liqThreshBps);
    const liqMath = simulateLiquidationMath({
      collateralRaw: colRaw,
      debtRaw,
      requestedRepayRaw: debtRaw,
      priceUsd6: priceRaw,
      liquidationBonusBps: liqBonusBps,
    });
    const collateralUsd6 = (colRaw * priceRaw) / 1_000_000n;
    const ltvPct = collateralUsd6 > 0n ? Number((debtRaw * 10_000n) / collateralUsd6) / 100 : 0;
    return { underwater, liqMath, collateralUsd6, ltvPct };
  }, [simPriceUsd, simCollatWbnb, simDebtUsdc, liqThreshBps, liqBonusBps]);

  const check =
    walletMode === "metamask" && customCheck ? customCheck : position?.liquidationCheck;
  const activeHandle =
    check && check.underwaterHandle !== ZERO_HANDLE ? check.underwaterHandle : null;

  const handleRequestCheck = async () => {
    setStepBusy("check");
    setFeedback(null);
    setKmsProof(null);
    try {
      if (walletMode === "demo") {
        const res = await fetch("/api/demo/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "requestLiquidationCheck" }),
        });
        const data = await res.json();
        if (!res.ok || data.ok === false) throw new Error(data.error || "Check request failed");
        setFeedback({
          type: "ok",
          text:
            locale === "zh"
              ? "已提交 1-Bit 偿付力判定，请稍候约 8 秒后点击第 2 步获取 KMS 证明。"
              : "1-Bit solvency check submitted. Wait ~8s then click Step 2 to fetch the KMS proof.",
          txHash: data.txHash,
        });
      } else {
        if (!connectedAddress || !protocol?.addresses || !effectiveBorrower) {
          throw new Error("Connect MetaMask and enter a valid vault address.");
        }
        const txHash = await walletSimpleWrite({
          account: connectedAddress,
          cipherLend: protocol.addresses.cipherLend,
          functionName: "requestLiquidationCheck",
          args: [effectiveBorrower],
        });
        setFeedback({
          type: "ok",
          text: locale === "zh" ? "链上 1-Bit 判定交易已确认。" : "Solvency check confirmed on-chain.",
          txHash,
        });
        await loadCustomTarget(effectiveBorrower);
      }
      await onRefreshAll();
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to run check",
      });
    } finally {
      setStepBusy(null);
    }
  };

  const handleFetchKmsProof = async () => {
    if (!activeHandle || !effectiveBorrower) {
      setFeedback({
        type: "err",
        text: locale === "zh" ? "请先执行第 1 步发起链上判定。" : "Run Step 1 first to generate a solvency check.",
      });
      return;
    }
    setStepBusy("kms");
    setFeedback(null);
    try {
      const res = await fetch("/api/kms-public-decrypt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ borrower: effectiveBorrower, handle: activeHandle }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "KMS proof fetch failed");
      setKmsProof({
        handle: data.handle,
        isUnderwater: Boolean(data.isUnderwater),
        decryptionProof: data.decryptionProof,
        proofBytes: data.proofBytes,
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "KMS verification failed",
      });
    } finally {
      setStepBusy(null);
    }
  };

  const handleExecuteLiquidation = async () => {
    if (!kmsProof?.isUnderwater || !connectedAddress || !protocol?.addresses || !effectiveBorrower) {
      return;
    }
    if (effectiveBorrower.toLowerCase() === connectedAddress.toLowerCase()) {
      setFeedback({
        type: "err",
        text:
          locale === "zh"
            ? "协议不支持自清算，请输入其他借款人金库地址。"
            : "Self-liquidation is disabled. Enter another vault address.",
      });
      return;
    }
    const maxRepayRaw = parseUnits6(maxRepayInput);
    if (!maxRepayRaw || maxRepayRaw <= 0n) {
      setFeedback({ type: "err", text: "Enter a valid positive Max Repay cUSDC amount." });
      return;
    }
    setStepBusy("exec");
    setFeedback(null);
    try {
      const txHash = await walletExecuteLiquidation({
        account: connectedAddress,
        cipherLend: protocol.addresses.cipherLend,
        borrower: effectiveBorrower,
        maxRepayRaw,
        isUnderwaterCleartext: true,
        decryptionProof: kmsProof.decryptionProof,
      });
      setFeedback({
        type: "ok",
        text: locale === "zh" ? "KMS 验签通过，加密清算已结算。" : "KMS signature verified and liquidation settled.",
        txHash,
      });
      await loadCustomTarget(effectiveBorrower);
      await onRefreshAll();
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "Settlement failed",
      });
    } finally {
      setStepBusy(null);
    }
  };

  const manifest = protocol?.manifest;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: 1-Bit Solvency Engine */}
        <div className="xl:col-span-6 surface-card p-5 flex flex-col justify-between">
          <div>
            <div className="pb-4 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[var(--accent-emerald)]" />
                {t.liquidation.engineTitle}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {t.liquidation.engineSub}
              </p>
            </div>

            {walletMode === "metamask" && (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
                <div className="sm:col-span-8">
                  <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                    {t.liquidation.targetVault}
                  </label>
                  <input
                    type="text"
                    value={targetInput}
                    onChange={(e) => {
                      setTargetInput(e.target.value);
                      if (/^0x[0-9a-fA-F]{40}$/.test(e.target.value.trim())) {
                        loadCustomTarget(e.target.value.trim());
                      }
                    }}
                    placeholder={defaultBorrower || "0x..."}
                    className="input-field w-full px-3 py-2 font-mono-num text-xs"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                    {locale === "zh" ? "代偿上限 (cUSDC)" : "Max Repay (cUSDC)"}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={maxRepayInput}
                    onChange={(e) => setMaxRepayInput(e.target.value)}
                    className="input-field w-full px-3 py-2 font-mono-num text-xs"
                  />
                </div>
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
              <div className="surface-elevated p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">{t.liquidation.targetVault}</div>
                <div className="mt-1 font-mono-num text-[var(--text-primary)]">
                  {effectiveBorrower ? shortAddress(effectiveBorrower, 8, 6) : "—"}
                </div>
              </div>
              <div className="surface-elevated p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">
                  {check && check.requestedAt > 0
                    ? locale === "zh"
                      ? "判定绑定上下文"
                      : "Bound Context"
                    : locale === "zh"
                    ? "当前金库状态"
                    : "Current Context"}
                </div>
                <div className="mt-1 font-mono-num text-[var(--text-primary)]">
                  {check && check.requestedAt > 0
                    ? `Nonce #${check.positionNonce} · Epoch #${check.oracleEpoch}`
                    : `Nonce #${position?.position.positionNonce ?? 0} · Epoch #${live?.oracleEpoch ?? 0}`}
                </div>
              </div>
              <div className="col-span-2 surface-elevated p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {locale === "zh" ? "最新 1-Bit 加密判定凭证" : "Latest 1-Bit Predicate Handle"}
                  </div>
                  <div className="mt-1 font-mono-num text-xs truncate">
                    {activeHandle
                      ? shortHandle(activeHandle)
                      : locale === "zh"
                      ? "尚未发起判定"
                      : "No active check yet"}
                  </div>
                </div>
                <span
                  className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full shrink-0 ${
                    check?.isActive
                      ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
                      : "bg-[var(--bg-canvas)] text-[var(--text-muted)]"
                  }`}
                >
                  {check?.executed
                    ? locale === "zh"
                      ? "已结算"
                      : "Settled"
                    : check?.isActive
                    ? locale === "zh"
                      ? "有效中 (15m)"
                      : "Active (15m)"
                    : locale === "zh"
                    ? "待发起"
                    : "Ready"}
                </span>
              </div>
            </div>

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
                      ? t.liquidation.underwaterResult
                      : t.liquidation.safeResult}
                  </span>
                </div>
                <div className="font-mono-num text-[11px] text-[var(--text-secondary)]">
                  KMS Signature Proof: {kmsProof.proofBytes} B · {shortAddress(kmsProof.decryptionProof, 12, 8)}
                </div>
              </div>
            )}

            {feedback && (
              <div
                className={`mt-4 p-3 rounded-xl border text-xs flex flex-col gap-1 ${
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
                disabled={stepBusy !== null || !protocol?.deployed || Boolean(check?.isActive)}
                onClick={handleRequestCheck}
                className="py-2.5 px-3.5 rounded-xl text-xs font-semibold bg-[var(--accent-indigo)] text-white hover:opacity-95 disabled:opacity-40 transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {stepBusy === "check" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t.liquidation.step1}
              </button>

              <button
                disabled={stepBusy !== null || !activeHandle}
                onClick={handleFetchKmsProof}
                className="py-2.5 px-3.5 rounded-xl text-xs font-semibold bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent-emerald)] disabled:opacity-40 transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {stepBusy === "kms" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t.liquidation.step2}
              </button>
            </div>

            <button
              disabled={stepBusy !== null || !kmsProof?.isUnderwater || walletMode !== "metamask"}
              onClick={handleExecuteLiquidation}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold bg-[var(--accent-danger)] text-white hover:opacity-95 disabled:opacity-35 transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {stepBusy === "exec" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <Lock className="w-3.5 h-3.5" />
              {t.liquidation.step3}
            </button>
          </div>
        </div>

        {/* Right: Verified Live Settlement Record */}
        <div className="xl:col-span-6 surface-card p-5 flex flex-col justify-between">
          <div>
            <div className="pb-4 border-b border-[var(--border-subtle)] flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[var(--accent-emerald)]" />
                  {t.liquidation.verifiedFlowTitle}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t.liquidation.verifiedFlowSub}
                </p>
              </div>
              <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)] shrink-0">
                {locale === "zh" ? "链上已验证" : "Verified Live"}
              </span>
            </div>

            {manifest ? (
              <div className="mt-4 space-y-2.5 text-xs">
                {[
                  {
                    step: "01",
                    title: locale === "zh" ? "市场价格回调（$600 → $450）" : "Market Drawdown ($600 → $450)",
                    desc: locale === "zh" ? "测试金库质押率升至 88.9%，触及 82.5% 清算线" : "Vault LTV rises to 88.9%, crossing 82.5% threshold",
                    tx: manifest.transactions.priceShockTo450,
                  },
                  {
                    step: "02",
                    title: locale === "zh" ? "链上 1-Bit 偿付力判定" : "On-Chain 1-Bit Solvency Check",
                    desc: locale === "zh" ? "仅公开是否穿仓，不披露抵押与债务规模" : "Exposes only underwater boolean — zero balance leak",
                    tx: manifest.transactions.requestLiquidationCheck,
                  },
                  {
                    step: "03",
                    title: locale === "zh" ? "Zama KMS 门限验签与密文清算" : "KMS Signature Verification & Settlement",
                    desc: `KMS Proof ${manifest.verifiedLiveResults.liquidationKmsProofBytes} B · ${locale === "zh" ? "同态复检后按 5% 激励扣押" : "Re-checked on-chain with 5% bonus"}`,
                    tx: manifest.transactions.executeLiquidation,
                  },
                  {
                    step: "04",
                    title: locale === "zh" ? "参考价回归常态（$450 → $600）" : "Reference Feed Restored ($450 → $600)",
                    desc: locale === "zh" ? "体验金库维持 50% 健康质押率" : "Sandbox vault stays healthy at 50% LTV",
                    tx: manifest.transactions.restorePriceTo600,
                  },
                ].map((item) => (
                  <div
                    key={item.step}
                    className="surface-elevated p-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="font-mono-num text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] text-[var(--accent-emerald)] shrink-0">
                        {item.step}
                      </span>
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--text-primary)]">{item.title}</div>
                        <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                          {item.desc}
                        </div>
                      </div>
                    </div>
                    {item.tx && (
                      <a
                        href={txUrl(item.tx)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono-num text-[11px] text-[var(--accent-emerald)] hover:underline shrink-0"
                      >
                        {shortAddress(item.tx, 6, 4)}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                {t.common.notDeployed}
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
            {locale === "zh"
              ? "抗 DoS 保护：执行结算时在密文内二次复检偿付力 —— 真实补仓可安全保护金库，恶意 0 金额垃圾交易无法阻断清算；前 60 秒由发起者独占。"
              : "DoS-Resistant Execution: Re-verifies solvency homomorphically at settlement — real top-ups protect the vault while zero-value spam cannot stall liquidation; 60s requester exclusivity blocks front-running."}
          </div>
        </div>
      </div>

      {/* Bottom Interactive Price Shock Simulator */}
      <div className="surface-card p-5">
        <div className="pb-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[var(--accent-gold)]" />
              {t.liquidation.simTitle}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {t.liquidation.simSub}
            </p>
          </div>
          <span
            className={`text-xs font-medium px-2.5 py-1 rounded-full ${
              simMetrics.underwater
                ? "bg-[var(--accent-danger-soft)] text-[var(--accent-danger)]"
                : "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]"
            }`}
          >
            {simMetrics.underwater
              ? locale === "zh"
                ? "判定结果：已穿仓（可清算）"
                : "Status: Underwater (Eligible)"
              : locale === "zh"
              ? "判定结果：健康（不可清算）"
              : "Status: Healthy (Protected)"}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-5 space-y-4 text-xs">
            <div>
              <div className="flex justify-between mb-1.5">
                <span className="text-[var(--text-secondary)]">
                  {locale === "zh" ? "模拟 WBNB 市场价格" : "Simulated WBNB Price"}
                </span>
                <span className="font-mono-num font-semibold text-[var(--accent-gold)]">
                  ${simPriceUsd.toFixed(0)}
                </span>
              </div>
              <input
                type="range"
                min={200}
                max={900}
                step={10}
                value={simPriceUsd}
                onChange={(e) => setSimPriceUsd(Number(e.target.value))}
                className="w-full accent-amber-400 cursor-pointer"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                  {locale === "zh" ? "抵押数量 (cWBNB)" : "Collateral (cWBNB)"}
                </label>
                <input
                  type="number"
                  min={0.1}
                  step={0.5}
                  value={simCollatWbnb}
                  onChange={(e) => setSimCollatWbnb(Math.max(0.1, Number(e.target.value) || 0.1))}
                  className="input-field w-full px-3 py-2 font-mono-num text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                  {locale === "zh" ? "借贷债务 (cUSDC)" : "Debt (cUSDC)"}
                </label>
                <input
                  type="number"
                  min={0}
                  step={50}
                  value={simDebtUsdc}
                  onChange={(e) => setSimDebtUsdc(Math.max(0, Number(e.target.value) || 0))}
                  className="input-field w-full px-3 py-2 font-mono-num text-xs"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="surface-elevated p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                {locale === "zh" ? "实时质押率" : "Effective LTV"}
              </div>
              <div className="mt-1 text-base font-semibold font-mono-num">
                {simMetrics.ltvPct.toFixed(2)}%
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                {formatUsd6(simMetrics.collateralUsd6, 0)}
              </div>
            </div>

            <div className="surface-elevated p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                {locale === "zh" ? "可覆盖偿还上限" : "Coverable Cap"}
              </div>
              <div className="mt-1 text-base font-semibold font-mono-num">
                {formatUsd6(simMetrics.liqMath.maxCoverableRaw, 2)}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                {locale === "zh" ? "防清算人坏账亏损" : "Bad-debt cap"}
              </div>
            </div>

            <div className="surface-elevated p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                {locale === "zh" ? "实际代偿 cUSDC" : "Actual Repaid"}
              </div>
              <div className="mt-1 text-base font-semibold font-mono-num text-[var(--accent-emerald)]">
                {simMetrics.underwater ? formatUnits6(simMetrics.liqMath.actualRepaidRaw, 2) : "0.00"}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">cUSDC</div>
            </div>

            <div className="surface-elevated p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                {locale === "zh" ? "清算扣押 (+5%)" : "Seized (+5%)"}
              </div>
              <div className="mt-1 text-base font-semibold font-mono-num text-[var(--accent-gold)]">
                {simMetrics.underwater ? formatUnits6(simMetrics.liqMath.seizedCollateralRaw, 4) : "0.0000"}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">cWBNB</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
