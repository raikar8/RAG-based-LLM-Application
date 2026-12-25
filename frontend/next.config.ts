import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // "standalone" copies only the files the server needs into .next/standalone, so the Docker image
  // ships a ~small Node server instead of the whole node_modules tree.
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
