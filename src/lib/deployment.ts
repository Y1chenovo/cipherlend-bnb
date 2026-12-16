import type { Address } from "viem";
import { ZAMA_BSC_TESTNET, BSC_TESTNET_RPC_PRIMARY } from "./contracts";
import rawManifest from "../../deployments/bsc-testnet.json";

export interface DeploymentManifest {
  project: string;
  network: string;
  chainId: number;
  deployedAt: string;
  deployBlock: number;
  rpcUrl: string;
  explorerUrl: string;
  zamaProtocol: {
    protocolId: number;
    aclHost: Address;
    fhevmExecutor: Address;
    kmsVerifier: Address;
    inputVerifier: Address;
    officialUsdcMock: Address;
    officialCUsdcMock: Address;
  };
  contracts: {
    mockWbnb: Address;
    confidentialWbnb: Address;
    cipherLend: Address;
  };
  runtimeBytecodeSha256: {
    mockWbnb: string;
    confidentialWbnb: string;
    cipherLend: string;
  };
  riskConfig: {
    initialPriceUsd6: number;
    maxLtvBps: number;
    liquidationThresholdBps: number;
    liquidationBonusBps: number;
    maxOracleStalenessSeconds: number;
  };
  demoParticipants: {
    deployerAndLp: Address;
    healthyVaultBorrower: Address;
    authorizedAuditor: Address;
    liquidatedVaultBorrower: Address;
  };
  verifiedLiveResults: {
    healthyVaultVerifiedCollateralRaw: string;
    healthyVaultVerifiedDebtRaw: string;
    branchlessOverLtvSettledZero: boolean;
    liquidationUnderwaterHandle: string;
    liquidationKmsCleartext: boolean;
    liquidationKmsProofBytes: number;
  };
  transactions: Record<string, string>;
}

const ZERO_ADDR = "0x0000000000000000000000000000000000000000" as Address;

export function loadDeploymentManifest(): DeploymentManifest | null {
  try {
    return rawManifest as unknown as DeploymentManifest;
  } catch {
    return null;
  }
}

export function getActiveAddresses() {
  const manifest = loadDeploymentManifest();
  const cipherLend = (process.env.NEXT_PUBLIC_CIPHERLEND_ADDRESS ||
    manifest?.contracts?.cipherLend ||
    ZERO_ADDR) as Address;
  const confidentialWbnb = (process.env.NEXT_PUBLIC_CWB_ADDRESS ||
    manifest?.contracts?.confidentialWbnb ||
    ZERO_ADDR) as Address;
  const mockWbnb = (process.env.NEXT_PUBLIC_MOCK_WBNB_ADDRESS ||
    manifest?.contracts?.mockWbnb ||
    ZERO_ADDR) as Address;

  return {
    manifest,
    deployed: cipherLend !== ZERO_ADDR && confidentialWbnb !== ZERO_ADDR && mockWbnb !== ZERO_ADDR,
    rpcUrl: process.env.BSC_TESTNET_RPC || manifest?.rpcUrl || BSC_TESTNET_RPC_PRIMARY,
    cipherLend,
    confidentialWbnb,
    mockWbnb,
    officialUsdcMock: ZAMA_BSC_TESTNET.usdcMock,
    officialCUsdcMock: ZAMA_BSC_TESTNET.cUsdcMock,
  };
}
