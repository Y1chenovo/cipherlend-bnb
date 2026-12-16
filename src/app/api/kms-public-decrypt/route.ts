import { NextRequest, NextResponse } from "next/server";
import { ZamaSDK, createConfig, memoryStorage } from "@zama-fhe/sdk";
import { ViemProvider } from "@zama-fhe/sdk/viem";
import { bscTestnet as zamaBscTestnet, node as zamaNodeRelayer } from "@zama-fhe/sdk/node";
import { getActiveAddresses } from "@/lib/deployment";
import { getBscPublicClient } from "@/lib/rpc";
import {
  checkRateLimit,
  checkSameOrigin,
  sanitizeErrorMessage,
  validateBytes32,
  validateEvmAddress,
} from "@/lib/api-guard";
import { CIPHERLEND_ABI, ZERO_HANDLE } from "@/lib/contracts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const originCheck = checkSameOrigin(req);
  if (!originCheck.ok) return originCheck.response;

  const rl = checkRateLimit(req, "kms-public-decrypt", 20, 60_000);
  if (!rl.ok) return rl.response;

  let body: { handle?: unknown; borrower?: unknown };
  try {
    body = (await req.json()) as { handle?: unknown; borrower?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const borrower = validateEvmAddress(body?.borrower);
  if (!borrower) {
    return NextResponse.json(
      { error: "Valid CipherLend borrower EVM address is required to scope KMS verification." },
      { status: 400 }
    );
  }

  // A2: Reject malformed optional handle with 400 instead of silently ignoring it
  let requestedHandle: `0x${string}` | null = null;
  if (body?.handle !== undefined && body?.handle !== null && body?.handle !== "") {
    requestedHandle = validateBytes32(body.handle);
    if (!requestedHandle) {
      return NextResponse.json(
        { error: "Malformed optional handle; expected 32-byte 0x-prefixed hex." },
        { status: 400 }
      );
    }
  }

  try {
    const active = getActiveAddresses();
    if (!active.deployed) {
      return NextResponse.json({ error: "CipherLend contracts not deployed yet." }, { status: 503 });
    }

    const publicClient = getBscPublicClient(active.rpcUrl);
    const snapshotBlock = await publicClient.getBlockNumber();

    // Pin check & active-status lookup to the exact same block
    const [check, isActive] = await Promise.all([
      publicClient.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "getLiquidationCheck",
        args: [borrower],
        blockNumber: snapshotBlock,
      }),
      publicClient.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "isLiquidationCheckActive",
        args: [borrower],
        blockNumber: snapshotBlock,
      }),
    ]);

    const onChainHandle = check.underwaterHandle;
    if (!onChainHandle || onChainHandle === ZERO_HANDLE || check.requestedAt === 0n) {
      return NextResponse.json(
        { error: "No liquidation check registered on CipherLend for this borrower." },
        { status: 404 }
      );
    }
    if (requestedHandle && requestedHandle.toLowerCase() !== onChainHandle.toLowerCase()) {
      return NextResponse.json(
        { error: "Requested handle does not match the borrower's active CipherLend liquidation check." },
        { status: 409 }
      );
    }
    if (check.executed) {
      return NextResponse.json(
        { error: "This liquidation check has already been executed." },
        { status: 409 }
      );
    }
    if (!isActive) {
      return NextResponse.json(
        { error: "This liquidation check is expired or stale for the current oracle epoch." },
        { status: 409 }
      );
    }

    const config = createConfig({
      chains: [zamaBscTestnet],
      provider: new ViemProvider({ publicClient }),
      relayers: {
        [zamaBscTestnet.id]: zamaNodeRelayer({ timeout: 35_000 }),
      },
      storage: memoryStorage,
    });
    const sdk = new ZamaSDK(config);

    try {
      const result = await sdk.decryption.decryptPublicValues([onChainHandle]);
      const clearMap = result?.clearValues as Record<string, unknown> | undefined;
      if (!clearMap || !Object.prototype.hasOwnProperty.call(clearMap, onChainHandle)) {
        return NextResponse.json(
          { error: "Zama KMS returned an incomplete decryption response (missing clear value)." },
          { status: 502 }
        );
      }

      const rawVal = clearMap[onChainHandle];
      let isUnderwater: boolean;
      if (typeof rawVal === "boolean") {
        isUnderwater = rawVal;
      } else if (rawVal === 0n || rawVal === 1n) {
        isUnderwater = rawVal === 1n;
      } else if (rawVal === 0 || rawVal === 1) {
        isUnderwater = rawVal === 1;
      } else {
        return NextResponse.json(
          { error: "Zama KMS returned a non-boolean clear value for ebool handle." },
          { status: 502 }
        );
      }

      if (!result.decryptionProof || typeof result.decryptionProof !== "string" || result.decryptionProof.length < 4) {
        return NextResponse.json(
          { error: "Zama KMS response omitted decryptionProof." },
          { status: 502 }
        );
      }

      return NextResponse.json({
        borrower,
        snapshotBlock: Number(snapshotBlock),
        handle: onChainHandle,
        isUnderwater,
        clearValue: typeof rawVal === "bigint" ? rawVal.toString() : rawVal,
        decryptionProof: result.decryptionProof,
        abiEncodedClearValues: result.abiEncodedClearValues,
        proofBytes: (result.decryptionProof.length - 2) / 2,
      });
    } finally {
      sdk.terminate();
    }
  } catch (err) {
    return NextResponse.json(
      {
        error: sanitizeErrorMessage(
          err,
          "Zama KMS public decryption failed. Ensure the check was requested and wait ~10s after confirmation."
        ),
      },
      { status: 502 }
    );
  }
}
