import type { Address } from "viem";
import type { DeploymentManifest } from "./deployment";

export type Locale = "en" | "zh";
export type ThemeMode = "dark" | "light";
export type NavTab = "overview" | "vault" | "liquidation" | "compliance";
export type WalletMode = "demo" | "metamask";

export interface ProtocolApiResponse {
  deployed: boolean;
  chainId: number;
  blockNumber: number;
  snapshotBlock?: number;
  fetchedAt?: string;
  demoConfigured: boolean;
  demoCapabilities?: {
    borrowerAligned: boolean;
    auditorAligned: boolean;
    canWrite: boolean;
    canDecryptBorrower: boolean;
    canDecryptAuditor: boolean;
  };
  zamaProtocol: {
    chainId: number;
    protocolId: number;
    aclHost: Address;
    fhevmExecutor: Address;
    kmsVerifier: Address;
    inputVerifier: Address;
    hcuLimit: Address;
    protocolConfig: Address;
    tokenWrapperRegistry: Address;
    usdcMock: Address;
    cUsdcMock: Address;
  };
  addresses?: {
    cipherLend: Address;
    confidentialWbnb: Address;
    mockWbnb: Address;
    officialUsdcMock: Address;
    officialCUsdcMock: Address;
  };
  liveState: {
    confidentialProtocolId: number;
    collateralToken: Address;
    debtToken: Address;
    collateralPriceUsd6: string;
    oracleEpoch: number;
    lastOracleUpdate: number;
    maxOracleStaleness: number;
    maxLtvBps: number;
    liquidationThresholdBps: number;
    liquidationBonusBps: number;
    paused: boolean;
    totalUniqueBorrowers: number;
    totalCheckRequests: number;
    totalLiquidationsExecuted: number;
    encryptedPoolHandles: {
      poolAvailableHandle: `0x${string}`;
      totalSuppliedHandle: `0x${string}`;
      totalDebtHandle: `0x${string}`;
      totalCollateralHandle: `0x${string}`;
    };
  } | null;
  manifest: DeploymentManifest | null;
}

export interface PositionApiResponse {
  address: Address;
  snapshotBlock?: number;
  fetchedAt?: string;
  nativeTbnbWei: string;
  position: {
    collateralHandle: `0x${string}`;
    debtHandle: `0x${string}`;
    positionNonce: number;
    authorizedAuditor: Address;
    hasPosition: boolean;
  };
  lpDepositHandle: `0x${string}`;
  walletBalances: {
    mockWbnbRaw: string;
    officialUsdcRaw: string;
    cWbnbHandle: `0x${string}`;
    cUsdcHandle: `0x${string}`;
  };
  operators: {
    cWbnbApproved: boolean;
    cUsdcApproved: boolean;
  };
  liquidationCheck: {
    underwaterHandle: `0x${string}`;
    requester: Address;
    positionNonce: number;
    oracleEpoch: number;
    requestedAt: number;
    expiresAt: number;
    executed: boolean;
    isActive: boolean;
  };
}

export interface OnChainEventItem {
  eventName: string;
  txHash: string;
  blockNumber: number;
  logIndex: number;
  args: Record<string, string | number | boolean>;
  plaintextAmountLeaked?: false;
}

export interface DecryptedVaultState {
  collateralRaw: bigint;
  debtRaw: bigint;
  walletCWbnbRaw: bigint | null;
  walletCUsdcRaw: bigint | null;
  role: "borrower" | "auditor";
  decryptedAt: number;
}
