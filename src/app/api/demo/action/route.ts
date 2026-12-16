import { NextRequest, NextResponse } from "next/server";
import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ZamaSDK, memoryStorage } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/viem";
import { bscTestnet as zamaBscTestnet, node as zamaNodeRelayer } from "@zama-fhe/sdk/node";
import { getActiveAddresses } from "@/lib/deployment";
import { getBscPublicClient } from "@/lib/rpc";
import { BSC_TESTNET_CHAIN, CIPHERLEND_ABI } from "@/lib/contracts";
import {
  checkRateLimit,
  checkSameOrigin,
  sanitizeErrorMessage,
  sponsorTxMutex,
} from "@/lib/api-guard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALLOWED_ACTIONS = new Set([
  "depositCollateral",
  "withdrawCollateral",
  "borrow",
  "repay",
  "requestLiquidationCheck",
  "grantAuditorAccess",
  "revokeAuditorAccess",
]);

export async function POST(req: NextRequest) {
  const originCheck = checkSameOrigin(req);
  if (!originCheck.ok) return originCheck.response;

  const rl = checkRateLimit(req, "demo-action", 8, 60_000);
  if (!rl.ok) return rl.response;

  let body: { action?: string; amountRaw?: string };
  try {
    body = (await req.json()) as { action?: string; amountRaw?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const borrowerPk = process.env.DEMO_BORROWER_PRIVATE_KEY as `0x${string}` | undefined;
  const auditorPk = process.env.DEMO_AUDITOR_PRIVATE_KEY as `0x${string}` | undefined;
  if (!borrowerPk) {
    return NextResponse.json({ error: "Demo testnet signer is not configured." }, { status: 503 });
  }

  const active = getActiveAddresses();
  if (!active.deployed) {
    return NextResponse.json({ error: "Contracts are not deployed yet." }, { status: 503 });
  }

  const action = body?.action || "";
  if (!ALLOWED_ACTIONS.has(action)) {
    return NextResponse.json({ error: "Unsupported demo action." }, { status: 400 });
  }

  const borrowerAcc = privateKeyToAccount(borrowerPk);
  const defaultAuditor = auditorPk ? privateKeyToAccount(auditorPk).address : undefined;

  try {
    return await sponsorTxMutex.runExclusive(async () => {
      const publicClient = getBscPublicClient(active.rpcUrl);
      const walletClient = createWalletClient({
        account: borrowerAcc,
        chain: BSC_TESTNET_CHAIN,
        transport: http(active.rpcUrl, { timeout: 20_000, retryCount: 2 }),
      });

      let txHash: `0x${string}`;

      if (action === "requestLiquidationCheck") {
        txHash = await walletClient.writeContract({
          address: active.cipherLend,
          abi: CIPHERLEND_ABI,
          functionName: "requestLiquidationCheck",
          args: [borrowerAcc.address],
        });
      } else if (action === "grantAuditorAccess") {
        // Demo Mode locks auditor ACL strictly to the designated testnet compliance auditor
        if (!defaultAuditor) {
          return NextResponse.json({ error: "Demo compliance auditor not configured." }, { status: 503 });
        }
        txHash = await walletClient.writeContract({
          address: active.cipherLend,
          abi: CIPHERLEND_ABI,
          functionName: "grantAuditorAccess",
          args: [defaultAuditor],
        });
      } else if (action === "revokeAuditorAccess") {
        txHash = await walletClient.writeContract({
          address: active.cipherLend,
          abi: CIPHERLEND_ABI,
          functionName: "revokeAuditorAccess",
          args: [],
        });
      } else {
        if (typeof body.amountRaw !== "string" || !/^\d+$/.test(body.amountRaw)) {
          return NextResponse.json({ error: "Invalid integer amountRaw." }, { status: 400 });
        }
        const rawAmount = BigInt(body.amountRaw);
        const maxDemoCap =
          action === "depositCollateral" || action === "withdrawCollateral"
            ? 10_000_000n
            : 10_000_000_000n;
        if (rawAmount <= 0n || rawAmount > maxDemoCap) {
          return NextResponse.json(
            { error: "Demo amount out of allowed testnet bounds." },
            { status: 400 }
          );
        }

        const config = createConfig({
          chains: [zamaBscTestnet],
          publicClient,
          walletClient,
          relayers: {
            [zamaBscTestnet.id]: zamaNodeRelayer({ timeout: 32_000 }),
          },
          storage: memoryStorage,
        });
        const sdk = new ZamaSDK(config);

        try {
          const enc = await sdk.encrypt({
            values: [{ value: rawAmount, type: "euint64" }],
            contractAddress: active.cipherLend,
            userAddress: borrowerAcc.address,
          });

          txHash = await walletClient.writeContract({
            address: active.cipherLend,
            abi: CIPHERLEND_ABI,
            functionName: action as
              | "depositCollateral"
              | "withdrawCollateral"
              | "borrow"
              | "repay",
            args: [enc.encryptedValues[0], enc.inputProof],
          });
        } finally {
          sdk.terminate();
        }
      }

      const receipt = await publicClient.waitForTransactionReceipt({
        hash: txHash,
        confirmations: 1,
        timeout: 25_000,
      });

      if (receipt.status !== "success") {
        return NextResponse.json(
          {
            ok: false,
            error: "On-chain transaction reverted.",
            action,
            txHash,
            blockNumber: Number(receipt.blockNumber),
          },
          { status: 422 }
        );
      }

      return NextResponse.json({
        ok: true,
        action,
        txHash,
        blockNumber: Number(receipt.blockNumber),
        gasUsed: receipt.gasUsed.toString(),
        borrowerAddress: borrowerAcc.address,
      });
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: sanitizeErrorMessage(err, "Testnet demo transaction failed") },
      { status: 500 }
    );
  }
}
