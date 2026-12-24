import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // packages/shared is consumed as TypeScript source (DECISIONS.md D4), so Next must compile it.
  transpilePackages: ["@twiggy/shared"],
};

export default nextConfig;
