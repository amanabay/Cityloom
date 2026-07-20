import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Standalone output for docker/ECS deployment (Alibaba Cloud)
  output: "standalone",

  // deck.gl requires transpiling ES modules
  transpilePackages: [
    "@deck.gl/core",
    "@deck.gl/layers",
    "@deck.gl/geo-layers",
    "@deck.gl/react",
    "h3-js",
  ],

  // Environment variables exposed to client
  env: {
    // QWEN_API_KEY is server-side only
  },

  // Security headers
  async headers() {
    return [
      {
        source: "/api/(.*)",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET, POST, OPTIONS" },
          { key: "Access-Control-Allow-Headers", value: "Content-Type" },
        ],
      },
    ];
  },
};

export default nextConfig;
