import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createPublicClient, http, parseAbi } from "viem";
import { bscTestnet } from "viem/chains";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const CIPHERLEND_ABI = parseAbi([
  "function confidentialProtocolId() view returns (uint256)",
  "function getProtocolConfig() view returns (address,address,uint64,uint64,uint64,uint64,uint16,uint16,uint16,bool)",
  "function totalUniqueBorrowers() view returns (uint64)",
  "function totalCheckRequests() view returns (uint64)",
  "function totalLiquidationsExecuted() view returns (uint64)",
  "function getPositionHandles(address) view returns (bytes32,bytes32,uint64,address,bool)",
]);

function sha256Hex(hex) {
  const clean = (hex || "").replace(/^0x/, "").toLowerCase();
  return crypto.createHash("sha256").update(Buffer.from(clean, "hex")).digest("hex");
}

function assert(cond, msg) {
  if (!cond) throw new Error(`VERIFICATION FAILED: ${msg}`);
}

async function main() {
  const manifestPath = path.join(ROOT, "deployments", "bsc-testnet.json");
  assert(fs.existsSync(manifestPath), "deployments/bsc-testnet.json not found");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  const client = createPublicClient({
    chain: bscTestnet,
    transport: http(process.env.BSC_TESTNET_RPC || manifest.rpcUrl, { timeout: 45_000, retryCount: 3 }),
  });

  const chainId = await client.getChainId();
  assert(chainId === 97, `Expected chainId 97, got ${chainId}`);

  // 1. Live runtime bytecode presence & exact SHA-256 match verification
  for (const [name, addr] of Object.entries(manifest.contracts)) {
    const code = await client.getCode({ address: addr });
    assert(code && code !== "0x" && code.length > 100, `No live bytecode at ${name} (${addr})`);
    const liveHash = sha256Hex(code);
    assert(
      liveHash === manifest.runtimeBytecodeSha256[name],
      `Live bytecode SHA-256 mismatch for ${name}: expected ${manifest.runtimeBytecodeSha256[name]}, got ${liveHash}`
    );
    console.log(`[OK] Live bytecode ${name} (${addr}): ${(code.length - 2) / 2} bytes | sha256=${liveHash.slice(0, 16)}… (EXACT MATCH)`);
  }

  // 2. Live CipherLend protocol config & Zama protocolId verification
  const protoId = await client.readContract({
    address: manifest.contracts.cipherLend,
    abi: CIPHERLEND_ABI,
    functionName: "confidentialProtocolId",
  });
  assert(protoId === 10001n, `Expected Zama Testnet protocolId 10001, got ${protoId}`);

  const cfg = await client.readContract({
    address: manifest.contracts.cipherLend,
    abi: CIPHERLEND_ABI,
    functionName: "getProtocolConfig",
  });
  assert(
    cfg[0].toLowerCase() === manifest.contracts.confidentialWbnb.toLowerCase(),
    "collateralToken mismatch"
  );
  assert(
    cfg[1].toLowerCase() === manifest.zamaProtocol.officialCUsdcMock.toLowerCase(),
    "debtToken mismatch vs official cUSDCMock"
  );
  assert(cfg[6] === 7500 && cfg[7] === 8250 && cfg[8] === 500, "Risk params mismatch");
  assert(cfg[9] === false, "Protocol unexpectedly paused");

  const uniqueBorrowers = await client.readContract({
    address: manifest.contracts.cipherLend,
    abi: CIPHERLEND_ABI,
    functionName: "totalUniqueBorrowers",
  });
  const totalChecks = await client.readContract({
    address: manifest.contracts.cipherLend,
    abi: CIPHERLEND_ABI,
    functionName: "totalCheckRequests",
  });
  const totalLiqs = await client.readContract({
    address: manifest.contracts.cipherLend,
    abi: CIPHERLEND_ABI,
    functionName: "totalLiquidationsExecuted",
  });

  assert(uniqueBorrowers >= 2n, `Expected >= 2 unique borrowers, got ${uniqueBorrowers}`);
  assert(totalChecks >= 1n, `Expected >= 1 liquidation check, got ${totalChecks}`);
  assert(totalLiqs >= 1n, `Expected >= 1 executed liquidation, got ${totalLiqs}`);
  console.log(
    `[OK] On-chain telemetry: price=$${Number(cfg[2]) / 1e6}, epoch=${cfg[3]}, borrowers=${uniqueBorrowers}, checks=${totalChecks}, liquidations=${totalLiqs}`
  );

  // 3. Verify every recorded transaction succeeded on BSC Testnet
  for (const [label, txHash] of Object.entries(manifest.transactions)) {
    const receipt = await client.getTransactionReceipt({ hash: txHash });
    assert(receipt && receipt.status === "success", `TX ${label} (${txHash}) not successful`);
    console.log(`[OK] TX ${label}: ${txHash} (block ${receipt.blockNumber})`);
  }

  console.log("\nALL READ-ONLY LIVE BSC TESTNET VERIFICATIONS PASSED (100% MATCH).");
}

main().catch((err) => {
  console.error("\n[VERIFY FAILED]", err.message || err);
  process.exit(1);
});
