import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseEther,
  formatEther,
  parseAbi,
  getAddress,
  decodeEventLog,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { bscTestnet as viemBscTestnet } from "viem/chains";
import { ZamaSDK, memoryStorage } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/viem";
import { bscTestnet as zamaBscTestnet, node as zamaNodeRelayer } from "@zama-fhe/sdk/node";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const PUBLIC_BSC_TESTNET_RPC = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const RPC_URL = process.env.BSC_TESTNET_RPC || PUBLIC_BSC_TESTNET_RPC;
const OFFICIAL_USDC_MOCK = getAddress("0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC");
const OFFICIAL_CUSDC_MOCK = getAddress("0xbD875FBC6048461f703691793049Da082CeF9e78");

const ERC20_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address spender, uint256 value) returns (bool)",
  "function mint(address to, uint256 amount)",
]);

const WRAPPER_ABI = parseAbi([
  "function wrap(address to, uint256 amount) returns (bytes32)",
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function confidentialProtocolId() view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function rate() view returns (uint256)",
]);

function loadEnvLocal() {
  const envPath = path.join(ROOT, ".env.local");
  if (!fs.existsSync(envPath)) return {};
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  const map = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      map[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
  }
  return map;
}

function loadForgeArtifact(contractFile, contractName) {
  const artifactPath = path.join(ROOT, "contracts", "out", contractFile, `${contractName}.json`);
  if (!fs.existsSync(artifactPath)) {
    throw new Error(`Missing Foundry artifact: ${artifactPath}. Run 'forge build' first.`);
  }
  const raw = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  const bytecode = raw.bytecode?.object;
  const deployedBytecode = raw.deployedBytecode?.object;
  if (!bytecode || bytecode === "0x") {
    throw new Error(`Empty bytecode in ${artifactPath}`);
  }
  return {
    abi: raw.abi,
    bytecode: bytecode.startsWith("0x") ? bytecode : `0x${bytecode}`,
    deployedBytecode: deployedBytecode?.startsWith("0x") ? deployedBytecode : `0x${deployedBytecode || ""}`,
  };
}

function sha256Hex(hex) {
  const clean = (hex || "").replace(/^0x/, "").toLowerCase();
  return crypto.createHash("sha256").update(Buffer.from(clean, "hex")).digest("hex");
}

async function waitTx(publicClient, hash, label) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1, timeout: 180_000 });
  if (receipt.status !== "success") {
    throw new Error(`Transaction reverted for ${label}: ${hash}`);
  }
  console.log(`  [OK] ${label}: ${hash} (block ${receipt.blockNumber}, gas ${receipt.gasUsed})`);
  return receipt;
}

async function createZamaClient(publicClient, walletClient) {
  const config = createConfig({
    chains: [zamaBscTestnet],
    publicClient,
    walletClient,
    relayers: {
      [zamaBscTestnet.id]: zamaNodeRelayer({ timeout: 180_000 }),
    },
    storage: memoryStorage,
  });
  return new ZamaSDK(config);
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function decryptPublicWithRetry(sdk, handle, maxAttempts = 12) {
  let lastErr;
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      const res = await sdk.decryption.decryptPublicValues([handle]);
      return res;
    } catch (err) {
      lastErr = err;
      console.log(`  [WAIT] KMS public decryption attempt ${i}/${maxAttempts}: ${err.message?.slice(0, 120)}`);
      await sleep(8000);
    }
  }
  throw lastErr;
}

async function decryptUserWithRetry(sdk, items, maxAttempts = 10) {
  let lastErr;
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      return await sdk.decryption.decryptValues(items);
    } catch (err) {
      lastErr = err;
      console.log(`  [WAIT] KMS user decryption attempt ${i}/${maxAttempts}: ${err.message?.slice(0, 120)}`);
      await sleep(7000);
    }
  }
  throw lastErr;
}

async function main() {
  const envFile = loadEnvLocal();
  const deployerPk = process.env.DEPLOYER_PRIVATE_KEY || envFile.DEPLOYER_PRIVATE_KEY;
  if (!deployerPk) {
    throw new Error("DEPLOYER_PRIVATE_KEY missing in environment or .env.local");
  }
  const demoBorrowerPk = process.env.DEMO_BORROWER_PRIVATE_KEY || envFile.DEMO_BORROWER_PRIVATE_KEY || generatePrivateKey();
  const demoAuditorPk = process.env.DEMO_AUDITOR_PRIVATE_KEY || envFile.DEMO_AUDITOR_PRIVATE_KEY || generatePrivateKey();
  const liqBorrowerPk = generatePrivateKey();

  const deployer = privateKeyToAccount(deployerPk);
  const demoBorrower = privateKeyToAccount(demoBorrowerPk);
  const demoAuditor = privateKeyToAccount(demoAuditorPk);
  const liqBorrower = privateKeyToAccount(liqBorrowerPk);

  const publicClient = createPublicClient({
    chain: viemBscTestnet,
    transport: http(RPC_URL, { timeout: 60_000, retryCount: 3 }),
  });

  const deployerWallet = createWalletClient({
    account: deployer,
    chain: viemBscTestnet,
    transport: http(RPC_URL, { timeout: 60_000, retryCount: 3 }),
  });

  const balance = await publicClient.getBalance({ address: deployer.address });
  console.log(`Deployer: ${deployer.address} | Balance: ${formatEther(balance)} tBNB`);
  if (balance < parseEther("0.02")) {
    throw new Error(`Insufficient tBNB balance (${formatEther(balance)} tBNB). Need at least 0.02 tBNB.`);
  }

  const mockWbnbArt = loadForgeArtifact("MockWBNB.sol", "MockWBNB");
  const cWbnbArt = loadForgeArtifact("ConfidentialWBNB.sol", "ConfidentialWBNB");
  const cipherLendArt = loadForgeArtifact("CipherLend.sol", "CipherLend");

  const txs = {};

  console.log("\n=== Phase 1: Deploying CipherLend Contracts on BSC Testnet (Chain 97) ===");
  const deployMockHash = await deployerWallet.deployContract({
    abi: mockWbnbArt.abi,
    bytecode: mockWbnbArt.bytecode,
    args: [],
  });
  const mockReceipt = await waitTx(publicClient, deployMockHash, "Deploy MockWBNB");
  const mockWbnbAddr = getAddress(mockReceipt.contractAddress);
  txs.deployMockWbnb = deployMockHash;

  const deployCWbnbHash = await deployerWallet.deployContract({
    abi: cWbnbArt.abi,
    bytecode: cWbnbArt.bytecode,
    args: [mockWbnbAddr],
  });
  const cWbnbReceipt = await waitTx(publicClient, deployCWbnbHash, "Deploy ConfidentialWBNB (cWBNB)");
  const cWbnbAddr = getAddress(cWbnbReceipt.contractAddress);
  txs.deployConfidentialWbnb = deployCWbnbHash;

  const INITIAL_PRICE_USD6 = 600_000_000n; // $600.00
  const MAX_LTV_BPS = 7500;
  const LIQ_THRESHOLD_BPS = 8250;
  const LIQ_BONUS_BPS = 500;
  const MAX_STALENESS_SEC = 30n * 24n * 3600n; // 30 days on testnet for uninterrupted judging

  const deployLendHash = await deployerWallet.deployContract({
    abi: cipherLendArt.abi,
    bytecode: cipherLendArt.bytecode,
    args: [
      cWbnbAddr,
      OFFICIAL_CUSDC_MOCK,
      INITIAL_PRICE_USD6,
      MAX_LTV_BPS,
      LIQ_THRESHOLD_BPS,
      LIQ_BONUS_BPS,
      MAX_STALENESS_SEC,
      deployer.address,
    ],
  });
  const lendReceipt = await waitTx(publicClient, deployLendHash, "Deploy CipherLend");
  const cipherLendAddr = getAddress(lendReceipt.contractAddress);
  txs.deployCipherLend = deployLendHash;

  console.log("\nDeployed Addresses:");
  console.log(`  MockWBNB:         ${mockWbnbAddr}`);
  console.log(`  ConfidentialWBNB: ${cWbnbAddr}`);
  console.log(`  CipherLend:       ${cipherLendAddr}`);
  console.log(`  Official cUSDC:   ${OFFICIAL_CUSDC_MOCK}`);

  const deployerSdk = await createZamaClient(publicClient, deployerWallet);
  const operatorUntil = BigInt(Math.floor(Date.now() / 1000) + 365 * 24 * 3600);

  console.log("\n=== Phase 2: Seeding Official cUSDCMock Liquidity Pool ===");
  const mintUsdcHash = await deployerWallet.writeContract({
    address: OFFICIAL_USDC_MOCK,
    abi: ERC20_ABI,
    functionName: "mint",
    args: [deployer.address, 50_000_000_000n], // 50,000 USDC
  });
  await waitTx(publicClient, mintUsdcHash, "Mint 50,000 official USDCMock");

  const approveUsdcHash = await deployerWallet.writeContract({
    address: OFFICIAL_USDC_MOCK,
    abi: ERC20_ABI,
    functionName: "approve",
    args: [OFFICIAL_CUSDC_MOCK, 50_000_000_000n],
  });
  await waitTx(publicClient, approveUsdcHash, "Approve official cUSDCMock wrapper");

  const wrapUsdcHash = await deployerWallet.writeContract({
    address: OFFICIAL_CUSDC_MOCK,
    abi: WRAPPER_ABI,
    functionName: "wrap",
    args: [deployer.address, 50_000_000_000n],
  });
  await waitTx(publicClient, wrapUsdcHash, "Wrap 50,000 USDC -> official cUSDCMock");
  txs.wrapOfficialCUsdc = wrapUsdcHash;

  const setOpUsdcHash = await deployerWallet.writeContract({
    address: OFFICIAL_CUSDC_MOCK,
    abi: WRAPPER_ABI,
    functionName: "setOperator",
    args: [cipherLendAddr, Number(operatorUntil)],
  });
  await waitTx(publicClient, setOpUsdcHash, "Deployer setOperator on cUSDCMock");

  const setOpWbnbHash = await deployerWallet.writeContract({
    address: cWbnbAddr,
    abi: WRAPPER_ABI,
    functionName: "setOperator",
    args: [cipherLendAddr, Number(operatorUntil)],
  });
  await waitTx(publicClient, setOpWbnbHash, "Deployer setOperator on cWBNB");

  console.log("  Encrypting 30,000 cUSDC via Zama FHEVM SDK...");
  const encLp = await deployerSdk.encrypt({
    values: [{ value: 30_000_000_000n, type: "euint64" }],
    contractAddress: cipherLendAddr,
    userAddress: deployer.address,
  });
  const supplyHash = await deployerWallet.writeContract({
    address: cipherLendAddr,
    abi: cipherLendArt.abi,
    functionName: "supplyLiquidity",
    args: [encLp.encryptedValues[0], encLp.inputProof],
  });
  await waitTx(publicClient, supplyHash, "Supply 30,000 encrypted cUSDC liquidity");
  txs.supplyLiquidity = supplyHash;

  console.log("\n=== Phase 3: Live Healthy Confidential Borrower Vault + Branchless Anti-Probing Proof ===");
  const fundDemoHash = await deployerWallet.sendTransaction({
    to: demoBorrower.address,
    value: parseEther("0.01"),
  });
  await waitTx(publicClient, fundDemoHash, "Fund Demo Borrower gas");

  const demoWallet = createWalletClient({
    account: demoBorrower,
    chain: viemBscTestnet,
    transport: http(RPC_URL, { timeout: 60_000, retryCount: 3 }),
  });
  const demoSdk = await createZamaClient(publicClient, demoWallet);

  const mintDemoWbnbHash = await demoWallet.writeContract({
    address: mockWbnbAddr,
    abi: ERC20_ABI,
    functionName: "mint",
    args: [demoBorrower.address, 20_000_000n], // 20 tWBNB
  });
  await waitTx(publicClient, mintDemoWbnbHash, "Demo Borrower mint 20 tWBNB");

  const approveDemoWbnbHash = await demoWallet.writeContract({
    address: mockWbnbAddr,
    abi: ERC20_ABI,
    functionName: "approve",
    args: [cWbnbAddr, 20_000_000n],
  });
  await waitTx(publicClient, approveDemoWbnbHash, "Demo Borrower approve cWBNB");

  const wrapDemoWbnbHash = await demoWallet.writeContract({
    address: cWbnbAddr,
    abi: WRAPPER_ABI,
    functionName: "wrap",
    args: [demoBorrower.address, 20_000_000n],
  });
  await waitTx(publicClient, wrapDemoWbnbHash, "Demo Borrower wrap 20 cWBNB");
  txs.wrapDemoCWbnb = wrapDemoWbnbHash;

  await waitTx(
    publicClient,
    await demoWallet.writeContract({
      address: cWbnbAddr,
      abi: WRAPPER_ABI,
      functionName: "setOperator",
      args: [cipherLendAddr, Number(operatorUntil)],
    }),
    "Demo Borrower setOperator on cWBNB"
  );
  await waitTx(
    publicClient,
    await demoWallet.writeContract({
      address: OFFICIAL_CUSDC_MOCK,
      abi: WRAPPER_ABI,
      functionName: "setOperator",
      args: [cipherLendAddr, Number(operatorUntil)],
    }),
    "Demo Borrower setOperator on cUSDCMock"
  );

  // Deposit 5.00 cWBNB ($3,000 at $600 -> max borrow $2,250)
  const encDeposit = await demoSdk.encrypt({
    values: [{ value: 5_000_000n, type: "euint64" }],
    contractAddress: cipherLendAddr,
    userAddress: demoBorrower.address,
  });
  const depositHash = await demoWallet.writeContract({
    address: cipherLendAddr,
    abi: cipherLendArt.abi,
    functionName: "depositCollateral",
    args: [encDeposit.encryptedValues[0], encDeposit.inputProof],
  });
  await waitTx(publicClient, depositHash, "Demo Borrower deposit 5.00 encrypted cWBNB");
  txs.demoDepositCollateral = depositHash;

  // Healthy borrow: 1,500.00 cUSDC (50% LTV)
  const encBorrow = await demoSdk.encrypt({
    values: [{ value: 1_500_000_000n, type: "euint64" }],
    contractAddress: cipherLendAddr,
    userAddress: demoBorrower.address,
  });
  const borrowHash = await demoWallet.writeContract({
    address: cipherLendAddr,
    abi: cipherLendArt.abi,
    functionName: "borrow",
    args: [encBorrow.encryptedValues[0], encBorrow.inputProof],
  });
  await waitTx(publicClient, borrowHash, "Demo Borrower borrow 1,500 encrypted cUSDC (50% LTV)");
  txs.demoHealthyBorrow = borrowHash;

  // Branchless over-LTV probe: attempt 5,000 cUSDC -> must succeed on-chain without revert and add 0 debt!
  const encOverBorrow = await demoSdk.encrypt({
    values: [{ value: 5_000_000_000n, type: "euint64" }],
    contractAddress: cipherLendAddr,
    userAddress: demoBorrower.address,
  });
  const overBorrowHash = await demoWallet.writeContract({
    address: cipherLendAddr,
    abi: cipherLendArt.abi,
    functionName: "borrow",
    args: [encOverBorrow.encryptedValues[0], encOverBorrow.inputProof],
  });
  await waitTx(publicClient, overBorrowHash, "Demo Borrower branchless over-LTV attempt (5,000 cUSDC -> 0 added)");
  txs.demoBranchlessOverLtvBorrow = overBorrowHash;

  // Grant selective compliance auditor ACL
  const grantAuditorHash = await demoWallet.writeContract({
    address: cipherLendAddr,
    abi: cipherLendArt.abi,
    functionName: "grantAuditorAccess",
    args: [demoAuditor.address],
  });
  await waitTx(publicClient, grantAuditorHash, "Demo Borrower grant selective auditor ACL");
  txs.demoGrantAuditor = grantAuditorHash;

  // Verify live KMS user decryption for Demo Borrower (confirms branchless 0-settlement!)
  const [demoColHandle, demoDebtHandle] = await publicClient.readContract({
    address: cipherLendAddr,
    abi: cipherLendArt.abi,
    functionName: "getPositionHandles",
    args: [demoBorrower.address],
  });
  await sleep(6000);
  const demoDecrypted = await decryptUserWithRetry(demoSdk, [
    { encryptedValue: demoColHandle, contractAddress: cipherLendAddr },
    { encryptedValue: demoDebtHandle, contractAddress: cipherLendAddr },
  ]);
  const verifiedDemoCol = BigInt(demoDecrypted[demoColHandle]);
  const verifiedDemoDebt = BigInt(demoDecrypted[demoDebtHandle]);
  console.log(`  [VERIFIED KMS USER DECRYPT] Demo Vault: col=${verifiedDemoCol} (expect 5000000), debt=${verifiedDemoDebt} (expect 1500000000)`);
  if (verifiedDemoCol !== 5_000_000n || verifiedDemoDebt !== 1_500_000_000n) {
    throw new Error(`Unexpected decrypted Demo Vault state: col=${verifiedDemoCol}, debt=${verifiedDemoDebt}`);
  }

  console.log("\n=== Phase 4: Live 1-Bit Zero-Information Liquidation + Real Zama KMS Proof ===");
  await waitTx(
    publicClient,
    await deployerWallet.sendTransaction({ to: liqBorrower.address, value: parseEther("0.005") }),
    "Fund Liquidation Demo Borrower gas"
  );
  const liqWallet = createWalletClient({
    account: liqBorrower,
    chain: viemBscTestnet,
    transport: http(RPC_URL, { timeout: 60_000, retryCount: 3 }),
  });
  const liqSdk = await createZamaClient(publicClient, liqWallet);

  await waitTx(
    publicClient,
    await liqWallet.writeContract({
      address: mockWbnbAddr,
      abi: ERC20_ABI,
      functionName: "mint",
      args: [liqBorrower.address, 2_000_000n],
    }),
    "Liq Borrower mint 2 tWBNB"
  );
  await waitTx(
    publicClient,
    await liqWallet.writeContract({
      address: mockWbnbAddr,
      abi: ERC20_ABI,
      functionName: "approve",
      args: [cWbnbAddr, 2_000_000n],
    }),
    "Liq Borrower approve cWBNB"
  );
  await waitTx(
    publicClient,
    await liqWallet.writeContract({
      address: cWbnbAddr,
      abi: WRAPPER_ABI,
      functionName: "wrap",
      args: [liqBorrower.address, 2_000_000n],
    }),
    "Liq Borrower wrap 2 cWBNB"
  );
  await waitTx(
    publicClient,
    await liqWallet.writeContract({
      address: cWbnbAddr,
      abi: WRAPPER_ABI,
      functionName: "setOperator",
      args: [cipherLendAddr, Number(operatorUntil)],
    }),
    "Liq Borrower setOperator on cWBNB"
  );

  // Deposit 2 cWBNB ($1,200) and borrow 800 cUSDC (66.7% LTV)
  const encLiqCol = await liqSdk.encrypt({
    values: [{ value: 2_000_000n, type: "euint64" }],
    contractAddress: cipherLendAddr,
    userAddress: liqBorrower.address,
  });
  await waitTx(
    publicClient,
    await liqWallet.writeContract({
      address: cipherLendAddr,
      abi: cipherLendArt.abi,
      functionName: "depositCollateral",
      args: [encLiqCol.encryptedValues[0], encLiqCol.inputProof],
    }),
    "Liq Borrower deposit 2.00 cWBNB"
  );

  const encLiqDebt = await liqSdk.encrypt({
    values: [{ value: 800_000_000n, type: "euint64" }],
    contractAddress: cipherLendAddr,
    userAddress: liqBorrower.address,
  });
  await waitTx(
    publicClient,
    await liqWallet.writeContract({
      address: cipherLendAddr,
      abi: cipherLendArt.abi,
      functionName: "borrow",
      args: [encLiqDebt.encryptedValues[0], encLiqDebt.inputProof],
    }),
    "Liq Borrower borrow 800 cUSDC"
  );

  let underwaterHandle = null;
  let clearUnderwater = false;
  let decryptionProof = "0x";
  let priceLowered = false;

  try {
    // Price shock $600 -> $450 (LTV rises to 88.89% > 82.50% liquidation threshold)
    const priceShockHash = await deployerWallet.writeContract({
      address: cipherLendAddr,
      abi: cipherLendArt.abi,
      functionName: "updatePrice",
      args: [450_000_000n],
    });
    await waitTx(publicClient, priceShockHash, "Oracle price shock $600 -> $450");
    txs.priceShockTo450 = priceShockHash;
    priceLowered = true;

    // Request 1-bit public underwater check
    const reqCheckHash = await deployerWallet.writeContract({
      address: cipherLendAddr,
      abi: cipherLendArt.abi,
      functionName: "requestLiquidationCheck",
      args: [liqBorrower.address],
    });
    const reqCheckReceipt = await waitTx(publicClient, reqCheckHash, "Request 1-bit Liquidation Check");
    txs.requestLiquidationCheck = reqCheckHash;

    for (const log of reqCheckReceipt.logs) {
      try {
        const parsed = decodeEventLog({ abi: cipherLendArt.abi, data: log.data, topics: log.topics });
        if (parsed.eventName === "LiquidationCheckRequested") {
          underwaterHandle = parsed.args.underwaterHandle;
        }
      } catch {}
    }
    if (!underwaterHandle) {
      const chk = await publicClient.readContract({
        address: cipherLendAddr,
        abi: cipherLendArt.abi,
        functionName: "getLiquidationCheck",
        args: [liqBorrower.address],
      });
      underwaterHandle = chk.underwaterHandle;
    }
    console.log(`  1-Bit Underwater Handle: ${underwaterHandle}`);

    // Fetch REAL Zama KMS public decryption + signature proof from BSC Testnet relayer!
    await sleep(10_000);
    const publicDec = await decryptPublicWithRetry(deployerSdk, underwaterHandle);
    clearUnderwater = Boolean(publicDec.clearValues[underwaterHandle]);
    decryptionProof = publicDec.decryptionProof;
    console.log(`  [VERIFIED KMS PUBLIC DECRYPT] isUnderwater=${clearUnderwater} | proofLen=${decryptionProof.length}`);
    if (!clearUnderwater) {
      throw new Error("Expected underwater handle to decrypt to true at $450!");
    }

    // Execute encrypted liquidation with verified KMS proof
    const encMaxRepay = await deployerSdk.encrypt({
      values: [{ value: 1_000_000_000n, type: "euint64" }],
      contractAddress: cipherLendAddr,
      userAddress: deployer.address,
    });
    const execLiqHash = await deployerWallet.writeContract({
      address: cipherLendAddr,
      abi: cipherLendArt.abi,
      functionName: "executeLiquidation",
      args: [liqBorrower.address, encMaxRepay.encryptedValues[0], encMaxRepay.inputProof, true, decryptionProof],
    });
    await waitTx(publicClient, execLiqHash, "Execute Liquidation with Zama KMS Proof");
    txs.executeLiquidation = execLiqHash;
  } finally {
    // A1: Always restore oracle price to $600 even if Phase 4 fails mid-flight
    if (priceLowered) {
      const restorePriceHash = await deployerWallet.writeContract({
        address: cipherLendAddr,
        abi: cipherLendArt.abi,
        functionName: "updatePrice",
        args: [600_000_000n],
      });
      await waitTx(publicClient, restorePriceHash, "Restore Oracle Price $450 -> $600");
      txs.restorePriceTo600 = restorePriceHash;
    }
  }

  const [liveMockCode, liveCWbnbCode, liveLendCode] = await Promise.all([
    publicClient.getCode({ address: mockWbnbAddr }),
    publicClient.getCode({ address: cWbnbAddr }),
    publicClient.getCode({ address: cipherLendAddr }),
  ]);

  // Save public deployment proof manifest (A1: always write fixed public RPC, never custom/keyed env RPC!)
  const manifest = {
    project: "CipherLend",
    network: "BNB Smart Chain Testnet",
    chainId: 97,
    deployedAt: new Date().toISOString(),
    deployBlock: Number(mockReceipt.blockNumber),
    rpcUrl: PUBLIC_BSC_TESTNET_RPC,
    explorerUrl: "https://testnet.bscscan.com",
    zamaProtocol: {
      protocolId: 10001,
      aclHost: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
      fhevmExecutor: "0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08",
      kmsVerifier: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB",
      inputVerifier: "0xDd378841F0125656b97818d9d371e1027Df4c424",
      officialUsdcMock: OFFICIAL_USDC_MOCK,
      officialCUsdcMock: OFFICIAL_CUSDC_MOCK,
    },
    contracts: {
      mockWbnb: mockWbnbAddr,
      confidentialWbnb: cWbnbAddr,
      cipherLend: cipherLendAddr,
    },
    runtimeBytecodeSha256: {
      mockWbnb: sha256Hex(liveMockCode),
      confidentialWbnb: sha256Hex(liveCWbnbCode),
      cipherLend: sha256Hex(liveLendCode),
    },
    riskConfig: {
      initialPriceUsd6: Number(INITIAL_PRICE_USD6),
      maxLtvBps: MAX_LTV_BPS,
      liquidationThresholdBps: LIQ_THRESHOLD_BPS,
      liquidationBonusBps: LIQ_BONUS_BPS,
      maxOracleStalenessSeconds: Number(MAX_STALENESS_SEC),
    },
    demoParticipants: {
      deployerAndLp: deployer.address,
      healthyVaultBorrower: demoBorrower.address,
      authorizedAuditor: demoAuditor.address,
      liquidatedVaultBorrower: liqBorrower.address,
    },
    verifiedLiveResults: {
      healthyVaultVerifiedCollateralRaw: verifiedDemoCol.toString(),
      healthyVaultVerifiedDebtRaw: verifiedDemoDebt.toString(),
      branchlessOverLtvSettledZero: true,
      liquidationUnderwaterHandle: underwaterHandle,
      liquidationKmsCleartext: clearUnderwater,
      liquidationKmsProofBytes: (decryptionProof.length - 2) / 2,
    },
    transactions: txs,
  };

  fs.mkdirSync(path.join(ROOT, "deployments"), { recursive: true });
  const manifestPath = path.join(ROOT, "deployments", "bsc-testnet.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log(`\nSaved public proof manifest -> ${manifestPath}`);

  // A1: Incrementally merge managed keys in .env.local without clobbering unrelated local vars (e.g. VERCEL_OIDC_TOKEN)
  const envPath = path.join(ROOT, ".env.local");
  const managed = {
    BSC_TESTNET_RPC: RPC_URL,
    DEPLOYER_PRIVATE_KEY: deployerPk,
    DEMO_BORROWER_PRIVATE_KEY: demoBorrowerPk,
    DEMO_AUDITOR_PRIVATE_KEY: demoAuditorPk,
    NEXT_PUBLIC_CIPHERLEND_ADDRESS: cipherLendAddr,
    NEXT_PUBLIC_CWB_ADDRESS: cWbnbAddr,
    NEXT_PUBLIC_MOCK_WBNB_ADDRESS: mockWbnbAddr,
  };
  const existingLines = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8").split(/\r?\n/) : [];
  const seenKeys = new Set();
  const merged = existingLines
    .filter((line, idx, arr) => !(idx === arr.length - 1 && line === ""))
    .map((line) => {
      const m = line.match(/^([A-Z0-9_]+)=/);
      if (m && Object.prototype.hasOwnProperty.call(managed, m[1])) {
        seenKeys.add(m[1]);
        return `${m[1]}=${managed[m[1]]}`;
      }
      return line;
    });
  for (const [k, v] of Object.entries(managed)) {
    if (!seenKeys.has(k)) merged.push(`${k}=${v}`);
  }
  fs.writeFileSync(envPath, merged.join("\n") + "\n", "utf8");
  console.log("Incrementally updated local-only .env.local (gitignored).");
  console.log("\nALL LIVE BSC TESTNET DEPLOYMENT & FHE VERIFICATION CHECKS PASSED!");
  deployerSdk.terminate();
  demoSdk.terminate();
  liqSdk.terminate();
  process.exit(0);
}

main().catch((err) => {
  console.error("\n[DEPLOY FAILED]", err);
  process.exit(1);
});
