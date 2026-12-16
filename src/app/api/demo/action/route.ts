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

  const active = getActiveAddresses();
  if (!active.deployed) {
    return NextResponse.json({ error: "Contracts are not deployed yet." }, { status: 503 });
  }

  const action = body?.action || "";
  if (!ALLOWED_ACTIONS.has(action)) {
    return NextResponse.json({ error: "Unsupported demo action." }, { status: 400 });
  }

  // A3: Parse and verify signer keys cleanly inside try/catch
  let borrowerAcc: ReturnType<typeof privateKeyToAccount>;
  let defaultAuditor: `0x${string}` | undefined;
  try {
    const borrowerPk = process.env.DEMO_BORROWER_PRIVATE_KEY?.trim();
    const auditorPk = process.env.DEMO_AUDITOR_PRIVATE_KEY?.trim();
    if (!borrowerPk || !/^0x[0-9a-fA-F]{64}$/.test(borrowerPk)) {
      return NextResponse.json({ error: "Demo testnet signer is not configured." }, { status: 503 });
    }
    borrowerAcc = privateKeyToAccount(borrowerPk as `0x${string}`);
    const expectedBorrower = active.manifest?.demoParticipants?.healthyVaultBorrower;
    if (expectedBorrower && borrowerAcc.address.toLowerCase() !== expectedBorrower.toLowerCase()) {
      return NextResponse.json(
        { error: "Demo signer configuration mismatch; demo writes disabled." },
        { status: 503 }
      );
    }
    if (auditorPk && /^0x[0-9a-fA-F]{64}$/.test(auditorPk)) {
      const derivedAuditor = privateKeyToAccount(auditorPk as `0x${string}`).address;
      const expectedAuditor = active.manifest?.demoParticipants?.authorizedAuditor;
      if (!expectedAuditor || derivedAuditor.toLowerCase() === expectedAuditor.toLowerCase()) {
        defaultAuditor = derivedAuditor;
      }
    }
  } catch {
    return NextResponse.json({ error: "Invalid demo signer configuration." }, { status: 503 });
  }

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
            [zamaBscTestnet.id]: zamaNodeRelayer({ timeout: 30_000 }),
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

      // A3: Separate broadcast from receipt wait so a slow confirmation never discards txHash
      try {
        const receipt = await publicClient.waitForTransactionReceipt({
          hash: txHash,
          confirmations: 1,
          timeout: 24_000,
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
          pending: false,
          action,
          txHash,
          blockNumber: Number(receipt.blockNumber),
          gasUsed: receipt.gasUsed.toString(),
          borrowerAddress: borrowerAcc.address,
        });
      } catch {
        return NextResponse.json(
          {
            ok: true,
            pending: true,
            action,
            txHash,
            borrowerAddress: borrowerAcc.address,
            message: "Transaction broadcast to BSC Testnet; awaiting block confirmation.",
          },
          { status: 202 }
        );
      }
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: sanitizeErrorMessage(err, "Testnet demo transaction failed") },
      { status: 500 }
    );
  }
}
