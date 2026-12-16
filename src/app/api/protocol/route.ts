import { NextRequest, NextResponse } from "next/server";
import { privateKeyToAccount } from "viem/accounts";
import { getActiveAddresses } from "@/lib/deployment";
import { getBscPublicClient } from "@/lib/rpc";
import { CIPHERLEND_ABI, ZAMA_BSC_TESTNET, ZERO_HANDLE } from "@/lib/contracts";
import { checkRateLimit, sanitizeErrorMessage } from "@/lib/api-guard";

export const dynamic = "force-dynamic";

function checkKeyAlignment(pk: string | undefined, expectedAddress: string | undefined): boolean {
  if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk.trim())) return false;
  try {
    const derived = privateKeyToAccount(pk.trim() as `0x${string}`).address;
    if (!expectedAddress) return true;
    return derived.toLowerCase() === expectedAddress.toLowerCase();
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest) {
  const rl = checkRateLimit(req, "protocol", 60, 60_000);
  if (!rl.ok) return rl.response;

  try {
    const active = getActiveAddresses();
    const client = getBscPublicClient(active.rpcUrl);
    const snapshotBlock = await client.getBlockNumber();
    const fetchedAt = new Date().toISOString();

    const expectedBorrower = active.manifest?.demoParticipants?.healthyVaultBorrower;
    const expectedAuditor = active.manifest?.demoParticipants?.authorizedAuditor;
    const borrowerAligned = checkKeyAlignment(process.env.DEMO_BORROWER_PRIVATE_KEY, expectedBorrower);
    const auditorAligned = checkKeyAlignment(process.env.DEMO_AUDITOR_PRIVATE_KEY, expectedAuditor);

    const demoCapabilities = {
      borrowerAligned,
      auditorAligned,
      canWrite: active.deployed && borrowerAligned,
      canDecryptBorrower: active.deployed && borrowerAligned,
      canDecryptAuditor: active.deployed && auditorAligned,
    };
    const demoConfigured = demoCapabilities.canWrite;

    if (!active.deployed) {
      return NextResponse.json({
        deployed: false,
        chainId: 97,
        blockNumber: Number(snapshotBlock),
        snapshotBlock: Number(snapshotBlock),
        fetchedAt,
        zamaProtocol: ZAMA_BSC_TESTNET,
        demoConfigured: false,
        demoCapabilities,
        manifest: null,
        liveState: null,
      });
    }

    const demoAddr =
      active.manifest?.demoParticipants?.deployerAndLp ||
      "0x0000000000000000000000000000000000000000";

    // Pin all reads to the exact same block height for single-snapshot consistency (A6)
    const [
      configTuple,
      protocolId,
      uniqueBorrowers,
      checkRequests,
      liquidationsExecuted,
      liquidityHandles,
    ] = await Promise.all([
      client.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "getProtocolConfig",
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "confidentialProtocolId",
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "totalUniqueBorrowers",
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "totalCheckRequests",
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "totalLiquidationsExecuted",
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "getLiquidityHandles",
        args: [demoAddr],
        blockNumber: snapshotBlock,
      }),
    ]);

    return NextResponse.json({
      deployed: true,
      chainId: 97,
      blockNumber: Number(snapshotBlock),
      snapshotBlock: Number(snapshotBlock),
      fetchedAt,
      demoConfigured,
      demoCapabilities,
      zamaProtocol: ZAMA_BSC_TESTNET,
      addresses: {
        cipherLend: active.cipherLend,
        confidentialWbnb: active.confidentialWbnb,
        mockWbnb: active.mockWbnb,
        officialUsdcMock: active.officialUsdcMock,
        officialCUsdcMock: active.officialCUsdcMock,
      },
      liveState: {
        confidentialProtocolId: Number(protocolId),
        collateralToken: configTuple[0],
        debtToken: configTuple[1],
        collateralPriceUsd6: configTuple[2].toString(),
        oracleEpoch: Number(configTuple[3]),
        lastOracleUpdate: Number(configTuple[4]),
        maxOracleStaleness: Number(configTuple[5]),
        maxLtvBps: Number(configTuple[6]),
        liquidationThresholdBps: Number(configTuple[7]),
        liquidationBonusBps: Number(configTuple[8]),
        paused: Boolean(configTuple[9]),
        totalUniqueBorrowers: Number(uniqueBorrowers),
        totalCheckRequests: Number(checkRequests),
        totalLiquidationsExecuted: Number(liquidationsExecuted),
        encryptedPoolHandles: {
          poolAvailableHandle: liquidityHandles[1] || ZERO_HANDLE,
          totalSuppliedHandle: liquidityHandles[2] || ZERO_HANDLE,
          totalDebtHandle: liquidityHandles[3] || ZERO_HANDLE,
          totalCollateralHandle: liquidityHandles[4] || ZERO_HANDLE,
        },
      },
      manifest: active.manifest,
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err, "Failed to query BSC Testnet protocol state") },
      { status: 502 }
    );
  }
}
