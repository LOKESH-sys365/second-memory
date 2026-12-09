import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // This app lives in web/ inside the monorepo-ish project root; pin the
  // tracing/output root here so Next doesn't infer C:\Users\Dell.
  outputFileTracingRoot: path.resolve("."),
};

export default nextConfig;
