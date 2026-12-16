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
  const requestedHandle = body?.handle ? validateBytes32(body.handle) : null;
  if (!borrower) {
    return NextResponse.json(
      { error: "Valid CipherLend borrower EVM address is required to scope KMS verification." },
      { status: 400 }
    );
  }

  try {
    const active = getActiveAddresses();
    if (!active.deployed) {
      return NextResponse.json({ error: "CipherLend contracts not deployed yet." }, { status: 503 });
    }

    const publicClient = getBscPublicClient(active.rpcUrl);

    // Restrict KMS proxy strictly to the authentic on-chain handle registered on CipherLend for `borrower`
    const check = await publicClient.readContract({
      address: active.cipherLend,
      abi: CIPHERLEND_ABI,
      functionName: "getLiquidationCheck",
      args: [borrower],
    });
    const onChainHandle = check.underwaterHandle;
    if (!onChainHandle || onChainHandle === ZERO_HANDLE) {
      return NextResponse.json(
        { error: "No liquidation check handle registered on CipherLend for this borrower." },
        { status: 404 }
      );
    }
    if (requestedHandle && requestedHandle.toLowerCase() !== onChainHandle.toLowerCase()) {
      return NextResponse.json(
        { error: "Requested handle does not match the borrower's active CipherLend liquidation check." },
        { status: 400 }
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
      const clearVal = result.clearValues[onChainHandle];
      return NextResponse.json({
        borrower,
        handle: onChainHandle,
        isUnderwater: Boolean(clearVal),
        clearValue: typeof clearVal === "bigint" ? clearVal.toString() : clearVal,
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
