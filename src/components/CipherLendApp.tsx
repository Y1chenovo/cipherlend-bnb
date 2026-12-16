"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Blocks, FileCheck2, LayoutDashboard, LogOut, Moon, RefreshCw,
  ShieldCheck, Sun, Vault, Wallet, X, EyeOff, LoaderCircle,
} from "lucide-react";
import type {
  DecryptedVaultState, Locale, NavTab, OnChainEventItem, PositionApiResponse,
  ProtocolApiResponse, ThemeMode, WalletMode,
} from "@/lib/types";
import { DICT } from "@/lib/i18n";
import { shortAddress } from "@/lib/math";
import { connectMetaMaskBscTestnet, walletDecryptHandles } from "@/lib/browser-zama";
import { BrandMark } from "./BrandAssets";
import OverviewView from "./OverviewView";

const VaultView = dynamic(() => import("./VaultView"), { ssr: false });
const LiquidationView = dynamic(() => import("./LiquidationView"), { ssr: false });
const ComplianceView = dynamic(() => import("./ComplianceView"), { ssr: false });

type Address = `0x${string}`;
const tabs = [
  ["overview", LayoutDashboard], ["vault", Vault], ["liquidation", ShieldCheck], ["compliance", FileCheck2],
] as const;

async function readJson<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { cache: "no-store", signal });
  if (!response.ok) throw new Error("Request failed");
  return response.json();
}

export default function CipherLendApp() {
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [locale, setLocale] = useState<Locale>("en");
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [account, setAccount] = useState<Address | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const zh = locale === "zh";
  const t = DICT[locale];

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = zh ? "zh-CN" : "en";
  }, [theme, zh]);

  useEffect(() => {
    const provider = window.ethereum;
    if (!account || !provider?.on) return;
    const reset = () => {
      setAccount(null);
      setActiveTab("overview");
      setWalletError(zh ? "钱包或网络已切换，已隐藏仓位。请重新连接。" : "Wallet or network changed. Position hidden. Reconnect to continue.");
    };
    provider.on("accountsChanged", reset);
    provider.on("chainChanged", reset);
    provider.on("disconnect", reset);
    return () => {
      provider.removeListener("accountsChanged", reset);
      provider.removeListener("chainChanged", reset);
      provider.removeListener("disconnect", reset);
    };
  }, [account, zh]);

  const toggleWallet = async () => {
    setWalletError(null);
    if (account) {
      setAccount(null);
      setActiveTab("overview");
      return;
    }
    setConnecting(true);
    try {
      setAccount((await connectMetaMaskBscTestnet()).address);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Wallet connection failed");
    } finally {
      setConnecting(false);
    }
  };

  const navigate = (id: NavTab) => {
    setActiveTab(id);
    window.scrollTo(0, 0);
  };

  return (
    <>
      <header className="masthead">
        <div className="frame mast-inner">
          <button className="brand" onClick={() => navigate("overview")}>
            <BrandMark className="size-8" />CipherLend
          </button>
          <nav className="main-tabs" aria-label={zh ? "主导航" : "Main"}>
            {tabs.map(([id, Icon]) => (
              <button key={id} aria-current={activeTab === id ? "page" : undefined} onClick={() => navigate(id)}>
                <Icon size={17} />{t.nav[id]}
              </button>
            ))}
          </nav>
          <div className="flex items-center gap-1 sm:gap-2">
            <button className="utility" onClick={() => setLocale(zh ? "en" : "zh")} aria-label={zh ? "English" : "中文"}>
              {zh ? "EN" : "中文"}
            </button>
            <button className="utility" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              aria-label={zh ? "切换主题" : "Toggle theme"}>
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button onClick={toggleWallet} disabled={connecting} className="wallet-button"
              title={account ? (zh ? "切回演示模式" : "Return to demo") : "MetaMask"}>
              {connecting ? <LoaderCircle size={16} className="animate-spin" /> : account ? <LogOut size={16} /> : <Wallet size={16} />}
              {account ? shortAddress(account, 5, 3) : <><span className="hidden sm:inline">{t.common.connectWallet}</span><span className="sm:hidden">{zh ? "连接" : "Connect"}</span></>}
            </button>
          </div>
        </div>
      </header>
      <main className="frame app-main">
        {walletError && (
          <div className="notice" role="alert">
            {walletError}
            <button onClick={() => setWalletError(null)} aria-label={zh ? "关闭" : "Dismiss"}><X size={16} /></button>
          </div>
        )}
        {/* Isolate plaintext, proof requests and pending callbacks to a single wallet session. */}
        <MarketSession key={account ?? "demo"} connectedAddress={account} locale={locale}
          activeTab={activeTab} onNavigateVault={() => navigate("vault")} />
      </main>
    </>
  );
}

function MarketSession({ connectedAddress, activeTab, locale, onNavigateVault }: {
  connectedAddress: Address | null;
  activeTab: NavTab;
  locale: Locale;
  onNavigateVault: () => void;
}) {
  const t = DICT[locale];
  const zh = locale === "zh";
  const walletMode: WalletMode = connectedAddress ? "metamask" : "demo";
  const [protocol, setProtocol] = useState<ProtocolApiResponse | null>(null);
  const [position, setPosition] = useState<PositionApiResponse | null>(null);
  const [events, setEvents] = useState<OnChainEventItem[] | null>(null);
  const [eventsMeta, setEventsMeta] = useState<{ partial: boolean; truncated: boolean }>({ partial: false, truncated: false });
  const [eventsFailed, setEventsFailed] = useState(false);
  const [decrypted, setDecrypted] = useState<DecryptedVaultState | null>(null);
  const [decrypting, setDecrypting] = useState<"borrower" | "auditor" | null>(null);
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const session = useRef<AbortController | null>(null);
  const revealVersion = useRef(0);

  const hide = useCallback(() => {
    revealVersion.current++;
    setDecrypted(null);
    setDecrypting(null);
    setDecryptError(null);
  }, []);

  const refresh = useCallback(async () => {
    session.current?.abort();
    const request = new AbortController();
    session.current = request;
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]);
    hide();
    setRefreshing(true);
    setEventsFailed(false);
    setEvents(null);
    setEventsMeta({ partial: false, truncated: false });
    // A slow log provider must not delay the price, position or navigation.
    void readJson<{ events: OnChainEventItem[]; partial?: boolean; truncated?: boolean }>("/api/events", signal)
      .then(data => {
        if (!request.signal.aborted) {
          setEvents(data.events);
          setEventsMeta({ partial: Boolean(data.partial), truncated: Boolean(data.truncated) });
        }
      })
      .catch(() => { if (!request.signal.aborted) setEventsFailed(true); });
    let next: ProtocolApiResponse | null = null;
    let pos: PositionApiResponse | null = null;
    try {
      next = await readJson<ProtocolApiResponse>("/api/protocol", signal);
      const target = connectedAddress ?? next.manifest?.demoParticipants.healthyVaultBorrower;
      if (target && next.deployed && next.liveState) {
        const blockQuery = next.snapshotBlock ? `&blockNumber=${next.snapshotBlock}` : "";
        const result = await readJson<PositionApiResponse>(`/api/position?address=${target}${blockQuery}`, signal);
        if (result.address.toLowerCase() === target.toLowerCase()) pos = result;
      }
    } catch {
      // Discard failed reads instead of retaining the previous snapshot.
    } finally {
      if (!request.signal.aborted) {
        setPosition(pos);
        setProtocol(next);
        setNow(Date.now());
        setRefreshing(false);
      }
    }
  }, [connectedAddress, hide]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      clearInterval(timer);
      session.current?.abort();
    };
  }, [refresh]);

  const reveal = async (role: "borrower" | "auditor" = "borrower") => {
    if (!position || !protocol?.addresses || refreshing || decrypting) return;
    hide();
    const ticket = revealVersion.current;
    setDecrypting(role);
    try {
      const handles = position.position;
      let balances: Pick<DecryptedVaultState, "collateralRaw" | "debtRaw" | "walletCWbnbRaw" | "walletCUsdcRaw">;
      if (!connectedAddress) {
        const res = await fetch("/api/demo/decrypt", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role }),
          signal: session.current?.signal, cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Decryption failed");
        if (data.borrowerAddress?.toLowerCase() !== position.address.toLowerCase() ||
            data.handles?.collateralHandle !== handles.collateralHandle ||
            data.handles?.debtHandle !== handles.debtHandle || data.role !== role) {
          throw new Error(zh ? "演示仓位已变化，请刷新再解密。" : "Demo position changed. Refresh before revealing.");
        }
        const values = data.decrypted;
        balances = {
          collateralRaw: BigInt(values.collateralRaw), debtRaw: BigInt(values.debtRaw),
          walletCWbnbRaw: values.walletCWbnbRaw === null ? null : BigInt(values.walletCWbnbRaw),
          walletCUsdcRaw: values.walletCUsdcRaw === null ? null : BigInt(values.walletCUsdcRaw),
        };
      } else {
        const contractAddress = protocol.addresses.cipherLend;
        const out = await walletDecryptHandles({ account: connectedAddress, items: [
          { encryptedValue: handles.collateralHandle, contractAddress },
          { encryptedValue: handles.debtHandle, contractAddress },
        ] });
        balances = {
          collateralRaw: out[handles.collateralHandle], debtRaw: out[handles.debtHandle],
          walletCWbnbRaw: null, walletCUsdcRaw: null,
        };
        if (balances.collateralRaw == null || balances.debtRaw == null) throw new Error("Incomplete decryption");
      }
      if (ticket === revealVersion.current) setDecrypted({ ...balances, role, decryptedAt: Date.now() });
    } catch (err) {
      if (ticket === revealVersion.current) setDecryptError(err instanceof Error ? err.message : "Decryption failed");
    } finally {
      if (ticket === revealVersion.current) setDecrypting(null);
    }
  };

  const live = protocol?.liveState;
  const stale = !!live && Math.floor(now / 1000) > live.lastOracleUpdate + live.maxOracleStaleness;
  const readOnly = !connectedAddress && !protocol?.demoConfigured;
  const common = { locale, protocol, position, walletMode, connectedAddress, onRefreshAll: refresh };
  const titles = { overview: t.header.overviewTitle, vault: t.header.vaultTitle, liquidation: t.header.liquidationTitle, compliance: t.header.complianceTitle };
  return (
    <>
      <div className="page-heading">
        <div className="flex items-center gap-3 flex-wrap">
          <h1>{titles[activeTab]}</h1>
          <span className="network-tag"><span className="network-dot" />{t.common.liveTestnet}</span>
        </div>
        <div className="flex items-center gap-3 text-xs text-[var(--text-secondary)]">
          {protocol && <span className="hidden sm:flex gap-1.5 items-center tabular-nums"><Blocks size={15} />#{protocol.blockNumber.toLocaleString("en-US")}</span>}
          {decrypted && <button className="utility gap-1.5" onClick={hide} aria-label={zh ? "隐藏仓位" : "Hide position"}><EyeOff size={16} /><span className="hidden sm:inline">{zh ? "隐藏仓位" : "Hide"}</span></button>}
          <button onClick={refresh} disabled={refreshing} className="utility bordered" title={t.common.refresh} aria-label={t.common.refresh}>
            <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
          </button>
        </div>
      </div>
      {decryptError && <div role="alert" className="notice">{decryptError}<button onClick={hide} aria-label={zh ? "关闭" : "Dismiss"}><X size={16} /></button></div>}
      {!live || !protocol?.deployed ? (
        refreshing ? <div role="status" className="loading-market"><LoaderCircle className="animate-spin" size={20} />{t.common.loading}</div>
        : <div role="alert" className="notice">{zh ? "未能读取测试网合约，暂无市场数据。" : "Testnet contracts unavailable. Market data could not be loaded."}
          <button onClick={refresh}>{t.common.refresh}</button></div>
      ) : (
        <>
          {!position && <div className="notice" role="alert">{zh ? "仓位同步失败，请刷新。" : "Position unavailable. Refresh to retry."}</div>}
          {activeTab !== "overview" && readOnly && <div className="notice">{zh ? "当前演示为只读模式。连接钱包即可使用个人测试仓位。" : "Read-only demo. Connect a wallet to use your own testnet position."}</div>}
          {live.paused && <div className="notice">{zh ? "协议暂停中，仍可还款。" : "Protocol paused. Repayment remains available."}</div>}
          {stale && <div className="notice">{zh ? "预言机报价已过期，借款、提取与清算暂停。" : "Oracle price expired. Borrowing, withdrawals and liquidation are unavailable."}</div>}
          {activeTab === "overview" ? (
            <OverviewView {...common} events={events} eventsPartial={eventsMeta.partial} eventsTruncated={eventsMeta.truncated}
              eventsFailed={eventsFailed} decrypted={decrypted}
              decrypting={!!decrypting} onQuickDecrypt={reveal} onHide={hide}
              onNavigateVault={onNavigateVault} refreshing={refreshing} />
          ) : activeTab === "vault" ? (
            <VaultView {...common} decrypted={decrypted} onReveal={reveal} decryptBusy={decrypting} stale={stale} refreshing={refreshing} />
          ) : activeTab === "liquidation" ? (
            <LiquidationView {...common} />
          ) : (
            <ComplianceView {...common} />
          )}
        </>
      )}
    </>
  );
}
