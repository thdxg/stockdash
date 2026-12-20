import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Embedded Postgres (local dev without DATABASE_URL) loads its WASM/data files at runtime.
  serverExternalPackages: ["@electric-sql/pglite"],
  // Agent research notes are read from disk at request time; ship them with the server bundle.
  outputFileTracingIncludes: {
    "/": ["./data/insights/**/*"],
  },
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
