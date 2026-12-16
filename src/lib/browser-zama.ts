"use client";

import type { Address, EIP1193Provider } from "viem";
import { BSC_TESTNET_EXPLORER, BSC_TESTNET_RPC_PRIMARY } from "./explorer";

declare global {
  interface Window {
    ethereum?: EIP1193Provider & {
      request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
    };
  }
}

export const BSC_TESTNET_HEX_CHAIN_ID = "0x61";

export async function connectMetaMaskBscTestnet(): Promise<{
  address: Address;
  chainId: number;
}> {
  if (typeof window === "undefined" || !window.ethereum) {
    throw new Error("No EVM wallet detected. Install MetaMask or use Zero-Wallet Testnet Demo Mode.");
  }

  const accounts = (await window.ethereum.request({
    method: "eth_requestAccounts",
  })) as string[];
  if (!accounts || accounts.length === 0) {
    throw new Error("Wallet connection was rejected.");
  }

  const currentChainHex = (await window.ethereum.request({
    method: "eth_chainId",
  })) as string;

  if (currentChainHex.toLowerCase() !== BSC_TESTNET_HEX_CHAIN_ID) {
    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: BSC_TESTNET_HEX_CHAIN_ID }],
      });
    } catch (switchErr: unknown) {
      const code = (switchErr as { code?: number })?.code;
      if (code === 4902) {
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: BSC_TESTNET_HEX_CHAIN_ID,
              chainName: "BNB Smart Chain Testnet",
              nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
              rpcUrls: [BSC_TESTNET_RPC_PRIMARY],
              blockExplorerUrls: [BSC_TESTNET_EXPLORER],
            },
          ],
        });
      } else {
        throw switchErr;
      }
    }
  }

  return {
    address: accounts[0] as Address,
    chainId: 97,
  };
}

async function getBrowserClients(account: Address) {
  if (!window.ethereum) throw new Error("MetaMask provider unavailable.");
  const [{ createPublicClient, createWalletClient, custom, http }, { BSC_TESTNET_CHAIN }] =
    await Promise.all([import("viem"), import("./contracts")]);

  const publicClient = createPublicClient({
    chain: BSC_TESTNET_CHAIN,
    transport: http(BSC_TESTNET_RPC_PRIMARY),
  });
  const walletClient = createWalletClient({
    account,
    chain: BSC_TESTNET_CHAIN,
    transport: custom(window.ethereum),
  });
  return { publicClient, walletClient };
}

async function createBrowserZamaSdk(account: Address) {
  const [
    { ZamaSDK, indexedDBStorage },
    { createConfig },
    { bscTestnet },
    { web },
    { publicClient, walletClient },
  ] = await Promise.all([
    import("@zama-fhe/sdk"),
    import("@zama-fhe/sdk/viem"),
    import("@zama-fhe/sdk/chains"),
    import("@zama-fhe/sdk/web"),
    getBrowserClients(account),
  ]);

  const config = createConfig({
    chains: [bscTestnet],
    publicClient,
    walletClient,
    relayers: {
      [bscTestnet.id]: web({ offloadEncrypt: "auto", timeout: 120_000 }),
    },
    storage: indexedDBStorage,
  });

  return { sdk: new ZamaSDK(config), publicClient, walletClient };
}

export async function walletDecryptHandles(params: {
  account: Address;
  items: Array<{ encryptedValue: `0x${string}`; contractAddress: Address }>;
}): Promise<Record<string, bigint>> {
  const ZERO = "0x0000000000000000000000000000000000000000000000000000000000000000";
  const out: Record<string, bigint> = {};
  const nonZero = params.items.filter((item) => {
    if (item.encryptedValue === ZERO) {
      out[ZERO] = 0n;
      return false;
    }
    return true;
  });
  if (nonZero.length === 0) return out;

  const { sdk } = await createBrowserZamaSdk(params.account);
  try {
    const res = await sdk.decryption.decryptValues(nonZero);
    for (const [k, v] of Object.entries(res)) {
      out[k] = typeof v === "bigint" ? v : BigInt(String(v || 0));
    }
    return out;
  } finally {
    sdk.dispose();
  }
}

export async function walletExecuteEncryptedAction(params: {
  account: Address;
  cipherLend: Address;
  action: "depositCollateral" | "withdrawCollateral" | "borrow" | "repay" | "supplyLiquidity" | "withdrawLiquidity";
  amountRaw: bigint;
}): Promise<`0x${string}`> {
  const [{ sdk, publicClient, walletClient }, { CIPHERLEND_ABI }] = await Promise.all([
    createBrowserZamaSdk(params.account),
    import("./contracts"),
  ]);
  try {
    const enc = await sdk.encrypt({
      values: [{ value: params.amountRaw, type: "euint64" }],
      contractAddress: params.cipherLend,
      userAddress: params.account,
    });

    const hash = await walletClient.writeContract({
      address: params.cipherLend,
      abi: CIPHERLEND_ABI,
      functionName: params.action,
      args: [enc.encryptedValues[0], enc.inputProof],
    });
    await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
    return hash;
  } finally {
    sdk.dispose();
  }
}

export async function walletMintAndWrap(params: {
  account: Address;
  underlyingToken: Address;
  wrapperToken: Address;
  cipherLend: Address;
  amountRaw: bigint;
}): Promise<`0x${string}`> {
  const [{ publicClient, walletClient }, { ERC20_MOCK_ABI, ERC7984_WRAPPER_ABI }] =
    await Promise.all([getBrowserClients(params.account), import("./contracts")]);

  const mintHash = await walletClient.writeContract({
    address: params.underlyingToken,
    abi: ERC20_MOCK_ABI,
    functionName: "mint",
    args: [params.account, params.amountRaw],
  });
  await publicClient.waitForTransactionReceipt({ hash: mintHash, confirmations: 1 });

  const appHash = await walletClient.writeContract({
    address: params.underlyingToken,
    abi: ERC20_MOCK_ABI,
    functionName: "approve",
    args: [params.wrapperToken, params.amountRaw],
  });
  await publicClient.waitForTransactionReceipt({ hash: appHash, confirmations: 1 });

  const wrapHash = await walletClient.writeContract({
    address: params.wrapperToken,
    abi: ERC7984_WRAPPER_ABI,
    functionName: "wrap",
    args: [params.account, params.amountRaw],
  });
  await publicClient.waitForTransactionReceipt({ hash: wrapHash, confirmations: 1 });

  const isOp = await publicClient.readContract({
    address: params.wrapperToken,
    abi: ERC7984_WRAPPER_ABI,
    functionName: "isOperator",
    args: [params.account, params.cipherLend],
  });
  if (!isOp) {
    const until = Math.floor(Date.now() / 1000) + 180 * 24 * 3600;
    const opHash = await walletClient.writeContract({
      address: params.wrapperToken,
      abi: ERC7984_WRAPPER_ABI,
      functionName: "setOperator",
      args: [params.cipherLend, until],
    });
    await publicClient.waitForTransactionReceipt({ hash: opHash, confirmations: 1 });
  }

  return wrapHash;
}

export async function walletSimpleWrite(params: {
  account: Address;
  cipherLend: Address;
  functionName: "requestLiquidationCheck" | "grantAuditorAccess" | "revokeAuditorAccess";
  args: readonly unknown[];
}): Promise<`0x${string}`> {
  const [{ publicClient, walletClient }, { CIPHERLEND_ABI }] = await Promise.all([
    getBrowserClients(params.account),
    import("./contracts"),
  ]);
  const hash = await walletClient.writeContract({
    address: params.cipherLend,
    abi: CIPHERLEND_ABI,
    functionName: params.functionName,
    args: params.args as never,
  });
  await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
  return hash;
}

export async function walletExecuteLiquidation(params: {
  account: Address;
  cipherLend: Address;
  borrower: Address;
  maxRepayRaw: bigint;
  isUnderwaterCleartext: boolean;
  decryptionProof: `0x${string}`;
}): Promise<`0x${string}`> {
  const [{ sdk, publicClient, walletClient }, { CIPHERLEND_ABI }] = await Promise.all([
    createBrowserZamaSdk(params.account),
    import("./contracts"),
  ]);
  try {
    const enc = await sdk.encrypt({
      values: [{ value: params.maxRepayRaw, type: "euint64" }],
      contractAddress: params.cipherLend,
      userAddress: params.account,
    });
    const hash = await walletClient.writeContract({
      address: params.cipherLend,
      abi: CIPHERLEND_ABI,
      functionName: "executeLiquidation",
      args: [
        params.borrower,
        enc.encryptedValues[0],
        enc.inputProof,
        params.isUnderwaterCleartext,
        params.decryptionProof,
      ],
    });
    await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
    return hash;
  } finally {
    sdk.dispose();
  }
}
