import { createPublicClient, fallback, http } from "viem";
import {
  BSC_TESTNET_CHAIN,
  BSC_TESTNET_RPC_PRIMARY,
  BSC_TESTNET_RPC_FALLBACK,
} from "./contracts";

export function getBscPublicClient(customRpc?: string) {
  const transports = customRpc
    ? [
        http(customRpc, { timeout: 25_000, retryCount: 2 }),
        http(BSC_TESTNET_RPC_FALLBACK, { timeout: 25_000, retryCount: 2 }),
      ]
    : [
        http(BSC_TESTNET_RPC_PRIMARY, { timeout: 25_000, retryCount: 2 }),
        http(BSC_TESTNET_RPC_FALLBACK, { timeout: 25_000, retryCount: 2 }),
      ];

  return createPublicClient({
    chain: BSC_TESTNET_CHAIN,
    transport: fallback(transports, { rank: false }),
  });
}
