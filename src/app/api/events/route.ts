import { NextRequest, NextResponse } from "next/server";
import { decodeEventLog } from "viem";
import { getActiveAddresses } from "@/lib/deployment";
import { getBscPublicClient } from "@/lib/rpc";
import { CIPHERLEND_ABI } from "@/lib/contracts";
import { checkRateLimit, sanitizeErrorMessage } from "@/lib/api-guard";

export const dynamic = "force-dynamic";

interface DecodedEventItem {
  eventName: string;
  txHash: string;
  blockNumber: number;
  logIndex: number;
  args: Record<string, string | number | boolean>;
}

export async function GET(req: NextRequest) {
  const rl = checkRateLimit(req, "events", 45, 60_000);
  if (!rl.ok) return rl.response;

  try {
    const active = getActiveAddresses();
    if (!active.deployed) {
      return NextResponse.json({
        events: [],
        latestBlock: 0,
        scannedRanges: [],
        partial: false,
        truncated: false,
        totalDecoded: 0,
      });
    }

    const client = getBscPublicClient(active.rpcUrl);
    const latestBlock = await client.getBlockNumber();
    const deployBlock = BigInt(active.manifest?.deployBlock || 0);

    // BSC Testnet public RPC caps eth_getLogs span (~4,500 blocks/chunk).
    const ranges: Array<[bigint, bigint]> = [];
    const CHUNK = 4_500n;
    const recentFrom = latestBlock > CHUNK ? latestBlock - CHUNK : 0n;
    const clampedRecentFrom = deployBlock > recentFrom ? deployBlock : recentFrom;
    ranges.push([clampedRecentFrom, latestBlock]);

    let hasMiddleGap = false;
    if (deployBlock > 0n && deployBlock < clampedRecentFrom) {
      const deployTo =
        deployBlock + CHUNK < clampedRecentFrom - 1n
          ? deployBlock + CHUNK
          : clampedRecentFrom - 1n;
      ranges.push([deployBlock, deployTo]);
      if (deployTo + 1n < clampedRecentFrom) {
        hasMiddleGap = true;
      }
    }

    const allLogs = [];
    const scannedRanges: Array<{ fromBlock: number; toBlock: number }> = [];
    let succeededChunks = 0;
    let failedChunks = 0;

    for (const [fromBlock, toBlock] of ranges) {
      try {
        const logs = await client.getLogs({
          address: active.cipherLend,
          fromBlock,
          toBlock,
        });
        allLogs.push(...logs);
        scannedRanges.push({ fromBlock: Number(fromBlock), toBlock: Number(toBlock) });
        succeededChunks += 1;
      } catch {
        const tightFrom = toBlock > 1_500n ? toBlock - 1_500n : fromBlock;
        try {
          const logs = await client.getLogs({
            address: active.cipherLend,
            fromBlock: tightFrom,
            toBlock,
          });
          allLogs.push(...logs);
          scannedRanges.push({ fromBlock: Number(tightFrom), toBlock: Number(toBlock) });
          succeededChunks += 1;
          if (tightFrom > fromBlock) hasMiddleGap = true;
        } catch {
          failedChunks += 1;
        }
      }
    }

    // A5: Never disguise total RPC failure as an empty 200 log stream
    if (succeededChunks === 0) {
      return NextResponse.json(
        { error: "Unable to query on-chain event logs from BSC Testnet RPC." },
        { status: 502 }
      );
    }

    const seen = new Set<string>();
    const decoded: DecodedEventItem[] = [];

    for (const log of allLogs) {
      const key = `${log.transactionHash}:${log.logIndex}`;
      if (seen.has(key)) continue;
      seen.add(key);

      try {
        const parsed = decodeEventLog({
          abi: CIPHERLEND_ABI,
          data: log.data,
          topics: log.topics,
        });
        const cleanArgs: Record<string, string | number | boolean> = {};
        if (parsed.args && typeof parsed.args === "object") {
          for (const [k, v] of Object.entries(parsed.args as Record<string, unknown>)) {
            if (/^\d+$/.test(k)) continue;
            if (typeof v === "bigint") cleanArgs[k] = v.toString();
            else if (typeof v === "boolean" || typeof v === "number" || typeof v === "string") {
              cleanArgs[k] = v;
            }
          }
        }
        decoded.push({
          eventName: parsed.eventName,
          txHash: log.transactionHash,
          blockNumber: Number(log.blockNumber),
          logIndex: Number(log.logIndex),
          args: cleanArgs,
        });
      } catch {
        // Ignore unrecognized non-CipherLend logs
      }
    }

    decoded.sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex);

    return NextResponse.json({
      latestBlock: Number(latestBlock),
      scannedRanges,
      partial: hasMiddleGap || failedChunks > 0,
      truncated: decoded.length > 60,
      totalDecoded: decoded.length,
      events: decoded.slice(0, 60),
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err, "Failed to query on-chain event logs") },
      { status: 502 }
    );
  }
}
