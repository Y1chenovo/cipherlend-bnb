"use client";

import React, { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import {
  LayoutDashboard,
  Vault,
  ShieldAlert,
  FileCheck2,
  Sun,
  Moon,
  Wallet,
  RefreshCw,
  Menu,
  X,
  Languages,
} from "lucide-react";
import type {
  DecryptedVaultState,
  Locale,
  NavTab,
  OnChainEventItem,
  PositionApiResponse,
  ProtocolApiResponse,
  ThemeMode,
  WalletMode,
} from "@/lib/types";
import { DICT } from "@/lib/i18n";
import { formatUsd6, shortAddress } from "@/lib/math";
import { connectMetaMaskBscTestnet, walletDecryptHandles } from "@/lib/browser-zama";
import { BrandMark } from "./BrandAssets";
import OverviewView from "./OverviewView";

const VaultView = dynamic(() => import("./VaultView"), { ssr: false });
const LiquidationView = dynamic(() => import("./LiquidationView"), { ssr: false });
const ComplianceView = dynamic(() => import("./ComplianceView"), { ssr: false });

export default function CipherLendApp() {
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [locale, setLocale] = useState<Locale>("en");
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [walletMode, setWalletMode] = useState<WalletMode>("demo");
  const [connectedAddress, setConnectedAddress] = useState<`0x${string}` | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);

  const [protocol, setProtocol] = useState<ProtocolApiResponse | null>(null);
  const [position, setPosition] = useState<PositionApiResponse | null>(null);
  const [events, setEvents] = useState<OnChainEventItem[]>([]);
  const [decrypted, setDecrypted] = useState<DecryptedVaultState | null>(null);
  const [quickDecrypting, setQuickDecrypting] = useState(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const t = DICT[locale];

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const targetAddress =
    walletMode === "metamask" && connectedAddress
      ? connectedAddress
      : protocol?.manifest?.demoParticipants?.healthyVaultBorrower || null;

  const fetchAll = useCallback(
    async (explicitTarget?: string | null) => {
      setRefreshing(true);
      try {
        const [protoRes, evRes] = await Promise.all([
          fetch("/api/protocol", { cache: "no-store" }),
          fetch("/api/events", { cache: "no-store" }),
        ]);

        let protoData: ProtocolApiResponse | null = null;
        if (protoRes.ok) {
          protoData = (await protoRes.json()) as ProtocolApiResponse;
          setProtocol(protoData);
        }
        if (evRes.ok) {
          const evData = await evRes.json();
          setEvents(evData.events || []);
        }

        const addrToQuery =
          explicitTarget !== undefined
            ? explicitTarget
            : walletMode === "metamask" && connectedAddress
            ? connectedAddress
            : protoData?.manifest?.demoParticipants?.healthyVaultBorrower || null;

        if (addrToQuery && protoData?.deployed) {
          const posRes = await fetch(`/api/position?address=${addrToQuery}`, {
            cache: "no-store",
          });
          if (posRes.ok) {
            const posData = (await posRes.json()) as PositionApiResponse;
            setPosition(posData);
          }
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [walletMode, connectedAddress]
  );

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleQuickDecrypt = async () => {
    setQuickDecrypting(true);
    setWalletError(null);
    try {
      if (walletMode === "demo") {
        const res = await fetch("/api/demo/decrypt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: "borrower" }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Decryption failed");
        setDecrypted({
          collateralRaw: BigInt(data.decrypted.collateralRaw),
          debtRaw: BigInt(data.decrypted.debtRaw),
          walletCWbnbRaw:
            data.decrypted.walletCWbnbRaw !== null ? BigInt(data.decrypted.walletCWbnbRaw) : null,
          walletCUsdcRaw:
            data.decrypted.walletCUsdcRaw !== null ? BigInt(data.decrypted.walletCUsdcRaw) : null,
          role: "borrower",
          decryptedAt: Date.now(),
        });
      } else if (connectedAddress && protocol?.addresses && position) {
        const out = await walletDecryptHandles({
          account: connectedAddress,
          items: [
            { encryptedValue: position.position.collateralHandle, contractAddress: protocol.addresses.cipherLend },
            { encryptedValue: position.position.debtHandle, contractAddress: protocol.addresses.cipherLend },
          ],
        });
        setDecrypted({
          collateralRaw: out[position.position.collateralHandle] ?? 0n,
          debtRaw: out[position.position.debtHandle] ?? 0n,
          walletCWbnbRaw: null,
          walletCUsdcRaw: null,
          role: "borrower",
          decryptedAt: Date.now(),
        });
      }
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Decryption failed");
    } finally {
      setQuickDecrypting(false);
    }
  };

  const handleConnectWallet = async () => {
    setWalletError(null);
    try {
      const { address } = await connectMetaMaskBscTestnet();
      setConnectedAddress(address);
      setWalletMode("metamask");
      setDecrypted(null);
      await fetchAll(address);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Wallet connection failed");
    }
  };

  const handleSwitchDemo = async () => {
    setWalletError(null);
    setWalletMode("demo");
    setDecrypted(null);
    const demoAddr = protocol?.manifest?.demoParticipants?.healthyVaultBorrower || null;
    await fetchAll(demoAddr);
  };

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: "overview", label: t.nav.overview, icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: "vault", label: t.nav.vault, icon: <Vault className="w-4 h-4" /> },
    { id: "liquidation", label: t.nav.liquidation, icon: <ShieldAlert className="w-4 h-4" /> },
    { id: "compliance", label: t.nav.compliance, icon: <FileCheck2 className="w-4 h-4" /> },
  ];

  const headerMeta: Record<NavTab, { title: string; sub: string }> = {
    overview: { title: t.header.overviewTitle, sub: t.header.overviewSub },
    vault: { title: t.header.vaultTitle, sub: t.header.vaultSub },
    liquidation: { title: t.header.liquidationTitle, sub: t.header.liquidationSub },
    compliance: { title: t.header.complianceTitle, sub: t.header.complianceSub },
  };

  const SidebarContent = (
    <div className="flex flex-col h-full justify-between p-4">
      <div>
        <div className="flex items-center gap-2.5 px-1.5 pb-5 border-b border-[var(--border-subtle)]">
          <BrandMark className="w-9 h-9 shrink-0" />
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight flex items-center gap-1.5">
              <span>CipherLend</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]">
                BNB
              </span>
            </div>
            <div className="text-[11px] text-[var(--text-muted)] truncate">{t.brandSubtitle}</div>
          </div>
        </div>

        <nav className="mt-4 space-y-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition cursor-pointer ${
                  active
                    ? "bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)] border border-[var(--accent-emerald)]/25"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] border border-transparent"
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-2.5 pt-4 border-t border-[var(--border-subtle)]">
        <div className="surface-elevated p-3 space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-medium text-[var(--text-primary)] whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-[var(--accent-emerald)] shrink-0" />
              {t.common.liveTestnet}
            </span>
            <span className="font-mono-num text-[10px] text-[var(--text-muted)] whitespace-nowrap">
              Zama FHE
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-[var(--text-muted)] font-mono-num text-[10px]">
            <span className="whitespace-nowrap">#{protocol?.blockNumber?.toLocaleString() ?? "—"}</span>
            <span className="whitespace-nowrap">
              {protocol?.liveState
                ? `WBNB ${formatUsd6(protocol.liveState.collateralPriceUsd6, 0)}`
                : "Syncing"}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px]">
          <button
            onClick={handleSwitchDemo}
            className={`py-1.5 rounded-lg font-medium transition cursor-pointer ${
              walletMode === "demo"
                ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-sm"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t.common.sandboxVault}
          </button>
          <button
            onClick={handleConnectWallet}
            className={`py-1.5 rounded-lg font-medium transition cursor-pointer ${
              walletMode === "metamask"
                ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-sm"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            MetaMask
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 bg-[var(--bg-rail)] border-r border-[var(--border-subtle)] z-30">
        {SidebarContent}
      </aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] bg-[var(--bg-rail)] border-r border-[var(--border-subtle)] z-10 h-full">
            <button
              onClick={() => setMobileNavOpen(false)}
              className="absolute top-3 right-3 p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
            {SidebarContent}
          </div>
        </div>
      )}

      <div className="flex-1 flex flex-col lg:pl-60 min-w-0">
        <header className="sticky top-0 z-20 h-16 px-3 sm:px-4 lg:px-7 bg-[var(--bg-canvas)]/90 backdrop-blur-md border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="text-sm sm:text-base font-semibold tracking-tight truncate">
                {headerMeta[activeTab].title}
              </h1>
              <p className="hidden sm:block text-[11px] text-[var(--text-secondary)] truncate">
                {headerMeta[activeTab].sub}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              onClick={() => fetchAll()}
              disabled={refreshing}
              className="hidden sm:inline-flex p-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition cursor-pointer"
              title={t.common.refresh}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </button>

            <button
              onClick={() => setLocale(locale === "en" ? "zh" : "en")}
              className="px-2 sm:px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 transition cursor-pointer"
              title="Toggle language"
            >
              <Languages className="w-3.5 h-3.5 hidden sm:inline" />
              <span>{locale === "en" ? "中文" : "EN"}</span>
            </button>

            <button
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="p-1.5 sm:p-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition cursor-pointer"
              title="Toggle theme"
            >
              {theme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            <button
              onClick={handleConnectWallet}
              className="px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--bg-elevated)] border border-[var(--border-strong)] hover:border-[var(--accent-emerald)] transition inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5 text-[var(--accent-emerald)] shrink-0" />
              <span className="font-mono-num hidden sm:inline">
                {walletMode === "metamask" && connectedAddress
                  ? shortAddress(connectedAddress)
                  : targetAddress
                  ? shortAddress(targetAddress, 6, 4)
                  : t.common.connectWallet}
              </span>
              <span className="font-mono-num sm:hidden">
                {walletMode === "metamask" && connectedAddress
                  ? shortAddress(connectedAddress, 4, 3)
                  : locale === "zh"
                  ? "体验"
                  : "Vault"}
              </span>
            </button>
          </div>
        </header>

        {walletError && (
          <div className="mx-4 lg:mx-7 mt-4 px-4 py-2.5 rounded-xl bg-[var(--accent-danger-soft)] border border-[var(--accent-danger)]/35 text-xs text-[var(--text-primary)] flex items-center justify-between">
            <span>{walletError}</span>
            <button onClick={() => setWalletError(null)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <main className="flex-1 p-4 lg:p-7 max-w-[1440px] w-full mx-auto">
          {loading ? (
            <div className="surface-card p-12 text-center text-xs text-[var(--text-secondary)]">
              {t.common.loading}
            </div>
          ) : activeTab === "overview" ? (
            <OverviewView
              locale={locale}
              protocol={protocol}
              position={position}
              events={events}
              walletMode={walletMode}
              decrypted={decrypted}
              onQuickDecrypt={handleQuickDecrypt}
              decrypting={quickDecrypting}
              onNavigateVault={() => setActiveTab("vault")}
            />
          ) : activeTab === "vault" ? (
            <VaultView
              locale={locale}
              protocol={protocol}
              position={position}
              walletMode={walletMode}
              connectedAddress={connectedAddress}
              decrypted={decrypted}
              onSetDecrypted={setDecrypted}
              onRefreshAll={async () => {
                await fetchAll();
              }}
            />
          ) : activeTab === "liquidation" ? (
            <LiquidationView
              locale={locale}
              protocol={protocol}
              position={position}
              walletMode={walletMode}
              connectedAddress={connectedAddress}
              onRefreshAll={async () => {
                await fetchAll();
              }}
            />
          ) : (
            <ComplianceView
              locale={locale}
              protocol={protocol}
              position={position}
              walletMode={walletMode}
              connectedAddress={connectedAddress}
              onRefreshAll={async () => {
                await fetchAll();
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
