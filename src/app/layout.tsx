import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CipherLend — Confidential lending on BNB Testnet",
  description:
    "Explore encrypted collateral, borrowing and public solvency checks on BNB Smart Chain Testnet powered by Zama FHEVM and ERC-7984.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
