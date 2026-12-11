import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The readability check needs the word list at runtime; Next only traces
  // file reads it can see statically, so name the file here.
  outputFileTracingIncludes: {
    "/api/questions/pool": ["./lib/data/words.txt"],
    "/api/questions/audit": ["./lib/data/words.txt"],
    "/api/admin/publish": ["./lib/data/words.txt"],
  },
  // Allow the Arena preview proxy (and local LAN) to talk to the dev server.
  allowedDevOrigins: ["*.e2b.app", "localhost:3000", "127.0.0.1:3000"],
  transpilePackages: ["pdfjs-dist"],
  eslint: { ignoreDuringBuilds: true },
  images: { unoptimized: true },
  experimental: {
    serverActions: { bodySizeLimit: "25mb" },
  },
};

export default nextConfig;
