import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const pkg = (name: string) => fileURLToPath(new URL(`../../packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
  // Point workspace packages at their TypeScript sources (no build needed for tests).
  resolve: { alias: { "@mrag/shared": pkg("shared"), "@mrag/core": pkg("core") } },
  // Graph tests mock vectorSearch only: run them in vector mode (hybrid search has its own tests).
  // Rate limits are off except in rate-limit.test.ts, which turns them on.
  test: { env: { RETRIEVAL_MODE: "vector", RATE_LIMITS: "off" }, environment: "node", include: ["tests/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 120_000 },
});
