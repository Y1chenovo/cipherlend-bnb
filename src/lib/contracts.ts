import type { Address } from "viem";
import { defineChain, parseAbi } from "viem";

/**
 * Verified official Zama FHEVM + BNB Smart Chain Testnet (Chain ID 97) infrastructure.
 * Source: zama-ai/protocol-registry/main/testnet.json + live cast call verification.
 */
export const BSC_TESTNET_CHAIN_ID = 97 as const;
export const BSC_TESTNET_RPC_PRIMARY = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
export const BSC_TESTNET_RPC_FALLBACK = "https://bsc-testnet-rpc.publicnode.com";
export const BSC_TESTNET_EXPLORER = "https://testnet.bscscan.com";

export const BSC_TESTNET_CHAIN = defineChain({
  id: 97,
  name: "BNB Smart Chain Testnet",
  nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
  rpcUrls: {
    default: { http: [BSC_TESTNET_RPC_PRIMARY] },
  },
  blockExplorers: {
    default: { name: "BscScan Testnet", url: BSC_TESTNET_EXPLORER },
  },
  testnet: true,
});

export const ZAMA_BSC_TESTNET = {
  chainId: 97,
  protocolId: 10001,
  aclHost: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36" as Address,
  fhevmExecutor: "0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08" as Address,
  kmsVerifier: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB" as Address,
  inputVerifier: "0xDd378841F0125656b97818d9d371e1027Df4c424" as Address,
  hcuLimit: "0x7bDfa66E82659de3e47C6bc69E97B82f7142441E" as Address,
  protocolConfig: "0xC320dd3d4e15D8E4c20dff42fE09Aa936A88b3ED" as Address,
  tokenWrapperRegistry: "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43" as Address,
  usdcMock: "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC" as Address,
  cUsdcMock: "0xbD875FBC6048461f703691793049Da082CeF9e78" as Address,
} as const;

export const ZERO_HANDLE =
  "0x0000000000000000000000000000000000000000000000000000000000000000" as const;

export const ERC20_MOCK_ABI = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 value) returns (bool)",
  "function mint(address to, uint256 amount)",
]);

export const ERC7984_WRAPPER_ABI = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function rate() view returns (uint256)",
  "function underlying() view returns (address)",
  "function confidentialProtocolId() view returns (uint256)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function confidentialTotalSupply() view returns (bytes32)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function setOperator(address operator, uint48 until)",
  "function wrap(address to, uint256 amount) returns (bytes32)",
  "event OperatorSet(address indexed holder, address indexed operator, uint48 until)",
  "event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount)",
]);

export const CIPHERLEND_ABI = parseAbi([
  "function collateralToken() view returns (address)",
  "function debtToken() view returns (address)",
  "function owner() view returns (address)",
  "function oracleUpdater() view returns (address)",
  "function collateralPriceUsd6() view returns (uint64)",
  "function oracleEpoch() view returns (uint64)",
  "function lastOracleUpdate() view returns (uint64)",
  "function maxOracleStaleness() view returns (uint64)",
  "function maxLtvBps() view returns (uint16)",
  "function liquidationThresholdBps() view returns (uint16)",
  "function liquidationBonusBps() view returns (uint16)",
  "function paused() view returns (bool)",
  "function totalUniqueBorrowers() view returns (uint64)",
  "function totalCheckRequests() view returns (uint64)",
  "function totalLiquidationsExecuted() view returns (uint64)",
  "function positionNonce(address borrower) view returns (uint64)",
  "function hasPositionRecord(address borrower) view returns (bool)",
  "function authorizedAuditor(address borrower) view returns (address)",
  "function confidentialProtocolId() view returns (uint256)",
  "function isLiquidationCheckActive(address borrower) view returns (bool)",
  "function getPositionHandles(address user) view returns (bytes32 collateralHandle, bytes32 debtHandle, uint64 nonce, address auditor, bool hasPosition)",
  "function getLiquidityHandles(address provider) view returns (bytes32 lpDepositHandle, bytes32 poolAvailableHandle, bytes32 totalSuppliedHandle, bytes32 totalDebtHandle, bytes32 totalCollateralHandle)",
  "function getLiquidationCheck(address borrower) view returns ((bytes32 underwaterHandle, address requester, uint64 positionNonce, uint64 oracleEpoch, uint64 requestedAt, uint64 expiresAt, bool executed))",
  "function getProtocolConfig() view returns (address collateralTokenAddr, address debtTokenAddr, uint64 priceUsd6, uint64 epoch, uint64 updatedAt, uint64 maxStaleness, uint16 ltvBps, uint16 liqThresholdBps, uint16 liqBonusBps, bool isPaused)",
  "function supplyLiquidity(bytes32 encryptedAmount, bytes inputProof)",
  "function withdrawLiquidity(bytes32 encryptedAmount, bytes inputProof)",
  "function depositCollateral(bytes32 encryptedAmount, bytes inputProof)",
  "function withdrawCollateral(bytes32 encryptedAmount, bytes inputProof)",
  "function borrow(bytes32 encryptedAmount, bytes inputProof)",
  "function repay(bytes32 encryptedAmount, bytes inputProof)",
  "function requestLiquidationCheck(address borrower) returns (bytes32)",
  "function executeLiquidation(address borrower, bytes32 encryptedMaxRepay, bytes inputProof, bool isUnderwaterCleartext, bytes decryptionProof)",
  "function grantAuditorAccess(address auditor)",
  "function revokeAuditorAccess()",
  "function updatePrice(uint64 newPriceUsd6)",
  "event LiquiditySupplied(address indexed provider)",
  "event LiquidityWithdrawn(address indexed provider)",
  "event CollateralDeposited(address indexed borrower, uint64 positionNonce)",
  "event CollateralWithdrawn(address indexed borrower, uint64 positionNonce)",
  "event DebtBorrowed(address indexed borrower, uint64 positionNonce)",
  "event DebtRepaid(address indexed borrower, uint64 positionNonce)",
  "event LiquidationCheckRequested(address indexed borrower, address indexed requester, bytes32 indexed underwaterHandle, uint64 positionNonce, uint64 oracleEpoch, uint64 expiresAt)",
  "event LiquidationExecuted(address indexed borrower, address indexed liquidator, uint64 newPositionNonce, uint64 oracleEpoch)",
  "event AuditorAccessGranted(address indexed borrower, address indexed auditor)",
  "event AuditorAccessRevoked(address indexed borrower, address indexed previousAuditor)",
  "event OraclePriceUpdated(uint64 oldPriceUsd6, uint64 newPriceUsd6, uint64 oracleEpoch, uint64 updatedAt)",
]);

export function txUrl(hash: string): string {
  return `${BSC_TESTNET_EXPLORER}/tx/${hash}`;
}

export function addressUrl(address: string): string {
  return `${BSC_TESTNET_EXPLORER}/address/${address}`;
}
