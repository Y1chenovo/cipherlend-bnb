import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  poweredByHeader: false,
  serverExternalPackages: ["@zama-fhe/sdk", "@fhevm/sdk"],
  outputFileTracingIncludes: {
    "/api/**": [
      "./deployments/bsc-testnet.json",
      "./node_modules/@fhevm/sdk/**/*.wasm",
      "./node_modules/@fhevm/sdk/**/*.js",
      "./node_modules/@fhevm/sdk/**/*.cjs",
    ],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
