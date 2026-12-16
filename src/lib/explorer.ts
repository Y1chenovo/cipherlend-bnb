export const BSC_TESTNET_EXPLORER = "https://testnet.bscscan.com";
export const BSC_TESTNET_RPC_PRIMARY = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";

export const ZERO_HANDLE =
  "0x0000000000000000000000000000000000000000000000000000000000000000" as const;

export function txUrl(hash: string): string {
  return `${BSC_TESTNET_EXPLORER}/tx/${hash}`;
}

export function addressUrl(address: string): string {
  return `${BSC_TESTNET_EXPLORER}/address/${address}`;
}
