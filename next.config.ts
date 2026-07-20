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

  // Security headers + avoid stale HTML/JS on hosted SAS after redeploys
  async headers() {
    return [
      {
        source: "/api/(.*)",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET, POST, OPTIONS" },
          { key: "Access-Control-Allow-Headers", value: "Content-Type" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      {
        source: "/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=0, must-revalidate",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
