import { NextRequest, NextResponse } from "next/server";
import { getActiveAddresses } from "@/lib/deployment";
import { getBscPublicClient } from "@/lib/rpc";
import {
  CIPHERLEND_ABI,
  ERC20_MOCK_ABI,
  ERC7984_WRAPPER_ABI,
  ZERO_HANDLE,
} from "@/lib/contracts";
import {
  checkRateLimit,
  sanitizeErrorMessage,
  validateEvmAddress,
} from "@/lib/api-guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const rl = checkRateLimit(req, "position", 60, 60_000);
  if (!rl.ok) return rl.response;

  const address = validateEvmAddress(req.nextUrl.searchParams.get("address"));
  if (!address) {
    return NextResponse.json({ error: "Invalid or missing EVM address." }, { status: 400 });
  }

  try {
    const active = getActiveAddresses();
    if (!active.deployed) {
      return NextResponse.json({ error: "CipherLend contracts are not deployed yet." }, { status: 503 });
    }

    const client = getBscPublicClient(active.rpcUrl);
    // Pin all 11 reads to one consistent block snapshot (A6); accept optional recent blockNumber from /api/protocol
    const latestBlock = await client.getBlockNumber();
    const requestedBlockParam = req.nextUrl.searchParams.get("blockNumber");
    let snapshotBlock = latestBlock;
    if (requestedBlockParam && /^\d+$/.test(requestedBlockParam)) {
      const requested = BigInt(requestedBlockParam);
      if (requested <= latestBlock && latestBlock - requested <= 256n) {
        snapshotBlock = requested;
      }
    }
    const fetchedAt = new Date().toISOString();

    const [
      positionTuple,
      liqCheck,
      isCheckActive,
      liquidityTuple,
      cWbnbBalanceHandle,
      cUsdcBalanceHandle,
      wbnbBalance,
      usdcBalance,
      cWbnbOperator,
      cUsdcOperator,
      nativeBalance,
    ] = await Promise.all([
      client.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "getPositionHandles",
        args: [address],
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "getLiquidationCheck",
        args: [address],
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "isLiquidationCheckActive",
        args: [address],
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "getLiquidityHandles",
        args: [address],
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.confidentialWbnb,
        abi: ERC7984_WRAPPER_ABI,
        functionName: "confidentialBalanceOf",
        args: [address],
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.officialCUsdcMock,
        abi: ERC7984_WRAPPER_ABI,
        functionName: "confidentialBalanceOf",
        args: [address],
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.mockWbnb,
        abi: ERC20_MOCK_ABI,
        functionName: "balanceOf",
        args: [address],
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.officialUsdcMock,
        abi: ERC20_MOCK_ABI,
        functionName: "balanceOf",
        args: [address],
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.confidentialWbnb,
        abi: ERC7984_WRAPPER_ABI,
        functionName: "isOperator",
        args: [address, active.cipherLend],
        blockNumber: snapshotBlock,
      }),
      client.readContract({
        address: active.officialCUsdcMock,
        abi: ERC7984_WRAPPER_ABI,
        functionName: "isOperator",
        args: [address, active.cipherLend],
        blockNumber: snapshotBlock,
      }),
      client.getBalance({ address, blockNumber: snapshotBlock }),
    ]);

    return NextResponse.json({
      address,
      snapshotBlock: Number(snapshotBlock),
      fetchedAt,
      nativeTbnbWei: nativeBalance.toString(),
      position: {
        collateralHandle: positionTuple[0] || ZERO_HANDLE,
        debtHandle: positionTuple[1] || ZERO_HANDLE,
        positionNonce: Number(positionTuple[2]),
        authorizedAuditor: positionTuple[3],
        hasPosition: Boolean(positionTuple[4]),
      },
      lpDepositHandle: liquidityTuple[0] || ZERO_HANDLE,
      walletBalances: {
        mockWbnbRaw: wbnbBalance.toString(),
        officialUsdcRaw: usdcBalance.toString(),
        cWbnbHandle: cWbnbBalanceHandle || ZERO_HANDLE,
        cUsdcHandle: cUsdcBalanceHandle || ZERO_HANDLE,
      },
      operators: {
        cWbnbApproved: Boolean(cWbnbOperator),
        cUsdcApproved: Boolean(cUsdcOperator),
      },
      liquidationCheck: {
        underwaterHandle: liqCheck.underwaterHandle || ZERO_HANDLE,
        requester: liqCheck.requester,
        positionNonce: Number(liqCheck.positionNonce),
        oracleEpoch: Number(liqCheck.oracleEpoch),
        requestedAt: Number(liqCheck.requestedAt),
        expiresAt: Number(liqCheck.expiresAt),
        executed: Boolean(liqCheck.executed),
        isActive: Boolean(isCheckActive),
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err, "Failed to query position handles") },
      { status: 502 }
    );
  }
}
