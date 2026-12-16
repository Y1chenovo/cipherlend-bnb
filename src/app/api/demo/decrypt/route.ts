import { NextRequest, NextResponse } from "next/server";
import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ZamaSDK, memoryStorage } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/viem";
import { bscTestnet as zamaBscTestnet, node as zamaNodeRelayer } from "@zama-fhe/sdk/node";
import { getActiveAddresses } from "@/lib/deployment";
import { getBscPublicClient } from "@/lib/rpc";
import { BSC_TESTNET_CHAIN, CIPHERLEND_ABI, ERC7984_WRAPPER_ABI, ZERO_HANDLE } from "@/lib/contracts";
import { checkRateLimit, checkSameOrigin, sanitizeErrorMessage } from "@/lib/api-guard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const originCheck = checkSameOrigin(req);
  if (!originCheck.ok) return originCheck.response;

  const rl = checkRateLimit(req, "demo-decrypt", 15, 60_000);
  if (!rl.ok) return rl.response;

  let role: "borrower" | "auditor" = "borrower";
  try {
    const raw = await req.text();
    if (raw.trim().length > 0) {
      const parsed = JSON.parse(raw) as { role?: string };
      role = parsed.role === "auditor" ? "auditor" : "borrower";
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  try {
    const borrowerPk = process.env.DEMO_BORROWER_PRIVATE_KEY as `0x${string}` | undefined;
    const auditorPk = process.env.DEMO_AUDITOR_PRIVATE_KEY as `0x${string}` | undefined;
    if (!borrowerPk) {
      return NextResponse.json(
        { error: "Server testnet demo wallet is not configured." },
        { status: 503 }
      );
    }

    const active = getActiveAddresses();
    if (!active.deployed) {
      return NextResponse.json({ error: "Contracts not deployed yet." }, { status: 503 });
    }

    const borrowerAcc = privateKeyToAccount(borrowerPk);
    const signerPk = role === "auditor" ? auditorPk : borrowerPk;
    if (!signerPk) {
      return NextResponse.json({ error: "Demo auditor key is not configured." }, { status: 503 });
    }
    const signerAcc = privateKeyToAccount(signerPk);

    const publicClient = getBscPublicClient(active.rpcUrl);
    const walletClient = createWalletClient({
      account: signerAcc,
      chain: BSC_TESTNET_CHAIN,
      transport: http(active.rpcUrl, { timeout: 20_000, retryCount: 2 }),
    });

    const [positionTuple, cWbnbHandle, cUsdcHandle] = await Promise.all([
      publicClient.readContract({
        address: active.cipherLend,
        abi: CIPHERLEND_ABI,
        functionName: "getPositionHandles",
        args: [borrowerAcc.address],
      }),
      publicClient.readContract({
        address: active.confidentialWbnb,
        abi: ERC7984_WRAPPER_ABI,
        functionName: "confidentialBalanceOf",
        args: [borrowerAcc.address],
      }),
      publicClient.readContract({
        address: active.officialCUsdcMock,
        abi: ERC7984_WRAPPER_ABI,
        functionName: "confidentialBalanceOf",
        args: [borrowerAcc.address],
      }),
    ]);

    const colHandle = positionTuple[0] || ZERO_HANDLE;
    const debtHandle = positionTuple[1] || ZERO_HANDLE;

    const allCandidates: Array<{ encryptedValue: `0x${string}`; contractAddress: `0x${string}` }> = [
      { encryptedValue: colHandle, contractAddress: active.cipherLend },
      { encryptedValue: debtHandle, contractAddress: active.cipherLend },
    ];
    if (role === "borrower") {
      allCandidates.push(
        { encryptedValue: cWbnbHandle || ZERO_HANDLE, contractAddress: active.confidentialWbnb },
        { encryptedValue: cUsdcHandle || ZERO_HANDLE, contractAddress: active.officialCUsdcMock }
      );
    }

    // Filter out uninitialized ZERO_HANDLE slots before querying Zama KMS (maps directly to 0n)
    const nonZeroInputs = allCandidates.filter((item) => item.encryptedValue !== ZERO_HANDLE);
    let decrypted: Record<string, unknown> = {};

    if (nonZeroInputs.length > 0) {
      const config = createConfig({
        chains: [zamaBscTestnet],
        publicClient,
        walletClient,
        relayers: {
          [zamaBscTestnet.id]: zamaNodeRelayer({ timeout: 35_000 }),
        },
        storage: memoryStorage,
      });
      const sdk = new ZamaSDK(config);
      try {
        decrypted = await sdk.decryption.decryptValues(nonZeroInputs);
      } finally {
        sdk.terminate();
      }
    }

    const readBig = (h: `0x${string}`) =>
      h === ZERO_HANDLE ? 0n : BigInt(String(decrypted[h] ?? 0n));

    return NextResponse.json({
      role,
      borrowerAddress: borrowerAcc.address,
      signerAddress: signerAcc.address,
      positionNonce: Number(positionTuple[2]),
      authorizedAuditor: positionTuple[3],
      handles: {
        collateralHandle: colHandle,
        debtHandle,
      },
      decrypted: {
        collateralRaw: readBig(colHandle).toString(),
        debtRaw: readBig(debtHandle).toString(),
        walletCWbnbRaw: role === "borrower" ? readBig(cWbnbHandle || ZERO_HANDLE).toString() : null,
        walletCUsdcRaw: role === "borrower" ? readBig(cUsdcHandle || ZERO_HANDLE).toString() : null,
      },
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isAclDenial = /not.*allow|entitle|unauthorized|acl|permission|forbidden/i.test(rawMsg);
    return NextResponse.json(
      {
        error: sanitizeErrorMessage(
          err,
          isAclDenial
            ? "Decryption rejected by Zama ACL (auditor access may be revoked)."
            : "Zama relayer or RPC call failed."
        ),
      },
      { status: isAclDenial ? 403 : 502 }
    );
  }
}
